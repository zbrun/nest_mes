const axes = [
  { index: 0, name: 'X', start: 'x', length: 'l', operation: '立切 · 横切' },
  { index: 1, name: 'Y', start: 'y', length: 'w', operation: '立切 · 竖切' },
];

function throughPositions(parts, { start, length, index }, { min, max }) {
  const sorted = [...parts].sort((a, b) => a[start] - b[start]);
  const positions = new Set([sorted[0][start]]);
  let end = sorted[0][start] + sorted[0][length];
  for (const part of sorted.slice(1)) {
    if (part[start] >= end) {
      positions.add(end);
      positions.add(part[start]);
    }
    end = Math.max(end, part[start] + part[length]);
  }
  positions.add(end);
  return [...positions].filter((value) => min[index] < value && value < max[index]);
}

function cutTree(parts, bounds) {
  const { min, max } = bounds;
  if (parts.some(({ x, y, l, w }) => x < min[0] || y < min[1] || x + l > max[0] || y + w > max[1])) return null;
  const positions = axes.map((axis) => throughPositions(parts, axis, bounds));
  if (positions.every((list) => !list.length)) return parts.length === 1 ? { cuts: [[], []], children: [] } : null;

  const edges = positions.map((list, axis) => [min[axis], ...list, max[axis]]);
  const cells = new Map();
  for (const part of parts) {
    const [column, row] = axes.map(({ start, index }) => edges[index].findIndex((edge) => edge > part[start]) - 1);
    const key = row * edges[0].length + column;
    if (!cells.has(key)) cells.set(key, { column, row, parts: [] });
    cells.get(key).parts.push(part);
  }

  const children = [];
  for (const { column, row, parts: cell } of cells.values()) {
    const child = cutTree(cell, {
      min: [edges[0][column], edges[1][row], min[2]],
      max: [edges[0][column + 1], edges[1][row + 1], max[2]],
    });
    if (!child) return null;
    if (child.cuts.some((list) => list.length)) children.push(child);
  }
  const cuts = positions.map((list, axis) => list.map((position) => ({ ...bounds, axis, position })));
  return { cuts, children };
}

function takeCuts(node, axis, cuts, blocked) {
  cuts.push(...node.cuts[axis]);
  if (node.cuts[1 - axis].length) {
    const remaining = [...node.cuts];
    remaining[axis] = [];
    blocked.push({ ...node, cuts: remaining });
    return;
  }
  for (const child of node.children) takeCuts(child, axis, cuts, blocked);
}

function queueOperation(steps, jobs, axis) {
  const previews = [];
  const lines = [];
  let finished = 0;
  for (const job of jobs) {
    const cuts = [];
    const blocked = [];
    for (const node of job.pending) takeCuts(node, axis, cuts, blocked);
    job.pending = blocked;
    if (!cuts.length) continue;
    if (!blocked.length) finished += job.finishedCount;
    previews.push({ region: job.region, target: job.target, cuts });
    for (const { position, min, max } of cuts) {
      const other = 1 - axis;
      lines.push(`${job.target} · ${axes[axis].name} = ${position}，${axes[other].name} ${min[other]}–${max[other]} mm · ${job.repeat} 块`);
    }
  }
  if (!previews.length) return;
  steps.push({
    operation: axes[axis].operation,
    target: previews.length === 1 ? previews[0].target : `${previews.length} 个层组`,
    instructions: '按顺序完成本工序刀位',
    output: finished ? `${finished} 件成品` : '交下一道立切',
    lines,
    previews,
  });
}

function cuttingStages(jobs, axis) {
  const steps = [];
  const schedule = jobs.map((job) => ({ ...job }));
  while (schedule.some(({ pending }) => pending.length)) {
    queueOperation(steps, schedule, axis);
    axis = 1 - axis;
  }
  return steps;
}

const separations = {
  '立切 · 横切': { operation: '分段', instructions: '沿 X 刀缝分开已切断的泡段，按排料段号交接', output: '独立泡段' },
  '片切': { operation: '分层', instructions: '沿 Z 刀缝分开已切开的泡片，按厚度和层组交接', output: '独立层组' },
  '立切 · 竖切': { operation: '分宽', instructions: '沿 Y 刀缝分开已切开的宽度块，按排料位置交接', output: '独立宽度块' },
};

