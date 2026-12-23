import { useState } from 'react';
import { Input, Modal, Pagination, Table } from '@arco-design/web-react';
import { IconPlus, IconSearch } from '@arco-design/web-react/icon';
import { api, json, useRecords } from '../api.js';
import { stockSize } from '../dimensions.js';
import { ActionButton, DataTable, Messages, SectionHeader } from '../ui.jsx';
import '@arco-design/web-react/es/Modal/style/css.js';
import './order-list.css';

const pageSize = 20;
const count = new Intl.NumberFormat('zh-CN');

function BatchBom({ batch, onSave, busy }) {
  const [parts, setParts] = useState(batch.lines.map((line, index) => ({
    ...line, part_no: 'P' + (index + 1), quantity_per_set: line.quantity,
  })));
  const fields = [
    ['part_no', '零件编号'], ['material', '材质'], ['length_mm', '长 mm'],
    ['width_mm', '宽 mm'], ['height_mm', '高 mm'], ['quantity_per_set', '单套用量'],
  ];
  return (
    <form onSubmit={(event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      onSave({ version: form.get('version'), sets: Number(form.get('sets')), components: parts });
    }}>
      <div className="grid-form">
        <label>版本<input name="version" required maxLength={100} /></label>
        <label>套数<input name="sets" type="number" defaultValue="1" required min="1" max="100000" /></label>
        <div className="actions">
          <ActionButton type="button" className="button secondary" onClick={() => setParts((rows) => [
            ...rows, { ...batch.lines[0], part_no: '', quantity_per_set: 1 },
          ])}>新增组件</ActionButton>
          <ActionButton className="button" disabled={busy || !parts.length}>保存 BOM</ActionButton>
        </div>
      </div>
      <DataTable headers={['行', '订单号', ...fields.map(([, title]) => title), '操作']} rows={parts.map((part, index) => [
        index + 1, <select aria-label={'关联订单 ' + (index + 1)} value={part.order_no}
          onChange={(event) => setParts((rows) => rows.map((row, i) => i === index ? { ...row, order_no: event.target.value } : row))}>
          {[...new Set(batch.lines.map((line) => line.order_no))].map((order) => <option key={order}>{order}</option>)}
        </select>, ...fields.map(([field, title]) => {
          const numeric = typeof part[field] === 'number';
          return <input key={field} aria-label={title + ' ' + (index + 1)} value={part[field]}
            type={numeric ? 'number' : 'text'} min={numeric ? 1 : undefined} max={numeric ? 100000 : undefined} required
            onChange={(event) => {
              const value = numeric ? Number(event.target.value) : event.target.value;
              setParts((rows) => rows.map((row, i) => i === index ? { ...row, [field]: value } : row));
            }} />;
        }), <ActionButton type="button" className="button secondary"
          onClick={() => setParts(parts.filter((_, i) => i !== index))}>移除</ActionButton>,
      ])} />
    </form>
  );
}

