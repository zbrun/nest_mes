import json
from collections import Counter
import sqlite3
from datetime import date, datetime, timedelta
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from equipment import MODELS, assignments, ensure_machine_schema, machine_record, settings
from execution import change_machine, machine_states
from orders import released_slots
from workspace import database, foam_counts, insert_batch, remaining_lines

router = APIRouter(prefix="/api/mes", tags=["mes"])

MES_SCHEMA = """
CREATE TABLE IF NOT EXISTS mes_products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'finished' CHECK(kind IN ('finished', 'assembly', 'component')),
    foam_material TEXT NOT NULL DEFAULT '',
    length_mm INTEGER NOT NULL DEFAULT 0,
    width_mm INTEGER NOT NULL DEFAULT 0,
    height_mm INTEGER NOT NULL DEFAULT 0,
    unit_cost REAL NOT NULL DEFAULT 0,
    rrp REAL NOT NULL DEFAULT 0,
    free_stock INTEGER NOT NULL DEFAULT 0,
    bom_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS mes_customer_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    number TEXT NOT NULL UNIQUE,
    customer TEXT NOT NULL,
    customer_ref TEXT NOT NULL DEFAULT '',
    order_date TEXT NOT NULL,
    ship_date TEXT NOT NULL DEFAULT '',
    batch_id INTEGER REFERENCES batches(id) ON DELETE SET NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS mes_customer_order_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES mes_customer_orders(id) ON DELETE CASCADE,
    product_code TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1,
    work_order_id INTEGER REFERENCES mes_work_orders(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS mes_work_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    number TEXT NOT NULL UNIQUE,
    customer_order_id INTEGER REFERENCES mes_customer_orders(id) ON DELETE SET NULL,
    customer_order_line_id INTEGER,
    product_code TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'entered' CHECK(status IN ('entered', 'allocated', 'issued', 'in_progress', 'qa', 'complete')),
    technician TEXT NOT NULL DEFAULT '',
    workstation TEXT NOT NULL DEFAULT '',
    due_date TEXT NOT NULL DEFAULT '',
    batch_id INTEGER REFERENCES batches(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS mes_line_work ON mes_customer_order_lines(work_order_id);
CREATE INDEX IF NOT EXISTS mes_line_order ON mes_customer_order_lines(order_id);
CREATE INDEX IF NOT EXISTS mes_order_batch ON mes_customer_orders(batch_id);

CREATE TABLE IF NOT EXISTS mes_quality_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    work_order_id INTEGER NOT NULL REFERENCES mes_work_orders(id) ON DELETE CASCADE,
    serial_no TEXT NOT NULL DEFAULT '',
    result TEXT NOT NULL CHECK(result IN ('pass', 'rework', 'scrap')),
    reason TEXT NOT NULL DEFAULT '',
    inspector TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

"""

STATUS_ORDER = ["entered", "allocated", "issued", "in_progress", "qa", "complete"]


def _now_str() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def _today_str() -> str:
    return date.today().isoformat()


def _next_number(db: sqlite3.Connection, table: str, prefix: str) -> str:
    stamp = date.today().strftime("%Y%m%d")
    pattern = f"{prefix}-{stamp}-%"
    rows = db.execute(f"SELECT number FROM {table} WHERE number LIKE ?", (pattern,)).fetchall()
    max_seq = 0
    for row in rows:
        parts = row["number"].rsplit("-", 1)
        if len(parts) == 2 and parts[1].isdigit():
            max_seq = max(max_seq, int(parts[1]))
    return f"{prefix}-{stamp}-{max_seq + 1:03d}"


def ensure_mes_schema(db: sqlite3.Connection) -> None:
    db.executescript(MES_SCHEMA)
    ensure_machine_schema(db)
    ensure_offcut_schema(db)
    count = db.execute("SELECT COUNT(*) FROM mes_products").fetchone()[0]
    if count == 0:
        seed_demo_data(db)


def seed_demo_data(db: sqlite3.Connection) -> None:
    products = [
        (
            "FG2001", "高回弹海绵座垫", "finished", "45D", 600, 500, 100, 42.0, 88.0, 12,
            json.dumps([{"code": "MAT1001", "name": "45D 高回弹原泡", "qty": 1}], ensure_ascii=False),
        ),
        (
            "FG2002", "慢回弹记忆棉靠背", "finished", "50D", 500, 400, 80, 36.0, 76.0, 8,
            json.dumps([{"code": "MAT1002", "name": "50D 记忆棉原泡", "qty": 1}], ensure_ascii=False),
        ),
        (
            "MAT1001", "45D 高回弹原泡", "component", "45D", 2000, 1500, 1000, 320.0, 0.0, 20, "[]",
        ),
        (
            "MAT1002", "50D 记忆棉原泡", "component", "50D", 2000, 1500, 1000, 380.0, 0.0, 15, "[]",
        ),
    ]
    db.executemany(
        """INSERT OR IGNORE INTO mes_products
           (code, name, kind, foam_material, length_mm, width_mm, height_mm, unit_cost, rrp, free_stock, bom_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        products,
    )

    if db.execute("SELECT COUNT(*) FROM mes_customer_orders").fetchone()[0] == 0:
        today = _today_str()
        order_id = db.execute(
            """INSERT INTO mes_customer_orders(number, customer, customer_ref, order_date, ship_date, note)
               VALUES (?, ?, ?, ?, ?, ?)""",
            ("CO-20261224-001", "明珠软体家具有限公司", "PO-MZ-20261224", today, "2027-01-05", "首批高回弹海绵座垫订单"),
        ).lastrowid
        db.execute(
            "INSERT INTO mes_customer_order_lines(order_id, product_code, quantity) VALUES (?, ?, ?)",
            (order_id, "FG2001", 8),
        )

    if db.execute("SELECT COUNT(*) FROM mes_machines").fetchone()[0] == 0:
        today = _today_str()
        machines = [
            ("M-GHL-01", "立切机-01", "GHL", "LINE-1", "running", today, "数控立式海绵切割机"),
            ("M-GHH-01", "横切机-01", "GHH", "LINE-1", "running", today, "数控卧式平切机"),
            ("M-MAN-01", "异形切片机-01", "manual", "LINE-1", "idle", today, "人工修边与异形切片工位"),
        ]
        db.executemany(
            """INSERT OR IGNORE INTO mes_machines
               (code, name, station_kind, line_code, status, last_maintenance, note)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            machines,
        )


def _as_product(row: sqlite3.Row | None) -> dict[str, Any] | None:
    if row is None:
        return None
    d = dict(row)
    d["bom"] = json.loads(d.pop("bom_json", "[]") or "[]")
    return d


def get_batch_progress(db: sqlite3.Connection, batch_id: int | None) -> dict[str, Any] | None:
    if not batch_id:
        return None
    batch_row = db.execute("SELECT id, created, data FROM batches WHERE id = ?", (batch_id,)).fetchone()
    if batch_row is None:
        return None

    lines = json.loads(batch_row["data"])
    required_materials = sorted({line["material"] for line in lines if line.get("material")})
    stock_materials = {
        json.loads(r["data"]).get("material", "")
        for r in db.execute("SELECT data FROM stock").fetchall()
    }
    missing_materials = [m for m in required_materials if m not in stock_materials]
    total_demand_qty = sum(int(line.get("quantity", 0)) for line in lines)

    job_row = db.execute(
        "SELECT id, status, result, created, error FROM jobs WHERE batch_id = ? ORDER BY id DESC LIMIT 1",
        (batch_id,),
    ).fetchone()

    latest_job = None
    if job_row is not None:
        checked = bool(
            db.execute("SELECT 1 FROM nesting_checks WHERE job_id = ?", (job_row["id"],)).fetchone()
        )
        result_list = json.loads(job_row["result"] or "[]")
        utilizations: list[float] = []
        packed_count = 0
        unpacked_count = 0
        for mat_entry in result_list:
            for foam in mat_entry.get("foams", []):
                util = foam.get("utilization")
                if isinstance(util, (int, float)):
                    utilizations.append(float(util))
                packed_count += sum(foam_counts(foam).values())
            for rem in mat_entry.get("remaining", []):
                unpacked_count += int(rem.get("quantity", 0))
        avg_util = round(sum(utilizations) / len(utilizations), 4) if utilizations else 0.0
        latest_job = {
            "job_id": job_row["id"],
            "status": job_row["status"],
            "checked": checked,
            "utilization": avg_util,
            "foam_count": len(utilizations),
            "packed_count": packed_count,
            "unpacked_count": unpacked_count,
            "created": job_row["created"],
            "error": job_row["error"],
        }

    routing_plan_count = db.execute(
        """SELECT COUNT(*) FROM routing_plans p
           JOIN jobs j ON j.id = p.job_id WHERE j.batch_id = ?""",
        (batch_id,),
    ).fetchone()[0]

    dispatched_runs = db.execute(
        """SELECT COUNT(*) FROM production_runs r
           JOIN routing_plans p ON p.id = r.plan_id
           JOIN jobs j ON j.id = p.job_id WHERE j.batch_id = ?""",
        (batch_id,),
    ).fetchone()[0]

    task_rows = db.execute(
        """SELECT t.id, t.status, t.run_id, r.plan_id
           FROM production_tasks t
           JOIN production_runs r ON r.id = t.run_id
           JOIN routing_plans p ON p.id = r.plan_id
           JOIN jobs j ON j.id = p.job_id
           WHERE j.batch_id = ?""",
        (batch_id,),
    ).fetchall()

    counts = {"total": len(task_rows), "pending": 0, "running": 0, "completed": 0,
              "failed": 0, "paused": 0, "blocked": 0}
    task_ids = [r["id"] for r in task_rows]
    for r in task_rows:
        st = r["status"]
        if st in counts:
            counts[st] += 1

    good_qty = 0
    defect_qty = 0
    received = Counter()
    if task_ids:
        placeholders = ",".join("?" for _ in task_ids)
        # Check part receipts for completed final tasks
        receipt_rows = db.execute(
            f"""SELECT e.id AS event_id, e.task_id, pr.data AS receipt_data, rp.data AS plan_data
                FROM production_part_receipts pr
                JOIN production_task_events e ON e.id = pr.event_id
                JOIN production_tasks t ON t.id = e.task_id
                JOIN production_runs r ON r.id = t.run_id
                JOIN routing_plans rp ON rp.id = r.plan_id
                WHERE e.task_id IN ({placeholders})""",
            task_ids,
        ).fetchall()
        receipt_task_ids = set()
        for rr in receipt_rows:
            receipt_task_ids.add(rr["task_id"])
            receipts = json.loads(rr["receipt_data"] or "[]")
            for item in receipts:
                received[tuple(item["key"])] += item["quantity"]
            actual = sum(int(item.get("quantity", 0)) for item in receipts)
            plan_foam = json.loads(rr["plan_data"]).get("foam")
            planned = sum(foam_counts(plan_foam).values()) if plan_foam else actual
            good_qty += actual
            defect_qty += max(0, planned - actual)

        # Fallback: completed events with quantity on tasks without part receipts
        fallback_rows = db.execute(
            f"""SELECT e.task_id, e.status, e.quantity
                FROM production_task_events e
                WHERE e.task_id IN ({placeholders}) AND e.status='completed'
                  AND NOT EXISTS (SELECT 1 FROM production_tasks next WHERE next.predecessor_id=e.task_id)""",
            task_ids,
        ).fetchall()
        for fr in fallback_rows:
            if fr["status"] == "completed" and fr["task_id"] not in receipt_task_ids and fr["quantity"]:
                good_qty += int(fr["quantity"])

    # 任务按泡体分次下发。已下发的任务全部结束后，还要按订单和零件核对实际合格数。
    production_complete = bool(task_rows) and counts["completed"] == counts["total"]
    if production_complete and (received or db.execute("""
        SELECT 1 FROM jobs j JOIN nesting_checks c ON c.job_id=j.id
        WHERE j.batch_id=? AND json_array_length(c.packed)>0 LIMIT 1
    """, (batch_id,)).fetchone()):
        production_complete = not any(item["quantity"] for item in remaining_lines(lines, received))

    return {
        "batch_id": batch_id,
        "created": batch_row["created"],
        "total_demand_qty": total_demand_qty,
        "required_materials": required_materials,
        "missing_materials": missing_materials,
        "latest_job": latest_job,
        "routing_plan_count": routing_plan_count,
        "dispatched_runs": dispatched_runs,
        "production_complete": production_complete,
        "tasks": {
            **counts,
            "good_qty": good_qty,
            "defect_qty": defect_qty,
        },
    }


