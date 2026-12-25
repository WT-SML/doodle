# Doodle

Doodle 是一个基于 OpenSeadragon 的 deepzoom 绘图标注插件，采用**三层 DPR-aware WebGL2 / Canvas2D 渲染**，在同一张可缩放画布上支持可编辑标注与点云。

- **点云**：空间分块 + 自适应 LOD 聚合，1,000,000 点在 DPR1 / DPR2、home → 16× auto LOD 平均 59–60fps；exact 4× 起稳定 60fps；逐点精确颜色、网格命中查询。
- **Worker 流式加载**：`setPointCloudAsync()` 用 module Worker 分块接收 positions/colors、异步构建并回报 0→1 阶段进度；主线程 rAF 保持 16.8ms，不再被 1M 的 ~0.3s build 阻塞。无 Worker 时自动回退主线程。
- **类别筛选与属性查询**：基于调色板 bin（`exact.cats`/`colorStats`）可见类别子集；子集 LOD 在 Worker 中重新聚合（缓存最近选择）。`queryPointCloud()` 支持类别、世界矩形、`where(point)` 属性条件、分页与直方图（1M 约 5–20ms）。
- **可编辑标注**：10 种工具、锚点、整形状 / 点拖动、polygon 闭合等编辑语义；底层 WebGL2 SDF / 屏幕空间描边 + Canvas2D overlay。默认 `miter` join + `butt` cap（可切 `round` / `bevel`）；rect / circle / ellipse SDF 支持任意仿射（shear / 非均匀 scale / flip）；GPU 视口 culling + 单 draw path + 24B 实例压缩。
- **高 DPI 清晰**：所有 canvas 的 backing store = CSS × DPR（默认上限 2）。
- **自适应交互质量**：DPR2 下 ≥2 万加权图元（如 100k 混合 / 矩形）在平移 / 缩放时自动把 shape 层 DPR 降到 1：pan 60fps，zoom 约 57–59fps（边际）；停手后恢复全 DPR2 静帧（`shapeDpr=2`，canvas 2560×1600）。正常 ≤10k 可编辑图形始终 DPR2。可 `adaptiveShapeDpr:false` 关闭。
- **按需渲染**：不常驻 ticker；仅在 OSD viewport / resize / 数据 / 交互变化时渲染（1M LOD 每帧 JS 约 0.1–0.3ms）。

---

## 快速开始（Demo）

```bash
pnpm install
pnpm dev
# 打开 http://localhost:5173/doodle/
```

Demo 使用仓库内的 4096×4096 本地 DZI（`public/demo.dzi` + `public/demo_files/`，来自研究阶段 `research/assets/test.dzi`），不依赖外网。

可操作内容：

- 底部工具栏提供 10 种工具（移动 / 矩形 / 多边形 / 圆 / 椭圆 / 路径 / 闭合路径 / 直线 / 箭头 / 点），支持调色、锚点编辑、拖拽整形状、Delete 删除、只读模式；右侧是颜色、水平 / 垂直镜像与圆盘旋转。
- 左下悬浮「标注」卡片：示例 / 批量标注生成、复制标注信息、清空、只读模式；「点云」卡片：**1M / 100k / 10k** 经 **Worker 异步加载**点云（带分块传输 / 构建进度条与阶段文案）。
- 点云加载后可切 `LOD auto` / `Exact 全量`、点径、密度半径；**类别筛选**显示调色板 chips（hex + count），点击开关类别，子集在 Worker 中重新聚合 LOD；**属性查询**支持当前视野、无 / 属性条件（R≥200、max(R,G,B)≥220、x<W/2）与查询类别，输出命中数、返回样例、扫描数与毫秒。
- 顶部导航：首页 / 文档 / 更新日志；右侧：深浅色主题、中文 / English、GitHub。
- 底部状态栏实时显示帧率、点云层、实例数、draw calls、render CPU、标注数、点云数、鼠标位置与命中信息。

生产构建（GitHub Pages 用的 `docs/`）：

```bash
pnpm build        # -> docs/
pnpm preview
```

---

## 安装 / 引入

源码在 [`doodle/`](./doodle)，库构建产物在 [`doodle-dist/`](./doodle-dist)（`doodle.js` ≈2.0 MB / `doodle.min.js` ≈505 KB，另需同目录 `point-cloud-worker.js` ≈22 KB；含 OpenSeadragon 等依赖）。**当前尚未发布到 npm**。

```js
// 源码（Vite / 支持 ESM 的打包器）
import { createDoodle } from "./doodle/main.js"

// 或构建产物
import { createDoodle } from "./doodle-dist/doodle.min.js"
```

构建库：

```bash
pnpm build-lib   # rollup.config.js -> doodle.js/min + point-cloud-worker.js（两个 Rollup entry）
```

