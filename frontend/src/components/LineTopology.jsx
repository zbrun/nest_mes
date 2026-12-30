import { useEffect, useReducer, useRef, useState } from 'react';
import { Button, Popconfirm } from '@arco-design/web-react';
import { IconDelete, IconPlus } from '@arco-design/web-react/icon';
import { api, json } from '../api.js';
import { Messages } from '../ui.jsx';
import { byModel } from './muye/catalog.mjs';
import { MachineImage, MachineSpec, MachineStatus, kinds } from './MachineLedger.jsx';
import { useViewState } from '../view-state.js';
import { W, H, connections, editLink, hasLink, linkFor, serializeStations } from './line-edges.js';
import { exampleLine } from './simulation-example.js';
import { EdgeMap, EdgeInspector, LinkPanel, StationEdges, StationPorts, WirePreview } from './LineEdges.jsx';
import { alignStation, draftHistory, removeStation } from './line-editor.js';
import { useCanvasZoom } from './useCanvasZoom.js';
import { AlignmentGuides, CanvasTools, ModelShelf, ZoomTools } from './LineTools.jsx';
import { canBind, createStation, deviceFields, dropPoint, freePosition, modelFields, overlaps, place, topologyDraft } from './line-stations.js';
import './line-topology.css';

function PortRoles({ nodes, index, change, editable }) {
  const node = nodes[index];
  if (!node.outputs || ['manual', 'WCS'].includes(node.kind)) return null;
  const oneIn = nodes.some((n, i) => n.outputs.includes(index) && !node.outputs.includes(i));
  const oneOut = node.outputs.some(i => !nodes[i].outputs.includes(index));
  const auto = oneIn === oneOut ? '待指定' : oneIn ? '出料端' : '进料端';
  return node.outputs.map((dest, i) => nodes[dest].outputs.includes(index) &&
    <label key={dest}>与 {nodes[dest].code} 的双向传送带
      <select disabled={!editable} value={node.output_roles?.[i] || ''} onChange={event => {
        const roles = node.outputs.map((_, j) => j === i ? event.target.value || null : node.output_roles?.[j] || null);
        change(index, { output_roles: roles.some(Boolean) ? roles : null });
      }}>
        <option value="">自动 · {auto}</option>
        <option value="in">进料端 · 送出需退料</option>
        <option value="out">出料端 · 接收需反向上料</option>
      </select>
    </label>);
}

