import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { RoutingDemo } from '../routing-demo.jsx';
import { defaultRoutingDevices, RoutingTask } from '../routing-task.jsx';
import { buildRoutingPlan, withSeparationSteps } from '../routing-plan.js';
import { buildRoutingFlow, layoutRoutingFlow, separationOutputs } from '../routing-flow.js';
import { RoutingCanvas } from '../routing-canvas.jsx';
import { api, json, useRecords } from '../api.js';
import { stockSize } from '../dimensions.js';
import { ActionButton, DataTable, Messages, SectionHeader } from '../ui.jsx';

function FlowNode({ node, width, height, onOpen }) {
  const { operation, target, stepIndex, previewIndex, groupIndex, cutCount, x, y } = node;
  const output = node.separationOutput;
  const handling = Boolean(output) || operation === '人工翻转';
  const quantity = output ? ` · ${output.quantity} ${output.unit}` : cutCount ? ` · ${cutCount} 刀` : '';
  return <li className="routing-flow-node" style={{ left: x, top: y, width, height }}>
    {stepIndex === undefined ? <span className="routing-flow-piece">{operation}</span>
      : <button type="button" aria-haspopup="dialog" data-handling={handling} title={target}
        onClick={() => onOpen(stepIndex, previewIndex, groupIndex)}>
        <strong>{operation}{quantity}</strong><span>{target}</span>
      </button>}
  </li>;
}

function RoutingFlow({ nodes, onOpen, onToggleFullscreen, expanded }) {
  const graph = useMemo(() => layoutRoutingFlow(nodes), [nodes]);
  const { cards, links, width, height, cardWidth, cardHeight } = graph;
  const arrow = useId();
  return <section className="routing-flow" aria-label="加工流程图">
    <div className="routing-flow-header">
      <h2>加工流程图</h2>
      <ActionButton type="button" className="button secondary" aria-pressed={expanded} onClick={onToggleFullscreen}>
        {expanded ? '退出全屏' : '双图全屏'}
      </ActionButton>
    </div>
    <RoutingCanvas graph={graph} expanded={expanded}>
      <div className="routing-flow-map" style={{ width, height }}>
        <svg className="routing-flow-links" width={width} height={height} aria-hidden="true">
          <defs><marker id={arrow} markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
            <path d="M 0 0 L 7 3.5 L 0 7 Z" fill="currentColor" />
          </marker></defs>
          {links.map(({ id, x1, y1, x2, y2 }) => (
            <path key={id} d={`M ${x1} ${y1} C ${x1 + 24} ${y1}, ${x2 - 24} ${y2}, ${x2} ${y2}`}
              fill="none" stroke="currentColor" markerEnd={`url(#${arrow})`} />
          ))}
        </svg>
        <ol>{cards.map((node) => <FlowNode key={node.id} node={node} width={cardWidth} height={cardHeight} onOpen={onOpen} />)}</ol>
      </div>
    </RoutingCanvas>
  </section>;
}

