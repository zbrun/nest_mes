import { Alert, Button, Input, Table, Typography } from '@arco-design/web-react';
import { stockSize } from './dimensions.js';

export function DataTable({ headers, rows }) {
  const columns = headers.map((title, index) => ({
    title, dataIndex: 'column' + index, className: index === 0 ? 'mes-table-key' : undefined,
  }));
  const data = rows.map((cells, index) => ({
    rowId: String(cells[0]) + '-' + index,
    ...Object.fromEntries(cells.map((cell, column) => ['column' + column, cell])),
  }));
  return <Table className="mes-table" rowKey="rowId" columns={columns} data={data}
    pagination={false} bordered={false} scroll={{ x: 'max-content' }} />;
}

export function SectionHeader({ title, children }) {
  return <div className="section-header"><Typography.Title heading={1}>{title}</Typography.Title>{children}</div>;
}

export function ActionButton({ type = 'submit', className = '', ...props }) {
  const classes = className.split(/\s+/);
  const secondary = classes.includes('secondary');
  return <Button {...props} htmlType={type} type={secondary ? 'secondary' : 'primary'}
    className={classes.filter((name) => !['button', 'secondary'].includes(name)).join(' ')} />;
}

export function OrderTable({ lines }) {
  return <DataTable headers={['订单号', '材质', '长 × 宽 × 高 (mm)', '件数']} rows={lines.map((line) => [
    line.order_no, line.material, stockSize(line), line.quantity,
  ])} />;
}

export function Messages({ error, message }) {
  return <>
    {error && <div className="mes-message" role="alert"><Alert type="error" content={error} /></div>}
    {message && <div className="mes-message" role="status"><Alert type="success" content={message} /></div>}
  </>;
}

export function NumericField({ name, label, value, min = 1, max = 100000 }) {
  // 使用原生数字属性，现有表单可以继续通过 FormData 读取字段并校验范围。
  return <label>{label}<Input required type="number" name={name}
    defaultValue={value == null ? undefined : String(value)} min={min} max={max} step="1" /></label>;
}
