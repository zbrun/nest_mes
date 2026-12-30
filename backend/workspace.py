import hashlib
import json
import logging
import os
import sqlite3
import subprocess
from collections import Counter
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event, Lock
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field, StringConstraints

from nesting import solve_material

router = APIRouter(prefix="/api")
logger = logging.getLogger(__name__)
SCHEMA = """
CREATE TABLE IF NOT EXISTS batches (
    id INTEGER PRIMARY KEY, digest TEXT NOT NULL UNIQUE,
    created TEXT DEFAULT CURRENT_TIMESTAMP, data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS production_cycles (
    batch_id INTEGER PRIMARY KEY REFERENCES batches(id) ON DELETE CASCADE,
    start_date TEXT NOT NULL, end_date TEXT NOT NULL, days INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS supplement_links (
    child_id INTEGER PRIMARY KEY REFERENCES batches(id) ON DELETE CASCADE,
    data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS stock (code TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS order_status (
    batch_id INTEGER NOT NULL REFERENCES batches(id), order_no TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('pending', 'completed')), completed_at TEXT,
    PRIMARY KEY(batch_id, order_no)
);
CREATE TABLE IF NOT EXISTS batch_boms (
    id INTEGER PRIMARY KEY, batch_id INTEGER NOT NULL REFERENCES batches(id),
    version TEXT NOT NULL, data TEXT NOT NULL, UNIQUE(batch_id, version)
);
CREATE TABLE IF NOT EXISTS schedules (
    id INTEGER PRIMARY KEY, previous_id INTEGER REFERENCES schedules(id),
    state TEXT NOT NULL DEFAULT 'draft', data TEXT NOT NULL, approver TEXT
);
CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY, batch_id INTEGER NOT NULL REFERENCES batches(id),
    mode TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued',
    created TEXT DEFAULT CURRENT_TIMESTAMP, input TEXT NOT NULL,
    result TEXT NOT NULL DEFAULT '[]', error TEXT
);
CREATE TABLE IF NOT EXISTS nesting_checks (
    job_id INTEGER PRIMARY KEY REFERENCES jobs(id),
    checked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, packed TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS routing_plans (
    id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL REFERENCES jobs(id),
    digest TEXT NOT NULL UNIQUE, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    material TEXT NOT NULL, stock_code TEXT NOT NULL, data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS production_lines (
    id INTEGER PRIMARY KEY, code TEXT NOT NULL COLLATE NOCASE UNIQUE,
    name TEXT NOT NULL, stations TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS active_line_orders (
    line_id INTEGER PRIMARY KEY REFERENCES production_lines(id),
    batch_id INTEGER NOT NULL REFERENCES batches(id)
);
CREATE TABLE IF NOT EXISTS simulation_line (
    id INTEGER PRIMARY KEY CHECK(id=1), line_id INTEGER UNIQUE NOT NULL REFERENCES production_lines(id),
    enabled INTEGER NOT NULL DEFAULT 0, seconds INTEGER NOT NULL DEFAULT 5,
    defect_rate REAL NOT NULL DEFAULT 2, task_id INTEGER, deadline REAL, remaining REAL,
    good INTEGER NOT NULL DEFAULT 0, defective INTEGER NOT NULL DEFAULT 0, error TEXT
);
CREATE TABLE IF NOT EXISTS production_runs (
    id INTEGER PRIMARY KEY, line_id INTEGER NOT NULL REFERENCES production_lines(id),
    plan_id INTEGER NOT NULL REFERENCES routing_plans(id),
    execution_mode TEXT NOT NULL DEFAULT 'program' CHECK(execution_mode IN ('program','manual')),
    workpiece TEXT NOT NULL COLLATE NOCASE UNIQUE, line_code TEXT NOT NULL, line_name TEXT NOT NULL,
    created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS production_tasks (
    id INTEGER PRIMARY KEY, run_id INTEGER NOT NULL REFERENCES production_runs(id),
    sequence INTEGER NOT NULL, predecessor_id INTEGER REFERENCES production_tasks(id),
    station TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, instructions TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', version INTEGER NOT NULL DEFAULT 0,
    mypx_name TEXT, mypx_data BLOB,
    UNIQUE(run_id, sequence)
);
CREATE TABLE IF NOT EXISTS simulation_target (
    id INTEGER PRIMARY KEY CHECK(id=1), run_id INTEGER NOT NULL REFERENCES production_runs(id)
);
CREATE TABLE IF NOT EXISTS production_task_events (
    id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL REFERENCES production_tasks(id),
    status TEXT NOT NULL, operator TEXT NOT NULL, quantity INTEGER, note TEXT NOT NULL,
    created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS production_task_events_by_task ON production_task_events(task_id, id);
CREATE TABLE IF NOT EXISTS production_machine_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, machine_id INTEGER NOT NULL, machine_code TEXT NOT NULL,
    task_id INTEGER REFERENCES production_tasks(id) ON DELETE SET NULL,
    previous TEXT NOT NULL, status TEXT NOT NULL, operator TEXT NOT NULL, note TEXT NOT NULL,
    created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS production_machine_history ON production_machine_events(machine_id, id);
CREATE INDEX IF NOT EXISTS production_tasks_by_status ON production_tasks(status);
CREATE TABLE IF NOT EXISTS production_part_receipts (
    event_id INTEGER PRIMARY KEY REFERENCES production_task_events(id),
    data TEXT NOT NULL
);
"""


