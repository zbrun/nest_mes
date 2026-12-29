import { useEffect, useState } from 'react';
import { Button, Modal, Tag } from '@arco-design/web-react';
import { api, json, useRecords } from '../api.js';
import { DataTable, Messages } from '../ui.jsx';
import { statuses } from '../components/MachineLedger.jsx';
import { actionLabel, taskLabels, taskColors } from './execution.js';

const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium',
});
const localTime = value => dateFormat.format(new Date(value.replace(' ', 'T') + 'Z'));
const machineUrl = code => '/production/machines/' + encodeURIComponent(code) + '/events';
export const deviceActions = { down: '上报故障', maintenance: '转维护', idle: '恢复空闲' };

export function MypxLink({ task }) {
  return task.mypx_name && <a className="production-file" title={task.mypx_name}
    href={'/api/production/tasks/' + task.id + '/mypx'} download={task.mypx_name}>MYPX</a>;
}

export function TaskStatus({ task }) {
  if (!task.status) return <Tag>待下发</Tag>;
  const pending = task.status === 'pending';
  const waiting = pending && task.blocked_reason;
  return <Tag color={waiting ? 'gray' : taskColors[task.status]}>
    {waiting ? task.queue_position > 1 ? '排队中' : task.predecessor_status && task.predecessor_status !== 'completed'
      ? '等待前置' : '设备不可用' : taskLabels[task.status]}
  </Tag>;
}

function OperatorFields({ operator, noteLabel, required, maxLength = 1000 }) {
  return <>
    <label className="mes-form-field">操作人<input name="operator" defaultValue={operator} required maxLength={100} /></label>
    <label className="mes-form-field">{noteLabel}<input name="note" maxLength={maxLength} required={required} /></label>
  </>;
}

