// Doodle — editable annotations + read-only million-point cloud on OSD.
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

import { cameraFromOsd, cssToWorld, effectiveDpr, getImageSize, getViewSize } from "./camera.ts"
import { getBounds } from "./bounds.ts"
import { generateAnchors, getHoverAnchor, getHoverShape } from "./geometry.ts"
import { handleMouseDown, handleMouseUp, handleMouseMove } from "./mouse-handler.ts"
import {
  buildPointCloud,
  filterPointCloud,
  getPointCloudCategories,
  queryPointCloud as queryPointCloudData,
} from "./point-cloud.ts"
import { PointCloudRenderer } from "./point-renderer.ts"
import { PointCloudWorkerClient } from "./point-cloud-worker-client.ts"
import { ShapeRenderer } from "./shape-renderer.ts"
import { EditOverlay } from "./overlay.ts"
import type {
  DoodleOptions,
  DoodleShape,
  DoodleShapeId,
  DoodleTool,
  DoodleTools,
  DoodleStrokeStyle,
  DoodleStrokeStyleInput,
  DoodleStrokeJoin,
  DoodleStrokeCap,
  DoodleWorldRect,
  DoodlePoint2D,
  DoodlePointCloudInfo,
  DoodlePointCloudProgress,
  DoodleSetPointCloudOptions,
  DoodleSetPointCloudFilterOptions,
  DoodlePointCloudFilter,
  DoodlePointCloudCategory,
  DoodlePointCloudCategoryInput,
  DoodlePointCloudFilterInput,
  DoodlePointCloudQuery,
  DoodlePointCloudQueryResult,
  DoodlePointHit,
  DoodleStats,
  DoodleRenderStats,
  DoodlePointCloudInput,
  DoodlePointCloudMode,
} from "./types.ts"

const TOOLS: DoodleTools = {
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
  /** optional progress callback for async point-cloud build / filter */
  onPointCloudProgress: null,
  /** use a module Worker for point-cloud build/filter when available */
  pointCloudUseWorker: true,
  /** chunk size for streaming positions/colors into the worker (bytes) */
  pointCloudWorkerChunkBytes: 1024 * 1024,
  /** how many filtered datasets to keep for instant filter switching */
  pointCloudFilterCacheSize: 3,
  /** adaptive interaction quality for very large editable shape sets */
  adaptiveShapeDpr: true,
  /** weighted shape work (shapes + pathEdges/4) above which DPR is adapted */
  adaptiveShapeDprMinShapes: 20000,
  /** shape-layer pixel ratio while panning/zooming a very large scene */
  adaptiveShapeDprValue: 1,
  /** idle time (ms) before the shape layer is re-rendered at full DPR */
  shapeSettleMs: 180,
}

interface PointCloudFilterState {
  key: string
  categories: number[]
  count: number
}

interface PointCloudDatasetMeta {
  total?: number
  buildMs?: number | null
  worker?: boolean
}

interface CloudPressState {
  index: number
  x: number
  y: number
  world: DoodlePointHit
}

export class Doodle {
  tools: DoodleTools = { ...TOOLS }
  conf: DoodleOptions = { ...DEFAULTS }

  // ----- public v1-compatible state -------------------------------------
  viewer: any = null
  shapes: DoodleShape[] = []
  bounds: any = null
  anchors: DoodlePoint2D[] = []
  tempShape: DoodleShape | null = null
  hoverShape: DoodleShape | null = null
  hoverAnchor: DoodlePoint2D | null = null
  hoverCloudPoint: DoodlePointHit | null = null
  mode: DoodleTool = TOOLS.move
  readonly: boolean = false
  scale: number = 1
  translate: { x: number; y: number } = { x: 0, y: 0 }
  strokeWidth: number = 2
  strokeJoin: DoodleStrokeJoin = "miter"
  strokeCap: DoodleStrokeCap = "butt"
  miterLimit: number = 10
  defaultColor: string = "#FF0000"
  brushColor: string = "#FF0000"
  hitRadius: number = 5
  anchorRadius: number = 5
  pointRadius: number = 6
  mouse: { x: number; y: number; dx: number; dy: number; isPressed: boolean } = { x: 0, y: 0, dx: 0, dy: 0, isPressed: false }

  // ----- internals ------------------------------------------------------
  _shapeById: Map<DoodleShapeId, DoodleShape> = new Map()
  _tagShapes: DoodleShape[] = []
  _nextShapeId: number = 1
  _hiddenId: DoodleShapeId | null = null
  _cloudHoverKey: number = -2
  _cloudPress: CloudPressState | null = null
  _renderQueued: number = 0
  _destroyed: boolean = false
  _rendering: boolean = false
  _renderAgain: boolean = false
  _lastRender: DoodleRenderStats | null = null
  _renderErrors: number = 0
  shapeDpr: number = 1
  _shapeDprMode: "full" | "interaction" = "full"
  _shapeSettleTimer: ReturnType<typeof setTimeout> | 0 = 0
  _lastViewportCamKey: string = ""
  pointCloudBaseDataset: any = null
  pointCloudDataset: any = null
  pointCloudFilter: PointCloudFilterState | null = null
  lastPointCloudProgress: DoodlePointCloudProgress | null = null
  _pointWorker: PointCloudWorkerClient | null = null
  _pointWorkerBase: boolean = false
  _pointLoadToken: number = 0
  _pointFilterToken: number = 0
  _filterCache: Map<string, any> = new Map()

