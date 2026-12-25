// Doodle — OSD viewport -> image-pixel -> CSS-pixel camera.
//
// All Doodle coordinates (shape.pos, point cloud positions) are expressed in
// *image pixels* (the same space v1 used: 0..4096 for the local test DZI).
// OSD viewport points are normalised [0,1] over the image, so with a
// non-square image the x/y world steps differ (1/width, 1/height).  We probe
// the viewport at three points and build the affine 2x2 + translation:
//
//     css = M * world + t        (M includes OSD rotation / flip)
//
// A WebGL shader receives M as a column-major mat3; overlay Canvas2D receives
// the same six numbers.
import osd from "openseadragon"

export interface CameraLike {
  m00: number
  m01: number
  m10: number
  m11: number
  tx: number
  ty: number
  scale?: number
  rotation?: number
  flipped?: boolean
  [key: string]: any
}

export function getImageSize(viewer: any): { width: number; height: number } {
  const source = viewer?.source
  if (source && Number.isFinite(source.width) && Number.isFinite(source.height)) {
    return { width: source.width, height: source.height }
  }
  try {
    const item = viewer.world.getItemAt(0)
    const d = item?.source?.dimensions
    if (d && d.x > 0 && d.y > 0) return { width: d.x, height: d.y }
  } catch {
    /* OSD not ready yet */
  }
  try {
    const cf = viewer.world.getContentFactor()
    if (cf > 0) return { width: cf, height: cf }
  } catch {
    /* ignore */
  }
  return { width: 4096, height: 4096 }
}

export function getViewSize(viewer: any): { cssW: number; cssH: number } {
  const el = viewer?.canvas
  if (el && el.clientWidth > 0 && el.clientHeight > 0) {
    return { cssW: el.clientWidth, cssH: el.clientHeight }
  }
  try {
    const s = viewer.viewport.getContainerSize()
    if (s && s.x > 0 && s.y > 0) return { cssW: s.x, cssH: s.y }
  } catch {
    /* ignore */
  }
  return { cssW: 1280, cssH: 800 }
}

/**
 * Build the world(px)->CSS affine from the live OSD viewport.
 * Returns { m00,m01,m10,m11,tx,ty, scale, flipped, rotation, zoom, osdZoom }.
 *
 * `scale` = CSS px per image pixel along the (uniform) transform.  This is the
 * value v1 exposed as doodle.scale and is what geometry/mouse-handler use.
 */
export function cameraFromOsd(viewer: any, cssW: number, cssH: number) {
  const { width, height } = getImageSize(viewer)
  const vp = viewer.viewport
  let p0, px, py
  if (viewer.source && vp) {
    p0 = vp.pixelFromPoint(new osd.Point(0, 0), true)
    px = vp.pixelFromPoint(new osd.Point(1 / width, 0), true)
    py = vp.pixelFromPoint(new osd.Point(0, 1 / height), true)
  } else {
    // No source yet: fall back to a fit view; replaced on the next OSD event.
    const s = Math.min(cssW / width, cssH / height)
    p0 = { x: (cssW - width * s) / 2, y: (cssH - height * s) / 2 }
    px = { x: p0.x + s, y: p0.y }
    py = { x: p0.x, y: p0.y + s }
  }
  let m00 = px.x - p0.x
  let m10 = px.y - p0.y
  let m01 = py.x - p0.x
  let m11 = py.y - p0.y
  let tx = p0.x
  let ty = p0.y
  const flipped = !!vp?.getFlip?.()
  if (flipped) {
    // OSD applies flip after rotation, mirroring around the container centre.
    m00 = -m00
    m01 = -m01
    tx = cssW - tx
  }
  const scale = Math.hypot(m00, m10) || 1
  return {
    m00,
    m01,
    m10,
    m11,
    tx,
    ty,
    scale,
    flipped,
    rotation: vp?.getRotation?.(true) ?? 0,
    zoom: vp?.getZoom?.(true) ?? 1,
    width,
    height,
    cssW,
    cssH,
  }
}

export function worldToCss(cam: CameraLike, x: number, y: number): { x: number; y: number } {
  return { x: cam.m00 * x + cam.m01 * y + cam.tx, y: cam.m10 * x + cam.m11 * y + cam.ty }
}

export function cssToWorld(cam: CameraLike, x: number, y: number): { x: number; y: number } {
  const dx = x - cam.tx
  const dy = y - cam.ty
  const det = cam.m00 * cam.m11 - cam.m01 * cam.m10
  if (!det) return { x: 0, y: 0 }
  return {
    x: (cam.m11 * dx - cam.m01 * dy) / det,
    y: (cam.m00 * dy - cam.m10 * dx) / det,
  }
}

/** Column-major mat3 usable with gl.uniformMatrix3fv(loc, false, arr). */
export function cameraToMat3(cam: CameraLike): Float32Array {
  return new Float32Array([cam.m00, cam.m10, 0, cam.m01, cam.m11, 0, cam.tx, cam.ty, 1])
}

/** Effective DPR for the overlay canvases (bounded so 3x laptops stay fast). */
export function effectiveDpr(maxPixelRatio: number = 2): number {
  const d = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1
  return Math.max(1, Math.min(d, maxPixelRatio > 0 ? maxPixelRatio : 2))
}
