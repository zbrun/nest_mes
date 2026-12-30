import { memo, useMemo } from 'react';
import { useRecords } from '../api.js';
import { Messages } from '../ui.jsx';
import { RoutingCanvas } from '../routing-canvas.jsx';
import { MachineImage, kinds, statuses } from './MachineLedger.jsx';
import { FoamIsometric } from './FoamIsometric.jsx';
import { Conveyor } from './Conveyor.jsx';
import { connections, routeEdges, W, H } from './line-edges.js';
import { topologyDraft } from './line-stations.js';
import './line-topology.css';

function mapLayout(line) {
  const { stations } = topologyDraft(line);
  const left = Math.min(...stations.map(n => n.x));
  const top = Math.min(...stations.map(n => n.y));
  const nodes = stations.map(n => ({ ...n, x: n.x - left + 28, y: n.y - top + 28 }));
  const width = Math.max(...nodes.map(n => n.x)) + W + 28;
  const height = Math.max(...nodes.map(n => n.y)) + H + 28;
  const edges = routeEdges(nodes, connections(nodes));
  return { nodes, edges, width, height };
}

const testBlock = {
  size: [600, 500, 200],
  parts: [{ x: 0, y: 0, z: 0, l: 600, w: 500, top: 200, fill: '#e6ac52' }],
};

export const TaskTopology = memo(function TaskTopology({
  line, tasks, selected, onSelect, active, liveMachines, current, running, finished, trial, picture,
}) {
  const [models, modelError] = useRecords('/mes/machine-models', active);
  const [machines, machineError] = useRecords('/mes/machines', active && !liveMachines && !trial);
  const graph = useMemo(() => mapLayout(line), [line]);
  const { nodes, edges, width, height } = graph;
  const used = new Set(tasks.map(t => t.station_code));
  const moves = tasks.filter(t => t.destination);
  const linked = (a, b) => moves.some(t => t.station_code === a && t.destination === b);
  const match = (a, b) => current?.station_code === a && current.destination === b;
  const belts = edges.map(edge => {
    const a = nodes[edge.from].code, b = nodes[edge.to].code;
    const reverse = edge.both && match(b, a);
    return { ...edge, reverse, moving: reverse || match(a, b), used: linked(a, b) || (edge.both && linked(b, a)) };
  });
  const transfer = belts.find(e => e.moving);
  return <section className="shop-panel task-topology">
    <div className="shop-toolbar">
      <strong>{liveMachines ? '设备状态' : line.name || '产线预览'}</strong>
      <span>{line.code}{line.revision && ' · V' + line.revision}</span>
    </div>
    <RoutingCanvas graph={graph} label="产线拓扑画布" fitOnResize>
      <div className="line-map" style={{ width, height }}>
        <svg width={width} height={height} aria-label="工位传送带">
          {belts.map(({ from, to, path, both, reverse, moving, used }) =>
            <Conveyor key={from + '-' + to} path={path} both={both && !moving} reverse={reverse}
              active={moving || (!current && used)} running={moving && running} muted={!used} />)}
        </svg>
        {nodes.map(node => {
          const model = models.find(m => m.model === node.model);
          const machine = liveMachines?.[node.machine_code] || machines.find(m => m.code === node.machine_code);
          const status = node.enabled === false ? '停用' : { down: '故障停机', maintenance: '维护中' }[machine?.status];
          const live = liveMachines && (machine?.status === 'idle' && machine.task_id
            ? { paused: '任务暂停', failed: '任务异常', blocked: '任务阻塞' }[machine.task_status]
            : statuses[machine?.status]);
          const caption = node.kind === 'manual' ? model?.name || kinds.manual : node.model || kinds[node.kind];
          const here = current?.station_code === node.code;
          const incoming = current?.destination === node.code;
          const action = here ? finished ? '已完成' : current.action : incoming ? '等待接料' : null;
          const showFoam = here && picture && !transfer;
          const description = status || live || action || caption;
          return <button key={node.code} type="button" className="line-node"
            aria-pressed={selected === node.code} data-off={!!status} data-linked={used.has(node.code)}
            data-state={liveMachines && machine?.status} data-code={node.code} data-here={here} data-incoming={incoming}
            aria-label={[node.code, node.name, description].join(' · ')}
            style={{ left: node.x, top: node.y, width: W, height: H }}
            title={[node.code, node.name, node.machine_code].filter(Boolean).join(' · ')}
            onClick={() => onSelect(node.code)}>
            <strong>{node.code} · {node.name}</strong>
            {showFoam ? <FoamIsometric picture={picture} className="station-foam" aria-hidden="true" />
              : <MachineImage spec={model} kind={node.kind} />}
            <span>{description}</span>
            {here && <i aria-hidden="true" className="sim-station-progress" />}
          </button>;
        })}
        {transfer && !finished && <div className="travelling-foam" data-reverse={transfer.reverse}
          aria-hidden="true" style={{ offsetPath: 'path("' + transfer.path + '")' }}>
          <FoamIsometric picture={picture || testBlock} />
        </div>}
      </div>
    </RoutingCanvas>
    <Messages error={modelError || machineError} />
  </section>;
});
