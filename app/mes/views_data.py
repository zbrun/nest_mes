"""Data browser: every table in the database as a web page, with row counts, relationships
and CSV export. Foreign keys are links, so the whole relational model can be walked."""
from django.apps import apps
from django.db.models import Max
from django.http import Http404
from django.shortcuts import render
from django.urls import NoReverseMatch, reverse

from .tables import Column, build_table

# Plain-English description of each table, shown on the browser index.
DESCRIPTIONS = {
    "Product": "成品、装配件和零部件（统一的物料目录表）",
    "BomLine": "物料清单：每个物料由哪些其他物料、各多少数量组成",
    "RoutingStep": "各产品的生产工序，以及每道工序所需的设备",
    "Machine": "设备及其可用状态",
    "Workstation": "车间的工作区域（工位）",
    "ProductionTechnician": "负责生产和检验产品的人员",
    "WorkOrder": "从录入到完成的生产工单",
    "Unit": "生产工单下生产的单件序列号产品",
    "Event": "生产工单所有操作的只追加审计记录",
    "CustomerOrder": "包含下单日期和发货日期的客户订单",
    "CustomerOrderLine": "每张客户订单中的产品及数量",
    "Defect": "记录的不良与报废，包括零部件、所属产品和成本",
    "TestReport": "已生产产品完成的检验规程记录",
    "TestStep": "每份检验报告中的各个步骤及结果",
}

# Chinese names of the tables, shown instead of the model class names.
MODEL_LABELS = {
    "Product": "产品", "BomLine": "BOM 明细", "RoutingStep": "工艺路线工序", "Machine": "设备",
    "Workstation": "工位", "ProductionTechnician": "生产技师", "WorkOrder": "生产工单", "Unit": "产品序列号",
    "Event": "操作记录", "CustomerOrder": "客户订单", "CustomerOrderLine": "客户订单明细", "Defect": "不良品",
    "TestReport": "检验报告", "TestStep": "检验步骤",
}

# Chinese names of database fields, shown as column headers (field names themselves are unchanged).
FIELD_LABELS = {
    "id": "ID", "created_at": "创建时间", "updated_at": "更新时间", "code": "编号", "name": "名称",
    "kind": "类型", "category": "类别", "unit_cost": "单位成本", "rrp": "建议零售价",
    "rrp_estimated": "建议零售价为估算", "range_name": "系列", "free_stock": "可用库存",
    "reorder_level": "补货点", "supplier_code": "供应商", "supplier_part_no": "供应商料号",
    "erp_type": "ERP 物料类型", "standard_cost": "ERP 标准成本", "stock_quantity": "现有库存",
    "is_stocked": "库存物料", "revision": "版本", "parent": "上级", "child": "下级", "quantity": "数量",
    "sequence": "序号", "status": "状态", "location": "位置", "notes": "备注", "product": "产品",
    "machine": "设备", "minutes": "工时（分钟）", "number": "单号", "workstation": "工位",
    "technician": "生产技师", "start_date": "开始日期", "due_date": "交期", "printed": "已打印",
    "est_minutes": "预计工时（分钟）", "order": "订单", "order_date": "下单日期", "ship_date": "发货日期",
    "customer": "客户", "customer_ref": "客户参考号", "work_order": "生产工单", "serial": "序列号",
    "result": "结果", "reason": "原因", "first_pass": "一次合格", "occurred_at": "发生时间",
    "component": "不良零部件", "unit": "产品", "description": "描述", "reported_by": "报告人",
    "report_id": "报告编号", "procedure": "检验规程", "build_reference": "生产参考号",
    "operator_name": "操作员", "test_date": "检验日期", "submitted_at": "提交时间",
    "overall_result": "总体结果", "comments": "备注", "report": "报告", "section": "检验项目",
    "criteria": "检验标准", "sign_off": "签字", "timestamp": "时间", "action": "操作", "detail": "详情",
    "source": "来源", "actor": "操作人",
}


def model_label(name):
    return MODEL_LABELS.get(name, name)


def field_label(name):
    return FIELD_LABELS.get(name, name.replace("_", " "))

# Where each table has a friendlier page of its own.
FRIENDLY = {
    "Product": "products", "Machine": "machines", "WorkOrder": "board", "CustomerOrder": "customer_orders",
    "Defect": "defects", "TestReport": "test_reports",
}


