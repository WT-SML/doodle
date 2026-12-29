// Node self-checks for tag placement, deep cloning and geometry helpers.
import test from "node:test"
import assert from "node:assert/strict"
import { cloneDeep } from "../clone-deep.ts"
import { getHoverAnchor, isPolygonToolToStartPointTooClose, pointInFlatPolygon, pointInShape, segmentLength } from "../geometry.ts"
import { tagAnchorCss } from "../overlay.ts"

// Reference ray-casting implementation (same algorithm geometric 2.5.5 uses on
// an array of [x, y] pairs). Used only to prove the flat-array version is
// behaviourally equivalent, including on-edge quirks.
function referencePointInPolygon(x: number, y: number, pos: number[]): boolean {
  const polygon: number[][] = []
  // Mirrors the old groupPairs(pos): every even index starts a pair, so an odd
  // trailing x becomes [x] with y === undefined.
  for (let i = 0; i < pos.length; i += 2) polygon.push(pos.slice(i, i + 2))
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0]
    const yi = polygon[i][1]
    const xj = polygon[j][0]
    const yj = polygon[j][1]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randomStarRing(rnd: () => number, n: number): number[] {
  const angles = Array.from({ length: n }, () => rnd() * Math.PI * 2).sort((a, b) => a - b)
  const pos: number[] = []
  for (const angle of angles) {
    const radius = 5 + rnd() * 50
    pos.push(Math.cos(angle) * radius, Math.sin(angle) * radius)
  }
  return pos
}

const SQUARE = [0, 0, 10, 0, 10, 10, 0, 10]
const CONCAVE = [0, 0, 10, 0, 10, 4, 4, 4, 4, 10, 0, 10]
const TOOLS = {
  move: "move",
  rect: "rect",
  polygon: "polygon",
  circle: "circle",
  ellipse: "ellipse",
  path: "path",
  closed_path: "closed_path",
  line: "line",
  arrow_line: "arrow_line",
  point: "point",
} as const

test("tag anchors stay on the visible top or top-left across all mirror combinations", () => {
  for (const m00 of [2, -2]) {
    for (const m11 of [2, -2]) {
      const camera = { m00, m01: 0, m10: 0, m11, tx: 300, ty: 200 }
      const center = { x: 300 + m00 * 30, y: 200 + m11 * 20 }
      const top = { x: center.x, y: center.y - 20 }
      const left = { x: center.x - 40, y: top.y }
      assert.deepEqual(tagAnchorCss({ type: "rect", pos: [10, 10, 40, 20] }, camera), left)
      assert.deepEqual(tagAnchorCss({ type: "rect", pos: [50, 30, -40, -20] }, camera), left)
      assert.deepEqual(tagAnchorCss({ type: "circle", pos: [30, 20, 10] }, camera), top)
      assert.deepEqual(tagAnchorCss({ type: "ellipse", pos: [30, 20, 20, 10] }, camera), top)
      for (const type of ["polygon", "path", "closed_path"] as const) {
        assert.deepEqual(tagAnchorCss({ type, pos: [10, 10, 50, 10, 50, 30, 10, 30] }, camera), left)
      }
      for (const type of ["line", "arrow_line"] as const) {
        assert.deepEqual(tagAnchorCss({ type, pos: [10, 10, 50, 30] }, camera), center)
      }
      assert.deepEqual(tagAnchorCss({ type: "point", pos: [30, 20] }, camera), center)
    }
  }
})

test("tag anchors handle rotation and floating-point noise from a 180° flip", () => {
  const halfTurn = { m00: -1, m01: -1e-12, m10: 1e-12, m11: -1, tx: 100, ty: 100 }
  const corner = tagAnchorCss({ type: "rect", pos: [10, 10, 40, 20] }, halfTurn)
  assert.ok(corner && Math.abs(corner.x - 50) < 1e-6 && Math.abs(corner.y - 70) < 1e-6)

  const quarterTurn = { m00: 0, m01: -1, m10: 1, m11: 0, tx: 100, ty: 100 }
  assert.deepEqual(tagAnchorCss({ type: "ellipse", pos: [30, 20, 20, 10] }, quarterTurn), { x: 80, y: 110 })
})

