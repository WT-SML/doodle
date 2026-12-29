# Doodle Developer Docs

Doodle is a DeepZoom annotation plugin built on OpenSeadragon. It uses a three-layer WebGL2 / Canvas2D renderer, with point clouds (LOD, category filters, attribute queries) and a lightweight editable annotation API. This page covers installation, setup and the core API.

[![npm version](https://img.shields.io/npm/v/@wtsml/doodle.svg)](https://www.npmjs.com/package/@wtsml/doodle) [![license](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE) [![types](https://img.shields.io/badge/types-TypeScript-3178c6.svg)](https://www.typescriptlang.org/)

[Documentation](https://wt-sml.github.io/doodle/docs/) · [Live demo](https://wt-sml.github.io/doodle/) · [GitHub](https://github.com/WT-SML/doodle) · [中文 README](./README.md)

Install from npm:

```bash
npm install @wtsml/doodle openseadragon
```

## Contents

- [Quick start](#quick-start)
- [createDoodle options](#createdoodle-options)
- [Annotations and shape data](#annotations-and-shape-data)
- [Point cloud](#point-cloud)
- [Callbacks](#callbacks)
- [Performance and DPR](#performance-and-dpr)
- [Testing and verification](#testing-and-verification)
- [Limits and caveats](#limits-and-caveats)
- [FAQ](#faq)

## Quick start

Install from npm: npm install @wtsml/doodle openseadragon. The TypeScript source lives in doodle/ and the built library in doodle-dist/ (doodle.js / doodle.min.js, plus point-cloud-worker.js next to it). The default builds keep OpenSeadragon external as a peer dependency; for no-bundler / CDN use, load doodle.standalone.min.js, which inlines OSD.

### 1. Run the demo or build the library

```bash
pnpm install
pnpm dev                 # http://localhost:5173/doodle/
pnpm build               # demo static output -> docs/
pnpm build-lib           # library -> doodle-dist/
```

### 2. Install and import createDoodle

Install from npm, or use the local TypeScript source / build output. Doodle exposes an ESM entry with a default export plus named createDoodle, Doodle and OpenSeadragon exports, and ships complete TypeScript declarations (DoodleOptions, DoodleShape, DoodlePointCloudInfo, etc.):

```js
npm install @wtsml/doodle openseadragon

import { createDoodle } from "@wtsml/doodle"
// or local TypeScript source / build output
import { createDoodle } from "./doodle/main.ts"
import { createDoodle } from "./doodle-dist/doodle.min.js"
```

### 3. Prepare an OpenSeadragon Viewer

Doodle reuses the viewer's viewport, zoom and pan; existing OSD options can be combined.

```js
import OpenSeadragon from "openseadragon"

const viewer = OpenSeadragon({
  id: "osd",
  tileSources: "/demo.dzi",
  showNavigationControl: false,
})
```

### 4. Create Doodle and add annotations

Doodle calls onAdd / onUpdate when drawing or editing finishes; the demo writes those deep copies back into the instance.

```js
const doodle = createDoodle({
  viewer,
  onLoad: () => console.log("Doodle ready"),
  onAdd: (shape) => doodle.addShape(shape),
  onRemove: (shape) => doodle.removeShape(shape),
  onUpdate: (shape) => doodle.updateShape(shape),
})

doodle.addShapes([
  { id: 1, type: "rect", pos: [100, 120, 400, 240], color: "#ffe66d", tag: "Rect 01" },
  { id: 2, type: "point", pos: [640, 400], color: "#ff5d6c", tag: "Point 02" },
])
doodle.setMode(doodle.tools.rect)
```

### 5. No bundler / CDN: use the standalone entry

Without Vite / Rollup / Webpack, load doodle.standalone.min.js: OpenSeadragon is inlined and re-exported as OpenSeadragon from the same module, so it works as native ESM straight from a CDN. The default doodle.js / doodle.min.js stay lean with external OSD. Keep point-cloud-worker.js next to the standalone file (or set pointCloudUseWorker:false).

```js
<script type="module">
  import { createDoodle, OpenSeadragon } from "https://unpkg.com/@wtsml/doodle/doodle.standalone.min.js"

  const viewer = OpenSeadragon({
    id: "osd",
    tileSources: "/demo.dzi",
    showNavigationControl: false,
  })
  const doodle = createDoodle({ viewer })
</script>
```

> onLoad fires on the next microtask after the WebGL layers and canvases finish initializing and the first frame is rendered.

## createDoodle options

The complete list of createDoodle(conf) fields. Everything except viewer is optional and falls back to its default.

| Field | Default | Description |
| --- | --- | --- |
| `viewer` | `required` | An OpenSeadragon.Viewer instance. |
| `onLoad` | `—` | Called on the microtask after layers initialize and the first frame is rendered. |
| `onAdd / onRemove / onUpdate` | `—` | The demo calls doodle.addShape / removeShape / updateShape from these callbacks. |
| `onSelect / onCancelSelect` | `—` | Selection and deselection callbacks. |
| `onPointHover(point \| null)` | `—` | Point cloud hover; point has index, sourceIndex, x, y, color, etc. |
| `onPointClick(point)` | `—` | Point cloud click hit. |
| `onPointCloudProgress(ev)` | `—` | Async build / filter progress: { kind, phase, fraction, ... } (0..1). |
| `onRender(stats)` | `—` | Per-frame render stats for HUDs or benchmarks. |
| `maxPixelRatio` | `2` | DPR cap for CSS-layer canvases; fractional values such as 1.25 / 1.5 are supported. |
| `pointCloudPointSize` | `4` | Base point radius for the point cloud (CSS px). |
| `pointCloudLodThreshold` | `13` | LOD threshold: coarsest level with cell × scale ≤ T. |
| `pointCloudDensity` | `true` | Aggregated LOD points grow by count (4 × clamp(1 + 0.2·log2(count), 1, 2)). |
| `pointCloudDensityK / pointCloudDensityMax` | `0.2 / 2` | Growth factor K and maximum multiplier Max used by the density radius. |
| `pointCloudHitRadius` | `10` | Cloud hover / click hit radius (CSS px). |
| `pointCloudLod` | `true` | When false, starts in exact mode (auto can still be enabled at runtime). |
| `pointCloudBuildOptions` | `—` | Default build options forwarded to buildPointCloud. |
| `pointCloudUseWorker` | `true` | Use a module Worker for build / filter; false forces a main-thread fallback. |
| `pointCloudWorkerChunkBytes` | `1 MiB` | Chunk size for transferring positions / colors (256 KiB–8 MiB). |
| `pointCloudFilterCacheSize` | `3` | Number of recent filtered datasets kept in cache. |
| `pointCloudWorkerClient` | `PointCloudWorkerClient` | Custom worker client constructor. |
| `pointCloudWorkerFactory` | `—` | Custom () => Worker-like factory for tests or custom worker setups. |
| `adaptiveShapeDpr` | `true` | With ≥ adaptiveShapeDprMinShapes weighted primitives, lowers the shape layer DPR during interaction. |
| `adaptiveShapeDprMinShapes` | `20000` | Weighted-primitive threshold: shapes.length + pathInstancesTotal / 4. |
| `adaptiveShapeDprValue` | `1` | Pixel ratio of the shape canvas during interaction. |
| `shapeSettleMs` | `180` | Delay before restoring full DPR after interaction stops. |

> Everything except viewer is optional. This table is the complete createDoodle(conf) field list.

## Annotations and shape data

Editable annotations live in shapes. Each shape is a plain object; id can be a number or string and is auto-assigned as an increasing number when omitted. A tag renders a rounded pill above the shape (lines and arrows anchor at the midpoint).

### Add annotations and switch tools

```js
doodle.addShapes([
  { id: 1, type: "rect", pos: [100, 120, 400, 240], color: "#ffe66d", tag: "Rect 01" },
  { id: 2, type: "polygon", pos: [800, 300, 980, 360, 920, 600, 760, 520], color: "#9be564" },
  { id: 3, type: "point", pos: [640, 400], color: "#ff5d6c" },
])

doodle.setMode(doodle.tools.rect)   // keys: move / rect / polygon / circle / ellipse / path / closed_path / line / arrow_line / point
```

### Shape types and pos

| type | pos layout |
| --- | --- |
| `rect` | `[x, y, w, h]` |
| `polygon` | `[x1, y1, x2, y2, ...] (closed)` |
| `circle` | `[cx, cy, r]` |
| `ellipse` | `[cx, cy, rx, ry]` |
| `path` | `[x1, y1, x2, y2, ...] (open)` |
| `closed_path` | `[x1, y1, x2, y2, ...] (closed)` |
| `line` | `[x1, y1, x2, y2]` |
| `arrow_line` | `[x1, y1, x2, y2]` |
| `point` | `[cx, cy]` |

### Shape fields

| Field | Description |
| --- | --- |
| `id` | number or string; omitted ids are auto-assigned as increasing numbers. Duplicate numeric ids are reassigned to avoid overwriting the map. |
| `type` | rect / polygon / circle / ellipse / path / closed_path / line / arrow_line / point; move is a tool mode, not a shape type. |
| `pos` | Array layout from the table above, in image pixels. |
| `color` | CSS color string (hex / rgb, etc.); parseColor normalizes it. |
| `readonly` | Optional boolean for per-shape read-only control. |
| `tag` | Optional string displayed in a rounded pill with a colored dot, border and leader. After mirroring, the tag stays at the visible top-left of a rectangle, the top of a circle or ellipse, or the midpoint of a line or arrow. Use updateShape to change or remove it. |

### Common methods

| Method | Description |
| --- | --- |
| `addShape(s) / addShapes(list)` | Adds and clones; fills id / color; enters the GPU layer. Programmatic adds go straight into shapes. |
| `removeShape(s) / removeShapes(list)` | Accepts a shape or an id. |
| `updateShape(s) / updateShapes(list)` | Updates in place, preserves shapes order and triggers incremental GPU updates. |
| `getShapes() / getShapeById(id)` | Deep copy of editable shapes (never includes the point cloud). |
| `selectShape(s) / cancelSelectShape()` | Programmatic select / cancel; hides the committed GPU instance while overlay draws temp. |
| `clear() / clearShapes() / clearAll()` | First two clear editable shapes only; clearAll() also clears the point cloud. |
| `setMode(mode)` | Switch among the ten tools; toggles pan only for move and cancels the current selection. |
| `setReadOnly(bool)` | Disables editing and edit hover; the point cloud remains hoverable / pickable. |
| `setStrokeWidth(px) / setPointRadius(px)` | Both are screen-constant CSS pixel sizes. |
| `setStrokeStyle({ join, cap, miterLimit }) / getStrokeStyle()` | join: miter \| bevel \| round; cap: butt \| round; miterLimit ≥ 1. Defaults to miter / butt / 10; temp and hover overlays follow. |
| `setDefaultColor(c) / setBrushColor(c)` | Sets the color used for new annotations. |
| `getShapeCenter(s) / moveToShape(s, immediately)` | Gets the center / moves the view to a shape. |
| `getScale() / getHomeScale() / getVisibleWorldRect(paddingCss?)` | Current scale and visible world AABB (correct under rotation / flip). |
| `setAdaptiveShapeDpr(bool)` | Toggles interactive shape-layer DPR adaptation for very large annotation sets (on by default). |
| `generatePoints()` | No-op; points are rendered by the shape and point-cloud layers. Kept for legacy callbacks. |
| `parseColor(color)` | Parses a color string into the internal RGBA representation. |
| `getStats() / destroy()` | Render stats; destroys listeners, canvases and the point cloud. |

### Behavior notes

- Releasing a long drag commits onUpdate and keeps the selection — whole-shape, anchor and point drags all persist.
- rect corners use a screen-constant ~2.5 CSS px radius; polygon / path / closed_path points get small fillets rebuilt per zoom.
- Small point shapes are editable like any other shape; use setPointCloud for large point sets — clouds never enter shapes or RBush and are not editable.
- Shape fields and coordinate semantics stay stable; ids can be numbers or strings.
- Committed shapes are stroke-only — no fill or text. Temporary and hover fills are drawn by the Canvas2D overlay. Defaults are join=miter / cap=butt / miterLimit=10; vertices past the limit fall back to bevel.
- z-order is fixed: the path layer draws first, then the primitive layer. An in-progress polygon renders as an open polyline with a start anchor and no fill.

## Point cloud

Point clouds never enter shapes or RBush and cannot be selected or dragged. A cloud consists of positions and colors and always sits below the annotation layer. Prefer setPointCloudAsync so a worker transfers and builds chunks while the main thread keeps rAF at 16.8 ms.

### Load a cloud asynchronously

```js
const n = 1000000
const positions = new Float32Array(n * 2) // image pixel coords [x0, y0, ...]
const colors = new Uint8Array(n * 4)      // exact RGBA

const info = await doodle.setPointCloudAsync(
  { positions, colors },
  { width, height, onProgress: (e) => console.log(e.phase, e.fraction) },
)
// info: { count, total, baseCount, buildMs, uploadMs, bounds, pointSize, worker, filter }
```

### Input formats

- positions: Float32Array(2N) (recommended) or number[]; a positions array can also be passed directly to setPointCloud.
- colors: Uint8Array(4N) exact RGBA; RGB, Uint32 0xRRGGBB, hex[] and a single color are also accepted.
- width / height: image pixel dimensions used for bounds and LOD tiles; the demo passes viewer.source dimensions.
- Worker chunking covers typed positions plus Uint8 / Uint32 / single-color colors; hex[] and number[] inputs are sent as a whole.
- setPointCloud(data, { width, height }) is the synchronous path — 1M blocks the main thread for ~0.3–0.4 s; setPointCloudAsync is recommended.

### Cloud methods

| Method | Description |
| --- | --- |
| `setPointCloud(data, { width, height, onProgress? })` | Synchronous build for small data / worker-less environments; resolves to the same info shape. |
| `setPointCloudAsync(data, { width, height, onProgress })` | Worker chunk transfer + async build; resolves to info. |
| `setPointCloudMode(mode)` | "auto" (LOD + hysteresis) or "exact". |
| `setPointCloudPointSize(px) / setPointCloudDensity(bool)` | Point size (CSS px) and the LOD density radius toggle. |
| `setPointCloudLodThreshold(t)` | LOD selection threshold in CSS px, default 13. |
| `getPointCloudInfo()` | Current cloud info: { count, total, baseCount, buildMs, uploadMs, bounds, pointSize, worker, filter, state }. |
| `pickPointCloud(cssX, cssY, radius?)` | CSS-pixel hit test; radius defaults to pointCloudHitRadius; returns { index, sourceIndex, x, y, color, ... } or null. |
| `clearPointCloud()` | Clears the point cloud and filter state. |
| `getPointCloudCategories()` | Palette categories [{ index, color, hex, rgba, count, key, other? }]. |
| `getPointCloudFilter()` | Current filter: { categories, count, total } or null. |
| `setPointCloudFilter({ categories }, options?)` | Show only selected categories (bin index or hex); null / all restores base; [] shows no points; accepts onProgress. |
| `clearPointCloudFilter()` | Clears filtering and restores the base cloud. |
| `queryPointCloud({ categories?, worldRect?, where?, visibleOnly?, limit?, offset? })` | Exact scan: base cloud by default, or the current filtered dataset with visibleOnly:true. Returns { count, total, points, categories, tookMs, checked, scanned, limit, offset, filterCategories }. |

### Category filter

```js
const cats = doodle.getPointCloudCategories()
await doodle.setPointCloudFilter({ categories: [cats[0].index, cats[2].index] })
// hex keys also work: { categories: ["#ffe66d", "#8a9bff"] }
// [] hides every point; null / all restores the base cloud
```

### Attribute query

```js
const q = doodle.queryPointCloud({
  categories: [0, 2],                       // optional: bins or hex[]
  worldRect: doodle.getVisibleWorldRect(),  // optional: visible viewport only
  where: (p) => p.rgba[0] >= 200,           // optional: arbitrary point predicate
  visibleOnly: false,                       // true: query the filtered dataset only
  limit: 5,
  offset: 0,
})
// { count, total, points, categories, tookMs, checked, scanned, limit, offset, filterCategories }
```

> Category-subset LOD is rebuilt in a worker and the latest selections are cached. The npm package includes point-cloud-worker.js; when self-hosting a build, keep it next to doodle.min.js.

### Behavior and caveats

- Read-only: individual cloud points cannot be selected, dragged or deleted, and never enter getShapes(), RBush or bounds. Replace the whole cloud with setPointCloudAsync (or setPointCloud); passing null is equivalent to clearPointCloud().
- Cloud points have no per-point id; sourceIndex maps back to the input order.
- Categories are palette color bins, not arbitrary continuous color ranges — use queryPointCloud({ where }) for arbitrary predicates. The latest three filtered subsets stay cached; adjust with pointCloudFilterCacheSize.
- LOD is approximate: overview uses a cell centroid and modal color, so rare colors can disappear in dense mixed areas. Switch to exact for per-point inspection at ≥ 4× (exact 1× at 1M is ~20–23 fps).
- Filtering builds a new subset dataset while retaining base, so peak memory is higher than a single base; clearPointCloud() asks the worker to release base.
- Worker is a module worker: new Worker(new URL('./point-cloud-worker.js', import.meta.url), { type: 'module' }). Bundlers must keep that URL, or inject via pointCloudWorkerFactory. Deploy point-cloud-worker.js next to doodle.min.js for the built bundle.
- queryPointCloud defaults to limit 100; count is the page length while total ignores limit / offset. It scans the base cloud by default and the current filtered dataset when visibleOnly:true.

## Callbacks

Connect UI state through createDoodle(conf) callbacks. Shapes passed to callbacks are deep copies; the consumer must write them back (the demo calls addShape / removeShape / updateShape from onAdd / onRemove / onUpdate).

| Callback | When / payload |
| --- | --- |
| `onAdd(shape)` | A new annotation has been created (drawing finished). |
| `onRemove(shape)` | Fired when the selected annotation is removed with the Delete key. |
| `onUpdate(shape)` | Fired when a whole-shape, anchor or point drag is released. |
| `onSelect(shape)` | A short click selects an annotation. |
| `onCancelSelect(shape)` | Clicking empty space to cancel the selection. |
| `onLoad()` | WebGL layers and canvases have initialized and the first frame was drawn. |
| `onPointHover(point \| null)` | Point cloud hover hit / leave. |
| `onPointClick(point)` | Clicking a point in the point cloud. |
| `onPointCloudProgress(ev)` | Async build / filter progress: { kind, phase, fraction, ... }. |
| `onRender(stats)` | Per-frame stats; the demo status bar and FPS read from it. |

> onPointCloudProgress can be passed in setPointCloudAsync options as onProgress or registered in conf; both receive phases and 0..1 progress.

## Performance and DPR

Doodle renders on demand and tunes quality to data size by default; every default can be overridden through options.

- **Three DPR-aware layers**: Cloud, annotation and overlay canvases each size to CSS × DPR (capped at 2) for sharp output on high-DPI displays.
- **Point cloud LOD**: Spatial tiles plus adaptive LOD aggregation; 1M averages 59–60 fps from home to 16× on DPR1 / DPR2, and Exact is stable at 60 fps from 4×.
- **Worker async builds**: setPointCloudAsync transfers chunks and builds off the main thread, keeping rAF at 16.8 ms; it falls back automatically without a worker.
- **Adaptive annotation DPR**: On DPR2 with ≥ 20k weighted primitives (e.g. 100k mixed), the shape layer drops to DPR1 during interaction and returns to a full-DPR still frame after ~180 ms; disable with adaptiveShapeDpr:false.
- **Render on demand**: No always-on ticker: render only on viewport, resize, data or interaction changes. 1M LOD JS is about 0.1–0.3 ms per frame.
- **Filters and queries**: Subset LOD is built in a worker and recent selections are cached; 1M attribute queries take roughly 5–20 ms.

> Check stats.shapeDprMode === "full" to confirm the full-DPR still frame has settled. Data size, DPR and exact frame rates depend on the device.

## Testing and verification

Node self-checks for the point-cloud data layer and core utilities (deep clone / geometry), a public declaration check and a full typecheck are included. The library and demo site are written in TypeScript for quick regression of logic and public types.

### Reproduce locally

```bash
pnpm test
pnpm typecheck

# or run individually
node --test doodle/tests/core-utils.test.ts
node doodle/tests/point-cloud.test.ts
pnpm test:types
```

- The 12 checks in core-utils.test.ts cover tag placement after mirroring and rotation, cloneDeep (nested data, shared references, cycles, built-ins, proxies, own __proto__), pointInFlatPolygon against the geometric 2.5.5 reference on random and boundary inputs (vertices, edges, odd trailing values, empty or degenerate rings), and segmentLength and its geometry.ts call sites.
- point-cloud.test.ts contains 13 checks: LOD conservation / centroid / mode, top-K, color inputs, hit vs brute force, arbitrary bounds, empty / single point, determinism, exact.cats, filter / sourceIndex, query / where / pagination / histograms.
- tsconfig.types.json type-checks doodle/tests/types.test.ts in strict mode, covering options, annotation / point-cloud APIs, query shapes and callback signatures.
- pnpm typecheck runs vue-tsc across the library, Vue templates, demo site and scripts. The library build compiles with tsc -p tsconfig.lib.json into .build-lib/, then Rollup bundles doodle-dist/.
- No ready-made rendering or performance harness ships in the repository; after integration, verify with browser DevTools and getStats().

## Limits and caveats

These constraints affect integration choices and performance expectations; pick APIs accordingly.

- **WebGL2 required**: There is no Canvas2D fallback; environments without WebGL2 fail on construction. Point clouds recover from context loss automatically; shape recovery is implemented but not stress-tested.
- **Point clouds are read-only**: Cloud points cannot be selected, dragged or removed individually. Replace the whole cloud with setPointCloudAsync / setPointCloud. There is no per-point id; use sourceIndex to map back to input order.
- **Synchronous build blocks**: setPointCloud takes ~0.3–0.4 s for 1M points. setPointCloudAsync still generates input on the main thread (e.g. demo data generation); provide your own worker or streamed input if needed.
- **Filtering and memory**: Categories are palette bins, not arbitrary continuous ranges — use queryPointCloud({ where }) for arbitrary predicates. Filtered subset datasets stay alongside base, with the latest three cached, so peak memory exceeds a single base.
- **LOD is approximate**: Overview uses a cell centroid and modal color, so rare colors can disappear in dense mixed areas. Switch to exact and inspect at ≥ 4× for per-point precision.
- **Annotation layer**: Committed shapes are stroke-only (no fill / text); exporting or JSON-serializing huge lists is slow; path / polygon edits rebuild the path buffer; hover at 10k+ shapes relies on RBush + Map.
- **Worker and bundling**: The worker is a module worker. Bundlers must keep new URL('./point-cloud-worker.js', import.meta.url), or inject via pointCloudWorkerFactory. The npm package includes point-cloud-worker.js; when self-hosting a build, place doodle-dist/point-cloud-worker.js next to the main file you use (doodle.min.js or doodle.standalone.min.js). Without module workers it falls back to the blocking main thread.
- **Browser-only**: Doodle depends on the DOM, Canvas and WebGL2; it does not run in Node.js or SSR. Import it on the browser side.
- **Package contents**: The npm package includes doodle.js, doodle.min.js, doodle.standalone.min.js, point-cloud-worker.js and index.d.ts plus bilingual READMEs, LICENSE and third-party notices; openseadragon is a peer dependency and is not bundled into the default builds. The standalone build inlines OSD for no-bundler / CDN use (unpkg / jsDelivr package entry points to it). Demo, docs source and tests are not included.

## FAQ

### How do I change or remove a tag?

tag is an optional string field on a shape. Modify it and call updateShape(shape); remove the field and call updateShape again to drop the tag.

### Why doesn't a drawn shape appear in the editor?

onAdd / onUpdate / onRemove only notify. Call doodle.addShape(shape) / updateShape(shape) / removeShape(shape) in those callbacks to write it in — this is exactly what the demo does.

### When should I use a shape versus a cloud point?

Use addShape / addShapes for editable annotations (tags, anchor editing). Use setPointCloudAsync for large point sets. Clouds never appear in getShapes() and layers clear independently.

### Does clear() remove the cloud?

No. clear() / clearShapes() only clear editable shapes. Use clearPointCloud() for the point cloud, or clearAll() when you really want both gone.

### The worker fails to load after building — what now?

The npm package already includes point-cloud-worker.js next to the entry files — avoid copying the main file without the worker. When self-hosting a build, place doodle-dist/point-cloud-worker.js next to doodle.min.js; Vite / source integration imports the worker via a module URL automatically. You can also set pointCloudUseWorker:false for a main-thread fallback.

### How do I export annotations?

getShapes() returns a deep copy of editable shapes, never the cloud. The demo's Copy annotations button JSON.stringify's that result into the clipboard.

### Can I create multiple Doodle instances?

Yes. Edit state lives per instance in _editState, so selection, dragging and callbacks stay isolated; each instance uses its own OpenSeadragon Viewer and canvases.

### Why does doodle.min.js still import openseadragon?

OpenSeadragon is a peer dependency: Doodle reuses the caller's Viewer. The default build keeps it external so apps do not ship a second copy (~275 KB minified). Resolve it with Vite / Rollup / Webpack. For direct browser loading, use doodle.standalone.min.js instead (@wtsml/doodle/standalone; also the unpkg / jsDelivr package entry), which inlines OSD and also exports OpenSeadragon. If you load the default build directly, configure an import map that points openseadragon at an ESM build (e.g. esm.sh), not at the package's UMD file.

---

**Contribution: [红叶](https://github.com/WT-SML)**

[Documentation](https://wt-sml.github.io/doodle/docs/) · [Live demo](https://wt-sml.github.io/doodle/) · [GitHub](https://github.com/WT-SML/doodle) · [中文 README](./README.md)

MIT License · © 2026 红叶
