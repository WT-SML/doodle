# Doodle 2.0 — 实现说明（维护者向）

用户向的快速开始、完整 API 与性能表见根目录 [`README.md`](../README.md)；验收结果见 [`research/v2-acceptance/REPORT.md`](../research/v2-acceptance/REPORT.md)。本文件记录模块边界、算法和实现约束，便于后续维护和迭代。

## 1. 模块地图

| 文件 | 责任 | 依赖 |
| --- | --- | --- |
| `camera.js` | OSD viewport → 图像像素 → CSS 的 2×2 仿射 + 平移；`worldToCss`/`cssToWorld`/`cameraToMat3`/`effectiveDpr`/`getImageSize`/`getViewSize` | `openseadragon` |
| `color.js` | `#rgb/#rrggbb/#rrggbbaa/0xRRGGBB/[r,g,b,a]` → RGBA；`packRgba/unpackRgba` | — |
| `point-cloud.js` | 只读点云 CPU 数据层：输入归一化、bounds、调色板/top-K、tile 排序、LOD 聚合、CSR hit index、`pickPoint`。无 DOM/GL | `color.js` |
| `point-renderer.js` | `PointCloudRenderer`：WebGL2 instanced SDF 圆点 + chunk culling + auto/exact 选层 + 迟滞 + hover/selection 环 + context loss 恢复 | `camera.js` |
| `shape-renderer.js` | `ShapeRenderer`：committed 可编辑形状的 WebGL2 层；primitives 单 instanced draw；path 边 instanced capsule 层；hidden/cull/增量；context loss 恢复 | `color.js`, `shape-utils.js` |
| `shape-utils.js` | v1 shape → primitive 实例 / path 边数组；camera/view bounds/bbox 等纯函数 | `color.js` |
| `overlay.js` | `EditOverlay`：DPR Canvas2D；temp/hover/anchors/cloud ring；复刻 v1 样式；arrow 路径 | `geometric`, `color.js` |
| `mouse-handler.js` | 10 种工具的编辑状态机；从 v1 复制并适配（numeric id、`_shapeById`、实例级 `_editState`、长按释放提交修复） | `geometry.js`, `lodash` |
| `geometry.js` | 命中检测、锚点生成、hoverShape/hoverAnchor；用 `_shapeById` 替代 O(N) 扫描 | `bounds.js`, `geometric` |
| `bounds.js` | 各 shape 的 AABB（与 v1 相同） | `geometric` |
| `doodle.js` | Facade：三层 canvas、OSD 事件、按需渲染、公开 API、只读云 API、hover/click 回调、统计 | 以上全部 + `rbush`, `lodash` |
| `create-doodle.js` / `main.js` | 工厂与导出 | `doodle.js` |

不依赖 `uuid`、`pixi.js`、`@vueuse/core`；构造后不再启动 ticker。

## 2. 相机

`cameraFromOsd(viewer, cssW, cssH)`：

1. `getImageSize(viewer)`：优先 `viewer.source.{width,height}` → `world.getItemAt(0).source.dimensions` → `world.getContentFactor()` → fallback 4096。
2. 在 viewport 探测三点：`pixelFromPoint(0,0)`、`(1/w,0)`、`(0,1/h)`（`pixelFromPoint` 使用 OSD 当前旋转，但不含 flip）。
3. `m00 = px.x-p0.x; m10 = px.y-p0.y; m01 = py.x-p0.x; m11 = py.y-p0.y; tx=p0.x; ty=p0.y`。
4. `flip` 时：`m00=-m00; m01=-m01; tx=cssW-tx`（横向镜像屏幕 x；y 列不变）。
5. `scale = hypot(m00,m10)`（CSS px / 图像 px）；`rotation=getRotation(true)`；`flipped`。
6. WebGL 用列主序 `cameraToMat3`；overlay 用 `ctx.setTransform(dpr*m00, dpr*m10, dpr*m01, dpr*m11, dpr*tx, dpr*ty)`；鼠标用 `cssToWorld` 的 2×2 逆。点云 pick 同样走 `cssToWorld`。

**注意**：鼠标事件坐标是真实 CSS 屏幕坐标；不要再像 v1 那样手动翻 x。v1 手动翻 x 是因为它随后把坐标交给 `viewport.pointFromPixel`（该函数不处理 flip）；2.0 相机已包含 flip，直接逆仿射即可。旋转 + flip 的可编辑点 hover/click 与点云 pick 均已通过验收。

