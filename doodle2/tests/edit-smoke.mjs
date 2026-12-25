// Doodle 2.0 edit-layer smoke tests (task-8).
//
// Run from the repo root:
//   node doodle2/tests/edit-smoke.mjs
//
// Part A (always): pure-Node tests for bounds/geometry/mouse-handler against a
//   small FakeDoodle that mirrors doodle2/doodle.js state + callbacks
//   (shapes, _shapeById Map, bounds, tempShape/hoverShape/anchors, conf.on*).
// Part B (needs Vite at http://127.0.0.1:5180 + playwright-core): pixel tests of
//   EditOverlay (DPR2 canvas, DPR-aware transform, temp/hover/anchor/arrow/
//   polygon/cloud-ring styles), then REAL Playwright mouse drags on the real
//   Doodle 2.0 instance (rect select → drag → persist → anchor drag → point
//   select → drag → persist → drag again) to prove edits are committed.
//
// Browser parts are skipped (with a clear message) if Vite/Playwright is not
// available; exit code only reflects Part A in that case.
import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import _ from "lodash"

import {
  generateAnchors,
  getCommittedShape,
  getHoverAnchor,
  getHoverShape,
  getShapeArea,
  pointInShape,
  resolveShape,
} from "../geometry.js"
import { getBounds } from "../bounds.js"
import { handleMouseDown, handleMouseMove, handleMouseUp } from "../mouse-handler.js"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, "../..")

let passed = 0
let failed = 0
async function test(name, fn) {
  try {
    await fn()
    passed += 1
    console.log(`ok   ${name}`)
  } catch (err) {
    failed += 1
    console.log(`FAIL ${name}`)
    console.log(String(err && err.stack ? err.stack : err).split("\n").slice(0, 8).join("\n"))
  }
}

// ---------------------------------------------------------------------------
// Part A — FakeDoodle + pure Node tests
// ---------------------------------------------------------------------------

class FakeRBush {
  constructor() {
    this.items = []
  }
  insert(item) {
    this.items.push(item)
    return this
  }
  remove(item, equals) {
    const i = this.items.findIndex((x) => (equals ? equals(x, item) : x === item))
    if (i >= 0) this.items.splice(i, 1)
    return this
  }
  search(bbox) {
    return this.items.filter(
      (b) => b.minX <= bbox.maxX && b.maxX >= bbox.minX && b.minY <= bbox.maxY && b.maxY >= bbox.minY,
    )
  }
  clear() {
    this.items = []
  }
}

const clone = (v) => (v == null ? v : _.cloneDeep(v))

class FakeDoodle {
  constructor() {
    this.tools = {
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
    }
    this.mode = "move"
    this.shapes = []
    this._shapeById = new Map()
    this.bounds = new FakeRBush()
    this.tempShape = null
    this.hoverShape = null
    this.hoverAnchor = null
    this.anchors = []
    this.mouse = { x: 0, y: 0, dx: 0, dy: 0, isPressed: false }
    this.scale = 1
    this.readonly = false
    this.strokeWidth = 2
    this.pointRadius = 6
    this.anchorRadius = 5
    this.hitRadius = 5
    this.defaultColor = "#FF0000"
    this.brushColor = "#00FF00"
    this._nextId = 1
    this.events = []
    this.generatePointsCalls = 0
    this.pan = true
    this.conf = {
      onAdd: (shape) => {
        this.events.push(["onAdd", shape.id])
        this.addShape(shape)
      },
      onUpdate: (shape) => {
        this.events.push(["onUpdate", shape.id])
        this.updateShape(shape)
      },
      onRemove: (shape) => {
        this.events.push(["onRemove", shape.id])
        this.removeShape(shape)
      },
      onSelect: (shape) => this.events.push(["onSelect", shape.id]),
      onCancelSelect: (shape) => this.events.push(["onCancelSelect", shape.id]),
    }
  }
  _newId() {
    return this._nextId++
  }
  setPan(pan) {
    this.pan = pan
  }
  generatePoints() {
    this.generatePointsCalls += 1
  }
  addShape(raw) {
    const shape = clone(raw)
    if (shape.id == null) shape.id = this._newId()
    this.shapes.push(shape)
    this._shapeById.set(shape.id, shape)
    this.bounds.insert(getBounds(shape, this))
    return shape
  }
  addShapes(list) {
    for (const s of list) this.addShape(s)
  }
  updateShape(raw) {
    const shape = clone(raw)
    const i = this.shapes.findIndex((s) => s.id === shape.id)
    if (i < 0) return this.addShape(shape)
    const old = this.shapes[i]
    this.shapes[i] = shape
    this._shapeById.set(shape.id, shape)
    this.bounds.remove(getBounds(old, this), (a, b) => a.id === b.id)
    this.bounds.insert(getBounds(shape, this))
    return shape
  }
  removeShape(raw) {
    const shape = clone(raw)
    const i = this.shapes.findIndex((s) => s.id === shape.id)
    if (i >= 0) {
      const old = this.shapes[i]
      this.shapes.splice(i, 1)
      this._shapeById.delete(shape.id)
      this.bounds.remove(getBounds(old, this), (a, b) => a.id === b.id)
    }
  }
  correctionTempShapeBounds(shape) {
    if (!shape) return
    this.bounds.remove(getBounds(shape, this), (a, b) => a.id === b.id)
    this.bounds.insert(getBounds(shape, this))
  }
  eventCount(kind) {
    return this.events.filter((e) => e[0] === kind).length
  }
  committed(id) {
    return this.shapes.find((s) => s.id === id)
  }
}

