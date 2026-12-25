// Doodle 2.0 — editable annotations + read-only million-point cloud on OSD.
//
// Layers (bottom -> top):
//   OSD tiles
//   [pointCanvas]  read-only point cloud, WebGL2 instanced SDF + LOD
//   [shapeCanvas]  editable committed shapes, WebGL2 SDF / screen-space stroke
//   [overlayCanvas] Canvas2D editing overlay: temp/hover/anchors/cloud ring
//
// The public API stays close to v1 (createDoodle, addShape(s), removeShape(s),
// updateShape(s), selectShape, getShapes, setMode, ...), while the big
// read-only point set has its own bulk API: `setPointCloud(...)`.
import osd from "openseadragon"
import RBush from "rbush"
import _ from "lodash"

import { cameraFromOsd, cssToWorld, effectiveDpr, getImageSize, getViewSize } from "./camera.js"
import { getBounds } from "./bounds.js"
import { generateAnchors, getHoverAnchor, getHoverShape } from "./geometry.js"
import { handleMouseDown, handleMouseUp, handleMouseMove } from "./mouse-handler.js"
import { buildPointCloud } from "./point-cloud.js"
import { PointCloudRenderer } from "./point-renderer.js"
import { ShapeRenderer } from "./shape-renderer.js"
import { EditOverlay } from "./overlay.js"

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
}

const DEFAULTS = {
  viewer: null,
  onLoad: null,
  onAdd: null,
  onRemove: null,
  onUpdate: null,
  onSelect: null,
  onCancelSelect: null,
  /** optional read-only point-cloud callbacks */
  onPointHover: null,
  onPointClick: null,
  onRender: null,
  /** cap the overlay backing-store DPR (3x laptops stay fast) */
  maxPixelRatio: 2,
  /** CSS diameter of read-only cloud points (4 was validated for 1M) */
  pointCloudPointSize: 4,
  /** LOD selection threshold in CSS px (coarse cell <= T); 13 validated */
  pointCloudLodThreshold: 13,
  /** point-cloud density radius on/off; count -> 4..8 CSS px */
  pointCloudDensity: true,
  pointCloudDensityK: 0.2,
  pointCloudDensityMax: 2,
  /** CSS hit radius for read-only cloud hover/click */
  pointCloudHitRadius: 10,
  /** false = render every point when zoomed in; true = LOD across zooms */
  pointCloudLod: true,
}

export class Doodle {
  tools = { ...TOOLS }
  conf = { ...DEFAULTS }

  // ----- public v1-compatible state -------------------------------------
  viewer = null
  shapes = []
  bounds = null
  anchors = []
  tempShape = null
  hoverShape = null
  hoverAnchor = null
  hoverCloudPoint = null
  mode = TOOLS.move
  readonly = false
  scale = 1
  translate = { x: 0, y: 0 }
  strokeWidth = 2
  defaultColor = "#FF0000"
  brushColor = "#FF0000"
  hitRadius = 5
  anchorRadius = 5
  pointRadius = 6
  mouse = { x: 0, y: 0, dx: 0, dy: 0, isPressed: false }

  // ----- internals ------------------------------------------------------
  _shapeById = new Map()
  _nextShapeId = 1
  _hiddenId = null
  _cloudHoverKey = -2
  _cloudPress = null
  _renderQueued = 0
  _destroyed = false
  _rendering = false
  _renderAgain = false
  _lastRender = null
  _renderErrors = 0

  constructor(conf) {
    this.conf = { ...this.conf, ...conf }
    this.viewer = this.conf.viewer
    if (!this.viewer) throw new Error("createDoodle: conf.viewer (OpenSeadragon viewer) is required")
    this.tools = { ...TOOLS }
    this.bounds = new RBush()
    this._shapeById = new Map()

    this._createCanvases()
    this._createRenderers()
    this._bindViewer()
    this._createMouseTracker()
    this.listenKeyboard()
    this._resize(true)
    this._applyView()
    this.renderNow("init")
    queueMicrotask(() => {
      if (!this._destroyed) this.conf.onLoad?.()
    })
  }

