import { useState } from 'react';
import { Card, Tag } from '@arco-design/web-react';
import { api, useRecords } from '../api.js';
import { stockSize } from '../dimensions.js';
import { ActionButton, DataTable, Messages, SectionHeader } from '../ui.jsx';
import '@arco-design/web-react/es/Card/style/css.js';
import './material-check.css';

const volume = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 });
const m3 = (value) => volume.format(value / 1e9) + ' m³';
const stockTypes = { measured: '实测泡体', long: '长泡', short: '标准短泡' };

function MaterialFinding({ row }) {
  const shortage = Math.max(0, row.demand_mm3 - row.available_mm3);
  const stock = row.stock_items ?? [];
  const unmatched = row.unmatched_lines ?? [];
  return <Card className="material-finding" title={row.material}
    extra={<Tag color={row.reasons.length ? 'orangered' : 'green'}>{row.reasons.length ? '待处理' : '初筛通过'}</Tag>}>
    <dl className="material-facts">
      <div><dt>净需求体积</dt><dd>{m3(row.demand_mm3)}</dd></div>
      <div><dt>同材质库存体积</dt><dd>{m3(row.available_mm3)}</dd></div>
      <div><dt>体积缺口</dt><dd>{shortage ? m3(shortage) : '—'}</dd></div>
      <div><dt>库存块数</dt><dd>{stock.reduce((sum, item) => sum + item.quantity, 0)} 块</dd></div>
    </dl>
    {row.reasons.length > 0 && <ul className="material-reasons">
      {row.reasons.map((reason) => <li key={reason}>{reason}</li>)}
    </ul>}
    {unmatched.length > 0 && <details open>
      <summary>无适配泡体的零件（{unmatched.length} 项）</summary>
      <DataTable headers={['零件标号', '长 × 宽 × 高 (mm)', '需求件数']}
        rows={unmatched.map((line) => [line.part_no || line.order_no, stockSize(line), line.quantity])} />
    </details>}
    {stock.length > 0 && <details>
      <summary>查看该材质库存（{stock.length} 条）</summary>
      <DataTable headers={['泡体编号', '类型', '长 × 宽 × 高 (mm)', '块数']}
        rows={stock.map((item) => [item.code, stockTypes[item.kind] ?? item.kind, stockSize(item), item.quantity])} />
    </details>}
  </Card>;
}

export function MaterialCheck({ active }) {
  const [batches, batchError] = useRecords('/orders/batches', active);
  const [orders] = useRecords('/orders', active);
  const [batchId, setBatchId] = useState('');
  const [bomId, setBomId] = useState('');
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const batch = batches.find((item) => String(item.id) === batchId) ?? batches[0];
  const [boms, bomError, , loaded] = useRecords('/batches/' + batch?.id + '/bom', active && Boolean(batch));
  const versions = boms.filter((item) => item.batch_id === batch?.id);
  const current = versions.find((item) => String(item.id) === bomId);
  const code = (id) => orders.find((item) => item.batch_id === id)?.order_code ?? '#' + id;

  async function check(event) {
    event.preventDefault();
    setBusy(true);
    setReport(null);
    setError('');
    try {
      const rows = await api('/batches/' + batch.id + '/materials' + (current ? '?bom_id=' + current.id : ''));
      setReport({
        code: code(batch.id), version: current?.version ?? '原始订单需求',
        rows: [...rows].sort((a, b) => Number(Boolean(b.reasons.length)) - Number(Boolean(a.reasons.length))),
      });
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  const issues = report?.rows.filter((row) => row.reasons.length).length ?? 0;
  return <section className="report-section material-check-page">
    <SectionHeader title="备料核查" />
    <Messages error={error || batchError || bomError} />
    <form className="grid-form material-check-controls" onSubmit={check}>
      <label>订单编号<select value={batch?.id ?? ''} disabled={busy} onChange={(event) => {
        setBatchId(event.target.value); setBomId(''); setReport(null); setError('');
      }}>
        {!batches.length && <option value="">暂无订单</option>}
        {batches.map(({ id }) => <option key={id} value={id}>{code(id)}</option>)}
      </select></label>
      <label>BOM 版本<select value={current?.id ?? ''} disabled={!batch || busy || !loaded} onChange={(event) => {
        setBomId(event.target.value); setReport(null); setError('');
      }}>
        <option value="">原始订单需求</option>
        {versions.map(({ id, version }) => <option key={id} value={id}>{version}</option>)}
      </select></label>
      <div className="actions"><ActionButton loading={busy} disabled={!batch}>核查备料</ActionButton></div>
    </form>
    {report && <div className="material-report" aria-label="备料核查报告">
      <div className="material-report-summary" data-shortage={issues > 0}>
        <div>
          <h2>{issues ? '发现备料问题' : '尺寸与体积初筛通过'}</h2>
          <p>{report.code} · {report.version}</p>
        </div>
        <span>{report.rows.length - issues} 项通过 · {issues} 项待处理</span>
      </div>
      <p className="material-report-note">结论按单件适配尺寸和同材质库存总体积计算，实际可加工数量以排料结果为准。</p>
      <div className="material-findings">{report.rows.map((row) => <MaterialFinding key={row.material} row={row} />)}</div>
    </div>}
  </section>;
}
