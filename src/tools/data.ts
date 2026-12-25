// Deterministic demo data for Doodle (no UUID strings; numeric ids only).
import type { DoodleShape } from "../../doodle/main.ts"

export const PALETTE = [
  "#ff5d6c",
  "#ffb454",
  "#ffe66d",
  "#9be564",
  "#45e0b0",
  "#45c8ff",
  "#8a9bff",
  "#d18bff",
]
const RGB: number[][] = PALETTE.map((hex) => {
  const v = parseInt(hex.slice(1), 16)
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
})

export type Rng = () => number

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Eight color territories, normalised to any image size. Deterministic and
// quick to evaluate for 1M points (no per-point nearest-site loop over 8).
function colorFor(x: number, y: number, w: number, h: number, rnd: Rng): number {
  if (rnd() < 0.1) return (rnd() * 8) | 0
  const nx = x / w
  const ny = y / h
  const ang = Math.atan2(ny - 0.5, nx - 0.5) + Math.PI
  const ring = Math.hypot(nx - 0.5, ny - 0.5)
  const k = Math.floor((ang / (Math.PI * 2)) * 8 + ring * 1.8) % 8
  return k < 0 ? k + 8 : k
}

export interface DemoPointCloud {
  positions: Float32Array
  colors: Uint8Array
  count: number
}

/** Seeded 1M-scale read-only point cloud: Float32Array positions + RGBA Uint8Array. */
export function generatePointCloud(count: number, width: number, height: number, seed = 0xd00d2026): DemoPointCloud {
  const rnd = mulberry32(seed)
  const positions = new Float32Array(count * 2)
  const colors = new Uint8Array(count * 4)
  for (let i = 0; i < count; i++) {
    const x = rnd() * width
    const y = rnd() * height
    positions[i * 2] = x
    positions[i * 2 + 1] = y
    const c = RGB[colorFor(x, y, width, height, rnd)]
    colors[i * 4] = c[0]
    colors[i * 4 + 1] = c[1]
    colors[i * 4 + 2] = c[2]
    colors[i * 4 + 3] = 255
  }
  return { positions, colors, count }
}

let nextId = 1
export function resetIds(): void {
  nextId = 1
}
function id(): number {
  return nextId++
}

export function randomEditablePoints(count: number, width: number, height: number, seed = 1001): DoodleShape[] {
  const rnd = mulberry32(seed)
  const out: DoodleShape[] = []
  for (let i = 0; i < count; i++) {
    out.push({
      id: id(),
      type: "point",
      pos: [rnd() * width, rnd() * height],
      color: PALETTE[(rnd() * 8) | 0],
    })
  }
  return out
}

export function randomRects(
  count: number,
  width: number,
  height: number,
  seed = 2001,
  size: [number, number] = [36, 110],
): DoodleShape[] {
  const rnd = mulberry32(seed)
  const out: DoodleShape[] = []
  for (let i = 0; i < count; i++) {
    const w = size[0] + rnd() * (size[1] - size[0])
    const h = size[0] * 0.65 + rnd() * (size[1] - size[0]) * 0.65
    out.push({
      id: id(),
      type: "rect",
      pos: [rnd() * (width - w), rnd() * (height - h), w, h],
      color: PALETTE[(rnd() * 8) | 0],
    })
  }
  return out
}