  // ======================================================================
  // setup
  // ======================================================================
  _createCanvases() {
    const host = this.viewer.canvas
    const make = (name, z) => {
      const c = document.createElement("canvas")
      c.dataset.doodleLayer = name
      c.setAttribute("aria-hidden", "true")
      Object.assign(c.style, {
        position: "absolute",
        left: "0",
        top: "0",
        pointerEvents: "none",
        zIndex: String(z),
        display: "block",
      })
      c.width = 1
      c.height = 1
      host.appendChild(c)
      return c
    }
    // The read-only cloud sits below the editable annotation layer so that a
    // handful of editable shapes/points stay visible above 1M background points.
    this._pointCanvas = make("point-cloud", 1)
    this._shapeCanvas = make("shapes", 2)
    this._overlayCanvas = make("overlay", 3)
  }

  _createRenderers() {
    this.shapeRenderer = new ShapeRenderer(this._shapeCanvas, {
      strokeWidth: this.strokeWidth,
      pointRadius: this.pointRadius,
    })
    this.pointRenderer = new PointCloudRenderer(this._pointCanvas, {
      pointSize: this.conf.pointCloudPointSize,
      density: this.conf.pointCloudDensity,
      densityK: this.conf.pointCloudDensityK,
      densityMax: this.conf.pointCloudDensityMax,
      lodThresholdPx: this.conf.pointCloudLodThreshold,
      lod: this.conf.pointCloudLod,
    })
    this.overlay = new EditOverlay(this._overlayCanvas, {
      strokeWidth: this.strokeWidth,
      pointRadius: this.pointRadius,
      anchorRadius: this.anchorRadius,
    })
  }

  _bindViewer() {
    this._onViewport = () => {
      if (this._destroyed) return
      this._syncSize()
      this._applyView()
      // Render synchronously with OSD's update-viewport (same as the point POC)
      // so the overlay moves in the same frame as the tiles. Rendering is cheap
      // (<1ms for 1M LOD; a few ms at most for editable shapes).
      this.renderNow("viewport")
    }
    this._onViewerResize = () => {
      if (this._destroyed) return
      if (this._renderQueued) cancelAnimationFrame(this._renderQueued)
      this._renderQueued = requestAnimationFrame(() => {
        this._renderQueued = 0
        if (this._destroyed) return
        this._resize(true)
        this.renderNow("resize")
      })
    }
    this.viewer.addHandler("update-viewport", this._onViewport)
    this.viewer.addHandler("resize", this._onViewerResize)
    this._onWindowResize = () => this._onViewerResize()
    window.addEventListener("resize", this._onWindowResize)
    if (typeof ResizeObserver !== "undefined") {
      this._resizeObserver = new ResizeObserver(() => {
        if (this._destroyed) return
        if (!this._renderQueued) this._onViewerResize()
      })
      try {
        this._resizeObserver.observe(this.viewer.canvas)
      } catch {
        /* ignore */
      }
    }
  }

  _syncSize() {
    const { cssW, cssH } = getViewSize(this.viewer)
    const dpr = effectiveDpr(this.conf.maxPixelRatio)
    if (cssW !== this.cssW || cssH !== this.cssH || dpr !== this.dpr) this._resize(false)
  }

  _resize(force = false) {
    const { cssW, cssH } = getViewSize(this.viewer)
    const dpr = effectiveDpr(this.conf.maxPixelRatio)
    if (!cssW || !cssH) return
    const changed = force || cssW !== this.cssW || cssH !== this.cssH || dpr !== this.dpr
    this.cssW = cssW
    this.cssH = cssH
    this.dpr = dpr
    const w = Math.max(1, Math.round(cssW * dpr))
    const h = Math.max(1, Math.round(cssH * dpr))
    for (const c of [this._pointCanvas, this._shapeCanvas, this._overlayCanvas]) {
      if (!c) continue
      c.style.width = `${cssW}px`
      c.style.height = `${cssH}px`
      if (c.width !== w || c.height !== h) {
        c.width = w
        c.height = h
      }
    }
    this.shapeRenderer?.resize(cssW, cssH, dpr)
    this.pointRenderer?.resize(cssW, cssH, dpr)
    this.overlay?.resize(cssW, cssH, dpr)
    if (changed) {
      this._applyView()
      this._syncHidden(true)
    }
  }

