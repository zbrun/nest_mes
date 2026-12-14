# Nest MES

面向海绵三维排料与切割生产的 MES 原型，使用 React 和 FastAPI。

## 四个模块

| 模块 | 当前原型 | 目标流程 |
| --- | --- | --- |
| 订单导入 | 下载 CSV 模板，上传后由后端校验并预览 | 确认后生成订单批次与零件清单 |
| 排料 | 原泡分区示意、层组切换和利用率示例 | 以订单和库存为输入，异步计算并发布排料版本 |
| 工序 | 分宽、翻转、片切和立切示例 | 编排并审核工艺版本，按机型生成任务 |
| 生产 | 机台任务和产量示例 | 派工、回执、报工质检及余泡回库 |

导入数据保存在当前页面的预览状态。排料、工序和生产页面使用独立示例数据。

[可编辑架构图](docs/architecture.drawio)可以用 diagrams.net 或 draw.io Desktop 打开，直接修改节点、文本和连线。

## 目标架构

- 订单按材质组织为长 × 宽 × 高明细列表。物料管理维护每种材质的长泡、标准短泡和实测泡体，材质之间独立排料。
- 后台按材质顺序求解，可跨夜运行。A 模式对单个实测泡体快速排料，B.1 按顺序对长泡断泡，B.2 使用固定标准短泡。两种 B 模式均在单个材质内整批求解。任务保存参数快照和阶段性结果。
- 路径计算按泡体排料图生成 MYPX。3D 工序按排图推导立切、横切，以及切片机自动分料和立环刀人工分料。现场执行响应上位机请求，返回当前工序对应的 MYPX 或物料流转指令。
- 操机、分拣和打包终端呈现当前任务并采集报工。看板显示 3D 排料图、3D 工序指示图、生产进度、计划和实际产出、次品、废料、余料，以及每日产量和利用率趋势。
- 目标部署使用同机本地 SQLite（WAL），保存业务记录、3D 结果、MYPX 内容及设备回执。求解由独立后台进程运行，使用短事务保存检查点和结果。

## 本地开发

需要 Node.js 22.12 或更高版本，以及 Python 3.11 或更高版本。

在项目根目录打开 PowerShell，启动后端。

```powershell
py -m venv backend/.venv
backend/.venv/Scripts/python.exe -m pip install -r backend/requirements.txt
backend/.venv/Scripts/python.exe -m uvicorn main:app --app-dir backend --port 18000 --reload
```

另开一个 PowerShell 窗口，启动前端。

```powershell
cd frontend
npm ci
npm run dev
```

- 前端 [http://localhost:5173](http://localhost:5173)
- API 文档 [http://127.0.0.1:18000/docs](http://127.0.0.1:18000/docs)

Vite 开发服务器将 `/api` 请求转发到 `127.0.0.1:18000`。如果更换后端端口，在启动前端前设置 `$env:NEST_MES_API_URL`。在 `frontend` 中运行 `npm run build` 可生成 `dist/`。部署时，静态文件服务器需将同源的 `/api` 请求转发给 FastAPI。

## API

- `GET /api/health` 返回后端连接状态。
- `POST /api/orders/preview` 接收文件原文，内容类型为 `text/csv`。使用 UTF-8 编码，文件最大 2 MB。列名见 [订单模板](frontend/public/order-template.csv)。
