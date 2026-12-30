import { writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { buildTrial } from './src/components/production-flow.js';

const local = path => fileURLToPath(new URL(path, import.meta.url));
const db = new DatabaseSync(process.env.NEST_MES_DATABASE || local('../backend/data/ost.sqlite3'), { readOnly: true });
db.exec('BEGIN');
const line = db.prepare('SELECT id, code, name, revision, stations FROM production_lines WHERE code = ?').get('TEST-P02');
if (!line) throw Error('当前数据库没有已保存的 TEST-P02 产线。');
line.stations = JSON.parse(line.stations);
const lookup = db.prepare('SELECT code, status FROM mes_machines WHERE code = ?');
const machines = Object.fromEntries(line.stations.map(s => [s.machine_code, lookup.get(s.machine_code)]));
db.close();
const trial = buildTrial(line, machines);
if (trial.routes.length !== 2) throw Error(trial.issue || 'TEST-P02 当前没有两条可试运行的路径。');

const { outputFiles } = await build({
  stdin: { loader: 'jsx', resolveDir: local('./'), contents: `
    import { useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import '@arco-design/web-react/es/Button/style/css.js';
    import '@arco-design/web-react/es/Tag/style/css.js';
    import './src/style.css';
    import './src/arco-theme.css';
    import './src/appearance.css';
    import './src/pages/shop-floor.css';
    import { ProductionFlow } from './src/components/ProductionFlow.jsx';
    const { line, machines } = ${JSON.stringify({ line, machines })};
    function App() {
      const [selected, select] = useState('');
      return <main className="execution-page shop-page">
        <header><h1>生产执行</h1><strong>{line.name}</strong><span>配置快照　仅限离线试运行</span></header>
        <ProductionFlow line={line} machines={machines} works={[]} active trialMode selected={selected}
          select={code => select(code === selected ? '' : code)} />
      </main>;
    }
    createRoot(document.getElementById('root')).render(<App />);
  ` },
  bundle: true, jsx: 'automatic', format: 'iife', target: 'es2020', write: false, minify: true,
  charset: 'utf8', outfile: 'flow.js', define: { 'process.env.NODE_ENV': '"production"' },
});
const content = ext => outputFiles.find(f => f.path.endsWith(ext)).text;
await writeFile(local('../docs/生产执行-双路试运行.html'), `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'">
<title>生产执行　双路试运行</title>
<style>${content('.css')}
#root{--page-gutter:12px;height:100vh;height:100dvh;padding:0 16px 16px}
header{display:flex;align-items:center;gap:10px 18px;flex-wrap:wrap;padding-top:14px}
header h1{font-size:21px;line-height:1.6}header strong{font-size:16px;border-left:1px solid var(--field-border);padding-left:18px}
header span{margin-left:auto;font-size:13px;color:var(--muted)}
@media(max-width:1090px){#root{height:auto;padding:0 8px 8px}}
@media(max-width:600px){header{gap:4px 12px}header span{width:100%}header strong{padding-left:12px;font-size:14px}}
</style></head><body><div id="root"></div>
<script>${content('.js').replaceAll(/<\/script/gi, '<\\/script')}</script></body></html>`);
