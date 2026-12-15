import { useId, useRef, useState } from 'react';

const colors = ['#87cbc0', '#e4cb91', '#a7c8de', '#c8b5dc', '#bace94'];
const initialAngle = { yaw: Math.PI / 4, pitch: Math.PI / 6 };

function Foam3D({ size, parts, angle, zoom = 1, pointer }) {
  const [l, w, h] = size;
  const { yaw, pitch } = angle;
  const corners = [[0, 0], [l, 0], [l, w], [0, w]];
  const radius = Math.hypot(l, w, h) * 0.55 / zoom;
  const depth = (x, y) => (x - l / 2) * Math.sin(yaw) + (y - w / 2) * Math.cos(yaw);
  function project([x, y, z]) {
    return [(x - l / 2) * Math.cos(yaw) - (y - w / 2) * Math.sin(yaw),
      depth(x, y) * Math.sin(pitch) - (z - h / 2) * Math.cos(pitch)].join(',');
  }

  const faces = parts.flatMap((part, index) => {
    const footprint = [[part.x, part.y], [part.x + part.l, part.y],
      [part.x + part.l, part.y + part.w], [part.x, part.y + part.w]];
    const centerDepth = depth(part.x + part.l / 2, part.y + part.w / 2);
    const top = footprint.map(([x, y]) => [x, y, part.top]);
    const faces = [{ points: top, depth: centerDepth, z: part.top, side: false }];
    footprint.forEach(([x, y], i) => {
      const [nx, ny] = footprint[(i + 1) % 4];
      const sideDepth = depth((x + nx) / 2, (y + ny) / 2);
      if (sideDepth > centerDepth) faces.push({
        points: [[x, y, part.z], [nx, ny, part.z], [nx, ny, part.top], [x, y, part.top]],
        depth: sideDepth, z: (part.z + part.top) / 2, side: true,
      });
    });
    return faces.map((face, i) => ({ ...face, key: index + '/' + i, part }));
  }).sort((a, b) => (a.depth - b.depth) * Math.cos(pitch) + (a.z - b.z) * Math.sin(pitch));

  return <svg {...pointer} role="img" aria-label="泡体 3D 排料图" viewBox={[-radius, -radius, 2 * radius, 2 * radius].join(' ')}>
    {faces.map(({ points, key, part, side }) => <polygon key={key} points={points.map(project).join(' ')}
      fill={part.fill} fillOpacity={side ? 0.78 : 1} stroke="#315968" vectorEffect="non-scaling-stroke" strokeWidth="0.7">
      <title>{part.order_no} · {part.l} × {part.w} mm</title>
    </polygon>)}
    <g fill="none" stroke="#315968" strokeDasharray={Math.hypot(l, w, h) / 100} strokeOpacity="0.65">
      {[0, h].map((z) => <polygon key={z} vectorEffect="non-scaling-stroke"
        points={corners.map(([x, y]) => project([x, y, z])).join(' ')} />)}
      {corners.map(([x, y]) => <polyline key={x + '/' + y} vectorEffect="non-scaling-stroke"
        points={[[x, y, 0], [x, y, h]].map(project).join(' ')} />)}
    </g>
  </svg>;
}

function Orthographic({ title, extent, parts }) {
  const [width, height] = extent;
  const pad = Math.max(width, height) * 0.04;
  return <figure>
    <figcaption>{title}</figcaption>
    <svg role="img" aria-label={title} viewBox={[-pad, -pad, width + 2 * pad, height + 2 * pad].join(' ')}>
      <rect width={width} height={height} fill="white" stroke="#315968" vectorEffect="non-scaling-stroke" />
      {parts.map(({ x, y, l, w, fill, order_no }, index) => <rect key={index} x={x} y={y} width={l} height={w}
        fill={fill} stroke="#315968" strokeWidth="0.7" vectorEffect="non-scaling-stroke"><title>{order_no}</title></rect>)}
    </svg>
  </figure>;
}

