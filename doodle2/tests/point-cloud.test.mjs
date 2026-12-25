// Node self-check for doodle2/point-cloud.js — no browser, no WebGL.
//   node doodle2/tests/point-cloud.test.mjs
// Covers: arbitrary bounds, LOD count conservation / centroids / dominant colours,
//         top-K palette + other bucket, all colour input formats, hit testing vs brute
//         force, determinism, edge cases, 1M uniform.
import assert from "node:assert/strict"
import {
  buildPointCloud, pickPoint, rgbaToHex, POINT_CLOUD_VERSION, MAX_PALETTE,
} from "../point-cloud.js"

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
  for (const [label, color] of [["hex", "#123456"], ["number", 0x123456], ["array", [18, 52, 86, 255]]]) {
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
  const ds = buildPointCloud({ positions, colors }, { width: 4096, height: 4096 })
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

run()