test("cloneDeep: nested shapes and arrays are independent copies", () => {
  const raw = {
    id: 7,
    type: "polygon",
    pos: [0, 0, 10, 0, 10, 10],
    color: "#ffe66d",
    tag: "A",
    readonly: false,
    temp: { start: { x: 1, y: 2 }, end: { x: 3, y: 4 } },
    extra: { nested: [{ ok: true }] },
  }
  const copy = cloneDeep(raw)
  assert.deepEqual(copy, raw)
  assert.notEqual(copy, raw)
  assert.notEqual(copy.pos, raw.pos)
  assert.notEqual(copy.temp, raw.temp)
  assert.notEqual(copy.temp.start, raw.temp.start)
  assert.notEqual(copy.extra.nested[0], raw.extra.nested[0])

  copy.pos[0] = 99
  copy.temp.end.x = 88
  copy.extra.nested[0].ok = false
  assert.equal(raw.pos[0], 0)
  assert.equal(raw.temp.end.x, 3)
  assert.equal(raw.extra.nested[0].ok, true)
})

test("cloneDeep: primitives, functions and symbol keys", () => {
  assert.equal(cloneDeep(null), null)
  assert.equal(cloneDeep(undefined), undefined)
  assert.ok(Number.isNaN(cloneDeep(NaN)))
  assert.equal(cloneDeep(Infinity), Infinity)
  assert.equal(cloneDeep(12n), 12n)
  assert.equal(cloneDeep("text"), "text")
  const fn = () => 42
  assert.equal(cloneDeep(fn), fn)
  const symbol = Symbol("meta")
  const raw = { fn, undef: undefined, [symbol]: { v: 1 } }
  const copy = cloneDeep(raw)
  assert.equal(copy.fn, fn)
  assert.equal("undef" in copy, true)
  assert.equal(copy.undef, undefined)
  assert.notEqual(copy[symbol], raw[symbol])
  assert.equal(copy[symbol].v, 1)
})

test("cloneDeep: own __proto__ data properties are copied without prototype pollution", () => {
  const raw = JSON.parse('{"type":"rect","__proto__":{"polluted":true}}')
  const copy = cloneDeep(raw)
  assert.equal(Object.prototype.hasOwnProperty.call(copy, "__proto__"), true)
  assert.equal(copy.__proto__.polluted, true)
  assert.equal(Object.getPrototypeOf(copy), Object.prototype)
  assert.equal(({} as any).polluted, undefined)
  assert.notEqual(copy.__proto__, raw.__proto__)
})

test("cloneDeep: shared references and cycles are preserved", () => {
  const nested = { n: 1 }
  const shared = cloneDeep({ a: nested, b: nested })
  assert.equal(shared.a, shared.b)
  assert.notEqual(shared.a, nested)

  const circular: any = { name: "cycle", list: [] }
  circular.self = circular
  circular.list.push(circular, nested)
  const copy = cloneDeep(circular)
  assert.notEqual(copy, circular)
  assert.equal(copy.self, copy)
  assert.equal(copy.list[0], copy)
  assert.notEqual(copy.list[1], nested)
  assert.deepEqual(copy.list[1], nested)
})

test("cloneDeep: built-ins (Date, RegExp, Map, Set, typed arrays, ArrayBuffer)", () => {
  const date = new Date(1700000000000)
  const regexp = /a+/gi
  regexp.lastIndex = 3
  const mapKey = { key: true }
  const mapValue = { v: 1 }
  const map = new Map([[mapKey, mapValue]])
  const set = new Set([{ item: 1 }])
  const typed = new Float32Array([1, 2, 3])
  const view = new DataView(new ArrayBuffer(8), 2, 4)
  view.setUint8(0, 9)
  const buffer = new Uint8Array([4, 5, 6]).buffer

  const copy = cloneDeep({ date, regexp, map, set, typed, view, buffer })

  assert.notEqual(copy.date, date)
  assert.equal(copy.date.getTime(), date.getTime())
  assert.notEqual(copy.regexp, regexp)
  assert.equal(copy.regexp.source, "a+")
  assert.equal(copy.regexp.flags, "gi")
  assert.equal(copy.regexp.lastIndex, 3)

  assert.notEqual(copy.map, map)
  assert.equal([...copy.map.keys()][0], mapKey)
  assert.notEqual([...copy.map.values()][0], mapValue)
  assert.equal([...copy.map.values()][0].v, 1)

  assert.notEqual(copy.set, set)
  assert.notEqual([...copy.set][0], [...set][0])
  assert.deepEqual([...copy.set][0], { item: 1 })

  assert.notEqual(copy.typed, typed)
  assert.notEqual(copy.typed.buffer, typed.buffer)
  assert.deepEqual([...copy.typed], [1, 2, 3])

  assert.notEqual(copy.view, view)
  assert.notEqual(copy.view.buffer, view.buffer)
  assert.equal(copy.view.byteOffset, 2)
  assert.equal(copy.view.byteLength, 4)
  assert.equal(copy.view.getUint8(0), 9)

  assert.notEqual(copy.buffer, buffer)
  assert.deepEqual([...new Uint8Array(copy.buffer)], [4, 5, 6])

  // Views over the same source buffer share the cloned buffer as well.
  const sharedBuffer = new ArrayBuffer(8)
  new Uint8Array(sharedBuffer).set([1, 2, 3, 4, 5, 6, 7, 8])
  const views = cloneDeep({ a: new Uint8Array(sharedBuffer), b: new Uint8Array(sharedBuffer, 4, 4) })
  assert.equal(views.a.buffer, views.b.buffer)
  assert.notEqual(views.a.buffer, sharedBuffer)
  assert.deepEqual([...views.a], [1, 2, 3, 4, 5, 6, 7, 8])
  assert.deepEqual([...views.b], [5, 6, 7, 8])
})

