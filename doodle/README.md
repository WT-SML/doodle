# Doodle — 实现说明（维护者向）

用户向的快速开始、完整 API 与性能表见根目录 [`README.md`](../README.md)。本文件记录模块边界、算法和实现约束，便于后续维护和迭代。

## 1. 模块地图

| 文件 | 责任 | 依赖 |
| --- | --- | --- |
| `camera.ts` | OSD viewport → 图像像素 → CSS 的 2×2 仿射 + 平移；`worldToCss`/`cssToWorld`/`cameraToMat3`/`effectiveDpr`/`getImageSize`/`getViewSize` | `openseadragon` |
| `color.ts` | `#rgb/#rrggbb/#rrggbbaa/0xRRGGBB/[r,g,b,a]` → RGBA；`packRgba/unpackRgba` | — |
| `point-cloud.ts` | 只读点云 CPU 数据层：输入归一化、bounds、调色板/top-K、tile 排序、LOD 聚合、CSR hit index、`pickPoint`、`exact.cats`、`getPointCloudCategories`、`filterPointCloud`、`queryPointCloud`、`onProgress`。无 DOM/GL | `color.ts` |
| `point-cloud-worker.ts` | module Worker：分块接收 build 输入并组装；保留 base dataset；按 `filter` 消息在 worker 内构建子集；`clear`/`cancel`；进度消息 | `point-cloud.ts` |
| `point-cloud-worker-client.ts` | `PointCloudWorkerClient`：chunked build 进度 0→1、filter、clear/dispose/abort、默认 `new Worker(new URL('./point-cloud-worker.js', import.meta.url),{type:'module'})`、可注入 `workerFactory`、无 Worker/失败时主线程回退 | `point-cloud.ts` |
| `point-renderer.ts` | `PointCloudRenderer`：WebGL2 instanced SDF 圆点 + chunk culling + auto/exact 选层 + 迟滞 + hover/selection 环 + context loss 恢复 | `camera.ts` |
| `shape-renderer.ts` | `ShapeRenderer`：committed 可编辑形状 WebGL2 层；24B primitives（1 instanced draw）；30B path edge+join 实例层（恒 1 draw）；**默认 miter/butt** + bevel/round；一般仿射 SDF；GPU 视口 culling；hidden/增量；context loss 恢复 | `color.ts`, `shape-utils.ts` |
| `shape-utils.ts` | shape → primitive 实例 / path edge+join 实例数组；仿射 inverse、stroke style 归一化、camera/view bounds/bbox 等纯函数 | `color.ts` |
| `overlay.ts` | `EditOverlay`：DPR Canvas2D；temp / hover / anchors / cloud ring；arrow 路径 | `color.ts` |
| `mouse-handler.ts` | 10 种工具的编辑状态机（numeric id、`_shapeById`、实例级 `_editState`、长按释放提交） | `geometry.ts`, `clone-deep.ts` |
| `geometry.ts` | 命中检测、锚点生成、hoverShape/hoverAnchor；用 `_shapeById` 替代 O(N) 扫描；自带平铺多边形射线法与线段长度 | `bounds.ts` |
| `bounds.ts` | 各 shape 的 AABB | — |
| `clone-deep.ts` | 无依赖深拷贝（数组 / 普通对象 / Date / RegExp / Map / Set / ArrayBuffer / TypedArray，保留循环与共享引用）；替代 lodash.cloneDeep | — |
| `doodle.ts` | Facade：三层 canvas、OSD 事件、按需渲染、公开 API、只读云同步/异步 API、Worker/filter/query、hover/click 回调、自适应 shape DPR、统计 | 以上全部 + `rbush` |
| `create-doodle.ts` / `main.ts` | 工厂与导出（含 `OpenSeadragon` 具名导出） | `doodle.ts` |

不依赖 `uuid`、`pixi.js`、`@vueuse/core`，也已移除 `lodash` / `geometric` 运行时依赖；构造后不再启动 ticker。

**打包边界**：`doodle.js` / `doodle.min.js` 是 lean 构建——Rollup 只内联 `rbush` / `quickselect`，`openseadragon` 作为 peer dependency 保持 external，留给使用方 bundler 解析，不再重复约 275 KB（minified）的 OSD。另生成 `doodle.standalone.min.js`（约 441 KB / gzip 112 KB）：内联 OpenSeadragon，并从同一模块导出 `OpenSeadragon`，供无打包器 / CDN 直接加载；`unpkg` / `jsDelivr` 默认入口指向它。两种构建也都在模块中导出 `OpenSeadragon`。`geometric` 原先虽已被 tree-shake 到 2 个函数（约 1 KB 未压缩），现在改为 `geometry.ts` 内置的平铺多边形射线法 + 线段长度；`lodash.cloneDeep` 由 `clone-deep.ts` 替代。Terser 已由 Rollup 插件按 ESM 开启 `module`，维持默认压缩即可。

