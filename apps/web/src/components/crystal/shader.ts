/**
 * The crystal: a cube with cut edges, drawn by following light through it.
 *
 * A cut cube is convex, so light inside it has exactly one way on at every wall: part leaves, the rest stays. Following that one
 * path a few walls deep gives real refraction, real inner reflections and real colour fringes, without any mesh.
 */
import { REACH } from './symbols'

/** What it is made of: cobalt glass. Lengths are in parts of half the cube. */
export const GLASS = {
  /** How much of an edge is cut, of a corner, and how round what is left is. */
  cut: 0.13, corner: 0.27, soft: 0.022,
  /** Refractive index in the middle of the spectrum, and how far its ends are from it. */
  index: 1.52, spread: 0.022,
  /** What a unit of glass takes out of red, green and blue light. */
  tint: [0.62, 0.3, 0.02],
  /** The symbols: how solid, how far below the face, how deep they go, and how much of them is left in reflections. */
  solid: 0.96, depth: 0.1, thin: 0.05, ghost: 0.22,
}
/** How many glints can shine at once. */
export const GLINTS = 4
const number = (n: number) => n.toFixed(4)

export const VERTEX = /* glsl */`
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`

const FINISH = /* glsl */`
vec3 encode(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 1e-6), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }

/** From light to a pixel that is right on the page it stands on, with the clear parts really clear. */
vec4 finish(vec4 sum) {
  vec3 bare = sum.a * page, whole = sum.rgb + bare;
  // The curve for black pages bends only the light that the crystal adds, so where there is no crystal the page keeps its colour.
  whole = mix(whole, bare + exp(-bare * 1.25) - exp(-whole * 1.25), night);
  vec3 shown = encode(clamp(whole, 0.0, 1.0));
  vec3 paper = encode(page);
  float clear = encode(vec3(clamp(sum.a, 0.0, 1.0))).x;
  vec3 room = shown / max(paper, 1e-3);
  clear = min(clear, min(room.r, min(room.g, room.b)));
  return vec4(shown - clear * paper, 1.0 - clear);
}`

