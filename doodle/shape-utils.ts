// Doodle — pure helpers for the committed shape layer (no WebGL / DOM).
//
// Shape data is the v1 shape format used by doodle/mouse-handler.js:
//   { id, type, pos, color }
//   rect:        pos = [x, y, w, h]            (world image pixels, axis aligned)
//   circle:      pos = [cx, cy, r]
//   ellipse:     pos = [cx, cy, rx, ry]
//   line:        pos = [x0, y0, x1, y1]
//   arrow_line:  pos = [x0, y0, x1, y1]
//   point:       pos = [cx, cy]
//   polygon / closed_path / path: pos = [x0, y0, x1, y1, ...] (flat)
//
// `id` may be a number or a string.  Camera objects are the ones returned by
// cameraFromOsd (doodle/camera.js): css = M * world + t.  In 2.0 this is a
// general 2x2 affine matrix (shear / non-uniform scale / flip / rotation all
// supported); the renderer handles the full matrix.
//
// Primitive GPU layout (24 bytes / instance):
//   pos  Float32Array ×4   v1 pos (rect gets normalised x,y,w,h)
//   aux  Uint8Array  ×8    [kind, hidden, 0, 0, r, g, b, a]  (RGBA normalized)
// Path GPU layout (30 bytes / instance):
//   pos  Float32Array ×4   edge: a.xy,b.zw | join: prev.xy,cur.zw | disk: c.xy
//   next Float32Array ×2   join: next.xy
//   info Uint8Array  ×2    [kind, hidden]
//   color Uint8Array ×4    r,g,b,a
//
// Path instance kinds: 0 = butt-end edge rectangle, 1 = round capsule edge,
// 2 = disk (round join / round cap), 3 = miter-or-bevel join polygon.
//
// Stroke style (v1-aligned defaults): join 'miter', cap 'butt', miterLimit 10.
//   * polygon / closed_path: all vertices are joins (incl. the closing vertex).
//   * path: interior vertices are joins; open ends use cap (butt | round).
//   * line / arrow_line: cap applies to the shaft/wing ends; join applies to
//     the arrow-head tip (v1 draws the head as a 3-point polyline).

import { colorToRgba } from "./color.ts"
import type { DoodleShape } from "./types.ts"

export type StrokeJoin = "miter" | "bevel" | "round"
export type StrokeCap = "butt" | "round"

export interface StrokeStyle {
  join: StrokeJoin
  cap: StrokeCap
  miterLimit: number
}

export type StrokeStyleInput = Partial<StrokeStyle>

/** Camera-affine shape accepted by the camera helpers below. */
export interface AffineCamera {
  m00: number
  m01: number
  m10: number
  m11: number
  tx: number
  ty: number
  i00?: number
  i01?: number
  i10?: number
  i11?: number
  det?: number
  singular?: boolean
  sx?: number
  sy?: number
  scale?: number
  rotation?: number
  flipped?: boolean
  [key: string]: any
}

/** Shader kind ids (circle is rendered by the ellipse SDF with rx == ry). */
export const KIND = Object.freeze({
  rect: 0,
  ellipse: 1, // circle + ellipse
  line: 2,
  arrow_line: 3,
  point: 4,
})

export const PRIMITIVE_TYPES = Object.freeze(["rect", "circle", "ellipse", "line", "arrow_line", "point"])
export const PATH_TYPES = Object.freeze(["polygon", "closed_path", "path"])

export const PRIM_POS_FLOATS = 4
export const PRIM_AUX_BYTES = 8 // [kind, hidden, 0, 0, r, g, b, a]
export const PRIM_INSTANCE_BYTES = PRIM_POS_FLOATS * 4 + PRIM_AUX_BYTES // 24

export const PATH_POS_FLOATS = 4 // 16 B
export const PATH_NEXT_FLOATS = 2 // 8 B
export const PATH_INFO_BYTES = 2 // kind, hidden
export const PATH_COLOR_BYTES = 4
export const PATH_INSTANCE_BYTES = 16 + 8 + 2 + 4 // 30

