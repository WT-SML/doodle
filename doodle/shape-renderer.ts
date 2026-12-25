// Doodle — committed annotation shape layer (WebGL2).
//
// Scope: the *committed* shapes that Doodle draws as static annotations.  The
// editing layer (tempShape / hoverShape / anchors) is drawn by
// doodle/overlay.js (Canvas2D) and is NOT handled here.
//
// Supported committed shape types (v1 shape format: {id, type, pos, color}):
//   rect, circle, ellipse, line, arrow_line, point,
//   polygon, closed_path, path
//
// Stroke style (v1-aligned defaults; setStrokeStyle / getStrokeStyle):
//   join: 'miter' | 'bevel' | 'round'      default 'miter'
//   cap:  'butt'  | 'round'                default 'butt'
//   miterLimit: number (>= 1)              default 10
//   * polygon / closed_path: every vertex (incl. the closing vertex) is a join;
//     polygon/closed_path have no caps.
//   * path: interior vertices are joins; open ends use cap.
//   * line: cap at both ends (join ignored).
//   * arrow_line: shaft + 3-point arrow-head polyline [wing1, tip, wing2];
//     join applies at the tip, cap applies to the wing ends and shaft start.
//     Head geometry matches v1 generateArrowPath: axial 8.66 CSS px, half 5.
//   * miter joins that exceed miterLimit fall back to bevel (per vertex, in the
//     vertex shader, so shear/non-uniform cameras are handled exactly).
//   * round joins are drawn as capsule/disk unions (same as before).
//   * alpha < 1 strokes overlap at joins (alpha blending double-blends); v1
//     committed colors are opaque, so this is only a caveat for translucent
//     user colors.
//
// Rendering model
// ---------------
//  * rect:       inverse affine -> world offset; per-axis screen gradient gives
//                the CSS distance to the affine-mapped edges, max() -> sharp
//                miter corners.  Stroke band |d| <= halfStroke.  Any affine.
//  * circle / ellipse: inverse-affine to world normalised radial g, with a
//                screen-gradient distance d = g / |grad_screen g| -> 2 CSS px
//                stroke under arbitrary affine (shear/non-uniform/flip/rotate).
//  * line:       butt -> oriented box SDF; round -> capsule SDF.
//  * arrow_line: union SDF of shaft, two wing boxes/capsules, and the tip join
//                (miter quad / bevel triangle / round disk).
//  * point:      filled screen-space disc (radius pointRadius CSS).
//  * polygon/closed_path/path: instanced screen-space stroke geometry.
//      - butt-end edge rectangles (or capsules when join+cap are both round)
//      - miter/bevel join polygons (convex plane SDF) or round join disks
//      - round end caps as disks for open paths
//    All path instances are uploaded once and drawn in ONE instanced call.
//    Hidden + offscreen instances are collapsed in the vertex shader; hidden
//    path shapes are a range bufferSubData of the 2-byte info attribute.
//  * primitives: ONE instanced draw call; hidden + screen-AABB-offscreen
//    instances are collapsed in the vertex shader (exact per-instance AABB;
//    arrow quads are tight oriented quads around shaft+head).  Stats only:
//    a CPU pass counts instances whose conservative world bounding circle may
//    intersect the viewport (O(1) fast path when all anchors are inside an
//    axis-aligned view) -> visiblePrimitiveInstances / culledPrimitiveInstances
//    and lets the layer skip a fully-culled draw.  The GPU may draw slightly
//    fewer than `visiblePrimitiveInstances` (never more).
//  * camera: GENERAL affine world(image px) -> CSS:
//      css = (m00*x + m01*y + tx, m10*x + m11*y + ty)
//    rotation, mirror, non-uniform scale and shear are all supported.
//  * DPR: canvas backing = round(css * dpr); shaders evaluate SDFs in CSS px
//    and use aa = 1 / (device px per CSS px) -> 1 device px analytic AA ramp.
//    A 2 CSS px stroke is 2 device px at DPR1 and 4 device px at DPR2.
//  * instance layouts: primitives 24 B/instance (16 B pos + 8 B aux:
//    [kind, hidden, 0, 0, rgba]); paths 30 B/instance (16 B pos + 8 B next +
//    2 B info + 4 B color).
//  * updates: primitive add/update/remove are O(1) bufferSubData edits;
//    addShapes batches into one range per buffer.  Path add/update/remove and
//    join/cap changes rebuild the path buffers once; hidden/miterLimit do not
//    rebuild.  Camera changes never upload.
//  * WebGL context loss: preventDefault + re-init + re-upload from CPU mirrors.
//
// Public API
// ----------
//   new ShapeRenderer(canvas, { strokeWidth = 2, pointRadius = 6,
//                               join = 'miter', cap = 'butt', miterLimit = 10,
//                               strokeStyle?: {join,cap,miterLimit},
//                               defaultColor = '#FF0000' })
//   resize(cssW, cssH, dpr)
//   setCamera(cam)                  cameraFromOsd object (m00,m01,m10,m11,tx,ty)
//   setStrokeStyle({join,cap,miterLimit})  -> normalized style
//   getStrokeStyle()                -> {join,cap,miterLimit}  (+ strokeStyle getter)
//   addShape(shape) / addShapes(shapes)
//   updateShape(shape)
//   removeShape(shapeOrId) / removeShapes(shapesOrIds)
//   clear()
//   setHidden(id, hidden)
//   setStrokeWidth(px) / setPointRadius(px)
//   render()                        draws a frame, returns getStats()
//   getStats()
//   destroy()
//
// IDs may be numbers or strings (internally String(id)).
// Stats (LAST-FRAME unless noted): shapeCount / primitiveShapes / pathShapes /
// hiddenCount / hiddenPrimitiveCount / primitiveInstances (non-hidden) /
// primitiveInstancesTotal / visiblePrimitiveInstances (conservative bounding-
// circle estimate) / culledPrimitiveInstances (non-hidden minus visible) /
// pathInstancesTotal (edges+joins+caps) / pathEdgeInstancesTotal /
// pathJoinInstancesTotal / pathInstances (= visible, shape-level AABB estimate)
// / pathVertices / pathShapesDrawn / visiblePathInstances / visiblePathShapes /
// culledPathInstances / hiddenPathInstances / drawCalls / lastRenderMs.
// GPU culling is exact per instance; path visible stats are conservative
// shape-level AABB sums (a partially visible shape contributes all its
// instances).  bufferUploads / bytesUploaded / pathRebuilds are cumulative.

import { colorToRgba } from "./color.ts"
import {
  AA_PAD,
  ARROW_HEAD_AXIAL,
  ARROW_HEAD_HALF,
  ARROW_HEAD_REACH,
  PRIM_INSTANCE_BYTES,
  PATH_INSTANCE_BYTES,
  DEFAULT_COLOR,
  DEFAULT_STROKE_STYLE,
  normalizeStrokeStyle,
  styleEquals,
  keyOf,
  isPrimitiveType,
  isPathType,
  shapeToPrimitive,
  extractPath,
  roundPathCorners,
  pathInstanceCount,
  writePathShape,
  readCamera,
  worldViewBounds,
  boundsIntersect,
} from "./shape-utils.ts"
import type { StrokeCap, StrokeJoin, StrokeStyleInput } from "./shape-utils.ts"

// ---------------------------------------------------------------------------
// GLSL — primitive layer (rect / circle / ellipse / line / arrow_line / point)
// ---------------------------------------------------------------------------

const PRIM_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec4 aP0;   // v1 pos (x,y,w,h | cx,cy,r,_ | cx,cy,rx,ry | ax,ay,bx,by | cx,cy,_,_)
layout(location = 1) in vec2 aInfo; // kind, hidden (u8 -> float)
layout(location = 2) in vec4 aColor;

uniform vec2 uM0;       // row 0 of camera: css.x = dot(uM0, world) + uT.x
uniform vec2 uM1;       // row 1 of camera: css.y = dot(uM1, world) + uT.y
uniform vec2 uT;
uniform vec2 uViewport; // CSS px
uniform float uHalfStroke;  // CSS px
uniform float uPointRadius; // CSS px
uniform float uMiterLimit;
uniform float uJoinMode;    // 0 miter, 1 bevel, 2 round
uniform float uCapRound;    // 0 butt, 1 round

out vec2 vCss;
flat out vec4 vA;
flat out vec4 vB;
flat out vec4 vColor;
flat out float vKind;

const float HEAD_AXIAL = ${ARROW_HEAD_AXIAL.toFixed(2)};
const float HEAD_HALF = ${ARROW_HEAD_HALF.toFixed(2)};
const float HEAD_REACH = ${ARROW_HEAD_REACH.toFixed(2)};
const float AA_PAD = ${AA_PAD.toFixed(2)};

vec2 toCss(vec2 w) { return vec2(dot(uM0, w), dot(uM1, w)) + uT; }

