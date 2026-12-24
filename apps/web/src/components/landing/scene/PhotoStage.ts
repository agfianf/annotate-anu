/**
 * The photos of the landing page in 3D: they float around the words, settle into the grid, and one of them opens in the
 * canvas. `field.ts` says where they go; this file moves them there and draws them. All of them are one instanced mesh.
 */
import {
  Color, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, LinearMipmapLinearFilter, Mesh, NoColorSpace,
  PerspectiveCamera, PlaneGeometry, Scene, ShaderMaterial, type Texture, TextureLoader, Vector2, WebGLRenderer,
} from 'three'
import { type Box, clamp, farAway, inFront, inRows, isBehind, mix, type Place, seeded, smooth } from './field'
import { PHOTOS, SHEET } from './photos'
import { OPENS, type Stage, type StageEvents, type StageOptions } from './stage'

const FOV = 36
const LAYERS = 3
const RATIOS = PHOTOS.map(photo => photo.width / photo.height)
/** What moves on a spring, for every photo and in both arrangements. */
const X = 0, Y = 1, WIDTH = 2, DEPTH = 3, TIP = 4, LEAN = 5, TURN = 6, SHOW = 7, COLOUR = 8, BLUR = 9, PARTS = 10

const CARD = {
  vertexShader: /* glsl */`
    attribute vec4 rect;
    attribute vec3 place;
    attribute vec2 size;
    attribute vec3 turns;   // tip, lean, turn
    attribute vec4 look;    // shown, coloured, labelled, lift of what is labelled
    attribute vec4 more;    // layer (0 shadow, 1 photo, 2 what is labelled), blur, bend, shadow
    varying vec2 vAt;       // from the middle of the photo, in pixels
    varying vec2 vSize;
    varying vec4 vRect;
    varying vec4 vLook;
    varying vec4 vMore;
    void main() {
      vRect = rect; vLook = look; vMore = more; vSize = size;
      float isShadow = step(more.x, 0.5);
      float room = isShadow * size.x * 0.24;
      vAt = position.xy * (size + 2.0 * room);
      vec2 share = vAt / size * 2.0;
      vec3 at = vec3(vAt, more.z * size.x * (share.x * share.x - 0.33) + step(1.5, more.x) * look.w);
      vec3 s = sin(turns), c = cos(turns);
      at = vec3(at.x, at.y * c.x - at.z * s.x, at.y * s.x + at.z * c.x);
      at = vec3(at.x * c.y + at.z * s.y, at.y, -at.x * s.y + at.z * c.y);
      at = vec3(at.x * c.z - at.y * s.z, at.x * s.z + at.y * c.z, at.z);
      at.y -= isShadow * size.y * 0.13;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(place + at, 1.0);
    }`,
  fragmentShader: /* glsl */`
    uniform sampler2D photos, labels;
    uniform vec3 accent, page;
    uniform vec2 sheet;
    uniform float corner;
    varying vec2 vAt, vSize;
    varying vec4 vRect, vLook, vMore;

    float card(vec2 at, vec2 middle, float r) { vec2 q = abs(at) - middle + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
    // How far inside an outline this is, in pixels of the sheet. Below 0 is outside.
    float inside(vec2 at) { return (texture2D(labels, at).r - 0.5) * 32.0; }

    void main() {
      float r = min(corner, vSize.y * 0.14);
      if (vMore.x < 0.5) {
        float soft = vSize.x * 0.2;
        float dark = 1.0 - smoothstep(-soft, soft, card(vAt, vSize * 0.5 - soft * 0.42, r));
        gl_FragColor = vec4(vec3(0.05, 0.06, 0.1), 1.0) * dark * vMore.w * vLook.x;
        return;
      }
      float edge = card(vAt, vSize * 0.5, r);
      float line = fwidth(edge);
      float soft = max(line * 0.5, vMore.y * 2.4);
      float shape = 1.0 - smoothstep(-soft, soft, edge);
      // A photo further away fades into the colour of the page. It does not get see-through, or those behind it would show.
      float solid = shape * smoothstep(0.0, 0.16, vLook.x);
      if (solid < 0.004) discard;

      vec2 part = vAt / vSize + 0.5;
      vec2 at = vRect.xy + part * vRect.zw;
      float grain = length(fwidth(at * sheet)) * 0.7;
      vec3 colour = texture2D(photos, at, vMore.y * 1.3).rgb;
      colour = mix(vec3(dot(colour, vec3(0.3, 0.59, 0.11))), colour, vLook.y);

      // The labels appear where a line has passed, from the left to the right.
      float passed = vLook.z * 1.3 - part.x * 0.94 - part.y * 0.1;
      float on = smoothstep(0.0, 0.16, passed);
      float depth = inside(at);

      if (vMore.x < 1.5) {
        // What is labelled stands above the photo, so it throws a shadow on it.
        float under = smoothstep(-5.0, 9.0, inside(at + vec2(0.0, vRect.w * 0.022)));
        colour *= 1.0 - 0.42 * under * on * step(0.01, vLook.w);
        float busy = smoothstep(0.0, 0.06, vLook.z) * smoothstep(1.0, 0.86, vLook.z);
        colour = mix(colour, accent, busy * exp(-abs(passed) * 60.0) * 0.9);
        colour += accent * busy * exp(-max(passed, 0.0) * 9.0) * step(0.0, passed) * 0.3;
        // Photos with a white background need an edge on a white page, and dark ones on a black page.
        colour = mix(colour, 1.0 - page, 0.1 * smoothstep(-line * 1.6, -line * 0.6, edge) * (1.0 - vMore.y));
        gl_FragColor = vec4(mix(page, min(colour, 1.0), vLook.x), 1.0) * solid;
        return;
      }
      float thick = max(0.6, grain * 0.8);
      float body = smoothstep(-grain, grain, depth);
      float halo = smoothstep(-thick * 2.2 - grain, -thick * 2.2 + grain, depth);
      float rim = 1.0 - smoothstep(thick - grain * 0.5, thick + grain * 0.5, abs(depth));
      colour = mix(vec3(1.0), mix(colour, accent, 0.3), body);
      colour = mix(colour, accent, rim);
      float alpha = max(body, halo * 0.55) * on * solid;
      if (alpha < 0.004) discard;
      gl_FragColor = vec4(mix(page, colour, vLook.x), 1.0) * alpha;
    }`,
}