# macOS 上，SQLite 打开文件和关闭最后一个 WAL 连接可能以不同顺序获取文件锁。
# 只串行化本进程的连接开关，读写和事务仍由 SQLite 协调。
_connection_lifecycle = Lock()


@contextmanager
def database():
    path = Path(os.environ.get("NEST_MES_DATABASE", Path(__file__).parent / "data/mes.sqlite3"))
    path.parent.mkdir(parents=True, exist_ok=True)
    with _connection_lifecycle:
        connection = sqlite3.connect(path, timeout=10)
    connection.row_factory = sqlite3.Row
    try:
        connection.execute("PRAGMA foreign_keys = ON")
        connection.execute("PRAGMA journal_mode = WAL")
        connection.executescript(SCHEMA)
        if not any(row["name"] == "execution_mode" for row in connection.execute("PRAGMA table_info(production_runs)")):
            with connection:
                connection.execute("BEGIN IMMEDIATE")
                if not any(row["name"] == "execution_mode" for row in connection.execute("PRAGMA table_info(production_runs)")):
                    connection.execute("ALTER TABLE production_runs ADD COLUMN execution_mode TEXT NOT NULL DEFAULT 'program'")
        with connection:
            yield connection
    finally:
        with _connection_lifecycle:
            connection.close()


def save_order_batch(lines):
    with database() as db:
        return insert_batch(db, lines)


def insert_batch(db, lines):
    data = json.dumps(lines, ensure_ascii=False, sort_keys=True)
    digest = hashlib.sha256(data.encode()).hexdigest()
    db.execute("INSERT OR IGNORE INTO batches(digest, data) VALUES (?, ?)", (digest, data))
    row = db.execute("SELECT id, created FROM batches WHERE digest = ?", (digest,)).fetchone()
    return {**dict(row), "lines": lines}


@router.get("/orders/batches")
def order_batches():
    with database() as db:
        return [
            {"id": row["id"], "created": row["created"], "lines": json.loads(row["data"])}
            for row in db.execute("SELECT id, created, data FROM batches ORDER BY id DESC")
        ]


Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Millimeters = Annotated[int, Field(gt=0, le=100_000)]
Allowance = Annotated[int, Field(ge=0, le=100_000)]


class Stock(BaseModel):
    code: Name
    material: Name
    kind: Literal["measured", "long", "short"]
    length_mm: Millimeters
    width_mm: Millimeters
    height_mm: Millimeters
    quantity: int = Field(default=1, ge=1, le=100)


@router.get("/stock")
def list_stock():
    with database() as db:
        return [json.loads(row["data"]) for row in db.execute("SELECT data FROM stock ORDER BY code")]


@router.put("/stock")
def save_stock(stock: Stock):
    if stock.kind == "measured" and stock.quantity != 1:
        raise HTTPException(422, "实测泡体须逐块录入，数量为 1")
    with database() as db:
        db.execute(
            "INSERT INTO stock(code, data) VALUES (?, ?) ON CONFLICT(code) DO UPDATE SET data=excluded.data",
            (stock.code, stock.model_dump_json()),
        )
    return stock


@router.delete("/stock/{code:path}", status_code=204)
def delete_stock(code: str):
    with database() as db:
        db.execute("DELETE FROM stock WHERE code = ?", (code,))