  _applyView() {
    if (!this.viewer) return null
    if (!this.cssW || !this.cssH) this._resize(false)
    const cam = cameraFromOsd(this.viewer, this.cssW || 1280, this.cssH || 800)
    this.camera = cam
    this.scale = cam.scale
    this.translate = { x: cam.tx, y: cam.ty }
    this.shapeRenderer?.setCamera(cam)
    this.pointRenderer?.setCamera(cam)
    return cam
  }

  // ======================================================================
  // rendering
  // ======================================================================
  requestRender() {
    if (this._destroyed) return
    if (this._renderQueued) return
    this._renderQueued = requestAnimationFrame(() => {
      this._renderQueued = 0
      if (this._destroyed) return
      this._applyView()
      this.renderNow("state")
    })
  }

  renderNow(reason = "manual") {
    if (this._destroyed || this._rendering) {
      if (this._rendering) this._renderAgain = true
      return
    }
    this._rendering = true
    try {
      this._syncHidden()
      const t0 = performance.now()
      const shapeStats = this.shapeRenderer.render()
      const pointStats = this.pointRenderer.render()
      if (this.overlay) {
        this.overlay.render({
          camera: this.camera,
          tempShape: this.tempShape,
          hoverShape: this.hoverShape,
          anchors: this.anchors,
          hoverAnchor: this.hoverAnchor,
          strokeWidth: this.strokeWidth,
          pointRadius: this.pointRadius,
          anchorRadius: this.anchorRadius,
          defaultColor: this.defaultColor,
          brushColor: this.brushColor,
          cloudHover: this.hoverCloudPoint,
          cssW: this.cssW,
          cssH: this.cssH,
        })
      }
      const dt = performance.now() - t0
      this._lastRender = {
        reason,
        at: performance.now(),
        cpuMs: dt,
        shapes: shapeStats,
        points: pointStats,
        dpr: this.dpr,
        cssW: this.cssW,
        cssH: this.cssH,
        scale: this.scale,
        camera: this.camera,
      }
      this.conf.onRender?.(this._lastRender)
    } catch (err) {
      this._renderErrors++
      if (this._renderErrors <= 3) console.error("[Doodle2] render error", err)
    } finally {
      this._rendering = false
      if (this._renderAgain) {
        this._renderAgain = false
        this.requestRender()
      }
    }
  }

  /** Hidden the committed copy of the currently edited shape; overlay draws temp. */
  _syncHidden(force = false) {
    const id = this.tempShape && this.tempShape.id != null ? this.tempShape.id : null
    if (!force && id === this._hiddenId) return
    if (this._hiddenId != null) this.shapeRenderer?.setHidden(this._hiddenId, false)
    this._hiddenId = id
    if (id != null) this.shapeRenderer?.setHidden(id, true)
  }

  _applyHiddenTo(id) {
    // After add/update of the edited shape, re-apply hidden state to the new
    // GPU record (the renderer may reset its flags on update).
    if (this._hiddenId != null && (id == null || id === this._hiddenId)) {
      this.shapeRenderer?.setHidden(this._hiddenId, true)
    }
  }

  // ======================================================================
  // editable shapes (small set) — v1-compatible API
  // ======================================================================
  _newId() {
    let id = this._nextShapeId++
    while (this._shapeById.has(id)) id = this._nextShapeId++
    return id
  }

  _noteId(id) {
    if (typeof id === "number" && Number.isFinite(id) && id >= this._nextShapeId) {
      this._nextShapeId = Math.floor(id) + 1
    }
  }

  _prepareShape(raw) {
    const shape = _.cloneDeep(raw)
    if (shape.id == null) shape.id = this._newId()
    this._noteId(shape.id)
    if (!shape.color) shape.color = this.defaultColor
    return shape
  }

  addShapes(shapes) {
    if (!Array.isArray(shapes) || !shapes.length) return
    const prepared = []
    for (const raw of shapes) {
      if (!raw) continue
      const shape = this._prepareShape(raw)
      if (this._shapeById.has(shape.id)) {
        // Add semantics stay predictable: duplicate ids are not allowed.
        shape.id = this._newId()
      }
      prepared.push(shape)
    }
    for (const shape of prepared) {
      this.shapes.push(shape)
      this._shapeById.set(shape.id, shape)
      this.bounds.insert(getBounds(shape, this))
    }
    this.shapeRenderer.addShapes(prepared)
    for (const shape of prepared) this._applyHiddenTo(shape.id)
    this.requestRender()
  }

