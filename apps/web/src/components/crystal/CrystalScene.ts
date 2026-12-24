/** The live crystal: it turns by itself, follows the pointer, answers a press, and rests when nobody can see it. */
import { GLSL3, Mesh, NoBlending, OrthographicCamera, PlaneGeometry, RawShaderMaterial, Scene, WebGLRenderer } from 'three'
import { glint, light, pace, places, pose, RIGHT, setup, spectrum, symbolTexture, UP, type Ground, type Setup } from './model'
import { fragment, GLASS, VERTEX } from './shader'

/** The sheet of light stands edge on to the viewer, so it is seen as a band. It enters at the lower left and leaves at the upper right. */
const BEAM = RIGHT.clone().multiplyScalar(0.86).addScaledVector(UP, 0.5).normalize()
const BEAM_FAR = 1.75, BEAM_TIME = 0.95
/** Seconds without a pointer until it stops moving, and the page stops drawing. */
const PATIENCE = 120
/** How fast it comes round to face somebody. Then the seconds until it turns again: after a key was pressed in a form, and with a pointer that lies still. */
const COME = 5, HUSH = 2.5, BORED = 2.5
const ROUND = Math.PI * 2
/** The small logo fills its square, as its picture does, and is drawn thirty times a second: it is on screen all day. */
const SMALL_ZOOM = 1.05, SMALL_PAUSE = 25
/**
 * How it is drawn, from the best to the cheapest. `lean` follows one colour of light instead of three, and four walls instead of six.
 * It costs a fifth, and in motion only the thin colour fringes are missing. So it comes before fewer pixels, which everybody sees.
 */
const FULL = { waves: 3, walls: 6, layers: 3 }, LEAN = { waves: 1, walls: 4, layers: 2 }
const LEVELS = [{ lean: false, pixels: 1 }, { lean: true, pixels: 1 }, { lean: true, pixels: 0.7 }, { lean: true, pixels: 0.45 }]
/**
 * Milliseconds a frame: up to where the best one is smooth, up to where a cheaper one is good enough, and from where the video is
 * better. It turns slowly, so thirty sharp frames a second look better than sixty blurred ones.
 */
const SMOOTH = 24, GOOD = 36, HOPELESS = 110

/** Moves to a goal like something with weight. A new goal keeps the speed it has. */
class Spring {
  speed = 0
  now: number
  goal: number
  private stiff: number
  private damping: number
  constructor(now: number, stiff: number, damping: number) {
    this.now = this.goal = now
    this.stiff = stiff
    this.damping = damping
  }
  step(dt: number) {
    this.speed += (this.stiff * (this.goal - this.now) - 2 * this.damping * Math.sqrt(this.stiff) * this.speed) * dt
    this.now += this.speed * dt
  }
  get still() { return Math.abs(this.goal - this.now) + Math.abs(this.speed) < 0.002 }
}

interface CrystalEvents {
  /** The first picture is there. */
  ready: () => void
  /** This device cannot draw it, or not fast enough. */
  fail: () => void
}

export class CrystalScene {
  private canvas: HTMLCanvasElement
  private events: CrystalEvents
  private renderer: WebGLRenderer
  private scene = new Scene()
  private camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private mesh: Mesh<PlaneGeometry, RawShaderMaterial>
  private at: Setup
  private yaw = new Spring(0, 42, 0.72)
  private pitch = new Spring(0, 60, 0.72)
  private size = new Spring(1, 380, 0.5)
  /** How much it moves by itself, from 0 to 1. */
  private sway = new Spring(0, 5, 1)
  private night: Spring
  private pointer = { x: 0, y: 0, near: false, idle: 0 }
  private pressed = false
  private drag: { x: number; from: number; far: boolean; last: number; time: number; speed: number } | null = null
  /** Where it stands without anybody leaning it. Whole turns face the viewer. */
  private stand = 0
  private hush = 0
  private sweep = -1
  private flash = 0
  private clock = 0
  private quiet = 0
  private last = 0
  private tick = 0
  private raf = 0
  private isReady = false
  private isSeen = false
  private isDisposed = false
  private isTurning = true
  private css = 1
  private isSmall: boolean
  /** The first of the levels that it uses. On the small one nobody can see what the best adds. */
  private best: number
  private level: number
  private frames: number[] = []
  private before = 0
  private isMeasured = false
  private isChanging = false
  /** Seconds since it gave up on this device. The picture shows the front, so it comes round before the picture takes its place. */
  private leaving = 0