def sync_work_orders_from_st(db: sqlite3.Connection) -> None:
    rows = db.execute(
        "SELECT id, status, batch_id FROM mes_work_orders WHERE batch_id IS NOT NULL AND status != 'complete'"
    ).fetchall()
    now = _now_str()
    for row in rows:
        progress = get_batch_progress(db, row["batch_id"])
        if not progress:
            continue
        tasks = progress["tasks"]
        new_status = row["status"]
        if progress["production_complete"]:
            if row["status"] in ("entered", "allocated", "issued", "in_progress"):
                new_status = "qa"
        elif tasks["total"] > tasks["pending"]:
            if row["status"] in ("entered", "allocated", "issued"):
                new_status = "in_progress"
        if new_status != row["status"]:
            db.execute(
                "UPDATE mes_work_orders SET status = ?, updated_at = ? WHERE id = ?",
                (new_status, now, row["id"]),
            )


def _enrich_work_order(db: sqlite3.Connection, row: sqlite3.Row, slots=None) -> dict[str, Any]:
    wo = dict(row)
    prod = _as_product(
        db.execute("SELECT * FROM mes_products WHERE code = ?", (wo["product_code"],)).fetchone()
    )
    wo["product"] = prod
    wo["is_foam"] = bool(prod and prod.get("foam_material"))
    sources = [dict(r) for r in db.execute("""
        SELECT o.id, o.number, o.customer, o.ship_date, SUM(l.quantity) AS quantity
        FROM mes_customer_order_lines l JOIN mes_customer_orders o ON o.id=l.order_id
        WHERE l.work_order_id=? GROUP BY o.id ORDER BY o.ship_date, o.id
    """, (wo["id"],))]
    if not sources and wo["customer_order_id"]:
        co = db.execute("SELECT id, number, customer, ship_date FROM mes_customer_orders WHERE id=?",
                        (wo["customer_order_id"],)).fetchone()
        if co:
            sources.append({**dict(co), "quantity": wo["quantity"]})
    if slots is None and wo["batch_id"]:
        slots = released_slots(db)
    wo["schedule"] = slots.get(wo["batch_id"]) if slots else None
    wo["customer_orders"] = sources
    wo["customer_order"] = sources[0] if len(sources) == 1 else None
    wo["progress"] = get_batch_progress(db, wo["batch_id"]) if wo["batch_id"] else None
    qa_rows = db.execute(
        "SELECT * FROM mes_quality_records WHERE work_order_id = ? ORDER BY id DESC",
        (wo["id"],),
    ).fetchall()
    wo["quality_records"] = [dict(r) for r in qa_rows]
    return wo


def _enrich_order(db: sqlite3.Connection, row: sqlite3.Row) -> dict[str, Any]:
    order = dict(row)
    line_rows = db.execute(
        "SELECT * FROM mes_customer_order_lines WHERE order_id = ? ORDER BY id",
        (order["id"],),
    ).fetchall()
    lines = []
    has_foam = False
    for lr in line_rows:
        item = dict(lr)
        prod = _as_product(
            db.execute("SELECT * FROM mes_products WHERE code = ?", (item["product_code"],)).fetchone()
        )
        item["product"] = prod
        if prod and prod.get("foam_material"):
            has_foam = True
        if item["work_order_id"]:
            wo_row = db.execute(
                "SELECT id, number, status, batch_id, technician, due_date FROM mes_work_orders WHERE id = ?",
                (item["work_order_id"],),
            ).fetchone()
            item["work_order"] = dict(wo_row) if wo_row else None
        else:
            item["work_order"] = None
        lines.append(item)
    order["lines"] = lines
    order["has_foam"] = has_foam
    order["all_wo_raised"] = bool(lines) and all(l["work_order_id"] for l in lines)
    order["progress"] = get_batch_progress(db, order["batch_id"]) if order["batch_id"] else None
    return order


# ---------- Pydantic models ----------

class BomItem(BaseModel):
    code: str = Field(min_length=1, max_length=60)
    name: str = Field(default="", max_length=120)
    qty: float = Field(default=1, gt=0)


class ProductPayload(BaseModel):
    code: str = Field(min_length=1, max_length=60)
    name: str = Field(min_length=1, max_length=120)
    kind: Literal["finished", "assembly", "component"] = "finished"
    foam_material: str = Field(default="", max_length=60)
    length_mm: int = Field(default=0, ge=0, le=100_000)
    width_mm: int = Field(default=0, ge=0, le=100_000)
    height_mm: int = Field(default=0, ge=0, le=100_000)
    unit_cost: float = Field(default=0, ge=0)
    rrp: float = Field(default=0, ge=0)
    free_stock: int = Field(default=0, ge=0)
    bom: list[BomItem] = Field(default_factory=list)