OSD `zoomTo(zoom, refPoint, immediately)` 的 `refPoint` 会保持屏幕位置；测试脚本里要先把中心回正，应使用 `zoomTo(z, null, true)` 再 `panTo(center, true)`（见 `research/v2-acceptance/page.js` 的 `setZoom`）。

## 3. 只读点云

### 3.1 数据构建（`buildPointCloud(input, opts)`）

流程（timings 可在 `dataset.timings` 看到；1M 8 色约 270–330ms）：

1. 读 positions（`Float32Array(2N)`/`number[]`），读 colors（RGBA8 / RGB8 / Uint32 / hex[] / 单色），构造 bounds（`width/height` 把 world 扩到 `[0,w]×[0,h]`；`bounds` 可显式指定；数据范围也会并入）。`span = max(width,height) || 1`。
2. 颜色统计：唯一色 ≤ `maxPalette`(≤64) 时全部为 palette；否则按频次取 top-K，剩余归入 `other`（代表色为第 K+1 频次真实色；`colorStats` 的 counts 和为 N）。
3. **tile 排序**：`tileDivisions=64` → tile = span/64；每个 tile 一个 chunk（≤4096 chunks/layer），按 tile 聚组，chunk 内保留原顺序。同时保存 `origin`（排序后下标 → 输入下标），用于 `sourceIndex`。
4. exact 层：`{pos: Float32Array(2N), colors: Uint8Array(4N), origin: Uint32Array(N), chunks}`。**颜色逐点精确**。
5. CSR hit index：64×64 网格（`hitDivisions`），按 world bounds 覆盖；`start/idx` 指向 exact 层；`pickPoint` 先定位格，再邻格搜索；1M 中心点 checked≈989（中心落在网格边界时是 4 格）；query 0.1–0.3ms。
6. LOD 层：`finest = span/lodDivisions(512)`，逐层 ×2 直到 `/8` → 7 层 coarse→fine（`cell=512,256,…8`）。对每层每点按 cell 聚合：质心 + `hash01` 确定性 jitter（默认 `0.35×cell`，不越格；`lodJitter=0` 时严格质心）、众数色（palette 计数）、count（Uint16 存 GPU，dataset 里 Uint32）。每个 LOD 点存 cell 中心/质心、palette 色索引、count；tile 内按格聚合。每层 `chunks` 和 `fidelity`（dominantShare / multiColorCells / otherDominated）。
7. 返回 dataset（`n/count/bounds/span/exact/lod/lodCells/hit/palette/colorStats/fidelity/timings/bytes/meta`）。

**内存（1M, 8 色实测）**：`bytes.total` 25,516,532 B（≈24.3 MiB）：exact pos 8,000,000 + colors 4,000,000 + origin 4,000,000 + hit idx 4,000,000 + hit start 16,388 + LOD pos/colors/counts 5,500,144。无 string id、无逐点对象。GPU 上传（point renderer）= 16,812,626 B（≈16.0 MiB，23 buffers / 8 VAOs / 21,824 chunks）。

### 3.2 渲染（`PointCloudRenderer`）

- 单个 instanced quad（`TRIANGLE_STRIP` 4 顶点；gl_VertexID 生成 corner）→ 圆形 SDF；坐标经 `uMat` 从 world 到 CSS，再乘 `uDpr` 到设备像素；`uResolution` CSS 尺寸；边缘 1 设备 px 解析 AA。半径 = `pointSize/2` 基础；LOD 层可乘 count 密度因子 `clamp(1 + densityK*log2(count), 1, densityMax)`（默认 0.2 / 2）。exact 层 count=1 不放大。
- 每层各自 VAO/VBO：pos、rgba8、count(Uint16)；chunk 元数据（bbox/start/count）在 CPU；每帧按 view rect + 少量 margin 计算可见 chunk，合并连续 run；`drawArraysInstanced` + 动态 `vertexAttribPointer` 偏移（base instance 不可用）。draw calls 随视野中 chunk 分布变化；home 1M 为 1 run / 1 draw；2× ≈61 runs；4× ≈26；8× ≈10；16× exact ≈6。
- 选层：`mode='auto'` 时选最粗满足 `cell*scale ≤ lodThreshold(13)` 的 LOD；若无则 exact。迟滞：`hystIn=1.25`（向细切）/`hystOut=0.8`（向粗切），由 `_selLevel` 记录；`setMode('exact')` 强制 exact；`setMode('auto')` 重置直接用阈值。
- 当前层/实例/renderMs 等由 `render()` 返回，并进入 `getState()`/`getStats()`。
- 读屏：overlay 负责云点 hover 白环（Doodle 接入 `cloudHover`）；renderer 另有 `setHover(index)`/`setSelection(index)` 的 SDF ring（默认不调用，零额外 draw）。
- `pick(cssX,cssY,hitRadiusCss)`：`cssToWorld` → `pickPoint(dataset,wx,wy,hitRadius/scale)` → 返回 `{index, sourceIndex, x,y, rgba,color,hex,colorInt,distance,distCss,...}`。index 是**排序后 exact 下标**，sourceIndex 是输入下标。
- context loss：`webglcontextlost` preventDefault；`webglcontextrestored` 重新编译/建 VAO/上传 dataset 并自动 render；统计 `contextLostCount/contextRestoredCount`。point-smoke 已验证。