export function Bom({ active }) {
  const [batches, batchError, , loaded] = useRecords('/orders/batches', active);
  const [orders, orderError] = useRecords('/orders', active);
  const [batchId, setBatchId] = useState('');
  const [versions, setVersions] = useState({});
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const batch = batches.find((item) => String(item.id) === batchId) ?? batches[0];
  const [boms, bomError, refresh, bomsLoaded] = useRecords('/batches/' + batch?.id + '/bom', active && Boolean(batch));
  const options = boms.filter((item) => item.batch_id === batch?.id);
  const version = versions[batch?.id] ?? (options[0] ? String(options[0].id) : '');
  const bom = options.find((item) => String(item.id) === version);
  const displayCode = (id) => orders.find((item) => item.batch_id === id)?.order_code ?? '#' + id;
  const normalize = (value) => String(value ?? '').normalize('NFKC').toLowerCase();
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  // 正式 BOM 和原始需求共用表格。切换版本时仅切换数据来源。
  const rows = (bom?.lines ?? batch?.lines ?? []).map((line, index) => ({
    ...line, key: index, label: line.part_no || line.order_no,
  })).filter((line) => {
    const text = normalize([line.label, line.order_no, line.material, stockSize(line)].join(' '));
    return terms.every((term) => text.includes(term));
  });
  const currentPage = Math.min(page, Math.max(1, Math.ceil(rows.length / pageSize)));

  async function save(data) {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const saved = await api('/batches/' + editor.id + '/bom', json('POST', data));
      setVersions((selection) => ({ ...selection, [editor.id]: String(saved.id) }));
      setPage(1);
      setQuery('');
      setEditor(null);
      setMessage('BOM ' + saved.version + ' 已保存');
      refresh();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="report-section order-list-page">
    <SectionHeader title="订单 BOM">
      <ActionButton type="button" icon={<IconPlus />} disabled={!batch} onClick={() => {
        setError(''); setEditor(batch);
      }}>新建 BOM 版本</ActionButton>
    </SectionHeader>
    <Messages error={batchError || orderError || bomError} message={message} />
    <div className="order-grid">
      <div className="order-grid-toolbar bom-toolbar">
        <select aria-label="订单编号" value={batch?.id ?? ''} onChange={(event) => {
          setBatchId(event.target.value); setPage(1); setQuery('');
        }}>
          {!batches.length && <option value="">暂无订单</option>}
          {batches.map(({ id }) => <option value={id} key={id}>{displayCode(id)}</option>)}
        </select>
        <select aria-label="BOM 版本" value={version} onChange={(event) => {
          const selected = event.target.value;
          setVersions((items) => ({ ...items, [batch.id]: selected }));
          setPage(1);
        }}>
          <option value="">原始订单需求</option>
          {options.map(({ id, version: label }) => <option key={id} value={id}>{label}</option>)}
        </select>
        <Input aria-label="筛选 BOM 零件" placeholder="搜索零件标号、材质或尺寸" prefix={<IconSearch />}
          allowClear value={query} onChange={(value) => { setQuery(value); setPage(1); }} />
        <span className="order-grid-count">{bom ? count.format(bom.sets) + ' 套 · ' : ''}{count.format(rows.length)} 项零件</span>
      </div>
      <Table className="order-list-table" rowKey="key" data={rows.slice((currentPage - 1) * pageSize, currentPage * pageSize)}
        loading={(!loaded && !batchError) || Boolean(batch && !bomsLoaded && !bomError)} pagination={false}
        size="small" bordered={false} scroll={{ x: 660 }} rowClassName={() => 'order-batch-row'}
        columns={[
          { title: '零件标号', dataIndex: 'label', width: 145, render: (value) => <strong className="order-batch-label">{value}</strong> },
          { title: '材质', dataIndex: 'material', width: 120 },
          { title: '长 × 宽 × 高 (mm)', width: 160, render: (_, line) => stockSize(line) },
          { title: '单套用量', dataIndex: 'quantity_per_set', align: 'right', width: 100,
            render: (value) => value == null ? '—' : count.format(value) },
          { title: '总需求', dataIndex: 'quantity', align: 'right', width: 100, render: (value) => count.format(value) },
        ]} />
      <footer className="order-grid-footer" aria-label="订单 BOM 分页">
        <Pagination total={rows.length} pageSize={pageSize} current={currentPage} size="small"
          showTotal={(total) => '共 ' + count.format(total) + ' 条'} onChange={setPage} />
      </footer>
    </div>
    <Modal title={editor ? '新建 BOM · ' + displayCode(editor.id) : '新建 BOM'} visible={Boolean(editor)} unmountOnExit
      style={{ width: 'min(1080px, calc(100vw - 24px))' }} footer={null} onCancel={() => { if (!busy) setEditor(null); }}>
      <Messages error={error} />
      {editor && <BatchBom key={editor.id} batch={editor} busy={busy} onSave={save} />}
    </Modal>
  </section>;
}
