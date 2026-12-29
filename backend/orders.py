import json
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from workspace import allocation_excess, checked_counts, database, matching_key, packed_foams, remaining_lines

from workspace import receipt_totals, supplemental_credits

router = APIRouter(prefix="/api/orders")


class OrderStatus(BaseModel):
    status: Literal["pending", "completed"]


@router.post("/supplements")
def reject_split_order():
    raise HTTPException(410, "请从原订单进入排剩余需求")


def foam_progress(db):
    # 同一泡体可保存多个工序版本；已下发的版本优先，否则取最新版本。
    routes = {}
    for row in db.execute("""
        SELECT p.id, p.job_id, json_extract(p.data,'$.foam_index') AS idx, r.id AS run_id
        FROM routing_plans p LEFT JOIN production_runs r ON r.plan_id=p.id
        ORDER BY r.id IS NOT NULL, p.id
    """):
        routes[row["job_id"], row["idx"]] = row
    current = {}
    for task in db.execute("SELECT id, run_id, action, status, sequence FROM production_tasks WHERE status!='completed' ORDER BY sequence"):
        current.setdefault(task["run_id"], dict(task))
    progress = {}
    for row in db.execute("""
        SELECT j.id, j.batch_id, j.result, c.checked_at FROM jobs j
        LEFT JOIN nesting_checks c ON c.job_id=j.id
        WHERE c.job_id IS NOT NULL OR EXISTS (
            SELECT 1 FROM routing_plans p JOIN production_runs r ON r.plan_id=p.id WHERE p.job_id=j.id
        ) ORDER BY j.id
    """):
        items = progress.setdefault(row["batch_id"], [])
        for index, foam in enumerate(packed_foams(json.loads(row["result"]))):
            route = routes.get((row["id"], index))
            run_id = route["run_id"] if route else None
            if not row["checked_at"] and not run_id:
                continue
            items.append({"jobId": row["id"], "foamIndex": index,
                          "material": foam["material"], "stock": foam["code"], "task": current.get(run_id),
                          "planId": route["id"] if route else None,
                          "runId": run_id})
    return progress


def batch_codes(batches):
    daily_sequence = Counter()
    shanghai = timezone(timedelta(hours=8))
    codes = {}
    # 调用方按主键正序传入全部批次，保证不同页面编号一致。
    for batch in batches:
        created = datetime.fromisoformat(batch["created"]).replace(tzinfo=timezone.utc)
        day = created.astimezone(shanghai).strftime("%Y%m%d")
        daily_sequence[day] += 1
        codes[batch["id"]] = f"OR_{day}_{daily_sequence[day]}"
    return codes


def released_slots(db):
    slots = {}
    for row in db.execute("SELECT data FROM schedules WHERE state='released'"):
        plan = json.loads(row["data"])
        for work in plan["work_orders"]:
            slots[work["batch_id"]] = {
                "workId": work["number"], "lineId": plan["line_id"], "lineName": plan["line_name"],
                "start": work["start"], "finish": work["finish"], "days": work.get("days"),
            }
    return slots


