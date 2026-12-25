// Node self-check for doodle/point-cloud.js — no browser, no WebGL.
//   node doodle/tests/point-cloud.test.mjs
// Covers: arbitrary bounds, LOD count conservation / centroids / dominant colours,
//         top-K palette + other bucket, all colour input formats, hit testing vs brute
//         force, determinism, edge cases, 1M uniform.
import assert from "node:assert/strict"
import {
  buildPointCloud, pickPoint, rgbaToHex, POINT_CLOUD_VERSION, MAX_PALETTE,
  getPointCloudCategories, filterPointCloud, queryPointCloud,
} from "../point-cloud.ts"

let passed = 0
let failed = 0
const tests = []
const test = (name, fn) => tests.push({ name, fn })
function run() {
  for (const t of tests) {
    try { t.fn(); passed++; console.log("PASS  " + t.name) }
    catch (err) { failed++; console.error("FAIL  " + t.name + "\n      " + (err?.stack || err)) }
  }
  console.log(`\n${passed} passed, ${failed} failed`)
  if (failed) process.exitCode = 1
}

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const PAL8 = ["#ff5d6c", "#ffb454", "#ffe66d", "#9be564", "#45e0b0", "#45c8ff", "#8a9bff", "#d18bff"]

/** deterministic points in a rectangle, 8-colour spatial-ish pattern (hex[]). */
function makeData(n, rect, seed = 0xd00d2026) {
  const rnd = mulberry32(seed)
  const positions = new Float32Array(n * 2)
  const colors = new Array(n)
  const { minX, minY, width, height } = rect
  for (let i = 0; i < n; i++) {
    const x = minX + rnd() * width
    const y = minY + rnd() * height
    positions[2 * i] = x
    positions[2 * i + 1] = y
    const k = Math.abs(Math.floor(((Math.atan2(y - minY - height / 2, x - minX - width / 2) + Math.PI) / (Math.PI * 2)) * 8 + (rnd() < 0.1 ? rnd() * 8 : 0))) % 8
    colors[i] = PAL8[k]
  }
  return { positions, colors }
}

function bruteNearest(positions, n, wx, wy, r) {
  let best = -1, bestD2 = r * r
  for (let i = 0; i < n; i++) {
    const dx = positions[2 * i] - wx, dy = positions[2 * i + 1] - wy
    const d2 = dx * dx + dy * dy
    if (d2 <= bestD2) { bestD2 = d2; best = i }
  }
  return { best, dist: Math.sqrt(bestD2) }
}

// ─────────────────────────────────────────────────────────────────────────────
test("build a small non-square, negative-origin cloud: bounds / chunks / origin / exact colours", () => {
  const n = 6000
  const raw = makeData(n, { minX: -500, minY: 100, width: 3000, height: 1200 })
  const ds = buildPointCloud({ positions: raw.positions, colors: raw.colors })
  assert.equal(ds.version, POINT_CLOUD_VERSION)
  assert.equal(ds.n, n)
  assert.equal(ds.count, n)
  assert.equal(ds.exact.n, n)
  assert.equal(ds.exact.origin.length, n)
  assert.equal(ds.exact.colors.length, n * 4)
  assert.equal(ds.exact.chunks.length > 0, true)

  // bounds equal data extents (no width/height passed)
  let mx = Infinity, Mx = -Infinity, my = Infinity, My = -Infinity
  for (let i = 0; i < n; i++) {
    const x = raw.positions[2 * i], y = raw.positions[2 * i + 1]
    if (x < mx) mx = x; if (x > Mx) Mx = x
    if (y < my) my = y; if (y > My) My = y
  }
  assert.equal(ds.bounds.minX, mx)
  assert.equal(ds.bounds.maxX, Mx)
  assert.equal(ds.bounds.minY, my)
  assert.equal(ds.bounds.maxY, My)
  assert.equal(ds.span, Math.max(Mx - mx, My - my))

  // chunks are contiguous in VBO order, sorted by tile, cover N, bounds contain points
  let acc = 0, lastTile = -1
  for (const ch of ds.exact.chunks) {
    assert.equal(ch.start, acc)
    assert.ok(ch.index > lastTile)
    lastTile = ch.index
    acc += ch.count
    for (let j = ch.start; j < ch.start + ch.count; j++) {
      const x = ds.exact.pos[2 * j], y = ds.exact.pos[2 * j + 1]
      assert.ok(x >= ch.minX - 1e-3 && x <= ch.maxX + 1e-3 && y >= ch.minY - 1e-3 && y <= ch.maxY + 1e-3)
    }
  }
  assert.equal(acc, n)

  // origin is a permutation; sorted positions/colours match the source point
  const seen = new Uint8Array(n)
  for (let j = 0; j < n; j++) {
    const src = ds.exact.origin[j]
    assert.ok(src >= 0 && src < n)
    assert.equal(seen[src], 0)
    seen[src] = 1
    assert.equal(ds.exact.pos[2 * j], raw.positions[2 * src])
    assert.equal(ds.exact.pos[2 * j + 1], raw.positions[2 * src + 1])
    assert.equal(ds.exact.colors[4 * j], parseInt(raw.colors[src].slice(1, 3), 16))
    assert.equal(ds.exact.colors[4 * j + 1], parseInt(raw.colors[src].slice(3, 5), 16))
    assert.equal(ds.exact.colors[4 * j + 2], parseInt(raw.colors[src].slice(5, 7), 16))
    assert.equal(ds.exact.colors[4 * j + 3], 255)
  }
  assert.equal(ds.uniqueColors, 8)
  assert.equal(ds.paletteSize, 8)
  assert.equal(ds.palette.length, 8)
  assert.equal(ds.colorStats.length, 8)
  assert.equal(ds.colorStats.reduce((s, c) => s + c.count, 0), n)
  assert.equal(ds.colorMode, "hex[]")
})

test("LOD: adaptive cells, count conservation == N, centroids/cells/counts match brute force, colours in palette", () => {
  const n = 6000
  const raw = makeData(n, { minX: -500, minY: 100, width: 3000, height: 1200 })
  const ds = buildPointCloud({ positions: raw.positions, colors: raw.colors })
  assert.equal(ds.lod.length, 7)
  assert.deepEqual(ds.lodCells, ds.lod.map((l) => l.cell))
  assert.equal(ds.lodCells[0], ds.span / 8)
  assert.equal(ds.lodCells[ds.lodCells.length - 1], ds.span / 512)
  for (let i = 1; i < ds.lod.length; i++) assert.ok(ds.lod[i].cell < ds.lod[i - 1].cell)

  const paletteInts = new Map(ds.palette.map((p) => [p.rgba.join(","), true]))
  if (ds.otherCount > 0) {
    const o = ds.colorStats.find((c) => c.other)
    paletteInts.set(o.rgba.join(","), true)
  }
  const { minX, minY } = ds.bounds

  for (const layer of ds.lod) {
    assert.equal(layer.kind, "lod")
    assert.ok(layer.n > 0)
    assert.equal(layer.pos.length, layer.n * 2)
    assert.equal(layer.colors.length, layer.n * 4)
    assert.equal(layer.counts.length, layer.n)
    assert.ok(layer.counts instanceof Uint32Array)
    let sum = 0
    for (let i = 0; i < layer.n; i++) sum += layer.counts[i]
    assert.equal(sum, n, `cell=${layer.cell}: sum(counts)==N`)

    // chunks contiguous & cover all aggregate points
    let acc = 0, last = -1
    for (const ch of layer.chunks) {
      assert.equal(ch.start, acc)
      assert.ok(ch.index > last)
      last = ch.index
      acc += ch.count
    }
    assert.equal(acc, layer.n)

    // brute-force cells: aggregate point -> cell (jitter stays inside its cell),
    // counts must equal the brute count of source points in that cell.
    const gw = Math.max(1, Math.ceil(ds.bounds.width / layer.cell - 1e-9))
    const gh = Math.max(1, Math.ceil(ds.bounds.height / layer.cell - 1e-9))
    const brute = new Map()
    for (let i = 0; i < n; i++) {
      let cx = Math.floor((ds.exact.pos[2 * i] - minX) / layer.cell)
      let cy = Math.floor((ds.exact.pos[2 * i + 1] - minY) / layer.cell)
      if (cx < 0) cx = 0; else if (cx >= gw) cx = gw - 1
      if (cy < 0) cy = 0; else if (cy >= gh) cy = gh - 1
      const k = cy * gw + cx
      brute.set(k, (brute.get(k) || 0) + 1)
    }
    let cellsSeen = new Set()
    for (let i = 0; i < layer.n; i++) {
      const x = layer.pos[2 * i], y = layer.pos[2 * i + 1]
      assert.ok(x >= ds.bounds.minX - 1e-3 && x <= ds.bounds.maxX + 1e-3, `cell=${layer.cell}: x in bounds`)
      assert.ok(y >= ds.bounds.minY - 1e-3 && y <= ds.bounds.maxY + 1e-3, `cell=${layer.cell}: y in bounds`)
      let cx = Math.floor((x - minX) / layer.cell)
      let cy = Math.floor((y - minY) / layer.cell)
      if (cx < 0) cx = 0; else if (cx >= gw) cx = gw - 1
      if (cy < 0) cy = 0; else if (cy >= gh) cy = gh - 1
      const k = cy * gw + cx
      assert.equal(layer.counts[i], brute.get(k), `cell=${layer.cell}: count matches brute for cell ${k}`)
      assert.equal(cellsSeen.has(k), false, `cell=${layer.cell}: one aggregate per cell`)
      cellsSeen.add(k)
      const c = [layer.colors[4 * i], layer.colors[4 * i + 1], layer.colors[4 * i + 2], layer.colors[4 * i + 3]]
      assert.ok(paletteInts.has(c.join(",")), `cell=${layer.cell}: aggregate colour is a palette/other colour`)
      assert.ok(layer.counts[i] >= 1)
    }
    assert.equal(cellsSeen.size, layer.n)
    // fidelity ranges
    assert.ok(layer.fidelity.dominantShare > 0 && layer.fidelity.dominantShare <= 1)
    assert.equal(layer.fidelity.cells, layer.n)
  }
})

