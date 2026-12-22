import { useState } from 'react';
import { Tag } from '@arco-design/web-react';
import { api, json, useRecords } from '../api.js';
import { ActionButton, Messages, SectionHeader } from '../ui.jsx';
import { ScheduleTimeline } from './ScheduleTimeline.jsx';
import './planning.css';

const dateInput = (value) => new Date(new Date(value).getTime() + 8 * 3600000).toISOString().slice(0, 16);
const defaultStart = () => dateInput(new Date()).slice(0, 10) + 'T08:00';
const orderType = 'application/x-nest-order';
const minute = 60000;
const shift = 480;

export function placeSchedule(startTime, lineId, minutes, plans) {
  const requested = Date.parse(startTime);
  if (!Number.isFinite(requested)) return { locked: [], start: null, axis: null, availableMinutes: 0 };
  const midnight = Date.parse(dateInput(requested).slice(0, 10) + 'T00:00:00+08:00');
  const shiftEnd = requested + shift * minute;
  const linePlans = plans.filter((plan) => plan.state === 'released' && plan.line_id === lineId)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  // 后端一张计划必须连续排产，按可容纳整批待排订单的第一个空档计算开始时间。
  let start = requested;
  for (const plan of linePlans) {
    const from = Date.parse(plan.start);
    const to = Date.parse(plan.finish);
    if (to <= start) continue;
    if (from >= start + Math.max(minutes, 1) * minute) break;
    start = to;
  }
  const locked = linePlans.flatMap((plan) => plan.work_orders.map((work) => ({
    ...work, locked: true, key: plan.id + '/' + work.batch_id,
  }))).filter((work) =>
    Date.parse(work.finish) > midnight && Date.parse(work.start) < Math.max(midnight + 24 * 60 * minute, shiftEnd),
  );
  const axis = Math.min(requested, ...locked.map((work) => Date.parse(work.start)));
  return { locked, start, axis, availableMinutes: Math.max(0, Math.floor((shiftEnd - start) / minute)),
    shiftEnd, requested };
}

export function Planning({ active }) {
  const [orders, orderError] = useRecords('/orders', active);
  const [lines, lineError] = useRecords('/production/lines', active);
  const [entries, setEntries] = useState([]);
  const [lineId, setLineId] = useState('');
  const [start, setStart] = useState(defaultStart);
  const [saved, setSaved] = useState(null);
  const [recentPlans, setRecentPlans] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ordersToSchedule, queueError, refreshQueue, queueLoaded] = useRecords('/schedules/available-orders', active);
  const [plans, planError, refreshPlans, plansLoaded] = useRecords('/schedules', active);
  const code = (id) => orders.find((item) => item.batch_id === id)?.order_code ?? '#' + id;
  const available = ordersToSchedule.filter((item) => !entries.some((entry) => entry.batch_id === item.batch_id));
  const minutes = entries.reduce((sum, entry) => sum + entry.minutes, 0);
  const startTime = start ? start + ':00+08:00' : null;
  const chosenLine = Number(lineId || lines[0]?.id);
  const displayedPlans = [...plans, ...recentPlans.filter((item) => !plans.some((plan) => plan.id === item.id))];
  const placement = placeSchedule(startTime, chosenLine, minutes, displayedPlans);
  const scheduledEntries = [...placement.locked, ...entries];
  const cannotFit = minutes > placement.availableMinutes;

  function addOrder(item, position) {
    setSaved(null);
    setEntries((rows) => {
      if (rows.some((row) => row.batch_id === item.batch_id)) return rows;
      const next = [...rows];
      next.splice(position ?? next.length, 0, { batch_id: item.batch_id, minutes: 30 });
      return next;
    });
  }

  function move(from, to) {
    setSaved(null);
    setEntries((rows) => {
      const next = [...rows];
      next.splice(to, 0, ...next.splice(from, 1));
      return next;
    });
  }

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api('/schedules/timeline', json('POST', {
        line_id: chosenLine, start: new Date(placement.start).toISOString(),
        shift_minutes: placement.availableMinutes, batches: entries,
      }));
      setSaved(result);
      setRecentPlans((current) => [...current, result]);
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
    <SectionHeader title="订单排产" />
    <Messages error={error || orderError || lineError || queueError || planError}
      message={saved ? '计划 #' + saved.id + ' 已生效' : ''} />
    <form onSubmit={save}>
      <div className="planning-controls">
        <label>产线<select required disabled={busy} value={lineId || lines[0]?.id || ''} onChange={(event) => {
          setLineId(event.target.value); setSaved(null);
        }}>
          {!lines.length && <option value="">请先配置产线</option>}
          {lines.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>开始时间<input type="datetime-local" required value={start} onChange={(event) => {
          setStart(event.target.value); setSaved(null);
        }} /></label>
        <div className="planning-save">
          <ActionButton loading={busy} disabled={!entries.length || !chosenLine || !plansLoaded || Boolean(planError) || cannotFit}>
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
            {queueLoaded && !available.length && <p className="planning-empty">暂无可排订单。</p>}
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
            const row = event.target.closest('[data-timeline-index]');
            if (item) addOrder(item, row ? Number(row.dataset.timelineIndex) : undefined);
          }}>
          <div className="planning-stage-heading">
            <h2>生产时间线</h2>
            <span>{placement.locked.length} 条已锁定 · {cannotFit
              ? <Tag color="orangered">班次内连续空档不足</Tag>
              : minutes + ' 分钟待保存'}</span>
          </div>
          {scheduledEntries.length > 0 && placement.axis != null &&
            <ScheduleTimeline entries={scheduledEntries} start={placement.axis}
              draftOffset={(placement.start - placement.axis) / minute}
              shiftMinutes={(placement.shiftEnd - placement.axis) / minute} code={code}
              onMove={busy ? undefined : move} onChangeMinutes={(index, value) => {
                setSaved(null);
                setEntries((rows) => rows.map((row, i) => i === index ? { ...row, minutes: value } : row));
              }} onRemove={(index) => {
                setSaved(null); setEntries((rows) => rows.filter((_, i) => i !== index));
              }} />}
          {!entries.length && <p className="planning-drop-empty">把上方订单拖到这里，或直接点击订单</p>}
        </div>
      </div>
    </form>
  </section>;
}