export function DeviceDialog({ machine, target, operator, onSaved, onClose }) {
  const [events, loadError] = useRecords(machineUrl(machine.code));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const name = fields.get('operator').trim();
    setBusy(true);
    try {
      await api(machineUrl(machine.code), json('POST', {
        version: machine.version, status: target, operator: name, note: fields.get('note').trim(),
      }));
      onSaved(name);
      onClose();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  return <Modal visible title={machine.code + ' · ' + (deviceActions[target] || '设备记录')}
    footer={null} style={{ width: 'min(720px, 94vw)' }} onCancel={() => !busy && onClose()}>
    <div className="execution-dialog">
      <Messages error={error || loadError} />
      {target && <form onSubmit={submit}>
        <p>{machine.name}　{statuses[machine.status]} → {statuses[target]}
          {machine.task_status === 'running' && ' · 将阻断任务 #' + machine.task_id}</p>
        <div className="mes-form-grid">
          <OperatorFields operator={operator} noteLabel={target === 'idle' ? '处理结果' : '原因'} required maxLength={100} />
        </div>
        <div className="actions">
          <Button onClick={onClose} disabled={busy}>取消</Button>
          <Button type="primary" htmlType="submit" status={target === 'down' ? 'danger' : undefined}
            loading={busy}>{deviceActions[target]}</Button>
        </div>
      </form>}
      <div className="execution-history">
        <DataTable headers={['时间', '设备状态', '任务', '操作人', '备注']}
          rows={events.map(e => [localTime(e.created), statuses[e.previous] + ' → ' + statuses[e.status],
            e.task_id ? '#' + e.task_id : '—', e.operator, e.note || '—'])} />
      </div>
    </div>
  </Modal>;
}

export function TaskDialog({ item, operator, onSaved, onClose, onDevice, go }) {
  const [task, setTask] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState('');
  const path = '/production/tasks/' + item.id;
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api(path, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) {
        setTask(data);
        setTarget(data.transitions[0] || '');
      }
    }).catch(issue => { if (!controller.signal.aborted) setError(issue.message); });
    return () => controller.abort();
  }, [path, revision]);

  async function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const partQuantities = fields.getAll('part_quantity');
    const name = fields.get('operator').trim();
    setBusy(true);
    setError('');
    try {
      const updated = await api(path + '/events', json('POST', {
        version: task.version, status: target, operator: name, note: fields.get('note').trim(),
        quantity: fields.get('quantity') ? Number(fields.get('quantity')) : null,
        part_quantities: partQuantities.length ? partQuantities.map(Number) : null,
      }));
      onSaved(name);
      if (updated.collected_offcuts?.offcuts?.length) {
        setTask(updated);
        setTarget('');
      } else onClose();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  const stale = task && (item.version > task.version ||
    (item.version === task.version && item.blocked_reason !== task.blocked_reason));
  const reason = target === 'failed' ? '异常原因' : target === 'paused'
    ? task.status === 'failed' ? '异常处理结果' : '暂停原因' : '';
  const offcuts = task?.run_offcuts_collected && task?.receipt_parts.length
    ? task.run_offcuts.reduce((count, entry) => count + entry.quantity, 0) : 0;
  return <Modal visible footer={null} style={{ width: 'min(780px, 94vw)' }}
    title={'任务 #' + item.id + ' · ' + item.action} onCancel={() => !busy && onClose()}>
    <div className="execution-dialog">
      <Messages error={error || (stale && '状态已变化，请刷新任务')} />
      {(error || stale) && <Button disabled={busy} onClick={() => {
        setError('');
        setRevision(n => n + 1);
      }}>刷新任务</Button>}
      {task && <>
        <dl className="production-details">
          <dt>工件</dt><dd>{task.workpiece} · 工序 #{task.plan_id} · 第 {task.sequence} 道　<TaskStatus task={task} /></dd>
          <dt>工位</dt><dd>{task.station.code} · {task.station.name}　{task.station.machine_code}
            {task.station.destination_machine && ' → ' + task.station.destination_machine}</dd>
          <dt>加工对象</dt><dd>{task.target}</dd>
          <dt>任务指示</dt><dd>{task.instructions}　<MypxLink task={task} /></dd>
          {task.blocked_reason && <><dt>等待原因</dt><dd>{task.blocked_reason}</dd></>}
        </dl>
        {item.device_issue && <Button onClick={onDevice}>查看设备</Button>}
        {!!offcuts && <div className="actions">已收集 {offcuts} 块余料
          <Button onClick={() => { onClose(); go('offcuts'); }}>余料管理</Button>
        </div>}
        {!!target && !stale && <form key={task.version} onSubmit={submit}>
          {task.transitions.length > 1 && <div className="layer-controls">
            {task.transitions.map(state => <button key={state} type="button" disabled={busy}
              aria-pressed={target === state} onClick={() => { setTarget(state); setError(''); }}>
              {actionLabel(task.status, state)}
            </button>)}
          </div>}
          <div className="mes-form-grid">
            <OperatorFields operator={operator} noteLabel={reason || '备注'} required={!!reason} />
            {target === 'completed' && (task.receipt_parts.length ? task.receipt_parts.map(({ key, planned }) => {
              const [order, part, material, length, width, height] = key;
              return <label className="mes-form-field" key={JSON.stringify(key)}>
                {order} · {part} · {material} · {length} × {width} × {height}
                <span>合格件数 / {planned}</span>
                <input type="number" name="part_quantity" min="0" max={planned} step="1" required />
              </label>;
            }) : <label className="mes-form-field">实际产出<input type="number" name="quantity" min="0" step="1" /></label>)}
          </div>
          <div className="actions">
            <Button disabled={busy} onClick={onClose}>取消</Button>
            <Button type="primary" htmlType="submit" loading={busy} status={target === 'failed' ? 'danger' : undefined}>
              确认{actionLabel(task.status, target)}
            </Button>
          </div>
        </form>}
        {!!task.events.length && <div className="execution-history">
          <DataTable headers={['时间', '执行记录', '操作人', '产出', '备注']}
            rows={task.events.map((e, i) => {
              const prior = task.events[i - 1]?.status;
              const label = e.status === 'paused' && prior === 'blocked' ? '设备恢复 · 待复工'
                : actionLabel(prior, e.status) || taskLabels[e.status];
              return [localTime(e.created), label, e.operator, e.quantity ?? '—', e.note || '—'];
            }).reverse()} />
        </div>}
      </>}
    </div>
  </Modal>;
}
