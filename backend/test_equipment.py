import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.testclient import TestClient

from equipment import MODELS, station_path
from main import app


class EquipmentTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = patch.dict(os.environ, NEST_MES_DATABASE=str(Path(tmp.name) / 'test.sqlite3'))
        env.start()
        self.addCleanup(env.stop)
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        self.machines = '/api/mes/machines'
        self.lines = '/api/production/lines'
        self.m = dict(name='片切', code='GH01', model='GHH8', station_kind='GHH',
                      options=['吸盘', '下料分料器'], parameters={'Range.US.To': 2410})
        self.nodes = [
            dict(code='M1', kind='GHH', model='GHH8', machine_code='GH01', name='片切', outputs=['M2'], x=27, y=51),
            dict(code='M2', kind='manual', name='分料', outputs=['M1']),
        ]
        self.line = dict(code='A', name='一号线', stations=self.nodes)

    def test_model_catalog_and_files(self):
        models = self.client.get('/api/mes/machine-models').json()
        self.assertEqual(len(models), len(MODELS))
        for item in models:
            if item['image']:
                img = Path(__file__).resolve().parents[1] / 'frontend/public' / item['image'].lstrip('/')
                header = img.read_bytes()[:12]
                if img.suffix == '.webp':
                    self.assertEqual((header[:4], header[8:]), (b'RIFF', b'WEBP'))
                else:
                    self.assertEqual(header[:2], b'BM')
            params = {key: field[1] for key, field in item['parameters'].items()}
            payload = dict(code='M-' + item['model'], model=item['model'], name=item['name'],
                           station_kind=item['kind'], parameters=params, options=item['options'])
            result = self.client.post(self.machines, json=payload)
            self.assertEqual(result.status_code, 201, result.text)
            self.assertEqual(result.json()['parameters'], params)
        self.assertEqual(MODELS['H6']['image'], '/machines/Machine4.bmp')
        self.assertEqual(MODELS['GHL3']['image'], '/machines/Machine3.1.bmp')
        self.assertNotIn('Range.Z.To', MODELS['HV-V']['parameters'])

    def test_3d_models_match_the_line_and_ledger(self):
        path = Path(__file__).resolve().parents[1] / 'frontend/src/components/muye/devices.json'
        devices = json.loads(path.read_text(encoding='utf-8'))
        self.assertEqual(len(devices), 15)
        models = self.client.get('/api/mes/machine-models').json()
        self.assertEqual(len(models), len({item['model'] for item in models}))
        self.assertEqual(
            [(m['model'], m['name'], m['kind'], m['image']) for m in models[:len(devices)]],
            [(d['id'], d['title'], d['kind'], f"/machines/muye/{d['id']}.webp") for d in devices],
        )
        stations = [dict(code=f'S{i}', name=d['title'], kind=d['kind'], model=d['id'],
                         outputs=[f'S{i+1}'] if i + 1 < len(devices) else [])
                    for i, d in enumerate(devices)]
        saved = self.client.post(self.lines, json=dict(code='L', name='展示线', stations=stations))
        self.assertEqual(saved.status_code, 201, saved.text)
        reopened = self.client.get(self.lines).json()[0]
        ledger = {row['code']: row for row in self.client.get(self.machines).json()}
        self.assertEqual(len(reopened['stations']), len(devices))
        for device, station in zip(devices, reopened['stations']):
            machine = ledger[station['machine_code']]
            self.assertEqual((station['model'], machine['model'], machine['station_kind'], machine['name']),
                             (device['id'], device['id'], device['kind'], device['title']))

    def test_3d_only_models_do_not_inherit_controller_settings(self):
        self.assertEqual(MODELS['GHH8']['kind'], 'GHH')
        self.assertEqual(MODELS['GHH8']['parameters']['Range.US.To'][1], 2500)
        self.assertEqual(MODELS['GV6']['kind'], 'CK')
        self.assertEqual(MODELS['GV6']['parameters']['Range.X'][1], 6000)
        for spec in MODELS.values():
            if not spec['image'].startswith('/machines/muye/') or spec['model'] in ('GHH8', 'GV6'):
                continue
            self.assertEqual((spec['options'], spec['parameters'], spec['family']), ([], {}, ''))
            self.assertNotIn(spec['kind'], ('GHH', 'GHL', 'CK'))
        for model, kind in [('GHL8', 'GHL'), ('V6', 'CK'), ('GV8', 'CK'), ('GV6-GHH8', 'GHH')]:
            station = dict(code='X', name=model, kind=kind, model=model)
            result = self.client.post(self.lines, json=dict(code='T', name='错误机型', stations=[station]))
            self.assertEqual(result.status_code, 422, result.text)
        machine = dict(code='H5S-1', name='回转台', station_kind='VK', model='H5S')
        for extra in [dict(parameters={'Range.Z.To': 1150}), dict(options=['双挡板'])]:
            result = self.client.post(self.machines, json={**machine, **extra})
            self.assertEqual(result.status_code, 422, result.text)

    def test_warehouse_station(self):
        models = self.client.get('/api/mes/machine-models').json()
        spec = next(item for item in models if item['model'] == 'WCS')
        self.assertEqual((spec['name'], spec['kind']), ('仓库存储', 'WCS'))
        device = dict(code='STORE-01', name=spec['name'], station_kind='WCS', model='WCS')
        self.assertEqual(self.client.post(self.machines, json=device).status_code, 201)
        self.nodes[0].pop('machine_code')
        self.nodes[0]['outputs'] = ['M3']
        self.nodes.append(dict(code='M3', kind='WCS', model='WCS', name=spec['name'],
                               machine_code=device['code'], outputs=['M2']))
        result = self.client.post(self.lines, json=self.line)
        self.assertEqual(result.status_code, 201, result.text)
        nodes = self.client.get(self.lines).json()[0]['stations']
        self.assertEqual((nodes[2]['machine_code'], nodes[2]['outputs']), ('STORE-01', ['M2']))
        self.assertEqual([n['code'] for n in station_path(nodes, ['GHH', 'manual'])], ['M1', 'M2'])

    def test_manual_sort_station(self):
        catalog = self.client.get('/api/mes/machine-models').json()
        spec = next(item for item in catalog if item['name'] == '人工分拣')
        self.assertEqual(spec['kind'], 'manual')
        self.assertNotEqual(spec['model'], 'manual')
        device = dict(name='分拣台', code='S01', model=spec['model'], station_kind=spec['kind'])
        self.assertEqual(self.client.post(self.machines, json=device).status_code, 201)
        self.nodes[0].pop('machine_code')
        self.nodes[1].update(model=spec['model'], name=spec['name'], machine_code=device['code'])
        saved = self.client.post(self.lines, json=self.line)
        self.assertEqual(saved.status_code, 201, saved.text)
        station = self.client.get(self.lines).json()[0]['stations'][1]
        self.assertEqual((station['model'], station['machine_code']), ('manual-sort', 'S01'))

    def test_explicit_port_pairs(self):
        self.nodes[0].pop('machine_code')
        self.nodes[0]['output_ports'] = [['bottom', 'right']]
        self.nodes[1]['output_ports'] = [['right', 'bottom']]
        result = self.client.post(self.lines, json=self.line)
        self.assertEqual(result.status_code, 201, result.text)
        saved = self.client.get(self.lines).json()[0]
        self.assertEqual([s['output_ports'] for s in saved['stations']],
                         [[['bottom', 'right']], [['right', 'bottom']]])
        url = self.lines + '/' + str(saved['id'])
        for invalid in [[], [['invalid', 'left']], [['top']]]:
            saved['stations'][0]['output_ports'] = invalid
            self.assertEqual(self.client.put(url, json=saved).status_code, 422)

    def test_station_ledger_sync(self):
        self.nodes[0].pop('machine_code')
        self.nodes[1]['model'] = 'manual-sort'
        self.nodes.append(dict(code='M3', kind='WCS', name='长泡库', model='WCS', outputs=['M2']))
        result = self.client.post(self.lines, json=self.line)
        self.assertEqual(result.status_code, 201, result.text)
        saved = result.json()
        url = self.lines + '/' + str(saved['id'])
        self.assertEqual([s['machine_code'] for s in saved['stations']], ['A-M1', 'A-M2', 'A-M3'])
        self.assertEqual(saved['stations'], self.client.get(self.lines).json()[0]['stations'])

        def ledger():
            return {r['code']: r for r in self.client.get(self.machines).json()}

        initial = ledger()
        for s in saved['stations']:
            row = initial[s['machine_code']]
            self.assertEqual((row['station_code'], row['line_code'], row['name'], row['station_kind'],
                              row['model'], row['status']), (s['code'], 'A', s['name'], s['kind'], s['model'], 'idle'))
        custom = dict(name='设备自定义名', status='maintenance', note='保养', last_maintenance='2026-12-20',
                      options=self.m['options'], parameters=self.m['parameters'])
        update = self.client.put(self.machines + '/A-M1', json={**initial['A-M1'], **custom})
        self.assertEqual(update.status_code, 200, update.text)
        saved['code'] = 'B'
        saved['stations'][0]['name'] = '片切工位'
        saved['stations'][1]['name'] = '拣选'
        saved['stations'][1].pop('machine_code')
        saved['stations'].pop()
        result = self.client.put(url, json=saved)
        self.assertEqual(result.status_code, 200, result.text)
        after = ledger()
        self.assertEqual(initial.keys(), after.keys())
        self.assertEqual({k: after['A-M1'][k] for k in custom}, custom)
        self.assertEqual(after['A-M1']['line_code'], 'B')
        self.assertEqual(after['A-M2']['name'], '拣选')
        self.assertEqual((after['A-M3']['station_code'], after['A-M3']['line_code']), ('', ''))
        again = self.client.put(url, json=result.json())
        self.assertEqual(again.status_code, 200, again.text)
        self.assertEqual(after, ledger())

    def test_station_auto_code_collision_and_rollback(self):
        self.nodes[0].pop('machine_code')
        self.assertEqual(self.client.post(self.machines, json={**self.m, 'code': 'A-M1'}).status_code, 201)
        saved = self.client.post(self.lines, json=self.line).json()
        self.assertEqual(saved['stations'][0]['machine_code'], 'A-M1-2')
        before = self.client.get(self.machines).json()
        self.assertFalse(next(m for m in before if m['code'] == 'A-M1')['line_code'])
        url = self.lines + '/' + str(saved['id'])
        saved['stations'].append(dict(code='M3', kind='WCS', name='成品库', model='WCS', outputs=['M1']))
        saved['revision'] += 1
        self.assertEqual(self.client.put(url, json=saved).status_code, 409)
        self.assertEqual(before, self.client.get(self.machines).json())
        saved['revision'] -= 1
        result = self.client.put(url, json=saved)
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json()['stations'][-1]['machine_code'], 'A-M3')

    def test_binding_and_revision(self):
        self.assertEqual(self.client.post(self.machines, json=self.m).status_code, 201)
        response = self.client.post(self.lines, json=self.line)
        self.assertEqual(response.status_code, 201, response.text)
        saved = response.json()
        self.assertEqual(self.client.get(self.lines).json()[0]['stations'], saved['stations'])
        self.assertEqual(saved['stations'][0]['x'], 27)
        row = next(r for r in self.client.get(self.machines).json() if r['code'] == 'GH01')
        self.assertEqual((row['line_code'], row['station_code']), ('A', 'M1'))
        self.assertEqual(self.client.delete(self.machines + '/GH01').status_code, 409)
        self.assertEqual(self.client.post(self.lines, json={**self.line, 'code':'B'}).status_code, 409)
        row.update(status='maintenance')
        self.assertEqual(self.client.put(self.machines + '/GH01', json=row).status_code, 200)
        row.update(model='GHL4', station_kind='GHL', parameters={}, options=[])
        self.assertEqual(self.client.put(self.machines + '/GH01', json=row).status_code, 409)
        saved['stations'][0]['machine_code'] = ''
        url = self.lines + '/' + str(saved['id'])
        self.assertEqual(self.client.put(url, json=saved).status_code, 200)
        self.assertEqual(self.client.put(url, json=saved).status_code, 409)
        self.assertEqual(self.client.delete(self.machines + '/GH01').status_code, 204)

    def test_branch_and_merge_round_trip(self):
        routes = {'A': ['B', 'C'], 'B': ['D'], 'C': ['D'], 'D': []}
        stations = [dict(code=code, name=code, kind='manual', outputs=targets)
                    for code, targets in routes.items()]
        result = self.client.post(self.lines, json=dict(code='T', name='测试线', stations=stations))
        self.assertEqual(result.status_code, 201, result.text)
        saved = self.client.get(self.lines).json()[0]
        self.assertEqual({s['code']: s['outputs'] for s in saved['stations']}, routes)
        # Move only B -> D to B -> C, then add D -> C alongside C -> D.
        routes.update(B=['C'], D=['C'])
        for s in saved['stations']:
            s['outputs'] = routes[s['code']]
        updated = self.client.put(self.lines + '/' + str(saved['id']), json=saved)
        self.assertEqual(updated.status_code, 200, updated.text)
        reopened = self.client.get(self.lines).json()[0]
        self.assertEqual({s['code']: s['outputs'] for s in reopened['stations']}, routes)

    def test_validation(self):
        for changes in [dict(station_kind='GHL'), dict(parameters={'Range.X.To':7000}),
                        dict(parameters={'Range.X.To':0}), dict(options=['双挡板']),
                        dict(parameters={'unknown':0}), dict(model='unknown')]:
            self.assertEqual(self.client.post(self.machines, json={**self.m, **changes}).status_code, 422)
        for edges in [['M1'], ['bad'], ['M2', 'M2'], []]:
            self.nodes[0]['outputs'] = edges
            self.nodes[1]['outputs'] = []
            self.assertEqual(self.client.post(self.lines, json=self.line).status_code, 422)
        self.nodes[0]['outputs'] = ['M2']
        self.assertEqual(self.client.post(self.lines, json=self.line).status_code, 422)

    def test_direction_branch_and_legacy(self):
        nodes = [dict(code='a', kind='GHH', enabled=True, outputs=['b', 'c']),
                 dict(code='b', kind='GHL', enabled=True, outputs=[]),
                 dict(code='c', kind='GHL', enabled=True, outputs=['a'])]
        route = ['GHH', 'GHL', 'GHH']
        self.assertEqual([s['code'] for s in station_path(nodes, route)], ['a','c','a'])
        nodes[2]['machine_status'] = 'down'
        with self.assertRaises(HTTPException):
            station_path(nodes, route)
        nodes[2]['machine_status'] = 'maintenance'
        with self.assertRaises(HTTPException):
            station_path(nodes, route)
        for n in nodes:
            del n['outputs']
        self.assertEqual([s['code'] for s in station_path(nodes, route)], ['a','b','a'])