`createDoodle(conf)` 的 conf：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `viewer` | 必填 | `OpenSeadragon.Viewer` 实例 |
| `onLoad` | — | WebGL 层 / 三层 canvas 初始化完成、首帧渲染后回调（下一个 microtask） |
| `onAdd` / `onRemove` / `onUpdate` | — | Demo 中分别是 `doodle.addShape/removeShape/updateShape` |
| `onSelect` / `onCancelSelect` | — | 选中 / 取消选中回调 |
| `onPointHover(point \| null)` | — | 只读云悬停命中（`{index, sourceIndex, x, y, color, ...}`） |
| `onPointClick(point)` | — | 只读云点击命中 |
| `onPointCloudProgress(ev)` | — | 异步构建 / 筛选进度 `{kind, phase, fraction, ...}`（0..1 单调）；也可在调用时传 `onProgress` |
| `onRender(stats)` | — | 每帧统计（可选，用于 HUD / benchmark） |
| `maxPixelRatio` | `2` | CSS 层 canvas 的 DPR 上限（1.25 / 1.5 等小数也支持；canvas 尺寸 = `round(css*dpr)`） |
| `pointCloudPointSize` | `4` | 只读云基础点径（CSS px） |
| `pointCloudLodThreshold` | `13` | LOD 选择阈值（CSS px）：最粗满足 `cell×scale ≤ T` 的层 |
| `pointCloudDensity` | `true` | LOD 聚合点按 count 放大半径 `4×clamp(1+0.2·log2(count),1,2)` |
| `pointCloudDensityK` / `Max` | `0.2` / `2` | 密度半径参数 |
| `pointCloudHitRadius` | `10` | 只读云悬停 / 点击命中半径（CSS px） |
| `pointCloudLod` | `true` | `false` 时初始即 exact（仍可运行时切回 auto） |
| `pointCloudBuildOptions` | — | 透传给 `buildPointCloud` 的默认选项（见下） |
| `pointCloudUseWorker` | `true` | 用 module Worker 做 build / filter；`false` 强制主线程回退（对照 / 测试） |
| `pointCloudWorkerChunkBytes` | `1 MiB` | 分块发送 positions / colors 的块大小（256 KiB–8 MiB） |
| `pointCloudFilterCacheSize` | `3` | 最近筛选子集 dataset 缓存数（切换回已选组合免重建） |
| `pointCloudWorkerClient` | `PointCloudWorkerClient` | 可注入自定义 client 构造器 |
| `pointCloudWorkerFactory` | — | 可注入 `() => Worker-like`（测试 / 自定义 worker 路径） |
| `adaptiveShapeDpr` | `true` | ≥`adaptiveShapeDprMinShapes` 加权图元时，交互期 shape 层降 DPR |
| `adaptiveShapeDprMinShapes` | `20000` | 加权图元阈值：`shapes.length + pathInstancesTotal/4` |
| `adaptiveShapeDprValue` | `1` | 交互期 shape canvas 的 pixel ratio（上限仍为 `maxPixelRatio`） |
| `shapeSettleMs` | `180` | 停手后恢复全 DPR 的等待时长（真实 OSD 初始 add 约 0.31–0.6s 才 settle，视事件 / 稳定窗；以 `shapeDprMode==='full'` 为准） |

> `onLoad` 在初始化完成、首帧渲染后的下一 microtask 触发。

---

## 核心 API

### 1) 可编辑 shapes（10 种工具）

```js
const doodle = createDoodle({
  viewer,
  onAdd: (shape) => doodle.addShape(shape),
  onRemove: (shape) => doodle.removeShape(shape),
  onUpdate: (shape) => doodle.updateShape(shape),
  onSelect: (shape) => {},
  onCancelSelect: (shape) => {},
  onPointHover: (p) => {},   // 点云
  onPointClick: (p) => {},
})

doodle.addShapes([
  { id: 1, type: "rect", pos: [100, 120, 400, 240], color: "#ffe66d", tag: "矩形标注 01" },
  { id: 2, type: "point", pos: [640, 400], color: "#ff5d6c", tag: "点标注 02" },
  { id: 3, type: "polygon", pos: [800, 300, 980, 360, 920, 600, 760, 520], color: "#9be564" },
])
doodle.setMode(doodle.tools.rect)
```

- `id`：**可为 number 或 string**。不传时自动分配递增 number；传入 string id 同样接受。新绘制的 shape 自动得到 numeric id（truthy）。
- shape 数据：`{ id, type, pos, color, readonly?, tag? }`，`pos` 结构：rect `[x,y,w,h]`、polygon/closed_path/path 扁平 `[x,y,...]`、circle `[cx,cy,r]`、ellipse `[cx,cy,rx,ry]`、line/arrow_line `[x1,y1,x2,y2]`、point `[cx,cy]`。
- `tag`：可选字符串。传入后会在 shape 上方渲染圆角标签（彩色圆点 + 描边 + 引导线/锚点）；直线/箭头挂在中点，WebGL 常驻层与 temp/选中 overlay 保持一致；`updateShape` 可修改或删除 tag，`removeShape`/`clear` 会同步清理。
- `rect` 的四个角有轻微圆角（屏幕恒定约 2.5 CSS px，放大不放大）；`polygon` / `path` / `closed_path` 的折点使用同半径的小圆角 fillet（按当前缩放重建），不出现尖锐 miter 尖角。
- **允许少量 `point` shape 像其它图形一样编辑**（选中、锚点/整形状拖动、绘制、删除）；百万级点请用下面的 `setPointCloud`，它不进 `shapes`、不进 RBush、不可编辑。

主要方法：

