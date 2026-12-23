import { useRef, useState } from 'react';
import { Button } from '@arco-design/web-react';
import { IconClose, IconDragDotVertical } from '@arco-design/web-react/icon';

const day = 86400000;
export function ScheduleTimeline({ dates, entries, code, onMove, onChangeDays, onRemove }) {
  const gesture = useRef(null);
  const track = useRef(null);
  const [target, setTarget] = useState(null);
  const origin = Date.parse(dates[0] + 'T00:00:00+08:00');
  const scale = 100 / dates.length;
  const sorted = [...entries].sort((a, b) => new Date(a.start) - new Date(b.start));

  function findTarget(event) {
    // 用共享日期格定位落点，拖到同日的草稿行时可重排顺序。
    const elements = document.elementsFromPoint(event.clientX, event.clientY);
    const cell = elements.find((element) => element.dataset.scheduleDate && track.current.contains(element));
    if (!cell) return null;
    const row = cell.closest('[data-draft-id]');
    const date = cell.dataset.scheduleDate;
    const beforeId = row?.dataset.orderDate === date ? Number(row.dataset.draftId) : undefined;
    return { date, beforeId };
  }

  function resizedDays(event, entry) {
    const drag = gesture.current;
    const delta = Math.round((event.clientX - drag.x) / drag.step);
    return Math.min(3650, Math.max(1, entry.days + delta));
  }

  function clearDrag() {
    gesture.current = null;
    setTarget(null);
  }

  return <div className="schedule-timeline" ref={track} style={{ "--chart-width": 210 + dates.length * 90 + "px" }}>
    <div className="gantt-row gantt-header">
      <span>订单编号</span>
      <div className="gantt-days">
        {dates.map((date) => <time key={date} dateTime={date} data-active={target?.date === date} data-schedule-date={date}>
          {date.slice(5).replace('-', '/')}
        </time>)}
      </div>

    </div>
    {(sorted.length ? sorted : [null]).map((entry) => {
      const name = entry && code(entry.batch_id);
      const editable = entry && !entry.locked && Boolean(onMove);
      // 日视图按占用的自然日绘制，午夜结束的任务不占下一天。
      const active = entry && target?.id === entry.batch_id;
      const date = active && !target.resize ? target.date : entry?.date;
      const days = active && target.resize ? target.days : entry?.days;
      const offset = entry ? (Date.parse(date + 'T00:00:00+08:00') - origin) / day : 0;
      const first = Math.max(0, offset);
      const last = Math.min(dates.length, offset + days);
      return <div key={entry?.key ?? entry?.batch_id ?? 'empty'} className="gantt-row"
        data-insert={editable && target?.beforeId === entry.batch_id && !active}
        data-draft-id={editable ? entry.batch_id : undefined} data-order-date={entry?.date}>
        <div className="gantt-order"><span>{name}</span>
          {editable ? <div className="schedule-day-order-actions">
            <Button htmlType="button" type="text" size="mini" icon={<IconClose />}
              aria-label={'移除 ' + name} onClick={() => onRemove(entry.batch_id)} />
          </div> : entry?.locked && <span>已锁定</span>}
        </div>
        <div className="gantt-track">
          <div className="gantt-days">
            {dates.map((date) => <div key={date} data-schedule-date={date}
              aria-hidden="true" />)}
          </div>
          {entry && last > first && <div className="gantt-bar" data-locked={entry.locked} data-warning={entry.over}
            style={{ left: first * scale + '%', width: (last - first) * scale + '%' }}>
            {editable ? <><button type="button" className="gantt-handle" aria-label={'拖动 ' + name}
              title="拖到目标日期或同日订单"
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                gesture.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY };
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                if (gesture.current?.pointer !== event.pointerId) return;
                const destination = findTarget(event);
                setTarget(destination && { ...destination, id: entry.batch_id });
              }}
              onPointerUp={(event) => {
                const drag = gesture.current;
                if (drag?.pointer !== event.pointerId) return;
                const destination = findTarget(event);
                if (destination && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) >= 4) {
                  onMove(entry.batch_id, destination.date, destination.beforeId);
                }
                clearDrag();
              }}
              onLostPointerCapture={clearDrag}>
              <IconDragDotVertical aria-hidden="true" />
              {active && !target.resize ? date.slice(5).replace('-', '/') : days + ' 天'}
            </button>
            <button type="button" className="gantt-resize" aria-label={'调整工期 ' + name}
              title="拖动调整天数"
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                const width = event.currentTarget.closest('.gantt-track').getBoundingClientRect().width;
                gesture.current = { pointer: event.pointerId, x: event.clientX, step: width / dates.length };
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                const drag = gesture.current;
                if (drag?.pointer !== event.pointerId) return;
                const duration = resizedDays(event, entry);
                setTarget({ id: entry.batch_id, resize: true, days: duration });
              }}
              onPointerUp={(event) => {
                const drag = gesture.current;
                if (drag?.pointer !== event.pointerId) return;
                onChangeDays(entry.batch_id, resizedDays(event, entry));
                clearDrag();
              }}
              onLostPointerCapture={clearDrag} />
            </>
              : <span className="gantt-locked-hit" title={name + ' · 已锁定'}>{days} 天</span>}
          </div>}
        </div>
      </div>;
    })}
  </div>;
}
