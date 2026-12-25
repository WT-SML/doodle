// Doodle 2.0 — committed annotation shape layer (WebGL2).
//
// Scope: the *committed* non-point/point shapes that Doodle draws as static
// annotations.  The editing layer (tempShape / hoverShape / anchors) is drawn
// by doodle2/overlay.js (Canvas2D) and is NOT handled here.
//
// Supported committed shape types (v1 shape format: {id, type, pos, color}):
//   rect, circle, ellipse, line, arrow_line, point,
//   polygon, closed_path, path
//
// Rendering model
// ---------------
//  * rect / circle / ellipse / line / arrow_line / point  -> ONE instanced
//    draw call of analytic SDFs in CSS pixels.
//      - rect, ellipse: rounded-box / ellipse SDF; stroke is the |d| <= w/2
//        band -> 2 CSS px screen-constant stroke at every zoom/rotation.
//      - line, arrow_line: screen-space capsule SDF (round caps); arrow head
//        is 8.66 CSS px axial / 5 CSS px half (matches v1 generateArrowPath
//        which used 10/scale world units with a 30 deg half angle).
//      - point: filled screen-space disc of radius pointRadius CSS px.
//      - committed shapes are STROKE ONLY (fill alpha 0), like v1; points are
//        the only filled primitive.
//  * polygon / closed_path / path -> a separate instanced capsule layer, one
//    capsule per edge.  polygon & closed_path add the closing edge; path is
//    open.  Round joins and round caps are used (v1/Pixi used miter/butt by
//    default -> see report for the visual difference).
//  * camera: affine world(image px) -> CSS from cameraFromOsd
//      css = (m00*x + m01*y + tx, m10*x + m11*y + ty)
//    with rotation and mirror supported.  SDF primitives are exact for
//    similarities (OSD cameras) and for axis-aligned non-uniform scale; a
//    sheared affine is not supported for SDF shape geometry (positions still
//    follow the full matrix).
//  * DPR: canvas backing = round(css * dpr); the shader evaluates SDFs in CSS
//    px and uses `aa = 1 / (device px per CSS px)` -> a 1-device-px analytic
//    coverage ramp at both DPR1 and DPR2.  A 2 CSS px stroke is 2 device px at
//    DPR1 and 4 device px at DPR2.
//  * hidden: setHidden(id, true) -> primitive instances carry a hidden flag
//    (vertex shader collapses the quad; no fragments) and path ranges are
//    skipped by the range merger.  Hidden shapes still count in shapeCount.
//  * updates: primitive add/update/remove are O(1) bufferSubData edits
//    (28 bytes/instance: 24 B geometry + 4 B rgba).  addShapes() batches all
//    uploads into one range per buffer.  Path edge buffers are rebuilt on
//    path add/update/remove (1k x 100 pt rebuild ~ a few ms) - hidden/culling
//    only changes the draw ranges, never the buffers.
//  * culling: path shapes are culled by their world AABB against the camera
//    view AABB and merged into contiguous draw ranges (a single draw call when
//    everything is visible; 2 for one hidden shape in the middle).  Primitive
//    instances are not culled (they are tiny; avoids per-instance CPU work).
//  * WebGL context loss: preventDefault + re-init + re-upload from CPU mirrors.
//
// Public API
// ----------
//   new ShapeRenderer(canvas, { strokeWidth = 2, pointRadius = 6, defaultColor = '#FF0000' })
//   resize(cssW, cssH, dpr)
//   setCamera(cam)                 cameraFromOsd object (m00,m01,m10,m11,tx,ty)
//   addShape(shape) / addShapes(shapes)
//   updateShape(shape)
//   removeShape(shapeOrId) / removeShapes(shapesOrIds)
//   clear()
//   setHidden(id, hidden)
//   setStrokeWidth(px) / setPointRadius(px)
//   render()                       draws a frame, returns getStats()
//   getStats()
//   destroy()
//
// IDs may be numbers or strings (internally String(id)).

import { colorToRgba } from "./color.js"
import {
  AA_PAD,
  ARROW_HEAD_AXIAL,
  ARROW_HEAD_HALF,
  PRIM_GEOM_FLOATS,
  PRIM_GEOM_BYTES,
  PRIM_COLOR_BYTES,
  PRIM_INSTANCE_BYTES,
  PATH_SEG_BYTES,
  PATH_COLOR_BYTES,
  PATH_INSTANCE_BYTES,
  DEFAULT_COLOR,
  keyOf,
  isPrimitiveType,
  isPathType,
  shapeToPrimitive,
  extractPath,
  writePathEdges,
  readCamera,
  worldViewBounds,
  boundsIntersect,
} from "./shape-utils.js"

// ---------------------------------------------------------------------------
// GLSL
// ---------------------------------------------------------------------------

const PRIM_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec4 aP0;   // v1 pos (see shape-utils.js)
layout(location = 1) in vec2 aInfo; // kind, hidden
layout(location = 2) in vec4 aColor;

uniform vec2 uM0;      // css.x = dot(uM0, world) + uT.x
uniform vec2 uM1;      // css.y = dot(uM1, world) + uT.y
uniform vec2 uT;
uniform vec2 uScale;   // (sx, sy): CSS px per world px along world x / y
uniform vec2 uRot;     // (cos, sin) of the world-x axis direction in CSS
uniform vec2 uViewport; // CSS px
uniform float uHalfStroke; // CSS px
uniform float uPointRadius; // CSS px

out vec2 vCss;
flat out vec4 vA;
flat out vec4 vColor;
flat out float vKind;

