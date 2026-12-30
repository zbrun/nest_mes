import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button, Tag } from '@arco-design/web-react';
import { RoutingCanvas } from '../routing-canvas.jsx';
import { statuses } from './MachineLedger.jsx';
import { W, H, connections, routeEdges } from './line-edges.js';
import { topologyDraft } from './line-stations.js';
import { buildTrial } from './production-flow.js';
import './production-flow.css';

const materialNames = ['原泡', '片材', '切块', '成品'];
const stamp = seconds => Math.floor(seconds / 60).toString().padStart(2, '0') + ':'
  + Math.floor(seconds % 60).toString().padStart(2, '0');
const center = n => [n.x + W / 2, n.y + H / 2];
const branch = i => String.fromCharCode(65 + i);
function layout(line) {
  const { stations } = topologyDraft(line);
  const left = Math.min(...stations.map(s => s.x)), top = Math.min(...stations.map(s => s.y));
  const nodes = stations.map(s => ({ ...s, x: s.x - left + 30, y: s.y - top + 30 }));
  const byCode = new Map(nodes.map(n => [n.code, n]));
  const edges = routeEdges(nodes, connections(nodes)).map(e => {
    const a = nodes[e.from], b = nodes[e.to];
    // Reuse the configured port elbows. Extend the bed to each machine's loading point.
    const path = 'M' + center(a).join(',') + ' L' + e.path.slice(1) + ' L' + center(b).join(',');
    const track = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    track.setAttribute('d', path);
    const length = track.getTotalLength();
    const point = t => track.getPointAtLength(t * length);
    return { path, from: a.code, to: b.code, both: e.both, point };
  });
  return { nodes, edges, byCode, width: Math.max(...nodes.map(n => n.x)) + W + 30,
    height: Math.max(...nodes.map(n => n.y)) + H + 30 };
}

function between(edge, segment) {
  if (!segment) return false;
  return (edge.from === segment.from && edge.to === segment.to) ||
    (edge.both && edge.from === segment.to && edge.to === segment.from);
}

const Belt = memo(function Belt({ edge, moving, reverse, marked, paused, speed }) {
  return <g className="prod-belt" data-from={edge.from} data-to={edge.to} data-marked={marked}
    data-running={moving && !paused} style={{ '--belt-time': .43 / speed + 's' }}>
    <path d={edge.path} className="bed-base" />
    <path d={edge.path} className="bed-sheet" />
    <path d={edge.path} className="bed-roller" style={{ animationDirection: reverse ? 'reverse' : 'normal' }} />

  </g>;
});

const Machinery = memo(function Machinery({ node }) {
  const flat = ['GHH', 'GROUP', 'HC', 'VK'].includes(node.kind);
  const store = node.kind === 'WCS', manual = node.kind === 'manual', sorting = node.model === 'manual-sort';
  return <g className="prod-apparatus">
    <rect x="3" y="30" width="168" height="78" rx="4" className="mach-frame" />
    <rect x="9" y="37" width="156" height="64" rx="1" className="mach-bed" />
    {Array.from({ length: 14 }, (_, i) => <path key={i} d={'M' + (16 + i * 11) + ' 39v60'} className="mach-slat" />)}
    {store ? <>
      {[15, 77, 139].map(x => <g key={x}>
        <rect className="mach-rail" x={x} y="32" width="20" height="10" rx="2" />
        <rect className="mach-rail" x={x} y="96" width="20" height="10" rx="2" />
      </g>)}
      <path className="mach-detail" d="M15 49h144M15 89h144" />
    </> : manual ? <>
      <path d="M12 41h150M12 97h150" className="mach-detail" />
      {sorting ? <path d="M42 47v44m45-44v44m45-44v44" className="mach-detail" />
        : <path d="M54 73a33 24 0 1 1 12 14m-11-2 11 2-1-11" className="mach-detail" />}
    </> : <>
      <path d="M12 44H162M12 94H162" className="mach-detail" />
      <g className="cut-bridge">
        <rect x="78" y="24" width="18" height="90" rx="3" className="mach-rail" />
        <path d={flat ? 'M79 37l15 64' : 'M87 32v74'} className="mach-detail" />
        <rect x="75" y="28" width="24" height="7" rx="1" className="mach-solid" />
        <rect x="75" y="103" width="24" height="7" rx="1" className="mach-solid" />
      </g>
    </>}
  </g>;
});

