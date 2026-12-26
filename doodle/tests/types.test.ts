import createDoodleDefault, {
  createDoodle,
  Doodle,
  OpenSeadragon,
  type DoodleOptions,
  type DoodleShape,
  type DoodlePointCloudInfo,
  type DoodlePointCloudQueryResult,
  type DoodlePointHit,
  type DoodleStats,
  type DoodleTool,
  type DoodleWorldRect,
} from "@wtsml/doodle"
import { createDoodle as createDoodleMin } from "@wtsml/doodle/min"
import { createDoodle as createDoodleStandalone, OpenSeadragon as StandaloneOSD } from "@wtsml/doodle/standalone"

declare const viewer: any
declare const someShape: DoodleShape

const options: DoodleOptions = {
  viewer,
  onLoad: () => {},
  onAdd: (shape) => {
    shape.pos.push(1)
  },
  onRemove: (shape) => shape.id,
  onUpdate: (shape) => shape.id,
  onSelect: (shape) => shape.id,
  onCancelSelect: (shape) => shape.id,
  onPointHover: (point) => {
    if (point) {
      const _x: number = point.x
      const _hex: string = point.hex
      void _x
      void _hex
    }
  },
  onPointClick: (point) => point.sourceIndex,
  onPointCloudProgress: (event) => {
    const _fraction: number = event.fraction
    void _fraction
  },
  onRender: (stats) => stats.cpuMs,
  maxPixelRatio: 2,
  pointCloudPointSize: 4,
  pointCloudLodThreshold: 13,
  pointCloudDensity: true,
  pointCloudDensityK: 0.2,
  pointCloudDensityMax: 2,
  pointCloudHitRadius: 10,
  pointCloudLod: true,
  pointCloudUseWorker: true,
  pointCloudWorkerChunkBytes: 1024 * 1024,
  pointCloudFilterCacheSize: 3,
  adaptiveShapeDpr: true,
  adaptiveShapeDprMinShapes: 20000,
  adaptiveShapeDprValue: 1,
  shapeSettleMs: 180,
}

const doodle: Doodle = createDoodle(options)
const doodle2: Doodle = createDoodleDefault(options)
const doodle3: Doodle = createDoodleMin(options)
const doodle4: Doodle = createDoodleStandalone(options)
const osdLib = OpenSeadragon
void osdLib
void StandaloneOSD
void doodle2
void doodle3
void doodle4

const tool: DoodleTool = doodle.tools.rect
doodle.setMode(tool)
doodle.setMode("move")

const shapes: DoodleShape[] = [
  { id: 1, type: "rect", pos: [10, 20, 100, 80], color: "#ffe66d", tag: "A" },
  { type: "polygon", pos: [0, 0, 10, 0, 10, 10], readonly: true },
  { type: "point", pos: [50, 50] },
]
doodle.addShapes(shapes)
doodle.addShape({ type: "line", pos: [0, 0, 100, 100] })
doodle.updateShape(someShape)
doodle.removeShape(1)
doodle.removeShape("id")
const got: DoodleShape[] = doodle.getShapes()
const found: DoodleShape | null = doodle.getShapeById(1)
const dragShape: DoodleShape | null = got[0] ?? found
if (dragShape) {
  const center = doodle.getShapeCenter(dragShape)
  doodle.moveToShape(dragShape, true)
  const _sum: number = center.x + center.y
  void _sum
}

doodle.setStrokeStyle({ join: "round", cap: "butt", miterLimit: 4 })
const stroke = doodle.getStrokeStyle()
const _join: "miter" | "bevel" | "round" = stroke.join
void _join

const rect: DoodleWorldRect | null = doodle.getVisibleWorldRect(8)
void rect

async function cloudTest(): Promise<void> {
  const n = 1000
  const positions = new Float32Array(n * 2)
  const colors = new Uint8Array(n * 4)
  const info: DoodlePointCloudInfo | null | undefined = await doodle.setPointCloudAsync(
    { positions, colors },
    { width: 4096, height: 4096, onProgress: (e) => e.fraction },
  )
  void info
  await doodle.setPointCloud(positions)
  await doodle.setPointCloud({ pos: positions, color: "#ff5d6c" })
  await doodle.setPointCloud({ points: positions, colors: ["#fff", "#000"] })
  await doodle.setPointCloud(null)

  const cats = doodle.getPointCloudCategories()
  const first = cats[0]
  if (first) {
    const _index: number = first.index
    const _hex: string = first.hex
    const _count: number = first.count
    void _index
    void _hex
    void _count
  }
  await doodle.setPointCloudFilter({ categories: [0, "#ffe66d"] })
  await doodle.setPointCloudFilter([0, 2])
  await doodle.setPointCloudFilter(null)
  await doodle.clearPointCloudFilter()
  const filter = doodle.getPointCloudFilter()
  if (filter) {
    const _cats: number[] = filter.categories
    const _count: number = filter.count
    void _cats
    void _count
  }

  const result: DoodlePointCloudQueryResult | null = doodle.queryPointCloud({
    categories: [0, 2],
    worldRect: doodle.getVisibleWorldRect() ?? undefined,
    where: (point) => point.rgba[0] >= 200 && point.category === 0,
    visibleOnly: true,
    limit: 5,
    offset: 0,
  })
  if (result) {
    const _total: number = result.total
    const _point = result.points[0]
    if (_point) {
      const _px: number = _point.x
      void _px
    }
    void _total
  }

  const hit: DoodlePointHit | null = doodle.pickPointCloud(100, 200)
  if (hit) {
    const _s: number = hit.sourceIndex
    void _s
  }
  doodle.setPointCloudMode("exact")
  doodle.setPointCloudPointSize(6)
  doodle.setPointCloudDensity(false)
  doodle.setPointCloudLodThreshold(16)
}

const stats: DoodleStats = doodle.getStats()
const mode: DoodleTool = stats.mode
void mode
const parsed: number = doodle.parseColor("#ffe66d")
void parsed
void cloudTest
doodle.destroy()

// @ts-expect-error unknown tool
doodle.setMode("invalid")
// @ts-expect-error unknown shape type
doodle.addShape({ type: "triangle", pos: [0, 0, 1, 1, 2, 2] })