void main() {
  float kind = aInfo.x;
  if (aInfo.y > 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vKind = kind;
    return;
  }
  float hs = uHalfStroke;
  float pad = hs + AA_PAD;
  vec2 c01 = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1));
  vec2 p;
  vec4 va = vec4(0.0);
  vec4 vb = vec4(0.0);
  float outKind = kind;

  if (kind < 0.5) {
    // rect: exact affine image = convex quad from the 4 world corners.
    vec2 cw = aP0.xy + aP0.zw * 0.5;
    vec2 hw = abs(aP0.zw) * 0.5;
    vec2 c = toCss(cw);
    // exact screen AABB of the transformed rectangle
    vec2 ex = vec2(abs(uM0.x) * hw.x + abs(uM0.y) * hw.y,
                   abs(uM1.x) * hw.x + abs(uM1.y) * hw.y);
    vec2 lo = c - ex - pad;
    vec2 hi = c + ex + pad;
    if (lo.x > uViewport.x || hi.x < 0.0 || lo.y > uViewport.y || hi.y < 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vKind = kind;
      return;
    }
    p = mix(lo, hi, c01);
    // screen centre + WORLD half extents; the fragment shader transforms the
    // pixel back to world space (inverse affine) and normalises each axis by
    // its screen gradient -> exact quad stroke band, O(1) math, any affine.
    va = vec4(c, hw.x, hw.y);
    outKind = 0.0;
  } else if (kind < 1.5) {
    // circle / ellipse: affine image is an ellipse; AABB via the support function.
    vec2 c = toCss(aP0.xy);
    float rx = aP0.z;
    float ry = aP0.w;
    vec2 ex = vec2(sqrt((uM0.x * rx) * (uM0.x * rx) + (uM0.y * ry) * (uM0.y * ry)),
                   sqrt((uM1.x * rx) * (uM1.x * rx) + (uM1.y * ry) * (uM1.y * ry)));
    vec2 lo = c - ex - pad;
    vec2 hi = c + ex + pad;
    if (lo.x > uViewport.x || hi.x < 0.0 || lo.y > uViewport.y || hi.y < 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vKind = kind;
      return;
    }
    p = mix(lo, hi, c01);
    va = vec4(c, rx, ry); // screen center + WORLD radii (inverse affine in FS)
    outKind = 1.0;
  } else if (kind < 2.5) {
    // line: screen-space endpoints; butt box or round capsule
    vec2 a = toCss(aP0.xy);
    vec2 b = toCss(aP0.zw);
    vec2 lo = min(a, b) - pad;
    vec2 hi = max(a, b) + pad;
    if (lo.x > uViewport.x || hi.x < 0.0 || lo.y > uViewport.y || hi.y < 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vKind = kind;
      return;
    }
    vec2 d = b - a;
    float len = length(d);
    vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
    vec2 nrm = vec2(-dir.y, dir.x);
    float alongPad = (uCapRound > 0.5 ? hs : 0.0) + AA_PAD;
    float along = mix(-alongPad, len + alongPad, c01.x);
    float across = mix(-(hs + pad), hs + pad, c01.y);
    p = a + dir * along + nrm * across;
    va = vec4(a, b);
    vb = vec4(dir, len, 0.0);
    outKind = 2.0;
  } else if (kind < 3.5) {
    // arrow_line: shaft + (wing1 -> tip -> wing2) head; constant CSS geometry.
    vec2 a = toCss(aP0.xy);
    vec2 b = toCss(aP0.zw);
    float miterReach = (uJoinMode < 0.5) ? uMiterLimit * hs : 0.0;
    float reach = max(HEAD_REACH + hs, miterReach) + AA_PAD;
    vec2 lo = min(a, b) - reach;
    vec2 hi = max(a, b) + reach;
    if (lo.x > uViewport.x || hi.x < 0.0 || lo.y > uViewport.y || hi.y < 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vKind = kind;
      return;
    }
    // Tight ORIENTED quad around the shaft + head (instead of the huge AABB):
    // along: a's start cap .. b + miter/round tip; across: wing half + stroke.
    vec2 ab = b - a;
    float len = length(ab);
    vec2 dir = len > 1e-4 ? ab / len : vec2(1.0, 0.0);
    vec2 nrm = vec2(-dir.y, dir.x);
    vec2 mid = (a + b) * 0.5;
    float startPad = (uCapRound > 0.5 ? hs : 0.0) + AA_PAD;
    float endPad = max((uJoinMode < 0.5) ? uMiterLimit * hs : 0.0, hs) + AA_PAD;
    float acrossPad = HEAD_HALF + hs + AA_PAD;
    float along = mix(-len * 0.5 - startPad, len * 0.5 + endPad, c01.x);
    float across = mix(-acrossPad, acrossPad, c01.y);
    p = mid + dir * along + nrm * across;
    va = vec4(a, b);
    vb = vec4(dir, len, 0.0);
    outKind = 3.0;
  } else {
    // point: filled screen-space disc, radius pointRadius CSS.
    vec2 c = toCss(aP0.xy);
    float r = uPointRadius;
    vec2 lo = c - vec2(r + AA_PAD);
    vec2 hi = c + vec2(r + AA_PAD);
    if (lo.x > uViewport.x || hi.x < 0.0 || lo.y > uViewport.y || hi.y < 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vKind = kind;
      return;
    }
    p = mix(lo, hi, c01);
    va = vec4(c, r, r);
    outKind = 4.0;
  }

  vCss = p;
  vA = va;
  vB = vb;
  vColor = aColor;
  vKind = outKind;
  gl_Position = vec4(p.x / uViewport.x * 2.0 - 1.0, 1.0 - p.y / uViewport.y * 2.0, 0.0, 1.0);
}
`

const PRIM_FRAG = `#version 300 es
precision highp float;

in vec2 vCss;
flat in vec4 vA;
flat in vec4 vB;
flat in vec4 vColor;
flat in float vKind;

uniform float uDpr;
uniform float uHalfStroke;
uniform float uMiterLimit;
uniform float uJoinMode; // 0 miter, 1 bevel, 2 round
uniform float uCapRound; // 0 butt, 1 round
uniform vec2 uM0;        // row 0 of camera (world -> CSS)
uniform vec2 uM1;        // row 1 of camera
uniform vec2 uInv0;      // inverse 2x2 row 0: world.x = dot(uInv0, screenDelta)
uniform vec2 uInv1;      // inverse 2x2 row 1
uniform vec2 uRectIG;    // (1/|grad_screen world.x|, 1/|grad_screen world.y|) for rects

out vec4 outColor;

const float HEAD_AXIAL = ${ARROW_HEAD_AXIAL.toFixed(2)};
const float HEAD_HALF = ${ARROW_HEAD_HALF.toFixed(2)};
const float HEAD_REACH = ${ARROW_HEAD_REACH.toFixed(2)};

float cross2(vec2 a, vec2 b) { return a.x * b.y - a.y * b.x; }

float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
  return length(pa - ba * h);
}

float sdBox2(vec2 p, vec2 halfSize) {
  vec2 q = abs(p) - halfSize;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
}

// Oriented butt-ended box around the segment a->b (half width hs).
float sdSegmentBox(vec2 p, vec2 a, vec2 b, float hs) {
  vec2 t = b - a;
  float l = length(t);
  vec2 u = l > 1e-4 ? t / l : vec2(1.0, 0.0);
  vec2 n = vec2(-u.y, u.x);
  vec2 r = p - a;
  return sdBox2(vec2(dot(r, u) - l * 0.5, dot(r, n)), vec2(l * 0.5, hs));
}

// Signed plane distance for one edge; outward = right normal when sgn > 0.
float planeEdge(vec2 p, vec2 a, vec2 b, float sgn) {
  vec2 t = b - a;
  float l = length(t);
  if (l < 1e-6) return -1e9;
  vec2 n = sgn > 0.0 ? vec2(t.y, -t.x) / l : vec2(-t.y, t.x) / l;
  return dot(n, p - a);
}

// Convex-polygon pseudo-SDF (max outward plane distance): exact zero set, unit
// gradient near every edge -> correct 1-device-px AA band; miter corners are
// naturally sharp.  Positive outside, negative inside.
float sdConvex4(vec2 p, vec2 a, vec2 b, vec2 c, vec2 d) {
  float area = cross2(b - a, c - a) + cross2(c - a, d - a);
  float sgn = area >= 0.0 ? 1.0 : -1.0;
  float dist = planeEdge(p, a, b, sgn);
  dist = max(dist, planeEdge(p, b, c, sgn));
  dist = max(dist, planeEdge(p, c, d, sgn));
  dist = max(dist, planeEdge(p, d, a, sgn));
  return dist;
}

float sdTriangle(vec2 p, vec2 a, vec2 b, vec2 c) {
  float area = cross2(b - a, c - a);
  float sgn = area >= 0.0 ? 1.0 : -1.0;
  float dist = planeEdge(p, a, b, sgn);
  dist = max(dist, planeEdge(p, b, c, sgn));
  dist = max(dist, planeEdge(p, c, a, sgn));
  return dist;
}

// Specialised join SDFs: the two base edges (a->b, d->a / c->a) have length
// uHalfStroke, so only the miter arms (2) / bevel hypotenuse (1) need a sqrt.
float sdJoinMiter(vec2 p, vec2 a, vec2 b, vec2 c, vec2 d) {
  float area = cross2(b - a, c - a) + cross2(c - a, d - a);
  float sg = area >= 0.0 ? 1.0 : -1.0;
  float hs = max(uHalfStroke, 1e-6);
  vec2 t0 = b - a;
  float dist = dot(vec2(t0.y, -t0.x) * (sg / hs), p - a);
  vec2 e1 = c - b;
  float l1 = length(e1);
  dist = max(dist, dot(vec2(e1.y, -e1.x) * (sg / max(l1, 1e-6)), p - b));
  vec2 e2 = d - c;
  float l2 = length(e2);
  dist = max(dist, dot(vec2(e2.y, -e2.x) * (sg / max(l2, 1e-6)), p - c));
  vec2 t3 = a - d;
  dist = max(dist, dot(vec2(t3.y, -t3.x) * (sg / hs), p - d));
  return dist;
}

float sdJoinBevel(vec2 p, vec2 a, vec2 b, vec2 c) {
  float area = cross2(b - a, c - a);
  float sg = area >= 0.0 ? 1.0 : -1.0;
  float hs = max(uHalfStroke, 1e-6);
  vec2 t0 = b - a;
  float dist = dot(vec2(t0.y, -t0.x) * (sg / hs), p - a);
  vec2 e1 = c - b;
  float l1 = length(e1);
  dist = max(dist, dot(vec2(e1.y, -e1.x) * (sg / max(l1, 1e-6)), p - b));
  vec2 t2 = a - c;
  dist = max(dist, dot(vec2(t2.y, -t2.x) * (sg / hs), p - c));
  return dist;
}

