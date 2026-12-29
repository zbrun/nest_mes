// 排料批次共享产线和排图，客户订单只统计自己的需求和回执。
export function customerRows(customers, batches) {
  const byId = new Map(batches.map((batch) => [batch.batch_id, batch]));
  const linked = new Set(customers.map((order) => order.batch_id).filter(Boolean));
  const rows = customers.map((order) => {
    const batch = byId.get(order.batch_id);
    const demand = (batch?.bom_lines || []).filter((part) => part.order_no === order.number);
    const lines = order.lines.map((line) => {
      const index = demand.findIndex((part) => part.part_no === line.product_code);
      const part = index >= 0 ? demand.splice(index, 1)[0] : null;
      return {
        order_no: order.number, part_no: line.product_code,
        material: part?.material || line.product?.foam_material || '—',
        length_mm: part?.length_mm ?? line.product?.length_mm,
        width_mm: part?.width_mm ?? line.product?.width_mm,
        height_mm: part?.height_mm ?? line.product?.height_mm,
        quantity: line.quantity,
        unplaced_quantity: part?.unplaced_quantity ?? line.quantity,
        rework_quantity: part?.rework_quantity ?? 0,
        completed_quantity: part?.completed_quantity ?? 0,
        completed_at: part?.completed_at,
        mesLine: line,
      };
    });
    const sum = (key) => lines.reduce((n, line) => n + line[key], 0);
    const quantity = sum('quantity');
    const completed = sum('completed_quantity');
    const unplaced = batch && batch.unplaced_quantity == null ? null : sum('unplaced_quantity');
    const done = quantity > 0 && completed === quantity;
    let stage = batch?.stage || '未排产';
    if (done) stage = '生产完成';
    else if (stage === '生产完成') stage = '待补排';
    else if (stage === '待补排' && unplaced === 0) stage = '排料完成';
    return {
      ...batch, stage, mesOrder: order, isMesOnly: !batch,
      batch_id: order.batch_id, batchCode: batch?.order_code, order_code: order.number,
      order_numbers: [order.number], created: order.order_date, ship_date: order.ship_date,
      quantity, completed_quantity: completed, unplaced_quantity: unplaced,
      completed_at: done ? lines.map((line) => line.completed_at).filter(Boolean).sort().at(-1) : null,
      material: [...new Set(lines.map((line) => line.material))].join(' / '),
      rework_quantity: sum('rework_quantity'), bom_lines: lines,
    };
  });
  return [...rows, ...batches.filter((batch) => !linked.has(batch.batch_id))];
}