test("LOD jitter=0 → aggregate point = exact centroid of its cell", () => {
  const n = 800
  const raw = makeData(n, { minX: 0, minY: 0, width: 400, height: 200 })
  const ds = buildPointCloud({ positions: raw.positions, colors: raw.colors }, { lodJitter: 0 })
  const layer = ds.lod.find((l) => l.cell === ds.lodCells[3])
  const cell = layer.cell
  const { minX, minY } = ds.bounds
  const sums = new Map()
  const gw = Math.max(1, Math.ceil(ds.bounds.width / cell - 1e-9))
  const gh = Math.max(1, Math.ceil(ds.bounds.height / cell - 1e-9))
  for (let i = 0; i < n; i++) {
    let cx = Math.floor((ds.exact.pos[2 * i] - minX) / cell)
    let cy = Math.floor((ds.exact.pos[2 * i + 1] - minY) / cell)
    cx = Math.max(0, Math.min(gw - 1, cx)); cy = Math.max(0, Math.min(gh - 1, cy))
    const k = cy * 10000 + cx
    const s = sums.get(k) || { x: 0, y: 0, c: 0 }
    s.x += ds.exact.pos[2 * i]; s.y += ds.exact.pos[2 * i + 1]; s.c++
    sums.set(k, s)
  }
  for (let i = 0; i < layer.n; i++) {
    const x = layer.pos[2 * i], y = layer.pos[2 * i + 1]
    let cx = Math.floor((x - minX) / cell), cy = Math.floor((y - minY) / cell)
    cx = Math.max(0, Math.min(gw - 1, cx)); cy = Math.max(0, Math.min(gh - 1, cy))
    const s = sums.get(cy * 10000 + cx)
    assert.ok(s)
    assert.ok(Math.abs(s.x / s.c - x) < 1e-3, "centroid x")
    assert.ok(Math.abs(s.y / s.c - y) < 1e-3, "centroid y")
  }
})

test("top-K palette when unique colours > K: top 64 default, custom K, other bucket, counts sum N", () => {
  const n = 4000
  const rnd = mulberry32(42)
  const positions = new Float32Array(n * 2)
  const colors = new Uint32Array(n)
  const freq = new Array(120).fill(0)
  for (let i = 0; i < n; i++) {
    positions[2 * i] = rnd() * 1000
    positions[2 * i + 1] = rnd() * 800
    // skewed frequencies: colour 0..119; low indices more frequent (deterministic)
    let idx = Math.floor(Math.pow(rnd(), 1.8) * 120)
    if (idx > 119) idx = 119
    freq[idx]++
    colors[i] = (0x101010 + idx * 0x020305) & 0xffffff
  }
  const ds = buildPointCloud({ positions, colors }, { maxPalette: 16 })
  assert.equal(ds.uniqueColors, 120)
  assert.equal(ds.paletteSize, 16)
  assert.equal(ds.palette.length, 16)
  assert.ok(ds.otherCount > 0)
  assert.equal(ds.colorStats.length, 17)
  assert.equal(ds.colorStats.at(-1).other, true)
  assert.equal(ds.colorStats.reduce((s, c) => s + c.count, 0), n)
  assert.equal(ds.colorStats.at(-1).count, ds.otherCount)
  assert.equal(ds.colorStats[0].count, Math.max(...freq))
  // palette is sorted by frequency descending
  for (let i = 1; i < ds.colorStats.length - 1; i++) assert.ok(ds.colorStats[i - 1].count >= ds.colorStats[i].count)

  // exact RGBA is never palette-quantised: every input colour appears in exact bytes
  const uniqExact = new Set()
  for (let i = 0; i < n; i++) uniqExact.add([ds.exact.colors[4 * i], ds.exact.colors[4 * i + 1], ds.exact.colors[4 * i + 2]].join(","))
  assert.equal(uniqExact.size, 120)

  // LOD colours are only palette or the "other" representative
  const allowed = new Set(ds.palette.map((p) => p.rgba.join(",")))
  allowed.add(ds.colorStats.at(-1).rgba.join(","))
  for (const layer of ds.lod) {
    for (let i = 0; i < layer.n; i++) {
      assert.ok(allowed.has([layer.colors[4 * i], layer.colors[4 * i + 1], layer.colors[4 * i + 2], layer.colors[4 * i + 3]].join(",")))
    }
    assert.equal(layer.counts.reduce((s, c) => s + c, 0), n)
  }

  // default K is 64 and clamps >64 requested K
  const ds64 = buildPointCloud({ positions, colors })
  assert.equal(ds64.paletteSize, 64)
  assert.ok(ds64.paletteSize <= MAX_PALETTE)
  const ds99 = buildPointCloud({ positions, colors }, { maxPalette: 99 })
  assert.equal(ds99.paletteSize, 64)
  const dsK = buildPointCloud({ positions, colors }, { maxPalette: 64 })
  assert.equal(dsK.uniqueColors, 120)
  assert.ok(dsK.colorStats.length <= 65)
})

