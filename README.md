# Open-MES

**Open-MES** is an open-source Manufacturing Execution System (MES) layer for discrete manufacturers. It tracks work orders from entry to completion, serialised units and their test results, bills of materials and cost to manufacture, machines and routings, planning, and defects, with every record linked to every other and every table exportable to CSV.

It runs out of the box on **dummy data** for an invented training-equipment maker, so you can click through every feature straight after cloning.

**Try it without installing anything:** the read-only [static demo](https://hadefuwa.github.io/open-mes-demo-static/) runs entirely in your browser. Its source and builder live in the companion repository [open-mes-demo-static](https://github.com/hadefuwa/open-mes-demo-static); this repository is the runnable server.

## Features

- **Work orders**: Entered → Allocated → Issued → In progress → QA → Complete, with a board, a technician job sheet, a printable work order and QA sign-off.
- **Traceability**: serial numbers, a full event history per unit, test reports and defects, all cross-linked.
- **Catalogue**: finished products, assemblies and components in one table, with indented BOM explosions, where-used, build time and cost roll-up (BOM cost + build time x labour rate).
- **Machines and routings**: availability, status control, and which products depend on which machine.
- **Planning**: a calendar timeline of what is built when and shipped when.
- **Quality**: test reports with step-by-step results, a defects log with wasted cost, first-pass yield.
- **Data browser**: every table in the database with its relationships and a CSV export.
- **Importers**: bills of materials (explosion sheets and flat design BOMs), a stock master, a price list and test-report workbooks.

## Quick start

Requires Python 3.12+. From the repository root (Windows PowerShell shown; use `source .venv/bin/activate` on macOS/Linux):

```powershell
python -m venv .venv
.\.venv\Scripts\pip install -r requirements.txt
cd app
..\.venv\Scripts\python manage.py migrate
..\.venv\Scripts\python manage.py seed          # loads the generic dummy data pack
..\.venv\Scripts\python manage.py createsuperuser   # optional, for /admin/
..\.venv\Scripts\python manage.py runserver
```

Open http://127.0.0.1:8000/. Run `manage.py seed` again at any time to reset the demo.

Tests: `python manage.py test mes`

## Production

The same code runs in production on PostgreSQL (for example Supabase) with login required and roles for planners, technicians and team leaders. Everything is configured through environment variables; the repository includes a `Dockerfile`, a Render blueprint and a step-by-step guide: [Docs/DEPLOY.md](Docs/DEPLOY.md). Locally nothing changes: SQLite, no login.

## Data packs

The software is generic. Everything specific to a business lives in a **data pack**: a single Python module in [app/mes/datapacks/](app/mes/datapacks) holding the catalogue, machines, routings, example orders and, optionally, a loader for real files. `manage.py seed --pack NAME` (or the `MES_DATA_PACK` setting) chooses one. The bundled `generic` pack is a small invented dataset; copy it to describe your own business. See [Docs/DATA-PACKS.md](Docs/DATA-PACKS.md).

## Status

An early, working demo (Django + SQLite, no login yet). The longer-term plan, including ERP adapters, is in [Docs/Plans/PLAN.md](Docs/Plans/PLAN.md). Machine connectivity (PLC/SCADA) is deliberately out of scope; events carry a `source` field so a machine layer can plug in later.

## Layout

```
app/
  config/            Django settings and URLs
  mes/               the application (models, views, importers, costing, tables)
    datapacks/       datasets: generic (dummy data) and any packs you add
    demo/            shared demo-data generators used by the seed command
Docs/                plans and the data-pack guide
```

## 泡棉加工（open 分支）

Open-MES 的「3D 排料」「工序」「生产加工」使用 NEST MES 的订单、产线、排料和报工数据。
先启动 NEST MES 后端，再启动 Open-MES。可用环境变量 NEST_ENGINE_URL 指定后端，
默认 http://127.0.0.1:18000。生成工序需在本机安装 Node.js 并将 node 加入 PATH。

从「3D 排料」导入泡棉订单 CSV，选择产线和日期后排产，再计算、核对排料。
到「工序」为每块泡体生成并下发工序，到「生产加工」执行和报工。
需要补排时，回到同一张订单计算剩余需求。Open-MES 原有客户订单与泡棉订单使用各自的数据源。
