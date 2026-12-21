import { useRef, useState } from 'react';
import { Input, Table } from '@arco-design/web-react';
import { IconDownload, IconSearch, IconUpload } from '@arco-design/web-react/icon';
import { api, useRecords } from '../api.js';
import { stockSize } from '../dimensions.js';
import { ActionButton, Messages, OrderTable, SectionHeader } from '../ui.jsx';
import './order-list.css';

const count = new Intl.NumberFormat('zh-CN');

function dateLabel(value) {
  if (!value) return '—';
  return new Date(value.replace(' ', 'T') + 'Z').toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' });
}

export function OrderList({ active }) {
  const [orders, loadError, refresh, loaded] = useRecords('/orders', active);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const fileInput = useRef(null);
  // 关键词可分写在不同字段中，忽略大小写和全角差异。
  const normalize = (value) => String(value ?? '').normalize('NFKC').toLowerCase();
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  const visibleOrders = orders.filter((order) => {
    if (!terms.length) return true;
    const searchable = [
      order.order_code, '#' + order.batch_id, ...order.order_numbers, order.bom_version,
      dateLabel(order.created), dateLabel(order.completed_at),
      ...order.bom_lines.flatMap((line) => [line.order_no, line.part_no, line.material, stockSize(line)]),
    ].map(normalize).join(' ');
    return terms.every((term) => searchable.includes(term));
  });
  // 批次和零件共享一张树形表，展开后各列保持对齐。
  const tableRows = visibleOrders.map((order) => ({
    ...order, key: 'batch-' + order.batch_id,
    ...(order.bom_lines.length ? { children: order.bom_lines.map((part, index) => ({
      ...part, key: 'part-' + order.batch_id + '-' + index, isPart: true,
      // 旧版 CSV 用 order_no 保存标号，正式 BOM 优先显示 part_no。
      partNumber: part.part_no || part.order_no || '—',
    })) } : {}),
  }));
  async function upload(file, action) {
    const saving = action === 'import';
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await api('/orders/' + action, {
        method: 'POST', body: file, headers: { 'Content-Type': 'text/csv' },
      });
      if (saving) {
        setPreview(null);
        setMessage('订单批次 #' + result.id + ' 已保存');
        refresh();
      } else {
        setPreview({ file, lines: result });
      }
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="report-section">
    <SectionHeader title="订单列表">
      <div className="actions">
        <ActionButton type="button" className="button secondary" href="./order-template.csv" download
          icon={<IconDownload />}>下载模板</ActionButton>
        <ActionButton type="button" disabled={busy} icon={<IconUpload />}
          onClick={() => fileInput.current.click()}>导入 CSV</ActionButton>
          <input ref={fileInput} type="file" hidden accept=".csv,text/csv" onChange={(event) => {
            const [file] = event.target.files;
            event.target.value = '';
            if (file) {
              setPreview(null);
              upload(file, 'preview');
            }
          }} />
      </div>
    </SectionHeader>
    <Messages error={error || loadError} message={busy ? '正在处理…' : message} />
    {preview && <>
      <div className="subheading"><h3>导入预览 · {preview.file.name}</h3>
        <ActionButton className="button" disabled={busy} onClick={() => upload(preview.file, 'import')}>确认保存</ActionButton>
      </div>
      <OrderTable lines={preview.lines} />
    </>}
    <div className="order-grid">
    <div className="order-grid-toolbar">
      <Input aria-label="筛选订单编号" placeholder="搜索订单编号、零件或材质" prefix={<IconSearch />}
        allowClear value={query} onChange={(value) => { setQuery(value); setPage(1); }} />
      <span className="order-grid-count" aria-live="polite">{count.format(visibleOrders.length)} 个批次</span>
    </div>
    <Table className="order-list-table" rowKey="key" data={tableRows} loading={!loaded && !loadError}
      size="small" tableLayoutFixed indentSize={16} bordered={false} scroll={{ x: 820 }}
      pagination={visibleOrders.length > 20 ? { pageSize: 20, current: page, onChange: setPage } : false}
      rowClassName={(row) => row.isPart ? 'order-part-row' : 'order-batch-row'}
      expandProps={{ strictTreeData: false }}
      columns={[
        { title: '订单编号', dataIndex: 'order_code', width: 168,
          render: (code, row) => row.isPart ? <span className="order-part-number">{row.partNumber}</span>
            : <strong className="order-batch-label">{code}</strong> },
        { title: '创建日期', dataIndex: 'created', width: 112, render: (value, row) => row.isPart ? null : dateLabel(value) },
        { title: '完成日期', dataIndex: 'completed_at', width: 112, render: (value, row) => row.isPart ? null : dateLabel(value) },
        { title: '材质', dataIndex: 'material', width: 104 },
        { title: '尺寸 (mm)', width: 124, render: (_, row) => row.isPart ? stockSize(row) : null },
        { title: '需求件数', dataIndex: 'quantity', align: 'right', width: 88, render: (value) => count.format(value) },
        { title: '完成件数合计', dataIndex: 'completed_quantity', align: 'right', width: 112,
          render: (value) => value == null ? '—' : count.format(value) },
      ]} />
    </div>
  </section>;
}
