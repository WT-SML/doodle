// Doodle 2.0 — pure helpers for the committed shape layer (no WebGL / DOM).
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
// doodle2/camera.js (cameraFromOsd): css = M * world + t, a similarity
// transform (uniform scale + rotation + optional mirror) in OSD.
//
// The renderer stores primitives in compact instance attributes:
//   aP0   vec4  pos (v1 semantics; rect gets normalised x,y,w,h)
//   aInfo vec2  (kind, hidden)
//   aColor vec4 normalized RGBA (UNSIGNED_BYTE)
// and path edges as capsule instances:
//   aSeg   vec4  world x0,y0,x1,y1
//   aColor vec4  normalized RGBA

import { colorToRgba } from "./color.js"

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

export const PRIM_GEOM_FLOATS = 6 // x0,y0,x1,y1,kind,hidden
export const PRIM_GEOM_BYTES = PRIM_GEOM_FLOATS * 4 // 24
export const PRIM_COLOR_BYTES = 4
export const PRIM_INSTANCE_BYTES = PRIM_GEOM_BYTES + PRIM_COLOR_BYTES // 28
export const PATH_SEG_FLOATS = 4
export const PATH_SEG_BYTES = PATH_SEG_FLOATS * 4 // 16
export const PATH_COLOR_BYTES = 4
export const PATH_INSTANCE_BYTES = PATH_SEG_BYTES + PATH_COLOR_BYTES // 20

/** Arrow head geometry matching v1's generateArrowPath: axial 8.66 CSS px, half 5 CSS px. */
export const ARROW_HEAD_AXIAL = 8.66
export const ARROW_HEAD_HALF = 5.0

/** Extra CSS px added around stroke quads beyond halfStroke for the AA ramp (max 1 CSS px at DPR1). */
export const AA_PAD = 1.25

export const DEFAULT_COLOR = "#FF0000"

export function keyOf(id) {
  // String() tolerates numeric ids / numeric strings coming from different 2.0
  // call sites (v1 used uuid strings, 2.0 uses numbers).  Pathological datasets
  // that contain both id 1 and id "1" at once are not supported.
  return String(id)
}

export function isPrimitiveType(type) {
  return type === "rect" || type === "circle" || type === "ellipse" || type === "line" || type === "arrow_line" || type === "point"
}

export function isPathType(type) {
  return type === "polygon" || type === "closed_path" || type === "path"
}

export function isPathClosed(type) {
  return type === "polygon" || type === "closed_path"
}

function finite(v) {
  return typeof v === "number" && Number.isFinite(v)
}

/**
 * Build the GPU instance payload for a primitive shape.
 * Returns null when the shape is not a valid primitive (bad type/pos).
 * `hidden` is written into aInfo.y (vertex shader collapses hidden quads).
 */
export function shapeToPrimitive(shape, { hidden = false, defaultColor = DEFAULT_COLOR } = {}) {
  if (!shape || !isPrimitiveType(shape.type)) return null
  const pos = shape.pos
  if (!pos || typeof pos.length !== "number") return null
  const type = shape.type
  let a = 0
  let b = 0
  let c = 0
  let d = 0
  let kind = KIND.point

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
    geom: [a, b, c, d, kind, hidden ? 1 : 0],
    color: [color[0], color[1], color[2], color[3]],
  }
}

/**
 * Extract flat path geometry from a polygon / closed_path / path shape.
 * Copies points so later mutation of shape.pos cannot desync GPU state (call
 * updateShape to apply edits).  Returns null when pos is missing/invalid.
 * n < 2 is allowed: the shape is tracked but contributes no edges.
 */
export function extractPath(shape) {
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

export function pathEdgeCount(type, n) {
  if (!isPathType(type) || n < 2) return 0
  return isPathClosed(type) ? n : n - 1
}

/**
 * Write one path's capsule segments into flat instance arrays.
 * endpoints: Float32Array, 4 floats per edge.  colors: Uint8Array, 4 bytes/edge.
 * Returns the number of edges written.
 */
export function writePathEdges(pts, n, closed, endpoints, colors, edgeStart, rgba) {
  const count = closed ? n : n - 1
  if (n < 2 || count <= 0) return 0
  const r = rgba[0]
  const g = rgba[1]
  const b = rgba[2]
  const a = rgba[3]
  for (let k = 0; k < count; k++) {
    const j = k + 1 === n ? 0 : k + 1
    const o = (edgeStart + k) * 4
    endpoints[o] = pts[k * 2]
    endpoints[o + 1] = pts[k * 2 + 1]
    endpoints[o + 2] = pts[j * 2]
    endpoints[o + 3] = pts[j * 2 + 1]
    colors[o] = r
    colors[o + 1] = g
    colors[o + 2] = b
    colors[o + 3] = a
  }
  return count
}

// ---------------------------------------------------------------------------
// Camera helpers (world image px -> CSS px; affine, OSD is a similarity)
// ---------------------------------------------------------------------------

function num(v, d) {
  return Number.isFinite(+v) ? +v : d
}

/**
 * Normalise an affine camera ({m00,m01,m10,m11,tx,ty}, as from cameraFromOsd).
 * css.x = m00*x + m01*y + tx ; css.y = m10*x + m11*y + ty.
 *
 * sx / sy are the lengths of the world x / y axis images in CSS px.  For OSD
 * cameras sx === sy (uniform scale) and the two columns are orthogonal; our
 * SDF primitives are exact for that similarity case (incl. rotation & mirror)
 * and for axis-aligned non-uniform scale.  A sheared affine is NOT a supported
 * camera for rounded/elliptical SDFs (cameraFromOsd never produces one).
 */
export function readCamera(cam) {
  const c = cam || {}
  const m00 = num(c.m00, 1)
  const m01 = num(c.m01, 0)
  const m10 = num(c.m10, 0)
  const m11 = num(c.m11, 1)
  const tx = num(c.tx, 0)
  const ty = num(c.ty, 0)
  const sx = Math.hypot(m00, m10) || 1e-9
  const sy = Math.hypot(m01, m11) || 1e-9
  const det = m00 * m11 - m01 * m10
  const cos = m00 / sx
  const sin = m10 / sx
  const ortho = Math.abs(m00 * m01 + m10 * m11) <= 1e-3 * sx * sy
  const uniform = Math.abs(sx - sy) <= 1e-3 * Math.max(sx, sy)
  return { m00, m01, m10, m11, tx, ty, sx, sy, cos, sin, det, isSimilarity: ortho && uniform }
}

export function worldToCss(cam, x, y) {
  return { x: cam.m00 * x + cam.m01 * y + cam.tx, y: cam.m10 * x + cam.m11 * y + cam.ty }
}

export function cssToWorld(cam, x, y) {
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
 * World-space AABB of the viewport (conservative for rotated cameras: the view
 * is a rotated parallelogram, we take the AABB of its four corners), expanded
 * by marginCss.  Used to cull path shapes before issuing draw ranges.
 * Returns [minX,minY,maxX,maxY] or null when the camera is singular.
 */
export function worldViewBounds(cam, cssW, cssH, marginCss = 0) {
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
  const mx = marginCss / (cam.sx || 1)
  const my = marginCss / (cam.sy || 1)
  return [minX - mx, minY - my, maxX + mx, maxY + my]
}

/** Does the world AABB `bbox` intersect `bounds` (both [minX,minY,maxX,maxY])? */
export function boundsIntersect(bbox, bounds) {
  return !(bbox[2] < bounds[0] || bbox[0] > bounds[2] || bbox[3] < bounds[1] || bbox[1] > bounds[3])
}
