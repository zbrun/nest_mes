import json
from datetime import datetime, timedelta, timezone
from math import prod

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from workspace import Millimeters, Name, database

router = APIRouter(prefix="/api")

class Component(BaseModel):
    order_no: Name
    part_no: Name
    material: Name
    length_mm: Millimeters
    width_mm: Millimeters
    height_mm: Millimeters
    quantity_per_set: int = Field(gt=0, le=100_000)


class Bom(BaseModel):
    version: Name
    sets: int = Field(gt=0, le=100_000)
    components: list[Component] = Field(min_length=1, max_length=500)


class BatchDemand(BaseModel):
    batch_id: int = Field(gt=0)
    bom_id: int | None = None
    minutes: int = Field(gt=0, le=1440)
    due: datetime | None = None
    priority: int = Field(default=0, ge=0, le=100)


class Schedule(BaseModel):
    line_id: int = Field(gt=0)
    start: datetime
    shift_minutes: int = Field(gt=0, le=1440)
    batches: list[BatchDemand] = Field(min_length=1, max_length=100)


class Approval(BaseModel):
    approver: Name


class Revision(Schedule):
    reason: Name


def demand_rows(db, batch_id, bom_id=None):
    batch = db.execute("SELECT data FROM batches WHERE id = ?", (batch_id,)).fetchone()
    if batch is None:
        raise HTTPException(404, "订单批次不存在")
    if bom_id is None:
        return json.loads(batch["data"])
    bom = db.execute("SELECT data FROM batch_boms WHERE id = ? AND batch_id = ?", (bom_id, batch_id)).fetchone()
    if bom is None:
        raise HTTPException(404, "该批次的 BOM 版本不存在")
    return json.loads(bom["data"])["lines"]


@router.get("/batches/{batch_id}/bom")
def list_boms(batch_id: int):
    with database() as db:
        demand_rows(db, batch_id)
        return [{"id": row["id"], "batch_id": batch_id, "version": row["version"], **json.loads(row["data"])}
                for row in db.execute("SELECT * FROM batch_boms WHERE batch_id=? ORDER BY id DESC", (batch_id,))]


@router.post("/batches/{batch_id}/bom", status_code=201)
def save_bom(batch_id: int, bom: Bom):
    with database() as db:
        order_numbers = {line["order_no"] for line in demand_rows(db, batch_id)}
        if any(part.order_no not in order_numbers for part in bom.components):
            raise HTTPException(422, "BOM 组件必须关联该批次的订单号")
        # 保存展开后的需求，并保留订单号和零件编号，后续版本不会改写此记录。
        lines = [dict(part.model_dump(), quantity=part.quantity_per_set * bom.sets) for part in bom.components]
        if any(line["quantity"] > 100_000 for line in lines):
            raise HTTPException(422, "单个组件展开后不能超过 100000 件")
        data = {"sets": bom.sets, "lines": lines}
        cursor = db.execute(
            "INSERT OR IGNORE INTO batch_boms(batch_id,version,data) VALUES(?,?,?)",
            (batch_id, bom.version, json.dumps(data, ensure_ascii=False)),
        )
        if not cursor.rowcount:
            raise HTTPException(409, "该 BOM 版本已存在")
        return {"id": cursor.lastrowid, "version": bom.version, **data}


def size(line):
    return line["length_mm"], line["width_mm"], line["height_mm"]


def check_materials(db, lines):
    stocks = [json.loads(row["data"]) for row in db.execute("SELECT data FROM stock ORDER BY code")]
    reports = []
    for material in sorted({line["material"] for line in lines}):
        required = [line for line in lines if line["material"] == material]
        available = [item for item in stocks if item["material"] == material]
        demand = sum(prod(size(line)) * line["quantity"] for line in required)
        volume = sum(prod(size(item)) * item["quantity"] for item in available)
        # 厚度方向不能旋转；长宽允许互换。体积核查是下限，实际可排数量由排料层计算。
        oversized = [line for line in required if not any(
            size(line)[2] <= size(item)[2]
            and all(a <= b for a, b in zip(sorted(size(line)[:2]), sorted(size(item)[:2])))
            for item in available
        )]
        reasons = []
        if oversized:
            reasons.append("存在无适配泡体的规格")
        if demand > volume:
            reasons.append("库存总体积小于净需求体积")
        reports.append({"material": material, "demand_mm3": demand, "available_mm3": volume,
                        "stock_codes": [item["code"] for item in available], "reasons": reasons})
    return reports


@router.get("/batches/{batch_id}/materials")
def batch_materials(batch_id: int, bom_id: int | None = None):
    with database() as db:
        return check_materials(db, demand_rows(db, batch_id, bom_id))


