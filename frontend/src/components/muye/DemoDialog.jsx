import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconCamera, IconClose, IconLeft, IconLink, IconLoop, IconPause, IconPlayArrowFill, IconRefresh, IconRight } from '@arco-design/web-react/icon'
import { catalog } from './catalog.mjs'
import { stages } from './motion.mjs'
import { createView } from './scene.mjs'
import './demo.css'

export function DemoDialog({ spec, onSelect, onClose }) {
  const dialog = useRef(null)
  useEffect(() => {
    const el = dialog.current
    el.showModal()
    return () => el.close()
  }, [])
  const step = d => onSelect(catalog[(catalog.indexOf(spec) + d + catalog.length) % catalog.length])
  return createPortal(<dialog className="mu-dialog" ref={dialog} aria-label={spec.id + ' 设备演示'} onCancel={onClose}
    onClick={e => { if (e.target === dialog.current) onClose() }}>
    <header>
      <strong>{spec.id}</strong><span>{spec.title}</span>
      <div className="mu-actions">
        <button aria-label="上一型号" onClick={() => step(-1)}><IconLeft /></button>
        <button aria-label="下一型号" onClick={() => step(1)}><IconRight /></button>
        <button aria-label="关闭演示" onClick={onClose}><IconClose /></button>
      </div>
    </header>
    <Player key={spec.id} spec={spec} />
  </dialog>, document.body)
}

function Player({ spec }) {
  const host = useRef(null), viewer = useRef(null), time = useRef(0)
  const [t, setT] = useState(0)
  const [playing, play] = useState(Boolean(spec.duration))
  const [loop, repeat] = useState(true)
  const [rate, speed] = useState(1)
  const [view, setView] = useState('all')
  const [error, setError] = useState(false)
  const phases = stages(spec)
  const index = phases.findLastIndex(([start]) => start <= t)
  function seek(next) {
    time.current = next
    viewer.current?.seek(next)
    setT(next)
  }
  useEffect(() => {
    try {
      viewer.current = createView(host.current, spec)
    } catch (e) {
      console.error(e)
      setError(true)
      play(false)
    }
    return () => viewer.current?.dispose()
  }, [spec])
  useEffect(() => {
    if (!playing) return
    let last = performance.now(), frame
    function animate(now) {
      if (now - last >= 1000 / 32) {
        const next = time.current + Math.min(now - last, 150) * rate / (spec.duration * 1000)
        last = now
        seek(next >= 1 && loop ? 0 : Math.min(1, next))
        if (next >= 1 && !loop) { play(false); return }
      }
      frame = requestAnimationFrame(animate)
    }
    frame = requestAnimationFrame(animate)
    return () => cancelAnimationFrame(frame)
  }, [playing, rate, spec, loop])
  function changeView(name) { viewer.current?.setView(name); setView(name) }
  return <>
    <div className="mu-body">
      <div className="mu-stage">
        <div ref={host} className="mu-host" />
        {error ? <div className="mu-fallback"><img src={spec.image} alt={spec.title} />
          <p>3D 视图未能启动，请使用支持 WebGL 2 的浏览器并开启硬件加速。</p></div> : <>
          <div className="mu-views">
            <button aria-pressed={view === 'all'} onClick={() => changeView('all')}>全景</button>
            {spec.duration && <button aria-pressed={view === 'cut'} onClick={() => changeView('cut')}>切割特写</button>}
            <button aria-pressed={view === 'top'} onClick={() => changeView('top')}>俯视</button>
            <button aria-label="保存当前视角图片" title="保存图片" onClick={() => viewer.current.save()}><IconCamera /></button>
          </div>
          <div className="mu-meta">拖动旋转 · 滚轮缩放 · 右键平移</div>
        </>}
      </div>
      <aside className="mu-info">
        <strong>{spec.tool}</strong><p>{spec.detail}</p>
        {spec.duration && <p>橙红线表示刀口，浅黄色为海绵。切缝和分离距离已放大。</p>}
        <small>根据官网图片和资料估建。{spec.duration ? '运动、刀路及节拍为原理示意，未连接实际设备。' : ''}</small>
        <a href={spec.url} target="_blank" rel="noreferrer">牧野官网资料 <IconLink /></a>
      </aside>
    </div>
    {spec.duration && !error && <footer>
      <div className="mu-steps">{phases.map(([start, label], i) =>
        <button key={start} aria-pressed={index === i} onClick={() => seek(start)}>{i + 1} · {label}</button>)}</div>
      <div className="mu-play">
        <button className="mu-main" onClick={() => { if (t === 1) seek(0); play(!playing) }}>
          {playing ? <IconPause /> : <IconPlayArrowFill />}{playing ? '暂停' : '播放'}
        </button>
        <button aria-label="重新播放" title="重新播放" onClick={() => { seek(0); play(true) }}><IconRefresh /></button>
        <input aria-label="演示进度" type="range" min="0" max="1000" value={Math.round(t * 1000)}
          onChange={e => { play(false); seek(e.target.valueAsNumber / 1000) }} />
        <output>{(t * spec.duration).toFixed(1)} / {spec.duration} s</output>
        <select aria-label="演示速度" value={rate} onChange={e => speed(Number(e.target.value))}>
          {[.25, .5, 1, 1.5, 2].map(r => <option key={r} value={r}>{r}×</option>)}
        </select>
        <button aria-label="循环播放" title="循环播放" aria-pressed={loop} onClick={() => repeat(!loop)}><IconLoop /></button>
      </div>
    </footer>}
  </>
}
