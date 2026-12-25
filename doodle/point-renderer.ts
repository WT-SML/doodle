// Doodle — WebGL2 read-only point-cloud renderer (instanced SDF quads + LOD).
//
// Public API (used by doodle.js / the Doodle facade):
//
//   const r = new PointCloudRenderer(canvas, {
//     pointSize: 4, density: true, densityK: 0.2, densityMax: 2,
//     lodThresholdPx: 13, lod: true,            // lod:false -> start in exact mode
//     rings: true,                                // optional hover/selection rings
//     onContextLost, onContextRestored
//   })
//   r.resize(cssW, cssH, dpr)
//   r.setCamera(cam)          // affine {m00,m01,m10,m11,tx,ty} from camera.js (cameraFromOsd)
//   const up = r.setDataset(dataset)   // -> {uploadMs, gpuBytes, ...}; re-uploads after context restore
//   r.setMode("auto" | "exact")        // auto = LOD + hysteresis; exact = full point layer
//   r.setPointSize(px); r.setDensity(bool); r.setLodThreshold(px)
//   const stats = r.render()
//   r.getState(); r.pick(cssX, cssY, hitRadiusCss); r.clear(); r.destroy()
//
// Additions beyond the minimum interface (optional, harmless):
//   r.setHover(index|null), r.setSelection(index|null) — draw 1-2 SDF ring quads
//   r.isContextLost(), r.getLastStats(), PointCloudRenderer.isSupported()
//
// Design:
//   * every point = one instanced quad; fragment shader draws an analytic SDF circle
//     with a 1 device-px coverage ramp (no MSAA, no sprite texture). CSS diameter is
//     converted to device pixels by uDpr, so DPR2 is crisp.
//   * one VBO set per layer (pos Float32x2, colour Uint8x4, count Uint16 for LOD),
//     STATIC_DRAW, uploaded once. No per-frame bufferData/bufferSubData; frames only
//     set a mat3 + uniform numbers and per-run attribute offsets.
//   * every layer is split into span-relative tiles (64×64 = 4096 chunks at 1M);
//     per frame we cull chunks against the world AABB of the viewport (+ point radius
//     margin) and merge consecutive visible chunks into draw runs. At home all chunks
//     are visible -> 1 draw call; at 8x/16x only a few tiles are drawn.
//   * LOD selection: coarsest level whose cell*scale <= lodThreshold, else exact.
//     Hysteresis: leave a level when cell*scale > 1.25*T; go coarser only when the
//     coarser cell*scale <= 0.8*T. resetSelection() picks directly by T.
//   * camera is a general affine (rotation / flip from cameraFromOsd); culling uses
//     the world AABB of the 4 viewport corners and cssToWorld/pick use the same
//     inverse, so selection works under rotation/flip.
//   * WebGL context loss: preventDefault on lost; on restored recompile programs,
//     recreate VAOs and re-upload the current dataset, then render once.

import { cameraToMat3, cssToWorld } from "./camera.ts"
import { pickPoint } from "./point-cloud.ts"

const VERT = `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
layout(location=1) in vec4 aColor;
layout(location=2) in float aCount;
uniform mat3 uMat;        // world px -> CSS px
uniform vec2 uResolution; // CSS px
uniform float uDpr;
uniform float uDiameter;  // base diameter, CSS px
uniform float uDensityK;
uniform float uDensityMax;
out vec2 vLocal;          // device-px offset from the point centre
out vec4 vColor;
out float vRadius;        // device px
void main() {
  vec3 sp = uMat * vec3(aPos, 1.0);
  float mul = clamp(1.0 + uDensityK * log2(max(aCount, 1.0)), 1.0, uDensityMax);
  float radius = uDiameter * mul * 0.5 * uDpr;
  float halfExtent = radius + 1.0; // 1 device px AA padding
  vLocal = vec2((gl_VertexID & 1) == 0 ? -1.0 : 1.0, (gl_VertexID & 2) == 0 ? -1.0 : 1.0) * halfExtent;
  vRadius = radius;
  vColor = aColor;
  vec2 screenPx = sp.xy * uDpr + vLocal;
  vec2 ndc = screenPx / (uResolution * uDpr) * 2.0 - 1.0;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
}`