export function FoamDrawing({ foam }) {
  const dialog = useRef(null);
  const drag = useRef(null);
  const dialogTitle = useId();
  const [angle, setAngle] = useState(initialAngle);
  const [zoom, setZoom] = useState(1);
  const [selection, setSelection] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const layers = foam.sections.flatMap((section) => section.layers);
  const layer = layers[selection];
  const size = [foam.length_mm, foam.width_mm, foam.height_mm];
  const [l, w, h] = size;
  const parts = layers.flatMap((group, index) => group.parts.map((part) => ({
    ...part, z: group.z, top: group.z + group.repeat * group.thickness, fill: colors[index % colors.length],
  })));
  const front = [...parts].sort((a, b) => b.y - a.y).map((part) => ({
    ...part, y: h - part.top, w: part.top - part.z,
  }));
  const side = [...parts].sort((a, b) => a.x - b.x).map((part) => ({
    ...part, x: part.y, y: h - part.top, l: part.w, w: part.top - part.z,
  }));
  const changeZoom = (delta) => setZoom((value) => Math.min(4, Math.max(0.6, value * delta)));
  const turn = (dx, dy) => setAngle((value) => ({
    yaw: (value.yaw + dx) % (Math.PI * 2), pitch: Math.max(0, Math.min(Math.PI / 2, value.pitch + dy)),
  }));
  const pointer = {
    onPointerDown(event) {
      if (event.button !== 0 || drag.current) return;
      drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove(event) {
      const previous = drag.current;
      if (event.pointerId !== previous?.id) return;
      turn((event.clientX - previous.x) * 0.012, (event.clientY - previous.y) * 0.01);
      drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    },
    onLostPointerCapture() { drag.current = null; },
  };

  return <div className="drawing">
    <div className="subheading"><h3>泡体 {foam.code} · 第 {foam.copy} 块</h3>
      <span>{l} × {w} × {h} mm · 毛利用率 {(foam.utilization * 100).toFixed(2)}%</span>
    </div>
    <div className="nesting-grid">
      <figure className="foam-preview">
        <figcaption>3D 排图</figcaption>
        <button className="foam-open" type="button" aria-label="放大 3D 排图" onClick={() => {
          dialog.current.showModal();
          setExpanded(true);
        }}>
          <Foam3D size={size} parts={parts} angle={angle} />
          <span>放大查看 ↗</span>
        </button>
      </figure>
      <div className="foam-orthographic">
        <label>俯视层组 <select value={selection} onChange={(event) => setSelection(Number(event.target.value))}>
          {layers.map((group, index) => <option key={index} value={index}>第 {index + 1} 组 · Z {group.z} mm · {group.repeat} 层 × {group.thickness} mm</option>)}
        </select></label>
        {layer && <Orthographic title="俯视图" extent={[l, w]}
          parts={layer.parts.map((part) => ({ ...part, fill: colors[selection % colors.length] }))} />}
        <Orthographic title="正视图" extent={[l, h]} parts={front} />
        <Orthographic title="侧视图" extent={[w, h]} parts={side} />
      </div>
    </div>
    <dialog ref={dialog} className="foam-dialog" aria-labelledby={dialogTitle} onClose={() => setExpanded(false)}>
      <div className="foam-toolbar">
        <h3 id={dialogTitle}>泡体 {foam.code} · 3D 排图</h3>
        <div className="actions">
          <button type="button" aria-label="缩小" onClick={() => changeZoom(1 / 1.25)}>−</button>
          <button type="button" aria-label="放大" onClick={() => changeZoom(1.25)}>+</button>
          <button type="button" onClick={() => turn(Math.PI / 2, 0)}>旋转 90°</button>
          <button type="button" onClick={() => { setAngle(initialAngle); setZoom(1); }}>复位</button>
          <button type="button" onClick={() => dialog.current.close()}>关闭</button>
        </div>
      </div>
      {expanded && <Foam3D size={size} parts={parts} angle={angle} zoom={zoom} pointer={pointer} />}
    </dialog>
  </div>;
}
