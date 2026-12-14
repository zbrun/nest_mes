import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

const modules = [
  ['orders', '订单导入', '校验订单与零件规格'],
  ['nesting', '排料', '查看原泡分区及三维逐层排料方案'],
  ['routing', '工序', '编排分区、片切与立切'],
  ['production', '生产', '查看机台任务与回执'],
];

const layers = [
  { title: '1 区 · 第 1–9 层', thickness: '120 mm', parts: ['SO-001', 'SO-001', 'SO-001'], count: '每层 3 件 · 共 27 件' },
  { title: '1 区 · 第 10 层', thickness: '120 mm', parts: ['SO-001', 'SO-001', ['SO-002', 'SO-002']], count: '本层 4 件' },
  { title: '2 区 · 第 1–12 层', thickness: '20 mm', parts: ['SO-003'], count: '每层 1 件 · 共 12 件' },
];

const sampleOrders = [
  { order_no: 'SO-001', material: 'ST 25/37', length_mm: 2020, width_mm: 610, height_mm: 120, quantity: 29 },
  { order_no: 'SO-002', material: 'ST 25/37', length_mm: 805, width_mm: 580, height_mm: 120, quantity: 2 },
  { order_no: 'SO-003', material: 'ST 25/37', length_mm: 2000, width_mm: 1200, height_mm: 20, quantity: 12 },
];