const FRAG = `#version 300 es
precision highp float;
in vec2 vLocal;
in vec4 vColor;
in float vRadius;
out vec4 outColor;
void main() {
  float d = length(vLocal);
  float cover = clamp(vRadius + 0.5 - d, 0.0, 1.0);
  if (cover <= 0.0) discard;
  float a = vColor.a * cover;
  outColor = vec4(vColor.rgb * a, a); // premultiplied
}`

const RING_VERT = `#version 300 es
precision highp float;
uniform mat3 uMat;
uniform vec2 uResolution;
uniform float uDpr;
uniform vec2 uCenter;
uniform float uOuter;   // CSS px
uniform float uThick;   // CSS px
out vec2 vLocal;
out float vOuterPx;
out float vThickPx;
void main() {
  vec3 sp = uMat * vec3(uCenter, 1.0);
  float outerPx = uOuter * uDpr;
  float halfExtent = outerPx + 1.0;
  vOuterPx = outerPx;
  vThickPx = uThick * uDpr;
  vLocal = vec2((gl_VertexID & 1) == 0 ? -1.0 : 1.0, (gl_VertexID & 2) == 0 ? -1.0 : 1.0) * halfExtent;
  vec2 screenPx = sp.xy * uDpr + vLocal;
  vec2 ndc = screenPx / (uResolution * uDpr) * 2.0 - 1.0;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
}`

const RING_FRAG = `#version 300 es
precision highp float;
uniform vec4 uColor;
in vec2 vLocal;
in float vOuterPx;
in float vThickPx;
out vec4 outColor;
void main() {
  float d = length(vLocal);
  float mid = vOuterPx - vThickPx * 0.5;
  float halfT = vThickPx * 0.5;
  float cover = clamp(halfT + 0.5 - abs(d - mid), 0.0, 1.0);
  if (cover <= 0.0) discard;
  float a = uColor.a * cover;
  outColor = vec4(uColor.rgb * a, a);
}`

function compile(gl, type, src) {
  const sh = gl.createShader(type)
  gl.shaderSource(sh, src)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh)
    gl.deleteShader(sh)
    throw new Error("PointCloudRenderer shader compile failed: " + log)
  }
  return sh
}

function link(gl, vsSrc, fsSrc) {
  const vs = compile(gl, gl.VERTEX_SHADER, vsSrc)
  const fs = compile(gl, gl.FRAGMENT_SHADER, fsSrc)
  const p = gl.createProgram()
  gl.attachShader(p, vs)
  gl.attachShader(p, fs)
  gl.linkProgram(p)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(p)
    gl.deleteProgram(p)
    throw new Error("PointCloudRenderer program link failed: " + log)
  }
  return p
}

function normalizeMode(mode) {
  if (mode === true) return "auto"
  if (mode === false) return "exact"
  const m = String(mode == null ? "" : mode).toLowerCase()
  if (m === "exact" || m === "full" || m === "all") return "exact"
  return "auto"
}

function clampNum(v, lo, hi, fallback) {
  const n = Number(v)
  if (!Number.isFinite(n)) return fallback
  return n < lo ? lo : n > hi ? hi : n
}

export interface PointCloudRendererOptions {
  pointSize?: number
  density?: boolean
  densityK?: number
  densityMax?: number
  lodThreshold?: number
  lodThresholdPx?: number
  hystIn?: number
  hystOut?: number
  mode?: string | boolean | null
  lod?: boolean
  rings?: boolean
  preserveDrawingBuffer?: boolean
  powerPreference?: WebGLPowerPreference
  autoRenderOnRestore?: boolean
  onContextLost?: (event: any) => void
  onContextRestored?: (event: any, state: any) => void
  onContextError?: (error: any) => void
  [key: string]: any
}

export class PointCloudRenderer {
  /**
   * Large internal GPU/state bookkeeping; public methods are the supported
   * surface.  The index signature keeps the internal mirrors accessible while
   * constructor options and public methods stay typed.
   */
  [key: string]: any

  declare canvas: HTMLCanvasElement
  declare gl: WebGL2RenderingContext | null

  /** True if this browser can create a WebGL2 context (safe to call in a try/catch). */
  static isSupported(): boolean {
    try {
      if (typeof document === "undefined") return false
      const c = document.createElement("canvas")
      return !!c.getContext("webgl2")
    } catch {
      return false
    }
  }