export function withSeparationSteps(steps) {
  return steps.flatMap((step, index) => {
    const separation = separations[step.operation];
    if (!separation || steps[index + 1]?.operation === separation.operation) return [step];
    return [step, {
      ...separation,
      target: step.target,
      previews: step.previews?.map(({ region, target }) => ({ region, target })),
    }];
  });
}

export function buildRoutingPlan(foam, upright) {
  const steps = [];
  const sections = foam.sections.filter(({ layers }) => layers.some(({ parts }) => parts.length));
  if (!sections.length) return steps;

  if (upright) steps.push({ operation: '人工翻转', target: '原泡', instructions: '翻转 90°，由站立变为平放', output: '平放泡棉', flip: true });

  const whole = { min: [0, 0, 0], max: [foam.length_mm, foam.width_mm, foam.height_mm] };
  const breaks = [...new Set(sections.flatMap(({ x, length }) => [x, x + length]))]
    .filter((x) => x > 0 && x < foam.length_mm).sort((a, b) => a - b);
  if (breaks.length) steps.push({
    operation: '立切 · 横切', target: '原泡断段',
    instructions: `垂直于运动方向，在 X = ${breaks.join('、')} mm 处横切`,
    output: `${sections.length} 个有排料的泡段`,
    previews: [{ region: whole, cuts: breaks.map((position) => ({ ...whole, axis: 0, position })) }],
  });

  const slices = [];
  const sliceLines = [];
  const jobs = [];
  const handoffs = [];
  let slicedBlocks = 0;
  for (const section of sections) {
    const sectionNumber = foam.sections.indexOf(section) + 1;
    const segment = { min: [section.x, 0, 0], max: [section.x + section.length, foam.width_mm, foam.height_mm] };
    const heightCuts = new Set();
    let sectionBlocks = 0;
    for (const [index, layer] of section.layers.entries()) {
      if (!layer.parts.length) continue;
      const target = `第 ${sectionNumber} 段 · 第 ${index + 1} 层组`;
      for (let n = 0; n <= layer.repeat; n++) {
        const height = layer.z + n * layer.thickness;
        if (height > 0 && height < foam.height_mm) heightCuts.add(height);
      }
      sectionBlocks += layer.repeat;
      const slab = { min: [section.x, 0, layer.z], max: [section.x + section.length, foam.width_mm, layer.z + layer.thickness] };
      const tree = cutTree(layer.parts, slab);
      const previews = [{ region: slab }];
      const finishedCount = layer.parts.length * layer.repeat;
      if (!tree) handoffs.push({ operation: '人工复核', target, instructions: '该层组无法通过贯通直切分块', output: '待复核', previews });
      else if (tree.cuts.every((list) => !list.length)) handoffs.push({ operation: '成品交接', target, instructions: '泡块尺寸已符合排料图', output: `${finishedCount} 件成品`, previews });
      else jobs.push({ target, region: slab, finishedCount, repeat: layer.repeat, pending: [tree] });
    }
    if (heightCuts.size) {
      const heights = [...heightCuts].sort((a, b) => a - b);
      slices.push({ region: segment, target: `第 ${sectionNumber} 段`, cuts: heights.map((position) => ({ ...segment, axis: 2, position })) });
      sliceLines.push(...heights.map((height) => `第 ${sectionNumber} 段 · Z = ${height} mm`));
      slicedBlocks += sectionBlocks;
    }
  }
  if (slices.length) steps.push({
    operation: '片切', target: '排料泡段', instructions: '按泡段连续切到各层组厚度',
    output: `${slicedBlocks} 块`, lines: sliceLines, previews: slices,
  });

  const crosscutFirst = cuttingStages(jobs, 0);
  const ripFirst = cuttingStages(jobs, 1);
  steps.push(...(crosscutFirst.length <= ripFirst.length ? crosscutFirst : ripFirst), ...handoffs);
  return withSeparationSteps(steps);
}