class ProductUpdatePayload(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    kind: Literal["finished", "assembly", "component"] = "finished"
    foam_material: str = Field(default="", max_length=60)
    length_mm: int = Field(default=0, ge=0, le=100_000)
    width_mm: int = Field(default=0, ge=0, le=100_000)
    height_mm: int = Field(default=0, ge=0, le=100_000)
    unit_cost: float = Field(default=0, ge=0)
    rrp: float = Field(default=0, ge=0)
    free_stock: int = Field(default=0, ge=0)
    bom: list[BomItem] = Field(default_factory=list)


class OrderLineInput(BaseModel):
    product_code: str = Field(min_length=1, max_length=60)
    quantity: int = Field(ge=1, le=100_000)


class CustomerOrderCreate(BaseModel):
    number: str | None = Field(default=None, max_length=60)
    customer: str = Field(min_length=1, max_length=120)
    customer_ref: str = Field(default="", max_length=80)
    order_date: str | None = None
    ship_date: str = Field(default="", max_length=30)
    note: str = Field(default="", max_length=500)
    lines: list[OrderLineInput] = Field(min_length=1, max_length=100)


class WorkOrderCreate(BaseModel):
    product_code: str = Field(min_length=1, max_length=60)
    quantity: int = Field(ge=1, le=100_000)
    customer_order_id: int | None = None
    technician: str = Field(default="", max_length=80)
    workstation: str = Field(default="", max_length=80)
    due_date: str = Field(default="", max_length=30)


class WorkOrderPatch(BaseModel):
    status: Literal["entered", "allocated", "issued", "in_progress", "qa", "complete"] | None = None
    technician: str | None = Field(default=None, max_length=80)
    workstation: str | None = Field(default=None, max_length=80)
    due_date: str | None = Field(default=None, max_length=30)
    force_skip_foam: bool = False


class QualityRecordCreate(BaseModel):
    work_order_id: int = Field(gt=0)
    serial_no: str = Field(default="", max_length=80)
    result: Literal["pass", "rework", "scrap"]
    reason: str = Field(default="", max_length=500)
    inspector: str = Field(default="", max_length=80)


class MachineUpdatePayload(BaseModel):
    version: int | None = Field(default=None, ge=0)
    model: str = ""
    parameters: dict[str, float] = Field(default_factory=dict)
    options: list[str] = Field(default_factory=list)
    name: str = Field(min_length=1, max_length=120)
    station_kind: str = Field(default="GHL", max_length=40)
    line_code: str = Field(default="", max_length=100)
    status: Literal["running", "idle", "maintenance", "down"] = "idle"
    last_maintenance: str = Field(default="", max_length=30)
    note: str = Field(default="", max_length=500)


class MachinePayload(MachineUpdatePayload):
    code: str = Field(min_length=1, max_length=60)


# ---------- Dashboard ----------

@router.get("/dashboard")
def get_dashboard():
    with database() as db:
        ensure_mes_schema(db)
        sync_work_orders_from_st(db)

        order_count = db.execute("SELECT COUNT(*) FROM mes_customer_orders").fetchone()[0]
        pending_wo_orders = db.execute(
            """SELECT COUNT(DISTINCT order_id) FROM mes_customer_order_lines WHERE work_order_id IS NULL"""
        ).fetchone()[0]
        pending_schedule = db.execute("""
            SELECT COUNT(*) FROM mes_customer_orders o WHERE NOT EXISTS (
                SELECT 1 FROM schedules s, json_each(s.data, '$.work_orders') w
                WHERE s.state='released' AND json_extract(w.value, '$.batch_id')=o.batch_id
            )
        """).fetchone()[0]
        product_count = db.execute("SELECT COUNT(*) FROM mes_products").fetchone()[0]
        stock_count = db.execute("SELECT COUNT(*) FROM stock").fetchone()[0]

        wo_counts = {s: 0 for s in STATUS_ORDER}
        for r in db.execute("SELECT status, COUNT(*) AS cnt FROM mes_work_orders GROUP BY status"):
            wo_counts[r["status"]] = r["cnt"]
        total_wo = sum(wo_counts.values())

        batch_rows = db.execute("SELECT id FROM batches ORDER BY id DESC").fetchall()
        active_batches = len(batch_rows)
        utilizations: list[float] = []
        for j in db.execute("SELECT result FROM jobs WHERE status = 'done'").fetchall():
            for entry in json.loads(j["result"] or "[]"):
                for foam in entry.get("foams", []):
                    u = foam.get("utilization")
                    if isinstance(u, (int, float)):
                        utilizations.append(float(u))
        avg_utilization = round(sum(utilizations) / len(utilizations), 4) if utilizations else 0.0

        task_total = db.execute("SELECT COUNT(*) FROM production_tasks").fetchone()[0]
        task_completed = db.execute(
            "SELECT COUNT(*) FROM production_tasks WHERE status = 'completed'"
        ).fetchone()[0]
        task_running = db.execute(
            "SELECT COUNT(*) FROM production_tasks WHERE status = 'running'"
        ).fetchone()[0]

        qa_pass = db.execute("SELECT COUNT(*) FROM mes_quality_records WHERE result = 'pass'").fetchone()[0]
        qa_defect = db.execute(
            "SELECT COUNT(*) FROM mes_quality_records WHERE result IN ('rework', 'scrap')"
        ).fetchone()[0]

        # Also count st production receipts
        st_good = 0
        st_defect = 0
        for rr in db.execute(
            """SELECT pr.data AS receipt_data, rp.data AS plan_data
               FROM production_part_receipts pr
               JOIN production_task_events e ON e.id = pr.event_id
               JOIN production_tasks t ON t.id = e.task_id
               JOIN production_runs r ON r.id = t.run_id
               JOIN routing_plans rp ON rp.id = r.plan_id"""
        ).fetchall():
            receipts = json.loads(rr["receipt_data"] or "[]")
            actual = sum(int(i.get("quantity", 0)) for i in receipts)
            foam = json.loads(rr["plan_data"]).get("foam")
            planned = sum(foam_counts(foam).values()) if foam else actual
            st_good += actual
            st_defect += max(0, planned - actual)

        total_pass = qa_pass + st_good
        total_defect = qa_defect + st_defect
        yield_rate = round(total_pass / (total_pass + total_defect), 4) if (total_pass + total_defect) > 0 else 1.0

        machine_counts = {"running": 0, "idle": 0, "maintenance": 0, "down": 0}
        for r in db.execute("SELECT status, COUNT(*) AS cnt FROM mes_machines GROUP BY status"):
            machine_counts[r["status"]] = r["cnt"]

        recent_wos = [
            _enrich_work_order(db, r)
            for r in db.execute("SELECT * FROM mes_work_orders ORDER BY id DESC LIMIT 8").fetchall()
        ]
        recent_orders = [
            _enrich_order(db, r)
            for r in db.execute("SELECT * FROM mes_customer_orders ORDER BY id DESC LIMIT 6").fetchall()
        ]

        return {
            "orders": {"total": order_count, "pending_wo": pending_wo_orders, "pending_schedule": pending_schedule},
            "products": {"total": product_count, "raw_stock_items": stock_count},
            "work_orders": {"total": total_wo, "by_status": wo_counts},
            "nesting": {"batches": active_batches, "avg_utilization": avg_utilization},
            "production": {"total_tasks": task_total, "completed_tasks": task_completed, "running_tasks": task_running},
            "quality": {"pass_count": total_pass, "defect_count": total_defect, "yield_rate": yield_rate},
            "machines": {"total": sum(machine_counts.values()), "by_status": machine_counts},
            "recent_work_orders": recent_wos,
            "recent_orders": recent_orders,
        }


# ---------- Products ----------

@router.get("/products")
def list_products():
    with database() as db:
        ensure_mes_schema(db)
        rows = db.execute("SELECT * FROM mes_products ORDER BY kind DESC, code").fetchall()
        return [_as_product(r) for r in rows]


@router.post("/products", status_code=201)
def create_product(payload: ProductPayload):
    code = payload.code.strip()
    if not code:
        raise HTTPException(422, "产品编码不能为空")
    with database() as db:
        ensure_mes_schema(db)
        try:
            db.execute(
                """INSERT INTO mes_products
                   (code, name, kind, foam_material, length_mm, width_mm, height_mm, unit_cost, rrp, free_stock, bom_json)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    code, payload.name.strip(), payload.kind, payload.foam_material.strip(),
                    payload.length_mm, payload.width_mm, payload.height_mm,
                    payload.unit_cost, payload.rrp, payload.free_stock,
                    json.dumps([b.model_dump() for b in payload.bom], ensure_ascii=False),
                ),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(409, f"产品编码 {code} 已存在") from None
        row = db.execute("SELECT * FROM mes_products WHERE code = ?", (code,)).fetchone()
        return _as_product(row)


@router.put("/products/{code:path}")
def update_product(code: str, payload: ProductUpdatePayload):
    with database() as db:
        ensure_mes_schema(db)
        existing = db.execute("SELECT id FROM mes_products WHERE code = ?", (code,)).fetchone()
        if not existing:
            raise HTTPException(404, f"找不到产品 {code}")
        db.execute(
            """UPDATE mes_products
               SET name = ?, kind = ?, foam_material = ?, length_mm = ?, width_mm = ?, height_mm = ?,
                   unit_cost = ?, rrp = ?, free_stock = ?, bom_json = ?
               WHERE code = ?""",
            (
                payload.name.strip(), payload.kind, payload.foam_material.strip(),
                payload.length_mm, payload.width_mm, payload.height_mm,
                payload.unit_cost, payload.rrp, payload.free_stock,
                json.dumps([b.model_dump() for b in payload.bom], ensure_ascii=False),
                code,
            ),
        )
        row = db.execute("SELECT * FROM mes_products WHERE code = ?", (code,)).fetchone()
        return _as_product(row)


@router.delete("/products/{code:path}", status_code=204)
def delete_product(code: str):
    with database() as db:
        ensure_mes_schema(db)
        res = db.execute("DELETE FROM mes_products WHERE code = ?", (code,))
        if not res.rowcount:
            raise HTTPException(404, f"找不到产品 {code}")


# ---------- Customer Orders ----------

@router.get("/orders")
def list_customer_orders():
    with database() as db:
        ensure_mes_schema(db)
        sync_work_orders_from_st(db)
        rows = db.execute("SELECT * FROM mes_customer_orders ORDER BY id DESC").fetchall()
        return [_enrich_order(db, r) for r in rows]


@router.post("/orders", status_code=201)
def create_customer_order(payload: CustomerOrderCreate):
    with database() as db:
        ensure_mes_schema(db)
        for line in payload.lines:
            if not db.execute("SELECT 1 FROM mes_products WHERE code = ?", (line.product_code,)).fetchone():
                raise HTTPException(422, f"产品 {line.product_code} 不存在")
        number = (payload.number or "").strip() or _next_number(db, "mes_customer_orders", "CO")
        order_date = (payload.order_date or "").strip() or _today_str()
        try:
            order_id = db.execute(
                """INSERT INTO mes_customer_orders(number, customer, customer_ref, order_date, ship_date, note)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                (number, payload.customer.strip(), payload.customer_ref.strip(), order_date, payload.ship_date.strip(), payload.note.strip()),
            ).lastrowid
        except sqlite3.IntegrityError:
            raise HTTPException(409, f"客户订单号 {number} 已存在") from None
        for line in payload.lines:
            db.execute(
                "INSERT INTO mes_customer_order_lines(order_id, product_code, quantity) VALUES (?, ?, ?)",
                (order_id, line.product_code, line.quantity),
            )
        row = db.execute("SELECT * FROM mes_customer_orders WHERE id = ?", (order_id,)).fetchone()
        return _enrich_order(db, row)


def _create_line_work_order(db, batch_id, lines):
    first = lines[0]
    owners = {line["order_id"] for line in lines}
    due = min((line["ship_date"] for line in lines if line["ship_date"]), default="")
    now = _now_str()
    wo_id = db.execute(
        """INSERT INTO mes_work_orders
           (number, customer_order_id, customer_order_line_id, product_code, quantity, status,
            due_date, batch_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'entered', ?, ?, ?, ?)""",
        (_next_number(db, "mes_work_orders", "WO"), first["order_id"] if len(owners) == 1 else None,
         first["id"] if len(lines) == 1 else None, first["product_code"], sum(l["quantity"] for l in lines),
         due, batch_id, now, now),
    ).lastrowid
    db.executemany("UPDATE mes_customer_order_lines SET work_order_id=? WHERE id=?",
                   [(wo_id, line["id"]) for line in lines])
    return wo_id


def scheduled_line_groups(db, batch_id, parts):
    # 以排产冻结的材质和尺寸为准。既有工单的份额不再参与合并。
    specs = {}
    remaining = Counter()
    for part in parts:
        key = (part["order_no"], part.get("part_no"))
        spec = (part.get("part_no"), part["material"], part["length_mm"], part["width_mm"], part["height_mm"])
        if key in specs and specs[key] != spec:
            specs[key] = None
        else:
            specs[key] = spec
        remaining[key] += part["quantity"]
    groups = {}
    for line in db.execute("""
        SELECT l.*, o.number, o.ship_date FROM mes_customer_order_lines l
        JOIN mes_customer_orders o ON o.id=l.order_id WHERE o.batch_id=?
        ORDER BY l.work_order_id IS NULL, l.id
    """, (batch_id,)):
        key = (line["number"], line["product_code"])
        if not specs.get(key) or remaining[key] < line["quantity"]:
            continue
        remaining[key] -= line["quantity"]
        if not line["work_order_id"]:
            groups.setdefault(specs[key], []).append(line)
    return list(groups.values())


def ensure_scheduled_work_orders(db, batch_id, parts):
    return [_create_line_work_order(db, batch_id, lines)
            for lines in scheduled_line_groups(db, batch_id, parts)]


@router.post("/orders/{order_id}/lines/{line_id}/raise-wo", status_code=201)
def raise_work_order_from_line(order_id: int, line_id: int):
    with database() as db:
        ensure_mes_schema(db)
        if not db.in_transaction:
            db.execute("BEGIN IMMEDIATE")
        order = db.execute("SELECT * FROM mes_customer_orders WHERE id = ?", (order_id,)).fetchone()
        if not order:
            raise HTTPException(404, "找不到客户订单")
        line = db.execute(
            "SELECT * FROM mes_customer_order_lines WHERE id = ? AND order_id = ?",
            (line_id, order_id),
        ).fetchone()
        if not line:
            raise HTTPException(404, "找不到订单明细行")
        wo_id = line["work_order_id"]
        if not wo_id:
            for row in db.execute("SELECT data FROM schedules WHERE state='released'"):
                work = next((w for w in json.loads(row["data"])["work_orders"]
                             if w["batch_id"] == order["batch_id"]), None)
                if work:
                    ensure_scheduled_work_orders(db, order["batch_id"], work["lines"])
                    wo_id = db.execute("SELECT work_order_id FROM mes_customer_order_lines WHERE id=?",
                                       (line_id,)).fetchone()[0]
                    if not wo_id:
                        raise HTTPException(409, "该明细不在已排产需求中")
                    break
            else:
                wo_id = _create_line_work_order(db, order["batch_id"], [{**dict(line), "ship_date": order["ship_date"]}])
        return _enrich_work_order(db, db.execute("SELECT * FROM mes_work_orders WHERE id=?", (wo_id,)).fetchone())


def _bound_batch(db, batch_id):
    if not batch_id:
        return False
    return db.execute("""
        SELECT 1 FROM production_cycles WHERE batch_id=?
        UNION ALL
        SELECT 1 FROM schedules, json_each(schedules.data, '$.work_orders') AS work
        WHERE state='released' AND json_extract(work.value, '$.batch_id')=?
        LIMIT 1
    """, (batch_id, batch_id)).fetchone() is not None


def _order_parts(db, order, *, strict=True):
    parts = []
    for row in db.execute("""
        SELECT l.product_code, l.quantity, p.foam_material, p.length_mm, p.width_mm, p.height_mm
        FROM mes_customer_order_lines l LEFT JOIN mes_products p ON p.code=l.product_code
        WHERE l.order_id=? ORDER BY l.id
    """, (order["id"],)):
        if not strict and not row["foam_material"]:
            continue
        if not row["foam_material"] or min(row["length_mm"], row["width_mm"], row["height_mm"]) <= 0:
            raise HTTPException(422, f"{order['number']} 的 {row['product_code']} 缺少海绵材质或尺寸")
        parts.append({"order_no": order["number"], "part_no": row["product_code"],
                      "material": row["foam_material"], "quantity": row["quantity"],
                      **{key: row[key] for key in ("length_mm", "width_mm", "height_mm")}})
    if not parts:
        raise HTTPException(422, f"{order['number']} 没有订单明细")
    return parts


def _link_orders(db, orders, parts):
    batch_id = insert_batch(db, parts)["id"]
    for order in orders:
        db.execute("UPDATE mes_customer_orders SET batch_id=? WHERE id=?", (batch_id, order["id"]))
        db.execute("""UPDATE mes_work_orders SET batch_id=?, updated_at=?
                      WHERE customer_order_id=? AND batch_id IS NULL""",
                   (batch_id, _now_str(), order["id"]))
    return batch_id


def cycle_preview(db, days, anchor, *, only_start=None, only_order=None):
    groups = {}
    singles = []
    for row in db.execute("""SELECT id, number, customer, ship_date FROM mes_customer_orders
                             WHERE batch_id IS NULL ORDER BY ship_date, id"""):
        if only_order and row["id"] != only_order:
            continue
        try:
            ship = date.fromisoformat(row["ship_date"])
        except ValueError:
            if only_start:
                continue
            group = {"order_id": row["id"], "days": days, "orders": [], "parts": [], "errors": []}
            singles.append(group)
        else:
            if only_order:
                continue
            anchor = anchor or ship
            if only_start and not 0 <= (ship - only_start).days < days:
                continue
            try:
                start = ship - timedelta(days=(ship - anchor).days % days)
                end = start + timedelta(days=days - 1)
            except OverflowError:
                raise HTTPException(422, f"{row['number']} 发货日期超出节拍范围") from None
            group = groups.setdefault(start, {"start_date": start, "end_date": end, "days": days,
                                              "orders": [], "parts": [], "errors": []})
        group["orders"].append(dict(row))
        try:
            group["parts"].extend(_order_parts(db, row))
        except HTTPException as issue:
            group["errors"].append(issue.detail)
    return {"anchor": anchor, "groups": list(groups.values()), "singles": singles,
            "undated": [g["orders"][0]["number"] for g in singles]}


@router.get("/production-cycles")
def preview_cycles(days: int = Query(3, ge=1, le=365), anchor: date | None = None):
    with database() as db:
        ensure_mes_schema(db)
        return cycle_preview(db, days, anchor)


class CycleRequest(BaseModel):
    start_date: date
    days: int = Field(ge=1, le=365)
    parts: list[dict] = Field(min_length=1)


class UndatedRequest(BaseModel):
    order_id: int = Field(gt=0)
    parts: list[dict] = Field(min_length=1)


def bind_demand(db, request: CycleRequest | UndatedRequest):
    # 调用方持有写锁。以数据库的订单重新计算明细，拒绝过期或不完整的预览。
    if isinstance(request, CycleRequest):
        candidates = cycle_preview(db, request.days, request.start_date, only_start=request.start_date)["groups"]
    else:
        candidates = cycle_preview(db, 1, None, only_order=request.order_id)["singles"]
    if not candidates or candidates[0]["errors"] or candidates[0]["parts"] != request.parts:
        raise HTTPException(409, "待排需求已变化，请移除失效批次后重新加入")
    group = candidates[0]
    batch_id = _link_orders(db, group["orders"], group["parts"])
    if isinstance(request, CycleRequest):
        db.execute("""INSERT INTO production_cycles(batch_id, start_date, end_date, days)
                      VALUES (?, ?, ?, ?)""",
                   (batch_id, request.start_date.isoformat(), group["end_date"].isoformat(), request.days))
    return {"batch_id": batch_id, **group}


@router.post("/production-cycles", status_code=201)
def create_cycle(payload: CycleRequest):
    with database() as db:
        ensure_mes_schema(db)
        if not db.in_transaction:
            db.execute("BEGIN IMMEDIATE")
        return bind_demand(db, payload)


@router.post("/orders/{order_id}/push-nesting")
def push_order_to_nesting(order_id: int):
    with database() as db:
        ensure_mes_schema(db)
        if not db.in_transaction:
            db.execute("BEGIN IMMEDIATE")
        order = db.execute("SELECT * FROM mes_customer_orders WHERE id=?", (order_id,)).fetchone()
        if not order:
            raise HTTPException(404, "找不到客户订单")
        if not _bound_batch(db, order["batch_id"]):
            _link_orders(db, [order], _order_parts(db, order, strict=False))
            order = db.execute("SELECT * FROM mes_customer_orders WHERE id=?", (order_id,)).fetchone()
        return {"batch_id": order["batch_id"], "order": _enrich_order(db, order)}


# ---------- Work Orders ----------

@router.get("/work-orders")
def list_work_orders(status: str | None = None):
    with database() as db:
        ensure_mes_schema(db)
        sync_work_orders_from_st(db)
        if status:
            rows = db.execute(
                "SELECT * FROM mes_work_orders WHERE status = ? ORDER BY id DESC", (status,)
            ).fetchall()
        else:
            rows = db.execute("SELECT * FROM mes_work_orders ORDER BY id DESC").fetchall()
        slots = released_slots(db)
        return [_enrich_work_order(db, r, slots) for r in rows]


@router.get("/work-orders/{wo_id}")
def get_work_order(wo_id: int):
    with database() as db:
        ensure_mes_schema(db)
        sync_work_orders_from_st(db)
        row = db.execute("SELECT * FROM mes_work_orders WHERE id = ?", (wo_id,)).fetchone()
        if not row:
            raise HTTPException(404, "找不到生产工单")
        return _enrich_work_order(db, row)


@router.post("/work-orders", status_code=201)
def create_work_order(payload: WorkOrderCreate):
    with database() as db:
        ensure_mes_schema(db)
        if not db.execute("SELECT 1 FROM mes_products WHERE code = ?", (payload.product_code,)).fetchone():
            raise HTTPException(422, f"产品 {payload.product_code} 不存在")
        batch_id = None
        if payload.customer_order_id:
            co = db.execute(
                "SELECT id, batch_id FROM mes_customer_orders WHERE id = ?", (payload.customer_order_id,)
            ).fetchone()
            if not co:
                raise HTTPException(404, "关联的客户订单不存在")
            batch_id = co["batch_id"]
        number = _next_number(db, "mes_work_orders", "WO")
        now = _now_str()
        wo_id = db.execute(
            """INSERT INTO mes_work_orders
               (number, customer_order_id, product_code, quantity, status, technician, workstation, due_date, batch_id, created_at, updated_at)
               VALUES (?, ?, ?, ?, 'entered', ?, ?, ?, ?, ?, ?)""",
            (
                number, payload.customer_order_id, payload.product_code, payload.quantity,
                payload.technician.strip(), payload.workstation.strip(), payload.due_date.strip(),
                batch_id, now, now,
            ),
        ).lastrowid
        row = db.execute("SELECT * FROM mes_work_orders WHERE id = ?", (wo_id,)).fetchone()
        return _enrich_work_order(db, row)


@router.patch("/work-orders/{wo_id}")
def patch_work_order(wo_id: int, payload: WorkOrderPatch):
    with database() as db:
        ensure_mes_schema(db)
        row = db.execute("SELECT * FROM mes_work_orders WHERE id = ?", (wo_id,)).fetchone()
        if not row:
            raise HTTPException(404, "找不到生产工单")

        updates: dict[str, Any] = {}
        if payload.technician is not None:
            updates["technician"] = payload.technician.strip()
        if payload.workstation is not None:
            updates["workstation"] = payload.workstation.strip()
        if payload.due_date is not None:
            updates["due_date"] = payload.due_date.strip()

        if payload.status is not None and payload.status != row["status"]:
            prod = db.execute("SELECT foam_material FROM mes_products WHERE code = ?", (row["product_code"],)).fetchone()
            is_foam = bool(prod and prod["foam_material"])
            if is_foam and payload.status in ("qa", "complete") and not payload.force_skip_foam:
                progress = get_batch_progress(db, row["batch_id"]) if row["batch_id"] else None
                if not progress or not progress["production_complete"]:
                    raise HTTPException(
                        409,
                        "海绵工单尚未完成全部切割生产任务，请先完成 3D 排料、工序派发和生产报工（或在应急时选择强制跳过校验）",
                    )
            updates["status"] = payload.status

        if updates:
            updates["updated_at"] = _now_str()
            cols = ", ".join(f"{k} = ?" for k in updates)
            db.execute(f"UPDATE mes_work_orders SET {cols} WHERE id = ?", (*updates.values(), wo_id))

        updated = db.execute("SELECT * FROM mes_work_orders WHERE id = ?", (wo_id,)).fetchone()
        return _enrich_work_order(db, updated)


@router.post("/work-orders/{wo_id}/push-nesting")
def push_work_order_to_nesting(wo_id: int):
    with database() as db:
        ensure_mes_schema(db)
        if not db.in_transaction:
            db.execute("BEGIN IMMEDIATE")
        wo = db.execute("SELECT * FROM mes_work_orders WHERE id = ?", (wo_id,)).fetchone()
        if not wo:
            raise HTTPException(404, "找不到生产工单")
        if _bound_batch(db, wo["batch_id"]):
            return {"batch_id": wo["batch_id"], "work_order": _enrich_work_order(db, wo)}
        prod = db.execute("SELECT * FROM mes_products WHERE code = ?", (wo["product_code"],)).fetchone()
        if not prod or not prod["foam_material"]:
            raise HTTPException(422, f"产品 {wo['product_code']} 未配置海绵材质，无法推送排料")
        if prod["length_mm"] <= 0 or prod["width_mm"] <= 0 or prod["height_mm"] <= 0:
            raise HTTPException(422, f"产品 {prod['code']} 的海绵长宽高尺寸不完整")
        order_no = wo["number"]
        if wo["customer_order_id"]:
            co = db.execute("SELECT number FROM mes_customer_orders WHERE id = ?", (wo["customer_order_id"],)).fetchone()
            if co:
                order_no = co["number"]
        st_lines = [{
            "order_no": order_no,
            "part_no": prod["code"],
            "material": prod["foam_material"],
            "length_mm": int(prod["length_mm"]),
            "width_mm": int(prod["width_mm"]),
            "height_mm": int(prod["height_mm"]),
            "quantity": int(wo["quantity"]),
        }]

        batch_id = insert_batch(db, st_lines)["id"]
        db.execute(
            "UPDATE mes_work_orders SET batch_id = ?, updated_at = ? WHERE id = ?",
            (batch_id, _now_str(), wo_id),
        )
        wo = db.execute("SELECT * FROM mes_work_orders WHERE id = ?", (wo_id,)).fetchone()
        if wo["customer_order_id"]:
            db.execute(
                "UPDATE mes_customer_orders SET batch_id = ? WHERE id = ? AND batch_id IS NULL",
                (batch_id, wo["customer_order_id"]),
            )
        return {"batch_id": batch_id, "work_order": _enrich_work_order(db, wo)}


# ---------- Batch Links ----------

@router.get("/batches/{batch_id}/links")
def get_batch_links(batch_id: int):
    with database() as db:
        ensure_mes_schema(db)
        sync_work_orders_from_st(db)
        orders = [
            dict(r)
            for r in db.execute(
                "SELECT id, number, customer, ship_date, batch_id FROM mes_customer_orders WHERE batch_id = ? ORDER BY id DESC",
                (batch_id,),
            ).fetchall()
        ]
        work_orders = [
            dict(r)
            for r in db.execute(
                "SELECT id, number, product_code, quantity, status, technician, due_date, batch_id FROM mes_work_orders WHERE batch_id = ? ORDER BY id DESC",
                (batch_id,),
            ).fetchall()
        ]
        progress = get_batch_progress(db, batch_id)
        return {
            "batch_id": batch_id,
            "customer_orders": orders,
            "work_orders": work_orders,
            "progress": progress,
        }


# ---------- Quality ----------

@router.get("/quality")
def list_quality():
    with database() as db:
        ensure_mes_schema(db)
        qa_rows = db.execute(
            """SELECT q.*, w.number AS work_order_number, w.product_code, w.batch_id
               FROM mes_quality_records q
               JOIN mes_work_orders w ON w.id = q.work_order_id
               ORDER BY q.id DESC"""
        ).fetchall()
        qa_records = [dict(r) for r in qa_rows]

        # Combine st production task events (completed / failed)
        event_rows = db.execute(
            """SELECT e.id, e.task_id, e.status, e.operator, e.quantity, e.note, e.created,
                      t.action, t.target, r.workpiece, r.line_name, j.batch_id,
                      pr.data AS receipt_data, rp.data AS plan_data
               FROM production_task_events e
               JOIN production_tasks t ON t.id = e.task_id
               JOIN production_runs r ON r.id = t.run_id
               JOIN routing_plans rp ON rp.id = r.plan_id
               JOIN jobs j ON j.id = rp.job_id
               LEFT JOIN production_part_receipts pr ON pr.event_id = e.id
               WHERE e.status IN ('completed', 'failed')
               ORDER BY e.id DESC
               LIMIT 100"""
        ).fetchall()

        st_events = []
        st_good = 0
        st_defect = 0
        for er in event_rows:
            planned = None
            actual = er["quantity"]
            defect = 0
            if er["receipt_data"]:
                receipts = json.loads(er["receipt_data"])
                actual = sum(int(i.get("quantity", 0)) for i in receipts)
                foam = json.loads(er["plan_data"]).get("foam")
                planned = sum(foam_counts(foam).values()) if foam else actual
                defect = max(0, planned - actual)
                st_good += actual
                st_defect += defect
            elif er["status"] == "completed" and actual:
                st_good += int(actual)

            st_events.append({
                "id": er["id"],
                "task_id": er["task_id"],
                "batch_id": er["batch_id"],
                "workpiece": er["workpiece"],
                "line_name": er["line_name"],
                "action": er["action"],
                "target": er["target"],
                "status": er["status"],
                "operator": er["operator"],
                "planned_qty": planned,
                "good_qty": actual if er["status"] == "completed" else 0,
                "defect_qty": defect,
                "note": er["note"],
                "created": er["created"],
            })

        qa_pass = sum(1 for r in qa_records if r["result"] == "pass")
        qa_rework = sum(1 for r in qa_records if r["result"] == "rework")
        qa_scrap = sum(1 for r in qa_records if r["result"] == "scrap")
        total_pass = qa_pass + st_good
        total_defect = qa_rework + qa_scrap + st_defect
        yield_rate = round(total_pass / (total_pass + total_defect), 4) if (total_pass + total_defect) > 0 else 1.0

        return {
            "summary": {
                "qa_pass": qa_pass,
                "qa_rework": qa_rework,
                "qa_scrap": qa_scrap,
                "st_good": st_good,
                "st_defect": st_defect,
                "total_pass": total_pass,
                "total_defect": total_defect,
                "yield_rate": yield_rate,
            },
            "qa_records": qa_records,
            "production_events": st_events,
        }


@router.post("/quality", status_code=201)
def create_quality_record(payload: QualityRecordCreate):
    with database() as db:
        ensure_mes_schema(db)
        wo = db.execute("SELECT id, number, product_code FROM mes_work_orders WHERE id = ?", (payload.work_order_id,)).fetchone()
        if not wo:
            raise HTTPException(404, "找不到关联的生产工单")
        if payload.result in ("rework", "scrap") and not payload.reason.strip():
            raise HTTPException(422, "返工或报废记录必须填写不良原因")
        rec_id = db.execute(
            """INSERT INTO mes_quality_records(work_order_id, serial_no, result, reason, inspector)
               VALUES (?, ?, ?, ?, ?)""",
            (payload.work_order_id, payload.serial_no.strip(), payload.result, payload.reason.strip(), payload.inspector.strip()),
        ).lastrowid
        row = db.execute(
            """SELECT q.*, w.number AS work_order_number, w.product_code, w.batch_id
               FROM mes_quality_records q
               JOIN mes_work_orders w ON w.id = q.work_order_id
               WHERE q.id = ?""",
            (rec_id,),
        ).fetchone()
        return dict(row)


# ---------- Traceability ----------

@router.get("/traceability")
def search_traceability(q: str = Query(default="", max_length=120)):
    term = q.strip()
    with database() as db:
        ensure_mes_schema(db)
        sync_work_orders_from_st(db)

        batch_ids: set[int] = set()
        wo_ids: set[int] = set()
        order_ids: set[int] = set()

        if not term:
            # Return latest chains (up to 10)
            for r in db.execute("SELECT id, batch_id FROM mes_customer_orders ORDER BY id DESC LIMIT 10"):
                order_ids.add(r["id"])
                if r["batch_id"]:
                    batch_ids.add(r["batch_id"])
            for r in db.execute("SELECT id, batch_id FROM mes_work_orders ORDER BY id DESC LIMIT 10"):
                wo_ids.add(r["id"])
                if r["batch_id"]:
                    batch_ids.add(r["batch_id"])
        else:
            like = f"%{term}%"
            for r in db.execute(
                "SELECT id, batch_id FROM mes_customer_orders WHERE number LIKE ? OR customer LIKE ? OR customer_ref LIKE ?",
                (like, like, like),
            ):
                order_ids.add(r["id"])
                if r["batch_id"]:
                    batch_ids.add(r["batch_id"])
            for r in db.execute(
                "SELECT id, customer_order_id, batch_id FROM mes_work_orders WHERE number LIKE ? OR product_code LIKE ? OR technician LIKE ?",
                (like, like, like),
            ):
                wo_ids.add(r["id"])
                if r["customer_order_id"]:
                    order_ids.add(r["customer_order_id"])
                if r["batch_id"]:
                    batch_ids.add(r["batch_id"])
            for r in db.execute(
                "SELECT work_order_id FROM mes_quality_records WHERE serial_no LIKE ? OR reason LIKE ? OR inspector LIKE ?",
                (like, like, like),
            ):
                wo_ids.add(r["work_order_id"])
            for r in db.execute(
                """SELECT j.batch_id FROM production_runs pr
                   JOIN routing_plans rp ON rp.id = pr.plan_id
                   JOIN jobs j ON j.id = rp.job_id
                   WHERE pr.workpiece LIKE ?""",
                (like,),
            ):
                batch_ids.add(r["batch_id"])
            if term.lstrip("#").isdigit():
                bid = int(term.lstrip("#"))
                if db.execute("SELECT 1 FROM batches WHERE id = ?", (bid,)).fetchone():
                    batch_ids.add(bid)

        # Expand links across orders <-> work orders <-> batches
        if wo_ids:
            ph = ",".join("?" for _ in wo_ids)
            for r in db.execute(f"SELECT customer_order_id, batch_id FROM mes_work_orders WHERE id IN ({ph})", list(wo_ids)):
                if r["customer_order_id"]:
                    order_ids.add(r["customer_order_id"])
                if r["batch_id"]:
                    batch_ids.add(r["batch_id"])
        if order_ids:
            ph = ",".join("?" for _ in order_ids)
            for r in db.execute(f"SELECT id, batch_id FROM mes_work_orders WHERE customer_order_id IN ({ph})", list(order_ids)):
                wo_ids.add(r["id"])
                if r["batch_id"]:
                    batch_ids.add(r["batch_id"])
        if batch_ids:
            ph = ",".join("?" for _ in batch_ids)
            for r in db.execute(f"SELECT id FROM mes_customer_orders WHERE batch_id IN ({ph})", list(batch_ids)):
                order_ids.add(r["id"])
            for r in db.execute(f"SELECT id FROM mes_work_orders WHERE batch_id IN ({ph})", list(batch_ids)):
                wo_ids.add(r["id"])

        chains = []
        handled_wos: set[int] = set()
        handled_batches: set[int] = set()

        def build_chain(order_row, wo_rows, bid):
            progress = get_batch_progress(db, bid) if bid else None
            runs = []
            if bid:
                runs = [
                    dict(r)
                    for r in db.execute(
                        """SELECT pr.id, pr.workpiece, pr.line_code, pr.line_name, pr.created,
                                  (SELECT COUNT(*) FROM production_tasks t WHERE t.run_id = pr.id) AS task_total,
                                  (SELECT COUNT(*) FROM production_tasks t WHERE t.run_id = pr.id AND t.status = 'completed') AS task_completed
                           FROM production_runs pr
                           JOIN routing_plans rp ON rp.id = pr.plan_id
                           JOIN jobs j ON j.id = rp.job_id
                           WHERE j.batch_id = ?
                           ORDER BY pr.id DESC""",
                        (bid,),
                    ).fetchall()
                ]
            qa_list = []
            if wo_rows:
                wids = [w["id"] for w in wo_rows]
                ph = ",".join("?" for _ in wids)
                qa_list = [
                    dict(r)
                    for r in db.execute(
                        f"""SELECT q.*, w.number AS work_order_number
                            FROM mes_quality_records q
                            JOIN mes_work_orders w ON w.id = q.work_order_id
                            WHERE q.work_order_id IN ({ph}) ORDER BY q.id DESC""",
                        wids,
                    ).fetchall()
                ]
            return {
                "customer_order": _enrich_order(db, order_row) if order_row else None,
                "work_orders": [_enrich_work_order(db, w) for w in wo_rows],
                "batch_id": bid,
                "progress": progress,
                "production_runs": runs,
                "quality_records": qa_list,
            }

        for oid in sorted(order_ids, reverse=True):
            o_row = db.execute("SELECT * FROM mes_customer_orders WHERE id = ?", (oid,)).fetchone()
            if not o_row:
                continue
            w_rows = db.execute("""
                SELECT * FROM mes_work_orders WHERE customer_order_id=? OR id IN (
                    SELECT work_order_id FROM mes_customer_order_lines WHERE order_id=?
                ) ORDER BY id DESC
            """, (oid, oid)).fetchall()
            bid = o_row["batch_id"] or next((w["batch_id"] for w in w_rows if w["batch_id"]), None)
            for w in w_rows:
                handled_wos.add(w["id"])
            if bid:
                handled_batches.add(bid)
            chains.append(build_chain(o_row, w_rows, bid))

        for wid in sorted(wo_ids - handled_wos, reverse=True):
            w_row = db.execute("SELECT * FROM mes_work_orders WHERE id = ?", (wid,)).fetchone()
            if not w_row:
                continue
            bid = w_row["batch_id"]
            if bid:
                handled_batches.add(bid)
            chains.append(build_chain(None, [w_row], bid))

        for bid in sorted(batch_ids - handled_batches, reverse=True):
            chains.append(build_chain(None, [], bid))

        return {"query": term, "chains": chains}


# ---------- Machines ----------

@router.get("/machine-models")
def machine_models():
    return list(MODELS.values())


@router.get("/machines")
def list_machines():
    with database() as db:
        ensure_mes_schema(db)
        if not db.in_transaction:
            db.execute("BEGIN")
        rows = db.execute("SELECT * FROM mes_machines ORDER BY code").fetchall()
        bound = assignments(db)
        machines = machine_states(db)
        return [{**machine_record(r), "version": machines[r["code"]]["version"],
                 "station_code": bound[r["code"]][2]["code"] if r["code"] in bound else ""}
                for r in rows]


@router.post("/machines", status_code=201)
def create_machine(payload: MachinePayload):
    code = payload.code.strip()
    if not code:
        raise HTTPException(422, "设备编码不能为空")
    with database() as db:
        ensure_mes_schema(db)
        now = _now_str()
        try:
            db.execute(
                """INSERT INTO mes_machines(code, name, station_kind, line_code, status, last_maintenance, note, updated_at, settings)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (code, payload.name.strip(), payload.station_kind.strip(), payload.line_code.strip(),
                 payload.status, payload.last_maintenance.strip(), payload.note.strip(), now, settings(payload)),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(409, f"设备编码 {code} 已存在") from None
        row = db.execute("SELECT * FROM mes_machines WHERE code = ?", (code,)).fetchone()
        return machine_record(row)


@router.put("/machines/{code:path}")
def update_machine(code: str, payload: MachineUpdatePayload):
    with database() as db:
        ensure_mes_schema(db)
        if not db.in_transaction:
            db.execute("BEGIN IMMEDIATE")
        binding = assignments(db).get(code)
        if binding:
            _, line_code, station = binding
            if (line_code != payload.line_code or station["kind"] != payload.station_kind
                    or station.get("model", "") != payload.model):
                raise HTTPException(409, "设备已绑定工位，请先在产线拓扑解除绑定")
        change_machine(db, code, payload.status, "设备台账", payload.note.strip() or "台账变更",
                       payload.version, ledger=True)
        db.execute(
            """UPDATE mes_machines
               SET name = ?, station_kind = ?, line_code = ?, last_maintenance = ?, note = ?, updated_at = ?, settings = ?
               WHERE code = ?""",
            (payload.name.strip(), payload.station_kind.strip(), payload.line_code.strip(),
             payload.last_maintenance.strip(), payload.note.strip(), _now_str(), settings(payload), code),
        )
        row = db.execute("SELECT * FROM mes_machines WHERE code = ?", (code,)).fetchone()
        return {**machine_record(row), "version": machine_states(db)[code]["version"]}


@router.delete("/machines/{code:path}", status_code=204)
def delete_machine(code: str):
    with database() as db:
        ensure_mes_schema(db)
        db.execute("BEGIN IMMEDIATE")
        if code in assignments(db):
            raise HTTPException(409, "设备已绑定工位，请先在产线拓扑解除绑定")
        res = db.execute("DELETE FROM mes_machines WHERE code = ?", (code,))
        if not res.rowcount:
            raise HTTPException(404, f"找不到设备 {code}")



# ---------------------------------------------------------------------------
# 余料管理：切割剩余余料收集、余料库维护，以及排料时从余料库 + 原泡库双库采料。
# ---------------------------------------------------------------------------

OFFCUT_SCHEMA = """
CREATE TABLE IF NOT EXISTS mes_offcuts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    material TEXT NOT NULL,
    length_mm INTEGER NOT NULL,
    width_mm INTEGER NOT NULL,
    height_mm INTEGER NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'available' CHECK(status IN ('available', 'used', 'scrapped')),
    source_job_id INTEGER,
    source_foam_index INTEGER,
    source_run_id INTEGER,
    source_batch_id INTEGER,
    source_stock_code TEXT DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    used_job_id INTEGER,
    used_at TEXT,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS mes_offcuts_by_source ON mes_offcuts(source_job_id, source_foam_index);
CREATE TABLE IF NOT EXISTS mes_offcut_collections (
    job_id INTEGER NOT NULL,
    foam_index INTEGER NOT NULL,
    run_id INTEGER,
    min_dim INTEGER NOT NULL DEFAULT 150,
    offcut_count INTEGER NOT NULL DEFAULT 0,
    collected_at TEXT NOT NULL,
    PRIMARY KEY(job_id, foam_index)
);
CREATE TABLE IF NOT EXISTS mes_offcut_usage (
    offcut_id INTEGER NOT NULL REFERENCES mes_offcuts(id) ON DELETE CASCADE,
    job_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    used_at TEXT NOT NULL,
    PRIMARY KEY(offcut_id, job_id)
);
"""

OFFCUT_KINDS = {"tail": "长度尾料", "top": "顶部余料", "side": "宽度边料", "end": "段内端料"}


def ensure_offcut_schema(db: sqlite3.Connection) -> None:
    # executescript 会提前提交末工序的任务、设备及零件回执。
    for statement in OFFCUT_SCHEMA.split(";"):
        if statement.strip():
            db.execute(statement)
    if db.execute("SELECT COUNT(*) FROM mes_offcuts").fetchone()[0] == 0:
        seed_demo_offcuts(db)


def seed_demo_offcuts(db: sqlite3.Connection) -> None:
    # 演示余料与演示产品材质（45D / 50D）一致，便于直接体验双库采料。
    stamp = date.today().strftime("%Y%m%d")
    samples = [
        (f"REM-{stamp}-001", "45D", 1200, 1500, 380, 1, "演示余料：上次切割 45D 长泡剩下的尾料"),
        (f"REM-{stamp}-002", "50D", 900, 1400, 300, 2, "演示余料：记忆棉切割后的整块余料"),
    ]
    db.executemany(
        """INSERT OR IGNORE INTO mes_offcuts(code, material, length_mm, width_mm, height_mm, quantity, note, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        [(*row, _now_str()) for row in samples],
    )


def _next_offcut_code(db: sqlite3.Connection) -> str:
    stamp = date.today().strftime("%Y%m%d")
    rows = db.execute("SELECT code FROM mes_offcuts WHERE code LIKE ?", (f"REM-{stamp}-%",)).fetchall()
    max_seq = 0
    for row in rows:
        tail = row["code"].rsplit("-", 1)[-1]
        if tail.isdigit():
            max_seq = max(max_seq, int(tail))
    return f"REM-{stamp}-{max_seq + 1:03d}"


def _packed(foam) -> bool:
    return any(layer.get("parts") for section in foam.get("sections", []) for layer in section.get("layers", []))


def packed_foam_indices(results) -> list[int]:
    # 与 workspace.packed_foams 相同的顺序：展平各材质结果，只保留真正排入零件的泡体。
    foams = [foam for result in results for foam in result.get("foams", [])]
    return [index for index, foam in enumerate(foams) if _packed(foam)]


def _skin_settings(snapshot) -> tuple[int, int, int]:
    settings = (snapshot or {}).get("settings") or {}
    return (int(settings.get("side_skin") or 0), int(settings.get("top_skin") or 0),
            int(settings.get("bottom_skin") or 0))


def _merge_intervals(intervals):
    merged = []
    for start, end in sorted(intervals):
        if end <= start:
            continue
        if merged and start <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], end)
        else:
            merged.append([start, end])
    return merged


