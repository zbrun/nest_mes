"""把已核对泡体的工序映射到产线。预览、保存、下发共用同一个规划器。"""
import hashlib
import json
from heapq import heappop, heappush
from itertools import count

from fastapi import HTTPException

from equipment import MODELS
from workspace import RoutingDevice, RoutingMypxRequest, RoutingStep, mypx_geometry, vertical_cut_groups


CUT = {"片切": "GHH", "立切 · 横切": "GHL", "立切 · 竖切": "GHL"}
SEPARATE = {"分层": "片切", "分宽": "立切 · 竖切", "分段": "立切 · 横切"}
HANDLING = {"WCS", "manual"}


def port_role(node, other, nodes):
    """只由已配置的端口或明确的单向进出边推断，不使用画布位置。"""
    outputs = node["outputs"]
    roles = node.get("output_roles")
    if roles and roles[outputs.index(other)]:
        return roles[outputs.index(other)]
    incoming = {code for code, n in nodes.items() if node["code"] in n["outputs"]}
    has_input = bool(incoming.difference(outputs))
    has_output = bool(set(outputs).difference(incoming))
    if has_input != has_output:
        return "out" if has_input else "in"
    return None


def edge_rules(a, b, nodes):
    src, dst = a["code"], b["code"]
    if src not in b["outputs"]:
        return False, False, []
    issues = []
    flags = []
    for node, other, role, flag, label in (
        (a, dst, "in", "return_material", "退料"),
        (b, src, "out", "reverse_feed", "反向上料"),
    ):
        side = port_role(node, other, nodes) if node["kind"] not in HANDLING else "free"
        flags.append(side == role)
        if not side:
            issues.append(f"{node['code']} 与 {other} 的双向口用途不明确，请在工位设置中指定进料端或出料端")
        elif side == role and not node.get(flag):
            issues.append(f"{src} → {dst} 需要 {node['code']} 支持{label}，当前未启用")
    return flags[0], flags[1], issues


def limits(node, size):
    model = MODELS.get(node.get("model"), {})
    defaults = model.get("parameters", {})
    values = node.get("parameters", {})

    def value(key):
        return values.get(key, defaults[key][1])

    errors = []
    for axis, dimension in zip("XYZ", size):
        key = "Range." + axis
        if key + ".From" in defaults:
            span = value(key + ".To") - value(key + ".From")
        elif key in defaults and "平台长度" in defaults[key][0]:
            span = value(key)
        else:
            continue
        if dimension > span:
            errors.append(f"{node['code']}（{node['model']}）{axis} 轴需要 {dimension} mm，可用行程 {span:g} mm")
    return errors


def station_issues(node):
    code = node["code"]
    if not node["enabled"]:
        return [f"{code} 工位已停用"]
    if not node.get("machine_code"):
        return [f"{code} 未绑定台账设备，请重新保存产线"]
    status = {"down": "故障停机", "maintenance": "维护中"}.get(node.get("machine_status"))
    if status:
        return [f"{code}（{node['machine_code']}）{status}"]
    if node["kind"] not in HANDLING and not node.get("model"):
        return [f"{code} 未选择具体机型，无法校验加工范围"]
    return []


def size_for(foam, step):
    regions = [p.region for p in step.previews or []]
    if not regions:
        return tuple(foam[k] for k in ("length_mm", "width_mm", "height_mm"))
    sizes = []
    for region in regions:
        size = [end - start for start, end in zip(region.min, region.max)]
        if step.operation.startswith("立切"):
            for section in foam["sections"]:
                if (section["x"], section["length"]) != (region.min[0], size[0]):
                    continue
                for layer in section["layers"]:
                    if (layer["z"], layer["thickness"]) == (region.min[2], size[2]):
                        size[2] *= layer["repeat"]
                        break
        sizes.append(size)
    return tuple(map(max, zip(*sizes)))


def programs(snapshot, step, index, station):
    for pi, preview in enumerate(step.previews or []):
        groups = vertical_cut_groups(preview.cuts) if station["kind"] == "GHL" else [preview.cuts]
        for gi, cuts in enumerate(groups):
            request = RoutingMypxRequest(
                job_id=snapshot["job_id"], foam_index=snapshot["foam_index"], step_number=index + 2,
                step=step, device=RoutingDevice.model_validate(station), preview_index=pi, group_index=gi)
            mypx_geometry(snapshot["foam"], request)
            positions = "、".join(str(v) for v in dict.fromkeys(c.position for c in cuts))
            yield dict(preview_index=pi, group_index=gi, target=preview.target or step.target,
                       instructions=f"{'XYZ'[cuts[0].axis]} = {positions} mm")


