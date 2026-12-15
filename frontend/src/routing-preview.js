import { placementGroups } from './material-appearance.js';

const blankColor = '#91a2ae';
const scrapColor = '#cfd5d9';

function splitBlocks(blocks, { axis, position, min, max }) {
  return blocks.flatMap((block) => {
    const covered = block.min.every((value, dim) => min[dim] <= value && block.max[dim] <= max[dim]);
    if (!covered || position <= block.min[axis] || position >= block.max[axis]) return [block];
    const lowerMax = [...block.max];
    lowerMax[axis] = position;
    const upperMin = [...block.min];
    upperMin[axis] = position;
    return [{ min: block.min, max: lowerMax }, { min: upperMin, max: block.max }];
  });
}

export function routingFrames(plan) {
  return [
    { stepIndex: -1, previewIndex: 0 },
    ...plan.flatMap((step, stepIndex) => Array.from(
      { length: step.previews?.length || 1 }, (_, previewIndex) => ({ stepIndex, previewIndex }),
    )),
  ];
}

function spreadPieces(size, pieces) {
  if (pieces.length < 2) return { size, parts: pieces, frameScale: 1 };
  const [l, w, h] = size;
  const distance = 0.55;
  const parts = pieces.map((part) => {
    const dz = ((part.z + part.top) / 2 - h / 2) * distance;
    return { ...part, x: part.x + (part.x + part.l / 2 - l / 2) * distance,
      y: part.y + (part.y + part.w / 2 - w / 2) * distance,
      z: part.z + dz, top: part.top + dz };
  });
  return { size, parts, frameScale: 1 + distance };
}

function blockColor({ min, max }, groups) {
  let containsParts = false;
  for (const { z, repeat, thickness, parts } of groups) {
    if (min[2] >= z + repeat * thickness || max[2] <= z) continue;
    const layer = (min[2] - z) / thickness;
    const exactLayer = Number.isInteger(layer) && layer >= 0 && layer < repeat && max[2] - min[2] === thickness;
    for (const { x, y, l, w, fill } of parts) {
      if (exactLayer && min[0] === x && min[1] === y && max[0] === x + l && max[1] === y + w) {
        return fill;
      }
      if (min[0] < x + l && x < max[0] && min[1] < y + w && y < max[1]) containsParts = true;
    }
  }
  return containsParts ? blankColor : scrapColor;
}

export function routingPicture(foam, plan, { stepIndex, previewIndex }, groups = placementGroups(foam)) {
  const current = plan[stepIndex]?.previews?.[previewIndex];
  const zoomed = current?.region;
  const region = zoomed ?? { min: [0, 0, 0], max: [foam.length_mm, foam.width_mm, foam.height_mm] };
  const size = region.max.map((value, axis) => value - region.min[axis]);
  let blocks = [region];
  if (zoomed) {
    for (let index = 0; index <= stepIndex; index++) {
      const previews = plan[index].previews ?? [];
      const last = index === stepIndex ? previewIndex : previews.length - 1;
      for (let position = 0; position <= last; position++) {
        const preview = previews[position];
        if (!preview.cuts || !preview.region.min.every((value, dim) => (
          value === zoomed.min[dim] && preview.region.max[dim] === zoomed.max[dim]
        ))) continue;
        for (const cut of preview.cuts) blocks = splitBlocks(blocks, cut);
      }
    }
  }
  const parts = blocks.map((block) => {
    const { min, max } = block;
    const gap = blocks.length > 1 ? Math.min(Math.max(...size) * 0.002, ...max.map((value, dim) => (value - min[dim]) / 4)) : 0;
    const [x, y, z] = min.map((value, dim) => value - region.min[dim] + gap);
    return {
      x, y, z, l: max[0] - min[0] - 2 * gap, w: max[1] - min[1] - 2 * gap,
      top: max[2] - region.min[2] - gap,
      fill: stepIndex < 0 ? blankColor : blockColor(block, groups),
    };
  });
  return {
    ...spreadPieces(size, parts),
    rotation: stepIndex === -1 && plan[0]?.flip ? -Math.PI / 2 : 0,
  };
}