class Job(BaseModel):
    batch_id: int
    schedule_id: int | None = Field(default=None, gt=0)
    material: Name | None = None
    stock_code: Name | None = None
    mode: Literal["A", "B.1", "B.2"]
    allow_split: bool = False
    min_cut: Millimeters = 1
    min_group: Millimeters = 1
    side_skin: Allowance = 0
    top_skin: Allowance = 0
    bottom_skin: Allowance = 0
    time_limit: int = Field(default=30, ge=1, le=43_200)
    priority: Literal["volume", "pieces"] = "volume"
    stock_source: Literal["both", "offcut", "raw"] = "both"
    prefer_offcut: bool = True


def part_key(order_no, part_no, material, length, width, height):
    # 层内旋转不改变零件规格。
    return order_no, part_no or "", material, *sorted((length, width)), height


def foam_counts(foam):
    # 核对和生产报工使用相同的层重复次数及旋转规则。
    totals = Counter()
    for section in foam["sections"]:
        for layer in section["layers"]:
            for piece in layer["parts"]:
                key = part_key(piece["order_no"], piece.get("part_no"), foam["material"],
                               piece["l"], piece["w"], layer["thickness"])
                totals[key] += layer["repeat"]
    return totals


def demand_key(line):
    return part_key(line["order_no"], line.get("part_no"), line["material"],
                    line["length_mm"], line["width_mm"], line["height_mm"])


def matching_key(line, counts):
    # 旧导入明细仅有 order_no，后补的 BOM 标号不能让同一规格被重复排入。
    key = demand_key(line)
    original = (key[0], "", *key[2:])
    return original if key not in counts and original in counts else key


def supplemental_credits(db, receipts):
    # 从最新补单向上回填，补单的补单也能沿来源链归回原订单。
    credits = {}
    for row in db.execute("SELECT * FROM supplement_links ORDER BY child_id DESC"):
        used = Counter()
        batch = receipts.get(row["child_id"], {})
        for link in json.loads(row["data"]):
            child_key = tuple(link["child_key"])
            source_key = tuple(link["source_key"])
            start = used[child_key]
            end = start + link["quantity"]
            used[child_key] = end
            offset = 0
            for quantity, created in sorted(batch.get(child_key, ()), key=lambda item: item[1]):
                credit = max(0, min(end, offset + quantity) - max(start, offset))
                offset += quantity
                if credit:
                    receipts.setdefault(link["batch_id"], {}).setdefault(source_key, []).append((credit, created))
                    credits.setdefault(link["batch_id"], Counter())[source_key] += credit
    return credits


def receipt_totals(db):
    totals = {}
    for row in db.execute("""
        SELECT j.batch_id, e.created, receipt.data
        FROM production_part_receipts receipt
        JOIN production_task_events e ON e.id=receipt.event_id
        JOIN production_tasks t ON t.id=e.task_id JOIN production_runs r ON r.id=t.run_id
        JOIN routing_plans p ON p.id=r.plan_id JOIN jobs j ON j.id=p.job_id
        ORDER BY e.created, e.id
    """):
        for part in json.loads(row["data"]):
            if part["quantity"]:
                totals.setdefault(row["batch_id"], {}).setdefault(tuple(part["key"]), []).append(
                    (part["quantity"], row["created"]))
    return totals


def checked_counts(db, batch_id=None, shortages=None):
    # 核对时保存按规格汇总的件数，订单列表无需反复解析三维图。
    counts = {}
    for row in db.execute("""
        SELECT j.batch_id, c.packed FROM nesting_checks c JOIN jobs j ON j.id=c.job_id
        WHERE ? IS NULL OR j.batch_id=?
    """, (batch_id, batch_id)):
        totals = counts.setdefault(row["batch_id"], Counter())
        for key, quantity in json.loads(row["packed"]):
            totals[tuple(key)] += quantity
    # 核对功能上线前已下发的旧工序，仅计入实际下发的泡体。
    for row in db.execute("""
        SELECT j.batch_id, p.data FROM production_runs r JOIN routing_plans p ON p.id=r.plan_id
        JOIN jobs j ON j.id=p.job_id LEFT JOIN nesting_checks c ON c.job_id=j.id
        WHERE c.job_id IS NULL AND (? IS NULL OR j.batch_id=?)
    """, (batch_id, batch_id)):
        counts.setdefault(row["batch_id"], Counter()).update(foam_counts(json.loads(row["data"])["foam"]))
    # 末工序报工少于计划的部分释放为补排需求，未报工的泡体仍占用需求。
    for row in db.execute("""
        SELECT j.batch_id, receipt.data, p.data AS plan FROM production_part_receipts receipt
        JOIN production_task_events e ON e.id=receipt.event_id
        JOIN production_tasks t ON t.id=e.task_id JOIN production_runs r ON r.id=t.run_id
        JOIN routing_plans p ON p.id=r.plan_id JOIN jobs j ON j.id=p.job_id
        WHERE ? IS NULL OR j.batch_id=?
    """, (batch_id, batch_id)):
        totals = counts[row["batch_id"]]
        planned = foam_counts(json.loads(row["plan"])["foam"])
        for part in json.loads(row["data"]):
            key = tuple(part["key"])
            missing = max(0, planned[key] - part["quantity"])
            totals[key] = max(0, totals[key] - missing)
            if shortages is not None:
                shortages.setdefault(row["batch_id"], Counter())[key] += missing
    for source, credit in supplemental_credits(db, receipt_totals(db)).items():
        if batch_id is None or batch_id == source:
            totals = counts.setdefault(source, Counter())
            for key, quantity in credit.items():
                # 兼容不含独立零件标号的历史排料键。
                original = (key[0], "", *key[2:])
                totals[original if key not in totals and original in totals else key] += quantity
    return counts


