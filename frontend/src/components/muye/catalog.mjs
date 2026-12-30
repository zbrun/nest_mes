import devices from './devices.json' with { type: 'json' }

const duration = { slice: 21, line: 23, dual: 18, turn: 15, wave: 13, vertical: 13 }

export const catalog = devices.map(spec => ({
  ...spec,
  url: 'https://muyemachinery.com/' + spec.path,
  image: '/machines/muye/' + spec.id + '.webp',
  duration: duration[spec.mode],
}))
export const cutters = catalog.filter(spec => spec.duration)
export const extras = catalog.filter(spec => !spec.duration)
export const byModel = new Map(catalog.map(spec => [spec.id, spec]))

// Illustrations only. Never use these visual analogies as registration or dispatch IDs.
const legacyIllustrations = {
  GHL3: 'V6', GHL4: 'GV6', GVV8: 'GV8', H3: 'H5S', H5: 'H5S', H6: 'H6S', H7: 'H7S',
  H9: 'GH5', HV: 'HV6', 'HV-V': 'V6', WCS: 'STORE', GROUP: 'GHH8', XIE: 'H7S',
}
const byKind = {
  GHL: 'GV6', GHH: 'GHH8', WCS: 'STORE', CK: 'GV6', VC: 'V6', VK: 'H6S', HV: 'HV6',
  HC: 'GHL8', GROUP: 'GHH8', XIE: 'H7S', LINE: 'GV6-GHH8', AGV: 'AGV', WIRE: 'LH5',
}

export function illustration(model, kind) {
  return byModel.get(model) || byModel.get(legacyIllustrations[model] || byKind[kind])
}

export function equipmentModels(models) {
  const records = new Map(models.map(m => [m.model, m]))
  return catalog.map(s => records.get(s.id)).filter(Boolean)
}
