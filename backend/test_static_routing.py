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

    def test_one_way_cannot_be_reversed(self):
        self.nodes[2]["outputs"] = []
        self.nodes[3].update(outputs=["M", "Z"], reverse_feed=True, return_material=True)
        self.setup_line()
        report = self.check()
        self.assertIn("无可用有向路径", str(report["issues"]))
        self.assertFalse(report["tasks"])
        self.assertEqual(self.client.post("/api/routing/plans", json=self.payload).status_code, 422)
        self.assertEqual(self.client.get("/api/routing/plans").json(), [])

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