test("colour input formats: Uint8 RGBA, Uint8 RGB, Uint32 0xRRGGBB, hex[], single hex, single number, default", () => {
  const n = 500
  const positions = new Float32Array(n * 2)
  const rnd = mulberry32(7)
  for (let i = 0; i < n; i++) { positions[2 * i] = rnd() * 100; positions[2 * i + 1] = rnd() * 100 }

  const rgba = new Uint8Array(n * 4)
  const rgb = new Uint8Array(n * 3)
  const u32 = new Uint32Array(n)
  const hex = new Array(n)
  for (let i = 0; i < n; i++) {
    const c = [i & 255, (i >> 8) & 255, (i * 37) % 251]
    rgba[4 * i] = c[0]; rgba[4 * i + 1] = c[1]; rgba[4 * i + 2] = c[2]; rgba[4 * i + 3] = 200
    rgb[3 * i] = c[0]; rgb[3 * i + 1] = c[1]; rgb[3 * i + 2] = c[2]
    u32[i] = (c[0] << 16) | (c[1] << 8) | c[2]
    hex[i] = rgbaToHex(c[0], c[1], c[2], 255)
  }

  const dRGBA = buildPointCloud({ positions, colors: rgba })
  assert.equal(dRGBA.uniqueColors, 500)
  assert.equal(dRGBA.colorMode, "rgba8")
  // sorted colours preserve alpha 200
  for (let i = 0; i < n; i++) assert.equal(dRGBA.exact.colors[4 * i + 3], 200)
  // palette entry hex includes alpha when < 255
  assert.ok(dRGBA.colorStats.every((c) => c.hex.length === 9))

  const dRGB = buildPointCloud({ positions, colors: rgb })
  assert.equal(dRGB.colorMode, "rgb8")
  assert.equal(dRGB.uniqueColors, 500)
  assert.equal(dRGB.exact.colors[3], 255)

  const dU32 = buildPointCloud({ positions, colors: u32 })
  assert.equal(dU32.colorMode, "u32")
  assert.equal(dU32.exact.colors[4 * 0 + 3], 255)
  const dHex = buildPointCloud({ positions, colors: hex })
  assert.equal(dHex.colorMode, "hex[]")

  // Same colour set across the three per-point encodings (alpha 255 for rgb/u32/hex).
  const setRGB = new Set(), setU32 = new Set(), setHex = new Set()
  for (let i = 0; i < n; i++) {
    setRGB.add([dRGB.exact.colors[4 * i], dRGB.exact.colors[4 * i + 1], dRGB.exact.colors[4 * i + 2]].join(","))
    setU32.add([dU32.exact.colors[4 * i], dU32.exact.colors[4 * i + 1], dU32.exact.colors[4 * i + 2]].join(","))
    setHex.add([dHex.exact.colors[4 * i], dHex.exact.colors[4 * i + 1], dHex.exact.colors[4 * i + 2]].join(","))
  }
  assert.deepEqual([...setRGB].sort(), [...setU32].sort())
  assert.deepEqual([...setRGB].sort(), [...setHex].sort())

  // single colour inputs
  const singleColorInputs: Array<[string, any]> = [["hex", "#123456"], ["number", 0x123456], ["array", [18, 52, 86, 255]]]
  for (const [label, color] of singleColorInputs) {
    const ds = buildPointCloud({ positions, colors: color })
    assert.equal(ds.uniqueColors, 1, label)
    assert.equal(ds.palette.length, 1)
    assert.equal(ds.exact.colors[0], 0x12, label)
    assert.equal(ds.exact.colors[1], 0x34, label)
    assert.equal(ds.exact.colors[2], 0x56, label)
    assert.equal(ds.colorStats[0].count, n)
    assert.equal(ds.lod.every((l) => l.counts.reduce((s, c) => s + c, 0) === n), true, label)
    assert.equal(ds.lod.every((l) => l.colors[0] === 0x12 && l.colors[1] === 0x34 && l.colors[2] === 0x56), true, label)
  }
  // single colour via opts.color, no colors in input
  const dDefault = buildPointCloud({ positions }, { color: "#ff0000" })
  assert.equal(dDefault.exact.colors[0], 255)
  assert.equal(dDefault.exact.colors[1], 0)
  assert.equal(dDefault.colorMode, "single")
  // no colour anywhere -> default colour is used (single palette)
  const dNoColor = buildPointCloud({ positions })
  assert.equal(dNoColor.uniqueColors, 1)
  assert.equal(dNoColor.exact.colors[3], 255)

  // Uint32 with 0xAARRGGBB high byte (alpha)
  const u32a = new Uint32Array([0xff112233, 0x80112233, 0x00112244])
  const dAlpha = buildPointCloud({ positions: new Float32Array([0, 0, 1, 1, 2, 2]), colors: u32a })
  assert.equal(dAlpha.uniqueColors, 3)
  // 0x00112233 <= 0xFFFFFF -> treated as 0xRRGGBB (alpha 255); documented rule
  const alphas = []
  for (let i = 0; i < 3; i++) alphas.push(dAlpha.exact.colors[4 * i + 3])
  assert.deepEqual(alphas.sort(), [128, 255, 255])
})

test("hit testing: pickPoint matches brute force on random probes; checked << N; sourceIndex; colour string", () => {
  const n = 15000
  const raw = makeData(n, { minX: -200, minY: 50, width: 1800, height: 900 })
  const ds = buildPointCloud({ positions: raw.positions, colors: raw.colors })
  const rnd = mulberry32(99)
  let probes = 0, hits = 0
  for (let q = 0; q < 120; q++) {
    const wx = ds.bounds.minX + rnd() * ds.bounds.width
    const wy = ds.bounds.minY + rnd() * ds.bounds.height
    const r = 1 + rnd() * 45
    const hit = pickPoint(ds, wx, wy, r)
    const bf = bruteNearest(ds.exact.pos, n, wx, wy, r)
    probes++
    if (bf.best < 0) {
      assert.equal(hit, null)
      continue
    }
    hits++
    assert.ok(hit, "expected a hit")
    const hitD2 = (hit.x - wx) ** 2 + (hit.y - wy) ** 2
    assert.ok(hitD2 <= r * r + 1e-6)
    // distance must equal brute-force nearest distance
    assert.ok(Math.abs(Math.sqrt(hitD2) - bf.dist) < 1e-3, "nearest distance matches brute force")
    assert.equal(hit.x, ds.exact.pos[2 * hit.index])
    // mapping to original input
    const src = hit.sourceIndex
    assert.equal(ds.exact.origin[hit.index], src)
    assert.equal(ds.exact.pos[2 * hit.index], raw.positions[2 * src])
    const col = raw.colors[src]
    assert.equal(hit.color, col)
    assert.equal(hit.hex, col)
    assert.equal(hit.checked < n, true)
    assert.equal(typeof hit.queryMs, "number")
    assert.equal(hit.rgba.length, 4)
  }
  assert.ok(probes >= 120 && hits > 20)
  // no point can be found far outside (radius tiny)
  assert.equal(pickPoint(ds, ds.bounds.minX - 9999, ds.bounds.minY - 9999, 1), null)
})

