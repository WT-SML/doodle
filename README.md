# Doodle 2.0

Doodle 是一个基于 OpenSeadragon 的 deepzoom 绘图标注插件。2.0 把渲染核心从 “Pixi 每帧重建 Graphics + 每帧全量重写点 buffer” 改为 **三层 DPR-aware WebGL2 / Canvas2D 渲染**：

- **百万点只读点云**：空间分块 + 自适应 LOD 聚合，1,000,000 点在 DPR1 / DPR2、home → 16× auto LOD 平均 59–60fps；exact 4× 起稳定 60fps；逐点精确颜色、网格命中查询。
- **少量可编辑标注**：沿用 v1 的 10 种工具、锚点、整形状/点拖动、polygon 闭合等编辑语义；底层改为 WebGL2 SDF / 屏幕空间 capsule 描边 + Canvas2D overlay，2px CSS 描边任意缩放恒定，DPR2 解析抗锯齿。
- **高 DPI 清晰**：所有 canvas 的 backing store = CSS × DPR（默认上限 2），修复了 1.x 在 DPR2 下 Pixi 被放大的模糊根因。
- **按需渲染**：不再常驻 ticker；仅在 OSD viewport / resize / 数据/交互变化时渲染（1M LOD 每帧 JS 约 0.1–0.3ms）。

> 1.x 的源码与完整旧文档保留在 [`doodle/`](./doodle) 和 [`README-v1.md`](./README-v1.md)。
> Demo 默认展示 2.0；`?legacy=1` 可切回 1.x 页面。

---

## 快速开始（Demo）

```bash
pnpm install
pnpm dev
# 打开 http://localhost:5173/doodle/
# 1.x 旧 demo：http://localhost:5173/doodle/?legacy=1
```

Demo 使用仓库内的 4096×4096 本地 DZI（`public/demo.dzi` + `public/demo_files/`，来自研究阶段 `research/assets/test.dzi`），不依赖外网。

可操作内容：

- 左侧工具 10 种（移动 / 矩形 / 多边形 / 圆 / 椭圆 / 路径 / 闭合路径 / 直线 / 箭头 / 点），支持调色、锚点编辑、拖拽整形状、Delete 删除、只读开关。
- **1M / 100k / 10k** 按钮加载只读点云；可切 `LOD auto` / `Exact 全量`、点径、密度半径；悬停显示点信息，点击回调只读点。
- `示例`、`1k 点`、`10k 点`、`1k 矩形`、`10k 矩形`、`10k 混合` 用于观察可编辑层；`1k×100pt 多边形` 在验收脚本中覆盖。
- 旋转 ±5°、镜像、回首页；右侧/侧栏实时显示点云 LOD 层、实例数、draw calls、render CPU。

生产构建（GitHub Pages 用的 `docs/`）：

```bash
pnpm build        # -> docs/
pnpm preview
```

---

## 安装 / 引入

2.0 源码在 [`doodle2/`](./doodle2)，库构建产物在 [`doodle2-dist/`](./doodle2-dist)（`doodle2.js` 1.91 MB / `doodle2.min.js` 451 KB，含 OpenSeadragon 等依赖）。**本次实现尚未发布到 npm**；1.x 的 `@wtsml/doodle` 包保持不变。

```js
// 源码（Vite / 支持 ESM 的打包器）
import { createDoodle } from "./doodle2/main.js"

// 或构建产物
import { createDoodle } from "./doodle2-dist/doodle2.min.js"
```

构建 2.0 库：

```bash
pnpm build-doodle2   # rollup.v2.config.js -> doodle2-dist/doodle2.js + doodle2.min.js
```

