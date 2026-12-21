import json
import sqlite3
from collections import Counter
from typing import Literal

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field

from workspace import Name, RoutingDevice, RoutingMypxRequest, RoutingStep, build_routing_mypx, database, vertical_cut_groups
from orders import part_key


router = APIRouter(prefix="/api/production")
StationKind = Literal["GHH", "GHL", "manual"]


class Station(BaseModel):
    code: Name
    name: Name
    kind: StationKind
    enabled: bool = True
    reverse_feed: bool = False
    return_material: bool = False


class ProductionLine(BaseModel):
    code: Name
    name: Name
    stations: list[Station] = Field(min_length=1, max_length=30)
    revision: int = Field(default=1, ge=1)


class ProductionRun(BaseModel):
    line_id: int = Field(gt=0)
    plan_id: int = Field(gt=0)
    workpiece: Name
    assignments: dict[StationKind, Name] = Field(default_factory=dict)


class TaskEvent(BaseModel):
    version: int = Field(ge=0)
    status: Literal["running", "completed", "failed"]
    operator: Name
    quantity: int | None = Field(default=None, ge=0)
    note: str = Field(default="", max_length=1000)
    part_quantities: list[int] | None = None


def as_line(row):
    return {**dict(row), "stations": json.loads(row["stations"])}


