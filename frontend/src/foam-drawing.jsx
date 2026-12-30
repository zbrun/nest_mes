import { useEffect, useId, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { layerParts, placedParts, placementGroups } from './material-appearance.js';

const initialAngle = { yaw: Math.PI / 4, pitch: Math.PI / 6 };

export function Foam3D({ size, parts, angle = initialAngle, zoom = 1, pointer, plane, rotation = 0, orbit, frameScale = 1, showOutline = true, label = '泡体 3D 排料图', fallback = '当前浏览器无法使用 WebGL，可查看右侧三视图。' }) {
  const [l, w, h] = size;
  const host = useRef(null);
  const draw = useRef(null);
  const update = useRef(null);
  const view = useRef({ angle, zoom, frameScale });
  const orbitView = useRef(null);
  const displayedRotation = useRef(rotation);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    view.current = { angle, zoom, frameScale };
    draw.current?.();
  }, [angle, zoom, frameScale]);
  useEffect(() => {
    const start = displayedRotation.current;
    if (start === rotation || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      displayedRotation.current = rotation;
      draw.current?.();
      return;
    }
    const begun = performance.now();
    let frame;
    function move(now) {
      const progress = Math.min(1, (now - begun) / 540);
      displayedRotation.current = start + (rotation - start) * (1 - (1 - progress) ** 3);
      draw.current?.();
      if (progress < 1) frame = requestAnimationFrame(move);
    }
    frame = requestAnimationFrame(move);
    return () => cancelAnimationFrame(frame);
  }, [rotation]);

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
    function positionCamera({ yaw, pitch }) {
      camera.position.set(
        extent * 2 * Math.cos(pitch) * Math.sin(yaw),
        extent * 2 * Math.sin(pitch),
        extent * 2 * Math.cos(pitch) * Math.cos(yaw),
      );
      camera.lookAt(0, 0, 0);
    }

    let controls;
    function updateOrbit() {
      orbitView.current = { direction: camera.position.clone().normalize(), zoom: camera.zoom };
      draw.current?.();
    }
    if (orbit) {
      positionCamera(initialAngle);
      controls = new OrbitControls(camera, renderer.domElement);
      controls.enablePan = false;
      controls.minZoom = 0.6;
      controls.maxZoom = 4;
      controls.touches.TWO = THREE.TOUCH.DOLLY_ROTATE;
      if (orbitView.current) {
        camera.position.copy(orbitView.current.direction).multiplyScalar(extent * 2);
        camera.zoom = orbitView.current.zoom;
        controls.update();
      }
      controls.addEventListener('change', updateOrbit);
      orbit.current = controls;
    }
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    // Keep the seams visible where freshly cut faces still touch.
    const material = new THREE.MeshLambertMaterial({ polygonOffset: !showOutline, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    const matrix = new THREE.Matrix4();
    const unitEdges = new THREE.EdgesGeometry(geometry);
    const corners = unitEdges.getAttribute('position');
    const point = new THREE.Vector3();
    const color = new THREE.Color();
    const foam = new THREE.BoxGeometry(l, h, w);
    const edges = new THREE.EdgesGeometry(foam);
    const outline = new THREE.LineBasicMaterial({ color: '#315968' });
    const seamMaterial = new THREE.LineBasicMaterial({ color: '#426776', transparent: true, opacity: 0.65 });
    const cutMaterial = new THREE.MeshBasicMaterial({ color: '#e58931', side: THREE.DoubleSide, transparent: true, opacity: 0.64, depthTest: false, depthWrite: false });
    const model = new THREE.Group();
    const shapes = new THREE.Group();
    if (showOutline) model.add(new THREE.LineSegments(edges, outline));
    model.add(shapes);
    scene.add(model);

    function clearShapes() {
      for (const shape of shapes.children) {
        if (shape.isInstancedMesh) shape.dispose();
        else shape.geometry.dispose();
      }
      shapes.clear();
    }

    update.current = (boxes, planeCorners) => {
      clearShapes();
      const block = new THREE.InstancedMesh(geometry, material, boxes.length);
      const vertices = new Float32Array(boxes.length * corners.count * 3);
      for (const [index, part] of boxes.entries()) {
        matrix.makeScale(part.l, part.top - part.z, part.w);
        matrix.setPosition(part.x + part.l / 2 - l / 2, (part.top + part.z) / 2 - h / 2, part.y + part.w / 2 - w / 2);
        block.setMatrixAt(index, matrix);
        block.setColorAt(index, color.set(part.fill));
        for (let vertex = 0; vertex < corners.count; vertex += 1) {
          point.fromBufferAttribute(corners, vertex).applyMatrix4(matrix);
          point.toArray(vertices, (index * corners.count + vertex) * 3);
        }
      }
      const seams = new THREE.BufferGeometry();
      seams.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
      shapes.add(block, new THREE.LineSegments(seams, seamMaterial));
      if (planeCorners) {
        const planeGeometry = new THREE.BufferGeometry();
        const positions = planeCorners.flatMap(([x, y, z]) => [x - l / 2, z - h / 2, y - w / 2]);
        planeGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        planeGeometry.setIndex([0, 1, 2, 0, 2, 3]);
        const cut = new THREE.Mesh(planeGeometry, cutMaterial);
        cut.renderOrder = 1;
        shapes.add(cut);
      }
      draw.current?.();
    };
    const light = new THREE.DirectionalLight(0xffffff, 1.85);
    light.position.set(1, 3, 2);
    scene.add(light, new THREE.AmbientLight(0xffffff, 1.25));

    draw.current = () => {
      if (!element.clientWidth || !element.clientHeight) return;
      const { angle, zoom, frameScale } = view.current;
      const aspect = element.clientWidth / element.clientHeight;
      const halfHeight = extent * 0.55 * frameScale / ((controls ? 1 : zoom) * Math.min(1, aspect));
      camera.left = -halfHeight * aspect;
      camera.right = halfHeight * aspect;
      camera.top = halfHeight;
      camera.bottom = -halfHeight;
      camera.updateProjectionMatrix();
      if (!controls) positionCamera(angle);
      model.rotation.x = displayedRotation.current;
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
      if (controls) {
        controls.removeEventListener('change', updateOrbit);
        controls.dispose();
        orbit.current = null;
      }
      draw.current = null;
      update.current = null;
      clearShapes();
      geometry.dispose();
      unitEdges.dispose();
      seamMaterial.dispose();
      cutMaterial.dispose();
      material.dispose();
      foam.dispose();
      edges.dispose();
      outline.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [l, w, h, orbit, showOutline]);
  useEffect(() => {
    update.current?.(parts, plane);
  }, [l, w, h, parts, plane, orbit, showOutline]);

  return <div {...pointer} className="foam-model" role="img" aria-label={label} ref={host}>
    {unavailable && (typeof fallback === 'string' ? <p>{fallback}</p> : fallback)}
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
  const [repeatLayer, setRepeatLayer] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const layers = useMemo(() => placementGroups(foam), [foam]);
  const layer = layers[selection];
  const size = [foam.length_mm, foam.width_mm, foam.height_mm];
  const [l, w, h] = size;
  const parts = useMemo(() => placedParts(layers), [layers]);
  const front = useMemo(() => [...parts].sort((a, b) => b.y - a.y).map((part) => ({
    ...part, y: h - part.top, w: part.top - part.z,
  })), [parts, h]);
  const side = useMemo(() => [...parts].sort((a, b) => a.x - b.x).map((part) => ({
    ...part, x: part.y, y: h - part.top, l: part.w, w: part.top - part.z,
  })), [parts, h]);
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
      <span>{l} × {w} × {h} mm · 利用率 {(foam.utilization * 100).toFixed(2)}%</span>
    </div>
    <div className="nesting-grid">
      <figure className="foam-preview">
        <figcaption>3D 排图</figcaption>
        <button className="foam-open" type="button" aria-label="放大 3D 排图" onClick={() => {
          dialog.current.showModal();
          setExpanded(true);
        }}>
          <Foam3D size={size} parts={parts} angle={angle} />
          <span>放大</span>
        </button>
      </figure>
      <div className="foam-orthographic">
        <div className="layer-controls">
          <label>俯视层组<select value={selection} onChange={(event) => {
            setSelection(Number(event.target.value));
            setRepeatLayer(0);
          }}>
            {layers.map((group, index) => <option key={index} value={index}>第 {index + 1} 组 · Z {group.z} mm · {group.repeat} 层 × {group.thickness} mm</option>)}
          </select></label>
          {layer?.repeat > 1 && <label>组内层号<input type="number" min="1" max={layer.repeat} value={repeatLayer + 1}
            onChange={(event) => setRepeatLayer(Math.min(layer.repeat, Math.max(1, Math.trunc(Number(event.target.value)))) - 1)} /></label>}
        </div>
        {layer && <Orthographic title="俯视图" extent={[l, w]}
          parts={layerParts(layer, repeatLayer)} />}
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
