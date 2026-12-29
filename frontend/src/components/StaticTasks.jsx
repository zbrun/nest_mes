import { useId, useEffect, useMemo, useState } from 'react';
import { Tag } from '@arco-design/web-react';
import { api, json, useRecords } from '../api.js';
import { ActionButton, Messages } from '../ui.jsx';
import { RoutingCanvas } from '../routing-canvas.jsx';
import { MachineImage, kinds, statuses } from './MachineLedger.jsx';
import { connections, routeEdges, W, H } from './line-edges.js';
import { topologyDraft } from './line-stations.js';
import './line-topology.css';

export function useLineCheck(plan, line, active) {
  const [report, setReport] = useState(null);
  const payload = useMemo(() => !plan || !line || !active ? null : ({
    job_id: plan.job_id, foam_index: plan.foam_index, steps: plan.steps,
    line_id: line.id, line_revision: line.revision,
  }), [plan, line, active]);
  useEffect(() => {
    if (!payload) return;
    const controller = new AbortController();
    const { signal } = controller;
    api('/routing/check', { ...json('POST', payload), signal })
      .then(result => { if (!signal.aborted) setReport({ payload, result }); })
      .catch(error => { if (!signal.aborted) setReport({ payload, result: { issues: [error.message], tasks: [] } }); });
    return () => controller.abort();
  }, [payload]);
  const result = payload && report?.payload === payload ? report.result : null;
  return { payload, result, passed: Boolean(result?.tasks.length && !result.issues.length) };
}

function mapLayout(line) {
  const { stations } = topologyDraft(line);
  const left = Math.min(...stations.map(n => n.x));
  const top = Math.min(...stations.map(n => n.y));
  const nodes = stations.map(n => ({ ...n, x: n.x - left + 22, y: n.y - top + 22 }));
  const width = Math.max(...nodes.map(n => n.x)) + W + 22;
  const height = Math.max(...nodes.map(n => n.y)) + H + 22;
  const edges = routeEdges(nodes, connections(nodes));
  return { nodes, edges, width, height };
}

export function TaskTopology({ line, tasks, selected, onSelect, active, liveMachines }) {
  const [models, modelError] = useRecords('/mes/machine-models', active);
  const [machines, machineError] = useRecords('/mes/machines', active && !liveMachines);
  const graph = useMemo(() => mapLayout(line), [line.id, line.revision]);
  const { nodes, edges, width, height } = graph;
  const arrow = useId();
  const used = new Set(tasks.map(t => t.station_code));
  const moves = new Set(tasks.filter(t => t.destination).map(t => JSON.stringify([t.station_code, t.destination])));
  const linked = (a, b) => moves.has(JSON.stringify([nodes[a].code, nodes[b].code]));
  return <section className="shop-panel task-topology">
    <div className="shop-toolbar">
      <strong>{liveMachines ? '设备状态' : '产线拓扑'}</strong>
      <span>{line.code} · V{line.revision}</span>
    </div>
    <RoutingCanvas graph={graph} label="产线拓扑画布" fitOnResize>
      <div className="line-map" style={{ width, height }}>
        <svg width={width} height={height} aria-label="工位连线">
          <defs>{['normal', 'used'].map(state =>
            <marker key={state} id={arrow + state} markerWidth="10" markerHeight="10" refX="10" refY="5"
              orient="auto-start-reverse" markerUnits="userSpaceOnUse">
              <path d="M0 0L10 5L0 10Z" fill={state === 'used' ? 'var(--teal)' : 'var(--muted)'} />
            </marker>)}</defs>
          {edges.map(({ from, to, path, both }) => {
            const forward = linked(from, to), backward = both && linked(to, from);
            const marker = highlight => 'url(#' + arrow + (highlight ? 'used' : 'normal') + ')';
            return <path key={from + '-' + to} d={path} fill="none" strokeWidth={forward || backward ? 3 : 2}
              stroke={forward || backward ? 'var(--teal)' : 'var(--muted)'}
              strokeDasharray={nodes[from].outputs == null ? '5 4' : undefined}
              markerStart={both ? marker(backward) : undefined} markerEnd={marker(forward)} />;
          })}
        </svg>
        {nodes.map(node => {
          const model = models.find(m => m.model === node.model);
          const machine = liveMachines?.[node.machine_code] || machines.find(m => m.code === node.machine_code);
          const status = !node.enabled ? '停用' : { down: '故障停机', maintenance: '维护中' }[machine?.status];
          const live = liveMachines && (machine?.status === 'idle' && machine.task_id
            ? { paused: '任务暂停', failed: '任务异常', blocked: '任务阻塞' }[machine.task_status]
            : statuses[machine?.status]);
          const caption = node.kind === 'manual' ? model?.name || kinds.manual : node.model || kinds[node.kind];
          return <button key={node.code} type="button" className="line-node"
            aria-pressed={selected === node.code} data-off={!!status} data-linked={used.has(node.code)}
            data-state={liveMachines && machine?.status} data-code={node.code}
            aria-label={[node.code, node.name, status || live || caption].join(' · ')}
            style={{ left: node.x, top: node.y, width: W, height: H }}
            title={[node.code, node.name, node.machine_code].filter(Boolean).join(' · ')}
            onClick={() => onSelect(node.code)}>
            <strong>{node.code} · {node.name}</strong>
            <MachineImage spec={model} kind={node.kind} />
            <span>{status || live || caption}</span>
          </button>;
        })}
      </div>
    </RoutingCanvas>
    <Messages error={modelError || machineError} />
  </section>;
}

