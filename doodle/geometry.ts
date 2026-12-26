// Doodle edit-layer geometry — adapted from v1 doodle/geometry.js.
// Behaviour is kept 1:1 with v1. The only change: getHoverShape used to copy the
// whole `doodle.shapes` array and do O(N) `shapes.find(id)` for every candidate
// on every mousemove. 2.0 resolves ids through `doodle._shapeById` (Map) with
// `doodle.tempShape` taking precedence (v1 spliced the original out and pushed
// the temp clone). A linear fallback remains for facades without the Map.
import { getBounds } from "./bounds.ts"
import type { Doodle } from "./doodle.ts"
import type { DoodlePoint2D, DoodleShape, DoodleShapeId } from "./types.ts"

// Standard ray-casting point-in-polygon (PNPOLY). Reads the flat
// [x1, y1, x2, y2, ...] layout directly and closes the ring implicitly, matching
// geometric.pointInPolygon([...pairs]) without allocating pair arrays on every
// mousemove. A trailing unpaired value is kept as an incomplete [x] pair, as
// the v1 groupPairs helper did.
export const pointInFlatPolygon = (pos: number[], x: number, y: number): boolean => {
  let inside = false
  const n = Math.ceil(pos.length / 2)
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = pos[i * 2]
    const yi = pos[i * 2 + 1]
    const xj = pos[j * 2]
    const yj = pos[j * 2 + 1]
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside
    }
  }
  return inside
}

export const segmentLength = (x1: number, y1: number, x2: number, y2: number): number => {
  const dx = x2 - x1
  const dy = y2 - y1
  return Math.sqrt(dx * dx + dy * dy)
}

// 点是否在shape内
export const pointInShape = (doodle: Doodle, point: DoodlePoint2D, shape: DoodleShape | null | undefined, buffer: number): boolean => {
  if (!shape) {
    return false
  }
  const shapeTypePointInShapeFuncMap = {
    // 移动
    [doodle.tools.move]: (point, shape, buffer) => {},
    // 矩形
    [doodle.tools.rect]: (point, shape, buffer) => {
      return (
        point.x >= shape.pos[0] &&
        point.x <= shape.pos[0] + shape.pos[2] &&
        point.y >= shape.pos[1] &&
        point.y <= shape.pos[1] + shape.pos[3]
      )
    },
    // 多边形
    [doodle.tools.polygon]: (point, shape, buffer) => {
      return pointInFlatPolygon(shape.pos, point.x, point.y)
    },
    // 圆
    [doodle.tools.circle]: (point, shape, buffer, rotation = 0) => {
      const cos = Math.cos(rotation)
      const sin = Math.sin(rotation)
      const dx = point.x - shape.pos[0]
      const dy = point.y - shape.pos[1]
      const tdx = cos * dx + sin * dy
      const tdy = sin * dx - cos * dy
      return (
        (tdx * tdx) / (shape.pos[2] * shape.pos[2]) +
          (tdy * tdy) / (shape.pos[2] * shape.pos[2]) <=
        1
      )
    },
    // 椭圆
    [doodle.tools.ellipse]: (point, shape, buffer, rotation = 0) => {
      const cos = Math.cos(rotation)
      const sin = Math.sin(rotation)
      const dx = point.x - shape.pos[0]
      const dy = point.y - shape.pos[1]
      const tdx = cos * dx + sin * dy
      const tdy = sin * dx - cos * dy
      return (
        (tdx * tdx) / (shape.pos[2] * shape.pos[2]) +
          (tdy * tdy) / (shape.pos[3] * shape.pos[3]) <=
        1
      )
    },
    // 路径
    [doodle.tools.path]: (point, shape, buffer) => {
      return pointInFlatPolygon(shape.pos, point.x, point.y)
    },
    // 闭合路径
    [doodle.tools.closed_path]: (point, shape, buffer) => {
      return pointInFlatPolygon(shape.pos, point.x, point.y)
    },
    // 直线
    [doodle.tools.line]: (point, shape, buffer) => {
      const { x, y } = point
      const dx = shape.pos[2] - shape.pos[0]
      const dy = shape.pos[3] - shape.pos[1]
      const d = Math.sqrt(dx * dx + dy * dy)
      const cross = Math.abs((x - shape.pos[0]) * dy - (y - shape.pos[1]) * dx)
      const dist = cross / d
      return dist <= buffer
    },
    // 箭头直线
    [doodle.tools.arrow_line]: (point, shape, buffer) => {
      const { x, y } = point
      const dx = shape.pos[2] - shape.pos[0]
      const dy = shape.pos[3] - shape.pos[1]
      const d = Math.sqrt(dx * dx + dy * dy)
      const cross = Math.abs((x - shape.pos[0]) * dy - (y - shape.pos[1]) * dx)
      const dist = cross / d
      return dist <= buffer
    },
    // 点
    [doodle.tools.point]: (point, shape, buffer) => {},
  }
  // move/point intentionally return undefined (v1 behaviour); the public
  // signature has always been boolean and all call sites use truthiness.
  return shapeTypePointInShapeFuncMap[shape.type](point, shape, buffer) as boolean
}