test("default colour mode: 1M uniform — bounds 4096, 7 LOD cells span/8..span/512, counts sum N, hit grid, build timing", () => {
  const n = 1_000_000
  const rnd = mulberry32(0xd00d2026)
  const positions = new Float32Array(n * 2)
  const colors = new Uint32Array(n)
  const hexes = [0xff5d6c, 0xffb454, 0xffe66d, 0x9be564, 0x45e0b0, 0x45c8ff, 0x8a9bff, 0xd18bff]
  for (let i = 0; i < n; i++) {
    const x = rnd() * 4096, y = rnd() * 4096
    positions[2 * i] = x; positions[2 * i + 1] = y
    const ang = Math.atan2(y - 2048, x - 2048) + Math.PI
    const ring = Math.hypot(x - 2048, y - 2048) / 4096
    colors[i] = hexes[Math.floor((ang / (Math.PI * 2)) * 8 + ring * 1.8) % 8]
  }
  const t0 = performance.now()
  const progress = []
  const ds = buildPointCloud({ positions, colors }, { width: 4096, height: 4096, onProgress: (p) => progress.push(p) })
  const ms = performance.now() - t0
  console.log(`      1M build (Node): ${ms.toFixed(0)}ms; bytes ${(ds.bytes.total / 1048576).toFixed(1)}MB; LOD ${ds.lod.map((l) => l.n).join("/")}`)
  assert.equal(ds.n, n)
  assert.equal(ds.uniqueColors, 8)
  assert.equal(ds.paletteSize, 8)
  assert.equal(ds.otherCount, 0)
  assert.deepEqual(ds.lodCells, [512, 256, 128, 64, 32, 16, 8])
  assert.equal(ds.bounds.minX, 0)
  assert.equal(ds.bounds.maxX, 4096)
  assert.equal(ds.bounds.width, 4096)
  assert.equal(ds.exact.chunks.length, 4096)
  assert.equal(ds.hit.cols, 64)
  assert.equal(ds.hit.idx.length, n)
  assert.equal(ds.exact.origin.length, n)
  assert.ok(ds.exact.cats instanceof Uint8Array)
  assert.equal(ds.exact.cats.length, n)
  assert.equal(ds.bytes.exactCats, n)
  assert.equal(ds.bytes.total, Object.entries(ds.bytes).filter(([k]) => k !== "total").reduce((s, [, v]) => s + v, 0), "bytes.total == sum of parts")
  assert.equal(ds.bytes.total, 26516420, "1M 8-colour TypedArray bytes after exact.cats (+1MB)")
  assert.equal(ds.version, 2)
  // progress: monotonic overall fraction, all build phases, ends at done/1
  assert.ok(progress.length >= 6)
  for (let i = 1; i < progress.length; i++) assert.ok(progress[i].fraction >= progress[i - 1].fraction, "progress monotonic")
  assert.equal(progress[0].phase, "parse")
  assert.equal(progress[0].fraction, 0)
  assert.equal(progress.at(-1).phase, "done")
  assert.equal(progress.at(-1).fraction, 1)
  for (const ph of ["parse", "colors", "tileSort", "hit", "lod", "done"]) assert.ok(progress.some((p) => p.phase === ph), `progress has ${ph}`)
  // exact.cats is the palette bin and reconstructs each point's exact colour
  const binCounts = new Uint32Array(ds.palette.length)
  for (let j = 0; j < n; j++) {
    const c = ds.exact.cats[j]
    assert.ok(c < ds.palette.length)
    binCounts[c]++
    const p = ds.palette[c].rgba
    assert.equal(ds.exact.colors[4 * j], p[0])
    assert.equal(ds.exact.colors[4 * j + 1], p[1])
    assert.equal(ds.exact.colors[4 * j + 2], p[2])
    assert.equal(ds.exact.colors[4 * j + 3], p[3])
  }
  for (let c = 0; c < binCounts.length; c++) assert.equal(binCounts[c], ds.colorStats[c].count)
  for (const layer of ds.lod) {
    let sum = 0
    for (let i = 0; i < layer.n; i++) sum += layer.counts[i]
    assert.equal(sum, n, `cell=${layer.cell} count sum`)
    if (layer.cell <= 64) assert.equal(layer.chunks.length, 4096)
  }
  assert.equal(ds.lod[3].n, 4096) // cell 64: 64×64 cells, 1M points → all occupied
  assert.equal(ds.colorStats.reduce((s, c) => s + c.count, 0), n)
  // a few hit probes (brute force over all 1M for verification)
  const rnd2 = mulberry32(5)
  let checkedMax = 0
  for (let q = 0; q < 4; q++) {
    const wx = 200 + rnd2() * 3600, wy = 200 + rnd2() * 3600
    const hit = pickPoint(ds, wx, wy, 51.2) // 10 CSS px at home scale
    const bf = bruteNearest(ds.exact.pos, n, wx, wy, 51.2)
    assert.ok(hit, "1M home probe hits")
    checkedMax = Math.max(checkedMax, hit.checked)
    assert.ok(Math.abs(Math.hypot(hit.x - wx, hit.y - wy) - bf.dist) < 1e-3)
  }
  assert.ok(checkedMax < 5000, `home hit checks a small neighbourhood (max ${checkedMax} of 1M)`)
  assert.ok(ds.bytes.total < 30 * 1048576, "TypedArray bytes reasonable")

  // ── 1M filterPointCloud: counts / grid / sourceIndex remap / timing ────────
  const tF = performance.now()
  const sub = filterPointCloud(ds, [0, 1, 2])
  const filterMs = performance.now() - tF
  const wantN = binCounts[0] + binCounts[1] + binCounts[2]
  console.log(`      1M filter [0,1,2] (Node): ${filterMs.toFixed(0)}ms → n=${sub.n}; LOD ${sub.lod.map((l) => l.n).join("/")}`)
  assert.equal(sub.n, wantN)
  assert.deepEqual(sub.lodCells, ds.lodCells)
  assert.equal(sub.lod.length, 7)
  for (const layer of sub.lod) assert.equal(layer.counts.reduce((s, c) => s + c, 0), wantN)
  assert.equal(sub.colorStats[0].count, binCounts[0])
  assert.equal(sub.colorStats[1].count, binCounts[1])
  assert.equal(sub.colorStats[2].count, binCounts[2])
  assert.equal(sub.colorStats[3].count, 0, "excluded categories remain listed with count 0")
  const invOrigin = new Uint32Array(n)
  for (let i = 0; i < n; i++) invOrigin[ds.exact.origin[i]] = i
  for (let j = 0; j < sub.n; j++) {
    const baseIdx = invOrigin[sub.exact.origin[j]]
    assert.ok(baseIdx !== undefined)
    assert.equal(sub.exact.pos[2 * j], ds.exact.pos[2 * baseIdx])
    assert.equal(sub.exact.cats[j], ds.exact.cats[baseIdx])
    assert.equal(sub.exact.colors[4 * j], ds.exact.colors[4 * baseIdx])
    assert.ok([0, 1, 2].includes(sub.exact.cats[j]))
  }
  assert.ok(filterMs < 350, `1M filter should stay well under 0.35s in Node (measured ${filterMs.toFixed(0)}ms)`)

  // ── 1M queryPointCloud: correctness + scan performance ─────────────────────
  const tQ = performance.now()
  const qAll = queryPointCloud(ds, { limit: 100 })
  const qAllMs = performance.now() - tQ
  assert.equal(qAll.total, n)
  assert.equal(qAll.count, 100)
  assert.equal(qAll.points.length, 100)
  assert.equal(qAll.checked, n)
  assert.equal(qAll.categories.reduce((s, c) => s + c.count, 0), n)
  for (let c = 0; c < 8; c++) assert.equal(qAll.categories[c].count, ds.colorStats[c].count)
  assert.equal(qAll.points[0].index, 0)
  assert.equal(qAll.points[0].sourceIndex, ds.exact.origin[0])
  assert.equal(qAll.points[0].x, ds.exact.pos[0])
  assert.equal(qAll.points[0].category, ds.exact.cats[0])
  assert.equal(qAll.points[0].color, rgbaToHex(ds.exact.colors[0], ds.exact.colors[1], ds.exact.colors[2], ds.exact.colors[3]))

  const qCat = queryPointCloud(ds, { categories: [0, 2], limit: 1000 })
  assert.equal(qCat.total, binCounts[0] + binCounts[2])
  assert.equal(qCat.count, 1000)
  assert.equal(qCat.categories[0].count, binCounts[0])
  assert.equal(qCat.categories[1].count, 0)
  for (const p of qCat.points) assert.ok(p.category === 0 || p.category === 2)

  const rect = { minX: 1000, minY: 1000, maxX: 2000, maxY: 2000 }
  let bruteRect = 0
  for (let i = 0; i < n; i++) {
    const x = ds.exact.pos[2 * i], y = ds.exact.pos[2 * i + 1]
    if (x >= rect.minX && x <= rect.maxX && y >= rect.minY && y <= rect.maxY) bruteRect++
  }
  const qRect = queryPointCloud(ds, { worldRect: rect, limit: 100 })
  assert.equal(qRect.total, bruteRect)
  for (const p of qRect.points) assert.ok(p.x >= rect.minX && p.x <= rect.maxX && p.y >= rect.minY && p.y <= rect.maxY)

  const qWhere = queryPointCloud(ds, { where: (p) => p.category === 1, limit: 100 })
  assert.equal(qWhere.total, binCounts[1])
  assert.equal(qWhere.points.length, 100)
  for (const p of qWhere.points) assert.equal(p.category, 1)

  // best-of-3 scan timings (report + target ≤20ms for category/worldRect scans)
  const scan = (opts) => {
    let best = Infinity
    for (let k = 0; k < 3; k++) {
      const t = performance.now()
      queryPointCloud(ds, opts)
      best = Math.min(best, performance.now() - t)
    }
    return best
  }
  const times = {
    all: scan({ limit: 100 }),
    categories: scan({ categories: [0, 2], limit: 100 }),
    worldRect: scan({ worldRect: rect, limit: 100 }),
    whereCategory: scan({ where: (p) => p.category === 1, limit: 100 }),
    whereX: scan({ where: (p) => p.x > 3000, limit: 100 }),
  }
  console.log(`      1M query (Node best of 3): all ${times.all.toFixed(1)}ms, cats ${times.categories.toFixed(1)}ms, rect ${times.worldRect.toFixed(1)}ms, where-cat ${times.whereCategory.toFixed(1)}ms, where-x ${times.whereX.toFixed(1)}ms; first-scan ${qAllMs.toFixed(1)}ms`)
  assert.ok(times.all <= 20, `1M scan all ≤20ms (got ${times.all.toFixed(1)}ms)`)
  assert.ok(times.categories <= 20, `1M scan categories ≤20ms (got ${times.categories.toFixed(1)}ms)`)
  assert.ok(times.worldRect <= 20, `1M scan worldRect ≤20ms (got ${times.worldRect.toFixed(1)}ms)`)
  assert.ok(times.whereCategory <= 40, `1M where(category) ≤40ms (got ${times.whereCategory.toFixed(1)}ms)`)
  assert.ok(times.whereX <= 40, `1M where(x) ≤40ms (got ${times.whereX.toFixed(1)}ms)`)
})

