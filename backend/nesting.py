from collections import Counter
from dataclasses import dataclass
from math import ceil, gcd, log2
from time import monotonic

import packingsolver.rectangleguillotine as packing
from ortools.sat.python import cp_model

PLANNING_SHARE = 0.45  # 造候选图案占总限时的比例
LOOSE_SHARE = 0.3      # 规划预算里预留给“散件候选”的比例


@dataclass
class Pattern:
    thickness: int
    parts: list
    counts: Counter


def rectangular_blocks(lines, indices, length, width, limit=500, variant=0):
    by_size = {}
    for index in indices:
        line = lines[index]
        size = tuple(sorted((line["length_mm"], line["width_mm"])))
        by_size.setdefault(size, []).append(index)

    for (short, long), orders in by_size.items():
        remaining = min(limit, sum(lines[index]["quantity"] for index in orders))
        candidates = []
        for a, b in {(short, long), (long, short)}:
            for columns in range(1, min(length // a, remaining) + 1):
                rows = min(width // b, remaining // columns)
                if rows:
                    candidates.append((rows * columns, a, b, columns, rows))
        if not candidates:
            continue
        candidates.sort(key=lambda block: (
            block[0], -abs(block[1] * block[3] - block[2] * block[4]), block,
        ), reverse=True)
        distinct = {}
        for block in candidates:
            _, a, b, columns, rows = block
            distinct.setdefault(tuple(sorted((a * columns, b * rows))), block)
        choices = list(distinct.values())
        count, a, b, columns, rows = choices[variant % len(choices)]
        parts = []
        for index in orders:
            copies = min(count - len(parts), lines[index]["quantity"])
            for position in range(len(parts), len(parts) + copies):
                parts.append({"line": index, "x": position % columns * a, "y": position // columns * b, "l": a, "w": b})
        yield a * columns, b * rows, parts


def layer_pattern(lines, indices, length, width, seconds, variant=0, limit=500):
    blocks = list(rectangular_blocks(lines, indices, length, width, limit, variant))
    if not blocks:
        return None
    builder = packing.InstanceBuilder()
    builder.set_objective(packing.Objective.Knapsack)
    builder.add_bin_type(length, width, copies=1)
    for block_length, block_width, _ in blocks:
        builder.add_item_type(block_length, block_width, copies=1)
    parameters = packing.OptimizeParameters()
    parameters.time_limit = seconds
    parameters.verbosity_level = 0
    solution = packing.optimize(builder.build(), parameters).solution
    if not solution.number_of_different_bins() or not solution.feasible():
        return None
    parts = []
    for node in solution.bin(0).nodes:
        if node.f < 0 or node.item_type_id < 0:
            continue
        block_length, block_width, block_parts = blocks[node.item_type_id]
        rotated = (node.r - node.l, node.t - node.b) != (block_length, block_width)
        for part in block_parts:
            x, y, a, b = (part[key] for key in ("x", "y", "l", "w"))
            if rotated:
                x, y, a, b = y, block_length - x - a, b, a
            parts.append({"line": part["line"], "x": node.l + x, "y": node.b + y, "l": a, "w": b})
    if parts:
        align_right(parts, length)
        return Pattern(lines[indices[0]]["height_mm"], parts, Counter(part["line"] for part in parts))


def loose_pattern(lines, indices, length, width, seconds, boost=None):
    """散件候选：不预先成块，把单个零件直接交给 packingsolver 排一层。
    boost 指定某个物品序号时提高其 profit，强制这一层至少带上它（配小件混排）。"""
    items = []
    area = length * width
    for index in indices:
        a, b = lines[index]["length_mm"], lines[index]["width_mm"]
        if not ((a <= length and b <= width) or (b <= length and a <= width)):
            continue
        # 面积上界：混朝向可超过单一朝向网格
        capacity = min(500, lines[index]["quantity"], area // (a * b))
        if capacity:
            items.append((index, a, b, capacity))
    if not items:
        return None
    builder = packing.InstanceBuilder()
    builder.set_objective(packing.Objective.Knapsack)
    builder.add_bin_type(length, width, copies=1)
    try:
        for k, (_, a, b, copies) in enumerate(items):
            if k == boost:
                builder.add_item_type(a, b, copies=copies, profit=area * 10)
            else:
                builder.add_item_type(a, b, copies=copies)
    except TypeError:
        return None
    parameters = packing.OptimizeParameters()
    parameters.time_limit = seconds
    parameters.verbosity_level = 0
    solution = packing.optimize(builder.build(), parameters).solution
    if not solution.number_of_different_bins() or not solution.feasible():
        return None
    parts = []
    for node in solution.bin(0).nodes:
        if node.f < 0 or node.item_type_id < 0:
            continue
        index, a, b, _ = items[node.item_type_id]
        l, w = (a, b) if (node.r - node.l, node.t - node.b) == (a, b) else (b, a)
        parts.append({"line": index, "x": node.l, "y": node.b, "l": l, "w": w})
    if not parts:
        return None
    align_right(parts, length)
    return Pattern(lines[indices[0]]["height_mm"], parts, Counter(part["line"] for part in parts))


def align_right(parts, length):
    left = min(part["x"] for part in parts)
    right = max(part["x"] + part["l"] for part in parts)
    if sum((2 * part["x"] + part["l"] - left - right) * part["l"] * part["w"] for part in parts) < 0:
        for part in parts:
            part["x"] = left + right - part["x"] - part["l"]
    for part in parts:
        part["x"] += length - right


def volume_weights(volumes, bounds):
    common = gcd(*volumes) or 1
    # CP-SAT objectives use signed 64-bit integers.
    total = sum((v // common) * n for v, n in zip(volumes, bounds))
    scale = common * max(1, (total + 2**59 - 1) // 2**59)
    return [max(1, (value + scale - 1) // scale) for value in volumes]


def section_options(raw_length, lines, side, effort):
    usable = raw_length - 2 * side
    spans = {line[key] for line in lines for key in ("length_mm", "width_mm")}
    if usable <= 0:
        return [(raw_length,)]
    cuts = {
        size * multiplier + 2 * side
        for size in spans for multiplier in range(1, min(usable // size, effort) + 1)
        if size * multiplier + 2 * side < raw_length
    }
    # Both sides can use different patterns. Canonical order avoids duplicate reversed candidates.
    pairs = {tuple(sorted((cut, raw_length - cut))) for cut in cuts if raw_length - cut > 2 * side}
    pairs = sorted(pairs, key=lambda pair: pair[0])
    budget = 3 * effort
    if len(pairs) > budget:
        pairs = [pairs[i * (len(pairs) - 1) // (budget - 1)] for i in range(budget)]
    options = [(raw_length,), *pairs]
    for short, _ in pairs[::3][:effort]:
        for count in range(2, min(4, (raw_length - 2 * side - 1) // short + 1)):
            tail = raw_length - count * short
            if tail > 2 * side:
                options.append(tuple(sorted([short] * count + [tail])))
    return list(dict.fromkeys(options))


def make_solver():
    solver = cp_model.CpSolver()
    # CP-SAT 9.15 reduced_costs worker ignores time limit on large models (or-tools#5787)
    if hasattr(solver.parameters, "use_new_integer_conflict_resolution"):
        solver.parameters.use_new_integer_conflict_resolution = True
    return solver


def solve_material(material, lines, stock, options, stop):
    started = monotonic()
    deadline = started + options["time_limit"]
    planning_budget = options["time_limit"] * PLANNING_SHARE
    planning_deadline = started + planning_budget
    block_deadline = planning_deadline - planning_budget * LOOSE_SHARE
    effort = min(14, 2 + int(log2(options["time_limit"])))
    side = options["side_skin"]
    bottom = options["bottom_skin"]
    demand = [line["quantity"] for line in lines]
    groups = {}
    for index, line in enumerate(lines):
        if line["height_mm"] >= options["min_cut"]:
            groups.setdefault(line["height_mm"], []).append(index)
    cache = {}

    def patterns(length, width, height):
        key = (length, width, height)
        if key in cache:
            return cache[key]
        result = []
        seen = set()
        for thickness, indices in groups.items():
            if height < max(thickness, options["min_group"]):
                continue
            fitting = []
            for index in indices:
                a, b = lines[index]["length_mm"], lines[index]["width_mm"]
                if (a <= length and b <= width) or (b <= length and a <= width):
                    fitting.append(index)
            if not fitting:
                continue
            selections = [fitting, *([index] for index in fitting)]
            alternatives = [
                (selection, rank, limit)
                for rank in range(1, effort)
                for selection, limit in ((fitting, 500), (fitting, max(2, 16 // rank)))
            ]
            if len(fitting) > 2:
                alternatives.extend((fitting[: i] + fitting[i + 1:], 0, 500)
                                    for i in range(min(effort, len(fitting))))
            for selection, rank, limit in [(group, 0, 500) for group in selections] + alternatives:
                remaining = block_deadline - monotonic()
                if stop.is_set() or remaining <= 0:
                    break
                patt = layer_pattern(lines, selection, length, width,
                                     min(0.025 * effort, remaining), rank, limit)
                if patt:
                    signature = tuple(sorted(patt.counts.items()))
                    if signature not in seen:
                        result.append(patt)
                        seen.add(signature)
            # Small regular blocks fill remainders without splitting individual order lines;
            # limits also cover the demand left after whole layers of known pattern counts.
            for index in fitting:
                if stop.is_set() or monotonic() >= block_deadline:
                    break
                line = lines[index]
                limits = set(range(1, min(2 * effort, line["quantity"]) + 1))
                if line["quantity"] <= 500:
                    limits.add(line["quantity"])
                known = {sig[0][1] for sig in seen if len(sig) == 1 and sig[0][0] == index}
                for count in known:
                    for layers in range(1, height // thickness + 1):
                        rest = line["quantity"] - layers * count
                        if 0 < rest <= 500:
                            limits.add(rest)
                for limit in sorted(limits):
                    _, _, parts = next(rectangular_blocks(lines, [index], length, width, limit))
                    signature = ((index, len(parts)),)
                    if signature not in seen:
                        align_right(parts, length)
                        result.append(Pattern(thickness, parts, Counter({index: len(parts)})))
                        seen.add(signature)
            # 散件候选：直接排单个零件，补混朝向、混尺寸和余数层（只吃规划预算的最后一段）。
            # 多行同组时对大件做一次强制入选变体，避免 Knapsack 全被小件面积占满。
            boosts = [None]
            if len(fitting) > 1:
                boosts += [pos for pos, index in enumerate(fitting)
                           if lines[index]["length_mm"] * lines[index]["width_mm"] * 4 >= length * width]
            for boost in boosts:
                remaining = planning_deadline - monotonic()
                if stop.is_set() or remaining <= 0:
                    break
                patt = loose_pattern(lines, fitting, length, width,
                                     min(0.025 * effort, remaining), boost)
                if patt:
                    signature = tuple(sorted(patt.counts.items()))
                    if signature not in seen:
                        result.append(patt)
                        seen.add(signature)
        cache[key] = result
        return result

    def geometry(item, section_length):
        width = item["width_mm"] - 2 * side
        height = item["height_mm"] - bottom - options["top_skin"]
        return section_length - 2 * side, width, height

    placements = []
    status = "无候选排样"
    planning_done = solved_at = hint_at = refined_at = started
    if stock:
        model = cp_model.CpModel()
        counts = [[] for _ in lines]
        selections = []
        material_costs = []
        raw_volumes = [item["length_mm"] * item["width_mm"] * item["height_mm"] for item in stock]
        foam_weights = volume_weights(raw_volumes, [item["quantity"] for item in stock])
        for item in stock:
            patterns(*geometry(item, item["length_mm"]))
        for item, foam_weight in zip(stock, foam_weights):
            raw_length = item["length_mm"]
            lengths = [(raw_length,)]
            if options["mode"] == "B.1" and options["allow_split"]:
                lengths = section_options(raw_length, lines, side, effort)
            previous = 1
            for copy in range(1, min(item["quantity"], sum(demand)) + 1):
                alternatives = []
                for sections in lengths:
                    if stop.is_set() or monotonic() >= deadline:
                        break
                    use = model.new_bool_var("stock_layout")
                    alternatives.append(use)
                    section_vars = []
                    offset = 0
                    for section in sections:
                        length, width, height = geometry(item, section)
                        available = []
                        by_thickness = {}
                        for pattern in patterns(length, width, height):
                            upper = min(height // pattern.thickness, *(demand[i] // n for i, n in pattern.counts.items()))
                            number = model.new_int_var(0, upper, "layers")
                            available.append((pattern, number))
                            by_thickness.setdefault(pattern.thickness, []).append(number)
                            for index, count in pattern.counts.items():
                                counts[index].append(count * number)
                        model.add(sum(p.thickness * n for p, n in available) <= max(0, height) * use)
                        for thickness, numbers in by_thickness.items():
                            active = model.new_bool_var("thickness_group")
                            model.add(sum(numbers) >= ceil(options["min_group"] / thickness)).only_enforce_if(active)
                            model.add(sum(numbers) == 0).only_enforce_if(active.Not())
                        section_vars.append((offset, section, available))
                        offset += section
                    model.add(sum(n for _, _, layers in section_vars for _, n in layers) >= use)
                    selections.append((item, copy, use, section_vars))
                if not alternatives:
                    break
                used = model.new_bool_var("foam_used")
                model.add(sum(alternatives) == used)
                model.add(used <= previous)
                material_costs.append(foam_weight * used)
                previous = used
        fulfilled = []
        for need, actual in zip(demand, counts):
            placed = model.new_int_var(0, need, "fulfilled")
            model.add(placed == sum(actual))
            fulfilled.append(placed)
        part_volumes = [line["length_mm"] * line["width_mm"] * line["height_mm"] for line in lines]
        weights = [1] * len(lines) if options.get("priority") == "pieces" else volume_weights(part_volumes, demand)
        priority = sum(weight * placed for weight, placed in zip(weights, fulfilled))
        model.maximize(priority)
        planning_done = monotonic()
        solver = make_solver()
        solver.parameters.max_time_in_seconds = max(0.01, (deadline - monotonic()) * 0.75)
        solution = solver.solve(model)
        solved_at = monotonic()
        feasible = (cp_model.OPTIMAL, cp_model.FEASIBLE)
        status = "时限内未得到可行解"
        if solution in feasible:
            status = "可行解"
            if not stop.is_set() and deadline - monotonic() > 0.025:
                model.add(priority == solver.value(priority))
                model.minimize(sum(material_costs))
                # Seed material minimization with the solution that met the priority target.
                for index in range(len(model.proto.variables)):
                    variable = model.get_int_var_from_proto_index(index)
                    model.add_hint(variable, solver.value(variable))
                hint_at = monotonic()
                refined = make_solver()
                refined.parameters.max_time_in_seconds = max(0.01, deadline - monotonic())
                improved = refined.solve(model)
                refined_at = monotonic()
                if improved in feasible:
                    if solution == cp_model.OPTIMAL and improved == cp_model.OPTIMAL:
                        status = "候选范围内最优"
                    solver = refined
        if not any(counts):
            status = "无候选排样"
        if solution in feasible:
            for item, copy, use, sections in selections:
                if solver.value(use):
                    placements.append((item, copy, [
                        (offset, size, [(pattern, solver.value(number)) for pattern, number in available if solver.value(number)])
                        for offset, size, available in sections
                    ]))

    used_counts = Counter()
    foams = []
    for item, copy, sections in placements:
        drawings = []
        volume = 0
        for offset, size, patterns_used in sections:
            z = bottom
            layer_groups = []
            for pattern, repeat in sorted(patterns_used, key=lambda entry: entry[0].thickness):
                parts = [
                    {**part, "x": part["x"] + offset + side, "y": part["y"] + side,
                     "order_no": lines[part["line"]]["order_no"],
                     **({"part_no": lines[part["line"]]["part_no"]} if "part_no" in lines[part["line"]] else {})}
                    for part in pattern.parts
                ]
                for part in parts:
                    used_counts[part["line"]] += repeat
                    volume += part["l"] * part["w"] * pattern.thickness * repeat
                layer_groups.append({"z": z, "thickness": pattern.thickness, "repeat": repeat, "parts": parts})
                z += repeat * pattern.thickness
            drawings.append({"x": offset, "length": size, "layers": layer_groups})
        raw_volume = item["length_mm"] * item["width_mm"] * item["height_mm"]
        foams.append({**item, "copy": copy, "sections": drawings, "utilization": volume / raw_volume})
    finished = monotonic()
    return {"material": material, "state": status, "foams": foams, "remaining": [
        {**line, "quantity": demand[index] - used_counts[index]}
        for index, line in enumerate(lines) if demand[index] > used_counts[index]
    ], "timing": {
        "planning": round(planning_done - started, 3),
        "stage1": round(solved_at - planning_done, 3),
        "hint": round(hint_at - solved_at, 3),
        "solve2": round(refined_at - hint_at, 3),
        "extract": round(finished - refined_at, 3),
        "total": round(finished - started, 3),
    }}
