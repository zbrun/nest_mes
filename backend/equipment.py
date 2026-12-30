"""MuyePanel_V7: AdsID.h:61-71, Ads.h:640-820, DlgMachineEntry.cpp:758-818."""
import json
from pathlib import Path

from fastapi import HTTPException

MODELS = {}


def axis(name, start, end, lo, hi, end_limits=None):
    # ParamID.cpp 的上限和下限可以有不同的校验范围。
    return {
        f"Range.{name}.From": [name + " 下限", start, lo, hi],
        f"Range.{name}.To": [name + " 上限", end, *(end_limits or (lo, hi))],
    }


def speed(name, default, maximum, label=None):
    return {f"Speed.G00.{name}": [(label or name) + " 空程速度", default, 1, maximum]}


def add(code, family, kind, name, image, functions, options, params):
    MODELS[code] = dict(model=code, family=family, kind=kind, name=name,
                        image=f"/machines/{image}.bmp" if image else "",
                        functions=functions, options=options, parameters=params)


# Param_InitMC_GHL 1068-1252. Speed.G00.Y 是该族 Z 轴使用的配置键。
gh = {**axis("X", 0, 4410, -5000, 1000, (-100, 6000)), **axis("Z", 0, 1500, -100, 3000),
      **speed("X", 40000, 90000), **speed("Y", 40000, 90000, "Z"),
      "Gap.PVZ": ["压架与 Z 轴间距", 50, 1, 200]}
for code, image, options in [
    ("GHL3", "Machine3.1", ["平台皮带", "上料台", "下料台", "升降台"]),
    ("GHL4", "Machine3", ["旋转平台", "过渡平台", "吸盘", "升降刀架"]),
]:
    add(code, "MC_GHL", "GHL", "立环刀", image, ["立切", "人工分料"],
        options + ["伺服磨刀"], {**gh, **axis("C", -385, 385, -410, 410)})
add("GHH8", "MC_GHL", "GHH", "水平切片机", "Machine3",
    ["水平片切", "分组分料", "无转刀", "刀架与压架无水平移动"], ["吸盘", "下料分料器"],
    {**gh, **axis("US", 0, 2500, -500, 1000, (-100, 6000))})

add("WCS", "", "WCS", "仓库存储", "", ["入库", "存储", "出库"], [], {})
add("manual-sort", "", "manual", "人工分拣", "", ["人工分拣"], [], {})

# Param_InitMC_VK 837-962. H6 使用皮带 X，不配置旋转平台。
belt = {"Range.X": ["X 平台长度", 3500, 100, 30000]}
for code, options in [
    ("H3", []), ("H5", ["平台皮带"]), ("H6", ["光电自动上料"]),
    ("H7", ["平台皮带", "旋转平台与自动上料", "压辊"]), ("H9", ["平台皮带"]),
]:
    features = ["振动横刀"]
    if code == "H6":
        features += ["皮带输送", "无旋转平台"]
    if code == "H9":
        features += ["压架", "伸缩刀架"]
    add(code, "MC_VK", "VK", "振动横刀机", "Machine4" if code == "H6" else "Machine1",
        features, options + ["双 X 电机", "双挡板"],
        {**(belt if code == "H6" else axis("X", -20, 2350, -3000, 3000)),
         "Range.Y": ["Y 显示长度", 2000, 100, 30000], **axis("Z", -20, 1150, -1300, 1300),
         **speed("X", 5000, 20000), **speed("Z", 5000, 20000)})

# Param_InitMC_CK 963-1067, Param_InitMC_HV 1253-1316
for code in ("GV6", "GVV8"):
    add(code, "MC_CK", "CK", "立切断泡机", "Machine2", ["立切", "断泡"],
        ["上料台", "下料台", "压辊", "伺服磨刀", "来料光电", "右侧上料"],
        {"Range.X": ["X 平台长度", 6000, 100, 30000], "Range.Z": ["Z 显示范围", 1200, 100, 10000],
         **axis("Y", -20, 2200, -100, 1300, (100, 3000)), **speed("X", 40000, 90000), **speed("Y", 40000, 90000)})
for only_v in (False, True):
    add("HV-V" if only_v else "HV", "MC_HV", "HV", "单立刀机" if only_v else "横立刀机",
        "Machine4", ["立刀"] if only_v else ["横刀", "立刀"], ["双 X 电机", "压辊", "右下角定位"],
        {**belt, **axis("Y", -15, 2250, -100, 3000), **speed("X", 10000, 50000),
         **speed("Y", 10000, 50000), **({} if only_v else {
             **axis("Z", 0, 1500, -100, 3000), **speed("Z", 10000, 80000)})})

# Param_InitMC_Group 1380, Param_InitMC_EX_XIE 1395
add("GROUP", "MC_GROUP", "GROUP", "多刀组合切片机", "Group", ["多刀切片"], [],
    {**axis("A", -100, 2000, -300, 4000), "Speed.A.Load": ["平台上料速度", 5000, 1, 50000],
     "Speed.Auto.A": ["自动速度", 10000, 1, 50000], "Gap.PVZ": ["压架与 Z 轴间距", 50, 1, 500]})
