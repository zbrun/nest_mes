import { placementGroups } from './material-appearance.js';

const blankColor = '#91a2ae';
const scrapColor = '#cfd5d9';

export function intersectsCut(block, { axis, position, min, max }, layer) {
  if (block.kind === 'scrap' || position <= block.min[axis] || position >= block.max[axis]) return false;
  const copy = layer ? Math.floor((block.min[2] - min[2]) / layer.thickness) : 0;
  if (layer && (copy < 0 || copy >= layer.repeat)) return false;
  const offset = layer ? copy * layer.thickness : 0;
  return block.min[2] >= min[2] + offset && block.max[2] <= max[2] + offset &&
    min[0] <= block.min[0] && block.max[0] <= max[0] && min[1] <= block.min[1] && block.max[1] <= max[1];
}

export function splitBlocks(blocks, cut, layer) {
  const { axis, position } = cut;
  return blocks.flatMap((block) => {
    if (!intersectsCut(block, cut, layer)) return [block];
    const lowerMax = [...block.max];
    lowerMax[axis] = position;
    const upperMin = [...block.min];
    upperMin[axis] = position;
    return [{ min: block.min, max: lowerMax }, { min: upperMin, max: block.max }];
  });
}

export function repeatedLayer(foam, { region, cuts }) {
  if (!cuts?.length || cuts[0].axis === 2) return;
  const section = foam.sections.find(({ x, length }) => region.min[0] === x && region.max[0] === x + length);
  return section?.layers.find(({ z, thickness, repeat }) => (
    repeat > 1 && region.min[2] === z && region.max[2] === z + thickness
  ));
}

export function blockAppearance({ min, max }, groups) {
  let containsParts = false;
  for (const { z, repeat, thickness, parts } of groups) {
    if (min[2] >= z + repeat * thickness || max[2] <= z) continue;
    const layer = (min[2] - z) / thickness;
    const exactLayer = Number.isInteger(layer) && layer >= 0 && layer < repeat && max[2] - min[2] === thickness;
    for (const { x, y, l, w, fill } of parts) {
      if (exactLayer && min[0] === x && min[1] === y && max[0] === x + l && max[1] === y + w) {
        return { fill, kind: 'finished' };
      }
      if (min[0] < x + l && x < max[0] && min[1] < y + w && y < max[1]) containsParts = true;
    }
  }
  return containsParts ? { fill: blankColor, kind: 'blank' } : { fill: scrapColor, kind: 'scrap' };
}

export function routingPicture(foam, plan, stepIndex, groups = placementGroups(foam)) {
  const size = [foam.length_mm, foam.width_mm, foam.height_mm];
  let blocks = [{ min: [0, 0, 0], max: size }];
  for (const step of plan.slice(0, stepIndex + 1)) {
    for (const preview of step.previews ?? []) {
      const layer = repeatedLayer(foam, preview);
      for (const cut of preview.cuts ?? []) blocks = splitBlocks(blocks, cut, layer);
    }
  }
  const spread = size.map((length) => blocks.length > 1 ? Math.max(length * 0.5, Math.max(...size) * 0.13) : 0);
  const parts = blocks.map((block) => {
    const { min, max } = block;
    const [x, y, z] = min.map((value, dim) => {
      const center = (value + max[dim]) / 2;
      return value + (center / size[dim] - 0.5) * spread[dim];
    });
    return {
      x, y, z, l: max[0] - min[0], w: max[1] - min[1],
      top: z + max[2] - min[2],
      fill: stepIndex < 0 ? blankColor : blockAppearance(block, groups).fill,
    };
  });
  return {
    size, parts,
    frameScale: Math.hypot(...size.map((length, dim) => length + spread[dim])) / Math.hypot(...size),
    rotation: stepIndex === -1 && plan[0]?.flip ? -Math.PI / 2 : 0,
  };
}
