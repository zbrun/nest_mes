import { useEffect, useRef, useState } from 'react';
import { ActionButton, DataTable, SectionHeader } from '../ui.jsx';
import { api, json, useRecords } from '../api.js';

const stationKinds = { GHH: 'GHH 片切', GHL: 'GHL 立切', manual: '人工工位' };
const statusLabels = { pending: '待执行', running: '执行中', completed: '已完成', failed: '异常' };
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium',
});

function localTime(value) {
  return dateFormat.format(new Date(value.replace(' ', 'T') + 'Z'));
}

function blankStation(kind = 'manual') {
  return { code: '', name: '', kind, enabled: true, reverse_feed: false, return_material: false };
}

function LineEditor({ draft, busy, onChange, onSave, onCancel }) {
  function updateStation(index, change) {
    onChange({ ...draft, stations: draft.stations.map((station, i) => i === index ? { ...station, ...change } : station) });
  }

  return <form className="production-editor" onSubmit={onSave}>
    <div className="grid-form">
      <label>产线编号<input required maxLength={100} value={draft.code}
        onChange={(event) => onChange({ ...draft, code: event.target.value })} /></label>
      <label>产线名称<input required maxLength={100} value={draft.name}
        onChange={(event) => onChange({ ...draft, name: event.target.value })} /></label>
    </div>
    {draft.stations.map((station, index) => <fieldset key={index} className="grid-form">
      <legend>工位 {index + 1}</legend>
      <label>工位编号<input required maxLength={100} value={station.code}
        onChange={(event) => updateStation(index, { code: event.target.value })} /></label>
      <label>工位名称<input required maxLength={100} value={station.name}
        onChange={(event) => updateStation(index, { name: event.target.value })} /></label>
      <label>工位类型<select value={station.kind} onChange={(event) => {
        const kind = event.target.value;
        updateStation(index, kind === 'manual' ? { kind, reverse_feed: false, return_material: false } : { kind });
      }}>{Object.entries(stationKinds).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select></label>
      <label className="check"><input type="checkbox" checked={station.enabled}
        onChange={(event) => updateStation(index, { enabled: event.target.checked })} />启用</label>
      {station.kind !== 'manual' && <>
        <label className="check"><input type="checkbox" checked={station.reverse_feed}
          onChange={(event) => updateStation(index, { reverse_feed: event.target.checked })} />支持反向上料</label>
        <label className="check"><input type="checkbox" checked={station.return_material}
          onChange={(event) => updateStation(index, { return_material: event.target.checked })} />支持退料</label>
      </>}
      <ActionButton type="button" className="button secondary" disabled={busy || draft.stations.length === 1}
        onClick={() => onChange({ ...draft, stations: draft.stations.filter((_, i) => i !== index) })}>移除工位</ActionButton>
    </fieldset>)}
    <div className="actions">
      <ActionButton type="button" className="button secondary" disabled={busy || draft.stations.length >= 30}
        onClick={() => onChange({ ...draft, stations: [...draft.stations, blankStation()] })}>添加工位</ActionButton>
      <ActionButton className="button" disabled={busy}>{busy ? '保存中…' : '保存产线'}</ActionButton>
      <ActionButton type="button" className="button secondary" disabled={busy} onClick={onCancel}>取消</ActionButton>
    </div>
  </form>;
}

function LineConfiguration({ lines, refresh }) {
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  function edit(line) {
    setError('');
    setMessage('');
    setDraft(line);
  }

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(draft.id ? '/production/lines/' + draft.id : '/production/lines', json(draft.id ? 'PUT' : 'POST', draft));
      setDraft(null);
      setMessage('产线配置已保存');
      refresh();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  return <div className="production-section">
    <div className="foam-toolbar">
      <h2>产线配置</h2>
      <ActionButton type="button" className="button" disabled={busy} onClick={() => edit({
        code: '', name: '', stations: [blankStation('GHH'), blankStation('GHL'), blankStation()],
      })}>新增产线</ActionButton>
    </div>
    {error && <p className="notice" role="alert">{error}</p>}
    {message && <p className="success" role="status">{message}</p>}
    {draft && <LineEditor draft={draft} busy={busy} onChange={setDraft} onSave={save} onCancel={() => edit(null)} />}
    {!lines.length && !draft && <p className="production-empty">暂无产线，请先新增产线并配置工位。</p>}
    {lines.map((line) => <article key={line.id} className="production-line">
      <div className="foam-toolbar">
        <h3>{line.code} · {line.name}</h3>
        <ActionButton type="button" className="button secondary" disabled={busy} onClick={() => edit(line)}>编辑产线</ActionButton>
      </div>
      <DataTable headers={['工位编号', '工位名称', '类型', '反向上料', '退料', '状态']}
        rows={line.stations.map(({ code, name, kind, reverse_feed, return_material, enabled }) => [
          code, name, stationKinds[kind], kind === 'manual' ? '—' : reverse_feed ? '支持' : '关闭',
          kind === 'manual' ? '—' : return_material ? '支持' : '关闭', enabled ? '启用' : '停用',
        ])} />
    </article>)}
  </div>;
}

function actionKind(operation) {
  if (operation === '片切') return 'GHH';
  if (operation.startsWith('立切')) return 'GHL';
  return 'manual';
}

function RunForm({ lines, plans, onCreated }) {
  const [lineId, setLineId] = useState('');
  const [planId, setPlanId] = useState('');
  const [workpiece, setWorkpiece] = useState(null);
  const [assignments, setAssignments] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loadedPlan, setLoadedPlan] = useState(null);
  const line = lines.find((item) => String(item.id) === lineId);
  const plan = String(loadedPlan?.id) === planId ? loadedPlan : null;
  const requiredKinds = plan ? [...new Set(plan.steps.map(({ operation }) => actionKind(operation)))] : [];
  const stationsFor = (kind) => line?.stations.filter((station) => station.enabled && station.kind === kind) ?? [];
  const stationFor = (kind) => {
    const options = stationsFor(kind);
    return options.find(({ code }) => code === assignments[kind])?.code ?? (options.length === 1 ? options[0].code : '');
  };
  const number = workpiece ?? (plan ? `N-${plan.job_id}-${plan.foam_index + 1}` : '');

  useEffect(() => {
    if (!planId) return;
    const controller = new AbortController();
    api('/routing/plans/' + planId, { signal: controller.signal }).then(setLoadedPlan).catch((issue) => {
      if (!controller.signal.aborted) setError(issue.message);
    });
    return () => controller.abort();
  }, [planId]);

  async function generate(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const selected = Object.fromEntries(requiredKinds.map((kind) => [kind, stationFor(kind)]));
      const result = await api('/production/runs', json('POST', {
        line_id: Number(lineId), plan_id: Number(planId), workpiece: number, assignments: selected,
      }));
      onCreated(lineId, result);
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  return <>
    {error && <p className="notice" role="alert">{error}</p>}
    <form className="grid-form" onSubmit={generate}>
      <label>产线<select required value={lineId} disabled={busy} onChange={(event) => {
        setLineId(event.target.value);
        setAssignments({});
      }}>
        <option value="">{lines.length ? '选择产线' : '请先配置产线'}</option>
        {lines.map((item) => <option value={item.id} key={item.id}>{item.code} · {item.name}</option>)}
      </select></label>
      <label>已保存工序<select required value={planId} disabled={busy} onChange={(event) => {
        setPlanId(event.target.value);
        setWorkpiece(null);
        setError('');
      }}>
        <option value="">{plans.length ? '选择工序' : '请先在工序页面保存工序'}</option>
        {plans.map((item) => <option value={item.id} key={item.id}>#{item.id} · {item.stock_code} · {item.material}</option>)}
      </select></label>
      <label>工件编号<input required maxLength={100} value={number} disabled={busy || !plan}
        onChange={(event) => setWorkpiece(event.target.value)} /></label>
      {line && requiredKinds.map((kind) => <label key={kind}>{stationKinds[kind]}
        <select required value={stationFor(kind)} disabled={busy} onChange={(event) => {
          setAssignments({ ...assignments, [kind]: event.target.value });
        }}>
          <option value="">{stationsFor(kind).length ? '选择工位' : '产线无此类启用工位'}</option>
          {stationsFor(kind).map(({ code, name }) => <option key={code} value={code}>{code} · {name}</option>)}
        </select>
      </label>)}
      <ActionButton className="button" disabled={busy || !line || !plan || requiredKinds.some((kind) => !stationFor(kind))}>
        {busy ? '正在生成任务和 MYPX…' : '生成产线任务'}
      </ActionButton>
    </form>
  </>;
}

function MypxLink({ task }) {
  return task.mypx_name
    ? <a className="production-file" href={`/api/production/tasks/${task.id}/mypx`} download={task.mypx_name}>{task.mypx_name}</a>
    : '—';
}

function TaskDetails({ taskId, onUpdate, taskSelect }) {
  const [task, setTask] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState('completed');
  useEffect(() => {
    const controller = new AbortController();
    api('/production/tasks/' + taskId, { signal: controller.signal }).then(setTask).catch((issue) => {
      if (!controller.signal.aborted) setError(issue.message);
    });
    return () => controller.abort();
  }, [taskId, revision]);

  async function saveEvent(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const form = event.currentTarget;
    const fields = new FormData(form);
    const partQuantities = fields.getAll('part_quantity');
    try {
      const updated = await api(`/production/tasks/${taskId}/events`, json('POST', {
        version: task.version, status: task.status === 'running' ? result : 'running',
        operator: fields.get('operator'), note: fields.get('note') ?? '',
        quantity: fields.get('quantity') ? Number(fields.get('quantity')) : null,
        part_quantities: partQuantities.length ? partQuantities.map(Number) : null,
      }));
      setTask(updated);
      setResult('completed');
      onUpdate();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  return <>
    {error && <p className="notice" role="alert">{error}</p>}
    {!task && !error && <p role="status">正在读取任务…</p>}
    {task && <>
      <dl className="production-details">
        <dt>工件编号</dt><dd>{task.workpiece}</dd>
        <dt>工位</dt><dd>{task.station.code} · {task.station.name}</dd>
        <dt>动作</dt><dd>{task.action} · {task.target}</dd>
        <dt>工序来源</dt><dd>工序 #{task.plan_id} · {task.instructions}</dd>
        <dt>MYPX 文件</dt><dd><MypxLink task={task} /></dd>
        <dt>前置任务</dt><dd>{task.predecessor_id
          ? <button type="button" className="routing-step" onClick={() => taskSelect(task.predecessor_id)}>#{task.predecessor_id}</button>
          : '—'}</dd>
        <dt>状态</dt><dd>{task.ready ? statusLabels[task.status] : '等待前置任务'}</dd>
      </dl>
      <h3>执行记录</h3>
      {task.events.length ? <DataTable headers={['时间', '状态', '操作人', '实际产出', '备注']}
        rows={task.events.map(({ created, status, operator, quantity, note }) => [
          localTime(created), statusLabels[status], operator, quantity ?? '—', note || '—',
        ])} /> : <p className="production-empty">暂无回执。</p>}
      {task.ready && task.status !== 'completed' && <form className="grid-form production-receipt"
        key={task.version} onSubmit={saveEvent}>
        <label>操作人<input name="operator" defaultValue={task.events.at(-1)?.operator ?? ''} required maxLength={100} /></label>
        {task.status === 'running' && <>
          <label>回执结果<select value={result} onChange={(event) => setResult(event.target.value)}>
            <option value="completed">完成</option><option value="failed">异常</option>
          </select></label>
          {result === 'completed' && (task.receipt_parts?.length ? task.receipt_parts.map(({ key, planned }) => {
            const [order, part, material, length, width, height] = key;
            return <label key={JSON.stringify(key)}>合格件数 · {part || order} · {material} · {length} × {width} × {height}（计划 {planned}）
              <input type="number" name="part_quantity" min="0" max={planned} step="1" required />
            </label>;
          }) : <label>实际产出<input type="number" name="quantity" min="0" step="1" /></label>)}
          <label>{result === 'failed' ? '异常原因' : '备注'}
            <input name="note" maxLength={1000} required={result === 'failed'} /></label>
        </>}
        <ActionButton className="button" disabled={busy}>{task.status === 'running'
          ? '保存回执' : task.status === 'failed' ? '登记重新开始' : '登记开始'}</ActionButton>
      </form>}
    </>}
    <ActionButton type="button" className="button secondary" disabled={busy} onClick={() => {
      setError('');
      setRevision((value) => value + 1);
      onUpdate();
    }}>刷新任务</ActionButton>
  </>;
}

export function Production({ active }) {
  const [view, setView] = useState('tasks');
  const [lineFilter, setLineFilter] = useState('');
  const [taskId, setTaskId] = useState(null);
  const [message, setMessage] = useState('');
  const dialog = useRef(null);
  const [lines, lineError, refreshLines] = useRecords('/production/lines', active);
  const [plans, planError] = useRecords('/routing/plans', active && view === 'tasks');
  const [tasks, taskError, refreshTasks, tasksLoaded] = useRecords(
    '/production/tasks' + (lineFilter ? `?line_id=${lineFilter}` : ''), active && view === 'tasks',
  );

  function showTask(id) {
    setTaskId(id);
    if (!dialog.current.open) dialog.current.showModal();
  }

  return <section className="report-section">
    <SectionHeader title="生产">
      <div className="layer-controls" role="group" aria-label="生产页面">
        <button type="button" aria-pressed={view === 'tasks'} onClick={() => setView('tasks')}>产线任务</button>
        <button type="button" aria-pressed={view === 'lines'} onClick={() => setView('lines')}>产线配置</button>
      </div>
    </SectionHeader>
    {lineError && <p className="notice" role="alert">{lineError}</p>}
    {view === 'lines' ? <LineConfiguration lines={lines} refresh={refreshLines} /> : <>
      {planError && <p className="notice" role="alert">{planError}</p>}
      <RunForm lines={lines} plans={plans} onCreated={(lineId, run) => {
        setMessage(`任务批次 #${run.id} 已保存，共 ${run.task_count} 条任务`);
        setLineFilter(lineId);
        refreshTasks();
      }} />
      {message && <p className="success" role="status">{message}</p>}
      <div className="production-toolbar">
        <label>筛选产线<select value={lineFilter} onChange={(event) => setLineFilter(event.target.value)}>
          <option value="">全部产线</option>
          {lines.map(({ id, code, name }) => <option value={id} key={id}>{code} · {name}</option>)}
        </select></label>
        <ActionButton type="button" className="button secondary" onClick={refreshTasks}>刷新任务</ActionButton>
      </div>
      {taskError && <p className="notice" role="alert">{taskError}</p>}
      {tasks.length ? <DataTable headers={['任务号', '工件编号', '工位', '动作', '前置任务', 'MYPX 文件', '状态', '回执']}
        rows={tasks.map((task) => [
          <button type="button" className="routing-step" onClick={() => showTask(task.id)}>#{task.id}</button>,
          task.workpiece, `${task.line_code} / ${task.station.code}`,
          <>{task.action}<span className="production-target">{task.target}</span></>,
          task.predecessor_id ? <button type="button" className="routing-step"
            onClick={() => showTask(task.predecessor_id)}>#{task.predecessor_id}</button> : '—',
          <MypxLink task={task} />, task.ready ? statusLabels[task.status] : '等待前置任务',
          task.receipt_created ? `${statusLabels[task.receipt_status]} · ${task.receipt_operator} · ${localTime(task.receipt_created)}` : '—',
        ])} /> : <p className="production-empty">{tasksLoaded ? '暂无产线任务。' : '正在读取产线任务…'}</p>}
    </>}
    <dialog ref={dialog} className="foam-dialog production-dialog" aria-labelledby="production-task-title"
      onClose={() => setTaskId(null)}>
      <div className="foam-toolbar">
        <h2 id="production-task-title">产线任务 #{taskId}</h2>
        <form method="dialog"><ActionButton className="button secondary">关闭</ActionButton></form>
      </div>
      {taskId && <TaskDetails key={taskId} taskId={taskId} onUpdate={refreshTasks} taskSelect={showTask} />}
    </dialog>
  </section>;
}
