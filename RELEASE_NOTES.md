# Doodle v2.0.0

> 贡献：[红叶](https://github.com/WT-SML) — Doodle 作者与主要开发者

全新的三层 WebGL2 渲染核心、点云与重做后的悬浮式交互界面。

## 安装

```bash
npm install @wtsml/doodle openseadragon
```

## 渲染与性能

- 三层 WebGL2 / Canvas2D 渲染：点云层、标注层、overlay，DPR 上限 2，高 DPI 下保持清晰。
- 点云：自适应 LOD / Exact 全量、点径 2–8px、LOD 密度半径。
- Worker 异步加载、类别筛选子集 LOD 聚合、属性查询与当前视野查询。
- 大量标注交互时自动降低标注层 DPR，停手约 180ms 后恢复全 DPR 静帧。

## 标注与视图

- 10 种标注工具、锚点 / 整形状 / 点拖动、示例 tag 标签与 Delete 删除。
- 水平镜像、垂直镜像；圆盘拖动旋转，支持复位与双击归零。
- 「复制标注信息」导出标注 JSON；「清空」只清除可编辑标注，不动点云。
- 只读模式、示例 / 批量标注生成，点云层与标注层命中互不干扰。

## 界面与体验

- 顶部新增「首页 / 文档 / 更新日志」导航与 GitHub 入口。
- 深色 / 浅色主题切换，Naive UI 的 message、取色器、slider 同步主题。
- 简体中文 / English 双语界面，语言选择持久化。
- 标注与点云卡片改为左下角悬浮玻璃卡片；未加载点云时隐藏相关选项。
- 重排工具栏与底部状态栏，整合点云 / 标注命中信息。

## 发布

- 发布 @wtsml/doodle@2.0.0 到 npm：doodle.js / doodle.min.js / doodle.standalone.min.js + point-cloud-worker.js。
- 提供中文 / 英文 README、MIT LICENSE 与第三方许可声明。
- 提供完整 TypeScript 类型声明（index.d.ts），支持 IDE 类型提示与自动补全。
- 源码与演示站全量迁移到 TypeScript（`doodle/*.ts`、Vue `<script setup lang="ts">`），`pnpm typecheck` 覆盖库、模板与脚本。

## 构建与打包

- 移除 `lodash` / `geometric` 运行时依赖：`cloneDeep` 与两个几何 helper 改为内置实现（`doodle/clone-deep.ts`、`doodle/geometry.ts`）。
- 将已声明为 peer dependency 的 OpenSeadragon 设为 Rollup external：`doodle.min.js` 从 511.6 kB 降到 165.9 kB（gzip 137.1 kB → 46.3 kB），`doodle.js` 从 2.06 MB 降到 378.3 kB；打包器使用方不再重复打入 OSD。
- 新增无打包器 / CDN 使用的 `doodle.standalone.min.js`（约 441.2 kB / gzip 112.3 kB）：内联 OpenSeadragon，并从同一模块导出 `OpenSeadragon`；`unpkg` / `jsDelivr` 默认入口指向它。默认构建保持 lean，两种构建均新增 `OpenSeadragon` 具名导出。

## 修复

- 长按拖动释放后正确提交 onUpdate，并保持选中。
- 移除画布获得焦点时出现的浏览器 outline。
- 旋转、镜像与复位状态组合正确；点云悬停优先级与标注一致。

**文档**：https://wt-sml.github.io/doodle/docs/ · **Demo**：https://wt-sml.github.io/doodle/

**English**：[RELEASE_NOTES.en.md](./RELEASE_NOTES.en.md)