`createDoodle(conf)` 的 conf：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `viewer` | 必填 | `OpenSeadragon.Viewer` 实例 |
| `onLoad` | — | WebGL 层/三层 canvas 初始化完成、首帧渲染后回调（下一个 microtask） |
| `onAdd` / `onRemove` / `onUpdate` | — | 与 v1 一致；Demo 中分别是 `doodle.addShape/removeShape/updateShape` |
| `onSelect` / `onCancelSelect` | — | 与 v1 一致 |
| `onPointHover(point \| null)` | — | **新增** 只读云悬停命中（`{index, sourceIndex, x, y, color, ...}`） |
| `onPointClick(point)` | — | **新增** 只读云点击命中 |
| `onRender(stats)` | — | **新增** 每帧统计（可选，用于 HUD/benchmark） |
| `maxPixelRatio` | `2` | CSS 层 canvas 的 DPR 上限（1.25/1.5 等小数也支持；canvas 尺寸 = `round(css*dpr)`） |
| `pointCloudPointSize` | `4` | 只读云基础点径（CSS px） |
| `pointCloudLodThreshold` | `13` | LOD 选择阈值（CSS px）：最粗满足 `cell×scale ≤ T` 的层 |
| `pointCloudDensity` | `true` | LOD 聚合点按 count 放大半径 `4×clamp(1+0.2·log2(count),1,2)` |
| `pointCloudDensityK` / `Max` | `0.2` / `2` | 密度半径参数 |
| `pointCloudHitRadius` | `10` | 只读云悬停/点击命中半径（CSS px） |
| `pointCloudLod` | `true` | `false` 时初始即 exact（仍可运行时切回 auto） |
| `pointCloudBuildOptions` | — | 透传给 `buildPointCloud` 的默认选项（见下） |

> 旧的 `createDoodle({viewer, onAdd, ...})` 用法无需改动。`onLoad` 在 2.0 是同步初始化后触发，不会像 v1 那样等待 Pixi async 创建。

---

## 核心 API

### 1) 可编辑 shapes（与 v1 相同的 10 种工具）

```js
const doodle = createDoodle({
  viewer,
  onAdd: (shape) => doodle.addShape(shape),
  onRemove: (shape) => doodle.removeShape(shape),
  onUpdate: (shape) => doodle.updateShape(shape),
  onSelect: (shape) => {},
  onCancelSelect: (shape) => {},
  onPointHover: (p) => {},   // 只读点云
  onPointClick: (p) => {},
})

doodle.addShapes([
  { id: 1, type: "rect", pos: [100, 120, 400, 240], color: "#ffe66d" },
  { id: 2, type: "point", pos: [640, 400], color: "#ff5d6c" },
  { id: 3, type: "polygon", pos: [800, 300, 980, 360, 920, 600, 760, 520], color: "#9be564" },
])
doodle.setMode(doodle.tools.rect)
```

- `id`：**可为 number 或 string**。不传时自动分配递增 number（不再依赖 `uuid`、不存在 36 字符 string id）；传 string 完全兼容 v1。新绘制的 shape 自动得到 numeric id（truthy）。
- shape 数据：`{ id, type, pos, color, readonly? }`，`pos` 与 v1 完全一致：rect `[x,y,w,h]`、polygon/closed_path/path 扁平 `[x,y,...]`、circle `[cx,cy,r]`、ellipse `[cx,cy,rx,ry]`、line/arrow_line `[x1,y1,x2,y2]`、point `[cx,cy]`。
- **允许少量 `point` shape 像其它图形一样编辑**（选中、锚点/整形状拖动、绘制、删除）；百万级点请用下面的 `setPointCloud`，它不进 `shapes`、不进 RBush、不可编辑。

主要方法与 v1 兼容：