/** Path shader kinds. */
export const PATH_KIND = Object.freeze({
  edge: 0, // butt-end rectangle
  capsule: 1, // round-ended edge (round join + round cap optimisation)
  disk: 2, // round join / round cap
  join: 3, // miter (or bevel) join polygon, VS decides using miterLimit
})

/** Arrow head geometry matching v1's generateArrowPath: axial 8.66 CSS px, half 5 CSS px. */
export const ARROW_HEAD_AXIAL = 8.66
export const ARROW_HEAD_HALF = 5.0
export const ARROW_HEAD_REACH = Math.hypot(ARROW_HEAD_AXIAL, ARROW_HEAD_HALF) // 10.0

/**
 * Extra CSS px added around stroke quads beyond halfStroke for the AA ramp.
 * The analytic ramp only reaches hs + 0.5 CSS px at DPR1 (0.25 at DPR2), so a
 * 0.75 pad leaves a safe margin while keeping the instanced quads tight.
 */
export const AA_PAD = 0.75

export const DEFAULT_COLOR = "#FF0000"

export const DEFAULT_STROKE_STYLE: StrokeStyle = Object.freeze({ join: "miter", cap: "butt", miterLimit: 10 })
export const STROKE_JOINS: readonly StrokeJoin[] = Object.freeze(["miter", "bevel", "round"])
export const STROKE_CAPS: readonly StrokeCap[] = Object.freeze(["butt", "round"])

export function keyOf(id: unknown): string {
  // String() tolerates numeric ids / numeric strings coming from different 2.0
  // call sites (v1 used uuid strings, 2.0 uses numbers).  Pathological datasets
  // that contain both id 1 and id "1" at once are not supported.
  return String(id)
}

export function isPrimitiveType(type: unknown): boolean {
  return type === "rect" || type === "circle" || type === "ellipse" || type === "line" || type === "arrow_line" || type === "point"
}

export function isPathType(type: unknown): boolean {
  return type === "polygon" || type === "closed_path" || type === "path"
}

export function isPathClosed(type: unknown): boolean {
  return type === "polygon" || type === "closed_path"
}

function finite(v) {
  return typeof v === "number" && Number.isFinite(v)
}

/**
 * Normalise a partial stroke style against a base.  Invalid join/cap values
 * are ignored (base value kept).  miterLimit is clamped to >= 1 (same as the
 * Canvas2D overlay); NaN / non-numeric values are ignored.
 */
export function normalizeStrokeStyle(input: StrokeStyleInput | null | undefined, base: StrokeStyle = DEFAULT_STROKE_STYLE): StrokeStyle {
  const out: StrokeStyle = { join: base.join, cap: base.cap, miterLimit: base.miterLimit }
  if (input && typeof input === "object") {
    if (typeof input.join === "string" && STROKE_JOINS.includes(input.join as StrokeJoin)) out.join = input.join as StrokeJoin
    if (typeof input.cap === "string" && STROKE_CAPS.includes(input.cap as StrokeCap)) out.cap = input.cap as StrokeCap
    if (input.miterLimit !== undefined) {
      const v = Number(input.miterLimit)
      if (Number.isFinite(v)) out.miterLimit = Math.max(1, v)
    }
  }
  return out
}

export function styleEquals(a: StrokeStyle, b: StrokeStyle): boolean {
  return a.join === b.join && a.cap === b.cap && a.miterLimit === b.miterLimit
}

/**
 * Build the GPU instance payload for a primitive shape.
 * Returns null when the shape is not a valid primitive (bad type/pos).
 * `hidden` is written into aux[1] (the vertex shader collapses hidden quads).
 */