const plain = (texture: Texture, anisotropy: number) => {
  texture.colorSpace = NoColorSpace
  texture.minFilter = LinearMipmapLinearFilter
  texture.magFilter = LinearFilter
  texture.anisotropy = anisotropy
  return texture
}

/** One arrangement of all photos: where each is now, how fast it moves, and where it is going. */
class Arrangement {
  now = new Float64Array(PHOTOS.length * PARTS)
  speed = new Float64Array(PHOTOS.length * PARTS)
  goal = new Float64Array(PHOTOS.length * PARTS)
  /** Seconds until a photo starts to move, so that they do not all go at once. */
  wait = new Float64Array(PHOTOS.length)

  aim(photo: number, place: Place, show: number, colour: number, blur: number, wait = 0) {
    this.goal.set([place.x, place.y, place.width, place.z, place.tip, place.lean, place.turn, show, colour, blur], photo * PARTS)
    this.wait[photo] = wait
  }

  arrive() {
    this.now.set(this.goal)
    this.speed.fill(0)
    this.wait.fill(0)
  }

  step(dt: number, stiff: number) {
    const steps = Math.max(1, Math.ceil(dt * 120))
    const h = dt / steps
    for (let photo = 0; photo < PHOTOS.length; photo++) {
      if ((this.wait[photo] -= dt) > 0) continue
      for (let i = photo * PARTS; i < (photo + 1) * PARTS; i++) {
        const part = i % PARTS
        // Places overshoot a little; how a photo looks does not.
        const damping = part < SHOW ? 0.8 : 1
        for (let n = 0; n < steps; n++) {
          this.speed[i] += (stiff * stiff * (this.goal[i] - this.now[i]) - 2 * damping * stiff * this.speed[i]) * h
          this.now[i] += this.speed[i] * h
        }
      }
    }
  }
}

export class PhotoStage implements Stage {
  private events: StageEvents
  private options: StageOptions
  private renderer: WebGLRenderer
  private scene = new Scene()
  private camera = new PerspectiveCamera(FOV, 1, 10, 9000)
  private mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>

  private floating = new Arrangement()
  private grid = new Arrangement()
  /** How much of its labels each photo shows, and how long until they start. */
  private labelled = new Float64Array(PHOTOS.length)
  private labelWait = new Float64Array(PHOTOS.length)
  private raised = new Float64Array(PHOTOS.length)
  private phase = PHOTOS.map((_, i) => seeded(90 + i)() * Math.PI * 2)

