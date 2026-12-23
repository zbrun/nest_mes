"""Display-only Simplified Chinese labels for values stored in English (audit events, test results).

Stored values and internal codes are left unchanged; only what the page shows is translated.
"""
import re

from django import template

register = template.Library()

EVENT_ACTIONS = {
    "stock allocated": "已分配库存",
    "stock issued": "已发料",
    "assigned": "已分配技师",
    "printed": "已打印工单",
    "started": "开始生产",
    "unit recorded": "记录产品",
    "unit retested": "产品复检",
    "sent to QA": "提交质检",
    "QA approved, completed": "质检通过，已完成",
    "QA rejected, returned to build": "质检驳回，退回生产",
    "raised": "已创建工单",
    "defect recorded": "记录不良",
    "created": "已创建",
    "completed": "已完成",
}

RESULTS = {
    "pass": "合格", "passed": "合格", "PASS": "合格",
    "rework": "返工",
    "scrap": "报废", "scrapped": "报废",
    "fail": "不合格", "failed": "不合格", "FAIL": "不合格",
    "pending": "待检",
}

SOURCES = {"operator": "操作员", "erp": "ERP", "system": "系统"}


@register.filter
def zh_event(value):
    if value in (None, ""):
        return value
    return EVENT_ACTIONS.get(str(value), value)


@register.filter
def zh_result(value):
    if value in (None, ""):
        return value
    return RESULTS.get(str(value), value)


@register.filter
def zh_source(value):
    if value in (None, ""):
        return value
    return SOURCES.get(str(value), value)


@register.filter
def zh_detail(value):
    """Translate result words inside an event detail, e.g. 'rework: loose wire' -> '返工: loose wire'."""
    if value in (None, ""):
        return value
    text = str(value)
    if text in RESULTS:
        return RESULTS[text]
    if text == "unassigned":
        return "未分配"
    m = re.match(r"^(pass|rework|scrap|fail)(\s*[:·]\s*)(.*)$", text, re.S)
    if m:
        return RESULTS[m.group(1)] + m.group(2) + m.group(3)
    m = re.match(r"^from customer order (.+)$", text)
    if m:
        return f"来自客户订单 {m.group(1)}"
    m = re.match(r"^(\d+) x whole unit: (.*)$", text, re.S)
    if m:
        return f"{m.group(1)} x 整件产品: {m.group(2)}"
    m = re.match(r"^(pass|fail) · test report (.+)$", text)
    if m:
        return f"{RESULTS[m.group(1)]} · 检验报告 {m.group(2)}"
    return text
