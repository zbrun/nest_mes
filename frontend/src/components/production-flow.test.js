import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTrial } from './production-flow.js';

function fixture(rows) {
  const stations = rows.map(([code, outputs, kind = 'manual', model = kind, name = code]) =>
    ({ code, outputs, kind, model, name, enabled: true, machine_code: 'line-' + code }));
  const machines = Object.fromEntries(stations.map(s => [s.machine_code, { status: 'idle' }]));
  return { line: { stations }, machines };
}

function parallel() {
  return fixture([
    ['IN', ['AH', 'BH'], 'WCS', 'STORE'],
    ['AH', ['AV'], 'GHH', 'GHH8'], ['AV', ['AT'], 'GHL', 'GHL4'], ['AT', ['S1'], 'manual', 'manual', '翻转'],
    ['BH', ['BV'], 'GHH', 'GHH8'], ['BV', ['BT'], 'GHL', 'GHL4'], ['BT', ['S1'], 'manual', 'manual', '翻转'],
    ['S1', ['OUT'], 'manual', 'manual-sort'], ['OUT', [], 'WCS', 'STORE'],
  ]);
}

function checkOccupancy(frames) {
  const reservations = new Map();
  for (const { segments } of frames) {
    for (const s of segments) {
      for (const code of new Set([s.from, s.to])) {
        if (!reservations.has(code)) reservations.set(code, []);
        reservations.get(code).push(s);
      }
    }
  }
  for (const [code, events] of reservations) {
    events.sort((a, b) => a.start - b.start);
    events.slice(1).forEach((s, i) => assert.ok(events[i].end <= s.start, code + ' occupied twice'));
  }
}

test('parallel lots run concurrently, keep their own branch and reserve both ends at the merge', () => {
  const { line, machines } = parallel();
  const input = structuredClone({ line, machines });
  const trial = buildTrial(line, machines);
  const { routes, frames, issue, duration } = trial;
  assert.equal(issue, '');
  assert.deepEqual(routes, [
    ['IN', 'AH', 'AV', 'AT', 'S1', 'OUT'],
    ['IN', 'BH', 'BV', 'BT', 'S1', 'OUT'],
  ]);
  assert.equal(frames[0].id, '01');
  assert.equal(frames[0].segments[0].start, 0);
  assert.equal(new Set(frames.map(f => f.id)).size, frames.length);
  assert.equal(duration, Math.max(...frames.map(f => f.segments.at(-1).end)));
  for (const route of [0, 1]) assert.ok(frames.filter(f => f.route === route).length >= 2);
  const a = frames.find(f => f.route === 0).segments;
  const b = frames.find(f => f.route === 1).segments;
  assert.ok(a[0].start < b[0].start && b[2].start < a[7].start);
  for (const { route, segments } of frames) {
    assert.deepEqual(segments.map(s => s.action),
      ['出库', '转送', '片切', '转送', '立切', '转送', '翻转', '转送', '分拣', '转送', '入库']);
    assert.deepEqual(segments.map(s => s.stage), [0, 0, 0, 1, 1, 2, 2, 2, 2, 3, 3]);
    segments.forEach((s, i) => {
      assert.equal(s.from, routes[route][Math.floor(i / 2)]);
      assert.equal(s.to, routes[route][Math.ceil(i / 2)]);
      if (i) assert.equal(s.start, segments[i - 1].end);
      const ticks = Math.round((s.end - s.start) * 10);
      if (i % 2) assert.equal(ticks, 16);
      else assert.ok(ticks >= 12 && ticks <= 20);
    });
  }
  checkOccupancy(frames);
  assert.deepEqual({ line, machines }, input);
  assert.deepEqual(buildTrial(line, machines), trial);
});

test('a stopped, missing or unbound resource cannot become a new inlet or outlet', () => {
  for (const reason of ['down', 'maintenance', 'missing', 'disabled', 'unbound']) {
    const { line, machines } = parallel();
    const node = line.stations.find(s => s.code === 'AV');
    if (reason === 'missing') delete machines[node.machine_code];
    else if (reason === 'disabled') node.enabled = false;
    else if (reason === 'unbound') node.machine_code = '';
    else machines[node.machine_code].status = reason;
    assert.deepEqual(buildTrial(line, machines).routes, [['IN', 'BH', 'BV', 'BT', 'S1', 'OUT']]);
    machines['line-S1'].status = 'down';
    const result = buildTrial(line, machines);
    assert.ok(result.issue);
    assert.deepEqual(result.frames, []);
    assert.deepEqual(result.routes, []);
    assert.equal(result.duration, 0);
  }
});

test('a return belt does not repeat a station, and unequal routes have no merge collisions', () => {
  const { line, machines } = fixture([
    ['IN', ['A', 'B']], ['A', ['X']], ['X', ['A', 'M']], ['B', ['M']], ['M', ['Z']], ['Z', []],
  ]);
  const { routes, frames } = buildTrial(line, machines);
  assert.deepEqual(routes, [['IN', 'B', 'M', 'Z'], ['IN', 'A', 'X', 'M', 'Z']]);
  checkOccupancy(frames);
});

test('VC contour machines turn incoming stock into cut blocks for the outgoing conveyor', () => {
  for (const model of ['GV8', 'V6']) {
    const { line, machines } = fixture([
      ['IN', ['CUT'], 'WCS'], ['CUT', ['SORT'], 'VC', model], ['SORT', [], 'manual', 'manual-sort'],
    ]);
    const { segments } = buildTrial(line, machines).frames[0];
    assert.equal(segments[2].action, '立切');
    assert.equal(segments[2].stage, 0);
    assert.equal(segments[3].stage, 2);
  }
});

test('no synthetic links on empty, incomplete, isolated or circular layouts', () => {
  for (const rows of [[], [['A', []]], [['A', null], ['B', []]], [['A', ['X']], ['B', []]],
    [['A', ['B']], ['B', ['A']]], [['A', ['B']], ['B', null]]]) {
    const { line, machines } = fixture(rows);
    assert.ok(buildTrial(line, machines).issue);
  }
});

test('many interlinked paths yield at most four distinct routes, using saved links only', () => {
  const middle = Array.from({ length: 28 }, (_, index) => 'S' + index);
  const { line, machines } = fixture([
    ['IN', middle], ...middle.map(code => [code, [...middle.filter(v => v !== code), 'OUT']]), ['OUT', []],
  ]);
  const { routes, frames } = buildTrial(line, machines);
  assert.equal(routes.length, 4);
  assert.equal(new Set(routes.map(r => r.join('/'))).size, 4);
  for (const route of routes) {
    assert.equal(route[0], 'IN');
    assert.equal(route.at(-1), 'OUT');
    assert.equal(new Set(route).size, route.length);
    route.slice(1).forEach((to, i) => assert.ok(line.stations.find(s => s.code === route[i]).outputs.includes(to)));
  }
  checkOccupancy(frames);
});