export function Routing({ active }) {
  const taskDialog = useRef(null);
  const visuals = useRef(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [overlay, setOverlay] = useState(false);
  const expanded = fullscreen || overlay;
  const taskDialogTitle = useId();
  const [jobs, jobsError, refreshJobs, jobsLoaded] = useRecords('/nesting/jobs', active);
  const [saved, savedError, refreshSaved] = useRecords('/routing/plans', active);
  const [jobId, setJobId] = useState('');
  const [foamIndex, setFoamIndex] = useState('');
  const [plan, setPlan] = useState(null);
  const flowNodes = useMemo(() => plan ? buildRoutingFlow(plan.foam, plan.steps) : [], [plan]);
  const outputs = useMemo(() => separationOutputs(flowNodes), [flowNodes]);
  const [savedId, setSavedId] = useState('');
  const [stepIndex, setStepIndex] = useState(null);
  const [taskPreview, setTaskPreview] = useState(0);
  const [taskGroup, setTaskGroup] = useState(0);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [message, setMessage] = useState('');
  const [job, jobError, retryJob] = useRecords('/nesting/jobs/' + jobId, active && Boolean(jobId));

  const completed = jobs.filter(({ status }) => status === 'done');
  const result = job.id === Number(jobId) ? job.result : null;
  const foams = result?.flatMap(({ foams }) => foams.filter(({ sections }) => (
    sections.some(({ layers }) => layers.some(({ parts }) => parts.length))
  ))) ?? [];
  const foam = foamIndex === '' ? null : foams[Number(foamIndex)];

  useEffect(() => {
    function syncFullscreen() {
      setFullscreen(Boolean(visuals.current && document.fullscreenElement === visuals.current));
    }
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => document.removeEventListener('fullscreenchange', syncFullscreen);
  }, []);

  useEffect(() => {
    if (!overlay) return;
    function closeOnEscape(event) {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) setOverlay(false);
    }
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [overlay]);

  async function toggleVisuals() {
    if (overlay) {
      setOverlay(false);
    } else if (fullscreen) {
      await document.exitFullscreen();
    } else {
      try {
        await visuals.current.requestFullscreen();
      } catch {
        setOverlay(true);
      }
    }
  }

  function showTask(index, previewIndex = 0, groupIndex = 0) {
    setStepIndex(index);
    setTaskPreview(previewIndex);
    setTaskGroup(groupIndex);
    taskDialog.current.showModal();
  }

  function taskButton(index, operation) {
    return <button type="button" className="routing-step" aria-haspopup="dialog"
      aria-label={`查看${operation}的设备任务`} onClick={() => showTask(index)}>查看任务</button>;
  }

  function resetPlan() {
    setPlan(null);
    setSavedId('');
    setStepIndex(null);
    setOverlay(false);
    setMessage('');
    setActionError('');
  }

  async function savePlan() {
    if (!plan) return;
    setBusy(true);
    setActionError('');
    setMessage('');
    try {
      const { job_id, foam_index, steps, devices } = plan;
      const revision = await api('/routing/plans', json('POST', { job_id, foam_index, steps, devices }));
      setSavedId(String(revision.id));
      setMessage(`工序 #${revision.id} 已保存`);
      refreshSaved();
    } catch (issue) {
      setActionError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  async function loadPlan(id) {
    if (!id) return;
    setBusy(true);
    setActionError('');
    setMessage('');
    try {
      const revision = await api('/routing/plans/' + id);
      setJobId(String(revision.job_id));
      setFoamIndex(String(revision.foam_index));
      const steps = withSeparationSteps(revision.steps);
      setPlan({
        job_id: revision.job_id, foam_index: revision.foam_index, foam: revision.foam, steps, devices: revision.devices,
      });
      setSavedId(id);
      setStepIndex(null);
      if (steps.length === revision.steps.length) setMessage(`已打开工序 #${id}`);
    } catch (issue) {
      setActionError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="report-section">
    <SectionHeader title="加工工序" />
    <form className="grid-form" onSubmit={(event) => {
      event.preventDefault();
      if (foam && !plan) setPlan({
        job_id: Number(jobId), foam_index: Number(foamIndex), foam, steps: buildRoutingPlan(foam, false),
        devices: defaultRoutingDevices,
      });
    }}>
      <label>排料结果<select value={jobId} disabled={busy || !completed.length} onChange={(event) => {
        setJobId(event.target.value);
        setFoamIndex('');
        resetPlan();
      }}>
        <option value="">请选择已完成的排料任务</option>
        {completed.map(({ id, mode, batch_id }) => <option key={id} value={id}>#{id} · {mode} · 订单批次 #{batch_id}</option>)}
      </select></label>
      <label>排料泡体<select value={foamIndex} disabled={busy || !foams.length} onChange={(event) => {
        setFoamIndex(event.target.value);
        resetPlan();
      }}>
        <option value="">请选择泡体</option>
        {foams.map((item, index) => <option key={index} value={index}>
          {item.material} · {item.code} · 第 {item.copy} 块 · {stockSize(item)} mm
        </option>)}
      </select></label>
      <label>已保存工序<select value={savedId} disabled={busy || !(saved.length || savedId)} onChange={(event) => loadPlan(event.target.value)}>
        <option value="">请选择已保存工序</option>
        {savedId && !saved.some(({ id }) => String(id) === savedId) && <option value={savedId}>#{savedId}</option>}
        {saved.map(({ id, stock_code, material, job_id }) => <option key={id} value={id}>#{id} · {stock_code} · {material} · 排料 #{job_id}</option>)}
      </select></label>
      <div className="actions">
        <ActionButton className="button" disabled={busy || !foam || Boolean(plan)}>生成加工工序</ActionButton>
        {plan && <ActionButton type="button" className="button secondary" onClick={savePlan} disabled={busy}>保存工序</ActionButton>}
      </div>
    </form>
    {jobsError && <Messages error={'读取排料任务失败：' + jobsError} />}
    {jobsError && <ActionButton type="button" className="button secondary" onClick={refreshJobs}>重新读取排料任务</ActionButton>}
    {!jobsError && !jobsLoaded && <Messages message="正在读取排料任务…" />}
    {jobsLoaded && !jobsError && !completed.length && <Messages message="暂无已完成的排料任务。" />}
    {jobId && jobError && <>
      <Messages error={'读取排料结果失败：' + jobError} />
      <ActionButton type="button" className="button secondary" onClick={retryJob}>重新读取排料结果</ActionButton>
    </>}
    {jobId && !jobError && !result && <Messages message="正在读取排料结果…" />}
    {result && !foams.length && <Messages message="所选结果没有排入零件的泡体。" />}
    <Messages error={actionError || savedError} message={message} />
    {plan && <>
      <div ref={visuals} className="routing-visuals-shell" data-expanded={expanded} data-overlay={overlay}>
        <div className="routing-visuals">
          <RoutingFlow nodes={flowNodes} onOpen={showTask} onToggleFullscreen={toggleVisuals} expanded={expanded} />
          <RoutingDemo key={`${plan.job_id}:${plan.foam_index}:${savedId}:${plan.steps.length}`} active={active} foam={plan.foam} plan={plan.steps}
            selectedStep={stepIndex} />
        </div>
        <dialog ref={taskDialog} className="foam-dialog routing-task-dialog" aria-labelledby={taskDialogTitle}
          onClose={() => setStepIndex(null)}>
          <div className="foam-toolbar">
            <h3 id={taskDialogTitle}>设备任务</h3>
            <button type="button" onClick={() => taskDialog.current.close()}>关闭</button>
          </div>
          {stepIndex !== null && <RoutingTask key={`${stepIndex}:${taskPreview}:${taskGroup}`} route={plan} stepIndex={stepIndex}
            devices={plan.devices} initialPreview={taskPreview} initialGroup={taskGroup} />}
        </dialog>
      </div>
      <DataTable headers={['工序', '对象', '加工方式', '交接输出', '设备任务']} rows={[
        ['选料', '原泡', '—', <>{plan.foam.code} · {plan.foam.material}<br />{stockSize(plan.foam)} mm</>, taskButton(-1, '选料')],
        ...plan.steps.map(({ operation, target, instructions, lines, output }, index) => [
          operation, target, <>
            {instructions}
            {lines && <details className="routing-cut-lines"><summary>{lines.length} 刀 · 查看位置</summary>
              <ol>{lines.map((line, index) => <li key={index}>{line}</li>)}</ol>
            </details>}
          </>, outputs.get(index) ?? output, taskButton(index, operation),
        ]),
      ]} />
    </>}
  </section>;
}
