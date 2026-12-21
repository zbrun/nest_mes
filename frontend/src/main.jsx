import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, ConfigProvider, Layout, Menu } from '@arco-design/web-react';
import zhCN from '@arco-design/web-react/es/locale/zh-CN';
import { OrderList } from './pages/OrderList.jsx';
import { Materials } from './pages/Materials.jsx';
import { Nesting } from './pages/Nesting.jsx';
import { Routing } from './pages/Routing.jsx';
import { Production } from './pages/Production.jsx';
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

const planningPages = [
  ['bom', '订单 BOM'],
  ['materials-check', '备料核查'],
  ['schedule', '批次排产'],
  ['schedule-revision', '调整生产计划'],
];
const planningModules = [['orders', '订单列表'], ['materials', '物料管理'], ...planningPages];

const modules = [
  ['nesting', '排料'],
  ['routing', '工序'],
  ['production', '生产'],
];

function App() {
  const [active, setActive] = useState('orders');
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
          <div hidden={active !== 'orders'}><OrderList active={active === 'orders'} /></div>
          <div hidden={active !== 'materials'}><Materials active={active === 'materials'} /></div>
          <div hidden={!planningPages.some(([id]) => id === active)}><Planning page={active} /></div>
          <div hidden={active !== 'nesting'}><Nesting active={active === 'nesting'} /></div>
          <div hidden={active !== 'routing'}><Routing active={active === 'routing'} /></div>
          <div hidden={active !== 'production'}><Production active={active === 'production'} /></div>
        </Layout.Content>
      </Layout>
    </Layout>
    </ConfigProvider>
  );
}

createRoot(document.getElementById('root')).render(<App />);
