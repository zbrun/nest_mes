const shapes = JSON.parse(document.querySelector('#nest-foams').textContent);
const choice = document.querySelector('#nest-foam-choice');
const canvas = document.querySelector('#nest-foam-plot');
const ctx = canvas.getContext('2d');
const colors = ['#3778be', '#138c84', '#b66719', '#8259ad', '#ba5263'];
const faces = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
let yaw = 0.65;
let pitch = 0.5;
let zoom = 1;
let drag = null;
let boxes = [];

function loadFoam() {
  const foam = shapes[Number(choice.value)];
  boxes = foam.sections.flatMap(({ layers }) => layers.flatMap(({ z, thickness, repeat, parts }) =>
    Array.from({ length: repeat }, (_, index) => parts.map(({ x, y, l, w, line }) => ({
      bounds: [x, y, z + index * thickness, l, w, thickness],
      color: colors[line % colors.length] ?? colors[0],
    }))).flat()));
  render();
}

function render() {
  const foam = shapes[Number(choice.value)];
  const size = [foam.length_mm, foam.width_mm, foam.height_mm];
  const scale = Math.min(canvas.width, canvas.height) / Math.hypot(...size) * 0.86 * zoom;
  function project(x, y, z) {
    x -= size[0] / 2;
    y -= size[1] / 2;
    z -= size[2] / 2;
    const across = x * Math.cos(yaw) - y * Math.sin(yaw);
    const away = x * Math.sin(yaw) + y * Math.cos(yaw);
    return [canvas.width / 2 + across * scale,
      canvas.height / 2 - (z * Math.cos(pitch) - away * Math.sin(pitch)) * scale,
      away * Math.cos(pitch) + z * Math.sin(pitch)];
  }
  function corners([x, y, z, l, w, h]) {
    return Array.from({ length: 8 }, (_, i) =>
      project(x + (i & 1 ? l : 0), y + (i & 2 ? w : 0), z + (i & 4 ? h : 0)));
  }
  function outline(vertices) {
    ctx.beginPath();
    vertices.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath();
  }
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const surfaces = boxes.flatMap(({ bounds, color }) => {
    const vertices = corners(bounds);
    return faces.map((face, i) => {
      const points = face.map((index) => vertices[index]);
      return { points, color, shade: i, depth: points.reduce((sum, point) => sum + point[2], 0) };
    });
  }).sort((a, b) => a.depth - b.depth);
  for (const { points, color, shade } of surfaces) {
    outline(points);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,' + [0.18, 0.04, 0.11, 0.21, 0.16, 0.24][shade] + ')';
    ctx.fill();
    ctx.strokeStyle = 'rgba(19,37,52,.55)';
    ctx.stroke();
  }
  const stock = corners([0, 0, 0, ...size]);
  ctx.strokeStyle = '#687e96';
  ctx.setLineDash([7, 4]);
  for (const face of faces) {
    outline(face.map((index) => stock[index]));
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

choice.addEventListener('change', loadFoam);
canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  drag = [event.clientX, event.clientY];
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', (event) => {
  if (!drag) return;
  yaw += (event.clientX - drag[0]) * 0.012;
  pitch = Math.max(-1.45, Math.min(1.45, pitch + (event.clientY - drag[1]) * 0.012));
  drag = [event.clientX, event.clientY];
  render();
});
canvas.addEventListener('lostpointercapture', () => { drag = null; });
canvas.addEventListener('wheel', (event) => {
  event.preventDefault();
  zoom = Math.max(0.5, Math.min(4, zoom * Math.exp(-event.deltaY / 900)));
  render();
}, { passive: false });
loadFoam();