源码全部为 TypeScript（`doodle/*.ts`，演示站 `src/**/*.ts` 与 `<script setup lang="ts">`）。`pnpm build-lib` 先执行 `tsc -p tsconfig.lib.json` 生成 `.build-lib/`，再由 `rollup.config.ts` 打包到 `doodle-dist/`；`pnpm typecheck` 使用 `vue-tsc --noEmit -p tsconfig.json` 检查库、演示站与脚本。

## 2. 相机

`cameraFromOsd(viewer, cssW, cssH)`：

1. `getImageSize(viewer)`：优先 `viewer.source.{width,height}` → `world.getItemAt(0).source.dimensions` → `world.getContentFactor()` → fallback 4096。
2. 在 viewport 探测三点：`pixelFromPoint(0,0)`、`(1/w,0)`、`(0,1/h)`（`pixelFromPoint` 使用 OSD 当前旋转，但不含 flip）。
3. `m00 = px.x-p0.x; m10 = px.y-p0.y; m01 = py.x-p0.x; m11 = py.y-p0.y; tx=p0.x; ty=p0.y`。
4. `flip` 时：`m00=-m00; m01=-m01; tx=cssW-tx`（横向镜像屏幕 x；y 列不变）。
5. `scale = hypot(m00,m10)`（CSS px / 图像 px）；`rotation=getRotation(true)`；`flipped`。
6. WebGL 用列主序 `cameraToMat3`；overlay 用 `ctx.setTransform(dpr*m00, dpr*m10, dpr*m01, dpr*m11, dpr*tx, dpr*ty)`；鼠标用 `cssToWorld` 的 2×2 逆。点云 pick 同样走 `cssToWorld`。

**注意**：鼠标事件坐标是真实 CSS 屏幕坐标；相机已包含 flip，直接逆仿射即可。旋转 + flip 的可编辑点 hover/click 与点云 pick 均已验证。

OSD `zoomTo(zoom, refPoint, immediately)` 的 `refPoint` 会保持屏幕位置；测试脚本里要先把中心回正，应使用 `zoomTo(z, null, true)` 再 `panTo(center, true)`。

## 3. 只读点云

### 3.1 数据构建（`buildPointCloud(input, opts)`）

流程（timings 可在 `dataset.timings` 看到；1M 8 色约 270–330ms）：

1. 读 positions（`Float32Array(2N)`/`number[]`），读 colors（RGBA8 / RGB8 / Uint32 / hex[] / 单色），构造 bounds（`width/height` 把 world 扩到 `[0,w]×[0,h]`；`bounds` 可显式指定；数据范围也会并入）。`span = max(width,height) || 1`。
2. 颜色统计：唯一色 ≤ `maxPalette`(≤64) 时全部为 palette；否则按频次取 top-K，剩余归入 `other`（代表色为第 K+1 频次真实色；`colorStats` 的 counts 和为 N）。
3. **tile 排序**：`tileDivisions=64` → tile = span/64；每个 tile 一个 chunk（≤4096 chunks/layer），按 tile 聚组，chunk 内保留原顺序。同时保存 `origin`（排序后下标 → 输入下标），用于 `sourceIndex`。
4. exact 层：`{pos: Float32Array(2N), colors: Uint8Array(4N), cats: Uint8Array(N), origin: Uint32Array(N), chunks}`。**颜色逐点精确**；`cats[i]` 是调色板 bin（`other` 在末尾）。`opts.onProgress({phase,fraction})` 在 parse/colors/tileSort/hit/lod/done 各阶段调用（fraction 0..1 单调；同步 API 也生效，UI 可接）。
5. CSR hit index：64×64 网格（`hitDivisions`），按 world bounds 覆盖；`start/idx` 指向 exact 层；`pickPoint` 先定位格，再邻格搜索；1M 中心点 checked≈989（中心落在网格边界时是 4 格）；query 0.1–0.3ms。
6. LOD 层：`finest = span/lodDivisions(512)`，逐层 ×2 直到 `/8` → 7 层 coarse→fine（`cell=512,256,…8`）。对每层每点按 cell 聚合：质心 + `hash01` 确定性 jitter（默认 `0.35×cell`，不越格；`lodJitter=0` 时严格质心）、众数色（palette 计数）、count（Uint16 存 GPU，dataset 里 Uint32）。每个 LOD 点存 cell 中心/质心、palette 色索引、count；tile 内按格聚合。每层 `chunks` 和 `fidelity`（dominantShare / multiColorCells / otherDominated）。
7. 返回 dataset（`n/count/bounds/span/exact/lod/lodCells/hit/palette/colorStats/fidelity/timings/bytes/meta`）。