### 3.3 吞吐证据（point-smoke，Iris Xe，1280×800）

- auto 1×/2×/4×/8×/16× DPR1 & DPR2：pan/zoom p95 16.8ms；16× 自动落 exact 11,647 实例。
- exact 4×/8×/16×：114,246 / 34,094 / 11,647 → 60fps（DPR1/2）。
- exact 1×：DPR1 6 帧均值 73.4ms / p95 216.5ms；DPR2 36.7 / 83.3ms（重负载；不作为 60fps 目标）。
- 1M cold：build 260–300ms + upload 10–11ms + first 1–2ms（DPR2 272ms；DPR1 312ms，不含输入生成）。

## 4. 可编辑 committed 层（`ShapeRenderer`）

- **primitives**：`rect/circle/ellipse/line/arrow_line/point` 各 1 个 instance：28 B/instance（几何 24 B + rgba 4 B），单 program、单 instanced draw；SDF 在 CSS 像素下算，`aa=1/(device px per CSS px)` → 1 设备 px 覆盖过渡；stroke 恒定 2 CSS px，point 实心半径 `pointRadius`；arrow 头 8.66 CSS axial / 5 CSS half（v1 `generateArrowPath` 的 10 CSS 翼长/30° 几何）；ellipse 用近似 SDF。`hidden` 由 per-instance flag 在顶点阶段折叠 quad。
- **paths**：`polygon/closed_path/path` → 每边一个 instance（`PATH_INSTANCE_BYTES`），屏幕空间 capsule（圆角 join/cap）。path 层独立 VAO/缓冲；add/update/remove 触发整层重建（1k×100pt ≈3ms），但 `setHidden` 不改缓冲，只合并可见 range 时跳过。每 shape 记录 range；按 world AABB 保守 cull；连续可见 range 合并成 draw，例如 home 1 个 draw，中间隐藏一条会拆成 2+。committed 无 fill（v1 同）；填充只在 overlay。
- **hidden**：`setHidden(id, bool)` 支持 number/string；primitive flag + path range skip；`updateShape` 保留 hidden 状态（Doodle 在 update 后重新应用 `_hiddenId` 双保险）。
- **相机**：位置走完整仿射；SDF 的宽度用 `uScale`/`uRot` 补偿（相似变换/轴对齐非均匀近似；一般 shear 不支持）；path 屏幕空间胶囊完全跟相机矩阵。
- **统计**：`shapeCount / primitiveShapes / pathShapes / hiddenCount / hiddenPrimitiveCount / primitiveInstances(可见) / primitiveInstancesTotal / pathInstances(本帧绘制) / pathInstancesTotal / pathVertices / drawCalls / pathShapesDrawn / gpuBytes / bufferUploads / bytesUploaded / lastRenderMs / pathRebuilds / lastPathRebuildMs / strokeWidth / pointRadius / dpr / contextLost`。
- **边界**：z-order 固定 path 先、primitive 后，不保留 v1 插入顺序；不实现 fill/text；ellipse 近似；半透明 path 重叠双混合；100k 混合 DPR2 未测（DPR2 10k 通过）；context loss 恢复已实现但未压力测试。

## 5. 编辑层

### 5.1 v1 适配