def paths_to(nodes, starts, targets, size, rules, blocked):
    # 每阶段保留所有可达候选，避免最近的同型机在下一道工序形成死路。
    queue, best, found = [], {}, {}
    serial = count()
    reasons = []
    for code, (cost, history) in starts.items():
        heappush(queue, (cost, next(serial), code, history, [code]))
    while queue:
        cost, _, code, history, path = heappop(queue)
        if code in best:
            continue
        best[code] = cost
        if code in targets:
            found[code] = (cost, history + [path])
        for dest in nodes[code]["outputs"]:
            if dest in best:
                continue
            back, reverse, issues = rules[code, dest]
            problems = issues + blocked[dest] + limits(nodes[dest], size)
            if problems:
                reasons.extend(problems)
                continue
            heappush(queue, (cost + 1 + back + reverse, next(serial), dest, history, path + [dest]))
    return found, list(dict.fromkeys(reasons))


def static_plan(snapshot, line):
    nodes = {s["code"]: s for s in line["stations"]}
    result = dict(line_id=line["id"], line_code=line["code"], line_name=line["name"],
                  revision=line["revision"], issues=[], tasks=[])
    errors = result["issues"]
    if line.get("simulation"):
        errors.append("系统模拟产线不能用于生产工序")
    if not nodes or any(n.get("outputs") is None for n in nodes.values()):
        errors.append("产线尚未配置有向拓扑，请在产线设备中编辑并保存传送带")
    if errors:
        return result
    blocked = {c: station_issues(n) for c, n in nodes.items()}
    rules = {(c, t): edge_rules(n, nodes[t], nodes) for c, n in nodes.items() for t in n["outputs"]}
    steps = [RoutingStep.model_validate(s) for s in snapshot["steps"]]
    stages = []
    incoming = {t for n in nodes.values() for t in n["outputs"]}
    stores = [c for c, n in nodes.items() if n["kind"] == "WCS"]
    supply = [c for c in stores if nodes[c]["outputs"] and
              not any(c in n["outputs"] and n["kind"] != "CK" for n in nodes.values())]
    sinks = [c for c in stores if not nodes[c]["outputs"]]
    sources = supply or [c for c in nodes if c not in incoming]
    if sources:
        stages.append((-1, "出库" if supply else "上料", sources, size_for(snapshot["foam"], steps[0])))
    for i, step in enumerate(steps):
        op = step.operation
        label = f"第 {i+2} 步「{op}」"
        size = stages[-1][3] if op in SEPARATE and stages else size_for(snapshot["foam"], step)
        if op in CUT:
            kind = CUT[op]
            candidates = [c for c, n in nodes.items() if n["kind"] == kind]
            required = kind + "（支持该工序的 MYPX）"
            if not step.previews or any(not p.cuts for p in step.previews):
                errors.append(f"{label}缺少切割刀位")
            elif candidates:
                try:
                    list(programs(snapshot, step, i, nodes[candidates[0]]))
                except HTTPException as issue:
                    errors.append(f"{label}{issue.detail}")
        else:
            required = "人工分拣或人工工位" if op == "成品交接" else "人工工位"
            candidates = [c for c, n in nodes.items() if n["kind"] == "manual"
                          and (op == "成品交接" or n.get("model") != "manual-sort")]
            if op == "人工复核":
                errors.append(f"{label}{step.target} 无法贯通直切，请复核排料")
            if op in SEPARATE:
                if not i or steps[i-1].operation != SEPARATE[op]:
                    errors.append(f"{label}缺少对应的前置切割")
                else:
                    # GHH 支持随片分层，GHL 可在本机人工分料。
                    candidates = stages[-1][2]
        if not candidates:
            errors.append(f"{label}缺少{required}")
        stages.append((i, op, candidates, size))
    if sinks:
        stages.append((len(steps), "入库", sinks, stages[-1][3]))

    available = []
    exclusions = []
    for i, op, candidates, size in stages:
        failures = {c: blocked[c] + limits(nodes[c], size) for c in candidates}
        viable = [c for c in candidates if not failures[c]]
        problems = [reason for reasons in failures.values() for reason in reasons]
        exclusions.append(problems)
        if candidates and not viable and op not in SEPARATE:
            errors.append(f"「{op}」" + "；".join(problems))
        available.append(viable)
    if errors:
        result["issues"] = list(dict.fromkeys(errors))
        return result
    paths = {}
    for pos, ((i, op, _, size), viable) in enumerate(zip(stages, available)):
        if not paths:
            paths = {c: (0, [[c]]) for c in viable}
        elif op in SEPARATE:
            paths = {c: (cost, history + [[c]]) for c, (cost, history) in paths.items()}
        else:
            reached, reasons = paths_to(nodes, paths, viable, size, rules, blocked)
            if not reached:
                errors.append(f"「{op}」从 {'、'.join(paths)} 到 {'、'.join(viable)} 无可用有向路径，请检查传送带方向与双向口")
                errors.extend(dict.fromkeys([*reasons, *exclusions[pos-1], *exclusions[pos]]))
                return result
            paths = reached
    _, history = min(paths.values(), key=lambda item: item[0])
    result["tasks"] = make_tasks(snapshot, steps, stages, history, nodes, rules)
    equipment = {c: {k: nodes[c].get(k) for k in ("parameters", "options")}
                 for c in {t["station_code"] for t in result["tasks"]}}
    data = json.dumps([result, equipment], sort_keys=True, ensure_ascii=False)
    result["signature"] = hashlib.sha256(data.encode()).hexdigest()
    return result