export function shapeToPrimitive(
  shape: DoodleShape | null | undefined,
  { hidden = false, defaultColor = DEFAULT_COLOR }: { hidden?: boolean; defaultColor?: string } = {},
): { kind: number; pos: number[]; color: number[] } | null {
  if (!shape || !isPrimitiveType(shape.type)) return null
  const pos = shape.pos
  if (!pos || typeof pos.length !== "number") return null
  const type = shape.type
  let a = 0
  let b = 0
  let c = 0
  let d = 0
  let kind: number = KIND.point

  if (type === "rect") {
    if (pos.length < 4) return null
    a = +pos[0]
    b = +pos[1]
    c = +pos[2]
    d = +pos[3]
    if (!finite(a) || !finite(b) || !finite(c) || !finite(d)) return null
    // Normalise drag-backwards rects; v1's mouse-handler normally already did.
    if (c < 0) {
      a += c
      c = -c
    }
    if (d < 0) {
      b += d
      d = -d
    }
    kind = KIND.rect
  } else if (type === "circle") {
    if (pos.length < 3) return null
    a = +pos[0]
    b = +pos[1]
    c = Math.abs(+pos[2])
    d = c
    if (!finite(a) || !finite(b) || !finite(c)) return null
    kind = KIND.ellipse
  } else if (type === "ellipse") {
    if (pos.length < 4) return null
    a = +pos[0]
    b = +pos[1]
    c = Math.abs(+pos[2])
    d = Math.abs(+pos[3])
    if (!finite(a) || !finite(b) || !finite(c) || !finite(d)) return null
    kind = KIND.ellipse
  } else if (type === "line" || type === "arrow_line") {
    if (pos.length < 4) return null
    a = +pos[0]
    b = +pos[1]
    c = +pos[2]
    d = +pos[3]
    if (!finite(a) || !finite(b) || !finite(c) || !finite(d)) return null
    kind = type === "line" ? KIND.line : KIND.arrow_line
  } else if (type === "point") {
    if (pos.length < 2) return null
    a = +pos[0]
    b = +pos[1]
    c = 0
    d = 0
    if (!finite(a) || !finite(b)) return null
    kind = KIND.point
  } else {
    return null
  }

  const color = colorToRgba(shape.color === undefined || shape.color === null ? defaultColor : shape.color, colorToRgba(defaultColor))
  return {
    kind,
    pos: [a, b, c, d],
    color: [color[0], color[1], color[2], color[3]],
  }
}

/**
 * Extract flat path geometry from a polygon / closed_path / path shape.
 * Copies points so later mutation of shape.pos cannot desync GPU state (call
 * updateShape to apply edits).  Returns null when pos is missing/invalid.
 * n < 2 is allowed: the shape is tracked but contributes no edges.
 */
export function extractPath(
  shape: DoodleShape | null | undefined,
): { pts: Float32Array; n: number; closed: boolean; edgeCount: number; bbox: number[] | null } | null {
  if (!shape || !isPathType(shape.type)) return null
  const pos = shape.pos
  if (!pos || typeof pos.length !== "number") return null
  const n = Math.floor(pos.length / 2)
  const closed = isPathClosed(shape.type)
  if (n < 2) {
    return { pts: new Float32Array(0), n: Math.max(0, n), closed, edgeCount: 0, bbox: null }
  }
  const pts = new Float32Array(n * 2)
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < n; i++) {
    const x = +pos[i * 2]
    const y = +pos[i * 2 + 1]
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null
    pts[i * 2] = x
    pts[i * 2 + 1] = y
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  return { pts, n, closed, edgeCount: closed ? n : n - 1, bbox: [minX, minY, maxX, maxY] }
}

/** Logical edge count (n for closed shapes, n-1 for open paths). */
export function pathEdgeCount(type: string, n: number): number {
  if (!isPathType(type) || n < 2) return 0
  return isPathClosed(type) ? n : n - 1
}

/**
 * Upper bound on GPU path instances emitted for one shape under a stroke style
 * (straight joins are skipped during build, so the actual count can be lower).
 */
export function pathInstanceCount(n: number, closed: boolean, style: StrokeStyle = DEFAULT_STROKE_STYLE): number {
  if (n < 2) return 0
  if (style.join === "round" && style.cap === "round") return closed ? n : n - 1
  let c = closed ? n : n - 1 // edge rectangles
  c += closed ? n : Math.max(0, n - 2) // miter / bevel / round joins at vertices
  if (!closed && style.cap === "round") c += 2 // round end caps (disks)
  return c
}

