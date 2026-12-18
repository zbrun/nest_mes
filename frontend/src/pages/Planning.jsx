import { useState } from 'react';
import { api, json, useRecords } from '../api.js';
import { ActionButton, DataTable, Messages, SectionHeader } from '../ui.jsx';

const states = { draft: '待审核', released: '已发布', superseded: '已替代' };
const displayTime = (value) => new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
const dateInput = (value) => value ? new Date(new Date(value).getTime() + 8 * 3600000).toISOString().slice(0, 16) : '';
const cubicMeters = (value) => (value / 1e9).toFixed(4);

function BatchBom({ batch, onSave, busy }) {
  const [parts, setParts] = useState(batch.lines.map((line, index) => ({
    ...line, part_no: 'P' + (index + 1), quantity_per_set: line.quantity,
  })));
  const fields = [
    ['part_no', '零件编号'], ['material', '材质'], ['length_mm', '长 mm'],
    ['width_mm', '宽 mm'], ['height_mm', '高 mm'], ['quantity_per_set', '单套用量'],
  ];
  return <details className="stored" open><summary>建立 BOM 版本</summary>
    <form onSubmit={(event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      onSave({ version: form.get('version'), sets: Number(form.get('sets')), components: parts });
    }}>
      <div className="grid-form">
        <label>版本<input name="version" required maxLength={100} /></label>
        <label>套数<input name="sets" type="number" defaultValue="1" required min="1" max="100000" /></label>
        <div className="actions">
          <ActionButton type="button" className="button secondary" onClick={() => setParts((rows) => [
            ...rows, { ...batch.lines[0], part_no: '', quantity_per_set: 1 },
          ])}>新增组件</ActionButton>
          <ActionButton className="button" disabled={busy || !parts.length}>保存 BOM</ActionButton>
        </div>
      </div>
      <DataTable headers={['行', '订单号', ...fields.map(([, title]) => title), '操作']} rows={parts.map((part, index) => [
        index + 1, <select aria-label={'关联订单 ' + (index + 1)} value={part.order_no}
          onChange={(event) => setParts((rows) => rows.map((row, i) => i === index ? { ...row, order_no: event.target.value } : row))}>
          {[...new Set(batch.lines.map((line) => line.order_no))].map((order) => <option key={order}>{order}</option>)}
        </select>, ...fields.map(([field, title]) => {
          const numeric = typeof part[field] === 'number';
          return <input key={field} aria-label={title + ' ' + (index + 1)} value={part[field]}
            type={numeric ? 'number' : 'text'} min={numeric ? 1 : undefined} max={numeric ? 100000 : undefined} required
            onChange={(event) => {
              const value = numeric ? Number(event.target.value) : event.target.value;
              setParts((rows) => rows.map((row, i) => i === index ? { ...row, [field]: value } : row));
            }} />;
        }), <ActionButton type="button" className="button secondary"
          onClick={() => setParts(parts.filter((_, i) => i !== index))}>移除</ActionButton>,
      ])} />
    </form>
  </details>;
}

const planningTitles = {
  bom: '订单 BOM',
  'materials-check': '备料核查',
  schedule: '批次排产',
  'schedule-revision': '调整生产计划',
};