**内存（1M, 8 色实测）**：`bytes.total` **26,516,420 B（≈25.3 MiB）**：exact pos 8,000,000 + colors 4,000,000 + **cats 1,000,000** + origin 4,000,000 + hit idx 4,000,000 + hit start 16,388 + LOD pos/colors/counts 5,500,144。无 string id、无逐点对象。GPU 上传（point renderer）= 16,812,626 B（≈16.0 MiB，23 buffers / 8 VAOs / 21,824 chunks）。

### 3.3 Worker / 流式加载 / 筛选 / 查询

**Worker 协议**（`point-cloud-worker-client.ts` → `point-cloud-worker.ts`）：

- `build`：client 按 `chunkBytes`（1 MiB）把 `positions` / `colors` 切片复制后 `postMessage(..., [buffer])` 转移；消息 `build-begin → chunk* → build-commit`；worker 用 `structuredClone` 拼装后 `buildPointCloud`（可 `build-whole` 整包或 `build-begin` 后直接 build）。进度整次操作 `fraction` 0..1 单调：`prepare` 0 → `upload` 0..0.12（client 发送块）→ worker `parse/colors/tileSort/hit/lod/done` 0.12..1。
- 结果：worker 保留 base dataset；向 main 传 dataset 的 clone（`structuredClone` 后 transfer，不转移 worker 自己的 base）。`filter`：`{categories}` → worker 内 `filterPointCloud(base, cats)`，进度 `prepare → filterSelect → filterSort → filterHit → filterLod → filterDone` 0..1；同样保留 base。`clear` 丢弃 worker base；`cancel` 中断；`dispose` 幂等终止。
- client：`new PointCloudWorkerClient({workerFactory?, chunkBytes?, uploadShare?})`；`build(input, opts, {onProgress, signal})`、`filter({categories}, {onProgress, signal})`、`clear()`、`dispose()/terminate()`；默认 `new Worker(new URL('./point-cloud-worker.js', import.meta.url), {type:'module'})`。`_usableWorker()` 决定实际走 worker 还是主线程回退；worker 出错 reject，由 Doodle 回退 main build/filter。
- client 分块只支持 `Float32Array positions` + `{Uint8Array(4N/3N) | Uint32Array(N) | 单色/缺省}`；其余输入（`number[]` positions、hex[] 等）整包发 worker；无 Worker 时整包主线程回退（`pointCloudUseWorker:false`）。
- Doodle：`setPointCloudAsync(input, opts)` 生成 token（忽略 stale 结果）、发出 `prepare`、调 client、接受后 `_applyPointDataset`；`clearPointCloud` 会 bump token、`client.clear()`；`destroy` dispose。`setPointCloudFilter` 在 worker 可用时走 worker filter（缓存 key = 排序 bin 列表；LRU 上限 `pointCloudFilterCacheSize` 默认 3）；否则 main `filterPointCloud`。`setPointCloudFilter(null|全选)` 用 base 重新 `setDataset`（约 11ms 上传）。`queryPointCloud` 始终主线程同步扫描（`where` 闭包也可用）；`visibleOnly:true` 用 active（筛选）dataset，否则 base。
- 1M 实测：worker build wall **470–483ms**（worker build 340.7ms），主线程 rAF **max 16.8ms / over50=0**；progress 27–29 条，digest 与主线程 build 一致。worker filter `[0,2,5]` n=379,695：103.4ms worker / 138.5ms wall；`[7]` 95.3ms；`[]` 34.6ms；progress 13 条；rAF max 16.8ms（部分 34ms 单次）。`setPointCloudFilter({categories:[0,2]})` 端到端 163.5ms（Doodle；CPU 热时 300ms+）。`queryPointCloud` 1M best-of-3：all 9.0ms、cats 5.7、rect 5.7、where-cat 17.7、combo 5.5ms。`clear` 后 filter reject `no base dataset`；dispose 后 build/filter reject，幂等；abort 4.8ms 取消。主线程回退：1M load 328.9ms、maxGap 333ms（阻塞，仅兼容）。
- **筛选 dataset 语义**：bounds/span、tile 网格、LOD cell 网格、hit 网格保持不变；`exact.pos/colors/cats/origin` 按原 tile 顺序；`origin` 重映射到 base 原始输入 `sourceIndex`（链式也保持）；palette/colorStats 保留原 bin 索引空间（未选 bin count=0），LOD 用相同 cell/jitter 重新聚合，`fidelity` 重算；`dataset.filter={categories,sourceN,count,ms}`；`[]` → 0 点 dataset（网格保留）；null/全覆盖 → 返回原 dataset。`getPointCloudCategories` 返回 `{index,color,hex,rgba,count,key,colorInt,other?}`；`color` 为 hex string、`key`=`colorInt`=0xAARRGGBB；filtered 仍列全 bins。
- **查询语义**：`queryPointCloud(ds, {categories?, worldRect?, where?, limit=100, offset=0})` → `{count, total, points, categories, tookMs, checked, scanned, limit, offset, filterCategories}`；`count=points.length`（当页），`total`=全部匹配（不受分页影响），`checked/scanned`=扫描 exact 数（空类别短路 0），`categories`=匹配直方图（sum=total）。`points` 按 dataset tile 顺序，`{index,sourceIndex,x,y,rgba,color,category,r,g,b,a,colorInt,hex}`；`color/rgba` 是精确逐点色（other 也保留）。`where(info)` 复用对象，含 `categoryColor/categoryKey`；不要保留引用。`worldRect` 支持 `{minX,minY,maxX,maxY}`/`{x,y,width,height}`/数组。

