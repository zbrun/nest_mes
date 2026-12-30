import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { box, group, cyl } from './kit.mjs';
import { batch } from './scene.mjs';
import { pose } from './motion.mjs';
import { productionRig } from './production-rig.mjs';
import { planPorts } from '../production-ports.js';

const v = (x, y, z = 0) => new T.Vector3(x, y, z);
const deck = .74;
const key = (a, b) => JSON.stringify([a, b]);
// Leave the raw stock on the infeed half of a cutter, then pass through its tool.
function atBed(node, rig, fraction) {
  const offset = rig.station.model === 'GHH8'
    ? pose({ id: 'GHH8', mode: 'slice' }, { length: rig.length }, fraction).x
    : ['GHL', 'CK', 'VC'].includes(rig.station.kind) ? (fraction * 2 - 1) * Math.min(1.48, rig.length / 2 - 1) : 0;
  return v(node.x + Math.cos(node.angle) * offset * rig.scale,
    node.y + Math.sin(node.angle) * offset * rig.scale, deck);
}

const states = { idle:'空闲', running:'运行中', maintenance:'维护中', down:'故障停机' };
const short = (s, n) => s.length <= n ? s : s.slice(0, n - 1) + '…';
function element(parent, tag, name, text = '') {
  const el = document.createElement(tag);
  el.className = name;
  el.textContent = text;
  parent.appendChild(el);
  return el;
}

// Round only the external conveyor elbows. Inside the machine the centreline stays straight.
function conveyorPath(points) {
  const vertices = points.map(([x, y]) => v(x, y, deck));
  const path = new T.CurvePath();
  let here = vertices[0];
  function straight(p) {
    if (here.distanceTo(p) > .00001) path.add(new T.LineCurve3(here, p));
    here = p;
  }
  for (let i = 1; i + 1 < vertices.length; i++) {
    const p = vertices[i], a = vertices[i - 1], b = vertices[i + 1];
    const r = Math.min(1.65, a.distanceTo(p) * .48, p.distanceTo(b) * .48);
    const turn = p.clone().addScaledVector(b.clone().sub(p).normalize(), r);
    straight(p.clone().addScaledVector(a.clone().sub(p).normalize(), r));
    if (r > .001) path.add(new T.QuadraticBezierCurve3(here, p, turn));
    here = turn;
  }
  straight(vertices.at(-1));
  return path;
}

function beltPattern() {
  const bitmap = document.createElement('canvas');
  bitmap.width = 192;
  bitmap.height = 128;
  const g = bitmap.getContext('2d');
  // Satin steel rollers turn across the entire bed; the moving stock shows the feed direction.
  g.fillStyle = '#244653';
  g.fillRect(0, 0, 192, 128);
  for (let x = 0; x < 192; x += 24) {
    const shade = g.createLinearGradient(x, 0, x + 23, 0);
    shade.addColorStop(0, '#577780');
    shade.addColorStop(.25, '#adc3c7');
    shade.addColorStop(.42, '#d9e1e1');
    shade.addColorStop(.7, '#a3b8be');
    shade.addColorStop(1, '#57707b');
    g.fillStyle = shade;
    g.fillRect(x + 1, 0, 22, 128);
  }
  const edge = g.createLinearGradient(0, 0, 0, 128);
  edge.addColorStop(0, '#15323d80');
  edge.addColorStop(.13, '#15323d00');
  edge.addColorStop(.87, '#15323d00');
  edge.addColorStop(1, '#15323d80');
  g.fillStyle = edge;
  g.fillRect(0, 0, 192, 128);
  const map = new T.CanvasTexture(bitmap);
  map.colorSpace = T.SRGBColorSpace;
  map.wrapS = T.RepeatWrapping;
  map.anisotropy = 4;
  return map;
}

