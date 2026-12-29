import { useEffect, useState } from 'react';
import { Alert, Button, Tag } from '@arco-design/web-react';
import { api, json } from '../api.js';

const WO_STATUS_LABEL = {
  entered: { text: '已建单', color: 'gray' },
  allocated: { text: '已配料', color: 'arcoblue' },
  issued: { text: '已发料', color: 'cyan' },
  in_progress: { text: '生产中', color: 'orange' },
  qa: { text: '待质检', color: 'purple' },
  complete: { text: '已完成', color: 'green' },
};

export function BatchMesBanner({
  batchId,
  go,
  showMissingStockAction = false,
  showCompletionCta = false,
  onStockAdded,
}) {
  const [links, setLinks] = useState(null);
  const [addingMat, setAddingMat] = useState('');
  const [notice, setNotice] = useState('');
  const [err, setErr] = useState('');

  async function load() {
    if (!batchId) {
      setLinks(null);
      return;
    }
    try {
      const data = await api('/mes/batches/' + batchId + '/links');
      setLinks(data);
      setErr('');
    } catch {
      setLinks(null);
    }
  }

  useEffect(() => {
    setNotice('');
    load();
  }, [batchId]);

  async function quickAddLongFoam(material) {
    setAddingMat(material);
    setErr('');
    setNotice('');
    try {
      const safeCode = 'AUTO-' + material.replace(/[^A-Za-z0-9_-]/g, '') + '-L1';
      await api('/stock', json('PUT', {
        code: safeCode,
        material,
        kind: 'long',
        length_mm: 2000,
        width_mm: 1500,
        height_mm: 1000,
        quantity: 5,
      }));
      setNotice('已为材质 ' + material + ' 添加 5 块标准长泡（2000×1500×1000 mm），现在可以直接排料。');
      await load();
      if (onStockAdded) onStockAdded();
    } catch (issue) {
      setErr(issue.message);
    } finally {
      setAddingMat('');
    }
  }

  if (!batchId || !links) return null;
  const hasLinks = (links.customer_orders?.length || 0) > 0 || (links.work_orders?.length || 0) > 0;
  const missing = links.progress?.missing_materials || [];
  const tasks = links.progress?.tasks || { total: 0, completed: 0 };
  const allDone = tasks.total > 0 && tasks.completed === tasks.total;

  if (!hasLinks && !(showMissingStockAction && missing.length > 0)) return null;

  return (
    <div className="mes-context-banner">
      {hasLinks && (
        <div className="mes-context-row">
          <div className="mes-chip-list">
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--muted)' }}>
              关联 MES 业务（批次 #{batchId}）：
            </span>
            {links.customer_orders.map((co) => (
              <button
                key={'co-' + co.id}
                type="button"
                className="mes-chip-btn"
                onClick={() => go && go('orders', { orderId: co.id, orderNumber: co.number })}
              >
                客户订单 {co.number} · {co.customer}
              </button>
            ))}
            {links.work_orders.map((wo) => {
              const st = WO_STATUS_LABEL[wo.status] || { text: wo.status, color: 'gray' };
              return (
                <button
                  key={'wo-' + wo.id}
                  type="button"
                  className="mes-chip-btn"
                  onClick={() => go && go('workorders', { workOrderId: wo.id })}
                >
                  工单 {wo.number} ({wo.product_code} × {wo.quantity})
                  <Tag size="small" color={st.color}>{st.text}</Tag>
                </button>
              );
            })}
          </div>
          {showCompletionCta && allDone && links.work_orders.length > 0 && (
            <div className="mes-toolbar-group">
              <Button
                type="primary"
                size="small"
                onClick={() => go && go('workorders', { workOrderId: links.work_orders[0].id })}
              >
                返回工单确认完工
              </Button>
              <Button
                type="secondary"
                size="small"
                onClick={() => go && go('quality', { workOrderId: links.work_orders[0].id })}
              >
                录入质检
              </Button>
            </div>
          )}
        </div>
      )}

      {showMissingStockAction && missing.length > 0 && (
        <div className="mes-context-row">
          <Alert
            type="warning"
            style={{ flex: 1 }}
            content={
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <span>
                  原泡缺料 <strong>{missing.join('、')}</strong>，请补料后排料。
                </span>
                <div className="mes-toolbar-group">
                  {missing.map((mat) => (
                    <Button
                      key={mat}
                      type="primary"
                      size="small"
                      loading={addingMat === mat}
                      onClick={() => quickAddLongFoam(mat)}
                    >
                      添加 {mat} 标准长泡
                    </Button>
                  ))}
                  <Button type="secondary" size="small" onClick={() => go && go('materials')}>
                    原泡物料
                  </Button>
                </div>
              </div>
            }
          />
        </div>
      )}

      {notice && <Alert type="success" content={notice} />}
      {err && <Alert type="error" content={err} />}
    </div>
  );
}