| 方法 | 说明 |
| --- | --- |
| `addShape(s)` / `addShapes(list)` | 添加并克隆；自动补 id/color；进入 GPU 层 |
| `removeShape(s)` / `removeShapes(list)` | 传 shape 或 id 均可 |
| `updateShape(s)` / `updateShapes(list)` | 原地更新（保留 shapes 顺序）；触发 GPU 增量更新 |
| `getShapes()` / `getShapeById(id)` | 返回可编辑 shapes 的深拷贝（**不含点云**） |
| `selectShape(s)` / `cancelSelectShape()` | 编程选中/取消；选中期间 GPU 原实例 hidden，overlay 画 temp |
| `clear()` | 只清可编辑 shapes |
| `clearShapes()` | 同上，语义更明确 |
| `clearAll()` | 清可编辑 shapes + 点云 |
| `setMode(mode)` | 10 种工具；内部 `setPan(mode === move)`，取消当前选中 |
| `setReadOnly(bool)` | 关闭编辑/悬停编辑（只读云仍可 hover/pick） |
| `setDefaultColor(c)` / `setBrushColor(c)` | 设置默认颜色 / 笔刷颜色 |
| `setStrokeWidth(px)` / `setPointRadius(px)` | 设置描边 / 点半径（屏幕恒定 CSS px） |
| `setStrokeStyle({join,cap,miterLimit})` / `getStrokeStyle()` | join `miter|bevel|round`、cap `butt|round`、miterLimit≥1；默认 `{join:'miter',cap:'butt',miterLimit:10}`；temp / hover overlay 同步 |
| `getShapeCenter(s)` / `moveToShape(s, immediately)` | 获取中心 / 移动视野到 shape |
| `getScale()` / `getHomeScale()` | CSS px / image px；home 为 OSD 适配比例 |
| `getVisibleWorldRect(paddingCss?)` | 当前视口对应的 world / image-pixel AABB（旋转 / flip 也正确） |
| `setAdaptiveShapeDpr(bool)` | 开关超大场景交互期 shape-layer DPR 自适应（默认开） |
| `generatePoints()` | no-op（点由 shape / 点云层渲染） |
| `getStats()` | shape / point renderer、camera、`shapeDpr/shapeDprMode`、`pointWorker`、`pointCloudFilter`、lastRender 等 |
| `parseColor(color)` | 颜色字符串解析 |
| `destroy()` | 移除事件/观察器/三层 canvas，释放 GPU 与只读云 |

长按拖动释放会真正提交 `onUpdate`（整形状拖动、锚点拖动、点拖动均会落盘并保持选中）。编辑器状态保存在实例级 `_editState`，多个 Doodle 实例互不串扰。

### 2) 点云（Worker 流式加载 / 筛选 / 查询）

```js
const positions = new Float32Array(n * 2) // 图像像素坐标 [x0,y0,x1,y1,...]
const colors = new Uint8Array(n * 4)      // 精确 RGBA；也支持 RGB / Uint32 0xRRGGBB / hex[] / 单色

// 推荐：Worker 分块传输 + 异步构建（1M 时主线程 rAF 保持 16.8ms，不阻塞）
const info = await doodle.setPointCloudAsync(
  { positions, colors },
  { width, height, onProgress: (e) => console.log(e.phase, e.fraction) },
)
// info: { count, total, baseCount, buildMs, uploadMs, bounds, pointSize, worker, filter }

// 同步旧 API 保留（小数据 / 无 Worker 环境）；1M 会阻塞主线程约 0.3s
// const info = doodle.setPointCloud({ positions, colors }, { width, height })

doodle.setPointCloudMode("auto") // "auto" (LOD + hysteresis) | "exact"
doodle.setPointCloudPointSize(4) // CSS px
doodle.setPointCloudDensity(true) // LOD count -> 半径
doodle.setPointCloudLodThreshold(13)
doodle.getPointCloudInfo()
doodle.pickPointCloud(cssX, cssY, 10) // -> { index, sourceIndex, x, y, color, ... } | null
doodle.clearPointCloud()

// —— 调色板类别筛选（只看某几类颜色；LOD 子集在 Worker 中重新聚合）——
const cats = doodle.getPointCloudCategories()
// [{index, color:'#rrggbb', hex, rgba, count, key, colorInt, other?}, ...]
// index 就是 exact.cats 的调色板 bin（other 在末尾）；count 之和 = 当前 n
await doodle.setPointCloudFilter({ categories: [cats[0].index, cats[2].index] })
// 也可以用 hex 字符串：{ categories: ['#ffe66d', '#8a9bff'] }
// 空数组 [] = 不显示任何点；null / 全选 = 清除筛选恢复 base
doodle.getPointCloudFilter() // { categories, count, total } | null
await doodle.clearPointCloudFilter()

// —— 属性查询（在 base 点云上精确扫描；visibleOnly:true 可查当前筛选/可见 dataset）——
const q = doodle.queryPointCloud({
  categories: [0, 2],                         // 可选：调色板 bin 或 hex[]
  worldRect: doodle.getVisibleWorldRect(),    // 可选：当前视野
  where: (p) => p.rgba[0] >= 200,             // 可选：任意点属性（x,y,r,g,b,a,category,sourceIndex...）
  limit: 5,                                   // 页大小（默认 100）
  offset: 0,
})
// q = { count, total, points, categories, tookMs, checked, scanned, limit, offset, filterCategories }
//   count   = 本页 points.length
//   total   = 全部匹配数（不受 limit/offset 影响）
//   points  = [{ index, sourceIndex, x, y, rgba, color, category, ... }]
//   categories = 匹配直方图（全部 bins，count 之和 = total）
```

