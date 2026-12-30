import { test } from 'node:test';
import assert from 'node:assert/strict';
import { removeStation } from './line-editor.js';
import { W, H, port, portPath, connections, editEdge, editLink, hasLink, linkFor, routeEdges, serializeStations } from './line-edges.js';
import { topologyDraft } from './line-stations.js';

const diamond = () => [
  { x: 24, y: 122, outputs: [1, 2] },
  { x: 250, y: 26, outputs: [3] },
  { x: 250, y: 218, outputs: [3] },
  { x: 476, y: 122, outputs: [] },
];
const edge = (from, to) => ({ from, to });
const outputs = nodes => nodes.map(n => n.outputs);

test('build a split and merge, rewire one end at a time, reverse and delete', () => {
  const graph = diamond();
  let nodes = graph.map(n => ({ ...n, outputs: [] }));
  for (const e of connections(graph)) nodes = editEdge(nodes, null, e);
  assert.deepEqual(nodes, graph);
  nodes = editEdge(nodes, edge(0, 1), edge(0, 3));
  assert.deepEqual(outputs(nodes), [[3, 2], [3], [3], []]);
  nodes = editEdge(nodes, edge(0, 2), edge(1, 2));
  assert.deepEqual(outputs(nodes), [[3], [3, 2], [3], []]);
  nodes = editEdge(nodes, edge(1, 2), edge(2, 1));
  assert.deepEqual(outputs(nodes), [[3], [3], [3, 1], []]);
  nodes = editEdge(nodes, edge(2, 1), null);
  assert.deepEqual(outputs(nodes), [[3], [3], [3], []]);
  assert.deepEqual(outputs(graph), [[1, 2], [3], [3], []]);
});

test('invalid edits never discard an existing edge', () => {
  const nodes = diamond();
  for (const e of [edge(0, 0), edge(0, 2), edge(0, 12), edge(1, 3)]) {
    assert.equal(editEdge(nodes, edge(0, 1), e), nodes);
  }
});

test('a reciprocal pair is one reversible conveyor, branches use the same midpoint', () => {
  const nodes = editLink(diamond(), null, linkFor('both', 0, 1));
  const paths = routeEdges(nodes, connections(nodes));
  assert.equal(paths.length, 4);
  assert.equal(paths.filter(e => e.both).length, 1);
  assert.equal(paths.find(e => e.both).path.split(' ')[0], 'M198,191');
  assert.ok(paths.filter(e => e.from === 0).every(e => e.path.startsWith('M198,191 ')));
  assert.ok(paths.filter(e => e.to === 3).every(e => e.path.endsWith(' L476,191')));
});

test('legacy sequential preview does not add explicit outputs', () => {
  const nodes = diamond().map(n => ({ ...n, outputs: null }));
  assert.deepEqual(connections(nodes), [edge(0, 1), edge(1, 2), edge(2, 3)]);
  assert.ok(nodes.every(n => n.outputs === null));
});

function paths(nodes) {
  return new Map(routeEdges(nodes, connections(nodes)).map(e => [e.from + '>' + e.to, e.path]));
}

test('adding, deleting, reversing or reconnecting a branch leaves every other SVG path unchanged', () => {
  const nodes = diamond();
  const original = paths(nodes);
  const branch = edge(0, 1);
  for (const [old, next] of [
    [null, edge(1, 0)], [branch, null], [branch, edge(1, 0)],
    [branch, edge(0, 3)], [branch, edge(2, 1)], [edge(1, 3), edge(1, 2)],
  ]) {
    const changed = editEdge(nodes, old, next);
    const reopened = paths(JSON.parse(JSON.stringify(changed)));
    assert.notEqual(changed, nodes);
    for (const [key, path] of original) {
      if (old && key === old.from + '>' + old.to) assert.ok(!reopened.has(key));
      else assert.equal(reopened.get(key), path, key);
    }
  }
});