test("cloneDeep: class prototypes, getters, proxies and sparse arrays", () => {
  class Point {
    x: number
    constructor(x: number) {
      this.x = x
    }
  }
  const point = new Point(5)
  const pointCopy = cloneDeep(point)
  assert.equal(Object.getPrototypeOf(pointCopy), Point.prototype)
  assert.ok(pointCopy instanceof Point)
  assert.notEqual(pointCopy, point)
  assert.equal(pointCopy.x, 5)

  const withGetter: { x?: number } = {}
  Object.defineProperty(withGetter, "x", { get: () => 5, enumerable: true })
  assert.equal(cloneDeep(withGetter).x, 5)

  // Vue reactive data is a Proxy: Object.keys must still work (structuredClone throws).
  const proxy = new Proxy({ type: "rect", pos: [1, 2, 3, 4] }, {})
  const proxyCopy = cloneDeep(proxy)
  assert.deepEqual(proxyCopy, { type: "rect", pos: [1, 2, 3, 4] })
  assert.notEqual(proxyCopy.pos, (proxy as any).pos)

  const sparse: any[] = []
  sparse[2] = 7
  const sparseCopy = cloneDeep(sparse)
  assert.equal(sparseCopy.length, 3)
  assert.equal(0 in sparseCopy, true)
  assert.equal(sparseCopy[2], 7)
})

test("pointInFlatPolygon: equals the geometric pair-array algorithm", () => {
  const rnd = mulberry32(0xd00d)
  for (let p = 0; p < 80; p++) {
    const n = 3 + Math.floor(rnd() * 14)
    const pos = randomStarRing(rnd, n)
    for (let i = 0; i < 120; i++) {
      const x = (rnd() - 0.5) * 140
      const y = (rnd() - 0.5) * 140
      assert.equal(pointInFlatPolygon(pos, x, y), referencePointInPolygon(x, y, pos))
    }
    // Vertices, edge midpoints and a closed copy (duplicate first point).
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      const x = pos[i * 2]
      const y = pos[i * 2 + 1]
      assert.equal(pointInFlatPolygon(pos, x, y), referencePointInPolygon(x, y, pos))
      const mx = (pos[i * 2] + pos[j * 2]) / 2
      const my = (pos[i * 2 + 1] + pos[j * 2 + 1]) / 2
      assert.equal(pointInFlatPolygon(pos, mx, my), referencePointInPolygon(mx, my, pos))
      assert.equal(pointInFlatPolygon([...pos, pos[0], pos[1]], mx, my), referencePointInPolygon(mx, my, [...pos, pos[0], pos[1]]))
    }
  }
})