const float HEAD_AXIAL = ${ARROW_HEAD_AXIAL.toFixed(2)};
const float HEAD_HALF = ${ARROW_HEAD_HALF.toFixed(2)};
const float AA_PAD = ${AA_PAD.toFixed(2)};

vec2 toCss(vec2 w) { return vec2(dot(uM0, w), dot(uM1, w)) + uT; }
vec2 rot2(vec2 p) { return vec2(uRot.x * p.x - uRot.y * p.y, uRot.y * p.x + uRot.x * p.y); }

void main() {
  float kind = aInfo.x;
  if (aInfo.y > 0.5) {
    // Hidden: collapse outside the clip volume (no fragments are produced).
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vKind = kind;
    return;
  }
  float hs = uHalfStroke;
  float pad = hs + AA_PAD;
  vec2 c01 = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1));
  vec2 p;
  vec4 va;
  if (kind < 0.5) {
    // rect: aP0 = x, y, w, h (world; normalised to w,h >= 0 by the builder)
    vec2 centreLocal = aP0.xy + aP0.zw * 0.5;
    vec2 c = toCss(centreLocal);
    vec2 hh = aP0.zw * 0.5 * uScale;
    p = c + rot2((c01 * 2.0 - 1.0) * (hh + pad));
    va = vec4(c, hh);
  } else if (kind < 1.5) {
    // circle / ellipse: aP0 = cx, cy, rx, ry
    vec2 c = toCss(aP0.xy);
    vec2 rr = aP0.zw * uScale;
    p = c + rot2((c01 * 2.0 - 1.0) * (rr + pad));
    va = vec4(c, rr);
  } else if (kind < 2.5) {
    // line: aP0 = x0, y0, x1, y1 (screen-space capsule)
    vec2 a = toCss(aP0.xy);
    vec2 b = toCss(aP0.zw);
    vec2 d = b - a;
    float len = length(d);
    vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
    vec2 nrm = vec2(-dir.y, dir.x);
    float along = mix(-pad, len + pad, c01.x);
    float across = mix(-pad, pad, c01.y);
    p = a + dir * along + nrm * across;
    va = vec4(a, b);
  } else if (kind < 3.5) {
    // arrow_line: shaft + two head wings, head size screen-constant (v1-ish)
    vec2 a = toCss(aP0.xy);
    vec2 b = toCss(aP0.zw);
    vec2 lo = min(a, b) - vec2(HEAD_AXIAL + pad);
    vec2 hi = max(a, b) + vec2(HEAD_AXIAL + pad);
    p = mix(lo, hi, c01);
    va = vec4(a, b);
  } else {
    // point: filled disc of radius pointRadius CSS px
    vec2 c = toCss(aP0.xy);
    float r = uPointRadius;
    p = c + (c01 * 2.0 - 1.0) * (r + pad);
    va = vec4(c, r, r);
  }
  vCss = p;
  vA = va;
  vColor = aColor;
  vKind = kind;
  gl_Position = vec4(p.x / uViewport.x * 2.0 - 1.0, 1.0 - p.y / uViewport.y * 2.0, 0.0, 1.0);
}
`

const PRIM_FRAG = `#version 300 es
precision highp float;

in vec2 vCss;
flat in vec4 vA;
flat in vec4 vColor;
flat in float vKind;

uniform float uDpr;       // device px per CSS px (actual canvas.width / cssW)
uniform float uHalfStroke; // CSS px
uniform vec2 uRot;        // (cos, sin) camera rotation

out vec4 outColor;

const float HEAD_AXIAL = ${ARROW_HEAD_AXIAL.toFixed(2)};
const float HEAD_HALF = ${ARROW_HEAD_HALF.toFixed(2)};

float sdRoundBox(vec2 p, vec2 b) {
  vec2 q = abs(p) - b;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0));
}

// Inigo Quilez's ellipse distance approximation (accurate near the boundary,
// which is the only place the 2px stroke band evaluates it).  rx == ry reduces
// exactly to length(p) - r, so circles share this path.
float sdEllipseApprox(vec2 p, vec2 ab) {
  float k0 = length(p / ab);
  float k1 = length(p / (ab * ab));
  if (k1 < 1e-6) return -min(ab.x, ab.y);
  return k0 * (k0 - 1.0) / k1;
}

float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
  return length(pa - ba * h);
}