输入格式：

- `positions`：`Float32Array(2N)`（推荐）或 `number[]`；也可直接把 positions 数组传给 `setPointCloud`。
- `colors`：`Uint8Array(4N)` RGBA、`Uint8Array(3N)` RGB、`Uint32Array(N)` `0xRRGGBB`、hex `string[]`、单一颜色（hex / number / `[r,g,b(,a)]`）；缺省单色 `#ff5d6c`。
- `setPointCloud(input, opts)` / `setPointCloudAsync(input, opts)` 的构建 opts 会传给 `buildPointCloud`：`maxPalette`（≤64，默认 64）、`lodLevels`（7）、`lodDivisions`（512）、`lodGrowth`（2）、`lodJitter`（0.35 cell）、`tileDivisions`（64）、`hitDivisions`（64）、`bounds`、`width/height`、`color`。
- 数据可位于任意图像坐标（`width/height` 仅把 world bounds 扩到图像矩形；负原点 / 非方形也有测试）。

**Worker / 流式加载 / 进度**：

- `setPointCloudAsync` 默认使用 `doodle/point-cloud-worker.js`（module Worker）：client 把 positions/colors 按 `pointCloudWorkerChunkBytes`（默认 1 MiB）分块 `transfer` 给 worker（每块后 yield 主线程），worker 拼装并构建 dataset；进度 `0→1` 单调（`prepare → upload(0..0.12) → parse → colors → tileSort → hit → lod → done`，24–29 条事件）。
- 构建结果回传 main 后 `pointRenderer.setDataset`（GPU 上传 ~10–13ms）；worker 保留 base dataset 供后续筛选，筛选也走 worker（`filterSelect → filterSort → filterHit → filterLod → filterDone`），结束后同样保留 base。
- 输入类型：typed `Float32Array positions` + `Uint8Array(4N/3N) | Uint32Array(N) | 单色` 走分块；`number[] positions` / hex[] 等整包发 worker；无 Worker/创建失败时自动回退主线程（`pointCloudUseWorker:false` 可强制；1M 回退会同步阻塞 ~0.33s，进度仍上报）。
- 实测（1M，DPR1/2）：dev worker build 340.7ms（wall 469.9ms + 生成 87.4ms）；rAF mean 16.67 / max 16.8ms / over50ms **0**；QA 独立测得 load 481.7ms、gap max 16.8ms、progress 29 条单调。**生产打包 demo 冷启动首次** load 808ms（build 792ms，含 worker 资源冷启动/JIT；进度条与主线程不卡仍成立，query 13.7ms、filter 正常）。筛选 `[0,2,5]` 379,695 点：worker 103.4ms / wall 138.5ms（Doodle+受热时 118–164ms）；`[7]` 95.3ms；空集 34.6ms；缓存命中近 0ms。`clear` 后 worker base 释放，`dispose` 后 build/filter reject。
- **筛选语义**：选中的是 base 调色板 bin 子集；子集 dataset 保留原 bounds/tile 网格/LOD cell 网格与 **原 palette bin 索引空间**（未选 bin 的 `count=0`，直方图/图例不跳位）、`exact.origin` 重映射回原始输入 `sourceIndex`、LOD 按子集重新聚合。默认缓存最近 `pointCloudFilterCacheSize`（3）个子集；`setPointCloudFilter(null)` / 全选恢复 base（重新上传 1M GPU 约 10ms）。
- **查询**：`queryPointCloud` 同步扫描 exact 层（1M：all 9.0ms / 类别 5.7ms / worldRect 5.7ms / where-cat 17.7ms）；`where(p)` 收到复用 info 对象（勿保留引用），字段 `{index,sourceIndex,x,y,category,cat,r,g,b,a,colorInt,color,hex,rgba,categoryColor}`；`worldRect` 支持 `{minX,minY,maxX,maxY}` / `{x,y,width,height}` / 四元数组。`visibleOnly:true` 时在 active（筛选后）dataset 上查询，否则查询 base。

**LOD 语义（重要）**：