| 方法 | 说明 |
| --- | --- |
| `addShape(s)` / `addShapes(list)` | 添加并克隆；自动补 id/color；进入 GPU 层 |
| `removeShape(s)` / `removeShapes(list)` | 传 shape 或 id 均可 |
| `updateShape(s)` / `updateShapes(list)` | 原地更新（保留 shapes 顺序）；触发 GPU 增量更新 |
| `getShapes()` / `getShapeById(id)` | 返回可编辑 shapes 的深拷贝（**不含只读点云**） |
| `selectShape(s)` / `cancelSelectShape()` | 编程选中/取消；选中期间 GPU 原实例 hidden，overlay 画 temp |
| `clear()` | 只清可编辑 shapes（v1 语义） |
| `clearShapes()` | 同上，语义更明确 |
| `clearAll()` | **新增**：清可编辑 shapes + 只读点云 |
| `setMode(mode)` | 10 种工具；内部 `setPan(mode === move)`，取消当前选中 |
| `setReadOnly(bool)` | 关闭编辑/悬停编辑（只读云仍可 hover/pick） |
| `setDefaultColor(c)` / `setBrushColor(c)` | 与 v1 同 |
| `setStrokeWidth(px)` / `setPointRadius(px)` | **新增 setter**：2.0 描边/点半径也是屏幕恒定 CSS px |
| `getShapeCenter(s)` / `moveToShape(s, immediately)` | 与 v1 同 |
| `getScale()` / `getHomeScale()` | CSS px / image px；home 为 OSD 适配比例 |
| `generatePoints()` | 兼容 no-op（不再有独立 point mesh） |
| `getStats()` | **新增**：shape/point renderer、camera、DPR、lastRender 等 |
| `parseColor(color)` | 与 v1 同 |
| `destroy()` | 移除事件/观察器/三层 canvas，释放 GPU 与只读云 |

交互语义与 v1 一致之外，2.0 修复了 v1 的一个编辑缺陷：**长按拖动释放现在会真正提交 `onUpdate`**（整形状拖动、锚点拖动、点拖动均会落盘并保持选中）。编辑器状态从模块级变量改为实例级 `_editState`，多 Doodle 实例互不串扰。

### 2) 百万点只读点云（新 API）

```js
const positions = new Float32Array(n * 2) // 图像像素坐标 [x0,y0,x1,y1,...]
const colors = new Uint8Array(n * 4)      // 精确 RGBA；也支持 RGB / Uint32 0xRRGGBB / hex[] / 单色
const info = doodle.setPointCloud({ positions, colors }, { width, height })
// info: { count, buildMs, uploadMs, bounds, pointSize }

doodle.setPointCloudMode("auto") // "auto" (LOD + hysteresis) | "exact"
doodle.setPointCloudPointSize(4) // CSS px
doodle.setPointCloudDensity(true) // LOD count -> 半径
doodle.setPointCloudLodThreshold(13)
doodle.getPointCloudInfo()
doodle.pickPointCloud(cssX, cssY, 10) // -> { index, sourceIndex, x, y, color, ... } | null
doodle.clearPointCloud()
```

输入格式：

- `positions`：`Float32Array(2N)`（推荐）或 `number[]`；也可直接把 positions 数组传给 `setPointCloud`。
- `colors`：`Uint8Array(4N)` RGBA、`Uint8Array(3N)` RGB、`Uint32Array(N)` `0xRRGGBB`、hex `string[]`、单一颜色（hex / number / `[r,g,b(,a)]`）；缺省单色 `#ff5d6c`。
- `setPointCloud(input, opts)` 的 opts 会传给 `buildPointCloud`：`maxPalette`（≤64，默认 64）、`lodLevels`（7）、`lodDivisions`（512）、`lodGrowth`（2）、`lodJitter`（0.35 cell）、`tileDivisions`（64）、`hitDivisions`（64）、`bounds`、`width/height`、`color`。
- 数据可位于任意图像坐标（`width/height` 仅把 world bounds 扩到图像矩形；负原点 / 非方形也有测试）。

**LOD 语义（重要）**：

