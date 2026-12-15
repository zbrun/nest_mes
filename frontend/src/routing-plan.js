const axes = [
  { index: 0, name: 'X', start: 'x', length: 'l', operation: '立切 · 横切' },
  { index: 1, name: 'Y', start: 'y', length: 'w', operation: '立切 · 竖切' },
];

function separate(parts, { start, length }) {
  const sorted = [...parts].sort((a, b) => a[start] - b[start]);
  let end = sorted[0][start] + sorted[0][length];
  for (const part of sorted.slice(1)) {
    if (part[start] >= end) return end;
    end = Math.max(end, part[start] + part[length]);
  }
}

function rectangularCuts(parts, region) {
  const cuts = [];

  function visit(rectangles, bounds) {
    const occupied = {
      x: Math.min(...rectangles.map(({ x }) => x)),
      y: Math.min(...rectangles.map(({ y }) => y)),
      right: Math.max(...rectangles.map(({ x, l }) => x + l)),
      top: Math.max(...rectangles.map(({ y, w }) => y + w)),
    };
    const { x, y, right, top } = occupied;
    if (x < bounds.x || y < bounds.y || right > bounds.right || top > bounds.top) return false;

    function cut(axis, position) {
      const span = axis.name === 'X' ? `Y ${bounds.y}–${bounds.top}` : `X ${bounds.x}–${bounds.right}`;
      cuts.push({ operation: axis.operation, line: `${axis.name} = ${position}，${span} mm`, axis: axis.index, position, bounds });
    }

    if (x > bounds.x) cut(axes[0], x);
    if (right < bounds.right) cut(axes[0], right);
    bounds = { ...bounds, x, right };
    if (y > bounds.y) cut(axes[1], y);
    if (top < bounds.top) cut(axes[1], top);
    bounds = occupied;
    if (rectangles.length === 1) return true;

    for (const axis of axes) {
      const position = separate(rectangles, axis);
      if (position === undefined) continue;
      const left = rectangles.filter((part) => part[axis.start] < position);
      const right = rectangles.filter((part) => part[axis.start] >= position);
      const endKey = axis.name === 'X' ? 'right' : 'top';
      cut(axis, position);
      return visit(left, { ...bounds, [endKey]: position }) && visit(right, { ...bounds, [axis.start]: position });
    }
    return false;
  }

  return visit(parts, region) ? cuts : null;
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
    preview: { region: whole, cuts: breaks.map((position) => ({ ...whole, axis: 0, position })) },
  });

  for (const section of sections) {
    const sectionNumber = foam.sections.indexOf(section) + 1;
    const segment = { min: [section.x, 0, 0], max: [section.x + section.length, foam.width_mm, foam.height_mm] };
    const heightCuts = new Set();
    for (const [index, layer] of section.layers.entries()) {
      if (!layer.parts.length) continue;
      const target = `第 ${sectionNumber} 段 · 第 ${index + 1} 层组`;
      const heights = [];
      for (let n = 0; n <= layer.repeat; n++) {
        const height = layer.z + n * layer.thickness;
        if (height <= 0 || height >= foam.height_mm || heightCuts.has(height)) continue;
        heightCuts.add(height);
        heights.push(height);
      }
      if (heights.length) steps.push({
        operation: '片切', target, instructions: `按 Z = ${heights.join('、')} mm 切块`,
        output: `${layer.thickness} mm 厚 · ${layer.repeat} 块`,
        preview: { region: segment, cuts: heights.map((position) => ({ ...segment, axis: 2, position })) },
      });
    }

    for (const [index, layer] of section.layers.entries()) {
      if (!layer.parts.length) continue;
      const target = `第 ${sectionNumber} 段 · 第 ${index + 1} 层组`;
      const slab = { min: [section.x, 0, layer.z], max: [section.x + section.length, foam.width_mm, layer.z + layer.thickness] };
      const preview = { region: slab };
      const cuts = rectangularCuts(layer.parts, { x: section.x, y: 0, right: section.x + section.length, top: foam.width_mm });
      if (!cuts) {
        steps.push({ operation: '人工复核', target, instructions: '该层组无法通过贯通直切分块', output: '待复核', preview });
        continue;
      }
      if (!cuts.length) {
        steps.push({ operation: '成品交接', target, instructions: '泡块尺寸已符合排料图', output: `${layer.parts.length * layer.repeat} 件成品`, preview });
      }
      const runs = [];
      for (const { operation, line, axis, position, bounds } of cuts) {
        const plane = { axis, position, min: [bounds.x, bounds.y, slab.min[2]], max: [bounds.right, bounds.top, slab.max[2]] };
        const last = runs.at(-1);
        if (last?.operation === operation) {
          last.lines.push(line);
          last.planes.push(plane);
        } else runs.push({ operation, lines: [line], planes: [plane] });
      }
      for (const [runIndex, { operation, lines, planes }] of runs.entries()) {
        steps.push({
          operation, target, instructions: `${layer.repeat} 块使用相同切法`, lines,
          output: runIndex === runs.length - 1 ? `${layer.parts.length * layer.repeat} 件成品` : '交下一道立切',
          preview: { ...preview, cuts: planes },
        });
      }
    }
  }
  return steps;
}
