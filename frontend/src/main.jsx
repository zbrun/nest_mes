import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { OrderImport, Materials, Nesting } from './workspace.jsx';
import { DataTable, SectionHeader } from './ui.jsx';
import './style.css';

const modules = [
  ['orders', '订单导入', '校验订单与零件规格'],
  ['materials', '物料管理', '维护各材质泡体与库存规格'],
  ['nesting', '排料', '查看原泡分区及三维逐层排料方案'],
  ['routing', '工序', '编排分区、片切与立切'],
  ['production', '生产', '查看机台任务与回执'],
];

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
  const [active, setActive] = useState('orders');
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
        <div hidden={active !== 'materials'}><Materials active={active === 'materials'} /></div>
        <div hidden={active !== 'nesting'}><Nesting active={active === 'nesting'} /></div>
        <div hidden={active !== 'routing'}><Routing /></div>
        <div hidden={active !== 'production'}><Production /></div>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
