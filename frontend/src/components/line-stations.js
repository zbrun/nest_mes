import { W, H } from './line-edges.js';

export const place = i => ({
  x: 24 + (Math.floor(i / 3) % 2 ? 2 - i % 3 : i % 3) * 226,
  y: 26 + Math.floor(i / 3) * 192,
});

export function topologyDraft(line) {
  const stations = line.stations.map((s, i) => ({
    ...s, model: s.model || '', machine_code: s.machine_code || '',
    ...(s.outputs == null && !s.x && !s.y ? place(i) : {}),
    outputs: s.outputs?.map(code => line.stations.findIndex(n => n.code === code)) ?? null,
  }));
  return { ...line, stations };
}

export function canBind(machine, node, nodes, originalLine, lineCode) {
  if (machine.station_kind !== node.kind || (node.model && machine.model !== node.model)) return false;
  if (nodes.some(n => n.machine_code === machine.code)) return false;
  if (machine.station_code) return !!originalLine && machine.line_code === originalLine.code;
  return !machine.line_code || machine.line_code === (originalLine?.code || lineCode.trim());
}

export function overlaps(nodes, point) {
  return nodes.some(n => Math.abs(n.x - point.x) < W && Math.abs(n.y - point.y) < H);
}

export function freePosition(nodes) {
  let i = 0;
  while (overlaps(nodes, place(i))) i++;
  return place(i);
}

export function dropPoint(viewport, scale, clientX, clientY) {
  const rect = viewport.getBoundingClientRect();
  const coord = (distance, size) => Math.max(0, Math.min(12000, Math.round(distance / scale - size / 2)));
  return {
    x: coord(clientX - rect.left - viewport.clientLeft + viewport.scrollLeft, W),
    y: coord(clientY - rect.top - viewport.clientTop + viewport.scrollTop, H),
  };
}

export function deviceFields(machine, node) {
  return {
    machine_code: machine.code, model: machine.model || '', kind: machine.station_kind,
    name: node?.name || machine.name.slice(0, 100),
    ...(node?.kind === machine.station_kind ? {} : { reverse_feed: false, return_material: false }),
  };
}

export function modelFields(spec, node) {
  return {
    kind: spec.kind, model: spec.model, machine_code: '', name: node?.name || spec.name,
    ...(node?.kind === spec.kind ? {} : { reverse_feed: false, return_material: false }),
  };
}

export function createStation(nodes, spec, point) {
  let index = 1;
  while (nodes.some(n => n.code === 'M' + index)) index++;
  return { ...point, code: 'M' + index, ...modelFields(spec), enabled: true,
    outputs: nodes.length && nodes[0].outputs == null ? null : [] };
}
