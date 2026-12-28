import { useEffect, useRef, useState } from 'react';
import { Button, Popconfirm } from '@arco-design/web-react';
import { IconDelete, IconPlus } from '@arco-design/web-react/icon';
import { api, json } from '../api.js';
import { Messages } from '../ui.jsx';
import { MachineImage, MachineSpec, MachineStatus, kinds } from './MachineLedger.jsx';
import './line-topology.css';

const W = 174, H = 138;
const place = i => ({ x: 24 + (Math.floor(i / 3) % 2 ? 2 - i % 3 : i % 3) * 226, y: 26 + Math.floor(i / 3) * 192 });
function init(line) {
  const stations = line.stations.map((s, i) => ({
    ...s, model: s.model || '', machine_code: s.machine_code || '',
    ...(s.outputs == null && !s.x && !s.y ? place(i) : {}),
    outputs: s.outputs?.map(code => line.stations.findIndex(n => n.code === code)) ?? null,
  }));
  return { ...line, stations };
}

function edge(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  if (Math.abs(dy) < H && Math.abs(dx) > 2 * W) {
    const y = Math.max(a.y, b.y) + H + 16;
    return 'M' + (a.x + W / 2) + ',' + (a.y + H) + ' V' + y + ' H' + (b.x + W / 2) + ' V' + (b.y + H);
  }
  if (Math.abs(dx) < W && Math.abs(dy) > 2 * H) {
    const x = Math.max(a.x, b.x) + W + 16;
    return 'M' + (a.x + W) + ',' + (a.y + H / 2) + ' H' + x + ' V' + (b.y + H / 2) + ' H' + (b.x + W);
  }
  const horizontal = Math.abs(dx) / W >= Math.abs(dy) / H;
  const sx = Math.sign(dx) * (horizontal ? W / 2 : 0);
  const sy = Math.sign(dy) * (horizontal ? 0 : H / 2);
  const x1 = a.x + W / 2 + sx, x2 = b.x + W / 2 - sx;
  const y1 = a.y + H / 2 + sy, y2 = b.y + H / 2 - sy;
  const gap = (horizontal ? dx - 2 * sx : dy - 2 * sy) / 2;
  return horizontal
    ? 'M' + x1 + ',' + y1 + ' h' + gap + ' V' + y2 + ' H' + x2
    : 'M' + x1 + ',' + y1 + ' v' + gap + ' H' + x2 + ' V' + y2;
}