- cell = 数据/图像 span 的 1/512 … 1/8，共 7 层（`span/512, /256, /128, /64, /32, /16, /8`，自适应任意宽高/范围）。
- 选层：最粗一层满足 `cell × currentScale ≤ 13 CSS px`；迟滞：切细用 `1.25T`、切粗用 `0.8T`，避免抖动；否则落到 **exact** 层（全量逐点）。
- LOD 聚合点 = 格内质心 + 确定性 jitter（0.35 cell，避免规则栅格感）；颜色 = 格内众数（top-K 调色板，K≤64；唯一色 ≤K 时用全部精确色；>K 时剩余合并为 `other` bin）；count 决定点径放大（可关）。
- **exact 层的颜色逐点精确**，无调色板损失；LOD 层颜色精度见 `getPointCloudInfo().state.dataset.fidelity`（如 1M 8 色：cell64 众数占比约 89.5%，cell512 77.5%）。
- 1M 内存：CPU TypedArray ≈ **24.3 MiB**（`bytes.total` 25.5 MB，含 exact pos/colors/origin、hit index、LOD）；GPU ≈ **16.0 MiB**；**没有** 36 字符 string id / 每点 JS 对象；每个渲染层 8 个 VAO、23 个 buffer、21,824 chunks。
- 命中查询：64×64 CSR 网格；1M 在 home 命中约 989 候选、query 约 0.2ms；`sourceIndex` 可回映输入下标；支持旋转/翻转相机（世界→CSS 同一仿射）。
- hover 环由 Canvas2D overlay 绘制（白环 + 暗 halo，约 7 CSS px）；也可用底层 `PointCloudRenderer.setHover/setSelection` 画 SDF 环。
- WebGL context loss：preventDefault + 恢复后重建程序/VAO/buffer 并重传数据（point-smoke 覆盖；shape renderer 也实现恢复逻辑）。

### 3) 渲染统计

```js
doodle.getStats()
// {
//   shapeCount, pointCloudCount, pointCloudInfo, dpr, css,
//   shape: { shapeCount, primitiveInstances, pathInstances, drawCalls, gpuBytes, ... },
//   point: { kind:'lod'|'exact'|'none', cell, instances, drawCalls, renderMs, ... },
//   camera: { m00,m01,m10,m11,tx,ty,scale,rotation,flipped },
//   lastRender: { cpuMs, reason, at }, renderErrors, ...
// }
```

`getPointCloudInfo()` = `{ count, buildMs, uploadMs, bounds, pointSize, state }`，其中 `state.dataset` 含调色板、LOD cells、fidelity、timings、bytes。

---

## 架构（2.0）

```
OSD tiles (OpenSeadragon)
  └─ [pointCanvas]   z=1  WebGL2 只读点云：instanced SDF quad + chunk culling + LOD auto/exact
  └─ [shapeCanvas]   z=2  WebGL2 可编辑 committed 层：
  │                         • rect/circle/ellipse/line/arrow_line/point → 1 个 instanced SDF draw call
  │                         • polygon/closed_path/path → 屏幕空间 capsule edge 层（tile/AABB cull + range 合并）
  └─ [overlayCanvas] z=3  Canvas2D DPR-aware：tempShape / hoverShape / anchors / 只读云 hover ring
```

- **相机**：`doodle2/camera.js` 通过 OSD 的 `pixelFromPoint` 在 3 个点（图像原点、x 步进、y 步进）探测，构造 2×2 仿射 + 平移；原生支持 OSD 旋转与 flip；同时用于 WebGL、Canvas2D、鼠标 CSS→world、点云 pick。
- **不常驻 ticker**：`update-viewport` 时与 OSD 同帧同步渲染；resize/数据/交互用 rAF 合并；idle 时 `renders=0`（验收断言）。
- **编辑语义**：`doodle2/mouse-handler.js` / `geometry.js` / `bounds.js` 从 v1 复制并适配；`overlay.js` 复刻 v1 temp/hover/anchor 视觉；提交层由 WebGL 绘制，选中时原实例 hidden 防“重影”。
- **读屏/测试**：`doodle2/tests/` 有 Node 自检、point/shape Playwright 冒烟与 shape bench；`research/v2-acceptance/` 有真实 Doodle2 + OSD 的端到端验收（30 项）与截图。

更详细的模块/算法/边界在 [`doodle2/README.md`](./doodle2/README.md)；验收数据与结果在 [`research/v2-acceptance/REPORT.md`](./research/v2-acceptance/REPORT.md)。

---

## 实测性能（摘要）

