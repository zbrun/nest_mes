import { useEffect, useRef } from 'react';
import { Button, Tag } from '@arco-design/web-react';
import { colors, kinds, statuses } from '../components/MachineLedger.jsx';
import { TaskStatus } from './ExecutionDialogs.jsx';
import { nextStations, taskLabels, workOnLine, workSteps } from './execution.js';
import './shift-topology.css';

function StationList({ line, machines, selected, onPick }) {
  return <div className="current-tasks">
    <table aria-label="产线工位与设备">
      <thead><tr><th>工位 / 机型</th><th>设备编号</th><th>下一站</th><th>设备状态</th></tr></thead>
      <tbody>{line.stations.map((s, index) => {
        const device = machines[s.machine_code];
        const next = nextStations(line.stations, index);
        const held = device?.status === 'idle' && device.task_id;
        const status = s.enabled === false ? '停用' : held ? taskLabels[device.task_status] || '任务占用'
          : statuses[device?.status] || (s.machine_code ? '未知' : '未绑定');
        const color = s.enabled === false ? 'gray' : held ? 'orange' : colors[device?.status];
        return <tr key={s.code} data-current={selected === s.code} onClick={() => onPick({ stationCode: s.code })}>
          <td><button type="button" className="routing-step">{s.code} · {s.name}</button>
            <small>{s.model === 'manual-sort' ? '人工分拣' : s.kind === 'manual' ? '人工工位' : s.model || kinds[s.kind] || '—'}</small></td>
          <td>{s.machine_code || '—'}</td>
          <td>{next.length ? next.join('、') : '末站'}</td>
          <td><Tag color={color}>{status}</Tag>
            {['maintenance', 'down'].includes(device?.status) && <small>{device.reason}</small>}</td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

function StepList({ rows, stations, focus, onPick }) {
  const selectedRow = useRef(null);
  useEffect(() => {
    const tr = selectedRow.current;
    if (!tr) return;
    const table = tr.closest('.current-tasks');
    const top = tr.getBoundingClientRect().top - table.getBoundingClientRect().top;
    if (top < 38 || top + tr.offsetHeight > table.clientHeight) table.scrollTop += top - 52;
  }, [focus?.work.id, focus?.task.sequence, rows.length]);
  return <div className="current-tasks">
    <table aria-label="产线工序与设备">
      <thead><tr><th>工件 / 步骤</th><th>工位 / 设备编号</th><th>工序</th><th>状态</th><th>最近回执人</th></tr></thead>
      <tbody>{rows.map(row => {
        const { task, work } = row;
        const destination = task.station?.destination_machine || stations.find(s => s.code === task.destination)?.machine_code;
        return <tr key={work.id + '-' + task.sequence} ref={row === focus ? selectedRow : null}
          data-current={row === focus} onClick={() => onPick(row)}>
          <td><button type="button" className="routing-step">{work.workpiece}</button>
            <small>#{work.id} / 第 {task.sequence} 步</small></td>
          <td>{task.station_code}{task.destination && ' → ' + task.destination}
            <small>{task.machine_code}{task.destination && ' → ' + destination}</small></td>
          <td>{task.action}<small>{task.target}</small></td>
          <td><TaskStatus task={task} /></td>
          <td>{task.receipt_operator || '—'}</td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

export function ExecutionList({ line, items, work, machines, selected, picked, onPick, choose, go }) {
  if (work) return null;
  if (!line?.stations.length) return <section className="shop-panel execution-empty">
    {line ? '此产线尚未配置工位' : '暂无可用产线'}
    <Button onClick={() => go('lines')}>查看产线设备</Button>
  </section>;
  const works = workOnLine(items, line);
  const station = line.stations.find(s => s.code === selected);
  const rows = workSteps(works, station?.code);
  const running = rows.filter(r => r.task.status === 'running').length;
  const complete = rows.filter(r => r.task.status === 'completed').length;
  const focus = rows.find(r => picked?.work?.id === r.work.id && picked.task.sequence === r.task.sequence)
    || rows.find(r => r.task.status === 'running') || rows.find(r => r.work.current === r.task) || rows[0];
  const hidden = items.filter(w => w.line_id === line.id).length - works.length;
  const target = focus?.work;
  const title = rows.length ? (station ? station.code + ' 关联工序' : '全线工序') : '工位与设备';
  return <section className="shop-panel execution-tasks execution-list">
    <div className="shop-toolbar">
      <strong>{title}</strong>
      {station && <Button size="small" type="text" onClick={() => onPick({ stationCode: '' })}>查看全线</Button>}
      <div className="actions">
        <Button size="small" onClick={() => go('routing', target
          ? { lineView: true, planId: target.id, batchId: target.batch_id }
          : { lineView: true, lineId: line.id })}>{target ? '查看工序' : '编排工序'}</Button>
        {target && <Button type="primary" size="small" onClick={() => choose({
          lineId: line.id, planId: target.id, runId: target.runId,
        })}>进入工件</Button>}
      </div>
    </div>
    {focus ? <>
      <div className="execution-list-summary">
        <span>{new Set(rows.map(r => r.work.id)).size} 个工件</span>
        <span>已完成 {complete} / {rows.length} 步</span>
        <span>执行中 {running} 步</span>
      </div>
      <div className="execution-list-focus">
        <b>{target.workpiece}　第 {focus.task.sequence} 步　{focus.task.action}</b>
        <span>{focus.task.blocked_reason || focus.task.instructions || focus.task.target}</span>
      </div>
      <StepList rows={rows} stations={line.stations} focus={focus} onPick={onPick} />
    </> : <>
      <div className="execution-list-summary">
        <span>{station && works.length ? station.code + ' 当前没有关联工序' : '当前产线暂无匹配工件'}</span>
        <span>{line.stations.length} 个工位</span>
        <span>已绑定 {line.stations.filter(s => s.machine_code).length} 台设备</span>
      </div>
      <StationList line={line} machines={machines} selected={selected} onPick={onPick} />
    </>}
    <div className="execution-list-note">
      {hidden > 0 && <span>已排除 {hidden} 个旧版或不匹配的工序方案。</span>}
      {rows.length ? '转送任务可从收发两端查看。回执人仅表示最后一次操作记录。' : '点击工位可在拓扑图中定位设备。'}
    </div>
  </section>;
}