### 3.2 渲染（`PointCloudRenderer`）

- 单个 instanced quad（`TRIANGLE_STRIP` 4 顶点；gl_VertexID 生成 corner）→ 圆形 SDF；坐标经 `uMat` 从 world 到 CSS，再乘 `uDpr` 到设备像素；`uResolution` CSS 尺寸；边缘 1 设备 px 解析 AA。半径 = `pointSize/2` 基础；LOD 层可乘 count 密度因子 `clamp(1 + densityK*log2(count), 1, densityMax)`（默认 0.2 / 2）。exact 层 count=1 不放大。
- 每层各自 VAO/VBO：pos、rgba8、count(Uint16)；chunk 元数据（bbox/start/count）在 CPU；每帧按 view rect + 少量 margin 计算可见 chunk，合并连续 run；`drawArraysInstanced` + 动态 `vertexAttribPointer` 偏移（base instance 不可用）。draw calls 随视野中 chunk 分布变化；home 1M 为 1 run / 1 draw；2× ≈61 runs；4× ≈26；8× ≈10；16× exact ≈6。
- 选层：`mode='auto'` 时选最粗满足 `cell*scale ≤ lodThreshold(13)` 的 LOD；若无则 exact。迟滞：`hystIn=1.25`（向细切）/`hystOut=0.8`（向粗切），由 `_selLevel` 记录；`setMode('exact')` 强制 exact；`setMode('auto')` 重置直接用阈值。
- 当前层/实例/renderMs 等由 `render()` 返回，并进入 `getState()`/`getStats()`。
- 读屏：overlay 负责云点 hover 白环（Doodle 接入 `cloudHover`）；renderer 另有 `setHover(index)`/`setSelection(index)` 的 SDF ring（默认不调用，零额外 draw）。
- `pick(cssX,cssY,hitRadiusCss)`：`cssToWorld` → `pickPoint(dataset,wx,wy,hitRadius/scale)` → 返回 `{index, sourceIndex, x,y, rgba,color,hex,colorInt,distance,distCss,...}`。index 是**排序后 exact 下标**，sourceIndex 是输入下标。
- context loss：`webglcontextlost` preventDefault；`webglcontextrestored` 重新编译/建 VAO/上传 dataset 并自动 render；统计 `contextLostCount/contextRestoredCount`。已验证。

### 3.4 吞吐记录（Iris Xe，1280×800）

- auto 1×/2×/4×/8×/16× DPR1 & DPR2：pan/zoom p95 16.8ms；16× 自动落 exact 11,647 实例。
- exact 4×/8×/16×：114,246 / 34,094 / 11,647 → 60fps（DPR1/2）。
- exact 1×：DPR1 6 帧均值 73.4ms / p95 216.5ms；DPR2 36.7 / 83.3ms（重负载；不作为 60fps 目标）。
- 1M cold：build 260–300ms + upload 10–11ms + first 1–2ms（DPR2 272ms；DPR1 312ms，不含输入生成）。

## 4. 可编辑 committed 层（`ShapeRenderer`）

