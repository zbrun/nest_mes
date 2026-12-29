import test from 'node:test';
import assert from 'node:assert/strict';
import { actionLabel, dispatchIssue, groupWorkpieces, selectWorkpiece } from './src/pages/execution.js';

const lines = [{ id: 1, revision: 3 }, { id: 2, revision: 6 }];
const plan = { id: 11, batch_id: 9, line_id: 2, revision: 6, workpiece: 'N-6-1', tasks: [{ machine_code: 'GH01' }] };
const task = { run_id: 5, plan_id: 10, line_id: 1, batch_id: 8, workpiece: 'N-5-1',
  execution_mode: 'manual', sequence: 1, station: { code: 'A', machine_code: 'GH02' }, queue_position: 1 };

test('execution entry targets the saved version, batch or run without switching to an unrelated order', () => {
  const items = groupWorkpieces({ plans: [plan], tasks: [{ ...task, status: 'paused' }] });
  assert.equal(selectWorkpiece(lines, items, { planId: 11 }).line.id, 2);
  assert.equal(selectWorkpiece(lines, items, { batchId: 9 }).work.id, 11);
  assert.equal(selectWorkpiece(lines, items, { runId: 5 }).work.label, '已暂停');
  assert.equal(selectWorkpiece(lines, items, { batchId: 1 }).work, null);
  assert.equal(selectWorkpiece(lines, items, { planId: 12 }).work, null);
});

test('the line queue keeps in-process work visible before new and completed workpieces', () => {
  const items = groupWorkpieces({ plans: [plan], tasks: [
    { ...task, run_id: 6, plan_id: 12, status: 'pending' },
    { ...task, id: 1, status: 'completed' },
    { ...task, id: 2, status: 'blocked', sequence: 2, station: { code: 'A', destination: 'B' } },
    { ...task, run_id: 7, plan_id: 13, status: 'pending', queue_position: 2 },
    { ...task, run_id: 4, plan_id: 9, status: 'completed' },
  ] });
  assert.deepEqual(items.map(i => i.label), ['设备阻塞', '待开工', '排队 1', '待下发', '已完成']);
  assert.equal(items[0].current.destination, 'B');
  assert.equal(items[0].current.sequence, 2);
  assert.equal(items[0].mode, 'manual');
});

test('dispatch checks the released line, topology revision, allocations and equipment', () => {
  const order = { schedule: { lineId: 2 } };
  const machines = { GH01: { code: 'GH01', status: 'idle' } };
  const check = (change, line = lines[1]) => dispatchIssue(plan, line, machines, { ...order, ...change });
  assert.equal(check({}), '');
  assert.match(check({}, { ...lines[1], revision: 7 }), /重新生成/);
  assert.match(check({ schedule: null }), /排产/);
  assert.match(check({ schedule: { lineId: 1 } }), /不一致/);
  assert.match(check({ excess_quantity: 1 }), /超排/);
  machines.GH01.status = 'down';
  assert.match(check({}), /GH01/);
});

test('fault handling and resumption are separate operations', () => {
  assert.equal(actionLabel('pending', 'running'), '开工');
  assert.equal(actionLabel('running', 'failed'), '上报异常');
  assert.equal(actionLabel('failed', 'paused'), '处理异常');
  assert.equal(actionLabel('paused', 'running'), '复工');
});
