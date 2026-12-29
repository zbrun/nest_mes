import test from 'node:test';
import assert from 'node:assert/strict';
import { dayPayload, overlaps, place, prepareGroup, scheduleRange } from './src/pages/scheduling.js';
import { customerRows } from './src/pages/customerRows.js';

const group = (start, days) => prepareGroup({
  start_date: start, end_date: start, days, orders: [], parts: [],
});

test('一键排程按节拍占用连续自然日，跨年后下一批紧接开工', () => {
  const pending = ['2027-01-02', '2027-01-05', '2027-01-08'].map((date) => group(date, 3));
  const rows = place(pending, '2026-12-29', []);
  assert.deepEqual(rows.map((row) => row.date), ['2026-12-29', '2027-01-01', '2027-01-04']);
  assert.equal(overlaps(rows[0], rows[1]), false);
  assert.equal(overlaps(rows[0], { ...rows[1], date: '2026-12-31' }), true);
  for (const row of rows) {
    const payload = dayPayload(row, 2);
    assert.equal(payload.days, 3);
    assert.equal(payload.demand.days, payload.days);
  }
});

test('遇到已排产区间时整批顺延，旧批次沿用原工期', () => {
  const schedule = { start: '2026-12-31T16:00:00Z', finish: '2027-01-03T16:00:00Z' };
  assert.equal(scheduleRange(schedule), '2027-01-01 至 2027-01-03');
  const locked = prepareGroup({ ...group('2027-01-09', 5), batch_id: 1, schedule });
  const rows = place([group('2027-01-10', 2), group('2027-01-11', 5)], '2026-12-29', [locked]);
  assert.equal(locked.days, 3);
  assert.deepEqual(rows.map(({ date, days }) => [date, days]), [['2026-12-29', 2], ['2027-01-04', 5]]);
});

test('共用批次和工单的客户订单分别保留数量和交期，共享同一工期', () => {
  const customers = [1, 2].map((id) => ({
    id, batch_id: 3, number: 'CO' + id, customer: '同一客户', ship_date: '2027-01-0' + id,
    lines: [{ product_code: 'FG2001', quantity: id * 10, work_order_id: 9 }],
  }));
  const rows = customerRows(customers, [{ batch_id: 3, schedule: { days: 3 }, quantity: 30 }]);
  assert.deepEqual(rows.map((r) => [r.order_code, r.quantity, r.ship_date, r.schedule.days]),
    [['CO1', 10, '2027-01-01', 3], ['CO2', 20, '2027-01-02', 3]]);
});