void main() {
  int k = int(vKind + 0.5);
  vec2 rel = vCss - vA.xy;
  float aa = 1.0 / uDpr; // one device pixel ramp, expressed in CSS px
  float hs = uHalfStroke;
  float cov = 0.0;

  if (k == 0) {
    // rect: un-rotate into the shape's world-aligned frame
    vec2 q = vec2(uRot.x * rel.x + uRot.y * rel.y, -uRot.y * rel.x + uRot.x * rel.y);
    float d = sdRoundBox(q, vA.zw);
    if (hs > 0.0) cov = clamp(0.5 - (abs(d) - hs) / aa, 0.0, 1.0);
  } else if (k == 1) {
    if (vA.z < 1e-3 || vA.w < 1e-3) discard;
    vec2 q = vec2(uRot.x * rel.x + uRot.y * rel.y, -uRot.y * rel.x + uRot.x * rel.y);
    float d = sdEllipseApprox(q, vA.zw);
    if (hs > 0.0) cov = clamp(0.5 - (abs(d) - hs) / aa, 0.0, 1.0);
  } else if (k == 2) {
    if (hs > 0.0) {
      float d = sdSegment(vCss, vA.xy, vA.zw);
      cov = clamp(0.5 - (d - hs) / aa, 0.0, 1.0);
    }
  } else if (k == 3) {
    if (hs > 0.0) {
      vec2 a = vA.xy;
      vec2 b = vA.zw;
      vec2 ab = b - a;
      float len = length(ab);
      vec2 dir = len > 1e-4 ? ab / len : vec2(1.0, 0.0);
      vec2 nrm = vec2(-dir.y, dir.x);
      vec2 w1 = b - dir * HEAD_AXIAL + nrm * HEAD_HALF;
      vec2 w2 = b - dir * HEAD_AXIAL - nrm * HEAD_HALF;
      float d = sdSegment(vCss, a, b);
      d = min(d, min(sdSegment(vCss, b, w1), sdSegment(vCss, b, w2)));
      cov = clamp(0.5 - (d - hs) / aa, 0.0, 1.0);
    }
  } else {
    // point: filled disc (radius is screen-constant, AA is analytic)
    float d = length(rel) - vA.z;
    cov = clamp(0.5 - d / aa, 0.0, 1.0);
  }

  if (cov < 0.002) discard;
  float a = vColor.a * cov;
  outColor = vec4(vColor.rgb * a, a); // premultiplied RGBA
}
`

const PATH_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec4 aSeg;   // world x0, y0, x1, y1
layout(location = 1) in vec4 aColor;

uniform vec2 uM0;
uniform vec2 uM1;
uniform vec2 uT;
uniform vec2 uViewport;
uniform float uHalfStroke;

out vec2 vCss;
flat out vec4 vA;
flat out vec4 vColor;

const float AA_PAD = ${AA_PAD.toFixed(2)};

void main() {
  vec2 c01 = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1));
  vec2 a = vec2(dot(uM0, aSeg.xy), dot(uM1, aSeg.xy)) + uT;
  vec2 b = vec2(dot(uM0, aSeg.zw), dot(uM1, aSeg.zw)) + uT;
  vec2 d = b - a;
  float len = length(d);
  vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  float pad = uHalfStroke + AA_PAD;
  float along = mix(-pad, len + pad, c01.x);
  float across = mix(-pad, pad, c01.y);
  vec2 p = a + dir * along + nrm * across;
  vCss = p;
  vA = vec4(a, b);
  vColor = aColor;
  gl_Position = vec4(p.x / uViewport.x * 2.0 - 1.0, 1.0 - p.y / uViewport.y * 2.0, 0.0, 1.0);
}
`

const PATH_FRAG = `#version 300 es
precision highp float;

in vec2 vCss;
flat in vec4 vA;
flat in vec4 vColor;

uniform float uDpr;
uniform float uHalfStroke;
out vec4 outColor;

float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
  return length(pa - ba * h);
}

void main() {
  if (uHalfStroke <= 0.0) discard;
  float d = sdSegment(vCss, vA.xy, vA.zw);
  float aa = 1.0 / uDpr;
  float cov = clamp(0.5 - (d - uHalfStroke) / aa, 0.0, 1.0);
  if (cov < 0.002) discard;
  float a = vColor.a * cov;
  outColor = vec4(vColor.rgb * a, a);
}
`

function round3(x) {
  return Math.round(x * 1000) / 1000
}

function compileShader(gl, type, src) {
  const sh = gl.createShader(type)
  gl.shaderSource(sh, src)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh)
    gl.deleteShader(sh)
    throw new Error("ShapeRenderer shader compile failed: " + log)
  }
  return sh
}

function linkProgram(gl, vsSrc, fsSrc, uniformNames) {
  const prog = gl.createProgram()
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc)
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog)
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    gl.deleteProgram(prog)
    throw new Error("ShapeRenderer program link failed: " + log)
  }
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  const u = {}
  for (const n of uniformNames) u[n] = gl.getUniformLocation(prog, n)
  return { prog, u }
}

const PRIM_UNIFORMS = ["uM0", "uM1", "uT", "uScale", "uRot", "uViewport", "uHalfStroke", "uPointRadius", "uDpr"]
const PATH_UNIFORMS = ["uM0", "uM1", "uT", "uViewport", "uHalfStroke", "uDpr"]

const IDENTITY_CAMERA = { m00: 1, m01: 0, m10: 0, m11: 1, tx: 0, ty: 0 }

