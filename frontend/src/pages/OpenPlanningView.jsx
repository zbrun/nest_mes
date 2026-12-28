import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, Pagination, Select, Table, Tag } from '@arco-design/web-react';
import { IconSearch } from '@arco-design/web-react/icon';
import './planning-timeline.css';

const DAY_MS = 86400000;
const DAY_PX = 28;
const LABEL_PX = 236;
const STATUS_LABELS = {
  planned: '待开工',
  in_progress: '进行中',
  on_hold: '暂停',
  complete: '已完成',
  cancelled: '已取消',
};
const STATUS_COLORS = {
  planned: 'gray',
  in_progress: 'arcoblue',
  on_hold: 'orange',
  complete: 'green',
  cancelled: 'red',
};
const STATUS_FILTER_OPTIONS = [
  { value: 'open', label: '仅未完成' },
  { value: 'all', label: '全部状态' },
  { value: 'planned', label: '待开工' },
  { value: 'in_progress', label: '进行中' },
  { value: 'on_hold', label: '暂停' },
  { value: 'complete', label: '已完成' },
];
const WEEK_OPTIONS = [4, 8, 12, 16];

function parseIsoDay(str) {
  if (!str) return null;
  const clean = String(str).slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function todayUtc() {
  const now = new Date(Date.now() + 8 * 3600000);
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

function mondayOf(utcMs) {
  const d = new Date(utcMs);
  const wd = (d.getUTCDay() + 6) % 7;
  return utcMs - wd * DAY_MS;
}

function fmtShortDate(utcMs) {
  if (!utcMs) return '—';
  const d = new Date(utcMs);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
}

function fmtIso(utcMs) {
  if (!utcMs) return '—';
  return new Date(utcMs).toISOString().slice(0, 10);
}

function orderShipState(order, todayMs) {
  const lines = order.lines || [];
  const wos = lines.map((l) => l.work_order).filter(Boolean);
  const unlinked = !lines.length || lines.some((l) => !l.work_order_id);
  const done = lines.length > 0 && !unlinked && wos.every((w) => w.status === 'complete');
  const shipMs = parseIsoDay(order.ship_date);
  if (shipMs && shipMs < todayMs) {
    if (done || shipMs < todayMs - 21 * DAY_MS) return { state: done ? '已发货' : '推定已发货', tone: 'ok', late: false };
    return { state: '延迟', tone: 'bad', late: true };
  }
  if (unlinked) return { state: '待建工单', tone: 'warn', late: false };
  if (done) return { state: '已生产', tone: 'ok', late: false };
  if (shipMs && wos.some((w) => parseIsoDay(w.due_date) && parseIsoDay(w.due_date) > shipMs && w.status !== 'complete')) {
    return { state: '有风险', tone: 'bad', late: false };
  }
  return { state: '生产中', tone: 'info', late: false };
}

export function OpenPlanningView({ mesOrders, workOrders, products, onRaiseWo, raisingLineId, go }) {
  const [productFilter, setProductFilter] = useState('');
  const [techFilter, setTechFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('open');
  const [weeks, setWeeks] = useState(8);
  const [shiftWeeks, setShiftWeeks] = useState(0);
  const [hoverOrderNumber, setHoverOrderNumber] = useState(null);
  const [tableQuery, setTableQuery] = useState('');
  const [tablePage, setTablePage] = useState(1);
  const [tablePageSize, setTablePageSize] = useState(10);
  const scrollRef = useRef(null);

  const todayMs = useMemo(() => todayUtc(), []);
  const winStart = useMemo(() => mondayOf(todayMs) + (shiftWeeks - 2) * 7 * DAY_MS, [todayMs, shiftWeeks]);
  const ndays = weeks * 7;
  const winEnd = winStart + (ndays - 1) * DAY_MS;
  const weekEnd = mondayOf(todayMs) + 6 * DAY_MS;

  const days = useMemo(() => Array.from({ length: ndays }, (_, i) => {
    const ms = winStart + i * DAY_MS;
    const d = new Date(ms);
    const wd = (d.getUTCDay() + 6) % 7;
    return { ms, dayNum: d.getUTCDate(), isWeekend: wd >= 5, isToday: ms === todayMs };
  }), [winStart, ndays, todayMs]);

  const weekHeaders = useMemo(() => Array.from({ length: weeks }, (_, i) => {
    const ms = winStart + i * 7 * DAY_MS;
    return { ms, label: fmtShortDate(ms) };
  }), [winStart, weeks]);

  const todayIdx = useMemo(() => {
    if (todayMs < winStart || todayMs > winEnd) return null;
    return Math.round((todayMs - winStart) / DAY_MS);
  }, [todayMs, winStart, winEnd]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || todayIdx == null) return;
    el.scrollLeft = Math.max(0, todayIdx * DAY_PX - 220);
  }, [todayIdx, weeks, shiftWeeks]);

  const technicians = useMemo(() => {
    const set = new Set();
    workOrders.forEach((wo) => { if (wo.technician) set.add(wo.technician); });
    return [...set].sort();
  }, [workOrders]);

  const pendingLines = useMemo(() => mesOrders.flatMap((co) =>
    (co.lines || []).filter((l) => !l.work_order_id).map((l) => ({ order: co, line: l }))
  ), [mesOrders]);

  // 4 KPI metrics matching open branch
  const kpi = useMemo(() => {
    let dueWeek = 0;
    let overdue = 0;
    let shipWeek = 0;
    let shipLate = 0;
    for (const wo of workOrders) {
      if (wo.status === 'complete' || wo.status === 'cancelled') continue;
      const due = parseIsoDay(wo.due_date);
      if (!due) continue;
      if (due < todayMs) overdue += 1;
      else if (due <= weekEnd) dueWeek += 1;
    }
    for (const co of mesOrders) {
      const ship = parseIsoDay(co.ship_date);
      const st = orderShipState(co, todayMs);
      if (st.late) shipLate += 1;
      if (ship && ship >= todayMs && ship <= weekEnd && st.state !== '已发货') shipWeek += 1;
    }
    return { dueWeek, overdue, shipWeek, shipLate };
  }, [workOrders, mesOrders, todayMs, weekEnd]);

  // Map work_order_id -> customer order numbers
  const woOrderNumbers = useMemo(() => {
    const map = new Map();
    for (const co of mesOrders) {
      for (const l of co.lines || []) {
        if (!l.work_order_id) continue;
        if (!map.has(l.work_order_id)) map.set(l.work_order_id, []);
        map.get(l.work_order_id).push(co.number);
      }
    }
    return map;
  }, [mesOrders]);

  const filteredWos = useMemo(() => workOrders.filter((wo) => {
    if (productFilter && wo.product_code !== productFilter) return false;
    if (techFilter && (wo.technician || '') !== techFilter) return false;
    if (statusFilter === 'open' && (wo.status === 'complete' || wo.status === 'cancelled')) return false;
    if (statusFilter !== 'open' && statusFilter !== 'all' && wo.status !== statusFilter) return false;
    return true;
  }), [workOrders, productFilter, techFilter, statusFilter]);

  const scheduledWos = useMemo(() => {
    const list = [];
    const unscheduled = [];
    for (const wo of filteredWos) {
      const due = parseIsoDay(wo.due_date);
      const start = parseIsoDay(wo.start_date) || (due ? due - 3 * DAY_MS : null);
      if (!due && !start) {
        unscheduled.push(wo);
        continue;
      }
      const s = start || due;
      const e = due || start;
      const barStart = Math.min(s, e);
      const barEnd = Math.max(s, e);
      if (barEnd < winStart || barStart > winEnd) continue;
      const left = Math.max(0, Math.round((barStart - winStart) / DAY_MS));
      const right = Math.min(ndays - 1, Math.round((barEnd - winStart) / DAY_MS));
      const width = Math.max(1, right - left + 1);
      const isOverdue = Boolean(due && due < todayMs && wo.status !== 'complete' && wo.status !== 'cancelled');
      const progress = wo.quantity ? Math.min(100, Math.round(((wo.units_recorded || 0) / wo.quantity) * 100)) : 0;
      list.push({
        wo, left, width, isOverdue, progress,
        orders: woOrderNumbers.get(wo.id) || (wo.customer_order ? [wo.customer_order.number] : []),
        noStart: !parseIsoDay(wo.start_date),
      });
    }
    return { list, unscheduled };
  }, [filteredWos, winStart, winEnd, ndays, todayMs, woOrderNumbers]);

  // Group scheduled WOs by product
  const woGroups = useMemo(() => {
    const map = new Map();
    for (const item of scheduledWos.list) {
      const code = item.wo.product_code || '未分类';
      if (!map.has(code)) {
        map.set(code, { code, name: item.wo.product?.name || '', items: [] });
      }
      map.get(code).items.push(item);
    }
    return [...map.values()];
  }, [scheduledWos.list]);

  // Ship rows (customer orders with ship_date inside window)
  const shipRows = useMemo(() => {
    const rows = [];
    for (const co of mesOrders) {
      const lines = co.lines || [];
      if (productFilter && !lines.some((l) => l.product_code === productFilter)) continue;
      if (techFilter && !lines.some((l) => l.work_order && l.work_order.technician === techFilter)) continue;
      const st = orderShipState(co, todayMs);
      if (statusFilter === 'open' && (st.state === '已发货' || st.state === '推定已发货')) continue;
      if (statusFilter !== 'open' && statusFilter !== 'all' && !lines.some((l) => l.work_order?.status === statusFilter)) continue;
      const shipMs = parseIsoDay(co.ship_date);
      if (!shipMs || shipMs < winStart || shipMs > winEnd) continue;
      const idx = Math.round((shipMs - winStart) / DAY_MS);
      const linkedWos = lines.map((l) => l.work_order).filter(Boolean);
      const unlinkedCount = lines.filter((l) => !l.work_order_id).length;
      const dueDays = linkedWos.map((w) => parseIsoDay(w.due_date)).filter(Boolean);
      let conn = null;
      if (dueDays.length) {
        const latestDue = Math.max(...dueDays);
        const dueIdx = Math.max(0, Math.min(ndays - 1, Math.round((latestDue - winStart) / DAY_MS)));
        if (dueIdx !== idx) {
          conn = { left: Math.min(dueIdx, idx), width: Math.abs(idx - dueIdx), bad: latestDue > shipMs };
        }
      }
      rows.push({
        order: co, idx, state: st.state, tone: st.tone, late: st.late,
        linkedNumbers: linkedWos.map((w) => w.number),
        unlinkedCount,
        conn,
      });
    }
    return rows.sort((a, b) => a.idx - b.idx);
  }, [mesOrders, productFilter, techFilter, statusFilter, todayMs, winStart, winEnd, ndays]);

  // Combined 排产数据明细表
  const dataRows = useMemo(() => {
    const items = [];
    for (const wo of filteredWos) {
      const due = parseIsoDay(wo.due_date);
      const overdue = Boolean(due && due < todayMs && wo.status !== 'complete' && wo.status !== 'cancelled');
      items.push({
        key: 'wo-' + wo.id,
        kind: '生产工单',
        number: wo.number,
        product: `${wo.product_code} ${wo.product?.name || ''}`.trim(),
        customer: wo.customer_order?.customer || '—',
        quantity: wo.quantity,
        start: wo.start_date || '—',
        end: wo.due_date || '—',
        statusLabel: (STATUS_LABELS[wo.status] || wo.status) + (overdue ? '（已逾期）' : ''),
        statusColor: overdue ? 'red' : (STATUS_COLORS[wo.status] || 'gray'),
        technician: wo.technician || '未分配',
        action: () => go('workorders', { workOrderId: wo.id }),
      });
    }
    for (const co of mesOrders) {
      const lines = co.lines || [];
      if (productFilter && !lines.some((l) => l.product_code === productFilter)) continue;
      const st = orderShipState(co, todayMs);
      if (statusFilter === 'open' && (st.state === '已发货' || st.state === '推定已发货')) continue;
      items.push({
        key: 'co-' + co.id,
        kind: '客户发货',
        number: co.number,
        product: lines.map((l) => `${l.product_code} ×${l.quantity}`).join('、') || '—',
        customer: co.customer,
        quantity: lines.reduce((a, l) => a + (Number(l.quantity) || 0), 0),
        start: co.order_date || '—',
        end: co.ship_date || '—',
        statusLabel: st.state,
        statusColor: st.tone === 'ok' ? 'green' : st.tone === 'bad' ? 'red' : st.tone === 'warn' ? 'orange' : 'arcoblue',
        technician: [...new Set(lines.map((l) => l.work_order?.technician).filter(Boolean))].join('、') || '—',
        action: () => go('orders'),
      });
    }
    const q = tableQuery.trim().toLowerCase();
    return q ? items.filter((r) => [r.kind, r.number, r.product, r.customer, r.statusLabel, r.technician].join(' ').toLowerCase().includes(q)) : items;
  }, [filteredWos, mesOrders, productFilter, statusFilter, todayMs, tableQuery, go]);

  const currentPage = Math.min(tablePage, Math.max(1, Math.ceil(dataRows.length / tablePageSize)));
  const pagedDataRows = dataRows.slice((currentPage - 1) * tablePageSize, currentPage * tablePageSize);

  const cornerMonth = useMemo(() => {
    const d = new Date(winStart);
    return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月`;
  }, [winStart]);

  return <div>
    <div className="ost-tl-kpis">
      <div className="ost-tl-kpi">
        <span className="label">本周到期工单</span>
        <span className="num tone-blue">{kpi.dueWeek}</span>
      </div>
      <div className="ost-tl-kpi">
        <span className="label">逾期工单</span>
        <span className="num tone-red">{kpi.overdue}</span>
      </div>
      <div className="ost-tl-kpi">
        <span className="label">本周发货订单</span>
        <span className="num tone-green">{kpi.shipWeek}</span>
      </div>
      <div className="ost-tl-kpi">
        <span className="label">延迟发货订单</span>
        <span className="num tone-amber">{kpi.shipLate}</span>
      </div>
    </div>

    {pendingLines.length > 0 && (
      <div className="ost-tl-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <strong>待建工单（{pendingLines.length} 项）</strong>
        </div>
        <Table size="small" scroll={{ x: 880 }} rowKey={(r) => r.line.id} pagination={false} bordered={false} data={pendingLines} columns={[
          { title: '客户订单', render: (_, r) => <strong>{r.order.number}</strong> },
          { title: '客户', render: (_, r) => r.order.customer },
          { title: '产品', render: (_, r) => `${r.line.product_code} ${r.line.product?.name || ''}` },
          { title: '海绵规格', render: (_, r) => r.line.product?.foam_material ? `${r.line.product.foam_material} ${r.line.product.length_mm}×${r.line.product.width_mm}×${r.line.product.height_mm}` : '—' },
          { title: '数量', align: 'right', render: (_, r) => r.line.quantity },
          { title: '发货日期', render: (_, r) => r.order.ship_date || '—' },
          { title: '操作', width: 140, render: (_, r) => (
            <Button type="primary" size="mini" loading={raisingLineId === r.line.id}
              onClick={() => onRaiseWo(r.order.id, r.line.id)}>创建工单</Button>
          ) },
        ]} />
      </div>
    )}

    <div className="ost-tl-card">
      <div className="ost-tl-filters">
        <div className="ost-tl-filter-group">
          <Select size="small" style={{ width: 170 }} value={productFilter} onChange={setProductFilter} placeholder="全部产品">
            <Select.Option value="">全部产品</Select.Option>
            {products.map((p) => <Select.Option key={p.code} value={p.code}>{p.code} · {p.name}</Select.Option>)}
          </Select>
          <Select size="small" style={{ width: 130 }} value={techFilter} onChange={setTechFilter} placeholder="全部人员">
            <Select.Option value="">全部人员</Select.Option>
            {technicians.map((t) => <Select.Option key={t} value={t}>{t}</Select.Option>)}
          </Select>
          <Select size="small" style={{ width: 120 }} value={statusFilter} onChange={setStatusFilter}>
            {STATUS_FILTER_OPTIONS.map((opt) => <Select.Option key={opt.value} value={opt.value}>{opt.label}</Select.Option>)}
          </Select>
          <Select size="small" style={{ width: 96 }} value={weeks} onChange={setWeeks}>
            {WEEK_OPTIONS.map((w) => <Select.Option key={w} value={w}>{w} 周</Select.Option>)}
          </Select>
          {(productFilter || techFilter || statusFilter !== 'open' || weeks !== 8 || shiftWeeks !== 0) && (
            <Button size="small" type="text" onClick={() => {
              setProductFilter(''); setTechFilter(''); setStatusFilter('open'); setWeeks(8); setShiftWeeks(0);
            }}>重置</Button>
          )}
        </div>
        <div className="ost-tl-filter-group">
          <Button size="small" onClick={() => setShiftWeeks((s) => s - 2)}>前两周</Button>
          <Button size="small" type="primary" onClick={() => setShiftWeeks(0)}>今天</Button>
          <Button size="small" onClick={() => setShiftWeeks((s) => s + 2)}>后两周</Button>
        </div>
      </div>

      <div className="ost-tl-scroll" ref={scrollRef}>
        <div className={`ost-tl${hoverOrderNumber ? ' focus' : ''}`} style={{ width: LABEL_PX + DAY_PX * ndays }}>
          {todayIdx != null && (
            <div className="ost-tl-today-line" style={{ left: LABEL_PX + DAY_PX * todayIdx + DAY_PX / 2 - 1 }} />
          )}
          <div className="ost-tl-head">
            <div className="ost-tl-headwrap">
              <div className="ost-tl-corner">{cornerMonth}</div>
              <div className="ost-tl-weeks">
                {weekHeaders.map((w) => <div key={w.ms}>{w.label} 起一周</div>)}
              </div>
              <div className="ost-tl-days">
                {days.map((d) => (
                  <div key={d.ms} className={`${d.isWeekend ? 'we' : ''}${d.isToday ? ' today' : ''}`} title={fmtIso(d.ms)}>
                    {d.isToday ? <span>{d.dayNum}</span> : d.dayNum}
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="ost-tl-row ost-tl-section">
            <div className="ost-tl-label">生产计划</div>
            <div className="ost-tl-track" style={{ width: DAY_PX * ndays }} />
          </div>

          {woGroups.length === 0 && (
            <div className="ost-tl-row"><div className="ost-tl-empty">暂无匹配工单</div></div>
          )}

          {woGroups.map((group) => (
            <div key={group.code}>
              <div className="ost-tl-row ost-tl-group">
                <div className="ost-tl-label">
                  <strong>{group.code}</strong>
                  <span style={{ fontSize: 12, color: 'var(--color-text-3, #86909c)', overflow: 'hidden', textOverflow: 'ellipsis' }}>{group.name}</span>
                </div>
                <div className="ost-tl-track" style={{ width: DAY_PX * ndays }} />
              </div>
              {group.items.map((item) => {
                const { wo, left, width, isOverdue, progress, orders, noStart } = item;
                const isHighlighted = hoverOrderNumber && orders.includes(hoverOrderNumber);
                const labelOutside = width * DAY_PX < 155;
                const tip = [
                  `生产工单 ${wo.number}${isOverdue ? '（已逾期）' : ''}`,
                  `${wo.product_code} ${wo.product?.name || ''}`,
                  `数量 ${wo.quantity} | ${STATUS_LABELS[wo.status] || wo.status} | 已记录 ${wo.units_recorded || 0}/${wo.quantity}`,
                  `开始 ${wo.start_date || '无'} · 交期 ${wo.due_date || '无'}`,
                  `技师：${wo.technician || '未分配'}`,
                ].join('\n');
                return (
                  <div className="ost-tl-row" key={wo.id}>
                    <div className="ost-tl-label">
                      <div className="l1">
                        <button type="button" className="ost-tl-link" onClick={() => go('workorders', { workOrderId: wo.id })}>{wo.number}</button>
                        <span>×{wo.quantity}</span>
                        {isOverdue && <Tag size="small" color="red">已逾期</Tag>}
                      </div>
                      <div className="l2">{STATUS_LABELS[wo.status] || wo.status} · {wo.technician || '未分配'}</div>
                    </div>
                    <div className="ost-tl-track" style={{ width: DAY_PX * ndays }}>
                      <button type="button"
                        className={`ost-tl-bar st-${wo.status}${labelOutside ? ' out' : ''}${isOverdue ? ' od' : ''}${isHighlighted ? ' hl' : ''}`}
                        title={tip}
                        style={{ left: left * DAY_PX + 1, width: Math.max(DAY_PX - 2, width * DAY_PX - 2) }}
                        onClick={() => go('workorders', { workOrderId: wo.id })}>
                        <span className="fill" style={{ width: `${progress}%` }} />
                        <span className="txt">{wo.number} · {wo.product_code} ×{wo.quantity}{noStart ? ' · 无开始日' : ''}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}

          <div className="ost-tl-row ost-tl-section">
            <div className="ost-tl-label">发货计划</div>
            <div className="ost-tl-track" style={{ width: DAY_PX * ndays }} />
          </div>

          {shipRows.length === 0 && (
            <div className="ost-tl-row"><div className="ost-tl-empty">本期暂无发货订单</div></div>
          )}

          {shipRows.map((row) => (
            <div className="ost-tl-row ship" key={row.order.id}
              onMouseEnter={() => setHoverOrderNumber(row.order.number)}
              onMouseLeave={() => setHoverOrderNumber(null)}>
              <div className="ost-tl-label">
                <div className="l1">
                  <button type="button" className="ost-tl-link" onClick={() => go('orders')}>{row.order.number}</button>
                  <Tag size="small" color={row.tone === 'ok' ? 'green' : row.tone === 'bad' ? 'red' : row.tone === 'warn' ? 'orange' : 'arcoblue'}>{row.state}</Tag>
                </div>
                <div className="l2">{row.order.customer}</div>
              </div>
              <div className="ost-tl-track" style={{ width: DAY_PX * ndays }}>
                {row.conn && (
                  <div className={`ost-tl-conn${row.conn.bad ? ' bad' : ''}`}
                    style={{ left: row.conn.left * DAY_PX + DAY_PX / 2, width: row.conn.width * DAY_PX }} />
                )}
                <button type="button" className={`ost-tl-ship ${row.tone}`}
                  style={{ left: row.idx * DAY_PX + DAY_PX / 2 - 6 }}
                  title={`客户订单 ${row.order.number}\n客户：${row.order.customer}\n发货日：${row.order.ship_date}`}
                  onClick={() => go('orders')}>
                  <i />
                  <span className="txt">
                    {row.order.ship_date}
                    {row.linkedNumbers.length > 0 && ` · 工单 ${row.linkedNumbers.join('、')}`}
                    {row.unlinkedCount > 0 && <span style={{ color: 'rgb(var(--red-6, 245, 63, 63))' }}> · {row.unlinkedCount} 项未建工单</span>}
                  </span>
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="ost-tl-legend">
        <span style={{ color: '#64748b' }}><i />待开工</span>
        <span style={{ color: 'rgb(var(--arcoblue-6, 22, 93, 255))' }}><i />进行中</span>
        <span style={{ color: 'rgb(var(--orange-6, 255, 125, 0))' }}><i />暂停</span>
        <span style={{ color: 'rgb(var(--green-6, 0, 180, 42))' }}><i />已完成</span>
        <span style={{ color: 'rgb(var(--red-6, 245, 63, 63))' }}><i style={{ background: 'none', border: '2px solid currentColor', boxSizing: 'border-box' }} />已逾期</span>
        <span style={{ color: 'rgb(var(--arcoblue-6, 22, 93, 255))' }}><i className="dia" />发货日期</span>
        <span style={{ color: 'rgb(var(--red-6, 245, 63, 63))' }}><i className="dia" />延迟或有风险</span>
      </div>

      {scheduledWos.unscheduled.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <strong style={{ fontSize: 13 }}>未排期</strong>
          <div className="ost-tl-chips">
            {scheduledWos.unscheduled.map((wo) => (
              <Button key={wo.id} size="mini" type="secondary" onClick={() => go('workorders', { workOrderId: wo.id })}>
                {wo.number} · {wo.product_code} ×{wo.quantity}
              </Button>
            ))}
          </div>
        </div>
      )}
    </div>

    <div className="ost-tl-card">
      <div className="ost-tl-filters" style={{ marginBottom: 10 }}>
        <strong>排产明细</strong>
        <Input size="small" style={{ width: 260 }} allowClear prefix={<IconSearch />}
          placeholder="搜索单号、客户、产品、技师或状态"
          value={tableQuery} onChange={(v) => { setTableQuery(v); setTablePage(1); }} />
      </div>
      <Table size="small" scroll={{ x: 1150 }} rowKey="key" pagination={false} bordered={false} data={pagedDataRows} columns={[
        { title: '类型', dataIndex: 'kind', width: 92, render: (v) => <Tag size="small" color={v === '客户发货' ? 'cyan' : 'arcoblue'}>{v}</Tag> },
        { title: '单号', dataIndex: 'number', width: 150, render: (v, r) => <button type="button" className="ost-tl-link" onClick={r.action}>{v}</button> },
        { title: '产品', dataIndex: 'product' },
        { title: '客户', dataIndex: 'customer', width: 150 },
        { title: '数量', dataIndex: 'quantity', align: 'right', width: 72 },
        { title: '开始日期', dataIndex: 'start', width: 108 },
        { title: '交期/发货日', dataIndex: 'end', width: 112 },
        { title: '状态', dataIndex: 'statusLabel', width: 120, render: (v, r) => <Tag size="small" color={r.statusColor}>{v}</Tag> },
        { title: '生产技师', dataIndex: 'technician', width: 100 },
      ]} />
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
        <Pagination size="small" total={dataRows.length} current={currentPage} pageSize={tablePageSize}
          sizeCanChange pageSizeChangeResetCurrent sizeOptions={[10, 20, 50]} showJumper
          showTotal={(t) => `共 ${t} 条`}
          onChange={(p, ps) => { setTablePage(p); if (ps && ps !== tablePageSize) setTablePageSize(ps); }} />
      </div>
    </div>
  </div>;
}