- cell = 数据/图像 span 的 1/512 … 1/8，共 7 层（`span/512, /256, /128, /64, /32, /16, /8`，自适应任意宽高/范围）。
- 选层：最粗一层满足 `cell × currentScale ≤ 13 CSS px`；迟滞：切细用 `1.25T`、切粗用 `0.8T`，避免抖动；否则落到 **exact** 层（全量逐点）。
- LOD 聚合点 = 格内质心 + 确定性 jitter（0.35 cell，避免规则栅格感）；颜色 = 格内众数（top-K 调色板，K≤64；唯一色 ≤K 时用全部精确色；>K 时剩余合并为 `other` bin）；count 决定点径放大（可关）。
- **exact 层的颜色逐点精确**，无调色板损失；LOD 层颜色精度见 `getPointCloudInfo().state.dataset.fidelity`（如 1M 8 色：cell64 众数占比约 89.5%，cell512 77.5%）。
- 1M 内存：CPU TypedArray ≈ **25.3 MiB**（`bytes.total` 26,516,420 B，含 exact pos/colors/cats/origin、hit index、LOD；`exact.cats` 每点 1 byte = 1MB）；GPU ≈ **16.0 MB**；**没有** 36 字符 string id / 每点 JS 对象；每个渲染层 8 个 VAO、23 个 buffer、21,824 chunks。
- 命中查询：64×64 CSR 网格；1M 在 home 命中约 989 候选、query 约 0.2ms；`sourceIndex` 可回映输入下标；支持旋转/翻转相机（世界→CSS 同一仿射）。
- hover 环由 Canvas2D overlay 绘制（白环 + 暗 halo，约 7 CSS px）；也可用底层 `PointCloudRenderer.setHover/setSelection` 画 SDF 环。
- WebGL context loss：preventDefault + 恢复后重建程序/VAO/buffer 并重传数据（point-smoke 覆盖；shape renderer 也实现恢复逻辑）。

### 3) 渲染统计

```js
doodle.getStats()
// {
//   shapeCount, pointCloudCount, pointCloudBaseCount, pointWorker, pointCloudFilter,
//   shapeDpr, adaptiveShapeDpr, shapeDprMode, dpr, css,
//   shape: { shapeCount, primitiveInstances, visiblePrimitiveInstances, culledPrimitiveInstances,
//            pathInstances, visiblePathInstances, pathInstancesTotal, drawCalls, gpuBytes, ... },
//   point: { kind:'lod'|'exact'|'none', cell, instances, drawCalls, renderMs,... },
//   camera: { m00,m01,m10,m11,tx,ty,scale,rotation,flipped },
//   lastRender: { cpuMs, reason, at }, renderErrors, ...
// }
```

`getPointCloudInfo()` = `{ count, total, baseCount, buildMs, uploadMs, bounds, pointSize, worker, filter, state }`，其中 `state.dataset` 含调色板、LOD cells、fidelity、timings、bytes。`getPointCloudFilter()` 返回 `{categories,count,total}|null`。

---

## 架构

```
OSD tiles (OpenSeadragon)
  └─ [pointCanvas]   z=1  WebGL2 点云：instanced SDF quad + chunk culling + LOD auto/exact
  └─ [shapeCanvas]   z=2  WebGL2 可编辑 committed 层：
  │                         • rect/circle/ellipse/line/arrow_line/point → 1 个 instanced SDF draw call（24B/实例）
  │                         • polygon/closed_path/path → 屏幕空间 edge + join 实例层（30B/实例；GPU 视口折叠，恒 1 draw）
  └─ [overlayCanvas] z=3  Canvas2D DPR-aware：tempShape / hoverShape / anchors / 只读云 hover ring
```

- **相机**：`doodle/camera.js` 通过 OSD 的 `pixelFromPoint` 在 3 个点（图像原点、x 步进、y 步进）探测，构造 2×2 仿射 + 平移；原生支持 OSD 旋转与 flip；同时用于 WebGL、Canvas2D、鼠标 CSS→world、点云 pick。
- **不常驻 ticker**：`update-viewport` 时与 OSD 同帧同步渲染；resize/数据/交互用 rAF 合并；idle 时 `renders=0`（验收断言）。
- **点云数据层**：`point-cloud.js`（纯 CPU，`exact.cats` / LOD / hit / filter / query）+ `point-cloud-worker.js` + `point-cloud-worker-client.js`（分块/进度/异常/取消/回退）；renderer 不感知 filter，只是换 dataset。
- **自适应交互 DPR**：`doodle.js` 在 viewport 运动时若加权图元 ≥ `adaptiveShapeDprMinShapes` 且全 DPR>1，把 shape canvas/backing 降到 `adaptiveShapeDprValue`（默认 1），point/overlay 仍全 DPR；停手 `shapeSettleMs` 后恢复全 DPR 并渲染 `shape-settle` 帧。>100k 全 DPR2 仍约 20fps（未做 depth prepass），所以 100k DPR2 交互 60fps 依赖自适应；静帧仍全 DPR2 清晰。
- **编辑语义**：`doodle/mouse-handler.js` / `geometry.js` / `bounds.js` 实现工具状态机与几何计算；`overlay.js` 负责 temp / hover / anchor 等 Canvas2D 视觉；提交层由 WebGL 绘制，选中时原实例 hidden 防“重影”。
- **读屏/测试**：`doodle/tests/` 有 Node 自检、point/shape Playwright 冒烟与 shape bench；`research/v2-acceptance/` 有 round1 端到端验收（30 项）与 round2 独立验收（worker/筛选/查询/miter+仿射/100k DPR2；见 [`ROUND2-REPORT.md`](./research/v2-acceptance/ROUND2-REPORT.md)）。

更详细的模块/算法/边界在 [`doodle/README.md`](./doodle/README.md)；验收数据与结果在 [`research/v2-acceptance/REPORT.md`](./research/v2-acceptance/REPORT.md)。

---

## 实测性能（摘要）

