const separationTypes = {
  分段: { axis: 0, unit: '段' },
  分宽: { axis: 1, unit: '个宽度组' },
  分层: { axis: 2, unit: '个层组' },
};
const separating = new Set(Object.keys(separationTypes));

export function groupVerticalCuts(cuts) {
  const groups = [];
  for (const cut of cuts) {
    const previous = groups.at(-1)?.[0];
    if (!previous || previous.axis !== cut.axis ||
      !previous.min.every((value, dim) => value === cut.min[dim] && previous.max[dim] === cut.max[dim])) groups.push([]);
    groups.at(-1).push(cut);
  }
  return groups;
}

function overlaps(block, min, max) {
  return block.min.every((start, axis) => start < max[axis] && block.max[axis] > min[axis]);
}

function split(block, cut, layer, region) {
  const { axis, position, min, max } = cut;
  const copy = layer ? Math.floor((block.min[2] - region.min[2]) / layer.thickness) : 0;
  if (layer && (copy < 0 || copy >= layer.repeat)) return [block];
  const offset = layer ? copy * layer.thickness : 0;
  if (position <= block.min[axis] || position >= block.max[axis]) return [block];
  const covered = block.min.every((start, dim) => {
    if (dim === axis) return true;
    const shift = dim === 2 ? offset : 0;
    return min[dim] + shift <= start && block.max[dim] <= max[dim] + shift;
  });
  if (!covered) return [block];
  const lowerMax = [...block.max];
  const upperMin = [...block.min];
  lowerMax[axis] = position;
  upperMin[axis] = position;
  return [{ ...block, max: lowerMax }, { ...block, min: upperMin }];
}

function describe(block, sections, operation) {
  const section = sections.find(({ x, length }) => block.min[0] >= x && block.max[0] <= x + length);
  const segment = section ? `第 ${sections.indexOf(section) + 1} 段` : '';
  if (operation === '分段') {
    const layer = section?.layers.find(({ z, thickness, repeat }) => block.min[2] >= z && block.max[2] <= z + thickness * repeat);
    if (!layer) return segment || `X ${block.min[0]}–${block.max[0]} mm`;
    return `${segment} · X ${block.min[0]}–${block.max[0]} mm`;
  }
  if (operation === '分层') return `Z ${block.min[2]}–${block.max[2]} mm`;
  return `Y ${block.min[1]}–${block.max[1]} mm`;
}

function groupedLayers(pieces, sections) {
  const groups = new Map();
  return pieces.flatMap((block) => {
    const sectionIndex = sections.findIndex(({ x, length }) => block.min[0] >= x && block.max[0] <= x + length);
    const section = sections[sectionIndex];
    const layerIndex = section?.layers.findIndex(({ z, thickness, repeat }) => {
      const offset = block.min[2] - z;
      return offset >= 0 && offset % thickness === 0 && offset < thickness * repeat
        && block.max[2] - block.min[2] === thickness;
    });
    const layer = section?.layers[layerIndex];
    if (!layer) return [{ block }];

    // A layer group shares a single nesting template and machining sequence.
    const key = [sectionIndex, layerIndex, ...block.min.slice(0, 2), ...block.max.slice(0, 2)].join('/');
    const existing = groups.get(key);
    if (existing) {
      if (block.min[2] < existing.block.min[2]) existing.block = block;
      existing.count++;
      return [];
    }
    const group = { block, count: 1, layerNumber: layerIndex + 1, thickness: layer.thickness };
    groups.set(key, group);
    return [group];
  });
}