export function LineTopology({ lines, models, machines, refresh, edit }) {
  const [id, setId] = useState('');
  const [draft, setDraft] = useState(null);
  const [selected, select] = useState(0);
  const [adding, setAdding] = useState('GHH8');
  const [link, setLink] = useState(false);
  const [zoom, setZoom] = useState(null);
  const [width, setWidth] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const viewport = useRef(null);
  const drag = useRef(null);
  const line = lines.find(l => String(l.id) === id) || lines[0];
  const current = draft || (line && init(line));
  const nodes = current?.stations || [];
  const node = nodes[selected];
  const spec = models.find(m => m.model === node?.model);
  const equipment = machines.find(m => m.code === node?.machine_code);
  const graph = nodes[0]?.outputs != null;
  const w = Math.max(300, ...nodes.map(n => n.x + W + 24));
  const h = Math.max(220, ...nodes.map(n => n.y + H + 24));
  const scale = zoom ?? Math.max(0.45, Math.min(1, width / w));
  const update = patch => setDraft(d => ({ ...d, ...patch }));
  const change = (index, patch) => setDraft(d => d && ({ ...d,
    stations: d.stations.map((s, i) => i === index ? { ...s, ...patch } : s) }));
  const panel = !!current;

  useEffect(() => {
    if (!panel || !viewport.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, [panel]);

  useEffect(() => {
    if (!draft) { select(0); setLink(false); }
  }, [line?.id, line?.revision, !!draft]);

  function reset(next = null) {
    setDraft(next);
    setLink(false);
    setZoom(null);
    setError('');
    setMessage('');
    select(0);
  }

  function add(model) {
    const item = models.find(m => m.model === model);
    if (!item) return;
    let index = 1;
    while (nodes.some(n => n.code === 'M' + index)) index++;
    let slot = 0;
    while (nodes.some(n => Math.abs(place(slot).x - n.x) < W && Math.abs(place(slot).y - n.y) < H)) slot++;
    const station = { ...place(slot), code: 'M' + index, name: item.name, kind: item.kind,
      model, machine_code: '', enabled: true, reverse_feed: false, return_material: false,
      outputs: graph || !nodes.length ? [] : null };
    const next = nodes.map((n, i) => graph && i === selected ? { ...n, outputs: [...n.outputs, nodes.length] } : n);
    update({ stations: [...next, station] });
    select(nodes.length);
    setZoom(null);
    setLink(false);
    requestAnimationFrame(() => viewport.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  }

  function remove() {
    update({ stations: nodes.filter((_, i) => i !== selected).map(n => ({ ...n,
      outputs: n.outputs?.filter(t => t !== selected).map(t => t > selected ? t - 1 : t) ?? null })) });
    setLink(false);
    select(0);
  }

  function choose(index) {
    if (link && index !== selected) {
      change(selected, { outputs: [...new Set([...node.outputs, index])] });
      setLink(false);
    } else if (!link) select(index);
  }

  function bind(code, m = machines.find(item => item.code === code)) {
    change(selected, { machine_code: code,
      ...(m ? { kind: m.station_kind, model: m.model || '', name: code === node.machine_code ? node.name : m.name } : {}),
      ...(m && m.station_kind !== node.kind ? { reverse_feed: false, return_material: false } : {}) });
  }

  async function save(event) {
    event.preventDefault();
    if (nodes.some(n => !n.name.trim() || !n.code.trim())) {
      setError('请填写每个工位的编号和名称');
      return;
    }
    if (nodes.some((n, i) => nodes.some((m, j) => i < j && Math.abs(n.x - m.x) < W && Math.abs(n.y - m.y) < H))) {
      setError('工位重叠，请拖开或使用自动布局');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const stations = nodes.map(n => ({ ...n, outputs: n.outputs?.map(i => nodes[i].code) ?? null }));
      const saved = await api(draft.id ? '/production/lines/' + draft.id : '/production/lines',
        json(draft.id ? 'PUT' : 'POST', { ...draft, stations }));
      reset();
      setId(String(saved.id));
      setMessage('产线已保存');
      refresh();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  return <form onSubmit={save} className="line-config">
    <div className="mes-toolbar">
      {draft ? <>
        <div className="mes-toolbar-group">
          <label>产线编号 <input required maxLength={100} value={draft.code} onChange={e => update({ code: e.target.value })} /></label>
          <label>产线名称 <input required maxLength={100} value={draft.name} onChange={e => update({ name: e.target.value })} /></label>
        </div>
        <div className="actions">
          <Button disabled={busy} onClick={() => reset()}>取消</Button>
          <Button htmlType="submit" type="primary" loading={busy} disabled={!nodes.length}>保存产线</Button>
        </div>
      </> : <>
        <select aria-label="产线" value={line?.id ?? ''} onChange={e => { reset(); setId(e.target.value); }}>
          {!lines.length && <option value="">暂无产线</option>}
          {lines.map(l => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}
        </select>
        <div className="actions">
          <Button disabled={!line} onClick={() => { setDraft(init(line)); setMessage(''); }}>编辑拓扑</Button>
          <Button type="primary" icon={<IconPlus />} onClick={() => reset({ name: '', code: '', stations: [] })}>新增产线</Button>
        </div>
      </>}
    </div>
    <Messages error={error} message={message} />
    {current && <div className="line-layout">
      <div className="line-board">
        <div className="line-tools">
          {draft ? <div className="actions">
            <select aria-label="添加机型" value={adding} onChange={e => setAdding(e.target.value)}>
              {models.map(m => <option key={m.model} value={m.model}>{m.model === 'manual' ? m.name : m.model + ' · ' + m.name}</option>)}
            </select>
            <Button disabled={!models.length || nodes.length >= 30} onClick={() => add(adding)}>添加工位</Button>
            {!graph && nodes.length > 0 && <Button onClick={() => update({ stations: nodes.map((n, i) =>
              ({ ...n, outputs: i + 1 < nodes.length ? [i + 1] : [] })) })}>按顺序连线</Button>}
            {graph && <Button type={link ? 'primary' : 'secondary'} disabled={nodes.length < 2}
              onClick={() => setLink(!link)}>{link ? '取消连线' : '连接工位'}</Button>}
            <Button onClick={() => { update({ stations: nodes.map((n, i) => ({ ...n, ...place(i) })) }); setZoom(null); }}>自动布局</Button>
          </div> : <strong>产线拓扑 · {nodes.length} 个工位</strong>}
          <div className="actions">
            <Button size="small" aria-label="缩小" onClick={() => setZoom(Math.max(0.25, scale - 0.1))}>−</Button>
            <Button size="small" title="适应宽度" onClick={() => setZoom(null)}>{Math.round(scale * 100)}%</Button>
            <Button size="small" aria-label="放大" onClick={() => setZoom(Math.min(2, scale + 0.1))}>+</Button>
          </div>
        </div>
        <div className="line-viewport" ref={viewport}>
          {!nodes.length && <p>选择机型，添加第一个工位</p>}
          <div style={{ width: w * scale, height: h * scale, overflow: 'hidden' }}>
            <div className="line-map" style={{ width: w, height: h, transform: 'scale(' + scale + ')' }}>
              <svg width={w} height={h} aria-hidden="true">
                <defs><marker id="line-arrow" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto-start-reverse">
                  <path d="M0 0 L6 3 L0 6Z" fill="currentColor" />
                </marker></defs>
                {!graph && nodes.slice(1).map((n, i) =>
                <path key={i} d={edge(nodes[i], n)} fill="none" stroke="var(--muted)" strokeWidth="1.5" strokeDasharray="5 4" />)}
              {nodes.map((n, i) => n.outputs?.map(t => {
                  const both = nodes[t].outputs?.includes(i);
                  if (both && t < i) return null;
                  return <path key={i + '-' + t} d={edge(n, nodes[t])} fill="none" stroke="currentColor" strokeWidth="2"
                    markerStart={both ? 'url(#line-arrow)' : undefined} markerEnd="url(#line-arrow)" />;
                }))}
              </svg>
              {nodes.map((n, i) => {
                const m = machines.find(item => item.code === n.machine_code);
                const profile = models.find(item => item.model === n.model);
                return <button key={i} type="button" className="line-node" title={n.code + " · " + n.name} aria-pressed={selected === i}
                  data-off={!n.enabled || ['maintenance','down'].includes(m?.status)} data-edit={!!draft}
                  style={{ left: n.x, top: n.y, width: W, height: H }}
                  onClick={() => choose(i)}
                  onPointerDown={e => {
                    if (!draft || link || e.button !== 0) return;
                    select(i);
                    setZoom(scale);
                    e.currentTarget.setPointerCapture(e.pointerId);
                    drag.current = { x: e.clientX, y: e.clientY, node: n, id: e.pointerId };
                  }}
                  onLostPointerCapture={() => { drag.current = null; }}
                  onPointerMove={e => {
                    const d = drag.current;
                    if (!d || d.id !== e.pointerId) return;
                    const coord = v => Math.max(0, Math.min(12000, Math.round(v)));
                    change(i, { x: coord(d.node.x + (e.clientX - d.x) / scale),
                      y: coord(d.node.y + (e.clientY - d.y) / scale) });
                  }}>
                  <strong>{n.code} · {n.name}</strong>
                  <MachineImage spec={profile} kind={n.kind} />
                  <span>{n.model && n.model !== 'manual' ? n.model : kinds[n.kind]}{!n.enabled ? ' · 停用' : m ? ' · ' + m.code : ''}</span>
                </button>;
              })}
            </div>
          </div>
        </div>
        <div className="line-caption">{!nodes.length ? null : link ? '选择 ' + node.code + ' 的下游工位' :
          graph ? '按箭头方向匹配工位' : '虚线表示工位顺序，未指定输送方向'}</div>
      </div>
      {node && <aside className="line-properties">
        <div className="mes-card-header">
          <strong>{draft ? '工位设置' : node.name}</strong>
          {draft && <Popconfirm title="移除工位及相关连线？" onOk={remove}>
            <Button type="text" status="danger" size="small" icon={<IconDelete />}>移除</Button>
          </Popconfirm>}
          {!draft && equipment && <MachineStatus status={equipment.status} />}
        </div>
        {draft && <>
          <label>工位编号<input required maxLength={100} value={node.code} onChange={e => change(selected, { code: e.target.value })} /></label>
          <label>工位名称<input required maxLength={100} value={node.name} onChange={e => change(selected, { name: e.target.value })} /></label>
          <label>台账设备<select value={node.machine_code} onChange={e => bind(e.target.value)}>
            <option value="">未绑定</option>
            {machines.map(m => <option key={m.code} value={m.code} disabled={
              nodes.some((n, i) => i !== selected && n.machine_code === m.code) ||
              (m.station_code && m.line_code !== line?.code) || (!draft.id && !!m.station_code)
            }>{m.code} · {m.name} {m.model || ''}</option>)}
          </select></label>
          <label>机型<select value={node.model} disabled={!!node.machine_code} onChange={e => {
            const item = models.find(m => m.model === e.target.value);
            change(selected, { model: item.model, kind: item.kind, name: item.name, reverse_feed: false, return_material: false });
          }}>
            {!node.model && <option value="" disabled>{kinds[node.kind]} · 型号待确认</option>}
            {models.map(m => <option value={m.model} key={m.model}>{m.model} · {m.name}</option>)}
          </select></label>
        </>}
        <div className="equipment-options">
          {Object.entries({ enabled: '启用', ...(node.kind === 'manual' ? {} :
            { reverse_feed: '反向上料', return_material: '退料' }) }).map(([key, text]) =>
            <label key={key}><input type="checkbox" disabled={!draft} checked={node[key]} onChange={e => change(selected, { [key]: e.target.checked })} />{text}</label>)}
        </div>
        {!spec && <p>{kinds[node.kind]}{node.kind !== 'manual' && ' · 型号待确认'}</p>}
        <MachineSpec spec={spec} values={equipment} />
        {equipment && <Button onClick={() => edit(equipment, draft ? m => bind(m.code, m) : null)}>{equipment.code} · 编辑设备</Button>}
        {!equipment && draft && spec && <Button onClick={() => edit({ model: spec.model, station_kind: spec.kind, name: node.name }, m => bind(m.code, m))}>
          新增并绑定设备
        </Button>}
        {graph && <div className="line-outputs">
          <strong>下游工位</strong>
          {!node.outputs.length && <span>无</span>}
          {node.outputs.map(t => <div key={t}>
            <button type="button" className="routing-step" onClick={() => { select(t); setLink(false); }}>{nodes[t].code} · {nodes[t].name}</button>
            {draft && <Button size="mini" type="text" status="danger" onClick={() => change(selected, {
              outputs: node.outputs.filter(i => i !== t) })}>断开</Button>}
          </div>)}
        </div>}
      </aside>}
    </div>}
  </form>;
}
