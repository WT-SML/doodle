/**
 * Public types for the Doodle runtime library.
 *
 * These mirror the declarations shipped in `doodle-dist/index.d.ts` and are
 * re-exported (type-only) from `doodle/main.ts`.  Runtime code lives in the
 * other modules in this directory; this file has no runtime exports.
 */

/** OpenSeadragon Viewer instance (passed through to the plugin). */
export type DoodleViewer = any

export type DoodleShapeId = string | number

export type DoodleShapeType =
  | "rect"
  | "polygon"
  | "circle"
  | "ellipse"
  | "path"
  | "closed_path"
  | "line"
  | "arrow_line"
  | "point"

/** Tool mode. `move` pans; all other values draw the matching shape type. */
export type DoodleTool = "move" | DoodleShapeType

export interface DoodleTools {
  readonly move: "move"
  readonly rect: "rect"
  readonly polygon: "polygon"
  readonly circle: "circle"
  readonly ellipse: "ellipse"
  readonly path: "path"
  readonly closed_path: "closed_path"
  readonly line: "line"
  readonly arrow_line: "arrow_line"
  readonly point: "point"
}

export interface DoodleShape {
  /** Auto-assigned as an increasing number when omitted. */
  id?: DoodleShapeId
  type: DoodleShapeType
  /**
   * Position values in image pixels:
   * - rect: [x, y, w, h]
   * - polygon / path / closed_path: [x1, y1, x2, y2, ...]
   * - circle: [cx, cy, r]
   * - ellipse: [cx, cy, rx, ry]
   * - line / arrow_line: [x1, y1, x2, y2]
   * - point: [cx, cy]
   */
  pos: number[]
  /** CSS color string (hex / rgb / ...). Defaults to the current default color. */
  color?: string
  /** Optional rounded tag label rendered above the shape. */
  tag?: string
  /** Per-shape read-only flag. */
  readonly?: boolean
  /** Internal edit-time scratch state (managed by the mouse handlers). */
  temp?: any
}

export interface DoodlePoint2D {
  x: number
  y: number
}

export interface DoodleWorldRect {
  minX: number
  minY: number
  maxX: number
  maxY: number
  width: number
  height: number
}

export type DoodleStrokeJoin = "miter" | "bevel" | "round"
export type DoodleStrokeCap = "butt" | "round"

export interface DoodleStrokeStyle {
  join: DoodleStrokeJoin
  cap: DoodleStrokeCap
  miterLimit: number
}

export type DoodleStrokeStyleInput = Partial<DoodleStrokeStyle>

export type DoodlePointCloudMode = "auto" | "exact"

export interface DoodlePointCloudProgress {
  /** Present for progress reported through the Doodle API. */
  kind?: "build" | "filter"
  phase: string
  /** Monotonic progress in the range 0..1. */
  fraction: number
  [key: string]: unknown
}

export type DoodlePointPositions = Float32Array | Float64Array | number[] | ArrayLike<number>

/**
 * Supported color inputs:
 * - Uint8Array(4N) / Uint8Array(3N) / Uint8ClampedArray: RGBA or RGB bytes
 * - Uint32Array / number[]: packed 0xRRGGBB values
 * - string[]: hex / CSS colors, one per point
 * - string | number: a single color for every point
 */
export type DoodlePointColors =
  | Uint8Array
  | Uint8ClampedArray
  | Uint32Array
  | number[]
  | string[]
  | string
  | number

export interface DoodlePointCloudBuildOptions {
  width?: number
  height?: number
  colors?: DoodlePointColors
  color?: DoodlePointColors
  maxPalette?: number
  lodDivisions?: number
  lodGrowth?: number
  lodLevels?: number
  lodCells?: number[]
  hitDivisions?: number
  bounds?: DoodleWorldRect | [number, number, number, number]
  onProgress?: (event: DoodlePointCloudProgress) => void
  [key: string]: unknown
}

export interface DoodlePointCloudData {
  /** Point positions: x/y pairs in image pixels. */
  positions?: DoodlePointPositions
  /** Alias for positions. */
  pos?: DoodlePointPositions
  /** Alias for positions. */
  points?: DoodlePointPositions
  /** RGBA / RGB / Uint32 / hex[] / single-color input. */
  colors?: DoodlePointColors
  /** Alias for colors. */
  color?: DoodlePointColors
}

