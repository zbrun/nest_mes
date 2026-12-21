import json
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from workspace import database

router = APIRouter(prefix="/api/orders")


class OrderStatus(BaseModel):
    status: Literal["pending", "completed"]


def part_key(order_no, part_no, material, length, width, height):
    # 排料允许在片层内旋转，长宽互换后仍匹配同一零件规格。
    return order_no, part_no or "", material, *sorted((length, width)), height


def part_totals(db):
    totals = {}
    for row in db.execute("""
        SELECT j.batch_id, e.created, receipt.data
        FROM production_part_receipts receipt
        JOIN production_task_events e ON e.id = receipt.event_id
        JOIN production_tasks t ON t.id = e.task_id
        JOIN production_runs r ON r.id = t.run_id
        JOIN routing_plans p ON p.id = r.plan_id
        JOIN jobs j ON j.id = p.job_id
        ORDER BY e.created, e.id
    """):
        batch = totals.setdefault(row["batch_id"], {})
        for part in json.loads(row["data"]):
            if part["quantity"]:
                batch.setdefault(tuple(part["key"]), []).append((part["quantity"], row["created"]))
    return totals


@router.get("")
def list_orders():
    with database() as db:
        batches = list(db.execute("SELECT id, created, data FROM batches ORDER BY id"))
        states = {(row["batch_id"], row["order_no"]): row for row in db.execute("SELECT * FROM order_status")}
        latest = {row["batch_id"]: row for row in db.execute("""
            SELECT batch_id, version, data FROM batch_boms
            WHERE id IN (SELECT MAX(id) FROM batch_boms GROUP BY batch_id)
        """)}
        production = part_totals(db)

    orders = []
    daily_sequence = Counter()
    shanghai = timezone(timedelta(hours=8))
    for batch in batches:
        # 用批次创建当天的顺序编号，按主键正序计算，筛选和分页不会改变编号。
        created = datetime.fromisoformat(batch["created"]).replace(tzinfo=timezone.utc)
        day = created.astimezone(shanghai).strftime("%Y%m%d")
        daily_sequence[day] += 1
        original = json.loads(batch["data"])
        order_numbers = {line["order_no"] for line in original}
        bom = latest.get(batch["id"])
        # 列表以批次为单位。需求优先使用批次最新 BOM，历史批次可直接展开已导入的零件规格。
        requirements = json.loads(bom["data"])["lines"] if bom else original
        receipts = production.get(batch["id"], {})
        allocated = Counter()
        completion_dates = []
        for part in requirements:
            key = part_key(part["order_no"], part.get("part_no"), part["material"],
                           part["length_mm"], part["width_mm"], part["height_mm"])
            # 同规格有多条需求时顺次分配产量，避免同一回执被重复计算。
            already_allocated = allocated[key]
            allocated[key] += part["quantity"]
            state = states.get((batch["id"], part["order_no"]))
            if state and state["status"] == "completed":
                part["completed_quantity"] = part["quantity"]
                completion_dates.append(state["completed_at"])
                continue
            received = 0
            for quantity, date in receipts.get(key, ()):
                received += quantity
                if received >= allocated[key]:
                    completion_dates.append(date)
                    break
            part["completed_quantity"] = min(part["quantity"], max(0, received - already_allocated))
        total_completed = sum(part["completed_quantity"] for part in requirements)
        all_completed = bool(requirements) and len(completion_dates) == len(requirements)
        orders.append({
            "batch_id": batch["id"], "created": batch["created"],
            "order_code": f"OR_{day}_{daily_sequence[day]}",
            "order_numbers": sorted(order_numbers),
            "status": "completed" if all_completed else "partial" if total_completed else "pending",
            "completed_at": max(completion_dates) if all_completed else None,
            "quantity": sum(line["quantity"] for line in requirements),
            "completed_quantity": total_completed,
            "bom_version": bom["version"] if bom else None,
            "bom_lines": requirements,
        })
    return orders[::-1]


@router.put("/{batch_id}/status")
def update_order_status(batch_id: int, change: OrderStatus, order_no: str | None = None):
    with database() as db:
        batch = db.execute("SELECT data FROM batches WHERE id=?", (batch_id,)).fetchone()
        if batch is None:
            raise HTTPException(404, "订单批次不存在")
        numbers = {line["order_no"] for line in json.loads(batch["data"])}
        if order_no is not None:
            if order_no not in numbers:
                raise HTTPException(404, "该批次中没有这张订单")
            numbers = {order_no}
        # 批次状态在同一事务内更新所有订单号，历史单号级记录仍可汇总。
        db.executemany("""
            INSERT INTO order_status(batch_id, order_no, status, completed_at)
            VALUES (?, ?, ?, CASE WHEN ?='completed' THEN CURRENT_TIMESTAMP END)
            ON CONFLICT(batch_id, order_no) DO UPDATE SET
              status=excluded.status,
              completed_at=CASE WHEN excluded.status='completed'
                THEN COALESCE(order_status.completed_at, excluded.completed_at) END
        """, [(batch_id, number, change.status, change.status) for number in numbers])
        if order_no is None:
            completed_at = db.execute("SELECT MAX(completed_at) FROM order_status WHERE batch_id=?", (batch_id,)).fetchone()[0]
        else:
            completed_at = db.execute(
                "SELECT completed_at FROM order_status WHERE batch_id=? AND order_no=?", (batch_id, order_no),
            ).fetchone()[0]
        return {"status": change.status, "completed_at": completed_at}
