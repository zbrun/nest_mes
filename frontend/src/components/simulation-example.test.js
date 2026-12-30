import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connections, routeEdges } from './line-edges.js';
import { topologyDraft, overlaps } from './line-stations.js';
import { playback, ready, simulationIssue, stepDuration } from './route-simulation.js';
import { exampleLine, exampleReport } from './simulation-example.js';

test('example transfers follow the four visible one-way conveyors without skipping stations', () => {
  const { stations } = topologyDraft(exampleLine);
  const belts = routeEdges(stations, connections(stations));
  assert.equal(belts.length, 4);
  assert.ok(belts.every(belt => !belt.both));
  assert.ok(stations.every((node, i) => !overlaps(stations.slice(0, i), node)));
  const movements = exampleReport.tasks.filter(t => t.destination);
  assert.deepEqual(movements.map(t => [t.station_code, t.destination]),
    belts.map(({ from, to }) => [stations[from].code, stations[to].code]));
});

test('the sample runs from stock through both cutting operations to finished seats', () => {
  const { tasks } = exampleReport;
  assert.equal(simulationIssue(exampleLine.stations, tasks), '');
  let clock = playback(ready, { type: 'play' }, tasks);
  for (const [i, task] of tasks.entries()) {
    assert.equal(clock.index, i);
    assert.equal(task.sequence, i + 1);
    assert.equal(task.predecessor, tasks[i - 1]?.sequence ?? null);
    clock = playback(clock, { type: 'tick', ms: stepDuration(task) }, tasks);
  }
  assert.equal(clock.status, 'done');
  assert.deepEqual(tasks.filter(t => !t.destination).map(t => t.action),
    ['出库', '上料', '片切', '分层', '上料', '立切 · 竖切', '分宽', '入库']);
  assert.equal(tasks.at(-1).target, '4 件座垫');
});