  // ----- lazily wired by the constructor / lifecycle methods ------------
  declare _pointCanvas: HTMLCanvasElement | null
  declare _shapeCanvas: HTMLCanvasElement | null
  declare _overlayCanvas: HTMLCanvasElement | null
  declare shapeRenderer: ShapeRenderer
  declare pointRenderer: PointCloudRenderer
  declare overlay: EditOverlay
  declare camera: ReturnType<typeof cameraFromOsd> | null
  declare cssW: number
  declare cssH: number
  declare dpr: number
  declare _onViewport: () => void
  declare _onViewerResize: () => void
  declare _onWindowResize: () => void
  declare _resizeObserver: ResizeObserver | null
  declare _keyHandler: ((e: any) => void) | null
  declare _pointCloudInfo: DoodlePointCloudInfo | null
  /** Drag scratch state owned by mouse-handler (lazy-initialised). */
  declare _editState: any

  constructor(conf: DoodleOptions) {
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
    this.shapeRenderer.setStrokeStyle?.({
      join: this.strokeJoin,
      cap: this.strokeCap,
      miterLimit: this.miterLimit,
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
      const cam = this._applyView()
      const camKey = cam
        ? `${cam.m00.toFixed(6)},${cam.m01.toFixed(6)},${cam.m10.toFixed(6)},${cam.m11.toFixed(6)},${cam.tx.toFixed(3)},${cam.ty.toFixed(3)}`
        : ""
      const camChanged = camKey !== this._lastViewportCamKey
      this._lastViewportCamKey = camKey
      // Interaction-time adaptive quality: huge editable scenes (e.g. 100k
      // shapes @ DPR2) temporarily render the shape layer at a lower pixel
      // ratio while the viewport is moving; after a short idle period the shape
      // layer is re-rendered at the full DPR for crispness.
      if (this._adaptiveShapeEnabled()) {
        // Only (re)enter interaction mode when the camera actually changed.
        // OSD can fire extra update-viewport events (tile decode etc.) with the
        // same camera; those must not restart the settle timer or flip a settled
        // full-DPR2 frame back to DPR1.
        if (camChanged || this._shapeDprMode === "interaction") {
          const want = this._interactionShapeDpr()
          if (this._shapeDprMode !== "interaction" || this.shapeDpr !== want) {
            this._shapeDprMode = "interaction"
            this._setShapeDpr(want)
          }
          if (camChanged || !this._shapeSettleTimer) this._scheduleShapeSettle()
        }
      } else if (this._shapeDprMode === "interaction") {
        this._restoreShapeDpr()
      }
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
        if (this._adaptiveShapeEnabled() && this._shapeDprMode === "interaction") this._scheduleShapeSettle()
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

  _syncSize(): void {
    const { cssW, cssH } = getViewSize(this.viewer)
    const dpr = effectiveDpr(this.conf.maxPixelRatio)
    if (cssW !== this.cssW || cssH !== this.cssH || dpr !== this.dpr) this._resize(false)
  }

  _resize(force = false): void {
    const { cssW, cssH } = getViewSize(this.viewer)
    const dpr = effectiveDpr(this.conf.maxPixelRatio)
    if (!cssW || !cssH) return
    const changed = force || cssW !== this.cssW || cssH !== this.cssH || dpr !== this.dpr
    this.cssW = cssW
    this.cssH = cssH
    this.dpr = dpr
    const w = Math.max(1, Math.round(cssW * dpr))
    const h = Math.max(1, Math.round(cssH * dpr))
    for (const c of [this._pointCanvas, this._overlayCanvas]) {
      if (!c) continue
      c.style.width = `${cssW}px`
      c.style.height = `${cssH}px`
      if (c.width !== w || c.height !== h) {
        c.width = w
        c.height = h
      }
    }
    let nextShapeDpr = dpr
    if (this._shapeDprMode === "interaction" && this._adaptiveShapeEnabled()) {
      nextShapeDpr = this._interactionShapeDpr()
    } else {
      this._shapeDprMode = "full"
    }
    if (this._shapeCanvas) {
      this._shapeCanvas.style.width = `${cssW}px`
      this._shapeCanvas.style.height = `${cssH}px`
    }
    this._setShapeDpr(nextShapeDpr)
    this.pointRenderer?.resize(cssW, cssH, dpr)
    this.overlay?.resize(cssW, cssH, dpr)
    if (changed) {
      this._applyView()
      this._syncHidden(true)
    }
  }

  // ----- adaptive interaction quality ----------------------------------
  _adaptiveShapeEnabled() {
    if (this.conf.adaptiveShapeDpr === false) return false
    if (!(this.dpr > 1)) return false
    const pathEdges = this._lastRender?.shapes?.pathInstancesTotal || 0
    const work = this.shapes.length + pathEdges / 4
    const min = Number(this.conf.adaptiveShapeDprMinShapes)
    return work >= (Number.isFinite(min) && min > 0 ? min : 20000)
  }

  _interactionShapeDpr() {
    const v = Number(this.conf.adaptiveShapeDprValue)
    return Math.max(1, Math.min(this.dpr || 1, Number.isFinite(v) && v > 0 ? v : 1))
  }

  /** Resize only the editable shape canvas/backing store (point/overlay stay full DPR). */
  _setShapeDpr(value: number): boolean {
    const next = Math.max(1, Math.min(this.dpr || 1, Number(value) || 1))
    const cw = this.cssW || 1
    const ch = this.cssH || 1
    const w = Math.max(1, Math.round(cw * next))
    const h = Math.max(1, Math.round(ch * next))
    const c = this._shapeCanvas
    const changed = this.shapeDpr !== next || (c && (c.width !== w || c.height !== h))
    this.shapeDpr = next
    if (c) {
      c.style.width = `${cw}px`
      c.style.height = `${ch}px`
      if (c.width !== w) c.width = w
      if (c.height !== h) c.height = h
    }
    this.shapeRenderer?.resize(cw, ch, next)
    return changed
  }

  _restoreShapeDpr(): boolean {
    if (this._shapeSettleTimer) {
      clearTimeout(this._shapeSettleTimer)
      this._shapeSettleTimer = 0
    }
    this._pointLoadToken++
    this._pointFilterToken++
    this._filterCache.clear()
    try {
      this._pointWorker?.dispose?.()
    } catch {
      /* ignore */
    }
    this._pointWorker = null
    const was = this._shapeDprMode
    this._shapeDprMode = "full"
    const changed = this._setShapeDpr(this.dpr)
    return changed || was !== "full"
  }

  _scheduleShapeSettle(): void {
    if (this._shapeSettleTimer) clearTimeout(this._shapeSettleTimer)
    const ms = Math.max(30, Number(this.conf.shapeSettleMs) || 180)
    this._shapeSettleTimer = setTimeout(() => {
      this._shapeSettleTimer = 0
      if (this._destroyed || this._shapeDprMode !== "interaction") return
      this._shapeDprMode = "full"
      this._setShapeDpr(this.dpr)
      this._applyView()
      this.renderNow("shape-settle")
    }, ms)
  }

  _refreshAdaptiveForDataChange(): void {
    if (this._adaptiveShapeEnabled()) {
      if (this._shapeDprMode !== "interaction") {
        this._shapeDprMode = "interaction"
        this._setShapeDpr(this._interactionShapeDpr())
      }
      this._scheduleShapeSettle()
    } else if (this._shapeDprMode === "interaction") {
      this._restoreShapeDpr()
    }
  }

  /** Enable/disable adaptive interaction DPR for very large editable scenes. */
  setAdaptiveShapeDpr(enabled: boolean): void {
    this.conf.adaptiveShapeDpr = !!enabled
    this._refreshAdaptiveForDataChange()
    this.requestRender()
  }

  _applyView(): ReturnType<typeof cameraFromOsd> | null {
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

  renderNow(reason = "manual"): void {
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
          strokeJoin: this.strokeJoin,
          strokeCap: this.strokeCap,
          miterLimit: this.miterLimit,
          defaultColor: this.defaultColor,
          brushColor: this.brushColor,
          cloudHover: this.hoverCloudPoint,
          tagShapes: this._tagShapes,
          hiddenShapeId: this._hiddenId,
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
        shapeDpr: this.shapeDpr,
        adaptiveShapeDpr: this._shapeDprMode === "interaction",
        cssW: this.cssW,
        cssH: this.cssH,
        scale: this.scale,
        camera: this.camera,
      }
      this.conf.onRender?.(this._lastRender)
    } catch (err) {
      this._renderErrors++
      if (this._renderErrors <= 3) console.error("[Doodle] render error", err)
    } finally {
      this._rendering = false
      if (this._renderAgain) {
        this._renderAgain = false
        this.requestRender()
      }
    }
  }

  /** Hidden the committed copy of the currently edited shape; overlay draws temp. */
  _syncHidden(force = false): void {
    const id = this.tempShape && this.tempShape.id != null ? this.tempShape.id : null
    if (!force && id === this._hiddenId) return
    if (this._hiddenId != null) this.shapeRenderer?.setHidden(this._hiddenId, false)
    this._hiddenId = id
    if (id != null) this.shapeRenderer?.setHidden(id, true)
  }

  _applyHiddenTo(id: DoodleShapeId | null): void {
    // After add/update of the edited shape, re-apply hidden state to the new
    // GPU record (the renderer may reset its flags on update).
    if (this._hiddenId != null && (id == null || id === this._hiddenId)) {
      this.shapeRenderer?.setHidden(this._hiddenId, true)
    }
  }

  // ======================================================================
  // editable shapes (small set) — v1-compatible API
  // ======================================================================
  _newId(): number {
    let id = this._nextShapeId++
    while (this._shapeById.has(id)) id = this._nextShapeId++
    return id
  }

  _noteId(id: any): void {
    if (typeof id === "number" && Number.isFinite(id) && id >= this._nextShapeId) {
      this._nextShapeId = Math.floor(id) + 1
    }
  }

  _prepareShape(raw: DoodleShape): DoodleShape {
    const shape = _.cloneDeep(raw)
    if (shape.id == null) shape.id = this._newId()
    this._noteId(shape.id)
    if (!shape.color) shape.color = this.defaultColor
    return shape
  }

  addShapes(shapes: DoodleShape[]): void {
    if (!Array.isArray(shapes) || !shapes.length) return
    const prepared: DoodleShape[] = []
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
      if (shape.tag != null && String(shape.tag).trim() !== "") this._tagShapes.push(shape)
    }
    this.shapeRenderer.addShapes(prepared)
    for (const shape of prepared) this._applyHiddenTo(shape.id)
    this._refreshAdaptiveForDataChange()
    this.requestRender()
  }

  addShape(shape: DoodleShape): void {
    this.addShapes([shape])
  }

  removeShapes(shapes: Array<DoodleShape | DoodleShapeId>): void {
    if (!Array.isArray(shapes) || !shapes.length) return
    const ids = new Set<DoodleShapeId>()
    for (const s of shapes) {
      if (s == null) continue
      ids.add(typeof s === "object" ? s.id : s)
    }
    if (!ids.size) return
    const removed: DoodleShape[] = []
    for (const id of ids) {
      const old = this._shapeById.get(id)
      if (!old) continue
      removed.push(old)
      this._shapeById.delete(id)
      this.bounds.remove(getBounds(old, this), (a, b) => a.id === b.id)
    }
    if (!removed.length) return
    this.shapes = this.shapes.filter((s) => !ids.has(s.id))
    this._tagShapes = this._tagShapes.filter((s) => !ids.has(s.id))
    this.shapeRenderer.removeShapes(removed.map((s) => s.id))
    if (this.tempShape && ids.has(this.tempShape.id)) this.tempShape = null
    if (this.hoverShape && ids.has(this.hoverShape.id)) this.hoverShape = null
    if (this._hiddenId != null && ids.has(this._hiddenId)) this._hiddenId = null
    generateAnchors(this)
    this._syncHidden(true)
    this._refreshAdaptiveForDataChange()
    this.requestRender()
  }

  removeShape(shape: DoodleShape | DoodleShapeId): void {
    this.removeShapes([shape])
  }

  updateShapes(shapes: DoodleShape[]): void {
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
      this._tagShapes = this._tagShapes.filter((s) => s.id !== shape.id)
      if (shape.tag != null && String(shape.tag).trim() !== "") this._tagShapes.push(shape)
      this.bounds.remove(getBounds(old, this), (a, b) => a.id === b.id)
      this.bounds.insert(getBounds(shape, this))
      this.shapeRenderer.updateShape(shape)
      this._applyHiddenTo(shape.id)
      if (this.tempShape && this.tempShape.id === shape.id) generateAnchors(this)
    }
    this.requestRender()
  }

