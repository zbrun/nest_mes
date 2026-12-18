import { useState } from 'react';
import { api, json, useRecords } from '../api.js';
import { dimensions, stockSize } from '../dimensions.js';
import { ActionButton, DataTable, Messages, NumericField, SectionHeader } from '../ui.jsx';

const stockTypes = { measured: '实测泡体', long: '长泡', short: '标准短泡' };

export function Materials({ active }) {
  const [stock, loadError, refresh] = useRecords('/stock', active);
  const [editing, setEditing] = useState(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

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
      setEditing(null);
      setRevision((value) => value + 1);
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

  return <section className="report-section">
    <SectionHeader title="物料库存" />
    <Messages error={error || loadError} message={message} />
    <form className="grid-form" onSubmit={save} key={editing?.code ?? revision}>
      <label>泡体或规格编号<input name="code" required maxLength="100" defaultValue={editing?.code} readOnly={Boolean(editing)} /></label>
      <label>材质<input name="material" required maxLength="100" defaultValue={editing?.material} /></label>
      <label>类型<select name="kind" defaultValue={editing?.kind}>
        {Object.entries(stockTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      {dimensions.map((name, index) => <NumericField key={name} name={name} label={['长 (mm)', '宽 (mm)', '高 (mm)'][index]} value={editing?.[name]} />)}
      <NumericField name="quantity" label="可用块数" value={editing?.quantity ?? 1} max={100} />
      <div className="actions"><ActionButton className="button" disabled={busy}>{editing ? '保存修改' : '新增物料'}</ActionButton>
        {editing && <ActionButton type="button" className="button secondary" onClick={() => setEditing(null)}>取消</ActionButton>}
      </div>
    </form>
    {stock.length ? <DataTable headers={['编号', '材质', '类型', '长 × 宽 × 高 (mm)', '块数', '操作']}
      rows={stock.map((item) => [
        item.code, item.material, stockTypes[item.kind], stockSize(item), item.quantity,
        <div className="actions"><button type="button" disabled={busy} onClick={() => setEditing(item)}>编辑</button>
          <button type="button" disabled={busy} onClick={() => remove(item)}>删除</button></div>,
      ])} /> : <p>暂无物料。</p>}
  </section>;
}
