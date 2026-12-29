import type { Lang } from "../i18n"

export interface DocCodeStep {
  title: string
  text?: string
  code: string
}

export interface DocTableRow {
  name: string
  def: string
  desc: string
}

export interface DocEntry {
  name: string
  desc: string
}

export interface DocCard {
  title: string
  text: string
}

export interface DocShapeTypeRow {
  type: string
  pos: string
}

export interface DocFaqItem {
  q: string
  a: string
}

export interface DocsSectionMeta {
  title: string
  lead: string
}

export interface DocsQuickstartSection extends DocsSectionMeta {
  steps: DocCodeStep[]
  note: string
}

export interface DocsConfigSection extends DocsSectionMeta {
  cols: string[]
  rows: DocTableRow[]
  note: string
}

export interface DocsShapesSection extends DocsSectionMeta {
  exampleTitle: string
  example: string
  typeTitle: string
  typeCols: string[]
  types: DocShapeTypeRow[]
  fieldsTitle: string
  fields: DocEntry[]
  methodsTitle: string
  methods: DocEntry[]
  notesTitle: string
  notes: string[]
}

export interface DocsCloudSection extends DocsSectionMeta {
  exampleTitle: string
  example: string
  inputTitle: string
  inputs: string[]
  methodsTitle: string
  methods: DocEntry[]
  filterTitle: string
  filterCode: string
  queryTitle: string
  queryCode: string
  note: string
  notesTitle: string
  notes: string[]
}

export interface DocsEventsSection extends DocsSectionMeta {
  cols: string[]
  rows: DocEntry[]
  note: string
}

export interface DocsPerformanceSection extends DocsSectionMeta {
  cards: DocCard[]
  note: string
}

export interface DocsTestingSection extends DocsSectionMeta {
  codeTitle: string
  code: string
  notes: string[]
}

export interface DocsLimitsSection extends DocsSectionMeta {
  items: DocCard[]
}

export interface DocsFaqSection {
  title: string
  items: DocFaqItem[]
}

export interface DocsContent {
  title: string
  lead: string
  tocTitle: string
  quickstart: DocsQuickstartSection
  config: DocsConfigSection
  shapes: DocsShapesSection
  cloud: DocsCloudSection
  events: DocsEventsSection
  performance: DocsPerformanceSection
  testing: DocsTestingSection
  limits: DocsLimitsSection
  faq: DocsFaqSection
}