环境：Windows，Chrome 158 headless，Intel Iris Xe（ANGLE D3D11，真实 GPU），1280×800，4096² 本地 DZI，DPR1/DPR2。数值来自 `research/v2-acceptance/run.mjs` 与 `doodle/tests/*smoke.mjs` 的可复跑脚本；单次运行会有 ±1–3ms 波动。

### 点云（1,000,000 点，8 色，4px）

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

- 1M 冷启动：输入生成约 63–87ms（demo 造数，另计）；同步 `setPointCloud`：build 273–295ms + GPU 上传 ~11–13ms（point-smoke cold 272–313ms 含首帧）。**推荐 `setPointCloudAsync`**：Worker build wall **470–483ms**（worker 内 buildPointCloud 340.7ms + 分块上传 / 收尾），GPU 上传 11–14ms；主线程 rAF mean 16.67ms / **max 16.8ms / >50ms gap 0**；进度 27–29 条单调到 1。回退主线程（`pointCloudUseWorker:false`）约 329ms 但会阻塞主线程（max gap ~333ms，仅作对照 / 测试）。
- **exact 1× 不是 60fps**（约 20–23fps）；LOD 是百万点在 overview 保持 60fps 的关键。exact 2× 在 439k 实例时处于临界（两轮 60.00 / 54.38fps，不作为 60fps 承诺；研究原型约 22ms）；**exact 4× 起稳定 60fps**。精确模式舒适区间按 ≈10–15 万可见实例保守使用。
- 波动：GPU/CPU 同机其他负载会带来 ±1–3ms；最终验收中 DPR2 auto 4× 出现一次 33.3ms 帧（60 帧内 fps 59.03、p95 16.9ms），其余 auto 场景 59.98–60.01fps；DPR1 auto 全部 ≥59.98fps。
- 100k 点：exact 1× / 4× / 8× 均 60fps（DPR1；point-smoke 中 DPR1/2 同样通过）。
- 只读命中：1M home 约 989 候选（落在网格边界为 4 格）、query ~0.2ms；旋转 30°+flip 2× 命中并回代误差 0.57px；context loss/restore 通过。
- **筛选/查询实测**：1M 选 2–3 类 → 257,880 / 379,695 点：Worker filter 103–138ms（Doodle 端到端 119–164ms）；空集 34.6ms；清除 base 5.7ms（QA）／重新上传 base ~10ms；缓存命中近 0ms。`queryPointCloud` 1M：all 9.0ms、类别 5.7ms、worldRect 5.7ms、where-cat 17.7ms、combo 5.5ms；QA best-of-3 p50：all 7.3 / cat 5.45 / rect 5.0 / where 12.85ms。结果 `total`/`categories` 与暴力一致。

### 可编辑标注

| 场景 | 结果 |
| --- | --- |
| 10k 混合（rect/circle/ellipse/line/arrow/polygon/path），DPR1 | 拖拽 **60fps**（p95 16.8ms）；zoom 60fps；2 draw calls（primitive + path） |
| 10k 混合，DPR2 | 拖拽 **60fps**（p95 16.8ms，全 DPR2，无自适应） |
| 100k 矩形 / 100k primitives，DPR1 | static/pan/rotate **60fps**（p95 16.8ms）；1 draw call；GPU 3.00MB（24B/实例）；add ~70–110ms |
| 100k 混合（含 paths）DPR1 | pan **60fps**；zoom 边际 **55–60fps**（多轮 59.999 / 54.999，median 57.5；偶发 33ms 帧）；2 draws；GPU ~7MB |
| 100k 混合 / 矩形，**DPR2 全 DPR2**（未自适应） | static **19–20fps**、pan **20–21fps**、zoom **37–39fps**（home 全 100k 可见，culling 不省）；**不承诺 60** |
| 100k 混合 / 矩形，**DPR2 交互自适应**（shapeDpr=1） | 真实 Doodle+OSD：pan **60fps**；zoom 混合 **58.02fps**（2×33ms 帧，临界通过）/ 矩形 **57.09fps**（3×33ms 帧，**边际未过 58**）；shape-bench renderer 级四项 ~59.999fps；停手后 full DPR2 静帧：bench 23–28ms，真实 OSD pan ~0.25–0.29s（含稳定窗，实际 ~0.15–0.19s）/ zoom ~0.43–0.57s |
| 1k × 100pt 多边形/路径（约 100k 边 + 98,176 joins），DPR1 | 拖拽/缩放/旋转 **60fps**；add ~29–33ms；pathInstances **198,176**、1 draw call、GPU 7.5MB |
| 1k × 100pt，DPR2（shapeDpr=1） | 四项 59.999–60.001fps；1 draw；GPU 7.5MB |
| 少量可编辑点 | 真实鼠标 hover → 点击选中 → 拖动落盘 → 取消/重选/只读；与 rect 等同一套工具/锚点 |
| 旋转 30° + flip | 可编辑点 hover/click 命中；点云 pick 通过 |

