// Doodle 2.0 — read-only point cloud data preparation (pure CPU; no DOM/WebGL).
//
// `buildPointCloud(input, opts)` turns arbitrary point positions + colours into a
// compact, GPU-ready dataset:
//
//   exact layer   pos Float32Array(2N) + RGBA Uint8Array(4N)  (真实逐点 RGBA)
//                 + origin Uint32Array(N) (排序后下标 -> 输入下标) + 64×64 tile chunks
//   LOD layers    per-cell centroid / dominant colour / count, built for ~7 cell
//                 sizes adapted to the data span (span/8 .. span/512 by default),
//                 every layer tile-sorted so the renderer can cull and draw runs.
//   hit index     64×64 CSR grid over bounds (Uint32 point indices).
//
// Input:
//   positions: Float32Array(2N) | number[] (or any array-like of 2N finite numbers)
//   colors:    Uint8Array(4N) RGBA | Uint8Array(3N) RGB
//              | Uint32Array(N) of 0xRRGGBB (values > 0xFFFFFF are treated as 0xAARRGGBB)
//              | hex string[] (length N) | single color (hex string / 0xRRGGBB / [r,g,b(,a)])
//              | undefined -> opts.color ?? DEFAULT_COLOR
//   input may be {positions, colors} or the positions array itself.
//
// Colour policy (K ≤ 64):
//   * exact layer always stores the exact per-point RGBA (no palette loss).
//   * unique colours ≤ K (default 64): LOD dominant colour is the exact mode of the
//     cell, using all unique colours as the palette.
//   * unique colours > K: palette = top-K by frequency; all other colours share an
//     "other" bin whose representative is the (K+1)-th most frequent colour (a real
//     colour). Cell dominant = argmax(top-K counts, other count). `colorStats`
//     returns top-K + one `other` entry (counts sum to N), so legends stay honest.
//   * LOD colours are the cell's dominant colour only; minority colours are lost
//     (reported as `fidelity.dominantShare` / `multiColorCells`).
//
// All sizes are derived from the actual bounds — there is no hard-coded 4096 or
// 8-colour palette. `opts.width/height` (image pixels, as passed by the Doodle
// facade) are used only to extend the world bounds to the image rectangle; LOD
// cells always adapt to the resulting span.

import { colorToRgba, packRgba, unpackRgba } from "./color.js"

export const POINT_CLOUD_VERSION = 1
export const DEFAULT_COLOR = "#ff5d6c"
export const MAX_PALETTE = 64

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v)
const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now())