  updateShape(shape: DoodleShape): void {
    this.updateShapes([shape])
  }

  getShapes(): DoodleShape[] {
    return _.cloneDeep(this.shapes)
  }

  getShapeById(id: DoodleShapeId): DoodleShape | null {
    const s = this._shapeById.get(id)
    return s ? _.cloneDeep(s) : null
  }

  selectShape(shape?: DoodleShape | null): void {
    if (!shape) return
    this.tempShape = _.cloneDeep(shape)
    generateAnchors(this)
    this._syncHidden(true)
    this.requestRender()
  }

  cancelSelectShape(): void {
    const originalShape = this.tempShape
      ? this.shapes.find((item) => item.id === this.tempShape.id)
      : null
    if (originalShape) this.correctionTempShapeBounds(originalShape)
    this.tempShape = null
    this.anchors = []
    this._syncHidden(true)
    this.requestRender()
  }

  clear(): void {
    // v1-compatible: clears editable shapes only. The read-only cloud is a
    // separate bulk data set; use clearPointCloud() or clearAll() for both.
    this.tempShape = null
    this.hoverShape = null
    this.hoverAnchor = null
    this.anchors = []
    this.shapes = []
    this._tagShapes = []
    this._shapeById.clear()
    this.bounds.clear()
    this._hiddenId = null
    this.shapeRenderer?.clear()
    this._updateCloudHover(true)
    this._refreshAdaptiveForDataChange()
    this.requestRender()
  }

