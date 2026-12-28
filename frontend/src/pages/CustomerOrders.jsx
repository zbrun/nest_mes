import { useEffect, useState } from 'react';
import { Button, Modal, Tabs, Tag } from '@arco-design/web-react';
import { api, json, useRecords } from '../api.js';
import { Messages, SectionHeader } from '../ui.jsx';
import { OrderList } from './OrderList.jsx';

const WO_STATUS_LABEL = {
  entered: { text: '已建单', color: 'gray' },
  allocated: { text: '已配料', color: 'arcoblue' },
  issued: { text: '已发料', color: 'cyan' },
  in_progress: { text: '生产中', color: 'orange' },
  qa: { text: '待质检', color: 'purple' },
  complete: { text: '已完成', color: 'green' },
};

export function CustomerOrders({ active, go, handoff }) {
  const [tab, setTab] = useState('mes');
  const [orders, loadError, refresh] = useRecords('/mes/orders', active && tab === 'mes');
  const [products] = useRecords('/mes/products', active);
  const [modalOpen, setModalOpen] = useState(false);
  const [busyKey, setBusyKey] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [highlightId, setHighlightId] = useState(null);

  const [form, setForm] = useState({
    customer: '',
    customer_ref: '',
    ship_date: '',
    note: '',
    lines: [{ product_code: '', quantity: 1 }],
  });

  useEffect(() => {
    if (handoff?.page === 'orders' && handoff.orderId) {
      setTab('mes');
      setHighlightId(handoff.orderId);
      refresh();
    }
  }, [handoff]);

  function openCreate() {
    const firstProd = products.find((p) => p.kind === 'finished') || products[0];
    setForm({
      customer: '',
      customer_ref: '',
      ship_date: '',
      note: '',
      lines: [{ product_code: firstProd?.code || '', quantity: 6 }],
    });
    setError('');
    setModalOpen(true);
  }

  async function submitOrder() {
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
      setModalOpen(false);
      setHighlightId(created.id);
      setMessage('已新建客户订单 ' + created.number + '，请从「创建生产工单」或「前往订单排产」开始加工。');
      refresh();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusyKey('');
    }
  }

  async function raiseWorkOrder(orderId, lineId) {
    setBusyKey('wo-' + lineId);
    setError('');
    setMessage('');
    try {
      const wo = await api('/mes/orders/' + orderId + '/lines/' + lineId + '/raise-wo', { method: 'POST' });
      setMessage('已创建生产工单 ' + wo.number + '，正在同步状态。');
      refresh();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusyKey('');
    }
  }

  async function pushNesting(orderId) {
    setBusyKey('nest-' + orderId);
    setError('');
    setMessage('');
    try {
      const res = await api('/mes/orders/' + orderId + '/push-nesting', { method: 'POST' });
      setMessage('已推送到 3D 排料（批次 #' + res.batch_id + '）');
      refresh();
      go('nesting', { batchId: res.batch_id });
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusyKey('');
    }
  }

  return (
    <section className="report-section">
      <SectionHeader title="客户订单">
        <div className="mes-toolbar-group">
          {tab === 'mes' && (
            <>
              <Button type="primary" onClick={openCreate}>新建客户订单</Button>
              <Button type="secondary" onClick={() => go('schedule')}>前往订单排产</Button>
              <Button type="secondary" onClick={refresh}>刷新</Button>
            </>
          )}
        </div>
      </SectionHeader>

      <Tabs activeTab={tab} onChange={setTab} style={{ marginBottom: 12 }}>
        <Tabs.TabPane key="mes" title={'客户订单管理 (' + orders.length + ')'}>
          <Messages error={error || loadError} message={message} />

          {orders.length === 0 ? (
            <div className="mes-card" style={{ color: 'var(--muted)' }}>
              暂无客户订单，点击右上角「新建客户订单」开始。
            </div>
          ) : (
            orders.map((order) => {
              const hasAnyWo = order.lines.some((l) => l.work_order);
              const prog = order.progress;
              return (
                <div
                  key={order.id}
                  className="mes-card"
                  style={highlightId === order.id ? { borderColor: 'var(--teal)', boxShadow: '0 0 0 2px rgba(0,120,109,0.16)' } : undefined}
                >
                  <div className="mes-card-header">
                    <div className="mes-toolbar-group">
                      <h3 className="mes-card-title">{order.number}</h3>
                      <Tag color="arcoblue">{order.customer}</Tag>
                      {order.customer_ref && <Tag>客户单号：{order.customer_ref}</Tag>}
                      {order.ship_date && <Tag color="orange">发货期：{order.ship_date}</Tag>}
                      {order.batch_id && <Tag color="teal">排料批次 #{order.batch_id}</Tag>}
                    </div>
                    <div className="mes-toolbar-group">
                      {!hasAnyWo && (
                        <Button type="secondary" size="small" onClick={() => go('schedule')}>
                          前往订单排产起步 →
                        </Button>
                      )}
                      {hasAnyWo && order.has_foam && !order.batch_id && (
                        <Button
                          type="primary"
                          size="small"
                          loading={busyKey === 'nest-' + order.id}
                          onClick={() => pushNesting(order.id)}
                        >
                          一键推送到 3D 排料
                        </Button>
                      )}
                      {order.batch_id && (
                        <>
                          <Button type="primary" size="small" onClick={() => go('nesting', { batchId: order.batch_id })}>
                            3D 排料
                          </Button>
                          <Button type="secondary" size="small" onClick={() => go('routing', { batchId: order.batch_id })}>
                            工序
                          </Button>
                          <Button type="secondary" size="small" onClick={() => go('production', { batchId: order.batch_id })}>
                            生产
                          </Button>
                        </>
                      )}
                    </div>
                  </div>

                  {order.note && (
                    <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 10 }}>备注：{order.note}</div>
                  )}

                  {prog && (
                    <div className="mes-toolbar-group" style={{ marginBottom: 10, fontSize: 12 }}>
                      <Tag color={prog.latest_job?.checked ? 'green' : 'orange'}>
                        排料：{prog.latest_job ? (prog.latest_job.checked ? '已确认' : prog.latest_job.status) : '待计算'}
                        {prog.latest_job?.utilization ? ' · 利用率 ' + Math.round(prog.latest_job.utilization * 1000) / 10 + '%' : ''}
                      </Tag>
                      <Tag color={prog.dispatched_runs > 0 ? 'green' : 'gray'}>
                        工序派发：{prog.dispatched_runs} 批
                      </Tag>
                      <Tag color={prog.tasks.total > 0 && prog.tasks.completed === prog.tasks.total ? 'green' : 'arcoblue'}>
                        切割任务：{prog.tasks.completed} / {prog.tasks.total}
                      </Tag>
                      {prog.missing_materials?.length > 0 && (
                        <Tag color="red">缺原泡材质：{prog.missing_materials.join('、')}</Tag>
                      )}
                    </div>
                  )}

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {order.lines.map((line) => {
                      const p = line.product;
                      const spec = p?.foam_material
                        ? p.foam_material + ' · ' + p.length_mm + '×' + p.width_mm + '×' + p.height_mm + ' mm'
                        : '非海绵件';
                      const wo = line.work_order;
                      const woSt = wo ? (WO_STATUS_LABEL[wo.status] || { text: wo.status, color: 'gray' }) : null;
                      return (
                        <div
                          key={line.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                            flexWrap: 'wrap',
                            padding: '8px 12px',
                            borderRadius: 8,
                            background: 'var(--field-background)',
                            border: '1px solid var(--line)',
                          }}
                        >
                          <div className="mes-toolbar-group">
                            <strong>{line.product_code}</strong>
                            <span>{p?.name || ''}</span>
                            <Tag size="small" color="teal">{spec}</Tag>
                            <span>数量：<strong>{line.quantity}</strong> 件</span>
                          </div>
                          <div className="mes-toolbar-group">
                            {wo ? (
                              <Button
                                type="secondary"
                                size="small"
                                onClick={() => go('workorders', { workOrderId: wo.id })}
                              >
                                工单 {wo.number} · {woSt.text} →
                              </Button>
                            ) : (
                              <Button
                                type="primary"
                                size="small"
                                loading={busyKey === 'wo-' + line.id}
                                onClick={() => raiseWorkOrder(order.id, line.id)}
                              >
                                创建生产工单
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </Tabs.TabPane>

        <Tabs.TabPane key="csv" title="CSV 批次导入（st 原版）">
          <OrderList active={active && tab === 'csv'} go={go} />
        </Tabs.TabPane>
      </Tabs>

      <Modal
        title="新建客户订单"
        visible={modalOpen}
        onOk={submitOrder}
        confirmLoading={busyKey === 'create'}
        onCancel={() => setModalOpen(false)}
        style={{ width: 620, maxWidth: '94vw' }}
      >
        <div className="mes-form-grid">
          <div className="mes-form-field">
            <label>客户名称 *</label>
            <input
              value={form.customer}
              onChange={(e) => setForm({ ...form, customer: e.target.value })}
              placeholder="如 江南软体家具有限公司"
            />
          </div>
          <div className="mes-form-field">
            <label>客户参考单号</label>
            <input
              value={form.customer_ref}
              onChange={(e) => setForm({ ...form, customer_ref: e.target.value })}
              placeholder="如 PO-20261224"
            />
          </div>
          <div className="mes-form-field">
            <label>计划发货日期</label>
            <input
              type="date"
              value={form.ship_date}
              onChange={(e) => setForm({ ...form, ship_date: e.target.value })}
            />
          </div>
          <div className="mes-form-field">
            <label>订单备注</label>
            <input
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
              placeholder="可选"
            />
          </div>
        </div>

        <div style={{ marginTop: 16 }}>
          <div className="mes-card-header" style={{ marginBottom: 8 }}>
            <span style={{ fontWeight: 600, fontSize: 13 }}>订单产品明细</span>
            <Button
              type="secondary"
              size="mini"
              onClick={() => setForm((c) => ({ ...c, lines: [...c.lines, { product_code: products[0]?.code || '', quantity: 1 }] }))}
            >
              + 添加产品行
            </Button>
          </div>
          {form.lines.map((line, idx) => (
            <div key={idx} className="mes-toolbar-group" style={{ marginBottom: 8 }}>
              <select
                style={{ flex: 1, minWidth: 240, padding: '6px 10px', borderRadius: 6, border: '1px solid var(--line)' }}
                value={line.product_code}
                onChange={(e) =>
                  setForm((c) => ({
                    ...c,
                    lines: c.lines.map((r, i) => (i === idx ? { ...r, product_code: e.target.value } : r)),
                  }))
                }
              >
                <option value="">请选择产品…</option>
                {products.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.code} · {p.name} {p.foam_material ? '(' + p.foam_material + ' ' + p.length_mm + '×' + p.width_mm + '×' + p.height_mm + ')' : ''}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min="1"
                style={{ width: 90, padding: '6px 10px', borderRadius: 6, border: '1px solid var(--line)' }}
                value={line.quantity}
                onChange={(e) =>
                  setForm((c) => ({
                    ...c,
                    lines: c.lines.map((r, i) => (i === idx ? { ...r, quantity: e.target.value } : r)),
                  }))
                }
              />
              {form.lines.length > 1 && (
                <Button
                  status="danger"
                  type="text"
                  size="mini"
                  onClick={() => setForm((c) => ({ ...c, lines: c.lines.filter((_, i) => i !== idx) }))}
                >
                  移除
                </Button>
              )}
            </div>
          ))}
        </div>
      </Modal>
    </section>
  );
}
