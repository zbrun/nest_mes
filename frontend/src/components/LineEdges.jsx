import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@arco-design/web-react';
import { Conveyor } from './Conveyor.jsx';
import { canRewire, hasLink, linkFor, outside, port, portPath, routeEdges } from './line-edges.js';

const label = n => n.code + ' · ' + n.name;

const sides = { top: '上', right: '右', bottom: '下', left: '左' };

export function StationPorts({ enabled, connect }) {
  return <span className="station-ports" aria-hidden="true">
    {Object.entries(sides).map(([side, name]) => <i key={side}>
      <b data-port={side} title={name + '侧传送带接口'} onClick={enabled ? event => {
        event.stopPropagation();
        connect(side);
      } : undefined} />
    </i>)}
  </span>;
}

export function WirePreview({ wire, mode, nodes, scale, viewport }) {
  const [path, setPath] = useState('');
  const preview = useRef(null);
  useLayoutEffect(() => {
    const el = viewport.current;
    const svg = preview.current;
    const source = nodes[wire.index];
    const origin = port(source, wire.side);
    const stub = outside(origin, wire.side, 32 / scale);
    const horizontal = origin.y === stub.y;
    function draw(event) {
      const handle = event?.target.closest('[data-port]');
      const index = handle ? Number(handle.closest('[data-station]').dataset.station) : -1;
      if (index >= 0 && index !== wire.index) {
        setPath(portPath(source, nodes[index], [wire.side, handle.dataset.port]));
        return;
      }
      const rect = svg.getBoundingClientRect();
      const x = event ? (event.clientX - rect.left) / scale : stub.x;
      const y = event ? (event.clientY - rect.top) / scale : stub.y;
      const start = 'M' + origin.x + ',' + origin.y + ' L' + stub.x + ',' + stub.y;
      const tail = horizontal ? ' V' + y + ' H' + x : ' H' + x + ' V' + y;
      setPath(start + (event && Math.hypot(x - origin.x, y - origin.y) * scale > 20 ? tail : ''));
    }
    draw();
    el.addEventListener('pointermove', draw);
    return () => el.removeEventListener('pointermove', draw);
  }, [wire, nodes, scale, viewport]);
  return <svg ref={preview} className="wire-preview" width="1" height="1" aria-hidden="true" style={{ transform: 'scale(' + scale + ')' }}>
    <Conveyor path={path} active both={mode === 'both'} reverse={mode === 'to'} running={mode !== 'both'} />
  </svg>;
}

export function EdgeMap({ nodes, edges, width, height, graph, active, pick }) {
  const routes = routeEdges(nodes, edges);
  const chosen = e => (e.from === active?.from && e.to === active?.to)
    || (e.both && e.from === active?.to && e.to === active?.from);
  return <svg width={width} height={height} aria-label="工位传送带">
    {routes.sort((a, b) => Number(chosen(a)) - Number(chosen(b))).map(e => {
      const { from, to, path, both } = e;
      if (!graph) return <Conveyor key={from} path={path} muted />;
      const name = (both ? '双向传送带 ' : '单向传送带 ') + nodes[from].code + (both ? ' ↔ ' : ' → ') + nodes[to].code;
      return <g className="line-edge" key={from + '-' + to} role="button" aria-label={name}
        tabIndex={0} aria-pressed={chosen(e)} onClick={() => pick({ from, to })}
        onKeyDown={event => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          pick({ from, to });
        }}>
        <title>{name}</title>
        <path d={path} className="edge-hit" />
        <Conveyor path={path} both={both} active={chosen(e)} running={chosen(e) && !both} />
      </g>;
    })}
  </svg>;
}