export const docsContent: Record<Lang, DocsContent> = {
  zh: {
    title: "开发者文档",
    lead: "Doodle 是基于 OpenSeadragon 的 DeepZoom 标注插件。它采用三层 WebGL2 / Canvas2D 渲染，支持点云、LOD、类别筛选与属性查询，同时提供轻量的可编辑标注 API。本页说明如何安装、初始化并调用核心 API。",
    tocTitle: "目录",

    quickstart: {
      title: "快速开始",
      lead: "从 npm 安装：npm install @wtsml/doodle openseadragon。源码位于 doodle/（TypeScript），库构建产物在 doodle-dist/（doodle.js / doodle.min.js，另需同目录 point-cloud-worker.js）。默认构建把 OpenSeadragon 作为 peer dependency external；无打包器 / CDN 场景使用内联 OSD 的 doodle.standalone.min.js。",
      steps: [
        {
          title: "运行 Demo 或构建库",
          code: "pnpm install\npnpm dev                 # http://localhost:5173/doodle/\npnpm build               # Demo 静态产物 -> docs/\npnpm build-lib           # 库 -> doodle-dist/",
        },
        {
          title: "安装并引入 createDoodle",
          text: "从 npm 安装，或使用本地源码（TypeScript）/ 构建产物；Doodle 提供 ESM 入口（默认导出与具名导出 createDoodle、Doodle、OpenSeadragon），并内置完整的 TypeScript 类型声明（DoodleOptions、DoodleShape、DoodlePointCloudInfo 等）：",
          code: 'npm install @wtsml/doodle openseadragon\n\nimport { createDoodle } from "@wtsml/doodle"\n// 或本地源码（TypeScript）/ 构建产物\nimport { createDoodle } from "./doodle/main.ts"\nimport { createDoodle } from "./doodle-dist/doodle.min.js"',
        },
        {
          title: "准备 OpenSeadragon Viewer",
          text: "Doodle 复用 Viewer 的 viewport、缩放和平移；也可以叠加已有的 OSD 配置。",
          code: 'import OpenSeadragon from "openseadragon"\n\nconst viewer = OpenSeadragon({\n  id: "osd",\n  tileSources: "/demo.dzi",\n  showNavigationControl: false,\n})',
        },
        {
          title: "创建 Doodle 并添加标注",
          text: "绘制/编辑完成时 Doodle 会调用 onAdd / onUpdate 等回调，Demo 在回调里把深拷贝写回实例。",
          code: 'const doodle = createDoodle({\n  viewer,\n  onLoad: () => console.log("Doodle ready"),\n  onAdd: (shape) => doodle.addShape(shape),\n  onRemove: (shape) => doodle.removeShape(shape),\n  onUpdate: (shape) => doodle.updateShape(shape),\n})\n\ndoodle.addShapes([\n  { id: 1, type: "rect", pos: [100, 120, 400, 240], color: "#ffe66d", tag: "矩形 01" },\n  { id: 2, type: "point", pos: [640, 400], color: "#ff5d6c", tag: "点 02" },\n])\ndoodle.setMode(doodle.tools.rect)',
        },
        {
          title: "无打包器 / CDN：使用 standalone 入口",
          text: "不方便用 Vite / Rollup / Webpack 时，改用 doodle.standalone.min.js：OpenSeadragon 已内联，并从同一模块以 OpenSeadragon 具名导出，原生 ESM 即可从 CDN 直接加载。默认的 doodle.js / doodle.min.js 保持 external OSD、体积更小；请把 point-cloud-worker.js 放到 standalone 同目录（或设 pointCloudUseWorker:false）。",
          code: '<script type="module">\n  import { createDoodle, OpenSeadragon } from "https://unpkg.com/@wtsml/doodle/doodle.standalone.min.js"\n\n  const viewer = OpenSeadragon({\n    id: "osd",\n    tileSources: "/demo.dzi",\n    showNavigationControl: false,\n  })\n  const doodle = createDoodle({ viewer })\n</script>',
        },
      ],
      note: "onLoad 在 WebGL 层与三层 canvas 初始化、首帧渲染后的下一个 microtask 触发。",
    },

    config: {
      title: "createDoodle 配置",
      lead: "createDoodle(conf) 的完整字段如下。除 viewer 外均可选，未传入时使用默认值。",
      cols: ["字段", "默认", "说明"],
      rows: [
        { name: "viewer", def: "必填", desc: "OpenSeadragon.Viewer 实例。" },
        { name: "onLoad", def: "—", desc: "三层 canvas 初始化并完成首帧后触发（下一 microtask）。" },
        { name: "onAdd / onRemove / onUpdate", def: "—", desc: "Demo 中分别调用 doodle.addShape / removeShape / updateShape。" },
        { name: "onSelect / onCancelSelect", def: "—", desc: "选中 / 取消选中回调。" },
        { name: "onPointHover(point | null)", def: "—", desc: "点云悬停命中；point 含 index、sourceIndex、x、y、color 等。" },
        { name: "onPointClick(point)", def: "—", desc: "点云点击命中。" },
        { name: "onPointCloudProgress(ev)", def: "—", desc: "异步构建 / 筛选进度 { kind, phase, fraction, ... }（0..1 单调）。" },
        { name: "onRender(stats)", def: "—", desc: "每帧统计，可用于 HUD 或 benchmark。" },
        { name: "maxPixelRatio", def: "2", desc: "CSS 层 canvas 的 DPR 上限，支持 1.25 / 1.5 等小数。" },
        { name: "pointCloudPointSize", def: "4", desc: "点云基础点径（CSS px）。" },
        { name: "pointCloudLodThreshold", def: "13", desc: "LOD 阈值：最粗满足 cell × scale ≤ T 的层。" },
        { name: "pointCloudDensity", def: "true", desc: "LOD 聚合点按 count 放大半径（4 × clamp(1 + 0.2·log2(count), 1, 2)）。" },
        { name: "pointCloudDensityK / pointCloudDensityMax", def: "0.2 / 2", desc: "密度半径公式里的增长系数 K 与最大倍率 Max。" },
        { name: "pointCloudHitRadius", def: "10", desc: "点云悬停 / 点击命中半径（CSS px）。" },
        { name: "pointCloudLod", def: "true", desc: "false 时初始即 exact（仍可在运行时切回 auto）。" },
        { name: "pointCloudBuildOptions", def: "—", desc: "透传给 buildPointCloud 的默认构建选项。" },
        { name: "pointCloudUseWorker", def: "true", desc: "用 module Worker 做 build / filter；false 强制主线程回退。" },
        { name: "pointCloudWorkerChunkBytes", def: "1 MiB", desc: "分块发送 positions / colors 的块大小（256 KiB–8 MiB）。" },
        { name: "pointCloudFilterCacheSize", def: "3", desc: "最近筛选子集 dataset 的缓存数。" },
        { name: "pointCloudWorkerClient", def: "PointCloudWorkerClient", desc: "可注入自定义 Worker client 构造器。" },
        { name: "pointCloudWorkerFactory", def: "—", desc: "可注入 () => Worker-like，用于测试或自定义 worker 路径。" },
        { name: "adaptiveShapeDpr", def: "true", desc: "≥ adaptiveShapeDprMinShapes 加权图元时，交互期 shape 层自动降 DPR。" },
        { name: "adaptiveShapeDprMinShapes", def: "20000", desc: "加权图元阈值：shapes.length + pathInstancesTotal / 4。" },
        { name: "adaptiveShapeDprValue", def: "1", desc: "交互期 shape canvas 的 pixel ratio。" },
        { name: "shapeSettleMs", def: "180", desc: "停手后恢复全 DPR 的等待时长。" },
      ],
      note: "除 viewer 外所有字段均可选；上表为 createDoodle(conf) 的完整配置项。",
    },

    shapes: {
      title: "标注 API 与数据格式",
      lead: "少量可编辑标注保存在 shapes 中。每个 shape 是普通对象，id 可为 number 或 string；不传 id 时自动分配递增 number。传入 tag 会在 shape 上方渲染圆角标签（直线 / 箭头挂在中点）。",
      exampleTitle: "添加标注与切换工具",
      example: 'doodle.addShapes([\n  { id: 1, type: "rect", pos: [100, 120, 400, 240], color: "#ffe66d", tag: "矩形 01" },\n  { id: 2, type: "polygon", pos: [800, 300, 980, 360, 920, 600, 760, 520], color: "#9be564" },\n  { id: 3, type: "point", pos: [640, 400], color: "#ff5d6c" },\n])\n\ndoodle.setMode(doodle.tools.rect)   // 工具键：move / rect / polygon / circle / ellipse / path / closed_path / line / arrow_line / point',
      typeTitle: "shape 类型与 pos",
      typeCols: ["type", "pos 结构"],
      types: [
        { type: "rect", pos: "[x, y, w, h]" },
        { type: "polygon", pos: "[x1, y1, x2, y2, ...]（闭合）" },
        { type: "circle", pos: "[cx, cy, r]" },
        { type: "ellipse", pos: "[cx, cy, rx, ry]" },
        { type: "path", pos: "[x1, y1, x2, y2, ...]（开放）" },
        { type: "closed_path", pos: "[x1, y1, x2, y2, ...]（闭合）" },
        { type: "line", pos: "[x1, y1, x2, y2]" },
        { type: "arrow_line", pos: "[x1, y1, x2, y2]" },
        { type: "point", pos: "[cx, cy]" },
      ],
      fieldsTitle: "shape 字段",
      fields: [
        { name: "id", desc: "number 或 string；省略时自动分配递增 number；重复 numeric id 会被重新分配，避免 Map 覆盖。" },
        { name: "type", desc: "rect / polygon / circle / ellipse / path / closed_path / line / arrow_line / point；move 是工具模式，不是 shape 类型。" },
        { name: "pos", desc: "按上表的数组结构，坐标为图像像素。" },
        { name: "color", desc: "CSS 颜色字符串（hex / rgb 等）；写入前可由 parseColor 解析。" },
        { name: "readonly", desc: "可选 boolean；单个 shape 的只读控制。" },
        { name: "tag", desc: "可选字符串，在图形上方显示圆角标签（彩色圆点、描边和引导线）。镜像后仍按屏幕方向定位，矩形取左上角，圆和椭圆取顶部，直线和箭头取中点。可用 updateShape 修改或删除。" },
      ],
      methodsTitle: "常用方法",
      methods: [
        { name: "addShape(s) / addShapes(list)", desc: "添加并克隆；自动补 id / color；进入 GPU 层。" },
        { name: "removeShape(s) / removeShapes(list)", desc: "传 shape 或 id 均可。" },
        { name: "updateShape(s) / updateShapes(list)", desc: "原地更新（保留 shapes 顺序）；触发 GPU 增量更新。" },
        { name: "getShapes() / getShapeById(id)", desc: "返回可编辑 shapes 的深拷贝（不含点云）。" },
        { name: "selectShape(s) / cancelSelectShape()", desc: "编程选中 / 取消；选中期间 GPU 原实例隐藏，overlay 画 temp。" },
        { name: "clear() / clearShapes() / clearAll()", desc: "前两者只清可编辑 shapes；clearAll() 同时清空点云。" },
        { name: "setMode(mode)", desc: "切换 10 种工具之一；内部按 move 工具切换平移，并取消当前选中。" },
        { name: "setReadOnly(bool)", desc: "关闭编辑 / 悬停编辑；点云仍可 hover / pick。" },
        { name: "setStrokeWidth(px) / setPointRadius(px)", desc: "描边与点半径均为屏幕恒定 CSS px。" },
        { name: "setStrokeStyle({ join, cap, miterLimit }) / getStrokeStyle()", desc: "join：miter | bevel | round；cap：butt | round；miterLimit ≥ 1；默认 miter / butt / 10；temp 与 hover overlay 同步。" },
        { name: "setDefaultColor(c) / setBrushColor(c)", desc: "设置后续绘制使用的颜色。" },
        { name: "getShapeCenter(s) / moveToShape(s, immediately)", desc: "获取中心 / 将视野移动到指定 shape。" },
        { name: "getScale() / getHomeScale() / getVisibleWorldRect(paddingCss?)", desc: "当前缩放比例与可见世界 AABB（旋转 / flip 也正确）。" },
        { name: "setAdaptiveShapeDpr(bool)", desc: "开关超大标注场景交互期 shape 层 DPR 自适应（默认开）。" },
        { name: "generatePoints()", desc: "no-op；点由 shape 层与点云层渲染，保留以兼容旧回调。" },
        { name: "parseColor(color)", desc: "解析颜色字符串为内部 RGBA 表示。" },
        { name: "getStats() / destroy()", desc: "渲染统计；销毁事件、三层 canvas 与点云。" },
      ],
      notesTitle: "行为约定",
      notes: [
        "长按拖动释放会提交 onUpdate 并保持选中；整形状、锚点与 point 拖动均生效。",
        "rect 圆角为屏幕恒定约 2.5 CSS px；polygon / path / closed_path 折点使用小圆角 fillet，按缩放重建。",
        "允许少量 point shape 像其他图形一样选中、拖动、删除；大量点请用 setPointCloud，它不进 shapes、不进 RBush、不可编辑。",
        "shape 字段与坐标语义保持稳定；id 可以是 number 或 string。",
        "committed 形状只描边，不实现 fill / text；临时与悬浮填充由 Canvas2D overlay 绘制。默认 join=miter / cap=butt / miterLimit=10，miterLimit 超限时按顶点 fallback bevel。",
        "z-order 固定 path 层先画、primitive 层后画；新画 polygon 进行中为开放折线 + 起点锚点（无填充）。",
      ],
    },

    cloud: {
      title: "点云",
      lead: "点云不进 shapes、不进入 RBush，也不可选中或拖动；数据由 positions 与 colors 组成，始终位于标注层下方。推荐用 setPointCloudAsync 让 Worker 分块传输并异步构建，主线程 rAF 保持 16.8ms。",
      exampleTitle: "异步加载点云",
      example: 'const n = 1000000\nconst positions = new Float32Array(n * 2) // 图像像素坐标 [x0, y0, ...]\nconst colors = new Uint8Array(n * 4)      // 精确 RGBA\n\nconst info = await doodle.setPointCloudAsync(\n  { positions, colors },\n  { width, height, onProgress: (e) => console.log(e.phase, e.fraction) },\n)\n// info: { count, total, baseCount, buildMs, uploadMs, bounds, pointSize, worker, filter }',
      inputTitle: "输入格式",
      inputs: [
        "positions：Float32Array(2N)（推荐）或 number[]；也可直接把 positions 数组传给 setPointCloud。",
        "colors：Uint8Array(4N) 精确 RGBA；也支持 RGB、Uint32 0xRRGGBB、hex[] 或单一颜色。",
        "width / height：图像像素尺寸，用于 bounds 与 LOD 分块；Demo 传入 viewer.source 的尺寸。",
        "Worker 分块覆盖 typed positions + Uint8 / Uint32 / 单色 colors；hex[] / number[] 等整包传递。",
        "setPointCloud(data, { width, height }) 为同步 API，1M 会阻塞主线程约 0.3–0.4s；setPointCloudAsync 为推荐路径。",
      ],
      methodsTitle: "点云方法",
      methods: [
        { name: "setPointCloud(data, { width, height, onProgress? })", desc: "同步构建（小数据 / 无 Worker 环境）；返回与 setPointCloudAsync 相同的 info。" },
        { name: "setPointCloudAsync(data, { width, height, onProgress })", desc: "Worker 分块传输 + 异步构建，返回 info。" },
        { name: "setPointCloudMode(mode)", desc: '"auto"（LOD + hysteresis）| "exact"。' },
        { name: "setPointCloudPointSize(px) / setPointCloudDensity(bool)", desc: "点径（CSS px）与 LOD 密度半径开关。" },
        { name: "setPointCloudLodThreshold(t)", desc: "LOD 选择阈值（CSS px），默认 13。" },
        { name: "getPointCloudInfo()", desc: "当前点云信息：{ count, total, baseCount, buildMs, uploadMs, bounds, pointSize, worker, filter, state }。" },
        { name: "pickPointCloud(cssX, cssY, radius?)", desc: "按 CSS 像素命中；命中半径默认 pointCloudHitRadius；返回 { index, sourceIndex, x, y, color, ... } 或 null。" },
        { name: "clearPointCloud()", desc: "清空点云与筛选状态。" },
        { name: "getPointCloudCategories()", desc: "调色板类别 [{ index, color, hex, rgba, count, key, other? }]。" },
        { name: "getPointCloudFilter()", desc: "当前筛选：{ categories, count, total } 或 null。" },
        { name: "setPointCloudFilter({ categories }, options?)", desc: "只显示指定类别（bin index 或 hex）；null / 全选恢复 base，空数组 [] 不显示点；可传 onProgress。" },
        { name: "clearPointCloudFilter()", desc: "清除筛选并恢复 base 点云。" },
        { name: "queryPointCloud({ categories?, worldRect?, where?, visibleOnly?, limit?, offset? })", desc: "精确扫描：默认 base 点云；visibleOnly:true 查询当前筛选后的 dataset。返回 { count, total, points, categories, tookMs, checked, scanned, limit, offset, filterCategories }。" },
      ],
      filterTitle: "类别筛选",
      filterCode: "const cats = doodle.getPointCloudCategories()\nawait doodle.setPointCloudFilter({ categories: [cats[0].index, cats[2].index] })\n// 也可以用 hex：{ categories: [\"#ffe66d\", \"#8a9bff\"] }\n// 空数组 [] = 不显示任何点；null / 全选 = 恢复 base",
      queryTitle: "属性查询",
      queryCode: 'const q = doodle.queryPointCloud({\n  categories: [0, 2],                       // 可选：bin 或 hex[]\n  worldRect: doodle.getVisibleWorldRect(),  // 可选：仅当前视野\n  where: (p) => p.rgba[0] >= 200,           // 可选：任意点属性条件\n  visibleOnly: false,                       // true：只查当前筛选后的可见点\n  limit: 5,\n  offset: 0,\n})\n// { count, total, points, categories, tookMs, checked, scanned, limit, offset, filterCategories }',
      note: "类别子集 LOD 在 Worker 中重新聚合并缓存最近选择；npm 包已自带 point-cloud-worker.js，自行构建 / 部署时需把它与 doodle.min.js 放在同目录。",
      notesTitle: "行为与注意事项",
      notes: [
        "点云只读：不能单独选中 / 拖动 / 删除点，也不进入 getShapes()、RBush 与 bounds；全量替换用 setPointCloudAsync（或 setPointCloud），传入 null 等同于 clearPointCloud()。",
        "云点没有 per-point id；sourceIndex 可映射回输入顺序。",
        "类别筛选基于调色板颜色 bin，不是任意连续颜色范围；任意属性条件用 queryPointCloud({ where })。最近 3 个筛选子集缓存在内存中，可用 pointCloudFilterCacheSize 调整。",
        "LOD 是近似：overview 使用格内质心 + 众数色，密集多色区域可能丢失少数色；需要逐点精确时切 exact 并在 4× 以上查看（exact 1× 1M 约 20–23fps）。",
        "筛选会构建新的子集 dataset 并保留 base，内存峰值会高于单 base；clearPointCloud() 会请求 Worker 释放 base。",
        "Worker 为 module Worker：new Worker(new URL('./point-cloud-worker.js', import.meta.url), { type: 'module' })；打包器需保留该 URL，或用 pointCloudWorkerFactory 注入；doodle-dist 部署时需将 point-cloud-worker.js 与 doodle.min.js 放在同目录。",
        "queryPointCloud 的 limit 默认 100，count 为当页长度，total 不受 limit / offset 影响；默认扫描 base 点云，visibleOnly:true 时扫描当前筛选后的 dataset。",
      ],
    },

    events: {
      title: "事件与回调",
      lead: "通过 createDoodle(conf) 的回调接入 UI 状态；回调里的 shape 是深拷贝，需要消费方调用对应方法写回编辑器（Demo 中 onAdd / onRemove / onUpdate 分别调用 addShape / removeShape / updateShape）。",
      cols: ["回调", "触发时机 / 载荷"],
      rows: [
        { name: "onAdd(shape)", desc: "新标注创建完成（绘制结束）时触发。" },
        { name: "onRemove(shape)", desc: "按 Delete 键删除选中标注时触发。" },
        { name: "onUpdate(shape)", desc: "整体拖动、锚点拖动或点拖动释放时触发。" },
        { name: "onSelect(shape)", desc: "短按选中标注时触发。" },
        { name: "onCancelSelect(shape)", desc: "点击空白取消选择时触发。" },
        { name: "onLoad()", desc: "WebGL 层与三层 canvas 初始化、首帧完成后触发。" },
        { name: "onPointHover(point | null)", desc: "点云悬停命中 / 离开时触发。" },
        { name: "onPointClick(point)", desc: "点击点云中的点命中时触发。" },
        { name: "onPointCloudProgress(ev)", desc: "异步构建 / 筛选进度：{ kind, phase, fraction, ... }。" },
        { name: "onRender(stats)", desc: "每帧统计；Demo 的底部状态栏与 FPS 由它更新。" },
      ],
      note: "onPointCloudProgress 既可在 setPointCloudAsync 的 options 中传入 onProgress，也可通过 conf 注册；两者都会收到阶段与 0..1 进度。",
    },

    performance: {
      title: "性能与 DPR",
      lead: "Doodle 默认按需渲染，并按数据规模自动调节质量；以下默认值均可通过配置覆盖。",
      cards: [
        { title: "三层 DPR-aware 渲染", text: "点云层、标注层、overlay 各自适配 DPR；backing store = CSS × DPR，默认上限 2，高 DPI 下保持清晰。" },
        { title: "点云 LOD", text: "空间分块 + 自适应 LOD 聚合；1M 在 DPR1 / DPR2 下 home → 16× 平均 59–60fps，Exact 4× 起稳定 60fps。" },
        { title: "Worker 异步构建", text: "setPointCloudAsync 分块传输并构建，主线程 rAF 保持 16.8ms；无 Worker 时自动回退主线程。" },
        { title: "自适应标注 DPR", text: "DPR2 下 ≥ 2 万加权图元（如 100k 混合）交互时自动降 shape 层到 DPR1，停手约 180ms 后恢复全 DPR 静帧；可 adaptiveShapeDpr:false 关闭。" },
        { title: "按需渲染", text: "无常驻 ticker；仅在 viewport、resize、数据或交互变化时渲染。1M LOD 每帧 JS 约 0.1–0.3ms。" },
        { title: "筛选与查询", text: "类别筛选子集 LOD 在 Worker 中聚合，缓存最近 3 个选择；1M 属性查询约 5–20ms。" },
      ],
      note: "判断静帧是否恢复全 DPR 可看 stats.shapeDprMode === \"full\"；数据量、DPR 与具体帧率会随设备变化。",
    },

    testing: {
      title: "测试与验证",
      lead: "仓库提供点云数据层与核心工具（深拷贝 / 几何）的 Node 自检、公开类型声明检查与全量类型检查；源码与演示站均为 TypeScript，修改后可快速回归核心数据逻辑与公开类型。",
      codeTitle: "本地复跑",
      code: "pnpm test\npnpm typecheck\n\n# 也可单独执行\nnode --test doodle/tests/core-utils.test.ts\nnode doodle/tests/point-cloud.test.ts\npnpm test:types",
      notes: [
        "core-utils.test.ts 的 12 项测试覆盖镜像和旋转后的标签定位、cloneDeep（共享引用、循环、内建类型、代理、`__proto__` 自有属性）、pointInFlatPolygon 与 geometric 2.5.5 参考实现的随机及边界差分（顶点、边、奇数尾项、空或退化多边形），以及 segmentLength 和它在 geometry.ts 中的调用。",
        "point-cloud.test.ts 共 13 项：LOD count 守恒 / 质心 / 众数、top-K、颜色输入、hit vs 暴力、任意 bounds、空 / 单点、确定性、exact.cats、filter / sourceIndex、query / where / 分页 / 直方图。",
        "tsconfig.types.json 对 doodle/tests/types.test.ts 做严格模式检查，覆盖配置项、标注 / 点云 API、查询与事件回调签名。",
        "pnpm typecheck 使用 vue-tsc 检查库、Vue 组件模板、演示站与脚本；库构建先执行 tsc -p tsconfig.lib.json 生成 .build-lib/，再由 Rollup 打包到 doodle-dist/。",
        "渲染正确性与性能验证不在仓库内提供现成脚本，集成后可结合浏览器 DevTools 与 getStats() 自行验证。",
      ],
    },

    limits: {
      title: "限制与注意事项",
      lead: "以下约束会影响集成方式与性能预期，请按场景选择 API。",
      items: [
        { title: "WebGL2 必需", text: "没有 Canvas2D 降级；不支持 WebGL2 的浏览器 / 环境构造会失败。context loss 后点云会自动恢复；标注层实现了恢复逻辑，但未做专门压力测试。" },
        { title: "点云只读", text: "不能单独选中 / 拖动 / 删除云点；全量替换用 setPointCloudAsync / setPointCloud；没有 per-point id，可用 sourceIndex 映射输入顺序。" },
        { title: "同步构建阻塞主线程", text: "setPointCloud 构建 1M 点约 0.3–0.4s；setPointCloudAsync 的输入生成（如 Demo 造数）仍在主线程，可自行用 Worker / 流式输入。" },
        { title: "筛选与内存", text: "类别筛选按调色板 bin 进行，不是任意连续颜色范围；任意属性条件用 queryPointCloud({ where })。筛选子集 dataset 与 base 同时保留并缓存最近 3 个，内存峰值高于单 base。" },
        { title: "LOD 是近似", text: "overview 使用格内质心 + 众数色，密集多色区域可能丢失少数色；需要逐点精确时切 exact，并在 4× 以上查看。" },
        { title: "标注层", text: "committed 形状只描边，不实现 fill / text；大列表导出 / JSON 序列化较慢；path / polygon 增删改会重建 path 缓冲；10k+ 形状的 hover 依赖 RBush + Map。" },
        { title: "Worker 与打包", text: "Worker 为 module Worker；打包器需保留 new URL('./point-cloud-worker.js', import.meta.url)，或注入 pointCloudWorkerFactory；npm 包已附带同目录 point-cloud-worker.js；自行托管构建产物时需把 doodle-dist/point-cloud-worker.js 与所用的主文件（doodle.min.js 或 doodle.standalone.min.js）放在同目录。无 module Worker 时回退主线程（会阻塞）。" },
        { title: "仅浏览器", text: "Doodle 依赖 DOM、Canvas 与 WebGL2，不支持在 Node.js 中直接运行或 SSR；请在浏览器端引入。" },
        { title: "包内容", text: "npm 包包含 doodle.js、doodle.min.js、doodle.standalone.min.js、point-cloud-worker.js、index.d.ts，以及中英文 README、LICENSE 与第三方许可声明；openseadragon 为 peer dependency，默认构建不内联；standalone 构建内联 OSD，供无打包器 / CDN 使用（unpkg / jsDelivr 包入口指向它）；Demo、文档源码与测试不在包内。" },
      ],
    },

    faq: {
      title: "常见问题",
      items: [
        { q: "如何修改或删除 tag？", a: "tag 是 shape 的可选字符串字段；修改后调用 updateShape(shape) 更新，去掉该字段并再次 updateShape 即可移除。" },
        { q: "为什么绘制后 shape 没有出现在编辑器里？", a: "onAdd / onUpdate / onRemove 只负责通知；在回调里调用 doodle.addShape(shape) / updateShape(shape) / removeShape(shape) 才会真正写入。Demo 即采用这一模式。" },
        { q: "点云和可编辑标注如何选择？", a: "少量可编辑标注使用 addShape / addShapes（含 tag、锚点编辑）；大量点使用 setPointCloudAsync。点云不会进入 getShapes()，两者图层和清空操作相互独立。" },
        { q: "clear() 会把点云也清掉吗？", a: "不会。clear() / clearShapes() 只清可编辑 shapes；清空点云用 clearPointCloud()；需要全部清空时用 clearAll()。" },
        { q: "构建后 Worker 加载失败怎么办？", a: "npm 包已包含同目录的 point-cloud-worker.js，请勿单独拷贝主文件而漏掉 worker。自行构建 / 托管时，把 doodle-dist/point-cloud-worker.js 与 doodle.min.js 放在同目录；Vite / ESM 源码集成会通过 module URL 自动引入。也可用 pointCloudUseWorker:false 强制主线程回退。" },
        { q: "如何导出标注数据？", a: "getShapes() 返回可编辑 shapes 的深拷贝（不含点云）；Demo 的「复制标注信息」即把该结果 JSON.stringify 后写入剪贴板。" },
        { q: "可以同时创建多个 Doodle 实例吗？", a: "可以。编辑状态保存在实例级 _editState，各实例的选取、拖拽与回调互不串扰；每个实例使用独立的 OpenSeadragon Viewer 与 canvas。" },
        { q: "为什么 doodle.min.js 里还要 import openseadragon？", a: "OpenSeadragon 是 peer dependency，Doodle 复用调用方的 Viewer。默认构建将其设为 external，避免每个应用重复打入约 275 KB（minified）的 OSD。请用 Vite / Rollup / Webpack 等打包器解析；直接浏览器加载时可改用内联 OSD 的 doodle.standalone.min.js（@wtsml/doodle/standalone，也是 unpkg / jsDelivr 默认入口），它会同时导出 OpenSeadragon；若坚持直接加载默认构建，则需用 import map 把 openseadragon 指向可用的 ESM 构建（例如 esm.sh），不能直接映射包内的 UMD 文件。" },
      ],
    },
  },

  en: {
    title: "Developer docs",
    lead: "Doodle is a DeepZoom annotation plugin built on OpenSeadragon. It uses a three-layer WebGL2 / Canvas2D renderer, with point clouds (LOD, category filters, attribute queries) and a lightweight editable annotation API. This page covers installation, setup and the core API.",
    tocTitle: "Contents",

    quickstart: {
      title: "Quick start",
      lead: "Install from npm: npm install @wtsml/doodle openseadragon. The TypeScript source lives in doodle/ and the built library in doodle-dist/ (doodle.js / doodle.min.js, plus point-cloud-worker.js next to it). The default builds keep OpenSeadragon external as a peer dependency; for no-bundler / CDN use, load doodle.standalone.min.js, which inlines OSD.",
      steps: [
        {
          title: "Run the demo or build the library",
          code: "pnpm install\npnpm dev                 # http://localhost:5173/doodle/\npnpm build               # demo static output -> docs/\npnpm build-lib           # library -> doodle-dist/",
        },
        {
          title: "Install and import createDoodle",
          text: "Install from npm, or use the local TypeScript source / build output. Doodle exposes an ESM entry with a default export plus named createDoodle, Doodle and OpenSeadragon exports, and ships complete TypeScript declarations (DoodleOptions, DoodleShape, DoodlePointCloudInfo, etc.):",
          code: 'npm install @wtsml/doodle openseadragon\n\nimport { createDoodle } from "@wtsml/doodle"\n// or local TypeScript source / build output\nimport { createDoodle } from "./doodle/main.ts"\nimport { createDoodle } from "./doodle-dist/doodle.min.js"',
        },
        {
          title: "Prepare an OpenSeadragon Viewer",
          text: "Doodle reuses the viewer's viewport, zoom and pan; existing OSD options can be combined.",
          code: 'import OpenSeadragon from "openseadragon"\n\nconst viewer = OpenSeadragon({\n  id: "osd",\n  tileSources: "/demo.dzi",\n  showNavigationControl: false,\n})',
        },
        {
          title: "Create Doodle and add annotations",
          text: "Doodle calls onAdd / onUpdate when drawing or editing finishes; the demo writes those deep copies back into the instance.",
          code: 'const doodle = createDoodle({\n  viewer,\n  onLoad: () => console.log("Doodle ready"),\n  onAdd: (shape) => doodle.addShape(shape),\n  onRemove: (shape) => doodle.removeShape(shape),\n  onUpdate: (shape) => doodle.updateShape(shape),\n})\n\ndoodle.addShapes([\n  { id: 1, type: "rect", pos: [100, 120, 400, 240], color: "#ffe66d", tag: "Rect 01" },\n  { id: 2, type: "point", pos: [640, 400], color: "#ff5d6c", tag: "Point 02" },\n])\ndoodle.setMode(doodle.tools.rect)',
        },
        {
          title: "No bundler / CDN: use the standalone entry",
          text: "Without Vite / Rollup / Webpack, load doodle.standalone.min.js: OpenSeadragon is inlined and re-exported as OpenSeadragon from the same module, so it works as native ESM straight from a CDN. The default doodle.js / doodle.min.js stay lean with external OSD. Keep point-cloud-worker.js next to the standalone file (or set pointCloudUseWorker:false).",
          code: '<script type="module">\n  import { createDoodle, OpenSeadragon } from "https://unpkg.com/@wtsml/doodle/doodle.standalone.min.js"\n\n  const viewer = OpenSeadragon({\n    id: "osd",\n    tileSources: "/demo.dzi",\n    showNavigationControl: false,\n  })\n  const doodle = createDoodle({ viewer })\n</script>',
        },
      ],
      note: "onLoad fires on the next microtask after the WebGL layers and canvases finish initializing and the first frame is rendered.",
    },

    config: {
      title: "createDoodle options",
      lead: "The complete list of createDoodle(conf) fields. Everything except viewer is optional and falls back to its default.",
      cols: ["Field", "Default", "Description"],
      rows: [
        { name: "viewer", def: "required", desc: "An OpenSeadragon.Viewer instance." },
        { name: "onLoad", def: "—", desc: "Called on the microtask after layers initialize and the first frame is rendered." },
        { name: "onAdd / onRemove / onUpdate", def: "—", desc: "The demo calls doodle.addShape / removeShape / updateShape from these callbacks." },
        { name: "onSelect / onCancelSelect", def: "—", desc: "Selection and deselection callbacks." },
        { name: "onPointHover(point | null)", def: "—", desc: "Point cloud hover; point has index, sourceIndex, x, y, color, etc." },
        { name: "onPointClick(point)", def: "—", desc: "Point cloud click hit." },
        { name: "onPointCloudProgress(ev)", def: "—", desc: "Async build / filter progress: { kind, phase, fraction, ... } (0..1)." },
        { name: "onRender(stats)", def: "—", desc: "Per-frame render stats for HUDs or benchmarks." },
        { name: "maxPixelRatio", def: "2", desc: "DPR cap for CSS-layer canvases; fractional values such as 1.25 / 1.5 are supported." },
        { name: "pointCloudPointSize", def: "4", desc: "Base point radius for the point cloud (CSS px)." },
        { name: "pointCloudLodThreshold", def: "13", desc: "LOD threshold: coarsest level with cell × scale ≤ T." },
        { name: "pointCloudDensity", def: "true", desc: "Aggregated LOD points grow by count (4 × clamp(1 + 0.2·log2(count), 1, 2))." },
        { name: "pointCloudDensityK / pointCloudDensityMax", def: "0.2 / 2", desc: "Growth factor K and maximum multiplier Max used by the density radius." },
        { name: "pointCloudHitRadius", def: "10", desc: "Cloud hover / click hit radius (CSS px)." },
        { name: "pointCloudLod", def: "true", desc: "When false, starts in exact mode (auto can still be enabled at runtime)." },
        { name: "pointCloudBuildOptions", def: "—", desc: "Default build options forwarded to buildPointCloud." },
        { name: "pointCloudUseWorker", def: "true", desc: "Use a module Worker for build / filter; false forces a main-thread fallback." },
        { name: "pointCloudWorkerChunkBytes", def: "1 MiB", desc: "Chunk size for transferring positions / colors (256 KiB–8 MiB)." },
        { name: "pointCloudFilterCacheSize", def: "3", desc: "Number of recent filtered datasets kept in cache." },
        { name: "pointCloudWorkerClient", def: "PointCloudWorkerClient", desc: "Custom worker client constructor." },
        { name: "pointCloudWorkerFactory", def: "—", desc: "Custom () => Worker-like factory for tests or custom worker setups." },
        { name: "adaptiveShapeDpr", def: "true", desc: "With ≥ adaptiveShapeDprMinShapes weighted primitives, lowers the shape layer DPR during interaction." },
        { name: "adaptiveShapeDprMinShapes", def: "20000", desc: "Weighted-primitive threshold: shapes.length + pathInstancesTotal / 4." },
        { name: "adaptiveShapeDprValue", def: "1", desc: "Pixel ratio of the shape canvas during interaction." },
        { name: "shapeSettleMs", def: "180", desc: "Delay before restoring full DPR after interaction stops." },
      ],
      note: "Everything except viewer is optional. This table is the complete createDoodle(conf) field list.",
    },

    shapes: {
      title: "Annotations and shape data",
      lead: "Editable annotations live in shapes. Each shape is a plain object; id can be a number or string and is auto-assigned as an increasing number when omitted. A tag renders a rounded pill above the shape (lines and arrows anchor at the midpoint).",
      exampleTitle: "Add annotations and switch tools",
      example: 'doodle.addShapes([\n  { id: 1, type: "rect", pos: [100, 120, 400, 240], color: "#ffe66d", tag: "Rect 01" },\n  { id: 2, type: "polygon", pos: [800, 300, 980, 360, 920, 600, 760, 520], color: "#9be564" },\n  { id: 3, type: "point", pos: [640, 400], color: "#ff5d6c" },\n])\n\ndoodle.setMode(doodle.tools.rect)   // keys: move / rect / polygon / circle / ellipse / path / closed_path / line / arrow_line / point',
      typeTitle: "Shape types and pos",
      typeCols: ["type", "pos layout"],
      types: [
        { type: "rect", pos: "[x, y, w, h]" },
        { type: "polygon", pos: "[x1, y1, x2, y2, ...] (closed)" },
        { type: "circle", pos: "[cx, cy, r]" },
        { type: "ellipse", pos: "[cx, cy, rx, ry]" },
        { type: "path", pos: "[x1, y1, x2, y2, ...] (open)" },
        { type: "closed_path", pos: "[x1, y1, x2, y2, ...] (closed)" },
        { type: "line", pos: "[x1, y1, x2, y2]" },
        { type: "arrow_line", pos: "[x1, y1, x2, y2]" },
        { type: "point", pos: "[cx, cy]" },
      ],
      fieldsTitle: "Shape fields",
      fields: [
        { name: "id", desc: "number or string; omitted ids are auto-assigned as increasing numbers. Duplicate numeric ids are reassigned to avoid overwriting the map." },
        { name: "type", desc: "rect / polygon / circle / ellipse / path / closed_path / line / arrow_line / point; move is a tool mode, not a shape type." },
        { name: "pos", desc: "Array layout from the table above, in image pixels." },
        { name: "color", desc: "CSS color string (hex / rgb, etc.); parseColor normalizes it." },
        { name: "readonly", desc: "Optional boolean for per-shape read-only control." },
        { name: "tag", desc: "Optional string displayed in a rounded pill with a colored dot, border and leader. After mirroring, the tag stays at the visible top-left of a rectangle, the top of a circle or ellipse, or the midpoint of a line or arrow. Use updateShape to change or remove it." },
      ],
      methodsTitle: "Common methods",
      methods: [
        { name: "addShape(s) / addShapes(list)", desc: "Adds and clones; fills id / color; enters the GPU layer. Programmatic adds go straight into shapes." },
        { name: "removeShape(s) / removeShapes(list)", desc: "Accepts a shape or an id." },
        { name: "updateShape(s) / updateShapes(list)", desc: "Updates in place, preserves shapes order and triggers incremental GPU updates." },
        { name: "getShapes() / getShapeById(id)", desc: "Deep copy of editable shapes (never includes the point cloud)." },
        { name: "selectShape(s) / cancelSelectShape()", desc: "Programmatic select / cancel; hides the committed GPU instance while overlay draws temp." },
        { name: "clear() / clearShapes() / clearAll()", desc: "First two clear editable shapes only; clearAll() also clears the point cloud." },
        { name: "setMode(mode)", desc: "Switch among the ten tools; toggles pan only for move and cancels the current selection." },
        { name: "setReadOnly(bool)", desc: "Disables editing and edit hover; the point cloud remains hoverable / pickable." },
        { name: "setStrokeWidth(px) / setPointRadius(px)", desc: "Both are screen-constant CSS pixel sizes." },
        { name: "setStrokeStyle({ join, cap, miterLimit }) / getStrokeStyle()", desc: "join: miter | bevel | round; cap: butt | round; miterLimit ≥ 1. Defaults to miter / butt / 10; temp and hover overlays follow." },
        { name: "setDefaultColor(c) / setBrushColor(c)", desc: "Sets the color used for new annotations." },
        { name: "getShapeCenter(s) / moveToShape(s, immediately)", desc: "Gets the center / moves the view to a shape." },
        { name: "getScale() / getHomeScale() / getVisibleWorldRect(paddingCss?)", desc: "Current scale and visible world AABB (correct under rotation / flip)." },
        { name: "setAdaptiveShapeDpr(bool)", desc: "Toggles interactive shape-layer DPR adaptation for very large annotation sets (on by default)." },
        { name: "generatePoints()", desc: "No-op; points are rendered by the shape and point-cloud layers. Kept for legacy callbacks." },
        { name: "parseColor(color)", desc: "Parses a color string into the internal RGBA representation." },
        { name: "getStats() / destroy()", desc: "Render stats; destroys listeners, canvases and the point cloud." },
      ],
      notesTitle: "Behavior notes",
      notes: [
        "Releasing a long drag commits onUpdate and keeps the selection — whole-shape, anchor and point drags all persist.",
        "rect corners use a screen-constant ~2.5 CSS px radius; polygon / path / closed_path points get small fillets rebuilt per zoom.",
        "Small point shapes are editable like any other shape; use setPointCloud for large point sets — clouds never enter shapes or RBush and are not editable.",
        "Shape fields and coordinate semantics stay stable; ids can be numbers or strings.",
        "Committed shapes are stroke-only — no fill or text. Temporary and hover fills are drawn by the Canvas2D overlay. Defaults are join=miter / cap=butt / miterLimit=10; vertices past the limit fall back to bevel.",
        "z-order is fixed: the path layer draws first, then the primitive layer. An in-progress polygon renders as an open polyline with a start anchor and no fill.",
      ],
    },

    cloud: {
      title: "Point cloud",
      lead: "Point clouds never enter shapes or RBush and cannot be selected or dragged. A cloud consists of positions and colors and always sits below the annotation layer. Prefer setPointCloudAsync so a worker transfers and builds chunks while the main thread keeps rAF at 16.8 ms.",
      exampleTitle: "Load a cloud asynchronously",
      example: 'const n = 1000000\nconst positions = new Float32Array(n * 2) // image pixel coords [x0, y0, ...]\nconst colors = new Uint8Array(n * 4)      // exact RGBA\n\nconst info = await doodle.setPointCloudAsync(\n  { positions, colors },\n  { width, height, onProgress: (e) => console.log(e.phase, e.fraction) },\n)\n// info: { count, total, baseCount, buildMs, uploadMs, bounds, pointSize, worker, filter }',
      inputTitle: "Input formats",
      inputs: [
        "positions: Float32Array(2N) (recommended) or number[]; a positions array can also be passed directly to setPointCloud.",
        "colors: Uint8Array(4N) exact RGBA; RGB, Uint32 0xRRGGBB, hex[] and a single color are also accepted.",
        "width / height: image pixel dimensions used for bounds and LOD tiles; the demo passes viewer.source dimensions.",
        "Worker chunking covers typed positions plus Uint8 / Uint32 / single-color colors; hex[] and number[] inputs are sent as a whole.",
        "setPointCloud(data, { width, height }) is the synchronous path — 1M blocks the main thread for ~0.3–0.4 s; setPointCloudAsync is recommended.",
      ],
      methodsTitle: "Cloud methods",
      methods: [
        { name: "setPointCloud(data, { width, height, onProgress? })", desc: "Synchronous build for small data / worker-less environments; resolves to the same info shape." },
        { name: "setPointCloudAsync(data, { width, height, onProgress })", desc: "Worker chunk transfer + async build; resolves to info." },
        { name: "setPointCloudMode(mode)", desc: '"auto" (LOD + hysteresis) or "exact".' },
        { name: "setPointCloudPointSize(px) / setPointCloudDensity(bool)", desc: "Point size (CSS px) and the LOD density radius toggle." },
        { name: "setPointCloudLodThreshold(t)", desc: "LOD selection threshold in CSS px, default 13." },
        { name: "getPointCloudInfo()", desc: "Current cloud info: { count, total, baseCount, buildMs, uploadMs, bounds, pointSize, worker, filter, state }." },
        { name: "pickPointCloud(cssX, cssY, radius?)", desc: "CSS-pixel hit test; radius defaults to pointCloudHitRadius; returns { index, sourceIndex, x, y, color, ... } or null." },
        { name: "clearPointCloud()", desc: "Clears the point cloud and filter state." },
        { name: "getPointCloudCategories()", desc: "Palette categories [{ index, color, hex, rgba, count, key, other? }]." },
        { name: "getPointCloudFilter()", desc: "Current filter: { categories, count, total } or null." },
        { name: "setPointCloudFilter({ categories }, options?)", desc: "Show only selected categories (bin index or hex); null / all restores base; [] shows no points; accepts onProgress." },
        { name: "clearPointCloudFilter()", desc: "Clears filtering and restores the base cloud." },
        { name: "queryPointCloud({ categories?, worldRect?, where?, visibleOnly?, limit?, offset? })", desc: "Exact scan: base cloud by default, or the current filtered dataset with visibleOnly:true. Returns { count, total, points, categories, tookMs, checked, scanned, limit, offset, filterCategories }." },
      ],
      filterTitle: "Category filter",
      filterCode: "const cats = doodle.getPointCloudCategories()\nawait doodle.setPointCloudFilter({ categories: [cats[0].index, cats[2].index] })\n// hex keys also work: { categories: [\"#ffe66d\", \"#8a9bff\"] }\n// [] hides every point; null / all restores the base cloud",
      queryTitle: "Attribute query",
      queryCode: 'const q = doodle.queryPointCloud({\n  categories: [0, 2],                       // optional: bins or hex[]\n  worldRect: doodle.getVisibleWorldRect(),  // optional: visible viewport only\n  where: (p) => p.rgba[0] >= 200,           // optional: arbitrary point predicate\n  visibleOnly: false,                       // true: query the filtered dataset only\n  limit: 5,\n  offset: 0,\n})\n// { count, total, points, categories, tookMs, checked, scanned, limit, offset, filterCategories }',
      note: "Category-subset LOD is rebuilt in a worker and the latest selections are cached. The npm package includes point-cloud-worker.js; when self-hosting a build, keep it next to doodle.min.js.",
      notesTitle: "Behavior and caveats",
      notes: [
        "Read-only: individual cloud points cannot be selected, dragged or deleted, and never enter getShapes(), RBush or bounds. Replace the whole cloud with setPointCloudAsync (or setPointCloud); passing null is equivalent to clearPointCloud().",
        "Cloud points have no per-point id; sourceIndex maps back to the input order.",
        "Categories are palette color bins, not arbitrary continuous color ranges — use queryPointCloud({ where }) for arbitrary predicates. The latest three filtered subsets stay cached; adjust with pointCloudFilterCacheSize.",
        "LOD is approximate: overview uses a cell centroid and modal color, so rare colors can disappear in dense mixed areas. Switch to exact for per-point inspection at ≥ 4× (exact 1× at 1M is ~20–23 fps).",
        "Filtering builds a new subset dataset while retaining base, so peak memory is higher than a single base; clearPointCloud() asks the worker to release base.",
        "Worker is a module worker: new Worker(new URL('./point-cloud-worker.js', import.meta.url), { type: 'module' }). Bundlers must keep that URL, or inject via pointCloudWorkerFactory. Deploy point-cloud-worker.js next to doodle.min.js for the built bundle.",
        "queryPointCloud defaults to limit 100; count is the page length while total ignores limit / offset. It scans the base cloud by default and the current filtered dataset when visibleOnly:true.",
      ],
    },

    events: {
      title: "Callbacks",
      lead: "Connect UI state through createDoodle(conf) callbacks. Shapes passed to callbacks are deep copies; the consumer must write them back (the demo calls addShape / removeShape / updateShape from onAdd / onRemove / onUpdate).",
      cols: ["Callback", "When / payload"],
      rows: [
        { name: "onAdd(shape)", desc: "A new annotation has been created (drawing finished)." },
        { name: "onRemove(shape)", desc: "Fired when the selected annotation is removed with the Delete key." },
        { name: "onUpdate(shape)", desc: "Fired when a whole-shape, anchor or point drag is released." },
        { name: "onSelect(shape)", desc: "A short click selects an annotation." },
        { name: "onCancelSelect(shape)", desc: "Clicking empty space to cancel the selection." },
        { name: "onLoad()", desc: "WebGL layers and canvases have initialized and the first frame was drawn." },
        { name: "onPointHover(point | null)", desc: "Point cloud hover hit / leave." },
        { name: "onPointClick(point)", desc: "Clicking a point in the point cloud." },
        { name: "onPointCloudProgress(ev)", desc: "Async build / filter progress: { kind, phase, fraction, ... }." },
        { name: "onRender(stats)", desc: "Per-frame stats; the demo status bar and FPS read from it." },
      ],
      note: "onPointCloudProgress can be passed in setPointCloudAsync options as onProgress or registered in conf; both receive phases and 0..1 progress.",
    },

    performance: {
      title: "Performance and DPR",
      lead: "Doodle renders on demand and tunes quality to data size by default; every default can be overridden through options.",
      cards: [
        { title: "Three DPR-aware layers", text: "Cloud, annotation and overlay canvases each size to CSS × DPR (capped at 2) for sharp output on high-DPI displays." },
        { title: "Point cloud LOD", text: "Spatial tiles plus adaptive LOD aggregation; 1M averages 59–60 fps from home to 16× on DPR1 / DPR2, and Exact is stable at 60 fps from 4×." },
        { title: "Worker async builds", text: "setPointCloudAsync transfers chunks and builds off the main thread, keeping rAF at 16.8 ms; it falls back automatically without a worker." },
        { title: "Adaptive annotation DPR", text: "On DPR2 with ≥ 20k weighted primitives (e.g. 100k mixed), the shape layer drops to DPR1 during interaction and returns to a full-DPR still frame after ~180 ms; disable with adaptiveShapeDpr:false." },
        { title: "Render on demand", text: "No always-on ticker: render only on viewport, resize, data or interaction changes. 1M LOD JS is about 0.1–0.3 ms per frame." },
        { title: "Filters and queries", text: "Subset LOD is built in a worker and recent selections are cached; 1M attribute queries take roughly 5–20 ms." },
      ],
      note: "Check stats.shapeDprMode === \"full\" to confirm the full-DPR still frame has settled. Data size, DPR and exact frame rates depend on the device.",
    },

    testing: {
      title: "Testing and verification",
      lead: "Node self-checks for the point-cloud data layer and core utilities (deep clone / geometry), a public declaration check and a full typecheck are included. The library and demo site are written in TypeScript for quick regression of logic and public types.",
      codeTitle: "Reproduce locally",
      code: "pnpm test\npnpm typecheck\n\n# or run individually\nnode --test doodle/tests/core-utils.test.ts\nnode doodle/tests/point-cloud.test.ts\npnpm test:types",
      notes: [
        "The 12 checks in core-utils.test.ts cover tag placement after mirroring and rotation, cloneDeep (nested data, shared references, cycles, built-ins, proxies, own __proto__), pointInFlatPolygon against the geometric 2.5.5 reference on random and boundary inputs (vertices, edges, odd trailing values, empty or degenerate rings), and segmentLength and its geometry.ts call sites.",
        "point-cloud.test.ts contains 13 checks: LOD conservation / centroid / mode, top-K, color inputs, hit vs brute force, arbitrary bounds, empty / single point, determinism, exact.cats, filter / sourceIndex, query / where / pagination / histograms.",
        "tsconfig.types.json type-checks doodle/tests/types.test.ts in strict mode, covering options, annotation / point-cloud APIs, query shapes and callback signatures.",
        "pnpm typecheck runs vue-tsc across the library, Vue templates, demo site and scripts. The library build compiles with tsc -p tsconfig.lib.json into .build-lib/, then Rollup bundles doodle-dist/.",
        "No ready-made rendering or performance harness ships in the repository; after integration, verify with browser DevTools and getStats().",
      ],
    },

    limits: {
      title: "Limits and caveats",
      lead: "These constraints affect integration choices and performance expectations; pick APIs accordingly.",
      items: [
        { title: "WebGL2 required", text: "There is no Canvas2D fallback; environments without WebGL2 fail on construction. Point clouds recover from context loss automatically; shape recovery is implemented but not stress-tested." },
        { title: "Point clouds are read-only", text: "Cloud points cannot be selected, dragged or removed individually. Replace the whole cloud with setPointCloudAsync / setPointCloud. There is no per-point id; use sourceIndex to map back to input order." },
        { title: "Synchronous build blocks", text: "setPointCloud takes ~0.3–0.4 s for 1M points. setPointCloudAsync still generates input on the main thread (e.g. demo data generation); provide your own worker or streamed input if needed." },
        { title: "Filtering and memory", text: "Categories are palette bins, not arbitrary continuous ranges — use queryPointCloud({ where }) for arbitrary predicates. Filtered subset datasets stay alongside base, with the latest three cached, so peak memory exceeds a single base." },
        { title: "LOD is approximate", text: "Overview uses a cell centroid and modal color, so rare colors can disappear in dense mixed areas. Switch to exact and inspect at ≥ 4× for per-point precision." },
        { title: "Annotation layer", text: "Committed shapes are stroke-only (no fill / text); exporting or JSON-serializing huge lists is slow; path / polygon edits rebuild the path buffer; hover at 10k+ shapes relies on RBush + Map." },
        { title: "Worker and bundling", text: "The worker is a module worker. Bundlers must keep new URL('./point-cloud-worker.js', import.meta.url), or inject via pointCloudWorkerFactory. The npm package includes point-cloud-worker.js; when self-hosting a build, place doodle-dist/point-cloud-worker.js next to the main file you use (doodle.min.js or doodle.standalone.min.js). Without module workers it falls back to the blocking main thread." },
        { title: "Browser-only", text: "Doodle depends on the DOM, Canvas and WebGL2; it does not run in Node.js or SSR. Import it on the browser side." },
        { title: "Package contents", text: "The npm package includes doodle.js, doodle.min.js, doodle.standalone.min.js, point-cloud-worker.js and index.d.ts plus bilingual READMEs, LICENSE and third-party notices; openseadragon is a peer dependency and is not bundled into the default builds. The standalone build inlines OSD for no-bundler / CDN use (unpkg / jsDelivr package entry points to it). Demo, docs source and tests are not included." },
      ],
    },

    faq: {
      title: "FAQ",
      items: [
        { q: "How do I change or remove a tag?", a: "tag is an optional string field on a shape. Modify it and call updateShape(shape); remove the field and call updateShape again to drop the tag." },
        { q: "Why doesn't a drawn shape appear in the editor?", a: "onAdd / onUpdate / onRemove only notify. Call doodle.addShape(shape) / updateShape(shape) / removeShape(shape) in those callbacks to write it in — this is exactly what the demo does." },
        { q: "When should I use a shape versus a cloud point?", a: "Use addShape / addShapes for editable annotations (tags, anchor editing). Use setPointCloudAsync for large point sets. Clouds never appear in getShapes() and layers clear independently." },
        { q: "Does clear() remove the cloud?", a: "No. clear() / clearShapes() only clear editable shapes. Use clearPointCloud() for the point cloud, or clearAll() when you really want both gone." },
        { q: "The worker fails to load after building — what now?", a: "The npm package already includes point-cloud-worker.js next to the entry files — avoid copying the main file without the worker. When self-hosting a build, place doodle-dist/point-cloud-worker.js next to doodle.min.js; Vite / source integration imports the worker via a module URL automatically. You can also set pointCloudUseWorker:false for a main-thread fallback." },
        { q: "How do I export annotations?", a: "getShapes() returns a deep copy of editable shapes, never the cloud. The demo's Copy annotations button JSON.stringify's that result into the clipboard." },
        { q: "Can I create multiple Doodle instances?", a: "Yes. Edit state lives per instance in _editState, so selection, dragging and callbacks stay isolated; each instance uses its own OpenSeadragon Viewer and canvases." },
        { q: "Why does doodle.min.js still import openseadragon?", a: "OpenSeadragon is a peer dependency: Doodle reuses the caller's Viewer. The default build keeps it external so apps do not ship a second copy (~275 KB minified). Resolve it with Vite / Rollup / Webpack. For direct browser loading, use doodle.standalone.min.js instead (@wtsml/doodle/standalone; also the unpkg / jsDelivr package entry), which inlines OSD and also exports OpenSeadragon. If you load the default build directly, configure an import map that points openseadragon at an ESM build (e.g. esm.sh), not at the package's UMD file." },
      ],
    },
  },
}