def remaining_lines(lines, packed):
    # 重复规格按明细顺序扣减，每件只分配一次。
    available = packed.copy()
    for line in lines:
        key = matching_key(line, available)
        used = min(line["quantity"], available[key])
        available[key] -= used
        yield {**line, "quantity": line["quantity"] - used}


def allocation_version(db, batch_id):
    # 少报后已排数量可能回到原值，但核对次数只增不减。
    return db.execute("""
        SELECT COUNT(*) FROM nesting_checks c JOIN jobs j ON j.id=c.job_id WHERE j.batch_id=?
    """, (batch_id,)).fetchone()[0]


def allocation_excess(db, batch_id, packed=None):
    if packed is None:
        packed = checked_counts(db, batch_id).get(batch_id, Counter())
    batch = db.execute("SELECT data FROM batches WHERE id=?", (batch_id,)).fetchone()
    lines = json.loads(batch["data"])
    for row in db.execute("SELECT data FROM schedules WHERE state='released'"):
        work = next((item for item in json.loads(row["data"])["work_orders"] if item["batch_id"] == batch_id), None)
        if work:
            lines = work["lines"]
            break
    demand = Counter()
    for line in lines:
        demand[matching_key(line, packed)] += line["quantity"]
    return packed - demand


@router.post("/nesting/jobs/{job_id}/release-conflict")
def release_conflict(job_id: int):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("""SELECT j.batch_id, c.packed FROM jobs j JOIN nesting_checks c ON c.job_id=j.id
                            WHERE j.id=?""", (job_id,)).fetchone()
        if not row:
            raise HTTPException(409, "排料未核对，请刷新订单")
        excess = allocation_excess(db, row["batch_id"])
        if not any(tuple(key) in excess for key, _ in json.loads(row["packed"])):
            raise HTTPException(409, "该排料没有超量冲突")
        if db.execute("""SELECT 1 FROM routing_plans p JOIN production_runs r ON r.plan_id=p.id
                         WHERE p.job_id=?""", (job_id,)).fetchone():
            raise HTTPException(409, "已下发的排料不能撤回")
        # 仅撤销冲突排图的核对，原排图和工序记录保留供追溯。
        db.execute("DELETE FROM nesting_checks WHERE job_id=?", (job_id,))
        from mes_ext import restore_offcuts_for_job
        restored = restore_offcuts_for_job(db, job_id)
        return {"checked": False, "restored_offcuts": restored}


@router.post("/nesting/jobs/{job_id}/check")
def check_job(job_id: int):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()
        if not row or row["status"] != "done":
            raise HTTPException(409, "请选择计算完成的排料任务")
        if db.execute("SELECT 1 FROM nesting_checks WHERE job_id=?", (job_id,)).fetchone():
            return {"checked": True}
        snapshot = json.loads(row["input"])
        batch_id = row["batch_id"]
        if db.execute("""SELECT 1 FROM production_runs r JOIN routing_plans p ON p.id=r.plan_id
                         WHERE p.job_id=?""", (job_id,)).fetchone():
            raise HTTPException(409, "历史排料已有生产任务，请按剩余需求补排")
        previous = checked_counts(db, batch_id).get(batch_id, Counter())
        version = snapshot.get("allocation_version")
        if version is None and not snapshot.get("checked_quantity"):
            version = 0
        if (sum(previous.values()) != snapshot.get("checked_quantity", 0)
                or (version is not None and version != allocation_version(db, batch_id))):
            raise HTTPException(409, "该订单已有新核对结果，请对剩余零件重新排料")
        demand = Counter()
        for line in snapshot["lines"]:
            demand[demand_key(line)] += line["quantity"]
        packed = Counter()
        for result in json.loads(row["result"]):
            for foam in result["foams"]:
                packed.update(foam_counts(foam))
        if not packed or packed - demand:
            raise HTTPException(409, "没有可核对的有效排入件数")
        if allocation_excess(db, batch_id, previous + packed):
            raise HTTPException(409, "排料超出订单需求，请按剩余件数重新排料")
        from mes_ext import consume_offcuts_for_job
        consumed = consume_offcuts_for_job(db, job_id, json.loads(row["result"]))
        db.execute("INSERT INTO nesting_checks(job_id, packed) VALUES (?, ?)",
                   (job_id, json.dumps(list(packed.items()))))
        return {"checked": True, "used_offcuts": consumed}