  clearAll(): void {
    this.clear()
    this.clearPointCloud()
  }

  clearShapes(): void {
    this.tempShape = null
    this.hoverShape = null
    this.hoverAnchor = null
    this.anchors = []
    this.shapes = []
    this._tagShapes = []
    this._shapeById.clear()
    this.bounds.clear()
    this._hiddenId = null
    this.shapeRenderer?.clear()
    this._refreshAdaptiveForDataChange()
    this.requestRender()
  }

  // ======================================================================
  // read-only point cloud (bulk API)
  // ======================================================================
  _pointBuildOpts(options: DoodleSetPointCloudOptions = {}): Record<string, any> {
    const { onProgress, signal, buildOptions, worker, workerFactory, ...rest } = options || {}
    const { width, height } = getImageSize(this.viewer)
    return {
      width,
      height,
      ...(this.conf.pointCloudBuildOptions || {}),
      ...(buildOptions || {}),
      ...rest,
    }
  }

  _pointProgressReporter(kind: "build" | "filter", token: number, userCb?: ((event: DoodlePointCloudProgress) => void) | null) {
    return (ev: any) => {
      if (!ev) return
      if (kind === "build" && token !== this._pointLoadToken) return
      if (kind === "filter" && token !== this._pointFilterToken) return
      const e: DoodlePointCloudProgress = { kind, ...ev }
      this.lastPointCloudProgress = e
      try {
        userCb?.(e)
      } catch (err) {
        console.warn("[Doodle] onProgress callback threw", err)
      }
      try {
        this.conf.onPointCloudProgress?.(e)
      } catch (err) {
        console.warn("[Doodle] onPointCloudProgress callback threw", err)
      }
    }
  }

