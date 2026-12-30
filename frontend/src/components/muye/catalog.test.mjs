import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readdirSync } from 'node:fs'
import { catalog, equipmentModels, illustration } from './catalog.mjs'

test('产线设备按三维目录顺序显示，历史型号和人工工位不占用目录项', () => {
  const records = catalog.map(({ id, kind }) => ({ model: id, kind }))
  const legacy = [{ model: 'GHL4', kind: 'GHL' }, { model: 'manual-sort', kind: 'manual' }]
  assert.deepEqual(equipmentModels([...legacy, ...records.slice().reverse()]), records)
  const images = readdirSync(new URL('../../../public/machines/muye/', import.meta.url))
  assert.deepEqual(images.filter(s => s.endsWith('.webp')).sort(), catalog.map(s => s.id + '.webp').sort())
  for (const spec of catalog) assert.equal(illustration(spec.id, spec.kind)?.image, spec.image)
})

test('旧机型仅复用缩略图，空型号按工位类型取图，人工工位没有机型图', () => {
  for (const id of ['GHL3', 'GHL4', 'WCS', 'H3', 'H5', 'H6', 'H7', 'H9', 'GVV8', 'HV', 'HV-V', 'GROUP', 'XIE']) {
    assert.match(illustration(id)?.image, /^\/machines\/muye\/.+\.webp$/)
  }
  assert.equal(illustration('', 'GHH').id, 'GHH8')
  assert.equal(illustration('GHL4', 'GHL').kind, 'CK')
  assert.equal(illustration('manual-sort', 'manual'), undefined)
})