export type DoodlePointCloudInput = DoodlePointPositions | DoodlePointCloudData

export interface DoodleSetPointCloudOptions extends DoodlePointCloudBuildOptions {
  /** Default build options merged on top of `pointCloudBuildOptions`. */
  buildOptions?: DoodlePointCloudBuildOptions
  signal?: AbortSignal
}

export interface DoodlePointCloudCategoryRef {
  index?: number
  hex?: string
}

export type DoodlePointCloudCategoryInput = number | string | DoodlePointCloudCategoryRef

export interface DoodlePointCloudFilterInput {
  categories?: DoodlePointCloudCategoryInput[] | null
}

export interface DoodlePointCloudFilter {
  /** Selected palette bin indices. */
  categories: number[]
  /** Number of points in the active (filtered) dataset. */
  count: number
  total?: number
}

export interface DoodleSetPointCloudFilterOptions {
  onProgress?: (event: DoodlePointCloudProgress) => void
  signal?: AbortSignal
}

export interface DoodlePointCloudCategory {
  index: number
  color: string
  hex: string
  rgba: number[]
  count: number
  key: number
  colorInt: number
  present: boolean
  /** True for the synthetic "other" bin at the end of the palette. */
  other?: boolean
}

export interface DoodlePointCloudRenderState {
  mode?: DoodlePointCloudMode
  pointSize?: number
  density?: boolean
  lodThreshold?: number
  visibleCount?: number
  lodLevel?: number
  [key: string]: unknown
}

export interface DoodlePointCloudInfo {
  count?: number
  total?: number
  baseCount: number
  buildMs?: number | null
  uploadMs?: number | null
  bounds?: DoodleWorldRect | null
  pointSize?: number
  worker?: boolean
  filter?: DoodlePointCloudFilter | null
  state?: DoodlePointCloudRenderState | null
}

/** Point returned by pickPointCloud() and onPointHover / onPointClick. */
export interface DoodlePointHit {
  index: number
  sourceIndex: number
  x: number
  y: number
  r: number
  g: number
  b: number
  a: number
  rgba: number[]
  color: string
  hex: string
  colorInt: number
  distance: number
  checked: number
  queryMs: number
  [key: string]: unknown
}

/** Point item returned in queryPointCloud().points. */
export interface DoodleQueryPoint {
  index: number
  sourceIndex: number
  x: number
  y: number
  r: number
  g: number
  b: number
  a: number
  rgba: number[]
  color: string
  hex: string
  colorInt: number
  category: number
  [key: string]: unknown
}

/**
 * Read-only view passed to queryPointCloud({ where }). The same object is
 * reused between predicate calls; read fields synchronously and do not retain
 * a reference to it.
 */
export interface DoodleQueryPointInfo {
  index: number
  sourceIndex: number
  x: number
  y: number
  category: number
  cat: number
  r: number
  g: number
  b: number
  a: number
  colorInt: number
  categoryColor: string
  categoryKey: number
  readonly rgba: number[]
  readonly color: string
  readonly hex: string
}

export interface DoodlePointCloudQuery {
  /** Palette bin indices or hex strings (omit / null = all). */
  categories?: DoodlePointCloudCategoryInput[] | null
  worldRect?: DoodleWorldRect
  where?: (point: DoodleQueryPointInfo) => boolean
  /** When true, scan the current filtered dataset instead of the base cloud. */
  visibleOnly?: boolean
  /** Page size, default 100. */
  limit?: number
  /** Page offset, default 0. */
  offset?: number
}

export interface DoodlePointCloudQueryResult {
  /** Number of points in this page. */
  count: number
  /** Total matches across the scanned dataset (ignores limit / offset). */
  total: number
  points: DoodleQueryPoint[]
  categories: DoodlePointCloudCategory[]
  tookMs: number
  checked: number
  scanned: number
  limit: number
  offset: number
  filterCategories: number[] | null
}