def make_tasks(snapshot, steps, stages, history, nodes, rules):
    tasks = []

    def add(code, action, instructions, **details):
        node = nodes[code]
        tasks.append(dict(sequence=len(tasks)+1, predecessor=len(tasks) or None, step_index=i,
                          station_code=code, station_name=node["name"], machine_code=node["machine_code"],
                          model=node.get("model", ""), action=action, instructions=instructions,
                          target=details.pop("target", target), **details))

    for (i, op, _, _), path in zip(stages, history):
        code = path[-1]
        node = nodes[code]
        step = steps[i] if 0 <= i < len(steps) else None
        target = step.target if step else ("原泡" if i < 0 else "成品")
        for start, end in zip(path, path[1:]):
            back, reverse, _ = rules[start, end]
            outgoing = "退料" if back else "下料"
            if nodes[start]["kind"] in HANDLING:
                outgoing = "转送"
            elif tasks and tasks[-1]["action"] in ("上料", "反向上料") and not back:
                outgoing = "不切割转送"
            add(start, outgoing, f"{start} → {end}", destination=end)
            if nodes[end]["kind"] not in HANDLING:
                add(end, "反向上料" if reverse else "上料", f"从 {start} 接料")
        if not step:
            add(code, op, snapshot["foam"]["code"] if i < 0 else "成品入库")
        elif op in CUT:
            if not tasks:
                add(code, "上料", "原泡上料")
            elif tasks[-1]["action"] in SEPARATE:
                add(code, "分料后上料", step.target)
            for program in programs(snapshot, step, i, node):
                add(code, op, **program)
        elif op in SEPARATE:
            how = "片切分料" if op == "分层" else "机旁人工分料"
            add(code, op, f"{how} · {step.instructions}")
        else:
            add(code, op, step.instructions)
    if tasks and nodes[tasks[-1]["station_code"]]["kind"] not in HANDLING:
        add(tasks[-1]["station_code"], "下料", "成品下料", target="成品")
    return tasks


def static_specs(snapshot, line):
    saved = snapshot["static_plan"]
    if saved["line_id"] != line["id"]:
        raise HTTPException(409, "排产产线与工序选择的拓扑产线不同，请重新生成工序")
    checked = static_plan(snapshot, line)
    if checked["issues"]:
        raise HTTPException(409, "；".join(checked["issues"]))
    if checked != saved:
        raise HTTPException(409, "产线拓扑或设备任务已变化，请重新自检并生成工序")
    stations = {s["code"]: s for s in line["stations"]}
    for task in saved["tasks"]:
        station = stations[task["station_code"]]
        if destination := task.get("destination"):
            station = {**station, "destination": destination,
                       "destination_machine": stations[destination]["machine_code"]}
        export = None
        if "preview_index" in task:
            i = task["step_index"]
            export = RoutingMypxRequest(
                job_id=snapshot["job_id"], foam_index=snapshot["foam_index"], step_number=i+2,
                step=snapshot["steps"][i], device=RoutingDevice.model_validate(station),
                preview_index=task["preview_index"], group_index=task["group_index"])
        yield station, task["action"], task["target"], task["instructions"], export
