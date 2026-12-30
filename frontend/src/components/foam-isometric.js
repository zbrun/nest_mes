// Match Foam3D's initial 45° yaw, 30° pitch and rotation around the length axis.
export function projectFoam({ parts, plane, rotation = 0 }) {
  const c = Math.cos(rotation), s = Math.sin(rotation);
  const pitch = Math.cos(Math.PI / 6);
  function project([x, y, z]) {
    const depth = y * c + z * s;
    const height = z * c - y * s;
    return [(x - depth) * Math.SQRT1_2, (x + depth) * Math.SQRT1_2 / 2 - height * pitch];
  }

  const nearY = c * Math.SQRT1_2 * pitch - s / 2 > 0;
  const nearZ = s * Math.SQRT1_2 * pitch + c / 2 > 0;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  function polygon(corners) {
    return corners.map(point => {
      const [x, y] = project(point);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
      return x + ',' + y;
    }).join(' ');
  }

  const blocks = parts.map(({ x, y, z, l, w, top, fill }) => {
    const X = x + l;
    const [y0, Y] = nearY ? [y, y + w] : [y + w, y];
    const [z0, Z] = nearZ ? [z, top] : [top, z];
    return {
      fill,
      side: polygon([[X,y0,z0], [X,Y,z0], [X,Y,Z], [X,y0,Z]]),
      front: polygon([[x,Y,z0], [X,Y,z0], [X,Y,Z], [x,Y,Z]]),
      roof: polygon([[x,y0,Z], [X,y0,Z], [X,Y,Z], [x,Y,Z]]),
      layer: nearZ ? z0 : -z0,
      row: nearY ? y0 : -y0,
      x,
    };
  });
  blocks.sort((a, b) => a.layer - b.layer || a.row - b.row || a.x - b.x);
  const blade = plane && polygon(plane);
  if (!blocks.length && !blade) return { blocks, viewBox: '0 0 1 1' };
  const pad = Math.max(right - left, bottom - top) * 0.025;
  const viewBox = [left - pad, top - pad, right - left + 2 * pad, bottom - top + 2 * pad].join(' ');
  return { blocks, blade, viewBox, upright: Math.abs(s) > Math.abs(c) };
}
