import { Tag } from '@arco-design/web-react';
import './shop-floor.css';
import { useEffect, useRef, useState } from 'react';
import { ActionButton, DataTable, SectionHeader } from '../ui.jsx';
import { BatchMesBanner } from '../components/BatchMesBanner.jsx';
import { api, json, useRecords } from '../api.js';

const statusLabels = { pending: '待执行', running: '执行中', completed: '已完成', failed: '异常' };
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium',
});

function localTime(value) {
  return dateFormat.format(new Date(value.replace(' ', 'T') + 'Z'));
}

function MypxLink({ task }) {
  return task.mypx_name
    ? <a className="production-file" href={`/api/production/tasks/${task.id}/mypx`} download={task.mypx_name}>{task.mypx_name}</a>
    : '—';
}

function TaskDetails({ manual, taskId, onUpdate, taskSelect, go }) {
  const [task, setTask] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState('completed');
  const [offcutNotice, setOffcutNotice] = useState(null);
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
      if (updated.collected_offcuts) setOffcutNotice(updated.collected_offcuts);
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
    {task && (offcutNotice || (task.status === 'completed' && task.run_offcuts_collected)) && <div
      className="mes-message" role="status" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
      <span>{(() => {
        const list = offcutNotice ? offcutNotice.offcuts : (task.run_offcuts || []);
        const blocks = list.reduce((sum, item) => sum + item.quantity, 0);
        return blocks
          ? '泡体切割完成，已收集 ' + blocks + ' 块余料入余料管理：' + list.map((item) =>
            item.code + '（' + item.length_mm + ' × ' + item.width_mm + ' × ' + item.height_mm + '）').join('、')
          : '泡体切割完成，该泡体没有达到最小尺寸（150 mm）的可回收余料。';
      })()}</span>
      {go && <ActionButton type="button" className="secondary" size="small" onClick={() => go('offcuts')}>前往余料管理</ActionButton>}
    </div>}
    {task && <>
      <dl className="production-details">
        <dt>工件编号</dt><dd>{task.workpiece}</dd>
        <dt>工位</dt><dd>{task.station.code} · {task.station.name}</dd>
        {(task.station.machine_code || task.station.model) && <>
          <dt>设备</dt><dd>{[task.station.machine_code, task.station.model].filter(Boolean).join(' · ')}</dd>
        </>}
        <dt>动作</dt><dd>{task.action} · {task.target}</dd>
        <dt>工序来源</dt><dd>工序 #{task.plan_id} · {task.instructions}</dd>
        <dt>MYPX 文件</dt><dd><MypxLink task={task} /></dd>
        <dt>前置任务</dt><dd>{task.predecessor_id
          ? <button type="button" className="routing-step" onClick={() => taskSelect(task.predecessor_id)}>#{task.predecessor_id}</button>
          : '—'}</dd>
        <dt>状态</dt><dd>{task.ready ? statusLabels[task.status] : task.queue_position > 1 ? '订单排队中' : '等待前置任务'}</dd>
      </dl>
      <h3>执行记录</h3>
      {task.events.length ? <DataTable headers={['时间', '状态', '操作人', '实际产出', '备注']}
        rows={task.events.map(({ created, status, operator, quantity, note }) => [
          localTime(created), statusLabels[status], operator, quantity ?? '—', note || '—',
        ])} /> : <p className="production-empty">暂无回执。</p>}
      {manual && !task.auto_managed && task.ready && task.status !== 'completed' && <form className="grid-form production-receipt"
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

function CurrentTasks({ manual, tasks, allTasks, orders, onOpen }) {
  // 工序总数按工件统计，切换工位时仍显示整条加工路线的进度。
  const totals = new Map();
  for (const item of allTasks) {
    totals.set(item.run_id, (totals.get(item.run_id) ?? 0) + 1);
  }
  return <div className="current-tasks">
    <table aria-label="工件当前任务">
      <thead><tr>
        <th>订单 / 工件</th><th>产线 / 工位</th><th>当前工序</th>
        <th>工序进度</th><th>状态</th><th>刀路</th><th>操作</th>
      </tr></thead>
      <tbody>{tasks.map((task) => {
        const order = orders.find((row) => row.batch_id === task.batch_id);
        const running = task.status === 'running';
        const failed = task.status === 'failed';
        return <tr key={task.id}>
          <td><strong>{order?.order_code}</strong><small>{task.workpiece}</small></td>
          <td>{task.station.name}<small>{task.line_code} / {task.station.code}{task.station.machine_code && ' · ' + task.station.machine_code}</small></td>
          <td><button className="routing-step" onClick={() => onOpen(task.id)}>#{task.id} · {task.action}</button>
            <small>{task.target}</small></td>
          <td>第 {task.sequence} / {totals.get(task.run_id)} 道</td>
          <td><Tag color={failed ? 'red' : running ? 'blue' : 'green'}>{statusLabels[task.status]}</Tag>
            {failed && <small>{task.receipt_note}</small>}</td>
          <td>{task.mypx_name ? <a className="production-file" title={task.mypx_name}
            href={'/api/production/tasks/' + task.id + '/mypx'} download={task.mypx_name}>MYPX</a> : '—'}</td>
          <td><div className="shop-actions">
            <ActionButton className={!manual || task.auto_managed ? "secondary" : ""} type="button" onClick={() => onOpen(task.id)}>
              {!manual || task.auto_managed ? '详情' : running ? '生产报工' : failed ? '处理异常' : '查看并开工'}
            </ActionButton>
          </div></td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

export function Production({ active, go, handoff, manual = false }) {
  const [lineFilter, setLineFilter] = useState('');
  const [taskId, setTaskId] = useState(null);
  const [readyOnly, setReadyOnly] = useState(true);
  const [orders, orderError, refreshOrders] = useRecords('/orders', active);
  useEffect(() => {
    if (handoff?.page !== 'production') return;
    setLineFilter('');
    setReadyOnly(!handoff.runId && !handoff.batchId);
  }, [handoff]);
  const dialog = useRef(null);
  const [lines, lineError] = useRecords('/production/lines', active);
  const [tasks, taskError, refreshTasks, tasksLoaded] = useRecords(
    '/production/tasks', active,
  );

  const selectedLine = lines.find((line) => String(line.id) === lineFilter) ??
    lines.find((line) => tasks.some((task) => task.line_id === line.id && (handoff?.runId
      ? task.run_id === Number(handoff.runId)
      : handoff?.batchId ? task.batch_id === Number(handoff.batchId) : task.queue_position === 1))) ?? lines[0];
  const lineTasks = tasks.filter((task) => task.line_id === selectedLine?.id);
  const queue = [...new Map(lineTasks.filter((task) => task.queue_position)
    .map((task) => [task.batch_id, task])).values()].sort((a, b) => a.queue_position - b.queue_position);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(refreshTasks, selectedLine?.simulation ? 1500 : 5000);
    return () => clearInterval(timer);
  }, [active, selectedLine?.simulation]);
  const visibleTasks = readyOnly ? lineTasks.filter((task) => task.ready && task.status !== 'completed') : lineTasks;

  function showTask(id) {
    setTaskId(id);
    if (!dialog.current.open) dialog.current.showModal();
  }

  const refreshButton = <ActionButton type="button" className="secondary" onClick={() => {
    refreshTasks(); refreshOrders();
  }}>刷新</ActionButton>;
  return <section className={manual ? 'shop-page' : 'report-section shop-page'}>
    {manual ? <div className="foam-toolbar">{refreshButton}</div>
      : <SectionHeader title="生产任务">{refreshButton}</SectionHeader>}
    <BatchMesBanner batchId={handoff?.batchId || queue[0]?.batch_id || lineTasks[0]?.batch_id} go={go} showCompletionCta />
    {lineError && <p className="notice" role="alert">{lineError}</p>}
    <nav className="production-lines" aria-label="选择生产线">
      {lines.map((line) => {
        const head = tasks.find((task) => task.line_id === line.id && task.queue_position === 1);
        const order = orders.find((row) => row.batch_id === head?.batch_id);
        return <button key={line.id} type="button" aria-pressed={line.id === selectedLine?.id} onClick={() => {
          setLineFilter(String(line.id));
        }}>
          <strong>{line.code} · {line.name}</strong>
          <span>{order?.order_code ?? (head ? '加载中' : '空闲')}</span>
        </button>;
      })}
    </nav>
    {queue.length > 0 && <div className="order-queue">
      {queue.map((task, index) => <div key={task.batch_id}>
        <Tag color={index ? 'gray' : 'green'}>{index ? '排队 ' + index : '当前订单'}</Tag>
        <strong>{orders.find((row) => row.batch_id === task.batch_id)?.order_code}</strong>
        <span>{lineTasks.filter((row) => row.batch_id === task.batch_id && row.status !== 'completed').length} 道待完成</span>
      </div>)}
    </div>}
      {orderError && <p className="notice" role="alert">{orderError}</p>}
      <div className="shop-queue-heading">
        <div className="layer-controls">
          <button type="button" aria-pressed={readyOnly} onClick={() => setReadyOnly(true)}>当前订单</button>
          <button type="button" aria-pressed={!readyOnly} onClick={() => setReadyOnly(false)}>全部任务</button>
        </div>
      </div>
      {taskError && <p className="notice" role="alert">{taskError}</p>}
      {visibleTasks.length && readyOnly
        ? <CurrentTasks manual={manual} tasks={visibleTasks} allTasks={lineTasks} orders={orders} onOpen={showTask} />
        : visibleTasks.length ? <DataTable headers={['任务号', '订单编号', '工件编号', '工位', '动作', '前置任务', 'MYPX 文件', '状态', '回执']}
        rows={visibleTasks.map((task) => [
          <button type="button" className="routing-step" onClick={() => showTask(task.id)}>#{task.id}</button>,
          orders.find((order) => order.batch_id === task.batch_id)?.order_code,
          task.workpiece, `${task.line_code} / ${task.station.code}`,
          <>{task.action}<span className="production-target">{task.target}</span></>,
          task.predecessor_id ? <button type="button" className="routing-step"
            onClick={() => showTask(task.predecessor_id)}>#{task.predecessor_id}</button> : '—',
          <MypxLink task={task} />, task.ready ? statusLabels[task.status] : task.queue_position > 1 ? '订单排队中' : '等待前置任务',
          task.receipt_created ? `${statusLabels[task.receipt_status]} · ${task.receipt_operator} · ${localTime(task.receipt_created)}` : '—',
        ])} /> : <p className="production-empty">{tasksLoaded ? (readyOnly ? '当前没有可执行任务' : '暂无产线任务') : '正在读取产线任务…'}</p>}
    <dialog ref={dialog} className="foam-dialog production-dialog" aria-labelledby="production-task-title"
      onClose={() => setTaskId(null)}>
      <div className="foam-toolbar">
        <h2 id="production-task-title">产线任务 #{taskId}</h2>
        <form method="dialog"><ActionButton className="button secondary">关闭</ActionButton></form>
      </div>
      {taskId && <TaskDetails manual={manual} go={go} key={taskId} taskId={taskId} onUpdate={() => {
        refreshTasks(); refreshOrders();
      }} taskSelect={showTask} />}
    </dialog>
  </section>;
}