/** Editable mixed primitives + a few polygons/paths — for 10k editing/60fps demo. */
export function randomMixed(count: number, width: number, height: number, seed = 3001): DoodleShape[] {
  const rnd = mulberry32(seed)
  const out: DoodleShape[] = []
  for (let i = 0; i < count; i++) {
    const color = PALETTE[(rnd() * 8) | 0]
    const u = rnd()
    const x = rnd() * width
    const y = rnd() * height
    if (u < 0.36) {
      const w = 18 + rnd() * 92
      const h = 12 + rnd() * 66
      out.push({ id: id(), type: "rect", pos: [x, y, w, h], color })
    } else if (u < 0.56) {
      out.push({ id: id(), type: "circle", pos: [x, y, 8 + rnd() * 38], color })
    } else if (u < 0.7) {
      out.push({ id: id(), type: "ellipse", pos: [x, y, 12 + rnd() * 50, 6 + rnd() * 30], color })
    } else if (u < 0.82) {
      const a = rnd() * Math.PI * 2
      const len = 30 + rnd() * 130
      out.push({
        id: id(),
        type: "line",
        pos: [x - Math.cos(a) * len * 0.5, y - Math.sin(a) * len * 0.5, x + Math.cos(a) * len * 0.5, y + Math.sin(a) * len * 0.5],
        color,
      })
    } else if (u < 0.9) {
      const a = rnd() * Math.PI * 2
      const len = 40 + rnd() * 110
      out.push({
        id: id(),
        type: "arrow_line",
        pos: [x - Math.cos(a) * len * 0.5, y - Math.sin(a) * len * 0.5, x + Math.cos(a) * len * 0.5, y + Math.sin(a) * len * 0.5],
        color,
      })
    } else if (u < 0.96) {
      const n = 3 + ((rnd() * 4) | 0)
      const r = 14 + rnd() * 42
      const pos: number[] = []
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + rnd() * 0.35
        pos.push(x + Math.cos(a) * r, y + Math.sin(a) * r)
      }
      out.push({ id: id(), type: "polygon", pos, color })
    } else {
      const n = 4 + ((rnd() * 5) | 0)
      const pos: number[] = []
      for (let k = 0; k < n; k++) {
        pos.push(x + (rnd() - 0.5) * 100, y + (rnd() - 0.5) * 70)
      }
      out.push({ id: id(), type: "path", pos, color })
    }
  }
  return out
}

/** A neat showcase containing every v2 editable shape type, all with tags (numeric ids). */
export function showcaseShapes(width = 4096, height = 4096): DoodleShape[] {
  const sx = width / 4096
  const sy = height / 4096
  const p = (x: number, y: number): number[] => [x * sx, y * sy]
  const R = (x: number, y: number, w: number, h: number): number[] => [...p(x, y), w * sx, h * sy]

  // Hand-drawn path: a smooth 3-wave sine scribble with many sample points.
  const pathPos: number[] = []
  for (let i = 0; i < 20; i++) {
    const t = i / 19
    pathPos.push(...p(1690 + t * 820, 2210 - Math.sin(t * Math.PI * 3) * 105 - t * 20))
  }

  // Closed path: a soft 18-point blob (round-ish, slightly wobbly).
  const closedPos: number[] = []
  for (let i = 0; i < 18; i++) {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / 18
    const wob = 1 + 0.08 * Math.sin(3 * a)
    closedPos.push(...p(3380 + Math.cos(a) * 230 * wob, 2190 + Math.sin(a) * 185 * wob))
  }

  const out: DoodleShape[] = [
    // ---- row 1 ----
    { id: id(), type: "rect", tag: "矩形 01", pos: R(620, 980, 760, 440), color: "#ffe66d" },
    {
      id: id(),
      type: "polygon",
      tag: "多边形 02",
      pos: [...p(2050, 970), ...p(2310, 1070), ...p(2350, 1290), ...p(2130, 1400), ...p(1850, 1370), ...p(1740, 1130)],
      color: "#9be564",
    },
    { id: id(), type: "circle", tag: "圆 03", pos: [...p(3380, 1200), 200 * sx], color: "#45c8ff" },
    // ---- row 2 ----
    { id: id(), type: "ellipse", tag: "椭圆 04", pos: [...p(1000, 2180), 320 * sx, 170 * sy], color: "#ffb454" },
    { id: id(), type: "path", tag: "路径 05", pos: pathPos, color: "#45e0b0" },
    { id: id(), type: "closed_path", tag: "闭合路径 06", pos: closedPos, color: "#8a9bff" },
    // ---- row 3 ----
    { id: id(), type: "line", tag: "直线 07", pos: [...p(620, 3160), ...p(1320, 3270)], color: "#d18bff" },
    { id: id(), type: "arrow_line", tag: "箭头 08", pos: [...p(1760, 3200), ...p(2540, 3200)], color: "#ff5d6c" },
    { id: id(), type: "point", tag: "点 09", pos: p(3350, 3200), color: "#ff5d6c" },
  ]
  return out
}
