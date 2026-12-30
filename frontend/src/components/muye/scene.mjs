import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { lines } from './lines.mjs'
import { cutters } from './cutters.mjs'
import { variants } from './variants.mjs'
import { accessories } from './accessories.mjs'
import { pose } from './motion.mjs'
import { makeFoam } from './foam.mjs'

export function buildRig(spec) {
  if (!spec.duration) return accessories(spec.id)
  if (['GH5', 'LH5', 'LHV4', 'H7S'].includes(spec.id)) return variants(spec.id)
  if (['GHL8', 'GV8', 'GHH8', 'GV6-GHH8'].includes(spec.id)) return lines(spec.id)
  return cutters(spec.id)
}

// Batch rigid parts within each motion axis, keeping independent slides and tables movable.
export function batch(rig) {
  const moving = new Set([rig.root, rig.head, rig.press, rig.carriage, rig.turntable, rig.table])
  const groups = new Map()
  const sources = []
  rig.root.updateMatrixWorld()
  rig.root.traverse(mesh => {
    if (!mesh.isMesh) return
    mesh.castShadow = mesh.receiveShadow = true
    if (Array.isArray(mesh.material) || mesh.material.map || !mesh.material.isMeshStandardMaterial ||
        mesh.material.transparent || mesh.isInstancedMesh || mesh.material.vertexColors) return
    let owner = mesh.parent
    while (!moving.has(owner)) owner = owner.parent
    const key = [owner.id, mesh.material.metalness, mesh.material.roughness, mesh.material.side].join('/')
    if (!groups.has(key)) groups.set(key, { owner, pieces: [], source: mesh.material })
    const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone()
    for (const name in geo.attributes) if (!['normal', 'position'].includes(name)) geo.deleteAttribute(name)
    if (!geo.attributes.normal) geo.computeVertexNormals()
    geo.applyMatrix4(owner.matrixWorld.clone().invert().multiply(mesh.matrixWorld))
    const colors = new Float32Array(geo.attributes.position.count * 3)
    for (let i = 0; i < colors.length; i += 3) mesh.material.color.toArray(colors, i)
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    groups.get(key).pieces.push(geo)
    sources.push(mesh)
  })
  for (const {owner, pieces, source} of groups.values()) {
    const mat = source.clone()
    mat.vertexColors = true
    mat.color.set(0xffffff)
    const merged = new THREE.Mesh(mergeGeometries(pieces), mat)
    merged.castShadow = merged.receiveShadow = true
    owner.add(merged)
    pieces.forEach(g => g.dispose())
  }
  for (const mesh of sources) {
    mesh.removeFromParent()
    mesh.geometry.dispose()
    mesh.material.dispose()
  }
}

const v = (x, y, z) => new THREE.Vector3(x, y, z)
function framePoints(root) {
  const positions = []
  root.updateMatrixWorld()
  const point = v(0, 0, 0)
  root.traverse(mesh => {
    if (!mesh.isMesh) return
    const a = mesh.geometry.attributes.position
    for (let i = 0; i < a.count; i++) {
      point.fromBufferAttribute(a, i).applyMatrix4(mesh.matrixWorld)
      positions.push(point.x, point.y, point.z)
    }
  })
  return new Float32Array(positions)
}

function disposeScene(scene) {
  scene.traverse(object => {
    object.geometry?.dispose()
    object.shadow?.dispose()
    for (const material of [object.material].flat()) {
      material?.map?.dispose()
      material?.dispose()
    }
  })
}

