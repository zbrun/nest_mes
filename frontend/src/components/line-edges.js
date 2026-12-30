export const W = 174, H = 138;

export function serializeStations(nodes) {
  const codes = nodes.map(n => n.code.trim());
  if (codes.includes('')) throw new Error('请填写每个工位的编号');
  if (new Set(codes.map(code => code.toLowerCase())).size !== codes.length) {
    throw new Error('同一产线内的工位编号必须唯一');
  }
  return nodes.map((node, index) => ({
    ...node, code: codes[index],
    outputs: node.outputs?.map(i => codes[i]) ?? null,
    output_roles: node.output_roles?.map((role, i) => nodes[node.outputs[i]].outputs.includes(index) ? role : null),
  }));
}

export function canConnect(nodes, from, to) {
  return from !== to && !!nodes[to] && !!nodes[from]?.outputs && !nodes[from].outputs.includes(to);
}

// output_ports is parallel to outputs so station code changes do not break a link.
function withOutputs(node, outputs) {
  const next = { ...node, outputs };
  for (const field of ['output_ports', 'output_roles']) {
    if (!node[field]) continue;
    const values = outputs.map(to => node[field][node.outputs.indexOf(to)] ?? null);
    next[field] = values.some(Boolean) ? values : null;
  }
  return next;
}

// Keep the order of sibling outputs: it is also the routing search order.
export function editEdge(nodes, old, next) {
  if (old && !nodes[old.from]?.outputs?.includes(old.to)) return nodes;
  if (next && !canConnect(nodes, next.from, next.to)) return nodes;
  return nodes.map((node, i) => {
    if (i === old?.from && i === next?.from) {
      return withOutputs(node, node.outputs.map(t => t === old.to ? next.to : t));
    }
    if (i === old?.from) return withOutputs(node, node.outputs.filter(t => t !== old.to));
    if (i === next?.from) return withOutputs(node, [...node.outputs, next.to]);
    return node;
  });
}

export function connections(nodes) {
  return nodes.flatMap((n, from) => (n.outputs ?? (from + 1 < nodes.length ? [from + 1] : []))
    .map(to => ({ from, to })));
}

export function linkFor(mode, selected, index) {
  return mode === 'to' ? { from: index, to: selected }
    : { from: selected, to: index, both: mode === 'both' };
}

export function hasLink(nodes, edge) {
  const { from, to, both } = edge;
  return !!nodes[from]?.outputs?.includes(to) && (!both || !!nodes[to]?.outputs?.includes(from));
}

const reverse = ({ from, to }) => ({ from: to, to: from });

export function canRewire(nodes, { from, to }) {
  return canConnect(nodes, from, to) && canConnect(nodes, to, from);
}

function editDirections(nodes, old, next) {
  if (old && !hasLink(nodes, old)) return nodes;
  if (next && (next.from === next.to || !nodes[next.from]?.outputs || !nodes[next.to]?.outputs)) return nodes;

  // Switching direction type only adds or removes the return route.
  if (old && next && old.from === next.from && old.to === next.to) {
    if (!!old.both === !!next.both) return nodes;
    return next.both ? editEdge(nodes, null, reverse(next)) : editEdge(nodes, reverse(old), null);
  }
  if (old && next) {
    const reversing = !old.both && !next.both && old.from === next.to && old.to === next.from;
    if (!reversing && !canRewire(nodes, next)) return nodes;
  }

  // Store a two-way link as two directed outputs in one undoable change.
  const result = editEdge(nodes, old, next);
  if (!old?.both && !next?.both) return result;
  return editEdge(result, old?.both ? reverse(old) : null, next?.both ? reverse(next) : null);
}

function portsFor(nodes, from, to) {
  const read = (a, b) => nodes[a]?.output_ports?.[nodes[a].outputs?.indexOf(b)];
  return read(from, to) || read(to, from)?.slice().reverse();
}

export function editLink(nodes, old, next) {
  const result = editDirections(nodes, old, next);
  if (!next || !hasLink(result, next) || (old && result === nodes)) return result;
  const ports = next.ports || portsFor(nodes, next.from, next.to) || (old && portsFor(nodes, old.from, old.to));
  if (!ports) return result;
  let changed = false;
  const updated = result.map((node, index) => {
    if (index !== next.from && index !== next.to) return node;
    const target = index === next.from ? next.to : next.from;
    const slot = node.outputs?.indexOf(target) ?? -1;
    if (slot < 0) return node;
    const pair = index === next.from ? ports : [ports[1], ports[0]];
    const current = node.output_ports?.[slot];
    if (current && current[0] === pair[0] && current[1] === pair[1]) return node;
    changed = true;
    const output_ports = node.outputs.map((_, i) => i === slot ? pair : node.output_ports?.[i] ?? null);
    return { ...node, output_ports };
  });
  return changed ? updated : result;
}

export function port(node, side) {
  const x = side === 'left' ? 0 : side === 'right' ? W : W / 2;
  const y = side === 'top' ? 0 : side === 'bottom' ? H : H / 2;
  return { x: node.x + x, y: node.y + y };
}

