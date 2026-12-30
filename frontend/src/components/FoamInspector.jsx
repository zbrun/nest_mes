import { memo, useRef, useState } from 'react';
import { Button } from '@arco-design/web-react';
import { Foam3D } from '../foam-drawing.jsx';
import { FoamIsometric } from './FoamIsometric.jsx';

export const FoamInspector = memo(function FoamInspector({ picture, workpiece, material, expanded, toggle, jump }) {
  const orbit = useRef(null);
  const [showScrap, setShowScrap] = useState(false);
  const { size, cutCount, totalCuts, finishedCount, scrapCount, activeCut, lastCut } = picture;
  const cut = activeCut ?? lastCut;
  const model = showScrap ? picture : workpiece;
  return <section className="sim-foam shop-panel" aria-label="3D 泡体加工实况">
    <div className="sim-foam-head">
      <strong>3D 加工实况</strong>
      <span>{material}</span>
      <Button size="mini" type="text" onClick={() => orbit.current?.reset()}>复位</Button>
      <Button size="mini" onClick={toggle}>{expanded ? '还原视图' : '放大泡体'}</Button>
    </div>
    <div className="sim-foam-model">
      <Foam3D {...model} showOutline={false} orbit={orbit}
        label={'3D 泡体，已切 ' + cutCount + ' 刀，显示 ' + model.parts.length + ' 块'}
        fallback={<FoamIsometric picture={model} />} />
      <span>{cut ? (activeCut ? '正在切割 ' : '第 ' + cutCount + ' 刀 · ') + 'XYZ'[cut.axis] + ' = ' + cut.position
        : '原泡 ' + size.join(' × ')} mm</span>
    </div>
    <div className="sim-piece-counts">
      <span>可见 <b>{model.parts.length}</b> 块</span><span>成品 <b>{finishedCount}</b> 件</span>
      {scrapCount ? <button type="button" aria-pressed={showScrap} title={showScrap ? '隐藏边料' : '显示边料'}
        onClick={() => setShowScrap(!showScrap)}>{showScrap ? '隐藏' : '显示'}边料 {scrapCount} 块</button>
        : <span>边料 0 块</span>}
    </div>
    {totalCuts > 0 && <div className="sim-cut-controls">
      <Button size="mini" disabled={!cutCount} onClick={() => jump(cutCount - 1)}>上一刀</Button>
      <span>已切 {cutCount} / {totalCuts} 刀</span>
      <Button size="mini" disabled={cutCount >= totalCuts} onClick={() => jump(cutCount + 1)}>下一刀</Button>
    </div>}
  </section>;
});
