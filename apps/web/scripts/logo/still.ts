/** Draws a still of the crystal, with many more samples than the live one has time for. Opened by `render.mjs`, not part of the app. */
import { AdditiveBlending, FloatType, GLSL3, Mesh, NearestFilter, NoBlending, OrthographicCamera, PlaneGeometry, RawShaderMaterial, Scene, WebGLRenderer, WebGLRenderTarget } from 'three'
import { light, pace, pose, setup, spectrum, symbolTexture } from '../../src/components/crystal/model'
import { fragment, RESOLVE, VERTEX } from '../../src/components/crystal/shader'

export interface Still {
  size: number
  ground?: 'white' | 'black'
  /** Fewer and heavier lines, for a logo of 64 pixels or less. */
  small?: boolean
  heavier?: number
  /** 1 stands exactly where the live crystal does. */
  zoom?: number
  samples?: number
  yaw?: number
}

const WAVES = 6
const renderer = new WebGLRenderer({ alpha: true, antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' })
renderer.autoClear = false
const scene = new Scene(), camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1), quad = new Mesh(new PlaneGeometry(2, 2))
quad.frustumCulled = false
scene.add(quad)

const halton = (i: number, base: number) => {
  let part = 1, sum = 0
  for (; i > 0; i = Math.floor(i / base)) sum += (part /= base) * (i % base)
  return sum
}

function still({ size, ground = 'white', small = false, heavier = 1, zoom = 1, samples = 96, yaw = 0 }: Still) {
  const at = setup(symbolTexture(512, heavier, small), [], small), night = ground === 'black' ? 1 : 0
  renderer.setPixelRatio(1)
  renderer.setSize(size, size, false)
  at.size.value.set(size, size)
  pose(at, yaw, 0, zoom)
  light(at, night)
  const sum = new WebGLRenderTarget(size, size, { type: FloatType, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false })
  const glass = new RawShaderMaterial({
    glslVersion: GLSL3, vertexShader: VERTEX, fragmentShader: fragment({ waves: WAVES, walls: 9, layers: 5, still: true }),
    depthTest: false, depthWrite: false, transparent: true, blending: AdditiveBlending, premultipliedAlpha: true, uniforms: at,
  })
  const resolve = new RawShaderMaterial({
    glslVersion: GLSL3, vertexShader: VERTEX, fragmentShader: RESOLVE, depthTest: false, depthWrite: false, blending: NoBlending,
    uniforms: { sum: { value: sum.texture }, count: { value: samples }, night: { value: night }, page: at.page },
  })
  renderer.setRenderTarget(sum)
  renderer.setClearColor(0, 0)
  renderer.clear()
  quad.material = glass
  for (let i = 1; i <= samples; i++) {
    at.jitter.value.set(halton(i, 2) - 0.5, halton(i, 3) - 0.5)
    at.spectrum.value = spectrum(Array.from({ length: WAVES }, (_, k) => (k + halton(i, 5)) / WAVES))
    renderer.render(scene, camera)
  }
  renderer.setRenderTarget(null)
  renderer.clear()
  quad.material = resolve
  renderer.render(scene, camera)
  for (const used of [sum, glass, resolve, at.symbols.value]) used.dispose()
  return renderer.domElement.toDataURL('image/png')
}

/** The angles of one whole turn, a frame each, at the pace of the live crystal. */
function turn(rate: number) {
  const step = 1e-3, passed = [0]
  let yaw = 0
  while (yaw < Math.PI * 2) passed.push(yaw += pace(yaw) * step)
  const count = Math.round((passed.length * step) * rate)
  return Array.from({ length: count }, (_, i) => passed[Math.floor((i / count) * passed.length)])
}

Object.assign(window, { still, turn })