  addShape(shape) {
    this.addShapes([shape])
  }

  removeShapes(shapes) {
    if (!Array.isArray(shapes) || !shapes.length) return
    const ids = new Set()
    for (const s of shapes) {
      if (s == null) continue
      ids.add(typeof s === "object" ? s.id : s)
    }
    if (!ids.size) return
    const removed = []
    for (const id of ids) {
      const old = this._shapeById.get(id)
      if (!old) continue
      removed.push(old)
      this._shapeById.delete(id)
      this.bounds.remove(getBounds(old, this), (a, b) => a.id === b.id)
    }
    if (!removed.length) return
    this.shapes = this.shapes.filter((s) => !ids.has(s.id))
    this.shapeRenderer.removeShapes(removed.map((s) => s.id))
    if (this.tempShape && ids.has(this.tempShape.id)) this.tempShape = null
    if (this.hoverShape && ids.has(this.hoverShape.id)) this.hoverShape = null
    if (this._hiddenId != null && ids.has(this._hiddenId)) this._hiddenId = null
    generateAnchors(this)
    this._syncHidden(true)
    this.requestRender()
  }

  removeShape(shape) {
    this.removeShapes([shape])
  }

  updateShapes(shapes) {
    if (!Array.isArray(shapes) || !shapes.length) return
    for (const raw of shapes) {
      if (!raw) continue
      const shape = _.cloneDeep(raw)
      if (shape.id == null) {
        shape.id = this._newId()
        this.addShapes([shape])
        continue
      }
      this._noteId(shape.id)
      if (!shape.color) shape.color = this.defaultColor
      const idx = this.shapes.findIndex((s) => s.id === shape.id)
      if (idx < 0) {
        this.addShapes([shape])
        continue
      }
      const old = this.shapes[idx]
      this.shapes[idx] = shape
      this._shapeById.set(shape.id, shape)
      this.bounds.remove(getBounds(old, this), (a, b) => a.id === b.id)
      this.bounds.insert(getBounds(shape, this))
      this.shapeRenderer.updateShape(shape)
      this._applyHiddenTo(shape.id)
      if (this.tempShape && this.tempShape.id === shape.id) generateAnchors(this)
    }
    this.requestRender()
  }

  updateShape(shape) {
    this.updateShapes([shape])
  }

  getShapes() {
    return _.cloneDeep(this.shapes)
  }

  getShapeById(id) {
    const s = this._shapeById.get(id)
    return s ? _.cloneDeep(s) : null
  }

  selectShape(shape) {
    if (!shape) return
    this.tempShape = _.cloneDeep(shape)
    generateAnchors(this)
    this._syncHidden(true)
    this.requestRender()
  }

  cancelSelectShape() {
    const originalShape = this.tempShape
      ? this.shapes.find((item) => item.id === this.tempShape.id)
      : null
    if (originalShape) this.correctionTempShapeBounds(originalShape)
    this.tempShape = null
    this.anchors = []
    this._syncHidden(true)
    this.requestRender()
  }

  clear() {
    // v1-compatible: clears editable shapes only. The read-only cloud is a
    // separate bulk data set; use clearPointCloud() or clearAll() for both.
    this.tempShape = null
    this.hoverShape = null
    this.hoverAnchor = null
    this.anchors = []
    this.shapes = []
    this._shapeById.clear()
    this.bounds.clear()
    this._hiddenId = null
    this.shapeRenderer?.clear()
    this._updateCloudHover(true)
    this.requestRender()
  }

  clearAll() {
    this.clear()
    this.clearPointCloud()
  }

  clearShapes() {
    this.tempShape = null
    this.hoverShape = null
    this.hoverAnchor = null
    this.anchors = []
    this.shapes = []
    this._shapeById.clear()
    this.bounds.clear()
    this._hiddenId = null
    this.shapeRenderer?.clear()
    this.requestRender()
  }