  _getPointWorker() {
    if (this.conf.pointCloudUseWorker === false) return null
    if (this._pointWorker) return this._pointWorker
    if (typeof Worker === "undefined") return null
    try {
      const Ctor = this.conf.pointCloudWorkerClient || PointCloudWorkerClient
      this._pointWorker = new Ctor({
        workerFactory: this.conf.pointCloudWorkerFactory,
        chunkBytes: this.conf.pointCloudWorkerChunkBytes,
      })
      return this._pointWorker
    } catch (err) {
      console.warn("[Doodle] point-cloud Worker unavailable; using main-thread build", err)
      this._pointWorker = null
      return null
    }
  }

  _clearPointWorkerBase() {
    try {
      const p = this._pointWorker?.clear?.()
      if (p && typeof p.catch === "function") p.catch(() => {})
    } catch {
      /* ignore */
    }
  }

  _applyPointDataset(dataset: any, meta: PointCloudDatasetMeta = {}): DoodlePointCloudInfo {
    const upload = this.pointRenderer.setDataset(dataset)
    const uploadMs = typeof upload === "number" ? upload : upload?.uploadMs ?? null
    this.pointCloudDataset = dataset
    const hadHover = this.hoverCloudPoint != null
    this._cloudHoverKey = -2
    this.hoverCloudPoint = null
    if (hadHover) {
      try {
        this.conf.onPointHover?.(null)
      } catch {
        /* ignore */
      }
    }
    const total = meta.total ?? this.pointCloudBaseDataset?.n ?? dataset?.n ?? 0
    this._pointCloudInfo = {
      count: dataset?.n ?? dataset?.count ?? 0,
      total,
      baseCount: this.pointCloudBaseDataset?.n ?? 0,
      buildMs: meta.buildMs ?? null,
      uploadMs,
      bounds: dataset?.bounds ?? null,
      pointSize: this.conf.pointCloudPointSize,
      worker: !!meta.worker,
      filter: this.pointCloudFilter
        ? { categories: this.pointCloudFilter.categories.slice(), count: this.pointCloudFilter.count }
        : null,
    }
    this.requestRender()
    return this._pointCloudInfo
  }

  /** Synchronous point-cloud build (small data). Blocks the main thread ~0.3s for 1M. */
  setPointCloud(input: DoodlePointCloudInput | null, options: DoodleSetPointCloudOptions = {}): DoodlePointCloudInfo | null | undefined {
    if (input == null) {
      this.clearPointCloud()
      return
    }
    const token = ++this._pointLoadToken
    this._pointFilterToken++
    const progress = this._pointProgressReporter("build", token, options.onProgress)
    const buildOpts = this._pointBuildOpts(options)
    buildOpts.onProgress = progress
    progress({ phase: "prepare", fraction: 0 })
    const t0 = performance.now()
    const dataset = buildPointCloud(input, buildOpts)
    const buildMs = performance.now() - t0
    if (token !== this._pointLoadToken) return null
    this._pointWorkerBase = false
    this._clearPointWorkerBase()
    this.pointCloudBaseDataset = dataset
    this.pointCloudFilter = null
    this._filterCache.clear()
    const info = this._applyPointDataset(dataset, { buildMs, worker: false, total: dataset?.n ?? 0 })
    progress({ phase: "done", fraction: 1 })
    return info
  }

  /**
   * Async point-cloud build via module Worker + chunked input transfer. Keeps
   * the main thread responsive (~300ms build happens off-thread) and reports
   * progress 0..1. Falls back to the synchronous build when Worker is disabled.
   */
  async setPointCloudAsync(input: DoodlePointCloudInput | null, options: DoodleSetPointCloudOptions = {}): Promise<DoodlePointCloudInfo | null | undefined> {
    if (input == null) {
      this.clearPointCloud()
      return
    }
    const token = ++this._pointLoadToken
    this._pointFilterToken++
    const progress = this._pointProgressReporter("build", token, options.onProgress)
    const buildOpts = this._pointBuildOpts(options)
    progress({ phase: "prepare", fraction: 0 })
    const t0 = performance.now()
    let dataset = null
    let workerUsed = false
    const client = this._getPointWorker()
    const workerAvailable = !!client && (typeof client._usableWorker !== "function" || client._usableWorker())
    if (workerAvailable) {
      try {
        dataset = await client.build(input, buildOpts, { onProgress: progress, signal: options.signal })
        workerUsed = true
      } catch (err) {
        if (token !== this._pointLoadToken) return null
        console.warn("[Doodle] Worker point-cloud build failed; falling back to main thread", err)
        dataset = null
      }
    }
    if (!dataset) {
      if (token !== this._pointLoadToken) return null
      progress({ phase: "build", fraction: 0.12 })
      buildOpts.onProgress = (ev) => {
        const f = Number(ev?.fraction)
        progress({ ...(ev || {}), fraction: 0.12 + 0.88 * (Number.isFinite(f) ? Math.max(0, Math.min(1, f)) : 0) })
      }
      dataset = buildPointCloud(input, buildOpts)
    }
    if (token !== this._pointLoadToken) return null
    const buildMs = performance.now() - t0
    this._pointWorkerBase = workerUsed
    if (!workerUsed) this._clearPointWorkerBase()
    this.pointCloudBaseDataset = dataset
    this.pointCloudFilter = null
    this._filterCache.clear()
    const info = this._applyPointDataset(dataset, { buildMs, worker: workerUsed, total: dataset?.n ?? 0 })
    progress({ phase: "done", fraction: 1 })
    return info
  }