/**
 * Write one path's GPU instances into the flat arrays.
 * `out` = { pos: Float32Array, next: Float32Array, info: Uint8Array, color: Uint8Array }
 * `offset` is the starting instance index.  Returns the number of instances written.
 */
export function writePathShape(
  pts: ArrayLike<number>,
  n: number,
  closed: boolean,
  rgba: ArrayLike<number>,
  style: StrokeStyle,
  hidden: any,
  out: { pos: Float32Array; next: Float32Array; info: Uint8Array; color: Uint8Array },
  offset: number,
): number {
  if (n < 2) return 0
  const join = style.join
  const cap = style.cap
  const r = rgba[0]
  const g = rgba[1]
  const b = rgba[2]
  const a = rgba[3]
  const hid = hidden ? 1 : 0
  const { pos, next, info, color } = out
  let o = offset

  const emit = (kind, x0, y0, x1, y1, x2, y2) => {
    const p = o * 4
    pos[p] = x0
    pos[p + 1] = y0
    pos[p + 2] = x1
    pos[p + 3] = y1
    const q = o * 2
    next[q] = x2
    next[q + 1] = y2
    info[q] = kind
    info[q + 1] = hid
    const c = o * 4
    color[c] = r
    color[c + 1] = g
    color[c + 2] = b
    color[c + 3] = a
    o++
  }

  // Round join + round cap: union of per-edge capsules is exact (fast path).
  if (join === "round" && cap === "round") {
    const edges = closed ? n : n - 1
    for (let i = 0; i < edges; i++) {
      const j = i + 1 === n ? 0 : i + 1
      emit(PATH_KIND.capsule, pts[i * 2], pts[i * 2 + 1], pts[j * 2], pts[j * 2 + 1], 0, 0)
    }
    return o - offset
  }

  // 1) butt-end edge rectangles
  const edges = closed ? n : n - 1
  for (let i = 0; i < edges; i++) {
    const j = i + 1 === n ? 0 : i + 1
    emit(PATH_KIND.edge, pts[i * 2], pts[i * 2 + 1], pts[j * 2], pts[j * 2 + 1], 0, 0)
  }

  // 2) joins at vertices (all vertices for closed; interior only for open)
  const joinStart = closed ? 0 : 1
  const joinEnd = closed ? n : n - 1 // exclusive
  for (let i = joinStart; i < joinEnd; i++) {
    const ip = i === 0 ? n - 1 : i - 1
    const inx = i + 1 === n ? 0 : i + 1
    const px = pts[ip * 2]
    const py = pts[ip * 2 + 1]
    const cx = pts[i * 2]
    const cy = pts[i * 2 + 1]
    const nx = pts[inx * 2]
    const ny = pts[inx * 2 + 1]
    const d1x = cx - px
    const d1y = cy - py
    const d2x = nx - cx
    const d2y = ny - cy
    const l1 = Math.hypot(d1x, d1y)
    const l2 = Math.hypot(d2x, d2y)
    if (l1 < 1e-6 || l2 < 1e-6) continue
    const cross = d1x * d2y - d1y * d2x
    const dot = d1x * d2x + d1y * d2y
    // Nearly straight (turn < ~1.7°): butt ends meet within ~hs*tan(turn/2) <
    // 0.03 CSS px; skip the sliver so dense smooth paths do not pay for joins.
    if (Math.abs(cross) <= 0.03 * l1 * l2 && dot > 0) continue
    if (join === "round") {
      emit(PATH_KIND.disk, cx, cy, 0, 0, 0, 0)
    } else {
      emit(PATH_KIND.join, px, py, cx, cy, nx, ny)
    }
  }

  // 3) round caps on open ends (disks); butt caps need nothing
  if (!closed && cap === "round") {
    emit(PATH_KIND.disk, pts[0], pts[1], 0, 0, 0, 0)
    emit(PATH_KIND.disk, pts[(n - 1) * 2], pts[(n - 1) * 2 + 1], 0, 0, 0, 0)
  }

  return o - offset
}

