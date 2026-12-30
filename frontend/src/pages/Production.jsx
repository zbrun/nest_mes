import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Modal, Progress, Tag } from '@arco-design/web-react';
import { api, json, lineSnapshot, readLineSnapshot, saveLineSnapshot, useRecords } from '../api.js';
import { ActionButton, Messages, SectionHeader } from '../ui.jsx';
import { ProductionFlow } from '../components/ProductionFlow.jsx';
import { LineRoster } from './LineRoster.jsx';
import { ExecutionList } from './ShiftTopology.jsx';
import { statuses, colors } from '../components/MachineLedger.jsx';
import { DeviceDialog, TaskDialog, MypxLink, TaskStatus, deviceActions } from './ExecutionDialogs.jsx';
import { actionLabel, groupWorkpieces, selectWorkpiece, dispatchIssue, nextStations, workOnLine } from './execution.js';
import './shop-floor.css';

function DevicePanel({ line, station, machines, select, open, readOnly }) {
  const device = machines[station?.machine_code];
  return <section className="shop-panel execution-device">
    <div className="shop-toolbar">
      <select aria-label="选择工位" value={station?.code || ''} onChange={e => select(e.target.value)}>
        {line.stations.map(s => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}
      </select>
      {device && <>
        <strong>{device.code}</strong>
        <Tag color={colors[device.status]}>{statuses[device.status] || '状态未知'}</Tag>
      </>}
    </div>
    {device && !readOnly && <>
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

function ExecutionTable({ work, onTask, select, selected, onDevice, readOnly }) {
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
      <strong>{work.runId ? '执行任务' : '待下发工序'}</strong>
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
          {work.runId && !readOnly && <th>操作</th>}</tr></thead>
        <tbody>{work.tasks.map(t => {
          const current = t === active;
          const action = t.status === 'running' ? '报工' : t.transitions?.length ? actionLabel(t.status, t.transitions[0]) : '';
          return <tr key={t.sequence} ref={current ? currentRow : null} data-current={current}
            data-selected={t.station_code === selected || t.destination === selected} onClick={() => select(t)}>
            <td>{t.sequence}</td>
            <td><button className="routing-step" type="button">{t.station_code}{t.destination && ' → ' + t.destination}</button></td>
            <td>{t.action}{!readOnly && t.mypx_name && <small><MypxLink task={t} /></small>}</td>
            <td>{t.target}<small>{t.instructions}</small>{t.receipt_operator && <small>最近回执　{t.receipt_operator}</small>}</td>
            <td><TaskStatus task={t} />
              {['paused', 'failed'].includes(t.status) && <small>{t.receipt_note}</small>}</td>
            {work.runId && !readOnly && <td><Button type={action ? 'primary' : 'text'} size="small"
              onClick={() => onTask(t.id)}>{action || '详情'}</Button></td>}
          </tr>;
        })}</tbody>
      </table>
    </div>
  </section>;
}

const boardRead = {
  timeoutMs: 8000, pollMs: 5000,
  validate: data => Array.isArray(data?.lines) && data.lines.every(l => Array.isArray(l.stations))
    && Array.isArray(data.tasks) && Array.isArray(data.plans) && !!data.machines,
};
const orderRead = { timeoutMs: 8000, pollMs: 30000, validate: Array.isArray };
const readTime = time => new Date(time).toLocaleString('zh-CN', { hour12: false });

function SnapshotStations({ line, selected, select }) {
  return <section className="shop-panel execution-tasks">
    <div className="shop-toolbar"><strong>本机快照</strong><span>仅显示工位和设备绑定</span></div>
    <div className="current-tasks">
      <table aria-label="本机快照设备"><thead><tr><th>工位</th><th>设备编号</th><th>机型</th><th>下一站</th></tr></thead>
        <tbody>{line.stations.map((s, i) => <tr key={s.code} data-current={s.code === selected}>
          <td><button type="button" className="routing-step" onClick={() => select(s.code)}>{s.code} · {s.name}</button></td>
          <td>{s.machine_code || '未绑定'}</td><td>{s.model || s.kind}</td>
          <td>{nextStations(line.stations, i).join('、') || '末站'}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}

export function Production({ active, go, handoff, lineId, setLineId }) {
  const [live, error, refreshBoard, loaded, readAt] = useRecords('/production/execution', active, 5000, boardRead);
  const [orders, orderError, refreshOrders, ordersLoaded, ordersAt] = useRecords('/orders', active, 5000, orderRead);
  const snapshot = useMemo(() => loaded ? lineSnapshot(live.lines, readAt) : error ? readLineSnapshot() : null,
    [live, loaded, readAt, error]);
  useEffect(() => {
    if (loaded && !error) saveLineSnapshot(snapshot);
  }, [snapshot, loaded, error]);
  const board = useMemo(() => {
    if (!error) return live;
    const lines = snapshot?.lines || [];
    const bindings = lines.flatMap(l => l.stations.filter(s => s.machine_code).map(s =>
      [s.machine_code, { code: s.machine_code, name: s.name }]));
    return { lines, machines: Object.fromEntries(bindings) };
  }, [live, snapshot, error]);
  const readOnly = !loaded || !ordersLoaded || !!error || !!orderError;
  const notice = [
    error && '产线' + error + '。' + (board.lines.length
      ? '离线只读，显示本机快照，读取于 ' + readTime(snapshot.readAt) + '。实时状态和工序不可用，可本地试运行。'
      : '没有可用的本机产线快照。'),
    orderError && '订单' + orderError + '。' + (ordersLoaded ? '上次读取于 ' + readTime(ordersAt) + '。' : ''),
    !error && orderError && '订单恢复前仅可查看和本地试运行。',
    (error || orderError) && '系统将自动重试。'
  ].filter(Boolean).join(' ');
  const [selection, setSelection] = useState({ overview: true });
  const [picked, setPicked] = useState(null);
  const [trial, setTrial] = useState(() => new URLSearchParams(location.search).get('trial') === '1');
  const [selected, setSelected] = useState('');
  const [operator, setOperator] = useState('');
  const [taskId, setTaskId] = useState(null);
  const [deviceDialog, setDeviceDialog] = useState(null);
  const [dispatch, setDispatch] = useState(null);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const items = useMemo(() => groupWorkpieces(board), [board]);
  const { lines = [], machines = {} } = board;
  const { line, options, work } = selectWorkpiece(lines, items, { ...selection, lineId });
  const lineWorks = workOnLine(items, line);
  const mapped = work ? workOnLine([work], line) : lineWorks;
  const focus = mapped.find(w => w.id === picked?.work?.id)?.tasks.find(t => t.sequence === picked.task.sequence)
    || (work && mapped.length ? work.current || work.tasks[0] : null);
  const stale = work && !mapped.length;
  const batch = work?.batch_id || selection.batchId;
  const order = orders.find(o => o.batch_id === batch);
  const tasks = work?.tasks || [];
  const current = work?.current;
  const task = taskId && tasks.find(t => t.id === taskId);
  const station = line?.stations.find(s => s.code === (selected || focus?.station_code || current?.station_code || tasks[0]?.station_code))
    || line?.stations[0];
  const blocked = ordersLoaded ? dispatchIssue(work, line, machines, order) : '';
  const missingMypx = !board.mypx_available && tasks.some(t => t.preview_index != null);
  const canDispatch = !trial && !stale && !readOnly && !blocked && !busy;
  const next = order?.foams?.find(f => !f.planId);
  function choose(value) {
    if (value.lineId) setLineId(String(value.lineId));
    setSelection({ ...value, overview: !value.runId && !value.planId && !value.batchId });
    setPicked(null);
    setTrial(false);
    setSelected('');
    setTaskId(null);
    setIssue('');
  }
  function selectStation(code) {
    setSelected(code === selected ? '' : code);
    setPicked(null);
  }
  function pick(row) {
    if (!row.task) return selectStation(row.stationCode);
    setPicked(row);
    if (work) setSelected(row.task.station_code);
  }
  useEffect(() => {
    if (active && line && String(line.id) !== lineId) setLineId(String(line.id));
  }, [active, line?.id, lineId, setLineId]);
  useEffect(() => {
    if (!active) {
      setSelection({ overview: true });
      setTrial(false);
      setSelected('');
      setPicked(null);
      setTaskId(null);
      setDeviceDialog(null);
      setDispatch(null);
    }
  }, [active]);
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
    if (!readOnly) return;
    setTaskId(null);
    setDeviceDialog(null);
    setDispatch(null);
  }, [readOnly]);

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
    ...(!batch && !work ? { lineId: line?.id } : {}),
    ...((!work || (work.runId && !current)) && next ? next : { planId: work?.id }) });
  return <section className="report-section shop-page execution-page">
    <SectionHeader title="生产执行">
      <div className="actions">
        <ActionButton type="button" className="secondary" disabled={!!error || !!orderError} onClick={route}>加工工序</ActionButton>
        <ActionButton type="button" className="secondary" onClick={() => go('lines')}>产线设备</ActionButton>
        <ActionButton type="button" className="secondary" onClick={refresh}>{notice ? '立即重试' : '刷新'}</ActionButton>
      </div>
    </SectionHeader>
    <Messages error={notice || issue} />
    <div className="shop-panel execution-filters">
      <label>产线<select disabled={!lines.length} value={line?.id || ''} onChange={e => choose({ lineId: Number(e.target.value) })}>
        {!lines.length && <option value="">{!loaded && !error ? '正在读取产线…' : '暂无产线'}</option>}
        {lines.map(l => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}
      </select></label>
      <label>工件<select disabled={trial || !options.length} value={work?.id || ''}
        onChange={e => choose({ lineId: line.id, planId: Number(e.target.value) })}>
        <option value="">全线工件</option>
        {options.map(o => <option value={o.id} key={o.id}>
          {orders.find(row => row.batch_id === o.batch_id)?.order_code || '批次 #' + o.batch_id}
          {' · ' + o.workpiece + ' · 工序 #' + o.id + ' · ' + o.label}
        </option>)}
      </select></label>
      <div className="actions">
        {readOnly && line && <Tag color="orange">{error ? '离线只读' : orderError ? '只读' : '正在读取订单…'}</Tag>}
        {line && !readOnly && <LineRoster line={line} works={lineWorks} machines={machines} onLocate={code => {
          setSelected(code); setPicked(null);
        }} />}
        {line && <Button type={trial ? 'secondary' : 'primary'} onClick={() => {
          setTrial(!trial); setSelected(''); setPicked(null);
        }}>{trial ? '退出试运行' : '产线试运行'}</Button>}
        {!trial && !readOnly && <>
        {work && !work.runId && <>
          {blocked ? <Tag color="orange">{blocked}</Tag> :
            missingMypx && <Tag color="orange">未安装 MYPX 导出工具或运行库</Tag>}
          {work.revision !== line?.revision && <ActionButton type="button" onClick={route}>重新自检</ActionButton>}
          <ActionButton type="button" className="secondary" disabled={!canDispatch}
            onClick={() => setDispatch({ id: work.id, mode: 'manual' })}>人工执行</ActionButton>
          <ActionButton type="button" disabled={!canDispatch || missingMypx}
            onClick={() => setDispatch({ id: work.id, mode: 'program' })}>下发程序</ActionButton>
        </>}
        {work?.runId && current && <ActionButton type="button" disabled={stale} onClick={() => setTaskId(current.id)}>
          当前任务 · {current.sequence} {current.action}
        </ActionButton>}
        {work?.runId && !current && <Tag color="green">工件已完成</Tag>}
        {work?.runId && !current && next && <ActionButton type="button" onClick={route}>下一块待编排</ActionButton>}
        {batch && <ActionButton type="button" className="secondary" onClick={() => go('workorders', { batchId: batch })}>生产工单</ActionButton>}
        </>}
      </div>
    </div>
    {stale && !trial && <Messages error="该工序与已保存的产线或设备绑定不一致，已停止在当前拓扑上显示。请重新核对工序。" />}
    {line?.stations.length ? <ProductionFlow key={line.id + '-' + line.revision + '-' + trial}
      {...{ line, machines, focus, selected, active }} works={mapped} select={selectStation} trialMode={trial}
      device={<DevicePanel line={line} station={station} machines={machines} select={selectStation} readOnly={readOnly}
        open={(machine, target) => setDeviceDialog({ machine, target })} />}>
      {error ? <SnapshotStations line={line} selected={selected} select={selectStation} />
        : work ? <ExecutionTable key={work.id} work={work} readOnly={readOnly} selected={stale ? '' : selected} select={t => !stale && pick({ task: t, work })}
        onTask={setTaskId} onDevice={openDevice} /> : <ExecutionList
        {...{ line, items, work, machines, selected, picked, choose, go }} onPick={pick} />}
    </ProductionFlow> : <div className="execution-layout"><div className="shop-panel execution-empty">
      {error ? '暂时无法读取产线，请重试' : loaded ? '尚未配置产线或工位' : '正在读取已保存的产线和工序…'}
      {error ? <ActionButton type="button" onClick={refresh}>重新读取产线</ActionButton>
        : loaded && <ActionButton type="button" onClick={() => go('lines')}>配置产线设备</ActionButton>}
    </div></div>}
    {!readOnly && dispatch && <Modal visible title={dispatch.mode === 'manual' ? '人工执行' : '下发程序'} onOk={createRun}
      confirmLoading={busy} okButtonProps={{ disabled: !canDispatch || dispatch.id !== work?.id || !!work?.runId }}
      onCancel={() => !busy && setDispatch(null)}>
      <p>{work?.workpiece} · 工序 #{dispatch.id} · {tasks.length} 项任务</p>
      {dispatch.mode === 'manual' ? '人工执行不生成 MYPX 文件，确认后该工件不能重复下发。' :
        '生成任务及对应的程序文件，确认后可在执行任务中下载。'}
    </Modal>}
    {!readOnly && task && <TaskDialog key={task.id} item={task} operator={operator} onSaved={onSaved} go={go}
      onDevice={() => openDevice(task)} onClose={() => setTaskId(null)} />}
    {!readOnly && deviceDialog && <DeviceDialog {...deviceDialog} operator={operator}
      onSaved={name => { setOperator(name); refreshBoard(); }} onClose={() => setDeviceDialog(null)} />}
  </section>;
}