  constructor(canvas: HTMLCanvasElement, ground: Ground, isSmall: boolean, events: CrystalEvents) {
    this.canvas = canvas
    this.events = events
    this.isSmall = isSmall
    this.level = this.best = isSmall ? 1 : 0
    const kind = isSmall ? LEAN : FULL
    this.night = new Spring(ground === 'black' ? 1 : 0, 40, 1)
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: false, premultipliedAlpha: true })
    this.renderer.setClearColor(0, 0)
    this.at = setup(isSmall ? symbolTexture(256, 0.95, true) : symbolTexture(384, 0.9), places(kind.waves), isSmall)
    this.mesh = new Mesh(new PlaneGeometry(2, 2), this.glass(kind))
    this.mesh.frustumCulled = false
    this.scene.add(this.mesh)
    canvas.addEventListener('webglcontextlost', this.lost)
    // Compiles beside the page's own work where the browser can, so that typing in a form next to it does not stop.
    this.renderer.compileAsync(this.scene, this.camera).then(() => {
      if (this.isDisposed) return
      this.isReady = true
      this.draw()
      events.ready()
      this.wake()
    }, () => this.lost())
  }

  private glass(kind: typeof FULL) {
    return new RawShaderMaterial({
      glslVersion: GLSL3, vertexShader: VERTEX, fragmentShader: fragment({ ...kind, still: false }),
      depthTest: false, depthWrite: false, blending: NoBlending, uniforms: { ...this.at, spectrum: { value: spectrum(places(kind.waves)) } },
    })
  }

  private lost = () => {
    if (!this.isDisposed) this.events.fail()
  }

  setGround(ground: Ground) {
    this.night.goal = ground === 'black' ? 1 : 0
    this.wake()
  }

  setSize(css: number) {
    this.css = Math.max(1, css)
    this.fit()
    if (this.isReady) this.draw()
  }
  /** Edges are smoothed by drawing at twice the size, up to a number of pixels that a laptop still draws in time. The small one is always smoothed. */
  private fit() {
    const screen = window.devicePixelRatio || 1
    const ratio = Math.min(this.isSmall ? screen * 2 : Math.max(screen, 2), Math.sqrt(1.1e6) / this.css) * LEVELS[this.level].pixels
    this.renderer.setPixelRatio(ratio)
    this.renderer.setSize(this.css, this.css, false)
    this.renderer.getDrawingBufferSize(this.at.size.value)
  }

  /** Where the pointer is, from the middle of the crystal, in parts of half its size. */
  point(x: number, y: number, near: boolean) {
    this.pointer = { x, y, near, idle: 0 }
    this.wake()
    if (!this.drag) return
    const now = performance.now(), moved = x - this.drag.x
    if (!this.drag.far && Math.abs(moved) > 0.06) {
      this.drag.far = true
      // It was still coming round. The hand takes it from where it is now.
      this.drag.from = this.yaw.now - moved * 1.25
    }
    if (this.drag.far) {
      this.yaw.now = this.yaw.goal = this.drag.from + moved * 1.25
      const dt = Math.max(1, now - this.drag.time) / 1000
      this.drag.speed += (((x - this.drag.last) * 1.25) / dt - this.drag.speed) * 0.4
      this.yaw.speed = 0
    }
    this.drag.last = x
    this.drag.time = now
  }
  /** A sheet of light goes through once. While it is on its way, asking again changes nothing. */
  shine() {
    if (this.sweep < 0) this.sweep = 0
    this.wake()
  }
  press() {
    this.pressed = true
    this.drag = { x: this.pointer.x, from: this.yaw.now, far: false, last: this.pointer.x, time: performance.now(), speed: 0 }
    this.wake()
  }
  release() {
    if (!this.pressed) return
    this.pressed = false
    const { drag } = this
    this.drag = null
    if (drag?.far) {
      if (performance.now() - drag.time > 90) drag.speed = 0
      this.yaw.speed = drag.speed
      this.stand = Math.round((this.yaw.now + drag.speed * 0.32) / ROUND) * ROUND
      this.wake()
    } else this.spin()
  }
  /** Lets go without a turn: the browser took the finger for scrolling. */
  cancel() {
    this.pressed = false
    this.drag = null
    this.wake()
  }
  spin() {
    // It may be in the middle of a turn. Either way it goes round nearly once, or more.
    this.stand = (this.pointer.x < 0 ? Math.floor(this.stand / ROUND + 0.2) - 1 : this.front() + 1) * ROUND
    this.flash = 1
    this.shine()
  }

  /** Somebody is typing next to it. It faces the front and waits. */
  hold() {
    this.hush = HUSH
  }
  /** The turn in which it faces the viewer next. If it has only just turned away, that is the one it comes from. */
  private front() {
    return Math.ceil(this.stand / ROUND - 0.2)
  }

  /** Whether it may turn by itself. If not, it faces the front, and still answers. */
  setTurning(isTurning: boolean) {
    this.isTurning = isTurning
    this.wake()
  }
  /** Whether anybody can see it. */
  setSeen(isSeen: boolean) {
    this.isSeen = isSeen
    if (isSeen) this.wake()
    else this.rest()
  }
  private wake() {
    this.quiet = 0
    if (this.raf || !this.isReady || !this.isSeen || this.isDisposed) return
    this.last = this.tick = performance.now()
    this.raf = requestAnimationFrame(this.loop)
  }
  private rest() {
    cancelAnimationFrame(this.raf)
    this.raf = 0
  }

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop)
    this.watch(now - this.tick)
    this.tick = now
    const passed = now - this.last
    if (this.isSmall && passed < SMALL_PAUSE) return
    this.last = now
    // While it is leaving, slow frames count in full: it has to be at the front in time.
    this.step(Math.min(this.leaving ? 0.5 : 0.1, passed / 1000))
    this.draw()
    const { yaw, pitch, size, sway, night } = this
    if (this.leaving) {
      this.leaving += passed / 1000
      const away = Math.abs(yaw.now - this.front() * ROUND) + Math.abs(yaw.speed) * 0.1 + Math.abs(pitch.now) + sway.now * 0.07
      if (away < 0.02 || this.leaving > 4) this.events.fail()
      return
    }
    if (this.quiet > (this.isTurning ? PATIENCE : 0) && this.sweep < 0 && [yaw, pitch, size, sway, night].every(spring => spring.still)) this.rest()
  }

  /**
   * A device that cannot keep up gets a cheaper crystal, not fewer frames. If the cheapest is no faster, something else sets the pace
   * (a phone that saves power, a slow monitor), and it gets the best one back. A slow one is found out within a second and a half.
   */
  private watch(ms: number) {
    if (this.isMeasured || this.isChanging || ms > 1500) return
    this.frames.push(ms)
    const { length } = this.frames
    if (length < 40 && (length < 6 || this.frames.reduce((sum, one) => sum + one, 0) < 1500)) return
    const typical = this.frames.sort((a, b) => a - b)[length >> 1]
    this.frames = []
    if (typical < (this.level ? GOOD : SMOOTH)) return
    if (this.level === this.best) this.before = typical
    if (this.level < LEVELS.length - 1) return this.change(this.level + 1)
    this.isMeasured = true
    if (typical > HOPELESS) this.leaving = 0.001
    else if (typical > this.before * 0.9) this.change(this.best)
  }
  private change(level: number) {
    const { lean } = LEVELS[level], old = this.mesh.material
    if (lean === LEVELS[this.level].lean) {
      this.level = level
      this.fit()
      return
    }
    // The old glass is drawn until the new one is compiled.
    this.isChanging = true
    const made = this.glass(lean ? LEAN : FULL), next = new Scene().add(new Mesh(this.mesh.geometry, made))
    this.renderer.compileAsync(next, this.camera).then(() => {
      this.isChanging = false
      if (this.isDisposed) return made.dispose()
      this.mesh.material = made
      old.dispose()
      this.level = level
      this.fit()
      this.draw()
    }, () => this.lost())
  }

  private step(dt: number) {
    const { x, y } = this.pointer, near = !this.leaving && this.pointer.near && (this.pressed || this.pointer.idle < BORED)
    const reach = (value: number) => Math.tanh(value * 0.8)
    const firm = this.pressed ? 1.4 : 1
    this.clock += dt
    this.pointer.idle += dt
    this.quiet = near || this.pressed ? 0 : this.quiet + dt
    this.hush = Math.max(0, this.hush - dt)
    const isFree = this.isTurning && !near && !this.pressed && !this.hush && !this.leaving && this.quiet < PATIENCE
    this.sway.goal = isFree ? 1 : 0
    if (isFree) this.stand += pace(this.stand) * this.sway.now * dt
    else if (!this.pressed || this.leaving) {
      const left = this.front() * ROUND - this.stand
      this.stand += Math.sign(left) * Math.min(Math.abs(left), COME * dt)
    }
    if (!this.drag?.far) this.yaw.goal = this.stand + (near ? reach(x) * 0.46 * firm : 0)
    this.pitch.goal = near ? reach(y) * 0.27 * firm : 0
    this.size.goal = this.pressed ? 0.93 : 1
    const steps = Math.max(1, Math.ceil(dt * 240))
    for (let i = 0; i < steps; i++) {
      if (!this.drag?.far) this.yaw.step(dt / steps)
      for (const spring of [this.pitch, this.size, this.sway, this.night]) spring.step(dt / steps)
    }
    if (this.sweep >= 0 && (this.sweep += dt / BEAM_TIME) >= 1) this.sweep = -1
    this.flash *= Math.exp(-dt * 2.6)
  }

  private draw() {
    const { at } = this, sway = this.sway.now
    light(at, Math.min(1, Math.max(0, this.night.now)))
    const turn = pose(at, this.yaw.now, this.pitch.now + Math.sin(this.clock * 0.8) * 0.07 * sway, this.size.now * (this.isSmall ? SMALL_ZOOM : 1))
    glint(at, turn)
    at.spread.value = GLASS.spread * (1 + this.flash * 2.2)
    const s = Math.max(0, this.sweep), beam = BEAM.clone().applyQuaternion(turn.invert())
    at.beam.value.set(beam.x, beam.y, beam.z, BEAM_FAR * (2 * s * s * (3 - 2 * s) - 1))
    at.beamOn.value = this.sweep < 0 ? 0 : Math.min(1, Math.sin(Math.PI * s) * 1.6)
    this.renderer.render(this.scene, this.camera)
  }

  dispose() {
    this.isDisposed = true
    this.rest()
    this.canvas.removeEventListener('webglcontextlost', this.lost)
    this.at.symbols.value.dispose()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
  }
}