shape 渲染细节：2 CSS px 屏幕恒定描边（DPR1 2 设备 px / DPR2 4 设备 px）+ 1 设备 px 解析 AA；point = 半径 `pointRadius` CSS 的实心圆；arrow 内头 8.66 CSS axial / 5 CSS half；polygon/closed_path 闭合，path 开放。**默认 join=miter / cap=butt**（miterLimit=10 超限 fallback bevel）；`setStrokeStyle` 可切 bevel/round。一般仿射（shear/非均匀缩放/flip）下 rect 为精确凸四边形 SDF，circle/ellipse 用 inverse-affine + 屏幕梯度距离（near-boundary 精确），line/arrow 为屏幕端点精确距离。GPU 视口 culling（primitive 逐实例、path 折叠）与 24B/30B 实例压缩；高 zoom path 恒 1 个 instanced draw（原 2,186 draw calls）。

### 正确性/回归资产

- `doodle/tests/point-cloud.test.mjs`：**13/13**（LOD count 守恒/质心/众数、top-K、颜色输入、hit vs 暴力、任意 bounds、空/单点、确定性、exact.cats、filter/sourceIndex、query/where/pagination/histogram）。
- `doodle/tests/point-smoke.mjs`：DPR1/DPR2 **ALL PASS**（auto 1×–16×、exact 4×–16×、pick、rot+flip、context loss、非方形负原点 5 色、Worker build/filter 进度与主线程 gap、abort/clear/dispose）。
- `doodle/tests/shape-smoke.mjs`：DPR1/DPR2 正确性各 **193/193**（含 miter/bevel/round join、butt/round cap、miterLimit fallback、closed 首尾、一般仿射 rect/circle/ellipse、culling stats）；DPR1 10k/100k/1k×100pt、DPR2 10k/100k shapeDpr1 全 60fps。
- `doodle/tests/edit-smoke.mjs`：**17/17**（10 工具、锚点、点拖动、长按提交、overlay DPR2 像素断言、真实鼠标 rect/point 拖动）。
- `research/v2-acceptance/run.mjs`：round1 真实 Doodle + OSD 端到端 **30/30**（见验收报告与截图）。
- `research/v2-acceptance/round2.mjs`：round2 独立验收 **54/55 checks**（A 12/12、B 16/16、C 7/7、D 21/22、E 5/5 命令 exit 0；唯一失败 `D.rects.zoom60` 57.09fps<58，属 DPR2 100k zoom 边际；D 在最终 camera-key settle 修复版 17:27:37 上跑）。详见 [`ROUND2-REPORT.md`](./research/v2-acceptance/ROUND2-REPORT.md) 与 `round2-results/`。
- `pnpm build` / `pnpm build-lib` 均成功；生产构建 demo 通过 Playwright 冒烟（1M 加载、无 console error）。

---

## 行为说明

1. **引入**：`import { createDoodle } from "doodle/main.js"`（或 `doodle-dist/doodle.min.js`）。
2. **点**：
   - 少量可编辑点：`{type:"point", pos:[x,y], color}` + `addShapes`，可统一编辑。
   - 点云：`setPointCloud({positions, colors})`，**只读**，不在 `getShapes()` / RBush / `bounds` 中；通过 `onPointHover` / `onPointClick` / `pickPointCloud` 查询。
3. **id**：自动 id 为递增 number；`addShapes` 传入 string id 同样接受；重复 numeric id 会被重新分配（避免 Map 覆盖）。`readonly` shape 仍被尊重。
4. **`clear()`**：只清可编辑 shapes；清空只读云用 `clearPointCloud()`，全部清空用 `clearAll()`。
5. **编辑**：长按拖动（整 shape / 锚点 / point）释放时会调用 `onUpdate` 并保留选中；多实例互不干扰。
6. **视觉**：committed 形状只描边，不实现 fill / text；临时 / 悬浮填充由 Canvas2D overlay 画（fill α0.2 / hover / anchors）。默认 join / cap 为 miter / butt，`setStrokeStyle` 可切 bevel / round。z-order 固定 path 层先画、primitive 层后画，point 不强制置顶。新画 polygon 进行中为开放折线 + 起点锚点（无填充）。
7. **内部方法**：`generatePoints()` 为 no-op；`onLoad` 在初始化后触发；`updateCursor` 仍设置 `viewer.canvas.style.cursor`。
8. **导出**：`doodle/main.js` 导出 `createDoodle`、`Doodle`。


---

## 已知限制（务必读）

