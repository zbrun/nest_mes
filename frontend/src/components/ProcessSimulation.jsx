import { memo, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Button, Tag } from '@arco-design/web-react';
import { IconCheckCircleFill, IconPause, IconPlayArrowFill, IconRefresh, IconSkipNext, IconSkipPrevious, IconSwap } from '@arco-design/web-react/icon';
import { Messages } from '../ui.jsx';
import { FoamInspector } from './FoamInspector.jsx';
import { buildFoamTimeline, foamAt, seekCut } from './foam-simulation.js';
import { TaskTopology } from './TaskTopology.jsx';
import { playback, ready, simulationIssue, stepDuration, transportTrial, trialEndpoints } from './route-simulation.js';
import './process-simulation.css';

const labels = { ready: '待模拟', playing: '模拟中', paused: '已暂停', done: '模拟完成' };

const TaskQueue = memo(function TaskQueue({ tasks, index, status, selected, selectStation, dispatch, onOpen }) {
  const activeRow = useRef(null);
  const finished = status === 'done';
  useEffect(() => {
    const row = activeRow.current;
    if (!row || selected) return;
    const list = row.parentElement;
    const top = row.offsetTop - list.scrollTop;
    if (top < 0 || top + row.offsetHeight > list.clientHeight) list.scrollTop = row.offsetTop - list.clientHeight / 3;
  }, [index, selected]);
  return <section className="shop-panel sim-queue" aria-label="工序任务">
    <div className="sim-queue-head">
      <strong>{selected || '工序任务'}</strong>
      {selected ? <Button size="mini" onClick={() => selectStation('')}>全部工位</Button>
        : <span>已完成 {finished ? tasks.length : index} / {tasks.length}</span>}
    </div>
    <ol>
      {tasks.map((task, i) => {
        if (selected && task.station_code !== selected) return null;
        const done = finished || i < index;
        const current = !done && i === index;
        return <li key={task.sequence} ref={current ? activeRow : null} data-current={current} data-done={done}>
          <button type="button" className="sim-step" aria-current={current ? 'step' : undefined}
            title={task.instructions} onClick={() => { selectStation(''); dispatch({ type: 'seek', index: i }); }}>
            <span className="sim-number">{done ? <IconCheckCircleFill aria-label="已完成" /> : task.sequence}</span>
            <span className="sim-step-text">
              <strong>{task.action}</strong>
              <span>{task.station_code}{task.destination ? ' → ' + task.destination : ' · ' + task.station_name}</span>
              <small>{task.target} · {task.instructions}</small>
            </span>
          </button>
          {task.preview_index != null && onOpen && <Button size="mini" type="text" onClick={() => {
            dispatch({ type: 'pause' });
            onOpen(task.step_index, task.preview_index, task.group_index);
          }}>刀位</Button>}
        </li>;
      })}
      {selected && !tasks.some(t => t.station_code === selected) && <li className="sim-unused">该工位未参与本次工序</li>}
    </ol>
  </section>;
});

