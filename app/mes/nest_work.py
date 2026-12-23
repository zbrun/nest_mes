import json
import os
import subprocess
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from django.contrib import messages
from django.core.exceptions import PermissionDenied
from django.http import Http404, HttpResponse
from django.shortcuts import redirect, render
from django.urls import reverse
from django.views.decorators.http import require_http_methods

from .permissions import allowed

STAGES = {"nesting": "3D 排料", "routing": "工序", "production": "生产加工"}
STATUSES = {"queued": "等候计算", "running": "执行中", "done": "已计算",
            "failed": "异常", "pending": "待执行", "completed": "已完成"}


class NestError(Exception):
    pass


def engine(path, method="GET", data=None, raw=False, csv=None):
    base = os.environ.get("NEST_ENGINE_URL", "http://127.0.0.1:18000").rstrip("/")
    body = json.dumps(data).encode() if data is not None else None
    if csv is not None:
        body = csv
    request = Request(f"{base}/api/{path}", body, {
        "Content-Type": "text/csv" if csv is not None else "application/json",
    }, method=method)
    try:
        with urlopen(request, timeout=12) as result:
            return result.read() if raw else json.load(result)
    except HTTPError as issue:
        try:
            detail = json.load(issue).get("detail", issue.reason)
        except ValueError:
            detail = issue.reason
        if isinstance(detail, list):
            raise NestError("提交参数无效，请检查表单。") from issue
        raise NestError(detail) from issue
    except (URLError, TimeoutError) as issue:
        raise NestError("无法连接排料与生产服务，请确认 NEST MES 后端已启动。") from issue


def foams(job):
    return [foam for result in job["result"] for foam in result["foams"]
            if any(layer["parts"] for section in foam["sections"] for layer in section["layers"])]


def route_steps(foam):
    # 调用原有工序推导算法，保持刀位和分料规则一致。
    script = Path(__file__).parent / "static" / "mes" / "nest" / "generate-route.mjs"
    try:
        result = subprocess.run(
            ["node", str(script)], input=json.dumps(foam), text=True, encoding="utf-8",
            capture_output=True, timeout=10, check=True,
        )
        return json.loads(result.stdout)
    except (OSError, subprocess.SubprocessError, ValueError) as issue:
        raise NestError("工序推导失败，请确认本地 Node.js 可用并检查排料图。") from issue


def selected_job(order, job_id):
    job = engine(f"nesting/jobs/{job_id}")
    if job["batch_id"] != order["batch_id"]:
        raise Http404
    return job


def selected_task(order, task_id):
    task = engine(f"production/tasks/{task_id}")
    if task["batch_id"] != order["batch_id"]:
        raise Http404
    return task


def handle_action(request, stage, order):
    form = request.POST
    action = form["action"]
    if not allowed(request.user, "work" if action == "report" else "assign"):
        raise PermissionDenied
    batch = order["batch_id"]
    job_id = int(form.get("job", 0))
    target = stage
    task_id = None
    if action == "schedule":
        engine("schedules/timeline/days", "POST", [{
            "batch_id": batch, "line_id": int(form["line"]), "start_date": form["start_date"],
            "days": int(form["days"]),
        }])
    elif action == "nest":
        if not order["schedule"]:
            raise NestError("请先排产。")
        schedule = next((item for item in engine("schedules") if item["state"] == "released"
                         and any(unit["batch_id"] == batch for unit in item["work_orders"])), None)
        if not schedule:
            raise NestError("找不到已生效的订单排产。")
        queued = engine("nesting/jobs", "POST", {
            "schedule_id": schedule["id"],
            "batch_id": batch, "mode": form["mode"], "time_limit": int(form["time_limit"]),
        })
        job_id = queued["id"]
    elif action == "check":
        selected_job(order, job_id)
        engine(f"nesting/jobs/{job_id}/check", "POST")
        target = "routing"
    elif action == "generate":
        job = selected_job(order, job_id)
        idx = int(form["foam"])
        shapes = foams(job)
        if not job["checked_at"] or not 0 <= idx < len(shapes):
            raise NestError("请选择已核对的泡体。")
        engine("routing/plans", "POST", {"job_id": job_id, "foam_index": idx, "steps": route_steps(shapes[idx]),
                                        "devices": [{"code": kind, "kind": kind} for kind in ("GHH", "GHL")]})
    elif action == "dispatch":
        plan = engine(f'routing/plans/{int(form["plan"])}')
        selected_job(order, plan["job_id"])
        engine("production/runs", "POST", {"plan_id": plan["id"]})
        target = "production"
    elif action == "report":
        task_id = int(form["task"])
        task = selected_task(order, task_id)
        parts = [int(value) for value in form.getlist("part_quantity")]
        engine(f"production/tasks/{task_id}/events", "POST", {
            "version": int(form["version"]), "status": form["status"],
            "operator": request.user.get_username() or form.get("operator", "").strip(),
            "part_quantities": parts or None, "note": form.get("note", ""),
        })
    elif action == "simulation":
        config = engine("production/simulation")
        if (order.get("schedule") or {}).get("lineId") != config["line_id"]:
            raise NestError("本订单未排到模拟产线。")
        engine("production/simulation", "PUT", {"enabled": not config["enabled"],
                                                "seconds": config["seconds"], "defect_rate": config["defect_rate"]})
    else:
        raise Http404
    return target, job_id, task_id