@router.get("")
def list_orders():
    with database() as db:
        batches = list(db.execute("""
            SELECT b.*, c.start_date, c.end_date, c.days FROM batches b
            LEFT JOIN production_cycles c ON c.batch_id=b.id ORDER BY b.id
        """))
        states = {(row["batch_id"], row["order_no"]): row for row in db.execute("SELECT * FROM order_status")}
        latest = {row["batch_id"]: row for row in db.execute("""
            SELECT batch_id, version, data FROM batch_boms
            WHERE id IN (SELECT MAX(id) FROM batch_boms GROUP BY batch_id)
        """)}
        production = receipt_totals(db)
        # 历史补单仍按原有来源关系回填。
        supplemental_credits(db, production)
        for items in production.values():
            for entries in items.values():
                entries.sort(key=lambda item: item[1])
        shortages = {}
        checked = checked_counts(db, shortages=shortages)
        progress = foam_progress(db)
        conflicts = {key: allocation_excess(db, key, counts) for key, counts in checked.items()}
        for row in db.execute("SELECT c.job_id, j.batch_id, c.packed FROM nesting_checks c JOIN jobs j ON j.id=c.job_id"):
            excess = conflicts[row["batch_id"]]
            if any(tuple(key) in excess for key, _ in json.loads(row["packed"])):
                for foam in progress.get(row["batch_id"], []):
                    if foam["jobId"] == row["job_id"]:
                        foam["conflict"] = True
        nesting = {row["batch_id"] for row in db.execute("SELECT DISTINCT batch_id FROM jobs")}
        scheduled = released_slots(db)

    orders = []
    codes = batch_codes(batches)
    for batch in batches:
        original = json.loads(batch["data"])
        order_numbers = {line["order_no"] for line in original}
        bom = latest.get(batch["id"])
        # 列表以批次为单位。需求优先使用批次最新 BOM，历史批次可直接展开已导入的零件规格。
        requirements = json.loads(bom["data"])["lines"] if bom else original
        packed = checked.get(batch["id"])
        missing = shortages.get(batch["id"], Counter())
        loss_total = sum(missing.values())
        if packed is not None:
            for part, remaining in zip(requirements, remaining_lines(requirements, packed)):
                part["unplaced_quantity"] = remaining["quantity"]
                # 同规格多次补排时按当前缺口封顶，累计损耗单独留在进度明细。
                key = matching_key(part, missing)
                part["rework_quantity"] = min(remaining["quantity"], missing[key])
                missing[key] -= part["rework_quantity"]
        receipts = production.get(batch["id"], {})
        allocated = Counter()
        completion_dates = []
        for part in requirements:
            key = matching_key(part, receipts)
            original_key = (key[0], "", *key[2:])
            # 补单可能使用正式 BOM 标号，历史回执仍可能使用旧键。
            entries = receipts.get(key, ())
            if key != original_key and original_key in receipts:
                entries = sorted([*entries, *receipts[original_key]], key=lambda item: item[1])
            # 同规格有多条需求时顺次分配产量，避免同一回执被重复计算。
            already_allocated = allocated[key]
            allocated[key] += part["quantity"]
            state = states.get((batch["id"], part["order_no"]))
            if state and state["status"] == "completed":
                part["completed_quantity"] = part["quantity"]
                part["completed_at"] = state["completed_at"]
                completion_dates.append(state["completed_at"])
                continue
            received = 0
            for quantity, date in entries:
                received += quantity
                if received >= allocated[key]:
                    part["completed_at"] = date
                    completion_dates.append(date)
                    break
            part["completed_quantity"] = min(part["quantity"], max(0, received - already_allocated))
        total_completed = sum(part["completed_quantity"] for part in requirements)
        all_completed = bool(requirements) and len(completion_dates) == len(requirements)
        # 以最靠后的实际进度为准，完成仍要求全部零件足数报工。
        unplaced = sum(part["unplaced_quantity"] for part in requirements) if packed is not None else None
        excess = conflicts.get(batch["id"], Counter())
        foams = progress.get(batch["id"], [])
        unrouted = [item for item in foams if not item["planId"]]
        pending = [item for item in foams if item["planId"] and not item["runId"]]
        unfinished = [item["task"] for item in foams if item["task"]]
        stage = "未排产"
        if all_completed:
            stage = "生产完成"
        elif any(task["status"] != "pending" or task["sequence"] > 1 for task in unfinished):
            stage = "生产中"
        elif unfinished:
            stage = "等待生产"
        elif unplaced and not unrouted and not pending:
            stage = "待补排"
        elif unplaced == 0:
            stage = "排料完成" if unrouted else "等待生产"
        elif batch["id"] in nesting:
            # 已提交但尚未核对，或还有零件需要补排。
            stage = "等待排料"
        elif batch["id"] in scheduled:
            stage = "排产完成"
        orders.append({
            "loss_total": loss_total,
            "rework_quantity": sum(part.get("rework_quantity", 0) for part in requirements),
            "schedule": scheduled.get(batch["id"]),
            "foams": foams,
            "next_foam": next(iter(unrouted or pending), None),
            "foam_count": len(foams), "routed_count": len(foams) - len(unrouted),
            "dispatched_count": len(foams) - len(unrouted) - len(pending),
            "stage": stage,
            "excess_quantity": sum(excess.values()),
            "conflicts": [{"part": key[1] or key[0], "quantity": qty} for key, qty in excess.items()],
            "unplaced_quantity": unplaced,
            "batch_id": batch["id"], "created": batch["created"],
            "cycle": {k: batch[k] for k in ("start_date", "end_date", "days")} if batch["days"] else None,
            "order_code": codes[batch["id"]],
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
