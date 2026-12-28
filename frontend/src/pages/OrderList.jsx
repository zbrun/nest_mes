import { useRef, useState } from 'react';
import { Button, Input, Modal, Pagination, Select, Table, Tag } from '@arco-design/web-react';
import { IconDownload, IconPlus, IconSearch, IconUpload } from '@arco-design/web-react/icon';
import { api, json, useRecords } from '../api.js';
import { stockSize } from '../dimensions.js';
import { ActionButton, Messages, OrderTable, SectionHeader } from '../ui.jsx';
import './order-list.css';

const count = new Intl.NumberFormat('zh-CN');
const stageColors = {
  待建工单: 'gold',
  待补排: 'orangered',
  未排产: 'gray',
  排产完成: 'blue',
  等待排料: 'orange',
  排料完成: 'cyan',
  等待生产: 'purple',
  生产中: 'arcoblue',
  生产完成: 'green',
};
const stageOptions = ['全部状态', '待建工单', '未排产', '排产完成', '等待排料', '排料完成', '等待生产', '生产中', '生产完成', '待补排'];

function dateLabel(value) {
  if (!value) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value.replace(/-/g, '/');
  return new Date(value.replace(' ', 'T') + 'Z').toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' });
}

function OrderProgress({ order, go, onClose, refresh }) {
  const schedule = order.schedule;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const conflicts = [...new Set((order.foams || []).filter((foam) => foam.conflict).map((foam) => foam.jobId))]
    .filter((id) => !(order.foams || []).some((foam) => foam.jobId === id && foam.runId));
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
    {order.mesOrder && <p>客户：{order.mesOrder.customer} · 客户订单：{order.mesOrder.number}</p>}
    {schedule && <p>{schedule.workId} · {schedule.lineName} · {new Date(schedule.start).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })}</p>}
    <p>合格 {order.completed_quantity} / {order.quantity} 件　已生成工序 {order.routed_count} / {order.foam_count} 块　已下发 {order.dispatched_count} 块</p>
    <p>剩余需求 {order.quantity - order.completed_quantity} 件　待补排 {order.unplaced_quantity == null ? '—' : order.unplaced_quantity - order.rework_quantity}　待补做 {order.rework_quantity} 件</p>
    {schedule && order.stage !== '生产完成' && order.unplaced_quantity > 0 &&
      <ActionButton type="button" onClick={() => {
        onClose();
        go('nesting', { batchId: order.batch_id, ...schedule });
      }}>补排</ActionButton>}
    <Messages error={error} />
    {(order.conflicts || []).map((item, index) => <p className="notice" key={index}>{item.part} 超排 {item.quantity} 件</p>)}
    {conflicts.map((id) => <ActionButton key={id} type="button" disabled={busy}
      onClick={() => release(id)}>撤回排料 #{id} 的核对</ActionButton>)}
    {(order.foams || []).map((foam) => {
      const context = { batchId: order.batch_id, ...schedule, ...foam };
      const page = foam.runId ? 'production' : 'routing';
      const action = foam.runId ? '查看任务' : foam.planId ? '下发工序' : '生成工序';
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

function OrderActions({ order, go, showProgress, onRaiseWo, onPushBatch, busyKey }) {
  if (order.isPart) {
    if (order.mesLine && !order.mesLine.work_order_id) {
      return <button type="button" className="routing-step" disabled={busyKey === 'wo-' + order.mesLine.id}
        onClick={() => onRaiseWo(order.mesOrderId, order.mesLine.id)}>创建生产工单</button>;
    }
    if (order.mesLine?.work_order_id) {
      return <button type="button" className="routing-step"
        onClick={() => go('workorders', { workOrderId: order.mesLine.work_order_id })}>
        工单 {order.mesLine.work_order_number}
      </button>;
    }
    return null;
  }
  if (order.isMesOnly) {
    const firstUnraised = (order.mesOrder.lines || []).find((l) => !l.work_order_id);
    return <div className="actions">
      {firstUnraised && <button type="button" className="routing-step"
        disabled={busyKey === 'wo-' + firstUnraised.id}
        onClick={() => onRaiseWo(order.mesOrder.id, firstUnraised.id)}>创建生产工单</button>}
      <button type="button" className="routing-step"
        disabled={busyKey === 'push-' + order.mesOrder.id}
        onClick={() => onPushBatch(order.mesOrder.id)}>推送排料</button>
      <button type="button" className="routing-step" onClick={() => go('schedule')}>排产</button>
    </div>;
  }
  if (order.excess_quantity) return <button className="routing-step" onClick={() => showProgress(order)}>
    超排 {order.excess_quantity} 件 · 处理
  </button>;
  if (order.stage === '生产完成') return null;
  const context = { batchId: order.batch_id, ...order.schedule };
  const foam = order.next_foam;
  const producing = (order.foams || []).some((f) => f.task);
  const needsSchedule = order.stage === '未排产';
  const linkedWo = (order.mesOrder?.lines || []).find((l) => l.work_order_id);
  const unraised = (order.mesOrder?.lines || []).find((l) => !l.work_order_id);
  return <div className="actions">
    {unraised && <button type="button" className="routing-step"
      disabled={busyKey === 'wo-' + unraised.id}
      onClick={() => onRaiseWo(order.mesOrder.id, unraised.id)}>建工单</button>}
    {linkedWo && <button type="button" className="routing-step"
      onClick={() => go('workorders', { workOrderId: linkedWo.work_order_id })}>工单</button>}
    {needsSchedule && <button className="routing-step" onClick={() => go('schedule', context)}>排产</button>}
    {!needsSchedule && order.unplaced_quantity !== 0 &&
      <button className="routing-step" onClick={() => go('nesting', context)}>
        {order.unplaced_quantity ? '补排' : '排料'}
      </button>}
    {foam && <button className="routing-step" onClick={() => go(foam.runId ? 'production' : 'routing', { ...context, ...foam })}>
      {foam.planId ? '下发' : '工序'} {foam.planId ? order.dispatched_count : order.routed_count}/{order.foam_count}
    </button>}
    {producing && <button className="routing-step" onClick={() => go('production', context)}>任务</button>}
  </div>;
}

export function OrderList({ active, go }) {
  const [progress, setProgress] = useState(null);
  const [orders, loadError, refresh, loaded] = useRecords('/orders', active);
  const [mesOrders, , refreshMes] = useRecords('/mes/orders', active);
  const [products] = useRecords('/mes/products', active);
  const [query, setQuery] = useState('');
  const [stageFilter, setStageFilter] = useState('全部状态');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyKey, setBusyKey] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ customer: '', customer_ref: '', ship_date: '', note: '', lines: [{ product_code: '', quantity: 6 }] });
  const fileInput = useRef(null);

  function refreshAll() {
    refresh();
    refreshMes();
  }

  const mesByBatch = new Map();
  const unbatchedMes = [];
  for (const mo of mesOrders) {
    if (mo.batch_id) mesByBatch.set(mo.batch_id, mo);
    else unbatchedMes.push(mo);
  }

  const mesOnlyRows = unbatchedMes.map((mo) => {
    const totalQty = (mo.lines || []).reduce((acc, l) => acc + (Number(l.quantity) || 0), 0);
    const hasUnraised = (mo.lines || []).some((l) => !l.work_order_id);
    const mats = [...new Set((mo.lines || []).map((l) => l.foam_material).filter(Boolean))];
    return {
      isMesOnly: true,
      mesOrder: mo,
      batch_id: 'mes-' + mo.id,
      order_code: mo.number,
      stage: hasUnraised ? '待建工单' : '未排产',
      created: mo.order_date,
      completed_at: null,
      material: mats.join(' / ') || '—',
      quantity: totalQty,
      unplaced_quantity: totalQty,
      rework_quantity: 0,
      completed_quantity: 0,
      order_numbers: [mo.number, mo.customer_ref || ''].filter(Boolean),
      bom_version: '',
      bom_lines: (mo.lines || []).map((l) => ({
        order_no: l.product_code,
        part_no: l.product_code + ' ' + (l.product_name || ''),
        material: l.foam_material || '—',
        length_mm: l.length_mm,
        width_mm: l.width_mm,
        height_mm: l.height_mm,
        quantity: l.quantity,
        unplaced_quantity: l.quantity,
        rework_quantity: 0,
        completed_quantity: 0,
        mesLine: l,
        mesOrderId: mo.id,
      })),
      foams: [],
      conflicts: [],
    };
  });

  const mergedOrders = [
    ...mesOnlyRows,
    ...orders.map((o) => ({ ...o, mesOrder: mesByBatch.get(o.batch_id) || null })),
  ];

  // 关键词可分写在不同字段中，忽略大小写和全角差异。
  const normalize = (value) => String(value ?? '').normalize('NFKC').toLowerCase();
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  const visibleOrders = mergedOrders.filter((order) => {
    if (stageFilter !== '全部状态' && order.stage !== stageFilter) return false;
    if (!terms.length) return true;
    const searchable = [
      order.order_code, order.stage, '#' + order.batch_id,
      order.mesOrder?.customer, order.mesOrder?.number, order.mesOrder?.customer_ref,
      ...(order.order_numbers || []), order.bom_version,
      dateLabel(order.created), dateLabel(order.completed_at),
      ...(order.bom_lines || []).flatMap((line) => [line.order_no, line.part_no, line.material, stockSize(line)]),
    ].map(normalize).join(' ');
    return terms.every((term) => searchable.includes(term));
  });

  const currentPage = Math.min(page, Math.max(1, Math.ceil(visibleOrders.length / pageSize)));
  // 只分页订单行，展开的零件始终和所属订单在同一页。
  const tableRows = visibleOrders.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((order) => ({
    ...order, key: 'batch-' + order.batch_id,
    ...((order.bom_lines || []).length ? { children: order.bom_lines.map((part, index) => ({
      ...part, key: 'part-' + order.batch_id + '-' + index, isPart: true,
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
        refreshAll();
      } else {
        setPreview({ file, lines: result });
      }
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  function openCreateModal() {
    const firstProd = products.find((p) => p.kind === 'finished') || products[0];
    setForm({
      customer: '',
      customer_ref: '',
      ship_date: '',
      note: '',
      lines: [{ product_code: firstProd?.code || '', quantity: 6 }],
    });
    setError('');
    setCreateOpen(true);
  }

  async function submitNewOrder() {
    setBusyKey('create');
    setError('');
    setMessage('');
    try {
      const validLines = form.lines
        .filter((l) => l.product_code)
        .map((l) => ({ product_code: l.product_code, quantity: Number(l.quantity) || 1 }));
      if (!validLines.length) throw new Error('请至少添加一条产品明细');
      const created = await api('/mes/orders', json('POST', {
        customer: form.customer,
        customer_ref: form.customer_ref,
        ship_date: form.ship_date,
        note: form.note,
        lines: validLines,
      }));
      setCreateOpen(false);
      setMessage('已新建客户订单 ' + created.number);
      refreshAll();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusyKey('');
    }
  }

  async function handleRaiseWo(orderId, lineId) {
    setBusyKey('wo-' + lineId);
    setError('');
    setMessage('');
    try {
      const wo = await api('/mes/orders/' + orderId + '/lines/' + lineId + '/raise-wo', { method: 'POST' });
      setMessage('已创建生产工单 ' + wo.number);
      refreshAll();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusyKey('');
    }
  }

  async function handlePushBatch(orderId) {
    setBusyKey('push-' + orderId);
    setError('');
    setMessage('');
    try {
      const res = await api('/mes/orders/' + orderId + '/push-nesting', { method: 'POST' });
      setMessage('已推送到排料批次 #' + res.batch_id);
      refreshAll();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusyKey('');
    }
  }

  return <section className="report-section order-list-page">
    <SectionHeader title="客户订单">
      <div className="actions">
        <ActionButton type="button" icon={<IconPlus />} onClick={openCreateModal}>新建订单</ActionButton>
        <ActionButton type="button" className="button secondary" href="./order-template.csv" download
          icon={<IconDownload />}>下载模板</ActionButton>
        <ActionButton type="button" className="button secondary" loading={busy && !preview} disabled={busy} icon={<IconUpload />}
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
    <Messages error={error || loadError} message={busy ? '' : message} />
    {preview && <>
      <div className="subheading"><h3>导入预览 · {preview.file.name}</h3>
        <ActionButton className="button" loading={busy} disabled={busy} onClick={() => upload(preview.file, 'import')}>确认保存</ActionButton>
      </div>
      <OrderTable lines={preview.lines} />
    </>}
    <div className="order-grid">
      <div className="order-grid-toolbar">
        <Input aria-label="筛选订单编号" placeholder="搜索订单编号、客户、零件或材质" prefix={<IconSearch />}
          allowClear value={query} onChange={(value) => { setQuery(value); setPage(1); }} />
        <Select aria-label="按订单状态筛选" style={{ width: 150 }} value={stageFilter}
          onChange={(value) => { setStageFilter(value); setPage(1); }}>
          {stageOptions.map((st) => <Select.Option key={st} value={st}>{st}</Select.Option>)}
        </Select>
        {(query || stageFilter !== '全部状态') && (
          <Button size="small" type="secondary" onClick={() => { setQuery(''); setStageFilter('全部状态'); setPage(1); }}>重置</Button>
        )}
      </div>
      <Table className="order-list-table" rowKey="key" data={tableRows} loading={!loaded && !loadError}
        size="small" tableLayoutFixed indentSize={16} bordered={false} scroll={{ x: 1450 }}
        pagination={false}
        rowClassName={(row) => row.isPart ? 'order-part-row' : 'order-batch-row'}
        expandProps={{ strictTreeData: false }}
        columns={[
          { title: '订单编号', dataIndex: 'order_code', width: 176,
            render: (code, row) => row.isPart
              ? <span className="order-part-number">{row.partNumber}</span>
              : row.isMesOnly
                ? <strong>{code}</strong>
                : <button type="button" className="routing-step" title="查看订单进度" onClick={() => setProgress(row)}>{code}</button> },
          { title: '客户', width: 138,
            render: (_, row) => row.isPart ? null : (row.mesOrder?.customer || <span style={{ opacity: 0.55 }}>CSV 导入</span>) },
          { title: '订单状态', dataIndex: 'stage', width: 108,
            render: (stage, row) => row.isPart ? null : <Tag color={stageColors[stage]}>{stage}</Tag> },
          { title: '创建日期', dataIndex: 'created', width: 108, render: (value, row) => row.isPart ? null : dateLabel(value) },
          { title: '完成日期', dataIndex: 'completed_at', width: 108, render: (value, row) => row.isPart ? null : dateLabel(value) },
          { title: '材质', dataIndex: 'material', width: 96 },
          { title: '尺寸 (mm)', width: 154, render: (_, row) => row.isPart ? (row.length_mm ? stockSize(row) : '—') : null },
          { title: '需求件数', dataIndex: 'quantity', align: 'right', width: 84, render: (value) => count.format(value) },
          { title: '未排入', dataIndex: 'unplaced_quantity', align: 'right', width: 76,
            render: (value, row) => value == null ? '—' : count.format(value - (row.rework_quantity || 0)) },
          { title: '待补做', dataIndex: 'rework_quantity', align: 'right', width: 74,
            render: (value) => value ? <strong style={{ color: 'rgb(var(--orange-6))' }}>{count.format(value)}</strong> : '—' },
          { title: '合格件数', dataIndex: 'completed_quantity', align: 'right', width: 84,
            render: (value) => value == null ? '—' : count.format(value) },
          { title: '下一步', width: 220, render: (_, row) => <OrderActions order={row} go={go} showProgress={setProgress}
            onRaiseWo={handleRaiseWo} onPushBatch={handlePushBatch} busyKey={busyKey} /> },
        ]} />
      <footer className="order-grid-footer" aria-label="订单列表分页">
        <Pagination total={visibleOrders.length} pageSize={pageSize} current={currentPage}
          size="small" sizeCanChange pageSizeChangeResetCurrent sizeOptions={[10, 20, 50, 100]} showJumper
          showTotal={(total) => '共 ' + count.format(total) + ' 条'}
          onChange={(p, ps) => { setPage(p); if (ps && ps !== pageSize) setPageSize(ps); }} />
      </footer>
    </div>
    {progress && <OrderProgress order={progress} go={go} refresh={refreshAll} onClose={() => setProgress(null)} />}

    <Modal title="新建客户订单" visible={createOpen} onCancel={() => setCreateOpen(false)}
      onOk={submitNewOrder} confirmLoading={busyKey === 'create'} okText="保存订单" cancelText="取消" style={{ width: 640 }}>
      <div className="mes-form-grid">
        <label>客户名称
          <input value={form.customer} onChange={(e) => setForm({ ...form, customer: e.target.value })} placeholder="例如：江南软体家具有限公司" />
        </label>
        <label>客户参考号
          <input value={form.customer_ref} onChange={(e) => setForm({ ...form, customer_ref: e.target.value })} placeholder="PO-2026-..." />
        </label>
        <label>预计发货日期
          <input type="date" value={form.ship_date} onChange={(e) => setForm({ ...form, ship_date: e.target.value })} />
        </label>
        <label>备注
          <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="可选" />
        </label>
      </div>
      <div style={{ marginTop: 12 }}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
          <strong>订单明细</strong>
          <Button size="mini" onClick={() => setForm({ ...form, lines: [...form.lines, { product_code: products[0]?.code || '', quantity: 1 }] })}>+ 添加明细</Button>
        </div>
        {form.lines.map((line, idx) => (
          <div className="row" key={idx} style={{ gap: 8, marginBottom: 6 }}>
            <select style={{ flex: 1 }} value={line.product_code} onChange={(e) => {
              const next = [...form.lines]; next[idx] = { ...line, product_code: e.target.value }; setForm({ ...form, lines: next });
            }}>
              <option value="">选择产品</option>
              {products.map((p) => <option key={p.code} value={p.code}>{p.code} · {p.name}{p.foam_material ? ` (${p.foam_material} ${p.length_mm}×${p.width_mm}×${p.height_mm})` : ''}</option>)}
            </select>
            <input type="number" min="1" style={{ width: 90 }} value={line.quantity} onChange={(e) => {
              const next = [...form.lines]; next[idx] = { ...line, quantity: Number(e.target.value) || 1 }; setForm({ ...form, lines: next });
            }} />
            {form.lines.length > 1 && <Button size="mini" status="danger" onClick={() => {
              setForm({ ...form, lines: form.lines.filter((_, i) => i !== idx) });
            }}>删</Button>}
          </div>
        ))}
      </div>
    </Modal>
  </section>;
}