test('moving an endpoint does not reroute adjacent branches or merges', () => {
  const nodes = diamond();
  const before = paths(nodes);
  const moved = nodes.map((n, i) => i === 1 ? { ...n, y: 460 } : n);
  const after = paths(moved);
  assert.notEqual(after.get('0>1'), before.get('0>1'));
  assert.equal(after.get('0>2'), before.get('0>2'));
  assert.equal(after.get('2>3'), before.get('2>3'));
});

test('every connection ends exactly at a side midpoint in all directions', () => {
  const coords = [[0, 0], [226, 0], [452, 0], [0, 192], [0, 384], [452, 384], [226, 192]];
  const nodes = coords.map(([x, y]) => ({ x, y }));
  const ports = ({ x, y }) => [
    [x, y + H / 2], [x + W, y + H / 2], [x + W / 2, y], [x + W / 2, y + H],
  ].map(point => point.join(','));
  for (const [i, from] of nodes.entries()) {
    for (const [j, to] of nodes.entries()) {
      if (i === j) continue;
      const [route] = routeEdges(nodes, [edge(i, j)]);
      assert.ok(ports(from).includes(route.path.slice(1).split(' ')[0]));
      assert.ok(ports(to).includes(route.path.split(' L')[1]));
      assert.equal(route.both, false);
    }
  }
});

test('two-way links upgrade, downgrade, rewire and delete as one change', () => {
  const nodes = diamond(), pair = linkFor('both', 0, 1);
  const both = editLink(nodes, edge(0, 1), pair);
  assert.ok(hasLink(both, pair));
  assert.deepEqual(outputs(both), [[1, 2], [3, 0], [3], []]);
  assert.deepEqual(editLink(both, pair, edge(0, 1)), nodes);
  assert.equal(editLink(both, pair, linkFor('both', 0, 2)), both);
  assert.equal(editLink(nodes, edge(0, 1), edge(3, 1)), nodes);
  const next = linkFor('both', 0, 3);
  const moved = editLink(both, pair, next);
  assert.deepEqual(outputs(moved), [[3, 2], [3], [3], [0]]);
  assert.deepEqual(outputs(editLink(moved, next, null)), [[2], [3], [3], []]);
  assert.deepEqual(outputs(editLink(nodes, null, linkFor('both', 1, 0))), outputs(both));
  assert.deepEqual(outputs(editLink(nodes, null, linkFor('both', 1, 2))), [[1, 2], [3, 2], [3, 1], []]);
});

test('left and right branches from WCS share one bend, even with slightly staggered targets', () => {
  const nodes = [
    { x: 250, y: 26, outputs: [1, 2] },
    { x: 24, y: 224, outputs: [] },
    { x: 476, y: 213, outputs: [] },
  ];
  const routes = paths(nodes);
  assert.equal(routes.get('0>1'), 'M337,164 V188 H111 L111,224');
  assert.equal(routes.get('0>2'), 'M337,164 V188 H563 L563,213');
  const aligned = nodes.map(n => n === nodes[1] ? { ...n, y: 213 } : n);
  assert.equal(paths(aligned).get('0>1'), 'M337,164 V188 H111 L111,213');
  assert.equal(paths(aligned).get('0>2'), routes.get('0>2'));
  const [reverse] = routeEdges(nodes, [edge(1, 0)]);
  assert.equal(reverse.path, 'M111,224 V188 H337 L337,164');
});

test('vertical branches share their trunk and short gaps retain clearance', () => {
  const nodes = diamond();
  const routes = paths(nodes);
  assert.equal(routes.get('0>1'), 'M198,191 H222 V95 L250,95');
  assert.equal(routes.get('0>2'), 'M198,191 H222 V287 L250,287');
  const [short] = routeEdges([nodes[0], { x: 228, y: 26 }], [edge(0, 1)]);
  assert.equal(short.path, 'M198,191 H213 V95 L228,95');
});