def work_url(stage, batch, job=0, task=None):
    url = reverse("nest_work", args=[stage]) + f"?batch={batch}"
    if job:
        url += f"&job={job}"
    if task:
        url += f"&task={task}"
    return url


@require_http_methods(["GET", "POST"])
def work(request, stage):
    if stage not in STAGES:
        raise Http404
    context = {"stage": stage, "title": STAGES[stage], "stages": STAGES.items(), "statuses": STATUSES}
    try:
        if stage == "nesting" and request.method == "POST" and request.POST.get("action") == "import":
            if not allowed(request.user, "raise"):
                raise PermissionDenied
            upload = request.FILES.get("order_csv")
            if not upload or upload.size > 2 * 1024 * 1024:
                raise NestError("请选择不超过 2 MB 的订单 CSV。")
            batch = engine("orders/import", "POST", csv=upload.read())
            return redirect(work_url(stage, batch["id"]))
        orders = engine("orders")
        order = next((item for item in orders if str(item["batch_id"]) == request.GET.get("batch")), None)
        context.update(orders=orders, order=order)
        if not order:
            if request.method == "POST":
                raise Http404
            return render(request, "mes/nest_work.html", context)
        batch = order["batch_id"]
        if request.method == "POST":
            try:
                target, job, task = handle_action(request, stage, order)
                return redirect(work_url(target, batch, job, task))
            except (NestError, ValueError, KeyError) as issue:
                messages.error(request, str(issue) if isinstance(issue, NestError) else "提交参数无效。")
                job = request.POST.get("job", "")
                task = request.POST.get("task", "")
                return redirect(work_url(stage, batch, int(job) if job.isdecimal() else 0,
                                         int(task) if task.isdecimal() else None))
        if stage in ("nesting", "routing"):
            jobs = [job for job in engine("nesting/jobs") if job["batch_id"] == batch
                    and (stage == "nesting" or job["checked_at"])]
            for item in jobs:
                item["status_label"] = STATUSES.get(item["status"], item["status"])
            job_id = request.GET.get("job")
            job = next((item for item in jobs if str(item["id"]) == job_id), jobs[0] if jobs else None)
            if job:
                job = selected_job(order, job["id"])
            context.update(jobs=jobs, job=job, shapes=foams(job) if job else [])
            if stage == "nesting" and not order["schedule"]:
                context["lines"] = engine("production/lines")
            if stage == "routing":
                plans = {entry["foam_index"]: entry for entry in reversed(engine("routing/plans"))
                         if job and entry["job_id"] == job["id"]}
                dispatched = {item["foamIndex"]: item for item in order["foams"]
                              if job and item["jobId"] == job["id"] and item["runId"]}
                context["routes"] = [(i, shape, plans.get(i), dispatched.get(i))
                                     for i, shape in enumerate(context["shapes"])]
                version = request.GET.get("plan")
                for plan in plans.values():
                    if str(plan["id"]) == version:
                        context["plan"] = engine(f"routing/plans/{version}")
        else:
            tasks = [task for task in engine("production/tasks") if task["batch_id"] == batch]
            for item in tasks:
                item["status_label"] = ("订单排队中" if item["queue_position"] and item["queue_position"] > 1
                                        else STATUSES.get(item["status"], item["status"]))
            context["tasks"] = sorted(tasks, key=lambda task: (task["run_id"], task["sequence"]))
            config = engine("production/simulation")
            if (order.get("schedule") or {}).get("lineId") == config["line_id"]:
                context["simulation"] = config
            task = next((item for item in tasks if str(item["id"]) == request.GET.get("task")), None)
            if task:
                context["task"] = selected_task(order, task["id"])
    except NestError as issue:
        context["error"] = str(issue)
    return render(request, "mes/nest_work.html", context)


def machine_file(request, task_id):
    try:
        data = engine(f"production/tasks/{task_id}/mypx", raw=True)
    except NestError as issue:
        raise Http404(str(issue)) from issue
    return HttpResponse(data, content_type="application/octet-stream",
                        headers={"Content-Disposition": f'attachment; filename="task-{task_id}.mypx"'})
