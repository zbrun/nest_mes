import hashlib
import json
import logging
import os
import sqlite3
import subprocess
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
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
CREATE TABLE IF NOT EXISTS routing_plans (
    id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL REFERENCES jobs(id),
    digest TEXT NOT NULL UNIQUE, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    material TEXT NOT NULL, stock_code TEXT NOT NULL, data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS production_lines (
    id INTEGER PRIMARY KEY, code TEXT NOT NULL COLLATE NOCASE UNIQUE,
    name TEXT NOT NULL, stations TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS production_runs (
    id INTEGER PRIMARY KEY, line_id INTEGER NOT NULL REFERENCES production_lines(id),
    plan_id INTEGER NOT NULL REFERENCES routing_plans(id),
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
CREATE TABLE IF NOT EXISTS production_task_events (
    id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL REFERENCES production_tasks(id),
    status TEXT NOT NULL, operator TEXT NOT NULL, quantity INTEGER, note TEXT NOT NULL,
    created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS production_task_events_by_task ON production_task_events(task_id, id);
CREATE TABLE IF NOT EXISTS production_part_receipts (
    event_id INTEGER PRIMARY KEY REFERENCES production_task_events(id),
    data TEXT NOT NULL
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


@router.post("/nesting/jobs", status_code=202)
def create_job(job: Job):
    if job.mode == "A" and not job.stock_code:
        raise HTTPException(422, "A 模式请选择单个实测泡体")
    with database() as db:
        if job.schedule_id:
            db.execute("BEGIN IMMEDIATE")
        batch = db.execute("SELECT data FROM batches WHERE id = ?", (job.batch_id,)).fetchone()
        if batch is None:
            raise HTTPException(404, "找不到订单批次")
        stock = [json.loads(row["data"]) for row in db.execute("SELECT data FROM stock ORDER BY code")]
        kind = {"A": "measured", "B.1": "long", "B.2": "short"}[job.mode]
        matching = [item for item in stock if item["kind"] == kind]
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
    devices: list[RoutingDevice] = Field(max_length=2)


class RoutingMypxRequest(BaseModel):
    job_id: int
    foam_index: int = Field(ge=0)
    step_number: int = Field(ge=1)
    step: RoutingStep
    device: RoutingDevice
    preview_index: int = Field(ge=0)
    cut_index: int | None = Field(ge=0, default=None)
    group_index: int = Field(ge=0, default=0)


def routing_foam(db, job_id, foam_index):
    row = db.execute("SELECT status, result FROM jobs WHERE id = ?", (job_id,)).fetchone()
    if row is None or row["status"] != "done":
        raise HTTPException(422, "请选择已完成的排料任务")
    foams = [
        foam for result in json.loads(row["result"]) for foam in result["foams"]
        if any(layer["parts"] for section in foam["sections"] for layer in section["layers"])
    ]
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
            "SELECT id, job_id, created, material, stock_code FROM routing_plans ORDER BY id DESC"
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


@router.post("/routing/plans")
def save_routing_plan(request: RoutingPlanCreate):
    if sorted(device.kind for device in request.devices) != ["GHH", "GHL"]:
        raise HTTPException(422, "请分别配置 GHH 和 GHL")
    if len({device.code for device in request.devices}) != len(request.devices):
        raise HTTPException(422, "设备编号必须唯一")
    with database() as db:
        foam = routing_foam(db, request.job_id, request.foam_index)
        snapshot = {**request.model_dump(mode="json", exclude_none=True), "foam": foam}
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


def build_routing_mypx(foam, request):
    mode, geometry = mypx_geometry(foam, request)
    exporter = Path(os.environ.get("NEST_MES_MYPX_EXPORTER", Path(__file__).parent / "data/mypx-native/mypx_export.exe")).resolve()
    library_dir = Path(os.environ.get("NEST_MES_MYPX_DLL_DIR", r"C:\ASPACE\app\PintMuye"))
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