export function createView(host, spec, preview = false) {
  const rig = buildRig(spec)
  batch(rig)
  const scene = new THREE.Scene()
  scene.add(rig.root)
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
  renderer.setPixelRatio(preview ? 1 : Math.min(window.devicePixelRatio, 1.8))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  const canvas = renderer.domElement
  canvas.setAttribute('aria-label', spec.id + ' 三维模型，可拖动旋转、滚轮缩放')
  host.appendChild(canvas)
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .01, 250)
  camera.up.set(0, 0, 1)
  const orbit = new OrbitControls(camera, canvas)
  orbit.maxPolarAngle = Math.PI * .53
  orbit.minZoom = .36
  orbit.maxZoom = 12
  orbit.enablePan = !preview
  orbit.zoomSpeed = 1
  const sample = spec.duration ? makeFoam(scene, rig, spec, pose(spec, rig, 0)) : null
  const bounds = new THREE.Box3().setFromObject(rig.root, true)
  const center = bounds.getCenter(v(0, 0, 0))
  const size = bounds.getSize(v(0, 0, 0))
  const extent = Math.max(size.x, size.y, size.z)
  const hemi = new THREE.HemisphereLight(0xf7fbff, 0xb3c3d7, 1.78)
  hemi.position.set(0, 0, 10)
  const key = new THREE.DirectionalLight(0xfff6ed, 2.12)
  key.position.copy(center).addScaledVector(v(5, -4, 9).normalize(), extent * 2)
  key.target.position.copy(center)
  key.castShadow = true
  const r = extent * .8
  Object.assign(key.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: .05, far: extent * 4 })
  key.shadow.camera.updateProjectionMatrix()
  key.shadow.mapSize.set(1536, 1536)
  key.shadow.normalBias = .006
  key.shadow.bias = -.00017
  key.shadow.radius = 3
  const fill = new THREE.DirectionalLight(0xd5ebff, 1.34)
  fill.position.set(-4, 6, 5)
  scene.add(key, key.target, hemi, fill)
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(extent * 12, extent * 12), new THREE.ShadowMaterial({ opacity: .17, color: 0x384d69 }))
  floor.position.z = bounds.min.z - .006
  floor.receiveShadow = true
  scene.add(floor)
  const grid = new THREE.GridHelper(80, 160, 0x98b1c4, 0xadc1d4)
  grid.rotation.x = Math.PI / 2
  grid.position.z = floor.position.z - .003
  grid.material.transparent = true
  grid.material.opacity = .205
  grid.visible = !preview
  scene.add(grid)
  const points = framePoints(rig.root)
  let view = 'all', width = 1, height = 1, lastState, disposed = false
  const render = () => { if (!disposed) renderer.render(scene, camera) }
  function follow() {
    const focus = v(lastState.x, 0, rig.bed + .45)
    camera.position.add(focus.clone().sub(orbit.target))
    orbit.target.copy(focus)
  }
  function setView(next = 'all') {
    view = next
    const close = next === 'cut'
    const top = next === 'top'
    const direction = top ? v(0, -.0001, 1) :
      close ? (spec.mode === 'vertical' ? v(.29, -.6, 1.64) : v(.56, -1.58, .64)) :
      spec.mode === 'line' ? v(.76, -1.55, .82) :
      spec.mode === 'vertical' ? v(1.57, -.96, .945) : v(1.22, -1.48, .899)
    direction.normalize()
    const right = direction.clone().cross(camera.up).negate().normalize()
    const up = direction.clone().cross(right).normalize()
    const screen = new THREE.Box2()
    const p = new THREE.Vector3(), uv = new THREE.Vector2()
    for (let i = 0; i < points.length; i += 3) {
      p.fromArray(points, i)
      screen.expandByPoint(uv.set(p.dot(right), p.dot(up)))
    }
    const dim = screen.getSize(new THREE.Vector2())
    screen.getCenter(uv)
    const aspect = width / height
    const scale = close ? Math.max(spec.mode === 'vertical' ? 2.95 : 2.42, 3.6 / aspect) :
      Math.max(dim.x / aspect, dim.y) * (preview ? 1.105 : 1.23)
    camera.zoom = 1
    camera.left = -scale * aspect / 2
    camera.right = -camera.left
    camera.top = scale / 2
    camera.bottom = -camera.top
    camera.updateProjectionMatrix()
    orbit.target.copy(right).multiplyScalar(uv.x).addScaledVector(up, uv.y).addScaledVector(direction, center.dot(direction))
    camera.position.copy(orbit.target).addScaledVector(direction, extent * 2.7)
    if (close) follow()
    rig.root.traverse(mesh => {
      if (!mesh.isMesh) return
      for (const mat of [mesh.material].flat()) {
        if (!mat.userData.original) mat.userData.original = { opacity: mat.opacity, transparent: mat.transparent, depthWrite: mat.depthWrite }
        Object.assign(mat, close ? { opacity: .068, transparent: true, depthWrite: false } : mat.userData.original)
        mat.needsUpdate = true
      }
      mesh.castShadow = !close
    })
    floor.visible = !close
    orbit.update()
    render()
  }
  function update(t) {
    if (!sample) return
    lastState = pose(spec, rig, t)
    sample.update(lastState, t)
    if (view === 'cut') follow()
  }
  function seek(t) {
    update(t)
    render()
    return lastState
  }
  function resize() {
    if (!host.clientWidth || !host.clientHeight) return
    width = host.clientWidth
    height = host.clientHeight
    renderer.setSize(width, height, false)
    setView(view)
  }
  const observer = new ResizeObserver(resize)
  observer.observe(host)
  update(preview ? .66 : 0)
  if (preview && sample) sample.guides.visible = false
  resize()
  orbit.addEventListener('change', render)
  return {
    seek, setView,
    save() {
      render()
      const link = document.createElement('a')
      link.download = spec.id + '-3D.png'
      link.href = canvas.toDataURL('image/png')
      link.click()
    },
    dispose() {
      disposed = true
      observer.disconnect()
      orbit.dispose()
      disposeScene(scene)
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}