def compute_foam_offcuts(foam, min_dim=150, skins=(0, 0, 0)):
    """从一块已排料泡体中提取可再利用的矩形余料块。

    泡体坐标：x 沿长度（sections[i].x / length），y 沿宽度，z 沿高度（layers[j].z）。
    - 长度尾料：最后一个泡段之后到泡体末端的整截面余料；
    - 顶部余料：每个泡段内层组堆叠顶面到可用高度顶面（扣除顶皮）的整段余料；
    - 宽度边料 / 段内端料：每个层组内，零件包络之外、扣除边皮后的整条边料。
    三类余料互不重叠；相同尺寸合并数量。三个轴向尺寸均须 >= min_dim。
    """
    side, top, _bottom = skins
    foam_l = int(foam.get("length_mm") or 0)
    foam_w = int(foam.get("width_mm") or 0)
    foam_h = int(foam.get("height_mm") or 0)
    sections = foam.get("sections") or []
    found: dict[tuple[int, int, int], dict] = {}

    def add(kind, length, width, height, quantity=1):
        length, width, height = int(round(length)), int(round(width)), int(round(height))
        if quantity <= 0 or min(length, width, height) < min_dim:
            return
        entry = found.setdefault((length, width, height), {
            "length_mm": length, "width_mm": width, "height_mm": height, "quantity": 0, "kinds": [],
        })
        entry["quantity"] += quantity
        if kind not in entry["kinds"]:
            entry["kinds"].append(kind)

    if not sections or foam_l <= 0:
        return []

    # 1. 长度尾料
    used_end = max(int(section.get("x", 0)) + int(section.get("length", 0)) for section in sections)
    add("tail", foam_l - used_end, foam_w, foam_h)

    usable_top = foam_h - top
    for section in sections:
        section_x = int(section.get("x", 0))
        section_l = int(section.get("length", 0))
        layers = [layer for layer in section.get("layers", []) if layer.get("parts")]
        if not layers:
            continue
        # 2. 顶部余料
        stack_top = max(int(layer["z"]) + int(layer["thickness"]) * int(layer["repeat"]) for layer in layers)
        add("top", section_l, foam_w, usable_top - stack_top)

        # 3. 层组内边料
        inner_x0, inner_x1 = section_x + side, section_x + section_l - side
        inner_y0, inner_y1 = side, foam_w - side
        for layer in layers:
            parts = layer["parts"]
            slab_h = int(layer["thickness"]) * int(layer["repeat"])
            y_cover = _merge_intervals((int(p["y"]), int(p["y"]) + int(p["w"])) for p in parts)
            x_cover = _merge_intervals((int(p["x"]), int(p["x"]) + int(p["l"])) for p in parts)
            y_low = max(inner_y0, y_cover[0][0])
            y_high = min(inner_y1, y_cover[-1][1])
            add("side", section_l, y_low - inner_y0, slab_h)
            add("side", section_l, inner_y1 - y_high, slab_h)
            x_low = max(inner_x0, x_cover[0][0])
            x_high = min(inner_x1, x_cover[-1][1])
            add("end", x_low - inner_x0, y_high - y_low, slab_h)
            add("end", inner_x1 - x_high, y_high - y_low, slab_h)

    result = sorted(found.values(), key=lambda item: -(item["length_mm"] * item["width_mm"] * item["height_mm"]))
    for entry in result:
        entry["kind_labels"] = [OFFCUT_KINDS[kind] for kind in entry["kinds"]]
        entry["material"] = foam.get("material", "")
        entry["source_stock_code"] = foam.get("code", "")
        entry["volume_m3"] = round(
            entry["length_mm"] * entry["width_mm"] * entry["height_mm"] * entry["quantity"] / 1e9, 4)
    return result