// Mimic Doodle.moveHandler / pressHandler / releaseHandler (geometry wiring).
function move(d, x, y) {
  d.mouse.x = x
  d.mouse.y = y
  d.mouse.dx = x
  d.mouse.dy = y
  handleMouseMove(d)
  d.hoverShape = getHoverShape(d) || null
  d.hoverAnchor = getHoverAnchor(d) || null
  generateAnchors(d)
}
function press(d) {
  d.mouse.isPressed = true
  handleMouseDown(d)
  generateAnchors(d)
}
function release(d) {
  d.mouse.isPressed = false
  handleMouseUp(d)
  d.hoverShape = getHoverShape(d) || null
  d.hoverAnchor = getHoverAnchor(d) || null
  generateAnchors(d)
}
// v1 fills this with Date.now() at press; patch it to simulate >150ms press.
function holdLong(d, ms = 500) {
  if (d._editState) d._editState.lastMouseDownTimestamp = Date.now() - ms
}

function newToolDoodle(mode) {
  const d = new FakeDoodle()
  d.mode = mode
  return d
}

async function partA() {
  await test("rect: create → temp pos updates → onAdd numeric id → temp cleared", () => {
    const d = newToolDoodle("rect")
    move(d, 10, 20)
    press(d)
    assert.equal(d.tempShape.id, null)
    assert.equal(d.tempShape.type, "rect")
    assert.deepEqual(d.tempShape.pos, [10, 20, 0, 0])
    move(d, 110, 120)
    assert.deepEqual(d.tempShape.pos, [10, 20, 100, 100])
    release(d)
    assert.equal(d.shapes.length, 1)
    const s = d.shapes[0]
    assert.equal(s.type, "rect")
    assert.equal(typeof s.id, "number")
    assert.ok(s.id > 0, "id must be truthy numeric (v1 uses !!shape.id)")
    assert.deepEqual(s.pos, [10, 20, 100, 100])
    assert.equal(d.tempShape, null)
    assert.ok(!("temp" in s), "temp scratch must be stripped before onAdd")
    assert.equal(d.eventCount("onAdd"), 1)
  })

  await test("circle: create (center/radius from drag box)", () => {
    const d = newToolDoodle("circle")
    move(d, 100, 100)
    press(d)
    move(d, 180, 160)
    release(d)
    const s = d.shapes[0]
    assert.equal(s.type, "circle")
    assert.deepEqual(s.pos, [140, 130, 40])
  })

  await test("ellipse: create (center/rx/ry from drag box)", () => {
    const d = newToolDoodle("ellipse")
    move(d, 100, 100)
    press(d)
    move(d, 180, 160)
    release(d)
    assert.deepEqual(d.shapes[0].pos, [140, 130, 40, 30])
  })

  await test("line + arrow_line: create", () => {
    for (const type of ["line", "arrow_line"]) {
      const d = newToolDoodle(type)
      move(d, 10, 10)
      press(d)
      move(d, 110, 60)
      release(d)
      assert.equal(d.shapes[0].type, type)
      assert.deepEqual(d.shapes[0].pos, [10, 10, 110, 60])
    }
  })

  await test("path + closed_path: create collects every move point", () => {
    for (const type of ["path", "closed_path"]) {
      const d = newToolDoodle(type)
      move(d, 10, 10)
      press(d)
      move(d, 20, 20)
      move(d, 30, 15)
      release(d)
      assert.equal(d.shapes[0].type, type)
      assert.deepEqual(d.shapes[0].pos, [10, 10, 20, 20, 30, 15])
    }
  })

  await test("point tool: mousedown directly emits onAdd with numeric id", () => {
    const d = newToolDoodle("point")
    move(d, 33, 44)
    press(d)
    assert.equal(d.shapes.length, 1)
    assert.equal(d.shapes[0].type, "point")
    assert.deepEqual(d.shapes[0].pos, [33, 44])
    assert.equal(d.shapes[0].color, d.brushColor)
    assert.ok(d.shapes[0].id > 0)
    assert.equal(d.tempShape, null)
    assert.equal(d.eventCount("onAdd"), 1)
  })

  await test("polygon: slow clicks add points, fast double-click completes; bounds/anchors consistent", () => {
    const d = newToolDoodle("polygon")
    // first click starts the polygon
    move(d, 10, 10)
    press(d)
    release(d)
    assert.deepEqual(d.tempShape.pos, [10, 10, 10, 10])

    // click 2 (slow): replaces the moving tail point then adds it
    move(d, 110, 10)
    press(d)
    release(d)
    assert.deepEqual(d.tempShape.pos, [10, 10, 110, 10, 110, 10])

    // click 3 (slow)
    holdLong(d)
    move(d, 110, 110)
    press(d)
    release(d)
    assert.deepEqual(d.tempShape.pos, [10, 10, 110, 10, 110, 110, 110, 110])

    // fast double-click: addPoint (dedup) then diff<300 → completeShape
    move(d, 110, 110)
    press(d)
    release(d)
    assert.equal(d.tempShape, null)
    assert.equal(d.shapes.length, 1)
    const s = d.shapes[0]
    assert.equal(s.type, "polygon")
    assert.ok(s.id > 0)
    assert.deepEqual(s.pos, [10, 10, 110, 10, 110, 110])
    assert.equal(d.eventCount("onAdd"), 1)
  })

  await test("polygon: clicking near the start point closes (isTooClose path)", () => {
    const d = newToolDoodle("polygon")
    move(d, 10, 10)
    press(d)
    release(d)
    holdLong(d)
    move(d, 110, 10)
    press(d)
    release(d)
    holdLong(d)
    move(d, 110, 110)
    press(d)
    release(d)
    // move near the start point (distance 5 < 14) then slow-click: close
    holdLong(d)
    move(d, 12, 12)
    press(d)
    release(d)
    assert.equal(d.tempShape, null)
    assert.equal(d.shapes.length, 1)
    assert.equal(d.shapes[0].type, "polygon")
    assert.ok(d.shapes[0].pos.length >= 6)
    assert.equal(d.eventCount("onAdd"), 1)
  })

  await test("hover: uses _shapeById Map; tempShape wins; smallest area; point beats rect", () => {
    const d = new FakeDoodle()
    const big = d.addShape({ type: "rect", pos: [100, 100, 300, 300], color: "#FF0000" })
    const small = d.addShape({ type: "rect", pos: [150, 150, 60, 60], color: "#00FF00" })
    // Isolate the Map path: corrupt `shapes.find` order / remove map fallback? Instead verify
    // candidates resolve directly from _shapeById and return the smallest-area one.
    move(d, 180, 180)
    assert.equal(d.hoverShape.id, small.id, "overlapping rects → smallest area wins (v1 sort)")
    assert.equal(resolveShape(d, small.id), d._shapeById.get(small.id))

    // tempShape with the same id must win over the committed map entry
    d.tempShape = clone(small)
    d.correctionTempShapeBounds(d.tempShape)
    assert.equal(resolveShape(d, small.id), d.tempShape)
    assert.equal(getCommittedShape(d, small.id), d._shapeById.get(small.id))

    // a point inside the big rect wins (point area = -1 in v1)
    d.tempShape = null
    const pt = d.addShape({ type: "point", pos: [400, 400], color: "#0000FF" })
    move(d, 400, 400)
    assert.equal(d.hoverShape.id, pt.id, "point candidate returns true; area -1 sorts first")

    // fallback if _shapeById is missing/empty: still behaves like v1 (linear scan)
    d._shapeById = new Map()
    move(d, 180, 180)
    assert.equal(d.hoverShape.id, small.id)
    assert.equal(getCommittedShape(d, big.id).id, big.id)
  })

  await test("readonly: getHoverShape returns null", () => {
    const d = new FakeDoodle()
    d.addShape({ type: "rect", pos: [10, 10, 100, 100], color: "#FF0000" })
    d.readonly = true
    move(d, 50, 50)
    assert.equal(d.hoverShape, null)
    assert.equal(getHoverShape(d), null)
    d.readonly = false
    move(d, 50, 50)
    assert.ok(d.hoverShape)
  })

  await test("move tool: click selects (tempShape + onSelect + hidden via facade), drag commits onUpdate, anchors remain editable", () => {
    const d = new FakeDoodle()
    const rect = d.addShape({ type: "rect", pos: [100, 100, 200, 150], color: "#FF0000" })
    move(d, 200, 175)
    assert.equal(d.hoverShape.id, rect.id)

    press(d)
    release(d) // short click → select
    assert.equal(d.tempShape.id, rect.id)
    assert.equal(d.eventCount("onSelect"), 1)
    assert.equal(d.hoverShape.id, rect.id)

    // press on the selected shape then drag it (+50, +40 world)
    press(d)
    assert.equal(d.pan, false, "setPan(false) while dragging selected shape")
    move(d, 250, 215)
    assert.deepEqual(d.tempShape.pos, [150, 140, 200, 150])
    holdLong(d) // v1 would do nothing here → v2 must persist
    release(d)
    assert.equal(d.eventCount("onUpdate"), 1, "long-press release must fire onUpdate")
    assert.deepEqual(d.committed(rect.id).pos, [150, 140, 200, 150])
    assert.equal(d.tempShape.id, rect.id, "selection kept after drag")
    assert.equal(d.hoverShape.id, rect.id, "hover recomputed by wrapper")
    assert.equal(d.anchors.length, 4, "anchors regenerated for the moved rect")
    assert.deepEqual(
      d.anchors.map((a) => [a.x, a.y]),
      [[150, 140], [350, 140], [150, 290], [350, 290]],
    )

    // continue editing: drag the bottom-right anchor (+20, +10 world)
    move(d, 350, 290)
    assert.ok(d.hoverAnchor, "anchor hover after drag")
    assert.equal(d.hoverAnchor.x, 350)
    press(d)
    move(d, 370, 300)
    assert.deepEqual(d.tempShape.pos, [150, 140, 220, 160])
    holdLong(d)
    release(d)
    assert.equal(d.eventCount("onUpdate"), 2)
    assert.deepEqual(d.committed(rect.id).pos, [150, 140, 220, 160])
    assert.equal(d.tempShape.id, rect.id)
    assert.deepEqual(
      d.anchors.map((a) => [a.x, a.y]),
      [[150, 140], [370, 140], [150, 300], [370, 300]],
    )
    // bounds follow the committed shape after the drag
    assert.equal(d.bounds.search({ minX: 369, minY: 299, maxX: 371, maxY: 301 }).length, 1)

    // still editable: one more whole-shape drag after the anchor drag
    move(d, 250, 215)
    press(d)
    move(d, 260, 225)
    holdLong(d)
    release(d)
    assert.equal(d.eventCount("onUpdate"), 3)
    assert.deepEqual(d.committed(rect.id).pos, [160, 150, 220, 160])
  })

  await test("move tool: drag a selected POINT commits and can be dragged again", () => {
    const d = new FakeDoodle()
    const pt = d.addShape({ type: "point", pos: [500, 500], color: "#00FF00" })
    move(d, 500, 500)
    assert.equal(d.hoverShape.id, pt.id)
    press(d)
    release(d) // select
    assert.equal(d.tempShape.id, pt.id)
    assert.equal(d.generatePointsCalls, 1, "v1 calls generatePoints on point select (2.0 no-op)")
    move(d, 500, 500)
    assert.equal(d.hoverShape.id, pt.id)

    press(d)
    move(d, 550, 530)
    assert.deepEqual(d.tempShape.pos, [550, 530])
    holdLong(d)
    release(d)
    assert.equal(d.eventCount("onUpdate"), 1)
    assert.deepEqual(d.committed(pt.id).pos, [550, 530])
    assert.equal(d.tempShape.id, pt.id)
    assert.equal(d.tempShape.type, "point")
    assert.equal(d.anchors.length, 0, "points have no anchors")
    assert.equal(d.hoverShape.id, pt.id)

    // continue editing: drag again without re-selecting
    move(d, 550, 530)
    press(d)
    move(d, 570, 550)
    holdLong(d)
    release(d)
    assert.equal(d.eventCount("onUpdate"), 2)
    assert.deepEqual(d.committed(pt.id).pos, [570, 550])
  })

  await test("move tool: short click on another shape commits the edit & switches selection (v1 path)", () => {
    const d = new FakeDoodle()
    const a = d.addShape({ type: "rect", pos: [100, 100, 100, 100], color: "#FF0000" })
    const b = d.addShape({ type: "rect", pos: [500, 500, 100, 100], color: "#0000FF" })
    move(d, 150, 150)
    press(d)
    release(d) // select a
    assert.equal(d.tempShape.id, a.id)
    // drag a by (+20,+20) then release quickly (short click semantics after drag is not typical);
    // instead edit via anchor, then short-click b to switch selection and commit.
    move(d, 200, 200) // bottom-right anchor of a
    press(d)
    move(d, 220, 230) // resize a: w=120,h=130
    holdLong(d)
    release(d)
    assert.equal(d.eventCount("onUpdate"), 1)
    move(d, 550, 550) // over b
    press(d)
    release(d) // short click: tempShape differs from hoverShape → commit a? no, a already committed; switch to b
    assert.equal(d.tempShape.id, b.id)
    assert.equal(d.eventCount("onSelect"), 2)
    assert.deepEqual(d.committed(a.id).pos, [100, 100, 120, 130])
  })

  await test("move tool: short click on blank cancels selection and commits pending edits (v1 path)", () => {
    const d = new FakeDoodle()
    const r = d.addShape({ type: "rect", pos: [100, 100, 100, 100], color: "#FF0000" })
    move(d, 150, 150)
    press(d)
    release(d) // select
    // drag the top-left anchor (+10,+10): pos 110,110,90,90
    move(d, 100, 100)
    assert.ok(d.hoverAnchor)
    press(d)
    move(d, 110, 110)
    holdLong(d)
    release(d) // commits via long-press
    assert.equal(d.eventCount("onUpdate"), 1)
    assert.deepEqual(d.committed(r.id).pos, [110, 110, 90, 90])

    // short click on empty space: onCancelSelect + temp cleared, no extra update
    move(d, 900, 700)
    assert.equal(d.hoverShape, null)
    press(d)
    release(d)
    assert.equal(d.tempShape, null)
    assert.equal(d.eventCount("onCancelSelect"), 1)
    assert.equal(d.eventCount("onUpdate"), 1)
    // bounds restored to the committed shape
    assert.equal(d.bounds.search({ minX: 109, minY: 109, maxX: 111, maxY: 111 }).length, 1)
  })

  await test("two FakeDoodle instances do not share drag scratch state (v1 module-global fix)", () => {
    const d1 = new FakeDoodle()
    const d2 = new FakeDoodle()
    d1.addShape({ type: "rect", pos: [0, 0, 100, 100], color: "#FF0000" })
    d2.addShape({ type: "rect", pos: [0, 0, 100, 100], color: "#00FF00" })
    move(d1, 50, 50)
    press(d1)
    release(d1) // select first
    assert.equal(d1.tempShape.id, d1.shapes[0].id)
    move(d1, 50, 50)
    press(d1)
    move(d1, 80, 70)
    assert.deepEqual(d1.tempShape.pos, [30, 20, 100, 100])
    holdLong(d1)
    release(d1)
    // second editor select+drag works from a clean state
    move(d2, 50, 50)
    press(d2)
    release(d2)
    move(d2, 50, 50)
    press(d2)
    move(d2, 60, 50)
    holdLong(d2)
    release(d2)
    assert.deepEqual(d2.committed(d2.shapes[0].id).pos, [10, 0, 100, 100])
    assert.ok(d1._editState !== d2._editState)
  })
}