function Station({ node: n, device, here, incoming, selected, onSelect, trial, paused }) {
  const type = n.kind === 'WCS' ? 'store' : n.kind === 'manual' ? 'manual'
    : ['GHH', 'HC', 'GROUP', 'VK'].includes(n.kind) ? 'slice' : 'cut';
  const off = n.enabled === false || !device || ['down', 'maintenance'].includes(device.status);
  const state = n.enabled === false ? '停用' : !device ? '未绑定' : off ? statuses[device.status]
    : here?.action || (incoming ? '接料' : trial ? '待料' : statuses[device.status] || '待料');
  const name = n.code + ' · ' + n.name;
  const label = n.kind === 'manual' ? '人工' : n.model || n.kind;
  return <g transform={'translate(' + n.x + ' ' + n.y + ')'} role="button" tabIndex="0"
    aria-label={name + ' ' + label + ' ' + state} aria-pressed={selected} data-code={n.code}
    className="prod-station" data-type={type} data-off={off} data-busy={!!here || incoming}
    data-cutting={!!here && here.from === here.to && !paused} onClick={() => onSelect(n.code)}
    onKeyDown={e => { if (['Enter', ' '].includes(e.key)) { e.preventDefault(); onSelect(n.code); } }}>
    <title>{name} · {n.machine_code || '未绑定'} · {state}</title>
    <rect x="-4" y="-6" width={W + 8} height={H + 12} rx="6" className="mach-pick" />
    <Machinery node={n} />
    <text x={W / 2} y="16" textAnchor="middle" className="mach-title">{name.length > 14 ? name.slice(0, 13) + '…' : name}</text>
    <text x={W / 2} y="132" textAnchor="middle" className="mach-caption">{label} · {state}</text>
  </g>;
}

function Material({ item, graph }) {
  const { from, to, stage, progress, id } = item;
  const origin = graph.byCode.get(from);
  if (!origin) return null;
  const edge = to !== from && graph.edges.find(e => between(e, item));
  const [cx, cy] = center(origin);
  const { x, y } = edge ? edge.point(edge.from === from ? progress : 1 - progress) : { x: cx, y: cy };
  const name = id.length > 11 ? '…' + id.slice(-10) : id;
  const w = Math.max(62, name.length * 9 + 12);
  return <g className="prod-material" data-stage={stage} data-block={id} transform={'translate(' + x + ' ' + y + ')'}>
    <title>{id} · {materialNames[stage]} · {from === to ? item.action : from + ' → ' + to}</title>
    <rect x={-w / 2} y="-21" width={w} height="42" rx="4" />
    {stage >= 1 && <path d={'M-' + (w / 2 - 3) + ' -15h' + (w - 6) + 'M-' + (w / 2 - 3) + ' 15h' + (w - 6)} />}
    {stage === 2 && <path d="M0-21v6M0 15v6" />}
    {stage === 3 && <path d="M-21-20v40M21-20v40" />}
    <text y="6" textAnchor="middle">{name}</text>
  </g>;
}

function trialPosition(frame, t) {
  const segment = frame.segments.find(s => s.start <= t && t < s.end);
  return segment && { ...segment, id: frame.id, route: frame.route,
    progress: (t - segment.start) / (segment.end - segment.start) };
}

function livePosition(work, t) {
  const task = work.current;
  if (!task || !['running', 'paused', 'blocked', 'failed'].includes(task.status) ||
    (task.status === 'blocked' && !task.receipt_operator)) return;
  let stage = 0;
  for (const step of work.tasks) {
    if (step === task) break;
    if (/片切|分层/.test(step.action)) stage = Math.max(stage, 1);
    if (/立切|分宽|分段/.test(step.action)) stage = Math.max(stage, 2);
    if (/分拣|成品交接/.test(step.action)) stage = 3;
  }
  return { from: task.station_code, to: task.destination || task.station_code, stage, id: work.workpiece,
    action: ({ paused: '已暂停', failed: '任务异常', blocked: '任务阻塞' })[task.status] || task.action,
    still: task.status !== 'running', progress: task.status === 'running' ? (t % 3.5) / 3.5 : .5 };
}