test("width/height extend bounds to the image rect; opts.bounds works; LOD cells follow resulting span", () => {
  const n = 1000
  const raw = makeData(n, { minX: 100, minY: 100, width: 400, height: 300 })
  const ds = buildPointCloud({ positions: raw.positions }, { width: 2000, height: 1000, color: "#ffffff" })
  assert.equal(ds.bounds.minX, 0)
  assert.equal(ds.bounds.minY, 0)
  assert.equal(ds.bounds.maxX, 2000)
  assert.equal(ds.bounds.maxY, 1000)
  assert.equal(ds.span, 2000)
  assert.deepEqual(ds.lodCells, [250, 125, 62.5, 31.25, 15.625, 7.8125, 3.90625])
  // opts.bounds expands to include both the rect and the data
  const dsB = buildPointCloud({ positions: raw.positions }, { bounds: { x: -1000, y: 0, width: 1000, height: 1000 }, color: "#ffffff" })
  assert.equal(dsB.bounds.minX, -1000)
  assert.ok(Math.abs(dsB.bounds.maxX - 499.81744384765625) < 0.01)
  assert.equal(dsB.bounds.minY, 0)
  assert.equal(dsB.bounds.maxY, 1000)
})

test("empty cloud and single point: no crash; counts / bounds / hit behave", () => {
  const empty = buildPointCloud({ positions: new Float32Array(0), colors: new Uint8Array(0) })
  assert.equal(empty.n, 0)
  assert.equal(empty.lod.length, 0)
  assert.equal(empty.exact.chunks.length, 0)
  assert.equal(pickPoint(empty, 0, 0, 10), null)

  const one = buildPointCloud({ positions: new Float32Array([12.5, -7]), colors: 0xff0000 })
  assert.equal(one.n, 1)
  assert.equal(one.lod.length, 7)
  assert.equal(one.lod.every((l) => l.n === 1), true)
  assert.equal(one.lod.every((l) => l.counts[0] === 1), true)
  assert.equal(one.exact.pos[0], 12.5)
  assert.equal(one.exact.pos[1], -7)
  const hit = pickPoint(one, 12.5, -7, 10)
  assert.ok(hit)
  assert.equal(hit.index, 0)
  assert.equal(hit.sourceIndex, 0)
  assert.equal(hit.color, "#ff0000")
  assert.equal(pickPoint(one, 100, 100, 1), null)
})

test("deterministic rebuild; invalid inputs fail loudly; positions as number[]", () => {
  const n = 500
  const raw = makeData(n, { minX: 0, minY: 0, width: 1000, height: 500 })
  const a = buildPointCloud({ positions: raw.positions, colors: raw.colors })
  const b = buildPointCloud({ positions: raw.positions, colors: raw.colors })
  assert.deepEqual(Array.from(a.exact.pos), Array.from(b.exact.pos))
  assert.deepEqual(Array.from(a.exact.colors), Array.from(b.exact.colors))
  for (let k = 0; k < a.lod.length; k++) {
    assert.deepEqual(Array.from(a.lod[k].pos), Array.from(b.lod[k].pos))
    assert.deepEqual(Array.from(a.lod[k].counts), Array.from(b.lod[k].counts))
    assert.deepEqual(Array.from(a.lod[k].colors), Array.from(b.lod[k].colors))
  }
  // plain number[] positions
  const dsArr = buildPointCloud({ positions: Array.from(raw.positions), colors: raw.colors })
  assert.equal(dsArr.n, n)
  const orig0 = dsArr.exact.origin.indexOf(0)
  assert.equal(dsArr.exact.pos[2 * orig0], raw.positions[0])
  assert.equal(dsArr.exact.pos[2 * orig0 + 1], raw.positions[1])
  // invalid inputs
  assert.throws(() => buildPointCloud(null), /positions/)
  assert.throws(() => buildPointCloud({ positions: [1, 2, 3] }), /even/)
  assert.throws(() => buildPointCloud({ positions: [1, 2, NaN, 4] }), /non-finite/)
  assert.throws(() => buildPointCloud({ positions: [1, 2, 3, 4], colors: new Uint8Array(3) }), /Uint8/)
  assert.throws(() => buildPointCloud({ positions: [1, 2, 3, 4], colors: new Uint32Array(1) }), /length N/)
  assert.throws(() => buildPointCloud({ positions: [1, 2, 3, 4], colors: ["#fff", "#000", "#111"] }), /length/)
  // default LOD level count / custom lodLevels
  const lv3 = buildPointCloud({ positions: raw.positions, colors: raw.colors }, { lodLevels: 3 })
  assert.deepEqual(lv3.lodCells, [lv3.span / 128, lv3.span / 256, lv3.span / 512])
  // custom lodCells
  const lc = buildPointCloud({ positions: raw.positions, colors: raw.colors }, { lodCells: [10, 40, 160] })
  assert.deepEqual(lc.lodCells, [160, 40, 10])
})

// ─────────────────────────────────────────────────────────────────────────────
// Task-9: exact.cats, categories, filterPointCloud, queryPointCloud, onProgress
// ─────────────────────────────────────────────────────────────────────────────