export function buildRoutingFlow(foam, steps) {
  const nodes = new Map();
  const source = append(null, 'source', { operation: '选料', target: '原泡', stepIndex: -1 });
  let active = [{ block: { min: [0, 0, 0], max: [foam.length_mm, foam.width_mm, foam.height_mm] }, node: source }];
  const parts = foam.sections.flatMap(({ layers }) => layers.flatMap(({ z, thickness, repeat, parts }) =>
    parts.map(({ x, y, l, w }) => ({ min: [x, y, z], max: [x + l, y + w, z + thickness * repeat], thickness }))));

  function append(parent, id, details) {
    if (!nodes.has(id)) nodes.set(id, { id, ...details, children: new Set() });
    const node = nodes.get(id);
    if (parent && parent !== node) parent.children.add(node);
    return node;
  }

  for (let stepIndex = 0; stepIndex < steps.length; stepIndex++) {
    const step = steps[stepIndex];
    const separation = separating.has(steps[stepIndex + 1]?.operation) ? steps[stepIndex + 1] : null;
    function handoffAfter(cutNode) {
      return append(cutNode, `handoff/${cutNode.id}`, {
        operation: separation.operation, target: cutNode.target, stepIndex: stepIndex + 1,
        previewIndex: cutNode.previewIndex,
      });
    }
    const previews = (step.previews ?? []).map((preview) => ({
      ...preview,
      layer: preview.cuts?.[0]?.axis !== 2
        ? foam.sections.find(({ x, length }) => preview.region.min[0] === x && preview.region.max[0] === x + length)
          ?.layers.find(({ z, thickness }) => z === preview.region.min[2] && z + thickness === preview.region.max[2])
        : undefined,
    }));
    active = active.flatMap(({ block, node }) => {
      const details = { operation: step.operation, target: step.target, stepIndex };
      if (!previews.length) return [{ block, node: append(node, `manual/${stepIndex}/${node.id}`, details) }];
      let pieces = [{ block, node }];
      for (const [index, preview] of previews.entries()) {
        const selected = { ...details, target: preview.target ?? step.target, previewIndex: index };
        if (!preview.cuts?.length) {
          const { min, max } = preview.region;
          const high = preview.layer ? [max[0], max[1], min[2] + preview.layer.thickness * preview.layer.repeat] : max;
          if (overlaps(block, min, high)) {
            return [{ block, node: append(node, `manual/${stepIndex}/${index}/${node.id}`, selected) }];
          }
          continue;
        }
        const groups = step.operation.startsWith('立切') ? groupVerticalCuts(preview.cuts) : [preview.cuts];
        for (const [groupIndex, cuts] of groups.entries()) {
          const id = `cut/${stepIndex}/${index}/${groupIndex}`;
          const cutCount = new Set(cuts.map(({ position }) => position)).size;
          for (const cut of cuts) {
            pieces = pieces.flatMap((piece) => {
              const result = split(piece.block, cut, preview.layer, preview.region);
              if (result.length === 1) return [piece];
              const previous = piece.node;
              const parent = separation && previous.stepIndex === stepIndex && previous.id !== id
                ? handoffAfter(previous) : previous;
              const cutNode = append(parent, id, { ...selected, groupIndex, cutCount });
              return result.map((block) => ({ block, node: cutNode }));
            });
          }
        }
      }
      if (!separation) return pieces;
      const branchesByTask = new Map();
      const unaffected = [];
      for (const piece of pieces) {
        if (piece.node === node) unaffected.push(piece);
        else if (parts.some(({ min, max }) => overlaps(piece.block, min, max))) {
          if (!branchesByTask.has(piece.node)) branchesByTask.set(piece.node, []);
          branchesByTask.get(piece.node).push(piece.block);
        }
      }
      return [...unaffected, ...[...branchesByTask].flatMap(([cutNode, usable]) => {
        const handoff = handoffAfter(cutNode);
        const branches = separation.operation === '分层' ? groupedLayers(usable, foam.sections) : usable.map((block) => ({ block }));
        return branches.map(({ block, count, layerNumber, thickness }) => {
          const label = layerNumber
            ? `第 ${layerNumber} 层组 · ${thickness} mm × ${count} 层`
            : describe(block, foam.sections, separation.operation);
          return {
            block,
            node: append(handoff, `piece/${handoff.id}/${block.min}/${block.max}`, {
              operation: label, block,
            }),
          };
        });
      })];
    });
    if (separation) stepIndex++;
  }
  for (const { block, node } of active) {
    if (node.children.size || (node.stepIndex !== undefined && node.operation !== '成品交接')) continue;
    const [x, y, z] = block.min;
    const [endX, endY, endZ] = block.max;
    const finished = parts.some(({ min, max, thickness }) => min[0] === x && min[1] === y && max[0] === endX && max[1] === endY
      && z >= min[2] && endZ <= max[2] && (z - min[2]) % thickness === 0 && endZ - z === thickness);
    if (finished) node.hiddenOutput = true;
  }
  return [...nodes.values()];
}