function buildBelt(root, path, map) {
  const length = path.getLength(), count = Math.max(3, Math.ceil(length * 8));
  const points = Array.from({ length: count + 1 }, (_, i) => path.getPoint(i / count));
  const normals = points.map((p, i) => {
    const d = (points[i + 1] || p).clone().sub(points[i - 1] || p).normalize();
    return v(-d.y, d.x);
  });
  function strip(a, b, z0, z1, material) {
    const xyz = [], uvs = [], indices = [];
    points.forEach((p, i) => {
      const n = normals[i], j = 2 * i;
      xyz.push(p.x + n.x * a, p.y + n.y * a, p.z + z0, p.x + n.x * b, p.y + n.y * b, p.z + z1);
      uvs.push(i * length / count / 1.9, 0, i * length / count / 1.9, 1);
      if (i) indices.push(j - 2, j, j + 1, j - 2, j + 1, j - 1);
    });
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(xyz, 3));
    geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new T.Mesh(geo, material);
    root.add(mesh);
  }
  const metal = new T.MeshStandardMaterial({color:0x244554, side:T.DoubleSide});
  const trim = new T.MeshStandardMaterial({color:0x7899a4, side:T.DoubleSide});
  const surface = new T.MeshStandardMaterial({ map, side:T.DoubleSide, roughness:.55, metalness:.23 });
  strip(-.91, .91, 0, 0, surface);
  for (const side of [-1, 1]) {
    strip(.98 * side, .98 * side, -.29, .06, metal);
    strip(.88 * side, .98 * side, .06, .06, trim);
    strip(.88 * side, .88 * side, -.015, .06, metal);
    for (let i = 0; i < length; i += 2.7) {
      const index = Math.min(count, Math.round((i + .3) / length * count));
      const p = points[index].clone().addScaledVector(normals[index], .77 * side);
      cyl(root, p.x, p.y, .29, .055, .58, 'steel', 'z', 8);
      cyl(root, p.x, p.y, .04, .13, .08, 'dark', 'z', 8);
    }
  }
  return surface;
}

function buildBlock(stage) {
  const root = new T.Group();
  const layers = stage === 0 || stage === 3 ? 1 : 4, pieces = stage === 2 ? 2 : 1;
  for (let k = 0; k < layers; k++) {
    for (let i = 0; i < pieces; i++) {
      const w = 1.36 / pieces, h = .62 / layers;
      box(root, 0, (i - (pieces - 1) / 2) * w, -.31 + h * (k + .5), 1.85, w - .02, h - .013,
        stage === 3 ? 0xf2ce8e : k % 2 ? 0xffcf73 : 0xffdf94, .026);
    }
  }
  if (stage === 3) for (const x of [-.52, .52]) box(root, x, 0, 0, .078, 1.38, .64, 0x2a9285, .008);
  batch({root});
  return root;
}

function contactShadow() {
  const bitmap = document.createElement('canvas');
  bitmap.width = bitmap.height = 96;
  const g = bitmap.getContext('2d');
  const shade = g.createRadialGradient(48, 48, 3, 48, 48, 48);
  shade.addColorStop(0, '#162c3c87');
  shade.addColorStop(.56, '#273d4e36');
  shade.addColorStop(1, '#30475800');
  g.fillStyle = shade; g.fillRect(0, 0, 96, 96);
  return new T.CanvasTexture(bitmap);
}

function disposeTree(scene) {
  const resources = new Set();
  scene.traverse(obj => {
    if (obj.geometry) resources.add(obj.geometry);
    if (obj.shadow) resources.add(obj.shadow);
    for (const m of [obj.material].flat()) if (m) {
      resources.add(m);
      if (m.map) resources.add(m.map);
    }
  });
  resources.forEach(r => r.dispose());
}

