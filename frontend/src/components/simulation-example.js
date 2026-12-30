import { W, H } from './line-edges.js';
import { buildRoutingPlan } from '../routing-plan.js';

const foam = {
  code: 'DEMO-45D', material: '45D', length_mm: 600, width_mm: 1000, height_mm: 200,
  sections: [{ x: 0, length: 600, layers: [{
    z: 0, thickness: 100, repeat: 2,
    parts: [0, 500].map(y => ({ x: 0, y, l: 600, w: 500, order_no: 'DEMO', part_no: 'FG2001' })),
  }] }],
};

export const examplePlan = { foam, steps: buildRoutingPlan(foam, false) };

const route = [
  { code: 'IN', name: '原泡库', kind: 'WCS', model: 'WCS' },
  { code: 'H1', name: '水平片切', kind: 'GHH', model: 'GHH8' },
  { code: 'T1', name: '中转台', kind: 'manual', model: 'manual' },
  { code: 'V1', name: '立切分宽', kind: 'GHL', model: 'GHL4' },
  { code: 'OUT', name: '成品库', kind: 'WCS', model: 'WCS' },
];

export const exampleLine = {
  id: -1, code: 'DEMO-01', name: '座垫示例产线', revision: 1,
  stations: route.map((station, i) => ({
    ...station, machine_code: 'DEMO-' + station.code, enabled: true,
    x: 24 + (i < 3 ? i : 5 - i) * (W + 76), y: 24 + (i < 3 ? 0 : H + 66), outputs: route[i + 1] ? [route[i + 1].code] : [],
  })),
};

function task(station, step_index, action, target, instructions) {
  const { code, name, machine_code, model } = station;
  return { station_code: code, station_name: name, machine_code, model, step_index, action, target, instructions };
}

function transfer(station, step, action, target) {
  const [destination] = station.outputs;
  return { ...task(station, step, action, target, station.code + ' → ' + destination), destination };
}

const [stock, slicer, transferTable, cutter, store] = exampleLine.stations;
const sheets = '2 层泡片';
const seats = '4 件座垫';

export const exampleReport = {
  line_id: exampleLine.id, line_code: exampleLine.code, line_name: exampleLine.name,
  revision: exampleLine.revision, issues: [],
  tasks: [
    task(stock, -1, '出库', '45D 原泡', '600 × 1000 × 200 mm'),
    transfer(stock, 0, '转送', '45D 原泡'),
    task(slicer, 0, '上料', '45D 原泡', '从 IN 接料'),
    { ...task(slicer, 0, '片切', '45D 原泡', 'Z = 100 mm'), preview_index: 0, group_index: 0 },
    task(slicer, 1, '分层', sheets, '沿刀缝分开，每层厚 100 mm'),
    transfer(slicer, 2, '下料', sheets),
    transfer(transferTable, 2, '转送', sheets),
    task(cutter, 2, '上料', sheets, '从 T1 接料'),
    { ...task(cutter, 2, '立切 · 竖切', sheets, 'Y = 500 mm'), preview_index: 0, group_index: 0 },
    task(cutter, 3, '分宽', seats, '每层分成 2 件座垫'),
    transfer(cutter, 4, '下料', seats),
    task(store, 4, '入库', seats, '每件 600 × 500 × 100 mm'),
  ].map((entry, i) => ({ ...entry, sequence: i + 1, predecessor: i || null })),
};