  /** Alias with a more explicit name (synchronous). */
  loadPointCloud(input: DoodlePointCloudInput | null, options: DoodleSetPointCloudOptions = {}) {
    return this.setPointCloud(input, options)
  }

  loadPointCloudAsync(input: DoodlePointCloudInput | null, options: DoodleSetPointCloudOptions = {}) {
    return this.setPointCloudAsync(input, options)
  }

  clearPointCloud(): void {
    this._pointLoadToken++
    this._pointFilterToken++
    this._filterCache.clear()
    this._pointWorkerBase = false
    this.pointCloudBaseDataset = null
    this.pointCloudDataset = null
    this.pointCloudFilter = null
    this._clearPointWorkerBase()
    this.pointRenderer?.clear()
    this._pointCloudInfo = null
    this.hoverCloudPoint = null
    this._cloudHoverKey = -2
    this.lastPointCloudProgress = null
    this.requestRender()
  }

  getPointCloudInfo(): DoodlePointCloudInfo {
    return {
      ...(this._pointCloudInfo || null),
      baseCount: this.pointCloudBaseDataset?.n ?? 0,
      filter: this.getPointCloudFilter(),
      state: this.pointRenderer?.getState?.() ?? null,
    }
  }

  /** Palette bins of the base tree: [{index, color, hex, count, key, other?}]; index maps to exact.cats. */
  getPointCloudCategories(): DoodlePointCloudCategory[] {
    const ds = this.pointCloudBaseDataset || this.pointCloudDataset
    if (!ds) return []
    try {
      return getPointCloudCategories(ds)
    } catch {
      return []
    }
  }

  getPointCloudFilter(): DoodlePointCloudFilter | null {
    if (!this.pointCloudFilter) return null
    return {
      categories: this.pointCloudFilter.categories.slice(),
      count: this.pointCloudFilter.count,
      total: this.pointCloudBaseDataset?.n ?? this.pointCloudFilter.count,
    }
  }

  _resolvePointCategories(raw: any): number[] | null {
    const all = this.getPointCloudCategories()
    if (!all.length) return []
    if (raw == null) return null
    const arr = typeof raw === "number" || typeof raw === "string" ? [raw] : Array.isArray(raw) ? raw : raw && Array.isArray(raw.categories) ? raw.categories : null
    if (arr == null) return null
    if (arr.length === 0) return []
    const byIndex = new Set(all.map((c) => c.index))
    const byHex = new Map<string, number>()
    for (const c of all) {
      if (c.hex) byHex.set(String(c.hex).toLowerCase(), c.index)
      if (c.color && typeof c.color === "string") byHex.set(c.color.toLowerCase(), c.index)
    }
    const out = new Set<number>()
    for (const v of arr) {
      if (typeof v === "number" && byIndex.has(v)) out.add(v)
      else if (typeof v === "string") {
        const i = byHex.get(v.toLowerCase())
        if (i != null) out.add(i)
      } else if (v && typeof v === "object") {
        if (typeof v.index === "number" && byIndex.has(v.index)) out.add(v.index)
        else if (v.hex != null) {
          const i = byHex.get(String(v.hex).toLowerCase())
          if (i != null) out.add(i)
        }
      }
    }
    if (out.size >= all.length) return null
    return [...out].sort((a, b) => a - b)
  }