function DataTable({ headers, rows }) {
  return (
    <div className="table-scroll">
      <table>
        <thead><tr>{headers.map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{rows.map(([id, ...cells], row) => (
          <tr key={`${id}-${row}`}>
            <th scope="row">{id}</th>
            {cells.map((cell, column) => <td key={headers[column + 1]}>{cell}</td>)}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function SectionHeader({ title, description, children }) {
  return <div className="section-header"><div><h2>{title}</h2><p>{description}</p></div>{children}</div>;
}

function OrderImport() {
  const [orders, setOrders] = useState(null);
  const [message, setMessage] = useState('');
  const [uploading, setUploading] = useState(false);

  async function previewFile(event) {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file) return;
    setUploading(true);
    setMessage('');
    try {
      const response = await fetch('/api/orders/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'text/csv' },
        body: file,
      });
      if (response.status >= 500) throw new Error('后端暂时不可用');
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail || '订单校验失败');
      setOrders(result);
      setMessage(`${file.name} · 已校验 ${result.length} 行`);
    } catch (error) {
      setMessage(error instanceof TypeError ? '无法连接订单服务' : error.message);
    } finally {
      setUploading(false);
    }
  }

  return (
    <section className="report-section">
      <SectionHeader title="订单明细" description="上传 UTF-8 CSV，校验订单号、绵种、尺寸和数量。">
        <div className="actions">
          <a className="button secondary" href="./order-template.csv" download>下载模板</a>
          <label className="button upload">
            {uploading ? '校验中…' : '导入 CSV'}
            <input type="file" accept=".csv,text/csv" onChange={previewFile} disabled={uploading} />
          </label>
        </div>
      </SectionHeader>
      {message && <p className="notice" role="status">{message}</p>}
      <div className="subheading"><h3>{orders ? '导入预览' : '示例订单'}</h3><span>尺寸单位 mm</span></div>
      <DataTable headers={['订单号', '绵种', '长 × 宽 × 厚', '件数']} rows={(orders ?? sampleOrders).map((line) => [
        line.order_no, line.material, `${line.length_mm} × ${line.width_mm} × ${line.height_mm}`, line.quantity,
      ])} />
    </section>
  );
}

function Nesting() {
  const [layer, setLayer] = useState(0);
  const current = layers[layer];
  return (
    <section className="report-section">
      <SectionHeader title="逐层排料总览" description="B01 / ST 25/37 / 2070 × 2020 × 1200 mm">
        <span className="sample">示例方案</span>
      </SectionHeader>
      <div className="metrics">
        <div><span>净利用率</span><strong>99.1716<small>%</small></strong></div>
        <div><span>片材</span><strong>22 <small>张</small></strong></div>
        <div><span>成品</span><strong>43 <small>件</small></strong></div>
        <div><span>可回库余泡</span><strong>0.0000 <small>m³</small></strong></div>
      </div>
      <div className="nesting-grid">
        <div>
          <div className="subheading"><h3>原泡分区</h3></div>
          <div className="foam-diagram" aria-hidden="true"><div className="foam-main"><span>1</span></div><div className="foam-side"><span>2</span></div></div>
          <div className="legend"><span>1 区　保持直立</span><span>2 区　宽向放倒</span></div>
        </div>
        <div>
          <div className="subheading"><h3>逐层排图</h3><span>{current.thickness}</span></div>
          <div className="layer-controls" aria-label="排图层组">
            {layers.map(({ title }, index) => (
              <button key={title} type="button" aria-pressed={layer === index} onClick={() => setLayer(index)}>{title}</button>
            ))}
          </div>
          <div className="layer-layout" aria-label={current.title}>
            {current.parts.map((part, index) => Array.isArray(part) ? (
              <div key={index} className="cut-row split"><span>{part[0]}</span><span>{part[1]}</span></div>
            ) : <div key={index} className={part === 'SO-003' ? 'cut-row thin' : 'cut-row'}>{part}</div>)}
          </div>
          <p className="caption">{current.count} · 示意排图</p>
        </div>
      </div>
    </section>
  );
}

function Routing() {
  return (
    <section className="report-section">
      <SectionHeader title="切割工序" description="方案 B01 / 工艺版本 R01"><span className="sample">示例工艺</span></SectionHeader>
      <DataTable headers={['工序', '作业', '输入', '交接输出']} rows={[
        ['10', '分宽', '原泡 B01', '1 区与 2 区'],
        ['20', '分区翻转', '2 区原泡', '放倒后的 2 区'],
        ['30', '片切', '两个分区', '按厚度分组的片材'],
        ['40', '立切', '片材与逐层排图', '成品及片内边角'],
      ]} />
    </section>
  );
}

function Production() {
  return (
    <section className="report-section">
      <SectionHeader title="生产任务" description="按机台跟踪任务接收、加工及产量回报。"><span className="sample">示例任务</span></SectionHeader>
      <DataTable headers={['任务号', '工序', '机台', '状态', '实际产出']} rows={[
        ['WO-001', '片切', '片切机 01', '已完成', '22 张'],
        ['WO-002', '立切', '立切机 01', '待接收', '0 / 43 件'],
      ]} />
    </section>
  );
}

function App() {
  const [active, setActive] = useState('nesting');
  const [status, setStatus] = useState('正在连接');
  const [, title, detail] = modules.find(([id]) => id === active);

  useEffect(() => {
    const request = new AbortController();
    fetch('/api/health', { signal: request.signal })
      .then(async (response) => setStatus(response.ok && (await response.json()).status === 'ok' ? '后端已连接' : '后端状态异常'))
      .catch(() => { if (!request.signal.aborted) setStatus('后端未连接'); });
    return () => request.abort();
  }, []);

  return (
    <div className="workspace">
      <header className="topbar">
        <a className="brand" aria-label="Nest MES 首页" href="./">NEST<span> MES</span></a>
        <span className="product">海绵排料与切割生产</span>
        <span className="connection" role="status" data-connected={status === '后端已连接'}>{status}</span>
      </header>
      <main className="report">
        <div className="page-title"><h1>{title}</h1><p>{detail}</p></div>
        <nav className="navigation" aria-label="MES 模块">
          {modules.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={active === id} onClick={() => setActive(id)}>{label}</button>
          ))}
        </nav>
        <div hidden={active !== 'orders'}><OrderImport /></div>
        <div hidden={active !== 'nesting'}><Nesting /></div>
        <div hidden={active !== 'routing'}><Routing /></div>
        <div hidden={active !== 'production'}><Production /></div>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