export interface DoodleCamera {
  m00: number
  m01: number
  m10: number
  m11: number
  tx: number
  ty: number
  scale: number
  rotation: number
  flipped: boolean
  width?: number
  height?: number
  cssW?: number
  cssH?: number
}

export interface DoodleRenderStats {
  reason: string
  at: number
  cpuMs: number
  shapes: Record<string, any> | null
  points: Record<string, any> | null
  dpr: number
  shapeDpr: number
  adaptiveShapeDpr: boolean
  cssW: number
  cssH: number
  scale: number
  camera: DoodleCamera | null
  [key: string]: unknown
}

export interface DoodleStats {
  shapeCount: number
  pointCloudCount: number
  pointCloudBaseCount: number
  pointCloudFilter: DoodlePointCloudFilter | null
  pointWorker: boolean
  pointCloudInfo: DoodlePointCloudInfo | null
  shape: Record<string, any> | null
  point: DoodlePointCloudRenderState | null
  lastRender: DoodleRenderStats | null
  dpr: number
  shapeDpr: number
  adaptiveShapeDpr: boolean
  shapeDprMode: "full" | "interaction" | string
  css: { w: number; h: number }
  camera: DoodleCamera | null
  mode: DoodleTool
  tempShapeId: DoodleShapeId | null
  hoverShapeId: DoodleShapeId | null
  hoverCloudIndex: number | null
  renderErrors: number
}

/**
 * Callback payloads for createDoodle(conf). Callbacks receive deep copies of
 * shapes; write them back via addShape / updateShape / removeShape to commit.
 */
export interface DoodleOptions {
  /** OpenSeadragon.Viewer instance (required). */
  viewer: DoodleViewer

  onLoad?: () => void
  onAdd?: (shape: DoodleShape) => void
  onRemove?: (shape: DoodleShape) => void
  onUpdate?: (shape: DoodleShape) => void
  onSelect?: (shape: DoodleShape) => void
  onCancelSelect?: (shape: DoodleShape) => void
  onPointHover?: (point: DoodlePointHit | null) => void
  onPointClick?: (point: DoodlePointHit) => void
  onPointCloudProgress?: (event: DoodlePointCloudProgress) => void
  onRender?: (stats: DoodleRenderStats) => void

  /** CSS layer canvas DPR cap, default 2. */
  maxPixelRatio?: number

  /** Base point-cloud point diameter in CSS px, default 4. */
  pointCloudPointSize?: number

  /** LOD selection threshold in CSS px, default 13. */
  pointCloudLodThreshold?: number

  /** Density radius for aggregated LOD points, default true. */
  pointCloudDensity?: boolean

  /** Density growth factor K, default 0.2. */
  pointCloudDensityK?: number

  /** Density maximum multiplier, default 2. */
  pointCloudDensityMax?: number

  /** CSS hit radius for cloud hover / click, default 10. */
  pointCloudHitRadius?: number

  /** false starts in exact mode (auto can still be enabled at runtime), default true. */
  pointCloudLod?: boolean

  /** Default build options forwarded to buildPointCloud. */
  pointCloudBuildOptions?: DoodlePointCloudBuildOptions

  /** Use a module Worker for build / filter when available, default true. */
  pointCloudUseWorker?: boolean

  /** Chunk size in bytes for Worker transfer of positions / colors, default 1 MiB. */
  pointCloudWorkerChunkBytes?: number

  /** Number of recent filtered datasets kept in cache, default 3. */
  pointCloudFilterCacheSize?: number

  /** Custom worker client constructor. */
  pointCloudWorkerClient?: new (...args: any[]) => any

  /** Custom () => Worker-like factory for tests or custom worker setups. */
  pointCloudWorkerFactory?: () => any

  /** Adaptive interactive quality for very large annotation sets, default true. */
  adaptiveShapeDpr?: boolean

  /** Weighted-shape threshold for adaptive DPR, default 20000. */
  adaptiveShapeDprMinShapes?: number

  /** Shape-layer pixel ratio during interaction, default 1. */
  adaptiveShapeDprValue?: number

  /** Idle delay before restoring full DPR, default 180 ms. */
  shapeSettleMs?: number
}