  /**
   * Filter the visible point cloud to a category subset (palette bin indices or
   * hex strings; null = all, [] = none). Builds the filtered LOD dataset in the
   * Worker when available (chunked/async) and caches recent selections.
   * Resolves to the active point-cloud info.
   */
  async setPointCloudFilter(
    filter: DoodlePointCloudFilterInput | DoodlePointCloudCategoryInput[] | DoodlePointCloudCategoryInput | null = null,
    options: DoodleSetPointCloudFilterOptions = {},
  ): Promise<DoodlePointCloudInfo | null> {
    const base = this.pointCloudBaseDataset
    if (!base) return null
    const rawCats = filter == null ? null : Array.isArray(filter) ? filter : ((filter as any).categories ?? null)
    const selected = this._resolvePointCategories(rawCats)
    const token = ++this._pointFilterToken
    const progress = this._pointProgressReporter("filter", token, options.onProgress)
    const all = selected === null
    if (all) {
      if (!this.pointCloudFilter && this.pointCloudDataset === base) return this.getPointCloudInfo()
      this.pointCloudFilter = null
      progress({ phase: "filter-prepare", fraction: 0 })
      const info = this._applyPointDataset(base, {
        buildMs: this._pointCloudInfo?.buildMs ?? null,
        worker: this._pointWorkerBase,
        total: base.n,
      })
      progress({ phase: "done", fraction: 1 })
      return info
    }
    const cats = selected.slice().sort((a, b) => a - b)
    const key = cats.length ? cats.join(",") : "empty"
    if (this.pointCloudFilter && this.pointCloudFilter.key === key && this.pointCloudDataset) return this.getPointCloudInfo()
    if (this._filterCache.has(key)) {
      const cached = this._filterCache.get(key)
      progress({ phase: "filter-prepare", fraction: 0 })
      this.pointCloudFilter = { key, categories: cats, count: cached.n }
      const info = this._applyPointDataset(cached, { worker: this._pointWorkerBase, total: base.n })
      progress({ phase: "done", fraction: 1 })
      return info
    }
    progress({ phase: "filter-prepare", fraction: 0 })
    const t0 = performance.now()
    let dataset = null
    let workerUsed = false
    const client = this._pointWorkerBase ? this._pointWorker : null
    const workerAvailable = !!client && (typeof client._usableWorker !== "function" || client._usableWorker())
    if (workerAvailable) {
      try {
        dataset = await client.filter({ categories: cats }, { onProgress: progress, signal: options.signal })
        workerUsed = true
      } catch (err) {
        if (token !== this._pointFilterToken) return null
        console.warn("[Doodle] Worker point-cloud filter failed; falling back to main thread", err)
        dataset = null
      }
    }
    if (!dataset) {
      if (token !== this._pointFilterToken) return null
      dataset = filterPointCloud(base, cats, { onProgress: progress })
      workerUsed = false
    }
    if (token !== this._pointFilterToken) return null
    const buildMs = performance.now() - t0
    this._filterCache.set(key, dataset)
    const maxCache = Math.max(1, Math.floor(Number(this.conf.pointCloudFilterCacheSize) || 3))
    while (this._filterCache.size > maxCache) {
      const first = this._filterCache.keys().next().value
      if (first === key) break
      this._filterCache.delete(first)
    }
    this.pointCloudFilter = { key, categories: cats, count: dataset.n }
    const info = this._applyPointDataset(dataset, { buildMs, worker: workerUsed, total: base.n })
    progress({ phase: "done", fraction: 1 })
    return info
  }

  clearPointCloudFilter(): Promise<DoodlePointCloudInfo | null> {
    return this.setPointCloudFilter(null)
  }

  /**
   * Exact-layer attribute query on the base point cloud (or the currently
   * filtered/visible dataset when `visibleOnly: true`). See point-cloud.js
   * queryPointCloud for the full result shape: {count (page), total (matches),
   * points, categories, tookMs,...}. `where(pointInfo)` can test arbitrary
   * properties (x, y, r/g/b/a, category, sourceIndex,...).
   */
  queryPointCloud(query: DoodlePointCloudQuery = {}): DoodlePointCloudQueryResult | null {
    const { visibleOnly = false, ...rest } = query || {}
    const ds = visibleOnly ? this.pointCloudDataset : this.pointCloudBaseDataset || this.pointCloudDataset
    if (!ds) return null
    if (rest.categories !== undefined) rest.categories = this._resolvePointCategories(rest.categories)
    return queryPointCloudData(ds, rest)
  }

  setPointCloudMode(mode: DoodlePointCloudMode): void {
    this.pointRenderer?.setMode?.(mode)
    this.requestRender()
  }

  setPointCloudPointSize(px: number): void {
    this.conf.pointCloudPointSize = px
    this.pointRenderer?.setPointSize?.(px)
    this.requestRender()
  }

  setPointCloudDensity(enabled: boolean): void {
    this.conf.pointCloudDensity = !!enabled
    this.pointRenderer?.setDensity?.(!!enabled)
    this.requestRender()
  }

  setPointCloudLodThreshold(px: number): void {
    this.conf.pointCloudLodThreshold = px
    this.pointRenderer?.setLodThreshold?.(px)
    this.requestRender()
  }

  /** CSS-pixel hit test against the read-only cloud. Returns point info or null. */
  pickPointCloud(cssX: number, cssY: number, hitRadiusCss = this.conf.pointCloudHitRadius): DoodlePointHit | null {
    if (!this.pointCloudDataset || !this.pointRenderer) return null
    const hit = this.pointRenderer.pick?.(cssX, cssY, hitRadiusCss)
    return hit || null
  }