/**
 * Replace sharp vertices of a polyline with small circular fillets (world
 * units).  Returns a new point array; straight / hairpin vertices are kept.
 * `closed` rounds every vertex including the wrap-around vertex.
 */
export function roundPathCorners(pts: ArrayLike<number>, n: number, closed: boolean, radius: number): { pts: ArrayLike<number>; n: number } {
  if (!(radius > 1e-6) || n < 3) return { pts, n }
  const out = []
  const corners = new Array(n)
  const at = (i) => (((i % n) + n) % n) * 2
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) continue
    const bi = at(i)
    const ai = at(i - 1)
    const ci = at(i + 1)
    const bx = +pts[bi]
    const by = +pts[bi + 1]
    const ax = +pts[ai]
    const ay = +pts[ai + 1]
    const cx = +pts[ci]
    const cy = +pts[ci + 1]
    let ux = ax - bx
    let uy = ay - by
    let vx = cx - bx
    let vy = cy - by
    const lu = Math.hypot(ux, uy)
    const lv = Math.hypot(vx, vy)
    if (lu < 1e-6 || lv < 1e-6) continue
    ux /= lu
    uy /= lu
    vx /= lv
    vy /= lv
    const dot = Math.max(-1, Math.min(1, ux * vx + uy * vy))
    const phi = Math.acos(dot) // interior angle between the two legs
    if (phi < 0.1 || phi > Math.PI - 0.05) continue
    const half = (Math.PI - phi) / 2
    const tanHalf = Math.tan(half)
    let d = radius * tanHalf // tangent distance from the vertex
    const maxD = Math.min(lu, lv) * 0.45
    if (d > maxD) d = maxD
    if (d < 1e-6) continue
    const rr = d / tanHalf
    let bxn = ux + vx
    let byn = uy + vy
    const bl = Math.hypot(bxn, byn)
    if (bl < 1e-6) continue
    bxn /= bl
    byn /= bl
    const dist = rr / Math.max(Math.sin(phi / 2), 1e-6)
    const ox = bx + bxn * dist
    const oy = by + byn * dist
    const t1x = bx + ux * d
    const t1y = by + uy * d
    const t2x = bx + vx * d
    const t2y = by + vy * d
    const a1 = Math.atan2(t1y - oy, t1x - ox)
    const a2 = Math.atan2(t2y - oy, t2x - ox)
    let delta = a2 - a1
    while (delta > Math.PI) delta -= Math.PI * 2
    while (delta < -Math.PI) delta += Math.PI * 2
    const seg = Math.max(2, Math.min(12, Math.ceil(Math.abs(delta) / (Math.PI / 12))))
    const cp = []
    for (let k = 0; k <= seg; k++) {
      const a = a1 + (delta * k) / seg
      cp.push(ox + Math.cos(a) * rr, oy + Math.sin(a) * rr)
    }
    corners[i] = cp
  }
  const emit = (i) => {
    const c = corners[i]
    if (!c) {
      out.push(+pts[at(i)], +pts[at(i) + 1])
      return
    }
    for (let k = 0; k < c.length; k++) out.push(c[k])
  }
  if (closed) {
    for (let i = 0; i < n; i++) emit(i)
  } else {
    out.push(+pts[0], +pts[1])
    for (let i = 1; i < n - 1; i++) emit(i)
    out.push(+pts[(n - 1) * 2], +pts[(n - 1) * 2 + 1])
  }
  return { pts: new Float32Array(out), n: out.length / 2 }
}

// ---------------------------------------------------------------------------
// Camera helpers (world image px -> CSS px; general 2x2 affine + translation)
// ---------------------------------------------------------------------------

function num(v, d) {
  return Number.isFinite(+v) ? +v : d
}

