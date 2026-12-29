import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Modal, Progress, Tag } from '@arco-design/web-react';
import { api, json, useRecords } from '../api.js';
import { ActionButton, Messages, SectionHeader } from '../ui.jsx';
import { TaskTopology } from '../components/StaticTasks.jsx';
import { statuses, colors } from '../components/MachineLedger.jsx';
import { DeviceDialog, TaskDialog, MypxLink, TaskStatus, deviceActions } from './ExecutionDialogs.jsx';
import { actionLabel, groupWorkpieces, selectWorkpiece, dispatchIssue } from './execution.js';
import './shop-floor.css';

function DevicePanel({ line, station, machines, select, open }) {
  const device = machines[station?.machine_code];
  return <section className="shop-panel execution-device">
    <div className="shop-toolbar">
      <select aria-label="选择工位" value={station?.code || ''} onChange={e => select(e.target.value)}>
        {line.stations.map(s => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}
      </select>
      {device && <>
        <strong>{device.code}</strong>
        <Tag color={colors[device.status]}>{statuses[device.status]}</Tag>
      </>}
    </div>
    {device && <>
      {(device.status === 'down' || device.status === 'maintenance') && <p>{device.reason}</p>}
      <div className="actions">
        {device.transitions.map(status => <Button key={status} onClick={() => open(device, status)}
          type={status === 'idle' ? 'primary' : 'secondary'} status={status === 'down' ? 'danger' : undefined}>
          {deviceActions[status]}
        </Button>)}
        <Button type="text" onClick={() => open(device)}>设备记录</Button>
      </div>
    </>}
  </section>;
}

function ExecutionTable({ work, onTask, select, selected, onDevice }) {
  const currentRow = useRef(null);
  const active = work.current;
  const completed = work.tasks.filter(t => t.status === 'completed').length;
  useEffect(() => {
    const tr = currentRow.current;
    if (!tr) return;
    const table = tr.closest('.current-tasks');
    const top = tr.getBoundingClientRect().top - table.getBoundingClientRect().top;
    if (top + tr.offsetHeight > table.clientHeight || top < 30) table.scrollTop += top - 80;
  }, [active?.id]);
  return <section className="shop-panel execution-tasks">
    <div className="shop-toolbar">
      <strong>{work.runId ? '执行任务' : '静态任务'}</strong>
      <span>工序 #{work.id}</span>
      {work.runId && <Tag color="blue">{work.mode === 'manual' ? '人工执行' : '程序已下发'}</Tag>}
      <div className="execution-total">
        {work.runId && <Progress percent={Math.round(completed / work.tasks.length * 100)} size="small" showText={false} />}
        {work.runId ? completed + ' / ' : ''}{work.tasks.length} 项
      </div>
    </div>
    {active?.blocked_reason && <div className="execution-reason">
      {active.blocked_reason}
      {active.device_issue && <button className="routing-step" onClick={() => onDevice(active)}>查看设备</button>}
    </div>}
    <div className="current-tasks">
      <table aria-label={work.runId ? '执行任务' : '待下发任务'}>
        <thead><tr><th>序号</th><th>工位</th><th>动作</th><th>对象 / 任务指示</th><th>状态</th>
          {work.runId && <th>操作</th>}</tr></thead>
        <tbody>{work.tasks.map(t => {
          const current = t === active;
          const action = t.status === 'running' ? '报工' : t.transitions?.length ? actionLabel(t.status, t.transitions[0]) : '';
          return <tr key={t.sequence} ref={current ? currentRow : null} data-current={current}
            data-selected={t.station_code === selected} onClick={() => select(t.station_code)}>
            <td>{t.sequence}</td>
            <td><button className="routing-step" type="button">{t.station_code}{t.destination && ' → ' + t.destination}</button></td>
            <td>{t.action}{t.mypx_name && <small><MypxLink task={t} /></small>}</td>
            <td>{t.target}<small>{t.instructions}</small></td>
            <td><TaskStatus task={t} />
              {['paused', 'failed'].includes(t.status) && <small>{t.receipt_note}</small>}</td>
            {work.runId && <td><Button type={action ? 'primary' : 'text'} size="small"
              onClick={() => onTask(t.id)}>{action || '详情'}</Button></td>}
          </tr>;
        })}</tbody>
      </table>
    </div>
  </section>;
}

export function Production({ active, go, handoff }) {
  const [board, error, refreshBoard, loaded] = useRecords('/production/execution', active);
  const [orders, orderError, refreshOrders, ordersLoaded] = useRecords('/orders', active);
  const [selection, setSelection] = useState({});
  const [selected, setSelected] = useState('');
  const [operator, setOperator] = useState('');
  const [taskId, setTaskId] = useState(null);
  const [deviceDialog, setDeviceDialog] = useState(null);
  const [dispatch, setDispatch] = useState(null);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const items = useMemo(() => groupWorkpieces(board), [board]);
  const { lines = [], machines = {} } = board;
  const { line, options, work } = selectWorkpiece(lines, items, selection);
  const batch = work?.batch_id || selection.batchId;
  const order = orders.find(o => o.batch_id === batch);
  const tasks = work?.tasks || [];
  const current = work?.current;
  const task = taskId && tasks.find(t => t.id === taskId);
  const station = line?.stations.find(s => s.code === (selected || current?.station_code || tasks[0]?.station_code))
    || line?.stations[0];
  const blocked = ordersLoaded ? dispatchIssue(work, line, machines, order) : '';
  const missingMypx = !board.mypx_available && tasks.some(t => t.preview_index != null);
  const canDispatch = loaded && ordersLoaded && !blocked && !error && !orderError && !busy;
  const next = order?.foams?.find(f => !f.planId);
  function choose(value) {
    setSelection(value);
    setSelected('');
    setTaskId(null);
    setIssue('');
  }
  function refresh() {
    refreshBoard();
    refreshOrders();
  }
  function onSaved(name) {
    setOperator(name);
    setSelected('');
    refresh();
  }

  useEffect(() => {
    if (handoff?.page === 'production') choose(handoff);
  }, [handoff]);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(refreshBoard, 5000);
    return () => clearInterval(timer);
  }, [active]);
  useEffect(() => {
    if (!active) {
      setTaskId(null);
      setDeviceDialog(null);
      setDispatch(null);
    }
  }, [active]);

  function openDevice(item) {
    const unavailable = line.stations.find(s => s.machine_code === item.device_issue);
    setSelected(unavailable?.code || item.station_code);
    setTaskId(null);
  }

  async function createRun() {
    if (!canDispatch || !dispatch || dispatch.id !== work?.id || work.runId) return;
    setBusy(true);
    setIssue('');
    try {
      const run = await api('/production/runs', json('POST', { plan_id: dispatch.id, mode: dispatch.mode }));
      choose({ runId: run.id, lineId: line.id });
    } catch (err) {
      setIssue(err.message);
    } finally {
      setDispatch(null);
      setBusy(false);
      refresh();
    }
  }

  const route = () => go('routing', { batchId: batch, lineView: true,
    ...((!work || (work.runId && !current)) && next ? next : { planId: work?.id }) });
  return <section className="report-section shop-page execution-page">
    <SectionHeader title="生产执行">
      <div className="actions">
        <ActionButton type="button" className="secondary" onClick={route}>加工工序</ActionButton>
        <ActionButton type="button" className="secondary" onClick={refresh}>刷新</ActionButton>
      </div>
    </SectionHeader>
    <Messages error={issue || error || orderError} />
    <div className="shop-panel execution-filters">
      <label>产线<select disabled={!lines.length} value={line?.id || ''} onChange={e => choose({ lineId: Number(e.target.value) })}>
        {!lines.length && <option value="">暂无产线</option>}
        {lines.map(l => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}
      </select></label>
      <label>工件<select disabled={!options.length} value={work?.id || ''}
        onChange={e => choose({ lineId: line.id, planId: Number(e.target.value) })}>
        {!work && <option value="" disabled>请选择工件</option>}
        {options.map(o => <option value={o.id} key={o.id}>
          {orders.find(row => row.batch_id === o.batch_id)?.order_code || '批次 #' + o.batch_id}
          {' · ' + o.workpiece + ' · 工序 #' + o.id + ' · ' + o.label}
        </option>)}
      </select></label>
      <div className="actions">
        {work && !work.runId && <>
          {blocked ? <Tag color="orange">{blocked}</Tag> :
            missingMypx && <Tag color="orange">未安装 MYPX 导出工具或运行库</Tag>}
          {work.revision !== line?.revision && <ActionButton type="button" onClick={route}>重新自检</ActionButton>}
          <ActionButton type="button" className="secondary" disabled={!canDispatch}
            onClick={() => setDispatch({ id: work.id, mode: 'manual' })}>人工执行</ActionButton>
          <ActionButton type="button" disabled={!canDispatch || missingMypx}
            onClick={() => setDispatch({ id: work.id, mode: 'program' })}>下发程序</ActionButton>
        </>}
        {work?.runId && current && <ActionButton type="button" onClick={() => setTaskId(current.id)}>
          当前任务 · {current.sequence} {current.action}
        </ActionButton>}
        {work?.runId && !current && <Tag color="green">工件已完成</Tag>}
        {work?.runId && !current && next && <ActionButton type="button" onClick={route}>下一块待编排</ActionButton>}
        {batch && <ActionButton type="button" className="secondary" onClick={() => go('workorders', { batchId: batch })}>生产工单</ActionButton>}
      </div>
    </div>
    <div className="execution-layout">
      {line && <div className="execution-line">
        <TaskTopology active={active} line={line} tasks={tasks} selected={station?.code} onSelect={setSelected} liveMachines={machines} />
        <DevicePanel line={line} station={station} machines={machines} select={setSelected}
          open={(machine, target) => setDeviceDialog({ machine, target })} />
      </div>}
      {work ? <ExecutionTable key={work.id} work={work} selected={station?.code} select={setSelected}
        onTask={setTaskId} onDevice={openDevice} /> : <div className="shop-panel execution-empty">
        {!loaded ? '正在读取任务…' : <>
          <span>{batch ? '当前批次暂无可执行的任务' : '暂无静态任务'}</span>
          <ActionButton type="button" onClick={route}>前往产线流程</ActionButton>
        </>}
      </div>}
    </div>
    {dispatch && <Modal visible title={dispatch.mode === 'manual' ? '人工执行' : '下发程序'} onOk={createRun}
      confirmLoading={busy} okButtonProps={{ disabled: !canDispatch || dispatch.id !== work?.id || !!work?.runId }}
      onCancel={() => !busy && setDispatch(null)}>
      <p>{work?.workpiece} · 工序 #{dispatch.id} · {tasks.length} 项任务</p>
      {dispatch.mode === 'manual' ? '人工执行不生成 MYPX 文件，确认后该工件不能重复下发。' :
        '生成任务及对应的程序文件，确认后可在执行任务中下载。'}
    </Modal>}
    {task && <TaskDialog key={task.id} item={task} operator={operator} onSaved={onSaved} go={go}
      onDevice={() => openDevice(task)} onClose={() => setTaskId(null)} />}
    {deviceDialog && <DeviceDialog {...deviceDialog} operator={operator}
      onSaved={name => { setOperator(name); refreshBoard(); }} onClose={() => setDeviceDialog(null)} />}
  </section>;
}
