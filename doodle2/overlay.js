// Doodle 2.0 — DPR-aware Canvas2D editing overlay.
//
// Draws ONLY the ephemeral edit state: tempShape (being created / edited),
// hoverShape, anchors, and the optional read-only point-cloud hover ring.
// Committed shapes are rendered by the WebGL shape layer; the Doodle facade
// hides the committed copy of the shape being edited (`setHidden`) so the
// overlay can draw it without double images.
//
// Styling is a port of v1 `doodle/render.js` (drawShapes/drawShape/drawAnchors)
// with screen-constant CSS-pixel widths.  v1 achieved the same by dividing
// every width by `doodle.scale` and letting the Pixi stage scale it back; here
// we set the Canvas2D transform to camera*dpr (world/image px -> device px) and
// divide widths by camera.scale, which is mathematically the same transform.
//
// Usage (as wired by doodle2/doodle.js):
//   const overlay = new EditOverlay(canvas, { strokeWidth: 2, pointRadius: 6, anchorRadius: 5 })
//   overlay.resize(cssW, cssH, dpr)
//   overlay.render({ camera, tempShape, hoverShape, anchors, hoverAnchor,
//                    strokeWidth, pointRadius, anchorRadius, cloudHover, cssW, cssH })
//   overlay.destroy()
import { colorToRgba } from "./color.js"

const DEFAULTS = {
  strokeWidth: 2,
  pointRadius: 6,
  anchorRadius: 5,
  defaultColor: "#FF0000",
  brushColor: "#FF0000",
  zIndex: 3,
  container: null,
}

const TAU = Math.PI * 2

function num(v, fallback) {
  return Number.isFinite(v) ? v : fallback
}

function cssColor(color, alpha, fallback) {
  const [r, g, b, a] = colorToRgba(color, fallback)
  const aa = alpha == null ? a / 255 : alpha * (a / 255)
  return `rgba(${r},${g},${b},${aa})`
}

function cameraScale(camera) {
  if (!camera) return 0
  const s = Math.hypot(camera.m00 || 0, camera.m10 || 0)
  if (s > 0) return s
  return Number.isFinite(camera.scale) && camera.scale > 0 ? camera.scale : 0
}

// v1 render.js generateArrowPath (uses geometric.lineAngle + pointRotate):
// reference point is 10 CSS px below the end; rotate around end by angle+120 /
// angle+60.  `scale` is CSS px per image px, so 10/scale is 10 CSS px in world.
export function generateArrowPath(shape, scale) {
  const pos = shape.pos
  const start = [pos[0], pos[1]]
  const end = [pos[2], pos[3]]
  const angle = (Math.atan2(end[1] - start[1], end[0] - start[0]) * 180) / Math.PI
  const head = 10 / (scale || 1)
  const ref = [end[0], end[1] + head]
  const rotate = (point, deg, origin) => {
    const r = (deg * Math.PI) / 180
    const px = point[0] - origin[0]
    const py = point[1] - origin[1]
    return [px * Math.cos(r) - py * Math.sin(r) + origin[0], px * Math.sin(r) + py * Math.cos(r) + origin[1]]
  }
  const a = rotate(ref, angle + 90 + 30, end)
  const b = rotate(ref, angle + 90 - 30, end)
  return [a[0], a[1], end[0], end[1], b[0], b[1]]
}

export class EditOverlay {
  /**
   * @param {HTMLCanvasElement|object|null} canvasOrOptions
   *   canvas element to draw into, or an options object `{canvas?, container?, ...}`.
   * @param {object} [options] strokeWidth/pointRadius/anchorRadius/defaultColor/brushColor/zIndex/container
   */
  constructor(canvasOrOptions = null, options = {}) {
    let canvas = canvasOrOptions
    if (!canvas || typeof canvas !== "object" || canvas.nodeType !== 1) {
      options = canvasOrOptions || options || {}
      canvas = options.canvas || null
    }
    this.options = { ...DEFAULTS, ...options }
    this.ownsCanvas = false
    if (!canvas) {
      canvas = document.createElement("canvas")
      this.ownsCanvas = true
      canvas.setAttribute("aria-hidden", "true")
      Object.assign(canvas.style, {
        position: "absolute",
        left: "0",
        top: "0",
        pointerEvents: "none",
        zIndex: String(this.options.zIndex),
        display: "block",
      })
      if (this.options.container) this.options.container.appendChild(canvas)
    }
    this.canvas = canvas
    this.ctx = canvas.getContext("2d")
    // An overlay never receives pointer input (Doodle listens on the OSD container).
    try {
      if (canvas.style) canvas.style.pointerEvents = "none"
    } catch {
      /* ignore */
    }
    this.cssW = 0
    this.cssH = 0
    this._hadOverlay = false
    this.dpr =
      typeof window !== "undefined" && window.devicePixelRatio ? Math.max(1, window.devicePixelRatio) : 1
    this._destroyed = false
    this.lastRender = null
  }