// ---------------------------------------------------------------------------
// Part B — browser: overlay pixel tests + real-mouse integration
// ---------------------------------------------------------------------------

async function loadPlaywright() {
  const candidates = [
    path.join(ROOT, "research/node_modules/playwright-core/index.mjs"),
    "playwright-core",
  ]
  for (const c of candidates) {
    try {
      const spec = c.startsWith(path.sep) || c.includes(":\\") || c.includes(":/") ? `file:///${c.replace(/\\/g, "/")}` : c
      if (spec.startsWith("file:///") && !existsSync(c)) continue
      const mod = await import(spec)
      return mod.chromium ? mod : null
    } catch {
      /* try next */
    }
  }
  return null
}

async function serverUp(url) {
  try {
    const r = await fetch(url)
    return r.ok
  } catch {
    return false
  }
}

const VITE = "http://127.0.0.1:5180"
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
const GPU_ARGS = [
  "--enable-gpu",
  "--ignore-gpu-blocklist",
  "--use-angle=d3d11",
  "--enable-webgl",
  "--disable-background-timer-throttling",
  "--disable-renderer-backgrounding",
  "--disable-backgrounding-occluded-windows",
  "--force-high-performance-gpu",
]

const EDIT_PAGE = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>doodle2 edit smoke</title>
<style>html,body{margin:0;padding:0;overflow:hidden;background:#111}#viewer{width:1280px;height:800px;position:relative}</style>
</head><body><div id="viewer"></div>
<script type="module">
import osd from "/doodle/@id/openseadragon"
import { createDoodle } from "/doodle/doodle2/main.js"
window.__ready = false
window.__error = null
window.__events = []
try {
  const viewer = new osd.Viewer({
    element: document.getElementById("viewer"),
    tileSources: "/doodle/demo.dzi",
    showNavigator: false,
    showNavigationControl: false,
    zoomPerClick: 1.0,
    visibilityRatio: 0.5,
    animationTime: 0,
  })
  window.__viewer = viewer
  viewer.addHandler("open-failed", (e) => { window.__error = "open-failed: " + (e && e.message) })
  viewer.addHandler("open", () => {
    let d = null
    const ready = new Promise((resolve) => {
      d = createDoodle({
        viewer,
        onAdd: (shape) => { window.__events.push("onAdd"); d.addShape(shape) },
        onUpdate: (shape) => { window.__events.push("onUpdate"); d.updateShape(shape) },
        onRemove: (shape) => { window.__events.push("onRemove"); d.removeShape(shape) },
        onSelect: (shape) => { window.__events.push("onSelect") },
        onCancelSelect: () => { window.__events.push("onCancelSelect") },
        onLoad: () => resolve(),
      })
    })
    ready.then(() => { window.__d = d; window.__ready = true })
  })
} catch (e) {
  window.__error = String(e && e.stack ? e.stack : e)
}
</script></body></html>`

async function overlayBrowserChecks(chromium) {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: GPU_ARGS })
  try {
    const context = await browser.newContext({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 1 })
    const page = await context.newPage()
    await page.route("**/__doodle_edit_overlay__.html", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: "<!-- overlay -->" }),
    )
    await page.goto(`${VITE}/doodle/__doodle_edit_overlay__.html`)
    const checks = await page.evaluate(async () => {
      const out = []
      const check = (name, cond, info) => out.push({ name, ok: !!cond, info: info === undefined ? "" : String(info) })
      try {
        const mod = await import("/doodle/doodle2/overlay.js")
        const { EditOverlay, generateArrowPath } = mod
        const canvas = document.createElement("canvas")
        document.body.appendChild(canvas)
        const ov = new EditOverlay(canvas, { strokeWidth: 2, pointRadius: 6, anchorRadius: 5 })
        ov.resize(200, 200, 2)
        const cam = { m00: 1, m01: 0, m10: 0, m11: 1, tx: 0, ty: 0, scale: 1 }
        const ctx = canvas.getContext("2d")
        const px = (x, y) => Array.from(ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data)
        const alpha = (x, y) => px(x, y)[3]
        const base = { camera: cam, anchors: [], strokeWidth: 2, pointRadius: 6, anchorRadius: 5 }
        const rectNew = { id: null, type: "rect", pos: [10, 10, 60, 50], color: "#ff0000" }
        const rectEdit = { id: 7, type: "rect", pos: [10, 10, 60, 50], color: "#ff0000" }

        // resize / backing store
        check("resize: 200x200 @dpr2 -> canvas 400x400", canvas.width === 400 && canvas.height === 400, canvas.width + "x" + canvas.height)
        check("resize: CSS size 200px", canvas.style.width === "200px" && canvas.style.height === "200px", canvas.style.width)

        // temp new rect: 2 CSS px stroke (4 device), no fill
        ov.render({ ...base, tempShape: rectNew, hoverShape: null })
        check("temp new rect: left edge device x=20 is red/opaque", alpha(20, 60) > 200 && px(20, 60)[0] > 200, px(20, 60).join(","))
        check("temp new rect: outside (x=10) is clear", alpha(10, 60) === 0, alpha(10, 60))
        check("temp new rect: new shapes have no fill (center alpha 0)", alpha(80, 70) === 0, alpha(80, 70))
        let thick = 0
        for (let x = 0; x < 60; x++) if (alpha(x, 60) > 128) thick++
        check("temp new rect: stroke ~2 CSS px = ~4 device px", thick >= 3 && thick <= 5, thick)

        // temp edit existing: fill alpha .2 + 2px stroke
        ov.render({ ...base, tempShape: rectEdit, hoverShape: null })
        const c = px(80, 70)
        check("temp edit: fill alpha 0.2 (center alpha ~51)", c[3] >= 40 && c[3] <= 65 && c[0] > 200, c.join(","))
        thick = 0
        for (let x = 0; x < 60; x++) if (alpha(x, 60) > 128) thick++
        check("temp edit: stroke still ~4 device px (fill does not thicken it)", thick >= 3 && thick <= 5, thick)

        // hover only existing: large stroke (sw+1 = 3 CSS = 6 device), fill 0
        ov.render({ ...base, tempShape: null, hoverShape: rectEdit })
        check("hover only: fill alpha 0", alpha(80, 70) === 0, alpha(80, 70))
        let thickHover = 0
        for (let x = 0; x < 60; x++) if (alpha(x, 60) > 128) thickHover++
        check("hover only: large stroke ~3 CSS px = ~6 device px", thickHover >= 5 && thickHover <= 8, thickHover)

        // temp + hover same id → large stroke + alpha .2 fill
        ov.render({ ...base, tempShape: rectEdit, hoverShape: { ...rectEdit } })
        let thickSame = 0
        for (let x = 0; x < 60; x++) if (alpha(x, 60) > 128) thickSame++
        check("temp+hover same id: large stroke + alpha .2 fill", thickSame >= 5 && thickSame <= 8 && alpha(80, 70) >= 40 && alpha(80, 70) <= 65, `${thickSame} / ${alpha(80, 70)}`)

        // anchors: white fill + color stroke (strokeWidth+2). Put the anchor outside
        // the rect so the alpha-.2 fill does not contaminate the outside sample.
        ov.render({ ...base, tempShape: rectEdit, anchors: [{ x: 150, y: 150 }] })
        const ac = px(300, 300)
        const ar = px(300 + 12, 300)
        check("anchor: white core at (150,150) CSS", ac[0] > 240 && ac[1] > 240 && ac[2] > 240 && ac[3] > 240, ac.join(","))
        check("anchor: colored rim at radius 6 CSS", ar[0] > 200 && ar[3] > 200, ar.join(","))
        check("anchor: nothing at radius 10 CSS", alpha(300 + 20, 300) === 0, alpha(300 + 20, 300))

        // temp point: white fill + color stroke (pointRadius+1 when hovered; here temp only)
        const pointNew = { id: null, type: "point", pos: [100, 100], color: "#ff0000" }
        ov.render({ ...base, tempShape: pointNew, hoverShape: null })
        check("temp point: white core", px(200, 200)[0] > 240 && px(200, 200)[3] > 240, px(200, 200).join(","))
        check("temp point: colored stroke at r=7 CSS", px(214, 200)[0] > 200 && px(214, 200)[3] > 200, px(214, 200).join(","))
        check("temp point: clear at r=9 CSS", alpha(218, 200) === 0, alpha(218, 200))

        // hover point: color fill, radius pointRadius+1, color stroke
        ov.render({ ...base, tempShape: null, hoverShape: { id: 9, type: "point", pos: [100, 100], color: "#00ff00" } })
        check("hover point: green fill at center", px(200, 200)[1] > 200 && px(200, 200)[0] < 60, px(200, 200).join(","))
        check("hover point: green at r=8 CSS", px(216, 200)[1] > 180, px(216, 200).join(","))
        check("hover point: clear at r=10 CSS", alpha(220, 200) === 0, alpha(220, 200))

        // polygon in progress: open (no closing edge), no fill, white anchor at start
        const polyNew = { id: null, type: "polygon", pos: [50, 50, 150, 50, 150, 150], color: "#ff0000" }
        ov.render({ ...base, tempShape: polyNew })
        check("polygon new: first edge drawn", alpha(200, 100) > 180, alpha(200, 100))
        check("polygon new: NOT closed (midpoint 100,100 is clear)", alpha(200, 200) === 0, alpha(200, 200))
        check("polygon new: no fill", alpha(260, 200) === 0, alpha(260, 200))
        check("polygon new: closing anchor white at start", px(100, 100)[0] > 240 && px(100, 100)[3] > 240, px(100, 100).join(","))

        // polygon hover + id → closed path (closing edge from last to first)
        ov.render({ ...base, tempShape: null, hoverShape: { id: 11, type: "polygon", pos: [50, 50, 150, 50, 150, 150], color: "#ff0000" } })
        check("polygon hover(id): closed (edge at 100,100)", alpha(200, 200) > 150, alpha(200, 200))
        check("polygon hover(id): still no fill", alpha(260, 200) === 0, alpha(260, 200))

        // arrow_line: shaft + arrow head (10 CSS px), head is not filled for a new shape
        const arrow = { id: null, type: "arrow_line", pos: [10, 100, 100, 100], color: "#ff0000" }
        ov.render({ ...base, tempShape: arrow })
        check("arrow: shaft drawn at (50,100) CSS", alpha(100, 200) > 180, alpha(100, 200))
        check("arrow: arrow head edge drawn", alpha(191, 195) > 80, alpha(191, 195))
        check("arrow: head interior not filled (new shape fill 0)", alpha(186, 204) === 0, alpha(186, 204))
        const ap = generateArrowPath(arrow, 1)
        check("arrow: head geometry matches v1 (apex=end, half-height 5, axial 8.66)", Math.abs(ap[2] - 100) < 1e-6 && Math.abs(ap[3] - 100) < 1e-6 && Math.abs(ap[1] - 95) < 1e-6 && Math.abs(ap[5] - 105) < 1e-6 && Math.abs(ap[0] - 91.3397) < 0.01, ap.map((v) => v.toFixed(2)).join(","))

        // flipped camera: world x=10..70 -> CSS 130..190 (tx=200, m00=-1)
        ov.render({ ...base, camera: { m00: -1, m01: 0, m10: 0, m11: 1, tx: 200, ty: 0, scale: 1 }, tempShape: rectNew })
        check("flip camera: mirrored left edge at CSS 190 (device 380)", alpha(380, 60) > 180, alpha(380, 60))
        check("flip camera: mirrored right edge at CSS 130 (device 260)", alpha(260, 60) > 180, alpha(260, 60))
        check("flip camera: outside clear", alpha(300, 60) === 0 && alpha(400, 60) === 0, `${alpha(300, 60)}/${alpha(400, 60)}`)

        // cloud hover ring in world coords (screen-space, radius ~7 CSS)
        ov.render({ ...base, tempShape: null, hoverShape: null, anchors: [], cloudHover: { x: 100, y: 100, color: "#ff0000", index: 3 } })
        check("cloud ring: white ring at r=7 CSS (device 14)", px(214, 200)[0] > 200 && px(214, 200)[3] > 200, px(214, 200).join(","))
        check("cloud ring: dark halo at r=9 CSS", px(218, 200)[3] > 40 && px(218, 200)[0] < 120, px(218, 200).join(","))
        check("cloud ring: center stays clear (does not cover the point)", alpha(200, 200) === 0, alpha(200, 200))

        // clear + destroy
        ov.clear()
        check("clear: canvas is empty", alpha(20, 60) === 0 && alpha(214, 200) === 0, `${alpha(20, 60)}/${alpha(214, 200)}`)
        ov.destroy()
        check("destroy: canvas released (width 1)", canvas.width === 1 && canvas.height === 1, canvas.width + "x" + canvas.height)
      } catch (e) {
        out.push({ name: "overlay checks threw", ok: false, info: String(e && e.stack ? e.stack : e) })
      }
      return out
    })
    let bad = 0
    for (const c of checks) {
      if (!c.ok) bad += 1
      console.log(`${c.ok ? "ok  " : "FAIL"} [overlay] ${c.name}${c.ok ? "" : " — " + c.info}`)
    }
    if (bad) throw new Error(`${bad} overlay browser checks failed`)
    await context.close()
  } finally {
    await browser.close()
  }
}

async function realMouseIntegration(chromium) {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: GPU_ARGS })
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
    const page = await context.newPage()
    const pageErrors = []
    page.on("pageerror", (e) => pageErrors.push(String(e.message).slice(0, 300)))
    page.on("console", (m) => {
      if (m.type() === "error" && !/favicon|404/.test(m.text())) pageErrors.push(m.text().slice(0, 300))
    })
    await page.route("**/__doodle_edit_smoke__.html", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: EDIT_PAGE }),
    )
    await page.goto(`${VITE}/doodle/__doodle_edit_smoke__.html`, { waitUntil: "load", timeout: 60000 })
    await page.waitForFunction(() => window.__ready === true || window.__error, null, { timeout: 90000 })
    const bootErr = await page.evaluate(() => window.__error)
    assert.equal(bootErr, null, "doodle2 boot error: " + bootErr)

    // Add one isolated rect + one isolated point (world = image px).
    const init = await page.evaluate(() => {
      const d = window.__d
      window.__events.length = 0
      d.addShapes([
        { type: "rect", pos: [1000, 1000, 300, 200], color: "#ff3333" },
        { type: "point", pos: [2000, 1600], color: "#22cc88" },
      ])
      const rect = d.shapes.find((s) => s.type === "rect")
      const point = d.shapes.find((s) => s.type === "point")
      return {
        rectId: rect.id,
        pointId: point.id,
        rectPos: rect.pos.slice(),
        pointPos: point.pos.slice(),
        scale: d.camera.scale,
        dpr: d.dpr,
      }
    })
    await page.waitForTimeout(250)
    const css = (x, y) => page.evaluate(([wx, wy]) => {
      const c = window.__d.camera
      return { x: c.m00 * wx + c.m01 * wy + c.tx, y: c.m10 * wx + c.m11 * wy + c.ty }
    }, [x, y])
    const state = () => page.evaluate(() => {
      const d = window.__d
      const rect = d.shapes.find((s) => s.type === "rect")
      const point = d.shapes.find((s) => s.type === "point")
      return {
        rectPos: rect ? rect.pos.slice() : null,
        pointPos: point ? point.pos.slice() : null,
        tempId: d.tempShape ? d.tempShape.id : null,
        tempPos: d.tempShape ? d.tempShape.pos.slice() : null,
        hoverId: d.hoverShape ? d.hoverShape.id : null,
        hoverAnchor: d.hoverAnchor ? { x: d.hoverAnchor.x, y: d.hoverAnchor.y } : null,
        anchors: d.anchors.map((a) => [a.x, a.y]),
        hiddenId: d._hiddenId,
        events: window.__events.slice(),
        overlay: d.overlay ? d.overlay.lastRender : null,
        shapeHidden: d.shapeRenderer ? d.shapeRenderer.getStats().hiddenCount : null,
        shapeHiddenPrim: d.shapeRenderer ? d.shapeRenderer.getStats().hiddenPrimitiveCount : null,
        renderErrors: d.getStats().renderErrors,
      }
    })
    const s = init.scale
    // Playwright/Chromium round pointer coordinates to whole CSS pixels, so a
    // "+60 CSS px" drag is observed as e.g. +59.6 CSS px (~2 image px at home
    // zoom). Allow 1.2 CSS px of pointer rounding.
    const near = (a, b, eps = 1.2 / s) => Math.abs(a - b) <= eps
    function expectPos(actual, expected, msg, eps = 1.2 / s) {
      assert.equal(actual.length, expected.length, msg + " length")
      for (let i = 0; i < expected.length; i++) {
        assert.ok(near(actual[i], expected[i], eps), `${msg}[${i}]: ${actual[i]} vs ${expected[i]} (eps ${eps})`)
      }
    }

    // ---------------- RECT: click select → drag → persist → anchor drag → persist ----------------
    let center = await css(1150, 1100)
    await page.mouse.move(center.x - 6, center.y - 6)
    await page.mouse.move(center.x, center.y)
    await page.waitForTimeout(80)
    let st = await state()
    assert.equal(st.hoverId, init.rectId, "hover rect")

    await page.mouse.down()
    await page.waitForTimeout(30)
    await page.mouse.up()
    await page.waitForTimeout(120)
    st = await state()
    assert.equal(st.tempId, init.rectId, "short click selects rect (tempShape)")
    assert.equal(st.hiddenId, init.rectId, "committed rect hidden while tempShape selected")
    assert.equal(st.shapeHidden, 1, "shapeRenderer reports 1 hidden shape")
    assert.equal(st.shapeHiddenPrim, 1, "shapeRenderer hides the committed primitive instance")
    assert.equal(st.overlay && st.overlay.temp, 1, "overlay draws tempShape")
    assert.ok(st.events.includes("onSelect"), "onSelect fired")
    assert.deepEqual(st.rectPos, init.rectPos, "select must not modify committed rect")

    // drag whole rect (+60, +40 CSS)
    await page.mouse.down()
    for (const [dx, dy] of [[15, 10], [30, 20], [45, 30], [60, 40]]) {
      await page.mouse.move(center.x + dx, center.y + dy)
      await page.waitForTimeout(15)
    }
    await page.waitForTimeout(220)
    await page.mouse.up()
    await page.waitForTimeout(180)
    st = await state()
    const expRect1 = [1000 + 60 / s, 1000 + 40 / s, 300, 200]
    expectPos(st.rectPos, expRect1, "rect after drag")
    expectPos(st.tempPos, expRect1, "tempShape after drag")
    assert.equal(st.tempId, init.rectId, "selection kept after drag")
    assert.equal(st.hiddenId, init.rectId, "committed rect stays hidden while still selected")
    assert.equal(st.shapeHidden, 1, "hidden shape count stays 1 after drag/update")
    assert.equal(st.shapeHiddenPrim, 1, "hidden primitive re-applied on updated GPU record")
    assert.equal(st.events.filter((e) => e === "onUpdate").length, 1, "drag fired onUpdate once")
    assert.equal(st.anchors.length, 4, "anchors regenerated after drag")
    assert.equal(st.hoverId, init.rectId, "hover recomputed after release")

    // continue editing: drag the bottom-right anchor (+20, +10 CSS)
    const br = st.anchors[3]
    const aCss = await css(br[0], br[1])
    await page.mouse.move(aCss.x - 2, aCss.y - 2)
    await page.mouse.move(aCss.x, aCss.y)
    await page.waitForTimeout(80)
    st = await state()
    assert.ok(st.hoverAnchor, "hoverAnchor detected after drag")
    assert.ok(near(st.hoverAnchor.x, br[0], 0.01) && near(st.hoverAnchor.y, br[1], 0.01), "hoverAnchor matches bottom-right anchor")
    await page.mouse.down()
    await page.mouse.move(aCss.x + 20, aCss.y + 10)
    await page.waitForTimeout(220)
    await page.mouse.up()
    await page.waitForTimeout(180)
    st = await state()
    const expRect2 = [expRect1[0], expRect1[1], expRect1[2] + 20 / s, expRect1[3] + 10 / s]
    expectPos(st.rectPos, expRect2, "rect after anchor drag")
    assert.equal(st.events.filter((e) => e === "onUpdate").length, 2, "anchor drag fired onUpdate")
    assert.equal(st.tempId, init.rectId, "selection kept after anchor drag")
    assert.equal(st.hiddenId, init.rectId)

    // still editable: one more whole-shape drag (without re-selecting)
    center = await css(expRect2[0] + expRect2[2] / 2, expRect2[1] + expRect2[3] / 2)
    await page.mouse.move(center.x - 3, center.y - 3)
    await page.mouse.move(center.x, center.y)
    await page.waitForTimeout(60)
    await page.mouse.down()
    await page.mouse.move(center.x + 10, center.y + 8)
    await page.waitForTimeout(220)
    await page.mouse.up()
    await page.waitForTimeout(180)
    st = await state()
    const expRect3 = [expRect2[0] + 10 / s, expRect2[1] + 8 / s, expRect2[2], expRect2[3]]
    expectPos(st.rectPos, expRect3, "rect after second whole-shape drag")
    assert.equal(st.events.filter((e) => e === "onUpdate").length, 3, "second whole-shape drag fired onUpdate")

    // ---------------- POINT: select → drag → persist → drag again ----------------
    let pCss = await css(init.pointPos[0], init.pointPos[1])
    await page.mouse.move(pCss.x - 2, pCss.y - 2)
    await page.mouse.move(pCss.x, pCss.y)
    await page.waitForTimeout(80)
    st = await state()
    assert.equal(st.hoverId, init.pointId, "hover point")
    await page.mouse.down()
    await page.waitForTimeout(30)
    await page.mouse.up()
    await page.waitForTimeout(120)
    st = await state()
    assert.equal(st.tempId, init.pointId, "short click selects point")
    assert.equal(st.hiddenId, init.pointId, "committed point hidden while temp point selected")
    assert.equal(st.shapeHidden, 1, "shapeRenderer reports hidden point")
    assert.equal(st.shapeHiddenPrim, 1, "hidden point primitive instance")
    assert.equal(st.anchors.length, 0, "point has no anchors")

    // second press starts dragging the selected point (+40, +25 CSS)
    await page.mouse.down()
    for (const [dx, dy] of [[10, 6], [20, 12], [30, 18], [40, 25]]) {
      await page.mouse.move(pCss.x + dx, pCss.y + dy)
      await page.waitForTimeout(15)
    }
    await page.waitForTimeout(220)
    await page.mouse.up()
    await page.waitForTimeout(180)
    st = await state()
    const expPoint1 = [init.pointPos[0] + 40 / s, init.pointPos[1] + 25 / s]
    expectPos(st.pointPos, expPoint1, "point after drag")
    expectPos(st.tempPos, expPoint1, "temp point after drag")
    assert.equal(st.tempId, init.pointId, "point selection kept after drag")
    assert.equal(st.hiddenId, init.pointId, "committed point stays hidden while selected")
    assert.equal(st.events.filter((e) => e === "onUpdate").length, 4, "point drag fired onUpdate")
    assert.equal(st.events.filter((e) => e === "onSelect").length, 2, "point select fired onSelect")

    // drag the point again without re-selecting
    pCss = await css(expPoint1[0], expPoint1[1])
    await page.mouse.move(pCss.x - 2, pCss.y - 2)
    await page.mouse.move(pCss.x, pCss.y)
    await page.waitForTimeout(60)
    await page.mouse.down()
    await page.mouse.move(pCss.x + 20, pCss.y + 10)
    await page.waitForTimeout(220)
    await page.mouse.up()
    await page.waitForTimeout(180)
    st = await state()
    const expPoint2 = [expPoint1[0] + 20 / s, expPoint1[1] + 10 / s]
    expectPos(st.pointPos, expPoint2, "point after second drag")
    assert.equal(st.events.filter((e) => e === "onUpdate").length, 5, "second point drag fired onUpdate")

    assert.equal(st.renderErrors, 0, "doodle renderErrors must be 0")
    assert.equal(pageErrors.length, 0, "page errors: " + pageErrors.join(" | "))
    await context.close()
  } finally {
    await browser.close()
  }
}

async function partB() {
  if (!(await serverUp(`${VITE}/doodle/`))) {
    console.log("SKIP Part B: Vite dev server not reachable at http://127.0.0.1:5180/doodle/")
    return
  }
  const pw = await loadPlaywright()
  if (!pw) {
    console.log("SKIP Part B: playwright-core not found (research/node_modules)")
    return
  }
  if (!existsSync(CHROME)) {
    console.log("SKIP Part B: Chrome not found at", CHROME)
    return
  }
  await test("overlay: DPR2 Canvas2D pixel checks (temp/hover/anchors/points/polygon/arrow/* /flip/cloud/clear)", async () => {
    await overlayBrowserChecks(pw.chromium)
  })
  await test("real mouse: rect select→drag→onUpdate, anchor drag, point select→drag→onUpdate, continue editing", async () => {
    await realMouseIntegration(pw.chromium)
  })
}

// ---------------------------------------------------------------------------
await partA()
try {
  await partB()
} catch (e) {
  failed += 1
  console.log("FAIL Part B")
  console.log(String(e && e.stack ? e.stack : e).split("\n").slice(0, 12).join("\n"))
}

console.log(`\nedit-smoke: ${passed} passed, ${failed} failed`)
if (failed) process.exitCode = 1