add("XIE", "MC_EX_XIE", "XIE", "斜切机", "Slant", ["斜切"], ["刀壳伸缩伺服"],
    {**axis("A1", 1, 359, -30, 400), **axis("A2", 1, 359, -30, 400),
     **speed("C1", 40, 3000, "A1"), **speed("C2", 40, 3000, "A2")})
add("manual", "", "manual", "人工工位", "", ["人工分料", "翻转"], [], {})


def model_catalog(legacy):
    """3D 目录决定型号、显示顺序和图片，已验证的控制参数仍由 V7 定义。"""
    path = Path(__file__).resolve().parents[1] / "frontend/src/components/muye/devices.json"
    catalog = {}
    for device in json.loads(path.read_text(encoding="utf-8")):
        code, kind = device["id"], device["kind"]
        if code in catalog:
            raise ValueError(f"重复的 3D 设备型号 {code}")
        spec = legacy.get(code)
        if spec is None:
            # GHH/GHL 驱动 MYPX 下发，CK 参与断泡路由。仅有外形资料不足以启用这些能力。
            if kind in {"GHH", "GHL", "CK", "manual"}:
                raise ValueError(f"缺少工位类型 {kind} 的设备定义 {code}")
            spec = dict(model=code, family="", kind=kind, functions=[device["tool"]],
                        options=[], parameters={})
        elif kind != spec["kind"]:
            raise ValueError(f"3D 设备 {code} 与原有工位类型不匹配")
        catalog[code] = dict(spec, name=device["title"], image=f"/machines/muye/{code}.webp")
    return catalog | {code: spec for code, spec in legacy.items() if code not in catalog}


MODELS = model_catalog(MODELS)
KINDS = {item["kind"] for item in MODELS.values()}


def validate_model(kind, model):
    if kind not in KINDS or (model and MODELS.get(model, {}).get("kind") != kind):
        raise HTTPException(422, "机型与工位类型不匹配")


def settings(payload):
    validate_model(payload.station_kind, payload.model)
    spec = MODELS.get(payload.model, {})
    if not set(payload.options).issubset(spec.get("options", [])):
        raise HTTPException(422, "机型不支持所选配置")
    fields = spec.get("parameters", {})
    if "下料分料器" not in payload.options and any(k.startswith("Range.US.") for k in payload.parameters):
        raise HTTPException(422, "未选配下料分料器")
    if payload.parameters.keys() - fields.keys():
        raise HTTPException(422, "机型参数不匹配")
    for key, (label, default, low, high) in fields.items():
        value = payload.parameters.get(key, default)
        if not low <= value <= high:
            raise HTTPException(422, f"{label}超出范围 {low} ~ {high}")
        if key.endswith(".From"):
            end = key[:-4] + "To"
            if value >= payload.parameters.get(end, fields[end][1]):
                raise HTTPException(422, f"{label}必须小于上限")
    return json.dumps(dict(model=payload.model, options=payload.options, parameters=payload.parameters),
                      ensure_ascii=False)


