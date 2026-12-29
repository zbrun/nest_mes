import { useRef, useState } from 'react';
import { Button, Tag } from '@arco-design/web-react';
import { IconClose, IconDragDotVertical } from '@arco-design/web-react/icon';
import { distance, localDay, shift } from './scheduling.js';

export function ScheduleTimeline({ rows, dates, disabled, onAdd, onChange, onDetail, onRemove, onLocate, onNest, onComplete }) {
  const drag = useRef(null);
  const [preview, setPreview] = useState(null);
  const today = localDay(Date.now());
  const scale = 100 / dates.length;
  const offset = (date) => distance(dates[0], date);
  function begin(event, row) {
    if (disabled || event.button !== 0) return;
    const width = event.currentTarget.closest('.gantt-track').getBoundingClientRect().width;
    drag.current = { pointer: event.pointerId, x: event.clientX, step: width / dates.length, row };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function update(event, finish) {
    const current = drag.current;
    if (!current || current.pointer !== event.pointerId) return;
    const { row, x, step } = current;
    const delta = Math.round((event.clientX - x) / step);
    const patch = { date: shift(row.date, delta) };
    if (!finish) setPreview({ key: row.key, ...patch });
    else {
      if (delta) onChange(row, patch);
      else onDetail(row);
      clear();
    }
  }
  function clear() {
    drag.current = null;
    setPreview(null);
  }

  return <>
      {rows.map((row) => {
        const locked = !!row.schedule;
        const editable = row.date && !locked;
        const invalid = row.errors.length > 0;
        const item = preview?.key === row.key ? { ...row, ...preview } : row;
        const first = item.date ? offset(item.date) : 0;
        const last = item.date ? first + item.days : 0;
        const visible = item.date && ((last > 0 && first < dates.length) || preview?.key === row.key);
        const finish = item.date && shift(item.date, item.days - 1);
        const late = finish && row.ships[0] && finish > row.ships[0];
        const period = item.date && (item.date.slice(5) + (item.days > 1 ? ' 至 ' + finish.slice(5) : ''));
        return <div className="ost-tl-row gantt-row" key={row.key}>
          <div className="ost-tl-label gantt-order">
            <button type="button" className="gantt-title" onClick={() => onDetail(row)}
              title={row.customers || row.title}>
              <strong>{row.title}</strong>
              <small>{row.count} 单 · {row.quantity} 件{row.order_id ? ' · 未定发货日' : row.customers && ' · ' + row.customers}</small>
            </button>
            <div className="gantt-actions">
              {invalid ? <Button size="mini" status="danger" onClick={() => onDetail(row)}>缺少规格</Button>
                : locked ? <>
                  <Tag size="small" color="green">已排产</Tag>
                  {row.missing_work_orders > 0
                    ? <Button type="text" size="mini" disabled={disabled} onClick={() => onComplete(row)}>补建工单</Button>
                    : <Button type="text" size="mini" onClick={() => onNest(row)}>排料</Button>}
                </> : editable ? <>
                  <Tag size="small" color={row.conflict ? 'red' : 'arcoblue'}>{row.conflict ? '重叠' : '待保存'}</Tag>
                  <Button type="text" size="mini" disabled={disabled} icon={<IconClose />}
                    aria-label={'移除 ' + row.title} onClick={() => onRemove(row)} />
                </> : <Button size="mini" disabled={disabled} onClick={() => onAdd([row])}>排入</Button>}
            </div>
          </div>
          <div className="ost-tl-track gantt-track">
            <div className="gantt-days">
              {dates.map((date) => <div key={date} data-today={date === today} data-open={!disabled && !invalid && !locked}
                title={locked || invalid ? date : '排至 ' + date}
                onClick={() => {
                  if (disabled || invalid || locked) return;
                  if (editable) onChange(row, { date });
                  else onAdd([row], date);
                }} />)}
            </div>
            {visible && <div className="gantt-bar" data-locked={locked} data-warning={!!row.conflict}
              style={{ left: Math.max(0, first) * scale + '%', width: Math.max(0, Math.min(dates.length, last) - Math.max(0, first)) * scale + '%' }}>
              {locked ? <button type="button" title={period} className="gantt-handle" onClick={() => onDetail(row)}>
                {row.days} 天
              </button> : <button type="button" className="gantt-handle" aria-label={'调整日期 ' + row.title} disabled={disabled}
                  title={period} onPointerDown={(e) => begin(e, row)} onPointerMove={(e) => update(e, false)}
                  onPointerUp={(e) => update(e, true)} onLostPointerCapture={clear}
                  onClick={(e) => { if (e.detail === 0) onDetail(row); }}>
                  {item.days > 1 && <IconDragDotVertical />}{item.days} 天
                </button>}
            </div>}
            {item.date && !visible && <button type="button" className="gantt-locate" onClick={() => onLocate(item.date)}>
              {first < 0 ? '← ' + period : period + ' →'}
            </button>}
            {late && <span className="gantt-late">晚于发货日</span>}
          </div>
        </div>;
      })}
  </>;
}
