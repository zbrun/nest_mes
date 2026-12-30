import { Tabs, Tag } from '@arco-design/web-react';
import { useViewState } from '../view-state.js';
import './shop-floor.css';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { RoutingDemo } from '../routing-demo.jsx';
import { RoutingTask } from '../routing-task.jsx';
import { ProcessSimulation } from '../components/ProcessSimulation.jsx';
import { exampleLine, examplePlan, exampleReport } from '../components/simulation-example.js';
import { buildRoutingPlan, withSeparationSteps } from '../routing-plan.js';
import { buildRoutingFlow, layoutRoutingFlow, separationOutputs } from '../routing-flow.js';
import { RoutingCanvas } from '../routing-canvas.jsx';
import { api, json, useProductionLines, useRecords } from '../api.js';
import { stockSize } from '../dimensions.js';
import { ActionButton, DataTable, Messages, SectionHeader } from '../ui.jsx';
import { BatchMesBanner } from '../components/BatchMesBanner.jsx';

function useLineCheck(plan, line, active) {
  const [report, setReport] = useState(null);
  const payload = useMemo(() => !plan || !line || !active ? null : ({
    job_id: plan.job_id, foam_index: plan.foam_index, steps: plan.steps,
    line_id: line.id, line_revision: line.revision,
  }), [plan, line, active]);
  useEffect(() => {
    if (!payload) return;
    const controller = new AbortController();
    const { signal } = controller;
    api('/routing/check', { ...json('POST', payload), signal })
      .then(result => { if (!signal.aborted) setReport({ payload, result }); })
      .catch(error => { if (!signal.aborted) setReport({ payload, result: { issues: [error.message], tasks: [] } }); });
    return () => controller.abort();
  }, [payload]);
  const result = payload && report?.payload === payload ? report.result : null;
  return { payload, result, passed: Boolean(result?.tasks.length && !result.issues.length) };
}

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

