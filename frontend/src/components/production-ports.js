import { place } from './line-stations.js';

const direction = { right: [1, 0], top: [0, 1], left: [-1, 0], bottom: [0, -1] };
const angle = { right: 0, top: Math.PI / 2, left: Math.PI, bottom: -Math.PI / 2 };
const opposite = { right: 'left', left: 'right', top: 'bottom', bottom: 'top' };

function compass(x, y) {
  if (!x && !y) return null;
  if (Math.abs(x) >= Math.abs(y)) return x > 0 ? 'right' : 'left';
  return y > 0 ? 'top' : 'bottom';
}

function consensus(sides) {
  let x = 0, y = 0;
  for (const side of sides) {
    x += direction[side][0];
    y += direction[side][1];
  }
  return compass(x, y);
}

// 双向传送带共用物理端口。退料从进料端送回，反向上料从出料端进入。
function role(a, b) {
  const configured = a.output_roles?.[a.outputs.indexOf(b.code)];
  if (configured) return configured;
  const incoming = a.inputs.some(code => !a.outputs.includes(code));
  const outgoing = a.outputs.some(code => !a.inputs.includes(code));
  if (incoming !== outgoing) return incoming ? 'out' : 'in';
  if (Boolean(a.reverse_feed) !== Boolean(a.return_material)) return a.reverse_feed ? 'out' : 'in';
  return null;
}

function assignPorts(stations) {
  const links = [];
  for (const a of stations.values()) for (const code of a.outputs) {
    const b = stations.get(code);
    if (!b || b === a) continue;
    b.inputs.push(a.code);
    links.push([a, b]);
  }
  for (const [a, b] of links) {
    if (a.ports.has(b.code)) continue;
    const i = a.outputs.indexOf(b.code), j = b.outputs.indexOf(a.code);
    const pair = a.output_ports?.[i] || b.output_ports?.[j]?.slice().reverse();
    const toward = compass(b.x - a.x, b.y - a.y) || 'right';
    const first = j < 0 ? 'out' : role(a, b);
    const last = j < 0 ? 'in' : role(b, a);
    a.ports.set(b.code, { kind: first || (last === 'out' ? 'in' : 'out'), side: pair?.[0] || toward });
    b.ports.set(a.code, { kind: last || (first === 'in' ? 'out' : 'in'), side: pair?.[1] || opposite[toward] });
  }
  for (const a of stations.values()) {
    if (a.kind === 'manual') continue;
    const ports = [...a.ports.values()];
    a.heading = consensus(ports.filter(p => p.kind === 'out').map(p => p.side))
      || consensus(ports.filter(p => p.kind === 'in').map(p => opposite[p.side]));
  }
  // 对称分支的两条出线相互抵消时，主管道在下游机台的进料侧分流。
  for (const a of stations.values()) {
    if (a.kind === 'manual' || a.heading) continue;
    const sides = [];
    for (const code of a.outputs) {
      const b = stations.get(code);
      if (b?.heading) sides.push(opposite[b.heading]);
    }
    a.heading = consensus(sides) || 'right';
  }
  for (const a of stations.values()) {
    if (a.kind === 'manual') continue;
    for (const p of a.ports.values()) p.side = p.kind === 'out' ? a.heading : opposite[a.heading];
  }
  return links;
}

function shift([x, y], side, distance) {
  const [dx, dy] = direction[side];
  return [x + dx * distance, y + dy * distance];
}

function outside(a, side, gap = 0) {
  return shift([a.x, a.y], side, (direction[side][0] ? a.halfX : a.halfY) + gap);
}

function clear([x, y], [u, v], boxes) {
  return !boxes.some(b => Math.min(x, u) < b.right && Math.max(x, u) > b.left
    && Math.min(y, v) < b.top && Math.max(y, v) > b.bottom);
}

function simplify(points) {
  const result = [];
  for (const point of points) {
    const a = result.at(-2), b = result.at(-1);
    if (b && b[0] === point[0] && b[1] === point[1]) continue;
    if (a && ((a[0] === b[0] && b[0] === point[0]) || (a[1] === b[1] && b[1] === point[1]))) result.pop();
    result.push(point);
  }
  return result;
}