export function EdgeInspector({ nodes, edge, editable, change, close }) {
  const { from, to } = edge;
  const both = edge.both;
  return <aside className="line-properties">
    <div className="mes-card-header">
      <strong>{editable ? '编辑传送带' : '传送带详情'}</strong>
      <Button size="small" onClick={() => close(from)}>返回工位</Button>
    </div>
    {['from', 'to'].map(key => <label key={key}>{key === 'from' ? '起点' : '终点'}
      <select disabled={!editable} value={edge[key]} onChange={event => change({ ...edge, [key]: Number(event.target.value) })}>
        {nodes.map((n, i) => {
          const next = { ...edge, [key]: i };
          return <option key={i} value={i} disabled={i !== edge[key] && !canRewire(nodes, next)}>
            {label(n)}
          </option>;
        })}
      </select>
    </label>)}
    <label>输送方向
      <select disabled={!editable} value={both ? 'both' : 'single'}
        onChange={event => change({ from, to, both: event.target.value === 'both' })}>
        <option value="single">单向 · {nodes[from].code} → {nodes[to].code}</option>
        <option value="both">双向 · {nodes[from].code} ↔ {nodes[to].code}</option>
      </select>
    </label>
    {editable && <div className="actions">
      {!both && <Button onClick={() => change({ from: to, to: from })}>反转方向</Button>}
      <Button status="danger" onClick={() => change(null)}>删除传送带</Button>
    </div>}
    <div className="line-outputs">
      <button type="button" className="routing-step" onClick={() => close(from)}>查看起点 · {nodes[from].code}</button>
      <button type="button" className="routing-step" onClick={() => close(to)}>查看终点 · {nodes[to].code}</button>
    </div>
  </aside>;
}

export function LinkPanel({ nodes, selected, select, mode, setMode, edit }) {
  const outgoing = mode === 'from', both = mode === 'both';
  return <aside className="line-properties">
    <div className="mes-card-header">
      <strong>铺设传送带</strong>
      <Button type="primary" size="small" onClick={() => setMode(null)}>完成</Button>
    </div>
    <label>输送方向
      <select value={mode} onChange={event => setMode(event.target.value)}>
        <option value="from">单向 · 固定起点，向下游分流</option>
        <option value="to">单向 · 固定终点，从上游汇入</option>
        <option value="both">双向 · 可往返输送</option>
      </select>
    </label>
    <p className="conveyor-hint">点击目标工位或勾选下方列表。也可依次点击两个工位边缘的接口，指定传送带位置。</p>
    <label>{both ? '当前工位' : outgoing ? '起点' : '终点'}
      <select value={selected} onChange={event => select(Number(event.target.value))}>
        {nodes.map((n, i) => <option key={i} value={i}>{label(n)}</option>)}
      </select>
    </label>
    <div className="line-outputs">
      <strong>{both ? '双向输送工位' : outgoing ? '下游工位' : '上游工位'} · 多选</strong>
      {nodes.map((n, i) => {
        if (i === selected) return null;
        const edge = linkFor(mode, selected, i);
        const checked = hasLink(nodes, edge);
        return <label key={i} className="link-option">
          <input type="checkbox" checked={checked} onChange={() => checked ? edit(edge, null) : edit(null, edge)} />
          {label(n)}
        </label>;
      })}
    </div>
  </aside>;
}

export function StationEdges({ nodes, selected, edges, pick, select, start }) {
  return ['from', 'to'].map(key => {
    const outgoing = key === 'from';
    const list = edges.filter(e => e[key] === selected);
    return <div className="line-outputs" key={key}>
      <div>
        <strong>{outgoing ? '下游' : '上游'}工位（{list.length}）</strong>
        {start && <Button size="mini" onClick={() => start(key)}>{outgoing ? '添加分流' : '添加汇入'}</Button>}
      </div>
      {list.map(edge => {
        const i = outgoing ? edge.to : edge.from;
        return <div key={i}>
          <button type="button" className="routing-step" onClick={() => select(i)}>{label(nodes[i])}</button>
          <Button size="mini" type="text" onClick={() => pick(edge)}>{start ? '编辑传送带' : '查看传送带'}</Button>
        </div>;
      })}
    </div>;
  });
}