  _updateCloudHover(force = false): void {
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
  _eventCss(e: any) {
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

  listenKeyboard(): void {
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
  setMode(mode: DoodleTool): void {
    this.mode = mode
    this.setPan(mode === this.tools.move)
    this.cancelSelectShape()
    this.hoverShape = null
    this.hoverAnchor = null
    this._updateCloudHover(true)
    this.updateCursor()
    this.requestRender()
  }

  setPan(pan: boolean): void {
    this.viewer.panHorizontal = pan
    this.viewer.panVertical = pan
  }

  setDefaultColor(color: string): void {
    this.defaultColor = color
  }

  setBrushColor(color: string): void {
    this.brushColor = color
  }

  setReadOnly(readonly: boolean): void {
    this.readonly = readonly
    if (this.readonly) this.cancelSelectShape()
    this.hoverShape = null
    this.hoverAnchor = null
    this.updateCursor()
    this.requestRender()
  }

  setStrokeWidth(px: number): void {
    this.strokeWidth = px
    this.shapeRenderer?.setStrokeWidth?.(px)
    this.requestRender()
  }

  /**
   * Committed/path stroke style. Default {join:'miter', cap:'butt'} matches
   * v1/Pixi. `join` may be 'miter' | 'bevel' | 'round'; `cap` 'butt' | 'round'.
   * Temp/hover previews in the Canvas2D overlay follow the same style.
   */
  setStrokeStyle(style: DoodleStrokeStyleInput = {}): void {
    const join = style.join === "round" || style.join === "bevel" ? style.join : style.join === "miter" ? "miter" : this.strokeJoin
    const cap = style.cap === "round" ? "round" : style.cap === "butt" ? "butt" : this.strokeCap
    const limitRaw = Number(style.miterLimit)
    this.strokeJoin = join
    this.strokeCap = cap
    this.miterLimit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : this.miterLimit
    this.shapeRenderer?.setStrokeStyle?.({ join, cap, miterLimit: this.miterLimit })
    this.requestRender()
  }

  getStrokeStyle(): DoodleStrokeStyle {
    return { join: this.strokeJoin, cap: this.strokeCap, miterLimit: this.miterLimit }
  }

  setPointRadius(px: number): void {
    this.pointRadius = px
    this.shapeRenderer?.setPointRadius?.(px)
    this.requestRender()
  }

  getScale(): number {
    if (this.camera?.scale) return this.camera.scale
    const viewer = this.viewer
    const containerWidth = viewer.viewport.getContainerSize().x
    const zoom = viewer.viewport.getZoom(true)
    return (zoom * containerWidth) / viewer.world.getContentFactor()
  }

  getHomeScale(): number {
    const viewer = this.viewer
    const cw = viewer.viewport.getContainerSize().x
    return (viewer.viewport.getHomeZoom() * cw) / viewer.world.getContentFactor()
  }

  /** World/image-pixel AABB of the currently visible CSS viewport (+ optional CSS padding). */
  getVisibleWorldRect(paddingCss = 0): DoodleWorldRect | null {
    const cam = this.camera || this._applyView()
    if (!cam) return null
    const pad = Number.isFinite(Number(paddingCss)) ? Number(paddingCss) : 0
    const w = this.cssW || 1280
    const h = this.cssH || 800
    const corners = [
      cssToWorld(cam, -pad, -pad),
      cssToWorld(cam, w + pad, -pad),
      cssToWorld(cam, w + pad, h + pad),
      cssToWorld(cam, -pad, h + pad),
    ]
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const p of corners) {
      if (p.x < minX) minX = p.x
      if (p.x > maxX) maxX = p.x
      if (p.y < minY) minY = p.y
      if (p.y > maxY) maxY = p.y
    }
    return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY }
  }

  correctionTempShapeBounds = (shape: DoodleShape | null): void => {
    if (!shape) return
    this.bounds.remove(getBounds(shape, this), (a, b) => a.id === b.id)
    this.bounds.insert(getBounds(shape, this))
  }

  // Kept for mouse-handler compatibility. In 2.0 points are rendered from the
  // committed shape layer; there is no separate point mesh rebuild anymore.
  generatePoints() {}

  getShapeCenter(shape: DoodleShape): DoodlePoint2D {
    const { maxX, minX, maxY, minY } = getBounds(shape, this)
    return { x: (maxX + minX) / 2, y: (maxY + minY) / 2 }
  }

  moveToShape(shape: DoodleShape | null = null, immediately = false): void {
    if (!shape) return
    if (shape.id === this.tempShape?.id) shape = this.tempShape
    const viewport = this.viewer.viewport
    const center = this.getShapeCenter(shape)
    const osdPoint = viewport.imageToViewportCoordinates(center.x, center.y)
    viewport.panTo(osdPoint, immediately)
  }

  updateCursor(): void {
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
  getStats(): DoodleStats {
    return {
      shapeCount: this.shapes.length,
      pointCloudCount: this._pointCloudInfo?.count ?? 0,
      pointCloudBaseCount: this.pointCloudBaseDataset?.n ?? 0,
      pointCloudFilter: this.getPointCloudFilter(),
      pointWorker: !!this._pointWorker && this._pointWorkerBase,
      pointCloudInfo: this._pointCloudInfo,
      shape: this.shapeRenderer?.getStats?.() ?? null,
      point: this.pointRenderer?.getState?.() ?? null,
      lastRender: this._lastRender,
      dpr: this.dpr,
      shapeDpr: this.shapeDpr,
      adaptiveShapeDpr: this.conf.adaptiveShapeDpr !== false,
      shapeDprMode: this._shapeDprMode,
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

  parseColor(color: string | number): number {
    if (typeof color === "number") return color
    return parseInt(String(color).replace("#", "0x"), 16)
  }

  destroy(): void {
    if (this._destroyed) return
    this._destroyed = true
    if (this._shapeSettleTimer) {
      clearTimeout(this._shapeSettleTimer)
      this._shapeSettleTimer = 0
    }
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
