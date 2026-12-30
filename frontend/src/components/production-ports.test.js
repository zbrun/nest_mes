import test from 'node:test';
import assert from 'node:assert/strict';
import { planPorts } from './production-ports.js';

const lengths = { GHH: 5.2, GHL: 5.8, WCS: 4.2, CK: 5.8, manual: 3.8 };
const normals = { left: [-1, 0], right: [1, 0], top: [0, 1], bottom: [0, -1] };
const at = (code, kind, x, y, outputs, output_ports) => ({ code, kind, x, y, outputs, output_ports });
const along = [['right', 'left']];
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + ' ≠ ' + b);
const half = n => Math.abs(n.angle) === Math.PI / 2 ? [n.span / 2, n.length / 2] : [n.length / 2, n.span / 2];

function checkPort(node, side, p, q) {
  const [dx, dy] = normals[side];
  const [w, h] = half(node);
  close(p[0], node.x + dx * w);
  close(p[1], node.y + dy * h);
  assert.ok((q[0] - p[0]) * dx + (q[1] - p[1]) * dy > 0, '皮带先沿端口法线向机外延伸');
}

function plan(stations) {
  const specs = new Map(stations.map(s => [s.code, { length: lengths[s.kind], span: 2.2 }]));
  const { nodes, edges } = planPorts({ stations }, specs);
  assert.equal(edges.length, stations.reduce((n, s, i) => n + (s.outputs?.length ?? Number(i + 1 < stations.length)), 0));
  for (const e of edges) {
    const p = e.points;
    checkPort(nodes.get(e.from), e.fromSide, p[0], p[1]);
    checkPort(nodes.get(e.to), e.toSide, p.at(-1), p.at(-2));
    for (let i = 1; i < p.length; i++) {
      const [x, y] = p[i - 1], [u, v] = p[i];
      assert.notEqual(x === u, y === v, '每段正交且非零长');
      for (const n of nodes.values()) {
        const [w, h] = half(n);
        const collision = Math.min(x, u) < n.x + w - 1e-8 && Math.max(x, u) > n.x - w + 1e-8
          && Math.min(y, v) < n.y + h - 1e-8 && Math.max(y, v) > n.y - h + 1e-8;
        assert.equal(collision, false, e.from + ' → ' + e.to + ' 不应穿越机壳');
      }
    }
  }
  return { nodes, edges, edge: (a, b) => edges.find(e => e.from === a && e.to === b) };
}

test('TEST-P02 从左侧共用出库口分流，两路均由片切机左端进入，人工台上下交接', () => {
  const { nodes, edge } = plan([
    at('IN', 'WCS', 25, 221, ['AH', 'BH'], [['top', 'bottom'], ['bottom', 'top']]),
    at('AH', 'GHH', 25, 23, ['AV'], along), at('AV', 'GHL', 255, 23, ['AT'], along),
    at('AT', 'manual', 485, 23, ['S1'], [['bottom', 'top']]),
    at('BH', 'GHH', 25, 419, ['BV'], along), at('BV', 'GHL', 255, 419, ['BT'], along),
    at('BT', 'manual', 485, 419, ['S1'], [['top', 'bottom']]),
    at('S1', 'manual', 485, 221, ['OUT'], along), at('OUT', 'WCS', 715, 221, []),
  ]);
  assert.equal(nodes.get('IN').angle, Math.PI);
  for (const code of ['AH', 'AV', 'BH', 'BV', 'AT', 'BT', 'S1', 'OUT']) assert.equal(nodes.get(code).angle, 0);
  const upper = edge('IN', 'AH'), lower = edge('IN', 'BH');
  assert.deepEqual(upper.points.slice(0, 2), lower.points.slice(0, 2));
  for (const e of [upper, lower]) {
    assert.deepEqual([e.fromSide, e.toSide], ['left', 'left']);
    assert.equal(e.points.length, 4);
  }
  assert.equal(edge('AT', 'S1').fromSide, 'bottom');
  assert.equal(edge('AT', 'S1').toSide, 'top');
  assert.equal(edge('BT', 'S1').fromSide, 'top');
  assert.equal(edge('BT', 'S1').toSide, 'bottom');
  assert.equal(edge('S1', 'OUT').toSide, 'left');
  close(nodes.get('OUT').x, 715 / 26);
  close(nodes.get('BT').y, -419 / 26);
});

test('TEST-01 的出料方向优先，反送沿相同皮带回到片切机出料端', () => {
  const { nodes, edge } = plan([
    at('IN', 'WCS', 24, 24, ['H1']),
    { ...at('H1', 'GHH', 274, 24, ['V1']), output_roles: ['out'], reverse_feed: true },
    { ...at('V1', 'GHL', 524, 24, ['H1', 'T1']), output_roles: ['in', null], return_material: true },
    at('T1', 'manual', 524, 228, ['S1']), at('S1', 'manual', 274, 228, ['OUT']),
    at('OUT', 'WCS', 24, 228, []),
  ]);
  assert.equal(nodes.get('V1').angle, -Math.PI / 2);
  assert.equal(nodes.get('OUT').angle, Math.PI);
  assert.equal(edge('V1', 'H1').fromSide, 'top');
  assert.equal(edge('V1', 'H1').toSide, 'right');
  assert.deepEqual(edge('H1', 'V1').points, edge('V1', 'H1').points.slice().reverse());
  assert.ok(edge('H1', 'V1').points.length > 2);
});

test('测试01 按连线而非工位数组顺序，直线皮带不带多余折点', () => {
  const { edges } = plan([at('M1', 'manual', 707, 89, []), at('M2', 'WCS', 60, 89, ['M3'], along),
    at('M3', 'GHH', 268, 89, ['M4'], along), at('M4', 'CK', 491, 89, ['M1'], along)]);
  for (const e of edges) {
    assert.equal(e.points.length, 2);
    assert.deepEqual([e.fromSide, e.toSide], ['right', 'left']);
  }
});

test('跨站输送绕开无关设备，单向冲突仍从切割机的负 X 端接入', () => {
  const { nodes, edge } = plan([
    at('A', 'WCS', 0, 0, ['C'], along), at('B', 'GHL', 240, 0, []),
    at('C', 'GHH', 480, 0, ['D'], [['top', 'bottom']]), at('D', 'manual', 480, -250, []),
  ]);
  assert.equal(nodes.get('C').angle, Math.PI / 2);
  assert.equal(edge('A', 'C').toSide, 'bottom');
  assert.ok(edge('A', 'C').points.some(([, y]) => y < -2.6));
});

test('没有画布坐标和 outputs 时按旧顺序线连接，显式空输出则停在末站', () => {
  const { edges } = plan([{ code: 'A', kind: 'GHH' }, { code: 'B', kind: 'GHL', outputs: [] },
    { code: 'C', kind: 'manual', outputs: [] }]);
  assert.deepEqual(edges.map(e => [e.from, e.to]), [['A', 'B']]);
});

test('八个方位的全部端口组合均从机头机尾连接，且不会穿机壳', () => {
  const sides = Object.keys(normals);
  for (const [x, y] of [[240, 0], [-240, 0], [0, 240], [0, -240], [210, 205], [-210, -205], [247, -204], [-249, 205]]) {
    for (const from of sides) for (const to of sides) {
      const { edges } = plan([at('A', 'GHH', 0, 0, ['B'], [[from, to]]), at('B', 'GHL', x, y, [])]);
      assert.deepEqual([edges[0].fromSide, edges[0].toSide], [from, to]);
    }
  }
});