def _job_for_offcuts(db, job_id):
    row = db.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "找不到排料任务")
    if row["status"] != "done":
        raise HTTPException(409, "排料任务尚未计算完成，不能收集余料")
    return row


def _foam_collection_plan(db, job_id, foam_index=None, min_dim=150):
    row = _job_for_offcuts(db, job_id)
    results = json.loads(row["result"])
    skins = _skin_settings(json.loads(row["input"] or "{}"))
    foams = [foam for result in results for foam in result.get("foams", [])]
    indices = packed_foam_indices(results)
    if foam_index is not None:
        if foam_index < 0 or foam_index >= len(indices):
            raise HTTPException(422, "找不到所选的排料泡体")
        targets = [foam_index]
    else:
        targets = list(range(len(indices)))
    plan = []
    for index in targets:
        foam = foams[indices[index]]
        collected = db.execute(
            "SELECT * FROM mes_offcut_collections WHERE job_id=? AND foam_index=?", (job_id, index)
        ).fetchone()
        existing = [dict(item) for item in db.execute(
            "SELECT * FROM mes_offcuts WHERE source_job_id=? AND source_foam_index=? ORDER BY id", (job_id, index)
        )]
        plan.append({
            "foam_index": index,
            "stock_code": foam.get("code", ""),
            "stock_source": foam.get("source") or foam.get("stock_source") or "raw",
            "material": foam.get("material", ""),
            "foam_size": [foam.get("length_mm"), foam.get("width_mm"), foam.get("height_mm")],
            "already_collected": collected is not None,
            "collected_at": collected["collected_at"] if collected else None,
            "offcuts": compute_foam_offcuts(foam, min_dim, skins),
            "collected_offcuts": existing,
        })
    return row, plan


