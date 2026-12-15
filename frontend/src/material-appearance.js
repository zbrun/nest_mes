export function placementGroups(foam) {
  return foam.sections.flatMap(({ layers }) => layers.map((group) => ({
    ...group,
    parts: group.parts.map((part) => ({ ...part, fill: pieceColor(foam.material, part, group.thickness) })),
  })));
}

function pieceColor(material, { l, w }, thickness) {
  const specification = JSON.stringify([material, Math.min(l, w), Math.max(l, w), thickness]);
  let hash = 2166136261;
  for (const character of specification) hash = Math.imul(hash ^ character.codePointAt(0), 16777619);
  hash = (hash ^ (hash >>> 16)) >>> 0;
  const hue = (hash / 4294967296 * 360).toFixed(4);
  const saturation = [57, 65, 73][(hash >>> 8) % 3];
  const lightness = [46, 54, 63][hash % 3];
  return `hsl(${hue}, ${saturation}%, ${lightness}%)`;
}

export function layerParts(group, layer) {
  const bottom = group.z + layer * group.thickness;
  return group.parts.map((part) => ({ ...part, z: bottom, top: bottom + group.thickness }));
}

export function placedParts(groups) {
  return groups.flatMap((group) => Array.from({ length: group.repeat }, (_, layer) => layerParts(group, layer)).flat());
}