/**
 * Normalise an affine camera ({m00,m01,m10,m11,tx,ty}, as from cameraFromOsd).
 * css.x = m00*x + m01*y + tx ; css.y = m10*x + m11*y + ty.
 *
 * The rendered SDFs handle a general 2x2 linear part: shear, non-uniform
 * scale, rotation and mirror (flip) are all supported.
 * `i00..i11` are the rows of the inverse 2x2 (screen delta -> world delta);
 * `det` is the determinant; `singular` marks a non-invertible camera.
 */
export function readCamera(cam?: Partial<AffineCamera> | null) {
  const c = cam || {}
  const m00 = num(c.m00, 1)
  const m01 = num(c.m01, 0)
  const m10 = num(c.m10, 0)
  const m11 = num(c.m11, 1)
  const tx = num(c.tx, 0)
  const ty = num(c.ty, 0)
  const det = m00 * m11 - m01 * m10
  const singular = Math.abs(det) < 1e-12
  let i00 = 1
  let i01 = 0
  let i10 = 0
  let i11 = 1
  if (!singular) {
    i00 = m11 / det
    i01 = -m01 / det
    i10 = -m10 / det
    i11 = m00 / det
  }
  const sx = Math.hypot(m00, m10) || 1e-9
  const sy = Math.hypot(m01, m11) || 1e-9
  return { m00, m01, m10, m11, tx, ty, det, singular, i00, i01, i10, i11, sx, sy }
}

export function worldToCss(cam: AffineCamera, x: number, y: number): { x: number; y: number } {
  return { x: cam.m00 * x + cam.m01 * y + cam.tx, y: cam.m10 * x + cam.m11 * y + cam.ty }
}

export function cssToWorld(cam: AffineCamera, x: number, y: number): { x: number; y: number } {
  const det = cam.m00 * cam.m11 - cam.m01 * cam.m10
  if (!det) return { x: 0, y: 0 }
  const dx = x - cam.tx
  const dy = y - cam.ty
  return {
    x: (cam.m11 * dx - cam.m01 * dy) / det,
    y: (cam.m00 * dy - cam.m10 * dx) / det,
  }
}

/**
 * World-space AABB of the viewport (conservative for sheared/rotated cameras:
 * the view is a parallelogram; we take the AABB of its four corners), expanded
 * by marginCss (converted per-axis with the inverse matrix's column norms so a
 * screen-space margin maps to a conservative world margin in every direction).
 * Returns [minX,minY,maxX,maxY] or null when the camera is singular.
 */
export function worldViewBounds(cam: AffineCamera, cssW: number, cssH: number, marginCss: number = 0): [number, number, number, number] | null {
  const det = cam.m00 * cam.m11 - cam.m01 * cam.m10
  if (!det || Math.abs(det) < 1e-12) return null
  const corners = [
    [0, 0],
    [cssW, 0],
    [0, cssH],
    [cssW, cssH],
  ]
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [x, y] of corners) {
    const w = cssToWorld(cam, x, y)
    if (w.x < minX) minX = w.x
    if (w.x > maxX) maxX = w.x
    if (w.y < minY) minY = w.y
    if (w.y > maxY) maxY = w.y
  }
  if (marginCss > 0) {
    // Conservative world margin: a CSS margin of m corresponds to a world
    // displacement whose screen length is <= max singular value; use the
    // inverse rows' Euclidean norms (<= 1/sigma_min) as the per-axis bound.
    const ix = Math.hypot(cam.i00 || 0, cam.i01 || 0) || 0
    const iy = Math.hypot(cam.i10 || 0, cam.i11 || 0) || 0
    minX -= marginCss * ix
    maxX += marginCss * ix
    minY -= marginCss * iy
    maxY += marginCss * iy
  }
  return [minX, minY, maxX, maxY]
}

/** Does the world AABB `bbox` intersect `bounds` (both [minX,minY,maxX,maxY])? */
export function boundsIntersect(bbox: ArrayLike<number>, bounds: ArrayLike<number>): boolean {
  return !(bbox[2] < bounds[0] || bbox[0] > bounds[2] || bbox[3] < bounds[1] || bbox[1] > bounds[3])
}
