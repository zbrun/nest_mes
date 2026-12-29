import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from '@arco-design/web-react';
import {
  IconCalendar, IconCodeSandbox, IconDashboard, IconList, IconMenuFold, IconMenuUnfold,
  IconMindMapping, IconMoon, IconSettings, IconStorage, IconSun,
} from '@arco-design/web-react/icon';
import zhCN from '@arco-design/web-react/es/locale/zh-CN';
import { OrderList } from './pages/OrderList.jsx';
import { Materials } from './pages/Materials.jsx';
import { Nesting } from './pages/Nesting.jsx';
import { Routing } from './pages/Routing.jsx';
import { Production } from './pages/Production.jsx';
import { Lines } from './pages/Lines.jsx';
import { Planning } from './pages/Planning.jsx';
import '@arco-design/web-react/es/Alert/style/css.js';
import '@arco-design/web-react/es/Button/style/css.js';
import '@arco-design/web-react/es/Input/style/css.js';
import '@arco-design/web-react/es/Popconfirm/style/css.js';
import '@arco-design/web-react/es/Table/style/css.js';
import '@arco-design/web-react/es/Tag/style/css.js';
import '@arco-design/web-react/es/Typography/style/css.js';
import './style.css';
import './arco-theme.css';
import './appearance.css';

const modules = [
  ['orders', '订单管理', IconList],
  ['materials', '物料管理', IconStorage],
  ['schedule', '订单排产', IconCalendar],
  ['nesting', '3D 排料', IconCodeSandbox],
  ['routing', '加工工序', IconMindMapping],
  ['production', '生产任务', IconDashboard],
  ['lines', '产线管理', IconSettings],
];

function App() {
  const [active, setActive] = useState('orders');
  const [handoff, setHandoff] = useState(null);
  function go(page, data = {}) {
    setHandoff({ page, ...data });
    selectModule(page);
  }
  const [compact, setCompact] = useState(() => localStorage.getItem('nest-mes-compact') === 'true');
  const [dark, setDark] = useState(() => localStorage.getItem('nest-mes-theme') === 'dark');
  const themeLabel = dark ? '浅色模式' : '深色模式';
  const menuLabel = compact ? '展开导航' : '收起导航';
  const moduleArea = useRef(null);

  useEffect(() => {
    if (dark) document.body.setAttribute('arco-theme', 'dark');
    else document.body.removeAttribute('arco-theme');
    localStorage.setItem('nest-mes-theme', dark ? 'dark' : 'light');
  }, [dark]);

  function selectModule(id) {
    if (active === id) return;
    moduleArea.current.scrollTop = 0;
    setActive(id);
  }

  return (
    <ConfigProvider locale={zhCN}>
      <div className="workspace" data-compact={compact}>
        <aside className="sidebar">
          <a className="brand" aria-label="Nest MES 首页" href="./">
            <img src="/muye.ico" width="30" height="30" alt="" />
            <span>NEST MES</span>
          </a>
          <nav className="navigation" aria-label="MES 模块">
            {modules.map(([id, label, Icon]) => (
              <button key={id} type="button" aria-current={active === id ? 'page' : undefined}
                aria-label={label} title={label} onClick={() => selectModule(id)}>
                <Icon /><span>{label}</span>
              </button>
            ))}
          </nav>
          <div className="sidebar-tools">
            <button type="button" title={themeLabel} aria-label={themeLabel} onClick={() => setDark(!dark)}>
              {dark ? <IconSun /> : <IconMoon />}<span>{themeLabel}</span>
            </button>
            <button type="button" className="menu-toggle" aria-label={menuLabel} title={menuLabel}
              onClick={() => {
                localStorage.setItem('nest-mes-compact', String(!compact));
                setCompact(!compact);
              }}>
              {compact ? <IconMenuUnfold /> : <IconMenuFold />}<span>{menuLabel}</span>
            </button>
          </div>
        </aside>
        <main className="module-area" ref={moduleArea}>
          <div className="order-list-slot" hidden={active !== 'orders'}><OrderList active={active === 'orders'} go={go} /></div>
          <div className="order-list-slot" hidden={active !== 'materials'}><Materials active={active === 'materials'} /></div>
          <div hidden={active !== 'schedule'}><Planning active={active === 'schedule'} go={go} handoff={handoff} /></div>
          <div hidden={active !== 'nesting'}><Nesting active={active === 'nesting'} go={go} handoff={handoff} /></div>
          <div hidden={active !== 'routing'}><Routing active={active === 'routing'} go={go} handoff={handoff} /></div>
          <div hidden={active !== 'production'}><Production active={active === 'production'} go={go} handoff={handoff} /></div>
          <div hidden={active !== 'lines'}><Lines active={active === 'lines'} go={go} /></div>
        </main>
      </div>
    </ConfigProvider>
  );
}

createRoot(document.getElementById('root')).render(<App />);