def get_schedule(db, schedule_id):
    row = db.execute("SELECT * FROM schedules WHERE id=?", (schedule_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "生产计划不存在")
    return {"id": row["id"], "previous_id": row["previous_id"], "state": row["state"],
            "approver": row["approver"], **json.loads(row["data"])}


@router.get("/schedules")
def schedules():
    with database() as db:
        return [get_schedule(db, row["id"]) for row in db.execute("SELECT id FROM schedules ORDER BY id DESC")]


def utc(value):
    if value.tzinfo is None:
        raise HTTPException(422, "计划时间必须包含时区")
    return value.astimezone(timezone.utc)


def create_schedule(db, schedule, previous_id=None, reason=None):
    line = db.execute("SELECT name FROM production_lines WHERE id=?", (schedule.line_id,)).fetchone()
    if line is None:
        raise HTTPException(404, "产线不存在")
    if len({row.batch_id for row in schedule.batches}) != len(schedule.batches):
        raise HTTPException(422, "同一批次不能在同一计划中重复")
    start = utc(schedule.start)
    end = start + timedelta(minutes=schedule.shift_minutes)
    batch_rows = sorted(schedule.batches, key=lambda row: (
        -row.priority, utc(row.due) if row.due else datetime.max.replace(tzinfo=timezone.utc), row.batch_id,
    ))
    cursor = start
    work_orders = []
    for row in batch_rows:
        finish = cursor + timedelta(minutes=row.minutes)
        demand = demand_rows(db, row.batch_id, row.bom_id)
        issues = []
        if finish > end:
            issues.append("超出班次工时")
        if row.due and finish > utc(row.due):
            issues.append("预计晚于交期")
        work_orders.append({**row.model_dump(mode="json"), "start": cursor.isoformat(), "finish": finish.isoformat(),
                            "lines": demand, "issues": issues})
        cursor = finish
    pieces = sum(line["quantity"] for work in work_orders for line in work["lines"])
    data = {"line_id": schedule.line_id, "line_name": line["name"], "start": start.isoformat(),
            "finish": cursor.isoformat(), "shift_minutes": schedule.shift_minutes,
            "takt_seconds": schedule.shift_minutes * 60 / pieces if pieces else None,
            "work_orders": work_orders, "reason": reason,
            "material_check": check_materials(db, [line for work in work_orders for line in work["lines"]])}
    record = db.execute("INSERT INTO schedules(previous_id,data) VALUES(?,?)", (previous_id, json.dumps(data, ensure_ascii=False)))
    return get_schedule(db, record.lastrowid)


@router.post("/schedules", status_code=201)
def save_schedule(schedule: Schedule):
    with database() as db:
        return create_schedule(db, schedule)


@router.post("/schedules/{schedule_id}/release")
def release_schedule(schedule_id: int, approval: Approval):
    with database() as db:
        # 发布时串行检查产线时间、批次和备料，随后冻结当前的需求及工单编号。
        db.execute("BEGIN IMMEDIATE")
        plan = get_schedule(db, schedule_id)
        if plan["state"] == "released":
            return plan
        if plan["state"] != "draft":
            raise HTTPException(409, "此版本已被替代")
        previous_id = plan["previous_id"]
        if previous_id and db.execute(
            "SELECT 1 FROM jobs WHERE json_extract(input,'$.settings.schedule_id')=? LIMIT 1", (previous_id,),
        ).fetchone():
            raise HTTPException(409, "原计划已有排料任务，请保留原计划并为新增批次另建计划")
        batch_ids = {row["batch_id"] for row in plan["work_orders"]}
        for row in db.execute("SELECT id FROM schedules WHERE state='released' AND id != ?", (previous_id or 0,)):
            other = get_schedule(db, row["id"])
            overlaps = plan["start"] < other["finish"] and other["start"] < plan["finish"]
            if batch_ids.intersection(work["batch_id"] for work in other["work_orders"]) or (
                plan["line_id"] == other["line_id"] and overlaps
            ):
                raise HTTPException(409, f"与已发布计划 #{other['id']} 的批次或产线时段冲突")
        if any(work["issues"] for work in plan["work_orders"]):
            raise HTTPException(409, "请先调整计划的班次容量或交期")
        plan["material_check"] = check_materials(db, [
            line for work in plan["work_orders"] for line in work["lines"]
        ])
        shortages = [f"{row['material']}（{'、'.join(row['reasons'])}）"
                     for row in plan["material_check"] if row["reasons"]]
        if shortages:
            raise HTTPException(409, "备料不足：" + "；".join(shortages))
        for sequence, work in enumerate(plan["work_orders"], 1):
            work["number"] = f"WO-{schedule_id:05d}-{sequence:02d}"
        data = {key: value for key, value in plan.items() if key not in {"id", "previous_id", "state", "approver"}}
        db.execute("UPDATE schedules SET state='released', data=?, approver=? WHERE id=?",
                   (json.dumps(data, ensure_ascii=False), approval.approver, schedule_id))
        if previous_id:
            db.execute("UPDATE schedules SET state='superseded' WHERE id=?", (previous_id,))
        return get_schedule(db, schedule_id)


@router.post("/schedules/{schedule_id}/revise", status_code=201)
def revise_schedule(schedule_id: int, revision: Revision):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        original = get_schedule(db, schedule_id)
        if original["state"] == "superseded":
            raise HTTPException(409, "请基于当前计划版本调整")
        if db.execute("SELECT 1 FROM schedules WHERE previous_id=? AND state='draft'", (schedule_id,)).fetchone():
            raise HTTPException(409, "该计划已有待审核的调整版本")
        return create_schedule(db, revision, schedule_id, revision.reason)
