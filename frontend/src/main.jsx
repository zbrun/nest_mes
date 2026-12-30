import { usePagePosition, useViewState } from './view-state.js';
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from '@arco-design/web-react';
import {
  IconApps, IconCalendar, IconCheckSquare, IconCodeSandbox, IconCommon, IconDashboard, IconDesktop,
  IconHistory, IconList, IconMenuFold, IconMenuUnfold, IconMindMapping, IconMoon, IconSchedule,
  IconSettings, IconStorage, IconSun,
} from '@arco-design/web-react/icon';
import zhCN from '@arco-design/web-react/es/locale/zh-CN';
import { version } from '../package.json';
import { Dashboard } from './pages/Dashboard.jsx';
import { OrderList } from './pages/OrderList.jsx';
import { Products } from './pages/Products.jsx';
import { Materials } from './pages/Materials.jsx';
import { Offcuts } from './pages/Offcuts.jsx';
import { Planning } from './pages/Planning.jsx';
import { WorkOrders } from './pages/WorkOrders.jsx';
import { Nesting } from './pages/Nesting.jsx';
import { Routing } from './pages/Routing.jsx';
import { Production } from './pages/Production.jsx';
import { Lines } from './pages/Lines.jsx';
import { catalog } from './components/muye/catalog.mjs';
import { Quality } from './pages/Quality.jsx';
import { Traceability } from './pages/Traceability.jsx';
import '@arco-design/web-react/es/Alert/style/css.js';
import '@arco-design/web-react/es/Button/style/css.js';
import '@arco-design/web-react/es/Empty/style/css.js';
import '@arco-design/web-react/es/Input/style/css.js';
import '@arco-design/web-react/es/Modal/style/css.js';
import '@arco-design/web-react/es/Pagination/style/css.js';
import '@arco-design/web-react/es/Popconfirm/style/css.js';
import '@arco-design/web-react/es/Select/style/css.js';
import '@arco-design/web-react/es/Progress/style/css.js';
import '@arco-design/web-react/es/Table/style/css.js';
import '@arco-design/web-react/es/Tabs/style/css.js';
import '@arco-design/web-react/es/Tag/style/css.js';
import '@arco-design/web-react/es/Typography/style/css.js';
import './style.css';
import './arco-theme.css';
import './appearance.css';
import './mes-ext.css';

const modules = [
  ['dashboard', '生产看板', IconDashboard],
  ['orders', '客户订单', IconList],
  ['products', '产品目录', IconApps],
  ['materials', '原泡物料', IconStorage],
  ['offcuts', '余料管理', IconCommon],
  ['schedule', '订单排产', IconCalendar],
  ['workorders', '生产工单', IconSchedule],
  ['nesting', '3D 排料', IconCodeSandbox],
  ['routing', '加工工序', IconMindMapping],
  ['production', '生产执行', IconDesktop],
  ['lines', '产线设备', IconSettings],
  ['quality', '质量管控', IconCheckSquare],
  ['traceability', '生产追溯', IconHistory],
];

const requestedDemo = new URLSearchParams(location.search).get('demo');
const initialModule = ['shift', 'production'].includes(requestedDemo) ? 'production'
  : catalog.some(spec => spec.id === requestedDemo) ? 'lines' : 'dashboard';

function App() {
  const [active, setActive] = useViewState('module', initialModule, modules.map(([id]) => id));
  const [lineId, setLineId] = useViewState('lineId', new URLSearchParams(location.search).get('line') || '');
  usePagePosition(active);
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
          <div hidden={active !== 'dashboard'}><Dashboard active={active === 'dashboard'} go={go} /></div>
          <div className="order-list-slot" hidden={active !== 'orders'}><OrderList active={active === 'orders'} go={go} handoff={handoff} /></div>
          <div hidden={active !== 'products'}><Products active={active === 'products'} /></div>
          <div className="order-list-slot" hidden={active !== 'materials'}><Materials active={active === 'materials'} /></div>
          <div className="order-list-slot" hidden={active !== 'offcuts'}><Offcuts active={active === 'offcuts'} go={go} handoff={handoff} /></div>
          <div hidden={active !== 'schedule'}><Planning active={active === 'schedule'} go={go} handoff={handoff} /></div>
          <div hidden={active !== 'workorders'}><WorkOrders active={active === 'workorders'} go={go} handoff={handoff} /></div>
          <div hidden={active !== 'nesting'}><Nesting active={active === 'nesting'} go={go} handoff={handoff} /></div>
          <div className="viewport-slot" hidden={active !== 'routing'}><Routing active={active === 'routing'} go={go} handoff={handoff} /></div>
          <div className="viewport-slot" hidden={active !== 'production'}><Production lineId={lineId} setLineId={setLineId} active={active === 'production'} go={go} handoff={handoff} /></div>
          <div className="viewport-slot" hidden={active !== 'lines'}><Lines lineId={lineId} setLineId={setLineId} active={active === 'lines'} go={go} /></div>
          <div hidden={active !== 'quality'}><Quality active={active === 'quality'} go={go} handoff={handoff} /></div>
          <div hidden={active !== 'traceability'}><Traceability active={active === 'traceability'} go={go} handoff={handoff} /></div>
        </main>
        <footer className="app-footer">
          <span>© {new Date().getFullYear()} NEST MES</span>
          <span>v{version}</span>
        </footer>
      </div>
    </ConfigProvider>
  );
}

createRoot(document.getElementById('root')).render(<App />);
