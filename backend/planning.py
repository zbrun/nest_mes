import json
from datetime import date, datetime, timedelta, timezone
from math import prod

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from mes_ext import (CycleRequest, UndatedRequest, bind_demand, cycle_preview,
                     ensure_mes_schema, ensure_scheduled_work_orders, scheduled_line_groups)
from orders import batch_codes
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
    manual_order: bool = False
    batches: list[BatchDemand] = Field(min_length=1, max_length=100)


class DaySlot(BaseModel):
    line_id: int = Field(gt=0)
    start_date: date
    days: int = Field(gt=0, le=3650)


class DayOrder(DaySlot):
    batch_id: int = Field(gt=0)


class DayDemand(DaySlot):
    demand: CycleRequest | UndatedRequest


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


def check_materials(db, lines, *, details=False):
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
        report = {"material": material, "demand_mm3": demand, "available_mm3": volume,
                  "stock_codes": [item["code"] for item in available], "reasons": reasons}
        if details:
            # 核查报告保留不匹配的零件和泡体规格，排产快照仍只保存汇总。
            report.update({"unmatched_lines": oversized, "stock_items": available})
        reports.append(report)
    return reports


@router.get("/batches/{batch_id}/materials")
def batch_materials(batch_id: int, bom_id: int | None = None):
    with database() as db:
        return check_materials(db, demand_rows(db, batch_id, bom_id), details=True)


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


def scheduled_batches(db, except_schedule_id=None):
    return {
            work["batch_id"]
            for row in db.execute("SELECT data FROM schedules WHERE state='released' AND id != ?", (except_schedule_id or 0,))
            for work in json.loads(row["data"])["work_orders"]
    }


@router.get("/schedules/board")
def schedule_board(days: int | None = Query(None, ge=1, le=365), anchor: date | None = None):
    with database() as db:
        ensure_mes_schema(db)
        if not db.in_transaction:
            db.execute("BEGIN")
        batches = list(db.execute("""
            SELECT b.*, c.start_date, c.end_date, c.days FROM batches b
            LEFT JOIN production_cycles c ON c.batch_id=b.id ORDER BY b.id
        """))
        if days is None:
            # 沿用上次分组的节拍和日期边界，避免刷新后剩余订单重新错位。
            latest = next((b for b in reversed(batches) if b["days"]), None)
            days = latest["days"] if latest else 3
            if latest and anchor is None:
                last_start = date.fromisoformat(latest["start_date"])
                starts = (date.fromisoformat(b["start_date"]) for b in batches if b["days"] == days)
                anchor = min(start for start in starts if (last_start - start).days % days == 0)
        preview = cycle_preview(db, days, anchor)
        groups = preview["groups"] + preview["singles"]
        codes = batch_codes(batches)
        by_batch = {}
        for row in batches:
            batch_id = row["id"]
            by_batch[batch_id] = {
                "batch_id": batch_id, "code": codes[batch_id], "orders": [], "errors": [],
                "start_date": row["start_date"], "end_date": row["end_date"], "days": row["days"] or days,
                "parts": json.loads(row["data"]),
            }
        for row in db.execute("""SELECT id, number, customer, ship_date, batch_id FROM mes_customer_orders
                                 WHERE batch_id IS NOT NULL ORDER BY ship_date, id"""):
            by_batch[row["batch_id"]]["orders"].append(dict(row))
        for row in db.execute("SELECT id, data FROM schedules WHERE state='released'"):
            plan = json.loads(row["data"])
            for work in plan["work_orders"]:
                group = by_batch[work["batch_id"]]
                group["parts"] = work["lines"]
                if group["orders"]:
                    group["missing_work_orders"] = len(scheduled_line_groups(db, work["batch_id"], work["lines"]))
                group["schedule"] = {"line_id": plan["line_id"], "work_id": work["number"],
                                     "start": work["start"], "finish": work["finish"]}
        groups.extend(by_batch.values())
        by_order = {order["id"]: group for group in groups for order in group["orders"]}
        sources = {}
        for link in db.execute("""SELECT DISTINCT work_order_id, order_id FROM mes_customer_order_lines
                                  WHERE work_order_id IS NOT NULL"""):
            sources.setdefault(link["work_order_id"], []).append(link["order_id"])
        for row in db.execute("""
            SELECT w.id, w.number, w.batch_id, w.customer_order_id, w.product_code, w.status,
                   w.quantity, w.technician, w.due_date, p.name AS product_name
            FROM mes_work_orders w LEFT JOIN mes_products p ON p.code=w.product_code ORDER BY w.id
        """):
            group = by_batch.get(row["batch_id"]) or by_order.get(row["customer_order_id"])
            if group:
                ids = sources.get(row["id"], [row["customer_order_id"]] if row["customer_order_id"] else [])
                group.setdefault("work_orders", []).append({**dict(row), "order_ids": ids})
        return {"days": days, "anchor": preview["anchor"], "groups": groups}