- **primitives**：`rect/circle/ellipse/line/arrow_line/point` 各 1 个 instance：**24 B/instance**（pos 16B + aux 8B `[kind,hidden,0,0,rgba]`），单 program、单 instanced draw；SDF 在 CSS 像素下算，`aa=1/(device px per CSS px)`、AA_PAD 0.75；stroke 恒定 2 CSS px，point 实心半径 `pointRadius`；arrow 头 8.66 CSS axial / 5 CSS half；arrow 用 oriented quad；rect 用 inverse-affine 精确凸四边形 SDF；circle/ellipse 用 inverse-affine 归一化 + 屏幕梯度距离；line/arrow 屏幕端点精确。`hidden` per-instance flag 在 VS 折叠；per-instance 屏幕 AABB/世界视口 GPU culling（VS collapse），CPU 保守 `visiblePrimitiveInstances` 用于 stats。
- **paths**：`polygon/closed_path/path` → 独立实例层：`pathEdgeInstancesTotal`（每边 1 个）+ `pathJoinInstancesTotal`（miter/bevel/round join、round cap 额外实例）；`PATH_INSTANCE_BYTES` 30B。**默认 miter join / butt cap**（v1 对齐，miterLimit=10，超限 per-vertex fallback bevel）；`setStrokeStyle({join,cap,miterLimit})` 支持 bevel/round；line/arrow 默认 butt；arrow 头 tip join、wing 端 cap。join miter↔bevel 与 miterLimit 只换 uniform；round↔非 round 或 cap 变化重建 path 缓冲。add/update/remove 触发 path 重建（1k×100pt 100k edges+98k joins add ≈29–33ms），hidden 只做 2B range `bufferSubData`；**path 恒单 draw**（VS 视口折叠；不再按 shape 拆成上千 draw call）。committed 无 fill（v1 同）；填充只在 overlay。
- **hidden**：`setHidden(id, bool)` number/string；primitive aux flag / path info flag；`updateShape` 保留 hidden 状态（Doodle 在 update 后重新应用 `_hiddenId` 双保险）。
- **一般仿射相机**：位置走完整 2×2+平移；SDF 不再只用 `uScale/uRot`：rect 四角映射凸四边形，circle/ellipse inverse-affine，line/arrow 屏幕端点；shear、非均匀 scale、flip、rot+shear 均已验证。circle/ellipse 为 near-boundary 屏幕梯度近似，不是全局严格欧氏距离。
- **GPU 视口 culling**：primitive 逐实例 VS collapse（CPU 保守 `visiblePrimitiveInstances`）；path 逐实例 VS collapse（shape 级 `visiblePathInstances` 保守）；高 zoom 2186→1 draw。`clear()` 释放容量。
- **统计**：`shapeCount / primitiveShapes / pathShapes / hiddenCount / hiddenPrimitiveCount / primitiveInstances / primitiveInstancesTotal / visiblePrimitiveInstances / culledPrimitiveInstances / pathInstances / visiblePathInstances / visiblePathShapes / culledPathInstances / hiddenPathInstances / pathInstancesTotal / pathEdgeInstancesTotal / pathJoinInstancesTotal / pathVertices / drawCalls / pathShapesDrawn / gpuBytes / bufferUploads / bytesUploaded / lastRenderMs / pathRebuilds / lastPathRebuildMs / strokeWidth / pointRadius / join / cap / miterLimit / dpr / contextLost`。
- **100k DPR2 实测**：full-DPR2 static 19–20 / pan 20–21 / zoom 37–39fps（未到 60；home 全可见 culling 不省）；交互期 `shapeDpr=1`：pan 60fps、zoom mixed 58.02fps / rects 57.09fps（1–3×33ms 帧，**rects 边际未过 58**）；settle→full DPR2 23–28ms（真实 OSD 初始 add ~0.3–0.6s，含 100ms 稳定窗口，取决于事件）；100k mixed/矩形 GPU 3.0–7MB（含 paths 时 ~7MB）、primitive 层 1 draw / 混合 2 draws；DPR1 100k mixed pan 60fps、zoom 55–60fps；1k×100pt pathInstances 198,176（100k edges + 98,176 joins），DPR1/DPR2 shapeDpr1 60fps，GPU 7.5MB。**全 DPR2 100k 未做 depth prepass，仍靠自适应交互 DPR。**
- **边界**：z-order 固定 path 先、primitive 后；不实现 fill/text；circle/ellipse 仿射为边界近似；半透明 path 重叠双混合；context loss 恢复已实现但未专门压力测试（point 已测）。

## 5. 编辑层

### 5.1 编辑层实现