// Use a common elbow at the top or left of the gap, even for reversed links.
// In narrow gaps, split the available clearance evenly.
function elbow(a, b) {
  return Math.min(a, b) + Math.min(24, Math.abs(a - b) / 2);
}

export function outside(point, side, length = 24) {
  return {
    x: point.x + (side === 'left' ? -length : side === 'right' ? length : 0),
    y: point.y + (side === 'top' ? -length : side === 'bottom' ? length : 0),
  };
}

function crosses(p, q, box) {
  return Math.min(p.x, q.x) < box.x + W && Math.max(p.x, q.x) > box.x
    && Math.min(p.y, q.y) < box.y + H && Math.max(p.y, q.y) > box.y;
}

// Honour both chosen sides. Try the direct elbows first, then lanes outside
// the two cards. Unrelated nodes do not influence the path.
export function portPath(a, b, [first, last]) {
  const s = port(a, first), t = port(b, last);
  const dx = t.x - s.x, dy = t.y - s.y;
  if ((first === 'right' && last === 'left' && dx > 0) || (first === 'left' && last === 'right' && dx < 0)) {
    return 'M' + s.x + ',' + s.y + ' H' + elbow(s.x, t.x) + ' V' + t.y + ' L' + t.x + ',' + t.y;
  }
  if ((first === 'bottom' && last === 'top' && dy > 0) || (first === 'top' && last === 'bottom' && dy < 0)) {
    return 'M' + s.x + ',' + s.y + ' V' + elbow(s.y, t.y) + ' H' + t.x + ' L' + t.x + ',' + t.y;
  }

  const p = outside(s, first), q = outside(t, last);
  const xs = [Math.min(a.x, b.x) - 20, Math.max(a.x, b.x) + W + 20, (p.x + q.x) / 2];
  const ys = [Math.min(a.y, b.y) - 20, Math.max(a.y, b.y) + H + 20, (p.y + q.y) / 2];
  let best, cost = Infinity;
  function tryPath(...turns) {
    const points = [s, p, ...turns, q, t];
    let score = turns.length * 8;
    for (let i = 1; i < points.length; i++) {
      const prev = points[i - 1], next = points[i];
      if (crosses(prev, next, a) || crosses(prev, next, b)) score += 100000;
      score += Math.abs(prev.x - next.x) + Math.abs(prev.y - next.y);
    }
    if (score < cost) { cost = score; best = points; }
  }
  tryPath({ x: p.x, y: q.y });
  tryPath({ x: q.x, y: p.y });
  for (const x of xs) tryPath({ x, y: p.y }, { x, y: q.y });
  for (const y of ys) tryPath({ x: p.x, y }, { x: q.x, y });
  for (const x of xs) for (const y of ys) {
    tryPath({ x, y: p.y }, { x, y }, { x: q.x, y });
    tryPath({ x: p.x, y }, { x, y }, { x, y: q.y });
  }
  return 'M' + best.map(point => point.x + ',' + point.y).join(' L');
}

export function routeEdges(nodes, edges) {
  const directions = new Set(edges.map(e => e.from + ':' + e.to));
  return edges.flatMap(({ from, to }) => {
    const both = directions.has(to + ':' + from);
    if (both && from > to) return [];
    const a = nodes[from], b = nodes[to];
    const ports = portsFor(nodes, from, to);
    if (ports) return [{ from, to, both, path: portPath(a, b, ports) }];
    const dx = b.x - a.x, dy = b.y - a.y;
    const xSide = dx > 0 ? 'right' : 'left';
    const ySide = dy > 0 ? 'bottom' : 'top';
    let start, end, bend;
    if (Math.abs(dy) < H + 20 && Math.abs(dx) > W * 2) {
      start = end = 'bottom';
      bend = (s, t) => ' V' + (Math.max(s.y, t.y) + 18) + ' H' + t.x;
    } else if (Math.abs(dx) < W + 20 && Math.abs(dy) > H * 2) {
      start = end = 'right';
      bend = (s, t) => ' H' + (Math.max(s.x, t.x) + 18) + ' V' + t.y;
    } else if (Math.abs(dx) > W * 2 && Math.abs(dy) > H * 2) {
      // Turn in the aisles next to the two stations on a multi-row layout.
      start = ySide;
      end = dx > 0 ? 'left' : 'right';
      bend = (s, t) => ' V' + (s.y + Math.sign(dy) * 24)
        + ' H' + (t.x - Math.sign(dx) * 24) + ' V' + t.y;
    } else if (Math.abs(dy) > H * 2 || (Math.abs(dx) <= W * 2 && Math.abs(dx) / W >= Math.abs(dy) / H)) {
      start = xSide;
      end = dx > 0 ? 'left' : 'right';
      bend = (s, t) => ' H' + elbow(s.x, t.x) + ' V' + t.y;
    } else {
      start = ySide;
      end = dy > 0 ? 'top' : 'bottom';
      bend = (s, t) => ' V' + elbow(s.y, t.y) + ' H' + t.x;
    }
    const s = port(a, start), t = port(b, end);
    const path = 'M' + s.x + ',' + s.y + bend(s, t) + ' L' + t.x + ',' + t.y;
    return [{ from, to, both, path }];
  });
}