function Player({ line, tasks, active, trial, onOpen, plan }) {
  const timeline = useMemo(() => plan && buildFoamTimeline(plan, tasks), [plan, tasks]);
  const [expanded, setExpanded] = useState(false);
  const [{ status, index, elapsed }, dispatch] = useReducer((s, e) => playback(s, e, tasks), ready);
  const [speed, setSpeed] = useState(1);
  const [selected, setSelected] = useState('');
  const playing = status === 'playing';
  const finished = status === 'done';
  const current = tasks[index];
  const fraction = elapsed / stepDuration(current);
  const picture = timeline && foamAt(timeline, index, fraction);
  const workpiece = useMemo(() => picture?.scrapCount
    ? { ...picture, parts: picture.parts.filter(p => p.kind !== 'scrap') }
    : picture, [picture]);
  const toggle = useCallback(() => setExpanded(old => !old), []);
  const jump = useCallback(count => {
    setSelected('');
    dispatch({ type: 'seek', ...seekCut(timeline, count) });
  }, [timeline]);
  const choose = useCallback(code => {
    dispatch({ type: 'pause' });
    setSelected(previous => code === previous ? '' : code);
  }, []);

  useEffect(() => {
    if (!active || !playing) return;
    let frame;
    let last = performance.now();
    function advance(now) {
      if (now - last >= 1000 / 30) {
        dispatch({ type: 'tick', ms: (now - last) * speed });
        last = now;
      }
      frame = requestAnimationFrame(advance);
    }
    function pauseWhenHidden() {
      if (document.hidden) dispatch({ type: 'pause' });
    }
    document.addEventListener('visibilitychange', pauseWhenHidden);
    frame = requestAnimationFrame(advance);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', pauseWhenHidden);
    };
  }, [active, playing, speed]);

  useEffect(() => {
    if (!active) dispatch({ type: 'pause' });
  }, [active]);

  function command(type, index) {
    setSelected('');
    dispatch({ type, index });
  }

  return <div className="routing-line-view sim-view" data-status={status} data-model={!!timeline} data-expanded={expanded}
    style={{ '--step-progress': fraction, '--sim-speed': speed }}>
    <div className="sim-stage">
      <TaskTopology line={line} tasks={tasks} selected={selected} onSelect={choose} active={active}
        current={current} picture={workpiece}
        running={playing} finished={finished} trial={trial} />
      <div className="sim-player">
        <div className="sim-readout" role="status">
          <Tag color={finished ? 'green' : playing ? 'blue' : 'gray'}>{labels[status]}</Tag>
          <strong>{index + 1} / {tasks.length}　{current.action}</strong>
          <span>{current.station_code}{current.destination ? ' → ' + current.destination : ' · ' + current.station_name}</span>
          <span className="sim-target">{current.target}</span>
        </div>
        <div className="sim-progress" role="progressbar" aria-label="模拟进度"
          aria-valuenow={Math.round((index + fraction) * 100 / tasks.length)}>
          <i style={{ transform: 'scaleX(' + (index + fraction) / tasks.length + ')' }} />
        </div>
        <div className="sim-controls">
          <Button type="primary" icon={playing ? <IconPause /> : <IconPlayArrowFill />}
            onClick={() => command(playing ? 'pause' : 'play')}>
            {{ ready: '开始模拟', playing: '暂停', paused: '继续模拟', done: '重新模拟' }[status]}
          </Button>
          <Button icon={<IconSkipPrevious />} title="上一步" aria-label="上一步" disabled={!index && !finished}
            onClick={() => command('seek', finished ? index : index - 1)} />
          <Button icon={<IconSkipNext />} title="下一步" aria-label="下一步" disabled={finished}
            onClick={() => command('seek', index + 1)} />
          <Button icon={<IconRefresh />} onClick={() => command('reset')} disabled={status === 'ready'}>重置</Button>
          <label>倍速<select value={speed} onChange={event => setSpeed(Number(event.target.value))}>
            {[0.5, 1, 2, 4].map(rate => <option key={rate} value={rate}>{rate}×</option>)}
          </select></label>
        </div>
      </div>
    </div>
    {picture && <FoamInspector picture={picture} workpiece={workpiece} material={plan.foam.material}
      expanded={expanded} toggle={toggle} jump={jump} />}
    <TaskQueue tasks={tasks} index={index} status={status} selected={selected}
      selectStation={choose} dispatch={dispatch} onOpen={onOpen} />
  </div>;
}

export function ProcessSimulation({ line, report, plan, active, onOpen, trial = false }) {
  const [selected, setSelected] = useState('');
  const tasks = report?.tasks ?? [];
  const issue = report?.issues?.length ? report.issues.join('；') : line && simulationIssue(line.stations, tasks);
  if (!issue && tasks.length && line) {
    return <Player line={line} plan={plan} tasks={tasks} active={active} trial={trial} onOpen={onOpen} />;
  }
  return <>
    <Messages error={issue} />
    {line?.stations.length > 0 && <div className="routing-line-view">
      <TaskTopology line={line} tasks={[]} selected={selected} onSelect={setSelected} active={active} trial={trial} />
    </div>}
  </>;
}

export function TransportTrial({ line, close }) {
  const dialog = useRef(null);
  const [[start, end], setPair] = useState(() => trialEndpoints(line.stations));
  const report = useMemo(() => transportTrial(line.stations, start, end), [line, start, end]);
  useEffect(() => { dialog.current.showModal(); }, []);
  function endpoint(label, value, change) {
    return <label>{label}<select value={value} onChange={e => change(e.target.value)}>
      {line.stations.map(s => <option key={s.code} value={s.code} disabled={!s.enabled}>{s.code} · {s.name}</option>)}
    </select></label>;
  }
  return <dialog className="transport-trial" ref={dialog} aria-label="模拟输送" onClose={close}>
    <div className="sim-trial-head">
      <strong>模拟输送</strong>
      {endpoint('起点', start, code => setPair([code, end]))}
      <Button icon={<IconSwap />} title="交换起终点" aria-label="交换起终点" onClick={() => setPair([end, start])} />
      {endpoint('终点', end, code => setPair([start, code]))}
      <span>仅验证输送方向，不下发设备</span>
      <Button onClick={() => dialog.current.close()}>关闭</Button>
    </div>
    <ProcessSimulation key={JSON.stringify([start, end])} line={line} report={report} active trial />
  </dialog>;
}