export class ShapeRenderer {
  constructor(canvas, options = {}) {
    if (!canvas) throw new Error("ShapeRenderer: a canvas is required")
    this.canvas = canvas
    this._options = options
    const sw = Number(options.strokeWidth)
    const pr = Number(options.pointRadius)
    this._strokeWidth = Number.isFinite(sw) ? Math.max(0, sw) : 2
    this._pointRadius = Number.isFinite(pr) ? Math.max(0, pr) : 6
    this._halfStroke = this._strokeWidth / 2
    this._defaultColor = options.defaultColor || DEFAULT_COLOR

    this._cssW = 0
    this._cssH = 0
    this._dpr = 1
    this._pixelRatio = 1
    this._cam = readCamera(IDENTITY_CAMERA)

    // shape state
    this._shapes = new Map() // key -> record
    this._slotToRecord = [] // primitive slot -> record (dense 0..primCount-1)
    this._primCount = 0
    this._pathRecords = [] // path shapes in insertion order (contiguous edge ranges)
    this._hiddenCount = 0
    this._hiddenPrimCount = 0

    // primitive CPU mirrors / GPU capacities
    this._primCap = 0
    this._primGeom = new Float32Array(0) // 6 floats / instance: x0,y0,x1,y1,kind,hidden
    this._primColor = new Uint8Array(0) // 4 bytes / instance

    // path CPU mirrors / GPU capacities
    this._pathCap = 0
    this._pathEnd = new Float32Array(0) // 4 floats / edge
    this._pathCol = new Uint8Array(0) // 4 bytes / edge
    this._pathEdgeCount = 0

    // accounting
    this._bufferUploads = 0
    this._bytesUploaded = 0
    this._pathRebuilds = 0
    this._lastPathRebuildMs = 0
    this._contextLost = false
    this._destroyed = false
    this._stats = {
      shapeCount: 0,
      primitiveShapes: 0,
      pathShapes: 0,
      hiddenCount: 0,
      hiddenPrimitiveCount: 0,
      primitiveInstances: 0,
      primitiveInstancesTotal: 0,
      pathInstances: 0,
      pathVertices: 0,
      pathInstancesTotal: 0,
      pathShapesDrawn: 0,
      drawCalls: 0,
      gpuBytes: 0,
      bufferUploads: 0,
      bytesUploaded: 0,
      lastRenderMs: 0,
      pathRebuilds: 0,
      lastPathRebuildMs: 0,
      strokeWidth: this._strokeWidth,
      pointRadius: this._pointRadius,
      dpr: 1,
      cssW: 0,
      cssH: 0,
      contextLost: false,
    }

    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false, // analytic AA in the shaders
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
      desynchronized: false,
    })
    if (!gl) throw new Error("ShapeRenderer: WebGL2 is not available")
    this._gl = gl
    this.gl = gl // public alias for test/debug probes (read-only use)

    this._onContextLost = (e) => {
      if (e && typeof e.preventDefault === "function") e.preventDefault()
      this._contextLost = true
      this._stats.contextLost = true
    }
    this._onContextRestored = () => {
      if (this._destroyed) return
      try {
        this._contextLost = false
        this._stats.contextLost = false
        this._initGL()
        this._restoreAfterContextLoss()
      } catch (err) {
        this._contextLost = true
        this._stats.contextLost = true
        if (typeof console !== "undefined") console.error("[ShapeRenderer] context restore failed", err)
      }
    }
    canvas.addEventListener("webglcontextlost", this._onContextLost, false)
    canvas.addEventListener("webglcontextrestored", this._onContextRestored, false)

    this._initGL()
    this._syncCounts()
  }

  // -------------------------------------------------------------------------
  // GL setup / restore
  // -------------------------------------------------------------------------

  _initGL() {
    const gl = this._gl
    this._prim = linkProgram(gl, PRIM_VERT, PRIM_FRAG, PRIM_UNIFORMS)
    this._path = linkProgram(gl, PATH_VERT, PATH_FRAG, PATH_UNIFORMS)

    const makeBuf = () => {
      const b = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, b)
      gl.bufferData(gl.ARRAY_BUFFER, 0, gl.DYNAMIC_DRAW)
      return b
    }
    this._primGeomBuf = makeBuf()
    this._primColorBuf = makeBuf()
    this._pathSegBuf = makeBuf()
    this._pathColorBuf = makeBuf()

    // primitive VAO: aP0 (vec4, 24B stride, offset 0), aInfo (vec2, offset 16),
    // aColor (RGBA u8, 4B stride) — 28 B / instance.
    const primVao = gl.createVertexArray()
    gl.bindVertexArray(primVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this._primGeomBuf)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, PRIM_GEOM_BYTES, 0)
    gl.vertexAttribDivisor(0, 1)
    gl.enableVertexAttribArray(1)
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, PRIM_GEOM_BYTES, 16)
    gl.vertexAttribDivisor(1, 1)
    gl.bindBuffer(gl.ARRAY_BUFFER, this._primColorBuf)
    gl.enableVertexAttribArray(2)
    gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, PRIM_COLOR_BYTES, 0)
    gl.vertexAttribDivisor(2, 1)
    this._primVao = primVao

    // path VAO: aSeg (vec4, 16B stride), aColor (RGBA u8, 4B stride).
    const pathVao = gl.createVertexArray()
    gl.bindVertexArray(pathVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this._pathSegBuf)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, PATH_SEG_BYTES, 0)
    gl.vertexAttribDivisor(0, 1)
    gl.bindBuffer(gl.ARRAY_BUFFER, this._pathColorBuf)
    gl.enableVertexAttribArray(1)
    gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, PATH_COLOR_BYTES, 0)
    gl.vertexAttribDivisor(1, 1)
    this._pathVao = pathVao
    gl.bindVertexArray(null)

    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.disable(gl.DITHER)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.clearColor(0, 0, 0, 0)
    gl.viewport(0, 0, this.canvas.width || 1, this.canvas.height || 1)
  }

  _restoreAfterContextLoss() {
    const gl = this._gl
    if (this._primCap > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this._primGeomBuf)
      gl.bufferData(gl.ARRAY_BUFFER, this._primGeom, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, this._primColorBuf)
      gl.bufferData(gl.ARRAY_BUFFER, this._primColor, gl.DYNAMIC_DRAW)
      this._bufferUploads += 2
      this._bytesUploaded += this._primGeom.byteLength + this._primColor.byteLength
    }
    if (this._pathCap > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this._pathSegBuf)
      gl.bufferData(gl.ARRAY_BUFFER, this._pathEnd, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, this._pathColorBuf)
      gl.bufferData(gl.ARRAY_BUFFER, this._pathCol, gl.DYNAMIC_DRAW)
      this._bufferUploads += 2
      this._bytesUploaded += this._pathEnd.byteLength + this._pathCol.byteLength
    }
    if (this._cssW > 0 && this._cssH > 0) {
      gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    }
    this._updateAccounting()
  }

  // -------------------------------------------------------------------------
  // View / resize
  // -------------------------------------------------------------------------

  resize(cssW, cssH, dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1) {
    const w = Math.max(0, Number.isFinite(+cssW) ? +cssW : 0)
    const h = Math.max(0, Number.isFinite(+cssH) ? +cssH : 0)
    const ratio = Number.isFinite(+dpr) && +dpr > 0 ? +dpr : 1
    this._cssW = w
    this._cssH = h
    this._dpr = ratio
    const pw = Math.max(1, Math.round(w * ratio))
    const ph = Math.max(1, Math.round(h * ratio))
    if (this.canvas.width !== pw) this.canvas.width = pw
    if (this.canvas.height !== ph) this.canvas.height = ph
    this._pixelRatio = w > 0 ? pw / w : ratio
    if (this._gl && !this._contextLost) this._gl.viewport(0, 0, pw, ph)
    this._stats.dpr = ratio
    this._stats.cssW = w
    this._stats.cssH = h
    return this
  }

  /** cam: {m00,m01,m10,m11,tx,ty} world(image px) -> CSS px (cameraFromOsd). */
  setCamera(cam) {
    this._cam = readCamera(cam)
    return this
  }

  /** Read-only-ish camera snapshot (for tests/debug; do not mutate). */
  getCamera() {
    return { ...this._cam }
  }

  // -------------------------------------------------------------------------
  // Stats / accounting
  // -------------------------------------------------------------------------

  _updateAccounting() {
    const st = this._stats
    st.gpuBytes = this._primCap * PRIM_INSTANCE_BYTES + this._pathCap * PATH_INSTANCE_BYTES
    st.bufferUploads = this._bufferUploads
    st.bytesUploaded = this._bytesUploaded
    st.pathRebuilds = this._pathRebuilds
    st.lastPathRebuildMs = this._lastPathRebuildMs
    st.strokeWidth = this._strokeWidth
    st.pointRadius = this._pointRadius
    st.contextLost = this._contextLost
  }

  _syncCounts() {
    let hidden = 0
    for (const rec of this._shapes.values()) if (rec.hidden) hidden++
    let hiddenPrim = 0
    for (const rec of this._slotToRecord) if (rec && rec.hidden) hiddenPrim++
    this._hiddenCount = hidden
    this._hiddenPrimCount = hiddenPrim
    const st = this._stats
    st.shapeCount = this._shapes.size
    st.primitiveShapes = this._primCount
    st.pathShapes = this._pathRecords.length
    st.hiddenCount = hidden
    st.hiddenPrimitiveCount = hiddenPrim
    st.primitiveInstancesTotal = this._primCount
    st.primitiveInstances = this._primCount - hiddenPrim
    st.pathInstancesTotal = this._pathEdgeCount
    this._updateAccounting()
  }

  getStats() {
    return { ...this._stats }
  }

  // -------------------------------------------------------------------------
  // Records & primitive capacity
  // -------------------------------------------------------------------------

  _makeRecord(shape) {
    const type = shape.type
    if (isPrimitiveType(type)) {
      const p = shapeToPrimitive(shape, { hidden: false, defaultColor: this._defaultColor })
      if (!p) return null
      const rec = {
        key: keyOf(shape.id),
        id: shape.id,
        type,
        category: "primitive",
        shape,
        hidden: false,
        slot: -1,
        geom: p.geom,
        color: p.color,
      }
      return rec
    }
    if (isPathType(type)) {
      const ex = extractPath(shape)
      if (!ex) return null
      const rgba = colorToRgba(shape.color === undefined || shape.color === null ? this._defaultColor : shape.color, colorToRgba(this._defaultColor))
      return {
        key: keyOf(shape.id),
        id: shape.id,
        type,
        category: "path",
        shape,
        hidden: false,
        pts: ex.pts,
        n: ex.n,
        closed: ex.closed,
        edgeCount: ex.edgeCount,
        bbox: ex.bbox,
        edgeStart: 0,
        color: [rgba[0], rgba[1], rgba[2], rgba[3]],
      }
    }
    return null
  }

  _ensurePrimCapacity(n) {
    if (n <= this._primCap) return false
    let cap = this._primCap || 64
    while (cap < n) cap *= 2
    const geom = new Float32Array(cap * PRIM_GEOM_FLOATS)
    geom.set(this._primGeom.subarray(0, this._primCount * PRIM_GEOM_FLOATS))
    const col = new Uint8Array(cap * 4)
    col.set(this._primColor.subarray(0, this._primCount * 4))
    this._primGeom = geom
    this._primColor = col
    this._primCap = cap
    return true
  }

  _uploadPrimAll() {
    const gl = this._gl
    gl.bindBuffer(gl.ARRAY_BUFFER, this._primGeomBuf)
    gl.bufferData(gl.ARRAY_BUFFER, this._primGeom, gl.DYNAMIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, this._primColorBuf)
    gl.bufferData(gl.ARRAY_BUFFER, this._primColor, gl.DYNAMIC_DRAW)
    this._bufferUploads += 2
    this._bytesUploaded += this._primGeom.byteLength + this._primColor.byteLength
  }

  _uploadPrimRange(slot, count) {
    if (count <= 0) return
    const gl = this._gl
    const g0 = slot * PRIM_GEOM_FLOATS
    const g1 = g0 + count * PRIM_GEOM_FLOATS
    gl.bindBuffer(gl.ARRAY_BUFFER, this._primGeomBuf)
    gl.bufferSubData(gl.ARRAY_BUFFER, g0 * 4, this._primGeom.subarray(g0, g1))
    const c0 = slot * 4
    const c1 = c0 + count * 4
    gl.bindBuffer(gl.ARRAY_BUFFER, this._primColorBuf)
    gl.bufferSubData(gl.ARRAY_BUFFER, c0, this._primColor.subarray(c0, c1))
    this._bufferUploads += 2
    this._bytesUploaded += (g1 - g0) * 4 + (c1 - c0)
  }

  _appendPrimitives(recs) {
    const n = recs.length
    if (!n) return
    const start = this._primCount
    const grew = this._ensurePrimCapacity(start + n)
    for (const rec of recs) {
      const slot = this._primCount++
      rec.slot = slot
      this._slotToRecord[slot] = rec
      const g = rec.geom
      const c = rec.color
      this._primGeom.set(g, slot * PRIM_GEOM_FLOATS)
      this._primColor.set(c, slot * 4)
      rec.geom = null
      rec.color = null // only needed during construction; updates rebuild from shape
    }
    if (grew) this._uploadPrimAll()
    else this._uploadPrimRange(start, n)
  }

  // -------------------------------------------------------------------------
  // Path geometry rebuild
  // -------------------------------------------------------------------------

  _rebuildPaths() {
    const t0 = performance.now()
    this._pathRebuilds++
    let total = 0
    for (const rec of this._pathRecords) total += rec.edgeCount
    if (total > this._pathCap) {
      let cap = this._pathCap || 256
      while (cap < total) cap *= 2
      this._pathEnd = new Float32Array(cap * 4)
      this._pathCol = new Uint8Array(cap * 4)
      this._pathCap = cap
    }
    let cursor = 0
    for (const rec of this._pathRecords) {
      rec.edgeStart = cursor
      if (rec.edgeCount > 0) {
        const written = writePathEdges(rec.pts, rec.n, rec.closed, this._pathEnd, this._pathCol, cursor, rec.color)
        cursor += written
      }
    }
    this._pathEdgeCount = cursor
    const gl = this._gl
    if (!this._contextLost) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this._pathSegBuf)
      gl.bufferData(gl.ARRAY_BUFFER, this._pathEnd, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, this._pathColorBuf)
      gl.bufferData(gl.ARRAY_BUFFER, this._pathCol, gl.DYNAMIC_DRAW)
      this._bufferUploads += 2
      this._bytesUploaded += this._pathEnd.byteLength + this._pathCol.byteLength
    }
    this._lastPathRebuildMs = round3(performance.now() - t0)
    this._stats.pathRebuilds = this._pathRebuilds
    this._stats.lastPathRebuildMs = this._lastPathRebuildMs
    this._syncCounts()
  }

  // -------------------------------------------------------------------------
  // Public mutation API
  // -------------------------------------------------------------------------

  /** Add one shape.  Returns true when a new shape was added. */
  addShape(shape) {
    return this.addShapes([shape]) > 0
  }

  /**
   * Batch add.  New primitives are written into the instance arrays and
   * uploaded with one bufferSubData range per buffer (or one bufferData when
   * capacity grows).  Path shapes rebuild the path edge buffer once.
   * Shapes whose id already exists are applied through updateShape().
   */
  addShapes(shapes) {
    if (this._destroyed || !shapes) return 0
    const list = Array.isArray(shapes) ? shapes : [shapes]
    if (!list.length) return 0
    let added = 0
    const newPrim = []
    let pathDirty = false
    for (const shape of list) {
      if (!shape || shape.id === undefined || shape.id === null) continue
      const key = keyOf(shape.id)
      if (this._shapes.has(key)) {
        this.updateShape(shape)
        continue
      }
      const rec = this._makeRecord(shape)
      if (!rec) continue
      this._shapes.set(key, rec)
      if (rec.category === "primitive") {
        newPrim.push(rec)
      } else {
        this._pathRecords.push(rec)
        pathDirty = true
      }
      added++
    }
    if (newPrim.length) this._appendPrimitives(newPrim)
    if (pathDirty) this._rebuildPaths()
    this._syncCounts()
    return added
  }

  /** Replace an existing shape (by shape.id).  Missing id -> addShape. */
  updateShape(shape) {
    if (this._destroyed || !shape || shape.id === undefined || shape.id === null) return false
    const key = keyOf(shape.id)
    const rec = this._shapes.get(key)
    if (!rec) return this.addShape(shape)
    const type = shape.type
    const category = isPathType(type) ? "path" : isPrimitiveType(type) ? "primitive" : null
    if (!category) return false
    if (category !== rec.category) {
      // Type category changed (e.g. polygon -> rect): replace, preserve hidden.
      const hidden = rec.hidden
      this._removeKey(key)
      if (isPathCategory(rec)) this._rebuildPaths()
      const ok = this.addShape(shape)
      if (ok && hidden) this.setHidden(shape.id, true)
      this._syncCounts()
      return ok
    }
    if (category === "primitive") {
      const p = shapeToPrimitive(shape, { hidden: rec.hidden, defaultColor: this._defaultColor })
      if (!p) return false
      rec.shape = shape
      rec.type = type
      const slot = rec.slot
      this._primGeom.set(p.geom, slot * PRIM_GEOM_FLOATS)
      this._primColor.set(p.color, slot * 4)
      rec.geom = null
      rec.color = null
      this._uploadPrimRange(slot, 1)
      this._syncCounts()
      return true
    }
    // path
    const ex = extractPath(shape)
    if (!ex) return false
    const rgba = colorToRgba(shape.color === undefined || shape.color === null ? this._defaultColor : shape.color, colorToRgba(this._defaultColor))
    rec.shape = shape
    rec.type = type
    rec.pts = ex.pts
    rec.n = ex.n
    rec.closed = ex.closed
    rec.edgeCount = ex.edgeCount
    rec.bbox = ex.bbox
    rec.color = [rgba[0], rgba[1], rgba[2], rgba[3]]
    this._rebuildPaths()
    return true
  }

  _removeKey(key) {
    const rec = this._shapes.get(key)
    if (!rec) return false
    this._shapes.delete(key)
    if (rec.category === "primitive") {
      const slot = rec.slot
      const last = this._primCount - 1
      if (slot !== last) {
        // swap-remove: move the last live instance into the freed slot (O(1))
        this._primGeom.copyWithin(slot * PRIM_GEOM_FLOATS, last * PRIM_GEOM_FLOATS, (last + 1) * PRIM_GEOM_FLOATS)
        this._primColor.copyWithin(slot * 4, last * 4, (last + 1) * 4)
        const moved = this._slotToRecord[last]
        moved.slot = slot
        this._slotToRecord[slot] = moved
      }
      this._slotToRecord.pop()
      this._primCount--
      if (slot !== last) this._uploadPrimRange(slot, 1)
      return true
    }
    const idx = this._pathRecords.indexOf(rec)
    if (idx >= 0) this._pathRecords.splice(idx, 1)
    return true
  }

  /** Remove one shape (shape object or id).  Returns true when removed. */
  removeShape(shapeOrId) {
    return this.removeShapes([shapeOrId]) > 0
  }

  /** Remove shapes (objects or ids).  Primitive removals are O(1) each; paths rebuild once. */
  removeShapes(shapesOrIds) {
    if (this._destroyed || !shapesOrIds) return 0
    const list = Array.isArray(shapesOrIds) ? shapesOrIds : [shapesOrIds]
    let removed = 0
    let pathDirty = false
    for (const item of list) {
      if (item === undefined || item === null) continue
      const key = typeof item === "object" ? keyOf(item.id) : keyOf(item)
      const rec = this._shapes.get(key)
      if (!rec) continue
      const wasPath = rec.category === "path"
      if (this._removeKey(key)) {
        removed++
        if (wasPath) pathDirty = true
      }
    }
    if (pathDirty) this._rebuildPaths()
    this._syncCounts()
    return removed
  }

  /** Remove every committed shape and release the GPU buffer stores (capacity -> 0). */
  clear() {
    if (this._destroyed) return
    this._shapes.clear()
    this._slotToRecord.length = 0
    this._primCount = 0
    this._primCap = 0
    this._primGeom = new Float32Array(0)
    this._primColor = new Uint8Array(0)
    this._pathRecords.length = 0
    this._pathEdgeCount = 0
    this._pathCap = 0
    this._pathEnd = new Float32Array(0)
    this._pathCol = new Uint8Array(0)
    this._hiddenCount = 0
    this._hiddenPrimCount = 0
    this._stats.pathInstances = 0
    this._stats.pathVertices = 0
    this._stats.pathShapesDrawn = 0
    this._stats.drawCalls = 0
    this._stats.primitiveInstances = 0
    this._stats.primitiveInstancesTotal = 0
    this._stats.lastRenderMs = 0
    if (this._gl && !this._contextLost) {
      // Release the GPU stores so gpuBytes reflects the now-empty scene and a
      // later, smaller scene does not inherit a previous large capacity.
      const gl = this._gl
      for (const b of [this._primGeomBuf, this._primColorBuf, this._pathSegBuf, this._pathColorBuf]) {
        gl.bindBuffer(gl.ARRAY_BUFFER, b)
        gl.bufferData(gl.ARRAY_BUFFER, 0, gl.DYNAMIC_DRAW)
      }
    }
    this._syncCounts()
  }

  /**
   * Hide/show a committed shape by id (Doodle calls this with the original id
   * while a temp copy is being edited).  Primitives: per-instance hidden flag
   * (one 24B bufferSubData; vertex shader collapses the quad).  Paths: no
   * upload; range merger skips the shape's edges.
   */
  setHidden(id, hidden) {
    if (this._destroyed || id === undefined || id === null) return false
    const key = keyOf(id)
    const rec = this._shapes.get(key)
    if (!rec) return false
    const h = !!hidden
    if (rec.hidden === h) return true
    rec.hidden = h
    if (rec.category === "primitive") {
      const slot = rec.slot
      this._primGeom[slot * PRIM_GEOM_FLOATS + 5] = h ? 1 : 0
      this._uploadPrimRange(slot, 1)
    }
    this._syncCounts()
    return true
  }

  /** Stroke width in CSS px (applies to all primitives + path capsules). */
  setStrokeWidth(px) {
    const v = Number(px)
    if (!Number.isFinite(v) || v < 0) return false
    this._strokeWidth = v
    this._halfStroke = v / 2
    this._stats.strokeWidth = v
    return true
  }

  /** Point radius in CSS px (filled committed points). */
  setPointRadius(px) {
    const v = Number(px)
    if (!Number.isFinite(v) || v < 0) return false
    this._pointRadius = v
    this._stats.pointRadius = v
    return true
  }

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  _viewBounds() {
    return worldViewBounds(this._cam, this._cssW, this._cssH, this._halfStroke + 2)
  }

  render() {
    const t0 = performance.now()
    const st = this._stats
    st.drawCalls = 0
    st.primitiveInstances = 0
    st.pathInstances = 0
    st.pathVertices = 0
    st.pathShapesDrawn = 0
    if (this._destroyed || this._contextLost) {
      st.lastRenderMs = round3(performance.now() - t0)
      return this.getStats()
    }
    const gl = this._gl
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    if (this._cssW <= 0 || this._cssH <= 0 || this._shapes.size === 0) {
      st.lastRenderMs = round3(performance.now() - t0)
      return this.getStats()
    }

    const cam = this._cam
    let draws = 0
    let pathInstances = 0
    let pathShapesDrawn = 0

    // ---------- path layer (drawn first; big shapes below primitives) ----------
    if (this._pathRecords.length > 0 && this._pathEdgeCount > 0) {
      const bounds = this._viewBounds()
      gl.useProgram(this._path.prog)
      // Row vectors: css.x = m00*x + m01*y + tx = dot(uM0, world) + tx
      gl.uniform2f(this._path.u.uM0, cam.m00, cam.m01)
      gl.uniform2f(this._path.u.uM1, cam.m10, cam.m11)
      gl.uniform2f(this._path.u.uT, cam.tx, cam.ty)
      gl.uniform2f(this._path.u.uViewport, this._cssW, this._cssH)
      gl.uniform1f(this._path.u.uHalfStroke, this._halfStroke)
      gl.uniform1f(this._path.u.uDpr, this._pixelRatio)
      gl.bindVertexArray(this._pathVao)

      let runStart = -1
      let runCount = 0
      const flush = () => {
        if (runCount <= 0) return
        gl.bindBuffer(gl.ARRAY_BUFFER, this._pathSegBuf)
        gl.vertexAttribPointer(0, 4, gl.FLOAT, false, PATH_SEG_BYTES, runStart * PATH_SEG_BYTES)
        gl.bindBuffer(gl.ARRAY_BUFFER, this._pathColorBuf)
        gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, PATH_COLOR_BYTES, runStart * PATH_COLOR_BYTES)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, runCount)
        draws++
        pathInstances += runCount
        runStart = -1
        runCount = 0
      }

      for (const rec of this._pathRecords) {
        if (rec.edgeCount <= 0) continue
        const drawable = !rec.hidden && (bounds === null || (rec.bbox && boundsIntersect(rec.bbox, bounds)))
        if (!drawable) {
          flush()
          continue
        }
        pathShapesDrawn++
        if (runCount > 0 && rec.edgeStart === runStart + runCount) {
          runCount += rec.edgeCount
        } else {
          flush()
          runStart = rec.edgeStart
          runCount = rec.edgeCount
        }
      }
      flush()
    }

    // ---------- primitive layer (one instanced draw call) ----------
    const visPrim = this._primCount - this._hiddenPrimCount
    if (this._primCount > 0 && visPrim > 0) {
      gl.useProgram(this._prim.prog)
      gl.uniform2f(this._prim.u.uM0, cam.m00, cam.m01)
      gl.uniform2f(this._prim.u.uM1, cam.m10, cam.m11)
      gl.uniform2f(this._prim.u.uT, cam.tx, cam.ty)
      gl.uniform2f(this._prim.u.uScale, cam.sx, cam.sy)
      gl.uniform2f(this._prim.u.uRot, cam.cos, cam.sin)
      gl.uniform2f(this._prim.u.uViewport, this._cssW, this._cssH)
      gl.uniform1f(this._prim.u.uHalfStroke, this._halfStroke)
      gl.uniform1f(this._prim.u.uPointRadius, this._pointRadius)
      gl.uniform1f(this._prim.u.uDpr, this._pixelRatio)
      gl.bindVertexArray(this._primVao)
      // Hidden instances stay in the buffer but are collapsed in the vertex shader.
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this._primCount)
      draws++
    }
    gl.bindVertexArray(null)

    st.drawCalls = draws
    st.pathInstances = pathInstances
    st.pathVertices = pathInstances * 4
    st.pathShapesDrawn = pathShapesDrawn
    st.primitiveInstances = visPrim
    st.lastRenderMs = round3(performance.now() - t0)
    return this.getStats()
  }

  // -------------------------------------------------------------------------
  // Tear-down
  // -------------------------------------------------------------------------

  destroy() {
    if (this._destroyed) return
    this._destroyed = true
    try {
      this.canvas.removeEventListener("webglcontextlost", this._onContextLost, false)
      this.canvas.removeEventListener("webglcontextrestored", this._onContextRestored, false)
    } catch {}
    const gl = this._gl
    if (gl) {
      try {
        gl.deleteBuffer(this._primGeomBuf)
        gl.deleteBuffer(this._primColorBuf)
        gl.deleteBuffer(this._pathSegBuf)
        gl.deleteBuffer(this._pathColorBuf)
        gl.deleteVertexArray(this._primVao)
        gl.deleteVertexArray(this._pathVao)
        gl.deleteProgram(this._prim.prog)
        gl.deleteProgram(this._path.prog)
      } catch {}
    }
    this._shapes.clear()
    this._pathRecords.length = 0
    this._slotToRecord.length = 0
    this._primCount = 0
    this._pathEdgeCount = 0
    this._primCap = 0
    this._pathCap = 0
    this._primGeom = new Float32Array(0)
    this._primColor = new Uint8Array(0)
    this._pathEnd = new Float32Array(0)
    this._pathCol = new Uint8Array(0)
    this._syncCounts()
  }
}

function isPathCategory(rec) {
  return rec && rec.category === "path"
}

export default ShapeRenderer
