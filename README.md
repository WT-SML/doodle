# Doodle 开发者文档

Doodle 是基于 OpenSeadragon 的 DeepZoom 标注插件。它采用三层 WebGL2 / Canvas2D 渲染，支持点云、LOD、类别筛选与属性查询，同时提供轻量的可编辑标注 API。本页说明如何安装、初始化并调用核心 API。

[![npm version](https://img.shields.io/npm/v/@wtsml/doodle.svg)](https://www.npmjs.com/package/@wtsml/doodle) [![license](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE) [![types](https://img.shields.io/badge/types-TypeScript-3178c6.svg)](https://www.typescriptlang.org/)

[在线文档](https://wt-sml.github.io/doodle/docs/) · [在线 Demo](https://wt-sml.github.io/doodle/) · [GitHub](https://github.com/WT-SML/doodle) · [English README](./README.en.md)

从 npm 安装：

```bash
npm install @wtsml/doodle openseadragon
```

## 目录

- [快速开始](#快速开始)
- [createDoodle 配置](#createdoodle-配置)
- [标注 API 与数据格式](#标注-api-与数据格式)
- [点云](#点云)
- [事件与回调](#事件与回调)
- [性能与 DPR](#性能与-dpr)
- [测试与验证](#测试与验证)
- [限制与注意事项](#限制与注意事项)
- [常见问题](#常见问题)

## 快速开始

从 npm 安装：npm install @wtsml/doodle openseadragon。源码位于 doodle/（TypeScript），库构建产物在 doodle-dist/（doodle.js / doodle.min.js，另需同目录 point-cloud-worker.js）。默认构建把 OpenSeadragon 作为 peer dependency external；无打包器 / CDN 场景使用内联 OSD 的 doodle.standalone.min.js。

### 1. 运行 Demo 或构建库

```bash
pnpm install
pnpm dev                 # http://localhost:5173/doodle/
pnpm build               # Demo 静态产物 -> docs/
pnpm build-lib           # 库 -> doodle-dist/
```

### 2. 安装并引入 createDoodle

从 npm 安装，或使用本地源码（TypeScript）/ 构建产物；Doodle 提供 ESM 入口（默认导出与具名导出 createDoodle、Doodle、OpenSeadragon），并内置完整的 TypeScript 类型声明（DoodleOptions、DoodleShape、DoodlePointCloudInfo 等）：

```js
npm install @wtsml/doodle openseadragon

import { createDoodle } from "@wtsml/doodle"
// 或本地源码（TypeScript）/ 构建产物
import { createDoodle } from "./doodle/main.ts"
import { createDoodle } from "./doodle-dist/doodle.min.js"
```

### 3. 准备 OpenSeadragon Viewer

Doodle 复用 Viewer 的 viewport、缩放和平移；也可以叠加已有的 OSD 配置。

```js
import OpenSeadragon from "openseadragon"

const viewer = OpenSeadragon({
  id: "osd",
  tileSources: "/demo.dzi",
  showNavigationControl: false,
})
```

### 4. 创建 Doodle 并添加标注

绘制/编辑完成时 Doodle 会调用 onAdd / onUpdate 等回调，Demo 在回调里把深拷贝写回实例。

```js
const doodle = createDoodle({
  viewer,
  onLoad: () => console.log("Doodle ready"),
  onAdd: (shape) => doodle.addShape(shape),
  onRemove: (shape) => doodle.removeShape(shape),
  onUpdate: (shape) => doodle.updateShape(shape),
})

doodle.addShapes([
  { id: 1, type: "rect", pos: [100, 120, 400, 240], color: "#ffe66d", tag: "矩形 01" },
  { id: 2, type: "point", pos: [640, 400], color: "#ff5d6c", tag: "点 02" },
])
doodle.setMode(doodle.tools.rect)
```

### 5. 无打包器 / CDN：使用 standalone 入口

不方便用 Vite / Rollup / Webpack 时，改用 doodle.standalone.min.js：OpenSeadragon 已内联，并从同一模块以 OpenSeadragon 具名导出，原生 ESM 即可从 CDN 直接加载。默认的 doodle.js / doodle.min.js 保持 external OSD、体积更小；请把 point-cloud-worker.js 放到 standalone 同目录（或设 pointCloudUseWorker:false）。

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

> onLoad 在 WebGL 层与三层 canvas 初始化、首帧渲染后的下一个 microtask 触发。

## createDoodle 配置

createDoodle(conf) 的完整字段如下。除 viewer 外均可选，未传入时使用默认值。

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `viewer` | `必填` | OpenSeadragon.Viewer 实例。 |
| `onLoad` | `—` | 三层 canvas 初始化并完成首帧后触发（下一 microtask）。 |
| `onAdd / onRemove / onUpdate` | `—` | Demo 中分别调用 doodle.addShape / removeShape / updateShape。 |
| `onSelect / onCancelSelect` | `—` | 选中 / 取消选中回调。 |
| `onPointHover(point \| null)` | `—` | 点云悬停命中；point 含 index、sourceIndex、x、y、color 等。 |
| `onPointClick(point)` | `—` | 点云点击命中。 |
| `onPointCloudProgress(ev)` | `—` | 异步构建 / 筛选进度 { kind, phase, fraction, ... }（0..1 单调）。 |
| `onRender(stats)` | `—` | 每帧统计，可用于 HUD 或 benchmark。 |
| `maxPixelRatio` | `2` | CSS 层 canvas 的 DPR 上限，支持 1.25 / 1.5 等小数。 |
| `pointCloudPointSize` | `4` | 点云基础点径（CSS px）。 |
| `pointCloudLodThreshold` | `13` | LOD 阈值：最粗满足 cell × scale ≤ T 的层。 |
| `pointCloudDensity` | `true` | LOD 聚合点按 count 放大半径（4 × clamp(1 + 0.2·log2(count), 1, 2)）。 |
| `pointCloudDensityK / pointCloudDensityMax` | `0.2 / 2` | 密度半径公式里的增长系数 K 与最大倍率 Max。 |
| `pointCloudHitRadius` | `10` | 点云悬停 / 点击命中半径（CSS px）。 |
| `pointCloudLod` | `true` | false 时初始即 exact（仍可在运行时切回 auto）。 |
| `pointCloudBuildOptions` | `—` | 透传给 buildPointCloud 的默认构建选项。 |
| `pointCloudUseWorker` | `true` | 用 module Worker 做 build / filter；false 强制主线程回退。 |
| `pointCloudWorkerChunkBytes` | `1 MiB` | 分块发送 positions / colors 的块大小（256 KiB–8 MiB）。 |
| `pointCloudFilterCacheSize` | `3` | 最近筛选子集 dataset 的缓存数。 |
| `pointCloudWorkerClient` | `PointCloudWorkerClient` | 可注入自定义 Worker client 构造器。 |
| `pointCloudWorkerFactory` | `—` | 可注入 () => Worker-like，用于测试或自定义 worker 路径。 |
| `adaptiveShapeDpr` | `true` | ≥ adaptiveShapeDprMinShapes 加权图元时，交互期 shape 层自动降 DPR。 |
| `adaptiveShapeDprMinShapes` | `20000` | 加权图元阈值：shapes.length + pathInstancesTotal / 4。 |
| `adaptiveShapeDprValue` | `1` | 交互期 shape canvas 的 pixel ratio。 |
| `shapeSettleMs` | `180` | 停手后恢复全 DPR 的等待时长。 |

> 除 viewer 外所有字段均可选；上表为 createDoodle(conf) 的完整配置项。

## 标注 API 与数据格式

少量可编辑标注保存在 shapes 中。每个 shape 是普通对象，id 可为 number 或 string；不传 id 时自动分配递增 number。传入 tag 会在 shape 上方渲染圆角标签（直线 / 箭头挂在中点）。

### 添加标注与切换工具

```js
doodle.addShapes([
  { id: 1, type: "rect", pos: [100, 120, 400, 240], color: "#ffe66d", tag: "矩形 01" },
  { id: 2, type: "polygon", pos: [800, 300, 980, 360, 920, 600, 760, 520], color: "#9be564" },
  { id: 3, type: "point", pos: [640, 400], color: "#ff5d6c" },
])

doodle.setMode(doodle.tools.rect)   // 工具键：move / rect / polygon / circle / ellipse / path / closed_path / line / arrow_line / point
```

### shape 类型与 pos

| type | pos 结构 |
| --- | --- |
| `rect` | `[x, y, w, h]` |
| `polygon` | `[x1, y1, x2, y2, ...]（闭合）` |
| `circle` | `[cx, cy, r]` |
| `ellipse` | `[cx, cy, rx, ry]` |
| `path` | `[x1, y1, x2, y2, ...]（开放）` |
| `closed_path` | `[x1, y1, x2, y2, ...]（闭合）` |
| `line` | `[x1, y1, x2, y2]` |
| `arrow_line` | `[x1, y1, x2, y2]` |
| `point` | `[cx, cy]` |

### shape 字段

| 字段 | 说明 |
| --- | --- |
| `id` | number 或 string；省略时自动分配递增 number；重复 numeric id 会被重新分配，避免 Map 覆盖。 |
| `type` | rect / polygon / circle / ellipse / path / closed_path / line / arrow_line / point；move 是工具模式，不是 shape 类型。 |
| `pos` | 按上表的数组结构，坐标为图像像素。 |
| `color` | CSS 颜色字符串（hex / rgb 等）；写入前可由 parseColor 解析。 |
| `readonly` | 可选 boolean；单个 shape 的只读控制。 |
| `tag` | 可选字符串，在图形上方显示圆角标签（彩色圆点、描边和引导线）。镜像后仍按屏幕方向定位，矩形取左上角，圆和椭圆取顶部，直线和箭头取中点。可用 updateShape 修改或删除。 |

### 常用方法

| 方法 | 说明 |
| --- | --- |
| `addShape(s) / addShapes(list)` | 添加并克隆；自动补 id / color；进入 GPU 层。 |
| `removeShape(s) / removeShapes(list)` | 传 shape 或 id 均可。 |
| `updateShape(s) / updateShapes(list)` | 原地更新（保留 shapes 顺序）；触发 GPU 增量更新。 |
| `getShapes() / getShapeById(id)` | 返回可编辑 shapes 的深拷贝（不含点云）。 |
| `selectShape(s) / cancelSelectShape()` | 编程选中 / 取消；选中期间 GPU 原实例隐藏，overlay 画 temp。 |
| `clear() / clearShapes() / clearAll()` | 前两者只清可编辑 shapes；clearAll() 同时清空点云。 |
| `setMode(mode)` | 切换 10 种工具之一；内部按 move 工具切换平移，并取消当前选中。 |
| `setReadOnly(bool)` | 关闭编辑 / 悬停编辑；点云仍可 hover / pick。 |
| `setStrokeWidth(px) / setPointRadius(px)` | 描边与点半径均为屏幕恒定 CSS px。 |
| `setStrokeStyle({ join, cap, miterLimit }) / getStrokeStyle()` | join：miter \| bevel \| round；cap：butt \| round；miterLimit ≥ 1；默认 miter / butt / 10；temp 与 hover overlay 同步。 |
| `setDefaultColor(c) / setBrushColor(c)` | 设置后续绘制使用的颜色。 |
| `getShapeCenter(s) / moveToShape(s, immediately)` | 获取中心 / 将视野移动到指定 shape。 |
| `getScale() / getHomeScale() / getVisibleWorldRect(paddingCss?)` | 当前缩放比例与可见世界 AABB（旋转 / flip 也正确）。 |
| `setAdaptiveShapeDpr(bool)` | 开关超大标注场景交互期 shape 层 DPR 自适应（默认开）。 |
| `generatePoints()` | no-op；点由 shape 层与点云层渲染，保留以兼容旧回调。 |
| `parseColor(color)` | 解析颜色字符串为内部 RGBA 表示。 |
| `getStats() / destroy()` | 渲染统计；销毁事件、三层 canvas 与点云。 |

### 行为约定

- 长按拖动释放会提交 onUpdate 并保持选中；整形状、锚点与 point 拖动均生效。
- rect 圆角为屏幕恒定约 2.5 CSS px；polygon / path / closed_path 折点使用小圆角 fillet，按缩放重建。
- 允许少量 point shape 像其他图形一样选中、拖动、删除；大量点请用 setPointCloud，它不进 shapes、不进 RBush、不可编辑。
- shape 字段与坐标语义保持稳定；id 可以是 number 或 string。
- committed 形状只描边，不实现 fill / text；临时与悬浮填充由 Canvas2D overlay 绘制。默认 join=miter / cap=butt / miterLimit=10，miterLimit 超限时按顶点 fallback bevel。
- z-order 固定 path 层先画、primitive 层后画；新画 polygon 进行中为开放折线 + 起点锚点（无填充）。

## 点云

点云不进 shapes、不进入 RBush，也不可选中或拖动；数据由 positions 与 colors 组成，始终位于标注层下方。推荐用 setPointCloudAsync 让 Worker 分块传输并异步构建，主线程 rAF 保持 16.8ms。

### 异步加载点云

```js
const n = 1000000
const positions = new Float32Array(n * 2) // 图像像素坐标 [x0, y0, ...]
const colors = new Uint8Array(n * 4)      // 精确 RGBA

const info = await doodle.setPointCloudAsync(
  { positions, colors },
  { width, height, onProgress: (e) => console.log(e.phase, e.fraction) },
)
// info: { count, total, baseCount, buildMs, uploadMs, bounds, pointSize, worker, filter }
```

### 输入格式

- positions：Float32Array(2N)（推荐）或 number[]；也可直接把 positions 数组传给 setPointCloud。
- colors：Uint8Array(4N) 精确 RGBA；也支持 RGB、Uint32 0xRRGGBB、hex[] 或单一颜色。
- width / height：图像像素尺寸，用于 bounds 与 LOD 分块；Demo 传入 viewer.source 的尺寸。
- Worker 分块覆盖 typed positions + Uint8 / Uint32 / 单色 colors；hex[] / number[] 等整包传递。
- setPointCloud(data, { width, height }) 为同步 API，1M 会阻塞主线程约 0.3–0.4s；setPointCloudAsync 为推荐路径。

### 点云方法

| 方法 | 说明 |
| --- | --- |
| `setPointCloud(data, { width, height, onProgress? })` | 同步构建（小数据 / 无 Worker 环境）；返回与 setPointCloudAsync 相同的 info。 |
| `setPointCloudAsync(data, { width, height, onProgress })` | Worker 分块传输 + 异步构建，返回 info。 |
| `setPointCloudMode(mode)` | "auto"（LOD + hysteresis）\| "exact"。 |
| `setPointCloudPointSize(px) / setPointCloudDensity(bool)` | 点径（CSS px）与 LOD 密度半径开关。 |
| `setPointCloudLodThreshold(t)` | LOD 选择阈值（CSS px），默认 13。 |
| `getPointCloudInfo()` | 当前点云信息：{ count, total, baseCount, buildMs, uploadMs, bounds, pointSize, worker, filter, state }。 |
| `pickPointCloud(cssX, cssY, radius?)` | 按 CSS 像素命中；命中半径默认 pointCloudHitRadius；返回 { index, sourceIndex, x, y, color, ... } 或 null。 |
| `clearPointCloud()` | 清空点云与筛选状态。 |
| `getPointCloudCategories()` | 调色板类别 [{ index, color, hex, rgba, count, key, other? }]。 |
| `getPointCloudFilter()` | 当前筛选：{ categories, count, total } 或 null。 |
| `setPointCloudFilter({ categories }, options?)` | 只显示指定类别（bin index 或 hex）；null / 全选恢复 base，空数组 [] 不显示点；可传 onProgress。 |
| `clearPointCloudFilter()` | 清除筛选并恢复 base 点云。 |
| `queryPointCloud({ categories?, worldRect?, where?, visibleOnly?, limit?, offset? })` | 精确扫描：默认 base 点云；visibleOnly:true 查询当前筛选后的 dataset。返回 { count, total, points, categories, tookMs, checked, scanned, limit, offset, filterCategories }。 |

### 类别筛选

```js
const cats = doodle.getPointCloudCategories()
await doodle.setPointCloudFilter({ categories: [cats[0].index, cats[2].index] })
// 也可以用 hex：{ categories: ["#ffe66d", "#8a9bff"] }
// 空数组 [] = 不显示任何点；null / 全选 = 恢复 base
```

### 属性查询

```js
const q = doodle.queryPointCloud({
  categories: [0, 2],                       // 可选：bin 或 hex[]
  worldRect: doodle.getVisibleWorldRect(),  // 可选：仅当前视野
  where: (p) => p.rgba[0] >= 200,           // 可选：任意点属性条件
  visibleOnly: false,                       // true：只查当前筛选后的可见点
  limit: 5,
  offset: 0,
})
// { count, total, points, categories, tookMs, checked, scanned, limit, offset, filterCategories }
```

> 类别子集 LOD 在 Worker 中重新聚合并缓存最近选择；npm 包已自带 point-cloud-worker.js，自行构建 / 部署时需把它与 doodle.min.js 放在同目录。

### 行为与注意事项

- 点云只读：不能单独选中 / 拖动 / 删除点，也不进入 getShapes()、RBush 与 bounds；全量替换用 setPointCloudAsync（或 setPointCloud），传入 null 等同于 clearPointCloud()。
- 云点没有 per-point id；sourceIndex 可映射回输入顺序。
- 类别筛选基于调色板颜色 bin，不是任意连续颜色范围；任意属性条件用 queryPointCloud({ where })。最近 3 个筛选子集缓存在内存中，可用 pointCloudFilterCacheSize 调整。
- LOD 是近似：overview 使用格内质心 + 众数色，密集多色区域可能丢失少数色；需要逐点精确时切 exact 并在 4× 以上查看（exact 1× 1M 约 20–23fps）。
- 筛选会构建新的子集 dataset 并保留 base，内存峰值会高于单 base；clearPointCloud() 会请求 Worker 释放 base。
- Worker 为 module Worker：new Worker(new URL('./point-cloud-worker.js', import.meta.url), { type: 'module' })；打包器需保留该 URL，或用 pointCloudWorkerFactory 注入；doodle-dist 部署时需将 point-cloud-worker.js 与 doodle.min.js 放在同目录。
- queryPointCloud 的 limit 默认 100，count 为当页长度，total 不受 limit / offset 影响；默认扫描 base 点云，visibleOnly:true 时扫描当前筛选后的 dataset。

## 事件与回调

通过 createDoodle(conf) 的回调接入 UI 状态；回调里的 shape 是深拷贝，需要消费方调用对应方法写回编辑器（Demo 中 onAdd / onRemove / onUpdate 分别调用 addShape / removeShape / updateShape）。

| 回调 | 触发时机 / 载荷 |
| --- | --- |
| `onAdd(shape)` | 新标注创建完成（绘制结束）时触发。 |
| `onRemove(shape)` | 按 Delete 键删除选中标注时触发。 |
| `onUpdate(shape)` | 整体拖动、锚点拖动或点拖动释放时触发。 |
| `onSelect(shape)` | 短按选中标注时触发。 |
| `onCancelSelect(shape)` | 点击空白取消选择时触发。 |
| `onLoad()` | WebGL 层与三层 canvas 初始化、首帧完成后触发。 |
| `onPointHover(point \| null)` | 点云悬停命中 / 离开时触发。 |
| `onPointClick(point)` | 点击点云中的点命中时触发。 |
| `onPointCloudProgress(ev)` | 异步构建 / 筛选进度：{ kind, phase, fraction, ... }。 |
| `onRender(stats)` | 每帧统计；Demo 的底部状态栏与 FPS 由它更新。 |

> onPointCloudProgress 既可在 setPointCloudAsync 的 options 中传入 onProgress，也可通过 conf 注册；两者都会收到阶段与 0..1 进度。

## 性能与 DPR

Doodle 默认按需渲染，并按数据规模自动调节质量；以下默认值均可通过配置覆盖。

- **三层 DPR-aware 渲染**：点云层、标注层、overlay 各自适配 DPR；backing store = CSS × DPR，默认上限 2，高 DPI 下保持清晰。
- **点云 LOD**：空间分块 + 自适应 LOD 聚合；1M 在 DPR1 / DPR2 下 home → 16× 平均 59–60fps，Exact 4× 起稳定 60fps。
- **Worker 异步构建**：setPointCloudAsync 分块传输并构建，主线程 rAF 保持 16.8ms；无 Worker 时自动回退主线程。
- **自适应标注 DPR**：DPR2 下 ≥ 2 万加权图元（如 100k 混合）交互时自动降 shape 层到 DPR1，停手约 180ms 后恢复全 DPR 静帧；可 adaptiveShapeDpr:false 关闭。
- **按需渲染**：无常驻 ticker；仅在 viewport、resize、数据或交互变化时渲染。1M LOD 每帧 JS 约 0.1–0.3ms。
- **筛选与查询**：类别筛选子集 LOD 在 Worker 中聚合，缓存最近 3 个选择；1M 属性查询约 5–20ms。

> 判断静帧是否恢复全 DPR 可看 stats.shapeDprMode === "full"；数据量、DPR 与具体帧率会随设备变化。

## 测试与验证

仓库提供点云数据层与核心工具（深拷贝 / 几何）的 Node 自检、公开类型声明检查与全量类型检查；源码与演示站均为 TypeScript，修改后可快速回归核心数据逻辑与公开类型。

### 本地复跑

```bash
pnpm test
pnpm typecheck

# 也可单独执行
node --test doodle/tests/core-utils.test.ts
node doodle/tests/point-cloud.test.ts
pnpm test:types
```

- core-utils.test.ts 的 12 项测试覆盖镜像和旋转后的标签定位、cloneDeep（共享引用、循环、内建类型、代理、`__proto__` 自有属性）、pointInFlatPolygon 与 geometric 2.5.5 参考实现的随机及边界差分（顶点、边、奇数尾项、空或退化多边形），以及 segmentLength 和它在 geometry.ts 中的调用。
- point-cloud.test.ts 共 13 项：LOD count 守恒 / 质心 / 众数、top-K、颜色输入、hit vs 暴力、任意 bounds、空 / 单点、确定性、exact.cats、filter / sourceIndex、query / where / 分页 / 直方图。
- tsconfig.types.json 对 doodle/tests/types.test.ts 做严格模式检查，覆盖配置项、标注 / 点云 API、查询与事件回调签名。
- pnpm typecheck 使用 vue-tsc 检查库、Vue 组件模板、演示站与脚本；库构建先执行 tsc -p tsconfig.lib.json 生成 .build-lib/，再由 Rollup 打包到 doodle-dist/。
- 渲染正确性与性能验证不在仓库内提供现成脚本，集成后可结合浏览器 DevTools 与 getStats() 自行验证。

## 限制与注意事项

以下约束会影响集成方式与性能预期，请按场景选择 API。

- **WebGL2 必需**：没有 Canvas2D 降级；不支持 WebGL2 的浏览器 / 环境构造会失败。context loss 后点云会自动恢复；标注层实现了恢复逻辑，但未做专门压力测试。
- **点云只读**：不能单独选中 / 拖动 / 删除云点；全量替换用 setPointCloudAsync / setPointCloud；没有 per-point id，可用 sourceIndex 映射输入顺序。
- **同步构建阻塞主线程**：setPointCloud 构建 1M 点约 0.3–0.4s；setPointCloudAsync 的输入生成（如 Demo 造数）仍在主线程，可自行用 Worker / 流式输入。
- **筛选与内存**：类别筛选按调色板 bin 进行，不是任意连续颜色范围；任意属性条件用 queryPointCloud({ where })。筛选子集 dataset 与 base 同时保留并缓存最近 3 个，内存峰值高于单 base。
- **LOD 是近似**：overview 使用格内质心 + 众数色，密集多色区域可能丢失少数色；需要逐点精确时切 exact，并在 4× 以上查看。
- **标注层**：committed 形状只描边，不实现 fill / text；大列表导出 / JSON 序列化较慢；path / polygon 增删改会重建 path 缓冲；10k+ 形状的 hover 依赖 RBush + Map。
- **Worker 与打包**：Worker 为 module Worker；打包器需保留 new URL('./point-cloud-worker.js', import.meta.url)，或注入 pointCloudWorkerFactory；npm 包已附带同目录 point-cloud-worker.js；自行托管构建产物时需把 doodle-dist/point-cloud-worker.js 与所用的主文件（doodle.min.js 或 doodle.standalone.min.js）放在同目录。无 module Worker 时回退主线程（会阻塞）。
- **仅浏览器**：Doodle 依赖 DOM、Canvas 与 WebGL2，不支持在 Node.js 中直接运行或 SSR；请在浏览器端引入。
- **包内容**：npm 包包含 doodle.js、doodle.min.js、doodle.standalone.min.js、point-cloud-worker.js、index.d.ts，以及中英文 README、LICENSE 与第三方许可声明；openseadragon 为 peer dependency，默认构建不内联；standalone 构建内联 OSD，供无打包器 / CDN 使用（unpkg / jsDelivr 包入口指向它）；Demo、文档源码与测试不在包内。

## 常见问题

### 如何修改或删除 tag？

tag 是 shape 的可选字符串字段；修改后调用 updateShape(shape) 更新，去掉该字段并再次 updateShape 即可移除。

### 为什么绘制后 shape 没有出现在编辑器里？

onAdd / onUpdate / onRemove 只负责通知；在回调里调用 doodle.addShape(shape) / updateShape(shape) / removeShape(shape) 才会真正写入。Demo 即采用这一模式。

### 点云和可编辑标注如何选择？

少量可编辑标注使用 addShape / addShapes（含 tag、锚点编辑）；大量点使用 setPointCloudAsync。点云不会进入 getShapes()，两者图层和清空操作相互独立。

### clear() 会把点云也清掉吗？

不会。clear() / clearShapes() 只清可编辑 shapes；清空点云用 clearPointCloud()；需要全部清空时用 clearAll()。

### 构建后 Worker 加载失败怎么办？

npm 包已包含同目录的 point-cloud-worker.js，请勿单独拷贝主文件而漏掉 worker。自行构建 / 托管时，把 doodle-dist/point-cloud-worker.js 与 doodle.min.js 放在同目录；Vite / ESM 源码集成会通过 module URL 自动引入。也可用 pointCloudUseWorker:false 强制主线程回退。

### 如何导出标注数据？

getShapes() 返回可编辑 shapes 的深拷贝（不含点云）；Demo 的「复制标注信息」即把该结果 JSON.stringify 后写入剪贴板。

### 可以同时创建多个 Doodle 实例吗？

可以。编辑状态保存在实例级 _editState，各实例的选取、拖拽与回调互不串扰；每个实例使用独立的 OpenSeadragon Viewer 与 canvas。

### 为什么 doodle.min.js 里还要 import openseadragon？

OpenSeadragon 是 peer dependency，Doodle 复用调用方的 Viewer。默认构建将其设为 external，避免每个应用重复打入约 275 KB（minified）的 OSD。请用 Vite / Rollup / Webpack 等打包器解析；直接浏览器加载时可改用内联 OSD 的 doodle.standalone.min.js（@wtsml/doodle/standalone，也是 unpkg / jsDelivr 默认入口），它会同时导出 OpenSeadragon；若坚持直接加载默认构建，则需用 import map 把 openseadragon 指向可用的 ESM 构建（例如 esm.sh），不能直接映射包内的 UMD 文件。

---

**贡献：[红叶](https://github.com/WT-SML)**

[在线文档](https://wt-sml.github.io/doodle/docs/) · [在线 Demo](https://wt-sml.github.io/doodle/) · [GitHub](https://github.com/WT-SML/doodle) · [English README](./README.en.md)

MIT License · © 2026 红叶