- `mouse-handler.ts` / `geometry.ts` / `bounds.ts` 的编辑状态机：
  - `uuidv4()` → `doodle._newId()`（9 处）；新 shape 自动 numeric id。
  - `shapes.find` → `getCommittedShape`（只查已提交形状）/ `resolveShape`（tempShape 优先 → `_shapeById` Map → shapes.find fallback）；去掉 `[...shapes]` 复制和线性 find。
  - 模块级拖拽 scratch → 每实例 `doodle._editState`（`tempShape/tempAnchor/tempCurMousePoint/lastMouseDownTimestamp`），多实例隔离。
  - `generatePoints?.()` 保留为 no-op（Doodle 有 `generatePoints()`）。
  - **长按释放提交**：当 `tempShape.id != null`、`getCommittedShape` 与 temp JSON 不同时：`correctionTempShapeBounds(tempShape)` → `conf.onUpdate(cloneTempShape)` → 保留 temp/选中、`generateAnchors`、清 scratch。整形状/锚点/点拖动都走此路径。
  - `setPan` / `readonly` / `isPolygonToolToStartPointTooClose` / `pointInShape` 等语义保留；geometry 对 `doodle.readonly` 返回 `null`，facade 统一 `|| null`。
  - `mouse-handler` 的 `readonly` shape 行为（`geometry` 中 `ret.readonly` 过滤）保留。
- `bounds.ts` 提供 AABB 计算；`correctionTempShapeBounds` 在拖动中把 RBush 中该 id 的 bounds 更新为 temp 的 AABB；取消时恢复原 shape。

### 5.2 `EditOverlay`（Canvas2D）

- 构造：`new EditOverlay(canvasEl, {strokeWidth, pointRadius, anchorRadius, defaultColor, brushColor})`；`resize(cssW,cssH,dpr)`（backing=round(css*dpr)）；`render({camera,tempShape,hoverShape,anchors,hoverAnchor,strokeWidth,pointRadius,anchorRadius,strokeJoin,strokeCap,miterLimit,defaultColor,brushColor,cloudHover,cloudPoints,cssW,cssH})`；`clear/destroy`。Doodle 把 `setStrokeStyle` 的 join/cap/miterLimit 同步传入 overlay（默认 miter/butt/10），temp/hover 预览与 committed 层一致。
- 样式（DPR2 像素验证）：
  - 新画 temp：2 CSS 描边、无 fill（point 除外）；编辑已有 temp：fill α0.2；hover large=(sw+1)；temp+hover 同 id：large+fill .2；hover 非点无 fill；point：temp 白填充 + (sw+2) 彩边、半径 pr（hover 时 pr+1）；hover point 填色；锚点白核 r=5 + (sw+2) 彩边。
  - 新 polygon 不闭合；已提交 polygon / closed_path 闭合（`!!shape.id`）；arrow 用 `generateArrowPath`（apex=end，轴向 8.66，半宽 5）；Canvas2D join miter / cap butt / miterLimit 10。
  - 先 stroke 后 fill。
  - cloudHover：世界坐标 x,y（由 `pickPoint` 返回）→ 屏幕白环 r=7 CSS + 暗 halo r≈9；不遮住中心点。cloudPoints/`space:'css'` 可选。
- 不画 committed 形状：WebGL 层负责；hover 时原 committed 仍在下面，overlay 加粗描边覆盖；选中 temp 时 Doodle `_syncHidden` 让 WebGL 隐藏同 id 原实例（primitive flag / path range skip）。`addShape`/`updateShape` 后重新应用 hidden，防止新实例显示重影。
- 空 overlay 快路径：当没有 temp/hover/anchors/cloud ring 且上次也为空时，`render()` 直接返回，不再每帧 `clearRect` 整张 DPR2 2560×1600 Canvas2D（100k 交互预算优化）；内容消失时清一次并重置 `_hadOverlay`。
- 新画 polygon 进行中为开放折线无填充 + 起点锚点。
- Canvas2D 斜线 / 曲线 AA 不保证逐像素一致；默认 join / cap 为 miter / butt，与 committed 层一致；切 `round/bevel` 时 overlay 也传同值。新画 polygon 不填充。

## 6. Facade 渲染时序（`doodle.ts`）

