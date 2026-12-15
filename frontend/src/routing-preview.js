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
        if (preview.region !== zoomed || !preview.cuts) continue;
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
