import { IconCodeSandbox, IconPlayCircleFill } from '@arco-design/web-react/icon';
import { cutters, extras } from './catalog.mjs';
import './gallery.css';

function ModelGroup({ title, items, onSelect }) {
  return <section className="muye-model-group">
    <h2>{title}<span>{items.length} 款</span></h2>
    <div className="muye-model-grid">
      {items.map(spec => {
        const action = spec.duration ? '播放切割演示' : '查看 3D 模型';
        return <button key={spec.id} type="button" className="muye-model-card"
          aria-label={spec.id + ' ' + spec.title + '，' + action} aria-haspopup="dialog"
          onClick={() => onSelect(spec)}>
          <img src={spec.image} alt="" loading="lazy" decoding="async" />
          <span className="muye-card-info">
            <strong>{spec.id}</strong>
            <span>{spec.title}</span>
            <span className="muye-card-action" title={action} aria-hidden="true">
              {spec.duration ? <IconPlayCircleFill /> : <IconCodeSandbox />}
            </span>
          </span>
        </button>;
      })}
    </div>
  </section>;
}

export default function Gallery({ active, showDemo }) {
  if (!active) return null;
  return <div className="muye-gallery">
    <ModelGroup title="牧野切割设备与流水线" items={cutters} onSelect={showDemo} />
    <ModelGroup title="自动化配套设备" items={extras} onSelect={showDemo} />
  </div>;
}
