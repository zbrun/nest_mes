import json
import os
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient


class TestMesExt(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.db_path = str(Path(self.tmpdir.name) / "test_mes.sqlite3")
        os.environ["NEST_MES_DATABASE"] = self.db_path
        import main
        self.client = TestClient(main.app)

    def tearDown(self):
        self.tmpdir.cleanup()

    def test_dashboard_and_seed_data(self):
        r = self.client.get("/api/mes/dashboard")
        self.assertEqual(r.status_code, 200, r.text)
        data = r.json()
        self.assertGreaterEqual(data["products"]["total"], 4)
        self.assertGreaterEqual(data["orders"]["total"], 1)
        self.assertEqual(data["machines"]["total"], 3)
        self.assertEqual(data["quality"]["yield_rate"], 1.0)

    def test_product_crud(self):
        # Create
        r = self.client.post("/api/mes/products", json={
            "code": "FG9001",
            "name": "测试高密海绵垫",
            "kind": "finished",
            "foam_material": "60D",
            "length_mm": 700,
            "width_mm": 500,
            "height_mm": 120,
            "unit_cost": 55.5,
            "rrp": 110.0,
            "free_stock": 5,
            "bom": [{"code": "MAT1001", "name": "原泡", "qty": 1}],
        })
        self.assertEqual(r.status_code, 201, r.text)
        self.assertEqual(r.json()["code"], "FG9001")

        # Duplicate conflict
        dup = self.client.post("/api/mes/products", json={"code": "FG9001", "name": "dup"})
        self.assertEqual(dup.status_code, 409)

        # Update
        u = self.client.put("/api/mes/products/FG9001", json={
            "name": "测试高密海绵垫-改",
            "kind": "finished",
            "foam_material": "60D",
            "length_mm": 750,
            "width_mm": 500,
            "height_mm": 120,
            "unit_cost": 58.0,
            "rrp": 120.0,
            "free_stock": 10,
            "bom": [],
        })
        self.assertEqual(u.status_code, 200, u.text)
        self.assertEqual(u.json()["length_mm"], 750)

        # Delete
        d = self.client.delete("/api/mes/products/FG9001")
        self.assertEqual(d.status_code, 204)

    def test_production_cycle(self):
        url = "/api/mes/production-cycles"
        def order(ship, qty):
            return self.client.post("/api/mes/orders", json={
                "customer": "节拍测试", "ship_date": ship,
                "lines": [{"product_code": "FG2001", "quantity": qty}],
            }).json()

        first = order("2030-01-30", 3)
        second = order("2030-02-01", 8)
        outside = order("2030-02-02", 4)
        missing = order("", 2)
        wo = self.client.post(f"/api/mes/orders/{first['id']}/lines/{first['lines'][0]['id']}/raise-wo").json()
        def preview():
            return self.client.get(url + "?anchor=2030-01-30&days=3").json()

        data = preview()
        self.assertIn(missing["number"], data["undated"])
        group = data["groups"][-2]
        self.assertEqual(group["end_date"], "2030-02-01")
        self.assertEqual([p["quantity"] for p in group["parts"]], [3, 8])
        self.assertEqual(data["groups"][-1]["orders"][0]["id"], outside["id"])
        order("2030-01-31", 5)
        self.assertEqual(self.client.post(url, json=group).status_code, 409)
        group = preview()["groups"][-2]
        response = self.client.post(url, json=group)
        self.assertEqual(response.status_code, 201, response.text)
        batch = response.json()["batch_id"]
        self.assertEqual(self.client.post(url, json=group).status_code, 409)
        for path in [f"orders/{second['id']}", f"work-orders/{wo['id']}"]:
            self.assertEqual(self.client.post("/api/mes/" + path + "/push-nesting").json()["batch_id"], batch)
        orders = self.client.get("/api/orders").json()
        self.assertEqual(len(orders), 1)
        self.assertEqual(orders[0]["cycle"]["days"], 3)
        self.assertEqual(len(orders[0]["order_numbers"]), 3)
        self.assertEqual(self.client.get("/api/schedules/available-orders").json(),
                         [{"batch_id": batch, "quantity": 16}])
        self.assertEqual(self.client.get("/api/orders/batches").json()[0]["lines"], group["parts"])
        self.assertEqual(self.client.get(url + "?days=0").status_code, 422)

    def test_combined_schedule_board(self):
        from workspace import database
        board = "/api/schedules/board?anchor=2027-01-05&days=3"
        save = "/api/schedules/timeline/days"
        with database() as db:
            line = db.execute("INSERT INTO production_lines(code,name,stations) VALUES('L','生产线','[]')").lastrowid

        def add(ship):
            return self.client.post("/api/mes/orders", json={
                "customer": "排产测试", "ship_date": ship,
                "lines": [{"product_code": "FG2002", "quantity": 4}],
            }).json()

        early = add("2027-01-07")
        late = add("2027-01-08")
        missing = add("")
        existing = self.client.post(
            f"/api/mes/orders/{early['id']}/lines/{early['lines'][0]['id']}/raise-wo").json()
        groups = self.client.get(board).json()["groups"]
        self.assertEqual(len(groups), 3)
        self.assertEqual(len(groups[0]["orders"]), 2)
        self.assertEqual(groups[2]["order_id"], missing["id"])
        self.assertEqual([g["days"] for g in groups], [3, 3, 3])
        self.assertEqual(self.client.get("/api/orders/batches").json(), [])
        self.assertEqual(self.client.get("/api/schedules").json(), [])

        plan = [{"line_id": line, "start_date": "2027-01-01", "days": 3, "demand": groups[0]},
                {"line_id": line, "start_date": "2027-01-02", "days": 3, "demand": groups[1]}]
        self.assertEqual(self.client.post(save, json=plan).status_code, 409)
        self.assertEqual(self.client.get("/api/orders/batches").json(), [])
        self.assertEqual(self.client.get("/api/schedules").json(), [])
        self.assertEqual(len(self.client.get("/api/mes/work-orders").json()), 1)
        plan[1]["start_date"] = "2027-01-04"
        result = self.client.post(save, json=plan)
        self.assertEqual(result.status_code, 201, result.text)
        self.assertEqual(self.client.post(save, json=plan).status_code, 409)
        scheduled = self.client.get(board).json()["groups"]
        first = next(g for g in scheduled if g.get("start_date") == "2027-01-05")
        self.assertEqual(first["schedule"]["start"], "2026-12-31T16:00:00+00:00")
        self.assertEqual(first["schedule"]["finish"], "2027-01-03T16:00:00+00:00")
        self.assertEqual(len(first["work_orders"]), 2)
        self.assertIn(existing["id"], [w["id"] for w in first["work_orders"]])
        self.assertEqual(len(self.client.get("/api/mes/work-orders").json()), 3)
        self.assertEqual(first["parts"], groups[0]["parts"])
        self.assertEqual(first["code"], self.client.get("/api/orders").json()[-1]["order_code"])
        self.assertEqual(self.client.get("/api/schedules/available-orders").json(), [])
        self.assertEqual(self.client.post(save, json=[{
            "line_id": line, "start_date": "2027-01-07", "days": 3, "demand": groups[2],
        }]).status_code, 201)
        self.assertEqual(len(self.client.get("/api/mes/work-orders").json()), 4)

    def test_cycle_duration_survives_reload(self):
        from workspace import database
        board = "/api/schedules/board"
        with database() as db:
            line = db.execute("INSERT INTO production_lines(code,name,stations) VALUES('L','生产线','[]')").lastrowid
        group = self.client.get(board + "?days=5&anchor=2027-01-03").json()["groups"][0]
        slot = {"line_id": line, "start_date": "2026-12-30", "days": 5, "demand": group}
        result = self.client.post("/api/schedules/timeline/days", json=[slot])
        self.assertEqual(result.status_code, 201, result.text)
        saved = self.client.get(board).json()
        self.assertEqual((saved["days"], saved["anchor"]), (5, "2027-01-03"))
        self.assertEqual(saved["groups"][0]["schedule"]["finish"], "2027-01-03T16:00:00+00:00")
        self.assertEqual(self.client.get(board + "?days=2").json()["groups"][0]["days"], 5)

    def test_changed_and_existing_schedule_demand(self):
        from workspace import database
        board = "/api/schedules/board"
        save = "/api/schedules/timeline/days"
        group = self.client.get(board).json()["groups"][0]
        with database() as db:
            line = db.execute("INSERT INTO production_lines(code,name,stations) VALUES('L','生产线','[]')").lastrowid
            db.execute("UPDATE mes_customer_order_lines SET quantity=19")
        slot = {"line_id": line, "start_date": "2027-01-05", "days": 3}
        self.assertEqual(self.client.post(save, json=[{**slot, "demand": group}]).status_code, 409)
        self.assertEqual(self.client.get("/api/mes/work-orders").json(), [])
        fresh = self.client.get(board).json()["groups"][0]
        wrong = {**slot, "days": 1}
        rejected = self.client.post(save, json=[{**wrong, "demand": fresh}])
        self.assertEqual(rejected.status_code, 422)
        self.assertIn("生产节拍", rejected.json()["detail"])
        self.assertEqual(self.client.get("/api/orders/batches").json(), [])
        self.assertEqual(self.client.get("/api/mes/work-orders").json(), [])
        batch = self.client.post("/api/mes/production-cycles", json=fresh).json()["batch_id"]
        self.assertEqual(self.client.get(board + "?days=5").json()["groups"][0]["days"], 3)
        self.assertEqual(self.client.post(save, json=[{**wrong, "batch_id": batch}]).status_code, 422)
        self.assertEqual(self.client.get("/api/schedules").json(), [])
        response = self.client.post(save, json=[{**slot, "batch_id": batch}])
        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(response.json()[0]["work_orders"][0]["lines"][0]["quantity"], 19)
        self.assertEqual(len(self.client.get("/api/mes/work-orders").json()), 1)

    def test_work_orders_merge_after_release_and_preserve_allocations(self):
        from workspace import database
        board = "/api/schedules/board?anchor=2027-01-05&days=3"
        order = self.client.post("/api/mes/orders", json={
            "customer": "合并测试", "ship_date": "2027-01-07",
            "lines": [{"product_code": "FG2001", "quantity": 4},
                      {"product_code": "FG2001", "quantity": 2},
                      {"product_code": "FG2002", "quantity": 5}],
        }).json()
        with database() as db:
            line = db.execute("INSERT INTO production_lines(code,name,stations) VALUES('L','生产线','[]')").lastrowid
        group = self.client.get(board).json()["groups"][0]
        self.assertEqual(self.client.get("/api/mes/work-orders").json(), [])
        result = self.client.post("/api/schedules/timeline/days", json=[
            {"line_id": line, "start_date": "2027-01-03", "days": 3, "demand": group},
        ])
        self.assertEqual(result.status_code, 201, result.text)
        batch_id = result.json()[0]["work_orders"][0]["batch_id"]
        wos = self.client.get("/api/mes/work-orders").json()
        self.assertEqual(len(wos), 2)
        merged = next(w for w in wos if w["product_code"] == "FG2001")
        self.assertEqual(merged["quantity"], 14)
        slot = self.client.get("/api/orders").json()[0]["schedule"]
        self.assertEqual(slot["days"], 3)
        self.assertEqual(slot["finish"], "2027-01-05T16:00:00+00:00")
        self.assertTrue(all(w["schedule"] == slot for w in wos))
        self.assertEqual(merged["due_date"], "2027-01-05")
        self.assertEqual([o["quantity"] for o in merged["customer_orders"]], [8, 6])
        self.assertIsNone(merged["customer_order_id"])
        self.assertEqual(next(w for w in wos if w["product_code"] == "FG2002")["quantity"], 5)
        chains = self.client.get("/api/mes/traceability", params={"q": merged["number"]}).json()["chains"]
        self.assertEqual(len(chains), 2)
        for chain in chains:
            self.assertIn(merged["id"], [w["id"] for w in chain["work_orders"]])
        path = f"/api/schedules/batches/{batch_id}/work-orders"
        self.assertEqual(self.client.post(path).json()["created"], [])
        self.assertEqual(self.client.get(board).json()["groups"][0]["missing_work_orders"], 0)
        # 模拟旧版本已排产、未建单的批次。
        with database() as db:
            db.execute("DELETE FROM mes_work_orders WHERE batch_id=?", (batch_id,))
        self.assertEqual(self.client.get(board).json()["groups"][0]["missing_work_orders"], 2)
        self.assertEqual(len(self.client.post(path).json()["created"]), 2)
        self.assertEqual(self.client.post(path).json()["created"], [])
        self.assertEqual(sum(w["quantity"] for w in self.client.get("/api/mes/work-orders").json()), 19)

    def test_order_to_wo_to_nesting_and_guard_and_autosync(self):
        # Create customer order
        co = self.client.post("/api/mes/orders", json={
            "customer": "江南家居有限公司",
            "customer_ref": "PO-JN-001",
            "ship_date": "2027-01-10",
            "note": "加急海绵订单",
            "lines": [{"product_code": "FG2001", "quantity": 6}],
        })
        self.assertEqual(co.status_code, 201, co.text)
        order = co.json()
        order_id = order["id"]
        line_id = order["lines"][0]["id"]

        # Raise work order from line
        wo_res = self.client.post(f"/api/mes/orders/{order_id}/lines/{line_id}/raise-wo")
        self.assertEqual(wo_res.status_code, 201, wo_res.text)
        wo = wo_res.json()
        wo_id = wo["id"]
        self.assertEqual(wo["status"], "entered")
        self.assertTrue(wo["is_foam"])

        # Foam guard blocks jumping straight to qa/complete
        blocked = self.client.patch(f"/api/mes/work-orders/{wo_id}", json={"status": "qa"})
        self.assertEqual(blocked.status_code, 409)

        # Push order to st nesting batch
        push = self.client.post(f"/api/mes/orders/{order_id}/push-nesting")
        self.assertEqual(push.status_code, 200, push.text)
        batch_id = push.json()["batch_id"]
        self.assertIsInstance(batch_id, int)

        # Work order should now inherit batch_id and report missing 45D stock
        wo_check = self.client.get(f"/api/mes/work-orders/{wo_id}").json()
        self.assertEqual(wo_check["batch_id"], batch_id)
        self.assertIn("45D", wo_check["progress"]["missing_materials"])

        # Batch links endpoint returns both customer order & work order
        links = self.client.get(f"/api/mes/batches/{batch_id}/links").json()
        self.assertEqual(len(links["customer_orders"]), 1)
        self.assertEqual(len(links["work_orders"]), 1)

        # Simulate st job + routing_plan + production_run + tasks in DB to verify auto-sync
        import workspace
        with workspace.database() as db:
            job_id = db.execute(
                "INSERT INTO jobs(batch_id, mode, status, input, result) VALUES (?, 'B.1', 'done', '{}', ?)",
                (batch_id, json.dumps([{"material": "45D", "state": "最优", "foams": [
                    {"material": "45D", "code": "S1", "utilization": 0.82, "sections": []}
                ], "remaining": []}])),
            ).lastrowid
            db.execute("INSERT INTO nesting_checks(job_id, packed) VALUES (?, '[]')", (job_id,))
            plan_id = db.execute(
                "INSERT INTO routing_plans(job_id, digest, material, stock_code, data) VALUES (?, 'dig1', '45D', 'S1', ?)",
                (job_id, json.dumps({"job_id": job_id, "foam_index": 0, "foam": {"material": "45D", "sections": []}})),
            ).lastrowid
            line_row = db.execute("SELECT id, code, name FROM production_lines LIMIT 1").fetchone()
            if not line_row:
                lid = db.execute(
                    "INSERT INTO production_lines(code, name, stations) VALUES ('L1', '产线1', '[]')"
                ).lastrowid
                lcode, lname = "L1", "产线1"
            else:
                lid, lcode, lname = line_row["id"], line_row["code"], line_row["name"]
            run_id = db.execute(
                "INSERT INTO production_runs(line_id, plan_id, workpiece, line_code, line_name) VALUES (?, ?, ?, ?, ?)",
                (lid, plan_id, f"N-{job_id}-1", lcode, lname),
            ).lastrowid
            t1 = db.execute(
                "INSERT INTO production_tasks(run_id, sequence, station, action, target, instructions, status) VALUES (?, 1, '{}', '立切', '泡体', '切', 'running')",
                (run_id,),
            ).lastrowid

        # Auto-sync should advance WO to in_progress
        wo_running = self.client.get(f"/api/mes/work-orders/{wo_id}").json()
        self.assertEqual(wo_running["status"], "in_progress")

        # Complete all tasks -> auto-sync advances WO to qa
        with workspace.database() as db:
            db.execute("UPDATE production_tasks SET status = 'completed' WHERE id = ?", (t1,))
        wo_qa = self.client.get(f"/api/mes/work-orders/{wo_id}").json()
        self.assertEqual(wo_qa["status"], "qa")

        # Now completing the WO is allowed
        wo_done = self.client.patch(f"/api/mes/work-orders/{wo_id}", json={"status": "complete"})
        self.assertEqual(wo_done.status_code, 200, wo_done.text)
        self.assertEqual(wo_done.json()["status"], "complete")

        # Quality record logging
        qa_r = self.client.post("/api/mes/quality", json={
            "work_order_id": wo_id,
            "serial_no": "SN-20261224-01",
            "result": "pass",
            "inspector": "质检员王工",
        })
        self.assertEqual(qa_r.status_code, 201, qa_r.text)
        q_list = self.client.get("/api/mes/quality").json()
        self.assertEqual(q_list["summary"]["qa_pass"], 1)

        # Traceability search by serial_no, order number, and batch_id
        for q in ("SN-20261224-01", order["number"], str(batch_id)):
            tr = self.client.get(f"/api/mes/traceability?q={q}")
            self.assertEqual(tr.status_code, 200, tr.text)
            self.assertGreaterEqual(len(tr.json()["chains"]), 1, f"Missing chain for query={q}")

    def test_machine_crud(self):
        r = self.client.post("/api/mes/machines", json={
            "code": "M-TEST-01",
            "name": "测试平切机",
            "station_kind": "GHH",
            "line_code": "LINE-1",
            "status": "idle",
            "last_maintenance": "2026-12-24",
            "note": "新增测试设备",
        })
        self.assertEqual(r.status_code, 201, r.text)
        u = self.client.put("/api/mes/machines/M-TEST-01", json={
            "name": "测试平切机-维护中",
            "station_kind": "GHH",
            "line_code": "LINE-1",
            "status": "maintenance",
            "last_maintenance": "2026-12-24",
            "note": "更换刀带",
        })
        self.assertEqual(u.status_code, 200, u.text)
        self.assertEqual(u.json()["status"], "maintenance")
        d = self.client.delete("/api/mes/machines/M-TEST-01")
        self.assertEqual(d.status_code, 204)


# ---------------------------------------------------------------------------
# 余料收集、余料管理接口与双库采料
# ---------------------------------------------------------------------------

SAMPLE_FOAM = {
    "code": "R1", "material": "45D", "kind": "measured", "length_mm": 1300, "width_mm": 1500, "height_mm": 420,
    "quantity": 1, "source": "offcut", "copy": 1,
    "sections": [
        {"x": 0, "length": 420, "layers": [
            {"z": 10, "thickness": 50, "repeat": 1, "parts": [
                {"line": 1, "x": 10, "y": 10, "l": 400, "w": 300, "order_no": "B"}, {"line": 1, "x": 10, "y": 310, "l": 400, "w": 300, "order_no": "B"},
                {"line": 1, "x": 10, "y": 610, "l": 400, "w": 300, "order_no": "B"}, {"line": 1, "x": 10, "y": 910, "l": 400, "w": 300, "order_no": "B"}]},
            {"z": 60, "thickness": 50, "repeat": 2, "parts": [
                {"line": 1, "x": 110, "y": 10, "l": 300, "w": 400, "order_no": "B"}, {"line": 1, "x": 110, "y": 410, "l": 300, "w": 400, "order_no": "B"},
                {"line": 1, "x": 110, "y": 810, "l": 300, "w": 400, "order_no": "B"}]},
        ]},
        {"x": 420, "length": 880, "layers": [
            {"z": 10, "thickness": 100, "repeat": 4, "parts": [
                {"line": 0, "x": 690, "y": 10, "l": 600, "w": 500, "order_no": "A"}, {"line": 0, "x": 690, "y": 510, "l": 600, "w": 500, "order_no": "A"}]},
        ]},
    ],
    "utilization": 0.3663,
}


def _dims(items):
    return sorted((item["length_mm"], item["width_mm"], item["height_mm"], item["quantity"]) for item in items)


class TestOffcuts(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        os.environ["NEST_MES_DATABASE"] = str(Path(self.tmpdir.name) / "test_offcuts.sqlite3")
        import main
        self.ctx = TestClient(main.app)
        self.client = self.ctx.__enter__()

    def tearDown(self):
        self.ctx.__exit__(None, None, None)
        self.tmpdir.cleanup()

    # ---- helpers ----
    def add_stock(self, code, material, kind, length, width, height, quantity=1):
        r = self.client.put("/api/stock", json={
            "code": code, "material": material, "kind": kind, "length_mm": length,
            "width_mm": width, "height_mm": height, "quantity": quantity,
        })
        self.assertEqual(r.status_code, 200, r.text)

    def add_batch(self, lines):
        import workspace
        return workspace.save_order_batch(lines)["id"]

    def run_job(self, batch_id, **payload):
        import time
        r = self.client.post("/api/nesting/jobs", json={"batch_id": batch_id, "mode": "B.1", "time_limit": 3, **payload})
        self.assertEqual(r.status_code, 202, r.text)
        job_id = r.json()["id"]
        for _ in range(100):
            job = self.client.get(f"/api/nesting/jobs/{job_id}").json()
            if job["status"] in ("done", "failed"):
                break
            time.sleep(0.2)
        self.assertEqual(job["status"], "done", job)
        return job

    def insert_done_job(self, batch_id, foams, settings=None):
        import workspace
        with workspace.database() as db:
            return db.execute(
                "INSERT INTO jobs(batch_id, mode, status, input, result) VALUES (?, 'B.1', 'done', ?, ?)",
                (batch_id, json.dumps({"settings": settings or {"side_skin": 10, "top_skin": 10, "bottom_skin": 10}}),
                 json.dumps([{"material": "45D", "state": "可行解", "foams": foams, "remaining": []}])),
            ).lastrowid

    def offcut(self, code):
        rows = [row for row in self.client.get("/api/mes/offcuts").json() if row["code"] == code]
        return rows[0] if rows else None

    # ---- tests ----
    def test_compute_foam_offcuts_geometry(self):
        from mes_ext import compute_foam_offcuts
        skins = (10, 10, 10)
        # 尾料 0（1300 全部切成两段）；段 1 顶部 420-160=260；段 2 顶部 420-410=10（太薄，丢弃）
        # 段 2 宽度边料 1500-1010=490，高度 400；段 2 左端料 690-430=260，宽 1000，高 400
        result = compute_foam_offcuts(SAMPLE_FOAM, 150, skins)
        self.assertEqual(_dims(result), sorted([
            (420, 1500, 250, 1),
            (880, 480, 400, 1),
            (260, 1000, 400, 1),
        ]))
        kinds = {tuple(item["kinds"]) for item in result}
        self.assertEqual(kinds, {("top",), ("side",), ("end",)})
        # 放宽最小尺寸后，段 1 的边料（270）与顶部薄层也出现
        loose = compute_foam_offcuts(SAMPLE_FOAM, 100, skins)
        self.assertIn((420, 280, 100), {(d[0], d[1], d[2]) for d in _dims(loose)})
        self.assertGreater(len(loose), len(result))
        for item in loose:
            self.assertGreaterEqual(min(item["length_mm"], item["width_mm"], item["height_mm"]), 100)
        # 长度尾料：泡段只占前 1000
        tail_foam = {**SAMPLE_FOAM, "length_mm": 2000,
                     "sections": [{"x": 0, "length": 1000, "layers": SAMPLE_FOAM["sections"][1]["layers"]}]}
        tails = [item for item in compute_foam_offcuts(tail_foam, 150, skins) if "tail" in item["kinds"]]
        self.assertEqual(_dims(tails), [(1000, 1500, 420, 1)])
        self.assertEqual(compute_foam_offcuts({"length_mm": 100, "width_mm": 100, "height_mm": 100, "sections": []}), [])

    def test_seed_and_crud(self):
        seeded = self.client.get("/api/mes/offcuts").json()
        self.assertEqual(len(seeded), 2)
        self.assertEqual({row["material"] for row in seeded}, {"45D", "50D"})

        created = self.client.post("/api/mes/offcuts", json={
            "material": "45D", "length_mm": 800, "width_mm": 700, "height_mm": 200, "quantity": 2, "note": "手工登记",
        })
        self.assertEqual(created.status_code, 201, created.text)
        item = created.json()
        self.assertRegex(item["code"], r"^REM-\d{8}-\d{3}$")
        self.assertEqual(item["status"], "available")
        dup = self.client.post("/api/mes/offcuts", json={
            "code": item["code"], "material": "45D", "length_mm": 1, "width_mm": 1, "height_mm": 1})
        self.assertEqual(dup.status_code, 409)

        updated = self.client.put(f"/api/mes/offcuts/{item['id']}", json={"height_mm": 250, "status": "scrapped"})
        self.assertEqual(updated.status_code, 200, updated.text)
        self.assertEqual(updated.json()["height_mm"], 250)
        self.assertEqual(updated.json()["status"], "scrapped")
        self.assertEqual(len(self.client.get("/api/mes/offcuts?status=scrapped").json()), 1)
        restored = self.client.put(f"/api/mes/offcuts/{item['id']}", json={"status": "available"}).json()
        self.assertEqual(restored["status"], "available")
        self.assertEqual([row["code"] for row in self.client.get("/api/mes/offcuts?q=手工").json()], [item["code"]])
        self.assertTrue(all(row["material"] == "50D" for row in self.client.get("/api/mes/offcuts?material=50D").json()))

        self.assertEqual(self.client.delete(f"/api/mes/offcuts/{item['id']}").status_code, 204)
        self.assertEqual(self.client.delete(f"/api/mes/offcuts/{item['id']}").status_code, 404)
        self.assertIsNone(self.offcut(item["code"]))

    def test_preview_collect_idempotent(self):
        batch_id = self.add_batch([{"order_no": "A", "material": "45D", "length_mm": 600, "width_mm": 500,
                                    "height_mm": 100, "quantity": 8}])
        job_id = self.insert_done_job(batch_id, [SAMPLE_FOAM])
        preview = self.client.get(f"/api/mes/offcuts/preview?job_id={job_id}")
        self.assertEqual(preview.status_code, 200, preview.text)
        data = preview.json()
        self.assertFalse(data["already_collected"])
        self.assertEqual(data["foams"][0]["stock_source"], "offcut")
        self.assertEqual(data["total_offcuts"], 3)

        first = self.client.post("/api/mes/offcuts/collect", json={"job_id": job_id}).json()
        self.assertFalse(first["already_collected"])
        self.assertEqual(first["created_count"], 3)
        self.assertTrue(all(row["source_job_id"] == job_id and row["source_batch_id"] == batch_id
                            for row in first["created"]))
        second = self.client.post("/api/mes/offcuts/collect", json={"job_id": job_id}).json()
        self.assertTrue(second["already_collected"])
        self.assertEqual(second["created"], [])
        self.assertEqual(len(second["existing"]), 3)
        self.assertEqual(len(self.client.get("/api/mes/offcuts").json()), 5)
        again = self.client.get(f"/api/mes/offcuts/preview?job_id={job_id}&foam_index=0").json()
        self.assertTrue(again["already_collected"])
        self.assertEqual(self.client.get("/api/mes/offcuts/preview?job_id=9999").status_code, 404)
        self.assertEqual(self.client.get(f"/api/mes/offcuts/preview?job_id={job_id}&foam_index=3").status_code, 422)

    def test_dual_pool_nesting_check_and_release(self):
        self.add_stock("RAW45", "45D", "long", 2000, 1500, 1000, 5)
        batch_id = self.add_batch([{"order_no": "A", "material": "45D", "length_mm": 600, "width_mm": 500,
                                    "height_mm": 100, "quantity": 8}])
        seed = self.offcut_by_material("45D")

        both = self.run_job(batch_id)
        foams = [foam for result in both["result"] for foam in result["foams"]]
        self.assertTrue(foams)
        self.assertEqual(foams[0]["code"], seed["code"])
        self.assertEqual(foams[0]["stock_source"], "offcut")

        raw_only = self.run_job(batch_id, stock_source="raw")
        self.assertEqual({foam["source"] for result in raw_only["result"] for foam in result["foams"]}, {"raw"})

        offcut_only = self.run_job(batch_id, stock_source="offcut")
        self.assertEqual({foam["source"] for result in offcut_only["result"] for foam in result["foams"]}, {"offcut"})

        mode_a = self.run_job(batch_id, mode="A", stock_code=seed["code"])
        self.assertEqual(mode_a["result"][0]["foams"][0]["stock_source"], "offcut")

        # 核对后余料被占用
        checked = self.client.post(f"/api/nesting/jobs/{both['id']}/check")
        self.assertEqual(checked.status_code, 200, checked.text)
        self.assertEqual(checked.json()["used_offcuts"][0]["code"], seed["code"])
        used = self.offcut(seed["code"])
        self.assertEqual(used["status"], "used")
        self.assertEqual(used["used_job_id"], both["id"])
        self.assertEqual(used["quantity"], 0)

        # 余料已用完：仅余料库无可用余料
        none_left = self.client.post("/api/nesting/jobs", json={
            "batch_id": batch_id, "mode": "B.1", "stock_source": "offcut"})
        self.assertIn(none_left.status_code, (409, 422))

    def offcut_by_material(self, material):
        return next(row for row in self.client.get("/api/mes/offcuts?status=available").json()
                    if row["material"] == material)

    def test_release_conflict_restores_offcut(self):
        import workspace
        self.add_stock("RAW45", "45D", "long", 2000, 1500, 1000, 5)
        batch_id = self.add_batch([{"order_no": "A", "material": "45D", "length_mm": 600, "width_mm": 500,
                                    "height_mm": 100, "quantity": 4}])
        seed = self.offcut_by_material("45D")
        job = self.run_job(batch_id)
        self.assertEqual(self.client.post(f"/api/nesting/jobs/{job['id']}/check").status_code, 200)
        self.assertEqual(self.offcut(seed["code"])["status"], "used")
        # 制造超量冲突：直接把核对记录的排入数量放大，模拟另一任务重复排入
        with workspace.database() as db:
            packed = json.loads(db.execute("SELECT packed FROM nesting_checks WHERE job_id=?", (job["id"],)).fetchone()[0])
            packed = [[key, quantity * 3] for key, quantity in packed]
            db.execute("UPDATE nesting_checks SET packed=? WHERE job_id=?", (json.dumps(packed), job["id"]))
        released = self.client.post(f"/api/nesting/jobs/{job['id']}/release-conflict")
        self.assertEqual(released.status_code, 200, released.text)
        self.assertEqual(released.json()["restored_offcuts"][0]["code"], seed["code"])
        back = self.offcut(seed["code"])
        self.assertEqual(back["status"], "available")
        self.assertEqual(back["quantity"], seed["quantity"])
        self.assertIsNone(back["used_job_id"])

    def test_auto_collect_when_final_production_task_completes(self):
        import workspace
        batch_id = self.add_batch([{"order_no": "A", "material": "45D", "length_mm": 600, "width_mm": 500,
                                    "height_mm": 100, "quantity": 8}])
        job_id = self.insert_done_job(batch_id, [SAMPLE_FOAM])
        with workspace.database() as db:
            db.execute("INSERT INTO nesting_checks(job_id, packed) VALUES (?, '[]')", (job_id,))
            plan_id = db.execute(
                "INSERT INTO routing_plans(job_id, digest, material, stock_code, data) VALUES (?, 'offcut-dig', '45D', 'R1', ?)",
                (job_id, json.dumps({"job_id": job_id, "foam_index": 0, "foam": SAMPLE_FOAM})),
            ).lastrowid
            line_id = db.execute(
                "INSERT INTO production_lines(code, name, stations) VALUES ('L-OFF', '余料测试线', '[]')"
            ).lastrowid
            run_id = db.execute(
                "INSERT INTO production_runs(line_id, plan_id, workpiece, line_code, line_name) VALUES (?, ?, ?, 'L-OFF', '余料测试线')",
                (line_id, plan_id, f"N-{job_id}-1"),
            ).lastrowid
            first = db.execute(
                "INSERT INTO production_tasks(run_id, sequence, station, action, target, instructions, status) "
                "VALUES (?, 1, '{}', '立切', '泡体', '切', 'running')", (run_id,),
            ).lastrowid
            last = db.execute(
                "INSERT INTO production_tasks(run_id, sequence, predecessor_id, station, action, target, instructions, status) "
                "VALUES (?, 2, ?, '{}', '成品交接', '泡体', '交接', 'pending')", (run_id, first),
            ).lastrowid

        done_first = self.client.post(f"/api/production/tasks/{first}/events", json={
            "version": 0, "status": "completed", "operator": "测试员"})
        self.assertEqual(done_first.status_code, 200, done_first.text)
        self.assertIsNone(done_first.json()["collected_offcuts"])
        self.assertEqual(len(self.client.get("/api/mes/offcuts").json()), 2)

        self.assertEqual(self.client.post(f"/api/production/tasks/{last}/events", json={
            "version": 0, "status": "running", "operator": "测试员"}).status_code, 200)
        detail = self.client.get(f"/api/production/tasks/{last}").json()
        parts = detail["receipt_parts"]
        done_last = self.client.post(f"/api/production/tasks/{last}/events", json={
            "version": 1, "status": "completed", "operator": "测试员",
            "part_quantities": [part["planned"] for part in parts]})
        self.assertEqual(done_last.status_code, 200, done_last.text)
        collected = done_last.json()["collected_offcuts"]
        self.assertIsNotNone(collected)
        self.assertEqual(collected["run_id"], run_id)
        self.assertEqual(collected["count"], 3)
        self.assertTrue(all(row["source_run_id"] == run_id for row in collected["offcuts"]))
        self.assertEqual(len(self.client.get("/api/mes/offcuts").json()), 5)
        after = self.client.get(f"/api/production/tasks/{last}").json()
        self.assertTrue(after["run_offcuts_collected"])
        self.assertEqual(len(after["run_offcuts"]), 3)
        # 手动再次收集不会重复
        manual = self.client.post("/api/mes/offcuts/collect", json={"job_id": job_id, "foam_index": 0}).json()
        self.assertTrue(manual["already_collected"])
        self.assertEqual(len(self.client.get("/api/mes/offcuts").json()), 5)


if __name__ == "__main__":
    unittest.main()
