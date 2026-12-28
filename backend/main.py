import csv
import io
from contextlib import asynccontextmanager
from threading import Event, Thread
from typing import Literal

from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel

from workspace import router, worker
from production import router as production_router
from simulation import setup_simulation, simulate, router as simulation_router
from planning import router as planning_router
from orders import router as orders_router
from mes_ext import ensure_mes_schema, router as mes_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    stop = Event()
    with __import__('workspace').database() as db:
        ensure_mes_schema(db)
    setup_simulation()
    simulator = Thread(target=simulate, args=(stop,), daemon=True)
    simulator.start()
    thread = Thread(target=worker, args=(stop,), daemon=True)
    thread.start()
    try:
        yield
    finally:
        stop.set()
        simulator.join(timeout=2)
        thread.join(timeout=2)


app = FastAPI(title="Nest MES API", lifespan=lifespan)
app.include_router(router)
app.include_router(production_router)
app.include_router(simulation_router)
app.include_router(planning_router)
app.include_router(orders_router)
app.include_router(mes_router)


class HealthResponse(BaseModel):
    status: Literal["ok"] = "ok"


@app.get("/api/health")
def health() -> HealthResponse:
    return HealthResponse()


class OrderLine(BaseModel):
    order_no: str
    material: str
    length_mm: int
    width_mm: int
    height_mm: int
    quantity: int


@app.post("/api/orders/import")
async def import_orders(request: Request):
    from workspace import save_order_batch

    lines = await preview_orders(request)
    return save_order_batch([line.model_dump() for line in lines])


@app.post("/api/orders/preview")
async def preview_orders(request: Request) -> list[OrderLine]:
    max_bytes = 2 * 1024 * 1024
    content = bytearray()
    async for chunk in request.stream():
        if len(content) + len(chunk) > max_bytes:
            raise HTTPException(413, "CSV 文件不能超过 2 MB")
        content.extend(chunk)

    fields = tuple(OrderLine.model_fields)
    lines: list[OrderLine] = []
    try:
        reader = csv.reader(io.StringIO(content.decode("utf-8-sig"), newline=""), strict=True)
        header = [column.strip() for column in next(reader, ())]
        if len(header) != len(fields) or set(header) != set(fields):
            raise HTTPException(422, "CSV 表头不匹配，请使用订单模板")

        for row in reader:
            if not row or all(not value.strip() for value in row):
                continue
            if len(row) != len(header):
                raise HTTPException(422, f"第 {reader.line_num} 行的列数与表头不符")
            values = dict(zip(header, (value.strip() for value in row)))
            try:
                numbers = {field: int(values[field]) for field in fields[2:]}
                if (
                    not values["order_no"] or not values["material"]
                    or min(numbers.values()) < 1 or max(numbers.values()) > 100_000
                ):
                    raise ValueError
            except ValueError:
                raise HTTPException(422, f"第 {reader.line_num} 行需要订单号、绵种及 1–100000 范围内的整数尺寸和数量") from None
            lines.append(OrderLine(order_no=values["order_no"], material=values["material"], **numbers))
    except (UnicodeDecodeError, csv.Error):
        raise HTTPException(422, "请上传格式正确的 UTF-8 CSV 文件") from None

    if not lines:
        raise HTTPException(422, "CSV 没有订单明细")
    return lines