// 获取shape的面积
export const getShapeArea = (doodle: Doodle, shape: DoodleShape): number => {
  const shapeTypeGetShapeAreaFuncMap = {
    // 移动
    [doodle.tools.move]: (shape) => {},
    // 矩形
    [doodle.tools.rect]: (shape) => {
      return shape.pos[2] * shape.pos[3]
    },
    // 多边形
    [doodle.tools.polygon]: (shape) => {
      return getPolygonArea(shape.pos)
    },
    // 圆
    [doodle.tools.circle]: (shape) => {
      return shape.pos[2] * shape.pos[2] * Math.PI
    },
    // 椭圆
    [doodle.tools.ellipse]: (shape) => {
      return shape.pos[2] * shape.pos[3] * Math.PI
    },
    // 路径
    [doodle.tools.path]: (shape) => {
      return getPolygonArea(shape.pos)
    },
    // 闭合路径
    [doodle.tools.closed_path]: (shape) => {
      return getPolygonArea(shape.pos)
    },
    // 直线
    [doodle.tools.line]: (shape) => {
      return 0
    },
    // 箭头直线
    [doodle.tools.arrow_line]: (shape) => {
      return 0
    },
    // 点
    [doodle.tools.point]: (shape) => {
      return -1
    },
  }
  return shapeTypeGetShapeAreaFuncMap[shape.type](shape)
}

// 获取多边形面积
export const getPolygonArea = (pos: number[]): number => {
  let area = 0
  const n = pos.length / 2
  for (let i = 0; i < n; i++) {
    const x1 = pos[2 * i]
    const y1 = pos[2 * i + 1]
    const x2 = pos[2 * ((i + 1) % n)]
    const y2 = pos[2 * ((i + 1) % n) + 1]
    area += x1 * y2 - x2 * y1
  }
  return Math.abs(area) / 2
}

// 多边形工具下距离初始点过近
export const isPolygonToolToStartPointTooClose = (doodle: Doodle): boolean => {
  if (!doodle.tempShape) {
    return false
  }
  if (doodle.tempShape.type !== doodle.tools.polygon) {
    return false
  }
  return (
    segmentLength(
      doodle.tempShape.pos[0],
      doodle.tempShape.pos[1],
      doodle.mouse.dx,
      doodle.mouse.dy,
    ) <
    14 / doodle.scale
  )
}

// Resolve an id to a shape without v1's `doodle.shapes.find` linear scan.
// `doodle._shapeById` is the Map maintained by Doodle (id -> committed shape).
// While editing, `doodle.tempShape` is a clone of a committed shape carrying the
// same id; v1 removed the original from its copied array and appended tempShape,
// so the temp clone must win here too.
// Committed/original shape by id (never the tempShape clone). v1 used
// `doodle.shapes.find(item => item.id === id)` for "originalShape" in
// mouse-handler's commit paths; 2.0 uses the Map when available.
export const getCommittedShape = (doodle: Doodle, id: DoodleShapeId): DoodleShape | undefined => {
  const byId = doodle._shapeById
  if (byId && typeof byId.get === "function") {
    const found = byId.get(id)
    if (found) return found
  }
  // Fallback for facades without a map / stale map: v1 behaviour.
  return doodle.shapes.find((item) => item.id === id)
}

export const resolveShape = (doodle: Doodle, id: DoodleShapeId): DoodleShape | undefined => {
  const temp = doodle.tempShape
  if (temp && temp.id === id && temp.id !== null && temp.id !== undefined) return temp
  return getCommittedShape(doodle, id)
}