// 仅在机壳外边线与端口的交点上寻路。按距离和转弯数择路，避免穿过第三台设备。
function corridor(start, end, boxes, first, last) {
  const axis = values => [...new Set(values)].sort((a, b) => a - b);
  const xs = axis([start[0], end[0], ...boxes.flatMap(b => [b.left, b.right])]);
  const ys = axis([start[1], end[1], ...boxes.flatMap(b => [b.bottom, b.top])]);
  const queue = [], best = new Map();
  function push(i, j, horizontal, parent) {
    const point = [xs[i], ys[j]];
    if (parent && !clear(parent.point, point, boxes)) return;
    const distance = p => Math.abs(point[0] - p[0]) + Math.abs(point[1] - p[1]);
    const cost = parent ? parent.cost + distance(parent.point) + (horizontal !== parent.horizontal ? 1 : 0) : 0;
    const key = (j * xs.length + i) * 2 + Number(horizontal);
    if (best.get(key) <= cost) return;
    best.set(key, cost);
    const remaining = distance(end);
    const estimate = cost + remaining + (!remaining && horizontal !== last ? 1 : 0);
    queue.push({ i, j, key, point, horizontal, parent, cost, estimate });
  }
  push(xs.indexOf(start[0]), ys.indexOf(start[1]), first, null);
  while (queue.length) {
    queue.sort((a, b) => b.estimate - a.estimate || a.cost - b.cost);
    const cur = queue.pop();
    if (cur.cost > best.get(cur.key)) continue;
    const { i, j, point } = cur;
    if (point[0] === end[0] && point[1] === end[1]) {
      const route = [];
      for (let step = cur; step; step = step.parent) route.push(step.point);
      return route.reverse();
    }
    if (i) push(i - 1, j, true, cur);
    if (i + 1 < xs.length) push(i + 1, j, true, cur);
    if (j) push(i, j - 1, false, cur);
    if (j + 1 < ys.length) push(i, j + 1, false, cur);
  }
  return null;
}

function route(a, b, fromSide, toSide, equipment) {
  const s = outside(a, fromSide), t = outside(b, toSide);
  for (const gap of [1.2, 0.6, 0.15, 0.01]) {
    const boxes = equipment.map(n => ({
      code: n.code, left: n.x - (n.halfX + gap), right: n.x + (n.halfX + gap),
      bottom: n.y - (n.halfY + gap), top: n.y + (n.halfY + gap),
    }));
    const p = outside(a, fromSide, gap), q = outside(b, toSide, gap);
    if (!clear(s, p, boxes.filter(box => box.code !== a.code))
      || !clear(q, t, boxes.filter(box => box.code !== b.code))) continue;
    const path = corridor(p, q, boxes, Boolean(direction[fromSide][0]), Boolean(direction[toSide][0]));
    if (path) return simplify([s, ...path, t]);
  }
  return null;
}

export function planPorts(line, specs) {
  const legacy = line.stations.every(s => s.outputs == null && !s.x && !s.y);
  const stations = new Map(line.stations.map((s, i, rows) => {
    const fallback = place(i);
    const position = legacy ? fallback : s;
    return [s.code, { ...s, x: (position.x ?? fallback.x) / 26, y: -(position.y ?? fallback.y) / 26,
      outputs: s.outputs ?? (rows[i + 1] ? [rows[i + 1].code] : []), inputs: [], ports: new Map() }];
  }));
  const links = assignPorts(stations);
  const nodes = new Map(), edges = [];
  const equipment = [...stations.values()];
  for (const a of equipment) {
    const { length, span } = specs.get(a.code);
    const vertical = a.heading === 'top' || a.heading === 'bottom';
    a.halfX = (vertical ? span : length) / 2;
    a.halfY = (vertical ? length : span) / 2;
    nodes.set(a.code, { x: a.x, y: a.y, angle: angle[a.heading] ?? 0, length, span });
  }
  for (const [a, b] of links) {
    const first = a.ports.get(b.code), last = b.ports.get(a.code);
    const points = last.points ? last.points.slice().reverse() : route(a, b, first.side, last.side, equipment);
    if (!points) continue;
    first.points = points;
    edges.push({ from: a.code, to: b.code, points, fromSide: first.side, toSide: last.side });
  }
  return { nodes, edges };
}
