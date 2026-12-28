import { W, H } from './line-edges.js';
import { overlaps } from './line-stations.js';

export function draftHistory(state, action) {
  if (action.type === 'open') return { draft: action.draft, past: [] };
  const { draft, past } = state;
  if (action.type === 'undo') {
    return past.length ? { draft: past.at(-1).draft, past: past.slice(0, -1) } : state;
  }
  if (!draft || action.type !== 'edit') return state;
  const { patch, index, edge, group } = action;
  if (Object.keys(patch).every(key => draft[key] === patch[key])) return state;
  return {
    draft: { ...draft, ...patch },
    past: group && group === state.group ? past : [...past.slice(-49), { draft, index, edge }],
    group,
  };
}

export function removeStation(nodes, index) {
  return nodes.filter((_, i) => i !== index).map(n => ({
    ...n,
    ...(n.output_roles && { output_roles: n.output_roles.filter((_, i) => n.outputs[i] !== index) }),
    ...(n.output_ports && { output_ports: n.output_ports.filter((_, i) => n.outputs[i] !== index) }),
    outputs: n.outputs?.filter(t => t !== index).map(t => t > index ? t - 1 : t) ?? null,
  }));
}

export function wheelScale(scale, delta, mode) {
  const pixels = delta * (mode === 1 ? 32 : mode === 2 ? 100 : 1);
  const factor = Math.pow(1.12, -Math.max(-2, Math.min(2, pixels / 100)));
  return Math.max(0.25, Math.min(2, scale * factor));
}

// Keep the same canvas point under the cursor, including when the drawing
// is smaller than the viewport and native scroll offsets cannot go negative.
export function zoomFrame(el, frame, ratio, x, y) {
  const dx = (el.scrollLeft + x - frame.left) * ratio - x;
  const dy = (el.scrollTop + y - frame.top) * ratio - y;
  return positionFrame(el, dx, dy);
}

export function positionFrame(el, dx, dy) {
  const scrollLeft = Math.max(0, Math.round(dx));
  const scrollTop = Math.max(0, Math.round(dy));
  return {
    left: Math.max(0, -dx), top: Math.max(0, -dy),
    width: scrollLeft + el.clientWidth, height: scrollTop + el.clientHeight,
    scrollLeft, scrollTop,
  };
}

export function alignStation(nodes, index, raw, scale, bypass = false) {
  const others = nodes.filter((_, i) => i !== index);
  const coord = value => Math.max(0, Math.min(12000, Math.round(value)));
  const point = { x: coord(raw.x), y: coord(raw.y) };
  const guides = [];
  if (bypass) return { point, guides };

  // All station cards have the same size, so their centres and edges line up together.
  const threshold = 7 / scale;
  const nearest = axis => {
    let distance = Infinity, match;
    for (const n of others) {
      const delta = Math.abs(n[axis] - point[axis]);
      if (delta <= threshold && delta < distance) {
        distance = delta;
        match = n[axis];
      }
    }
    return match;
  };
  const x = nearest('x'), y = nearest('y');
  const snapped = { x: x ?? point.x, y: y ?? point.y };
  if (overlaps(others, snapped)) return { point, guides };
  if (x != null) {
    const ys = [snapped.y, ...others.filter(n => n.x === x).map(n => n.y)];
    guides.push({ x: x + W / 2, y: Math.min(...ys), height: Math.max(...ys) + H - Math.min(...ys) });
  }
  if (y != null) {
    const xs = [snapped.x, ...others.filter(n => n.y === y).map(n => n.x)];
    guides.push({ y: y + H / 2, x: Math.min(...xs), width: Math.max(...xs) + W - Math.min(...xs) });
  }
  return { point: snapped, guides };
}