function TrialLog({ trial, time, pieces, selected, select, seek }) {
  const complete = trial.frames.filter(f => f.segments.at(-1).end <= time).length;
  const events = trial.frames.flatMap(frame => frame.segments
    .filter(s => s.start <= time && (!selected || selected === s.from || selected === s.to))
    .map(s => ({ ...s, id: frame.id }))).sort((a, b) => b.start - a.start);
  return <aside className="shop-panel prod-feed">
    <div className="flow-title"><strong>物料跟踪</strong><span>{trial.routes.length} 路　已到终点 {complete} / {trial.frames.length}</span></div>
    <div className="flow-piece-list">
      {trial.frames.map(f => {
        const p = pieces.find(item => item.id === f.id);
        const done = f.segments.at(-1).end <= time;
        return <button type="button" className="flow-piece" key={f.id} data-in={!!p}
          onClick={() => { if (!p) seek(f.segments[0].start); select(p?.from || f.segments[0].from); }}>
          <b>{f.id}</b><span>{branch(f.route)} 路</span>
          <span>{p ? materialNames[p.stage] : done ? materialNames[f.segments.at(-1).stage] : '原泡'}</span>
          <strong>{p ? p.from === p.to ? p.from + ' · ' + p.action : p.from + ' → ' + p.to : done ? '已到终点' : '待上料'}</strong>
        </button>;
      })}
    </div>
    <div className="flow-title flow-record"><strong>{selected ? selected + ' 工序记录' : '流转记录'}</strong>
      {selected && <Button type="text" size="small" onClick={() => select('')}>全线记录</Button>}</div>
    <div className="flow-events">
      {events.map(e => <button type="button" key={e.id + '-' + e.start} onClick={() => seek(e.start + .05)}>
        <time>{stamp(e.start)}</time><b>{e.id}</b><span>{e.from === e.to ? e.from + '　' + e.action : e.from + ' → ' + e.to}</span>
      </button>)}
      {!events.length && <p>该工位暂未接料</p>}
    </div>
    <div className="prod-note">试运行只演示物料走向和工序顺序，不下发设备指令。点击记录可回看。</div>
  </aside>;
}