- 构造：建 3 个 canvas（`data-doodle-layer`: point-cloud / shapes / overlay；`pointer-events:none`；z 1/2/3，叠在 `viewer.canvas` 内）→ 实例化 3 个渲染器 → 绑定 OSD `update-viewport`/`resize` + window resize + ResizeObserver → 鼠标/键盘 → `_resize(true)` → `_applyView()` → `renderNow('init')` → microtask `onLoad`。
- `update-viewport` → `_syncSize()`（按需 resize）→ `_applyView()` → `renderNow()` **同步** 与 OSD 同帧渲染（原型同款；避免 1 帧延迟）。resize/数据/鼠标 → `requestRender()` rAF 合并；idle 不渲染。
- `renderNow`：`_syncHidden()` → shapeRenderer.render() → pointRenderer.render() → overlay.render(...) → `_lastRender`（cpuMs、各 stats、camera、shapeDpr、adaptiveShapeDpr）→ `onRender`。
- 尺寸：`getViewSize` 用 `viewer.canvas.clientWidth/Height`；`dpr = effectiveDpr(maxPixelRatio=2)`；canvas CSS = cssW×cssH，backing=round(css*dpr)；`ResizeObserver` 与 window resize 触发重算。实测 1440×900 demo 的 viewer 1148×823 → 改 1100×720 后三层变 808×643。
- 绘制隐藏同步：`_syncHidden(force)` 比较 `tempShape.id` 与 `_hiddenId`；变化时取消旧 id、隐藏新 id；`addShapes/updateShapes` 后 `_applyHiddenTo(id)` 重新 setHidden（因为 renderer 更新可能重置实例 flag）。`removeShapes` 清 temp/hover/hidden；`clear` 重置。
- 只读云 hover：`moveHandler` 在几何 hover 之后调 `_updateCloudHover`：仅当 `mode===move`、非拖动、无 `hoverShape`/`tempShape` 且有 dataset 时 `pickPointCloud`；变化才回调 `onPointHover`；`mouseleave`/`release` force 更新。`pressHandler` 记录 `_cloudPress`（无 hoverShape 时 pick）；`releaseHandler` 若位移 ≤5 CSS 且 index 一致触发 `onPointClick`。只读云不会设置 `hoverShape`/`tempShape`，不进入编辑状态机。
- 鼠标坐标：`event.position`（OSD canvas-drag/press/release）或 `offsetX/offsetY`（原生 mousemove）；`cssToWorld` → `mouse.dx/dy`。`event.position` 与 `viewer.canvas` 同坐标系；overlay 层 pointer-events none。
- `addShapes` 克隆（`clone-deep.ts` 的 `cloneDeep`，不再引入 lodash），自动补 id/color；同 id 冲突会重新分配并 warning-free；`updateShapes` 原地替换并更新 bounds、renderer、anchors；`removeShapes` 使用 Set + 过滤 + renderer 批量移除。
- `newId`：递增整数从 1；`_noteId` 跟踪用户传入的 numeric id，避免生成冲突；string id 不参与计数。`_newId` 返回 truthy（`_nextShapeId=1`），满足 `!!shape.id` 的新旧判断。
- `clear()` 仅 shapes；`clearShapes()` 同义；`clearAll()` = shapes + cloud；`clearPointCloud()` 只清云。
- 键盘：`window keydown` 监听 Delete/Delete code；忽略 INPUT/TEXTAREA/SELECT/contentEditable；有 `tempShape.id` 时回调 `conf.onRemove(clone)`（Delete 键）；`destroy` 移除。
- **自适应 shape DPR**：`_adaptiveShapeEnabled()` 在 `dpr>1` 且 `shapes.length + lastRender.shapes.pathInstancesTotal/4 ≥ adaptiveShapeDprMinShapes` 时 true。`_onViewport` / 数据变更 → `_shapeDprMode='interaction'`，`_setShapeDpr(adaptiveShapeDprValue)`（仅 shape canvas backing/resize，point/overlay 仍全 DPR）；`_scheduleShapeSettle()` 经 `shapeSettleMs` 后恢复 full DPR 并 `renderNow('shape-settle')`。`_onViewport` 维护 `_lastViewportCamKey`：只有相机真的变化（或当前已 interaction）才重置 settle timer；OSD 相同相机的 tile/update-viewport 不会把已 settle 的 full DPR2 翻回 DPR1，也不会把 settle 拖长（修复前 zoom 后 1.26–1.35s；修复后 pan ~0.15–0.19s / zoom ~0.43–0.57s，QA 仍观察到 zoom 后 8–10 次同相机/视口重绘）。真实 OSD 初始 add 因事件/稳定窗口约 0.3–0.6s；以 `shapeDprMode==='full'` 为准。`setAdaptiveShapeDpr(bool)` 可开关；stats 暴露 `shapeDpr/shapeDprMode/adaptiveShapeDpr`。
- **点云 facade**：`setPointCloudAsync`（Worker/client + token + 进度 + stale 忽略 + 回退）、`setPointCloud`（同步 API + 进度）、`setPointCloudFilter`（bin index/hex → 子集；worker/main；缓存 LRU；base 恢复）、`getPointCloudCategories`、`queryPointCloud`（可见/筛选 dataset 或 base；where/worldRect）、`getVisibleWorldRect`、`pickPointCloud`（active dataset）、`getPointCloudFilter`、`clearPointCloud`（token/worker clear/cache reset）、`loadPointCloudAsync`。`_pointCloudInfo` 含 count/total/baseCount/buildMs/uploadMs/worker/filter；`_pointProgressReporter` 合并 conf + per-call 回调并带 `kind`。
- **rollup worker**：`rollup.config.ts` 三个输出：lean 主 bundle（`doodle.js` / `doodle.min.js`，`external: ["openseadragon"]`，避免重复内联 OSD）+ standalone（`doodle.standalone.min.js`，内联 OSD，供无打包器 / CDN）+ `point-cloud-worker.js`（`doodle-dist/point-cloud-worker.js`，必须随所用主文件同目录发布）；Vite demo build 自动处理 `new URL('./point-cloud-worker.js', import.meta.url)` worker 资源。