void main() {
  int k = int(vKind + 0.5);
  float hs = uHalfStroke;
  float aa = 1.0 / uDpr;
  float cov = 0.0;
  vec2 rel = vCss - vA.xy;

  if (k == 0) {
    // rect: inverse affine -> world offset; slight rounded corners with a
    // screen-constant radius (2.5 CSS px, does not grow when zooming in).
    // The world distance is scaled by the screen-space length of the SDF
    // gradient, so straight edges stay exact under rotation / mirror / shear.
    vec2 q = vec2(uInv0.x * rel.x + uInv0.y * rel.y, uInv1.x * rel.x + uInv1.y * rel.y);
    float sx = length(vec2(uM0.x, uM1.x));
    float sy = length(vec2(uM0.y, uM1.y));
    float rr = min(2.5 / max(0.5 * (sx + sy), 1e-6), min(vA.z, vA.w));
    vec2 dq = abs(q) - (vA.zw - rr);
    vec2 dqc = max(dq, 0.0);
    float dW = length(dqc) + min(max(dq.x, dq.y), 0.0) - rr;
    vec2 gdir;
    if (dqc.x > 0.0 || dqc.y > 0.0) {
      gdir = normalize(vec2((q.x >= 0.0 ? 1.0 : -1.0) * dqc.x, (q.y >= 0.0 ? 1.0 : -1.0) * dqc.y));
    } else {
      gdir = dq.x >= dq.y ? vec2(q.x >= 0.0 ? 1.0 : -1.0, 0.0) : vec2(0.0, q.y >= 0.0 ? 1.0 : -1.0);
    }
    float d = dW * length(vec2(dot(uM0, gdir), dot(uM1, gdir)));
    if (hs > 0.0) cov = clamp(0.5 - (abs(d) - hs) / aa, 0.0, 1.0);
  } else if (k == 1) {
    // ellipse/circle: inverse affine -> world normalised gradient distance
    vec2 ab = vA.zw;
    float rx = max(ab.x, 1e-4);
    float ry = max(ab.y, 1e-4);
    vec2 q = vec2(uInv0.x * rel.x + uInv0.y * rel.y, uInv1.x * rel.x + uInv1.y * rel.y);
    vec2 s = vec2(q.x / rx, q.y / ry);
    float rho = length(s);
    if (rho > 1e-5 && hs > 0.0) {
      // d = g / |grad_screen g|, computed as (rho-1)*rho / |Minv^T * (q/r^2)|
      vec2 q2 = vec2(q.x / (rx * rx), q.y / (ry * ry));
      vec2 h = vec2(uInv0.x * q2.x + uInv1.x * q2.y, uInv0.y * q2.x + uInv1.y * q2.y);
      float d = (rho - 1.0) * rho / max(length(h), 1e-9);
      cov = clamp(0.5 - (abs(d) - hs) / aa, 0.0, 1.0);
    }
  } else if (k == 2) {
    // line
    if (hs > 0.0) {
      vec2 a = vA.xy;
      vec2 b = vA.zw;
      if (uCapRound > 0.5) {
        cov = clamp(0.5 - (sdSegment(vCss, a, b) - hs) / aa, 0.0, 1.0);
      } else {
        vec2 dir = vB.xy;
        float len = vB.z;
        vec2 nrm = vec2(-dir.y, dir.x);
        vec2 r = vCss - a;
        float d = sdBox2(vec2(dot(r, dir) - len * 0.5, dot(r, nrm)), vec2(len * 0.5, hs));
        cov = clamp(0.5 - d / aa, 0.0, 1.0);
      }
    }
  } else if (k == 3) {
    // arrow_line: shaft + wing boxes + tip join (+ round caps)
    if (hs > 0.0) {
      vec2 a = vA.xy;
      vec2 b = vA.zw;
      vec2 dir = vB.xy;
      float len = vB.z;
      vec2 nrm = vec2(-dir.y, dir.x);
      vec2 w1 = b - dir * HEAD_AXIAL - nrm * HEAD_HALF;
      vec2 w2 = b - dir * HEAD_AXIAL + nrm * HEAD_HALF;
      // |b - w1| = |w2 - b| = HEAD_REACH (10) exactly -> unit directions w/o sqrt
      vec2 u1 = (b - w1) * (1.0 / HEAD_REACH);
      vec2 u2 = (w2 - b) * (1.0 / HEAD_REACH);
      vec2 nn1 = vec2(-u1.y, u1.x);
      vec2 nn2 = vec2(-u2.y, u2.x);

      float dmin;
      if (uCapRound > 0.5) dmin = sdSegment(vCss, a, b) - hs;
      else {
        vec2 r = vCss - a;
        dmin = sdBox2(vec2(dot(r, dir) - len * 0.5, dot(r, nrm)), vec2(len * 0.5, hs));
      }

      // wing rectangles (butt ends, half length 5) — join polygon fills the tip
      {
        vec2 r = vCss - w1;
        dmin = min(dmin, sdBox2(vec2(dot(r, u1) - 5.0, dot(r, nn1)), vec2(5.0, hs)));
      }
      {
        vec2 r = vCss - b;
        dmin = min(dmin, sdBox2(vec2(dot(r, u2) - 5.0, dot(r, nn2)), vec2(5.0, hs)));
      }

      if (uJoinMode > 1.5) {
        dmin = min(dmin, length(vCss - b) - hs);
      } else {
        float cr = u1.x * u2.y - u1.y * u2.x;
        vec2 n1 = cr > 0.0 ? vec2(u1.y, -u1.x) : vec2(-u1.y, u1.x);
        vec2 n2 = cr > 0.0 ? vec2(u2.y, -u2.x) : vec2(-u2.y, u2.x);
        float dn = dot(n1, n2);
        vec2 pA = b + n1 * hs;
        vec2 pB = b + n2 * hs;
        float cosHalf = sqrt(max(0.5 * (1.0 + dn), 1e-8));
        float ratio = 1.0 / cosHalf;
        bool useMiter = (uJoinMode < 0.5) && (ratio <= uMiterLimit);
        if (useMiter) {
          vec2 M = b + (n1 + n2) * hs / max(1.0 + dn, 1e-3);
          dmin = min(dmin, sdJoinMiter(vCss, b, pA, M, pB));
        } else {
          dmin = min(dmin, sdJoinBevel(vCss, b, pA, pB));
        }
      }

      if (uCapRound > 0.5) {
        dmin = min(dmin, min(length(vCss - w1) - hs, length(vCss - w2) - hs));
      }
      cov = clamp(0.5 - dmin / aa, 0.0, 1.0);
    }
  } else {
    // point: filled screen-space disc
    float d = length(rel) - vA.z;
    cov = clamp(0.5 - d / aa, 0.0, 1.0);
  }

  if (cov < 0.002) discard;
  float a = vColor.a * cov;
  outColor = vec4(vColor.rgb * a, a); // premultiplied RGBA
}
`

// ---------------------------------------------------------------------------
// GLSL — path layer (one instanced quad per edge / join / disk)
// ---------------------------------------------------------------------------

const PATH_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec4 aP0;   // edge: a.xy,b.zw | join: prev.xy,cur.zw | disk: c.xy
layout(location = 1) in vec2 aNext; // join: next.xy
layout(location = 2) in vec2 aInfo; // kind, hidden
layout(location = 3) in vec4 aColor;

uniform vec2 uM0;
uniform vec2 uM1;
uniform vec2 uT;
uniform vec2 uViewport;
uniform float uHalfStroke;
uniform float uMiterLimit;
uniform float uJoinMode; // 0 miter, 1 bevel, 2 round

out vec2 vCss;
flat out vec4 vA;
flat out vec4 vB;
flat out vec4 vColor;
flat out float vKind;
flat out vec4 vD;

const float AA_PAD = ${AA_PAD.toFixed(2)};

vec2 toCss(vec2 w) { return vec2(dot(uM0, w), dot(uM1, w)) + uT; }

void main() {
  float kind = aInfo.x;
  if (aInfo.y > 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vKind = kind;
    return;
  }
  vec2 c01 = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1));
  float hs = uHalfStroke;
  float pad = hs + AA_PAD;
  vec2 p;

  if (kind < 1.5) {
    // edge rectangle (kind 0) / capsule (kind 1)
    vec2 a = toCss(aP0.xy);
    vec2 b = toCss(aP0.zw);
    float reach = hs + AA_PAD;
    vec2 lo = min(a, b) - reach;
    vec2 hi = max(a, b) + reach;
    if (lo.x > uViewport.x || hi.x < 0.0 || lo.y > uViewport.y || hi.y < 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vKind = kind;
      return;
    }
    vec2 d = b - a;
    float len = length(d);
    vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
    vec2 nrm = vec2(-dir.y, dir.x);
    // Butt rectangle: the band ends exactly at the endpoints, so the quad only
    // needs AA_PAD past each end (round capsules extend hs further).
    float alongPad = kind < 0.5 ? AA_PAD : (hs + AA_PAD);
    float along = mix(-alongPad, len + alongPad, c01.x);
    float across = mix(-(hs + AA_PAD), hs + AA_PAD, c01.y);
    p = a + dir * along + nrm * across;
    vCss = p;
    vA = vec4(a, b);
    vB = vec4(0.0);
    vD = vec4(dir, len, 0.0);
    vKind = kind;
    vColor = aColor;
    gl_Position = vec4(p.x / uViewport.x * 2.0 - 1.0, 1.0 - p.y / uViewport.y * 2.0, 0.0, 1.0);
    return;
  }

  if (kind < 2.5) {
    // disk (round join / round cap)
    vec2 c = toCss(aP0.xy);
    float r = hs + pad;
    if (c.x + r < 0.0 || c.x - r > uViewport.x || c.y + r < 0.0 || c.y - r > uViewport.y) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vKind = kind;
      return;
    }
    p = c + (c01 * 2.0 - 1.0) * r;
    vCss = p;
    vA = vec4(c, hs, 0.0);
    vB = vec4(0.0);
    vD = vec4(0.0);
    vKind = 2.0;
    vColor = aColor;
    gl_Position = vec4(p.x / uViewport.x * 2.0 - 1.0, 1.0 - p.y / uViewport.y * 2.0, 0.0, 1.0);
    return;
  }

  // join (miter or bevel; miter limit decided in screen space)
  vec2 prev = toCss(aP0.xy);
  vec2 cur = toCss(aP0.zw);
  vec2 next = toCss(aNext.xy);
  vec2 d1 = cur - prev;
  vec2 d2 = next - cur;
  float l1 = length(d1);
  float l2 = length(d2);
  vec2 u1 = l1 > 1e-5 ? d1 / l1 : vec2(1.0, 0.0);
  vec2 u2 = l2 > 1e-5 ? d2 / l2 : vec2(1.0, 0.0);
  float cr = u1.x * u2.y - u1.y * u2.x;
  float dt = dot(u1, u2);
  if (abs(cr) < 1e-5 && dt > 0.0) {
    // straight in screen space: butt ends meet; nothing to fill
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vKind = 3.0;
    return;
  }
  if (dt < -0.99) {
    // hairpin: fall back to a round join disk
    float rr = hs + pad;
    if (cur.x + rr < 0.0 || cur.x - rr > uViewport.x || cur.y + rr < 0.0 || cur.y - rr > uViewport.y) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vKind = 2.0;
      return;
    }
    p = cur + (c01 * 2.0 - 1.0) * rr;
    vCss = p;
    vA = vec4(cur, hs, 0.0);
    vB = vec4(0.0);
    vD = vec4(0.0);
    vKind = 2.0;
    vColor = aColor;
    gl_Position = vec4(p.x / uViewport.x * 2.0 - 1.0, 1.0 - p.y / uViewport.y * 2.0, 0.0, 1.0);
    return;
  }
  vec2 n1 = cr > 0.0 ? vec2(u1.y, -u1.x) : vec2(-u1.y, u1.x);
  vec2 n2 = cr > 0.0 ? vec2(u2.y, -u2.x) : vec2(-u2.y, u2.x);
  float dn = dot(n1, n2);
  vec2 pA = cur + n1 * hs;
  vec2 pB = cur + n2 * hs;
  float cosHalf = sqrt(max(0.5 * (1.0 + dn), 1e-8));
  float ratio = 1.0 / cosHalf;
  bool useMiter = (uJoinMode < 0.5) && (ratio <= uMiterLimit);
  vec2 M = cur;
  if (useMiter) {
    M = cur + (n1 + n2) * hs / max(1.0 + dn, 1e-3);
  }
  // Tight screen AABB of the join polygon (+ AA_PAD) — a long miter spike only
  // covers its actual (thin) area instead of a big square around the vertex.
  vec2 lo = min(min(cur, pA), pB);
  vec2 hi = max(max(cur, pA), pB);
  if (useMiter) {
    lo = min(lo, M);
    hi = max(hi, M);
  }
  lo -= AA_PAD;
  hi += AA_PAD;
  if (lo.x > uViewport.x || hi.x < 0.0 || lo.y > uViewport.y || hi.y < 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vKind = useMiter ? 4.0 : 3.0;
    return;
  }
  p = mix(lo, hi, c01);
  vCss = p;
  if (useMiter) {
    vA = vec4(pA, M);
    vB = vec4(pB, cur);
    vKind = 4.0;
  } else {
    vA = vec4(pA, cur);
    vB = vec4(pB, 0.0, 0.0);
    vKind = 3.0;
  }
  vD = vec4(0.0);
  vColor = aColor;
  gl_Position = vec4(p.x / uViewport.x * 2.0 - 1.0, 1.0 - p.y / uViewport.y * 2.0, 0.0, 1.0);
}
`