@router.post("/nesting/jobs", status_code=202)
def create_job(job: Job):
    if job.mode == "A" and not job.stock_code:
        raise HTTPException(422, "A 模式请选择单个实测泡体")
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        batch = db.execute("SELECT data FROM batches WHERE id = ?", (job.batch_id,)).fetchone()
        if batch is None:
            raise HTTPException(404, "找不到订单批次")
        stock = [{**json.loads(row["data"]), "source": "raw"}
                 for row in db.execute("SELECT data FROM stock ORDER BY code")]
        kind = {"A": "measured", "B.1": "long", "B.2": "short"}[job.mode]
        raw = [item for item in stock if item["kind"] == kind] if job.stock_source in ("both", "raw") else []
        offcuts = []
        if job.stock_source in ("both", "offcut"):
            from mes_ext import available_offcut_stock
            # 余料是已实测的整块，任何排料模式都可直接使用。
            offcuts = available_offcut_stock(db)
        if offcuts and job.prefer_offcut:
            matching = [*offcuts, *raw]
        else:
            matching = sorted([*offcuts, *raw], key=lambda item: item["code"])
        lines = json.loads(batch["data"])
        if job.schedule_id:
            # 工单排料使用发布时冻结的需求，避免后续 BOM 或计划调整覆盖已经下发的数据。
            schedule = db.execute("SELECT data FROM schedules WHERE id=? AND state='released'", (job.schedule_id,)).fetchone()
            if schedule is None:
                raise HTTPException(409, "只能使用已发布的生产计划排料")
            work = next((row for row in json.loads(schedule["data"])["work_orders"] if row["batch_id"] == job.batch_id), None)
            if work is None:
                raise HTTPException(422, "该批次不属于所选计划")
            lines = work["lines"]
        if job.mode == "A":
            matching = [item for item in matching if item["code"] == job.stock_code]
            if not matching:
                raise HTTPException(422, "找不到所选实测泡体或可用余料")
            job.material = matching[0]["material"]
        lines = [line for line in lines if not job.material or line["material"] == job.material]
        if not lines:
            raise HTTPException(422, "订单批次中没有该材质")
        if not any(item["material"] in {line["material"] for line in lines} for item in matching):
            if job.stock_source == "offcut":
                raise HTTPException(422, "余料库中没有该材质的可用余料")
            if job.stock_source == "raw":
                raise HTTPException(422, "原泡库中没有该排料模式可用的物料")
        packed = checked_counts(db, job.batch_id).get(job.batch_id, Counter())
        lines = [line for line in remaining_lines(lines, packed) if line["quantity"]]
        if not lines:
            raise HTTPException(409, "所选订单的零件已全部排入并核对")
        snapshot = {"settings": job.model_dump(), "lines": lines, "stock": matching,
                    "checked_quantity": sum(packed.values()), "allocation_version": allocation_version(db, job.batch_id)}
        cursor = db.execute(
            "INSERT INTO jobs(batch_id, mode, input) VALUES (?, ?, ?)",
            (job.batch_id, job.mode, json.dumps(snapshot, ensure_ascii=False)),
        )
        return {"id": cursor.lastrowid}


@router.get("/nesting/jobs")
def list_jobs():
    with database() as db:
        return [dict(row) for row in db.execute(
            "SELECT j.id, batch_id, mode, status, created, error, c.checked_at FROM jobs j "
            "LEFT JOIN nesting_checks c ON c.job_id=j.id ORDER BY j.id DESC"
        )]


