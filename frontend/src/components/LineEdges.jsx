import { useLayoutEffect, useRef } from 'react';
import { Button } from '@arco-design/web-react';
import { canRewire, hasLink, linkFor, outside, port, portPath, routeEdges } from './line-edges.js';

const label = n => n.code + ' · ' + n.name;

const sides = { top: '上', right: '右', bottom: '下', left: '左' };

export function StationPorts({ enabled, connect }) {
  return <span className="station-ports" aria-hidden="true">
    {Object.entries(sides).map(([side, name]) => <i key={side}>
      <b data-port={side} title={name + '连接点'} onClick={enabled ? event => {
        event.stopPropagation();
        connect(side);
      } : undefined} />
    </i>)}
  </span>;
}

export function WirePreview({ wire, mode, nodes, scale, viewport }) {
  const path = useRef(null);
  useLayoutEffect(() => {
    const el = viewport.current;
    const line = path.current;
    const source = nodes[wire.index];
    const origin = port(source, wire.side);
    const stub = outside(origin, wire.side, 32 / scale);
    const horizontal = origin.y === stub.y;
    function draw(event) {
      const handle = event?.target.closest('[data-port]');
      const index = handle ? Number(handle.closest('[data-station]').dataset.station) : -1;
      if (index >= 0 && index !== wire.index) {
        line.setAttribute('d', portPath(source, nodes[index], [wire.side, handle.dataset.port]));
        return;
      }
      const rect = line.ownerSVGElement.getBoundingClientRect();
      const x = event ? (event.clientX - rect.left) / scale : stub.x;
      const y = event ? (event.clientY - rect.top) / scale : stub.y;
      const start = 'M' + origin.x + ',' + origin.y + ' L' + stub.x + ',' + stub.y;
      const tail = horizontal ? ' V' + y + ' H' + x : ' H' + x + ' V' + y;
      line.setAttribute('d', start + (event && Math.hypot(x - origin.x, y - origin.y) * scale > 20 ? tail : ''));
    }
    draw();
    el.addEventListener('pointermove', draw);
    return () => el.removeEventListener('pointermove', draw);
  }, [wire, nodes, scale, viewport]);
  return <svg className="wire-preview" width="1" height="1" aria-hidden="true" style={{ transform: 'scale(' + scale + ')' }}>
    <path ref={path} fill="none" stroke="var(--teal)" strokeWidth="2.5"
      markerStart={mode !== 'from' ? 'url(#line-highlight)' : undefined}
      markerEnd={mode !== 'to' ? 'url(#line-highlight)' : undefined} />
  </svg>;
}

export function EdgeMap({ nodes, edges, width, height, graph, active, pick }) {
  const routes = routeEdges(nodes, edges);
  const chosen = e => (e.from === active?.from && e.to === active?.to)
    || (e.both && e.from === active?.to && e.to === active?.from);
  return <svg width={width} height={height} aria-label="工位连线">
    <defs>
      {['line-arrow', 'line-highlight'].map(id =>
        <marker key={id} id={id} markerWidth="10" markerHeight="10" refX="10" refY="5" orient="auto-start-reverse" overflow="visible" markerUnits="userSpaceOnUse">
          <path d="M0 0 L10 5 L0 10Z" fill={id === 'line-highlight' ? 'var(--teal)' : 'var(--muted)'} />
        </marker>)}
    </defs>
    {routes.sort((a, b) => Number(chosen(a)) - Number(chosen(b))).map(e => {
      const { from, to, path, both } = e;
      if (!graph) return <path key={from} d={path} fill="none" stroke="var(--muted)" strokeWidth="1.5" strokeDasharray="5 4" />;
      const name = nodes[from].code + (both ? ' ↔ ' : ' → ') + nodes[to].code;
      return <g className="line-edge" key={from + '-' + to} role="button" aria-label={name}
        tabIndex={0} aria-pressed={chosen(e)} onClick={() => pick({ from, to })}
        onKeyDown={event => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          pick({ from, to });
        }}>
        <title>{name}</title>
        <path d={path} className="edge-hit" />
        <path d={path} className="edge-stroke" data-both={both} />
      </g>;
    })}
  </svg>;
}

export function EdgeInspector({ nodes, edge, editable, change, close }) {
  const { from, to } = edge;
  const both = edge.both;
  return <aside className="line-properties">
    <div className="mes-card-header">
      <strong>{editable ? '编辑连线' : '连线详情'}</strong>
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
    <label>方向
      <select disabled={!editable} value={both ? 'both' : 'single'}
        onChange={event => change({ from, to, both: event.target.value === 'both' })}>
        <option value="single">单向 →</option>
        <option value="both">双向 ↔</option>
      </select>
    </label>
    {editable && <div className="actions">
      {!both && <Button onClick={() => change({ from: to, to: from })}>反向</Button>}
      <Button status="danger" onClick={() => change(null)}>删除连线</Button>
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
      <strong>连接工位</strong>
      <Button type="primary" size="small" onClick={() => setMode(null)}>完成</Button>
    </div>
    <label>连线方式
      <select value={mode} onChange={event => setMode(event.target.value)}>
        <option value="from">固定起点 · 分流</option>
        <option value="to">固定终点 · 汇入</option>
        <option value="both">双向 ↔</option>
      </select>
    </label>
    <label>{both ? '当前工位' : outgoing ? '起点' : '终点'}
      <select value={selected} onChange={event => select(Number(event.target.value))}>
        {nodes.map((n, i) => <option key={i} value={i}>{label(n)}</option>)}
      </select>
    </label>
    <div className="line-outputs">
      <strong>{both ? '双向连接工位' : outgoing ? '下游工位' : '上游工位'} · 多选</strong>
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
          <Button size="mini" type="text" onClick={() => pick(edge)}>{start ? '编辑连线' : '查看连线'}</Button>
        </div>;
      })}
    </div>;
  });
}