export function ProductionFlow({ line, machines, works, focus, selected, select, trialMode, active, children, device }) {
  // Keep the viewport stable across the five-second live status refresh.
  const [graph] = useState(() => layout(line));
  const host = useRef(null), view = useRef(null), callback = useRef(select);
  const [visual, setVisual] = useState(null);
  const [labels, showLabels] = useState(true);
  const [plan, setPlan] = useState(false);
  callback.current = select;
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const target = host.current;
    import('./muye/production-scene.mjs').then(({ createProductionScene }) => {
      if (cancelled) return;
      const scene = createProductionScene(target, line, code => callback.current(code));
      view.current = scene;
      setVisual(scene.info);
    }).catch(err => {
      if (cancelled) return;
      console.error('三维产线加载失败', err);
      target?.replaceChildren();
      setVisual({ failed: true });
    });
    return () => {
      cancelled = true;
      view.current?.dispose();
      view.current = null;
      setVisual(null);
    };
  }, [active, line.id, line.revision]);
  useEffect(() => {
    if (visual && view.current) {
      view.current.labels(labels);
      view.current.fit(plan);
    }
  }, [visual, plan]);
  const showMap = visual?.failed;
  const trial = useMemo(() => buildTrial(line, machines), [line, machines]);
  const [time, setTime] = useState(0);
  const elapsed = useRef(0);
  const [speed, setSpeed] = useState(1);
  const [paused, pause] = useState(false);
  const duration = trial.duration;
  const needsMotion = trialMode ? duration > 0 && !!visual && !visual?.missing?.length : works.some(w => w.current?.status === 'running');
  const running = active && needsMotion && !(trialMode && paused);
  useEffect(() => {
    if (!running) return;
    let frame, prev;
    function tick(now) {
      if (prev == null) prev = now;
      const delta = (now - prev) / 1000;
      if (delta >= .028) {
        elapsed.current += Math.min(delta, .12) * (trialMode ? speed : 1);
        if (trialMode && elapsed.current > duration + 1.5) elapsed.current = 0;
        setTime(elapsed.current);
        prev = now;
      }
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [running, speed, trialMode, duration]);
  function seek(t) { pause(true); elapsed.current = t; setTime(t); }
  const pieces = (trialMode ? trial.frames.map(f => trialPosition(f, time)) : works.map(w => livePosition(w, time))).filter(Boolean);
  const highlight = !trialMode && focus && { from: focus.station_code, to: focus.destination };
  useLayoutEffect(() => {
    if (active && visual && view.current) view.current.update({ pieces, machines, selected, focus: trialMode ? null : focus, trialMode });
  });
  const inspect = selected || highlight?.from;
  const physicalIssue = visual?.missing?.length ? '布置空间不足，请在产线设备中调整 ' + visual.missing.join('、') : '';
  const inputs = visual?.edges?.filter(e => e.to === inspect) || [];
  const outputs = visual?.edges?.filter(e => e.from === inspect) || [];
  const station = line.stations.find(n => n.code === inspect);
  function neighbours(links, incoming) {
    if (!links.length) return incoming ? '起点' : '终点';
    return links.map(e => {
      const code = incoming ? e.from : e.to;
      const name = line.stations.find(n => n.code === code)?.name;
      return <button key={code} type="button" className="routing-step" title={name} onClick={() => select(code)}>
        {code}{links.length === 1 && name && name.length <= 8 ? ' ' + name : ''}
      </button>;
    });
  }
  const refs = visual?.schematic || [];
  const generic = [...new Set(line.stations.filter(n => refs.includes(n.code) && n.kind !== 'manual').map(n => n.model || n.name))];

  return <div className="execution-layout prod-layout" data-trial={trialMode}>
    <div className="execution-line">
      <section className="shop-panel prod-flow">
        <div className="flow-title"><strong>{showMap ? '产线平面图' : '三维产线'}</strong>
          <span>{line.code} · V{line.revision}</span>
          {trialMode && <Tag color="orange">试运行</Tag>}
        </div>
        {!showMap && <div className="prod-views">
          <Button size="small" onClick={() => setPlan(!plan)}>{plan ? '斜视' : '俯视'}</Button>
          <Button size="small" onClick={() => { showLabels(!labels); view.current?.labels(!labels); }}>{labels ? '隐藏标注' : '显示标注'}</Button>
          <Button size="small" aria-label="缩小" onClick={() => view.current?.zoom(.8)}>−</Button>
          <Button size="small" aria-label="放大" onClick={() => view.current?.zoom(1.25)}>＋</Button>
          <Button size="small" onClick={() => view.current?.fit(plan)}>复位</Button>
        </div>}
        {!showMap && <div className="prod-world" ref={host}>
          {!visual && <p role="status">正在装配产线设备…</p>}
        </div>}
        {showMap && <RoutingCanvas graph={graph} label="生产执行产线拓扑" fitOnResize>
          <svg width={graph.width} height={graph.height} className="prod-map" aria-label={line.name}>
            {graph.edges.map(e => {
              const moving = pieces.find(p => between(e, p));
              return <Belt key={e.from + '-' + e.to} edge={e} moving={!!moving && !moving.still}
                reverse={!!moving && moving.from !== e.from} marked={between(e, highlight) || !!moving}
                paused={!running} speed={speed} />;
            })}
            {graph.nodes.map(n => {
              const here = pieces.find(p => p.from === n.code);
              const incoming = pieces.some(p => p.to === n.code && p.from !== n.code);
              return <Station key={n.code} node={n} device={machines[n.machine_code]} here={here}
                incoming={incoming} selected={selected === n.code || highlight?.from === n.code || highlight?.to === n.code}
                trial={trialMode} paused={!running || here?.still} onSelect={select} />;
            })}
            {pieces.map(p => <Material key={p.id} item={p} graph={graph} />)}
          </svg>
        </RoutingCanvas>}
        {trialMode && !trial.issue && !physicalIssue && <div className="flow-playbar">
          <Button type="primary" size="small" onClick={() => pause(!paused)}>{paused ? '继续' : '暂停'}</Button>
          <Button size="small" onClick={() => { seek(0); pause(false); }}>重播</Button>
          <time>{stamp(Math.min(time, duration))} / {stamp(duration)}</time>
          <input aria-label="试运行进度" type="range" min="0" max={duration} step=".05"
            value={Math.min(time, duration)} onChange={e => seek(Number(e.target.value))} />
          {[1, 2, 5].map(n => <button type="button" key={n} aria-pressed={speed === n} onClick={() => setSpeed(n)}>{n}×</button>)}
        </div>}
        <div className="flow-legend machine-info">
          {showMap ? <small>三维显示不可用，已切换平面图。</small> : station ? <>
            <b>{station.code} · {station.name}</b>
            <span className="port-in">进料　{neighbours(inputs, true)}</span>
            <span className="port-out">出料　{neighbours(outputs, false)}</span>
            <button type="button" className="routing-step" onClick={() => select('')}>查看全线</button>
          </> : <>
            <span className="port-in">进料</span><span className="port-out">出料</span>
            <span>点设备看进出料口，拖动旋转</span>
          </>}
          <small>{physicalIssue || (trialMode && trial.issue ? trial.issue : [
            (station ? refs.includes(station.code) ? '设备结构示意' : '' : generic.length ? generic.join('、') + ' 为结构示意' : ''),
            trialMode ? '按配置试跑' : '位置按任务示意'
          ].filter(Boolean).join(' · '))}</small>
        </div>
      </section>
      {!trialMode && device}
    </div>
    {trialMode && !trial.issue && !physicalIssue ? <TrialLog trial={trial} pieces={pieces} time={time} selected={selected} select={select} seek={seek} /> : children}
  </div>;
}
