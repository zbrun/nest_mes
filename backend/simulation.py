import json
import logging
import random
import time

from fastapi import APIRouter
from pydantic import BaseModel, Field

from production import TaskEvent, apply_event, final_task_parts, line_queue
from workspace import database

router = APIRouter(prefix="/api/production/simulation")


class Settings(BaseModel):
    run_id: None = None  # 拒绝旧客户端指定任意工件
    enabled: bool
    seconds: int = Field(ge=1, le=3600)
    defect_rate: float = Field(ge=0, le=100)


def setup_simulation():
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        # 清除旧版跨线计时器，保留任务和历史报工。
        if db.execute("SELECT 1 FROM simulation_target").fetchone():
            db.execute("UPDATE simulation_line SET enabled=0,task_id=NULL,deadline=NULL,remaining=NULL,error=NULL")
            db.execute("DELETE FROM simulation_target")
        if db.execute("SELECT 1 FROM simulation_line").fetchone():
            return
        # 只绑定新创建的产线主键，绝不按名称接管已有产线。
        code = "SIM-01"
        number = 1
        while db.execute("SELECT 1 FROM production_lines WHERE code=?", (code,)).fetchone():
            number += 1
            code = f"SIM-{number:02d}"
        stations = [dict(code=f"{code}-{kind}", name=name, kind=kind, enabled=True,
                         reverse_feed=False, return_material=False)
                    for kind, name in (("GHH", "模拟片切"), ("GHL", "模拟立切"), ("manual", "模拟分拣"))]
        line = db.execute("INSERT INTO production_lines(code,name,stations) VALUES(?,?,?)",
                          (code, "模拟生产线", json.dumps(stations))).lastrowid
        db.execute("INSERT INTO simulation_line(id,line_id) VALUES(1,?)", (line,))


def next_task(db, line_id):
    queues = line_queue(db)
    rows = db.execute("""
        SELECT t.id,t.status,t.version,t.action,r.plan_id,r.workpiece,r.line_id,j.batch_id FROM production_tasks t
        JOIN production_runs r ON r.id=t.run_id
        JOIN routing_plans p ON p.id=r.plan_id JOIN jobs j ON j.id=p.job_id
        LEFT JOIN production_tasks prev ON prev.id=t.predecessor_id
        WHERE r.line_id=?
          AND t.status!='completed' AND (prev.id IS NULL OR prev.status='completed')
        ORDER BY t.status='running' DESC, r.id,t.sequence
    """, (line_id,))
    return next((row for row in rows if queues.get(row["line_id"], {}).get(row["batch_id"]) == 1), None)


@router.get("")
def status():
    with database() as db:
        config = dict(db.execute("SELECT * FROM simulation_line").fetchone())
        task = next_task(db, config["line_id"])
        config["task"] = dict(task) if task else None
        if config["deadline"] is not None:
            config["remaining"] = max(0, config["deadline"] - time.time())
        return config


@router.put("")
def configure(settings: Settings):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        config = db.execute("SELECT * FROM simulation_line").fetchone()
        remaining = config["remaining"]
        if config["deadline"] is not None:
            remaining = max(0, config["deadline"] - time.time())
        if config["task_id"] is None:
            remaining = None
        elif settings.seconds != config["seconds"]:
            remaining = settings.seconds
        deadline = time.time() + remaining if settings.enabled and remaining is not None else None
        db.execute("""UPDATE simulation_line SET enabled=?, seconds=?, defect_rate=?,
                      deadline=?, remaining=?, error=NULL""",
                   (settings.enabled, settings.seconds, settings.defect_rate, deadline, remaining))
    return status()


def tick():
    with database() as db:
        config = db.execute("SELECT * FROM simulation_line").fetchone()
        if not config["enabled"] or (config["deadline"] or 0) > time.time():
            return
        if not config["task_id"] and not db.execute("""
            SELECT 1 FROM production_tasks t JOIN production_runs r ON r.id=t.run_id
            WHERE r.line_id=? AND t.status!='completed' LIMIT 1
        """, (config["line_id"],)).fetchone():
            return
        # 暂停、自动报工和人工报工在同一个写事务边界串行生效。
        db.execute("BEGIN IMMEDIATE")
        config = db.execute("SELECT * FROM simulation_line").fetchone()
        if not config["enabled"] or (config["deadline"] or 0) > time.time():
            return
        task = next_task(db, config["line_id"])
        if not task:
            # 空闲时保持开关，等待后续下发的模拟工序。
            if config["task_id"] is not None:
                db.execute("UPDATE simulation_line SET task_id=NULL, deadline=NULL, remaining=NULL")
            return
        if task["status"] in ("failed", "blocked", "paused"):
            db.execute("UPDATE simulation_line SET enabled=0,error='请先处理异常任务'")
            return
        if task["status"] == "pending" or config["task_id"] != task["id"]:
            if task["status"] == "pending":
                apply_event(db, task["id"], TaskEvent(version=task["version"], status="running", operator="模拟产线"))
            db.execute("UPDATE simulation_line SET task_id=?, deadline=?, remaining=NULL",
                       (task["id"], time.time() + config["seconds"]))
            return
        # 只在泡体末工序逐件抽样，避免每经过一道切割工序就重复计算坏件。
        parts = final_task_parts(db, task)
        quantities = []
        defective = 0
        for part in parts:
            bad = sum(random.random() < config["defect_rate"] / 100 for _ in range(part["planned"]))
            defective += bad
            quantities.append(part["planned"] - bad)
        good = sum(quantities)
        event = TaskEvent(version=task["version"], status="completed", operator="模拟产线",
                          part_quantities=quantities or None, note=f"合格 {good} 件，坏件 {defective} 件" if parts else "")
        apply_event(db, task["id"], event)
        db.execute("""UPDATE simulation_line SET good=good+?, defective=defective+?,
                      task_id=NULL, deadline=NULL, remaining=NULL""", (good, defective))


def simulate(stop):
    while not stop.wait(0.5):
        try:
            tick()
        except Exception:
            logging.exception("模拟生产失败")
            with database() as db:
                db.execute("UPDATE simulation_line SET enabled=0,error='模拟已暂停，请检查任务记录'")
