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

function planeCorners({ axis, position, min, max }, origin) {
  const [first, second] = [0, 1, 2].filter((dim) => dim !== axis);
  const corner = (a, b) => {
    const point = [...min];
    point[axis] = position;
    point[first] = a;
    point[second] = b;
    return point.map((value, dim) => value - origin[dim]);
  };
  return [
    corner(min[first], min[second]), corner(max[first], min[second]),
    corner(max[first], max[second]), corner(min[first], max[second]),
  ];
}

export function routingFrames(plan) {
  return [
    { stepIndex: -1, previewIndex: 0, cutIndex: 0 },
    ...plan.flatMap((step, stepIndex) => (step.previews ?? [{}]).flatMap((preview, previewIndex) => (
      Array.from({ length: preview.cuts?.length || 1 }, (_, cutIndex) => ({ stepIndex, previewIndex, cutIndex }))
    ))),
  ];
}

export function explosionPieces(foam) {
  const fills = ['#70b9a8', '#8fb8d3', '#e2bb79', '#b9a3d3', '#a7be78'];
  let group = 0;
  return foam.sections.flatMap(({ layers }) => layers.flatMap(({ parts, repeat, thickness, z }) => {
    const fill = fills[group++ % fills.length];
    return Array.from({ length: repeat }, (_, layer) => {
      const bottom = z + layer * thickness;
      return parts.map((part) => ({ ...part, z: bottom, top: bottom + thickness, fill }));
    }).flat();
  }));
}

export function explosionPicture(size, pieces, progress) {
  const [l, w, h] = size;
  if (!progress) return { size, parts: [{ x: 0, y: 0, z: 0, l, w, top: h, fill: '#70b9a8' }], frameScale: 1 };
  const distance = progress * 0.8;
  const parts = pieces.map((part) => {
    const dz = ((part.z + part.top) / 2 - h / 2) * distance;
    return { ...part, x: part.x + (part.x + part.l / 2 - l / 2) * distance,
      y: part.y + (part.y + part.w / 2 - w / 2) * distance,
      z: part.z + dz, top: part.top + dz };
  });
  return { size, parts, frameScale: 1 + distance };
}

export function routingPicture(foam, plan, { stepIndex, previewIndex, cutIndex }) {
  const current = plan[stepIndex]?.previews?.[previewIndex];
  const zoomed = current?.region;
  const region = zoomed ?? { min: [0, 0, 0], max: [foam.length_mm, foam.width_mm, foam.height_mm] };
  const size = region.max.map((value, axis) => value - region.min[axis]);
  const currentCut = current?.cuts?.[cutIndex];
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
        const cuts = preview === current ? preview.cuts.slice(0, cutIndex + 1) : preview.cuts;
        for (const cut of cuts) blocks = splitBlocks(blocks, cut);
      }
    }
  }
  const parts = blocks.map(({ min, max }, index) => {
    const gap = blocks.length > 1 ? Math.min(Math.max(...size) * 0.002, ...max.map((value, dim) => (value - min[dim]) / 4)) : 0;
    const [x, y, z] = min.map((value, dim) => value - region.min[dim] + gap);
    return {
      x, y, z, l: max[0] - min[0] - 2 * gap, w: max[1] - min[1] - 2 * gap,
      top: max[2] - region.min[2] - gap, fill: index % 2 ? '#9bd2c4' : '#70b9a8',
    };
  });
  return {
    size, parts,
    plane: currentCut && planeCorners(currentCut, region.min),
    rotation: stepIndex === -1 && plan[0]?.flip ? -Math.PI / 2 : 0,
  };
}