export function createProductionScene(host, line, onSelect) {
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  const scene = new T.Scene();
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-label', line.name + ' 设备与物料三维图，拖动旋转、滚轮缩放');
  host.appendChild(canvas);
  const labels = element(host, 'div', 'machine-label-layer');
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65));
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, .05, 5000);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, canvas);
  controls.minZoom = .48;
  controls.maxZoom = 7;
  controls.minPolarAngle = .004;
  controls.maxPolarAngle = 1.29;
  controls.screenSpacePanning = true;
  const sun = new T.DirectionalLight(0xfff6e6, 2.18);
  const sky = new T.HemisphereLight(0xf1f6fb, 0xd2d6d6, 1.56);
  const fill = new T.DirectionalLight(0xe2eeff, .82);
  sky.position.set(0, 0, 10);
  fill.position.set(4, -5, 4);
  scene.add(sun, sun.target, sky, fill);
  const rigs = new Map(), dims = new Map();
  for (const station of line.stations) {
    const rig = productionRig(station);
    const scale = Math.min(1, 6.65 / rig.length, 3.35 / rig.span);
    dims.set(station.code, { length: rig.length * scale, span: rig.span * scale });
    rigs.set(station.code, { ...rig, station, scale });
  }
  const { nodes, edges } = planPorts(line, dims);
  const pickable = [], placement = [], bounds = new T.Box3(), framing = [];
  const shadow = contactShadow();
  const pad = new T.MeshBasicMaterial({ map: shadow, transparent: true, depthWrite: false });
  for (const [code, rig] of rigs) {
    const n = nodes.get(code);
    const root = new T.Group();
    root.rotation.z = n.angle;
    root.position.set(n.x, n.y, deck - rig.scale * rig.bed);
    root.scale.setScalar(rig.scale);
    root.add(rig.root); scene.add(root);
    root.userData.station = code;
    pickable.push(root);
    const box3 = new T.Box3().setFromObject(root);
    bounds.union(box3);
    framing.push(box3);
    const size = box3.getSize(v());
    const footprint = new T.Mesh(new T.PlaneGeometry(size.x + 2.6, size.y + 2.4), pad);
    footprint.position.set(n.x, n.y, .015);
    scene.add(footprint);
    const label = element(labels, 'button', 'machine-name');
    label.type = 'button';
    label.dataset.code = code;
    const name = ['manual','WCS'].includes(rig.station.kind) ? rig.station.name.replace(/^[AB] 路/, '') : rig.station.model || rig.station.name;
    element(label, 'span', 'machine-code', code);
    element(label, 'strong', '', short(name, 10));
    rig.status = element(label, 'small', '');
    label.title = rig.station.name + '　' + rig.station.machine_code + (rig.schematic ? '　通用结构示意' : '');
    label.onclick = () => onSelect(code);
    rig.label = label;
    const junction = edges.filter(edge => edge.to === code).length > 1 || edges.filter(edge => edge.from === code).length > 1;
    placement.push({ el: label, point: v(n.x, n.y, box3.max.z), box: box3, junction });
    // Recessed corner marks leave the conveyor openings clear.
    const halo = new T.Group();
    const x = size.x / 2 + .34, y = size.y / 2 + .34;
    const selection = new T.MeshBasicMaterial({ color: 0x0a78cc, side:T.DoubleSide });
    for (const a of [-1,1]) for (const b of [-1,1]) {
      const h = new T.Mesh(new T.PlaneGeometry(.85, .095), selection);
      h.position.set(a * (x - .38), b * y, .026);
      const l = new T.Mesh(new T.PlaneGeometry(.095, .85), selection);
      l.position.set(a * x, b * (y - .38), .026);
      halo.add(h, l);
    }
    halo.position.set(n.x, n.y, 0);
    halo.visible = false;
    scene.add(halo); rig.halo = halo;
  }
  const paths = new Map(), belts = [], ports = [];
  const beltRoot = group(scene, '输送带');
  const junctions = new Set();
  for (const edge of edges) {
    const k = key(edge.from, edge.to), back = paths.get(key(edge.to, edge.from));
    if (edge.points.length < 2) continue;
    const start = nodes.get(edge.from), end = nodes.get(edge.to);
    const path = conveyorPath(edge.points);
    if (!path.curves.length) continue;
    const trip = new T.CurvePath();
    // The feed side is set by the oriented machine axis, including transfer back through an inlet.
    const endOfBed = (n, point) => ((point.x - n.x) * Math.cos(n.angle) + (point.y - n.y) * Math.sin(n.angle)) > 0 ? 1 : 0;
    trip.add(new T.LineCurve3(atBed(start, rigs.get(edge.from), endOfBed(start, path.getPoint(0))), path.getPoint(0)));
    path.curves.forEach(segment => trip.add(segment));
    trip.add(new T.LineCurve3(path.getPoint(1), atBed(end, rigs.get(edge.to), endOfBed(end, path.getPoint(1)))));
    const record = { edge, trip };
    paths.set(k, record);
    if (back) continue;
    const map = beltPattern();
    // Two lanes sharing one discharge port use one transfer table, not overlapping rollers.
    const fork = edge.points.length > 2 && edges.find(other => other !== edge && other.from === edge.from
      && other.points.length > 2 && other.points[1][0] === edge.points[1][0] && other.points[1][1] === edge.points[1][1]);
    let external = path;
    if (fork) {
      const [x, y] = edge.points[1], [nextX, nextY] = edge.points[2];
      const out = v(nextX - x, nextY - y).normalize();
      external = conveyorPath([[x + out.x * .94, y + out.y * .94], ...edge.points.slice(2)]);
      if (!junctions.has(edge.from)) {
        junctions.add(edge.from);
        const [x0, y0] = edge.points[0];
        const outer = v(x0 - x, y0 - y).normalize();
        const stem = conveyorPath([[x0, y0], [x + outer.x * .94, y + outer.y * .94]]);
        if (stem.curves.length) {
          const trunk = beltPattern(), deckSurface = buildBelt(beltRoot, stem, trunk);
          belts.push({ ...record, map:trunk, surface:deckSurface, k, trunk:true });
        }
        box(beltRoot, x, y, deck - .16, 1.91, 1.91, .28, 'dark', .04);
        for (const dx of [-.7, .7]) for (const dy of [-.7, .7])
          cyl(beltRoot, x + dx, y + dy, .25, .082, .5, 'steel');
        for (let i = -5; i <= 5; i++) {
          cyl(beltRoot, x, y + i * .163, deck - .07, .071, 1.78, i % 2 ? 'silver' : 'belt', 'x', 12);
        }
        for (const sign of [-1, 1]) box(beltRoot, x + sign * .58, y, deck, .085, 1.84, .026, 'yellow');
      }
    }
    const surface = buildBelt(beltRoot, external, map);
    belts.push({ ...record, surface, map, k });
    for (const input of [false, true]) {
      const point = path.getPoint(input ? 1 : 0);
      const tag = element(labels, 'span', 'machine-port', input ? '进' : '出');
      tag.dataset.input = String(input);
      tag.hidden = true;
      ports.push({ edge, tag, input });
      placement.push({ el: tag, point, side: input ? edge.toSide : edge.fromSide });
    }
  }
  batch({root:beltRoot});
  bounds.expandByObject(beltRoot);
  const stageCenter = bounds.getCenter(v());
  const extent = bounds.getSize(v()).length();
  const reach = extent * .55;
  sun.castShadow = true;
  sun.position.copy(stageCenter).addScaledVector(v(-4, 5, 15).normalize(), extent * 1.6);
  sun.target.position.copy(stageCenter);
  Object.assign(sun.shadow.camera, { left:-reach, right:reach, bottom:-reach, top:reach, near:.1, far:extent * 4 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.normalBias = .014;
  sun.shadow.bias = -.00012;
  sun.shadow.radius = 4;
  sun.shadow.intensity = .75;
  const floor = new T.Mesh(new T.PlaneGeometry(extent * 6, extent * 6),
    new T.ShadowMaterial({ color: 0x334859, opacity: .25 }));
  floor.position.set(stageCenter.x, stageCenter.y, -.018);
  floor.receiveShadow = true;
  scene.add(floor);
  for (const b of belts) {
    for (const p of b.trip.getSpacedPoints(8)) framing.push(new T.Box3(p.clone().add(v(-1,-1,-.74)), p.clone().add(v(1,1,0))));
  }
  const blocks = new Map(), labelPosition = v(), projectedBox = new T.Box3();
  const materialLabels = [];
  let width = 0, height = 0, plan = false, hideNames = false, stopped = false;
  function project({ el, point, box, junction, side }) {
    const uv = labelPosition.copy(point).project(camera);
    let x = width * (1 + uv.x) / 2;
    let y = height * (1 - uv.y) / 2;
    if (box) {
      projectedBox.copy(box).applyMatrix4(camera.matrixWorldInverse);
      const m = camera.projectionMatrix.elements;
      const top = height * (1 - (projectedBox.max.y * m[5] + m[13])) / 2;
      const limb = junction && (x < width / 2 ? 'right' : 'left');
      if (limb) {
        const sign = limb === 'right' ? 1 : -1;
        const edge = sign > 0 ? projectedBox.max.x : projectedBox.min.x;
        x = width * (1 + edge * m[0] + m[12]) / 2 + sign * 14;
        y = top + (projectedBox.max.y - projectedBox.min.y) * m[5] * height / 4;
        el.dataset.anchor = limb;
        el.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px) translate(' + (sign > 0 ? '0' : '-100%') + ',-50%)';
        return;
      }
      y = Math.max(26, Math.max(top, y - 14) - 8);
    } else if (side) {
      // Keep the port next to its roller bed, clear of passing stock at corners.
      const axis = side === 'left' || side === 'right' ? v(0, 1) : v(1, 0);
      axis.transformDirection(camera.matrixWorldInverse);
      const sign = Math.abs(axis.y) > Math.abs(axis.x) ? -Math.sign(axis.y) : Math.sign(axis.x);
      const offset = sign * (14 + camera.zoom * height * .92 / (camera.top - camera.bottom));
      x += axis.x * offset;
      y += 12 - axis.y * offset;
      for (const mark of materialLabels) {
        if (Math.abs(y - mark.y) < 26 && Math.abs(x - mark.x) < mark.gap) {
          x = mark.x + (x < mark.x ? -mark.gap : mark.gap);
        }
      }
      x = T.MathUtils.clamp(x, 14, width - 14);
    } else {
      materialLabels.push({ x, y, gap: 21 + 4 * el.textContent.length });
    }
    el.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px) translate(-50%,-100%)';
  }
  function render() {
    if (stopped || !width || !height) return;
    renderer.render(scene, camera);
    materialLabels.length = 0;
    for (const b of blocks.values()) if (b.root.visible) project({ el:b.label, point:b.root.position.clone().add(v(0, 0, .42)) });
    for (const item of placement) if (!item.el.hidden) project(item);
  }
  function fit(top = false) {
    plan = top;
    const dir = (top ? v(0, -.008, 1) : v(-10, -40, 40)).normalize();
    camera.zoom = 1;
    camera.position.copy(stageCenter).addScaledVector(dir, 1200);
    controls.target.copy(stageCenter);
    camera.lookAt(stageCenter);
    camera.updateMatrixWorld();
    const projected = new T.Box3();
    for (const box of framing) projected.union(box.clone().applyMatrix4(camera.matrixWorldInverse));
    const size = projected.getSize(v()), offset = projected.getCenter(v());
    const scale = Math.max(size.x / Math.max(120, width - 62), size.y / Math.max(120, height - 98));
    camera.left = offset.x - width * scale / 2;
    camera.right = offset.x + width * scale / 2;
    camera.top = offset.y + (height / 2 + 12) * scale;
    camera.bottom = camera.top - height * scale;
    camera.updateProjectionMatrix();
    controls.update();
    render();
  }
  const resize = new ResizeObserver(() => {
    width = host.clientWidth; height = host.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height);
    fit(plan);
  });
  resize.observe(host);
  controls.addEventListener('change', render);
  const ray = new T.Raycaster();
  let origin;
  canvas.onpointerdown = e => { origin = [e.clientX, e.clientY]; };
  canvas.onclick = e => {
    if (!origin || Math.hypot(e.clientX - origin[0], e.clientY - origin[1]) > 4) return;
    const rect = canvas.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2((e.clientX - rect.left) * 2 / width - 1, 1 - (e.clientY - rect.top) * 2 / height), camera);
    let obj = ray.intersectObjects(pickable, true)[0]?.object;
    while (obj && !obj.userData.station) obj = obj.parent;
    onSelect(obj?.userData.station || '');
  };
  let lastShadow = 0;
  function update({ pieces, selected, focus, machines, trialMode }) {
    const now = performance.now();
    if (now - lastShadow > 100) {
      renderer.shadowMap.needsUpdate = true;
      lastShadow = now;
    }
    const bySource = new Map(pieces.map(p => [p.from, p]));
    const active = new Map(pieces.map(p => [key(p.from, p.to), p]));
    for (const [code, rig] of rigs) {
      const here = bySource.get(code);
      const device = machines[rig.station.machine_code];
      const status = rig.station.enabled === false ? '停用' : !device ? '未绑定' :
        ['down', 'maintenance'].includes(device.status) ? states[device.status] :
        here?.action || (pieces.some(p => p.to === code) ? '接料' : trialMode ? '待料' : states[device.status] || '状态未知');
      if (rig.status.textContent !== status) rig.status.textContent = status || '待料';
      rig.label.dataset.working = String(!!here);
      rig.label.dataset.off = String(!device || rig.station.enabled === false || ['down', 'maintenance'].includes(device.status));
      rig.label.hidden = hideNames && selected !== code;
      rig.halo.visible = selected === code || focus?.station_code === code || focus?.destination === code;
      rig.label.setAttribute('aria-pressed', String(rig.halo.visible));
      rig.pose = rig.update(here?.from === code && here.to === code ? here.action : null, here?.progress || 0);
    }
    for (const { edge, tag, input } of ports) {
      const code = input ? edge.to : edge.from;
      const reverse = active.has(key(edge.to, edge.from))
        || (focus?.station_code === edge.to && focus?.destination === edge.from);
      const moving = active.has(key(edge.from, edge.to)) || reverse;
      tag.hidden = !(selected ? selected === code : moving || (focus?.station_code === edge.from && focus?.destination === edge.to));
      const receiving = reverse ? !input : input;
      tag.dataset.input = String(receiving);
      tag.textContent = receiving ? '进' : '出';
    }
    for (const b of belts) {
      const flow = b.trunk ? pieces.find(p => p.from === b.edge.from && p.to !== p.from)
        : active.get(b.k) || active.get(key(b.edge.to, b.edge.from));
      const reversed = flow?.from === b.edge.to;
      b.map.repeat.x = reversed ? -1 : 1;
      b.map.offset.x = flow ? -flow.progress * b.trip.getLength() / 1.9 : 0;
      b.surface.color.set(flow ? 0xa5eddc : (focus?.station_code === b.edge.from && focus.destination === b.edge.to) ? 0x83d9ff : 0xffffff);
    }
    const visible = new Set(pieces.map(p => p.id));
    for (const [id, block] of blocks) {
      if (visible.has(id)) continue;
      block.root.removeFromParent();
      disposeTree(block.root);
      block.label.remove();
      blocks.delete(id);
    }
    for (const item of pieces) {
      const n = nodes.get(item.from);
      if (!n) continue;
      const path = paths.get(key(item.from, item.to))?.trip;
      if (item.to !== item.from && !path) continue;
      let b = blocks.get(item.id);
      if (!b) {
        const root = group(scene, item.id);
        const shapes = [0, 1, 2, 3].map(stage => { const part = buildBlock(stage); root.add(part); return part; });
        const label = element(labels, 'div', 'machine-block-id', short(item.id, 12));
        b = { root, label, shapes };
        blocks.set(item.id, b);
      }
      b.root.visible = true; b.label.hidden = false;
      b.shapes.forEach((model, i) => { model.visible = i === item.stage; });
      const rig = rigs.get(item.from);
      const pose = rig.pose || {};
      const p = path ? path.getPoint(item.progress) : atBed(n, rig, item.progress);
      b.root.position.copy(p);
      b.root.position.z += .32 + (path ? 0 : pose.lift || 0);
      const tangent = path?.getTangent(item.progress);
      b.root.rotation.set(0, 0, tangent ? Math.atan2(tangent.y, tangent.x) : n.angle);
      if (!path && pose.roll) b.root.rotateX(pose.roll);
    }
    render();
  }
  return {
    update, fit,
    info: { edges, missing: line.stations.flatMap(n => (n.outputs || []).filter(code => !paths.has(key(n.code, code))).map(code => n.code + ' → ' + code)), schematic: [...rigs.values()].filter(r => r.schematic).map(r => r.station.code) },
    labels(visible) {
      hideNames = !visible;
      rigs.forEach(r => { r.label.hidden = hideNames; });
      render();
    },
    zoom(factor) {
      camera.zoom = T.MathUtils.clamp(camera.zoom * factor, controls.minZoom, controls.maxZoom);
      camera.updateProjectionMatrix(); render();
    },
    dispose() {
      stopped = true;
      resize.disconnect();
      controls.removeEventListener('change', render);
      controls.dispose();
      disposeTree(scene);
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove(); labels.remove();
    },
  };
}
