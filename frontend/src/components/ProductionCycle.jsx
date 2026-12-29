import { Tag } from '@arco-design/web-react';
import { DataTable } from '../ui.jsx';

export function batchLabel(orders, id) {
  const order = orders.find((row) => row.batch_id === id);
  const cycle = order?.cycle;
  return cycle ? order.order_code + ' · ' + cycle.start_date + ' 至 ' + cycle.end_date
    : order?.order_code ?? '#' + id;
}

function summarize(parts) {
  const totals = new Map();
  for (const part of parts) {
    const size = [part.length_mm, part.width_mm, part.height_mm].join(' × ');
    const key = JSON.stringify([part.part_no || part.order_no, part.material, size]);
    const row = totals.get(key) ?? [part.part_no || part.order_no, part.material, size, 0];
    row[3] += part.quantity;
    totals.set(key, row);
  }
  return [...totals.values()];
}

export function DemandDetails({ group, children }) {
  const total = group.parts.reduce((sum, item) => sum + item.quantity, 0);
  return <div style={{ maxHeight: '52vh', overflow: 'auto' }}>
    {!!group.orders.length && <DataTable headers={['客户订单', '客户', '发货日期', '件数']} rows={group.orders.map((item) =>
      [item.number, item.customer, item.ship_date || '—', group.parts.filter((p) => p.order_no === item.number)
        .reduce((sum, p) => sum + p.quantity, 0)])} />}
    {!group.errors.length && <>
      <div className="mes-toolbar-group" style={{ margin: '14px 0 8px' }}>
        <strong>零件需求</strong><Tag color="arcoblue">{total} 件</Tag>
      </div>
      <DataTable headers={['零件编号', '材质', '长 × 宽 × 高 (mm)', '件数']} rows={summarize(group.parts)} />
    </>}
    {children}
  </div>;
}
