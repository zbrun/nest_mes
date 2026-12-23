import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, ConfigProvider, Layout, Menu } from '@arco-design/web-react';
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
import '@arco-design/web-react/es/Layout/style/css.js';
import '@arco-design/web-react/es/Menu/style/css.js';
import '@arco-design/web-react/es/Popconfirm/style/css.js';
import '@arco-design/web-react/es/Table/style/css.js';
import '@arco-design/web-react/es/Tag/style/css.js';
import '@arco-design/web-react/es/Typography/style/css.js';
import './style.css';
import './arco-theme.css';
import './appearance.css';

const planningModules = [['orders', '订单管理'], ['materials', '物料管理'], ['schedule', '订单排产']];

const modules = [
  ['nesting', '排料'],
  ['routing', '工序'],
  ['production', '生产'],
  ['lines', '产线'],
];

function App() {
  const [active, setActive] = useState('orders');
  const [handoff, setHandoff] = useState(null);
  // 只有业务按钮携带订单上下文，普通菜单切换保留各页草稿。
  function go(page, data = {}) {
    setHandoff({ page, ...data });
    selectModule(page);
  }
  const [openMenus, setOpenMenus] = useState(['planning-group']);
  const [dark, setDark] = useState(() => localStorage.getItem('nest-mes-theme') === 'dark');
  const moduleArea = useRef(null);

  useEffect(() => {
    // Arco 的浮层挂在 body 上，主题放在 body 可让浮层和当前页面使用同一配色。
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
    <Layout className="workspace">
      <Layout.Header className="topbar">
        <a className="brand" aria-label="Nest MES 首页" href="./">
          <img src="/muye.ico" width="32" height="32" alt="" style={{ verticalAlign: 'middle', marginInlineEnd: 8 }} />
          NEST<span> MES</span>
        </a>
        <Button type="text" shape="circle" className="theme-toggle"
          aria-label={dark ? '切换为浅色主题' : '切换为深色主题'}
          title={dark ? '切换为浅色主题' : '切换为深色主题'}
          icon={<span aria-hidden="true">{dark ? '☀' : '☾'}</span>}
          onClick={() => setDark((current) => !current)} />
      </Layout.Header>
      <Layout className="report">
        <nav className="navigation" aria-label="MES 模块">
          {/* 菜单只负责导航，业务页面保持挂载，切换时继续保留表单草稿。 */}
          <Menu theme="dark" selectedKeys={[active]} openKeys={openMenus}
            onClickMenuItem={selectModule} onClickSubMenu={(_, keys) => setOpenMenus(keys)}>
            <Menu.SubMenu key="planning-group" title="需求与生产计划">
              {planningModules.map(([id, label]) => <Menu.Item key={id}>{label}</Menu.Item>)}
            </Menu.SubMenu>
            {modules.map(([id, label]) => <Menu.Item key={id}>{label}</Menu.Item>)}
          </Menu>
        </nav>
        <Layout.Content className="module-area" ref={moduleArea}>
          <div className="order-list-slot" hidden={active !== 'orders'}><OrderList active={active === 'orders'} go={go} /></div>
          <div className="order-list-slot" hidden={active !== 'materials'}><Materials active={active === 'materials'} /></div>
          <div hidden={active !== 'schedule'}><Planning active={active === 'schedule'} go={go} handoff={handoff} /></div>
          <div hidden={active !== 'nesting'}><Nesting active={active === 'nesting'} go={go} handoff={handoff} /></div>
          <div hidden={active !== 'routing'}><Routing active={active === 'routing'} go={go} handoff={handoff} /></div>
          <div hidden={active !== 'production'}><Production active={active === 'production'} go={go} handoff={handoff} /></div>
          <div hidden={active !== 'lines'}><Lines active={active === 'lines'} go={go} /></div>
        </Layout.Content>
      </Layout>
    </Layout>
    </ConfigProvider>
  );
}

createRoot(document.getElementById('root')).render(<App />);
