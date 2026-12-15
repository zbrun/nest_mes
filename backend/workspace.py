import hashlib
import json
import logging
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from threading import Event
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, StringConstraints

from nesting import solve_material

router = APIRouter(prefix="/api")
logger = logging.getLogger(__name__)
SCHEMA = """
CREATE TABLE IF NOT EXISTS batches (
    id INTEGER PRIMARY KEY, digest TEXT NOT NULL UNIQUE,
    created TEXT DEFAULT CURRENT_TIMESTAMP, data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS stock (code TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY, batch_id INTEGER NOT NULL REFERENCES batches(id),
    mode TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued',
    created TEXT DEFAULT CURRENT_TIMESTAMP, input TEXT NOT NULL,
    result TEXT NOT NULL DEFAULT '[]', error TEXT
);
"""


@contextmanager
def database():
    path = Path(os.environ.get("NEST_MES_DATABASE", Path(__file__).parent / "data/mes.sqlite3"))
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(path, timeout=10)
    connection.row_factory = sqlite3.Row
    try:
        connection.execute("PRAGMA foreign_keys = ON")
        connection.execute("PRAGMA journal_mode = WAL")
        connection.executescript(SCHEMA)
        with connection:
            yield connection
    finally:
        connection.close()


def save_order_batch(lines):
    data = json.dumps(lines, ensure_ascii=False, sort_keys=True)
    digest = hashlib.sha256(data.encode()).hexdigest()
    with database() as db:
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


@router.post("/nesting/jobs", status_code=202)
def create_job(job: Job):
    if job.mode == "A" and not job.stock_code:
        raise HTTPException(422, "A 模式请选择单个实测泡体")
    with database() as db:
        batch = db.execute("SELECT data FROM batches WHERE id = ?", (job.batch_id,)).fetchone()
        if batch is None:
            raise HTTPException(404, "找不到订单批次")
        stock = [json.loads(row["data"]) for row in db.execute("SELECT data FROM stock ORDER BY code")]
        kind = {"A": "measured", "B.1": "long", "B.2": "short"}[job.mode]
        matching = [item for item in stock if item["kind"] == kind]
        lines = json.loads(batch["data"])
        if job.mode == "A":
            matching = [item for item in matching if item["code"] == job.stock_code]
            if not matching:
                raise HTTPException(422, "找不到所选实测泡体")
            job.material = matching[0]["material"]
        lines = [line for line in lines if not job.material or line["material"] == job.material]
        if not lines:
            raise HTTPException(422, "订单批次中没有该材质")
        snapshot = {"settings": job.model_dump(), "lines": lines, "stock": matching}
        cursor = db.execute(
            "INSERT INTO jobs(batch_id, mode, input) VALUES (?, ?, ?)",
            (job.batch_id, job.mode, json.dumps(snapshot, ensure_ascii=False)),
        )
        return {"id": cursor.lastrowid}


@router.get("/nesting/jobs")
def list_jobs():
    with database() as db:
        return [dict(row) for row in db.execute(
            "SELECT id, batch_id, mode, status, created, error FROM jobs ORDER BY id DESC"
        )]


@router.get("/nesting/jobs/{job_id}")
def read_job(job_id: int):
    with database() as db:
        row = db.execute(
            "SELECT id, batch_id, mode, status, created, result, error FROM jobs WHERE id = ?", (job_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(404, "找不到排料任务")
        return {**dict(row), "result": json.loads(row["result"])}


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
