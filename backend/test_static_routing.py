import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from main import app
from workspace import database


def station(code, kind, outputs, **overrides):
    models = {"manual": "manual", "WCS": "WCS", "GHH": "GHH8", "GHL": "GHL3", "CK": "GVV8"}
    return dict(code=code, name=code, model=models[kind], kind=kind, outputs=outputs) | overrides


def cut(operation, axis, position, height):
    region = dict(min=[0, 0, 0], max=[2000, 1500, height])
    preview = dict(region=region, cuts=[dict(**region, axis=axis, position=position)])
    return dict(operation=operation, target="原泡", instructions="切割", output="分料", previews=[preview])


def manual(operation):
    return dict(operation=operation, target="原泡", instructions=operation, output="交接")


class StaticTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        env = patch.dict(os.environ, NEST_MES_DATABASE=str(Path(temp.name) / "static.sqlite3"))
        env.start()
        self.addCleanup(env.stop)
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        parts = [dict(x=x, y=0, l=1000, w=1500, order_no="test", part_no="p") for x in (0, 1000)]
        layer = dict(z=0, thickness=500, repeat=2, parts=parts)
        foam = dict(material="A", code="RAW", length_mm=2000, width_mm=1500, height_mm=1000,
                    sections=[dict(x=0, length=2000, layers=[layer])])
        with database() as db:
            db.execute("INSERT INTO batches(digest,data) VALUES('d','[]')")
            db.execute("""INSERT INTO jobs(batch_id,mode,status,input,result)
                          VALUES(1,'B.1','done','{}',?)""", (json.dumps([dict(foams=[foam])]),))
            db.execute("INSERT INTO nesting_checks(job_id,packed) VALUES(1,'[]')")
        self.steps = [cut("片切", 2, 500, 1000), manual("分层"), cut("立切 · 横切", 0, 1000, 500), manual("分段")]
        self.nodes = [station("W", "WCS", ["A"]), station("A", "GHH", ["M"]),
                      station("M", "manual", ["B"]), station("B", "GHL", ["Z"]), station("Z", "WCS", [])]

    def setup_line(self):
        r = self.client.post("/api/production/lines", json=dict(name="测试", code="L", stations=self.nodes))
        self.assertEqual(r.status_code, 201, r.text)
        self.line = r.json()
        self.payload = dict(job_id=1, foam_index=0, steps=self.steps,
                            line_id=self.line["id"], line_revision=self.line["revision"])

    def check(self):
        r = self.client.post("/api/routing/check", json=self.payload)
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()

    def test_static_preview_save_and_dispatch(self):
        self.setup_line()
        report = self.check()
        self.assertFalse(report["issues"])
        tasks = report["tasks"]
        self.assertEqual([t["station_code"] for t in tasks if "preview_index" in t], ["A", "B"])
        self.assertEqual([(t["station_code"], t["destination"]) for t in tasks if "destination" in t],
                         [("W", "A"), ("A", "M"), ("M", "B"), ("B", "Z")])
        self.assertEqual([t["predecessor"] for t in tasks], [None, *range(1, len(tasks))])
        self.assertEqual(tasks[0]["action"], "出库")
        self.assertEqual(tasks[-1]["action"], "入库")
        self.assertEqual(self.client.get("/api/routing/plans").json(), [])
        payload = dict(**self.payload, check_signature=report["signature"])
        r = self.client.post("/api/routing/plans", json=payload)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(self.client.get("/api/routing/plans/1").json()["static_plan"], report)
        with patch("production.check_dispatch", return_value=1), patch(
                "production.build_routing_mypx", return_value=("test.mypx", b"test")) as exporter:
            response = self.client.post("/api/production/runs", json={"plan_id": 1})
            self.assertEqual(response.status_code, 201, response.text)
            self.assertEqual(response.json()["task_count"], len(tasks))
            self.assertEqual([call.args[1].device.code for call in exporter.call_args_list], ["A", "B"])
        board = self.board()
        self.assertEqual(board["plans"], [])
        programs = [task for task in board["tasks"] if task["mypx_name"]]
        self.assertEqual(len(programs), 2)
        self.assertEqual(self.client.get(f"/api/production/tasks/{programs[0]['id']}/mypx").content, b"test")

    def board(self):
        return self.client.get("/api/production/execution").json()

    def start_manual(self):
        self.setup_line()
        report = self.check()
        payload = dict(**self.payload, check_signature=report["signature"])
        plan_id = self.client.post("/api/routing/plans", json=payload).json()["id"]
        self.assertEqual(self.board()["plans"][0]["tasks"], report["tasks"])
        self.assertFalse(self.board()["tasks"])
        body = dict(plan_id=plan_id, mode="manual")
        self.assertEqual(self.client.post("/api/production/runs", json=body).status_code, 409)
        with database() as db:
            schedule = dict(line_id=self.line["id"], work_orders=[dict(batch_id=1, lines=[])])
            db.execute("INSERT INTO schedules(state,data) VALUES('released',?)", (json.dumps(schedule),))
        with patch("production.build_routing_mypx") as exporter:
            r = self.client.post("/api/production/runs", json=body)
            self.assertEqual(r.status_code, 201, r.text)
            exporter.assert_not_called()
        self.assertEqual(self.client.post("/api/production/runs", json=body).status_code, 409)
        board = self.board()
        self.assertFalse(board["plans"])
        self.assertTrue(all(t["status"] == "pending" and not t["mypx_name"] for t in board["tasks"]))
        self.assertEqual(board["tasks"][0]["transitions"], ["running"])
        self.assertEqual(board["tasks"][1]["transitions"], [])
        return board["tasks"]

    def task_event(self, task, status, note="", expected=200, **fields):
        event = dict(version=task["version"], status=status, note=note, operator="操作员", **fields)
        r = self.client.post(f"/api/production/tasks/{task['id']}/events", json=event)
        self.assertEqual(r.status_code, expected, r.text)
        return r.json()

    def machine_event(self, code, status, version=None, expected=200):
        if version is None:
            version = self.board()["machines"][code]["version"]
        event = dict(version=version, status=status, note="故障检查", operator="维修员")
        r = self.client.post(f"/api/production/machines/{code}/events", json=event)
        self.assertEqual(r.status_code, expected, r.text)
        return r.json()

    def test_execution_transitions_and_recovery(self):
        first, second, *_ = self.start_manual()
        self.task_event(second, "running", expected=409)
        self.task_event(first, "completed", expected=409)
        started = self.task_event(first, "running")
        self.task_event(first, "running", expected=409)
        self.task_event(started, "paused", expected=422)
        self.task_event(started, "failed", expected=422)
        self.task_event(started, "failed", "物料异常", expected=422, quantity=12)
        failed = self.task_event(started, "failed", "物料异常")
        self.task_event(failed, "running", expected=409)
        self.task_event(failed, "paused", expected=422)
        fixed = self.task_event(failed, "paused", "已换料")
        resumed = self.task_event(fixed, "running")
        paused = self.task_event(resumed, "paused", "交班")
        self.task_event(paused, "completed", expected=409)
        done = self.task_event(self.task_event(paused, "running"), "completed")
        self.assertEqual(done["transitions"], [])
        self.assertEqual([e["status"] for e in done["events"]],
                         ["running", "failed", "paused", "running", "paused", "running", "completed"])
        self.task_event(done, "running", expected=409)
        self.assertEqual(self.board()["tasks"][1]["transitions"], ["running"])
        from mes_ext import get_batch_progress
        with database() as db:
            progress = get_batch_progress(db, 1)
            self.assertEqual(progress["tasks"]["defect_qty"], 0)
            self.assertFalse(progress["production_complete"])

    def test_device_fault_transfer_and_ledger(self):
        first, transfer, *_ = self.start_manual()
        self.task_event(self.task_event(first, "running"), "completed")
        self.machine_event("L-A", "maintenance")
        self.task_event(transfer, "running", expected=409)
        self.machine_event("L-A", "idle")
        running = self.task_event(transfer, "running")
        self.assertEqual(running["station"]["destination_machine"], "L-A")
        machines = self.board()["machines"]
        self.assertTrue(all(machines[code]["status"] == "running" for code in ("L-W", "L-A")))
        self.machine_event("L-W", "idle", expected=409)
        self.machine_event("L-A", "down", version=0, expected=409)
        ledger = next(m for m in self.client.get("/api/mes/machines").json() if m["code"] == "L-A")
        update = {**ledger, "status": "down", "note": "故障"}
        self.assertEqual(self.client.put("/api/mes/machines/L-A", json=update).status_code, 200)
        self.assertEqual(self.client.put("/api/mes/machines/L-A", json=ledger).status_code, 409)
        blocked = self.board()["tasks"][1]
        self.assertEqual(blocked["status"], "blocked")
        self.assertEqual(blocked["transitions"], [])
        self.task_event(blocked, "completed", expected=409)
        self.machine_event("L-W", "maintenance")
        self.machine_event("L-A", "idle")
        self.assertEqual(self.board()["tasks"][1]["status"], "blocked")
        self.machine_event("L-W", "idle")
        paused = self.board()["tasks"][1]
        self.assertEqual(paused["status"], "paused")
        self.task_event(paused, "running")
        events = self.client.get("/api/production/machines/L-A/events").json()
        self.assertEqual([e["status"] for e in events[:3]], ["running", "idle", "down"])
        self.assertEqual(events[2]["task_id"], transfer["id"])

    def test_final_receipt_and_offcut_collection_are_atomic(self):
        tasks = self.start_manual()
        for task in tasks[:-1]:
            self.task_event(self.task_event(task, "running"), "completed")
        final = self.task_event(tasks[-1], "running")
        quantities = [part["planned"] for part in final["receipt_parts"]]
        self.task_event(final, "completed", expected=422)
        with patch("mes_ext._foam_collection_plan", side_effect=ValueError("余料异常")):
            with self.assertRaisesRegex(ValueError, "余料异常"):
                self.task_event(final, "completed", part_quantities=quantities)
        self.assertEqual(self.board()["tasks"][-1]["status"], "running")
        with database() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM production_part_receipts").fetchone()[0], 0)
        done = self.task_event(final, "completed", part_quantities=quantities)
        self.assertEqual(done["receipt_quantity"], sum(quantities))
        self.assertTrue(done["run_offcuts_collected"])

    def test_one_way_cannot_be_reversed(self):
        self.nodes[2]["outputs"] = []
        self.nodes[3].update(outputs=["M", "Z"], reverse_feed=True, return_material=True)
        self.setup_line()
        report = self.check()
        self.assertIn("无可用有向路径", str(report["issues"]))
        self.assertFalse(report["tasks"])
        self.assertEqual(self.client.post("/api/routing/plans", json=self.payload).status_code, 422)
        self.assertEqual(self.client.get("/api/routing/plans").json(), [])

    def test_reversing_conveyor_redirects_material_through_detour(self):
        self.nodes[2]["outputs"].append("D")
        self.nodes.append(station("D", "manual", ["B"]))
        self.setup_line()

        def transfers():
            report = self.check()
            self.assertFalse(report["issues"])
            return [(t["station_code"], t["destination"]) for t in report["tasks"] if "destination" in t]

        self.assertEqual(transfers(), [("W", "A"), ("A", "M"), ("M", "B"), ("B", "Z")])
        self.line["stations"][2]["outputs"].remove("B")
        self.line["stations"][3]["outputs"].append("M")
        self.update()
        self.assertEqual(transfers(), [("W", "A"), ("A", "M"), ("M", "D"), ("D", "B"), ("B", "Z")])

    def test_two_way_conveyor_returns_after_cut_and_separation(self):
        self.nodes[2]["outputs"].append("Z")
        self.nodes[3].update(outputs=["M"], output_roles=["in"], return_material=True)
        self.setup_line()
        report = self.check()
        self.assertFalse(report["issues"])
        tasks = report["tasks"]
        self.assertEqual([(t["station_code"], t["action"], t.get("destination")) for t in tasks[-7:]], [
            ("M", "转送", "B"), ("B", "上料", None), ("B", "立切 · 横切", None),
            ("B", "分段", None), ("B", "退料", "M"), ("M", "转送", "Z"), ("Z", "入库", None),
        ])
        self.assertEqual([t["sequence"] for t in tasks], list(range(1, len(tasks) + 1)))
        self.assertEqual([t["predecessor"] for t in tasks], [None, *range(1, len(tasks))])
        self.assertFalse(self.board()["tasks"])

    def test_legacy_line_requires_explicit_conveyor_directions(self):
        for node in self.nodes:
            del node["outputs"]
        self.setup_line()
        report = self.check()
        self.assertTrue(report["issues"])
        self.assertFalse(report["tasks"])
        for node, outputs in zip(self.line["stations"], [["A"], ["M"], ["B"], ["Z"], []]):
            node["outputs"] = outputs
        self.update()
        self.assertTrue(self.check()["tasks"])

    def test_bidirectional_inlet_and_outlet(self):
        self.nodes[0]["outputs"].append("B")
        self.nodes[3]["outputs"] = ["M"]
        self.nodes[2]["outputs"].append("Z")
        self.setup_line()
        self.assertIn("B 支持反向上料", str(self.check()["issues"]))
        self.line["stations"][3]["reverse_feed"] = True
        self.update()
        self.assertIn("反向上料", [t["action"] for t in self.check()["tasks"]])
        self.line["stations"][3]["output_roles"] = ["in"]
        self.update()
        self.assertIn("B 支持退料", str(self.check()["issues"]))
        self.line["stations"][3]["return_material"] = True
        self.update()
        self.assertIn("退料", [t["action"] for t in self.check()["tasks"]])

    def update(self):
        r = self.client.put("/api/production/lines/1", json=self.line)
        self.assertEqual(r.status_code, 200, r.text)
        self.line = r.json()
        self.payload["line_revision"] = self.line["revision"]

    def test_dead_end_and_maintenance(self):
        self.nodes[0]["outputs"].append("H")
        self.nodes[1]["outputs"] = []
        self.nodes.append(station("H", "GHH", ["M"]))
        self.setup_line()
        report = self.check()
        self.assertFalse(report["issues"])
        self.assertIn("H", [t["station_code"] for t in report["tasks"]])
        with database() as db:
            db.execute("UPDATE mes_machines SET status='maintenance' WHERE code='L-H'")
        self.assertIn("维护中", str(self.check()["issues"]))

    def test_range_machine_and_model_diagnostics(self):
        self.nodes[3]["enabled"] = False
        self.nodes[2]["model"] = "manual-sort"
        self.steps.insert(0, manual("人工翻转"))
        self.setup_line()
        with database() as db:
            db.execute("UPDATE mes_machines SET settings=? WHERE code='L-A'",
                       (json.dumps(dict(model="GHH8", parameters={"Range.X.To": 1700})),))
        reasons = str(self.check()["issues"])
        for reason in ("1700 mm", "2000 mm", "B 工位已停用", "人工翻转"):
            self.assertIn(reason, reasons)

    def test_revision_and_config_changes(self):
        self.setup_line()
        self.payload["check_signature"] = self.check()["signature"]
        with database() as db:
            db.execute("UPDATE mes_machines SET settings=? WHERE code='L-A'",
                       (json.dumps(dict(model="GHH8", parameters={"Range.X.To": 2400})),))
        self.assertEqual(self.client.post("/api/routing/plans", json=self.payload).status_code, 409)
        self.payload["line_revision"] = 9
        self.assertEqual(self.client.post("/api/routing/check", json=self.payload).status_code, 409)
