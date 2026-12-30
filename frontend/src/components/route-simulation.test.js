import test from 'node:test';
import assert from 'node:assert/strict';
import { playback, ready, simulationIssue, stepDuration, transportTrial, trialEndpoints } from './route-simulation.js';

const line = [
  { code: 'A', outputs: ['B', 'C'] }, { code: 'B', outputs: ['D'], enabled: false },
  { code: 'C', outputs: ['A', 'D'] }, { code: 'D', outputs: [] },
];
const { tasks } = transportTrial(line, 'A', 'D');

test('a transfer skips disabled branches, respects cycles and never uses a one-way belt backwards', () => {
  assert.deepEqual(tasks.map(t => [t.station_code, t.destination]), [['A','C'], ['C','D'], ['D',undefined]]);
  assert.equal(simulationIssue(line, tasks), '');
  assert.equal(transportTrial(line, 'D', 'A').tasks.length, 0);
  assert.equal(transportTrial(line, 'A', 'A').tasks.length, 0);
  assert.equal(transportTrial(line, 'C', 'A').tasks.length, 2);
  assert.deepEqual(trialEndpoints([{ code: 'L', outputs: [] }, { code: 'R', outputs: ['L'] }]), ['R', 'L']);
});

test('a stale flow cannot animate against the conveyor direction or jump between stations', () => {
  assert.ok(simulationIssue(line, [{ station_code: 'D', destination: 'C' }]));
  assert.ok(simulationIssue(line, [{ station_code: 'A', destination: 'B' }]));
  assert.ok(simulationIssue(line, [{ station_code: 'A' }, { station_code: 'D' }]));
  assert.equal(simulationIssue(line, [{ station_code: 'C' }, { station_code: 'C' }]), '');
});

test('pause freezes the workpiece, resume carries time over, last station stops, replay and reset start at the inlet', () => {
  let state = ready;
  const send = (type, fields) => state = playback(state, { type, ...fields }, tasks);
  send('play');
  send('tick', { ms: 500 });
  send('pause');
  send('tick', { ms: 9000 });
  assert.deepEqual(state, { index: 0, elapsed: 500, status: 'paused' });
  send('play');
  send('tick', { ms: stepDuration(tasks[0]) - 450 });
  assert.deepEqual(state, { index: 1, elapsed: 50, status: 'playing' });
  send('tick', { ms: 10000 });
  assert.equal(state.status, 'done');
  assert.equal(state.index, 2);
  send('play');
  assert.deepEqual(state, { index: 0, elapsed: 0, status: 'playing' });
  send('seek', { index: 2 });
  assert.deepEqual(state, { index: 2, elapsed: 0, status: 'paused' });
  send('seek', { index: 3 });
  assert.equal(state.status, 'done');
  send('reset');
  assert.deepEqual(state, ready);
});