def find_line(db, line_id):
    row = db.execute("SELECT * FROM production_lines WHERE id = ?", (line_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "找不到产线")
    return as_line(row)


@router.get("/lines")
def list_lines():
    with database() as db:
        return [as_line(row) for row in db.execute("SELECT * FROM production_lines ORDER BY code")]


@router.post("/lines", status_code=201)
def create_line(line: ProductionLine):
    return save_line(line)


@router.put("/lines/{line_id}")
def update_line(line_id: int, line: ProductionLine):
    return save_line(line, line_id)


def save_line(line, line_id=None):
    if len({station.code.casefold() for station in line.stations}) != len(line.stations):
        raise HTTPException(422, "同一产线内的工位编号必须唯一")
    stations = json.dumps([station.model_dump() for station in line.stations], ensure_ascii=False)
    try:
        with database() as db:
            if line_id is None:
                line_id = db.execute(
                    "INSERT INTO production_lines(code, name, stations) VALUES (?, ?, ?)",
                    (line.code, line.name, stations),
                ).lastrowid
            else:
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


def plan_task_specs(snapshot, line, request):
    selected = {
        station["kind"]: station for station in line["stations"]
        if station["enabled"] and request.assignments.get(station["kind"]) == station["code"]
    }
    for index, saved_step in enumerate(snapshot["steps"]):
        step = RoutingStep.model_validate(saved_step)
        kind = "GHH" if step.operation == "片切" else "GHL" if step.operation.startswith("立切") else "manual"
        station = selected.get(kind)
        if not station:
            label = "人工" if kind == "manual" else kind
            raise HTTPException(422, f"请为工序「{step.operation}」选择启用的{label}工位")
        if kind == "manual":
            yield station, step, step.target, None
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
                yield station, step, location, export


def check_workpiece(db, workpiece):
    row = db.execute("SELECT id FROM production_runs WHERE workpiece = ?", (workpiece,)).fetchone()
    if row:
        raise HTTPException(409, f"该工件已有任务批次 #{row['id']}，请在任务列表查看")


@router.post("/runs", status_code=201)
def create_run(request: ProductionRun):
    with database() as db:
        line = find_line(db, request.line_id)
        check_workpiece(db, request.workpiece)
        plan = db.execute("SELECT data FROM routing_plans WHERE id = ?", (request.plan_id,)).fetchone()
    if plan is None:
        raise HTTPException(404, "找不到已保存的工序")
    snapshot = json.loads(plan["data"])
    specifications = list(plan_task_specs(snapshot, line, request))
    tasks = []
    for station, step, target, export in specifications:
        filename, data = None, None
        if export:
            try:
                filename, data = build_routing_mypx(snapshot["foam"], export)
            except HTTPException as issue:
                raise HTTPException(issue.status_code, f"「{step.operation} · {target}」{issue.detail}") from issue
        tasks.append((json.dumps(station, ensure_ascii=False), step.operation, target, step.instructions, filename, data))

    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        check_workpiece(db, request.workpiece)
        if find_line(db, line["id"])["revision"] != line["revision"]:
            raise HTTPException(409, "产线配置已更新，请重新选择工位")
        run_id = db.execute(
            """INSERT INTO production_runs(line_id, plan_id, workpiece, line_code, line_name)
               VALUES (?, ?, ?, ?, ?)""",
            (line["id"], request.plan_id, request.workpiece, line["code"], line["name"]),
        ).lastrowid
        predecessor = None
        for sequence, task in enumerate(tasks, 1):
            predecessor = db.execute(
                """INSERT INTO production_tasks
                   (run_id, sequence, predecessor_id, station, action, target, instructions, mypx_name, mypx_data)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (run_id, sequence, predecessor, *task),
            ).lastrowid
    return {"id": run_id, "task_count": len(tasks)}


TASK_SELECT = """
SELECT t.id, t.run_id, t.sequence, t.predecessor_id, t.station, t.action, t.target, t.instructions,
       t.status, t.version, t.mypx_name, r.workpiece, r.plan_id, r.line_id, r.line_code, r.line_name,
       p.status AS predecessor_status, e.status AS receipt_status, e.operator AS receipt_operator,
       e.created AS receipt_created, e.quantity AS receipt_quantity, e.note AS receipt_note
FROM production_tasks t
JOIN production_runs r ON r.id = t.run_id
LEFT JOIN production_tasks p ON p.id = t.predecessor_id
LEFT JOIN production_task_events e ON e.id = (
    SELECT id FROM production_task_events WHERE task_id = t.id AND status IN ('completed', 'failed')
    ORDER BY id DESC LIMIT 1
)
"""


def as_task(row):
    task = dict(row)
    task["station"] = json.loads(task["station"])
    task["ready"] = task["predecessor_id"] is None or task["predecessor_status"] == "completed"
    return task


def final_task_parts(db, task):
    if db.execute("SELECT 1 FROM production_tasks WHERE predecessor_id=?", (task["id"],)).fetchone():
        return []
    record = db.execute("SELECT data FROM routing_plans WHERE id=?", (task["plan_id"],)).fetchone()
    foam = json.loads(record["data"])["foam"]
    totals = Counter()
    for section in foam["sections"]:
        for layer in section["layers"]:
            for piece in layer["parts"]:
                key = part_key(piece["order_no"], piece.get("part_no"), foam["material"],
                               piece["l"], piece["w"], layer["thickness"])
                totals[key] += layer["repeat"]
    return [{"key": key, "planned": quantity} for key, quantity in sorted(totals.items())]


@router.get("/tasks")
def list_tasks(line_id: int | None = None):
    with database() as db:
        rows = db.execute(
            TASK_SELECT + " WHERE (? IS NULL OR r.line_id = ?) ORDER BY r.id DESC, t.sequence",
            (line_id, line_id),
        )
        return [as_task(row) for row in rows]


@router.get("/tasks/{task_id}")
def read_task(task_id: int):
    with database() as db:
        row = db.execute(TASK_SELECT + " WHERE t.id = ?", (task_id,)).fetchone()
        if row is None:
            raise HTTPException(404, "找不到产线任务")
        events = [dict(event) for event in db.execute(
            "SELECT id, status, operator, quantity, note, created FROM production_task_events WHERE task_id = ? ORDER BY id",
            (task_id,),
        )]
        task = as_task(row)
        return {**task, "events": events, "receipt_parts": final_task_parts(db, task)}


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
    note = event.note.strip()
    if event.status == "failed" and not note:
        raise HTTPException(422, "请填写异常原因")
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute(TASK_SELECT + " WHERE t.id = ?", (task_id,)).fetchone()
        if row is None:
            raise HTTPException(404, "找不到产线任务")
        task = as_task(row)
        if task["version"] != event.version:
            raise HTTPException(409, "任务状态已更新，请刷新任务详情")
        allowed = {"pending": {"running"}, "running": {"completed", "failed"}, "failed": {"running"}}
        if not task["ready"] or event.status not in allowed.get(task["status"], set()):
            raise HTTPException(409, "当前任务状态或前置任务不允许执行该操作")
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
        db.execute("UPDATE production_tasks SET status = ?, version = version + 1 WHERE id = ?", (event.status, task_id))
        saved = db.execute(
            "INSERT INTO production_task_events(task_id, status, operator, quantity, note) VALUES (?, ?, ?, ?, ?)",
            (task_id, event.status, event.operator, quantity if event.status == "completed" else None, note),
        )
        # 工序回执和逐件合格数量一起保存，事务失败时不会留下半条完工记录。
        if receipts is not None:
            db.execute("INSERT INTO production_part_receipts(event_id, data) VALUES(?,?)",
                       (saved.lastrowid, json.dumps(receipts, ensure_ascii=False)))
    return read_task(task_id)