def ensure_machine_schema(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS mes_machines (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            station_kind TEXT NOT NULL DEFAULT 'GHL',
            line_code TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'idle' CHECK(status IN ('running', 'idle', 'maintenance', 'down')),
            last_maintenance TEXT NOT NULL DEFAULT '',
            note TEXT NOT NULL DEFAULT '',
            settings TEXT NOT NULL DEFAULT '{}',
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
    """)
    if not any(row[1] == "settings" for row in db.execute("PRAGMA table_info(mes_machines)")):
        db.execute("ALTER TABLE mes_machines ADD COLUMN settings TEXT NOT NULL DEFAULT '{}'")


def machine_record(row):
    data = dict(row)
    data.update(json.loads(data.pop("settings", None) or '{}'))
    return data


def assignments(db):
    return {s["machine_code"]: (row["id"], row["code"], s)
            for row in db.execute("SELECT id,code,stations FROM production_lines")
            for s in json.loads(row["stations"]) if s.get("machine_code")}


def register_station(db, line_code, station):
    # 设备编码最多 60 字符。保留工位编号，重名时不占用已有设备。
    base = f"{line_code[:max(1, 59 - len(station.code))]}-{station.code}"[:60]
    code = base
    number = 1
    while db.execute("SELECT 1 FROM mes_machines WHERE code=?", (code,)).fetchone():
        number += 1
        suffix = f"-{number}"
        code = base[:60 - len(suffix)] + suffix
    db.execute("""
        INSERT INTO mes_machines(code, name, station_kind, line_code, settings)
        VALUES (?, ?, ?, ?, ?)
    """, (code, station.name, station.kind, line_code,
          json.dumps(dict(model=station.model, options=[], parameters={}), ensure_ascii=False)))
    return code


def bind_equipment(db, line, line_id):
    ensure_machine_schema(db)
    current = assignments(db)
    previous = {s["code"]: s for i, _, s in current.values() if i == line_id}
    simulation = db.execute("SELECT 1 FROM simulation_line WHERE line_id=?", (line_id,)).fetchone()
    used = set()
    for s in line.stations:
        validate_model(s.kind, s.model)
        if not s.machine_code and not simulation:
            old = previous.get(s.code)
            # 旧客户端省略绑定时沿用设备。显式清空表示已解除原绑定。
            if ("machine_code" not in s.model_fields_set and old and old["kind"] == s.kind
                    and old.get("model", "") == s.model):
                s.machine_code = old["machine_code"]
            else:
                s.machine_code = register_station(db, line.code, s)
        if not s.machine_code:
            continue
        code = s.machine_code
        if code in used or (code in current and current[code][0] != line_id):
            raise HTTPException(409, f"设备 {code} 已绑定其他工位")
        row = db.execute("SELECT * FROM mes_machines WHERE code=?", (code,)).fetchone()
        if not row:
            raise HTTPException(422, f"台账中没有设备 {code}")
        info = machine_record(row)
        if info["station_kind"] != s.kind or info.get("model", "") != s.model:
            raise HTTPException(422, f"工位 {s.code} 与设备 {code} 的机型不一致")
        used.add(code)
        old = current.get(code)
        name = s.name if old and info["name"] == old[2]["name"] else info["name"]
        if info["line_code"] != line.code or name != info["name"]:
            db.execute("UPDATE mes_machines SET line_code=?, name=?, updated_at=CURRENT_TIMESTAMP WHERE code=?",
                       (line.code, name, code))
    for old in previous.values():
        if old["machine_code"] not in used:
            db.execute("UPDATE mes_machines SET line_code='', updated_at=CURRENT_TIMESTAMP WHERE code=?",
                       (old["machine_code"],))


def dispatch_stations(db, line):
    for s in line["stations"]:
        if not s.get("machine_code"):
            continue
        row = db.execute("SELECT * FROM mes_machines WHERE code=?", (s["machine_code"],)).fetchone()
        if not row:
            raise HTTPException(409, "设备已移除，请检查产线")
        info = machine_record(row)
        if info["station_kind"] != s["kind"] or info.get("model", "") != s.get("model", ""):
            raise HTTPException(409, "设备机型已变更，请检查产线")
        s["machine_status"] = info["status"]
        s["parameters"] = info.get("parameters", {})
        s["options"] = info.get("options", [])
    return line


def validate_graph(stations):
    if all(s.outputs is None for s in stations):
        return
    neighbors = {s.code: set() for s in stations}
    for station in stations:
        targets = station.outputs
        if targets is None or len(targets) != len(set(targets)):
            raise HTTPException(422, "请检查工位传送带是否完整或重复")
        for target in targets:
            if target == station.code or target not in neighbors:
                raise HTTPException(422, f"工位 {station.code} 的传送带无效")
            neighbors[station.code].add(target)
            neighbors[target].add(station.code)
    found = {stations[0].code}
    pending = list(found)
    while pending:
        new = neighbors[pending.pop()] - found
        found.update(new)
        pending.extend(new)
    if len(found) != len(stations):
        raise HTTPException(422, "存在未连接的工位，请补充传送带")


def station_path(stations, kinds):
    """旧产线保持工位顺序。显式拓扑仅沿可用节点查找可达工位，优先总转送距离最短的组合。"""
    available = {s["code"]: s for s in stations
                 if s["enabled"] and s.get("machine_status") not in ("down", "maintenance")}
    paths = {None: (0, [])}
    distances = {None: dict.fromkeys(available, 0)}
    for number, kind in enumerate(kinds, 1):
        candidates = [code for code, s in available.items() if s["kind"] == kind]
        if not candidates:
            label = "人工" if kind == "manual" else kind
            raise HTTPException(422, f"产线缺少可用的{label}工位，请检查设备状态和配置")
        following = {}
        for start, (cost, path) in paths.items():
            if start not in distances:
                if available[start].get("outputs") is None:
                    distances[start] = distances[None]
                else:
                    reach = {start: 0}
                    queue = [start]
                    for here in queue:
                        for target in available[here]["outputs"]:
                            if target in available and target not in reach:
                                reach[target] = reach[here] + 1
                                queue.append(target)
                    distances[start] = reach
            for dest in candidates:
                if dest not in distances[start]:
                    continue
                total = cost + distances[start][dest]
                if dest not in following or following[dest][0] > total:
                    following[dest] = (total, path + [available[dest]])
        if not following:
            raise HTTPException(422, f"第 {number} 道工序无法到达 {kind} 工位，请检查传送带方向和设备状态")
        paths = following
    return min(paths.values(), key=lambda p: p[0])[1]
