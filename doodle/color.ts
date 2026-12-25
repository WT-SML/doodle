// Color helpers shared by the WebGL renderers / overlay.

export type ColorInput = string | number | ArrayLike<number> | null | undefined

const cache = new Map<string, number[]>()

/** '#rrggbb' | '#rgb' | '#rrggbbaa' | 0xRRGGBB -> [r,g,b,a] in 0..255. */
export function colorToRgba(color: ColorInput, fallback: number[] = [255, 0, 0, 255]): number[] {
  if (Array.isArray(color)) {
    return [
      clampByte(color[0]),
      clampByte(color[1]),
      clampByte(color[2]),
      color.length > 3 ? clampByte(color[3]) : 255,
    ]
  }
  if (typeof color === "number" && Number.isFinite(color)) {
    return [(color >> 16) & 255, (color >> 8) & 255, color & 255, 255]
  }
  if (typeof color !== "string") return fallback
  const key = color.trim().toLowerCase()
  const hit = cache.get(key)
  if (hit) return hit
  let s = key.replace(/^#/, "")
  if (s.length === 3 || s.length === 4) s = s.split("").map((c) => c + c).join("")
  let out
  if (/^[0-9a-f]{6}([0-9a-f]{2})?$/.test(s)) {
    const v = parseInt(s.slice(0, 6), 16)
    out = [(v >> 16) & 255, (v >> 8) & 255, v & 255, s.length === 8 ? parseInt(s.slice(6, 8), 16) : 255]
  } else {
    out = fallback
  }
  cache.set(key, out)
  return out
}

/** Normalised [r,g,b,a] 0..1 (straight alpha). */
export function colorToUnit(color: ColorInput, fallback: number[] = [1, 0, 0, 1]): number[] {
  const r = colorToRgba(color, [fallback[0] * 255, fallback[1] * 255, fallback[2] * 255, fallback[3] * 255])
  return [r[0] / 255, r[1] / 255, r[2] / 255, r[3] / 255]
}

/** Pack RGB(A) into a Uint32 0xAARRGGBB for fast point-cloud input. */
export function packRgba(r: number, g: number, b: number, a: number = 255): number {
  return (((a & 255) << 24) | ((r & 255) << 16) | ((g & 255) << 8) | (b & 255)) >>> 0
}

export function unpackRgba(v: number): number[] {
  return [(v >>> 16) & 255, (v >>> 8) & 255, v & 255, (v >>> 24) & 255]
}

function clampByte(v: number): number {
  v = Number.isFinite(v) ? Math.round(v) : 0
  return v < 0 ? 0 : v > 255 ? 255 : v
}
