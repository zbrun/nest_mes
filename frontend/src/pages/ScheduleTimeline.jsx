import { useRef, useState } from 'react';
import { Button } from '@arco-design/web-react';
import { IconArrowDown, IconArrowUp, IconClose, IconDragDotVertical } from '@arco-design/web-react/icon';

const minute = 60000;
const time = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function ScheduleTimeline({ entries, start, shiftMinutes, draftOffset = 0, code, onMove, onChangeMinutes, onRemove }) {
  const gesture = useRef(null);
  const track = useRef(null);
  const [target, setTarget] = useState(null);
  const base = start != null ? new Date(start).getTime() : NaN;
  let offset = draftOffset;
  let draftCount = 0;
  const spans = entries.map((entry) => {
    if (entry.locked) return {
      entry, first: (Date.parse(entry.start) - base) / minute, last: (Date.parse(entry.finish) - base) / minute,
    };
    const first = offset;
    offset += entry.minutes;
    return { entry, first, last: offset, draftIndex: draftCount++ };
  }).sort((a, b) => a.first - b.first);
  const duration = Math.max(1, shiftMinutes, ...spans.map(({ last }) => last));
  const endOfShift = shiftMinutes / duration * 100;
  const label = (number) => Number.isFinite(base) ? time.format(base + number * minute) : number + ' 分';

  function movePointer(event) {
    if (gesture.current?.pointer !== event.pointerId) return;
    // 捕获指针后用坐标查找实际经过的行，鼠标和触屏遵循同一套顺序。
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-timeline-index]');
    const next = row && track.current.contains(row) ? Number(row.dataset.timelineIndex) : null;
    gesture.current.target = next;
    setTarget(next);
  }

  if (!entries.length) return null;
  return <div className="schedule-timeline" ref={track}>
    <div className="schedule-timeline-head">
      <span>加工顺序</span>
      <div className="schedule-ruler">{[0, 0.25, 0.5, 0.75, 1].map((fraction) =>
        <span key={fraction}>{label(Math.round(duration * fraction))}</span>)}</div>
      <span>预计时段</span>
    </div>
    {spans.map(({ entry, first, last, draftIndex }, index) => {
      const deadline = entry.due ? new Date(entry.due).getTime() : NaN;
      const late = Number.isFinite(base) && Number.isFinite(deadline) && base + last * minute > deadline;
      const over = !entry.locked && last > shiftMinutes;
      const name = code(entry.batch_id);
      const editable = !entry.locked && Boolean(onMove);
      return <div key={entry.key ?? entry.batch_id} className="schedule-timeline-row" data-timeline-index={draftIndex}
        data-drop-target={editable && target === draftIndex}>
        <div className="schedule-timeline-label"><span>{index + 1}</span><strong>{name}</strong></div>
        <div className="schedule-track" style={{ '--shift-end': endOfShift + '%' }}>
          <div className="schedule-segment" data-warning={!entry.locked && (late || over)} data-locked={Boolean(entry.locked)}
            style={{ left: 100 * first / duration + '%', width: 100 * (last - first) / duration + '%' }}
            title={[name, entry.minutes + ' 分钟', over && '超出班次', late && '超过交期'].filter(Boolean).join(' · ')}
            onPointerDown={editable && draftCount > 1 ? (event) => {
              if (event.button !== 0) return;
              gesture.current = { pointer: event.pointerId, from: draftIndex, target: draftIndex };
              event.currentTarget.setPointerCapture(event.pointerId);
            } : undefined}
            onPointerMove={editable ? movePointer : undefined}
            onPointerUp={editable ? (event) => {
              const drag = gesture.current;
              if (drag?.pointer === event.pointerId && drag.target != null && drag.from !== drag.target) {
                onMove(drag.from, drag.target);
              }
            } : undefined}
            onLostPointerCapture={() => { gesture.current = null; setTarget(null); }}>
            {editable && <IconDragDotVertical aria-hidden="true" />}
            <span>{entry.minutes} 分</span>
          </div>
        </div>
        <div className="schedule-timeline-meta">
          <span>{label(first)} – {label(last)}</span>
          {entry.locked && <span className="schedule-locked-label">已锁定</span>}
          {editable && <div className="schedule-move-buttons">
            {onChangeMinutes && <input type="number" min="1" max="1440" step="1" required
              aria-label={'工时分钟 ' + name} value={entry.minutes || ''}
              onChange={(event) => onChangeMinutes(draftIndex, Number(event.target.value))} />}
            <Button htmlType="button" type="text" size="mini" icon={<IconArrowUp />} aria-label={'上移 ' + name}
              disabled={!draftIndex} onClick={() => onMove(draftIndex, draftIndex - 1)} />
            <Button htmlType="button" type="text" size="mini" icon={<IconArrowDown />} aria-label={'下移 ' + name}
              disabled={draftIndex === draftCount - 1} onClick={() => onMove(draftIndex, draftIndex + 1)} />
            {onRemove && <Button htmlType="button" type="text" size="mini" icon={<IconClose />}
              aria-label={'移除 ' + name} onClick={() => onRemove(draftIndex)} />}
          </div>}
        </div>
      </div>;
    })}
  </div>;
}
