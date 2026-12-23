from django.conf import settings
from django.urls import reverse

from .models import (CustomerOrder, Machine, Product, TestReport, WorkOrder)


def alerts(request):
    """Count of overdue orders, shown on the top-bar bell."""
    open_orders = WorkOrder.objects.exclude(status=WorkOrder.COMPLETE).filter(due_date__isnull=False)
    return {"alert_count": sum(1 for o in open_orders if o.is_overdue)}


# url_name -> (section, section url name, page label). The last crumb is the page itself.
_PAGES = {
    "products": ("物料目录", "产品"),
    "assemblies": ("物料目录", "装配件"),
    "components": ("物料目录", "零部件"),
    "board": ("生产", "生产工单"),
    "my_jobs": ("生产", "我的任务"),
    "timeline": ("生产", "排产时间线"),
    "machines": ("生产", "设备"),
    "customer_orders": ("销售", "客户订单"),
    "test_reports": ("质量", "检验报告"),
    "defects": ("质量", "不良品"),
    "traceability": ("质量", "追溯"),
    "data_browser": ("系统", "数据浏览"),
}


def breadcrumbs(request):
    """Trail like Catalogue > Products > FG1001 > Bill of materials, built from the URL."""
    match = getattr(request, "resolver_match", None)
    if not match or match.url_name in (None, "dashboard"):
        return {"breadcrumbs": []}
    name, kw = match.url_name, match.kwargs
    trail = [("生产看板", reverse("dashboard"))]

    def page(url_name):
        section, label = _PAGES[url_name]
        trail.extend([(section, ""), (label, reverse(url_name))])

    if name in _PAGES:
        section, label = _PAGES[name]
        trail.extend([(section, ""), (label, "")])
    elif name in ("product_detail", "bom", "component_detail"):
        product = Product.objects.filter(pk=kw["pk"]).first()
        if product:
            page({"assembly": "assemblies", "component": "components"}.get(product.kind, "products"))
            if name == "bom":
                trail.extend([(product.code, product.get_absolute_url()), ("物料清单", "")])
            else:
                trail.append((product.code, ""))
    elif name == "operator":
        order = WorkOrder.objects.filter(pk=kw["pk"]).first()
        if order:
            page("board")
            trail.append((f"生产工单 {order.number}", ""))
    elif name == "customer_order":
        order = CustomerOrder.objects.filter(pk=kw["pk"]).first()
        if order:
            page("customer_orders")
            trail.append((f"订单 {order.number}", ""))
    elif name == "machine_detail":
        machine = Machine.objects.filter(pk=kw["pk"]).first()
        if machine:
            page("machines")
            trail.append((machine.name, ""))
    elif name == "test_report":
        report = TestReport.objects.filter(pk=kw["pk"]).first()
        if report:
            page("test_reports")
            trail.append((report.report_id, ""))
    elif name == "data_table":
        page("data_browser")
        from .views_data import MODEL_LABELS, model_label
        trail.append((model_label(next((m for m in MODEL_LABELS if m.lower() == kw["model_name"].lower()), kw["model_name"])), ""))
    else:
        return {"breadcrumbs": []}
    return {"breadcrumbs": trail}


def project(request):
    """The repository URL shown in the footer."""
    return {"project_url": getattr(settings, "MES_PROJECT_URL", "")}


ROLE_LABELS = {"Planner": "生产计划员", "Technician": "生产技师", "Team leader": "班组长", "Admin": "管理员"}


def access(request):
    """What the signed-in user may do (`can.qa`, `can.work` ...) and how to label them in the top bar."""
    from . import permissions
    user = getattr(request, "user", None)
    if user is None:
        return {"can": {action: True for action in permissions.ACTIONS}, "require_login": False, "role_label": ""}
    names = permissions.role_names(user)
    label = ""
    if user.is_authenticated:
        label = "管理员" if user.is_superuser else "、".join(sorted(ROLE_LABELS.get(n, n) for n in names)) or "查看者"
    return {
        "can": {action: permissions.allowed(user, action, names) for action in permissions.ACTIONS},
        "require_login": settings.MES_REQUIRE_LOGIN,
        "role_label": label,
    }
