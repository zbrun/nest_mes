import os
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier


def exercise(path):
    os.environ["NEST_MES_DATABASE"] = path
    from workspace import database

    with database() as db:
        db.execute("CREATE TABLE counter(value INTEGER NOT NULL)")
        db.execute("INSERT INTO counter VALUES (0)")

    def increment():
        with database() as db:
            db.execute("UPDATE counter SET value = value + 1")

    start = Barrier(4, timeout=5)

    def churn():
        start.wait()
        for _ in range(20):
            increment()

    with ThreadPoolExecutor(max_workers=4) as pool:
        with database() as reader:
            reader.execute("BEGIN")
            assert reader.execute("SELECT value FROM counter").fetchone()[0] == 0
            # 写事务须能在读事务结束前提交，读事务仍看到原快照。
            pool.submit(increment).result(timeout=5)
            assert reader.execute("SELECT value FROM counter").fetchone()[0] == 0
        futures = [pool.submit(churn) for _ in range(4)]
        for future in futures:
            future.result(timeout=10)
    with database() as db:
        assert db.execute("SELECT value FROM counter").fetchone()[0] == 81


class ConnectionLifecycleTest(unittest.TestCase):
    def test_connections_can_turn_over_while_transactions_overlap(self):
        # 原生文件锁死锁时，线程超时无法回收解释器，用独立进程限制最长等待。
        with tempfile.TemporaryDirectory() as tmp:
            subprocess.run(
                [sys.executable, "-B", "-c", "import sys; from test_workspace_concurrency import exercise; exercise(sys.argv[1])",
                 str(Path(tmp) / "concurrent.sqlite3")],
                cwd=Path(__file__).resolve().parent, check=True, timeout=20,
            )