function nextMachining(node, tasks) {
  if (node.cutCount) {
    tasks.add(node.id);
    return;
  }
  for (const child of node.children) nextMachining(child, tasks);
}

function separationGroups(node) {
  const type = separationTypes[node.operation];
  if (!type) return null;
  const { axis, unit } = type;
  const keys = new Set();
  for (const child of node.children) {
    const tasks = new Set();
    nextMachining(child, tasks);
    if (tasks.size) {
      for (const id of tasks) keys.add(id);
    } else if (child.block) {
      const { min, max } = child.block;
      keys.add(`${node.id}/output/${min[axis]}/${max[axis]}`);
    } else {
      keys.add(child.id);
    }
  }
  return { keys, unit };
}

export function separationQuantity(node) {
  const groups = separationGroups(node);
  return groups && { quantity: groups.keys.size, unit: groups.unit };
}

export function separationOutputs(nodes) {
  const totals = new Map();
  for (const node of nodes) {
    const output = separationGroups(node);
    if (!output) continue;
    if (!totals.has(node.stepIndex)) totals.set(node.stepIndex, { keys: new Set(), unit: output.unit });
    const { keys } = totals.get(node.stepIndex);
    for (const key of output.keys) keys.add(key);
  }
  return new Map([...totals].map(([stepIndex, { keys, unit }]) => [stepIndex, `${keys.size} ${unit}`]));
}

export function layoutRoutingFlow(nodes) {
  const bypassed = new Map();
  for (const node of nodes) {
    if (!separating.has(node.operation)) continue;
    const byTask = new Map();
    for (const child of node.children) {
      if (!child.block || child.children.size !== 1) continue;
      const [task] = child.children;
      if (!task.cutCount) continue;
      if (!byTask.has(task)) byTask.set(task, []);
      byTask.get(task).push(child);
    }
    for (const [task, children] of byTask) {
      if (children.length > 1) {
        for (const child of children) bypassed.set(child, task);
      }
    }
  }
  const visibleNodes = nodes.filter((node) => !node.hiddenOutput && !bypassed.has(node));
  const visibleChildren = (node) => new Set([...node.children]
    .filter((child) => !child.hiddenOutput).map((child) => bypassed.get(child) ?? child));
  const columns = [];
  const incoming = new Map(visibleNodes.map((node) => [node, 0]));
  const ranks = new Map();
  for (const node of visibleNodes) {
    for (const child of visibleChildren(node)) incoming.set(child, incoming.get(child) + 1);
  }
  const ready = visibleNodes.filter((node) => incoming.get(node) === 0);
  for (const node of ready) {
    const rank = ranks.get(node) ?? 0;
    (columns[rank] ??= []).push(node);
    for (const child of visibleChildren(node)) {
      ranks.set(child, Math.max(ranks.get(child) ?? 0, rank + 1));
      incoming.set(child, incoming.get(child) - 1);
      if (incoming.get(child) === 0) ready.push(child);
    }
  }

  const cardWidth = 184;
  const cardHeight = 68;
  const rowHeight = 84;
  const columnWidth = 232;
  const height = Math.max(...columns.map(({ length }) => length)) * rowHeight;
  const coordinates = new Map();
  const cards = columns.flatMap((column, rank) => column.map((node, row) => {
    const x = rank * columnWidth;
    const y = (height - column.length * rowHeight) / 2 + row * rowHeight;
    coordinates.set(node, { x, y });
    return { ...node, separationOutput: separationQuantity(node), x, y };
  }));
  const links = visibleNodes.flatMap((node) => [...visibleChildren(node)].map((child) => {
    const from = coordinates.get(node);
    const to = coordinates.get(child);
    return { id: `${node.id}→${child.id}`, x1: from.x + cardWidth, y1: from.y + cardHeight / 2,
      x2: to.x, y2: to.y + cardHeight / 2 };
  }));
  return { cards, links, width: (columns.length - 1) * columnWidth + cardWidth, height, cardWidth, cardHeight };
}