- `mouse-handler.js` / `geometry.js` / `bounds.js` 由 v1 复制：
  - `uuidv4()` → `doodle._newId()`（9 处）；新 shape 自动 numeric id。
  - `shapes.find` → `getCommittedShape`（只查已提交形状）/ `resolveShape`（tempShape 优先 → `_shapeById` Map → shapes.find fallback）；去掉 `[...shapes]` 复制和线性 find。
  - 模块级拖拽 scratch → 每实例 `doodle._editState`（`tempShape/tempAnchor/tempCurMousePoint/lastMouseDownTimestamp`），多实例隔离。
  - `generatePoints?.()` 保留为 no-op（Doodle 有 `generatePoints()`）。
  - **长按释放提交修复**：v1 `handleMouseUp` 的 `else` 分支为空，拖动只更新 tempShape 不落盘。2.0 中当 `tempShape.id != null`、`getCommittedShape` 与 temp JSON 不同时：`correctionTempShapeBounds(tempShape)` → `conf.onUpdate(cloneTempShape)` → 保留 temp/选中、`generateAnchors`、清 scratch。整形状/锚点/点拖动都走此路径。
  - `setPan`/`readonly`/`isPolygonToolToStartPointTooClose`/`pointInShape` 等 v1 语义保留；geometry 对 `doodle.readonly` 返回 `null`（v1 为 undefined，facade 统一 `|| null`）。
  - `mouse-handler` 的 `readonly` shape 行为（`geometry` 中 `ret.readonly` 过滤）保留。
- `bounds.js` 与 v1 完全相同；`correctionTempShapeBounds` 在拖动中把 RBush 中该 id 的 bounds 更新为 temp 的 AABB；取消时恢复原 shape。

### 5.2 `EditOverlay`（Canvas2D）

- 构造：`new EditOverlay(canvasEl, {strokeWidth, pointRadius, anchorRadius, defaultColor, brushColor})`；`resize(cssW,cssH,dpr)`（backing=round(css*dpr)）；`render({camera,tempShape,hoverShape,anchors,hoverAnchor,strokeWidth,pointRadius,anchorRadius,defaultColor,brushColor,cloudHover,cloudPoints,cssW,cssH})`；`clear/destroy`。
- 样式（与 v1 对齐，edit-smoke DPR2 像素验证）：
  - 新画 temp：2 CSS 描边、无 fill（point 除外）；编辑已有 temp：fill α0.2；hover large=(sw+1)；temp+hover 同 id：large+fill .2；hover 非点无 fill；point：temp 白填充 + (sw+2) 彩边、半径 pr（hover 时 pr+1）；hover point 填色；锚点白核 r=5 + (sw+2) 彩边。
  - 新 polygon 不闭合；已提交 polygon/closed_path 闭合（`!!shape.id` 与 v1 一致）；arrow 用 v1 `generateArrowPath`（apex=end，轴向 8.66，半宽 5）；Canvas2D join miter / cap butt / miterLimit 10。
  - 先 stroke 后 fill（对齐 v1 Pixi instruction 顺序）。
  - cloudHover：世界坐标 x,y（由 `pickPoint` 返回）→ 屏幕白环 r=7 CSS + 暗 halo r≈9；不遮住中心点。cloudPoints/`space:'css'` 可选。
- 不画 committed 形状：WebGL 层负责；hover 时原 committed 仍在下面，overlay 加粗描边覆盖；选中 temp 时 Doodle `_syncHidden` 让 WebGL 隐藏同 id 原实例（primitive flag / path range skip）。`addShape`/`updateShape` 后重新应用 hidden，防止新实例显示重影。
- **有意不复刻**：v1 新画 polygon 进行中因 `_activePath` 累积被无意白填充的 quirk；2.0 是开放折线无填充 + 起点锚点。
- 差异：Canvas2D 斜线/曲线 AA 未与 Pixi 逐像素比较；线端 join 仍按上述规则，与 WebGL committed 层的圆角 join 略有不同（drag 结束提交后变成 WebGL 圆角）。

## 6. Facade 渲染时序（`doodle.js`）