test('explicit ports fix both ends for all 16 side combinations', () => {
  const [a, , , b] = diamond();
  const sides = ['left', 'top', 'right', 'bottom'];
  for (const first of sides) for (const last of sides) {
    const path = portPath(a, b, [first, last]);
    const s = port(a, first), t = port(b, last);
    assert.ok(path.startsWith('M' + s.x + ',' + s.y + ' '));
    assert.ok(path.endsWith(' L' + t.x + ',' + t.y));
  }
});

test('chosen sides survive reverse, two-way conversion, reload and station deletion', () => {
  const original = diamond();
  const fixed = { from: 0, to: 2, ports: ['bottom', 'top'] };
  const linked = editLink(original, null, fixed);
  assert.deepEqual(linked[0].output_ports, [null, fixed.ports]);
  const before = paths(linked);
  assert.equal(before.get('0>1'), paths(original).get('0>1'));
  const reversed = editLink(linked, edge(0, 2), edge(2, 0));
  assert.deepEqual(reversed[2].output_ports, [null, ['top', 'bottom']]);
  const pair = editLink(linked, edge(0, 2), linkFor('both', 0, 2));
  assert.deepEqual(pair[2].output_ports, [null, ['top', 'bottom']]);
  const reopened = JSON.parse(JSON.stringify(pair));
  const removed = removeStation(reopened, 1);
  assert.deepEqual(removed[0].output_ports, [fixed.ports]);
  assert.equal(paths(removed).get('0>1'), before.get('0>2'));
  const cleared = editLink(removed, linkFor('both', 0, 1), null);
  assert.equal(cleared[0].output_ports, null);
  assert.equal(cleared[1].output_ports, null);
});

test('双向口用途跟随目标工位，删除或改接不改变其他边', () => {
  const nodes = diamond();
  nodes[0].output_roles = ['in', 'out'];
  const changed = editEdge(nodes, edge(0, 1), edge(0, 3));
  assert.deepEqual(changed[0].output_roles, [null, 'out']);
  const remaining = removeStation(nodes, 1);
  assert.deepEqual(remaining[0].outputs, [1]);
  assert.deepEqual(remaining[0].output_roles, ['out']);
});

test('反转传送带并修改工位编号后，模拟与保存得到的新方向和接口一致', () => {
  const nodes = topologyDraft({ stations: [
    { code: 'IN', outputs: ['CUT'], output_ports: [['right', 'bottom']] },
    { code: 'CUT', outputs: [] },
  ] }).stations;
  const reversed = editLink(nodes, edge(0, 1), edge(1, 0));
  reversed[0].code = ' OUT ';
  const stations = serializeStations(reversed);
  assert.deepEqual(outputs(stations), [[], ['OUT']]);
  assert.equal(stations[0].code, 'OUT');
  assert.deepEqual(stations[1].output_ports, [['bottom', 'right']]);
  const reopened = topologyDraft({ stations }).stations;
  assert.deepEqual(connections(reopened), [edge(1, 0)]);
  assert.deepEqual(outputs(nodes), [[1], []]);
});

test('双向传送带只在可往返时保留进出料口定义', () => {
  const nodes = [
    { code: 'M1', outputs: [1], output_roles: ['out'] },
    { code: 'M2', outputs: [0], output_roles: ['in'] },
  ];
  const both = serializeStations(nodes);
  assert.deepEqual(outputs(both), [['M2'], ['M1']]);
  assert.deepEqual(both.map(n => n.output_roles), [['out'], ['in']]);
  const single = serializeStations(editLink(nodes, linkFor('both', 0, 1), edge(0, 1)));
  assert.deepEqual(outputs(single), [['M2'], []]);
  assert.deepEqual(single[0].output_roles, [null]);
  assert.deepEqual(outputs(serializeStations([{ code: 'A', outputs: null }])), [null]);
});

test('不能用空编号或重复编号的工位模拟输送或保存', () => {
  const first = { code: 'M1', outputs: [1] };
  for (const code of ['  ', 'M1', ' m1 ']) {
    assert.throws(() => serializeStations([first, { code, outputs: [] }]));
  }
});