  // ======================================================================
  // read-only point cloud (bulk API)
  // ======================================================================
  setPointCloud(input, options = {}) {
    if (input == null) return this.clearPointCloud()
    const { width, height } = getImageSize(this.viewer)
    const t0 = performance.now()
    const dataset = buildPointCloud(input, {
      width,
      height,
      ...(this.conf.pointCloudBuildOptions || {}),
      ...options,
    })
    const buildMs = performance.now() - t0
    const upload = this.pointRenderer.setDataset(dataset)
    this.pointCloudDataset = dataset
    this._pointCloudInfo = {
      count: dataset?.n ?? dataset?.count ?? 0,
      buildMs,
      uploadMs: typeof upload === "number" ? upload : upload?.uploadMs ?? null,
      bounds: dataset?.bounds ?? null,
      pointSize: this.conf.pointCloudPointSize,
    }
    this._cloudHoverKey = -2
    this.hoverCloudPoint = null
    this.requestRender()
    return this._pointCloudInfo
  }

  /** Alias with a more explicit name. */
  loadPointCloud(input, options = {}) {
    return this.setPointCloud(input, options)
  }

  clearPointCloud() {
    this.pointRenderer?.clear()
    this.pointCloudDataset = null
    this._pointCloudInfo = null
    this.hoverCloudPoint = null
    this._cloudHoverKey = -2
    this.requestRender()
  }

  getPointCloudInfo() {
    return {
      ...(this._pointCloudInfo || null),
      state: this.pointRenderer?.getState?.() ?? null,
    }
  }

  setPointCloudMode(mode) {
    this.pointRenderer?.setMode?.(mode)
    this.requestRender()
  }

  setPointCloudPointSize(px) {
    this.conf.pointCloudPointSize = px
    this.pointRenderer?.setPointSize?.(px)
    this.requestRender()
  }

  setPointCloudDensity(enabled) {
    this.conf.pointCloudDensity = !!enabled
    this.pointRenderer?.setDensity?.(!!enabled)
    this.requestRender()
  }

  setPointCloudLodThreshold(px) {
    this.conf.pointCloudLodThreshold = px
    this.pointRenderer?.setLodThreshold?.(px)
    this.requestRender()
  }

  /** CSS-pixel hit test against the read-only cloud. Returns point info or null. */
  pickPointCloud(cssX, cssY, hitRadiusCss = this.conf.pointCloudHitRadius) {
    if (!this.pointCloudDataset || !this.pointRenderer) return null
    const hit = this.pointRenderer.pick?.(cssX, cssY, hitRadiusCss)
    return hit || null
  }

  _updateCloudHover(force = false) {
    let hit = null
    if (
      this.pointCloudDataset &&
      this.mode === this.tools.move &&
      !this.mouse.isPressed &&
      !this.hoverShape &&
      !this.tempShape
    ) {
      hit = this.pickPointCloud(this.mouse.x, this.mouse.y, this.conf.pointCloudHitRadius)
    }
    const key = hit ? hit.index : -1
    if (!force && key === this._cloudHoverKey) return
    this._cloudHoverKey = key
    this.hoverCloudPoint = hit
    this.conf.onPointHover?.(hit || null)
  }

  // ======================================================================
  // mouse / keyboard
  // ======================================================================
  _eventCss(e) {
    if (e && e.position && Number.isFinite(e.position.x)) return { x: e.position.x, y: e.position.y }
    return { x: e?.offsetX ?? 0, y: e?.offsetY ?? 0 }
  }

  moveHandler = (e) => {
    if (this._destroyed) return
    const cam = this._applyView()
    const { x, y } = this._eventCss(e)
    const w = cssToWorld(cam, x, y)
    this.mouse.x = x
    this.mouse.y = y
    this.mouse.dx = w.x
    this.mouse.dy = w.y
    handleMouseMove(this)
    this.hoverShape = getHoverShape(this) || null
    this.hoverAnchor = getHoverAnchor(this) || null
    generateAnchors(this)
    this._updateCloudHover()
    this._syncHidden()
    this.updateCursor()
    this.requestRender()
  }

