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
                self.assertEqual(img.read_bytes()[:2], b'BM')
            params = {key: field[1] for key, field in item['parameters'].items()}
            payload = dict(code='M-' + item['model'], model=item['model'], name=item['name'],
                           station_kind=item['kind'], parameters=params, options=item['options'])
            result = self.client.post(self.machines, json=payload)
            self.assertEqual(result.status_code, 201, result.text)
            self.assertEqual(result.json()['parameters'], params)
        self.assertEqual(MODELS['H6']['image'], '/machines/Machine4.bmp')
        self.assertEqual(MODELS['GHL3']['image'], '/machines/Machine3.1.bmp')
        self.assertNotIn('Range.Z.To', MODELS['HV-V']['parameters'])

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