/** Deterministic integer hash → [0,1); stable LOD jitter / tie-breaking. */
export function hash01(i, salt = 0) {
  let h = Math.imul((i ^ salt) >>> 0, 0x9e3779b1)
  h ^= h >>> 15
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

export function rgbaToHex(r, g, b, a = 255) {
  const h = (v) => (v < 16 ? "0" : "") + (v & 255).toString(16)
  return a >= 255 ? `#${h(r)}${h(g)}${h(b)}` : `#${h(r)}${h(g)}${h(b)}${h(a)}`
}

/** Parse [r,g,b(,a)] from a single color value; returns null if it is not a single color. */
function singleColorRgba(v) {
  if (v == null) return null
  if (typeof v === "string" || typeof v === "number") return colorToRgba(v, [255, 0, 0, 255])
  if (Array.isArray(v) && (v.length === 3 || v.length === 4) && v.every((x) => typeof x === "number")) {
    return colorToRgba(v, [255, 0, 0, 255])
  }
  if (typeof v === "object" && v !== null && Number.isFinite(v.r) && Number.isFinite(v.g) && Number.isFinite(v.b)) {
    return colorToRgba([v.r, v.g, v.b, v.a == null ? 255 : v.a], [255, 0, 0, 255])
  }
  return null
}

function finiteColorRgba(c, fallback) {
  const out = colorToRgba(c, fallback)
  if (!out || out.length !== 4 || out.some((x) => !Number.isFinite(x))) return fallback
  return out
}

function readPositions(input, opts) {
  let raw = input
  if (input && typeof input === "object" && !Array.isArray(input) && !ArrayBuffer.isView(input)) {
    raw = input.positions ?? input.pos ?? input.points ?? null
  }
  if (raw == null) throw new TypeError("buildPointCloud: positions array is required")
  let arr
  if (raw instanceof Float32Array) arr = raw
  else if (ArrayBuffer.isView(raw)) {
    if (raw.length % 2 !== 0) throw new TypeError("buildPointCloud: positions length must be even (x,y pairs)")
    arr = new Float32Array(raw.length)
    for (let i = 0; i < raw.length; i++) {
      const v = raw[i]
      if (!Number.isFinite(v)) throw new TypeError(`buildPointCloud: non-finite position at ${i}`)
      arr[i] = v
    }
  } else if (Array.isArray(raw) || (typeof raw === "object" && typeof raw.length === "number")) {
    if (raw.length % 2 !== 0) throw new TypeError("buildPointCloud: positions length must be even (x,y pairs)")
    arr = new Float32Array(raw.length)
    for (let i = 0; i < raw.length; i++) {
      const v = raw[i]
      if (!Number.isFinite(v)) throw new TypeError(`buildPointCloud: non-finite position at ${i}`)
      arr[i] = v
    }
  } else {
    throw new TypeError("buildPointCloud: positions must be Float32Array(2N) or number[]")
  }
  if (arr.length % 2 !== 0) throw new TypeError("buildPointCloud: positions length must be even (x,y pairs)")
  return { arr, n: arr.length >> 1 }
}

function readColorInput(input, opts) {
  if (input && typeof input === "object" && !Array.isArray(input) && !ArrayBuffer.isView(input)) {
    if (input.colors != null) return input.colors
    if (input.color != null) return input.color
  }
  if (opts.colors != null) return opts.colors
  if (opts.color != null) return opts.color
  return undefined
}

function normalizeBounds(computed, opts) {
  let { minX, minY, maxX, maxY } = computed
  const include = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  // image rectangle (the Doodle facade passes the OSD image width/height)
  const w = Number(opts.width)
  const h = Number(opts.height)
  if (w > 0 && h > 0) {
    include(0, 0)
    include(w, h)
  }
  const b = opts.bounds
  if (b) {
    if (Array.isArray(b) && b.length >= 4) {
      include(b[0], b[1])
      include(b[2], b[3])
    } else if (Number.isFinite(b.width) && Number.isFinite(b.height)) {
      const x = Number.isFinite(b.x) ? b.x : Number.isFinite(b.minX) ? b.minX : 0
      const y = Number.isFinite(b.y) ? b.y : Number.isFinite(b.minY) ? b.minY : 0
      include(x, y)
      include(x + b.width, y + b.height)
    } else {
      include(Number(b.minX), Number(b.minY))
      include(Number(b.maxX), Number(b.maxY))
    }
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
    minX = minY = maxX = maxY = 0
  }
  const width = Math.max(0, maxX - minX)
  const height = Math.max(0, maxY - minY)
  return { minX, minY, maxX, maxY, width, height }
}

function readBounds(positions, n, opts) {
  if (n === 0) {
    let minX = 0, minY = 0, maxX = 0, maxY = 0
    const w = Number(opts.width), h = Number(opts.height)
    if (w > 0 && h > 0) { maxX = w; maxY = h }
    return normalizeBounds({ minX, minY, maxX, maxY }, { ...opts, width: 0, height: 0 })
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (let i = 0; i < n; i++) {
    const x = positions[2 * i]
    const y = positions[2 * i + 1]
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError(`buildPointCloud: non-finite position at point ${i}`)
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  return normalizeBounds({ minX, minY, maxX, maxY }, opts)
}

/**
 * Parse any supported colour input into raw RGBA bytes + a frequency map of packed
 * 0xAARRGGBB keys. Does not allocate per-point JS objects.
 */
function parseColors(colorInput, n) {
  const counts = new Map()
  let raw = null
  let mode = "single"
  let defaultRgba = [255, 255, 255, 255]
  const countKey = (key) => counts.set(key, (counts.get(key) || 0) + 1)

  if (colorInput == null) {
    mode = "default"
    defaultRgba = finiteColorRgba(DEFAULT_COLOR, [255, 93, 108, 255])
    raw = new Uint8Array(n * 4)
    for (let i = 0; i < n; i++) {
      raw[4 * i] = defaultRgba[0]; raw[4 * i + 1] = defaultRgba[1]; raw[4 * i + 2] = defaultRgba[2]; raw[4 * i + 3] = defaultRgba[3]
    }
    if (n > 0) counts.set(packRgba(defaultRgba[0], defaultRgba[1], defaultRgba[2], defaultRgba[3]), n)
    return { raw, counts, mode }
  }

  // ---- single color (string / number / 3-4 number tuple / {r,g,b,a}) ----
  const single = singleColorRgba(colorInput)
  if (single) {
    defaultRgba = finiteColorRgba(single, [255, 0, 0, 255])
    mode = "single"
    raw = new Uint8Array(n * 4)
    for (let i = 0; i < n; i++) {
      raw[4 * i] = defaultRgba[0]; raw[4 * i + 1] = defaultRgba[1]; raw[4 * i + 2] = defaultRgba[2]; raw[4 * i + 3] = defaultRgba[3]
    }
    if (n > 0) counts.set(packRgba(defaultRgba[0], defaultRgba[1], defaultRgba[2], defaultRgba[3]), n)
    return { raw, counts, mode }
  }

  // ---- per-point typed arrays ----
  if (ArrayBuffer.isView(colorInput)) {
    const view = colorInput
    if (view instanceof Uint8Array || view instanceof Uint8ClampedArray) {
      if (view.length === n * 4) {
        mode = "rgba8"
        raw = view instanceof Uint8Array ? view : new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
        for (let i = 0; i < n; i++) {
          countKey(packRgba(raw[4 * i], raw[4 * i + 1], raw[4 * i + 2], raw[4 * i + 3]))
        }
        return { raw, counts, mode, borrow: true }
      }
      if (view.length === n * 3) {
        mode = "rgb8"
        raw = new Uint8Array(n * 4)
        for (let i = 0; i < n; i++) {
          const r = view[3 * i], g = view[3 * i + 1], b = view[3 * i + 2]
          raw[4 * i] = r; raw[4 * i + 1] = g; raw[4 * i + 2] = b; raw[4 * i + 3] = 255
          countKey(packRgba(r, g, b, 255))
        }
        return { raw, counts, mode, borrow: true }
      }
      throw new TypeError(`buildPointCloud: Uint8 colors must be RGBA (${n * 4} bytes) or RGB (${n * 3} bytes), got ${view.length}`)
    }
    if (view instanceof Uint32Array) {
      if (view.length !== n) throw new TypeError(`buildPointCloud: Uint32 colors must have length N=${n}, got ${view.length}`)
      mode = "u32"
      raw = new Uint8Array(n * 4)
      for (let i = 0; i < n; i++) {
        const v = view[i] >>> 0
        let r, g, b, a
        if (v > 0xffffff) {
          a = (v >>> 24) & 255; r = (v >>> 16) & 255; g = (v >>> 8) & 255; b = v & 255
        } else {
          r = (v >>> 16) & 255; g = (v >>> 8) & 255; b = v & 255; a = 255
        }
        raw[4 * i] = r; raw[4 * i + 1] = g; raw[4 * i + 2] = b; raw[4 * i + 3] = a
        countKey(packRgba(r, g, b, a))
      }
      return { raw, counts, mode }
    }
    throw new TypeError("buildPointCloud: colors must be Uint8Array RGBA/RGB, Uint32Array, hex string[], or a single color")
  }

  // ---- per-point array (hex strings, or numeric packed colours when N > 4) ----
  if (Array.isArray(colorInput)) {
    const perPoint = colorInput.length === n && (n > 4 || typeof colorInput[0] === "string" || n === 1)
    if (!perPoint) {
      // length 1 string with N>1 → treat as a single color (lenient)
      if (colorInput.length === 1) {
        return parseColors(colorInput[0], n)
      }
      throw new TypeError(`buildPointCloud: colors[] length ${colorInput.length} does not match N=${n}`)
    }
    mode = typeof colorInput[0] === "string" ? "hex[]" : "packed[]"
    raw = new Uint8Array(n * 4)
    for (let i = 0; i < n; i++) {
      const c = colorInput[i]
      const rgba = finiteColorRgba(c, [255, 0, 0, 255])
      raw[4 * i] = rgba[0]; raw[4 * i + 1] = rgba[1]; raw[4 * i + 2] = rgba[2]; raw[4 * i + 3] = rgba[3]
      countKey(packRgba(rgba[0], rgba[1], rgba[2], rgba[3]))
    }
    return { raw, counts, mode }
  }

  throw new TypeError("buildPointCloud: unsupported colors input")
}

function buildPalette(counts, n, maxPalette) {
  const entries = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])
  const uniqueColors = entries.length
  const K = clamp(Math.floor(maxPalette) || MAX_PALETTE, 1, MAX_PALETTE)
  const use = Math.min(K, uniqueColors)
  const top = entries.slice(0, use)
  const otherEntry = entries[use] || null
  const palette = top.map(([color, count]) => {
    const rgba = unpackRgba(color)
    return { color, rgba, hex: rgbaToHex(rgba[0], rgba[1], rgba[2], rgba[3]), count }
  })
  const paletteKeys = top.map((e) => e[0])
  const otherColor = otherEntry ? otherEntry[0] : 0
  const otherCount = otherEntry ? n - top.reduce((s, e) => s + e[1], 0) : 0
  const bins = use + (otherEntry ? 1 : 0)
  const keyToBin = new Map()
  for (let i = 0; i < paletteKeys.length; i++) keyToBin.set(paletteKeys[i], i)
  const binRgba = new Array(bins)
  for (let i = 0; i < use; i++) binRgba[i] = palette[i].rgba
  if (otherEntry) binRgba[use] = unpackRgba(otherColor)
  const colorStats = palette.map((p) => ({ color: p.color, rgba: p.rgba, hex: p.hex, count: p.count }))
  if (otherEntry) {
    const rgba = unpackRgba(otherColor)
    colorStats.push({ color: otherColor, rgba, hex: rgbaToHex(rgba[0], rgba[1], rgba[2], rgba[3]), count: otherCount, other: true })
  }
  return { palette, paletteKeys, otherColor, otherCount, bins, keyToBin, binRgba, colorStats, uniqueColors, topK: use, hasOther: !!otherEntry, maxPalette: K }
}

/** Assign each point a palette bin (0..bins-1) from its raw RGBA bytes. */
function assignBins(raw, n, pal, cats) {
  if (pal.bins === 1) { cats.fill(0); return }
  const { keyToBin, bins } = pal
  const otherBin = bins - 1
  const hasOther = pal.hasOther
  for (let i = 0; i < n; i++) {
    const key = packRgba(raw[4 * i], raw[4 * i + 1], raw[4 * i + 2], raw[4 * i + 3])
    const b = keyToBin.get(key)
    cats[i] = b === undefined ? (hasOther ? otherBin : 0) : b
  }
}

function tileLayout(bounds, span, opts) {
  const divisions = clamp(Math.floor(opts.tileDivisions ?? 64), 1, 128)
  const tileSize = Math.max(span / divisions, 1e-9)
  const tilesX = clamp(Math.max(1, Math.ceil(bounds.width / tileSize - 1e-9)), 1, divisions)
  const tilesY = clamp(Math.max(1, Math.ceil(bounds.height / tileSize - 1e-9)), 1, divisions)
  return { tileSize, tilesX, tilesY, tileCount: tilesX * tilesY, divisions }
}

/** Counting-sort points by tile. Returns contiguous chunks, source indices, etc. */
function tileSort(rawPos, rawColors, rawCats, n, bounds, layout) {
  const { tileSize, tilesX, tilesY, tileCount } = layout
  const { minX, minY } = bounds
  const tileOf = new Uint16Array(n)
  const counts = new Uint32Array(tileCount)
  for (let i = 0; i < n; i++) {
    let tx = Math.floor((rawPos[2 * i] - minX) / tileSize)
    let ty = Math.floor((rawPos[2 * i + 1] - minY) / tileSize)
    if (tx < 0) tx = 0; else if (tx >= tilesX) tx = tilesX - 1
    if (ty < 0) ty = 0; else if (ty >= tilesY) ty = tilesY - 1
    const t = ty * tilesX + tx
    tileOf[i] = t
    counts[t]++
  }
  const start = new Int32Array(tileCount + 1)
  for (let t = 0; t < tileCount; t++) start[t + 1] = start[t] + counts[t]
  const cursor = start.slice(0, tileCount)
  const pos = new Float32Array(n * 2)
  const colors = new Uint8Array(n * 4)
  const cats = new Uint8Array(n)
  const origin = new Uint32Array(n)
  for (let i = 0; i < n; i++) {
    const j = cursor[tileOf[i]]++
    pos[2 * j] = rawPos[2 * i]
    pos[2 * j + 1] = rawPos[2 * i + 1]
    colors[4 * j] = rawColors[4 * i]
    colors[4 * j + 1] = rawColors[4 * i + 1]
    colors[4 * j + 2] = rawColors[4 * i + 2]
    colors[4 * j + 3] = rawColors[4 * i + 3]
    cats[j] = rawCats[i]
    origin[j] = i
  }
  const chunks = []
  for (let t = 0; t < tileCount; t++) {
    const count = counts[t]
    if (!count) continue
    const s = start[t]
    let minXc = Infinity, minYc = Infinity, maxXc = -Infinity, maxYc = -Infinity
    for (let j = s; j < s + count; j++) {
      const x = pos[2 * j], y = pos[2 * j + 1]
      if (x < minXc) minXc = x
      if (x > maxXc) maxXc = x
      if (y < minYc) minYc = y
      if (y > maxYc) maxYc = y
    }
    chunks.push({ index: t, start: s, count, minX: minXc, minY: minYc, maxX: maxXc, maxY: maxYc })
  }
  return { pos, colors, cats, origin, chunks, tileOf }
}

function buildHitIndex(pos, n, bounds, hitDivisions) {
  const cols = clamp(Math.floor(hitDivisions ?? 64), 1, 256)
  const rows = cols
  const cellW = bounds.width > 0 ? bounds.width / cols : 1
  const cellH = bounds.height > 0 ? bounds.height / rows : 1
  const M = cols * rows
  const counts = new Uint32Array(M)
  const cellOf = (i) => {
    let cx = Math.floor((pos[2 * i] - bounds.minX) / cellW)
    let cy = Math.floor((pos[2 * i + 1] - bounds.minY) / cellH)
    if (cx < 0) cx = 0; else if (cx >= cols) cx = cols - 1
    if (cy < 0) cy = 0; else if (cy >= rows) cy = rows - 1
    return cy * cols + cx
  }
  for (let i = 0; i < n; i++) counts[cellOf(i)]++
  const start = new Int32Array(M + 1)
  for (let c = 0; c < M; c++) start[c + 1] = start[c] + counts[c]
  const cursor = start.slice(0, M)
  const idx = new Uint32Array(n)
  for (let i = 0; i < n; i++) idx[cursor[cellOf(i)]++] = i
  return { cols, rows, cellW, cellH, minX: bounds.minX, minY: bounds.minY, start, idx }
}

const JITTER_SALT_X = 0x1b873593
const JITTER_SALT_Y = 0xcc9e2d51

function aggregateLevel(exact, cats, n, bounds, layout, cell, opts, pal) {
  const { minX, minY, maxX, maxY, width, height } = bounds
  const gw = Math.max(1, Math.ceil(width / cell - 1e-9))
  const gh = Math.max(1, Math.ceil(height / cell - 1e-9))
  const M = gw * gh
  const count = new Uint32Array(M)
  const sumX = new Float64Array(M)
  const sumY = new Float64Array(M)
  const bins = pal.bins
  const cc = new Uint16Array(M * bins)
  for (let i = 0; i < n; i++) {
    const x = exact.pos[2 * i], y = exact.pos[2 * i + 1]
    // Use real division (not * (1/cell)) so cell boundaries match the canonical
    // floor((x-minX)/cell) used by tests/hit indexing; avoids 1-ulp misclassification.
    let cx = Math.floor((x - minX) / cell)
    let cy = Math.floor((y - minY) / cell)
    if (cx < 0) cx = 0; else if (cx >= gw) cx = gw - 1
    if (cy < 0) cy = 0; else if (cy >= gh) cy = gh - 1
    const ci = cy * gw + cx
    count[ci]++
    sumX[ci] += x
    sumY[ci] += y
    const k = ci * bins + cats[i]
    if (cc[k] < 65535) cc[k]++ // saturating per-colour counts (argmax only; total count is exact)
  }
  let occ = 0
  for (let ci = 0; ci < M; ci++) if (count[ci]) occ++
  const occList = new Uint32Array(occ)
  const occTile = new Uint16Array(occ)
  const outPosTmp = new Float32Array(occ * 2)
  const outCountTmp = new Uint32Array(occ)
  const outBinTmp = new Uint8Array(occ)
  const tileCounts = new Uint32Array(layout.tileCount)
  const jitter = opts.lodJitter == null ? 0.35 : Number(opts.lodJitter)
  let domSum = 0
  let multiColorCells = 0
  let otherDominated = 0
  let oi = 0
  const { tileSize, tilesX, tilesY, tileCount } = layout
  for (let ci = 0; ci < M; ci++) {
    const c = count[ci]
    if (!c) continue
    occList[oi] = ci
    const base = ci * bins
    let bestBin = 0, bestCount = -1, kinds = 0
    for (let k = 0; k < bins; k++) {
      const v = cc[base + k]
      if (v > 0) kinds++
      if (v > bestCount) { bestCount = v; bestBin = k }
    }
    domSum += bestCount
    if (kinds > 1) multiColorCells++
    if (pal.hasOther && bestBin === bins - 1) otherDominated++
    outBinTmp[oi] = bestBin
    const cx = ci % gw
    const cy = (ci / gw) | 0
    let x = sumX[ci] / c
    let y = sumY[ci] / c
    if (jitter > 0) {
      const x0 = minX + cx * cell, y0 = minY + cy * cell
      // Keep the jittered centroid safely inside its own cell (and bounds): after
      // storing to Float32 a position clamped to an exact cell edge may round across
      // the boundary and floor() would classify it as the neighbouring cell.
      const inset = 1e-3 * cell
      const x1 = Math.min(x0 + cell, maxX) - inset
      const y1 = Math.min(y0 + cell, maxY) - inset
      const jx = (hash01(ci, JITTER_SALT_X) - 0.5) * jitter * cell
      const jy = (hash01(ci, JITTER_SALT_Y) - 0.5) * jitter * cell
      x = x1 > x0 + inset ? clamp(x + jx, x0 + inset, x1) : x0
      y = y1 > y0 + inset ? clamp(y + jy, y0 + inset, y1) : y0
    }
    outPosTmp[2 * oi] = x
    outPosTmp[2 * oi + 1] = y
    outCountTmp[oi] = c
    let tx = Math.floor((x - minX) / tileSize)
    let ty = Math.floor((y - minY) / tileSize)
    if (tx < 0) tx = 0; else if (tx >= tilesX) tx = tilesX - 1
    if (ty < 0) ty = 0; else if (ty >= tilesY) ty = tilesY - 1
    const t = ty * tilesX + tx
    occTile[oi] = t
    tileCounts[t]++
    oi++
  }
  // sort aggregate points by tile (contiguous chunks for culling)
  const start = new Int32Array(tileCount + 1)
  for (let t = 0; t < tileCount; t++) start[t + 1] = start[t] + tileCounts[t]
  const cursor = start.slice(0, tileCount)
  const pos = new Float32Array(occ * 2)
  const colors = new Uint8Array(occ * 4)
  const counts = new Uint32Array(occ)
  for (let k = 0; k < occ; k++) {
    const j = cursor[occTile[k]]++
    pos[2 * j] = outPosTmp[2 * k]
    pos[2 * j + 1] = outPosTmp[2 * k + 1]
    const rgba = pal.binRgba[outBinTmp[k]]
    colors[4 * j] = rgba[0]; colors[4 * j + 1] = rgba[1]; colors[4 * j + 2] = rgba[2]; colors[4 * j + 3] = rgba[3]
    counts[j] = outCountTmp[k]
  }
  const chunks = []
  for (let t = 0; t < tileCount; t++) {
    const c = tileCounts[t]
    if (!c) continue
    const s = start[t]
    let minXc = Infinity, minYc = Infinity, maxXc = -Infinity, maxYc = -Infinity
    for (let j = s; j < s + c; j++) {
      const x = pos[2 * j], y = pos[2 * j + 1]
      if (x < minXc) minXc = x
      if (x > maxXc) maxXc = x
      if (y < minYc) minYc = y
      if (y > maxYc) maxYc = y
    }
    chunks.push({ index: t, start: s, count: c, minX: minXc, minY: minYc, maxX: maxXc, maxY: maxYc })
  }
  return {
    layer: {
      kind: "lod",
      cell,
      n: occ,
      pos,
      colors,
      counts,
      chunks,
      jitter,
      grid: { cols: gw, rows: gh },
      fidelity: {
        dominantShare: n ? domSum / n : 1,
        multiColorCells,
        cells: occ,
        otherDominated,
      },
    },
    domSum,
  }
}

/**
 * Build a point-cloud dataset.
 *
 * @param {{positions: Float32Array|number[], colors?: any, color?: any}|Float32Array|number[]} input
 * @param {object} [opts]
 *   width, height        - optional image-pixel extent; world bounds are expanded to include 0..w × 0..h
 *   bounds               - optional explicit world rect (expanded to include data); {minX,minY,maxX,maxY} or {x,y,width,height}
 *   color                - default single colour when input has no colours (default DEFAULT_COLOR)
 *   maxPalette           - top-K palette for LOD (1..64; default 64)
 *   lodLevels            - number of LOD levels (default 7)
 *   lodDivisions         - finest cell = span / lodDivisions (default 512 → span/512 … span/8)
 *   lodGrowth            - cell growth factor (default 2)
 *   lodJitter            - centroid jitter as fraction of cell (default 0.35; 0 = exact centroid)
 *   tileDivisions        - tile = span / tileDivisions (default 64 → ≤ 4096 chunks per layer)
 *   hitDivisions         - hit grid columns/rows (default 64 → 64×64)
 *   seed                 - reserved (jitter is hash-based / deterministic)
 * @returns {object} dataset
 */
export function buildPointCloud(input, opts = {}) {
  const tStart = now()
  const { arr: rawPos, n } = readPositions(input, opts)
  const colorInput = readColorInput(input, opts)
  const bounds = readBounds(rawPos, n, opts)
  const span = Math.max(bounds.width, bounds.height) || 1
  const tBounds = now()

  const parsedColors = parseColors(colorInput, n)
  const rawColors = parsedColors.raw
  const pal = buildPalette(parsedColors.counts, n, opts.maxPalette ?? MAX_PALETTE)
  const catsRaw = new Uint8Array(n)
  assignBins(rawColors, n, pal, catsRaw)
  const tColors = now()

  const layout = tileLayout(bounds, span, opts)
  let exact
  let hit
  let lod = []
  const timings = { colorsMs: tColors - tBounds, lodPerLevel: [] }
  let tTile = tColors

  if (n === 0) {
    exact = { kind: "exact", n: 0, pos: new Float32Array(0), colors: new Uint8Array(0), origin: new Uint32Array(0), chunks: [] }
    hit = {
      cols: clamp(Math.floor(opts.hitDivisions ?? 64), 1, 256), rows: clamp(Math.floor(opts.hitDivisions ?? 64), 1, 256),
      cellW: 1, cellH: 1, minX: bounds.minX, minY: bounds.minY,
      start: new Int32Array(clamp(Math.floor(opts.hitDivisions ?? 64), 1, 256) ** 2 + 1), idx: new Uint32Array(0),
    }
    lod = []
  } else {
    const sorted = tileSort(rawPos, rawColors, catsRaw, n, bounds, layout)
    const tTileEnd = now()
    timings.tileSortMs = tTileEnd - tTile
    exact = { kind: "exact", n, pos: sorted.pos, colors: sorted.colors, origin: sorted.origin, chunks: sorted.chunks }
    const tHit0 = now()
    hit = buildHitIndex(exact.pos, n, bounds, opts.hitDivisions ?? 64)
    const tHit1 = now()
    timings.hitMs = tHit1 - tHit0

    // LOD cells: adaptive to span. finest = span / lodDivisions; coarser × growth.
    const finest = opts.lodDivisions ? span / Math.max(1, Number(opts.lodDivisions)) : span / 512
    const growth = opts.lodGrowth ? Number(opts.lodGrowth) : 2
    const levels = clamp(Math.floor(opts.lodLevels ?? 7), 1, 12)
    let cells
    if (Array.isArray(opts.lodCells) && opts.lodCells.length) {
      cells = opts.lodCells.map(Number).filter((c) => Number.isFinite(c) && c > 0)
    } else {
      cells = []
      for (let k = 0; k < levels; k++) cells.push(finest * Math.pow(growth, k))
    }
    // coarsest → finest (renderer selection order)
    cells = [...new Set(cells)].sort((a, b) => b - a)
    let tLod = now()
    for (const cell of cells) {
      const a = now()
      const res = aggregateLevel(exact, sorted.cats, n, bounds, layout, cell, opts, pal)
      const b = now()
      lod.push(res.layer)
      timings.lodPerLevel.push({ cell, ms: b - a, count: res.layer.n, chunks: res.layer.chunks.length })
      tLod = b
    }
    timings.lodMs = tLod - tHit1
  }
  timings.totalMs = now() - tStart

  let bytes = 0
  const byteParts = {}
  const addBytes = (name, v) => { const b = v.byteLength || 0; byteParts[name] = (byteParts[name] || 0) + b; bytes += b }
  addBytes("exactPos", exact.pos)
  addBytes("exactColors", exact.colors)
  addBytes("exactOrigin", exact.origin)
  addBytes("hitIndex", hit.idx)
  addBytes("hitStart", hit.start)
  for (const l of lod) {
    addBytes("lodPos", l.pos)
    addBytes("lodColors", l.colors)
    addBytes("lodCounts", l.counts)
  }
  byteParts.total = bytes

  const dataset = {
    version: POINT_CLOUD_VERSION,
    n,
    count: n,
    bounds,
    span,
    exact,
    lod,
    lodCells: lod.map((l) => l.cell),
    hit,
    palette: pal.palette,
    paletteKeys: pal.paletteKeys,
    otherColor: pal.otherColor,
    otherCount: pal.otherCount,
    colorStats: pal.colorStats,
    uniqueColors: pal.uniqueColors,
    paletteSize: pal.palette.length,
    colorMode: parsedColors.mode,
    fidelity: lod.map((l) => ({ cell: l.cell, ...l.fidelity })),
    timings,
    bytes: byteParts,
    meta: {
      maxPalette: pal.maxPalette,
      topK: pal.topK,
      hasOther: pal.hasOther,
      lodLevels: lod.length,
      lodJitter: opts.lodJitter == null ? 0.35 : Number(opts.lodJitter),
      tileDivisions: layout.divisions,
      tileSize: layout.tileSize,
      tilesX: layout.tilesX,
      tilesY: layout.tilesY,
      tileCount: layout.tileCount,
      hitDivisions: hit.cols,
      colorMode: parsedColors.mode,
      width: Number(opts.width) || null,
      height: Number(opts.height) || null,
    },
  }
  return dataset
}

/**
 * Nearest exact point within `radiusWorld` (grid-accelerated; never scans all N).
 * Returns {index, sourceIndex, x, y, r,g,b,a, rgba, color, colorInt, hex, distance, checked, queryMs}
 * where `index` is the internal (tile-sorted) index used by the renderer ring and
 * `sourceIndex` is the original input index; `color` is a '#rrggbb[aa]' string and
 * `colorInt` is packed 0xAARRGGBB. Returns null if nothing is within the radius.
 */
export function pickPoint(dataset, wx, wy, radiusWorld) {
  if (!dataset || !dataset.hit || !(dataset.n > 0)) return null
  const t0 = now()
  const { hit, exact, bounds } = dataset
  const { start, idx, cols, rows, cellW, cellH } = hit
  const r = Math.max(1e-9, Number.isFinite(radiusWorld) ? radiusWorld : 0)
  const minX = bounds.minX, minY = bounds.minY
  let cx0 = Math.floor((wx - r - minX) / cellW)
  let cx1 = Math.floor((wx + r - minX) / cellW)
  let cy0 = Math.floor((wy - r - minY) / cellH)
  let cy1 = Math.floor((wy + r - minY) / cellH)
  if (cx0 < 0) cx0 = 0
  if (cy0 < 0) cy0 = 0
  if (cx1 >= cols) cx1 = cols - 1
  if (cy1 >= rows) cy1 = rows - 1
  const pos = exact.pos
  let bestD2 = r * r
  let best = -1
  let checked = 0
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const c = cy * cols + cx
      const s = start[c], e = start[c + 1]
      for (let k = s; k < e; k++) {
        const i = idx[k]
        const dx = pos[2 * i] - wx
        const dy = pos[2 * i + 1] - wy
        const d2 = dx * dx + dy * dy
        checked++
        if (d2 <= bestD2) { bestD2 = d2; best = i }
      }
    }
  }
  if (best < 0) return null
  const o = 4 * best
  const r8 = exact.colors[o], g8 = exact.colors[o + 1], b8 = exact.colors[o + 2], a8 = exact.colors[o + 3]
  const hex = rgbaToHex(r8, g8, b8, a8)
  const colorInt = packRgba(r8, g8, b8, a8)
  return {
    index: best,
    sourceIndex: exact.origin ? exact.origin[best] : best,
    x: pos[2 * best],
    y: pos[2 * best + 1],
    r: r8, g: g8, b: b8, a: a8,
    rgba: [r8, g8, b8, a8],
    color: hex,
    hex,
    colorInt,
    distance: Math.sqrt(bestD2),
    checked,
    queryMs: now() - t0,
  }
}

export { pickPoint as queryPointHit }