环境：Windows，Chrome 158 headless，Intel Iris Xe（ANGLE D3D11，真实 GPU），1280×800，4096² 本地 DZI，DPR1/DPR2。数值来自 `research/v2-acceptance/run.mjs` 与 `doodle2/tests/*smoke.mjs` 的可复跑脚本；单次运行会有 ±1–3ms 波动。

### 百万点只读云（1,000,000 点，8 色，4px）

| 场景 | DPR1 | DPR2 | 实例数 |
| --- | --- | --- | --- |
| auto home 拖拽 | 60fps / p95 16.8ms | 60fps / p95 16.8ms | 4,096（cell64） |
| auto 2× | 60fps | — | 6,640（cell32） |
| auto 4× | 60fps | 59–60fps（两轮 60.00 / 59.03） | 7,552（cell16） |
| auto 8× | 60fps | 60fps | 8,578（cell8） |
| auto 16×（自动落 exact） | 60fps | — | 9,936 exact |
| auto 滚轮 home→2× | 60fps | — | 10,240 |
| **exact** 1× | ~20–23fps（两轮 mean 43–50ms） | point-smoke 6 帧 mean 36.7 / p95 83.3ms（重负载） | 1,000,000 |
| **exact** 2× | **临界**：两轮 60.00 / 54.38fps（mean 16.7–18.4ms，p95 16.8–33.4ms） | — | 439,760 |
| **exact** 4× | 60fps | 60fps | 117,776 |
| **exact** 8× | 60fps | — | 33,920 |
| **exact** 16× | 60fps | — | 9,936 |

- 1M 冷启动：生成输入约 63–73ms（demo 造数）；`buildPointCloud` 273–295ms + GPU 上传 ~11–13ms = **~285–309ms**（DPR2 ~294–319ms）；默认 `setPointCloud` 同步完成，不卡帧后的首个可交互画面。0 输入生成在 point-smoke 中：DPR1 build 300 + upload 11 + first 1.3 = **312.5ms**；DPR2 **272.4ms**。
- **exact 1× 不是 60fps**（约 20–23fps）；LOD 是百万点在 overview 保持 60fps 的关键。exact 2× 在 439k 实例时处于临界（两轮 60.00 / 54.38fps，不作为 60fps 承诺；研究原型约 22ms）；**exact 4× 起稳定 60fps**。精确模式舒适区间按 ≈10–15 万可见实例保守使用。
- 波动：GPU/CPU 同机其他负载会带来 ±1–3ms；最终验收中 DPR2 auto 4× 出现一次 33.3ms 帧（60 帧内 fps 59.03、p95 16.9ms），其余 auto 场景 59.98–60.01fps；DPR1 auto 全部 ≥59.98fps。
- 100k 点：exact 1× / 4× / 8× 均 60fps（DPR1；point-smoke 中 DPR1/2 同样通过）。
- 只读命中：1M home 约 989 候选（落在网格边界为 4 格）、query ~0.2ms；旋转 30°+flip 2× 命中并回代误差 0.57px；context loss/restore 通过。

### 可编辑标注

| 场景 | 结果 |
| --- | --- |
| 10k 混合（rect/circle/ellipse/line/arrow/polygon/path），DPR1 | 拖拽 **60fps**（p95 16.8ms）；zoom 60fps；2 draw calls（primitive + path） |
| 10k 混合，DPR2 | 拖拽 **60fps**（p95 16.8ms） |
| 100k 矩形，DPR1 | add **~0.54–0.80s**，拖拽 **60fps**；1 draw call；GPU ~3.7MB |
| 100k 混合，DPR1（shape-smoke） | 拖拽/缩放/旋转 **60fps**；1 draw call；add ≈112–139ms（含生成） |
| 1k × 100pt 多边形/路径（约 100k 边），DPR1 | 拖拽 **60fps**；add ~31–49ms；99,666 边 1 draw call |
| 少量可编辑点 | 真实鼠标 hover → 点击选中 → 拖动落盘 → 取消/重选/只读；与 rect 等同一套工具/锚点 |
| 旋转 30° + flip | 可编辑点 hover/click 命中；点云 pick 通过 |

