/** The crystal in front of its camera. The live version and the still pictures share it, so that one can take the place of the other. */
import { Color, DataTexture, LinearFilter, Matrix3, Matrix4, Quaternion, RGBAFormat, Vector2, Vector3, Vector4 } from 'three'
import { GLASS, GLINTS } from './shader'
import { symbolField } from './symbols'

export type Ground = 'white' | 'black'

/** The camera looks down on a corner from this angle. */
const HIGH = 0.61, AWAY = 14
const AT = new Vector3(0, Math.sin(HIGH), Math.cos(HIGH))
export const RIGHT = new Vector3(1, 0, 0), UP = new Vector3(0, Math.cos(HIGH), -Math.sin(HIGH))
const Y = new Vector3(0, 1, 0)
/** Half of what the camera sees, with room for the crystal to turn. */
const LENS = 1.582 / (AWAY - 0.35)

const PAGE = { white: new Color('#ffffff'), black: new Color('#0e0e10') }
const INK = { white: [new Color('#ffffff'), new Color('#dfe8ff')], black: [new Color('#ffffff'), new Color('#cfdcff')] }

/** How strongly the eye sees places in the spectrum, from 0 (red) to 1 (violet), as red, green and blue. */
export function spectrum(places: number[]): Vector4[] {
  const bell = (x: number, middle: number, width: number) => Math.exp(-(((x - middle) / width) ** 2))
  const seen = places.map(x => [bell(x, 0.16, 0.2) + 0.12 * bell(x, 1, 0.1), bell(x, 0.48, 0.19), bell(x, 0.84, 0.19)])
  const sum = [0, 1, 2].map(c => seen.reduce((total, s) => total + s[c], 0))
  return seen.map((s, i) => new Vector4(s[0] / sum[0], s[1] / sum[1], s[2] / sum[2], places[i] * 2 - 1))
}

/** Even places in the spectrum. */
export const places = (count: number) => Array.from({ length: count }, (_, i) => (i + 0.5) / count)

export function symbolTexture(size: number, heavier: number, small = false) {
  const texture = new DataTexture(symbolField(size, heavier, small), size, size, RGBAFormat)
  texture.minFilter = texture.magFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}

/** How much blue light stands behind the crystal on a black page. Without it most angles are black on black, the more so the smaller it is. */
const GLOW = { small: 0.42, large: 0.2 }

/** What the shader needs to know, for a crystal at rest. */
export function setup(symbols: DataTexture, places: number[], small = false) {
  return {
    size: { value: new Vector2(1, 1) },
    jitter: { value: new Vector2() },
    turn: { value: new Matrix3() },
    eye: { value: AT.clone().multiplyScalar(AWAY).addScaledVector(UP, -0.03) },
    ahead: { value: AT.clone().negate() },
    right: { value: RIGHT },
    up: { value: UP },
    lens: { value: LENS },
    night: { value: 0 },
    glow: { value: small ? GLOW.small : GLOW.large },
    spread: { value: GLASS.spread },
    inkA: { value: new Color() },
    inkB: { value: new Color() },
    page: { value: new Color() },
    gelA: { value: new Color('#6f97ff') },
    gelB: { value: new Color('#7fc4ff') },
    beamColour: { value: new Color('#5f86ff') },
    beam: { value: new Vector4(0, 1, 0, 0) },
    beamOn: { value: 0 },
    spectrum: { value: spectrum(places) },
    symbols: { value: symbols },
    glints: { value: Array.from({ length: GLINTS }, () => new Vector4()) },
  }
}
export type Setup = ReturnType<typeof setup>

/** Its own turning, in radians a second: slow while the symbols face the viewer, faster round the back. A turn takes about ten seconds. */
const SLOW = 0.28, FAST = 1.5
export const pace = (yaw: number) => SLOW + (FAST - SLOW) * (0.5 - 0.5 * Math.cos(yaw))

/** Turns the crystal. Without angles it stands on its corner line, with one symbol on each side. */
export function pose(to: Setup, yaw = 0, pitch = 0, size = 1): Quaternion {
  const turn = new Quaternion().setFromAxisAngle(RIGHT, pitch).multiply(new Quaternion().setFromAxisAngle(Y, -Math.PI / 4 + yaw))
  to.turn.value.setFromMatrix4(new Matrix4().makeRotationFromQuaternion(turn))
  to.lens.value = LENS / size
  return turn
}

/**
 * The places that can glint: the cut corners and edges of the upper half. Each has the angles from which it throws a lamp at the
 * viewer, sideways from where it faces. None is lit while the crystal stands as in the pictures.
 */
const SPOTS = [0, 1, 2, 3].flatMap(k => {
  const spot = (around: number, high: number, away: number, y: number, lamps: number[]) => {
    const a = around + (k * Math.PI) / 2
    return { at: new Vector3(Math.sin(a) * away, y, Math.cos(a) * away), out: new Vector3(Math.sin(a) * Math.cos(high), Math.sin(high), Math.cos(a) * Math.cos(high)), lamps }
  }
  return [
    spot(Math.PI / 4, 0.62, 1.31, 0.93, [-0.46, 0.62]),
    spot(0, 0.785, 0.96, 0.96, [0.3, -0.24]),
    spot(Math.PI / 4, 0, 1.33, 0.2, [0.3]),
  ]
})
const seen = new Vector3(), faced = new Vector3()

/** Finds what glints at this angle, for the way that `pose` has turned the crystal. */
export function glint(to: Setup, turn: Quaternion) {
  const lens = to.lens.value, found = SPOTS.map(({ at, out, lamps }) => {
    faced.copy(out).applyQuaternion(turn)
    const facing = faced.dot(AT), aside = Math.atan2(faced.x, faced.z)
    const bright = facing < 0.2 ? 0 : Math.max(...lamps.map(lamp => Math.exp(-(((aside - lamp) / 0.085) ** 2))))
    seen.copy(at).applyQuaternion(turn).sub(to.eye.value)
    const far = seen.dot(to.ahead.value) * lens
    return [seen.dot(RIGHT) / far, seen.dot(UP) / far, bright, 0.2 + 0.34 * bright] as const
  }).sort((a, b) => b[2] - a[2])
  to.glints.value.forEach((value, i) => value.set(...found[i]))
}

/** From a white page (0) to a black one (1). */
export function light(to: Setup, night: number) {
  to.night.value = night
  to.page.value.lerpColors(PAGE.white, PAGE.black, night)
  to.inkA.value.lerpColors(INK.white[0], INK.black[0], night)
  to.inkB.value.lerpColors(INK.white[1], INK.black[1], night)
}