## 7. 测试脚本

| 命令 | 覆盖 |
| --- | --- |
| `node --test doodle/tests/core-utils.test.ts` | **12 项**，覆盖镜像和旋转后的标签定位、深拷贝（共享引用 / 循环 / 内建类型 / Proxy / `__proto__`）、`pointInFlatPolygon` 对 geometric 参考实现的随机与边界差分，以及 `segmentLength` 调用点 |
| `node doodle/tests/point-cloud.test.ts` | 纯 Node 数据层 **13 项**（含 cats / filter / sourceIndex / query / where / histogram） |
| `pnpm test:types` | `tsc -p tsconfig.types.json`：公开类型声明严格检查（配置、标注 / 点云 API、查询与回调、`OpenSeadragon` 导出） |
| `pnpm typecheck` | `vue-tsc --noEmit -p tsconfig.json`：库、演示站 / Vue 模板、脚本全量类型检查 |
| `pnpm build-lib` | `tsc -p tsconfig.lib.json` → `.build-lib/` → `rollup -c` → `doodle-dist/` |

`pnpm test` 依次运行核心工具自检、数据层自检与公开类型声明检查。渲染层与性能验证在开发阶段完成，仓库内不再附带额外冒烟 / 测试脚本。

## 8. 后续可做（本轮已完成前 4 项，发包未做）

本轮（round2）已完成：

- ✅ 点云 Data Worker / 分块流式加载（`setPointCloudAsync` + 进度 + 回退）；1M build 移出主线程，rAF max 16.8ms。
- ✅ 点云按调色板类别筛选/显示 + 属性查询（`setPointCloudFilter` / `getPointCloudCategories` / `queryPointCloud` / `getVisibleWorldRect`）。
- ✅ path/polygon/closed_path 默认 miter/butt + bevel/round 选项；line/arrow butt/round cap；一般仿射 SDF（rect/circle/ellipse/shear）与 193×2 正确性验证。
- ✅ 可编辑层 100k DPR2：GPU 视口 culling、path 单 draw、24B/30B 实例压缩 + 交互期自适应 shape DPR（DPR2 100k 交互 60fps，停手恢复全 DPR2 静帧）。全 DPR2 100k 仍约 20fps（未做 depth prepass），是明确的限制。

仍未做 / 后续：

- **npm 发布**：`doodle-dist` 已准备为可发布的 `@wtsml/doodle@2.0.0` 包（`doodle.js/min` + `doodle.standalone.min.js` + `point-cloud-worker.js` + `index.d.ts`、双语 README、LICENSE、第三方声明）；进入 `doodle-dist` 执行 `npm publish`（或 `pnpm publish`）发布。根包仍为 private 工作区。
- 全 DPR2 100k depth prepass / early-z 或 raster cache（当前 full-DPR2 100k ~20fps，自适应 DPR 是产品路径）。
- Worker 输入生成也移入 Worker / 流式数据源（当前调用方生成 positions/colors 仍占主线程 ~70–87ms）；筛选改成增量 GPU mask（当前子集重建 ~100–160ms）。
- 点云按任意数值属性列过滤（当前 `where` 回调可查询任意可推导属性，但未存储独立 attribute 列）；LOD 层按属性筛选仍需重建子集。
- 更多浏览器/移动端 GPU 适配、DPR 3 自动降级策略、context-loss 压力测试（shape 层）、正式可用性/无障碍审查。