shape 渲染细节：2 CSS px 屏幕恒定描边（DPR1 2 设备 px / DPR2 4 设备 px）+ 1 设备 px 解析 AA；point = 半径 `pointRadius` CSS 的实心圆；arrow 内头 8.66 CSS axial / 5 CSS half（对齐 v1 公式）；polygon/closed_path 闭合，path 开放。

### 正确性/回归资产

- `doodle2/tests/point-cloud.test.mjs`：**10/10**（LOD count 守恒/质心/众数、top-K、颜色输入、hit vs 暴力、任意 bounds、空/单点、确定性）。
- `doodle2/tests/point-smoke.mjs`：DPR1/DPR2 全 PASS（auto 1×–16×、exact 4×–16×、pick、rot+flip、context loss、非方形负原点 5 色）。
- `doodle2/tests/shape-smoke.mjs`：DPR1/DPR2 正确性各 **113/113**；10k mixed/DPR1+DPR2、100k mixed/DPR1、1k×100pt 全 60fps。
- `doodle2/tests/edit-smoke.mjs`：**17/17**（10 工具、锚点、点拖动、长按提交、overlay DPR2 像素断言、真实鼠标 rect/point 拖动）。
- `research/v2-acceptance/run.mjs`：真实 Doodle2 + OSD 端到端 **30/30**（见验收报告与截图）。
- `pnpm build` / `pnpm build-doodle2` 均成功；生产构建 demo 通过 Playwright 冒烟（1M 加载、无 console error）。

---

## 与 1.x 的差异 / 迁移清单

1. **引入**：`import { createDoodle } from "doodle2/main.js"`（或 `doodle2-dist/doodle2.min.js`）；不再需要 `uuid` / `pixi.js` / `@vueuse/core`（v1 源码保留，仍可构建）。
2. **点**：v1 把所有 `point` 放在 `shapes` 里逐帧重建 mesh。2.0 中：
   - 少量可编辑点：仍用 `{type:"point", pos:[x,y], color}` + `addShapes`，可统一编辑。
   - 百万点：用 `setPointCloud({positions, colors})`，**只读**，不在 `getShapes()` / RBush / `bounds` 中；`onPointHover/onPointClick/pickPointCloud` 查询。
3. **id**：自动 id 由 uuid string 改为递增 number；`addShapes` 传入 string id 仍接受；重复 numeric id 会被重新分配（避免 Map 覆盖）。`readonly` shape 仍被尊重。
4. **`clear()`**：保持 v1 语义只清可编辑 shapes；清空只读云用 `clearPointCloud()`，全部清空用 `clearAll()`。
5. **编辑修复**：长按拖动（整 shape / 锚点 / point）释放时会调用 `onUpdate` 并保留选中；v1 该分支为空。多实例互不干扰。
6. **视觉差异（有意）**：
   - polygon/closed_path/path：2.0 用圆角 join / 圆头 cap；v1 Pixi 默认 miter/butt。线端会多约 1 CSS px；细小多边形看起来更圆润。arrow 头几何与 v1 对齐。
   - 2.0 committed 形状只描边（与 v1 fill alpha 0 一致）；不实现 fill/text。临时/悬浮填充由 Canvas2D overlay 画（fill α0.2 / hover / anchors 同 v1）。
   - z-order：2.0 固定 path 层先画、primitive 层后画，point 不强制置顶；v1 按插入顺序逐 shape 绘制。依赖精确重叠顺序的极端场景会有差异。
   - 新画 polygon 进行中：2.0 绘制开放折线 + 起点锚点（无填充）；v1 因 Pixi `_activePath` 累积 quirk 会整块白填充，2.0 未复刻。
   - ellipse 使用近似 SDF；rect 保持尖角；半透明 path 在胶囊重叠处可能双混合（committed 通常不透明）。
