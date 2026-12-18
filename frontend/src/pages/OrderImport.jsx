import { useState } from 'react';
import { api, useRecords } from '../api.js';
import { ActionButton, Messages, OrderTable, SectionHeader } from '../ui.jsx';

export function OrderImport() {
  const [batches, loadError, refresh] = useRecords('/orders/batches');
  const [batchId, setBatchId] = useState('');
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const batch = batches.find(({ id }) => String(id) === batchId) ?? batches[0];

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
        setBatchId(String(result.id));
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
    <SectionHeader title="订单导入">
      <div className="actions">
        <a className="button secondary" href="./order-template.csv" download>下载模板</a>
        <label className="button upload">
          选择 CSV
          <input type="file" accept=".csv,text/csv" disabled={busy} onChange={(event) => {
            const [file] = event.target.files;
            event.target.value = '';
            if (file) {
              setPreview(null);
              upload(file, 'preview');
            }
          }} />
        </label>
      </div>
    </SectionHeader>
    <Messages error={error || loadError} message={busy ? '正在处理…' : message} />
    {preview && <>
      <div className="subheading"><h3>导入预览 · {preview.file.name}</h3>
        <ActionButton className="button" disabled={busy} onClick={() => upload(preview.file, 'import')}>确认保存</ActionButton>
      </div>
      <OrderTable lines={preview.lines} />
    </>}
    <div className="stored">
      {batch ? <>
        <label>订单批次
          <select value={batch.id} onChange={(event) => setBatchId(event.target.value)}>
            {batches.map((item) => <option key={item.id} value={item.id}>#{item.id} · {item.lines.length} 行</option>)}
          </select>
        </label>
        <OrderTable lines={batch.lines} />
      </> : <p>暂无订单批次。</p>}
    </div>
  </section>;
}
