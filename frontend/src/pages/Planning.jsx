import { useEffect, useRef, useState } from 'react';
import { Button, Input, Modal, Tag } from '@arco-design/web-react';
import { IconLeft, IconRight, IconSearch } from '@arco-design/web-react/icon';
import { api, json, useProductionLines } from '../api.js';
import { DataTable, Messages, SectionHeader } from '../ui.jsx';
import { DemandDetails } from '../components/ProductionCycle.jsx';
import { ScheduleTimeline } from './ScheduleTimeline.jsx';
import { dayPayload, localDay, overlaps, place, prepareGroup, shift } from './scheduling.js';
import { OpenPlanningView, statusNames } from './OpenPlanningView.jsx';
import './planning.css';

export function Planning({ active, go, handoff }) {
  const [lines, lineError] = useProductionLines(active);
  const [lineId, setLineId] = useState('');
  const [settings, setSettings] = useState({});
  const [start, setStart] = useState(() => localDay(Date.now()));
  const [weeks, setWeeks] = useState(8);
  const [focus, setFocus] = useState(start);
  const [filter, setFilter] = useState('全部');
  const [search, setSearch] = useState('');
  const [detail, setDetail] = useState(null);
  const [board, setBoard] = useState(null);
  const [drafts, setDrafts] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const [message, setMessage] = useState('');
  const handled = useRef(null);
  const days = settings.days ?? board?.days ?? '3';
  const anchor = settings.anchor ?? board?.anchor ?? '';
  const valid = Number.isInteger(+days) && +days >= 1 && +days <= 365;
  const query = new URLSearchParams(settings).toString();
  const chosenLine = lines.find((line) => String(line.id) === lineId)?.id ?? lines[0]?.id;
  const ready = valid && board?.query === query && board.version === version;
  const canPlan = ready && !!chosenLine && !!start && !busy;

  useEffect(() => {
    if (!active || !valid) { setBoard(null); setMessage(''); return; }
    const controller = new AbortController();
    setBoard(null);
    api('/schedules/board?' + query, { signal: controller.signal }).then((data) => {
      if (controller.signal.aborted) return;
      const groups = data.groups.map(prepareGroup);
      setBoard({ groups, days: data.days, anchor: data.anchor, query, version });
      // 跨页面保留草稿，只有来源需求仍一致时才允许继续保存。
      setDrafts((rows) => rows.filter((row) => groups.some((group) =>
        group.key === row.key && group.days === row.days && !group.schedule && !group.errors.length &&
        JSON.stringify(group.parts) === JSON.stringify(row.parts))));
    }).catch((issue) => {
      if (!controller.signal.aborted) setError(issue.message);
    });
    return () => controller.abort();
  }, [active, valid, query, version]);

  const groups = board?.groups || [];
  const locked = groups.filter((g) => g.schedule && g.schedule.line_id === chosenLine);
  const occupied = [...locked, ...drafts];
  const draftKeys = new Set(drafts.map((g) => g.key));
  const pending = groups.filter((g) => !g.schedule && !draftKeys.has(g.key))
    .sort((a, b) => (a.ships[0] || '9999').localeCompare(b.ships[0] || '9999'));
  const editing = drafts.map((row) => ({
    ...row, conflict: occupied.some((other) => row !== other && overlaps(row, other)),
  }));
  const conflict = editing.some((row) => row.conflict);
  const matches = (row) => row.search.includes(search.trim().toLowerCase());
  const toPlace = pending.filter((row) => matches(row) && !row.errors.length);
  const rows = [...editing, ...locked, ...pending].filter((row) =>
    matches(row) && (filter === '全部' || filter === (row.schedule ? '已排产' : row.date ? '待保存' : '待排产')))
    .sort((a, b) => (a.date || a.ships[0] || '9999').localeCompare(b.date || b.ships[0] || '9999'));
  const monday = shift(focus, -((new Date(focus).getUTCDay() + 6) % 7) - (weeks >= 4 ? 7 : 0));
  const dates = Array.from({ length: weeks * 7 }, (_, i) => shift(monday, i));

  function add(items, date) {
    if (!canPlan || !items.length) return;
    const placed = date ? [{ ...items[0], date }] : place(items, start, occupied);
    setMessage('');
    setDrafts([...drafts, ...placed]);
    setLineId(String(chosenLine));
    setError('');
    if (filter === '待排产') setFilter('全部');
    setFocus(placed[0].date);
  }

  useEffect(() => {
    if (!active || handoff?.page !== 'schedule' || handled.current === handoff || !canPlan) return;
    const match = groups.find((g) => handoff.batchId ? g.batch_id === handoff.batchId :
      g.orders.some((order) => order.id === handoff.orderId));
    if (!match) {
      if (!handoff.orderId && !handoff.batchId) {
        setFilter('全部');
        setSearch('');
        handled.current = handoff;
      }
      return;
    }
    handled.current = handoff;
    setSearch('');
    setFilter('全部');
    const draft = drafts.find((row) => row.key === match.key);
    if (match.schedule || draft) {
      if (match.schedule && !drafts.length) setLineId(String(match.schedule.line_id));
      setFocus((draft || match).date);
      if (match.schedule) setSearch(match.code);
    } else if (match.errors.length) setDetail(match);
    else setSearch(handoff.orderId ? match.orders.find((o) => o.id === handoff.orderId).number : match.code);
  }, [active, handoff, canPlan, board]);

  function change(row, patch) {
    setError('');
    setDrafts((current) => current.map((item) => item.key === row.key ? { ...item, ...patch } : item));
    if (patch.date) setFocus(patch.date);
  }

  async function completeWork(row) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await api('/schedules/batches/' + row.batch_id + '/work-orders', { method: 'POST' });
      setMessage(row.code + ' · 已补建 ' + result.created.length + ' 张工单');
      setVersion((n) => n + 1);
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!canPlan || !drafts.length || conflict) return;
    setBusy(true);
    setError('');
    try {
      const plans = await api('/schedules/timeline/days', json('POST', drafts.map((row) => dayPayload(row, chosenLine))));
      setDrafts([]);
      setFilter('全部');
      setSearch('');
      setMessage('已排产 ' + plans.length + ' 批');
      setFocus(localDay(Math.min(...plans.map((plan) => Date.parse(plan.start)))));
      setSettings({ days, ...(anchor && { anchor }) });
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
      setVersion((n) => n + 1);
    }
  }

  const frozen = busy || drafts.length > 0;
  const article = detail && (editing.find((row) => row.key === detail.key) || detail);
  return <section className="report-section">
    <SectionHeader title="订单排产">
      <div className="actions">
        {drafts.length > 0 && <Button disabled={busy} onClick={() => {
          setDrafts([]); setFilter('全部'); setError('');
        }}>清空草稿</Button>}
        <Button disabled={!canPlan || !toPlace.length || !['全部', '待排产'].includes(filter)}
          onClick={() => add(toPlace)}>一键排程</Button>
        <Button type="primary" loading={busy} disabled={!canPlan || !drafts.length || conflict}
          onClick={save}>保存排产{drafts.length > 0 && '（' + drafts.length + '）'}</Button>
      </div>
    </SectionHeader>
    <div className="planning-controls">
      <label>产线<select disabled={frozen} value={chosenLine || ''} onChange={(e) => setLineId(e.target.value)}>
        {!lines.length && <option value="">暂无产线</option>}
        {lines.map((line) => <option key={line.id} value={line.id}>{line.name}</option>)}
      </select></label>
      {!lines.length && <Button onClick={() => go('lines')}>配置产线</Button>}
      <label>生产节拍（天）<input type="number" min="1" max="365" value={days} disabled={frozen}
        onChange={(e) => { setSettings({ days: e.target.value, ...(anchor && { anchor }) }); setError(''); }} /></label>
      <label>发货分组起点<input type="date" disabled={frozen} value={anchor}
        onChange={(e) => { setSettings({ days, ...(e.target.value && { anchor: e.target.value }) }); setError(''); }} /></label>
      <label>排产起始日<input type="date" value={start} disabled={busy}
        onChange={(e) => {
          const date = e.target.value;
          if (!date) return;
          setStart(date);
          setFocus(date);
          if (drafts.length) setDrafts(place(drafts, date, locked));
        }} /></label>
      <div className="mes-toolbar-group">
        <Button size="small" aria-label="上一周" icon={<IconLeft />} onClick={() => setFocus(shift(focus, -7))} />
        <Button size="small" onClick={() => setFocus(localDay(Date.now()))}>今天</Button>
        <Button size="small" aria-label="下一周" icon={<IconRight />} onClick={() => setFocus(shift(focus, 7))} />
        <select aria-label="显示周期" value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>
          {[1, 2, 4, 8, 12, 16].map((n) => <option key={n} value={n}>{n} 周</option>)}
        </select>
      </div>
    </div>
    <Messages message={message} error={!valid ? '节拍范围为 1–365 天' : error || lineError || (conflict && '产线日期重叠')} />
    <div className="mes-card">
      <div className="mes-toolbar">
        <div className="mes-toolbar-group">
          {Object.entries({ 全部: occupied.length + pending.length, 待排产: pending.length,
            待保存: drafts.length, 已排产: locked.length }).map(([label, n]) =>
            <Button key={label} size="small" type={label === filter ? 'primary' : 'secondary'}
              onClick={() => setFilter(label)}>{label} {n}</Button>)}
        </div>
        <div className="mes-toolbar-group">
          <Input size="small" allowClear prefix={<IconSearch />} style={{ width: 236 }} value={search}
            placeholder="单号、客户、零件或技师" onChange={setSearch} />
        </div>
      </div>
      <OpenPlanningView rows={rows} dates={dates} focusDate={focus} go={go}>
      <ScheduleTimeline onComplete={completeWork} rows={rows} dates={dates} disabled={!canPlan} onAdd={add} onChange={change}
        onDetail={setDetail} onLocate={setFocus} onRemove={(row) => {
          setDrafts(drafts.filter((item) => item.key !== row.key)); setError('');
        }} onNest={(row) => go('nesting', { batchId: row.batch_id, workId: row.schedule.work_id, lineId: chosenLine })} />
      {ready && !rows.length && <p className="production-empty">暂无匹配批次</p>}
      </OpenPlanningView>
    </div>
    {article && <Modal title={article.title + ' · ' + article.quantity + ' 件'} visible footer={null}
      style={{ width: 740, maxWidth: '94vw' }} onCancel={() => setDetail(null)}>
      <Messages error={article.errors.join('、')} />
      {!article.date && <Tag color="arcoblue">工期 {article.days} 天</Tag>}
      {article.date && !article.schedule && <div className="planning-controls">
        <label>开工日期<input type="date" value={article.date}
          onChange={(e) => e.target.value && change(article, { date: e.target.value })} /></label>
        <label>完工日期<input type="date" value={shift(article.date, article.days - 1)} readOnly /></label>
        <Tag color="arcoblue">工期 {article.days} 天</Tag>
        {article.conflict && <Tag color="red">日期重叠</Tag>}
      </div>}
      {article.schedule && <div className="mes-toolbar-group">
        <Tag color="green">已排产</Tag>{article.date} 至 {shift(article.date, article.days - 1)} · {article.days} 天
      </div>}
      <DemandDetails group={article}>
        {!!article.work_orders?.length && <DataTable headers={['生产工单', '产品', '数量', '技师', '状态']}
          rows={article.work_orders.map((wo) => [
            <Button type="text" size="mini" onClick={() => { setDetail(null); go('workorders', { workOrderId: wo.id }); }}>{wo.number}</Button>,
            wo.product_code, wo.quantity, wo.technician || '—', statusNames[wo.status],
          ])} />}
      </DemandDetails>
    </Modal>}
  </section>;
}
