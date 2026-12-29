const day = 86400000;
export const localDay = (ms) => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
export const shift = (date, count) => new Date(Date.parse(date) + count * day).toISOString().slice(0, 10);
export const distance = (first, last) => Math.round((Date.parse(last) - Date.parse(first)) / day);

export function scheduleRange(schedule) {
  const start = localDay(Date.parse(schedule.start));
  const end = localDay(Date.parse(schedule.finish) - 1);
  return start === end ? start : start + ' 至 ' + end;
}

export function prepareGroup(group) {
  const { batch_id, order_id, start_date, end_date, schedule, orders, parts } = group;
  const key = batch_id ? 'batch-' + batch_id : order_id ? 'order-' + order_id : 'cycle-' + start_date;
  const ships = [...new Set(orders.map((order) => order.ship_date).filter((date) =>
    /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))))].sort();
  const title = group.code || (order_id ? orders[0].number : start_date === end_date
    ? start_date : start_date + ' 至 ' + end_date.slice(5));
  const quantity = parts.reduce((sum, part) => sum + part.quantity, 0);
  const count = orders.length || new Set(parts.map((part) => part.order_no)).size;
  const customers = [...new Set(orders.map((order) => order.customer))].join('、');
  const search = [title, customers, ...orders.map((order) => order.number),
    ...parts.flatMap((p) => [p.order_no, p.part_no, p.material]),
    ...(group.work_orders || []).flatMap((w) => [w.number, w.technician])].join(' ').toLowerCase();
  const date = schedule && localDay(Date.parse(schedule.start));
  const days = schedule ? distance(date, localDay(Date.parse(schedule.finish) - 1)) + 1 : group.days;
  return { ...group, key, title, count, quantity, ships, customers, search, date, days };
}

export function overlaps(a, b) {
  const gap = distance(a.date, b.date);
  return gap < a.days && gap > -b.days;
}

export function place(groups, start, occupied) {
  const blocks = [...occupied].sort((a, b) => a.date.localeCompare(b.date));
  let date = start;
  let index = 0;
  return groups.map((group) => {
    const { days } = group;
    while (index < blocks.length) {
      const block = blocks[index];
      if (distance(date, block.date) >= days) break;
      if (overlaps({ date, days }, block)) date = shift(block.date, block.days);
      index++;
    }
    const row = { ...group, date };
    date = shift(date, days);
    return row;
  });
}

export function dayPayload(row, lineId) {
  const { batch_id, start_date, days, parts, order_id } = row;
  const slot = { line_id: lineId, start_date: row.date, days };
  if (batch_id) return { ...slot, batch_id };
  return { ...slot, demand: order_id ? { order_id, parts } : { start_date, days, parts } };
}