@router.get("/nesting/jobs/{job_id}")
def read_job(job_id: int):
    with database() as db:
        row = db.execute(
            "SELECT j.id, batch_id, mode, status, created, result, error, c.checked_at FROM jobs j "
            "LEFT JOIN nesting_checks c ON c.job_id=j.id WHERE j.id = ?", (job_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(404, "找不到排料任务")
        return {**dict(row), "result": json.loads(row["result"])}


class RoutingDevice(BaseModel):
    code: Name
    kind: Literal["GHH", "GHL"]
    reverse_feed: bool = False
    return_material: bool = False


class RoutingRegion(BaseModel):
    min: tuple[Allowance, Allowance, Allowance]
    max: tuple[Millimeters, Millimeters, Millimeters]


class RoutingCut(RoutingRegion):
    axis: Literal[0, 1, 2]
    position: Millimeters


class RoutingPreview(BaseModel):
    region: RoutingRegion
    target: str | None = None
    cuts: list[RoutingCut] | None = None


class RoutingStep(BaseModel):
    operation: Literal["立切 · 横切", "立切 · 竖切", "片切", "分段", "分层", "分宽", "人工翻转", "人工复核", "成品交接"]
    target: str
    instructions: str
    output: str
    lines: list[str] | None = None
    previews: list[RoutingPreview] | None = None
    flip: bool | None = None


class RoutingPlanCreate(BaseModel):
    job_id: int
    foam_index: int = Field(ge=0)
    steps: list[RoutingStep] = Field(min_length=1)
    line_id: int = Field(gt=0)
    line_revision: int = Field(gt=0)
    check_signature: str | None = None


class RoutingMypxRequest(BaseModel):
    job_id: int
    foam_index: int = Field(ge=0)
    step_number: int = Field(ge=1)
    step: RoutingStep
    device: RoutingDevice
    preview_index: int = Field(ge=0)
    cut_index: int | None = Field(ge=0, default=None)
    group_index: int = Field(ge=0, default=0)


def packed_foams(results):
    # 工序选择器、订单进度和生产下发共用排图中的有效泡体序号。
    return [foam for result in results for foam in result["foams"]
            if any(layer["parts"] for section in foam["sections"] for layer in section["layers"])]


def routing_foam(db, job_id, foam_index):
    row = db.execute("SELECT status, result FROM jobs JOIN nesting_checks ON job_id=id WHERE id = ?", (job_id,)).fetchone()
    if row is None or row["status"] != "done":
        raise HTTPException(422, "请选择已核对的排料任务")
    foams = packed_foams(json.loads(row["result"]))
    if foam_index >= len(foams):
        raise HTTPException(422, "找不到所选的排料泡体")
    return foams[foam_index]


def routing_revision(row):
    revision = dict(row)
    snapshot = json.loads(revision.pop("data"))
    return {**revision, **snapshot}


@router.get("/routing/plans")
def list_routing_plans():
    with database() as db:
        return [dict(row) for row in db.execute(
            """SELECT p.id, p.job_id, p.created, p.material, p.stock_code, j.batch_id,
                      c.checked_at, json_extract(p.data,'$.foam_index') AS foam_index,
                      json_extract(p.data,'$.static_plan.line_code') AS line_code,
                      json_extract(j.input,'$.settings.schedule_id') AS schedule_id
               FROM routing_plans p JOIN jobs j ON j.id=p.job_id
               LEFT JOIN nesting_checks c ON c.job_id=j.id ORDER BY p.id DESC"""
        )]


@router.get("/routing/plans/{plan_id}")
def read_routing_plan(plan_id: int):
    with database() as db:
        row = db.execute(
            "SELECT id, job_id, created, material, stock_code, data FROM routing_plans WHERE id = ?", (plan_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(404, "找不到已保存的工序")
        return routing_revision(row)


def prepare_plan(db, request):
    from production import find_line
    from equipment import dispatch_stations
    from static_routing import static_plan

    foam = routing_foam(db, request.job_id, request.foam_index)
    line = find_line(db, request.line_id)
    if line["revision"] != request.line_revision:
        raise HTTPException(409, "产线版本已更新，请刷新产线后重新自检")
    snapshot = {**request.model_dump(mode="json", exclude_none=True, exclude={"check_signature"}), "foam": foam}
    snapshot["static_plan"] = static_plan(snapshot, dispatch_stations(db, line))
    return snapshot


@router.post("/routing/check")
def check_routing_plan(request: RoutingPlanCreate):
    with database() as db:
        db.execute("BEGIN")
        return prepare_plan(db, request)["static_plan"]


@router.post("/routing/plans")
def save_routing_plan(request: RoutingPlanCreate):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        snapshot = prepare_plan(db, request)
        issues = snapshot["static_plan"]["issues"]
        if issues:
            raise HTTPException(422, "；".join(issues))
        if request.check_signature and request.check_signature != snapshot["static_plan"]["signature"]:
            raise HTTPException(409, "设备配置或任务已变化，请重新自检")
        foam = snapshot["foam"]
        data = json.dumps(snapshot, ensure_ascii=False, sort_keys=True)
        digest = hashlib.sha256(data.encode()).hexdigest()
        db.execute(
            "INSERT OR IGNORE INTO routing_plans(job_id, digest, material, stock_code, data) VALUES (?, ?, ?, ?, ?)",
            (request.job_id, digest, foam["material"], foam["code"], data),
        )
        saved = db.execute("SELECT id, created FROM routing_plans WHERE digest = ?", (digest,)).fetchone()
        return {**dict(saved), **snapshot}


def inside_routing_region(region, minimum, maximum):
    return all(low <= start < end <= high for low, start, end, high in zip(minimum, region.min, region.max, maximum))


def vertical_cut_groups(cuts):
    groups = []
    for cut in cuts:
        if not groups or (cut.axis, cut.min, cut.max) != (groups[-1][0].axis, groups[-1][0].min, groups[-1][0].max):
            groups.append([])
        groups[-1].append(cut)
    return groups


def mypx_geometry(foam, request):
    operation = request.step.operation
    previews = request.step.previews or []
    if request.preview_index >= len(previews) or not previews[request.preview_index].cuts:
        raise HTTPException(422, "所选工序没有切割刀位")
    preview = previews[request.preview_index]
    region = preview.region
    foam_size = tuple(foam[key] for key in ("length_mm", "width_mm", "height_mm"))
    if not inside_routing_region(region, (0, 0, 0), foam_size):
        raise HTTPException(422, "加工范围超出排料泡体")
    if request.device.kind == "GHH" and operation == "片切":
        section = next((section for section in foam["sections"] if
                        region.min == (section["x"], 0, 0) and
                        region.max == (section["x"] + section["length"], foam_size[1], foam_size[2])), None)
        layers = [layer for layer in section["layers"] if layer["parts"]] if section else []
        if not layers:
            raise HTTPException(422, "找不到对应泡段的片切层组")
        bottom = layers[0]["z"]
        cuts = set()
        end = bottom
        for layer in layers:
            if layer["z"] != end:
                raise HTTPException(422, "片切层组之间存在未定义的间隔")
            cuts.update(end + n * layer["thickness"] for n in range(layer["repeat"] + 1))
            end += layer["thickness"] * layer["repeat"]
        cuts = {position for position in cuts if 0 < position < foam_size[2]}
        if cuts != {cut.position for cut in preview.cuts} or any(
            cut.axis != 2 or cut.min != region.min or cut.max != region.max for cut in preview.cuts
        ):
            raise HTTPException(422, "片切刀位与排料层组不一致")
        groups = [value for layer in layers for value in (layer["thickness"], layer["repeat"])]
        return "slice", [section["length"], *foam_size[1:], bottom, len(layers), *groups]
    axis = {"立切 · 横切": 0, "立切 · 竖切": 1}.get(operation)
    if request.device.kind != "GHL" or axis is None:
        raise HTTPException(422, "设备类型与所选切割任务不匹配")
    groups = vertical_cut_groups(preview.cuts) if request.cut_index is None else [[cut] for cut in preview.cuts]
    index = request.group_index if request.cut_index is None else request.cut_index
    if index >= len(groups):
        raise HTTPException(422, "找不到所选立切任务")
    cuts = groups[index]
    cut = cuts[0]
    positions = list(dict.fromkeys(item.position for item in cuts))
    if cut.axis != axis or not inside_routing_region(cut, region.min, region.max) or not cut.min[axis] < cut.position < cut.max[axis]:
        raise HTTPException(422, "刀位超出加工范围")
    if any(not cut.min[axis] < position < cut.max[axis] for position in positions):
        raise HTTPException(422, "刀位超出加工范围")
    for section in foam["sections"]:
        for layer in section["layers"]:
            if cut.max[2] <= layer["z"] or cut.min[2] >= layer["z"] + layer["thickness"] * layer["repeat"]:
                continue
            for part in layer["parts"]:
                start = (part["x"], part["y"])
                end = (part["x"] + part["l"], part["y"] + part["w"])
                other = 1 - axis
                if (start[other] < cut.max[other] and cut.min[other] < end[other]
                        and any(start[axis] < position < end[axis] for position in positions)):
                    raise HTTPException(422, "立切刀位穿过排料成品")
    size = [high - low for low, high in zip(cut.min, cut.max)]
    repeat = 1
    for section in foam["sections"]:
        if region.min[:2] != (section["x"], 0) or region.max[:2] != (section["x"] + section["length"], foam_size[1]):
            continue
        layer = next((layer for layer in section["layers"] if
                      (layer["z"], layer["z"] + layer["thickness"]) == (region.min[2], region.max[2])), None)
        if layer:
            repeat = layer["repeat"]
            break
    local_positions = [position - cut.min[axis] for position in positions]
    return "vertical", [*size, axis, local_positions[0], repeat, *local_positions[1:]]


@router.post("/routing/mypx")
def export_routing_mypx(request: RoutingMypxRequest):
    with database() as db:
        foam = routing_foam(db, request.job_id, request.foam_index)
    filename, data = build_routing_mypx(foam, request)
    return Response(data, media_type="application/octet-stream", headers={"Content-Disposition": f'attachment; filename="{filename}"'})


def mypx_paths():
    exporter = Path(os.environ.get("NEST_MES_MYPX_EXPORTER", Path(__file__).parent / "data/mypx-native/mypx_export.exe")).resolve()
    library_dir = Path(os.environ.get("NEST_MES_MYPX_DLL_DIR", r"C:\ASPACE\app\PintMuye"))
    return exporter, library_dir


def build_routing_mypx(foam, request):
    mode, geometry = mypx_geometry(foam, request)
    exporter, library_dir = mypx_paths()
    if not exporter.is_file() or not library_dir.is_dir():
        raise HTTPException(503, "未安装牧野 MYPX 导出工具或运行库")
    environment = {**os.environ, "PATH": f"{library_dir}{os.pathsep}{os.environ.get('PATH', '')}"}
    with TemporaryDirectory(prefix="nest-mes-mypx-") as directory:
        output = Path(directory) / "preview.mypx"
        try:
            command = subprocess.run(
                [str(exporter), mode, str(output)], input=" ".join(map(str, geometry)) + "\n",
                text=True, capture_output=True, timeout=10, env=environment,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except (OSError, subprocess.TimeoutExpired) as issue:
            logger.warning("Native MYPX exporter failed: %s", issue)
            raise HTTPException(502, "牧野 MYPX 导出工具未正常完成") from issue
        if command.returncode != 0 or not output.is_file():
            logger.warning("Native MYPX exporter returned %s for %s", command.returncode, mode)
            raise HTTPException(422, "牧野库无法生成或回读该工序的 MYPX")
        data = output.read_bytes()
    device = request.device.kind
    selection = f"group-{request.group_index + 1}" if mode == "vertical" and request.cut_index is None else str((request.cut_index or 0) + 1)
    filename = f"nest-{request.job_id}-{request.foam_index + 1}-{request.step_number}-{request.preview_index + 1}-{selection}-{device}.mypx"
    return filename, data


def worker(stop: Event):
    with database() as db:
        db.execute("UPDATE jobs SET status='queued' WHERE status='running'")
    while not stop.is_set():
        with database() as db:
            job = db.execute("""
                UPDATE jobs SET status='running'
                WHERE id=(SELECT id FROM jobs WHERE status='queued' ORDER BY id LIMIT 1)
                RETURNING id, input, result
            """).fetchone()
        if job is None:
            stop.wait(0.5)
            continue
        try:
            snapshot, results = json.loads(job["input"]), json.loads(job["result"])
            finished = {result["material"] for result in results}
            materials = sorted({line["material"] for line in snapshot["lines"]} - finished)
            for material in materials:
                if stop.is_set():
                    return
                lines = [line for line in snapshot["lines"] if line["material"] == material]
                stock = [item for item in snapshot["stock"] if item["material"] == material]
                results.append(solve_material(material, lines, stock, snapshot["settings"], stop))
                if stop.is_set():
                    return
                with database() as db:
                    db.execute("UPDATE jobs SET result=? WHERE id=?", (json.dumps(results), job["id"]))
            with database() as db:
                db.execute("UPDATE jobs SET status='done' WHERE id=?", (job["id"],))
        except Exception:
            logger.exception("Nesting job %s failed", job["id"])
            with database() as db:
                db.execute(
                    "UPDATE jobs SET status='failed', error=? WHERE id=?",
                    ("排料计算失败，请检查服务日志", job["id"]),
                )
