import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canBind, createStation, deviceFields, dropPoint, freePosition, modelFields, overlaps, place } from './line-stations.js';

const model = { name: '水平切片', model: 'GHH8', kind: 'GHH' };
const machine = { code: 'GH01', name: '水平切片', model: 'GHH8', station_kind: 'GHH' };

test('drop centers a station at the pointer with scroll, border and zoom applied', () => {
  const viewport = { getBoundingClientRect: () => ({ left: 170, top: 130 }),
    clientLeft: 2, clientTop: 1, scrollLeft: 200, scrollTop: 50 };
  assert.deepEqual(dropPoint(viewport, 0.5, 272, 281), { x: 513, y: 331 });
  assert.deepEqual(dropPoint(viewport, 2, 272, 281), { x: 63, y: 31 });
  assert.deepEqual(dropPoint(viewport, 1, 16000, 131), { x: 12000, y: 0 });
});

test('free placement respects existing nodes and previously assigned numbers', () => {
  const first = createStation([], model, place(0));
  assert.deepEqual(first, { ...place(0), code: 'M1', kind: 'GHH', model: 'GHH8', machine_code: '',
    name: '水平切片', outputs: [], enabled: true, reverse_feed: false, return_material: false });
  assert.equal(overlaps([first], { x: 100, y: 40 }), true);
  assert.deepEqual(freePosition([first]), place(1));
  const manual = createStation([{ ...first, outputs: null }],
    { name: '人工分料', model: 'manual', kind: 'manual' }, place(1));
  assert.equal(manual.code, 'M2');
  assert.equal(manual.model, 'manual');
  assert.equal(manual.outputs, null);
});

test('one model can create several stations without occupying ledger machines', () => {
  const first = createStation([], model, place(0));
  const second = createStation([first], model, place(1));
  assert.equal(second.code, 'M2');
  assert.equal(second.machine_code, '');
  assert.equal(second.model, first.model);
  const changed = { ...second, ...modelFields({ kind: 'GHL', model: 'GHL4', name: '立切' }, second) };
  assert.equal(changed.model, 'GHL4');
  assert.equal(changed.code, 'M2');
  assert.equal(changed.reverse_feed, false);
});

test('binding uses the selected line and model, including draft and renamed lines', () => {
  const node = createStation([], model, place(0));
  const assigned = { ...machine, line_code: 'A' };
  const bound = { ...assigned, station_code: 'M1' };
  assert.ok(canBind(machine, node, [], null, 'A'));
  assert.ok(canBind(assigned, node, [], null, 'A'));
  assert.ok(!canBind(assigned, node, [], null, 'B'));
  assert.ok(!canBind(bound, node, [], null, 'A'));
  assert.ok(canBind(bound, node, [], { code: 'A' }, 'renamed'));
  assert.ok(!canBind(machine, node, [{ machine_code: 'GH01' }], null, 'A'));
  assert.ok(!canBind({ ...machine, model: 'other' }, node, [], null, 'A'));
});

test('binding to an existing station preserves topology and clears incompatible settings', () => {
  const old = { ...place(0), code: 'CUT', name: '第一刀', kind: 'GHL', outputs: [1, 2], reverse_feed: true };
  const bound = { ...old, ...deviceFields(machine, old) };
  assert.deepEqual(bound, { ...old, kind: 'GHH', model: 'GHH8', machine_code: 'GH01',
    reverse_feed: false, return_material: false });
});