export function Routing({ active, go, handoff }) {
  const [tab, setTab] = useViewState('routingTab', 'line', ['logic', 'line']);
  const [example, setExample] = useState(null);
  const [focusSimulation, setFocusSimulation] = useState(false);
  const lineView = tab === 'line';
  const taskDialog = useRef(null);
  const visuals = useRef(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [overlay, setOverlay] = useState(false);
  const expanded = fullscreen || overlay;
  const taskDialogTitle = useId();
  const [jobs, jobsError, refreshJobs, jobsLoaded] = useRecords('/nesting/jobs', active);
  const [orders, orderError, refreshOrders] = useRecords('/orders', active);
  const [saved, savedError, refreshSaved] = useRecords('/routing/plans', active);
  const [lines, lineError, refreshLines] = useProductionLines(active && lineView);
  const [lineId, setLineId] = useState('');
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

  const completed = jobs.filter((item) => item.status === 'done' && item.checked_at);
  useEffect(() => {
    if (handoff?.page !== 'routing') return;
    if (handoff.lineView) setTab('line');
    setExample(false);
    setFocusSimulation(Boolean(handoff.lineId));
    if (handoff.lineId) {
      resetPlan();
      setLineId(String(handoff.lineId));
      if (!completed.some(item => item.id === Number(jobId)) && completed.length) {
        setJobId(String(completed[0].id));
        setFoamIndex('0');
      }
    } else if (handoff.planId) {
      loadPlan(String(handoff.planId));
    } else if (handoff.jobId) {
      setJobId(String(handoff.jobId));
      setFoamIndex(String(handoff.foamIndex ?? 0));
      resetPlan();
    } else if (handoff.batchId) {
      const match = completed.find((item) => item.batch_id === Number(handoff.batchId));
      if (match) {
        setJobId(String(match.id));
        setFoamIndex('0');
        resetPlan();
      }
    }
  }, [handoff, jobs.length]);
  useEffect(() => {
    if (active && !jobId && completed.length) {
      setJobId(String(completed[0].id));
      setFoamIndex('0');
    }
  }, [active, jobId, jobs]);

  const result = job.id === Number(jobId) ? job.result : null;
  const foams = result?.flatMap(({ foams }) => foams.filter(({ sections }) => (
    sections.some(({ layers }) => layers.some(({ parts }) => parts.length))
  ))) ?? [];
  const foam = foamIndex === '' ? null : foams[Number(foamIndex)];
  const order = orders.find((item) => item.batch_id === job.batch_id);
  const progress = order?.foams.filter((item) => item.jobId === Number(jobId)) ?? [];
  const current = progress.find((item) => item.foamIndex === Number(foamIndex));
  // 同一份已核对排料的各个泡体可以分别生成工序版本。
  const routes = job.checked_at && job.id === Number(jobId)
    ? saved.filter((item) => item.job_id === job.id)
    : [];
  const historical = Boolean(savedId && job.id === Number(jobId) && !job.checked_at);
  const selectedLine = lineId || String(order?.schedule?.lineId ?? lines[0]?.id ?? '');
  const line = lines.find(item => String(item.id) === selectedLine);
  const sample = example ?? (jobsLoaded && !jobsError && !completed.length && !jobId && !plan);
  const { payload, result: checkedPlan, passed } = useLineCheck(plan, line, active && lineView && !sample && !!job.checked_at && !historical);
  const report = historical ? plan?.static_plan : checkedPlan;
  const changed = !!(passed && plan?.static_plan && plan.static_plan.signature !== checkedPlan.signature);
  const wrongSchedule = lineView && order?.schedule && line && order.schedule.lineId !== line.id;
  const nextFoam = progress.find((item) => !item.planId && item.foamIndex !== Number(foamIndex));
  // 切换泡体仅在本地生成预览，点击保存后才能下发。
  useEffect(() => {
    if (!active || !foam || plan || !job.checked_at) return;
    setPlan({ job_id: job.id, foam_index: Number(foamIndex), foam,
      steps: buildRoutingPlan(foam, false) });
  }, [active, foam, plan, job, foamIndex]);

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
      aria-label={`查看${operation}的工序详情`} onClick={() => showTask(index)}>查看详情</button>;
  }

  function resetPlan(keepLine = false) {
    setPlan(null);
    if (!keepLine) setLineId('');
    setSavedId('');
    setStepIndex(null);
    setOverlay(false);
    setMessage('');
    setActionError('');
  }

  async function generatePlan() {
    if (!passed || !payload) return;
    setBusy(true);
    setActionError('');
    setMessage('');
    try {
      const revision = await api('/routing/plans', json('POST', { ...payload, check_signature: checkedPlan.signature }));
      setPlan(revision);
      setLineId(String(revision.line_id));
      setSavedId(String(revision.id));
      setMessage(`工序 #${revision.id} 已生成`);
      refreshSaved();
      refreshOrders();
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
      setPlan({ ...revision, steps });
      setLineId(revision.line_id ? String(revision.line_id) : '');
      setSavedId(id);
      setStepIndex(null);
    } catch (issue) {
      setActionError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  const filters = <>
    <BatchMesBanner batchId={job?.batch_id} go={go} />
    <div className="shop-panel">
      <div className="shop-toolbar">
        <label>已核对排料<select value={jobId} disabled={busy || !completed.length} onChange={(event) => {
          setJobId(event.target.value);
          setFoamIndex('0');
          resetPlan();
        }}>
          {historical && <option value={jobId} disabled>历史排料 #{jobId} · 只读</option>}
          {!completed.length && !historical && <option value="">暂无已核对排料</option>}
          {completed.map((item) => <option key={item.id} value={item.id}>
            {orders.find((row) => row.batch_id === item.batch_id)?.order_code} · 排料 #{item.id}
          </option>)}
        </select></label>
        {lineView && <label>拓扑产线<select value={selectedLine} disabled={busy || historical || !lines.length}
          onChange={event => {
            setLineId(event.target.value);
            setSavedId('');
            setPlan(old => old && { ...old, static_plan: null });
            setActionError('');
            setMessage('');
          }}>
          {!line && <option value={selectedLine}>{lines.length ? '请选择产线' : '暂无拓扑产线'}</option>}
          {lines.map(l => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}
        </select></label>}
        <label>工序版本<select value={savedId} disabled={busy || (!routes.length && !savedId)} onChange={(event) => {
          if (event.target.value) loadPlan(event.target.value);
          else resetPlan();
        }}>
          <option value="" disabled={historical}>当前预览</option>
          {routes.map((item) => <option key={item.id} value={item.id}>
            工序 #{item.id} · 第 {item.foam_index + 1} 块 · {item.line_code || item.stock_code}
          </option>)}
          {job.checked_at && savedId && !routes.some((item) => String(item.id) === savedId) &&
            <option value={savedId}>工序 #{savedId}</option>}
        </select></label>
        <div className="shop-actions">
          {nextFoam && !historical && <ActionButton type="button" className="secondary" disabled={busy} onClick={() => {
            setFoamIndex(String(nextFoam.foamIndex)); resetPlan(true);
          }}>下一块待编排</ActionButton>}
          {lineView && !historical && (order?.excess_quantity > 0
            ? <ActionButton type="button" onClick={() => go('orders')}>处理超排 · {order.excess_quantity} 件</ActionButton>
            : <>
              {!current?.runId && (!savedId || !plan?.static_plan || changed) && <ActionButton type="button" disabled={busy || !passed || !current || !!wrongSchedule}
                onClick={generatePlan}>生成工序</ActionButton>}
              {(current?.runId || (savedId ? plan?.static_plan && !changed : current?.planId)) &&
                <ActionButton type="button" disabled={busy} onClick={() => go('production', {
                  ...current, batchId: job.batch_id, planId: Number(savedId) || current?.planId,
                })}>生产执行</ActionButton>}
            </>)}
        </div>
      </div>
      {foams.length > 0 && <div className="foam-strip" aria-label="排料泡体">
        {foams.map((item, index) => {
          const state = progress.find((row) => row.foamIndex === index);
          return <button type="button" key={index} disabled={busy || historical} aria-pressed={index === Number(foamIndex)}
            onClick={() => { setFoamIndex(String(index)); resetPlan(true); }}>
            <span>第 {index + 1} 块 · {item.material}</span>
            <Tag color={state?.runId ? 'green' : state?.planId ? 'blue' : 'gray'}>
              {state?.runId ? '已下发' : state?.planId ? '已生成' : '待编排'}
            </Tag>
            <small>{item.code} · {stockSize(item)} mm</small>
          </button>;
        })}
      </div>}
    </div>
    <Messages error={orderError || (lineView && lineError)} />
    {jobsError && <Messages error={'读取排料任务失败：' + jobsError} />}
    {jobsError && <ActionButton type="button" className="button secondary" onClick={refreshJobs}>重试</ActionButton>}
    {!jobsError && !jobsLoaded && <p className="production-empty" role="status">正在读取排料任务…</p>}
    {jobId && jobError && <>
      <Messages error={'读取排料结果失败：' + jobError} />
      <ActionButton type="button" className="button secondary" onClick={retryJob}>重试</ActionButton>
    </>}
    {jobId && !jobError && !result && <p className="production-empty" role="status">正在读取排料结果…</p>}
    {result && !foams.length && <p className="production-empty">没有可加工的泡体</p>}
    <Messages error={actionError || savedError} message={lineView && message} />
  </>;

  const dialog = plan && <dialog ref={taskDialog} className="foam-dialog routing-task-dialog" aria-labelledby={taskDialogTitle}
      onClose={() => setStepIndex(null)}>
      <div className="foam-toolbar">
        <h3 id={taskDialogTitle}>{lineView ? '设备任务' : '工序详情'}</h3>
        <button type="button" onClick={() => taskDialog.current.close()}>关闭</button>
      </div>
      {stepIndex !== null && <RoutingTask key={`${stepIndex}:${taskPreview}:${taskGroup}`} route={plan} stepIndex={stepIndex}
        report={lineView ? report : null} line={lineView ? line : null} initialPreview={taskPreview} initialGroup={taskGroup} />}
    </dialog>;

  return <section className="report-section shop-page routing-page" data-line-view={lineView}>
    <SectionHeader title="加工工序">
      <ActionButton type="button" className="secondary" onClick={() => go('nesting')}>返回排料</ActionButton>
    </SectionHeader>
    <Tabs justify activeTab={tab} onChange={next => {
      setTab(next);
      setStepIndex(null);
      setActionError('');
      setMessage('');
    }}>
      <Tabs.TabPane key="line" title="工序模拟">
        {lineView && <>
          {!sample && (!focusSimulation || !passed) && filters}
          <div className="sim-context">
            {sample ? <>
              <Tag color="blue">示例产线</Tag><strong>45D 原泡加工 · 4 件座垫</strong>
            </> : <>
              {historical ? <Tag>历史版本</Tag> : !line ? <Tag color="orange">请选择拓扑产线</Tag>
                : !plan ? <Tag>请选择已核对排料</Tag> : !report ? <Tag>正在自检…</Tag>
                : report.issues.length ? <Tag color="red">自检未通过</Tag> : <Tag color="green">自检通过</Tag>}
              {plan && <strong>工件 N-{plan.job_id}-{plan.foam_index + 1}</strong>}
            </>}
            <span>{!sample && wrongSchedule ? '仅模拟 · 批次已排至 ' + order.schedule.lineName : '模拟不下发设备，不扣库存'}</span>
            <div className="sim-options">
              {!sample && passed && <ActionButton type="button" size="small" className="secondary"
                onClick={() => setFocusSimulation(!focusSimulation)}>{focusSimulation ? '展开排料设置' : '收起排料设置'}</ActionButton>}
              {!historical && !sample && <ActionButton type="button" size="small" className="secondary"
                onClick={() => { setActionError(''); refreshLines(); refreshOrders(); }} disabled={busy}>重新自检</ActionButton>}
              {!sample && line && <ActionButton type="button" size="small" className="secondary" onClick={() =>
                go('production', { lineId: line.id })}>全线执行</ActionButton>}
              <ActionButton type="button" size="small" className="secondary" onClick={() => go('lines')}>产线设备</ActionButton>
              <ActionButton type="button" size="small" className="secondary" disabled={busy}
                onClick={() => setExample(!sample)}>{sample ? '使用实际排料' : '查看示例'}</ActionButton>
            </div>
          </div>
          {sample ? <ProcessSimulation key="example" active={active} line={exampleLine} report={exampleReport} plan={examplePlan} trial />
            : <>
              {changed && <Messages error="该产线的任务已有变化，模拟使用当前自检结果。请重新生成工序后再下发。" />}
              {historical && (!line || report?.revision !== line.revision || report?.line_id !== line.id)
                ? <Messages error="该历史版本缺少匹配的产线拓扑，无法模拟。" />
                : <ProcessSimulation key={report?.signature || 'preview'} line={line} report={report} plan={plan}
                  active={active} onOpen={historical ? undefined : showTask} />}
              {dialog}
            </>}
        </>}
      </Tabs.TabPane>
      <Tabs.TabPane key="logic" title="逻辑流程">
        {!lineView && <>
          {filters}
          {plan && <>
            <div ref={visuals} className="routing-visuals-shell" data-expanded={expanded} data-overlay={overlay}>
              <div className="routing-visuals">
                <RoutingFlow nodes={flowNodes} onOpen={showTask} onToggleFullscreen={toggleVisuals} expanded={expanded} />
                <RoutingDemo key={`${plan.job_id}:${plan.foam_index}:${savedId}:${plan.steps.length}`} active={active && !lineView} foam={plan.foam} plan={plan.steps}
                  selectedStep={stepIndex} />
              </div>
              {dialog}
            </div>
            <details className="shop-panel shop-steps" open>
              <summary>工序明细 · {plan.steps.length + 1} 步</summary>
              <DataTable headers={['工序', '对象', '加工方式', '交接输出', '详情']} rows={[
                ['选料', '原泡', '—', <>{plan.foam.code} · {plan.foam.material}<br />{stockSize(plan.foam)} mm</>, taskButton(-1, '选料')],
                ...plan.steps.map(({ operation, target, instructions, lines, output }, index) => [
                  operation, target, <>
                    {instructions}
                    {lines && <details className="routing-cut-lines"><summary>{lines.length} 刀 · 查看刀位</summary>
                      <ol>{lines.map((line, index) => <li key={index}>{line}</li>)}</ol>
                    </details>}
                  </>, outputs.get(index) ?? output, taskButton(index, operation),
                ]),
              ]} />
            </details>
          </>}
        </>}
      </Tabs.TabPane>
    </Tabs>
  </section>;
}