  pressHandler = () => {
    if (this._destroyed) return
    this._applyView()
    this.mouse.isPressed = true
    this._cloudPress = null
    if (this.mode === this.tools.move && !this.hoverShape) {
      const hit = this.pickPointCloud(this.mouse.x, this.mouse.y, this.conf.pointCloudHitRadius)
      if (hit) {
        this._cloudPress = {
          index: hit.index,
          x: this.mouse.x,
          y: this.mouse.y,
          world: hit,
        }
      }
    }
    handleMouseDown(this)
    generateAnchors(this)
    this._syncHidden()
    this.updateCursor()
    this.requestRender()
  }

  releaseHandler = () => {
    if (this._destroyed) return
    this._applyView()
    this.mouse.isPressed = false
    const press = this._cloudPress
    this._cloudPress = null
    handleMouseUp(this)
    this.hoverShape = getHoverShape(this) || null
    this.hoverAnchor = getHoverAnchor(this) || null
    generateAnchors(this)
    this._updateCloudHover(true)
    this._syncHidden()
    this.updateCursor()
    if (press && this.hoverCloudPoint) {
      const moved = Math.hypot(this.mouse.x - press.x, this.mouse.y - press.y)
      if (moved <= 5 && this.hoverCloudPoint.index === press.index) {
        this.conf.onPointClick?.(this.hoverCloudPoint)
      }
    }
    this.requestRender()
  }

  onMouseLeave = () => {
    if (this._destroyed) return
    if (this.mouse.isPressed) return
    this.hoverShape = null
    this.hoverAnchor = null
    this._updateCloudHover(true)
    this.updateCursor()
    this.requestRender()
  }

  _createMouseTracker() {
    this.viewer.canvas.addEventListener("mousemove", this.moveHandler)
    this.viewer.canvas.addEventListener("mouseleave", this.onMouseLeave)
    this.viewer.addHandler("canvas-drag", this.moveHandler)
    this.viewer.addHandler("canvas-press", this.pressHandler)
    this.viewer.addHandler("canvas-release", this.releaseHandler)
  }

  _removeMouseTracker() {
    try {
      this.viewer.canvas.removeEventListener("mousemove", this.moveHandler)
      this.viewer.canvas.removeEventListener("mouseleave", this.onMouseLeave)
      this.viewer.removeHandler("canvas-drag", this.moveHandler)
      this.viewer.removeHandler("canvas-press", this.pressHandler)
      this.viewer.removeHandler("canvas-release", this.releaseHandler)
    } catch {
      /* ignore */
    }
  }