7. **移除/内部变化**：`startLoop`、`points`、`createPointMesh`、Pixi `graphics`/`pixiApp` 不再存在（如外部代码依赖这些内部字段需迁移）；`generatePoints()` 保留为 no-op 兼容旧回调。`onLoad` 在初始化后触发。`updateCursor` 仍设置 `viewer.canvas.style.cursor`。
8. **依赖**：2.0 运行时使用 `openseadragon`、`rbush`、`lodash`、`geometric`（与 v1 相同的外部习惯）；不再使用 uuid/pixi。`doodle2/main.js` 导出 `createDoodle`、`Doodle`。

---

## 已知限制（务必读）

- **点云只读**：不能选中/拖动/删除单个云点、不能追加/删除云点；全量替换用 `setPointCloud`。1M 的 `setPointCloud` 是同步 CPU 构建（约 0.3s build + 生成时间），会阻塞主线程约 0.3–0.4s；未做 Worker/流式分块。云点无 per-point id；`sourceIndex` 可回映输入顺序。
- **LOD 是近似**：overview 用格内质心 + 众数色；密集多色区域会丢失少数色；`fidelity` 给出每层主色占比。若需“每个点都可见/精确颜色”，用 `setPointCloudMode("exact")` 并在 4× 以上查看（exact 1× 1M 约 20–23fps，DPR2 更慢；2× 临界）。
- **可编辑形状定位**：10k–100k 图元 / 1k×100pt 路径的 60fps 已在 Iris Xe 实测；**不承诺** 100k 图元在 DPR2、或 1k×100pt 以上路径规模；1M 可编辑图元不支持（请用只读点云）。每个可编辑 shape 仍是 JS 对象、在 RBush 中；`getShapes()`/JSON 序列化大数据会很慢。hover 在 10k+ 混合形状上依赖 RBush+Map（比 v1 的 O(N) 快，但非 O(1) 保证）。
- **path 整层重建**：path/polygon 增删改会重建 path 边缓冲（1k×100pt ≈ 几 ms）；拖动中只改 temp/overlay，不重建；primitive 为增量 `bufferSubData`。
- **WebGL2 必需**：没有 Canvas2D 降级。无 WebGL2 的浏览器/环境构造会失败；`context loss` 后会自动恢复（point 已测；shape 实现了恢复但未做专门压力测试）。
- **一般仿射/非均匀缩放**：OSD 相机（旋转/翻转/均匀缩放）精确；SDF 基础图元对轴对齐非均匀缩放的线宽近似；一般 shear 不支持 SDF 形状（位置仍按完整仿射）。path 用世界 AABB 裁剪，旋转相机可能多画但不会错裁。
- **未发布 npm**：2.0 产物在 `doodle2-dist/`，需要按项目构建/发布流程发布；旧 `@wtsml/doodle` 1.x 不变。

---

## 验收/复跑

```bash
# 需要 Vite dev server 在 5180（research 配置）
node node_modules/vite/bin/vite.js --config research/vite.research.config.mjs --host 127.0.0.1 --port 5180 --strictPort

node research/v2-acceptance/run.mjs                # 30 项真实 Doodle2 + OSD 验收（约 3–4 分钟）
node doodle2/tests/point-cloud.test.mjs            # Node 自检 10/10
node doodle2/tests/edit-smoke.mjs                  # 17/17（DPR2 overlay + 真实鼠标编辑）
node doodle2/tests/point-smoke.mjs                 # DPR1/2 点云 LOD/exact/pick/context-loss（约 30s）
node doodle2/tests/shape-smoke.mjs                 # 113×2 正确性 + bench（约 40–60s）
```

> 在 Windows 上若 `node` 不在 PATH，请用运行时的 node 绝对路径调用。`run.mjs` 的截图在 `research/v2-acceptance/shots/`，原始数据在 `research/v2-acceptance/results/acceptance.json`，汇总见 [`research/v2-acceptance/REPORT.md`](./research/v2-acceptance/REPORT.md)。研究阶段（可行性/原型）结论见 [`research/2.0-feasibility-report.md`](./research/2.0-feasibility-report.md)。
> 等价快捷命令：`pnpm test-doodle2`（四个模块测试）与 `pnpm verify-doodle2`（端到端验收；均需 Vite 5180 在跑）。
