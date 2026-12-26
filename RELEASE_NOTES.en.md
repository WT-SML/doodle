# Doodle v2.0.0

> Contribution: [红叶](https://github.com/WT-SML) — author and primary developer of Doodle

A new three-layer WebGL2 renderer, point clouds and a redesigned floating interface.

## Install

```bash
npm install @wtsml/doodle openseadragon
```

## Rendering & performance

- Three WebGL2 / Canvas2D layers — cloud, annotations and overlay — with DPR capped at 2 for sharp high-DPI output.
- Point cloud with adaptive LOD / Exact modes, point size (2–8 px) and LOD density radius.
- Worker-based async loading, category-subset LOD, attribute queries and visible-view queries.
- Annotation-layer DPR automatically drops during heavy interaction and returns to a full-DPR still frame after about 180 ms of rest.

## Annotations & view

- Ten annotation tools with anchor, whole-shape and point dragging, sample tags and Delete-to-remove.
- Horizontal and vertical mirrors plus an interactive rotation dial with reset and double-click-to-zero.
- Copy annotations exports JSON; Clear removes editable annotations only and leaves the point cloud untouched.
- Read-only mode, sample / batch generation, and a non-conflicting hit model between cloud and annotations.

## Interface & experience

- Top navigation for Home, Docs and Changelog, plus a GitHub link.
- Dark / light theme switching with Naive UI messages, color picker and slider following the theme.
- Simplified Chinese / English interface with persisted language choice.
- Annotations and Point cloud cards became translucent floating cards at bottom-left; cloud options stay hidden until loaded.
- Reworked toolbar and status bar, including cloud / annotation hit information.

## Release

- Published @wtsml/doodle@2.0.0 to npm: doodle.js / doodle.min.js / doodle.standalone.min.js + point-cloud-worker.js.
- Chinese / English READMEs, MIT LICENSE and third-party notices included.
- Complete TypeScript declarations (index.d.ts) for IDE type hints and autocomplete.
- Source and demo site fully migrated to TypeScript (`doodle/*.ts`, Vue `<script setup lang="ts">`); `pnpm typecheck` covers library, templates and scripts.

## Build and bundling

- Removed the lodash / geometric runtime dependencies: cloneDeep and both geometry helpers are now built in (doodle/clone-deep.ts, doodle/geometry.ts).
- OpenSeadragon, already declared as a peer dependency, is now external in Rollup: doodle.min.js drops from 511.6 kB to 165.9 kB (gzip 137.1 kB → 46.3 kB), and doodle.js from 2.06 MB to 378.3 kB; bundler users no longer ship a duplicate OSD.
- Added doodle.standalone.min.js for no-bundler / CDN use (~441.2 kB / gzip 112.3 kB): it inlines OpenSeadragon and re-exports it as OpenSeadragon from the same module; the unpkg / jsDelivr entry points to it. The default builds stay lean, and both builds now expose a named OpenSeadragon export.

## Fixes

- Long-press drag release now commits onUpdate correctly and keeps the selection.
- Removed the browser focus outline that appeared around the canvas after clicking it.
- Correct composition of rotation, mirrors and reset; cloud hover priority matches annotation hits.

**Docs**: https://wt-sml.github.io/doodle/docs/ · **Demo**: https://wt-sml.github.io/doodle/

**中文**：[RELEASE_NOTES.md](./RELEASE_NOTES.md)