- **点云只读**：不能选中/拖动/删除单个云点、不能追加/删除云点；全量替换用 `setPointCloudAsync`（Worker）/ `setPointCloud`（同步）。同步 API 的 1M 构建仍会阻塞主线程 ~0.3–0.4s；`setPointCloudAsync` 的输入生成（如 demo 造数 70–87ms）仍在主线程（调用方可用自己的 Worker/流式输入）。Worker 分块只覆盖 typed positions + Uint8/Uint32/单色 colors；hex[]/number[] 等整包传递；无 Worker 时回退主线程（会阻塞）。云点无 per-point id；`sourceIndex` 可回映输入顺序。
- **筛选/查询内存与缓存**：筛选会构建新的子集 dataset（含重建 LOD/hit，1M 子集约 0.12–0.16s in Worker）；Doodle 缓存最近 3 个子集，外加 worker 保留的 base dataset 与 main base/active，峰值内存可明显高于单 base（1M 各 ~26MB CPU）。`clearPointCloud()` 会请求 worker 释放 base；`pointCloudFilterCacheSize` 可调。筛选只按调色板颜色 bin（不是任意连续颜色范围）；任意属性查询用 `queryPointCloud({where})`（主线程同步扫描，1M 约 5–20ms；base 数据，不是 LOD）。`queryPointCloud` 返回 `count` 是当页长度、`total` 才是全部匹配数。
- **LOD 是近似**：overview 用格内质心 + 众数色；密集多色区域会丢失少数色；`fidelity` 给出每层主色占比。若需“每个点都可见/精确颜色”，用 `setPointCloudMode("exact")` 并在 4× 以上查看（exact 1× 1M 约 20–23fps，DPR2 更慢；2× 临界）。
- **可编辑形状定位**：DPR1 10k–100k 混合/矩形与 1k×100pt 路径 60fps 已实测（100k 混合含 paths 的 zoom 边际 55–60fps）；**DPR2 100k 全分辨率** 约 static 19–20 / pan 20–21 / zoom 37–39fps，**不是 60fps**；DPR2 100k 交互依赖 `adaptiveShapeDpr`（运动时 shape 层降为 DPR1，停手后全 DPR2 静帧）。真实 Doodle+OSD：pan 60fps；zoom 混合 58.02 / 矩形 57.09fps（1–3×33ms 帧，边界，不承诺稳定 60）。settle：bench 23–28ms；真实 OSD 初始 add ~0.31–0.32s（含 100ms 稳定窗）、pan 停手 ~0.25–0.29s（实际 ~0.15–0.19s）、zoom 停手 ~0.43–0.57s（camera-key 修复后从 1.26–1.35s 降下来；OSD zoom 后仍会补发 8–10 次同相机/视口重绘）；最终 `shapeDpr=2/full/2560×1600` 且 idle 不降级（QA idleAfterZoom PASS）。不想自适应可 `adaptiveShapeDpr:false`，此时接受 ~20fps。**不承诺** 1k×100pt 以上路径或 1M 可编辑图元（请用点云）。每个可编辑 shape 仍是 JS 对象、在 RBush 中；`getShapes()`/JSON 序列化大数据会很慢。hover 在 10k+ 混合形状上依赖 RBush+Map（非 O(1) 保证）。无 `depth prepass`，全 DPR2 100k 未进一步优化。
- **path 整层重建**：path/polygon 增删改会重建 path 边缓冲（1k×100pt ≈ 几 ms）；拖动中只改 temp/overlay，不重建；primitive 为增量 `bufferSubData`。
- **WebGL2 必需**：没有 Canvas2D 降级。无 WebGL2 的浏览器/环境构造会失败；`context loss` 后会自动恢复（point 已测；shape 实现了恢复但未做专门压力测试）。
- **一般仿射**：rect 为屏幕凸四边形精确 SDF；line / arrow / path 基于屏幕端点 / 顶点精确；circle / ellipse 用 inverse-affine 归一化 + 屏幕梯度（边界附近精确，非全局精确距离）；AA 不保证逐像素一致。OSD 自身的相机始终是相似变换。
- **Worker / 模块打包**：Worker 默认是 module Worker（`new Worker(new URL('./point-cloud-worker.js', import.meta.url), {type:'module'})`）；打包器需支持/保留该 URL 或使用 `pointCloudWorkerFactory` 注入。`pnpm build-lib` 会同时产出 `doodle-dist/point-cloud-worker.js`（必须随主 bundle 一起部署）；Vite demo build 会自动产出 worker 资源。旧浏览器无 module Worker 时回退主线程。
- **未发布 npm**：产物在 `doodle-dist/`，需要按项目构建 / 发布流程发布。

---

## 验收/复跑

```bash
# 需要 Vite dev server 在 5180（research 配置）
node node_modules/vite/bin/vite.js --config research/vite.research.config.mjs --host 127.0.0.1 --port 5180 --strictPort

node research/v2-acceptance/run.mjs                # 30 项真实 Doodle + OSD 验收（约 3–4 分钟）
node research/v2-acceptance/round2.mjs             # round2 独立验收（Worker/筛选/查询/miter+仿射/100k DPR2；见 ROUND2-REPORT）
node doodle/tests/point-cloud.test.mjs            # Node 自检 13/13
node doodle/tests/edit-smoke.mjs                  # 17/17（DPR2 overlay + 真实鼠标编辑）
node doodle/tests/point-smoke.mjs                 # DPR1/2 点云 + worker/filter/query（约 35s）
node doodle/tests/shape-smoke.mjs                 # 193×2 正确性 + bench（约 60–90s）
```

> 在 Windows 上若 `node` 不在 PATH，请用运行时的 node 绝对路径调用。`run.mjs` 的截图在 `research/v2-acceptance/shots/`，原始数据在 `research/v2-acceptance/results/acceptance.json`，汇总见 [`research/v2-acceptance/REPORT.md`](./research/v2-acceptance/REPORT.md)。研究阶段（可行性/原型）结论见 [`research/2.0-feasibility-report.md`](./research/2.0-feasibility-report.md)。
> 等价快捷命令：`pnpm test`（四个模块测试）、`pnpm verify`（round1 端到端）、`pnpm verify:round2`（round2 独立验收；均需 Vite 5180 在跑；round2 建议分段 `--only=A/B/C/D` 并避免其它 GPU 基准并发）。