export const fragment = ({ waves, walls, layers, still }: { waves: number; walls: number; layers: number; still: boolean }) => /* glsl */`
precision highp float;
precision highp sampler2D;
#define WAVES ${waves}
#define WALLS ${walls}
#define LAYERS ${layers}
#define STILL ${still ? 1 : 0}

uniform vec2 size, jitter;
uniform mat3 turn;                    // from the cube to the room
uniform vec3 eye, ahead, right, up;   // the camera, in the room
uniform float lens;
uniform float night;                  // 0: on a white page, 1: on a black one
uniform float glow;                   // blue light behind it, on a black page only
uniform float spread;
uniform vec3 inkA, inkB;              // the two tones of the symbols
uniform vec3 beamColour;
uniform vec4 beam;                    // a sheet of light: its normal in the cube, and where it is
uniform float beamOn;
uniform vec3 page;                    // linear
uniform vec3 gelA, gelB;              // the colour of the lights at the sides
uniform vec4 spectrum[WAVES];
uniform sampler2D symbols;
uniform vec4 glints[${GLINTS}];         // where on the picture, how bright, how large
out vec4 colour;

const float R2 = 0.70710678, R3 = 0.57735027;
const float cut = ${number(GLASS.cut)}, corner = ${number(GLASS.corner)}, soft = ${number(GLASS.soft)}, glass = ${number(GLASS.index)};
const float inkSolid = ${number(GLASS.solid)}, depth = ${number(GLASS.depth)}, thin = ${number(GLASS.thin)}, ghost = ${number(GLASS.ghost)};
const vec3 tint = vec3(${GLASS.tint.map(number).join(', ')});

float lamp(vec3 d, vec3 to, vec3 u, vec2 half_, float edge) {
  float k = dot(d, to);
  if (k <= 0.0) return 0.0;
  vec3 v = cross(to, u);
  vec2 at = abs(vec2(dot(d, u), dot(d, v)) / k) - half_;
  vec2 fall = 1.0 + min(at, 0.0) / half_;
  return smoothstep(edge, -edge, at.x) * smoothstep(edge, -edge, at.y) * (1.0 - 0.28 * dot(fall, fall) * 0.5);
}

/** What light comes from a direction. In alpha: how much of it is the page itself. */
vec4 studio(vec3 d) {
  float behind = dot(d, ahead);
  float side = dot(d, right);
  float height = d.y;
  // The page is a lit sheet behind the crystal. Past its edge the room is dark, which draws the edges of clear glass.
  float isPage = smoothstep(0.42, 0.66, behind + 0.10 * abs(side));
  vec3 day = mix(vec3(0.02, 0.022, 0.03), vec3(0.42, 0.44, 0.48), smoothstep(-0.9, 0.9, height));
  day += vec3(0.75) * smoothstep(-0.55, -0.98, height);
  vec3 dark = mix(vec3(0.004, 0.005, 0.008), vec3(0.03, 0.034, 0.045), smoothstep(-0.6, 1.0, height));
  float top = lamp(d, normalize(vec3(-0.25, 1.0, 0.25)), vec3(1.0, 0.25, 0.0) * 0.9701425, vec2(0.62, 0.42), 0.10);
  float left_ = lamp(d, normalize(vec3(-1.0, 0.22, 0.28)), vec3(0.0, 0.0, 1.0), vec2(0.16, 0.95), 0.05);
  float right_ = lamp(d, normalize(vec3(1.0, 0.10, 0.10)), vec3(0.0, 0.0, 1.0), vec2(0.10, 0.9), 0.04);
  float back = lamp(d, normalize(vec3(0.55, 0.35, -1.0)), vec3(1.0, 0.0, 0.55) * 0.8762, vec2(0.10, 0.75), 0.05);
  float low = lamp(d, normalize(vec3(0.1, -1.0, -0.35)), vec3(1.0, 0.1, 0.0) * 0.99503, vec2(0.7, 0.10), 0.06);
  vec3 lights = vec3(1.0) * top * mix(1.15, 1.5, night)
    + mix(vec3(1.35), gelA * 2.6, mix(0.35, 1.0, night)) * left_
    + mix(vec3(1.35), gelB * 2.6, mix(0.35, 1.0, night)) * right_
    + vec3(1.6) * back + mix(gelA, vec3(1.0), 0.5) * low * mix(0.9, 1.5, night);
  vec3 room = mix(day, dark, night) + lights;
  vec3 sky = mix(vec3(0.02, 0.07, 0.36), vec3(0.16, 0.38, 1.0), smoothstep(-0.7, 0.8, height)) * glow * night;
  return vec4(room * (1.0 - isPage) + sky, isPage);
}

float reflects(float cosIn, float from, float to) {
  float s = from / to;
  float k = 1.0 - s * s * (1.0 - cosIn * cosIn);
  if (k <= 0.0) return 1.0;
  float cosOut = sqrt(k);
  float a = (from * cosIn - to * cosOut) / (from * cosIn + to * cosOut);
  float b = (from * cosOut - to * cosIn) / (from * cosOut + to * cosIn);
  return 0.5 * (a * a + b * b);
}

/** The way out from inside, and the wall it is in. */
float leave(vec3 p, vec3 d, out vec3 n) {
  vec3 a = max(abs(d), 1e-6);
  vec3 t = (1.0 - sign(d) * p) / a;
  float near_ = t.x; n = vec3(sign(d.x), 0.0, 0.0);
  if (t.y < near_) { near_ = t.y; n = vec3(0.0, sign(d.y), 0.0); }
  if (t.z < near_) { near_ = t.z; n = vec3(0.0, 0.0, sign(d.z)); }
  float h = (2.0 - cut) * R2;
  vec3 e = (d + d.yzx) * R2, q = (p + p.yzx) * R2;
  t = (h - sign(e) * q) / max(abs(e), 1e-6);
  if (t.x < near_) { near_ = t.x; n = vec3(R2, R2, 0.0) * sign(e.x); }
  if (t.y < near_) { near_ = t.y; n = vec3(0.0, R2, R2) * sign(e.y); }
  if (t.z < near_) { near_ = t.z; n = vec3(R2, 0.0, R2) * sign(e.z); }
  e = (d - d.yzx) * R2; q = (p - p.yzx) * R2;
  t = (h - sign(e) * q) / max(abs(e), 1e-6);
  if (t.x < near_) { near_ = t.x; n = vec3(R2, -R2, 0.0) * sign(e.x); }
  if (t.y < near_) { near_ = t.y; n = vec3(0.0, R2, -R2) * sign(e.y); }
  if (t.z < near_) { near_ = t.z; n = vec3(-R2, 0.0, R2) * sign(e.z); }
  float g = (3.0 - corner) * R3;
  vec4 c = vec4(d.x + d.y + d.z, d.x + d.y - d.z, d.x - d.y + d.z, -d.x + d.y + d.z) * R3;
  vec4 o = vec4(p.x + p.y + p.z, p.x + p.y - p.z, p.x - p.y + p.z, -p.x + p.y + p.z) * R3;
  vec4 u = (g - sign(c) * o) / max(abs(c), 1e-6);
  if (u.x < near_) { near_ = u.x; n = vec3(R3) * sign(c.x); }
  if (u.y < near_) { near_ = u.y; n = vec3(R3, R3, -R3) * sign(c.y); }
  if (u.z < near_) { near_ = u.z; n = vec3(R3, -R3, R3) * sign(c.z); }
  if (u.w < near_) { near_ = u.w; n = vec3(-R3, R3, R3) * sign(c.w); }
  return max(near_, 0.0);
}

/** Cut edges are never perfectly sharp: near one, the wall leans towards its neighbour. */
vec3 rounded(vec3 p, vec3 n) {
  vec3 s = sign(p), a = abs(p);
  vec3 f = smoothstep(1.0 - soft, 1.0, a);
  vec3 e = smoothstep(-soft, 0.0, (a + a.yzx) * R2 - (2.0 - cut) * R2);
  float c = smoothstep(-soft, 0.0, (a.x + a.y + a.z) * R3 - (3.0 - corner) * R3);
  vec3 m = f + vec3(e.x + e.z, e.x + e.y, e.y + e.z) * R2 + c * R3;
  return normalize(m * s + n * 1e-3);
}

float wide;
vec2 drawn(vec3 q, bool onRight) {
  vec2 at = vec2(onRight ? -q.z : q.x, -q.y) * 0.5 + 0.5;
  if (any(lessThan(at, vec2(0.0))) || any(greaterThan(at, vec2(1.0)))) return vec2(0.0);
  vec4 field = textureLod(symbols, at, 0.0);  // plain texture() in a loop makes Direct3D compilers unroll all of it
  vec2 inside = ((onRight ? field.ba : field.rg) - 0.5) * ${(REACH * 4).toFixed(4)};
  return smoothstep(-0.5, 0.5, inside / (wide * ${still ? '1.0' : '1.9'}));
}

float grain(vec2 at) {
  vec2 cell = floor(at), part = fract(at);
  float most = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 c = vec2(i & 1, i >> 1) - step(part, vec2(0.5));
    vec2 k = fract(sin(vec2(dot(cell + c, vec2(127.1, 311.7)), dot(cell + c, vec2(269.5, 183.3)))) * 43758.5453);
    most = max(most, 1.0 - length(part - c - 0.25 - 0.5 * k) * 1.5);
  }
  return most;
}

float swell(float x) { return tanh(1.2 * x); }

/** What a stretch of light meets on its way: the symbols, and the sheet of light. */
void meet(vec3 p, vec3 d, float far, vec3 weight, float amount, inout vec3 left_, inout vec3 light) {
  if (beamOn > 0.001) {
    float fall = dot(d, beam.xyz);
    fall = (fall < 0.0 ? -1.0 : 1.0) * max(abs(fall), 0.04);
    float a = dot(p, beam.xyz) - beam.w;
    float lit = 0.07 * 0.886 * (swell((a + fall * far) / 0.07) - swell(a / 0.07)) / fall * beamOn * 0.55;
    light += weight * left_ * beamColour * lit * mix(0.5, 1.5, night);
    left_ *= exp(-(1.0 - beamColour) * lit * mix(2.4, 0.2, night));
  }
  for (int side = 0; side < 2; side++) {
    // The one that is nearer comes first.
    bool onRight = (side == 0) == (d.x > 0.0 ? p.x < p.z : p.x > p.z);
    float along = onRight ? d.x : d.z, from = onRight ? p.x : p.z;
    if (abs(along) < 1e-4) continue;
    for (int layer = 0; layer < LAYERS; layer++) {
      int k = along < 0.0 ? layer : LAYERS - 1 - layer;
      float t = (1.0 - depth - thin * float(k) / float(max(LAYERS - 1, 1)) - from) / along;
      if (t <= 0.0 || t >= far) continue;
      vec3 q = p + d * t;
      vec2 on = drawn(q, onRight);
      float a = max(on.x, on.y);
      if (a < 0.003) continue;
      // Laser engraving is a cloud of tiny cracks. They only show when the crystal is large.
      float dust = mix(1.0, 0.45 + 1.1 * grain((onRight ? q.zy : q.xy) * 95.0 + float(k) * 17.0), ${still ? '0.85' : '0.4'} * smoothstep(0.0095, 0.004, wide));
      float solid = 1.0 - pow(1.0 - clamp(inkSolid * a * amount * dust, 0.0, 0.995), 1.0 / float(LAYERS));
      float passes = beamOn * exp(-pow((dot(q, beam.xyz) - beam.w) / 0.16, 2.0));
      vec3 ink = mix(inkB, inkA, on.x / max(on.x + on.y, 1e-3));
      ink = mix(ink, beamColour * mix(1.0, 1.6, night), passes * 0.85) * (1.0 - 0.10 * float(k));
      light += weight * left_ * solid * ink;
      left_ *= 1.0 - solid;
    }
  }
}

void follow(vec3 p, vec3 d, vec3 wall, vec4 wave, inout vec3 light, inout vec3 through) {
  float index = glass + spread * wave.w;
  vec3 n = rounded(p, wall);
  if (dot(n, d) > -0.02) n = wall;
  float facing = -dot(d, n);
  float back = reflects(facing, 1.0, index);
  vec4 seen = studio(turn * reflect(d, n));
  light += wave.rgb * back * seen.rgb;
  through += wave.rgb * back * seen.a;
  vec3 left_ = vec3(1.0 - back);
  d = refract(d, n, 1.0 / index);

  for (int i = 0; i < WALLS; i++) {
    float far = leave(p, d, wall);
    meet(p, d, far, wave.rgb, i == 0 ? 1.0 : ghost, left_, light);
    left_ *= exp(-tint * far);
    p += d * far;
    n = rounded(p, wall);
    if (dot(n, d) < 0.02) n = wall;
    facing = dot(d, n);
    back = reflects(facing, index, 1.0);
    if (back < 1.0) {
      seen = studio(turn * refract(d, -n, index));
      light += wave.rgb * left_ * (1.0 - back) * seen.rgb;
      through += wave.rgb * left_ * (1.0 - back) * seen.a;
      left_ *= back;
    }
    if (max(left_.r, max(left_.g, left_.b)) < 0.004) return;
    d = reflect(d, -n);
    if (dot(d, wall) > -1e-3) d = normalize(d - wall * (dot(d, wall) + 0.02));
    p -= wall * 1e-4;
  }
  // Light that is still inside after the last wall gets the average of the room.
  light += wave.rgb * left_ * mix(vec3(0.30, 0.31, 0.34), vec3(0.035, 0.04, 0.055), night);
}

/** A cut edge that throws a lamp straight at the viewer: a white point with four thin rays. */
float glint(vec2 from, float reach) {
  vec2 d = abs(mat2(0.9781, 0.2079, -0.2079, 0.9781) * from) / reach;
  // On a white page there is less dark around it to stand out from, so everything is thicker.
  float thick = mix(26.0, 34.0, night);
  float rays = exp(-d.x * 3.2 - d.y * thick) + exp(-d.y * 3.2 - d.x * thick);
  return mix(1.6, 1.0, night) * rays + exp(-dot(d, d) * mix(70.0, 90.0, night)) + 0.22 * exp(-length(d) * mix(9.0, 6.0, night));
}

${FINISH}
void main() {
  vec2 at = (gl_FragCoord.xy + jitter - size * 0.5) / min(size.x, size.y) * 2.0;
  vec3 view = normalize(ahead + (right * at.x + up * at.y) * lens);
  vec3 p = eye * turn, d = view * turn;
  wide = max(2.0 * lens * length(eye) / min(size.x, size.y) * 1.1, 0.004);

  vec3 wall;
  bool hit = false;
  float t = 0.0;
  {
    // The way in is the last of the walls that face the ray, if it comes before the first of those that do not.
    float enter = -1e9, leave_ = 1e9;
    #define SLAB(axis, h) { vec3 ax = axis; float dn = dot(d, ax), pn = dot(p, ax); if (abs(dn) < 1e-6) { if (abs(pn) > h) leave_ = -1e9; } else { float a = (-(h) - pn) / dn, b = ((h) - pn) / dn; float lo = min(a, b), hi = max(a, b); if (lo > enter) { enter = lo; wall = -sign(dn) * ax; } leave_ = min(leave_, hi); } }
    float h = (2.0 - cut) * R2, g = (3.0 - corner) * R3;
    SLAB(vec3(1.0, 0.0, 0.0), 1.0) SLAB(vec3(0.0, 1.0, 0.0), 1.0) SLAB(vec3(0.0, 0.0, 1.0), 1.0)
    SLAB(vec3(R2, R2, 0.0), h) SLAB(vec3(0.0, R2, R2), h) SLAB(vec3(R2, 0.0, R2), h)
    SLAB(vec3(R2, -R2, 0.0), h) SLAB(vec3(0.0, R2, -R2), h) SLAB(vec3(-R2, 0.0, R2), h)
    SLAB(vec3(R3), g) SLAB(vec3(R3, R3, -R3), g) SLAB(vec3(R3, -R3, R3), g) SLAB(vec3(-R3, R3, R3), g)
    hit = enter < leave_;
    t = enter;
  }
  vec3 light = vec3(0.0), through = vec3(1.0);
  if (hit) {
    through = vec3(0.0);
    vec3 q = p + d * t;
    for (int i = 0; i < WAVES; i++) follow(q, d, wall, spectrum[i], light, through);
  }
  float clear = min(through.r, min(through.g, through.b));
  vec4 sum = vec4(light + (through - clear) * page, clear);
  #if STILL
  colour = sum;
  #else
  colour = finish(sum);
  float shine = 0.0;
  for (int i = 0; i < ${GLINTS}; i++) if (glints[i].z > 0.004) shine += glints[i].z * glint(at - glints[i].xy, glints[i].w * mix(1.35, 1.0, night));
  shine = min(shine, 1.0) * smoothstep(1.0, 0.86, max(abs(at.x), abs(at.y)));
  // White cannot shine on a white page, so rays that reach past the glass are blue there.
  vec3 star = mix(vec3(0.36, 0.55, 1.0), vec3(1.0), hit ? 1.0 : night);
  colour = mix(colour, vec4(star, 1.0), shine);
  #endif
}`

/** Turns the added up samples of a still into its pixels. */
export const RESOLVE = /* glsl */`
precision highp float;
precision highp sampler2D;
uniform sampler2D sum;
uniform float count, night;
uniform vec3 page;
out vec4 colour;
${FINISH}
void main() { colour = finish(texelFetch(sum, ivec2(gl_FragCoord.xy), 0) / count); }`