export function LineTopology({ lines, lineId, setLineId, models, machines, refresh, edit, onTrial, onSimulate, showDemo }) {
  const [station, setStation] = useViewState('station', '');
  const [{ draft, past }, dispatch] = useReducer(draftHistory, { draft: null, past: [] });
  const typing = useRef(null);
  const [moving, setMoving] = useState(null);
  const [draftIndex, setDraftIndex] = useState(0);
  const [target, setTarget] = useViewState('edgeTarget', '');
  const [draftEdge, setDraftEdge] = useState(null);
  const draggingModel = useRef(null);
  const [preview, setPreview] = useState(null);
  const [link, setMode] = useState(null);
  const [wire, setWire] = useState(null);
  function setLink(mode) {
    setWire(null);
    setMode(mode);
  }
  const [zoom, setZoom] = useViewState('lineZoom', 0);
  const [width, setWidth] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const viewport = useRef(null);
  const drag = useRef(null);
  const line = lines.find(l => String(l.id) === lineId) || lines[0];
  const originalLine = draft?.id ? lines.find(l => l.id === draft.id) : null;
  const current = draft || (line && topologyDraft(line));
  const stations = current?.stations || [];
  const nodes = moving ? stations.map((n, i) => i === moving.index ? { ...n, ...moving.point } : n) : stations;
  const selected = draft ? draftIndex : Math.max(0, nodes.findIndex(n => n.code === station));
  const node = nodes[selected];
  const edges = connections(nodes);
  const viewedEdge = target && node?.outputs && node.code === station
    ? edges.find(e => e.from === selected && nodes[e.to].code === target) : null;
  const picked = draft ? draftEdge : viewedEdge;
  const activeEdge = picked && { ...picked, both: nodes[picked.to].outputs.includes(picked.from) };
  const spec = models.find(m => m.model === node?.model);
  const equipment = machines.find(m => m.code === node?.machine_code);
  const modelLabel = (n, profile) => n.kind === 'manual' ? profile?.name || kinds.manual : n.model || kinds[n.kind];
  const manual = models.find(m => m.model === 'manual');
  const candidates = draft && node && !node.machine_code
    ? machines.filter(m => canBind(m, node, nodes, originalLine, draft.code)) : [];
  const graph = nodes[0]?.outputs != null;
  const w = Math.max(300, ...nodes.map(n => n.x + W + 24));
  const h = Math.max(220, ...nodes.map(n => n.y + H + 24));
  const scale = zoom || Math.max(0.45, Math.min(1, width / w));
  const [frame, zoomTo, panHandlers] = useCanvasZoom(viewport, !!draft, scale, setZoom, drag, draggingModel);
  function update(patch, text = false) {
    if (busy) return;
    typing.current = text ? typing.current || Symbol() : null;
    dispatch({ type: 'edit', patch, index: selected, edge: draftEdge, group: typing.current });
  }

  function change(index, patch, text = false) {
    const station = stations[index];
    if (!station || Object.keys(patch).every(key => station[key] === patch[key])) return;
    update({ stations: stations.map((n, i) => i === index ? { ...n, ...patch } : n) }, text);
  }

  function undo() {
    const previous = past.at(-1);
    if (!previous || busy || drag.current || draggingModel.current) return;
    dispatch({ type: 'undo' });
    typing.current = null;
    setLink(null);
    setDraftIndex(previous.index);
    setDraftEdge(previous.edge);
    setError('');
  }

  const panel = !!current;

  useEffect(() => {
    if (!panel || !viewport.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, [panel]);

  useEffect(() => {
    if (!lineId && line) setLineId(String(line.id));
  }, [lineId, line?.id, setLineId]);

  function select(index) {
    setWire(null);
    setDraftEdge(null);
    setTarget('');
    if (draft) setDraftIndex(index);
    if (!draft || (draft.id && line?.stations.some(n => n.code === nodes[index]?.code))) {
      setStation(nodes[index]?.code || '');
    }
  }

  function reset(next = null) {
    dragModel(null);
    typing.current = null;
    drag.current = null;
    setMoving(null);
    dispatch({ type: 'open', draft: next });
    setLink(null);
    setDraftEdge(null);
    setTarget('');
    zoomTo(0);
    setError('');
    setDraftIndex(0);
    setStation('');
  }

  function openExampleLayout() {
    let code = exampleLine.code;
    let suffix = 1;
    while (lines.some(l => l.code.toLowerCase() === code.toLowerCase())) {
      code = 'DEMO-' + String(++suffix).padStart(2, '0');
    }
    const stations = topologyDraft(exampleLine).stations.map(n => ({
      reverse_feed: false, return_material: false, ...n, machine_code: '',
    }));
    reset({ code, name: exampleLine.name, stations });
  }

  function trial() {
    try {
      const stations = serializeStations(nodes);
      setError('');
      setWire(null);
      onTrial({ ...current, stations });
    } catch (err) { setError(err.message); }
  }

  function dragModel(code) {
    draggingModel.current = code;
    setPreview(null);
  }

  function addModel(model, point, index) {
    setWire(null);
    if (index != null && !nodes[index].machine_code) {
      change(index, modelFields(model, nodes[index]));
      setLink(null);
      select(index);
      setError('');
      return;
    }
    if (nodes.length >= 30) return setError('每条产线最多添加 30 个工位');
    if (point && overlaps(nodes, point)) return setError('工位重叠，请拖到画板空白处');
    const station = createStation(nodes, model, point || freePosition(nodes));
    const stations = [...nodes, station];
    const edge = linkFor(link, selected, nodes.length);
    update({ stations: link ? editLink(stations, null, edge) : stations });
    if (!link) select(nodes.length);
    setError('');
    if (point) setZoom(scale);
    requestAnimationFrame(() => viewport.current?.querySelector('[data-station="' + nodes.length + '"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  }

  function dropTarget(event) {
    const button = event.target.closest('[data-station]');
    const index = button ? Number(button.dataset.station) : null;
    if (index != null && !nodes[index].machine_code) return { index };
    const raw = dropPoint(event.currentTarget, scale, event.clientX - frame.left, event.clientY - frame.top);
    const { point, guides } = alignStation(nodes, -1, raw, scale, event.altKey);
    return { point, guides, blocked: overlaps(nodes, point) || nodes.length >= 30 };
  }

  function dragOver(event) {
    if (!draft || !draggingModel.current) return;
    event.preventDefault();
    const target = dropTarget(event);
    event.dataTransfer.dropEffect = target.blocked ? 'none' : 'copy';
    setPreview(target);
  }

  function drop(event) {
    if (!draft || !draggingModel.current) return;
    event.preventDefault();
    const model = models.find(m => m.model === draggingModel.current);
    const { point, index } = dropTarget(event);
    dragModel(null);
    if (model) addModel(model, point, index);
  }

  function moveStation(event) {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    const el = viewport.current;
    const dx = event.clientX - d.x + el.scrollLeft - d.scrollLeft;
    const dy = event.clientY - d.y + el.scrollTop - d.scrollTop;
    if (!d.point && Math.hypot(dx, dy) < 3) return;
    const raw = { x: d.node.x + dx / scale, y: d.node.y + dy / scale };
    const aligned = alignStation(stations, d.index, raw, scale, event.altKey);
    d.point = aligned.point;
    setMoving({ index: d.index, ...aligned });
  }

  function finishMove(event, cancel = false) {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    drag.current = null;
    setMoving(null);
    if (!cancel && d.point) change(d.index, d.point);
  }

  function remove() {
    setError('');
    update({ stations: removeStation(nodes, selected) });
    setLink(null);
    select(0);
  }

  function choose(index) {
    if (!link) return select(index);
    if (!wire) editConnection(null, linkFor(link, selected, index));
  }

  function connectPort(index, side) {
    if (!link || busy) return;
    if (!wire || index === wire.index) {
      select(index);
      setWire(wire?.side === side ? null : { index, side });
      return;
    }
    const edge = linkFor(link, wire.index, index);
    const ports = link === 'to' ? [side, wire.side] : [wire.side, side];
    editConnection(null, { ...edge, ports });
  }

  function editConnection(old, next) {
    setWire(null);
    const stations = editLink(nodes, old, next);
    if (stations !== nodes) {
      update({ stations });
      setError('');
    }
  }

  function pick(edge) {
    setLink(null);
    select(edge.from);
    if (draft) setDraftEdge(edge);
    if (!draft || draft.id) setTarget(nodes[edge.to].code);
  }

  function startLink(mode) {
    if (mode && !graph) update({ stations: nodes.map(n => ({ ...n, outputs: [] })) });
    setDraftEdge(null);
    setTarget('');
    setLink(mode);
  }

  function sequential() {
    startLink(null);
    update({ stations: nodes.map((n, i) => ({ ...n, outputs: i + 1 < nodes.length ? [i + 1] : [] })) });
    setError('');
  }

  function autoLayout() {
    setWire(null);
    update({ stations: nodes.map((n, i) => ({ ...n, ...place(i) })) });
    zoomTo(0);
  }

  function changeEdge(next) {
    editConnection(activeEdge, next);
    if (next) pick(next);
    else select(activeEdge.from);
  }

  useEffect(() => {
    if (!draft || busy) return;
    function keyDown(event) {
      const el = viewport.current;
      if (event.defaultPrevented || event.isComposing || !el?.getClientRects().length) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      if ([...document.querySelectorAll('[aria-modal="true"],dialog[open]')].some(d => d.getClientRects().length)) return;
      if (target !== document.body && !el.closest('form').contains(target)) return;
      if (target.isContentEditable || target.closest('input, textarea, select, [role="textbox"]')) return;
      if (drag.current || draggingModel.current) {
        if (event.key === 'Escape' && drag.current) {
          drag.current = null;
          setMoving(null);
        }
        return;
      }
      if (wire && (event.key === 'Escape' || event.key === 'Delete')) {
        event.preventDefault();
        setWire(null);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (!event.repeat) undo();
      } else if (event.key === 'Delete' && !event.repeat && !event.ctrlKey && !event.altKey && !event.metaKey) {
        event.preventDefault();
        if (activeEdge) changeEdge(null);
        else if (node) remove();
      } else if (event.key === 'Escape' && (link || activeEdge)) {
        setLink(null);
        select(selected);
      }
    }
    document.addEventListener('keydown', keyDown);
    return () => document.removeEventListener('keydown', keyDown);
  });

  async function save(event) {
    event.preventDefault();
    if (!draft || busy || drag.current || draggingModel.current) return;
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
      const stations = serializeStations(nodes);
      const saved = await api(draft.id ? '/production/lines/' + draft.id : '/production/lines',
        json(draft.id ? 'PUT' : 'POST', { ...draft, stations }));
      reset();
      setLineId(String(saved.id));
      refresh();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  const zoomTools = <ZoomTools scale={scale} setZoom={zoomTo} />;
  const trialButton = onTrial && current && <Button disabled={busy || !graph || !edges.length} onClick={trial}
    title={graph && edges.length ? '仅模拟传送带输送，不保存或下发' : '请先铺设传送带'}>模拟输送</Button>;
  return <form onSubmit={save} className="line-config" onBlur={() => { typing.current = null; }}>
    <div className="mes-toolbar">
      {draft ? <>
        <div className="mes-toolbar-group">
          <label>产线编号 <input required maxLength={100} value={draft.code} onChange={e => update({ code: e.target.value }, true)} /></label>
          <label>产线名称 <input required maxLength={100} value={draft.name} onChange={e => update({ name: e.target.value }, true)} /></label>
        </div>
        <div className="actions">
          {trialButton}
          <Button disabled={busy} onClick={() => reset()}>取消</Button>
          <Button htmlType="submit" type="primary" loading={busy} disabled={!nodes.length}>保存产线</Button>
        </div>
      </> : <>
        <select aria-label="产线" value={line?.id ?? ''} onChange={e => { reset(); setLineId(e.target.value); }}>
          {!lines.length && <option value="">暂无产线</option>}
          {lines.map(l => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}
        </select>
        <div className="actions">
          {trialButton}
          {line && <Button onClick={() => onSimulate(line.id)}>工序模拟</Button>}
          <Button onClick={openExampleLayout}>使用示例布局</Button>
          <Button disabled={!line} onClick={() => { setDraftIndex(selected); setDraftEdge(activeEdge); dispatch({ type: 'open', draft: topologyDraft(line) }); }}>编辑拓扑</Button>
          <Button type="primary" icon={<IconPlus />} onClick={() => reset({ name: '', code: '', stations: [] })}>新增产线</Button>
        </div>
      </>}
    </div>
    <Messages error={error} />
    {draft && <ModelShelf models={models} onAdd={addModel} onDrag={dragModel} />}
    {current && <div className="line-layout">
      <div className="line-board">
        {!draft && <div className="line-tools">
          <strong>产线拓扑 · {nodes.length} 个工位</strong>
          <div className="canvas-zoom">{zoomTools}</div>
        </div>}
        <div className="line-stage">
          {draft && <CanvasTools count={nodes.length} mode={link} setMode={startLink} layout={autoLayout}
            undo={undo} canUndo={past.length > 0 && !busy} addManual={manual && (() => addModel(manual))}
            sequence={!graph || !edges.length ? sequential : null} zoom={zoomTools} />}
          <div className="line-viewport" ref={viewport} tabIndex={0} aria-label="产线画布" {...panHandlers}
            onClick={event => {
              if (wire && !event.target.closest('button,[role="button"]')) setWire(null);
            }}
            onDragOver={dragOver} onDrop={drop}
            onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setPreview(null); }}>
            {!nodes.length && !preview && <p>从上方拖入产线设备，或点击设备直接添加</p>}
            <div style={{ width: Math.max(frame.width, frame.left + w * scale), height: Math.max(frame.height, frame.top + h * scale) }}>
              <div className="line-origin" style={{ left: frame.left, top: frame.top }}>
                {wire && link && <WirePreview wire={wire} mode={link} nodes={nodes} scale={scale} viewport={viewport} />}
                <AlignmentGuides guides={moving?.guides || preview?.guides} scale={scale} />
                {preview?.point && <div className="station-preview" data-blocked={preview.blocked}
                  style={{ left: preview.point.x * scale, top: preview.point.y * scale, width: W * scale, height: H * scale }}>
                  {preview.blocked ? nodes.length >= 30 ? '工位已满' : '工位重叠' : models.find(m => m.model === draggingModel.current)?.name}
                </div>}
                <div style={{ width: w * scale, height: h * scale, overflow: 'hidden' }}>
                  <div className="line-map" style={{ width: w, height: h, transform: 'scale(' + scale + ')' }}>
                    <EdgeMap width={w} height={h} nodes={nodes} edges={edges} graph={graph} active={activeEdge} pick={pick} />
                    {nodes.map((n, i) => {
                      const m = machines.find(item => item.code === n.machine_code);
                      const profile = models.find(item => item.model === n.model);
                      return <button key={i} type="button" className="line-node" data-station={i} data-replace={preview?.index === i}
                        title={n.code + " · " + n.name} aria-pressed={!activeEdge && selected === i}
                        data-endpoint={activeEdge?.from === i || activeEdge?.to === i}
                        data-link={!!link} data-linked={!!link && hasLink(nodes, linkFor(link, selected, i))}
                        data-off={!n.enabled || ['maintenance','down'].includes(m?.status)} data-edit={!!draft}
                        style={{ left: n.x, top: n.y, width: W, height: H }}
                        onClick={event => {
                          if (!link || !event.target.closest('.station-ports')) choose(i);
                        }}
                        onPointerDown={e => {
                          if (!draft || busy || link || e.button !== 0 || drag.current) return;
                          select(i);
                          setZoom(scale);
                          e.currentTarget.setPointerCapture(e.pointerId);
                          const { scrollLeft, scrollTop } = viewport.current;
                          drag.current = { x: e.clientX, y: e.clientY, node: n, index: i, id: e.pointerId, scrollLeft, scrollTop };
                        }}
                        onPointerMove={moveStation}
                        onPointerUp={e => finishMove(e)}
                        onPointerCancel={e => finishMove(e, true)}
                        onLostPointerCapture={e => finishMove(e, true)}>
                        {draft && <StationPorts enabled={!!link} connect={side => connectPort(i, side)} />}
                        <strong>{n.code} · {n.kind === 'WCS' ? 'WCS' : n.name}</strong>
                        <MachineImage spec={profile} kind={n.kind} />
                        <span>{n.kind === 'WCS' ? n.name : modelLabel(n, profile)}{!n.enabled ? ' · 停用' : m ? ' · ' + m.code : ''}</span>
                      </button>;
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      {activeEdge ? <EdgeInspector nodes={nodes} edge={activeEdge} editable={!!draft} close={select}
        change={changeEdge} /> : link ? <LinkPanel nodes={nodes} selected={selected} select={select} mode={link}
          setMode={setLink} edit={editConnection} /> : node && <aside className="line-properties" key={selected}>
        <div className="mes-card-header">
          <strong>{draft ? '工位设置' : node.name}</strong>
          {draft && <Popconfirm title="移除工位及相连的传送带？" onOk={remove}>
            <Button type="text" status="danger" size="small" icon={<IconDelete />}>移除</Button>
          </Popconfirm>}
          {!draft && equipment && <MachineStatus status={equipment.status} />}
        </div>
        {draft && <>
          <label>工位编号<input required maxLength={100} value={node.code} onChange={e => change(selected, { code: e.target.value }, true)} /></label>
          <label>工位名称<input required maxLength={100} value={node.name} onChange={e => change(selected, { name: e.target.value }, true)} /></label>
          {node.machine_code ? <div className="station-binding">
            <span>{node.machine_code} · {modelLabel(node, spec)}</span>
            <Button size="mini" type="text" onClick={() => change(selected, { machine_code: '' })}>解除绑定</Button>
          </div> : <details className="station-devices">
            <summary>可绑定设备（{candidates.length}）</summary>
            {candidates.map(m => <div className="station-binding" key={m.code}>
              <span>{m.code} · {m.name}</span>
              <Button size="mini" type="text" onClick={() => change(selected, deviceFields(m, node))}>绑定</Button>
            </div>)}
            {!candidates.length && <span>保存产线时自动创建设备</span>}
          </details>}
        </>}
        <div className="equipment-options">
          {Object.entries({ enabled: '启用', ...(['manual', 'WCS'].includes(node.kind) ? {} :
            { reverse_feed: '反向上料', return_material: '退料' }) }).map(([key, text]) =>
            <label key={key}><input type="checkbox" disabled={!draft} checked={node[key]} onChange={e => change(selected, { [key]: e.target.checked })} />{text}</label>)}
        </div>
        <PortRoles nodes={nodes} index={selected} change={change} editable={!!draft} />
        {!spec && <p>{kinds[node.kind]}{node.kind !== 'manual' && ' · 型号待确认'}</p>}
        <MachineSpec spec={spec} values={equipment} />
        {byModel.has(node.model) && <Button onClick={() => showDemo(byModel.get(node.model))}>查看 3D 演示</Button>}
        {equipment && <Button onClick={() => edit(equipment, draft ? m => change(selected, deviceFields(m, node)) : null)}>
          {equipment.code} · 编辑设备
        </Button>}
        {graph && <StationEdges nodes={nodes} selected={selected} edges={edges} pick={pick} select={select}
          start={draft && nodes.length > 1 ? startLink : null} />}
      </aside>}
    </div>}
  </form>;
}
