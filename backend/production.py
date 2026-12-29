import json
import sqlite3
from typing import Literal

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field

from equipment import bind_equipment, dispatch_stations, validate_graph, station_path
from workspace import Name, RoutingDevice, RoutingMypxRequest, RoutingStep, build_routing_mypx, database, vertical_cut_groups
from execution import TASK_TRANSITIONS, machine_states, task_availability, task_machines, write_task, change_machine
from workspace import allocation_excess, foam_counts, mypx_paths


router = APIRouter(prefix="/api/production")
StationKind = Literal["GHH", "GHL", "manual", "CK", "VK", "HV", "GROUP", "XIE", "WCS"]


PortSide = Literal["top", "right", "bottom", "left"]


class Station(BaseModel):
    code: Name
    name: Name
    kind: StationKind
    model: str = ""
    machine_code: str = Field(default="", max_length=60)
    x: int = Field(default=0, ge=0, le=12000)
    y: int = Field(default=0, ge=0, le=12000)
    outputs: list[Name] | None = Field(default=None, max_length=29)
    output_ports: list[tuple[PortSide, PortSide] | None] | None = Field(default=None, max_length=29)
    output_roles: list[Literal["in", "out"] | None] | None = Field(default=None, max_length=29)
    enabled: bool = True
    reverse_feed: bool = False
    return_material: bool = False


class ProductionLine(BaseModel):
    code: Name
    name: Name
    stations: list[Station] = Field(min_length=1, max_length=30)
    revision: int = Field(default=1, ge=1)


class ProductionRun(BaseModel):
    # 下发只接收工序版本，禁止客户端覆盖排产和工位。
    model_config = {"extra": "forbid"}
    plan_id: int = Field(gt=0)
    mode: Literal["program", "manual"] = "program"


class TaskEvent(BaseModel):
    version: int = Field(ge=0)
    status: Literal["running", "completed", "failed", "paused"]
    operator: Name
    quantity: int | None = Field(default=None, ge=0)
    note: str = Field(default="", max_length=1000)
    part_quantities: list[int] | None = None


class MachineEvent(BaseModel):
    version: int = Field(ge=0)
    status: Literal["idle", "maintenance", "down"]
    operator: Name
    note: Name


def as_line(row):
    return {**dict(row), "stations": json.loads(row["stations"])}


