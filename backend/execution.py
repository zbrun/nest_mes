"""执行时的任务和设备状态。所有变更都由调用方在同一写事务中提交。"""
import json

from fastapi import HTTPException

from equipment import ensure_machine_schema

# blocked 仅由设备事件进入和解除。异常处理后停在暂停状态，复工需再次确认。
TASK_TRANSITIONS = {
    "pending": ("running",),
    "running": ("completed", "paused", "failed"),
    "paused": ("running",),
    "failed": ("paused",),
    "blocked": (),
    "completed": (),
}
MACHINE_TRANSITIONS = {
    "idle": ("down", "maintenance", "running"),
    "running": ("down", "maintenance", "idle"),
    "down": ("maintenance", "idle"),
    "maintenance": ("idle", "down"),
}
UNAVAILABLE = {"down": "故障停机", "maintenance": "维护中"}


def resources(station):
    # 转送时同时占用发料和接料工位，防止两个工件进入同一台设备。
    return [code for code in (station.get("machine_code"), station.get("destination_machine")) if code]


def machine_states(db):
    ensure_machine_schema(db)
    machines = {m["code"]: dict(m) for m in db.execute("""
        SELECT m.id, m.name, m.code, m.status, COALESCE(e.id, 0) AS version,
               e.note AS reason, e.created AS changed_at
        FROM mes_machines m LEFT JOIN production_machine_events e ON e.id=(
            SELECT id FROM production_machine_events WHERE machine_id=m.id ORDER BY id DESC LIMIT 1
        )
    """)}
    for row in db.execute("""
        SELECT id, status, station FROM production_tasks
        WHERE status IN ('running','paused','failed','blocked')
    """):
        for code in resources(json.loads(row["station"])):
            if code in machines:
                machines[code]["task_id"] = row["id"]
                machines[code]["task_status"] = row["status"]
    for m in machines.values():
        m["transitions"] = [state for state in MACHINE_TRANSITIONS[m["status"]]
                            if state != "running" and not (m["status"] == "running" and m.get("task_id") and state == "idle")]
    return machines


def task_availability(task, machines):
    if task["status"] == "completed":
        return "", None
    if task["queue_position"] and task["queue_position"] > 1:
        return "批次排队中", None
    if task["predecessor_id"] and task["predecessor_status"] != "completed":
        return "等待前置任务", None
    for code in resources(task["station"]):
        m = machines.get(code)
        if not m:
            return f"{code} 设备不存在", code
        if m["status"] in UNAVAILABLE:
            return f"{code} {UNAVAILABLE[m['status']]}", code
        if m.get("task_id") and m["task_id"] != task["id"]:
            return f"{code} 由任务 #{m['task_id']} 占用", code
        if m["status"] == "running" and not m.get("task_id"):
            return f"{code} 正在运行", code
    return "", None


def write_task(db, task, status, operator, note, quantity=None):
    changed = db.execute("""
        UPDATE production_tasks SET status=?, version=version+1 WHERE id=? AND version=? AND status=?
    """, (status, task["id"], task["version"], task["status"]))
    if not changed.rowcount:
        raise HTTPException(409, "任务状态已更新，请刷新")
    return db.execute("""
        INSERT INTO production_task_events(task_id, status, operator, quantity, note)
        VALUES(?,?,?,?,?)
    """, (task["id"], status, operator, quantity, note)).lastrowid


def write_machine(db, machine, status, operator, note, task_id):
    previous = machine["status"]
    if status not in MACHINE_TRANSITIONS[previous]:
        raise HTTPException(409, "设备当前状态不允许此操作")
    db.execute("UPDATE mes_machines SET status=?, updated_at=CURRENT_TIMESTAMP WHERE id=?", (status, machine["id"]))
    db.execute("""
        INSERT INTO production_machine_events(machine_id,machine_code,task_id,previous,status,operator,note)
        VALUES(?,?,?,?,?,?,?)
    """, (machine["id"], machine["code"], task_id, previous, status, operator, note))
    machine["status"] = status


def task_machines(db, task, machines, status, operator, note):
    for code in resources(task["station"]):
        machine = machines[code]
        if status == "running":
            write_machine(db, machine, "running", operator, note, task["id"])
        elif machine["status"] == "running" and machine.get("task_id") == task["id"]:
            write_machine(db, machine, "idle", operator, note, task["id"])


def change_machine(db, code, status, operator, note, version=None, *, ledger=False):
    machines = machine_states(db)
    machine = machines.get(code)
    if not machine:
        raise HTTPException(404, "设备不存在")
    if version is not None and version != machine["version"]:
        raise HTTPException(409, "设备状态已更新，请刷新")
    owner = machine.get("task_id")
    if ledger and status == machine["status"]:
        return
    if status not in machine["transitions"] and not (ledger and not owner and status == "running"):
        raise HTTPException(409, "设备由在制任务占用或状态已变化")
    write_machine(db, machine, status, operator, note, owner)
    if not owner:
        return
    task = dict(db.execute("SELECT id,station,status,version FROM production_tasks WHERE id=?", (owner,)).fetchone())
    task["station"] = json.loads(task["station"])
    reason = f"{code} · {UNAVAILABLE.get(status, '设备恢复')} · {note}"
    if status in UNAVAILABLE and task["status"] == "running":
        write_task(db, task, "blocked", operator, reason)
        task_machines(db, task, machines, "blocked", operator, reason)
    elif status == "idle" and task["status"] == "blocked" and all(
        machines[c]["status"] == "idle" for c in resources(task["station"])
    ):
        write_task(db, task, "paused", operator, reason)