export function StaticTasks({ report, line, plan, recheck, onOpen, go, busy, historical, changed, active }) {
  const [selected, setSelected] = useState('');
  const tasks = report?.tasks || [];
  const failed = report?.issues.length > 0;
  const path = tasks.map(t => t.station_code).filter((code, i, list) => code !== list[i - 1]);
  const station = line?.stations.find(n => n.code === selected);
  const visible = station ? tasks.filter(t => t.station_code === selected) : tasks;
  const canMap = line?.stations.length && (!historical || report?.revision === line.revision);
  return <div className="routing-line-view">
    {canMap ? <TaskTopology line={line} tasks={tasks} selected={selected} active={active}
      onSelect={code => setSelected(selected === code ? '' : code)} /> : null}
    <section className="shop-panel static-routing">
      <div className="shop-toolbar">
        <strong>静态任务</strong>
        {historical ? <Tag>历史版本</Tag> : !line ? <Tag color="orange">请选择拓扑产线</Tag>
          : !plan ? <Tag>请选择已核对排料</Tag> : !report ? <Tag>正在自检…</Tag>
          : failed ? <Tag color="red">自检未通过</Tag> : <Tag color="green">自检通过 · {tasks.length} 项</Tag>}
        {plan && <span>工件 N-{plan.job_id}-{plan.foam_index + 1}</span>}
        {!historical && <div className="shop-actions">
          <ActionButton type="button" size="small" className="secondary" onClick={recheck} disabled={busy}>重新自检</ActionButton>
          <ActionButton type="button" size="small" className="secondary" onClick={() => go('lines')}>产线设备</ActionButton>
        </div>}
      </div>
      {failed && <ul role="alert">{report.issues.map((reason, i) => <li key={i}>{reason}</li>)}</ul>}
      {changed && !failed && <p>当前产线与已存工序的静态任务不一致，请重新生成工序。</p>}
      {historical && !canMap && <p>该版本未保留对应的拓扑图。</p>}
      {station && <div className="static-filter">
        <strong>{station.code} · {station.name}</strong><span>{station.machine_code}</span>
        <button type="button" className="routing-step" onClick={() => setSelected('')}>全部工位</button>
      </div>}
      {!!tasks.length && <>
        {!station && <div className="static-path">{path.join(' → ')}</div>}
        {!visible.length ? <p>该工位没有静态任务。</p> : <div className="static-task-table current-tasks">
          <table aria-label="静态任务"><thead><tr>
            {['序号', '前置', '工位 / 设备', '动作', '对象 / 任务指示', '刀位'].map(label => <th key={label}>{label}</th>)}
          </tr></thead><tbody>
            {visible.map(t => <tr key={t.sequence}>
              <td>{t.sequence}</td><td>{t.predecessor ?? '—'}</td>
              <td>{t.station_code} · {t.station_name}<small>{t.machine_code}</small></td>
              <td>{t.action}</td><td>{t.target}<small>{t.instructions}</small></td>
              <td>{t.preview_index == null || historical ? '—' :
                <button type="button" className="routing-step" onClick={() => onOpen(t.step_index, t.preview_index, t.group_index)}>查看</button>}</td>
            </tr>)}
          </tbody></table>
        </div>}
      </>}
    </section>
  </div>;
}