test("pointInFlatPolygon: fixed boundary, degenerate and odd-length cases", () => {
  // Boundary containment is intentionally asymmetric: the strict > / <
  // comparisons are part of the v1 hit-testing behaviour.
  for (const [x, y, expected] of [
    [5, 5, true],
    [0, 0, true],
    [10, 0, false],
    [0, 5, true],
    [5, 0, true],
    [10, 5, false],
    [0, 10, false],
    [5, 10, false],
  ] as Array<[number, number, boolean]>) {
    assert.equal(pointInFlatPolygon(SQUARE, x, y), expected, `square boundary ${x},${y}`)
  }

  const cases: Array<{ pos: number[]; points: number[][] }> = [
    { pos: SQUARE, points: [[5, 5], [-1, 5], [15, 5], [0, 5], [10, 10], [0, 0], [5, 0], [5, 10]] },
    { pos: CONCAVE, points: [[1, 5], [5, 5], [5, 1], [9, 9], [5, 9], [5, 5.0001], [5, 3.9999]] },
    { pos: [...SQUARE, 0, 0], points: [[5, 5], [0, 0], [10, 10], [5, 10]] },
    { pos: [0, 0, 10, 0, 10, 10, 0, 10, 999], points: [[5, 5], [5, 0], [20, 20]] },
    { pos: [0, 0], points: [[0, 0], [1, 1]] },
    { pos: [0, 0, 10, 0], points: [[5, 0], [5, 5]] },
    { pos: [0, 0, 10, 0, 5, 0], points: [[5, 0], [5, 1]] },
    { pos: [], points: [[0, 0], [10, 10]] },
    { pos: [0, 0, 5], points: [[0, 0], [5, 0], [1, 1]] },
  ]
  for (const { pos, points } of cases) {
    for (const [x, y] of points) {
      assert.equal(pointInFlatPolygon(pos, x, y), referencePointInPolygon(x, y, pos), `pos=${JSON.stringify(pos)} point=${x},${y}`)
    }
  }

  // An odd trailing x becomes the incomplete vertex [5, undefined]; the two
  // edges touching it contribute NaN and are skipped (same as v1 groupPairs).
  const oddTrailing = [0, 0, 10, 0, 10, 10, 5]
  assert.equal(pointInFlatPolygon(oddTrailing, 5, 5), true)
  assert.equal(pointInFlatPolygon(oddTrailing, -1, 5), true)
  assert.equal(pointInFlatPolygon(oddTrailing, 20, 5), false)

  // Self-intersecting bowtie: odd-even ray casting has no validity/area guard.
  const bowtie = [0, 0, 10, 10, 10, 0, 0, 10]
  assert.equal(pointInFlatPolygon(bowtie, 5, 5), true)
  assert.equal(pointInFlatPolygon(bowtie, 1, 1), false)
})

test("pointInFlatPolygon: wired into pointInShape for polygon / path / closed_path", () => {
  const doodle = { tools: TOOLS } as any
  for (const type of ["polygon", "path", "closed_path"] as const) {
    const shape = { type, pos: CONCAVE } as any
    assert.equal(pointInShape(doodle, { x: 1, y: 5 }, shape, 0), true)
    assert.equal(pointInShape(doodle, { x: 2, y: 7 }, shape, 0), true)
    assert.equal(pointInShape(doodle, { x: 5, y: 7 }, shape, 0), false)
    assert.equal(pointInShape(doodle, { x: 9, y: 9 }, shape, 0), false)
  }
})

test("segmentLength and its geometry.ts call sites", () => {
  assert.equal(segmentLength(0, 0, 3, 4), 5)
  assert.equal(segmentLength(3, 4, 0, 0), 5)
  assert.equal(segmentLength(-2, -3, 1, 1), 5)
  const rnd = mulberry32(123)
  for (let i = 0; i < 1000; i++) {
    const x1 = (rnd() - 0.5) * 1e5
    const y1 = (rnd() - 0.5) * 1e5
    const x2 = (rnd() - 0.5) * 1e5
    const y2 = (rnd() - 0.5) * 1e5
    assert.ok(Math.abs(segmentLength(x1, y1, x2, y2) - Math.hypot(x2 - x1, y2 - y1)) < 1e-8)
  }

  // Keep bit-exact behaviour with geometric.lineLength (sqrt(dx² + dy²), not
  // Math.hypot): this near-threshold case is 7 exactly, whereas hypot is 6.999…
  // and would flip the strict `< threshold` hit test.
  const dx = 4.573436917561273
  const dy = -5.299403245752076
  assert.equal(segmentLength(0, 0, dx, dy), 7)
  assert.equal(segmentLength(0, 0, dx, dy), Math.sqrt(Math.pow(dx, 2) + Math.pow(dy, 2)))
  assert.equal(segmentLength(0, 0, dx, dy) < 7, false)

  const polygonDoodle = {
    tools: TOOLS,
    tempShape: { type: "polygon", pos: [0, 0, 10, 0, 10, 10] },
    mouse: { dx: 13.9, dy: 0 },
    scale: 1,
  } as any
  assert.equal(isPolygonToolToStartPointTooClose(polygonDoodle), true)
  polygonDoodle.mouse.dx = 14
  assert.equal(isPolygonToolToStartPointTooClose(polygonDoodle), false)

  const anchor = { x: 100, y: 100 }
  const anchorDoodle = { anchors: [anchor], mouse: { dx: 109.9, dy: 100 }, anchorRadius: 8, scale: 1 } as any
  assert.equal(getHoverAnchor(anchorDoodle), anchor)
  anchorDoodle.mouse.dx = 110
  assert.equal(getHoverAnchor(anchorDoodle), null)
})