const PATH_FRAG = `#version 300 es
precision highp float;

in vec2 vCss;
flat in vec4 vA;
flat in vec4 vB;
flat in vec4 vColor;
flat in float vKind;
flat in vec4 vD;

uniform float uDpr;
uniform float uHalfStroke;
out vec4 outColor;

float cross2(vec2 a, vec2 b) { return a.x * b.y - a.y * b.x; }

float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
  return length(pa - ba * h);
}

float sdBox2(vec2 p, vec2 halfSize) {
  vec2 q = abs(p) - halfSize;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
}

float planeEdge(vec2 p, vec2 a, vec2 b, float sgn) {
  vec2 t = b - a;
  float l = length(t);
  if (l < 1e-6) return -1e9;
  vec2 n = sgn > 0.0 ? vec2(t.y, -t.x) / l : vec2(-t.y, t.x) / l;
  return dot(n, p - a);
}

float sdConvex4(vec2 p, vec2 a, vec2 b, vec2 c, vec2 d) {
  float area = cross2(b - a, c - a) + cross2(c - a, d - a);
  float sgn = area >= 0.0 ? 1.0 : -1.0;
  float dist = planeEdge(p, a, b, sgn);
  dist = max(dist, planeEdge(p, b, c, sgn));
  dist = max(dist, planeEdge(p, c, d, sgn));
  dist = max(dist, planeEdge(p, d, a, sgn));
  return dist;
}

float sdTriangle(vec2 p, vec2 a, vec2 b, vec2 c) {
  float area = cross2(b - a, c - a);
  float sgn = area >= 0.0 ? 1.0 : -1.0;
  float dist = planeEdge(p, a, b, sgn);
  dist = max(dist, planeEdge(p, b, c, sgn));
  dist = max(dist, planeEdge(p, c, a, sgn));
  return dist;
}

// Specialised join SDFs: the two base edges (a->b, d->a / c->a) have length
// uHalfStroke, so only the miter arms (2) / bevel hypotenuse (1) need a sqrt.
float sdJoinMiter(vec2 p, vec2 a, vec2 b, vec2 c, vec2 d) {
  float area = cross2(b - a, c - a) + cross2(c - a, d - a);
  float sg = area >= 0.0 ? 1.0 : -1.0;
  float hs = max(uHalfStroke, 1e-6);
  vec2 t0 = b - a;
  float dist = dot(vec2(t0.y, -t0.x) * (sg / hs), p - a);
  vec2 e1 = c - b;
  float l1 = length(e1);
  dist = max(dist, dot(vec2(e1.y, -e1.x) * (sg / max(l1, 1e-6)), p - b));
  vec2 e2 = d - c;
  float l2 = length(e2);
  dist = max(dist, dot(vec2(e2.y, -e2.x) * (sg / max(l2, 1e-6)), p - c));
  vec2 t3 = a - d;
  dist = max(dist, dot(vec2(t3.y, -t3.x) * (sg / hs), p - d));
  return dist;
}

float sdJoinBevel(vec2 p, vec2 a, vec2 b, vec2 c) {
  float area = cross2(b - a, c - a);
  float sg = area >= 0.0 ? 1.0 : -1.0;
  float hs = max(uHalfStroke, 1e-6);
  vec2 t0 = b - a;
  float dist = dot(vec2(t0.y, -t0.x) * (sg / hs), p - a);
  vec2 e1 = c - b;
  float l1 = length(e1);
  dist = max(dist, dot(vec2(e1.y, -e1.x) * (sg / max(l1, 1e-6)), p - b));
  vec2 t2 = a - c;
  dist = max(dist, dot(vec2(t2.y, -t2.x) * (sg / hs), p - c));
  return dist;
}

void main() {
  if (uHalfStroke <= 0.0) discard;
  int k = int(vKind + 0.5);
  float hs = uHalfStroke;
  float aa = 1.0 / uDpr;
  float d;

  if (k == 0) {
    // butt-end edge rectangle
    vec2 a = vA.xy;
    vec2 u = vD.xy;
    float len = vD.z;
    vec2 n = vec2(-u.y, u.x);
    vec2 r = vCss - a;
    d = sdBox2(vec2(dot(r, u) - len * 0.5, dot(r, n)), vec2(len * 0.5, hs));
  } else if (k == 1) {
    d = sdSegment(vCss, vA.xy, vA.zw) - hs;
  } else if (k == 2) {
    d = length(vCss - vA.xy) - vA.z;
  } else if (k == 3) {
    // bevel triangle: [cur, pA, pB]
    d = sdJoinBevel(vCss, vA.zw, vA.xy, vB.xy);
  } else {
    // miter quad: [cur, pA, M, pB]
    d = sdJoinMiter(vCss, vB.zw, vA.xy, vA.zw, vB.xy);
  }

  float cov = clamp(0.5 - d / aa, 0.0, 1.0);
  if (cov < 0.002) discard;
  float a = vColor.a * cov;
  outColor = vec4(vColor.rgb * a, a);
}
`

const PRIM_UNIFORMS = [
  "uM0", "uM1", "uT", "uViewport", "uHalfStroke", "uPointRadius", "uMiterLimit", "uJoinMode", "uCapRound",
  "uDpr", "uInv0", "uInv1", "uRectIG",
]
const PATH_UNIFORMS = ["uM0", "uM1", "uT", "uViewport", "uHalfStroke", "uMiterLimit", "uJoinMode", "uDpr"]

const IDENTITY_CAMERA = { m00: 1, m01: 0, m10: 0, m11: 1, tx: 0, ty: 0 }
const JOIN_MODE = { miter: 0, bevel: 1, round: 2 }

function round3(x) {
  return Math.round(x * 1000) / 1000
}

function compileShader(gl, type, src) {
  const sh = gl.createShader(type)
  gl.shaderSource(sh, src)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh)
    gl.deleteShader(sh)
    throw new Error("ShapeRenderer shader compile failed: " + log)
  }
  return sh
}

function linkProgram(gl, vsSrc, fsSrc, uniformNames) {
  const prog = gl.createProgram()
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc)
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog)
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    gl.deleteProgram(prog)
    throw new Error("ShapeRenderer program link failed: " + log)
  }
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  const u = {}
  for (const n of uniformNames) u[n] = gl.getUniformLocation(prog, n)
  return { prog, u }
}

export interface ShapeRendererOptions {
  strokeWidth?: number
  pointRadius?: number
  defaultColor?: string
  strokeStyle?: StrokeStyleInput | null
  join?: StrokeJoin
  cap?: StrokeCap
  miterLimit?: number
  [key: string]: any
}

export class ShapeRenderer {
  /**
   * The renderer keeps a large amount of internal GPU/state bookkeeping whose
   * shape is an implementation detail; the public surface is the methods
   * below.  The index signature keeps those internal mirrors accessible while
   * the constructor options and public methods stay typed.
   */
  [key: string]: any

  declare canvas: HTMLCanvasElement
  declare gl: WebGL2RenderingContext