def preview_offcuts_for_job(db, job_id, foam_index=None, min_dim=150):
    ensure_offcut_schema(db)
    row, plan = _foam_collection_plan(db, job_id, foam_index, min_dim)
    return {
        "job_id": job_id,
        "batch_id": row["batch_id"],
        "min_dim": min_dim,
        "already_collected": bool(plan) and all(item["already_collected"] for item in plan),
        "foams": plan,
        "total_offcuts": sum(item["quantity"] for foam in plan for item in foam["offcuts"]),
    }


def collect_offcuts_for_job(db, job_id, foam_index=None, run_id=None, min_dim=150):
    ensure_offcut_schema(db)
    row, plan = _foam_collection_plan(db, job_id, foam_index, min_dim)
    created, existing = [], []
    already = bool(plan)
    for foam in plan:
        if foam["already_collected"]:
            existing.extend(foam["collected_offcuts"])
            continue
        already = False
        count = 0
        for item in foam["offcuts"]:
            cursor = db.execute(
                """INSERT INTO mes_offcuts(code, material, length_mm, width_mm, height_mm, quantity, status,
                       source_job_id, source_foam_index, source_run_id, source_batch_id, source_stock_code, note, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, 'available', ?, ?, ?, ?, ?, ?, ?)""",
                (_next_offcut_code(db), foam["material"], item["length_mm"], item["width_mm"], item["height_mm"],
                 item["quantity"], job_id, foam["foam_index"], run_id, row["batch_id"], foam["stock_code"],
                 f"{'、'.join(item['kind_labels'])} · 排料 #{job_id} 第 {foam['foam_index'] + 1} 块（{foam['stock_code']}）",
                 _now_str()),
            )
            created.append(dict(db.execute("SELECT * FROM mes_offcuts WHERE id=?", (cursor.lastrowid,)).fetchone()))
            count += item["quantity"]
        db.execute(
            """INSERT INTO mes_offcut_collections(job_id, foam_index, run_id, min_dim, offcut_count, collected_at)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (job_id, foam["foam_index"], run_id, min_dim, count, _now_str()),
        )
    return {
        "job_id": job_id,
        "already_collected": already,
        "created": created,
        "existing": existing,
        "offcuts": created + existing,
        "created_count": sum(item["quantity"] for item in created),
    }


def offcuts_for_run(db, run_id):
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mes_offcuts'").fetchone():
        return [], False
    rows = [dict(row) for row in db.execute("SELECT * FROM mes_offcuts WHERE source_run_id=? ORDER BY id", (run_id,))]
    collected = db.execute(
        "SELECT 1 FROM mes_offcut_collections WHERE run_id=? LIMIT 1", (run_id,)
    ).fetchone() is not None
    return rows, collected


def collect_offcuts_after_final_task(db, task_id):
    """泡体最后一道工序完工时，自动把该泡体切割剩余的余料收入余料库。"""
    if db.execute("SELECT 1 FROM production_tasks WHERE predecessor_id=?", (task_id,)).fetchone():
        return None  # 不是该泡体的最后一道工序
    task = db.execute(
        """SELECT t.run_id, p.job_id, json_extract(p.data, '$.foam_index') AS foam_index
           FROM production_tasks t JOIN production_runs r ON r.id=t.run_id
           JOIN routing_plans p ON p.id=r.plan_id WHERE t.id=?""",
        (task_id,),
    ).fetchone()
    if task is None or task["foam_index"] is None:
        return None
    result = collect_offcuts_for_job(db, task["job_id"], foam_index=task["foam_index"], run_id=task["run_id"])
    return {
        "job_id": task["job_id"],
        "foam_index": task["foam_index"],
        "run_id": task["run_id"],
        "already_collected": result["already_collected"],
        "offcuts": result["offcuts"],
        "count": sum(item["quantity"] for item in result["offcuts"]),
    }


# ---- 双库采料：余料库 -> 排料库存条目，以及核对 / 撤回时的余料占用与还原 ----

def available_offcut_stock(db) -> list[dict]:
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mes_offcuts'").fetchone():
        return []
    return [{
        "code": row["code"], "material": row["material"],
        "length_mm": row["length_mm"], "width_mm": row["width_mm"], "height_mm": row["height_mm"],
        "quantity": row["quantity"], "kind": "measured", "source": "offcut", "offcut_id": row["id"],
    } for row in db.execute(
        "SELECT * FROM mes_offcuts WHERE status='available' AND quantity > 0 ORDER BY code"
    )]


def _offcut_row_for_foam(db, foam):
    if foam.get("offcut_id"):
        row = db.execute("SELECT * FROM mes_offcuts WHERE id=?", (foam["offcut_id"],)).fetchone()
        if row is not None:
            return row
    return db.execute("SELECT * FROM mes_offcuts WHERE code=?", (foam.get("code"),)).fetchone()


def consume_offcuts_for_job(db, job_id, results) -> list[dict]:
    """排料核对生效时，把本次排料使用的余料标记为已使用（部分使用时扣减数量）。"""
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mes_offcuts'").fetchone():
        return []
    used = Counter()
    for result in results:
        for foam in result.get("foams", []):
            if not _packed(foam):
                continue
            if foam.get("source") == "offcut" or foam.get("offcut_id"):
                row = _offcut_row_for_foam(db, foam)
                if row is not None:
                    used[row["id"]] += 1
    consumed = []
    for offcut_id, copies in used.items():
        row = db.execute("SELECT * FROM mes_offcuts WHERE id=?", (offcut_id,)).fetchone()
        if row["status"] != "available" or row["quantity"] < copies:
            raise HTTPException(409, f"余料 {row['code']} 已被其他排料使用或数量不足，请重新排料")
        remaining = row["quantity"] - copies
        db.execute(
            "UPDATE mes_offcuts SET quantity=?, status=?, used_job_id=?, used_at=? WHERE id=?",
            (remaining, "available" if remaining > 0 else "used", job_id, _now_str(), offcut_id),
        )
        db.execute(
            "INSERT OR REPLACE INTO mes_offcut_usage(offcut_id, job_id, quantity, used_at) VALUES (?, ?, ?, ?)",
            (offcut_id, job_id, copies, _now_str()),
        )
        consumed.append({"id": offcut_id, "code": row["code"], "quantity": copies})
    return consumed


def restore_offcuts_for_job(db, job_id) -> list[dict]:
    """撤回排料核对时，把该任务占用的余料退回余料库。"""
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mes_offcut_usage'").fetchone():
        return []
    restored = []
    for usage in db.execute("SELECT * FROM mes_offcut_usage WHERE job_id=?", (job_id,)).fetchall():
        row = db.execute("SELECT * FROM mes_offcuts WHERE id=?", (usage["offcut_id"],)).fetchone()
        if row is None:
            continue
        status = "available" if row["status"] == "used" else row["status"]
        db.execute(
            """UPDATE mes_offcuts SET quantity=?, status=?,
                   used_job_id=CASE WHEN used_job_id=? THEN NULL ELSE used_job_id END,
                   used_at=CASE WHEN used_job_id=? THEN NULL ELSE used_at END
               WHERE id=?""",
            (row["quantity"] + usage["quantity"], status, job_id, job_id, row["id"]),
        )
        restored.append({"id": row["id"], "code": row["code"], "quantity": usage["quantity"]})
    db.execute("DELETE FROM mes_offcut_usage WHERE job_id=?", (job_id,))
    return restored


class OffcutCreate(BaseModel):
    code: str | None = Field(default=None, max_length=100)
    material: str = Field(min_length=1, max_length=100)
    length_mm: int = Field(gt=0, le=100_000)
    width_mm: int = Field(gt=0, le=100_000)
    height_mm: int = Field(gt=0, le=100_000)
    quantity: int = Field(default=1, ge=1, le=10_000)
    status: Literal["available", "used", "scrapped"] = "available"
    note: str = Field(default="", max_length=1000)


class OffcutUpdate(BaseModel):
    code: str | None = Field(default=None, max_length=100)
    material: str | None = Field(default=None, min_length=1, max_length=100)
    length_mm: int | None = Field(default=None, gt=0, le=100_000)
    width_mm: int | None = Field(default=None, gt=0, le=100_000)
    height_mm: int | None = Field(default=None, gt=0, le=100_000)
    quantity: int | None = Field(default=None, ge=0, le=10_000)
    status: Literal["available", "used", "scrapped"] | None = None
    note: str | None = Field(default=None, max_length=1000)


class OffcutCollect(BaseModel):
    job_id: int = Field(gt=0)
    foam_index: int | None = Field(default=None, ge=0)
    min_dim: int = Field(default=150, ge=1, le=100_000)


def _offcut_or_404(db, offcut_id):
    row = db.execute("SELECT * FROM mes_offcuts WHERE id=?", (offcut_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "找不到余料")
    return dict(row)


@router.get("/offcuts")
def list_offcuts(status: str | None = None, material: str | None = None, q: str = Query(default="", max_length=120)):
    with database() as db:
        ensure_offcut_schema(db)
        rows = [dict(row) for row in db.execute("SELECT * FROM mes_offcuts ORDER BY id DESC")]
    if status and status != "all":
        rows = [row for row in rows if row["status"] == status]
    if material:
        rows = [row for row in rows if row["material"] == material]
    terms = q.strip().lower().split()
    if terms:
        rows = [row for row in rows if all(term in " ".join([
            row["code"], row["material"], row["note"] or "", row["source_stock_code"] or "",
            f"#{row['source_job_id']}" if row["source_job_id"] else "",
            f"{row['length_mm']} {row['width_mm']} {row['height_mm']}",
        ]).lower() for term in terms)]
    return rows


@router.get("/offcuts/preview")
def preview_offcuts(job_id: int, foam_index: int | None = None, min_dim: int = Query(default=150, ge=1, le=100_000)):
    with database() as db:
        return preview_offcuts_for_job(db, job_id, foam_index, min_dim)


@router.post("/offcuts/collect")
def collect_offcuts(payload: OffcutCollect):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        return collect_offcuts_for_job(db, payload.job_id, payload.foam_index, None, payload.min_dim)


@router.post("/offcuts", status_code=201)
def create_offcut(payload: OffcutCreate):
    with database() as db:
        ensure_offcut_schema(db)
        code = (payload.code or "").strip() or _next_offcut_code(db)
        if db.execute("SELECT 1 FROM mes_offcuts WHERE code=?", (code,)).fetchone():
            raise HTTPException(409, f"余料编号 {code} 已存在")
        if db.execute("SELECT 1 FROM stock WHERE code=?", (code,)).fetchone():
            raise HTTPException(409, f"编号 {code} 已被原泡物料使用，请换一个编号")
        cursor = db.execute(
            """INSERT INTO mes_offcuts(code, material, length_mm, width_mm, height_mm, quantity, status, note, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (code, payload.material.strip(), payload.length_mm, payload.width_mm, payload.height_mm,
             payload.quantity, payload.status, payload.note.strip(), _now_str()),
        )
        return _offcut_or_404(db, cursor.lastrowid)


@router.get("/offcuts/{offcut_id}")
def get_offcut(offcut_id: int):
    with database() as db:
        ensure_offcut_schema(db)
        return _offcut_or_404(db, offcut_id)


@router.put("/offcuts/{offcut_id}")
def update_offcut(offcut_id: int, payload: OffcutUpdate):
    with database() as db:
        ensure_offcut_schema(db)
        current = _offcut_or_404(db, offcut_id)
        changes = {key: value for key, value in payload.model_dump(exclude_unset=True).items() if value is not None}
        if "code" in changes:
            changes["code"] = changes["code"].strip()
            if not changes["code"]:
                raise HTTPException(422, "余料编号不能为空")
            if db.execute("SELECT 1 FROM mes_offcuts WHERE code=? AND id!=?", (changes["code"], offcut_id)).fetchone():
                raise HTTPException(409, f"余料编号 {changes['code']} 已存在")
        if "material" in changes:
            changes["material"] = changes["material"].strip()
        if "note" in changes:
            changes["note"] = changes["note"].strip()
        if changes.get("status") == "available" and current["status"] == "used":
            changes.setdefault("used_job_id", None)
        if changes:
            assignments = ", ".join(f"{key}=?" for key in changes)
            db.execute(f"UPDATE mes_offcuts SET {assignments} WHERE id=?", (*changes.values(), offcut_id))
            if current["status"] == "used" and changes.get("status") in ("available", "scrapped"):
                db.execute("UPDATE mes_offcuts SET used_job_id=NULL, used_at=NULL WHERE id=?", (offcut_id,))
        return _offcut_or_404(db, offcut_id)


@router.delete("/offcuts/{offcut_id}", status_code=204)
def delete_offcut(offcut_id: int):
    with database() as db:
        ensure_offcut_schema(db)
        _offcut_or_404(db, offcut_id)
        db.execute("DELETE FROM mes_offcut_usage WHERE offcut_id=?", (offcut_id,))
        db.execute("DELETE FROM mes_offcuts WHERE id=?", (offcut_id,))
