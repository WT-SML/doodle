import type { Lang } from "../i18n"

export interface ChangelogGroup {
  label: string
  items: string[]
}

export interface ChangelogEntry {
  version: string
  date: string
  badge: string
  title: string
  summary: string
  groups: ChangelogGroup[]
}

export interface ChangelogContent {
  title: string
  latest: string
  entries: ChangelogEntry[]
}

export const changelogContent: Record<Lang, ChangelogContent> = {
  zh: {
    title: "更新日志",
    latest: "当前版本",
    entries: [
      {
        version: "v2.0.0",
        date: "2026-12-26",
        badge: "Latest",
        title: "Doodle v2.0.0",
        summary: "全新的三层 WebGL2 渲染核心、点云与重做后的悬浮式交互界面。",
        groups: [
          {
            label: "渲染与性能",
            items: [
              "三层 WebGL2 / Canvas2D 渲染：点云层、标注层、overlay，DPR 上限 2，高 DPI 下保持清晰。",
              "点云：自适应 LOD / Exact 全量、点径 2–8px、LOD 密度半径。",
              "Worker 异步加载、类别筛选子集 LOD 聚合、属性查询与当前视野查询。",
              "大量标注交互时自动降低标注层 DPR，停手约 180ms 后恢复全 DPR 静帧。",
            ],
          },
          {
            label: "标注与视图",
            items: [
              "10 种标注工具、锚点 / 整形状 / 点拖动、示例 tag 标签与 Delete 删除。",
              "水平镜像、垂直镜像；圆盘拖动旋转，支持复位与双击归零。",
              "「复制标注信息」导出标注 JSON；「清空」只清除可编辑标注，不动点云。",
              "只读模式、示例 / 批量标注生成，点云层与标注层命中互不干扰。",
            ],
          },
          {
            label: "界面与体验",
            items: [
              "顶部新增「首页 / 文档 / 更新日志」导航与 GitHub 入口。",
              "深色 / 浅色主题切换，Naive UI 的 message、取色器、slider 同步主题。",
              "简体中文 / English 双语界面，语言选择持久化。",
              "标注与点云卡片改为左下角悬浮玻璃卡片；未加载点云时隐藏相关选项。",
              "重排工具栏与底部状态栏，整合点云 / 标注命中信息。",
            ],
          },
          {
            label: "发布",
            items: [
              "发布 @wtsml/doodle@2.0.0 到 npm：doodle.js / doodle.min.js / doodle.standalone.min.js + point-cloud-worker.js。",
              "提供中文 / 英文 README、MIT LICENSE 与第三方许可声明。",
              "提供完整 TypeScript 类型声明（index.d.ts），支持 IDE 类型提示与自动补全。",
              "源码与演示站全量迁移到 TypeScript（doodle/*.ts、Vue `<script setup lang=\"ts\">`）；新增 pnpm typecheck 与 pnpm test:types。",
            ],
          },
          {
            label: "构建与打包",
            items: [
              "移除 lodash / geometric 运行时依赖：cloneDeep 与两个几何 helper 改为内置实现。",
              "OpenSeadragon 改为 peer external：doodle.min.js 511.6 kB → 165.9 kB（gzip 137.1 kB → 46.3 kB），doodle.js 2.06 MB → 378.3 kB。",
              "新增无打包器 / CDN 的 doodle.standalone.min.js（约 441.2 kB / gzip 112.3 kB）：内联 OSD 并导出 OpenSeadragon；unpkg / jsDelivr 默认入口指向它。",
            ],
          },
          {
            label: "修复",
            items: [
              "长按拖动释放后正确提交 onUpdate，并保持选中。",
              "移除画布获得焦点时出现的浏览器 outline。",
              "旋转、镜像与复位状态组合正确；点云悬停优先级与标注一致。",
            ],
          },
        ],
      },
      {
        version: "v1.0.5",
        date: "2026-06-02",
        badge: "1.x",
        title: "v1.0.5 维护更新",
        summary: "1.x 系列的维护版本，修复销毁流程并优化 shape 渲染。",
        groups: [
          {
            label: "修复",
            items: ["应用销毁时未正确释放 Pixi 实例（pixiApp）的问题。"],
          },
          {
            label: "优化",
            items: ["shape 按颜色分组渲染，略微提升绘制性能。"],
          },
        ],
      },
      {
        version: "v1.0.4",
        date: "2025-07-31",
        badge: "1.x",
        title: "v1.0.4 只读与选中控制",
        summary: "细化只读控制，并补齐取消选中的 API 与事件。",
        groups: [
          {
            label: "新增",
            items: [
              "cancelSelectShape() API，可从外部主动取消选中。",
              "onCancelSelect 事件回调。",
              "支持单个 shape 级别的 readonly 控制。",
            ],
          },
          {
            label: "调整",
            items: ["全局 readonly 不再影响图形绘制。"],
          },
        ],
      },
      {
        version: "v1.0.3",
        date: "2025-07-30",
        badge: "1.x",
        title: "v1.0.3 定位与只读",
        summary: "新增视野定位与只读模式，修复多图、镜像场景下的坐标问题。",
        groups: [
          {
            label: "新增",
            items: ["moveToShape() API，可将视野移动到指定 shape。", "只读模式。"],
          },
          {
            label: "修复",
            items: ["多图模式下的坐标错误。", "镜像反转导致的坐标错误。"],
          },
        ],
      },
      {
        version: "v1.0.2",
        date: "2025-07-30",
        badge: "1.x",
        title: "v1.0.2 旋转与选中 API",
        summary: "加入画布旋转与选中 API，补齐基础交互能力。",
        groups: [
          {
            label: "新增",
            items: ["支持画布旋转。", "selectShape() API。"],
          },
          {
            label: "修复",
            items: ["visibilityRatio 失效的问题。"],
          },
          {
            label: "优化",
            items: ["uuid 生成逻辑。"],
          },
        ],
      },
      {
        version: "v1.0.1",
        date: "2025-07-30",
        badge: "1.x",
        title: "v1.0.1 高分辨率修复",
        summary: "修复高分辨率场景下的显示异常，提升 HiDPI 屏幕上的显示效果。",
        groups: [
          {
            label: "修复",
            items: ["修复高分辨率（HiDPI）场景下出现的显示异常。"],
          },
          {
            label: "升级建议",
            items: ["建议 1.0.0 用户升级到此版本。"],
          },
        ],
      },
      {
        version: "v1.0.0",
        date: "2025-07-30",
        badge: "Initial",
        title: "v1.0.0 首个版本",
        summary: "首个公开版本：基于 OpenSeadragon + PixiJS 的 DeepZoom 标注插件，提供基础图形绘制、编辑与大批量图形同屏渲染能力。",
        groups: [
          {
            label: "新增",
            items: [
              "首个公开版本：支持矩形、多边形、圆、椭圆、路径、闭合路径、直线、箭头、点 9 种基础图形。",
              "支持添加 / 更新 / 删除、选中与拖动编辑，以及缩放、平移等基础视图操作。",
              "提供 createDoodle 配置与 onAdd / onRemove / onUpdate 等回调，便于接入业务状态。",
              "提供描边宽度、默认 / 画笔颜色、点半径与命中半径等基础配置。",
              "支持数十万可交互图形同屏渲染。",
            ],
          },
        ],
      },
    ],
  },
  en: {
    title: "Changelog",
    latest: "Current",
    entries: [
      {
        version: "v2.0.0",
        date: "2026-12-26",
        badge: "Latest",
        title: "Doodle v2.0.0",
        summary: "A new three-layer WebGL2 renderer, point clouds and a redesigned floating interface.",
        groups: [
          {
            label: "Rendering & performance",
            items: [
              "Three WebGL2 / Canvas2D layers — cloud, annotations and overlay — with DPR capped at 2 for sharp high-DPI output.",
              "Point cloud with adaptive LOD / Exact modes, point size (2–8 px) and LOD density radius.",
              "Worker-based async loading, category-subset LOD, attribute queries and visible-view queries.",
              "Annotation-layer DPR automatically drops during heavy interaction and returns to a full-DPR still frame after about 180 ms of rest.",
            ],
          },
          {
            label: "Annotations & view",
            items: [
              "Ten annotation tools with anchor, whole-shape and point dragging, sample tags and Delete-to-remove.",
              "Horizontal and vertical mirrors plus an interactive rotation dial with reset and double-click-to-zero.",
              "Copy annotations exports JSON; Clear removes editable annotations only and leaves the point cloud untouched.",
              "Read-only mode, sample / batch generation, and a non-conflicting hit model between cloud and annotations.",
            ],
          },
          {
            label: "Interface & experience",
            items: [
              "Top navigation for Home, Docs and Changelog, plus a GitHub link.",
              "Dark / light theme switching with Naive UI messages, color picker and slider following the theme.",
              "Simplified Chinese / English interface with persisted language choice.",
              "Annotations and Point cloud cards became translucent floating cards at bottom-left; cloud options stay hidden until loaded.",
              "Reworked toolbar and status bar, including cloud / annotation hit information.",
            ],
          },
          {
            label: "Release",
            items: [
              "Published @wtsml/doodle@2.0.0 to npm: doodle.js / doodle.min.js / doodle.standalone.min.js + point-cloud-worker.js.",
              "Chinese / English READMEs, MIT LICENSE and third-party notices included.",
              "Complete TypeScript declarations (index.d.ts) for IDE type hints and autocomplete.",
              "Source and demo site fully migrated to TypeScript (doodle/*.ts, Vue `<script setup lang=\"ts\">`); added pnpm typecheck and pnpm test:types.",
            ],
          },
          {
            label: "Build & bundling",
            items: [
              "Removed the lodash / geometric runtime dependencies: cloneDeep and both geometry helpers are built in.",
              "OpenSeadragon is now peer-external: doodle.min.js 511.6 kB → 165.9 kB (gzip 137.1 kB → 46.3 kB), doodle.js 2.06 MB → 378.3 kB.",
              "Added doodle.standalone.min.js for no-bundler / CDN use (~441.2 kB / gzip 112.3 kB): it inlines OSD and exports OpenSeadragon; the unpkg / jsDelivr entry points to it.",
            ],
          },
          {
            label: "Fixes",
            items: [
              "Long-press drag release now commits onUpdate correctly and keeps the selection.",
              "Removed the browser focus outline that appeared around the canvas after clicking it.",
              "Correct composition of rotation, mirrors and reset; cloud hover priority matches annotation hits.",
            ],
          },
        ],
      },
      {
        version: "v1.0.5",
        date: "2026-06-02",
        badge: "1.x",
        title: "v1.0.5 maintenance release",
        summary: "A maintenance release for the 1.x line, fixing teardown and improving shape rendering.",
        groups: [
          {
            label: "Fixes",
            items: ["Properly release the Pixi application (pixiApp) when the plugin is destroyed."],
          },
          {
            label: "Improvements",
            items: ["Group shapes by color during rendering for a small performance gain."],
          },
        ],
      },
      {
        version: "v1.0.4",
        date: "2025-07-31",
        badge: "1.x",
        title: "v1.0.4 read-only and selection controls",
        summary: "Refined read-only behavior and rounded out selection APIs and events.",
        groups: [
          {
            label: "Added",
            items: [
              "cancelSelectShape() API to cancel the current selection programmatically.",
              "onCancelSelect event callback.",
              "Per-shape read-only control.",
            ],
          },
          {
            label: "Changed",
            items: ["Global read-only mode no longer suppresses shape drawing."],
          },
        ],
      },
      {
        version: "v1.0.3",
        date: "2025-07-30",
        badge: "1.x",
        title: "v1.0.3 navigation and read-only mode",
        summary: "Added viewport navigation and read-only mode, and fixed coordinate issues in multi-image and mirrored views.",
        groups: [
          {
            label: "Added",
            items: ["moveToShape() API to move the viewport to a given shape.", "Read-only mode."],
          },
          {
            label: "Fixes",
            items: ["Incorrect coordinates in multi-image mode.", "Coordinate errors after mirroring."],
          },
        ],
      },
      {
        version: "v1.0.2",
        date: "2025-07-30",
        badge: "1.x",
        title: "v1.0.2 rotation and selection API",
        summary: "Added canvas rotation and the selection API to round out basic interaction.",
        groups: [
          {
            label: "Added",
            items: ["Canvas rotation support.", "selectShape() API."],
          },
          {
            label: "Fixes",
            items: ["visibilityRatio was not taking effect."],
          },
          {
            label: "Improvements",
            items: ["UUID generation."],
          },
        ],
      },
      {
        version: "v1.0.1",
        date: "2025-07-30",
        badge: "1.x",
        title: "v1.0.1 high-resolution fix",
        summary: "Fixes display anomalies on high-resolution displays and improves HiDPI rendering.",
        groups: [
          {
            label: "Fixes",
            items: ["Fixed display anomalies on high-resolution (HiDPI) screens."],
          },
          {
            label: "Upgrade note",
            items: ["Upgrading from 1.0.0 is recommended."],
          },
        ],
      },
      {
        version: "v1.0.0",
        date: "2025-07-30",
        badge: "Initial",
        title: "v1.0.0 initial release",
        summary: "First public release: a DeepZoom annotation plugin built on OpenSeadragon + PixiJS, with basic drawing and editing plus large-scale interactive shape rendering.",
        groups: [
          {
            label: "Added",
            items: [
              "First public release: 9 basic shapes — rect, polygon, circle, ellipse, path, closed_path, line, arrow_line and point.",
              "Add / update / remove shapes, selection and drag editing, plus zoom and pan view controls.",
              "createDoodle options and onAdd / onRemove / onUpdate callbacks for wiring up app state.",
              "Stroke width, default / brush color, point radius and hit radius settings.",
              "Renders hundreds of thousands of interactive shapes on one canvas.",
            ],
          },
        ],
      },
    ],
  },
}
