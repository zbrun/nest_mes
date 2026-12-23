import { useState } from 'react';
import { Input, Modal, Pagination, Table } from '@arco-design/web-react';
import { IconPlus, IconSearch } from '@arco-design/web-react/icon';
import { api, json, useRecords } from '../api.js';
import { dimensions, stockSize } from '../dimensions.js';
import { ActionButton, Messages, NumericField, SectionHeader } from '../ui.jsx';
import '@arco-design/web-react/es/Modal/style/css.js';
import './order-list.css';

const stockTypes = { measured: '实测泡体', long: '长泡', short: '标准短泡' };
const pageSize = 20;
const count = new Intl.NumberFormat('zh-CN');
const normalize = (value) => String(value).normalize('NFKC').toLowerCase();

export function Materials({ active }) {
  const [stock, loadError, refresh, loaded] = useRecords('/stock', active);
  const [editing, setEditing] = useState(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  const filtered = stock.filter((item) => {
    const searchable = normalize([item.code, item.material, stockTypes[item.kind], stockSize(item)].join(' '));
    return terms.every((term) => searchable.includes(term));
  });
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));

  function openEditor(item = null) {
    setError('');
    setEditing(item);
    setEditorOpen(true);
  }

  function closeEditor() {
    setError('');
    setEditorOpen(false);
    setEditing(null);
  }

  async function save(event) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    if (!editing && stock.some((item) => item.code === data.code.trim())) {
      setError('该编号已存在，请在库存表中选择编辑。');
      return;
    }
    for (const key of [...dimensions, 'quantity']) data[key] = Number(data[key]);
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api('/stock', json('PUT', data));
      setMessage(data.code + ' 已保存');
      closeEditor();
      refresh();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(item) {
    if (!window.confirm('删除物料 ' + item.code + '？')) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api('/stock/' + encodeURIComponent(item.code), { method: 'DELETE' });
      if (editing?.code === item.code) setEditing(null);
      refresh();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="report-section order-list-page">
    <SectionHeader title="物料管理">
      <ActionButton type="button" icon={<IconPlus />} onClick={() => openEditor()}>新增物料</ActionButton>
    </SectionHeader>
    <Messages error={loadError || (!editorOpen && error)} message={message} />
    <div className="order-grid">
      <div className="order-grid-toolbar">
        <Input aria-label="筛选物料" placeholder="搜索物料编号、材质或尺寸" prefix={<IconSearch />}
          allowClear value={query} onChange={(value) => { setQuery(value); setPage(1); }} />
        <span className="order-grid-count" aria-live="polite">{count.format(filtered.length)} 条物料</span>
      </div>
      <Table className="order-list-table" rowKey="code"
        data={filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize)}
        loading={!loaded && !loadError} pagination={false} size="small" bordered={false} scroll={{ x: 690 }}
        rowClassName={() => 'order-batch-row'}
        columns={[
          { title: '物料编号', dataIndex: 'code', width: 150, render: (value) => <strong className="order-batch-label">{value}</strong> },
          { title: '材质', dataIndex: 'material', width: 115 },
          { title: '类型', dataIndex: 'kind', width: 100, render: (value) => stockTypes[value] },
          { title: '长 × 宽 × 高 (mm)', width: 145, render: (_, item) => stockSize(item) },
          { title: '可用块数', dataIndex: 'quantity', align: 'right', width: 80, render: (value) => count.format(value) },
          { title: '操作', width: 100, render: (_, item) => <div className="actions">
            <ActionButton type="button" className="button secondary" size="mini" disabled={busy}
              onClick={() => openEditor(item)}>编辑</ActionButton>
            <ActionButton type="button" className="button secondary" size="mini" disabled={busy}
              onClick={() => remove(item)}>删除</ActionButton>
          </div> },
        ]} />
      <footer className="order-grid-footer" aria-label="物料管理分页">
        <Pagination total={filtered.length} pageSize={pageSize} current={currentPage}
          size="small" showTotal={(total) => '共 ' + count.format(total) + ' 条'} onChange={setPage} />
      </footer>
    </div>
    <Modal title={editing ? '编辑物料' : '新增物料'} visible={editorOpen} unmountOnExit
      style={{ width: 'min(640px, calc(100vw - 24px))' }}
      footer={null} onCancel={() => { if (!busy) closeEditor(); }}>
    <Messages error={editorOpen && error} />
    <form className="grid-form" onSubmit={save} key={editing?.code ?? 'new'}>
      <label>泡体或规格编号<input name="code" required maxLength="100" defaultValue={editing?.code} readOnly={Boolean(editing)} /></label>
      <label>材质<input name="material" required maxLength="100" defaultValue={editing?.material} /></label>
      <label>类型<select name="kind" defaultValue={editing?.kind}>
        {Object.entries(stockTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      {dimensions.map((name, index) => <NumericField key={name} name={name} label={['长 (mm)', '宽 (mm)', '高 (mm)'][index]} value={editing?.[name]} />)}
      <NumericField name="quantity" label="可用块数" value={editing?.quantity ?? 1} max={100} />
      <div className="actions"><ActionButton className="button" disabled={busy}>{editing ? '保存修改' : '新增物料'}</ActionButton>
        <ActionButton type="button" className="button secondary" disabled={busy} onClick={closeEditor}>取消</ActionButton>
      </div>
    </form>
    </Modal>
  </section>;
}
