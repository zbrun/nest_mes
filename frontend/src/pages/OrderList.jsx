import { useRef, useState } from 'react';
import { Input, Pagination, Table, Tag } from '@arco-design/web-react';
import { IconDownload, IconSearch, IconUpload } from '@arco-design/web-react/icon';
import { api, useRecords } from '../api.js';
import { stockSize } from '../dimensions.js';
import { ActionButton, Messages, OrderTable, SectionHeader } from '../ui.jsx';
import './order-list.css';

const count = new Intl.NumberFormat('zh-CN');
const pageSize = 20;
const stageColors = {
  待补排: 'orangered',
  未排产: 'gray',
  排产完成: 'blue',
  等待排料: 'orange',
  排料完成: 'cyan',
  等待生产: 'purple',
  生产中: 'arcoblue',
  生产完成: 'green',
};

function dateLabel(value) {
  if (!value) return '—';
  return new Date(value.replace(' ', 'T') + 'Z').toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' });
}

function OrderProgress({ order, go, onClose, refresh }) {
  const schedule = order.schedule;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const conflicts = [...new Set(order.foams.filter((foam) => foam.conflict).map((foam) => foam.jobId))]
    .filter((id) => !order.foams.some((foam) => foam.jobId === id && foam.runId));
  async function release(id) {
    if (!window.confirm('撤回排料 #' + id + ' 的核对？该任务全部泡体将退出待生产队列，请按剩余需求重新排料。')) return;
    setBusy(true);
    try {
      await api('/nesting/jobs/' + id + '/release-conflict', { method: 'POST' });
      refresh();
      onClose();
    } catch (issue) {
      setBusy(false);
      setError(issue.message);
    }
  }
  return <dialog className="foam-dialog production-dialog" ref={(node) => {
    if (node && !node.open) node.showModal();
  }} onClose={onClose}>
    <div className="foam-toolbar">
      <h2>{order.order_code} · {order.stage}</h2>
      <form method="dialog"><ActionButton className="secondary">关闭</ActionButton></form>
    </div>
    {schedule && <p>{schedule.workId} · {schedule.lineName} · {new Date(schedule.start).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })}</p>}
    <p>合格 {order.completed_quantity} / {order.quantity} 件　已生成工序 {order.routed_count} / {order.foam_count} 块　已下发 {order.dispatched_count} 块</p>
    <p>剩余需求 {order.quantity - order.completed_quantity} 件　待补排 {order.unplaced_quantity == null ? '—' : order.unplaced_quantity - order.rework_quantity}　待补做 {order.rework_quantity} 件</p>
    {schedule && order.stage !== '生产完成' && order.unplaced_quantity > 0 &&
      <ActionButton type="button" onClick={() => {
        onClose();
        go('nesting', { batchId: order.batch_id, ...schedule });
      }}>排剩余需求</ActionButton>}
    <Messages error={error} />
    {order.conflicts.map((item, index) => <p className="notice" key={index}>{item.part} 超排 {item.quantity} 件</p>)}
    {conflicts.map((id) => <ActionButton key={id} type="button" disabled={busy}
      onClick={() => release(id)}>撤回排料 #{id} 的核对</ActionButton>)}
    {order.foams.map((foam) => {
      const context = { batchId: order.batch_id, ...schedule, ...foam };
      const page = foam.runId ? 'production' : 'routing';
      const action = foam.runId ? '查看任务' : foam.planId ? '去下发' : '生成工序';
      return <div className="foam-toolbar" key={foam.jobId + '/' + foam.foamIndex}>
        <span>排料 #{foam.jobId} · 第 {foam.foamIndex + 1} 块 · {foam.material} · {foam.stock}</span>
        <span>{foam.task ? '#' + foam.task.id + ' ' + foam.task.action : foam.runId ? '已报工' : foam.planId ? '待下发' : '待生成工序'}</span>
        <ActionButton type="button" className="secondary" disabled={Boolean(order.excess_quantity && !foam.runId)} onClick={() => {
          onClose();
          go(page, context);
        }}>{action}</ActionButton>
      </div>;
    })}
  </dialog>;
}

function OrderActions({ order, go, showProgress }) {
  if (order.excess_quantity) return <button className="routing-step" onClick={() => showProgress(order)}>
    超排 {order.excess_quantity} 件 · 处理
  </button>;
  if (order.isPart || order.stage === '生产完成') return null;
  const context = { batchId: order.batch_id, ...order.schedule };
  const foam = order.next_foam;
  const producing = order.foams.some((foam) => foam.task);
  const needsSchedule = order.stage === '未排产';
  return <div className="actions">
    {needsSchedule && <button className="routing-step" onClick={() => go('schedule', context)}>去排产</button>}
    {!needsSchedule && order.unplaced_quantity !== 0 &&
      <button className="routing-step" onClick={() => go('nesting', context)}>
        {order.unplaced_quantity ? '排剩余需求' : '去排料'}
      </button>}
    {foam && <button className="routing-step" onClick={() => go(foam.runId ? 'production' : 'routing', { ...context, ...foam })}>
      {foam.planId ? '下发' : '工序'} {foam.planId ? order.dispatched_count : order.routed_count}/{order.foam_count}
    </button>}
    {producing && <button className="routing-step" onClick={() => go('production', context)}>查任务</button>}
  </div>;
}

export function OrderList({ active, go }) {
  const [progress, setProgress] = useState(null);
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
      order.order_code, order.stage, '#' + order.batch_id, ...order.order_numbers, order.bom_version,
      dateLabel(order.created), dateLabel(order.completed_at),
      ...order.bom_lines.flatMap((line) => [line.order_no, line.part_no, line.material, stockSize(line)]),
    ].map(normalize).join(' ');
    return terms.every((term) => searchable.includes(term));
  });
  const currentPage = Math.min(page, Math.max(1, Math.ceil(visibleOrders.length / pageSize)));
  // 只分页订单行，展开的零件始终和所属订单在同一页。
  const tableRows = visibleOrders.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((order) => ({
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

  return <section className="report-section order-list-page">
    <SectionHeader title="订单管理">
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
      size="small" tableLayoutFixed indentSize={16} bordered={false} scroll={{ x: 1260 }}
      pagination={false}
      rowClassName={(row) => row.isPart ? 'order-part-row' : 'order-batch-row'}
      expandProps={{ strictTreeData: false }}
      columns={[
        { title: '订单编号', dataIndex: 'order_code', width: 168,
          render: (code, row) => row.isPart ? <span className="order-part-number">{row.partNumber}</span>
            : <button type="button" className="routing-step" title="查看订单进度" onClick={() => setProgress(row)}>{code}</button> },
        { title: '订单状态', dataIndex: 'stage', width: 108,
          render: (stage, row) => row.isPart ? null : <Tag color={stageColors[stage]}>{stage}</Tag> },
        { title: '创建日期', dataIndex: 'created', width: 112, render: (value, row) => row.isPart ? null : dateLabel(value) },
        { title: '完成日期', dataIndex: 'completed_at', width: 112, render: (value, row) => row.isPart ? null : dateLabel(value) },
        { title: '材质', dataIndex: 'material', width: 104 },
        { title: '尺寸 (mm)', width: 124, render: (_, row) => row.isPart ? stockSize(row) : null },
        { title: '需求件数', dataIndex: 'quantity', align: 'right', width: 88, render: (value) => count.format(value) },
        { title: '未排入', dataIndex: 'unplaced_quantity', align: 'right', width: 78,
          render: (value, row) => value == null ? '—' : count.format(value - row.rework_quantity) },
        { title: '待补做', dataIndex: 'rework_quantity', align: 'right', width: 78,
          render: (value) => value ? <strong style={{ color: 'rgb(var(--orange-6))' }}>{count.format(value)}</strong> : '—' },
        { title: '合格件数', dataIndex: 'completed_quantity', align: 'right', width: 88,
          render: (value) => value == null ? '—' : count.format(value) },
        { title: '下一步', width: 192, render: (_, row) => <OrderActions order={row} go={go} showProgress={setProgress} /> },
      ]} />
    <footer className="order-grid-footer" aria-label="订单列表分页">
      <Pagination total={visibleOrders.length} pageSize={pageSize} current={currentPage}
        size="small" showTotal={(total) => '共 ' + count.format(total) + ' 条'} onChange={setPage} />
    </footer>
    </div>
    {progress && <OrderProgress order={progress} go={go} refresh={refresh} onClose={() => setProgress(null)} />}
  </section>;
}
