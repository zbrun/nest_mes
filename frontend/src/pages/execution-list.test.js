import test from 'node:test';
import assert from 'node:assert/strict';
import { groupWorkpieces, nextStations, selectWorkpiece, workOnLine, workSteps } from './execution.js';

const line = { id: 3, revision: 2, stations: [
  { code: 'IN', machine_code: 'L-IN', outputs: ['H1'] },
  { code: 'H1', machine_code: 'L-H1', outputs: ['V1'] },
  { code: 'V1', machine_code: 'L-V1', outputs: [] },
] };
const plan = { id: 12, line_id: 3, revision: 2, workpiece: 'N-81-1', tasks: [
  { sequence: 1, station_code: 'IN', machine_code: 'L-IN', destination: 'H1', action: '转送' },
  { sequence: 2, station_code: 'H1', machine_code: 'L-H1', action: '片切' },
  { sequence: 3, station_code: 'H1', machine_code: 'L-H1', destination: 'V1', action: '下料' },
] };
const transfer = { id: 1, run_id: 9, plan_id: 11, workpiece: 'N-80-1', line_id: 3, sequence: 1,
  station: { code: 'H1', machine_code: 'L-H1', destination: 'V1', destination_machine: 'L-V1' },
  status: 'running', action: '下料', queue_position: 1 };

test('全线只列当前产线每块泡体的最新匹配方案，保留执行中的工件', () => {
  const items = groupWorkpieces({ plans: [
    { ...plan, id: 10 }, plan, { ...plan, id: 13, revision: 1 },
    { ...plan, id: 14, line_id: 5 }, { ...plan, id: 15, workpiece: transfer.workpiece },
  ], tasks: [transfer] });
  const works = workOnLine(items, line);
  assert.deepEqual(works.map(w => w.id), [11, 12]);
  assert.equal(works[0].current.status, 'running');
  assert.deepEqual(workOnLine(items, null), []);
});

test('点收料工位和发料工位均可定位同一转送，统计全线只计一次', () => {
  const works = workOnLine([plan], line);
  assert.deepEqual(workSteps(works, 'IN').map(r => r.task.sequence), [1]);
  assert.deepEqual(workSteps(works, 'H1').map(r => r.task.sequence), [1, 2, 3]);
  assert.deepEqual(workSteps(works, 'V1').map(r => r.task.sequence), [3]);
  assert.equal(workSteps(works, '').length, 3);
  assert.equal(workSteps(works, 'H1')[2].task, workSteps(works, 'V1')[0].task);
});

test('历史快照不投到改绑的收料机、发料机或已断开的路径', () => {
  const items = groupWorkpieces({ tasks: [transfer] });
  for (const [code, patch] of [['V1', { machine_code: 'NEW' }], ['H1', { machine_code: 'NEW' }], ['H1', { outputs: [] }]]) {
    const changed = { ...line, stations: line.stations.map(s => s.code === code ? { ...s, ...patch } : s) };
    assert.deepEqual(workOnLine(items, changed), []);
  }
});

test('顺序线默认按保存顺序转送，显式末站和分支使用配置的输出', () => {
  const nodes = [{ code: 'A', outputs: null }, { code: 'B', outputs: [] }, { code: 'C', outputs: ['B', 'A'] }];
  assert.deepEqual(nextStations(nodes, 0), ['B']);
  assert.deepEqual(nextStations(nodes, 1), []);
  assert.deepEqual(nextStations(nodes, 2), ['B', 'A']);
});

test('查看全线不自动进入首件，选择工件后按工序打开，失效产线不带入其他线', () => {
  const items = groupWorkpieces({ plans: [plan] });
  assert.equal(selectWorkpiece([line], items, { lineId: '3', overview: true }).work, null);
  assert.equal(selectWorkpiece([line, { id: 4 }], items, { lineId: '4', planId: 12, overview: true }).line.id, 4);
  assert.equal(selectWorkpiece([line], items, { lineId: '3', planId: 12 }).work.id, 12);
  assert.equal(selectWorkpiece([{ id: 4 }], items, { planId: 12 }).work, null);
});
