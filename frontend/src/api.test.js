import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { lineSnapshot, readLineSnapshot, saveLineSnapshot, watchReads } from './api.js';

test('挂起时不发起重叠轮询，超时后可自动恢复，迟到结果不能覆盖新数据', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const results = [], errors = [], calls = [];
  const loop = watchReads(signal => new Promise(resolve => calls.push({ resolve, signal })),
    value => results.push(value), issue => errors.push(issue.message),
    { pollMs: 5000, timeoutMs: 8000, retryMs: 5000 });
  t.after(loop.stop);
  t.mock.timers.tick(6000);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].signal.aborted, false);
  t.mock.timers.tick(2000);
  await setImmediate();
  assert.match(errors[0], /读取超时/);
  assert.equal(calls[0].signal.aborted, true);
  t.mock.timers.tick(5000);
  calls[1].resolve('恢复');
  await setImmediate();
  calls[0].resolve('过期');
  await setImmediate();
  assert.deepEqual(results, ['恢复']);
  t.mock.timers.tick(4999);
  assert.equal(calls.length, 2);
  t.mock.timers.tick(1);
  assert.equal(calls.length, 3);
  loop.stop();
  assert.ok(calls[2].signal.aborted);
});

test('首次失败自动重试，连续手动刷新合并，离开页面后不再提交结果', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [], updates = [];
  const loop = watchReads(() => new Promise((resolve, reject) => calls.push({ resolve, reject })),
    result => updates.push(result), e => updates.push(e.message), { retryMs: 5000, pollMs: 30000 });
  calls[0].reject(new Error('网络中断'));
  await setImmediate();
  assert.deepEqual(updates, ['网络中断']);
  t.mock.timers.tick(5000);
  loop.refresh();
  loop.refresh();
  assert.equal(calls.length, 2);
  calls[1].resolve('已恢复');
  await setImmediate();
  t.mock.timers.tick(1);
  assert.equal(calls.length, 3);
  loop.stop();
  calls[2].resolve('已取消');
  await setImmediate();
  t.mock.timers.tick(30000);
  assert.equal(calls.length, 3);
  assert.deepEqual(updates, ['网络中断', '已恢复']);
});

const line = { id: 3, code: 'LINE-A', name: '产线 A', revision: 5, orders: ['订单内容'], tasks: ['生产任务'],
  stations: [
    { code: 'IN', name: '上料', kind: 'WCS', model: 'STORE', x: 24, y: 60, machine_code: 'A-IN',
      outputs: ['H1'], output_ports: [['right', 'left']], operator: '操作人', status: 'running', task_id: 12 },
    { code: 'H1', name: '片切', kind: 'GHH', machine_code: 'A-H1', x: 274, y: 60,
      outputs: [], machine_status: 'down', note: '工序详情', receipt_operator: '回执人' },
  ] };

function installStorage(t, store) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
}

test('本机按来源隔离，仅持久化已保存的拓扑和设备身份，空结果覆盖旧快照', t => {
  const cache = new Map();
  installStorage(t, { getItem: k => cache.get(k) ?? null, setItem: (k, v) => cache.set(k, v) });
  const snapshot = lineSnapshot([line, { ...line, id: -1 }, { ...line, id: 4, simulation: true }], 123000);
  saveLineSnapshot(snapshot, 'https://plant-a');
  assert.equal(readLineSnapshot('https://plant-b'), null);
  const data = readLineSnapshot('https://plant-a');
  assert.equal(data.readAt, 123000);
  assert.equal(data.lines.length, 1);
  assert.equal(data.lines[0].stations[1].machine_code, 'A-H1');
  assert.deepEqual(data.lines[0].stations[0].output_ports, [['right', 'left']]);
  assert.doesNotMatch([...cache.values()][0], /任务|订单|操作人|工序详情|回执人|running|down|task_id/);
  saveLineSnapshot(lineSnapshot([], 124000), 'https://plant-a');
  assert.deepEqual(readLineSnapshot('https://plant-a').lines, []);
});

test('本机快照损坏、路径指向不存在的工位或浏览器禁用存储时，安全退回重试界面', t => {
  let raw = '{';
  installStorage(t, { getItem: () => raw, setItem: () => { throw new Error('quota'); } });
  assert.equal(readLineSnapshot('local'), null);
  raw = JSON.stringify({ readAt: 123000, lines: [{ ...line, stations: [line.stations[0]] }] });
  assert.equal(readLineSnapshot('local'), null);
  assert.doesNotThrow(() => saveLineSnapshot(lineSnapshot([line], 123000), 'local'));
});