  private width = 1
  private height = 1
  private words: Box = { left: 0, top: 0, width: 1, height: 1 }
  private rows: Box = { left: 0, top: 0, width: 1, height: 1 }
  private board: Box = { left: 0, top: 0, width: 1, height: 1 }
  private far: Place[] = []
  private answer: number[] | null = null

  /** Where the page is, and where the photos are on their way there. */
  private wanted = { rows: 0, open: 0 }
  private at = { rows: 0, open: 0 }
  private pointer = { x: 0, y: 0, inside: false }
  private pointed: number | null = null
  private sway = { x: 0, y: 0 }
  private spots: Place[] = []

  private clock = 0
  private drift = 0
  private pace = 1
  private playing = true
  private running = true
  private ready = false
  private started = false
  private disposed = false
  private last = 0
  private raf = 0

  constructor(canvas: HTMLCanvasElement, events: StageEvents, options: StageOptions) {
    this.events = events
    this.options = options
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: false, powerPreference: 'high-performance' })
    this.renderer.setClearColor(0, 0)

    const geometry = new InstancedBufferGeometry()
    const sheet = new PlaneGeometry(1, 1, 14, 1)
    geometry.index = sheet.index
    geometry.setAttribute('position', sheet.getAttribute('position'))
    for (const [name, size] of [['rect', 4], ['place', 3], ['size', 2], ['turns', 3], ['look', 4], ['more', 4]] as const) {
      geometry.setAttribute(name, new InstancedBufferAttribute(new Float32Array(PHOTOS.length * LAYERS * size), size))
    }
    this.mesh = new Mesh(geometry, new ShaderMaterial({
      ...CARD,
      // Drawn from the farthest to the nearest, so no depth is needed.
      transparent: true, premultipliedAlpha: true, depthTest: false, depthWrite: false,
      uniforms: {
        photos: { value: null }, labels: { value: null },
        accent: { value: new Color().setStyle('#2b5cff', NoColorSpace) },
        page: { value: new Color().setStyle(options.dark ? '#0e0e10' : '#ffffff', NoColorSpace) },
        sheet: { value: new Vector2(SHEET.width, SHEET.height) },
        corner: { value: 14 },
      },
    }))
    this.mesh.frustumCulled = false
    this.scene.add(this.mesh)
    void this.load()
  }

  private async load() {
    const loader = new TextureLoader()
    const [photos, labels] = await Promise.all([loader.loadAsync(this.options.light ? SHEET.small : SHEET.src), loader.loadAsync(SHEET.labels)])
    if (this.disposed) {
      photos.dispose()
      labels.dispose()
      return
    }
    const { uniforms } = this.mesh.material
    const sharp = Math.min(8, this.renderer.capabilities.getMaxAnisotropy())
    uniforms.photos.value = plain(photos, sharp)
    uniforms.labels.value = plain(labels, 4)
    this.renderer.initTexture(photos)
    this.renderer.initTexture(labels)
    this.ready = true
    this.last = performance.now()
    this.begin()
    this.events.onReady()
  }

  /** The photos come from far behind the words. */
  private begin() {
    if (!this.ready || this.started || this.width < 2) return
    this.started = true
    this.aim(false)
    this.at = { ...this.wanted }
    this.grid.arrive()
    if (this.options.still) {
      this.floating.arrive()
      this.finishLabels()
      this.draw(0)
      return
    }
    const random = seeded(3)
    for (let photo = 0; photo < PHOTOS.length; photo++) {
      const i = photo * PARTS
      const front = this.floating.goal[i + BLUR] < 0.5
      this.floating.now.set(this.floating.goal.subarray(i, i + PARTS), i)
      this.floating.now[i + X] = mix(this.width / 2, this.floating.goal[i + X], 0.72)
      this.floating.now[i + Y] = mix(this.height / 2, this.floating.goal[i + Y], 0.72)
      this.floating.now[i + WIDTH] *= 0.25
      this.floating.now[i + DEPTH] = -2600
      this.floating.now[i + TURN] = (random() - 0.5) * 1.6
      this.floating.now[i + SHOW] = 0
      this.floating.wait[photo] = front ? 0.25 + random() * 0.45 : random() * 0.4
      this.labelWait[photo] = this.floating.wait[photo] + 0.75
    }
    this.draw(0)
    if (this.running) this.loop()
  }

  setBoxes(size: { width: number; height: number }, words: Box, rows: Box, board: Box) {
    this.width = Math.max(1, size.width)
    this.height = Math.max(1, size.height)
    this.words = words
    this.rows = rows
    this.board = board
    // The number of pixels is capped, so that a 4K or ultrawide monitor does not draw four times as many.
    const most = Math.sqrt((this.options.light ? 2.1e6 : 6.5e6) / (this.width * this.height))
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2, Math.max(0.75, most)))
    this.renderer.setSize(this.width, this.height, false)
    this.mesh.material.uniforms.corner.value = clamp(this.width * 0.0098, 9, 26)
    this.far = farAway(size, words, RATIOS)
    if (!this.started) return this.begin()
    this.aim(false)
    this.floating.arrive()
    this.grid.arrive()
    this.draw(0)
  }

  setAnswer(photos: number[] | null) {
    this.answer = photos
    if (!this.started) return
    this.aim(true)
    if (this.options.still) {
      this.floating.arrive()
      this.grid.arrive()
      this.finishLabels()
      this.draw(0)
    }
  }

  /** Says for both arrangements where every photo belongs with the current answer. */
  private aim(oneByOne: boolean) {
    const size = { width: this.width, height: this.height }
    const front = inFront(size, this.words, (this.answer ?? []).map(photo => RATIOS[photo]))
    const rows = inRows(this.rows, RATIOS, this.answer?.length ? this.answer : null)
    PHOTOS.forEach((_, photo) => {
      const turn = this.answer?.indexOf(photo) ?? -1
      const fits = turn >= 0
      const wait = oneByOne ? (fits ? turn * 0.055 : (photo % 9) * 0.02) : 0
      const place = fits ? front[turn] : null
      if (place) this.floating.aim(photo, place, 1, 1, 0, wait)
      else this.floating.aim(photo, this.far[photo], isBehind(this.far[photo], front) ? 0 : fits ? 0.75 : 0.42, 1, fits ? 0.4 : 1, wait)
      const all = !this.answer
      this.grid.aim(photo, rows[photo], all || fits ? 1 : 0.2, all || fits ? 1 : 0, 0, wait * 0.6)
      if (oneByOne) this.labelWait[photo] = fits ? wait + 0.4 : 0
    })
  }

  private wantsLabels(photo: number) { return !!this.answer?.includes(photo) || photo === this.pointed }
  private finishLabels() { PHOTOS.forEach((_, photo) => { this.labelled[photo] = this.wantsLabels(photo) ? 1 : 0 }) }

  setProgress(rows: number, open: number) {
    const cut = (value: number) => (this.options.still ? Math.round(value) : value)
    this.wanted = { rows: cut(clamp(rows)), open: cut(clamp(open)) }
    if (this.options.still && this.started) {
      this.at = { ...this.wanted }
      this.draw(0)
    }
  }

  setPointer(x: number, y: number, inside: boolean) {
    this.pointer = { x, y, inside }
    if (this.options.still && this.started) {
      this.point()
      this.finishLabels()
      this.draw(0)
    }
  }

  setRunning(running: boolean) {
    if (running === this.running) return
    this.running = running
    cancelAnimationFrame(this.raf)
    this.last = performance.now()
    if (running && this.started) this.loop()
  }

  setPlaying(playing: boolean) { this.playing = playing }

  private loop = () => {
    if (!this.running || this.disposed || this.options.still) return
    this.raf = requestAnimationFrame(this.loop)
    const now = performance.now()
    const passed = Math.min(0.05, (now - this.last) / 1000)
    this.last = now
    // With the photo open in the canvas nothing here moves.
    if (this.at.open > 0.9995 && this.wanted.open === 1) return
    this.draw(passed)
  }

  private point() {
    const { x, y, inside } = this.pointer
    let found: number | null = null
    if (inside && this.at.open < 0.05 && (this.clock > 1.6 || this.options.still)) {
      let nearest = -Infinity
      this.spots.forEach((spot, photo) => {
        const more = photo === this.pointed ? 8 : 0
        if (Math.abs(x - spot.x) < spot.width / 2 + more && Math.abs(y - spot.y) < spot.height / 2 + more && spot.z > nearest && this.look(photo, SHOW) > 0.1) {
          nearest = spot.z
          found = photo
        }
      })
    }
    if (found !== this.pointed) {
      this.pointed = found
      this.events.onPoint(found)
    }
  }

  private look(photo: number, part: number) {
    return mix(this.floating.now[photo * PARTS + part], this.grid.now[photo * PARTS + part], this.at.rows)
  }

  private step(dt: number) {
    this.clock += dt
    const ease = (speed: number) => 1 - Math.exp(-dt * speed)
    this.pace += ((this.playing ? 1 : 0) - this.pace) * ease(4)
    this.drift += dt * this.pace
    // A wheel scrolls in steps; the photos follow smoothly.
    for (const key of ['rows', 'open'] as const) {
      this.at[key] += (this.wanted[key] - this.at[key]) * ease(11)
      if (Math.abs(this.at[key] - this.wanted[key]) < 0.0004) this.at[key] = this.wanted[key]
    }
    const inside = this.pointer.inside && this.playing
    this.sway.x += ((inside ? (this.pointer.x / this.width) * 2 - 1 : 0) - this.sway.x) * ease(3)
    this.sway.y += ((inside ? (this.pointer.y / this.height) * 2 - 1 : 0) - this.sway.y) * ease(3)
    this.floating.step(dt, 5.4)
    this.grid.step(dt, 8)
    this.point()
    for (let photo = 0; photo < PHOTOS.length; photo++) {
      this.raised[photo] += ((photo === this.pointed ? 1 : 0) - this.raised[photo]) * ease(photo === this.pointed ? 11 : 7)
      if (this.wantsLabels(photo)) {
        if ((this.labelWait[photo] -= dt) <= 0) this.labelled[photo] = Math.min(1, this.labelled[photo] + dt / 0.95)
      } else this.labelled[photo] = Math.max(0, this.labelled[photo] - dt / 0.28)
    }
  }

  private draw(dt: number) {
    if (this.disposed || !this.ready) return
    if (dt) this.step(dt)
    const { rows, open } = this.at
    const { pointed, width, height } = this
    const opened = smooth(0, 1, open)
    const away = height / 2 / Math.tan((FOV * Math.PI) / 360)
    const calm = 1 - rows * 0.75

    this.spots = PHOTOS.map((_, photo) => {
      const i = photo * PARTS
      const a = this.floating.now
      const b = this.grid.now
      // The photos on the left leave first.
      const early = clamp((a[i + X] / width) * 0.28, 0, 0.28)
      const t = smooth(early, early + 0.72, rows)
      const float = 1 - t
      const near = smooth(-500, 60, a[i + DEPTH])
      const move = this.drift * (0.45 + near * 0.25) + this.phase[photo]
      const arc = Math.sin(Math.PI * t)
      const spot: Place = {
        x: mix(a[i + X], b[i + X], t) + Math.sin(move * 0.9) * (3 + near * 5) * float,
        y: mix(a[i + Y], b[i + Y], t) + Math.cos(move * 1.1) * (4 + near * 7) * float,
        width: mix(a[i + WIDTH], b[i + WIDTH], t),
        height: 0,
        z: mix(a[i + DEPTH], 0, t) + arc * (90 + (photo % 5) * 26) + this.raised[photo] * 46,
        tip: mix(a[i + TIP], 0, t) + Math.sin(move * 0.8) * 0.045 * float - arc * 0.35,
        lean: mix(a[i + LEAN], 0, t) + Math.cos(move * 0.7) * 0.06 * float + arc * 0.4 * (a[i + X] < width / 2 ? 1 : -1),
        turn: mix(a[i + TURN], 0, t) + Math.sin(move * 0.6) * 0.012 * float,
      }
      if (photo === OPENS) {
        const { board } = this
        const up = Math.sin(Math.PI * opened)
        spot.x = mix(spot.x, board.left + board.width / 2, opened)
        spot.y = mix(spot.y, board.top + board.height / 2, opened)
        spot.width = mix(spot.width, board.width, opened)
        spot.z += up * 180
        spot.lean += up * -0.28
        spot.tip += up * 0.12
      } else if (opened > 0) {
        spot.x += (spot.x - width / 2) * opened * 0.12
        spot.y += (spot.y - height / 2) * opened * 0.12
        spot.width *= 1 - opened * 0.18
        spot.z -= opened * 420
      }
      if (this.raised[photo] > 0.001) {
        const up = this.raised[photo]
        spot.width *= 1 + up * 0.05
        spot.height = spot.width / RATIOS[photo]
        if (photo === pointed) {
          spot.lean = mix(spot.lean, ((this.pointer.x - spot.x) / spot.width) * 0.5, up)
          spot.tip = mix(spot.tip, ((this.pointer.y - spot.y) / spot.height) * 0.4, up)
        }
      }
      spot.height = spot.width / RATIOS[photo]
      return spot
    })

    this.camera.aspect = width / height
    this.camera.near = 20
    this.camera.far = away + 6000
    this.camera.position.set(this.sway.x * 46 * calm * (1 - opened), -this.sway.y * 34 * calm * (1 - opened), away)
    this.camera.lookAt(0, 0, 0)
    this.camera.updateProjectionMatrix()

    const { geometry } = this.mesh
    const [rect, place, size, turns, look, more] = ['rect', 'place', 'size', 'turns', 'look', 'more'].map(name => geometry.getAttribute(name) as InstancedBufferAttribute)
    const order = this.spots.map((_, photo) => photo).sort((a, b) => (a === OPENS && open > 0 ? 1 : b === OPENS && open > 0 ? -1 : this.spots[a].z - this.spots[b].z))
    order.forEach((photo, turn) => {
      const spot = this.spots[photo]
      const { left, top, width: wide, height: high } = PHOTOS[photo]
      const i = photo * PARTS
      const t = smooth(0.1, 0.9, rows)
      const part = (which: number) => mix(this.floating.now[i + which], this.grid.now[i + which], t)
      const up = this.raised[photo]
      const isOpening = photo === OPENS
      const show = isOpening ? mix(part(SHOW), 1, smooth(0, 0.3, open)) : Math.max(part(SHOW), up) * (1 - smooth(0.05, 0.6, open))
      const colour = isOpening ? mix(part(COLOUR), 1, smooth(0, 0.3, open)) : Math.max(part(COLOUR), up)
      const label = isOpening ? Math.max(this.labelled[photo], smooth(0.1, 0.7, open)) : this.labelled[photo]
      const blur = part(BLUR) * (1 - up)
      const near = clamp((spot.z + 60) / 160)
      const shadow = (mix(0.3, 0.05, t) + up * 0.16 + Math.sin(Math.PI * opened) * (isOpening ? 0.3 : 0)) * near * (isOpening ? 1 - smooth(0.8, 1, open) : 1)
      const bend = clamp(this.floating.speed[i + X] * 0.00016, -0.16, 0.16) * (1 - t) + Math.sin(Math.PI * t) * 0.07 + (isOpening ? Math.sin(Math.PI * opened) * 0.06 : 0)
      const lift = spot.width * mix(0.055, 0, t) * (isOpening ? 1 - opened : 1) * label
      // `field.ts` says how large a photo shows, so one that is nearer is made smaller by as much.
      const k = (away - spot.z) / away
      for (let layer = 0; layer < LAYERS; layer++) {
        const n = turn * LAYERS + layer
        rect.setXYZW(n, left / SHEET.width, 1 - (top + high) / SHEET.height, wide / SHEET.width, high / SHEET.height)
        place.setXYZ(n, (spot.x - width / 2) * k, (height / 2 - spot.y) * k, spot.z)
        size.setXY(n, spot.width * k, spot.height * k)
        turns.setXYZ(n, spot.tip, spot.lean, spot.turn)
        look.setXYZW(n, clamp(show), clamp(colour), clamp(label), lift)
        more.setXYZW(n, layer, clamp(blur), bend, clamp(shadow))
      }
    })
    for (const attribute of [rect, place, size, turns, look, more]) attribute.needsUpdate = true
    geometry.instanceCount = PHOTOS.length * LAYERS
    const at = pointed === null ? null : this.spots[pointed]
    this.events.onFrame(rows, open, at && { x: at.x, y: at.y - at.height / 2 })
    this.renderer.render(this.scene, this.camera)
  }

  dispose() {
    this.disposed = true
    cancelAnimationFrame(this.raf)
    const { geometry, material } = this.mesh
    geometry.dispose()
    material.dispose()
    for (const name of ['photos', 'labels']) (material.uniforms[name].value as Texture | null)?.dispose()
    this.renderer.dispose()
    // Browsers allow only a few live contexts, and this page can be opened and left many times.
    this.renderer.forceContextLoss()
  }
}