def object_url(obj):
    """URL of the page that shows `obj`, or "" when it has none."""
    if obj is None:
        return ""
    name = type(obj).__name__
    try:
        if name == "Product":
            return obj.get_absolute_url()
        if name == "WorkOrder":
            return reverse("operator", args=[obj.pk])
        if name == "CustomerOrder":
            return reverse("customer_order", args=[obj.pk])
        if name == "Machine":
            return reverse("machine_detail", args=[obj.pk])
        if name == "TestReport":
            return reverse("test_report", args=[obj.pk])
        if name == "ProductionTechnician":
            return f"{reverse('my_jobs')}?technician={obj.pk}"
        if name == "Unit":
            return f"{reverse('traceability')}?serial={obj.serial}"
        if name == "CustomerOrderLine":
            return reverse("customer_order", args=[obj.order_id])
        if name in ("BomLine", "RoutingStep"):
            return reverse("bom", args=[obj.parent_id if name == "BomLine" else obj.product_id])
        if name in ("TestStep",):
            return reverse("test_report", args=[obj.report_id])
        if name in ("Event", "Defect"):
            return reverse("operator", args=[obj.work_order_id]) if obj.work_order_id else ""
    except NoReverseMatch:
        return ""
    return ""


def _models():
    return [m for m in apps.get_app_config("mes").get_models()]


def _stamp_field(model):
    names = {f.name for f in model._meta.concrete_fields}
    for candidate in ("updated_at", "timestamp", "occurred_at", "created_at"):
        if candidate in names:
            return candidate
    return None


def data_browser(request):
    tables = []
    for model in sorted(_models(), key=lambda m: m.__name__):
        stamp = _stamp_field(model)
        last = model.objects.aggregate(last=Max(stamp))["last"] if stamp else None
        relations = [
            {"name": f.related_model.__name__, "label": model_label(f.related_model.__name__), "field": field_label(f.name)}
            for f in model._meta.concrete_fields if f.is_relation
        ]
        tables.append({
            "name": model.__name__, "label": model_label(model.__name__),
            "rows": model.objects.count(), "fields": len(model._meta.concrete_fields),
            "last": last, "relations": relations, "description": DESCRIPTIONS.get(model.__name__, ""),
            "friendly": FRIENDLY.get(model.__name__),
        })
    return render(request, "mes/data/data_browser.html", {
        "tables": tables, "total_rows": sum(t["rows"] for t in tables),
        "total_links": sum(len(t["relations"]) for t in tables),
    })


def data_table(request, model_name):
    model = next((m for m in _models() if m.__name__.lower() == model_name.lower()), None)
    if model is None:
        raise Http404("没有该数据表")

    fields = list(model._meta.concrete_fields)
    columns = []
    for f in fields:
        if f.is_relation:
            columns.append(Column(f.name, field_label(f.name),
                                  lambda r, n=f.name: getattr(r, n),
                                  url=lambda r, n=f.name: object_url(getattr(r, n))))
        elif f.choices:
            columns.append(Column(f.name, field_label(f.name),
                                  lambda r, n=f.name: getattr(r, f"get_{n}_display")()))
        elif model.__name__ == "Event" and f.name in ("action", "detail", "source"):
            from .templatetags import zh
            translate = {"action": zh.zh_event, "detail": zh.zh_detail, "source": zh.zh_source}[f.name]
            columns.append(Column(f.name, field_label(f.name), lambda r, n=f.name, t=translate: t(getattr(r, n))))
        elif f.name in ("overall_result",) or (model.__name__ == "TestStep" and f.name == "result"):
            from .templatetags import zh
            columns.append(Column(f.name, field_label(f.name), lambda r, n=f.name: zh.zh_result(getattr(r, n))))
        else:
            fmt = "datetime" if f.get_internal_type() == "DateTimeField" else ""
            columns.append(Column(f.name, field_label(f.name), f.name, fmt=fmt,
                                  numeric=f.get_internal_type() in ("DecimalField", "IntegerField", "BigAutoField",
                                                                    "PositiveIntegerField", "FloatField")))
    related = [f.name for f in fields if f.is_relation]
    qs = model.objects.select_related(*related) if related else model.objects.all()
    table, csv_response = build_table(request, columns, qs.order_by("-pk"), filename=model.__name__.lower(),
                                      per_page=50)
    if csv_response:
        return csv_response
    return render(request, "mes/data/data_table.html", {
        "table": table, "model": model.__name__, "label": model_label(model.__name__),
        "description": DESCRIPTIONS.get(model.__name__, ""), "friendly": FRIENDLY.get(model.__name__),
        "relations": [{"name": f.related_model.__name__, "label": model_label(f.related_model.__name__), "field": field_label(f.name)} for f in fields if f.is_relation],
        "reverse": [{"name": r.related_model.__name__, "label": model_label(r.related_model.__name__), "field": field_label(r.field.name)}
                    for r in model._meta.related_objects],
    })