export function Planning({ page }) {
  const active = Boolean(planningTitles[page]);
  const isBom = page === 'bom';
  const isCheck = page === 'materials-check';
  const isSchedule = page === 'schedule';
  const isRevision = page === 'schedule-revision';
  const [batches, batchError] = useRecords('/orders/batches', active);
  const [lines, lineError] = useRecords('/production/lines', active);
  const [plans, planError, refreshPlans] = useRecords('/schedules', active);
  const [batchId, setBatchId] = useState('');
  const [batchBomIds, setBatchBomIds] = useState({});
  const [entries, setEntries] = useState([]);
  const [revisionEntries, setRevisionEntries] = useState([]);
  const [inspection, setInspection] = useState(null);
  const [revising, setRevising] = useState(null);
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const batch = batches.find(({ id }) => id === Number(batchId)) ?? batches[0];
  const [boms, bomError, refreshBoms] = useRecords('/batches/' + batch?.id + '/bom', active && Boolean(batch));
  const bomId = batchBomIds[batch?.id] ?? '';
  const plan = plans.find(({ id }) => id === Number(selected)) ?? plans[0];
  const editingRevision = isRevision && Boolean(revising);
  const currentEntries = editingRevision ? revisionEntries : entries;
  const setCurrentEntries = editingRevision ? setRevisionEntries : setEntries;

  async function perform(operation) {
    setBusy(true);
    setError('');
    setNotice('');
    try { await operation(); }
    catch (issue) { setError(issue.message); }
    finally { setBusy(false); }
  }

  function submitPlan(event, rows, revision) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    perform(async () => {
      // 班次和交期输入统一按工厂所在的上海时区提交。
      const payload = {
        line_id: Number(form.get('line_id')), start: form.get('start') + ':00+08:00',
        shift_minutes: Number(form.get('shift_minutes')),
        batches: rows.map((entry) => ({ ...entry, due: entry.due ? entry.due + ':00+08:00' : null })),
      };
      if (revision) payload.reason = form.get('reason');
      const saved = await api(revision ? '/schedules/' + revision.id + '/revise' : '/schedules', json('POST', payload));
      setSelected(saved.id);
      if (revision) {
        setRevising(null);
        setRevisionEntries([]);
      } else {
        setEntries([]);
      }
      setNotice('计划 #' + saved.id + ' 已保存');
      refreshPlans();
    });
  }

  return <section className="report-section">
    <SectionHeader title={planningTitles[page]} />
    <Messages error={error || batchError || lineError || planError || bomError} message={notice} />
    {(isBom || isCheck || isSchedule || editingRevision) && (batch ? <>
      <div className="grid-form">
        <label>订单批次<select value={batch.id} onChange={(event) => { setBatchId(event.target.value); setInspection(null); }}>
          {batches.map(({ id }) => <option key={id} value={id}>#{id}</option>)}
        </select></label>
        <label>BOM 版本<select value={bomId} onChange={(event) => {
          setBatchBomIds({ ...batchBomIds, [batch.id]: event.target.value });
          setInspection(null);
        }}>
          <option value="">原始订单需求</option>
          {boms.filter((bom) => bom.batch_id === batch.id).map((bom) => <option key={bom.id} value={bom.id}>{bom.version}</option>)}
        </select></label>
        <div className="actions">
          {isCheck && <ActionButton className="button secondary" disabled={busy} onClick={() => perform(async () => {
            setInspection(await api('/batches/' + batch.id + '/materials' + (bomId ? '?bom_id=' + bomId : '')));
          })}>核查备料</ActionButton>}
          {(isSchedule || editingRevision) && <ActionButton className="button"
            disabled={currentEntries.some((entry) => entry.batch_id === batch.id)}
            onClick={() => setCurrentEntries([...currentEntries, { batch_id: batch.id, bom_id: Number(bomId) || null,
              minutes: 30, priority: 0, due: '' }])}>加入计划</ActionButton>}
        </div>
      </div>
    </> : <p>请先导入订单。</p>)}
    {batch && <div hidden={!isBom}>
      {bomId && <DataTable headers={['零件编号', '订单号', '材质', '单套用量', '总需求']}
        rows={(boms.find((item) => item.batch_id === batch.id && String(item.id) === String(bomId))?.lines ?? [])
          .map((line) => [line.part_no, line.order_no, line.material, line.quantity_per_set, line.quantity])} />}
      <BatchBom key={batch.id} batch={batch} busy={busy} onSave={(data) => perform(async () => {
        const saved = await api('/batches/' + batch.id + '/bom', json('POST', data));
        setBatchBomIds({ ...batchBomIds, [batch.id]: saved.id });
        setInspection(null);
        refreshBoms();
      })} />
    </div>}
    {isCheck && inspection && <DataTable headers={['材质', '净需求 m³', '库存 m³', '可用泡体', '核查结果']}
      rows={inspection.map((row) => [row.material, cubicMeters(row.demand_mm3), cubicMeters(row.available_mm3),
        row.stock_codes.join('、') || '—', row.reasons.join('；') || '尺寸与体积初筛通过'])} />}

    <div hidden={!isSchedule}>
      <ScheduleForm lines={lines} entries={entries} setEntries={setEntries} busy={busy} onSubmit={submitPlan} />
    </div>
    {revising && <div hidden={!isRevision}>
      <h2 className="stored">调整计划 #{revising.id}</h2>
      <ScheduleForm key={revising.id} lines={lines} entries={revisionEntries} setEntries={setRevisionEntries}
        busy={busy} onSubmit={submitPlan} revision={revising}
        onCancel={() => { setRevising(null); setRevisionEntries([]); }} />
    </div>}

    {(isSchedule || isRevision) && <div className="stored">
    <h2>{isRevision ? '选择要调整的计划' : '生产计划'}</h2>
    {plan ? <>
      <div className="grid-form">
        <label>计划版本<select value={plan.id} onChange={(event) => setSelected(event.target.value)}>
          {plans.map((item) => <option key={item.id} value={item.id}>#{item.id} · {item.line_name} · {states[item.state]}</option>)}
        </select></label>
        <div>计划节拍 {plan.takt_seconds?.toFixed(1) ?? '—'} 秒/件</div>
        {isRevision && plan.state !== 'superseded' && <div className="actions">
          <ActionButton className="button secondary" disabled={revising?.id === plan.id} onClick={() => {
            // 调整版本有独立工作列表，切回批次排产时继续保留新建计划的明细。
            setRevising(plan);
            setRevisionEntries(plan.work_orders.map(({ batch_id, bom_id, minutes, priority, due }) => ({
              batch_id, bom_id, minutes, priority, due: dateInput(due),
            })));
          }}>调整计划</ActionButton>
        </div>}
      </div>
      <DataTable headers={['批次', '工单', '预计开始', '预计完成', '需求数量', '提醒']}
        rows={plan.work_orders.map((row) => ['#' + row.batch_id, row.number ?? '—',
          displayTime(row.start), displayTime(row.finish), row.lines.reduce((sum, line) => sum + line.quantity, 0),
          row.issues.join('；') || '—',
        ])} />
      {plan.material_check?.filter((row) => row.reasons.length).map((row) =>
        <p className="notice" key={row.material}>{row.material} · {row.reasons.join('；')}</p>)}
      {plan.state === 'draft' && <form className="grid-form" key={plan.id} onSubmit={(event) => {
        event.preventDefault();
        const approver = new FormData(event.currentTarget).get('approver');
        perform(async () => {
          await api('/schedules/' + plan.id + '/release', json('POST', { approver }));
          setNotice('计划已发布，可在排料页选择工单');
          refreshPlans();
        });
      }}>
        <label>审批人<input name="approver" required maxLength={100} /></label>
        <div className="actions"><ActionButton className="button" disabled={busy}>发布工单</ActionButton></div>
      </form>}
    </> : <p>暂无生产计划。</p>}
    </div>}
  </section>;
}

function ScheduleForm({ lines, entries, setEntries, busy, onSubmit, revision, onCancel }) {
  function updateEntry(index, field, value) {
    setEntries((rows) => rows.map((row, i) => i === index ? { ...row, [field]: value } : row));
  }

  return <form onSubmit={(event) => onSubmit(event, entries, revision)}>
      <div className="grid-form">
        <label>产线<select name="line_id" required defaultValue={revision?.line_id ?? ''}>
          <option value="">请选择产线</option>
          {lines.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>班次开始<input name="start" type="datetime-local" required defaultValue={dateInput(revision?.start)} /></label>
        <label>净可用分钟<input name="shift_minutes" type="number" required min="1" max="1440"
          defaultValue={revision?.shift_minutes ?? 480} /></label>
        {revision && <label>调整原因<input name="reason" required maxLength={100} /></label>}
        <div className="actions">
          <ActionButton className="button" disabled={busy || !entries.length || !lines.length}>生成待审计划</ActionButton>
          {revision && <ActionButton type="button" className="button secondary" onClick={onCancel}>取消调整</ActionButton>}
        </div>
      </div>
      {!lines.length && <p>请先在生产页面配置产线。</p>}
      {entries.length > 0 && <DataTable headers={['批次', 'BOM', '预计分钟', '优先级', '交期', '操作']}
        rows={entries.map((entry, index) => ['#' + entry.batch_id, entry.bom_id ?? '原始订单',
          <input aria-label="预计分钟" type="number" min="1" max="1440" required value={entry.minutes}
            onChange={(event) => updateEntry(index, 'minutes', Number(event.target.value))} />,
          <input aria-label="优先级" type="number" min="0" max="100" required value={entry.priority}
            onChange={(event) => updateEntry(index, 'priority', Number(event.target.value))} />,
          <input aria-label="交期" type="datetime-local" value={entry.due}
            onChange={(event) => updateEntry(index, 'due', event.target.value)} />,
          <ActionButton type="button" className="button secondary"
            onClick={() => setEntries(entries.filter((_, row) => row !== index))}>移除</ActionButton>,
        ])} />}
  </form>;
}