  constructor(canvas: HTMLCanvasElement, opts: PointCloudRendererOptions = {}) {
    if (!canvas || typeof canvas.getContext !== "function") {
      throw new TypeError("PointCloudRenderer requires a canvas element")
    }
    this.canvas = canvas
    this.opts = { ...opts }

    this.pointSize = clampNum(opts.pointSize ?? 4, 1, 64, 4)
    this.density = opts.density !== false
    this.densityK = clampNum(opts.densityK ?? 0.2, 0, 2, 0.2)
    this.densityMax = clampNum(opts.densityMax ?? 2, 1, 8, 2)
    this.lodThreshold = clampNum(opts.lodThreshold ?? opts.lodThresholdPx ?? 13, 1, 512, 13)
    this.hystIn = clampNum(opts.hystIn ?? 1.25, 1, 3, 1.25)
    this.hystOut = clampNum(opts.hystOut ?? 0.8, 0.05, 1, 0.8)
    this.mode = opts.mode != null ? normalizeMode(opts.mode) : (opts.lod === false ? "exact" : "auto")
    this.rings = opts.rings !== false

    this._destroyed = false
    this._lost = false
    this._contextLostCount = 0
    this._contextRestoredCount = 0
    this._lastError = null

    this.cssW = 0
    this.cssH = 0
    this.dpr = 1
    this.pixelW = canvas.width || 1
    this.pixelH = canvas.height || 1
    this.camera = { m00: 1, m01: 0, m10: 0, m11: 1, tx: 0, ty: 0 }
    this._scale = 1

    this.dataset = null
    this._gpuLayers = []
    this._layerGpu = new Map()
    this._upload = null
    this._selLevel = -2 // -2 fresh (direct by T) | -1 exact | >=0 index in dataset.lod
    this.activeLevel = -1
    this.activeKind = "none"
    this.activeCell = 0
    this.hoverIndex = -1
    this.selectionIndex = -1
    this.lastStats = null

    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: opts.preserveDrawingBuffer === true,
      powerPreference: opts.powerPreference || "high-performance",
      desynchronized: false,
    })
    if (!gl) throw new Error("PointCloudRenderer: WebGL2 context unavailable")
    this.gl = gl

    this._onLost = (e) => {
      try { e.preventDefault() } catch { /* ignore */ }
      this._lost = true
      this._contextLostCount++
      try { this.opts.onContextLost?.(e) } catch { /* ignore */ }
    }
    this._onRestored = (e) => {
      this._lost = false
      this._contextRestoredCount++
      try {
        this._initGL()
        if (this.dataset) this._uploadAll(true)
        if (this.opts.autoRenderOnRestore !== false && this.dataset) this.render()
        try { this.opts.onContextRestored?.(e, this.getState()) } catch { /* ignore */ }
      } catch (err) {
        this._lastError = String(err?.message || err)
        try { this.opts.onContextError?.(err) } catch { /* ignore */ }
      }
    }
    canvas.addEventListener("webglcontextlost", this._onLost)
    canvas.addEventListener("webglcontextrestored", this._onRestored)

    this._initGL()
  }

  // ------------------------------------------------------------------ GL init
  _initGL() {
    const gl = this.gl
    this.program = link(gl, VERT, FRAG)
    this._u = {
      mat: gl.getUniformLocation(this.program, "uMat"),
      res: gl.getUniformLocation(this.program, "uResolution"),
      dpr: gl.getUniformLocation(this.program, "uDpr"),
      dia: gl.getUniformLocation(this.program, "uDiameter"),
      dk: gl.getUniformLocation(this.program, "uDensityK"),
      dm: gl.getUniformLocation(this.program, "uDensityMax"),
    }
    this.ringProgram = link(gl, RING_VERT, RING_FRAG)
    this._ur = {
      mat: gl.getUniformLocation(this.ringProgram, "uMat"),
      res: gl.getUniformLocation(this.ringProgram, "uResolution"),
      dpr: gl.getUniformLocation(this.ringProgram, "uDpr"),
      center: gl.getUniformLocation(this.ringProgram, "uCenter"),
      outer: gl.getUniformLocation(this.ringProgram, "uOuter"),
      thick: gl.getUniformLocation(this.ringProgram, "uThick"),
      color: gl.getUniformLocation(this.ringProgram, "uColor"),
    }
    this.ringVao = gl.createVertexArray()
    this._gpuLayers = []
    this._layerGpu = new Map()
    gl.vertexAttrib1f(2, 1.0) // generic aCount for the exact layer (no count attribute)
    const ext = gl.getExtension("WEBGL_debug_renderer_info")
    this.gpuInfo = {
      vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
      renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      version: gl.getParameter(gl.VERSION),
      maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    }
  }

  _disposeLayers() {
    const gl = this.gl
    if (gl && !this._lost && !this._destroyed) {
      try {
        for (const g of this._gpuLayers) {
          if (g.vao) gl.deleteVertexArray(g.vao)
          for (const b of g.buffers) gl.deleteBuffer(b)
        }
      } catch { /* context may be gone */ }
    }
    this._gpuLayers = []
    this._layerGpu = new Map()
  }

  // ------------------------------------------------------------ public sizing
  /** Set CSS size and backing store. Canvas CSS size itself is owned by the caller. */
  resize(cssW, cssH, dpr) {
    if (this._destroyed) return this
    const cw = Math.max(1, Math.round(Number(cssW) || 0)) || 1
    const ch = Math.max(1, Math.round(Number(cssH) || 0)) || 1
    const pd = clampNum(dpr == null ? 1 : dpr, 0.5, 4, 1)
    const pw = Math.max(1, Math.round(cw * pd))
    const ph = Math.max(1, Math.round(ch * pd))
    this.cssW = cw
    this.cssH = ch
    this.dpr = pd
    this.pixelW = pw
    this.pixelH = ph
    if (this.canvas.width !== pw) this.canvas.width = pw
    if (this.canvas.height !== ph) this.canvas.height = ph
    return this
  }

  /** `cam` is the affine from camera.js: css = M * world + t (rotation / flip included). */
  setCamera(cam) {
    if (!cam || !Number.isFinite(cam.m00) || !Number.isFinite(cam.m11) || !Number.isFinite(cam.tx) || !Number.isFinite(cam.ty)) {
      if (cam == null) {
        this.camera = { m00: 1, m01: 0, m10: 0, m11: 1, tx: 0, ty: 0 }
        this._scale = 1
      }
      return this
    }
    this.camera = {
      m00: cam.m00, m01: cam.m01 ?? 0, m10: cam.m10 ?? 0, m11: cam.m11,
      tx: cam.tx, ty: cam.ty,
    }
    let s = Number(cam.scale)
    if (!(s > 0) || !Number.isFinite(s)) s = Math.hypot(cam.m00, cam.m10)
    const det = cam.m00 * cam.m11 - (cam.m01 ?? 0) * (cam.m10 ?? 0)
    if (!(s > 0) || !Number.isFinite(s)) s = Math.sqrt(Math.abs(det))
    this._scale = s > 0 && Number.isFinite(s) ? s : 1
    return this
  }

  // ------------------------------------------------------------- dataset upload
  /** Upload a dataset built by buildPointCloud(). Returns {uploadMs, gpuBytes, ...}. */
  setDataset(dataset) {
    if (this._destroyed) throw new Error("PointCloudRenderer is destroyed")
    if (dataset == null) {
      this.clear()
      return { uploadMs: 0, submitMs: 0, gpuBytes: 0, bufferCount: 0, vaoCount: 0, chunkCount: 0, layers: [], n: 0, lodLevels: 0 }
    }
    this._disposeLayers()
    this.dataset = dataset
    this._selLevel = -2
    this.activeLevel = -1
    this.activeKind = "none"
    this.activeCell = 0
    this.hoverIndex = -1
    this.selectionIndex = -1
    this.lastStats = null
    return this._uploadAll(true)
  }

  _uploadAll(finish = true) {
    const ds = this.dataset
    if (!ds || this._lost || this._destroyed) {
      const empty = { uploadMs: 0, submitMs: 0, gpuBytes: 0, bufferCount: 0, vaoCount: 0, chunkCount: 0, layers: [], n: ds?.n ?? 0, lodLevels: ds?.lod?.length ?? 0, pending: true }
      this._upload = empty
      return empty
    }
    const gl = this.gl
    const t0 = performance.now()
    let gpuBytes = 0
    let bufferCount = 0
    let vaoCount = 0
    let chunkCount = 0
    const layers = []
    const exact = ds.exact
    const lod = ds.lod || []

    const addLayer = (layer, kind) => {
      if (!layer || !layer.chunks || !layer.n) return
      const posBuf = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf)
      gl.bufferData(gl.ARRAY_BUFFER, layer.pos, gl.STATIC_DRAW)
      const colBuf = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, colBuf)
      gl.bufferData(gl.ARRAY_BUFFER, layer.colors, gl.STATIC_DRAW)
      const buffers = [posBuf, colBuf]
      let cntBuf = null
      let countBytes = 0
      if (kind === "lod") {
        // dataset.counts is Uint32 (sum == N exactly); the GPU only needs the density
        // radius, which saturates at count >= 32, so a clamped Uint16 uint16 attribute
        // is lossless for rendering. (Weights in dataset stay Uint32 for tests.)
        const src = layer.counts
        let gpuCounts
        if (src instanceof Uint16Array) {
          gpuCounts = src
        } else {
          gpuCounts = new Uint16Array(layer.n)
          for (let i = 0; i < layer.n; i++) gpuCounts[i] = src[i] > 65535 ? 65535 : src[i]
        }
        cntBuf = gl.createBuffer()
        gl.bindBuffer(gl.ARRAY_BUFFER, cntBuf)
        gl.bufferData(gl.ARRAY_BUFFER, gpuCounts, gl.STATIC_DRAW)
        buffers.push(cntBuf)
        countBytes = gpuCounts.byteLength
      }
      const vao = gl.createVertexArray()
      gl.bindVertexArray(vao)
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf)
      gl.enableVertexAttribArray(0)
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0)
      gl.vertexAttribDivisor(0, 1)
      gl.bindBuffer(gl.ARRAY_BUFFER, colBuf)
      gl.enableVertexAttribArray(1)
      gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 4, 0)
      gl.vertexAttribDivisor(1, 1)
      if (cntBuf) {
        gl.bindBuffer(gl.ARRAY_BUFFER, cntBuf)
        gl.enableVertexAttribArray(2)
        gl.vertexAttribPointer(2, 1, gl.UNSIGNED_SHORT, false, 2, 0)
        gl.vertexAttribDivisor(2, 1)
      }
      gl.bindVertexArray(null)
      const g = { layer, kind, posBuf, colBuf, cntBuf, vao, buffers }
      this._gpuLayers.push(g)
      this._layerGpu.set(layer, g)
      gpuBytes += layer.pos.byteLength + layer.colors.byteLength + countBytes
      bufferCount += buffers.length
      vaoCount++
      chunkCount += layer.chunks.length
      layers.push({ kind, cell: layer.cell || 0, points: layer.n, chunks: layer.chunks.length, gpuBytes: layer.pos.byteLength + layer.colors.byteLength + countBytes })
    }

    addLayer(exact, "exact")
    for (const l of lod) addLayer(l, "lod")
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
    const submitMs = performance.now() - t0
    if (finish) {
      try { gl.finish() } catch { /* ignore */ }
    }
    const uploadMs = performance.now() - t0
    this._upload = { uploadMs, submitMs, gpuBytes, bufferCount, vaoCount, chunkCount, layers, n: ds.n, lodLevels: lod.length }
    return this._upload
  }

  // ------------------------------------------------------------------ options
  setMode(mode) {
    this.mode = normalizeMode(mode)
    this._selLevel = -2
    return this
  }
  setPointSize(px) {
    this.pointSize = clampNum(px, 1, 64, this.pointSize)
    return this
  }
  setDensity(enabled) {
    this.density = !!enabled
    return this
  }
  setLodThreshold(px) {
    this.lodThreshold = clampNum(px, 1, 512, this.lodThreshold)
    this._selLevel = -2
    return this
  }
  setHover(index) {
    this.hoverIndex = Number.isInteger(index) && index >= 0 ? index : -1
    return this
  }
  setSelection(index) {
    this.selectionIndex = Number.isInteger(index) && index >= 0 ? index : -1
    return this
  }
  resetSelection() {
    this._selLevel = -2
    return this
  }

  _chooseLevel(scale) {
    const levels = this.dataset?.lod
    if (!levels || !levels.length) return -1
    const T = this.lodThreshold
    const cur = this._selLevel
    if (cur === -2) {
      // fresh / explicit reset: coarsest level whose cell <= T, else exact
      for (let i = 0; i < levels.length; i++) if (levels[i].cell * scale <= T) return i
      return -1
    }
    if (cur < 0) {
      // currently exact: only switch to LOD when a (coarser) cell is <= 0.8T
      for (let i = 0; i < levels.length; i++) if (levels[i].cell * scale <= T * this.hystOut) return i
      return -1
    }
    if (cur >= levels.length) return -1
    if (levels[cur].cell * scale > T * this.hystIn) {
      for (let i = 0; i < levels.length; i++) if (levels[i].cell * scale <= T) return i
      return -1
    }
    for (let i = 0; i < cur; i++) if (levels[i].cell * scale <= T * this.hystOut) return i
    return cur
  }

  // ------------------------------------------------------------------ picking
  /** Nearest exact point to a CSS-pixel position. Returns null if none in radius. */
  pick(cssX, cssY, hitRadiusCss = 10) {
    if (this._destroyed || this._lost || !this.dataset || !(this.dataset.n > 0)) return null
    const w = cssToWorld(this.camera, cssX, cssY)
    const radiusCss = clampNum(hitRadiusCss, 0.5, 200, Math.max(10, this.pointSize * 2.2))
    const rw = radiusCss / (this._scale || 1)
    const hit = pickPoint(this.dataset, w.x, w.y, rw)
    if (!hit) return null
    return { ...hit, distCss: hit.distance * (this._scale || 1), hitRadiusCss: radiusCss }
  }

  // ------------------------------------------------------------------ rendering
  _viewWorldRect() {
    const W = this.cssW || this.pixelW || 1
    const H = this.cssH || this.pixelH || 1
    const corners = [[0, 0], [W, 0], [W, H], [0, H]]
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const [sx, sy] of corners) {
      const w = cssToWorld(this.camera, sx, sy)
      if (w.x < minX) minX = w.x
      if (w.x > maxX) maxX = w.x
      if (w.y < minY) minY = w.y
      if (w.y > maxY) maxY = w.y
    }
    return { minX, minY, maxX, maxY }
  }

  _baseStats() {
    return {
      rendered: false,
      kind: "none",
      level: -1,
      cell: 0,
      instances: 0,
      visibleChunks: 0,
      totalChunks: 0,
      chunksDrawn: 0,
      runs: 0,
      drawCalls: 0,
      pointDrawCalls: 0,
      ringDraws: 0,
      layerPoints: 0,
      totalPoints: this.dataset?.n ?? 0,
      mode: this.mode,
      zoom: null,
      dpr: this.dpr,
      cssW: this.cssW,
      cssH: this.cssH,
      pixelW: this.pixelW,
      pixelH: this.pixelH,
      contextLost: this._lost,
      renderMs: 0,
      viewRect: null,
      cullRect: null,
    }
  }

  /** Draw one frame. Returns a stats object (also kept as lastStats / getState()). */
  render() {
    const t0 = performance.now()
    const base = this._baseStats()
    if (this._destroyed || !this.gl) return { ...base, renderMs: performance.now() - t0 }
    const gl = this.gl
    if (this._lost) return { ...base, contextLost: true, renderMs: performance.now() - t0 }

    const pw = Math.max(1, this.pixelW || 1)
    const ph = Math.max(1, this.pixelH || 1)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, pw, ph)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

    const ds = this.dataset
    if (!ds || !ds.exact) {
      const st = { ...base, rendered: true, renderMs: performance.now() - t0 }
      this.lastStats = st
      return st
    }
    const scale = this._scale || 1
    const lod = ds.lod || []
    let level = -1
    if (this.mode === "exact") {
      this._selLevel = -1
      level = -1
    } else {
      level = this._chooseLevel(scale)
      this._selLevel = level
    }
    const layer = level < 0 ? ds.exact : lod[level]
    const kind = level < 0 ? "exact" : "lod"
    this.activeLevel = level
    this.activeKind = kind
    this.activeCell = kind === "lod" ? layer.cell : 0

    // world AABB of the viewport + point-radius margin (CSS -> world via scale)
    const rawRect = this._viewWorldRect()
    const maxMul = kind === "lod" && this.density ? this.densityMax : 1
    const marginCss = this.pointSize * maxMul * 0.5 + 1.5
    const m = marginCss / scale
    const cullRect = { minX: rawRect.minX - m, minY: rawRect.minY - m, maxX: rawRect.maxX + m, maxY: rawRect.maxY + m }

    gl.useProgram(this.program)
    gl.uniformMatrix3fv(this._u.mat, false, cameraToMat3(this.camera))
    gl.uniform2f(this._u.res, this.cssW || pw / (this.dpr || 1), this.cssH || ph / (this.dpr || 1))
    gl.uniform1f(this._u.dpr, this.dpr || 1)
    gl.uniform1f(this._u.dia, this.pointSize)
    gl.uniform1f(this._u.dk, this.density ? this.densityK : 0)
    gl.uniform1f(this._u.dm, this.densityMax)

    // cull chunks, then merge consecutive visible chunks into contiguous runs
    const chunks = layer.chunks || []
    let visibleChunks = 0
    const use = []
    for (let i = 0; i < chunks.length; i++) {
      const ch = chunks[i]
      if (ch.maxX < cullRect.minX || ch.minX > cullRect.maxX || ch.maxY < cullRect.minY || ch.minY > cullRect.maxY) continue
      visibleChunks++
      use.push(ch)
    }
    const runs = []
    for (let i = 0; i < use.length; i++) {
      const ch = use[i]
      const last = runs.length ? runs[runs.length - 1] : null
      if (last && last.start + last.count === ch.start) last.count += ch.count
      else runs.push({ start: ch.start, count: ch.count })
    }

    let instances = 0
    let pointDrawCalls = 0
    const g = this._layerGpu.get(layer)
    if (runs.length && g) {
      gl.bindVertexArray(g.vao)
      for (let i = 0; i < runs.length; i++) {
        const run = runs[i]
        gl.bindBuffer(gl.ARRAY_BUFFER, g.posBuf)
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, run.start * 8)
        gl.bindBuffer(gl.ARRAY_BUFFER, g.colBuf)
        gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 4, run.start * 4)
        if (g.cntBuf) {
          gl.bindBuffer(gl.ARRAY_BUFFER, g.cntBuf)
          gl.vertexAttribPointer(2, 1, gl.UNSIGNED_SHORT, false, 2, run.start * 2)
        }
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, run.count)
        pointDrawCalls++
        instances += run.count
      }
    }
    gl.bindVertexArray(null)

    // optional hover / selection ring overlay (1-2 quads; never redraws points)
    let ringDraws = 0
    if (this.rings && ds.exact.n > 0 && (this.selectionIndex >= 0 || this.hoverIndex >= 0)) {
      gl.useProgram(this.ringProgram)
      gl.uniformMatrix3fv(this._ur.mat, false, cameraToMat3(this.camera))
      gl.uniform2f(this._ur.res, this.cssW || pw / (this.dpr || 1), this.cssH || ph / (this.dpr || 1))
      gl.uniform1f(this._ur.dpr, this.dpr || 1)
      gl.bindVertexArray(this.ringVao)
      const pos = ds.exact.pos
      const n = ds.exact.n
      const drawRing = (idx, selected) => {
        if (!(idx >= 0 && idx < n)) return
        const x = pos[2 * idx], y = pos[2 * idx + 1]
        const outer = this.pointSize * 0.5 + (selected ? 4.5 : 3.6)
        const thick = selected ? 1.8 : 1.25
        gl.uniform2f(this._ur.center, x, y)
        gl.uniform1f(this._ur.outer, outer + 1.1)
        gl.uniform1f(this._ur.thick, thick + 1.6)
        gl.uniform4f(this._ur.color, 0.02, 0.03, 0.06, selected ? 0.9 : 0.65)
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
        gl.uniform1f(this._ur.outer, outer)
        gl.uniform1f(this._ur.thick, thick)
        gl.uniform4f(this._ur.color, 1, 1, 1, selected ? 1 : 0.9)
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
        ringDraws += 2
      }
      if (this.hoverIndex >= 0 && this.hoverIndex !== this.selectionIndex) drawRing(this.hoverIndex, false)
      if (this.selectionIndex >= 0) drawRing(this.selectionIndex, true)
      gl.bindVertexArray(null)
    }

    const fitW = Math.max(1e-9, ds.bounds?.width || 0)
    const fitH = Math.max(1e-9, ds.bounds?.height || 0)
    const fitScale = Math.min((this.cssW || pw) / fitW, (this.cssH || ph) / fitH)
    const stats = {
      ...base,
      rendered: true,
      kind,
      level,
      cell: kind === "lod" ? layer.cell : 0,
      instances,
      visibleChunks,
      totalChunks: chunks.length,
      chunksDrawn: use.length,
      runs: runs.length,
      drawCalls: pointDrawCalls + ringDraws,
      pointDrawCalls,
      ringDraws,
      layerPoints: layer.n,
      totalPoints: ds.n,
      zoom: fitScale > 0 ? scale / fitScale : null,
      viewRect: rawRect,
      cullRect,
      renderMs: performance.now() - t0,
    }
    this.lastStats = stats
    return stats
  }

  // --------------------------------------------------------------- state / lifecycle
  getLastStats() {
    return this.lastStats
  }
  isContextLost() {
    return !!this._lost
  }

  getState() {
    const st = this.lastStats || null
    const ds = this.dataset
    const up = this._upload
    const state = {
      destroyed: this._destroyed,
      ready: !!ds && !this._lost && !this._destroyed,
      contextLost: !!this._lost,
      contextLostCount: this._contextLostCount,
      contextRestoredCount: this._contextRestoredCount,
      lastError: this._lastError,
      mode: this.mode,
      pointSize: this.pointSize,
      density: this.density,
      densityK: this.densityK,
      densityMax: this.densityMax,
      lodThreshold: this.lodThreshold,
      lodThresholdPx: this.lodThreshold,
      hystIn: this.hystIn,
      hystOut: this.hystOut,
      rings: this.rings,
      cssW: this.cssW,
      cssH: this.cssH,
      dpr: this.dpr,
      pixelW: this.pixelW,
      pixelH: this.pixelH,
      camera: { ...this.camera },
      scale: this._scale,
      activeKind: this.activeKind,
      activeLevel: this.activeLevel,
      activeCell: this.activeCell,
      hoverIndex: this.hoverIndex,
      selectionIndex: this.selectionIndex,
      n: ds?.n ?? 0,
      pointCount: ds?.n ?? 0,
      pointCloudCount: ds?.n ?? 0,
      gpuBytes: up?.gpuBytes ?? 0,
      upload: up,
      gpu: up,
      dataset: ds
        ? {
            n: ds.n,
            count: ds.n,
            bounds: ds.bounds,
            span: ds.span,
            lodLevels: ds.lod?.length ?? 0,
            lodCells: ds.lodCells || [],
            paletteSize: ds.paletteSize ?? 0,
            uniqueColors: ds.uniqueColors ?? 0,
            otherCount: ds.otherCount ?? 0,
            colorMode: ds.colorMode,
            colorStats: ds.colorStats || [],
            fidelity: ds.fidelity || [],
            timings: ds.timings,
            bytes: ds.bytes,
            meta: ds.meta,
          }
        : null,
      lastStats: st,
      stats: st,
      device: this.gpuInfo || null,
    }
    // Convenience: expose last frame fields at the top level too
    // (e.g. getState().instances / .kind / .drawCalls).
    return st ? { ...st, ...state, stats: st, lastStats: st } : state
  }

  clear() {
    if (this._destroyed) return this
    this._disposeLayers()
    this.dataset = null
    this._upload = null
    this.lastStats = null
    this._selLevel = -2
    this.activeLevel = -1
    this.activeKind = "none"
    this.activeCell = 0
    this.hoverIndex = -1
    this.selectionIndex = -1
    if (this.gl && !this._lost) {
      try {
        const gl = this.gl
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.viewport(0, 0, Math.max(1, this.pixelW), Math.max(1, this.pixelH))
        gl.clearColor(0, 0, 0, 0)
        gl.clear(gl.COLOR_BUFFER_BIT)
      } catch { /* ignore */ }
    }
    return this
  }

  destroy() {
    if (this._destroyed) return
    try { this.clear() } catch { /* ignore */ }
    this._destroyed = true
    try {
      this.canvas.removeEventListener("webglcontextlost", this._onLost)
      this.canvas.removeEventListener("webglcontextrestored", this._onRestored)
    } catch { /* ignore */ }
    try {
      const gl = this.gl
      if (gl && !this._lost) {
        if (this.ringVao) gl.deleteVertexArray(this.ringVao)
        if (this.program) gl.deleteProgram(this.program)
        if (this.ringProgram) gl.deleteProgram(this.ringProgram)
        const ext = gl.getExtension("WEBGL_lose_context")
        if (ext) ext.loseContext()
      }
    } catch { /* ignore */ }
    this.gl = null
    this.dataset = null
    this._gpuLayers = []
    this._layerGpu = new Map()
    this.lastStats = null
  }
}

export function createPointCloudRenderer(canvas: HTMLCanvasElement, opts?: PointCloudRendererOptions) {
  return new PointCloudRenderer(canvas, opts)
}

export default PointCloudRenderer