  /** Resize the backing store: canvas.width = round(cssW*dpr), CSS size = cssW x cssH. */
  resize(cssW, cssH, dpr) {
    if (this._destroyed || !this.canvas) return this
    const w = Math.max(1, Math.round(Number(cssW) || 0))
    const h = Math.max(1, Math.round(Number(cssH) || 0))
    const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : this.dpr || 1
    this.cssW = w
    this.cssH = h
    this.dpr = ratio
    const pw = Math.max(1, Math.round(w * ratio))
    const ph = Math.max(1, Math.round(h * ratio))
    if (this.canvas.width !== pw) this.canvas.width = pw
    if (this.canvas.height !== ph) this.canvas.height = ph
    // Doodle already sets these on every layer; kept for standalone use.
    try {
      this.canvas.style.width = `${w}px`
      this.canvas.style.height = `${h}px`
    } catch {
      /* ignore */
    }
    this.ctx.setTransform(1, 0, 0, 1, 0, 0)
    return this
  }

  setOptions(options = {}) {
    this.options = { ...this.options, ...options }
    return this
  }

  clear() {
    if (this._destroyed || !this.ctx) return this
    this.ctx.save()
    this.ctx.setTransform(1, 0, 0, 1, 0, 0)
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
    this.ctx.restore()
    this._hadOverlay = false
    return this
  }

  /** Clear the whole canvas (device space), also used if no camera is available. */
  _clear() {
    this.ctx.save()
    this.ctx.setTransform(1, 0, 0, 1, 0, 0)
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
    this.ctx.restore()
  }