  listenKeyboard() {
    this._keyHandler = (e) => {
      const tag = e?.target?.tagName
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e?.target?.isContentEditable) return
      if (e.key === "Delete" || e.code === "Delete") {
        if (this.tempShape && this.tempShape.id != null) {
          this.conf.onRemove?.(_.cloneDeep(this.tempShape))
        }
      }
    }
    window.addEventListener("keydown", this._keyHandler)
  }

  // ======================================================================
  // misc v1-compatible methods
  // ======================================================================
  setMode(mode) {
    this.mode = mode
    this.setPan(mode === this.tools.move)
    this.cancelSelectShape()
    this.hoverShape = null
    this.hoverAnchor = null
    this._updateCloudHover(true)
    this.updateCursor()
    this.requestRender()
  }

  setPan(pan) {
    this.viewer.panHorizontal = pan
    this.viewer.panVertical = pan
  }

  setDefaultColor(color) {
    this.defaultColor = color
  }

  setBrushColor(color) {
    this.brushColor = color
  }

  setReadOnly(readonly) {
    this.readonly = readonly
    if (this.readonly) this.cancelSelectShape()
    this.hoverShape = null
    this.hoverAnchor = null
    this.updateCursor()
    this.requestRender()
  }

  setStrokeWidth(px) {
    this.strokeWidth = px
    this.shapeRenderer?.setStrokeWidth?.(px)
    this.requestRender()
  }

  setPointRadius(px) {
    this.pointRadius = px
    this.shapeRenderer?.setPointRadius?.(px)
    this.requestRender()
  }

  getScale() {
    if (this.camera?.scale) return this.camera.scale
    const viewer = this.viewer
    const containerWidth = viewer.viewport.getContainerSize().x
    const zoom = viewer.viewport.getZoom(true)
    return (zoom * containerWidth) / viewer.world.getContentFactor()
  }

  getHomeScale() {
    const viewer = this.viewer
    const cw = viewer.viewport.getContainerSize().x
    return (viewer.viewport.getHomeZoom() * cw) / viewer.world.getContentFactor()
  }

  correctionTempShapeBounds = (shape) => {
    if (!shape) return
    this.bounds.remove(getBounds(shape, this), (a, b) => a.id === b.id)
    this.bounds.insert(getBounds(shape, this))
  }

  // Kept for mouse-handler compatibility. In 2.0 points are rendered from the
  // committed shape layer; there is no separate point mesh rebuild anymore.
  generatePoints() {}

  getShapeCenter(shape) {
    const { maxX, minX, maxY, minY } = getBounds(shape, this)
    return { x: (maxX + minX) / 2, y: (maxY + minY) / 2 }
  }

  moveToShape(shape = null, immediately = false) {
    if (!shape) return
    if (shape.id === this.tempShape?.id) shape = this.tempShape
    const viewport = this.viewer.viewport
    const center = this.getShapeCenter(shape)
    const osdPoint = viewport.imageToViewportCoordinates(center.x, center.y)
    viewport.panTo(osdPoint, immediately)
  }

  updateCursor() {
    let cursor = "default"
    if (this.mode !== this.tools.move) cursor = "crosshair"
    else if (this.hoverAnchor) cursor = "pointer"
    else if (this.hoverShape) {
      if (this.tempShape && this.hoverShape.id === this.tempShape.id) {
        cursor = this.mouse.isPressed ? "grabbing" : "grab"
      } else cursor = "pointer"
    } else if (this.hoverCloudPoint) cursor = "pointer"
    this.viewer.canvas.style.cursor = cursor
  }

  /** Combined runtime stats for demos / acceptance tests. */
  getStats() {
    return {
      shapeCount: this.shapes.length,
      pointCloudCount: this._pointCloudInfo?.count ?? 0,
      pointCloudInfo: this._pointCloudInfo,
      shape: this.shapeRenderer?.getStats?.() ?? null,
      point: this.pointRenderer?.getState?.() ?? null,
      lastRender: this._lastRender,
      dpr: this.dpr,
      css: { w: this.cssW, h: this.cssH },
      camera: this.camera
        ? {
            m00: this.camera.m00,
            m01: this.camera.m01,
            m10: this.camera.m10,
            m11: this.camera.m11,
            tx: this.camera.tx,
            ty: this.camera.ty,
            scale: this.camera.scale,
            rotation: this.camera.rotation,
            flipped: this.camera.flipped,
          }
        : null,
      mode: this.mode,
      tempShapeId: this.tempShape?.id ?? null,
      hoverShapeId: this.hoverShape?.id ?? null,
      hoverCloudIndex: this.hoverCloudPoint?.index ?? null,
      renderErrors: this._renderErrors,
    }
  }

  parseColor(color) {
    if (typeof color === "number") return color
    return parseInt(String(color).replace("#", "0x"), 16)
  }

  destroy() {
    if (this._destroyed) return
    this._destroyed = true
    if (this._renderQueued) cancelAnimationFrame(this._renderQueued)
    this._renderQueued = 0
    this._removeMouseTracker()
    window.removeEventListener("keydown", this._keyHandler)
    window.removeEventListener("resize", this._onWindowResize)
    try {
      this._resizeObserver?.disconnect()
    } catch {
      /* ignore */
    }
    try {
      this.viewer.removeHandler("update-viewport", this._onViewport)
      this.viewer.removeHandler("resize", this._onViewerResize)
    } catch {
      /* ignore */
    }
    try {
      this.overlay?.destroy?.()
      this.shapeRenderer?.destroy?.()
      this.pointRenderer?.destroy?.()
    } catch {
      /* ignore */
    }
    for (const c of [this._overlayCanvas, this._shapeCanvas, this._pointCanvas]) {
      try {
        c?.remove()
      } catch {
        /* ignore */
      }
    }
    try {
      this.viewer.canvas.style.cursor = ""
    } catch {
      /* ignore */
    }
    this.tempShape = null
    this.hoverShape = null
    this.hoverCloudPoint = null
  }
}
