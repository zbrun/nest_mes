import { useEffect, useState } from 'react';
import { Button, Input, Tag } from '@arco-design/web-react';
import { api } from '../api.js';
import { Messages, SectionHeader } from '../ui.jsx';

export function Traceability({ active, go, handoff }) {
  const [query, setQuery] = useState('');
  const [chains, setChains] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function runSearch(term = query) {
    setLoading(true);
    setError('');
    try {
      const data = await api('/mes/traceability?q=' + encodeURIComponent(term.trim()));
      setChains(data.chains || []);
    } catch (issue) {
      setError(issue.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (active) runSearch(query);
  }, [active]);

  useEffect(() => {
    if (handoff?.page === 'traceability' && handoff.query) {
      setQuery(handoff.query);
      runSearch(handoff.query);
    }
  }, [handoff]);

  return (
    <section className="report-section">
      <SectionHeader title="生产追溯" />

      <div className="mes-card">
        <div className="mes-toolbar" style={{ marginBottom: 0 }}>
          <Input
            style={{ flex: 1, minWidth: 'min(240px, 100%)' }}
            allowClear
            placeholder="订单号、工单号、排料批次号、工件号或质检序列号"
            value={query}
            onChange={setQuery}
            onPressEnter={() => runSearch(query)}
          />
          <Button type="primary" loading={loading} onClick={() => runSearch(query)}>
            查询
          </Button>
          {query && (
            <Button type="secondary" onClick={() => { setQuery(''); runSearch(''); }}>
              重置
            </Button>
          )}
        </div>
      </div>

      <Messages error={error} />

      {chains.length === 0 && !loading ? (
        <div className="mes-card" style={{ color: 'var(--muted)' }}>
          暂无匹配记录
        </div>
      ) : (
        chains.map((chain, idx) => {
          const co = chain.customer_order;
          const prog = chain.progress;
          return (
            <div key={idx} className="mes-card">
              <div className="mes-card-header">
                <div className="mes-toolbar-group">
                  <h3 className="mes-card-title">
                    {co ? '订单 ' + co.number : chain.work_orders[0] ? '工单 ' + chain.work_orders[0].number : '排料批次 #' + chain.batch_id}
                  </h3>
                  {co && <Tag color="arcoblue">{co.customer}</Tag>}
                  {chain.batch_id && <Tag color="teal">批次 #{chain.batch_id}</Tag>}
                </div>
                <div className="mes-toolbar-group">
                  {chain.work_orders[0] && (
                    <Button type="secondary" size="mini" onClick={() => go('workorders', { workOrderId: chain.work_orders[0].id })}>
                      打开工单
                    </Button>
                  )}
                  {chain.batch_id && (
                    <>
                      <Button type="secondary" size="mini" onClick={() => go('nesting', { batchId: chain.batch_id })}>3D 排料</Button>
                      <Button type="secondary" size="mini" onClick={() => go('production', { batchId: chain.batch_id })}>生产报工</Button>
                    </>
                  )}
                </div>
              </div>

              <div className="mes-trace-grid">
                <div className="mes-trace-node">
                  <span className="mes-trace-node-title">1. 客户订单</span>
                  {co ? (
                    <>
                      <strong>{co.number}</strong>
                      <span style={{ fontSize: 13, color: 'var(--muted)' }}>{co.customer}</span>
                      <span style={{ fontSize: 13 }}>发货期：{co.ship_date || '-'}</span>
                    </>
                  ) : (
                    <span style={{ fontSize: 13, color: 'var(--muted)' }}>独立工单 / CSV 批次</span>
                  )}
                </div>

                <div className="mes-trace-node">
                  <span className="mes-trace-node-title">2. 生产工单</span>
                  {chain.work_orders.length ? (
                    chain.work_orders.map((wo) => (
                      <div key={wo.id} style={{ fontSize: 13 }}>
                        <strong>{wo.number}</strong> · {wo.product_code}×{wo.customer_orders?.find((o) => o.id === co?.id)?.quantity ?? wo.quantity} ({wo.status})
                      </div>
                    ))
                  ) : (
                    <span style={{ fontSize: 13, color: 'var(--muted)' }}>未关联工单</span>
                  )}
                </div>

                <div className="mes-trace-node">
                  <span className="mes-trace-node-title">3. 3D 排料</span>
                  {prog?.latest_job ? (
                    <>
                      <span style={{ fontSize: 13 }}>作业 #{prog.latest_job.job_id} · {prog.latest_job.checked ? '已核对' : prog.latest_job.status}</span>
                      <span style={{ fontSize: 13 }}>利用率：{Math.round((prog.latest_job.utilization || 0) * 1000) / 10}%</span>
                      <span style={{ fontSize: 13 }}>已排 {prog.latest_job.packed_count} 件 / 未排 {prog.latest_job.unpacked_count} 件</span>
                    </>
                  ) : (
                    <span style={{ fontSize: 13, color: 'var(--muted)' }}>{chain.batch_id ? '已建批次，待排料' : '未推送排料'}</span>
                  )}
                </div>

                <div className="mes-trace-node">
                  <span className="mes-trace-node-title">4. 工序与产线</span>
                  {chain.production_runs.length ? (
                    chain.production_runs.map((run) => (
                      <div key={run.id} style={{ fontSize: 13 }}>
                        <strong>{run.workpiece}</strong> · {run.line_name} ({run.task_completed}/{run.task_total})
                      </div>
                    ))
                  ) : (
                    <span style={{ fontSize: 13, color: 'var(--muted)' }}>
                      工序方案：{prog?.routing_plan_count || 0} 个 · 未下发
                    </span>
                  )}
                </div>

                <div className="mes-trace-node">
                  <span className="mes-trace-node-title">5. 质检记录</span>
                  {chain.quality_records.length ? (
                    chain.quality_records.slice(0, 3).map((q) => (
                      <div key={q.id} style={{ fontSize: 13 }}>
                        <Tag size="small" color={q.result === 'pass' ? 'green' : q.result === 'rework' ? 'orange' : 'red'}>
                          {q.result === 'pass' ? '合格' : q.result === 'rework' ? '返工' : '报废'}
                        </Tag>{' '}
                        {q.serial_no || q.work_order_number}
                      </div>
                    ))
                  ) : (
                    <span style={{ fontSize: 13, color: 'var(--muted)' }}>暂无人工质检记录</span>
                  )}
                </div>
              </div>
            </div>
          );
        })
      )}
    </section>
  );
}