  /**
   * Render temp / hover / anchors / cloud ring.
   * @returns {{temp:number,hover:number,anchors:number,cloud:number}|null}
   */
  render(args = {}) {
    if (this._destroyed || !this.ctx) return null
    const ctx = this.ctx
    const {
      camera,
      tempShape = null,
      hoverShape = null,
      anchors = null,
      hoverAnchor = null,
      strokeWidth,
      pointRadius,
      anchorRadius,
      cloudHover = null,
      cloudPoints = null,
      defaultColor,
      brushColor,
      strokeJoin,
      strokeCap,
      miterLimit,
      cssW,
      cssH,
    } = args || {}

    // Standalone convenience: if the caller passes cssW/cssH without resize().
    if (
      Number.isFinite(cssW) &&
      Number.isFinite(cssH) &&
      cssW > 0 &&
      cssH > 0 &&
      (Math.round(cssW) !== this.cssW || Math.round(cssH) !== this.cssH)
    ) {
      this.resize(cssW, cssH, this.dpr)
    }

    // Fast path: nothing to draw (no temp/hover/anchors/cloud ring) and the
    // overlay was already empty. Avoid clearing a full DPR2 2560x1600 2D canvas
    // on every pan/zoom frame — measurable on 100k-shape interaction budgets.
    const hasCloud =
      (cloudHover && Number.isFinite(cloudHover.x) && Number.isFinite(cloudHover.y)) ||
      (Array.isArray(cloudPoints) &&
        cloudPoints.some((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y)))
    const hasOverlay = !!(tempShape || hoverShape || (Array.isArray(anchors) && anchors.length) || hasCloud)
    if (!hasOverlay) {
      if (this._hadOverlay) {
        this._clear()
        this._hadOverlay = false
      }
      this.lastRender = { temp: 0, hover: 0, anchors: 0, cloud: 0 }
      return this.lastRender
    }
    this._hadOverlay = true
    this._clear()
    const scale = cameraScale(camera)
    if (!camera || !(scale > 0)) {
      this.lastRender = { temp: 0, hover: 0, anchors: 0, cloud: 0 }
      return this.lastRender
    }

    const sw = num(strokeWidth, this.options.strokeWidth ?? 2)
    const pr = num(pointRadius, this.options.pointRadius ?? 6)
    const ar = num(anchorRadius, this.options.anchorRadius ?? 5)
    const dflt = defaultColor || this.options.defaultColor || "#FF0000"
    const brush = brushColor || this.options.brushColor || "#FF0000"
    const dpr = this.dpr
    const worldLine = 1 / scale // CSS px -> world units

    ctx.save()
    // world(image px) -> CSS -> device px. Canvas2D matrix: (a,b,c,d,e,f)
    // maps (x,y) -> (a*x + c*y + e, b*x + d*y + f); camera uses m00,m01,m10,m11.
    ctx.setTransform(
      dpr * camera.m00,
      dpr * camera.m10,
      dpr * camera.m01,
      dpr * camera.m11,
      dpr * camera.tx,
      dpr * camera.ty,
    )
    // v1/Pixi defaults: cap=butt, join=miter, miterLimit=10.  The facade can
    // pass the same style as ShapeRenderer so temp/hover previews match the
    // committed layer when the user switches to round caps/joins.
    const join = strokeJoin === "round" || strokeJoin === "bevel" ? strokeJoin : "miter"
    const cap = strokeCap === "round" ? "round" : "butt"
    ctx.lineJoin = join
    ctx.lineCap = cap
    ctx.miterLimit = Number.isFinite(Number(miterLimit)) ? Math.max(1, Number(miterLimit)) : 10

    const temp = tempShape || null
    const hover = hoverShape || null
    const same = !!(temp && hover && temp.id === hover.id)

    let drewTemp = 0
    let drewHover = 0
    const paint = (shape, branch, isHover) => {
      if (!shape) return
      paintShape(ctx, shape, {
        branch,
        isHover,
        same,
        sw,
        pr,
        ar,
        worldLine,
        dflt,
        brush,
      })
    }

    if (same) {
      paint(temp, "temp", true)
      drewTemp = 1
    } else {
      if (temp) {
        paint(temp, "temp", !!(hover && hover.id === temp.id))
        drewTemp = 1
      }
      if (hover) {
        paint(hover, "hover", true)
        drewHover = 1
      }
    }

    // ---- anchors (v1 drawAnchors: white fill, color stroke, strokeWidth+2) ----
    let anchorCount = 0
    const anchorList = Array.isArray(anchors) ? anchors : []
    if (anchorList.length) {
      const anchorColor =
        temp && temp.id
          ? temp.color || dflt
          : temp
            ? temp.color || brush
            : dflt
      for (const anchor of anchorList) {
        if (!anchor) continue
        ctx.beginPath()
        // circle path helper for anchors (anchor.x / anchor.y in world px)
        ctx.arc(anchor.x, anchor.y, Math.max(0, ar * worldLine), 0, TAU)
        ctx.lineWidth = (sw + 2) * worldLine
        ctx.strokeStyle = cssColor(anchorColor, 1)
        ctx.stroke()
        ctx.fillStyle = "rgba(255,255,255,1)"
        ctx.fill()
        anchorCount += 1
      }
    }
    ctx.restore()

    // ---- read-only cloud hover ring (screen space, crisp at any DPR) ----
    let cloudCount = 0
    const rings = []
    if (cloudHover && Number.isFinite(cloudHover.x) && Number.isFinite(cloudHover.y)) rings.push(cloudHover)
    if (Array.isArray(cloudPoints)) {
      for (const p of cloudPoints) if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) rings.push(p)
    }
    if (rings.length) {
      ctx.save()
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0) // CSS px
      ctx.lineJoin = "round"
      ctx.lineCap = "round"
      for (const ring of rings) {
        const css = ring.space === "css" || ring.screen === true
        const cx = css ? ring.x : camera.m00 * ring.x + camera.m01 * ring.y + camera.tx
        const cy = css ? ring.y : camera.m10 * ring.x + camera.m11 * ring.y + camera.ty
        if (!Number.isFinite(cx) || !Number.isFinite(cy)) continue
        const r = num(ring.radiusCss, cloudHover && ring === cloudHover ? 7 : 5.5)
        // dark halo
        ctx.beginPath()
        ctx.arc(cx, cy, r + 0.75, 0, TAU)
        ctx.lineWidth = 4.5
        ctx.strokeStyle = "rgba(0,0,0,0.55)"
        ctx.stroke()
        // crisp white ring
        ctx.beginPath()
        ctx.arc(cx, cy, r, 0, TAU)
        ctx.lineWidth = 2.25
        ctx.strokeStyle = "rgba(255,255,255,0.98)"
        ctx.stroke()
        cloudCount += 1
      }
      ctx.restore()
    }

    this.lastRender = { temp: drewTemp, hover: drewHover, anchors: anchorCount, cloud: cloudCount }
    return this.lastRender
  }

  destroy() {
    if (this._destroyed) return
    this._destroyed = true
    try {
      if (this.ctx) {
        this.ctx.setTransform(1, 0, 0, 1, 0, 0)
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
      }
    } catch {
      /* ignore */
    }
    try {
      if (this.canvas) {
        this.canvas.width = 1
        this.canvas.height = 1
        if (this.ownsCanvas && this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas)
      }
    } catch {
      /* ignore */
    }
    this.ctx = null
    this.canvas = null
    this.lastRender = null
  }
}

// ---------------------------------------------------------------------------
// Shape drawing (v1 render.js drawShape + drawShapes styling)
// ---------------------------------------------------------------------------