  constructor(canvas: HTMLCanvasElement, options: ShapeRendererOptions = {}) {
    if (!canvas) throw new Error("ShapeRenderer: a canvas is required")
    this.canvas = canvas
    this._options = options
    const sw = Number(options.strokeWidth)
    const pr = Number(options.pointRadius)
    this._strokeWidth = Number.isFinite(sw) ? Math.max(0, sw) : 2
    this._pointRadius = Number.isFinite(pr) ? Math.max(0, pr) : 6
    this._halfStroke = this._strokeWidth / 2
    this._defaultColor = options.defaultColor || DEFAULT_COLOR

    const styleRaw = { ...(options.strokeStyle && typeof options.strokeStyle === "object" ? options.strokeStyle : {}) }
    if (options.join !== undefined) styleRaw.join = options.join
    if (options.cap !== undefined) styleRaw.cap = options.cap
    if (options.miterLimit !== undefined) styleRaw.miterLimit = options.miterLimit
    this._style = normalizeStrokeStyle(styleRaw, DEFAULT_STROKE_STYLE)
    this._join = this._style.join
    this._cap = this._style.cap
    this._miterLimit = this._style.miterLimit

    this._cssW = 0
    this._cssH = 0
    this._dpr = 1
    this._pixelRatio = 1
    this._cam = readCamera(IDENTITY_CAMERA)

    // shape state
    this._shapes = new Map() // key -> record
    this._slotToRecord = [] // primitive slot -> record (dense 0..primCount-1)
    this._primCount = 0
    this._pathRecords = [] // path shapes in insertion order (contiguous instance ranges)
    this._hiddenCount = 0
    this._hiddenPrimCount = 0

    // primitive GPU mirrors / capacity: 24 B per instance
    this._primCap = 0
    this._primPos = new Float32Array(0) // 4 floats: x0,y0,x1,y1
    this._primAux = new Uint8Array(0) // 8 bytes: kind, hidden, 0, 0, r, g, b, a
    // CPU-only conservative bounding circles (cx, cy, R world) for cheap
    // viewport-visibility statistics; never uploaded to the GPU.
    this._primCircle = new Float32Array(0)
    this._primCirclesDirty = false
    this._primAnchorBounds = null // [minX,minY,maxX,maxY] of interior anchors (world)
    this._hiddenPathInstTotal = 0

    // path GPU mirrors / capacity: 30 B per instance
    this._pathCap = 0
    this._pathPos = new Float32Array(0) // 4 floats: a.xy,b.zw | prev.xy,cur.zw | c.xy
    this._pathNext = new Float32Array(0) // 2 floats: next.xy
    this._pathInfo = new Uint8Array(0) // 2 bytes: kind, hidden
    this._pathColor = new Uint8Array(0) // 4 bytes: rgba
    this._pathInstCount = 0
    this._pathEdgeInstTotal = 0
    this._pathJoinInstTotal = 0

    // accounting
    this._bufferUploads = 0
    this._bytesUploaded = 0
    this._pathRebuilds = 0
    this._lastPathRebuildMs = 0
    this._contextLost = false
    this._destroyed = false
    this._stats = {
      shapeCount: 0,
      primitiveShapes: 0,
      pathShapes: 0,
      hiddenCount: 0,
      hiddenPrimitiveCount: 0,
      primitiveInstances: 0,
      primitiveInstancesTotal: 0,
      visiblePrimitiveInstances: 0,
      culledPrimitiveInstances: 0,
      pathInstances: 0,
      pathVertices: 0,
      pathInstancesTotal: 0,
      pathEdgeInstancesTotal: 0,
      pathJoinInstancesTotal: 0,
      pathShapesDrawn: 0,
      visiblePathInstances: 0,
      visiblePathShapes: 0,
      culledPathInstances: 0,
      hiddenPathInstances: 0,
      drawCalls: 0,
      gpuBytes: 0,
      bufferUploads: 0,
      bytesUploaded: 0,
      lastRenderMs: 0,
      pathRebuilds: 0,
      lastPathRebuildMs: 0,
      strokeWidth: this._strokeWidth,
      pointRadius: this._pointRadius,
      join: this._join,
      cap: this._cap,
      miterLimit: this._miterLimit,
      dpr: 1,
      cssW: 0,
      cssH: 0,
      contextLost: false,
    }

    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false, // analytic AA in the shaders
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
      desynchronized: false,
    })
    if (!gl) throw new Error("ShapeRenderer: WebGL2 is not available")
    this._gl = gl
    this.gl = gl // public alias for test/debug probes (read-only use)

    this._onContextLost = (e) => {
      if (e && typeof e.preventDefault === "function") e.preventDefault()
      this._contextLost = true
      this._stats.contextLost = true
    }
    this._onContextRestored = () => {
      if (this._destroyed) return
      try {
        this._contextLost = false
        this._stats.contextLost = false
        this._initGL()
        this._restoreAfterContextLoss()
      } catch (err) {
        this._contextLost = true
        this._stats.contextLost = true
        if (typeof console !== "undefined") console.error("[ShapeRenderer] context restore failed", err)
      }
    }
    canvas.addEventListener("webglcontextlost", this._onContextLost, false)
    canvas.addEventListener("webglcontextrestored", this._onContextRestored, false)

    this._initGL()
    this._syncCounts()
  }

  // -------------------------------------------------------------------------
  // GL setup / restore
  // -------------------------------------------------------------------------

  _initGL() {
    const gl = this._gl
    this._prim = linkProgram(gl, PRIM_VERT, PRIM_FRAG, PRIM_UNIFORMS)
    this._path = linkProgram(gl, PATH_VERT, PATH_FRAG, PATH_UNIFORMS)

    const makeBuf = () => {
      const b = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, b)
      gl.bufferData(gl.ARRAY_BUFFER, 0, gl.DYNAMIC_DRAW)
      return b
    }
    this._primPosBuf = makeBuf()
    this._primAuxBuf = makeBuf()
    this._pathPosBuf = makeBuf()
    this._pathNextBuf = makeBuf()
    this._pathInfoBuf = makeBuf()
    this._pathColorBuf = makeBuf()

    // --- primitive VAO: pos (vec4 f32, 16 B stride) + aux (kind/hidden u8×2, rgba u8×4; 8 B stride) ---
    const primVao = gl.createVertexArray()
    gl.bindVertexArray(primVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this._primPosBuf)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0)
    gl.vertexAttribDivisor(0, 1)
    gl.bindBuffer(gl.ARRAY_BUFFER, this._primAuxBuf)
    gl.enableVertexAttribArray(1)
    gl.vertexAttribPointer(1, 2, gl.UNSIGNED_BYTE, false, 8, 0) // kind, hidden (0..255 as float)
    gl.vertexAttribDivisor(1, 1)
    gl.enableVertexAttribArray(2)
    gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 8, 4) // rgba
    gl.vertexAttribDivisor(2, 1)
    this._primVao = primVao

    // --- path VAO: pos(16B) + next(8B) + info(2B) + color(4B) ---
    const pathVao = gl.createVertexArray()
    gl.bindVertexArray(pathVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this._pathPosBuf)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0)
    gl.vertexAttribDivisor(0, 1)
    gl.bindBuffer(gl.ARRAY_BUFFER, this._pathNextBuf)
    gl.enableVertexAttribArray(1)
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 8, 0)
    gl.vertexAttribDivisor(1, 1)
    gl.bindBuffer(gl.ARRAY_BUFFER, this._pathInfoBuf)
    gl.enableVertexAttribArray(2)
    gl.vertexAttribPointer(2, 2, gl.UNSIGNED_BYTE, false, 2, 0)
    gl.vertexAttribDivisor(2, 1)
    gl.bindBuffer(gl.ARRAY_BUFFER, this._pathColorBuf)
    gl.enableVertexAttribArray(3)
    gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, 4, 0)
    gl.vertexAttribDivisor(3, 1)
    this._pathVao = pathVao
    gl.bindVertexArray(null)

    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.disable(gl.DITHER)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.clearColor(0, 0, 0, 0)
    gl.viewport(0, 0, this.canvas.width || 1, this.canvas.height || 1)
  }

  _restoreAfterContextLoss() {
    const gl = this._gl
    if (this._primCap > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this._primPosBuf)
      gl.bufferData(gl.ARRAY_BUFFER, this._primPos, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, this._primAuxBuf)
      gl.bufferData(gl.ARRAY_BUFFER, this._primAux, gl.DYNAMIC_DRAW)
      this._bufferUploads += 2
      this._bytesUploaded += this._primPos.byteLength + this._primAux.byteLength
    }
    if (this._pathCap > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this._pathPosBuf)
      gl.bufferData(gl.ARRAY_BUFFER, this._pathPos, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, this._pathNextBuf)
      gl.bufferData(gl.ARRAY_BUFFER, this._pathNext, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, this._pathInfoBuf)
      gl.bufferData(gl.ARRAY_BUFFER, this._pathInfo, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, this._pathColorBuf)
      gl.bufferData(gl.ARRAY_BUFFER, this._pathColor, gl.DYNAMIC_DRAW)
      this._bufferUploads += 4
      this._bytesUploaded += this._pathPos.byteLength + this._pathNext.byteLength + this._pathInfo.byteLength + this._pathColor.byteLength
    }
    if (this._cssW > 0 && this._cssH > 0) {
      gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    }
    this._updateAccounting()
  }

  // -------------------------------------------------------------------------
  // View / resize / stroke style
  // -------------------------------------------------------------------------

  resize(cssW, cssH, dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1) {
    const w = Math.max(0, Number.isFinite(+cssW) ? +cssW : 0)
    const h = Math.max(0, Number.isFinite(+cssH) ? +cssH : 0)
    const ratio = Number.isFinite(+dpr) && +dpr > 0 ? +dpr : 1
    this._cssW = w
    this._cssH = h
    this._dpr = ratio
    const pw = Math.max(1, Math.round(w * ratio))
    const ph = Math.max(1, Math.round(h * ratio))
    if (this.canvas.width !== pw) this.canvas.width = pw
    if (this.canvas.height !== ph) this.canvas.height = ph
    this._pixelRatio = w > 0 ? pw / w : ratio
    if (this._gl && !this._contextLost) this._gl.viewport(0, 0, pw, ph)
    this._stats.dpr = ratio
    this._stats.cssW = w
    this._stats.cssH = h
    return this
  }

  /** cam: {m00,m01,m10,m11,tx,ty} world(image px) -> CSS px (cameraFromOsd). */
  setCamera(cam) {
    this._cam = readCamera(cam)
    return this
  }

  getCamera() {
    return { ...this._cam }
  }

  /** Update stroke join/cap/miterLimit.  Miter limit changes need no rebuild. */
  setStrokeStyle(style) {
    if (!style || typeof style !== "object") return this.getStrokeStyle()
    const prev = this._style
    const next = normalizeStrokeStyle(style, prev)
    this._style = next
    this._join = next.join
    this._cap = next.cap
    this._miterLimit = next.miterLimit
    this._stats.join = next.join
    this._stats.cap = next.cap
    this._stats.miterLimit = next.miterLimit
    // Geometry depends on join/cap; switching miter <-> bevel only changes a
    // uniform (both emit join instances), and miterLimit is a pure uniform.
    const joinGeometryChanged = (prev.join === "round") !== (next.join === "round")
    const capChanged = prev.cap !== next.cap
    if (prev.join !== next.join || prev.cap !== next.cap || prev.miterLimit !== next.miterLimit) {
      this._primCirclesDirty = true // arrow bounding circles depend on join/miterLimit
    }
    if ((joinGeometryChanged || capChanged) && this._pathRecords.length > 0) this._rebuildPaths()
    return this.getStrokeStyle()
  }

  getStrokeStyle() {
    return { join: this._join, cap: this._cap, miterLimit: this._miterLimit }
  }

  get strokeStyle() {
    return this.getStrokeStyle()
  }

  // -------------------------------------------------------------------------
  // Stats / accounting
  // -------------------------------------------------------------------------

  _updateAccounting() {
    const st = this._stats
    st.gpuBytes = this._primCap * PRIM_INSTANCE_BYTES + this._pathCap * PATH_INSTANCE_BYTES
    st.bufferUploads = this._bufferUploads
    st.bytesUploaded = this._bytesUploaded
    st.pathRebuilds = this._pathRebuilds
    st.lastPathRebuildMs = this._lastPathRebuildMs
    st.strokeWidth = this._strokeWidth
    st.pointRadius = this._pointRadius
    st.join = this._join
    st.cap = this._cap
    st.miterLimit = this._miterLimit
    st.contextLost = this._contextLost
    st.pathInstancesTotal = this._pathInstCount
    st.pathEdgeInstancesTotal = this._pathEdgeInstTotal
    st.pathJoinInstancesTotal = this._pathJoinInstTotal
  }

  _syncCounts() {
    // Hidden counters are maintained incrementally (O(1)); path instance counts
    // are refreshed by _rebuildPaths().
    if (this._hiddenCount < 0) this._hiddenCount = 0
    if (this._hiddenPrimCount < 0) this._hiddenPrimCount = 0
    const st = this._stats
    st.shapeCount = this._shapes.size
    st.primitiveShapes = this._primCount
    st.pathShapes = this._pathRecords.length
    st.hiddenCount = this._hiddenCount
    st.hiddenPrimitiveCount = this._hiddenPrimCount
    st.hiddenPathInstances = this._hiddenPathInstTotal
    st.primitiveInstancesTotal = this._primCount
    st.primitiveInstances = this._primCount - this._hiddenPrimCount
    st.pathInstancesTotal = this._pathInstCount
    st.pathEdgeInstancesTotal = this._pathEdgeInstTotal
    st.pathJoinInstancesTotal = this._pathJoinInstTotal
    this._updateAccounting()
  }

  getStats() {
    return { ...this._stats }
  }

  // -------------------------------------------------------------------------
  // Records & primitive capacity (24 B / instance)
  // -------------------------------------------------------------------------

  _makeRecord(shape) {
    const type = shape.type
    if (isPrimitiveType(type)) {
      const p = shapeToPrimitive(shape, { hidden: false, defaultColor: this._defaultColor })
      if (!p) return null
      return {
        key: keyOf(shape.id),
        id: shape.id,
        type,
        category: "primitive",
        shape,
        hidden: false,
        slot: -1,
        pos: p.pos,
        color: p.color,
      }
    }
    if (isPathType(type)) {
      const ex = extractPath(shape)
      if (!ex) return null
      const rgba = colorToRgba(shape.color === undefined || shape.color === null ? this._defaultColor : shape.color, colorToRgba(this._defaultColor))
      return {
        key: keyOf(shape.id),
        id: shape.id,
        type,
        category: "path",
        shape,
        hidden: false,
        pts: ex.pts,
        n: ex.n,
        closed: ex.closed,
        edgeCount: ex.edgeCount,
        bbox: ex.bbox,
        color: [rgba[0], rgba[1], rgba[2], rgba[3]],
        instStart: 0,
        instCount: 0,
        edgeInst: 0,
        joinInst: 0,
      }
    }
    return null
  }

  _ensurePrimCapacity(n) {
    if (n <= this._primCap) return false
    let cap = this._primCap || 64
    while (cap < n) cap *= 2
    const pos = new Float32Array(cap * 4)
    pos.set(this._primPos.subarray(0, this._primCount * 4))
    const aux = new Uint8Array(cap * 8)
    aux.set(this._primAux.subarray(0, this._primCount * 8))
    this._primPos = pos
    this._primAux = aux
    this._primCircle = new Float32Array(cap * 3)
    this._primCap = cap
    return true
  }

  _uploadPrimAll() {
    const gl = this._gl
    gl.bindBuffer(gl.ARRAY_BUFFER, this._primPosBuf)
    gl.bufferData(gl.ARRAY_BUFFER, this._primPos, gl.DYNAMIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, this._primAuxBuf)
    gl.bufferData(gl.ARRAY_BUFFER, this._primAux, gl.DYNAMIC_DRAW)
    this._bufferUploads += 2
    this._bytesUploaded += this._primPos.byteLength + this._primAux.byteLength
  }

  _uploadPrimRange(slot, count) {
    if (count <= 0) return
    const gl = this._gl
    const p0 = slot * 4
    const p1 = p0 + count * 4
    gl.bindBuffer(gl.ARRAY_BUFFER, this._primPosBuf)
    gl.bufferSubData(gl.ARRAY_BUFFER, p0 * 4, this._primPos.subarray(p0, p1))
    const a0 = slot * 8
    const a1 = a0 + count * 8
    gl.bindBuffer(gl.ARRAY_BUFFER, this._primAuxBuf)
    gl.bufferSubData(gl.ARRAY_BUFFER, a0, this._primAux.subarray(a0, a1))
    this._bufferUploads += 2
    this._bytesUploaded += (p1 - p0) * 4 + (a1 - a0)
  }

  _writePrimitive(slot, pos, color, kind, hidden) {
    const p = slot * 4
    this._primPos[p] = pos[0]
    this._primPos[p + 1] = pos[1]
    this._primPos[p + 2] = pos[2]
    this._primPos[p + 3] = pos[3]
    const a = slot * 8
    this._primAux[a] = kind
    this._primAux[a + 1] = hidden ? 1 : 0
    this._primAux[a + 2] = 0
    this._primAux[a + 3] = 0
    this._primAux[a + 4] = color[0]
    this._primAux[a + 5] = color[1]
    this._primAux[a + 6] = color[2]
    this._primAux[a + 7] = color[3]
  }

  _appendPrimitives(recs) {
    const n = recs.length
    if (!n) return
    const start = this._primCount
    const grew = this._ensurePrimCapacity(start + n)
    const posArr = this._primPos
    const aux = this._primAux
    const slots = this._slotToRecord
    for (let i = 0; i < n; i++) {
      const rec = recs[i]
      const slot = start + i
      this._primCount = slot + 1
      rec.slot = slot
      slots[slot] = rec
      const p = rec.pos
      const c = rec.color
      const o = slot * 4
      posArr[o] = p[0]
      posArr[o + 1] = p[1]
      posArr[o + 2] = p[2]
      posArr[o + 3] = p[3]
      const a = slot * 8
      aux[a] = rec.kind
      aux[a + 1] = 0
      aux[a + 2] = 0
      aux[a + 3] = 0
      aux[a + 4] = c[0]
      aux[a + 5] = c[1]
      aux[a + 6] = c[2]
      aux[a + 7] = c[3]
      rec.pos = null
      rec.color = null
    }
    this._primCirclesDirty = true
    if (grew) this._uploadPrimAll()
    else this._uploadPrimRange(start, n)
  }

  // -------------------------------------------------------------------------
  // Path layer rebuild (single instanced draw, GPU culling + hidden flags)
  // -------------------------------------------------------------------------

  /** Polygon and curved paths always use small round joins so bends are not sharp. */
  _pathStyleFor(rec) {
    if (rec && (rec.type === "polygon" || rec.type === "path" || rec.type === "closed_path") && this._style.join !== "round") {
      return { ...this._style, join: "round" }
    }
    return this._style
  }

  _rebuildPaths() {
    const t0 = performance.now()
    this._pathRebuilds++
    const out = { pos: this._pathPos, next: this._pathNext, info: this._pathInfo, color: this._pathColor }
    // Screen-constant corner fillet for polygon / path / closed_path.  The
    // radius is 2.5 CSS px; rebuilds when the camera scale changed enough.
    const cam = this._cam
    const camScale = cam ? Math.max(1e-6, 0.5 * ((cam.sx || 0) + (cam.sy || 0))) : 1
    this._pathRoundScale = camScale
    const cornerRadius = 2.5 / camScale
    // upper bound for allocation
    let upper = 0
    for (const rec of this._pathRecords) {
      let n = rec.n
      if (n >= 3 && (rec.type === "polygon" || rec.type === "path" || rec.type === "closed_path")) {
        const r = roundPathCorners(rec.pts, n, rec.closed, cornerRadius)
        rec.rpts = r.pts
        rec.rn = r.n
        n = r.n
      } else {
        rec.rpts = rec.pts
        rec.rn = n
      }
      upper += pathInstanceCount(n, rec.closed, this._pathStyleFor(rec))
    }
    if (upper > this._pathCap) {
      let cap = this._pathCap || 256
      while (cap < upper) cap *= 2
      this._pathPos = new Float32Array(cap * 4)
      this._pathNext = new Float32Array(cap * 2)
      this._pathInfo = new Uint8Array(cap * 2)
      this._pathColor = new Uint8Array(cap * 4)
      this._pathCap = cap
      out.pos = this._pathPos
      out.next = this._pathNext
      out.info = this._pathInfo
      out.color = this._pathColor
    }
    let cursor = 0
    let edgeTotal = 0
    let joinTotal = 0
    let hiddenPathInst = 0
    for (const rec of this._pathRecords) {
      rec.instStart = cursor
      const pts = rec.rpts || rec.pts
      const n = rec.rn || rec.n
      const count = n >= 2 ? writePathShape(pts, n, rec.closed, rec.color, this._pathStyleFor(rec), rec.hidden, out, cursor) : 0
      rec.instCount = count
      cursor += count
      const edgeInst = Math.min(rec.closed ? n : Math.max(0, n - 1), count)
      rec.edgeInst = edgeInst
      rec.joinInst = count - edgeInst
      edgeTotal += rec.edgeInst
      joinTotal += rec.joinInst
      if (rec.hidden) hiddenPathInst += count
    }
    this._pathInstCount = cursor
    this._pathEdgeInstTotal = edgeTotal
    this._pathJoinInstTotal = joinTotal
    this._hiddenPathInstTotal = hiddenPathInst
    const gl = this._gl
    if (!this._contextLost) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this._pathPosBuf)
      gl.bufferData(gl.ARRAY_BUFFER, this._pathPos, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, this._pathNextBuf)
      gl.bufferData(gl.ARRAY_BUFFER, this._pathNext, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, this._pathInfoBuf)
      gl.bufferData(gl.ARRAY_BUFFER, this._pathInfo, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, this._pathColorBuf)
      gl.bufferData(gl.ARRAY_BUFFER, this._pathColor, gl.DYNAMIC_DRAW)
      this._bufferUploads += 4
      this._bytesUploaded += this._pathPos.byteLength + this._pathNext.byteLength + this._pathInfo.byteLength + this._pathColor.byteLength
    }
    this._lastPathRebuildMs = round3(performance.now() - t0)
    this._stats.pathRebuilds = this._pathRebuilds
    this._stats.lastPathRebuildMs = this._lastPathRebuildMs
    this._syncCounts()
  }

  // -------------------------------------------------------------------------
  // Public mutation API
  // -------------------------------------------------------------------------

  addShape(shape) {
    return this.addShapes([shape]) > 0
  }

  addShapes(shapes) {
    if (this._destroyed || !shapes) return 0
    const list = Array.isArray(shapes) ? shapes : [shapes]
    if (!list.length) return 0
    let added = 0
    const newPrim = []
    let pathDirty = false
    for (const shape of list) {
      if (!shape || shape.id === undefined || shape.id === null) continue
      const key = keyOf(shape.id)
      if (this._shapes.has(key)) {
        this.updateShape(shape)
        continue
      }
      const rec: any = this._makeRecord(shape)
      if (!rec) continue
      if (rec.category === "primitive") rec.kind = kindOfType(rec.type)
      this._shapes.set(key, rec)
      if (rec.category === "primitive") newPrim.push(rec)
      else {
        this._pathRecords.push(rec)
        pathDirty = true
      }
      added++
    }
    if (newPrim.length) this._appendPrimitives(newPrim)
    if (pathDirty) this._rebuildPaths()
    this._syncCounts()
    return added
  }

  updateShape(shape) {
    if (this._destroyed || !shape || shape.id === undefined || shape.id === null) return false
    const key = keyOf(shape.id)
    const rec = this._shapes.get(key)
    if (!rec) return this.addShape(shape)
    const type = shape.type
    const category = isPathType(type) ? "path" : isPrimitiveType(type) ? "primitive" : null
    if (!category) return false
    if (category !== rec.category) {
      const hidden = rec.hidden
      const wasPath = rec.category === "path"
      this._removeKey(key)
      if (wasPath) this._rebuildPaths()
      const ok = this.addShape(shape)
      if (ok && hidden) this.setHidden(shape.id, true)
      this._syncCounts()
      return ok
    }
    if (category === "primitive") {
      const p = shapeToPrimitive(shape, { hidden: rec.hidden, defaultColor: this._defaultColor })
      if (!p) return false
      rec.shape = shape
      rec.type = type
      rec.kind = p.kind
      const slot = rec.slot
      this._writePrimitive(slot, p.pos, p.color, p.kind, rec.hidden)
      this._primCirclesDirty = true
      this._uploadPrimRange(slot, 1)
      this._syncCounts()
      return true
    }
    const ex = extractPath(shape)
    if (!ex) return false
    const rgba = colorToRgba(shape.color === undefined || shape.color === null ? this._defaultColor : shape.color, colorToRgba(this._defaultColor))
    rec.shape = shape
    rec.type = type
    rec.pts = ex.pts
    rec.n = ex.n
    rec.closed = ex.closed
    rec.edgeCount = ex.edgeCount
    rec.bbox = ex.bbox
    rec.color = [rgba[0], rgba[1], rgba[2], rgba[3]]
    this._rebuildPaths()
    return true
  }

  _removeKey(key) {
    const rec = this._shapes.get(key)
    if (!rec) return false
    this._shapes.delete(key)
    if (rec.hidden) {
      this._hiddenCount--
      if (rec.category === "primitive") this._hiddenPrimCount--
    }
    if (rec.category === "primitive") {
      const slot = rec.slot
      const last = this._primCount - 1
      if (slot !== last) {
        this._primPos.copyWithin(slot * 4, last * 4, (last + 1) * 4)
        this._primAux.copyWithin(slot * 8, last * 8, (last + 1) * 8)
        this._primCircle.copyWithin(slot * 3, last * 3, (last + 1) * 3)
        const moved = this._slotToRecord[last]
        moved.slot = slot
        this._slotToRecord[slot] = moved
      }
      this._slotToRecord.pop()
      this._primCount--
      this._primCirclesDirty = true
      if (slot !== last) this._uploadPrimRange(slot, 1)
      return true
    }
    const idx = this._pathRecords.indexOf(rec)
    if (idx >= 0) this._pathRecords.splice(idx, 1)
    return true
  }

  removeShape(shapeOrId) {
    return this.removeShapes([shapeOrId]) > 0
  }

  removeShapes(shapesOrIds) {
    if (this._destroyed || !shapesOrIds) return 0
    const list = Array.isArray(shapesOrIds) ? shapesOrIds : [shapesOrIds]
    let removed = 0
    let pathDirty = false
    for (const item of list) {
      if (item === undefined || item === null) continue
      const key = typeof item === "object" ? keyOf(item.id) : keyOf(item)
      const rec = this._shapes.get(key)
      if (!rec) continue
      const wasPath = rec.category === "path"
      if (this._removeKey(key)) {
        removed++
        if (wasPath) pathDirty = true
      }
    }
    if (pathDirty) this._rebuildPaths()
    this._syncCounts()
    return removed
  }

  clear() {
    if (this._destroyed) return
    this._shapes.clear()
    this._slotToRecord.length = 0
    this._primCount = 0
    this._primCap = 0
    this._primPos = new Float32Array(0)
    this._primAux = new Uint8Array(0)
    this._primCircle = new Float32Array(0)
    this._primCirclesDirty = false
    this._primAnchorBounds = null
    this._pathRecords.length = 0
    this._pathCap = 0
    this._pathPos = new Float32Array(0)
    this._pathNext = new Float32Array(0)
    this._pathInfo = new Uint8Array(0)
    this._pathColor = new Uint8Array(0)
    this._pathInstCount = 0
    this._pathEdgeInstTotal = 0
    this._pathJoinInstTotal = 0
    this._hiddenCount = 0
    this._hiddenPrimCount = 0
    this._hiddenPathInstTotal = 0
    const st = this._stats
    st.pathInstances = 0
    st.visiblePathInstances = 0
    st.visiblePathShapes = 0
    st.pathVertices = 0
    st.pathShapesDrawn = 0
    st.culledPathInstances = 0
    st.culledPrimitiveInstances = 0
    st.visiblePrimitiveInstances = 0
    st.hiddenPathInstances = 0
    st.drawCalls = 0
    st.primitiveInstances = 0
    st.primitiveInstancesTotal = 0
    st.lastRenderMs = 0
    if (this._gl && !this._contextLost) {
      const gl = this._gl
      for (const b of [this._primPosBuf, this._primAuxBuf, this._pathPosBuf, this._pathNextBuf, this._pathInfoBuf, this._pathColorBuf]) {
        gl.bindBuffer(gl.ARRAY_BUFFER, b)
        gl.bufferData(gl.ARRAY_BUFFER, 0, gl.DYNAMIC_DRAW)
      }
    }
    this._syncCounts()
  }

  /**
   * Hide/show a committed shape by id (Doodle calls this with the original id
   * while a temp copy is being edited).
   *   primitive: per-instance hidden flag (one 8-byte bufferSubData; VS collapses).
   *   path:      2-byte info flag for the shape's contiguous instance range
   *              (no rebuild; VS collapses every instance of the shape).
   */
  setHidden(id, hidden) {
    if (this._destroyed || id === undefined || id === null) return false
    const key = keyOf(id)
    const rec = this._shapes.get(key)
    if (!rec) return false
    const h = !!hidden
    if (rec.hidden === h) return true
    rec.hidden = h
    this._hiddenCount += h ? 1 : -1
    if (rec.category === "primitive") {
      this._hiddenPrimCount += h ? 1 : -1
      const slot = rec.slot
      this._primAux[slot * 8 + 1] = h ? 1 : 0
      const gl = this._gl
      if (!this._contextLost) {
        const a0 = slot * 8
        gl.bindBuffer(gl.ARRAY_BUFFER, this._primAuxBuf)
        gl.bufferSubData(gl.ARRAY_BUFFER, a0, this._primAux.subarray(a0, a0 + 8))
        this._bufferUploads += 1
        this._bytesUploaded += 8
      }
    } else if (rec.instCount > 0) {
      this._hiddenPathInstTotal += h ? rec.instCount : -rec.instCount
      const s0 = rec.instStart
      const s1 = s0 + rec.instCount
      for (let i = s0; i < s1; i++) this._pathInfo[i * 2 + 1] = h ? 1 : 0
      const gl = this._gl
      if (!this._contextLost) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this._pathInfoBuf)
        gl.bufferSubData(gl.ARRAY_BUFFER, s0 * 2, this._pathInfo.subarray(s0 * 2, s1 * 2))
        this._bufferUploads += 1
        this._bytesUploaded += (s1 - s0) * 2
      }
    }
    this._syncCounts()
    return true
  }

  setStrokeWidth(px) {
    const v = Number(px)
    if (!Number.isFinite(v) || v < 0) return false
    this._strokeWidth = v
    this._halfStroke = v / 2
    this._primCirclesDirty = true
    this._stats.strokeWidth = v
    return true
  }

  setPointRadius(px) {
    const v = Number(px)
    if (!Number.isFinite(v) || v < 0) return false
    this._pointRadius = v
    this._primCirclesDirty = true
    this._stats.pointRadius = v
    return true
  }

  // -------------------------------------------------------------------------
  // CPU visibility statistics (bounding-circle mirrors; conservative)
  // -------------------------------------------------------------------------

  /**
   * Build CPU-only world bounding circles (cx, cy, R) per primitive and the
   * world AABB of their centres.  Never uploaded; rebuilt lazily when geometry
   * or stroke parameters change.  R includes the stroke reach (miter corners,
   * arrow head, round caps) and AA margin.
   */
  _rebuildPrimCircles() {
    const n = this._primCount
    const pos = this._primPos
    const aux = this._primAux
    const out = this._primCircle
    const hs = this._halfStroke
    const miterReach = this._join === "miter" ? this._miterLimit * hs : 0
    const arrowReach = Math.max(ARROW_HEAD_REACH + hs, miterReach) + AA_PAD
    const pointR = this._pointRadius + AA_PAD
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    let aMinX = Infinity
    let aMinY = Infinity
    let aMaxX = -Infinity
    let aMaxY = -Infinity
    for (let i = 0, o = 0, ao = 0; i < n; i++, o += 4, ao += 8) {
      const kind = aux[ao]
      const x = pos[o]
      const y = pos[o + 1]
      const z = pos[o + 2]
      const w = pos[o + 3]
      let cx
      let cy
      let R
      let ax
      let ay
      if (kind === 0) {
        cx = x + z * 0.5
        cy = y + w * 0.5
        R = Math.sqrt(z * z + w * w) * 0.5 + hs * Math.SQRT2 + AA_PAD
        ax = x
        ay = y
      } else if (kind === 1) {
        cx = x
        cy = y
        R = Math.max(Math.abs(z), Math.abs(w)) + hs + AA_PAD
        ax = x
        ay = y
      } else if (kind === 2) {
        cx = (x + z) * 0.5
        cy = (y + w) * 0.5
        const dx = z - x
        const dy = w - y
        R = Math.sqrt(dx * dx + dy * dy) * 0.5 + hs + AA_PAD
        ax = cx
        ay = cy
      } else if (kind === 3) {
        cx = (x + z) * 0.5
        cy = (y + w) * 0.5
        const dx = z - x
        const dy = w - y
        R = Math.sqrt(dx * dx + dy * dy) * 0.5 + arrowReach
        ax = cx
        ay = cy
      } else {
        cx = x
        cy = y
        R = pointR
        ax = x
        ay = y
      }
      const q = i * 3
      out[q] = cx
      out[q + 1] = cy
      out[q + 2] = R
      if (cx < minX) minX = cx
      if (cx > maxX) maxX = cx
      if (cy < minY) minY = cy
      if (cy > maxY) maxY = cy
      if (ax < aMinX) aMinX = ax
      if (ax > aMaxX) aMaxX = ax
      if (ay < aMinY) aMinY = ay
      if (ay > aMaxY) aMaxY = ay
    }
    this._primAnchorBounds = n > 0 ? [aMinX, aMinY, aMaxX, aMaxY] : null
    this._primCirclesDirty = false
  }

  /**
   * Conservative count of non-hidden primitive instances that may intersect
   * the viewport (world bounding circle -> screen circle via the operator norm
   * of the camera's 2x2).  This is O(1) when every primitive centre is inside
   * the viewport, O(n) otherwise, and is only used for stats and for skipping
   * a layer whose count is 0.  The vertex shader still culls each instance
   * exactly with its own screen AABB; the GPU may draw slightly fewer instances
   * than `visiblePrimitiveInstances` (never more).
   */
  _countVisiblePrimitives(cam) {
    const n = this._primCount
    if (n === 0) return 0
    if (this._primCirclesDirty) this._rebuildPrimCircles()
    const W = this._cssW
    const H = this._cssH
    const vb = worldViewBounds(cam, W, H, 0)
    const cb = this._primAnchorBounds
    // Fast path (axis-aligned view only, so the world view AABB is exact): if
    // every primitive's interior anchor is inside the viewport, every shape's
    // screen AABB intersects the viewport -> all non-hidden instances visible.
    if (
      vb &&
      cb &&
      Math.abs(cam.m01) < 1e-9 &&
      Math.abs(cam.m10) < 1e-9 &&
      cb[0] >= vb[0] &&
      cb[1] >= vb[1] &&
      cb[2] <= vb[2] &&
      cb[3] <= vb[3]
    ) {
      return n - this._hiddenPrimCount
    }
    const c = this._primCircle
    const aux = this._primAux
    const m00 = cam.m00
    const m01 = cam.m01
    const m10 = cam.m10
    const m11 = cam.m11
    const tx = cam.tx
    const ty = cam.ty
    // Largest singular value of the linear map = operator norm (world -> CSS).
    const a = m00 * m00 + m10 * m10
    const b = m00 * m01 + m10 * m11
    const d = m01 * m01 + m11 * m11
    const tr = a + d
    const sigma = Math.sqrt(Math.max(0, 0.5 * (tr + Math.sqrt(Math.max(0, (a - d) * (a - d) + 4 * b * b)))))
    let vis = 0
    for (let i = 0, o = 0, ao = 0; i < n; i++, o += 3, ao += 8) {
      if (aux[ao + 1]) continue
      const sx = m00 * c[o] + m01 * c[o + 1] + tx
      const sy = m10 * c[o] + m11 * c[o + 1] + ty
      const rr = c[o + 2] * sigma
      if (sx + rr >= 0 && sx - rr <= W && sy + rr >= 0 && sy - rr <= H) vis++
    }
    return vis
  }

  _viewBounds() {
    const reach = Math.max(this._halfStroke, this._join === "miter" ? this._miterLimit * this._halfStroke : 0) + 2
    return worldViewBounds(this._cam, this._cssW, this._cssH, reach)
  }

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  render() {
    const t0 = performance.now()
    const st = this._stats
    st.drawCalls = 0
    st.visiblePrimitiveInstances = 0
    st.culledPrimitiveInstances = 0
    st.pathInstances = 0
    st.visiblePathInstances = 0
    st.visiblePathShapes = 0
    st.pathVertices = 0
    st.pathShapesDrawn = 0
    st.culledPathInstances = 0
    st.hiddenPathInstances = 0
    if (this._destroyed || this._contextLost) {
      st.lastRenderMs = round3(performance.now() - t0)
      return this.getStats()
    }
    const gl = this._gl
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    if (this._cssW <= 0 || this._cssH <= 0 || this._shapes.size === 0) {
      st.lastRenderMs = round3(performance.now() - t0)
      return this.getStats()
    }
    const cam = this._cam
    if (cam.singular) {
      st.lastRenderMs = round3(performance.now() - t0)
      return this.getStats()
    }
    // Corner fillets are screen-constant; re-tessellate when zoom changed enough.
    if (this._pathRecords.length) {
      const cs = 0.5 * ((cam.sx || 0) + (cam.sy || 0))
      const prev = this._pathRoundScale || 0
      if (!(prev > 0) || Math.abs(cs - prev) > prev * 0.15) this._rebuildPaths()
    }
    const hs = this._halfStroke
    const joinMode = JOIN_MODE[this._join] ?? 0
    const capRound = this._cap === "round" ? 1 : 0
    let draws = 0

    // ---- CPU visibility stats (mirror of the GPU cull tests) ----------------
    const nonHiddenPrim = this._primCount - this._hiddenPrimCount
    const visiblePrim = nonHiddenPrim > 0 ? this._countVisiblePrimitives(cam) : 0
    const culledPrim = nonHiddenPrim - visiblePrim

    const viewBounds = this._viewBounds()
    let visPathInst = 0
    let visPathShapes = 0
    let culledPathInst = 0
    let hiddenPathInst = 0
    for (const rec of this._pathRecords) {
      if (!rec.instCount) continue
      if (rec.hidden) {
        hiddenPathInst += rec.instCount
        continue
      }
      if (viewBounds === null || (rec.bbox && boundsIntersect(rec.bbox, viewBounds))) {
        visPathInst += rec.instCount
        visPathShapes++
      } else {
        culledPathInst += rec.instCount
      }
    }

    // ---- path layer: ONE instanced draw (hidden + offscreen collapsed in VS) ----
    if (this._pathInstCount > 0 && visPathInst > 0) {
      gl.useProgram(this._path.prog)
      gl.uniform2f(this._path.u.uM0, cam.m00, cam.m01)
      gl.uniform2f(this._path.u.uM1, cam.m10, cam.m11)
      gl.uniform2f(this._path.u.uT, cam.tx, cam.ty)
      gl.uniform2f(this._path.u.uViewport, this._cssW, this._cssH)
      gl.uniform1f(this._path.u.uHalfStroke, hs)
      gl.uniform1f(this._path.u.uMiterLimit, this._miterLimit)
      gl.uniform1f(this._path.u.uJoinMode, joinMode)
      gl.uniform1f(this._path.u.uDpr, this._pixelRatio)
      gl.bindVertexArray(this._pathVao)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this._pathInstCount)
      draws++
    }

    // ---- primitive layer: ONE instanced draw (hidden + offscreen collapsed in VS) ----
    if (this._primCount > 0 && visiblePrim > 0) {
      gl.useProgram(this._prim.prog)
      gl.uniform2f(this._prim.u.uM0, cam.m00, cam.m01)
      gl.uniform2f(this._prim.u.uM1, cam.m10, cam.m11)
      gl.uniform2f(this._prim.u.uT, cam.tx, cam.ty)
      gl.uniform2f(this._prim.u.uViewport, this._cssW, this._cssH)
      gl.uniform1f(this._prim.u.uHalfStroke, hs)
      gl.uniform1f(this._prim.u.uPointRadius, this._pointRadius)
      gl.uniform1f(this._prim.u.uMiterLimit, this._miterLimit)
      gl.uniform1f(this._prim.u.uJoinMode, joinMode)
      gl.uniform1f(this._prim.u.uCapRound, capRound)
      gl.uniform1f(this._prim.u.uDpr, this._pixelRatio)
      gl.uniform2f(this._prim.u.uInv0, cam.i00, cam.i01)
      gl.uniform2f(this._prim.u.uInv1, cam.i10, cam.i11)
      const igx = 1 / Math.max(1e-12, Math.hypot(cam.i00, cam.i01))
      const igy = 1 / Math.max(1e-12, Math.hypot(cam.i10, cam.i11))
      gl.uniform2f(this._prim.u.uRectIG, igx, igy)
      gl.bindVertexArray(this._primVao)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this._primCount)
      draws++
    }
    gl.bindVertexArray(null)

    st.drawCalls = draws
    st.visiblePrimitiveInstances = visiblePrim
    st.culledPrimitiveInstances = culledPrim
    st.pathInstances = visPathInst
    st.visiblePathInstances = visPathInst
    st.visiblePathShapes = visPathShapes
    st.pathVertices = visPathInst * 4
    st.pathShapesDrawn = visPathShapes
    st.culledPathInstances = culledPathInst
    st.hiddenPathInstances = hiddenPathInst
    st.lastRenderMs = round3(performance.now() - t0)
    return this.getStats()
  }

  // -------------------------------------------------------------------------
  // Tear-down
  // -------------------------------------------------------------------------

  destroy() {
    if (this._destroyed) return
    this._destroyed = true
    try {
      this.canvas.removeEventListener("webglcontextlost", this._onContextLost, false)
      this.canvas.removeEventListener("webglcontextrestored", this._onContextRestored, false)
    } catch {}
    const gl = this._gl
    if (gl) {
      try {
        gl.deleteBuffer(this._primPosBuf)
        gl.deleteBuffer(this._primAuxBuf)
        gl.deleteBuffer(this._pathPosBuf)
        gl.deleteBuffer(this._pathNextBuf)
        gl.deleteBuffer(this._pathInfoBuf)
        gl.deleteBuffer(this._pathColorBuf)
        gl.deleteVertexArray(this._primVao)
        gl.deleteVertexArray(this._pathVao)
        gl.deleteProgram(this._prim.prog)
        gl.deleteProgram(this._path.prog)
      } catch {}
    }
    this._shapes.clear()
    this._pathRecords.length = 0
    this._slotToRecord.length = 0
    this._primCount = 0
    this._pathInstCount = 0
    this._pathEdgeInstTotal = 0
    this._pathJoinInstTotal = 0
    this._primCap = 0
    this._pathCap = 0
    this._primPos = new Float32Array(0)
    this._primAux = new Uint8Array(0)
    this._primCircle = new Float32Array(0)
    this._primCirclesDirty = false
    this._primAnchorBounds = null
    this._hiddenCount = 0
    this._hiddenPrimCount = 0
    this._hiddenPathInstTotal = 0
    this._pathPos = new Float32Array(0)
    this._pathNext = new Float32Array(0)
    this._pathInfo = new Uint8Array(0)
    this._pathColor = new Uint8Array(0)
    this._syncCounts()
  }
}

function kindOfType(type) {
  switch (type) {
    case "rect":
      return 0
    case "circle":
    case "ellipse":
      return 1
    case "line":
      return 2
    case "arrow_line":
      return 3
    default:
      return 4
  }
}

export default ShapeRenderer
