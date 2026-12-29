import { Button, Progress, Tag } from '@arco-design/web-react';
import { useRecords } from '../api.js';
import { DataTable, Messages, SectionHeader } from '../ui.jsx';

const WO_STATUS = {
  entered: { text: '已建单', color: 'gray' },
  allocated: { text: '已配料', color: 'arcoblue' },
  issued: { text: '已发料', color: 'cyan' },
  in_progress: { text: '生产中', color: 'orange' },
  qa: { text: '待质检', color: 'purple' },
  complete: { text: '已完成', color: 'green' },
};

export function Dashboard({ active, go }) {
  const [data, error, refresh, loaded] = useRecords('/mes/dashboard', active);

  const orders = data?.orders || { total: 0, pending_schedule: 0 };
  const wos = data?.work_orders || { total: 0, by_status: {} };
  const nesting = data?.nesting || { batches: 0, avg_utilization: 0 };
  const prod = data?.production || { total_tasks: 0, completed_tasks: 0, running_tasks: 0 };
  const quality = data?.quality || { pass_count: 0, defect_count: 0, yield_rate: 1 };
  const machines = data?.machines || { total: 0, by_status: {} };

  const taskPct = prod.total_tasks > 0 ? Math.round((prod.completed_tasks / prod.total_tasks) * 100) : 0;
  const utilPct = Math.round((nesting.avg_utilization || 0) * 1000) / 10;
  const yieldPct = Math.round((quality.yield_rate || 0) * 1000) / 10;

  return (
    <section className="report-section">
      <SectionHeader title="生产看板">
        <Button type="secondary" onClick={refresh}>刷新</Button>
      </SectionHeader>

      <Messages error={error} />

      <div className="mes-kpi-grid dashboard-metrics">
        <button type="button" className="mes-kpi-card" onClick={() => go('orders')}>
          <span className="mes-kpi-label">客户订单</span>
          <span className="mes-kpi-value">{loaded ? orders.total : '-'}</span>
          <span className="mes-kpi-sub">待排产 {orders.pending_schedule} 单</span>
        </button>
        <button type="button" className="mes-kpi-card" onClick={() => go('workorders')}>
          <span className="mes-kpi-label">生产工单</span>
          <span className="mes-kpi-value">{loaded ? wos.total : '-'}</span>
          <span className="mes-kpi-sub">
            生产中 {wos.by_status?.in_progress || 0} · 待质检 {wos.by_status?.qa || 0} · 完工 {wos.by_status?.complete || 0}
          </span>
        </button>
        <button type="button" className="mes-kpi-card" onClick={() => go('nesting')}>
          <span className="mes-kpi-label">平均排料利用率</span>
          <span className="mes-kpi-value">{loaded ? utilPct + '%' : '-'}</span>
          <span className="mes-kpi-sub">{nesting.batches} 个批次</span>
        </button>
        <button type="button" className="mes-kpi-card" onClick={() => go('production')}>
          <span className="mes-kpi-label">生产执行进度</span>
          <span className="mes-kpi-value">{loaded ? prod.completed_tasks + ' / ' + prod.total_tasks : '-'}</span>
          <Progress percent={taskPct} size="small" showText={false} />
          <span className="mes-kpi-sub">进行中 {prod.running_tasks} 项</span>
        </button>
        <button type="button" className="mes-kpi-card" onClick={() => go('quality')}>
          <span className="mes-kpi-label">综合合格率</span>
          <span className="mes-kpi-value">{loaded ? yieldPct + '%' : '-'}</span>
          <span className="mes-kpi-sub">合格 {quality.pass_count} · 不良 {quality.defect_count}</span>
        </button>
        <button type="button" className="mes-kpi-card" onClick={() => go('lines')}>
          <span className="mes-kpi-label">运行设备 / 总数</span>
          <span className="mes-kpi-value">{loaded ? (machines.by_status?.running || 0) + ' / ' + machines.total : '-'}</span>
          <span className="mes-kpi-sub">
            空闲 {machines.by_status?.idle || 0} · 维护 {machines.by_status?.maintenance || 0} · 故障 {machines.by_status?.down || 0}
          </span>
        </button>
      </div>

      <div className="mes-two-col">
        <div className="mes-card">
          <div className="mes-card-header">
            <h2 className="mes-card-title">最近生产工单</h2>
            <Button type="text" size="small" onClick={() => go('workorders')}>查看全部</Button>
          </div>
          {data?.recent_work_orders?.length ? (
            <DataTable
              headers={['工单号', '产品 / 规格', '数量', '状态', '批次', '操作']}
              rows={data.recent_work_orders.map((wo) => {
                const st = WO_STATUS[wo.status] || { text: wo.status, color: 'gray' };
                const spec = wo.product?.foam_material
                  ? wo.product.foam_material + ' · ' + wo.product.length_mm + '×' + wo.product.width_mm + '×' + wo.product.height_mm
                  : '-';
                return [
                  wo.number,
                  <span><strong>{wo.product_code}</strong> <span style={{ color: 'var(--muted)', fontSize: 13 }}>{spec}</span></span>,
                  wo.quantity,
                  <Tag color={st.color}>{st.text}</Tag>,
                  wo.batch_id ? <Tag color="teal">#{wo.batch_id}</Tag> : <span style={{ color: 'var(--muted)' }}>未排料</span>,
                  <Button type="secondary" size="mini" onClick={() => go('workorders', { workOrderId: wo.id })}>
                    查看
                  </Button>,
                ];
              })}
            />
          ) : (
            <p className="production-empty">暂无生产工单</p>
          )}
        </div>

        <div className="mes-card">
          <div className="mes-card-header">
            <h2 className="mes-card-title">最近客户订单</h2>
            <Button type="text" size="small" onClick={() => go('orders')}>查看全部</Button>
          </div>
          {data?.recent_orders?.length ? (
            <DataTable
              headers={['订单号', '客户', '发货日期', '明细', '排料批次', '操作']}
              rows={data.recent_orders.map((co) => [
                co.number,
                co.customer,
                co.ship_date || '-',
                co.lines.map((l) => l.product_code + '×' + l.quantity).join('、'),
                co.batch_id ? <Tag color="teal">#{co.batch_id}</Tag> : <Tag>待排产</Tag>,
                <Button type="secondary" size="mini" onClick={() => go('orders', { orderId: co.id })}>
                  查看
                </Button>,
              ])}
            />
          ) : (
            <p className="production-empty">暂无客户订单</p>
          )}
        </div>
      </div>
    </section>
  );
}