/**
 * @param {CanvasRenderingContext2D} ctx  already in world->device transform
 * @param {object} shape
 * @param {{branch:"temp"|"hover", isHover:boolean, same:boolean, sw:number, pr:number,
 *          ar:number, worldLine:number, dflt:string, brush:string}} o
 */
function paintShape(ctx, shape, o) {
  const { branch, isHover, same, sw, pr, ar, worldLine, dflt, brush } = o
  const color = shape.id ? shape.color || dflt : shape.color || brush
  const strokeCss = cssColor(color, 1, [255, 0, 0, 255])

  if (shape.type === "point") {
    // v1: temp point -> white fill + color stroke (pointRadius+1 if hovered);
    //     hover point -> color fill (pointRadius+1) + color stroke.
    const rCss = pr + (isHover ? 1 : 0)
    const wCss = sw + 2
    ctx.beginPath()
    ctx.arc(shape.pos[0], shape.pos[1], Math.max(0, rCss * worldLine), 0, TAU)
    ctx.lineWidth = wCss * worldLine
    ctx.strokeStyle = strokeCss
    ctx.stroke()
    if (branch === "hover") {
      ctx.fillStyle = strokeCss
    } else {
      ctx.fillStyle = "rgba(255,255,255,1)"
    }
    ctx.fill()
    return
  }

  // ---- generic path (world coordinates) ----
  const build = () => {
    ctx.beginPath()
    traceShape(ctx, shape, 1 / worldLine)
  }

  let widthCss = sw
  let fillAlpha = 0
  if (branch === "hover") {
    widthCss = sw + 1 // v1 largeStrokeWidth
    fillAlpha = 0
  } else {
    widthCss = same ? sw + 1 : sw // temp+hover same id -> large
    fillAlpha = shape.id ? 0.2 : 0 // edit existing -> 0.2; new drawing -> 0
  }

  build()
  ctx.lineWidth = Math.max(0.0001, widthCss * worldLine)
  ctx.strokeStyle = strokeCss
  ctx.stroke()
  if (fillAlpha > 0) {
    ctx.fillStyle = cssColor(color, fillAlpha, [255, 0, 0, 255])
    ctx.fill()
  }

  // v1 drawShape: an in-progress polygon (no id) also draws its closing anchor
  // at pos[0] (white fill, colored stroke of strokeWidth+2).  NB: v1's Pixi
  // path accumulation accidentally also gave the in-progress polygon this
  // anchor's white fill; 2.0 follows the task spec instead (new shape fill 0).
  if (shape.type === "polygon" && !shape.id) {
    ctx.beginPath()
    ctx.arc(shape.pos[0], shape.pos[1], Math.max(0, ar * worldLine), 0, TAU)
    ctx.lineWidth = Math.max(0.0001, (sw + 2) * worldLine)
    ctx.strokeStyle = strokeCss
    ctx.stroke()
    ctx.fillStyle = "rgba(255,255,255,1)"
    ctx.fill()
  }
}

function tracePolyline(ctx, pos, close) {
  if (!pos || pos.length < 2) return
  ctx.moveTo(pos[0], pos[1])
  for (let i = 2; i + 1 < pos.length; i += 2) ctx.lineTo(pos[i], pos[i + 1])
  if (close) ctx.closePath()
}

function traceShape(ctx, shape, scale) {
  const pos = shape.pos || []
  switch (shape.type) {
    case "rect":
      ctx.rect(pos[0], pos[1], pos[2], pos[3])
      break
    case "circle": {
      const r = Math.abs(pos[2])
      ctx.moveTo(pos[0] + r, pos[1])
      ctx.arc(pos[0], pos[1], r, 0, TAU)
      break
    }
    case "ellipse": {
      const rx = Math.abs(pos[2])
      const ry = Math.abs(pos[3])
      ctx.ellipse(pos[0], pos[1], rx, ry, 0, 0, TAU)
      break
    }
    case "polygon":
      // v1: graphics.poly(pos, !!shape.id) — only committed polygons are closed
      tracePolyline(ctx, pos, !!shape.id)
      break
    case "closed_path":
      // v1: graphics.poly(pos, !!shape.id)
      tracePolyline(ctx, pos, !!shape.id)
      break
    case "path":
      tracePolyline(ctx, pos, false)
      break
    case "line":
      tracePolyline(ctx, pos, false)
      break
    case "arrow_line": {
      // v1: shaft poly(pos,false) + arrow head poly(generateArrowPath, false)
      tracePolyline(ctx, pos, false)
      tracePolyline(ctx, generateArrowPath(shape, scale), false)
      break
    }
    default:
      break
  }
}

export default EditOverlay
