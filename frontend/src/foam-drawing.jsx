import { useEffect, useId, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';

const colors = ['#87cbc0', '#e4cb91', '#a7c8de', '#c8b5dc', '#bace94'];
const initialAngle = { yaw: Math.PI / 4, pitch: Math.PI / 6 };

function Foam3D({ size, parts, angle, zoom = 1, pointer }) {
  const [l, w, h] = size;
  const host = useRef(null);
  const draw = useRef(null);
  const view = useRef({ angle, zoom });
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    view.current = { angle, zoom };
    draw.current?.();
  }, [angle, zoom]);

  useEffect(() => {
    const element = host.current;
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      setUnavailable(true);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor('#f1f6f7');
    element.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const extent = Math.hypot(l, w, h);
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, extent / 100, extent * 6);
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const material = new THREE.MeshLambertMaterial();
    const block = new THREE.InstancedMesh(geometry, material, parts.length);
    const matrix = new THREE.Matrix4();
    const unitEdges = new THREE.EdgesGeometry(geometry);
    const corners = unitEdges.getAttribute('position');
    const vertices = new Float32Array(parts.length * corners.count * 3);
    const point = new THREE.Vector3();
    for (const [index, part] of parts.entries()) {
      matrix.makeScale(part.l, part.top - part.z, part.w);
      matrix.setPosition(part.x + part.l / 2 - l / 2, (part.top + part.z) / 2 - h / 2,
        part.y + part.w / 2 - w / 2);
      block.setMatrixAt(index, matrix);
      block.setColorAt(index, new THREE.Color(part.fill));
      for (let vertex = 0; vertex < corners.count; vertex += 1) {
        point.fromBufferAttribute(corners, vertex).applyMatrix4(matrix);
        point.toArray(vertices, (index * corners.count + vertex) * 3);
      }
    }
    scene.add(block);
    const seams = new THREE.BufferGeometry();
    seams.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    const foam = new THREE.BoxGeometry(l, h, w);
    const edges = new THREE.EdgesGeometry(foam);
    const outline = new THREE.LineBasicMaterial({ color: '#315968' });
    const seamMaterial = new THREE.LineBasicMaterial({ color: '#426776', transparent: true, opacity: 0.65 });
    scene.add(new THREE.LineSegments(seams, seamMaterial));
    scene.add(new THREE.LineSegments(edges, outline));
    const light = new THREE.DirectionalLight(0xffffff, 1.85);
    light.position.set(1, 3, 2);
    scene.add(light, new THREE.AmbientLight(0xffffff, 1.25));

    draw.current = () => {
      if (!element.clientWidth || !element.clientHeight) return;
      const { angle, zoom } = view.current;
      const { yaw, pitch } = angle;
      const aspect = element.clientWidth / element.clientHeight;
      const halfHeight = extent * 0.55 / (zoom * Math.min(1, aspect));
      camera.left = -halfHeight * aspect;
      camera.right = halfHeight * aspect;
      camera.top = halfHeight;
      camera.bottom = -halfHeight;
      camera.updateProjectionMatrix();
      camera.position.set(
        extent * 2 * Math.cos(pitch) * Math.sin(yaw),
        extent * 2 * Math.sin(pitch),
        extent * 2 * Math.cos(pitch) * Math.cos(yaw),
      );
      camera.lookAt(0, 0, 0);
      renderer.render(scene, camera);
    };
    const observer = new ResizeObserver(() => {
      if (!element.clientWidth || !element.clientHeight) return;
      renderer.setSize(element.clientWidth, element.clientHeight, false);
      draw.current();
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      draw.current = null;
      block.dispose();
      geometry.dispose();
      unitEdges.dispose();
      seams.dispose();
      seamMaterial.dispose();
      material.dispose();
      foam.dispose();
      edges.dispose();
      outline.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [l, w, h, parts]);

  return <div {...pointer} className="foam-model" role="img" aria-label="泡体 3D 排料图" ref={host}>
    {unavailable && <p>当前浏览器无法使用 WebGL，可查看右侧三视图。</p>}
  </div>;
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
  const parts = useMemo(() => foam.sections.flatMap((section) => section.layers).flatMap((group, index) =>
    group.parts.map((part) => ({
      ...part, z: group.z, top: group.z + group.repeat * group.thickness, fill: colors[index % colors.length],
    }))), [foam]);
  const front = [...parts].sort((a, b) => b.y - a.y).map((part) => ({
    ...part, y: h - part.top, w: part.top - part.z,
  }));
  const side = [...parts].sort((a, b) => a.x - b.x).map((part) => ({
    ...part, x: part.y, y: h - part.top, l: part.w, w: part.top - part.z,
  }));
  const changeZoom = (delta) => setZoom((value) => Math.min(4, Math.max(0.6, value * delta)));
  const turn = (dx, dy) => setAngle((value) => ({
    yaw: (value.yaw + dx) % (Math.PI * 2), pitch: Math.max(0, Math.min(Math.PI / 2 - 0.01, value.pitch + dy)),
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
