import { useEffect, useRef, useState } from 'react';
import { Tag } from '@arco-design/web-react';
import { distance, localDay, shift } from './scheduling.js';
import './planning-timeline.css';

const DAY_PX = 28;
const LABEL_PX = 312;
export const statusNames = { entered: '已建单', allocated: '已配料', issued: '已发料',
  in_progress: '生产中', qa: '待质检', complete: '已完成' };

export function OpenPlanningView({ rows, dates, go, children, focusDate }) {
  const scrollRef = useRef(null);
  const [hoverOrder, setHoverOrder] = useState(null);
  const today = localDay(Date.now());
  const ndays = dates.length;
  const width = ndays * DAY_PX;
  const todayIdx = dates.indexOf(today);
  const first = dates[0];
  const anchor = new Date(first);
  const cornerMonth = anchor.getUTCFullYear() + '年' + (anchor.getUTCMonth() + 1) + '月';
  const weekHeaders = dates.filter((_, i) => i % 7 === 0);
  const groupMap = new Map();
  const shipments = [];
  useEffect(() => {
    const pane = scrollRef.current;
    pane.scrollLeft = Math.max(0, distance(first, focusDate) * DAY_PX - 80);
  }, [first, ndays, focusDate]);

  for (const row of rows) {
    const end = row.date && shift(row.date, row.days - 1);
    for (const order of row.orders) {
      const idx = dates.indexOf(order.ship_date);
      const linked = (row.work_orders || []).filter((wo) => wo.order_ids?.includes(order.id));
      const done = linked.length && linked.every((wo) => wo.status === 'complete') && row.schedule && !row.missing_work_orders;
      const late = !done && idx >= 0 && (order.ship_date < today || end > order.ship_date);
      const state = done ? '已完工' : late ? '交期风险' : row.schedule ? '已排产' : row.date ? '待保存' : '待排产';
      const tone = done ? 'ok' : late ? 'bad' : row.schedule ? 'info' : 'warn';
      shipments.push({ order, idx, linked, end, state, tone });
    }
    for (const wo of row.work_orders || []) {
      if (!groupMap.has(wo.product_code)) groupMap.set(wo.product_code, []);
      groupMap.get(wo.product_code).push({ wo, row, end });
    }
  }
  shipments.sort((a, b) => (a.order.ship_date || '9999').localeCompare(b.order.ship_date || '9999'));
  const openOrder = (order) => go('orders', { orderId: order.id, orderNumber: order.number });
  const section = (label) => <div className="ost-tl-row ost-tl-section">
    <div className="ost-tl-label">{label}</div><div className="ost-tl-track" style={{ width }} />
  </div>;

  return <>
    <div className="ost-tl-scroll" ref={scrollRef}>
      <div className={'ost-tl' + (hoverOrder ? ' focus' : '')}
        style={{ width: LABEL_PX + width, '--lw': LABEL_PX + 'px', '--dw': DAY_PX + 'px' }}>
        {todayIdx >= 0 && <div className="ost-tl-today-line" style={{ left: LABEL_PX + (todayIdx + 0.5) * DAY_PX - 1 }} />}
        <div className="ost-tl-head">
          <div className="ost-tl-corner">{cornerMonth}</div>
          <div className="ost-tl-headwrap">
            <div className="ost-tl-weeks">
              {weekHeaders.map((date) => <div key={date}>{+date.slice(5, 7)}月{+date.slice(8)}日 起一周</div>)}
            </div>
            <div className="ost-tl-days">
              {dates.map((date, index) => <div key={date} title={date}
                className={(index % 7 > 4 ? 'we' : '') + (date === today ? ' today' : '')}>
                {date === today ? <span>{+date.slice(8)}</span> : +date.slice(8)}
              </div>)}
            </div>
          </div>
        </div>
        {section('产线排程')}
        {children}
        {section('生产计划')}
        {!groupMap.size && <div className="ost-tl-empty">暂无生产工单</div>}
        {[...groupMap].map(([code, items]) => <div key={code}>
          <div className="ost-tl-row ost-tl-group">
            <div className="ost-tl-label"><strong>{code}</strong>{items[0].wo.product_name}</div>
            <div className="ost-tl-track" style={{ width }} />
          </div>
          {items.map(({ wo, row, end }) => {
            const open = () => go('workorders', { workOrderId: wo.id });
            const overdue = wo.due_date && wo.due_date < today && wo.status !== 'complete';
            const left = row.date ? Math.max(0, distance(first, row.date)) : 0;
            const right = end ? Math.min(ndays, distance(first, end) + 1) : 0;
            const size = (right - left) * DAY_PX;
            const active = wo.order_ids?.includes(hoverOrder);
            const label = wo.number + ' · ' + code + ' ×' + wo.quantity;
            const due = dates.indexOf(wo.due_date);
            return <div className="ost-tl-row" key={wo.id}>
              <div className="ost-tl-label">
                <div className="l1">
                  <button type="button" className="ost-tl-link" onClick={open}>{wo.number}</button>
                  <span>×{wo.quantity}</span>
                  {overdue && <Tag size="small" color="red">已逾期</Tag>}
                </div>
                <div className="l2">{statusNames[wo.status]} · {wo.technician || '未分配'}{!row.schedule && (row.date ? ' · 待保存' : ' · 未排期')}</div>
              </div>
              <div className="ost-tl-track" style={{ width }}>
                {size > 0 ? <button type="button" onClick={open}
                  className={'ost-tl-bar st-' + wo.status + (size < 190 ? ' out' : '') +
                    (overdue ? ' od' : '') + (active ? ' hl' : '') + (row.schedule ? '' : ' draft')}
                  title={label + '\n' + row.date + ' 至 ' + end + '\n交期 ' + (wo.due_date || '—')}
                  style={{ left: left * DAY_PX + 1, width: size - 2 }}>
                  <span className="txt">{label}</span>
                </button> : !row.date && due >= 0 && <button type="button" onClick={open}
                  className="ost-tl-ship warn" style={{ left: (due + 0.5) * DAY_PX - 6 }}>
                  <i /><span className="txt">交期 {wo.due_date}</span>
                </button>}
              </div>
            </div>;
          })}
        </div>)}
        {section('发货计划')}
        {!shipments.length && <div className="ost-tl-empty">暂无发货订单</div>}
        {shipments.map(({ order, idx, linked, end, state, tone }) => {
          const doneIdx = end && distance(first, end);
          return <div className="ost-tl-row ship" key={order.id}
            onMouseEnter={() => setHoverOrder(order.id)} onMouseLeave={() => setHoverOrder(null)}>
            <div className="ost-tl-label">
              <div className="l1">
                <button type="button" className="ost-tl-link" onClick={() => openOrder(order)}>{order.number}</button>
                <Tag size="small" color={{ ok: 'green', bad: 'red', warn: 'orange', info: 'arcoblue' }[tone]}>{state}</Tag>
              </div>
              <div className="l2">{order.customer}{idx < 0 && ' · ' + (order.ship_date || '未定发货日')}</div>
            </div>
            <div className="ost-tl-track" style={{ width }}>
              {idx >= 0 && end && doneIdx >= 0 && doneIdx < ndays &&
                <div className={'ost-tl-conn' + (doneIdx > idx ? ' bad' : '')}
                  style={{ left: (Math.min(idx, doneIdx) + 0.5) * DAY_PX, width: Math.abs(idx - doneIdx) * DAY_PX }} />}
              {idx >= 0 && <button type="button" className={'ost-tl-ship ' + tone}
                style={{ left: (idx + 0.5) * DAY_PX - 6 }} onClick={() => openOrder(order)}>
                <i /><span className="txt">{order.ship_date}{linked.length > 0 && ' · 工单 ' + linked.map((wo) => wo.number).join('、')}</span>
              </button>}
            </div>
          </div>;
        })}
      </div>
    </div>
    <div className="ost-tl-legend">
      <span style={{ color: '#64748b' }}><i />待开工</span>
      <span style={{ color: 'var(--teal)' }}><i />进行中</span>
      <span style={{ color: 'rgb(var(--green-6))' }}><i />已完成</span>
      <span style={{ color: 'var(--teal)' }}><i className="dia" />发货日期</span>
      <span style={{ color: 'rgb(var(--red-6))' }}><i className="dia" />交期风险</span>
    </div>
  </>;
}
