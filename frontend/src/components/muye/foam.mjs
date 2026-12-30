import { THREE, group, cyl, ball } from './kit.mjs'
import { stock, profile } from './motion.mjs'

const slices = 96
const { length, width, height } = stock

// Each sample is a rectangular YZ section. Splitting along two different curves
// gives four solids with matching faces, even during a two-station cut.
function piece(parent, material) {
  const count = (slices + 1) * 8
  const pos = new THREE.BufferAttribute(new Float32Array((count + 8) * 3), 3)
  const geometry = new THREE.BufferGeometry()
  const indices = []
  const quad = (a, b, c, d) => indices.push(a, b, c, a, c, d)
  for (let n = 0; n < slices; n++) {
    for (let k = 0; k < 8; k += 2) {
      const i = n * 8 + k
      quad(i, i + 8, i + 9, i + 1)
    }
  }
  quad(count, count + 1, count + 2, count + 3)
  quad(count + 4, count + 7, count + 6, count + 5)
  geometry.setAttribute('position', pos)
  geometry.setIndex(indices)
  const mesh = new THREE.Mesh(geometry, material)
  mesh.castShadow = mesh.receiveShadow = true
  mesh.frustumCulled = false
  parent.add(mesh)
  return {
    section(n, y0, y1, z0, z1) {
      const x = length * (.5 - n / slices)
      const i = n * 8
      pos.setXYZ(i, x, y0, z0); pos.setXYZ(i + 1, x, y1, z0)
      pos.setXYZ(i + 2, x, y1, z0); pos.setXYZ(i + 3, x, y1, z1)
      pos.setXYZ(i + 4, x, y1, z1); pos.setXYZ(i + 5, x, y0, z1)
      pos.setXYZ(i + 6, x, y0, z1); pos.setXYZ(i + 7, x, y0, z0)
      if (n === 0 || n === slices) {
        for (let j = 0; j < 4; j++) pos.copyAt(count + (n ? 4 : 0) + j, pos, i + j * 2)
      }
    },
    commit() {
      pos.needsUpdate = true
      geometry.computeVertexNormals()
    },
  }
}

function foamMaterial() {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffc577, roughness: .97 })
  mat.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 foamPoint;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n foamPoint = position;')
    shader.fragmentShader = 'varying vec3 foamPoint;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec3 cell = fract(floor(foamPoint * 335.) * vec3(.1031, .1030, .0973));
      cell += dot(cell, cell.yxz + 33.33);
      float grain = fract((cell.x + cell.y) * cell.z);
      diffuseColor.rgb *= .94 + .095 * grain;
    `)
  }
  return mat
}

function gap(cut, s, release) {
  const d = cut.progress - (cut.reverse ? 1 - s : s)
  const kerf = .019 * Math.min(1, Math.max(0, d * 35))
  return kerf + release * .179
}

export function makeFoam(scene, rig, spec, initial) {
  const foam = group(scene, '海绵')
  const mat = foamMaterial()
  const rows = initial.cuts.filter(c => c.axis === 'z').length + 1
  const columns = initial.cuts.length - rows + 2
  const parts = Array.from({ length: rows * columns }, () => piece(foam, mat))
  const guides = group(scene, '刀口指示')
  const glow = new THREE.MeshBasicMaterial({ color: 0xff461f, depthTest: false, transparent: true, opacity: .93 })
  const shine = new THREE.MeshBasicMaterial({ color: 0xffecb1, depthTest: false, transparent: true })
  const edge = cyl(guides, 0, 0, 0, .012, 1, glow, 'y', 12)
  edge.renderOrder = 8
  const points = Array.from({ length: 6 }, () => ball(guides, 0, 0, 0, .017, shine))
  points.forEach(obj => { obj.renderOrder = 9 })
  const arrows = group(scene, '输送带标记')
  if (!rig.table) {
    const total = Math.floor(rig.length / .46)
    for (let i = 0; i < total; i++) {
      for (const s of [-1, 1]) {
        const mark = cyl(arrows, 0, s * .994, rig.bed + .004, .008, .103, 0x6cb2b6, 'y', 6)
        mark.userData.start = i * .46
      }
    }
  }

  function update(state, time) {
    const { x, rotation, release, cuts } = state
    foam.position.set(x, 0, rig.bed)
    foam.rotation.z = rotation
    if (rig.head) rig.head.position.z = state.z - .55
    if (rig.carriage) rig.carriage.position.y = state.y
    if (rig.table) rig.table.position.x = x
    if (rig.turntable) rig.turntable.rotation.z = rotation
    if (rig.press) rig.press.position.z = state.pressLift
    for (const mark of arrows.children) {
      const total = arrows.children.length / 2 * .46
      mark.position.x = (mark.userData.start + x + total) % total - total / 2
    }
    const cross = cuts.find(c => c.axis === 'y')
    const levels = cuts.filter(c => c.axis === 'z')
    for (let n = 0; n <= slices; n++) {
      const s = n / slices
      const middle = cross ? profile(spec.id, 'y', s) : 0
      const spread = cross ? gap(cross, s, release) / 2 : 0
      const trim = levels.map(c => gap(c, s, 0) / 2)
      for (let row = 0; row < rows; row++) {
        const bottom = row ? (levels[row - 1].offset ?? profile(spec.id, 'z', s)) : 0
        const top = row < levels.length ? (levels[row].offset ?? profile(spec.id, 'z', s)) : height
        for (let column = 0; column < columns; column++) {
          const shift = column ? spread : -spread
          const y0 = column === 0 ? -width / 2 : middle
          const y1 = column === columns - 1 ? width / 2 : middle
          const lift = row * release * (spec.mode === 'slice' ? .06 : .14)
          parts[row * columns + column].section(n, y0 + shift, y1 + shift,
            bottom + lift + (trim[row - 1] || 0), top + lift - (trim[row] || 0))
        }
      }
    }
    parts.forEach(p => p.commit())
    const h = state.horizontal
    const size = h ? 2.18 : 1.015
    guides.position.set(state.station, h ? 0 : state.y, rig.bed + (h ? state.z : size / 2))
    guides.rotation.x = h ? 0 : Math.PI / 2
    edge.scale.y = size
    const phase = time * spec.duration
    const vibrates = spec.tool.includes('振动') || spec.mode === 'dual'
    const travel = vibrates ? .034 * Math.sin(phase * Math.PI * 12) : phase * .74
    for (const [i, point] of points.entries()) {
      point.position.y = ((i / points.length + travel + 1) % 1 - .5) * size
    }
  }
  return { foam, guides, arrows, update }
}