test("exact.cats maps every point to its palette bin; getPointCloudCategories (8-colour + top-K/other); onProgress", () => {
  const n = 4000
  const raw = makeData(n, { minX: -200, minY: 50, width: 1200, height: 700 })
  const ds = buildPointCloud({ positions: raw.positions, colors: raw.colors })
  assert.ok(ds.exact.cats instanceof Uint8Array)
  assert.equal(ds.exact.cats.length, n)
  const cats = ds.exact.cats
  const binCounts = new Uint32Array(8)
  for (let j = 0; j < n; j++) {
    const c = cats[j]
    assert.ok(c >= 0 && c < 8, "cat within palette bins")
    binCounts[c]++
    const p = ds.palette[c].rgba
    assert.equal(ds.exact.colors[4 * j], p[0])
    assert.equal(ds.exact.colors[4 * j + 1], p[1])
    assert.equal(ds.exact.colors[4 * j + 2], p[2])
    assert.equal(ds.exact.colors[4 * j + 3], p[3])
  }
  const list = getPointCloudCategories(ds)
  assert.equal(list.length, 8)
  assert.deepEqual(getPointCloudCategories(null), [])
  let sum = 0
  for (let i = 0; i < list.length; i++) {
    const c = list[i]
    assert.equal(c.index, i)
    assert.equal(c.count, binCounts[i])
    assert.equal(c.count, ds.colorStats[i].count)
    assert.equal(c.key, ds.palette[i].color >>> 0)
    assert.equal(c.colorInt, c.key)
    assert.equal(c.color, ds.palette[i].hex)
    assert.equal(c.hex, c.color)
    assert.match(c.color, /^#[0-9a-f]{6}$/)
    assert.deepEqual(c.rgba, ds.palette[i].rgba)
    assert.equal(c.other, undefined)
    assert.equal(c.present, c.count > 0)
    sum += c.count
    if (i > 0) assert.ok(list[i - 1].count >= c.count, "categories are frequency-sorted")
  }
  assert.equal(sum, n)

  // ---- top-K with other bucket: cats 0..K-1 are palette, K is other (last) ----
  const n2 = 3000
  const rnd = mulberry32(31415)
  const pos2 = new Float32Array(n2 * 2)
  const col2 = new Uint32Array(n2)
  for (let i = 0; i < n2; i++) {
    pos2[2 * i] = rnd() * 900
    pos2[2 * i + 1] = rnd() * 600
    const idx = Math.min(99, Math.floor(Math.pow(rnd(), 1.6) * 100))
    col2[i] = (0x101010 + idx * 0x020305) & 0xffffff
  }
  const dsK = buildPointCloud({ positions: pos2, colors: col2 }, { maxPalette: 8 })
  assert.equal(dsK.uniqueColors, 100)
  assert.equal(dsK.palette.length, 8)
  assert.ok(dsK.otherCount > 0)
  const listK = getPointCloudCategories(dsK)
  assert.equal(listK.length, 9)
  assert.equal(listK[8].index, 8)
  assert.equal(listK[8].other, true)
  assert.equal(listK[8].count, dsK.otherCount)
  assert.equal(listK[8].key, dsK.otherColor >>> 0)
  assert.equal(listK[8].color, dsK.colorStats.at(-1).hex)
  assert.equal(listK.reduce((s, c) => s + c.count, 0), n2)
  const keyToBin = new Map(dsK.paletteKeys.map((k, i) => [k >>> 0, i]))
  const cntK = new Uint32Array(9)
  for (let j = 0; j < n2; j++) {
    const o = 4 * j
    const key = ((dsK.exact.colors[o + 3] << 24) | (dsK.exact.colors[o] << 16) | (dsK.exact.colors[o + 1] << 8) | dsK.exact.colors[o + 2]) >>> 0
    const expect = keyToBin.get(key) ?? 8
    assert.equal(dsK.exact.cats[j], expect, "top-K colour -> palette bin; others -> last bin")
    cntK[dsK.exact.cats[j]]++
  }
  for (let i = 0; i < 9; i++) assert.equal(cntK[i], listK[i].count)
  assert.ok(cntK[8] > 0, "some points are in the other bucket")
  assert.equal(getPointCloudCategories(dsK).at(-1).other, true)

  // ---- onProgress: monotonic, named phases, ends at done/1; throwing UI is harmless ----
  const ev = []
  const dsP = buildPointCloud({ positions: raw.positions, colors: raw.colors }, { onProgress: (p) => ev.push(p) })
  assert.equal(dsP.n, n)
  assert.ok(ev.length >= 6)
  for (let i = 0; i < ev.length; i++) {
    assert.equal(typeof ev[i].phase, "string")
    assert.ok(ev[i].fraction >= 0 && ev[i].fraction <= 1)
    if (i) assert.ok(ev[i].fraction >= ev[i - 1].fraction, "fraction monotonic")
  }
  assert.equal(ev[0].phase, "parse")
  assert.equal(ev[0].fraction, 0)
  assert.equal(ev.at(-1).phase, "done")
  assert.equal(ev.at(-1).fraction, 1)
  for (const ph of ["parse", "colors", "tileSort", "hit", "lod", "done"]) assert.ok(ev.some((p) => p.phase === ph), `phase ${ph}`)
  let threw = 0
  const dsT = buildPointCloud({ positions: raw.positions, colors: raw.colors }, { onProgress: () => { threw++; throw new Error("ui boom") } })
  assert.equal(dsT.n, n)
  assert.ok(threw > 0, "onProgress was invoked")
  // empty dataset progress still monotonic and ends at 1
  const ev0 = []
  buildPointCloud({ positions: new Float32Array(0) }, { onProgress: (p) => ev0.push(p) })
  assert.ok(ev0.length >= 2)
  for (let i = 1; i < ev0.length; i++) assert.ok(ev0[i].fraction >= ev0[i - 1].fraction)
  assert.equal(ev0.at(-1).phase, "done")
  assert.equal(ev0.at(-1).fraction, 1)
})

test("filterPointCloud: subset counts, colours, sourceIndex remap, grid preserved; empty; chained filter", () => {
  const n = 8000
  const raw = makeData(n, { minX: -300, minY: 100, width: 1600, height: 800 })
  const base = buildPointCloud({ positions: raw.positions, colors: raw.colors })
  const inv = new Uint32Array(n)
  for (let i = 0; i < n; i++) inv[base.exact.origin[i]] = i
  const baseCats = base.exact.cats
  const sel = [1, 3, 5]
  const wantN = sel.reduce((s, c) => s + base.colorStats[c].count, 0)
  const f = filterPointCloud(base, sel)
  assert.equal(f.n, wantN)
  assert.equal(f.count, wantN)
  assert.deepEqual(f.bounds, base.bounds)
  assert.equal(f.span, base.span)
  assert.deepEqual(f.lodCells, base.lodCells)
  assert.equal(f.lod.length, 7)
  assert.equal(f.meta.tileDivisions, base.meta.tileDivisions)
  assert.equal(f.meta.tileSize, base.meta.tileSize)
  assert.equal(f.meta.tilesX, base.meta.tilesX)
  assert.equal(f.meta.tilesY, base.meta.tilesY)
  assert.equal(f.hit.cols, base.hit.cols)
  assert.equal(f.hit.cellW, base.hit.cellW)
  assert.equal(f.hit.cellH, base.hit.cellH)
  assert.equal(f.exact.cats.length, wantN)
  assert.equal(f.exact.origin.length, wantN)
  assert.equal(f.meta.filtered, true)
  assert.deepEqual(f.filter.categories, [1, 3, 5])
  assert.equal(f.filter.sourceN, n)
  assert.equal(f.filter.count, wantN)

  // every filtered point maps to its base row via the ORIGINAL input sourceIndex;
  // relative order is preserved (baseIdx strictly increasing).
  let prevBase = -1
  for (let j = 0; j < f.n; j++) {
    const src = f.exact.origin[j]
    assert.ok(src >= 0 && src < n)
    const bi = inv[src]
    assert.ok(bi > prevBase, "same relative order as the base exact layer")
    prevBase = bi
    assert.equal(f.exact.origin[j], base.exact.origin[bi])
    assert.equal(f.exact.pos[2 * j], base.exact.pos[2 * bi])
    assert.equal(f.exact.pos[2 * j + 1], base.exact.pos[2 * bi + 1])
    assert.equal(f.exact.cats[j], base.exact.cats[bi])
    for (let k = 0; k < 4; k++) assert.equal(f.exact.colors[4 * j + k], base.exact.colors[4 * bi + k])
    assert.ok(sel.includes(f.exact.cats[j]))
    // origin points at the original input position
    assert.equal(raw.positions[2 * src], f.exact.pos[2 * j])
  }
  for (const layer of f.lod) {
    assert.equal(layer.counts.reduce((s, c) => s + c, 0), wantN, `filtered LOD cell=${layer.cell} count sum`)
    let acc = 0
    for (const ch of layer.chunks) { assert.equal(ch.start, acc); acc += ch.count }
    assert.equal(acc, layer.n)
  }
  assert.deepEqual(f.lodCells, base.lodCells, "LOD cell values stay identical")
  assert.deepEqual(f.fidelity.map((x) => x.cell), base.fidelity.map((x) => x.cell))

  // palette / colorStats keep the SAME bin index space; counts are recomputed
  assert.deepEqual(f.paletteKeys, base.paletteKeys)
  assert.equal(f.palette.length, 8)
  assert.equal(f.colorStats.length, 8)
  const fList = getPointCloudCategories(f)
  assert.equal(fList.length, 8)
  for (let c = 0; c < 8; c++) {
    const expect = sel.includes(c) ? base.colorStats[c].count : 0
    assert.equal(f.colorStats[c].count, expect)
    assert.equal(fList[c].count, expect)
    assert.equal(fList[c].index, c)
    assert.equal(fList[c].key, base.paletteKeys[c] >>> 0)
  }
  assert.equal(fList.reduce((s, c) => s + c.count, 0), wantN)
  assert.equal(
    f.bytes.total,
    Object.entries(f.bytes as Record<string, number>)
      .filter(([k]) => k !== "total")
      .reduce((s, [, v]) => s + v, 0),
  )

  // null / undefined / categories covering ALL POINTS -> same dataset object
  assert.equal(filterPointCloud(base, null), base)
  assert.equal(filterPointCloud(base, undefined), base)
  assert.equal(filterPointCloud(base, [0, 1, 2, 3, 4, 5, 6, 7]), base)
  assert.equal(filterPointCloud(base, [...new Set(Array.from(baseCats))]), base)
  // duplicates / unsorted input -> same point set as [1,3,5]
  const fDup = filterPointCloud(base, [5, 1, 3, 1])
  assert.equal(fDup.n, f.n)
  for (let j = 0; j < f.n; j++) assert.equal(fDup.exact.origin[j], f.exact.origin[j])
  // invalid bins are ignored
  assert.equal(filterPointCloud(base, [999, 1]).n, base.colorStats[1].count)
  assert.equal(filterPointCloud(base, [-2]).n, 0)

  // empty categories -> 0-point dataset, BUT bounds / lodCells / palette space retained
  const e = filterPointCloud(base, [])
  assert.equal(e.n, 0)
  assert.equal(e.count, 0)
  assert.deepEqual(e.bounds, base.bounds)
  assert.deepEqual(e.lodCells, base.lodCells)
  assert.equal(e.lod.length, 7)
  for (const layer of e.lod) { assert.equal(layer.n, 0); assert.equal(layer.chunks.length, 0) }
  assert.equal(e.exact.cats.length, 0)
  assert.equal(e.exact.chunks.length, 0)
  assert.equal(e.hit.idx.length, 0)
  assert.equal(e.hit.start.length, base.hit.start.length)
  assert.deepEqual(e.paletteKeys, base.paletteKeys)
  const eList = getPointCloudCategories(e)
  assert.equal(eList.length, 8)
  assert.equal(eList.reduce((s, c) => s + c.count, 0), 0)
  assert.ok(eList.every((c) => c.count === 0 && c.present === false))
  assert.equal(queryPointCloud(e, { limit: 10 }).total, 0)
  assert.equal(queryPointCloud(e, { limit: 10 }).checked, 0)
  assert.equal(filterPointCloud(e, []).n, 0)
  assert.equal(filterPointCloud(e, [1]).n, 0)

  // chained filter: original sourceIndex survives; result matches one-shot filter
  const f1 = filterPointCloud(base, [0, 1, 2, 3])
  const f2 = filterPointCloud(f1, [2, 3, 4])
  const direct = filterPointCloud(base, [2, 3])
  assert.equal(f2.n, direct.n)
  assert.equal(f2.colorStats[2].count, direct.colorStats[2].count)
  assert.equal(f2.colorStats[3].count, direct.colorStats[3].count)
  assert.equal(f2.colorStats[0].count, 0)
  assert.equal(f2.colorStats[4].count, 0)
  for (let j = 0; j < f2.n; j++) {
    assert.equal(f2.exact.origin[j], direct.exact.origin[j], "chained origin is still the original input index")
    assert.equal(f2.exact.pos[2 * j], direct.exact.pos[2 * j])
    assert.equal(f2.exact.cats[j], direct.exact.cats[j])
    assert.ok([2, 3].includes(f2.exact.cats[j]))
    assert.equal(raw.positions[2 * f2.exact.origin[j]], f2.exact.pos[2 * j])
  }
  assert.equal(f2.exact.origin.length, direct.exact.origin.length)
  assert.throws(() => filterPointCloud(null, [1]), /dataset/)
})

test("queryPointCloud: categories / worldRect / where / pagination / histograms; filtered datasets; other-bin exact colours", () => {
  const n = 12000
  const raw = makeData(n, { minX: -200, minY: 50, width: 1800, height: 900 })
  const base = buildPointCloud({ positions: raw.positions, colors: raw.colors })
  const cats = base.exact.cats
  const pos = base.exact.pos
  const cols = base.exact.colors
  const origin = base.exact.origin
  const hexOf = (i) => rgbaToHex(cols[4 * i], cols[4 * i + 1], cols[4 * i + 2], cols[4 * i + 3])

  const qAll = queryPointCloud(base, {})
  assert.equal(qAll.count, 100, "default limit 100")
  assert.equal(qAll.points.length, 100)
  assert.equal(qAll.total, n)
  assert.equal(qAll.checked, n)
  assert.equal(qAll.scanned, n)
  assert.equal(qAll.limit, 100)
  assert.equal(qAll.offset, 0)
  assert.equal(qAll.filterCategories, null)
  assert.equal(qAll.categories.length, 8)
  assert.equal(qAll.categories.reduce((s, c) => s + c.count, 0), n)
  for (let c = 0; c < 8; c++) assert.equal(qAll.categories[c].count, base.colorStats[c].count)
  let lastIdx = -1
  for (const p of qAll.points) {
    assert.ok(p.index > lastIdx, "points in internal tile order")
    lastIdx = p.index
    assert.equal(p.sourceIndex, origin[p.index])
    assert.equal(p.x, pos[2 * p.index])
    assert.equal(p.y, pos[2 * p.index + 1])
    assert.equal(p.category, cats[p.index])
    assert.equal(p.color, hexOf(p.index))
    assert.equal(p.hex, p.color)
    assert.equal(p.rgba.join(","), [cols[4 * p.index], cols[4 * p.index + 1], cols[4 * p.index + 2], cols[4 * p.index + 3]].join(","))
  }

  // ---- categories bin index array ----
  const sel = [1, 4]
  const wantSel = sel.reduce((s, c) => s + base.colorStats[c].count, 0)
  const qc = queryPointCloud(base, { categories: sel, limit: n })
  assert.equal(qc.total, wantSel)
  assert.equal(qc.count, wantSel)
  assert.equal(qc.points.length, wantSel)
  assert.deepEqual(qc.filterCategories, [1, 4])
  for (const p of qc.points) assert.ok(p.category === 1 || p.category === 4)
  assert.equal(qc.categories[1].count, base.colorStats[1].count)
  assert.equal(qc.categories[4].count, base.colorStats[4].count)
  assert.equal(qc.categories[0].count, 0)
  assert.equal(qc.categories.reduce((s, c) => s + c.count, 0), wantSel)
  // invalid bins are ignored; numeric is accepted leniently
  assert.equal(queryPointCloud(base, { categories: [999, 1] }).total, base.colorStats[1].count)
  assert.equal(queryPointCloud(base, { categories: 1 }).total, base.colorStats[1].count)
  // only invalid bins -> same as an empty selection: short-circuit, nothing scanned
  const qz = queryPointCloud(base, { categories: [999] })
  assert.equal(qz.total, 0)
  assert.equal(qz.checked, 0)

  // ---- worldRect (all three forms) ----
  const rm = { minX: 100, minY: 200, maxX: 700, maxY: 500 }
  let wantRect = 0
  for (let i = 0; i < n; i++) {
    const x = pos[2 * i], y = pos[2 * i + 1]
    if (x >= rm.minX && x <= rm.maxX && y >= rm.minY && y <= rm.maxY) wantRect++
  }
  assert.ok(wantRect > 100)
  const qr = queryPointCloud(base, { worldRect: rm, limit: 100 })
  assert.equal(qr.total, wantRect)
  for (const p of qr.points) assert.ok(p.x >= rm.minX && p.x <= rm.maxX && p.y >= rm.minY && p.y <= rm.maxY)
  assert.equal(queryPointCloud(base, { worldRect: { x: 100, y: 200, width: 600, height: 300 } }).total, wantRect)
  assert.equal(queryPointCloud(base, { worldRect: [100, 200, 700, 500] }).total, wantRect)
  assert.equal(queryPointCloud(base, { worldRect: { minX: 99999, minY: 99999, maxX: 100000, maxY: 100000 } }).total, 0)

  // ---- where(pointInfo): attributes, exact colour getters, lazy reuse ----
  const midX = 600
  let wantWhere = 0
  for (let i = 0; i < n; i++) if (cats[i] === 2 && pos[2 * i] < midX) wantWhere++
  let cap = null
  let calls = 0
  const qw = queryPointCloud(base, {
    where: (p) => {
      calls++
      if (!cap) {
        cap = {
          index: p.index, sourceIndex: p.sourceIndex, x: p.x, y: p.y, category: p.category, cat: p.cat,
          r: p.r, g: p.g, b: p.b, a: p.a, color: p.color, hex: p.hex, rgba: [...p.rgba], colorInt: p.colorInt,
          categoryColor: p.categoryColor, categoryKey: p.categoryKey,
        }
      }
      return p.category === 2 && p.x < midX
    },
    limit: 500,
  })
  assert.equal(calls, n, "where runs for every candidate passing categories/worldRect (all here)")
  assert.equal(qw.total, wantWhere)
  assert.ok(qw.points.length > 0)
  for (const p of qw.points) {
    assert.equal(p.category, 2)
    assert.ok(p.x < midX)
    assert.equal(p.color, hexOf(p.index))
  }
  assert.ok(cap)
  assert.equal(cap.index, 0, "where runs over all candidates in internal order; first call is index 0")
  assert.equal(cap.sourceIndex, origin[cap.index])
  assert.equal(cap.color, hexOf(cap.index))
  assert.equal(cap.hex, cap.color)
  assert.equal(cap.rgba.join(","), [cols[4 * cap.index], cols[4 * cap.index + 1], cols[4 * cap.index + 2], cols[4 * cap.index + 3]].join(","))
  assert.equal(cap.colorInt, (((cols[4 * cap.index + 3] << 24) | (cols[4 * cap.index] << 16) | (cols[4 * cap.index + 1] << 8) | cols[4 * cap.index + 2]) >>> 0))
  assert.equal(cap.categoryColor, base.palette[cap.category].hex)
  assert.equal(cap.categoryKey, base.palette[cap.category].color >>> 0)
  assert.equal(cap.cat, cap.category)
  assert.equal(cap.x, pos[2 * cap.index])
  assert.equal(cap.y, pos[2 * cap.index + 1])

  // where + categories + worldRect combined vs brute force
  const wr2 = { minX: 0, minY: 50, maxX: 1200, maxY: 650 }
  let wantCombo = 0
  for (let i = 0; i < n; i++) {
    const x = pos[2 * i], y = pos[2 * i + 1]
    if ([0, 1, 4].includes(cats[i]) && x >= wr2.minX && x <= wr2.maxX && y >= wr2.minY && y <= wr2.maxY && cols[4 * i] > 100) wantCombo++
  }
  const qcombo = queryPointCloud(base, { categories: [0, 1, 4], worldRect: wr2, where: (p) => p.r > 100, limit: n })
  assert.equal(qcombo.total, wantCombo)
  for (const p of qcombo.points) assert.ok([0, 1, 4].includes(p.category) && p.x >= wr2.minX && p.x <= wr2.maxX && p.y >= wr2.minY && p.y <= wr2.maxY && p.r > 100)

  // ---- pagination ----
  const page20 = queryPointCloud(base, { limit: 20 })
  const page5 = queryPointCloud(base, { limit: 5, offset: 7 })
  assert.equal(page5.count, 5)
  assert.equal(page5.points.length, 5)
  assert.equal(page5.total, n)
  assert.equal(page5.offset, 7)
  for (let k = 0; k < 5; k++) {
    assert.equal(page5.points[k].index, page20.points[7 + k].index)
    assert.equal(page5.points[k].x, page20.points[7 + k].x)
    assert.equal(page5.points[k].color, page20.points[7 + k].color)
  }
  const past = queryPointCloud(base, { offset: n + 10, limit: 5 })
  assert.equal(past.count, 0)
  assert.equal(past.points.length, 0)
  assert.equal(past.total, n)
  const lim0 = queryPointCloud(base, { limit: 0 })
  assert.equal(lim0.count, 0)
  assert.equal(lim0.total, n)
  assert.equal(queryPointCloud(base, { limit: 1e9 }).count, n)

  // ---- empty categories short-circuit / empty dataset / filtered dataset ----
  const qe = queryPointCloud(base, { categories: [] })
  assert.equal(qe.total, 0)
  assert.equal(qe.count, 0)
  assert.equal(qe.checked, 0)
  assert.equal(qe.scanned, 0)
  assert.equal(qe.categories.length, 8)
  assert.equal(qe.categories.reduce((s, c) => s + c.count, 0), 0)
  assert.deepEqual(qe.filterCategories, [])
  const qnull = queryPointCloud(null, {})
  assert.equal(qnull.total, 0)
  assert.equal(qnull.count, 0)
  assert.deepEqual(qnull.categories, [])
  assert.equal(queryPointCloud(filterPointCloud(base, [])).total, 0)

  const f = filterPointCloud(base, [1, 3])
  const qf = queryPointCloud(f, { limit: f.n })
  assert.equal(qf.total, f.n)
  assert.equal(qf.count, f.n)
  for (const p of qf.points) {
    assert.equal(f.exact.origin[p.index], p.sourceIndex)
    assert.equal(raw.positions[2 * p.sourceIndex], p.x, "filtered query sourceIndex → original input point")
    assert.equal(raw.positions[2 * p.sourceIndex + 1], p.y)
    assert.ok(p.category === 1 || p.category === 3)
    assert.equal(p.index, f.hit.idx.length ? p.index : p.index)
  }
  const qfc = queryPointCloud(f, { categories: [1], limit: f.n })
  assert.equal(qfc.total, f.colorStats[1].count)
  for (const p of qfc.points) assert.equal(p.category, 1)

  // ---- top-K other bucket: query returns EXACT point colours, category says other ----
  const n2 = 3000
  const rnd = mulberry32(2718)
  const pos2 = new Float32Array(n2 * 2)
  const col2 = new Uint32Array(n2)
  for (let i = 0; i < n2; i++) {
    pos2[2 * i] = rnd() * 800
    pos2[2 * i + 1] = rnd() * 500
    pos2[2 * i] = rnd() * 800
    col2[i] = (0x203040 + Math.floor(rnd() * 100) * 0x030507) & 0xffffff
  }
  const dsK = buildPointCloud({ positions: pos2, colors: col2 }, { maxPalette: 8 })
  const listK = getPointCloudCategories(dsK)
  assert.equal(listK.length, 9)
  assert.equal(listK[8].other, true)
  assert.ok(dsK.otherCount > 0)
  const qo = queryPointCloud(dsK, { categories: [8], limit: 50 })
  assert.equal(qo.total, dsK.otherCount)
  assert.equal(qo.count, Math.min(50, dsK.otherCount))
  let diffFromRep = 0
  for (const p of qo.points) {
    assert.equal(p.category, 8)
    const ec = [dsK.exact.colors[4 * p.index], dsK.exact.colors[4 * p.index + 1], dsK.exact.colors[4 * p.index + 2], dsK.exact.colors[4 * p.index + 3]]
    assert.equal(p.rgba.join(","), ec.join(","), "other-bin query point keeps its exact RGBA")
    assert.equal(p.color, rgbaToHex(ec[0], ec[1], ec[2], ec[3]))
    if (p.color !== listK[8].color) diffFromRep++
  }
  assert.ok(diffFromRep > 0, "other points are not recoloured to the representative in query results")
  let capOther = null
  const qow = queryPointCloud(dsK, {
    categories: [8],
    where: (p) => {
      if (!capOther) capOther = { index: p.index, color: p.color, categoryColor: p.categoryColor, category: p.category, rgba: [...p.rgba] }
      return p.color !== listK[8].color
    },
    limit: 5,
  })
  assert.ok(qow.total > 0)
  assert.ok(capOther)
  assert.equal(capOther.category, 8)
  assert.equal(capOther.categoryColor, listK[8].color)
  assert.equal(capOther.color, rgbaToHex(dsK.exact.colors[4 * capOther.index], dsK.exact.colors[4 * capOther.index + 1], dsK.exact.colors[4 * capOther.index + 2], dsK.exact.colors[4 * capOther.index + 3]))
  assert.notEqual(capOther.color, capOther.categoryColor)
  assert.equal(capOther.rgba.join(","), [dsK.exact.colors[4 * capOther.index], dsK.exact.colors[4 * capOther.index + 1], dsK.exact.colors[4 * capOther.index + 2], dsK.exact.colors[4 * capOther.index + 3]].join(","))
})

run()