@router.post("/schedules/batches/{batch_id}/work-orders")
def complete_batch_work_orders(batch_id: int):
    with database() as db:
        ensure_mes_schema(db)
        if not db.in_transaction:
            db.execute("BEGIN IMMEDIATE")
        for row in db.execute("SELECT data FROM schedules WHERE state='released'"):
            for work in json.loads(row["data"])["work_orders"]:
                if work["batch_id"] == batch_id:
                    return {"created": ensure_scheduled_work_orders(db, batch_id, work["lines"])}
        raise HTTPException(409, "请先保存排产")


@router.get("/schedules/available-orders")
def available_orders():
    with database() as db:
        scheduled = scheduled_batches(db)
        return [
            {"batch_id": row["id"], "quantity": sum(line["quantity"] for line in json.loads(row["data"]))}
            for row in db.execute("SELECT id, data FROM batches ORDER BY id DESC") if row["id"] not in scheduled
        ]


@router.get("/schedules/ready-orders")
def ready_orders(schedule_id: int | None = None):
    with database() as db:
        scheduled = scheduled_batches(db, schedule_id)
        candidates = []
        for row in db.execute("""
            SELECT b.id, b.data, v.id AS bom_id, v.version, v.data AS bom_data FROM batches b
            LEFT JOIN batch_boms v ON v.id = (SELECT MAX(id) FROM batch_boms WHERE batch_id=b.id)
            ORDER BY b.id DESC
        """):
            if row["id"] in scheduled:
                continue
            lines = json.loads(row["bom_data"])["lines"] if row["bom_id"] else json.loads(row["data"])
            # 待排区自动按当前库存初筛。保存时还会复查整个计划合计的备料需求。
            if any(report["reasons"] for report in check_materials(db, lines)):
                continue
            candidates.append({"batch_id": row["id"], "bom_id": row["bom_id"], "bom_version": row["version"],
                               "quantity": sum(line["quantity"] for line in lines)})
        return candidates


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
    # 甘特图提交的是明确的加工顺序；旧调用仍默认按优先级和交期排产。
    batch_rows = schedule.batches if schedule.manual_order else sorted(schedule.batches, key=lambda row: (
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
        ensure_mes_schema(db)
        if not db.in_transaction:
            db.execute("BEGIN IMMEDIATE")
        return publish_schedule(db, schedule_id, approval.approver)


def publish_schedule(db, schedule_id, approver=None, *, require_materials=True):
    plan = get_schedule(db, schedule_id)
    if plan["state"] == "released":
        return plan
    if plan["state"] != "draft":
        raise HTTPException(409, "此版本已被替代")
    previous_id = plan["previous_id"]
    if previous_id and get_schedule(db, previous_id)["state"] != "draft":
        raise HTTPException(409, "已生效或已替代的计划不可更改")
    if previous_id and db.execute(
        "SELECT 1 FROM jobs WHERE json_extract(input,'$.settings.schedule_id')=? LIMIT 1", (previous_id,),
    ).fetchone():
        raise HTTPException(409, "原计划已有排料任务，请保留原计划并为新增批次另建计划")
    for work in plan["work_orders"]:
        cycle = db.execute("SELECT days FROM production_cycles WHERE batch_id=?", (work["batch_id"],)).fetchone()
        if cycle:
            start = datetime.fromisoformat(work["start"])
            finish = datetime.fromisoformat(work["finish"])
            if finish - start != timedelta(days=cycle["days"]):
                raise HTTPException(422, f"工期必须与生产节拍一致（{cycle['days']} 天）")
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
    if shortages and require_materials:
        raise HTTPException(409, "备料不足：" + "；".join(shortages))
    for sequence, work in enumerate(plan["work_orders"], 1):
        work["number"] = f"WO-{schedule_id:05d}-{sequence:02d}"
    data = {key: value for key, value in plan.items() if key not in {"id", "previous_id", "state", "approver"}}
    db.execute("UPDATE schedules SET state='released', data=?, approver=? WHERE id=?",
               (json.dumps(data, ensure_ascii=False), approver, schedule_id))
    for work in plan["work_orders"]:
        ensure_scheduled_work_orders(db, work["batch_id"], work["lines"])
    if previous_id:
        db.execute("UPDATE schedules SET state='superseded' WHERE id=?", (previous_id,))
    return get_schedule(db, schedule_id)


def publish_timeline(db, schedule):
    # 使用导入时的原始需求，缺料记录在计划中，仍可排产。
    orders = [row.model_copy(update={"bom_id": None}) for row in schedule.batches]
    plan = create_schedule(db, schedule.model_copy(update={"manual_order": True, "batches": orders}))
    return publish_schedule(db, plan["id"], require_materials=False)


@router.post("/schedules/timeline", status_code=201)
def save_timeline(schedule: Schedule):
    with database() as db:
        ensure_mes_schema(db)
        if not db.in_transaction:
            db.execute("BEGIN IMMEDIATE")
        return publish_timeline(db, schedule)


def publish_day_order(db, order):
    # 自然日以北京时间零点为边界，结束时间取最后一天的次日零点。
    start = datetime.combine(order.start_date, datetime.min.time(), timezone(timedelta(hours=8)))
    finish = start + timedelta(days=order.days)
    line = db.execute("SELECT name FROM production_lines WHERE id=?", (order.line_id,)).fetchone()
    if line is None:
        raise HTTPException(404, "产线不存在")
    batch_id = bind_demand(db, order.demand)["batch_id"] if isinstance(order, DayDemand) else order.batch_id
    parts = demand_rows(db, batch_id)
    work = {"batch_id": batch_id, "bom_id": None, "days": order.days,
            "start": utc(start).isoformat(), "finish": utc(finish).isoformat(),
            "lines": parts, "issues": []}
    data = {"line_id": order.line_id, "line_name": line["name"], "work_orders": [work],
            "start": work["start"], "finish": work["finish"], "days": order.days, "reason": None}
    record = db.execute("INSERT INTO schedules(data) VALUES(?)", (json.dumps(data, ensure_ascii=False),))
    return publish_schedule(db, record.lastrowid, require_materials=False)


@router.post("/schedules/timeline/days", status_code=201)
def save_timeline_days(schedules: list[DayOrder | DayDemand | Schedule]):
    with database() as db:
        # 不同日期一起保存，任意一天校验失败时回滚整次排产。
        ensure_mes_schema(db)
        if not db.in_transaction:
            db.execute("BEGIN IMMEDIATE")
        return [publish_day_order(db, item) if isinstance(item, DaySlot) else publish_timeline(db, item)
                for item in schedules]


@router.post("/schedules/{schedule_id}/timeline", status_code=201)
def revise_timeline(schedule_id: int, schedule: Schedule):
    with database() as db:
        ensure_mes_schema(db)
        if not db.in_transaction:
            db.execute("BEGIN IMMEDIATE")
        previous = get_schedule(db, schedule_id)
        if previous["state"] != "draft":
            raise HTTPException(409, "已生效或已替代的计划不可更改")
        plan = create_schedule(db, schedule.model_copy(update={"manual_order": True}), schedule_id, "时间线调整")
        return publish_schedule(db, plan["id"])


@router.post("/schedules/{schedule_id}/revise", status_code=201)
def revise_schedule(schedule_id: int, revision: Revision):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        original = get_schedule(db, schedule_id)
        if original["state"] != "draft":
            raise HTTPException(409, "已生效或已替代的计划不可更改")
        if db.execute("SELECT 1 FROM schedules WHERE previous_id=? AND state='draft'", (schedule_id,)).fetchone():
            raise HTTPException(409, "该计划已有待审核的调整版本")
        return create_schedule(db, revision, schedule_id, revision.reason)