// 获取悬浮的shape
export const getHoverShape = (doodle: Doodle): DoodleShape | null => {
  if (doodle.readonly) return null
  let ret = null
  if (doodle.mode !== doodle.tools.move) {
    ret = null
  }
  const scale = doodle.scale
  const buffer = scale ? doodle.hitRadius / scale : doodle.hitRadius
  const { dx, dy } = doodle.mouse
  const mouseBounds = {
    minX: dx - buffer,
    minY: dy - buffer,
    maxX: dx + buffer,
    maxY: dy + buffer,
  }
  // 外接矩形的粗略命中
  const cursoryHitBounds = doodle.bounds.search(mouseBounds)
  // 详细的命中：2.0 用 _shapeById Map 取 shape（v1 为 [...shapes] + shapes.find）
  const detailedHitBounds = cursoryHitBounds.filter((bounds) => {
    const shape = resolveShape(doodle, bounds.id)
    if (shape?.type === doodle.tools.point) {
      return true
    }
    return pointInShape(doodle, { x: dx, y: dy }, shape, buffer)
  })
  // 返回详细命中中的面积最小的那一个
  if (detailedHitBounds.length) {
    if (detailedHitBounds.length === 1) {
      ret = resolveShape(doodle, detailedHitBounds[0].id)
    }
    detailedHitBounds.sort((a, b) => {
      const shapeA = resolveShape(doodle, a.id)
      const shapeB = resolveShape(doodle, b.id)
      // @ts-ignore
      return getShapeArea(doodle, shapeA) - getShapeArea(doodle, shapeB)
    })
    ret = resolveShape(doodle, detailedHitBounds[0].id)
  }
  // 单个shape只读的控制
  if (ret && ret.readonly) {
    ret = null
  }
  return ret
}

// 生成锚点列表
export const generateAnchors = (doodle: Doodle): void => {
  let getAnchors = (doodle: Doodle): DoodlePoint2D[] => {
    if (!doodle.tempShape) {
      return []
    }
    if (!doodle.tempShape.id) {
      return []
    }
    const shapeGetAnchorsFuncMap = {
      // 矩形
      [doodle.tools.rect]: (shape) => {
        return [
          // 左上
          { x: shape.pos[0], y: shape.pos[1] },
          // 右上
          { x: shape.pos[0] + shape.pos[2], y: shape.pos[1] },
          // 左下
          { x: shape.pos[0], y: shape.pos[1] + shape.pos[3] },
          // 右下
          {
            x: shape.pos[0] + shape.pos[2],
            y: shape.pos[1] + shape.pos[3],
          },
        ]
      },
      // 多边形
      [doodle.tools.polygon]: (shape) => {
        let ret = []
        for (let i = 0; i < shape.pos.length; i += 2) {
          ret.push({
            x: shape.pos[i],
            y: shape.pos[i + 1],
          })
        }
        return ret
      },
      // 圆
      [doodle.tools.circle]: (shape) => {
        return [
          {
            x: shape.pos[0] + shape.pos[2],
            y: shape.pos[1],
          },
        ]
      },
      // 椭圆
      [doodle.tools.ellipse]: (shape) => {
        return [
          {
            x: shape.pos[0],
            y: shape.pos[1] - shape.pos[3],
          },
          {
            x: shape.pos[0] + shape.pos[2],
            y: shape.pos[1],
          },
        ]
      },
      // 直线
      [doodle.tools.line]: (shape) => {
        return [
          { x: shape.pos[0], y: shape.pos[1] },
          { x: shape.pos[2], y: shape.pos[3] },
        ]
      },
      // 箭头直线
      [doodle.tools.arrow_line]: (shape) => {
        return [
          { x: shape.pos[0], y: shape.pos[1] },
          { x: shape.pos[2], y: shape.pos[3] },
        ]
      },
    }
    if (shapeGetAnchorsFuncMap[doodle.tempShape.type]) {
      return shapeGetAnchorsFuncMap[doodle.tempShape.type](doodle.tempShape)
    }
    return []
  }
  doodle.anchors = getAnchors(doodle)
}
// 悬浮的锚点
export const getHoverAnchor = (doodle: Doodle): DoodlePoint2D | null => {
  if (!doodle.anchors.length) {
    return null
  }
  for (const v of doodle.anchors) {
    if (
      segmentLength(v.x, v.y, doodle.mouse.dx, doodle.mouse.dy) <
      (doodle.anchorRadius + 2) / doodle.scale
    ) {
      return v
    }
  }
  return null
}
