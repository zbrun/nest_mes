const clamp = x => Math.max(0, Math.min(1, x))
const ramp = (t, start, end) => clamp((t - start) / (end - start))
function smooth(t, start, end) {
  const u = ramp(t, start, end)
  return u * u * (3 - 2 * u)
}
export const stock = { length: 1.8, width: 1.46, height: .78 }
const { length, height } = stock
export function stages({ mode, id }) {
  switch (mode) {
    case 'slice': return [[0, '压紧定位'], [.12, '第一刀'], [.36, '反向切片'], [.60, '第三刀'], [.84, '分层展示']]
    case 'line': return [[0, '上料'], [.15, '水平切片'], [.33, '工位转运'], [.62, '垂直裁切'], [.81, '分料出线']]
    case 'dual': return [[0, '定位'], [.1, '立刀裁切'], [.42, '退回换刀'], [.54, '横刀分层'], [.86, '分料']]
    case 'turn': return [[0, id === 'H5S' ? '手动回转' : '回转定位'], [.19, '进刀'], [.28, '轮廓切割'], [.82, '分料']]
    default: return [[0, '进料'], [.14, '对刀'], [.23, mode === 'vertical' ? '立切成形' : '横切成形'], [.8, '分料']]
  }
}

// s=0 is the leading edge of the stock. Both the knife and the new faces use these curves.
export function profile(id, axis, s) {
  const u = clamp(s), a = u * 2 * Math.PI
  if (axis === 'y') {
    if (id === 'V6') return .245 * Math.sin(2 * a)
    if (id === 'GV8') return .36 * Math.sin(a - .7) + .07 * Math.sin(2 * a)
    if (id === 'HV6') return .26 * Math.cos(a)
    return .29 * Math.sin(1.5 * a - 1)
  }
  switch (id) {
    case 'GV6-GHH8': return height * .5
    case 'H7S': return .19 + .4 * Math.abs(1 - (u * 4 % 2))
    case 'GH5': return .27 + .34 * Math.sin(a / 2)
    case 'H5S': return .39 - .17 * Math.cos(a)
    case 'H6S': return .39 + .15 * Math.sin(a * 2)
    case 'HV6': return .38 + .12 * Math.cos(a)
    case 'LH5': return .38 + .17 * Math.tanh(5 * Math.cos(a))
    case 'LHV4': return .39 + .175 * Math.cos(1.5 * a + .7)
    default: return .385 + .155 * Math.sin(a * 1.5 - .9) + .057 * Math.sin(a * 3)
  }
}

function travel(t, knots) {
  for (let i = 1; i < knots.length; i++) {
    const [b, to] = knots[i]
    const [a, from] = knots[i - 1]
    if (t <= b) return from + (to - from) * ramp(t, a, b)
  }
  return knots.at(-1)[1]
}

export function pose(spec, rig, time) {
  const { id, mode } = spec
  const { hx = 0, vx = 0 } = rig
  const t = clamp(time), half = length / 2
  const spin = mode === 'turn'
  const rotation = spin ? (smooth(t, .015, .177) - 1) * Math.PI / 2 : 0
  // These two gantries need extra clearance for the corner of the rotating deck.
  const turnClearance = id === 'H7S' || id === 'GH5' ? 1.4 : 1.18
  const approach = spin ? turnClearance : Math.min(1.91, rig.length / 2 - half - .075)
  let x, release = smooth(t, .835, .968), horizontal = mode !== 'vertical', vertical = mode === 'vertical'
  let z = .98, y = .99, pass = 0
  const cuts = []
  function cut(axis, progress, offset, reverse = false) {
    const progress01 = clamp(progress)
    cuts.push({ axis, progress: progress01, offset, reverse })
    const position = offset ?? profile(id, axis, reverse ? 1 - progress01 : progress01)
    if (axis === 'z') z = position
    else y = position
  }
  const advance = (station, dir = 1) => .5 + dir * (x - station) / length
  if (mode === 'slice') {
    const span = 1.18
    x = travel(t, [[0, -1.57], [.12, -span], [.32, span], [.36, span], [.56, -span], [.6, -span], [.8, span], [1, 1.61]])
    pass = t < .34 ? 0 : t < .58 ? 1 : 2
    for (let i = 0; i < 3; i++) {
      cut('z', i < pass ? 1 : i > pass ? 0 : advance(hx, i === 1 ? -1 : 1), height * (i + 1) / 4, i === 1)
    }
    z = height / 4 * (1 + smooth(t, .32, .36) + smooth(t, .56, .6)) + .75 * (1 - smooth(t, 0, .105))
  } else if (mode === 'line') {
    x = travel(t, [[0, hx - 4.66], [.15, hx - half], [.33, hx + half], [.62, vx - half], [.81, vx + half], [.96, vx + 4.59]])
    cut('z', advance(hx))
    cut('y', advance(vx))
    horizontal = t < .48
    vertical = !horizontal
    if (t < .15) z += (.98 - z) * (1 - smooth(t, .065, .146))
    if (t > .33) z += (.98 - z) * smooth(t, .33, .41)
    if (t < .62) y += (.99 - y) * (1 - smooth(t, .5, .615))
    release = smooth(t, .84, .95)
  } else if (mode === 'dual') {
    x = travel(t, [[0, vx - 1.335], [.1, vx - half], [.4, vx + half], [.42, vx + 1.085],
      [.44, vx + 1.085], [.52, hx - 1.1], [.54, hx - half], [.84, hx + half], [.94, hx + 1.47]])
    cut('y', t > .4 ? 1 : advance(vx))
    cut('z', t < .52 ? 0 : advance(hx))
    horizontal = t >= .48
    vertical = !horizontal
    y += (1.03 - y) * (1 - smooth(t, .012, .09) + smooth(t, .411, .44))
    z += (.991 - z) * (1 - smooth(t, .465, .535))
    release = smooth(t, .86, .975)
  } else {
    const start = spin ? .28 : .23
    const end = spin ? .82 : .8
    const station = vertical ? vx : hx
    x = station + travel(t, [[0, -approach], [spin ? .19 : .135, spin ? -approach : -1.16], [start, -half], [end, half], [.933, approach]])
    cut(vertical ? 'y' : 'z', advance(station))
    const park = 1 - smooth(t, spin ? .18 : .12, start) + smooth(t, end + .012, .912)
    if (vertical) y += (.99 - y) * park
    else z += (.933 - z) * park
  }
  const pressing = smooth(t, spin ? .19 : .035, spin ? .269 : .115) - smooth(t, mode === 'line' ? .33 : .81, mode === 'line' ? .39 : .86)
  const station = vertical ? vx : hx
  return { x, y, z, rotation, cuts, pass, horizontal, vertical, station, release,
    pressLift: .242 * (1 - pressing), cutting: cuts.some(c => c.progress > 0 && c.progress < 1) }
}
