import { useEffect, useRef, useState } from 'react';
import { Button, Tag } from '@arco-design/web-react';
import { api, json, useProductionLines, useRecords } from '../api.js';
import { ActionButton, Messages, SectionHeader } from '../ui.jsx';
import { ScheduleTimeline } from './ScheduleTimeline.jsx';
import { OpenPlanningView } from './OpenPlanningView.jsx';
import './planning.css';

const day = 86400000;
const dateInput = (value) => new Date(value + 8 * 3600000).toISOString().slice(0, 10);
const midnight = (date) => Date.parse(date + 'T00:00:00+08:00');
const defaultStart = () => dateInput(Date.now());
const orderType = 'application/x-nest-order';

export function Planning({ active, go, handoff }) {
  const [orders, orderError] = useRecords('/orders', active);
  const [mesOrders, , refreshMesOrders] = useRecords('/mes/orders', active);
  const [workOrders, , refreshWorkOrders] = useRecords('/mes/work-orders', active);
  const [products] = useRecords('/mes/products', active);
  const [viewMode, setViewMode] = useState('timeline');
  const [pendingOpen, setPendingOpen] = useState(true);
  const [raisingLineId, setRaisingLineId] = useState(null);
  const pendingMesLines = mesOrders.flatMap((co) =>
    (co.lines || []).filter((l) => !l.work_order_id).map((l) => ({ order: co, line: l }))
  );
  async function raiseWoFromPlanning(orderId, lineId) {
    setRaisingLineId(lineId);
    setError('');
    try {
      const wo = await api('/mes/orders/' + orderId + '/lines/' + lineId + '/raise-wo', { method: 'POST' });
      refreshMesOrders();
      refreshWorkOrders();
      go('workorders', { workOrderId: wo.id });
    } catch (issue) {
      setError(issue.message);
    } finally {
      setRaisingLineId(null);
    }
  }
  const [lines, lineError] = useProductionLines(active);
  const [entries, setEntries] = useState([]);
  const [lineId, setLineId] = useState('');
  const [start, setStart] = useState(defaultStart);
  const [saved, setSaved] = useState(null);
  const handled = useRef(null);
  useEffect(() => {
    if (handoff?.page === 'schedule' && handoff.lineId) setLineId(String(handoff.lineId));
    if (handoff?.page === 'schedule' && handoff.batchId) setViewMode('line');
  }, [handoff]);
  const [recentPlans, setRecentPlans] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ordersToSchedule, queueError, refreshQueue, queueLoaded] = useRecords('/schedules/available-orders', active);
  const [plans, planError, refreshPlans, plansLoaded] = useRecords('/schedules', active);
  const code = (id) => orders.find((item) => item.batch_id === id)?.order_code ?? '#' + id;
  const available = ordersToSchedule.filter((item) => !entries.some((entry) => entry.batch_id === item.batch_id));
  const firstDay = midnight(start);
  const chosenLine = lines.find(line => String(line.id) === lineId)?.id ?? lines[0]?.id;
  const displayedPlans = [...plans, ...recentPlans.filter((item) => !plans.some((plan) => plan.id === item.id))];
  // 历史计划按实际覆盖的自然日占用产线，结束于零点时不占次日。
  const occupied = displayedPlans.filter((plan) => plan.state === 'released' && plan.line_id === chosenLine)
    .flatMap((plan) => plan.work_orders.map((work) => {
      const date = dateInput(Date.parse(work.start));
      const days = Math.ceil((Date.parse(work.finish) - midnight(date)) / day);
      return { ...work, locked: true, date, days, key: plan.id + '/' + work.batch_id };
    }));
  const drafts = entries.map((entry) => {
    const begin = midnight(entry.date);
    const finish = begin + entry.days * day;
    const over = [...occupied, ...entries].some((other) => other !== entry &&
      midnight(other.date) < finish && midnight(other.date) + other.days * day > begin);
    return { ...entry, start: begin, over };
  });
  const cannotFit = drafts.some((entry) => entry.over);
  const origin = Math.min(firstDay, ...drafts.map((entry) => entry.start));
  const end = Math.max(firstDay + 7 * day, ...drafts.map((entry) => entry.start + entry.days * day));
  const dates = Number.isFinite(origin)
    ? Array.from({ length: (end - origin) / day }, (_, index) => dateInput(origin + index * day)) : [];
  const locked = occupied.filter((work) => Date.parse(work.finish) > origin && Date.parse(work.start) < end);
  useEffect(() => {
    if (!active || handoff?.page !== 'schedule' || !handoff.batchId || handled.current === handoff) return;
    if (!plansLoaded || !chosenLine || !start || !queueLoaded) return;
    const item = ordersToSchedule.find((row) => row.batch_id === handoff.batchId);
    if (!item) return;
    handled.current = handoff;
    addOrder(item);
  }, [active, handoff, plansLoaded, chosenLine, start, queueLoaded, ordersToSchedule]);

  function addOrder(item, date, beforeId) {
    if (!date && start) {
      let next = firstDay;
      while ([...occupied, ...entries].some((item) =>
        midnight(item.date) <= next && next < midnight(item.date) + item.days * day)) next += day;
      date = dateInput(next);
    }
    if (!date) return;
    setSaved(null);
    setEntries((rows) => {
      if (rows.some((row) => row.batch_id === item.batch_id)) return rows;
      const next = [...rows];
      const position = next.findIndex((row) => row.batch_id === beforeId && row.date === date);
      next.splice(position < 0 ? next.length : position, 0, { batch_id: item.batch_id, days: 1, date });
      return next;
    });
  }

  function move(id, date, beforeId) {
    if (busy || id === beforeId) return;
    setSaved(null);
    setEntries((rows) => {
      const source = rows.find((row) => row.batch_id === id);
      if (!source) return rows;
      const next = rows.filter((row) => row.batch_id !== id);
      const position = next.findIndex((row) => row.batch_id === beforeId && row.date === date);
      next.splice(position < 0 ? next.length : position, 0, { ...source, date });
      return next;
    });
  }

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api('/schedules/timeline/days', json('POST', entries.map((entry) => ({
        line_id: chosenLine, start_date: entry.date, days: entry.days, batch_id: entry.batch_id,
      }))));
      setSaved(result);
      setRecentPlans((current) => [...current, ...result]);
      setEntries([]);
      refreshQueue();
      refreshPlans();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="report-section">
    <SectionHeader title="订单排产">
      <div className="actions">
        <Button size="small" type={viewMode === 'timeline' ? 'primary' : 'secondary'} onClick={() => setViewMode('timeline')}>
          排产时间线
        </Button>
        <Button size="small" type={viewMode === 'line' ? 'primary' : 'secondary'} onClick={() => setViewMode('line')}>
          产线排程
        </Button>
      </div>
    </SectionHeader>
    {viewMode === 'timeline' ? (
      <OpenPlanningView
        mesOrders={mesOrders}
        workOrders={workOrders}
        products={products}
        onRaiseWo={raiseWoFromPlanning}
        raisingLineId={raisingLineId}
        go={go}
      />
    ) : <>
    {pendingMesLines.length > 0 && (
      <div className="mes-pending-bar">
        <div className="mes-card-header" style={{ marginBottom: pendingOpen ? 10 : 0 }}>
          <div className="mes-toolbar-group">
            <strong>待建工单</strong>
            <Tag color="orange">{pendingMesLines.length} 条明细</Tag>
          </div>
          <Button type="text" size="mini" onClick={() => setPendingOpen((v) => !v)}>
            {pendingOpen ? '收起' : '展开'}
          </Button>
        </div>
        {pendingOpen && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {pendingMesLines.map(({ order, line }) => (
              <div key={line.id} className="mes-context-row" style={{ fontSize: 13 }}>
                <div className="mes-toolbar-group">
                  <strong>{order.number}</strong>
                  <span>{order.customer}</span>
                  <Tag size="small" color="teal">
                    {line.product_code} {line.product?.name || ''} × {line.quantity}
                  </Tag>
                  {order.ship_date && <span style={{ color: 'var(--muted)', fontSize: 12 }}>发货期：{order.ship_date}</span>}
                </div>
                <Button
                  type="primary"
                  size="mini"
                  loading={raisingLineId === line.id}
                  onClick={() => raiseWoFromPlanning(order.id, line.id)}
                >
                  创建工单
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    )}
    {!lines.length && !lineError && <ActionButton type="button" onClick={() => go('lines')}>配置产线</ActionButton>}
    <Messages error={error || orderError || lineError || queueError || planError}
      message={saved ? saved.length + ' 张订单已排产' : ''} />
    {saved && <div className="actions">{saved.map((plan) => {
      const work = plan.work_orders[0];
      return <ActionButton key={plan.id} type="button" onClick={() => go('nesting', {
        batchId: work.batch_id, workId: work.number, lineId: plan.line_id,
      })}>{code(work.batch_id)} · 排料</ActionButton>;
    })}</div>}
    <form onSubmit={save}>
      <div className="planning-controls">
        <label>产线<select required disabled={busy} value={lineId || lines[0]?.id || ''} onChange={(event) => {
          setLineId(event.target.value); setSaved(null);
        }}>
          {!lines.length && <option value="">请先配置产线</option>}
          {lines.map(({ id, code, name }) => <option key={id} value={id}>{code} · {name}</option>)}
        </select></label>
        <label>开始日期<input type="date" required value={start} onChange={(event) => {
          setStart(event.target.value); setSaved(null);
        }} /></label>
        <div className="planning-save">
          <ActionButton loading={busy} disabled={busy || !start || !entries.length || !chosenLine || !plansLoaded || Boolean(planError) || cannotFit}>
            保存排产
          </ActionButton>
        </div>
      </div>
      <div className="planning-board">
        <aside className="planning-section">
          <div className="planning-stage-heading"><h2>待排订单</h2><span>{available.length} 张</span></div>
          <div className="planning-order-queue">
            {available.map((item) => <button type="button" key={item.batch_id} draggable={!busy} disabled={busy}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData(orderType, String(item.batch_id));
              }} onClick={() => addOrder(item)}>
              <strong>{code(item.batch_id)}</strong>
              <span>{item.quantity} 件</span>
            </button>)}
            {queueLoaded && !available.length && <p className="planning-empty">暂无待排订单</p>}
          </div>
        </aside>
        <div className="planning-section planning-drop-zone"
          onDragOver={(event) => {
            if (!busy && event.dataTransfer.types.includes(orderType)) event.preventDefault();
          }}
          onDrop={(event) => {
            event.preventDefault();
            if (busy) return;
            const id = Number(event.dataTransfer.getData(orderType));
            const item = available.find((row) => row.batch_id === id);
            const cell = document.elementsFromPoint(event.clientX, event.clientY).find((element) => element.dataset.scheduleDate);
            if (item && cell) addOrder(item, cell.dataset.scheduleDate, Number(cell.closest('[data-draft-id]')?.dataset.draftId));
          }}>
          <div className="planning-stage-heading">
            <h2>排产日程</h2>
            <span>{locked.length} 条已锁定 · {cannotFit
              ? <Tag color="orangered">产线日期重叠</Tag>
              : entries.length + ' 张待保存'}</span>
          </div>
          {dates.length > 0 &&
            <ScheduleTimeline dates={dates} entries={[...locked, ...drafts]} code={code}
              onMove={busy ? undefined : move} onChangeDays={(id, value) => {
                setSaved(null);
                setEntries((rows) => rows.map((row) => row.batch_id === id ? { ...row, days: value } : row));
              }} onRemove={(id) => {
                setSaved(null); setEntries((rows) => rows.filter((row) => row.batch_id !== id));
              }} />}
          {available.length > 0 && !entries.length && <p className="planning-drop-empty">点击待排订单，或拖至排产日期</p>}
        </div>
      </div>
    </form>
  </>}
  </section>;
}