def find_line(db, line_id):
    row = db.execute("SELECT * FROM production_lines WHERE id = ?", (line_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "找不到产线")
    return {**as_line(row), "simulation": bool(db.execute("SELECT 1 FROM simulation_line WHERE line_id=?", (line_id,)).fetchone())}


@router.get("/lines")
def list_lines():
    with database() as db:
        return [as_line(row) for row in db.execute("""
            SELECT *, id IN (SELECT line_id FROM simulation_line) AS simulation
            FROM production_lines ORDER BY simulation, code
        """)]


@router.post("/lines", status_code=201)
def create_line(line: ProductionLine):
    return save_line(line)


@router.put("/lines/{line_id}")
def update_line(line_id: int, line: ProductionLine):
    return save_line(line, line_id)


def save_line(line, line_id=None):
    if len({station.code.casefold() for station in line.stations}) != len(line.stations):
        raise HTTPException(422, "同一产线内的工位编号必须唯一")
    validate_graph(line.stations)
    for station in line.stations:
        if station.output_roles is not None and len(station.output_roles) != len(station.outputs or []):
            raise HTTPException(422, f"工位 {station.code} 的双向口设置与连线数量不一致")
        if station.output_ports is not None and len(station.output_ports) != len(station.outputs or []):
            raise HTTPException(422, f"工位 {station.code} 的连接点与连线数量不一致")
    try:
        with database() as db:
            db.execute("BEGIN IMMEDIATE")
            bind_equipment(db, line, line_id)
            stations = json.dumps([station.model_dump() for station in line.stations], ensure_ascii=False)
            if line_id is None:
                line_id = db.execute(
                    "INSERT INTO production_lines(code, name, stations) VALUES (?, ?, ?)",
                    (line.code, line.name, stations),
                ).lastrowid
            else:
                if db.execute("""
                    SELECT 1 FROM production_runs r JOIN production_tasks t ON t.run_id=r.id
                    WHERE r.line_id=? AND t.status!='completed' LIMIT 1
                """, (line_id,)).fetchone():
                    raise HTTPException(409, "产线仍有未完成任务，暂不能修改产线配置")
                result = db.execute(
                    """UPDATE production_lines SET code = ?, name = ?, stations = ?, revision = revision + 1
                       WHERE id = ? AND revision = ?""",
                    (line.code, line.name, stations, line_id, line.revision),
                )
                if not result.rowcount:
                    find_line(db, line_id)
                    raise HTTPException(409, "产线配置已更新，请重新打开后编辑")
            return find_line(db, line_id)
    except sqlite3.IntegrityError as issue:
        raise HTTPException(409, "产线编号已存在") from issue


def plan_task_specs(snapshot, line):
    if snapshot.get("static_plan"):
        from static_routing import static_specs
        yield from static_specs(snapshot, line)
        return
    if not line.get("simulation"):
        raise HTTPException(409, "历史工序未经过产线自检，请选择拓扑产线并重新生成工序")
    steps = [RoutingStep.model_validate(item) for item in snapshot["steps"]]
    kinds = ["GHH" if s.operation == "片切" else "GHL" if s.operation.startswith("立切") else "manual"
             for s in steps]
    path = station_path(line["stations"], kinds)
    for index, (step, station, kind) in enumerate(zip(steps, path, kinds)):
        if kind == "manual":
            yield station, step.operation, step.target, step.instructions, None
            continue
        previews = step.previews or []
        if not previews or any(not preview.cuts for preview in previews):
            raise HTTPException(422, f"工序「{step.operation}」缺少刀位")
        for preview_index, preview in enumerate(previews):
            target = preview.target or step.target
            groups = vertical_cut_groups(preview.cuts) if kind == "GHL" else [preview.cuts]
            for group_index, cuts in enumerate(groups):
                location = target
                if kind == "GHL":
                    positions = "、".join(str(position) for position in dict.fromkeys(cut.position for cut in cuts))
                    location = f"{target} · {'XYZ'[cuts[0].axis]} = {positions} mm"
                export = RoutingMypxRequest(
                    job_id=snapshot["job_id"], foam_index=snapshot["foam_index"], step_number=index + 2,
                    step=step, device=RoutingDevice.model_validate(station),
                    preview_index=preview_index, group_index=group_index,
                )
                yield station, step.operation, location, step.instructions, export


def check_workpiece(db, workpiece):
    row = db.execute("SELECT id FROM production_runs WHERE workpiece = ?", (workpiece,)).fetchone()
    if row:
        raise HTTPException(409, f"该工件已有任务批次 #{row['id']}，请在任务列表查看")


def check_dispatch(db, request):
    # 工件号可以修改，同一排图的同一块泡体只能下发一次，包括另存的工序版本。
    row = db.execute("""
        SELECT p.job_id, j.batch_id, json_extract(p.data,'$.foam_index') AS foam_index
        FROM routing_plans p JOIN nesting_checks c ON c.job_id=p.job_id
        JOIN jobs j ON j.id=p.job_id WHERE p.id=?
    """, (request.plan_id,)).fetchone()
    if not row:
        raise HTTPException(409, "请先核对工序对应的排料结果")
    if allocation_excess(db, row["batch_id"]):
        raise HTTPException(409, "排料超出订单需求，请先在订单进度中处理冲突")
    # 补排和历史排料也按订单追溯，只有唯一生效产线才允许下发。
    lines = db.execute("""
        SELECT DISTINCT json_extract(s.data, '$.line_id') AS line_id
        FROM schedules s, json_each(s.data, '$.work_orders') w
        WHERE s.state='released' AND json_extract(w.value, '$.batch_id')=?
    """, (row["batch_id"],)).fetchall()
    if len(lines) != 1:
        raise HTTPException(409, "订单未绑定唯一生效产线，请检查订单排产")
    run = db.execute("""
        SELECT r.id FROM production_runs r JOIN routing_plans p ON p.id=r.plan_id
        WHERE p.job_id=? AND json_extract(p.data,'$.foam_index')=?
    """, (row["job_id"], row["foam_index"])).fetchone()
    if run:
        raise HTTPException(409, f"该泡体已下发任务批次 #{run['id']}")
    return lines[0]["line_id"]


@router.post("/runs", status_code=201)
def create_run(request: ProductionRun):
    with database() as db:
        line = dispatch_stations(db, find_line(db, check_dispatch(db, request)))
        plan = db.execute("SELECT data FROM routing_plans WHERE id = ?", (request.plan_id,)).fetchone()
        if plan is None:
            raise HTTPException(404, "找不到已保存的工序")
    snapshot = json.loads(plan["data"])
    workpiece = f"N-{snapshot['job_id']}-{snapshot['foam_index'] + 1}"
    specifications = list(plan_task_specs(snapshot, line))
    tasks = []
    for station, action, target, instructions, export in specifications:
        filename, data = None, None
        if export and request.mode == "program" and not line.get("simulation"):
            try:
                filename, data = build_routing_mypx(snapshot["foam"], export)
            except HTTPException as issue:
                raise HTTPException(issue.status_code, f"「{action} · {target}」{issue.detail}") from issue
        tasks.append((json.dumps(station, ensure_ascii=False), action, target, instructions, filename, data))

    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        check_workpiece(db, workpiece)
        if check_dispatch(db, request) != line["id"]:
            raise HTTPException(409, "排产已变更，请重新下发")
        current = dispatch_stations(db, find_line(db, line["id"]))
        if current["revision"] != line["revision"] or current["stations"] != line["stations"]:
            raise HTTPException(409, "产线配置已更新，请重新下发")
        run_id = db.execute(
            """INSERT INTO production_runs(line_id, plan_id, workpiece, line_code, line_name, execution_mode)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (line["id"], request.plan_id, workpiece, line["code"], line["name"], request.mode),
        ).lastrowid
        predecessor = None
        for sequence, task in enumerate(tasks, 1):
            predecessor = db.execute(
                """INSERT INTO production_tasks
                   (run_id, sequence, predecessor_id, station, action, target, instructions, mypx_name, mypx_data)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (run_id, sequence, predecessor, *task),
            ).lastrowid
    return {"id": run_id, "task_count": len(tasks), "mode": request.mode}


TASK_SELECT = """
SELECT EXISTS(SELECT 1 FROM simulation_line s WHERE s.line_id=r.line_id AND s.enabled=1) AS auto_managed,
       t.id, t.run_id, j.batch_id, t.sequence, t.predecessor_id, t.station, t.action, t.target, t.instructions,
       t.status, t.version, t.mypx_name, r.workpiece, r.plan_id, r.line_id, r.line_code, r.line_name, r.execution_mode,
       p.status AS predecessor_status, e.status AS receipt_status, e.operator AS receipt_operator,
       e.created AS receipt_created, e.quantity AS receipt_quantity, e.note AS receipt_note
FROM production_tasks t
JOIN production_runs r ON r.id = t.run_id
JOIN routing_plans route ON route.id=r.plan_id JOIN jobs j ON j.id=route.job_id
LEFT JOIN production_tasks p ON p.id = t.predecessor_id
LEFT JOIN production_task_events e ON e.id = (
    SELECT id FROM production_task_events WHERE task_id = t.id
    ORDER BY id DESC LIMIT 1
)
"""


def line_queue(db):
    # 按实际下发产线分组。已开工的订单持续占线，直到该线同单任务全部结束。
    rows = db.execute("""
        WITH dates AS (
            SELECT json_extract(w.value,'$.batch_id') AS batch_id,
                   MIN(julianday(json_extract(w.value,'$.start'))) AS planned
            FROM schedules s, json_each(s.data,'$.work_orders') w
            WHERE s.state='released' GROUP BY 1
        )
        SELECT r.line_id,j.batch_id, MAX(t.status='running') AS running,
               MAX(e.id) AS started, MIN(r.id) AS first_run, dates.planned
        FROM production_runs r JOIN routing_plans p ON p.id=r.plan_id
        JOIN jobs j ON j.id=p.job_id JOIN production_tasks t ON t.run_id=r.id
        LEFT JOIN production_task_events e ON e.task_id=t.id AND e.status='running'
        LEFT JOIN dates ON dates.batch_id=j.batch_id
        LEFT JOIN active_line_orders a ON a.line_id=r.line_id
        WHERE r.id IN (SELECT run_id FROM production_tasks WHERE status!='completed')
        GROUP BY r.line_id,j.batch_id
        ORDER BY r.line_id, (a.batch_id=j.batch_id) DESC, running DESC, started IS NULL, started DESC,
                 dates.planned IS NULL, dates.planned, first_run
    """)
    queues = {}
    for row in rows:
        queue = queues.setdefault(row["line_id"], {})
        queue[row["batch_id"]] = len(queue) + 1
    return queues


def as_task(row, queues, machines):
    task = dict(row)
    task["station"] = json.loads(task["station"])
    machine = machines.get(task["station"].get("machine_code"))
    if machine:
        task["station"]["machine_status"] = machine["status"]
    task["queue_position"] = queues.get(task["line_id"], {}).get(task["batch_id"])
    task["blocked_reason"], task["device_issue"] = task_availability(task, machines)
    task["ready"] = not task["blocked_reason"]
    task["transitions"] = TASK_TRANSITIONS[task["status"]] if task["ready"] and not task["auto_managed"] else ()
    return task


def final_task_parts(db, task):
    if db.execute("SELECT 1 FROM production_tasks WHERE predecessor_id=?", (task["id"],)).fetchone():
        return []
    record = db.execute("SELECT data FROM routing_plans WHERE id=?", (task["plan_id"],)).fetchone()
    foam = json.loads(record["data"])["foam"]
    totals = foam_counts(foam)
    return [{"key": key, "planned": quantity} for key, quantity in sorted(totals.items())]


def unissued_plans(db):
    # 同一工件可另存多个工序版本。执行任一版本后，其他版本也不能再次下发。
    for row in db.execute("""
        SELECT p.id, p.job_id, j.batch_id, json_extract(p.data,'$.foam_index') AS idx,
               json_extract(p.data,'$.static_plan') AS plan
        FROM routing_plans p JOIN jobs j ON j.id=p.job_id
        JOIN nesting_checks c ON c.job_id=p.job_id
        WHERE json_type(p.data,'$.static_plan')='object' AND NOT EXISTS (
            SELECT 1 FROM production_runs r JOIN routing_plans used ON r.plan_id=used.id
            WHERE used.job_id=p.job_id AND json_extract(used.data,'$.foam_index')=json_extract(p.data,'$.foam_index')
        ) ORDER BY p.id DESC
    """):
        plan = json.loads(row["plan"])
        yield {"id": row["id"], "job_id": row["job_id"], "foam_index": row["idx"], "batch_id": row["batch_id"],
               "workpiece": f"N-{row['job_id']}-{row['idx'] + 1}", "line_id": plan["line_id"],
               "revision": plan["revision"], "tasks": plan["tasks"]}


@router.get("/execution")
def execution_board():
    exporter, library = mypx_paths()
    with database() as db:
        db.execute("BEGIN")
        lines = [as_line(row) for row in db.execute("""
            SELECT * FROM production_lines WHERE id NOT IN (SELECT line_id FROM simulation_line)
            ORDER BY code
        """)]
        machines = machine_states(db)
        queues = line_queue(db)
        rows = db.execute(TASK_SELECT + """
            WHERE r.line_id NOT IN (SELECT line_id FROM simulation_line) ORDER BY r.id DESC, t.sequence
        """)
        return {"lines": lines, "machines": machines, "plans": list(unissued_plans(db)),
                "tasks": [as_task(row, queues, machines) for row in rows],
                "mypx_available": exporter.is_file() and library.is_dir()}


@router.get("/machines/{code:path}/events")
def machine_events(code: str):
    with database() as db:
        db.execute("BEGIN")
        machine = machine_states(db).get(code)
        if not machine:
            raise HTTPException(404, "设备不存在")
        return [dict(row) for row in db.execute("""
            SELECT * FROM production_machine_events WHERE machine_id=? ORDER BY id DESC LIMIT 100
        """, (machine["id"],))]


@router.post("/machines/{code:path}/events")
def record_machine_event(code: str, event: MachineEvent):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        change_machine(db, code, event.status, event.operator, event.note, event.version)
        return machine_states(db)[code]


@router.get("/tasks")
def list_tasks(line_id: int | None = None):
    with database() as db:
        db.execute("BEGIN")
        queues = line_queue(db)
        machines = machine_states(db)
        rows = db.execute(
            TASK_SELECT + " WHERE (? IS NULL OR r.line_id = ?) ORDER BY r.id DESC, t.sequence",
            (line_id, line_id),
        )
        return [as_task(row, queues, machines) for row in rows]


@router.get("/tasks/{task_id}")
def read_task(task_id: int):
    with database() as db:
        db.execute("BEGIN")
        row = db.execute(TASK_SELECT + " WHERE t.id = ?", (task_id,)).fetchone()
        if row is None:
            raise HTTPException(404, "找不到产线任务")
        events = [dict(event) for event in db.execute(
            "SELECT id, status, operator, quantity, note, created FROM production_task_events WHERE task_id = ? ORDER BY id",
            (task_id,),
        )]
        task = as_task(row, line_queue(db), machine_states(db))
        from mes_ext import offcuts_for_run
        run_offcuts, run_collected = offcuts_for_run(db, task["run_id"])
        return {**task, "events": events, "receipt_parts": final_task_parts(db, task),
                "run_offcuts": run_offcuts, "run_offcuts_collected": run_collected}


@router.get("/tasks/{task_id}/mypx")
def download_task_mypx(task_id: int):
    with database() as db:
        task = db.execute("SELECT mypx_name, mypx_data FROM production_tasks WHERE id = ?", (task_id,)).fetchone()
        if not task or not task["mypx_name"]:
            raise HTTPException(404, "该任务没有 MYPX 文件")
    return Response(task["mypx_data"], media_type="application/octet-stream",
                    headers={"Content-Disposition": f'attachment; filename="{task["mypx_name"]}"'})


@router.post("/tasks/{task_id}/events")
def record_task_event(task_id: int, event: TaskEvent):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        if db.execute("""SELECT 1 FROM production_tasks t JOIN production_runs r ON r.id=t.run_id
                         JOIN simulation_line s ON s.line_id=r.line_id
                         WHERE t.id=? AND s.enabled=1""", (task_id,)).fetchone():
            raise HTTPException(409, "请先暂停模拟产线再手动报工")
        collected = apply_event(db, task_id, event)
    task = read_task(task_id)
    task["collected_offcuts"] = collected
    return task


def apply_event(db, task_id, event):
    # 模拟和人工共用前置工序校验、乐观锁和末工序报工逻辑。
    note = event.note.strip()
    if event.status != "completed" and (event.quantity is not None or event.part_quantities is not None):
        raise HTTPException(422, "仅完工时可填写合格数量")
    row = db.execute(TASK_SELECT + " WHERE t.id = ?", (task_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "找不到产线任务")
    machines = machine_states(db)
    task = as_task(row, line_queue(db), machines)
    if task["version"] != event.version:
        raise HTTPException(409, "任务状态已更新，请刷新任务详情")
    if not task["ready"] or event.status not in TASK_TRANSITIONS[task["status"]]:
        raise HTTPException(409, task["blocked_reason"] or "当前任务状态不允许执行该操作")
    if event.status == "failed" and not note:
        raise HTTPException(422, "请填写异常原因")
    if event.status == "paused" and not note:
        raise HTTPException(422, "请填写异常处理结果" if task["status"] == "failed" else "请填写暂停原因")
    parts = final_task_parts(db, task) if event.status == "completed" else []
    if parts and event.part_quantities is None:
        raise HTTPException(422, "泡体最后一道工序需要按零件填写实际合格件数")
    receipts = None
    if event.part_quantities is not None:
        if not parts or len(parts) != len(event.part_quantities) or any(
            actual < 0 or actual > part["planned"] for part, actual in zip(parts, event.part_quantities)
        ):
            raise HTTPException(422, "请按泡体最后一道工序的零件明细填写实际合格件数")
        receipts = [{"key": part["key"], "quantity": actual} for part, actual in zip(parts, event.part_quantities)]
    quantity = sum(part["quantity"] for part in receipts) if receipts is not None else event.quantity
    task_machines(db, task, machines, event.status, event.operator, note)
    event_id = write_task(db, task, event.status, event.operator, note, quantity)
    # 和开工、回执同事务更新。一个泡体做完时，同单其他泡体仍可能占用产线。
    if event.status == "running":
        db.execute("INSERT OR IGNORE INTO active_line_orders(line_id,batch_id) VALUES(?,?)",
                   (task["line_id"], task["batch_id"]))
    elif event.status == "completed":
        db.execute("""
            DELETE FROM active_line_orders WHERE line_id=? AND batch_id=? AND NOT EXISTS (
                SELECT 1 FROM production_runs r JOIN production_tasks t ON t.run_id=r.id
                JOIN routing_plans p ON p.id=r.plan_id JOIN jobs j ON j.id=p.job_id
                WHERE r.line_id=active_line_orders.line_id AND j.batch_id=active_line_orders.batch_id
                  AND t.status!='completed'
            )
        """, (task["line_id"], task["batch_id"]))
    # 工序回执和逐件合格数量一起保存，事务失败时不会留下半条完工记录。
    if receipts is not None:
        db.execute("INSERT INTO production_part_receipts(event_id, data) VALUES(?,?)",
                   (event_id, json.dumps(receipts, ensure_ascii=False)))
    if event.status == "completed":
        # 泡体最后一道工序完工：自动把切割剩余的可用余料收入余料管理。
        from mes_ext import collect_offcuts_after_final_task
        return collect_offcuts_after_final_task(db, task_id)
