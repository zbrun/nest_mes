import { placementGroups } from '../material-appearance.js';
import { groupVerticalCuts } from '../routing-flow.js';
import { blockAppearance, intersectsCut, repeatedLayer, splitBlocks } from '../routing-preview.js';

const separationAxis = { 分段: 0, 分宽: 1, 分层: 2 };

export function buildFoamTimeline({ foam, steps }, tasks) {
  const size = [foam.length_mm, foam.width_mm, foam.height_mm];
  const cuts = [];
  const groups = new Map();
  let separated = [false, false, false];
  const frames = tasks.map((task, index) => {
    const first = cuts.length;
    const step = steps[task.step_index];
    // Transfers can share a step_index with the next program. Only a program selects a preview.
    const preview = step?.previews?.[task.preview_index];
    if (preview?.cuts?.length) {
      if (!groups.has(preview)) {
        groups.set(preview, step.operation === '片切' ? [preview.cuts] : groupVerticalCuts(preview.cuts));
      }
      const group = groups.get(preview)[task.group_index ?? 0];
      const layer = repeatedLayer(foam, preview);
      for (const cut of group) cuts.push({ cut, layer, index });
    }
    const before = separated;
    const axis = separationAxis[task.action];
    if (axis != null && !separated[axis]) separated = separated.with(axis, true);
    return { first, length: cuts.length - first, before, after: separated };
  });
  const flip = steps[0]?.flip ? tasks.findIndex(t => t.action === '人工翻转') : -1;
  return { size, cuts, frames, flip, totalCuts: cuts.length, picture: geometry(size, placementGroups(foam), cuts) };
}

export function seekCut({ cuts, frames }, count) {
  const completed = Math.max(0, Math.min(cuts.length, count));
  if (!completed) return { index: 0, fraction: 0 };
  const { index } = cuts[completed - 1];
  const { first, length } = frames[index];
  return { index, fraction: (completed - first) / length };
}

// Keep just the latest set of physical blocks. A backwards seek replays from stock.
function geometry(size, placements, cuts) {
  const stock = { min: [0, 0, 0], max: size };
  const initial = [{ ...stock, ...blockAppearance(stock, placements) }];
  let blocks = initial;
  let count = 0;
  let previous, picture;
  return (target, separated) => {
    if (target === count && previous === separated) return picture;
    if (target < count) {
      blocks = initial;
      count = 0;
    }
    while (count < target) {
      const { cut, layer } = cuts[count++];
      blocks = splitBlocks(blocks, cut, layer).map(block =>
        block.kind ? block : { ...block, ...blockAppearance(block, placements) });
    }
    previous = separated;
    const spread = size.map((length, axis) => separated[axis] ? Math.max(length * 0.26, Math.max(...size) * 0.12) : 0);
    const parts = blocks.map(block => {
      const { min, max } = block;
      const [x, y, z] = min.map((low, axis) =>
        low + ((low + max[axis]) / (2 * size[axis]) - 0.5) * spread[axis]);
      return { ...block, x, y, z, l: max[0] - min[0], w: max[1] - min[1], top: z + (max[2] - min[2]) };
    });
    picture = {
      size, parts,
      frameScale: Math.hypot(...size.map((v, i) => v + spread[i])) / Math.hypot(...size),
      finishedCount: parts.filter(p => p.kind === 'finished').length,
      scrapCount: parts.filter(p => p.kind === 'scrap').length,
      plane: target < cuts.length ? cuttingPlane(parts, cuts[target]) : undefined,
    };
    return picture;
  };
}

function cuttingPlane(parts, { cut, layer }) {
  const { axis, position } = cut;
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (const part of parts) {
    if (!intersectsCut(part, cut, layer)) continue;
    const offset = [part.x, part.y, part.z];
    for (let d = 0; d < 3; d++) {
      if (d === axis) low[d] = high[d] = position + offset[d] - part.min[d];
      else {
        low[d] = Math.min(low[d], offset[d]);
        high[d] = Math.max(high[d], offset[d] + part.max[d] - part.min[d]);
      }
    }
  }
  if (!Number.isFinite(low[axis])) return;
  const a = (axis + 1) % 3;
  return [low, low.with(a, high[a]), high, high.with(a, low[a])];
}

export function foamAt(timeline, index, fraction) {
  const { first, length, before, after } = timeline.frames[index];
  const progress = Math.min(1, Math.max(0, fraction)) * length;
  const completed = Math.floor(progress + 1e-9);
  const cutCount = first + completed;
  const picture = timeline.picture(cutCount, fraction < 0.5 ? before : after);
  const activeCut = progress - completed > 1e-9 ? timeline.cuts[cutCount].cut : null;
  const upright = index < timeline.flip || (index === timeline.flip && fraction < 0.5);
  const rotation = upright ? -Math.PI / 2 : 0;
  const last = timeline.last;
  if (last?.parts === picture.parts && last.activeCut === activeCut && last.rotation === rotation) return last;
  timeline.last = {
    ...picture, plane: activeCut ? picture.plane : undefined, activeCut,
    rotation, cutCount, totalCuts: timeline.totalCuts, lastCut: timeline.cuts[cutCount - 1]?.cut,
  };
  return timeline.last;
}