- 构造：建 3 个 canvas（`data-doodle-layer`: point-cloud / shapes / overlay；`pointer-events:none`；z 1/2/3，叠在 `viewer.canvas` 内）→ 实例化 3 个渲染器 → 绑定 OSD `update-viewport`/`resize` + window resize + ResizeObserver → 鼠标/键盘 → `_resize(true)` → `_applyView()` → `renderNow('init')` → microtask `onLoad`。
- `update-viewport` → `_syncSize()`（按需 resize）→ `_applyView()` → `renderNow()` **同步** 与 OSD 同帧渲染（原型同款；避免 1 帧延迟）。resize/数据/鼠标 → `requestRender()` rAF 合并；idle 不渲染。
- `renderNow`：`_syncHidden()` → shapeRenderer.render() → pointRenderer.render() → overlay.render(...) → `_lastRender`（cpuMs、各 stats、camera）→ `onRender`。
- 尺寸：`getViewSize` 用 `viewer.canvas.clientWidth/Height`；`dpr = effectiveDpr(maxPixelRatio=2)`；canvas CSS = cssW×cssH，backing=round(css*dpr)；`ResizeObserver` 与 window resize 触发重算。实测 1440×900 demo 的 viewer 1148×823 → 改 1100×720 后三层变 808×643。
- 绘制隐藏同步：`_syncHidden(force)` 比较 `tempShape.id` 与 `_hiddenId`；变化时取消旧 id、隐藏新 id；`addShapes/updateShapes` 后 `_applyHiddenTo(id)` 重新 setHidden（因为 renderer 更新可能重置实例 flag）。`removeShapes` 清 temp/hover/hidden；`clear` 重置。
- 只读云 hover：`moveHandler` 在几何 hover 之后调 `_updateCloudHover`：仅当 `mode===move`、非拖动、无 `hoverShape`/`tempShape` 且有 dataset 时 `pickPointCloud`；变化才回调 `onPointHover`；`mouseleave`/`release` force 更新。`pressHandler` 记录 `_cloudPress`（无 hoverShape 时 pick）；`releaseHandler` 若位移 ≤5 CSS 且 index 一致触发 `onPointClick`。只读云不会设置 `hoverShape`/`tempShape`，不进入编辑状态机。
- 鼠标坐标：`event.position`（OSD canvas-drag/press/release）或 `offsetX/offsetY`（原生 mousemove）；`cssToWorld` → `mouse.dx/dy`。`event.position` 与 `viewer.canvas` 同坐标系；overlay 层 pointer-events none。
- `addShapes` 克隆（`_.cloneDeep`），自动补 id/color；同 id 冲突会重新分配并 warning-free；`updateShapes` 原地替换并更新 bounds、renderer、anchors；`removeShapes` 使用 Set + 过滤 + renderer 批量移除。
- `newId`：递增整数从 1；`_noteId` 跟踪用户传入的 numeric id，避免生成冲突；string id 不参与计数。`_newId` 返回 truthy（`_nextShapeId=1`），满足 v1 `!!shape.id` 新旧判断。
- `clear()` 仅 shapes；`clearShapes()` 同义；`clearAll()` = shapes + cloud；`clearPointCloud()` 只清云。
- 键盘：`window keydown` 监听 Delete/Delete code；忽略 INPUT/TEXTAREA/SELECT/contentEditable；有 `tempShape.id` 时回调 `conf.onRemove(clone)`（与 v1 `onKeyStroke(['Delete'])` 等价）；`destroy` 移除。

## 7. 测试脚本

| 命令 | 覆盖 |
| --- | --- |
| `node doodle2/tests/point-cloud.test.mjs` | 纯 Node 数据层 10 项 |
| `node doodle2/tests/point-smoke.mjs` | 独立 point-bench 页面（无 Doodle facade）：DPR1/2 auto/exact/bench/pick/rot+flip/context loss/通用输入；约 30s；带 bench 锁 |
| `node doodle2/tests/shape-smoke.mjs` | shape-bench：113 项像素正确性 × DPR1/2 + 2 轮性能；约 40–60s；带 bench 锁 |
| `node doodle2/tests/edit-smoke.mjs` | FakeDoodle 15 项 + overlay DPR2 像素 41 项 + 真实鼠标 rect/point 编辑（用 Doodle2 + demo.dzi）；需 Vite 5180 |
| `node research/v2-acceptance/run.mjs` | 真实 Doodle2 + OSD 端到端验收（30 项 + 截图 + JSON）；约 3–4 分钟；需 Vite 5180 |

**Vite 注意**：研究配置 `research/vite.research.config.mjs` 忽略 `research/**` watcher（避免研究临时目录 EBUSY）；修改 `research/v2-acceptance/page.js` 后需**重启 Vite** 才会生效；`doodle2/`、`src/` 的修改走 HMR（但跑长时间基准时别同时改文件，模块热更新会整页 reload 打断测量）。基准脚本本身用 `research/tools/bench-lock.mjs` 之类串行锁；不要在 GPU 上并发跑多个 bench。

## 8. 可继续做（未在本轮范围）

- 点云 Data Worker / 分块流式加载，避免 1M 同步 build 阻塞主线程。
- 点云筛选/按类别显示、按属性查询（数据层已有 `colorStats`/`fidelity`/palette 结构）。
- 路径的 miter/butt 选项与 committed 层视觉完全对齐 v1；一般仿射 SDF。
- 可编辑层 100k DPR2 优化（更激进 culling / GPU 实例压缩）。
- 正式 npm 2.0 包发布流程（当前 `doodle2-dist` 已可构建，但未发布；根包仍 private v1 工作区）。
