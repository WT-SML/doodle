<script setup>
import { onMounted, onBeforeUnmount, reactive, ref, markRaw, computed, nextTick } from "vue"
import osd from "openseadragon"
import _ from "lodash"
import { NColorPicker, NSlider, useMessage } from "naive-ui"
import {
  Hand,
  Square,
  Pentagon,
  Circle,
  Ellipse,
  Spline,
  Lasso,
  Minus,
  ArrowUpRight,
  CircleDot,
  Palette,
  FlipHorizontal2,
  FlipVertical2,
  RotateCw,
  Sun,
  Moon,
  Globe,
  ChevronDown,
  Check,
} from "@lucide/vue"
import { createDoodle } from "../doodle2/main.js"
import { cssToWorld } from "../doodle2/camera.js"
import { defaultOsdConf } from "./tools/default-osd-conf"
import { translate } from "./i18n"
import { uiState, toggleTheme, setLang as applyLang } from "./ui-state"
import {
  PALETTE,
  generatePointCloud,
  randomEditablePoints,
  randomRects,
  randomMixed,
  showcaseShapes,
  resetIds,
} from "./tools/v2-data"

const message = useMessage()
const osdRef = ref(null)
const fps = ref(0)
const quickColorOpen = ref(false)
const quickColorRef = ref(null)
const customColorOpen = ref(false)
const rotateOpen = ref(false)
const rotateRef = ref(null)
const rotateDialRef = ref(null)
const langOpen = ref(false)
const langRef = ref(null)
const baseUrl = import.meta.env.BASE_URL
const GITHUB_URL = "https://github.com/WT-SML/doodle"
const toolDefs = [
  { key: "move", labelKey: "tool.move", icon: Hand },
  { key: "rect", labelKey: "tool.rect", icon: Square, sep: true },
  { key: "polygon", labelKey: "tool.polygon", icon: Pentagon },
  { key: "circle", labelKey: "tool.circle", icon: Circle },
  { key: "ellipse", labelKey: "tool.ellipse", icon: Ellipse },
  { key: "path", labelKey: "tool.path", icon: Spline, sep: true },
  { key: "closed_path", labelKey: "tool.closed_path", icon: Lasso },
  { key: "line", labelKey: "tool.line", icon: Minus },
  { key: "arrow_line", labelKey: "tool.arrow_line", icon: ArrowUpRight },
  { key: "point", labelKey: "tool.point", icon: CircleDot, sep: true },
]
const dialTickAngles = Array.from({ length: 12 }, (_, i) => i * 30)

const state = reactive({
  viewer: null,
  doodle: null,
  ready: false,
  mode: "move",
  brushColor: "#45e0b0",
  readonly: false,
  busy: "",
  busyProgress: null,
  busyPhase: "",
  pointSize: 4,
  cloudMode: "auto",
  density: true,
  cloudCount: 0,
  cloudInfo: null,
  categories: [],
  selectedCats: [],
  filtering: false,
  filterProgress: 0,
  queryVisible: false,
  queryWhere: "none",
  queryBusy: false,
  queryResult: null,
  queryError: "",
  hoverPoint: null,
  selectedCloud: null,
  stats: null,
  fps: 0,
  dpr: 1,
  pointerInside: false,
  mouseWorld: { x: null, y: null },
  hoverShapeInfo: null,
  flipH: false,
  flipV: false,
  rotationDeg: 0,
})

function t(key, params) {
  return translate(uiState.lang, key, params)
}
const localizedTools = computed(() => toolDefs.map((tool) => ({ ...tool, label: t(tool.labelKey) })))
const shapeTypeLabels = computed(() => Object.fromEntries(toolDefs.map((tool) => [tool.key, t(tool.labelKey)])))
const cloudLoaded = computed(() => state.cloudCount > 0)
const queryWhereOptions = computed(() => ({
  none: t("query.whereNone"),
  red: "R ≥ 200",
  bright: "max(R,G,B) ≥ 220",
  left: t("query.whereLeft"),
}))

function formatZoom(zoom) {
  if (!Number.isFinite(zoom)) return "—"
  const n = zoom >= 10 ? Math.round(zoom) : Math.round(zoom * 10) / 10
  return `${n}X`
}

function currentZoom() {
  try {
    const vp = state.viewer?.viewport
    const z = vp?.getZoom?.(true)
    const home = vp?.getHomeZoom?.()
    if (Number.isFinite(z) && Number.isFinite(home) && home > 0) return z / home
  } catch {
    /* ignore */
  }
  return NaN
}

function hoverShapeLabel(info) {
  if (!info) return "—"
  const type = shapeTypeLabels.value[info.type] || info.type || t("tool.fallback")
  const id = info.id != null ? ` #${info.id}` : ""
  const tag = info.tag ? ` · ${info.tag}` : ""
  return `${type}${id}${tag}`
}

const statusItems = computed(() => {
  const s = state.stats
  const point = s?.point
  const shape = s?.shape
  const items = [
    { key: t("status.fps"), val: `${fps.value} fps`, live: fps.value >= 55 },
    {
      key: t("status.pointCloud"),
      val: point?.kind === "lod" ? `LOD cell=${point.cell}` : point?.kind === "exact" ? "exact" : t("status.notLoaded"),
    },
    { key: t("status.instances"), val: (point?.instances ?? 0).toLocaleString() },
    { key: "draw calls", val: `${point?.drawCalls ?? "—"} / ${shape?.drawCalls ?? "—"}` },
    {
      key: t("status.dpr"),
      val: `${s?.shapeDpr ?? "—"} / ${s?.dpr ?? state.dpr}${s?.shapeDprMode === "interaction" ? t("status.adaptive") : ""}`,
    },
    { key: "render CPU", val: s?.lastRender ? `${s.lastRender.cpuMs.toFixed(2)} ms` : "—" },
    {
      key: t("status.primitives"),
      val: `${shape?.primitiveInstances ?? "—"} / ${shape?.pathInstances ?? shape?.pathSegments ?? "—"}`,
    },
    { key: t("status.zoom"), val: formatZoom(currentZoom()) },
    { key: t("status.annotations"), val: (s?.shapeCount ?? 0).toLocaleString() },
    {
      key: t("status.points"),
      val: `${(s?.pointCloudCount ?? 0).toLocaleString()} / ${state.cloudCount.toLocaleString()}`,
    },
  ]
  if (shape?.primitiveInstancesTotal != null) {
    items.push({
      key: t("status.drawn"),
      val: `${shape.primitiveInstances?.toLocaleString?.() ?? "—"} / ${shape.primitiveInstancesTotal?.toLocaleString?.() ?? "—"}`,
    })
  }
  items.push({
    key: t("status.pointer"),
    val:
      state.pointerInside && Number.isFinite(state.mouseWorld.x)
        ? `${Math.round(state.mouseWorld.x)}, ${Math.round(state.mouseWorld.y)} px`
        : "—",
  })
  const hoveredPoint = state.hoverPoint
  items.push({
    key: t("status.hit"),
    val: state.hoverShapeInfo
      ? hoverShapeLabel(state.hoverShapeInfo)
      : hoveredPoint
        ? t("status.cloudPoint", {
            index: hoveredPoint.index,
            color: hoveredPoint.color || "",
            x: Number(hoveredPoint.x).toFixed(1),
            y: Number(hoveredPoint.y).toFixed(1),
          })
        : "—",
  })
  return items
})

let rafId = 0
let fpsFrames = 0
let fpsStart = 0

function syncPointerInfo() {
  const d = state.doodle
  if (!d) return
  const inside = state.pointerInside
  let nx = null
  let ny = null
  if (inside && d.mouse && d.camera) {
    const w = cssToWorld(d.camera, d.mouse.x, d.mouse.y)
    if (Number.isFinite(w.x) && Number.isFinite(w.y)) {
      nx = w.x
      ny = w.y
    }
  }
  if (state.mouseWorld.x !== nx || state.mouseWorld.y !== ny) state.mouseWorld = { x: nx, y: ny }

  const hs = inside ? d.hoverShape : null
  const next = hs ? { id: hs.id ?? null, type: hs.type || "", tag: hs.tag == null ? "" : String(hs.tag) } : null
  const prev = state.hoverShapeInfo
  if (!next) {
    if (prev) state.hoverShapeInfo = null
  } else if (!prev || prev.id !== next.id || prev.type !== next.type || prev.tag !== next.tag) {
    state.hoverShapeInfo = next
  }
}

function tickFps(t) {
  if (!fpsStart) fpsStart = t
  fpsFrames++
  if (t - fpsStart >= 500) {
    fps.value = Math.round((fpsFrames * 1000) / (t - fpsStart))
    fpsFrames = 0
    fpsStart = t
  }
  syncPointerInfo()
  rafId = requestAnimationFrame(tickFps)
}

let lastStatsAt = 0
let statTimer = 0

function initOsd() {
  const el = osdRef.value
  if (!el) return
  const conf = {
    ..._.cloneDeep(defaultOsdConf),
    element: el,
    tileSources: `${import.meta.env.BASE_URL}demo.dzi`,
    animationTime: 0.25,
    maxZoomPixelRatio: 8,
    minZoomImageRatio: 0.35,
    visibilityRatio: 0.5,
    showNavigator: false,
    showNavigationControl: false,
    zoomPerClick: 1.0,
  }
  const viewer = new osd.Viewer(conf)
  state.viewer = markRaw(viewer)
  viewer.addHandler("open", () => {
    initDoodle()
  })
}

async function initDoodle() {
  if (state.doodle) return
  let d = null
  await new Promise((resolve) => {
    d = createDoodle({
      viewer: state.viewer,
      onAdd: (shape) => d.addShape(shape),
      onRemove: (shape) => d.removeShape(shape),
      onUpdate: (shape) => d.updateShape(shape),
      onSelect: (shape) => {
        state.mode = state.doodle.mode
      },
      onCancelSelect: () => {},
      onPointHover: (p) => {
        state.hoverPoint = p
      },
      onPointClick: (p) => {
        state.selectedCloud = p
        if (p) message.info(t("msg.readonlyPoint", { index: p.index, x: p.x.toFixed(1), y: p.y.toFixed(1) }))
      },
      onRender: (stats) => {
        if (!state.doodle) return
        const now = performance.now()
        if (now - lastStatsAt < 120) {
          if (!statTimer) {
            statTimer = window.setTimeout(() => {
              statTimer = 0
              state.stats = state.doodle?.getStats() || null
            }, 140)
          }
          return
        }
        lastStatsAt = now
        state.stats = state.doodle?.getStats() || null
        state.dpr = state.stats.dpr || 1
      },
      onLoad: () => resolve(),
    })
    state.doodle = markRaw(d)
  })
  state.mode = d.mode
  state.dpr = d.dpr || 1
  state.ready = true
  d.setBrushColor?.(state.brushColor)
  resetIds()
  d.addShapes(showcaseShapes(state.viewer.source.width, state.viewer.source.height))
}

function setMode(mode) {
  if (!state.doodle) return
  state.mode = mode
  state.doodle.setMode(mode)
}
function setBrushColor(c) {
  if (!c) return
  state.brushColor = c
  state.doodle?.setBrushColor(c)
}
function pickQuickColor(c) {
  setBrushColor(c)
  quickColorOpen.value = false
}
function onColorOutside(e) {
  const t = e.target
  if (quickColorOpen.value && quickColorRef.value && !quickColorRef.value.contains(t)) quickColorOpen.value = false
  if (customColorOpen.value) {
    const insidePicker = t instanceof Element && !!t.closest(".d2-color-picker-wrap, .n-color-picker-panel")
    if (!insidePicker) customColorOpen.value = false
  }
  if (rotateOpen.value && rotateRef.value && !rotateRef.value.contains(t)) rotateOpen.value = false
  if (langOpen.value && langRef.value && !langRef.value.contains(t)) langOpen.value = false
}
function onColorKeydown(e) {
  if (e.key === "Escape") {
    quickColorOpen.value = false
    customColorOpen.value = false
    rotateOpen.value = false
    langOpen.value = false
  }
}
function setReadonly(v) {
  state.readonly = v
  state.doodle?.setReadOnly(v)
}
function clearShapes() {
  state.doodle?.clearShapes()
}
function clearCloud() {
  state.doodle?.clearPointCloud()
  resetCloudUi()
}

let filterTimer = 0
let filterSeq = 0
function resetCloudUi() {
  if (filterTimer) clearTimeout(filterTimer)
  filterTimer = 0
  filterSeq++
  state.cloudCount = 0
  state.cloudInfo = null
  state.categories = []
  state.selectedCats = []
  state.filtering = false
  state.filterProgress = 0
  state.queryResult = null
  state.queryError = ""
  state.queryBusy = false
  state.hoverPoint = null
  state.selectedCloud = null
}

async function withBusy(label, fn) {
  if (state.busy) return
  state.busy = label
  state.busyProgress = null
  state.busyPhase = ""
  await nextTick()
  await new Promise((r) => setTimeout(r, 30))
  try {
    await fn()
  } catch (err) {
    console.error(err)
    message.error(String(err?.message || err))
  } finally {
    state.busy = ""
    state.busyProgress = null
    state.busyPhase = ""
  }
}

function addShowcase() {
  const d = state.doodle
  if (!d) return
  d.addShapes(showcaseShapes(state.viewer.source.width, state.viewer.source.height))
  state.stats = d.getStats()
}
function addEditablePoints(n) {
  return withBusy(t("busy.genPoints", { n: n.toLocaleString() }), () => {
    const s = state.viewer.source
    const shapes = randomEditablePoints(n, s.width, s.height)
    state.doodle.addShapes(shapes)
    state.stats = state.doodle.getStats()
  })
}
function addRects(n) {
  return withBusy(t("busy.genRects", { n: n.toLocaleString() }), () => {
    const s = state.viewer.source
    state.doodle.addShapes(randomRects(n, s.width, s.height, 2001 + n))
    state.stats = state.doodle.getStats()
  })
}
function addMixed(n) {
  return withBusy(t("busy.genMixed", { n: n.toLocaleString() }), () => {
    const s = state.viewer.source
    state.doodle.addShapes(randomMixed(n, s.width, s.height))
    state.stats = state.doodle.getStats()
  })
}

const phaseKeyMap = {
  prepare: "phase.prepare",
  read: "phase.read",
  parse: "phase.parse",
  positions: "phase.positions",
  colors: "phase.colors",
  palette: "phase.palette",
  "tile-sort": "phase.tileSort",
  tileSort: "phase.tileSort",
  "tile-sort-ms": "phase.tileSort",
  hit: "phase.hit",
  lod: "phase.lod",
  "lod-done": "phase.lodDone",
  build: "phase.build",
  upload: "phase.upload",
  finalize: "phase.finalize",
  done: "phase.done",
  "filter-prepare": "phase.filterPrepare",
  "filter-build": "phase.filterBuild",
  filterSelect: "phase.filterSelect",
  filterSort: "phase.filterSort",
  filterHit: "phase.filterHit",
  filterLod: "phase.filterLod",
  filterDone: "phase.filterDone",
  "chunk-upload": "phase.chunkUpload",
}
function phaseText(phase) {
  const key = phaseKeyMap[phase]
  if (key) return t(key)
  return phase || t("phase.processing")
}

function loadCloud(n) {
  return withBusy(t("busy.genCloud", { n: n.toLocaleString() }), async () => {
    const s = state.viewer.source
    state.busyProgress = 0
    state.busyPhase = t("busy.genInput")
    await nextTick()
    await new Promise((r) => requestAnimationFrame(r))
    const t0 = performance.now()
    const data = generatePointCloud(n, s.width, s.height, 0xd00d2026)
    const genMs = performance.now() - t0
    state.busyProgress = 0
    state.busyPhase = t("busy.prepWorker")
    await nextTick()
    const info = await state.doodle.setPointCloudAsync(data, {
      width: s.width,
      height: s.height,
      onProgress: (ev) => {
        if (!ev) return
        if (Number.isFinite(ev.fraction)) state.busyProgress = Math.max(0, Math.min(1, ev.fraction))
        state.busyPhase = phaseText(ev.phase)
      },
    })
    if (!info) return
    state.categories = state.doodle.getPointCloudCategories()
    state.selectedCats = state.categories.map((c) => c.index)
    state.cloudCount = n
    state.cloudInfo = { ...info, genMs }
    state.stats = state.doodle.getStats()
    state.queryResult = null
    message.success(t("msg.cloudLoaded", { n: n.toLocaleString(), ms: Math.round(info.buildMs + (info.uploadMs || 0)) }))
  })
}

function scheduleFilter() {
  if (filterTimer) clearTimeout(filterTimer)
  filterTimer = setTimeout(() => {
    filterTimer = 0
    applyFilter()
  }, 140)
}

function isCatSelected(c) {
  return state.selectedCats.includes(c.index)
}
function toggleCategory(c) {
  if (!cloudLoaded.value || state.filtering) return
  const i = state.selectedCats.indexOf(c.index)
  if (i >= 0) state.selectedCats.splice(i, 1)
  else state.selectedCats.push(c.index)
  state.queryResult = null
  scheduleFilter()
}
function selectAllCategories() {
  if (!cloudLoaded.value) return
  state.selectedCats = state.categories.map((c) => c.index)
  state.queryResult = null
  scheduleFilter()
}

async function applyFilter() {
  const d = state.doodle
  if (!d || !state.cloudCount) return
  const seq = ++filterSeq
  state.filtering = true
  state.filterProgress = 0
  try {
    const all = state.categories.length > 0 && state.selectedCats.length === state.categories.length
    const cats = state.selectedCats.slice()
    const opts = {
      onProgress: (ev) => {
        if (seq !== filterSeq || !ev) return
        if (Number.isFinite(ev.fraction)) state.filterProgress = Math.max(0, Math.min(1, ev.fraction))
      },
    }
    const info = all ? await d.setPointCloudFilter(null, opts) : await d.setPointCloudFilter({ categories: cats }, opts)
    if (seq !== filterSeq) return
    state.stats = d.getStats()
    if (info) {
      state.cloudInfo = {
        ...(state.cloudInfo || {}),
        worker: info.worker ?? state.cloudInfo?.worker,
        filter: info.filter,
        filterBuildMs: info.buildMs,
        filterCount: info.count,
      }
    }
    state.queryResult = null
    state.queryError = ""
  } catch (err) {
    console.error(err)
    if (seq === filterSeq) message.error(String(err?.message || err))
  } finally {
    if (seq === filterSeq) {
      state.filtering = false
      state.filterProgress = 0
    }
  }
}

function runQuery() {
  const d = state.doodle
  if (!d || !state.cloudCount) return
  state.queryBusy = true
  state.queryError = ""
  try {
    const q = { limit: 5, offset: 0 }
    if (state.categories.length) {
      q.categories = state.selectedCats.length === state.categories.length ? undefined : state.selectedCats.slice()
    }
    if (state.queryVisible) q.worldRect = d.getVisibleWorldRect()
    if (state.queryWhere === "red") q.where = (p) => p.rgba[0] >= 200
    else if (state.queryWhere === "bright") q.where = (p) => Math.max(p.rgba[0], p.rgba[1], p.rgba[2]) >= 220
    else if (state.queryWhere === "left") q.where = (p) => p.x < state.viewer.source.width / 2
    const res = d.queryPointCloud(q)
    state.queryResult = res
    if (!res) state.queryError = t("msg.noQueryCloud")
  } catch (err) {
    console.error(err)
    state.queryError = String(err?.message || err)
    state.queryResult = null
  } finally {
    state.queryBusy = false
  }
}

function setCloudMode(mode) {
  state.cloudMode = mode
  state.doodle?.setPointCloudMode(mode)
  state.stats = state.doodle?.getStats() || null
}
function setPointSize(v) {
  state.pointSize = v
  state.doodle?.setPointCloudPointSize(v)
}
function setDensity(v) {
  state.density = v
  state.doodle?.setPointCloudDensity(v)
}

function normalizeDeg(deg) {
  let d = ((deg % 360) + 360) % 360
  if (d > 180) d -= 360
  return d
}

function syncViewTransform() {
  const vp = state.viewer?.viewport
  if (!vp) return
  // OSD only has a horizontal flip; vertical mirror = horizontal flip + 180°.
  const flip = state.flipH !== state.flipV
  const rotation = state.rotationDeg + (state.flipV ? 180 : 0)
  if (vp.getFlip() !== flip) vp.setFlip(flip)
  vp.setRotation(rotation, true)
}
function toggleFlipH() {
  state.flipH = !state.flipH
  syncViewTransform()
}
function toggleFlipV() {
  state.flipV = !state.flipV
  syncViewTransform()
}
function setRotationDeg(deg) {
  if (!Number.isFinite(deg)) return
  state.rotationDeg = normalizeDeg(deg)
  syncViewTransform()
}
function resetViewTransform() {
  state.flipH = false
  state.flipV = false
  state.rotationDeg = 0
  syncViewTransform()
}

let rotateDragging = false
function updateRotationFromPointer(e) {
  const el = rotateDialRef.value
  if (!el) return
  const r = el.getBoundingClientRect()
  const dx = e.clientX - (r.left + r.width / 2)
  const dy = e.clientY - (r.top + r.height / 2)
  if (Math.hypot(dx, dy) < 4) return
  setRotationDeg((Math.atan2(dx, -dy) * 180) / Math.PI)
}
function onRotatePointerMove(e) {
  if (rotateDragging) updateRotationFromPointer(e)
}
function endRotateDrag() {
  rotateDragging = false
  window.removeEventListener("pointermove", onRotatePointerMove)
  window.removeEventListener("pointerup", endRotateDrag)
  window.removeEventListener("pointercancel", endRotateDrag)
}
function beginRotateDrag(e) {
  if (e.button != null && e.button !== 0) return
  e.preventDefault()
  rotateDragging = true
  updateRotationFromPointer(e)
  window.addEventListener("pointermove", onRotatePointerMove)
  window.addEventListener("pointerup", endRotateDrag)
  window.addEventListener("pointercancel", endRotateDrag)
}
function copyShapes() {
  const json = JSON.stringify(state.doodle.getShapes())
  navigator.clipboard?.writeText(json).then(
    () => message.success(t("msg.copied")),
    () => message.error(t("msg.copyFailed")),
  )
}

function setLang(lang) {
  applyLang(lang)
  langOpen.value = false
}

onMounted(() => {
  document.documentElement.lang = uiState.lang === "zh" ? "zh-CN" : "en"
  initOsd()
  rafId = requestAnimationFrame(tickFps)
  document.addEventListener("pointerdown", onColorOutside, true)
  document.addEventListener("keydown", onColorKeydown)
})

onBeforeUnmount(() => {
  cancelAnimationFrame(rafId)
  endRotateDrag()
  document.removeEventListener("pointerdown", onColorOutside, true)
  document.removeEventListener("keydown", onColorKeydown)
  if (statTimer) clearTimeout(statTimer)
  if (filterTimer) clearTimeout(filterTimer)
  state.doodle?.destroy()
  state.doodle = null
  try {
    state.viewer?.destroy()
  } catch {
    /* ignore */
  }
})
</script>

<template>
  <div class="d2-root" :class="{ 'd2-light': uiState.theme === 'light' }">
    <header class="d2-top">
      <div class="d2-brand">
        <img class="d2-logo" :src="baseUrl + 'doodle-logo.svg'" alt="" aria-hidden="true" />
        <b>Doodle</b>
        <span class="d2-ver">v2.0.0</span>
      </div>
      <div class="d2-top-actions">
        <button
          class="d2-hdr-btn d2-hdr-icon"
          :data-tip="t(uiState.theme === 'light' ? 'theme.toDark' : 'theme.toLight')"
          :aria-label="t(uiState.theme === 'light' ? 'theme.toDark' : 'theme.toLight')"
          @click="toggleTheme"
        >
          <Moon v-if="uiState.theme === 'light'" :size="17" :stroke-width="1.8" />
          <Sun v-else :size="17" :stroke-width="1.8" />
        </button>
        <div ref="langRef" class="d2-lang-wrap">
          <button
            class="d2-hdr-btn d2-lang-btn"
            :class="{ open: langOpen }"
            :aria-expanded="langOpen"
            aria-haspopup="menu"
            :aria-label="t('header.language')"
            :data-tip="t('header.language')"
            @click="langOpen = !langOpen"
          >
            <Globe :size="16" :stroke-width="1.8" />
            <span>{{ uiState.lang === "zh" ? "中文" : "EN" }}</span>
            <ChevronDown :size="13" :stroke-width="2.2" class="d2-chev" />
          </button>
          <div v-if="langOpen" class="d2-lang-menu" role="menu" :aria-label="t('header.language')">
            <button
              class="d2-lang-option"
              :class="{ active: uiState.lang === 'zh' }"
              role="menuitemradio"
              :aria-checked="uiState.lang === 'zh'"
              @click="setLang('zh')"
            >
              <span>{{ t("lang.zh") }}</span>
              <Check v-if="uiState.lang === 'zh'" :size="14" :stroke-width="2.2" />
            </button>
            <button
              class="d2-lang-option"
              :class="{ active: uiState.lang === 'en' }"
              role="menuitemradio"
              :aria-checked="uiState.lang === 'en'"
              @click="setLang('en')"
            >
              <span>{{ t("lang.en") }}</span>
              <Check v-if="uiState.lang === 'en'" :size="14" :stroke-width="2.2" />
            </button>
          </div>
        </div>
        <a
          class="d2-hdr-btn d2-hdr-link"
          :href="GITHUB_URL"
          target="_blank"
          rel="noopener noreferrer"
          :aria-label="t('header.github')"
          :data-tip="t('header.github')"
        >
          <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
            <path
              fill="currentColor"
              d="M12 .5C5.73.5.5 5.73.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.23-1.28-5.23-5.7 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.1 11.1 0 0 1 5.8 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.43-2.69 5.41-5.25 5.69.41.35.78 1.05.78 2.12 0 1.53-.01 2.76-.01 3.14 0 .31.21.68.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.73 18.27.5 12 .5Z"
            />
          </svg>
          <span>GitHub</span>
        </a>
      </div>
    </header>

    <main class="d2-main">
      <aside class="d2-side">
        <section class="d2-block">
          <div class="d2-label">{{ t("section.annotations") }}</div>
          <div class="d2-grid d2-grid-4">
            <button class="d2-btn" :disabled="!!state.busy" @click="addShowcase">{{ t("action.sample") }}</button>
            <button class="d2-btn" :disabled="!!state.busy" @click="addEditablePoints(1000)">{{ t("action.points", { n: "1k" }) }}</button>
            <button class="d2-btn" :disabled="!!state.busy" @click="addEditablePoints(10000)">{{ t("action.points", { n: "10k" }) }}</button>
            <button class="d2-btn" :disabled="!!state.busy" @click="addRects(1000)">{{ t("action.rects", { n: "1k" }) }}</button>
            <button class="d2-btn" :disabled="!!state.busy" @click="addRects(10000)">{{ t("action.rects", { n: "10k" }) }}</button>
            <button class="d2-btn" :disabled="!!state.busy" @click="addMixed(10000)">{{ t("action.mixed", { n: "10k" }) }}</button>
            <button class="d2-btn" :disabled="!!state.busy" @click="addRects(100000)">{{ t("action.rects", { n: "100k" }) }}</button>
            <button class="d2-btn" :disabled="!!state.busy" @click="addMixed(100000)">{{ t("action.mixed", { n: "100k" }) }}</button>
          </div>
          <div class="d2-grid d2-grid-2" style="margin-top: 8px">
            <button class="d2-btn" @click="copyShapes">{{ t("action.copyAnnotations") }}</button>
            <button class="d2-btn" @click="clearShapes">{{ t("action.clear") }}</button>
          </div>
          <div class="d2-toggle-row">
            <div class="d2-toggle-title">{{ t("readonly") }}</div>
            <button
              class="d2-toggle"
              :class="{ on: state.readonly }"
              role="switch"
              :aria-checked="state.readonly"
              :aria-label="t('readonly')"
              @click="setReadonly(!state.readonly)"
            >
              <span class="d2-toggle-knob"></span>
            </button>
          </div>
        </section>

        <section class="d2-block">
          <div class="d2-label">{{ t("section.pointCloud") }}</div>
          <div class="d2-grid d2-grid-4">
            <button class="d2-btn" :disabled="!!state.busy" @click="loadCloud(1000000)">1M</button>
            <button class="d2-btn" :disabled="!!state.busy" @click="loadCloud(100000)">100k</button>
            <button class="d2-btn" :disabled="!!state.busy" @click="loadCloud(10000)">10k</button>
            <button class="d2-btn ghost" :disabled="!!state.busy || !cloudLoaded" @click="clearCloud">{{ t("action.clear") }}</button>
          </div>
          <div v-if="cloudLoaded" class="d2-cloud-opts">
            <div class="d2-seg">
              <button :class="{ active: state.cloudMode === 'auto' }" @click="setCloudMode('auto')">LOD auto</button>
              <button :class="{ active: state.cloudMode === 'exact' }" @click="setCloudMode('exact')">{{ t("cloud.modeExact") }}</button>
            </div>
            <label class="d2-slider">
              <span>{{ t("cloud.pointSize", { n: state.pointSize }) }}</span>
              <n-slider :value="state.pointSize" :min="2" :max="8" :step="1" :tooltip="false" @update:value="setPointSize" />
            </label>
            <div class="d2-switch-line">
              <span>{{ t("cloud.density") }}</span>
              <button
                class="d2-toggle"
                :class="{ on: state.density }"
                role="switch"
                :aria-checked="state.density"
                :aria-label="t('cloud.density')"
                @click="setDensity(!state.density)"
              >
                <span class="d2-toggle-knob"></span>
              </button>
            </div>
          </div>
          <div v-if="state.cloudInfo" class="d2-note">
            {{ t("cloud.firstInteractive", { a: Math.round(state.cloudInfo.buildMs + (state.cloudInfo.uploadMs || 0)), b: Math.round(state.cloudInfo.buildMs) }) }}
          </div>
          <div v-if="state.categories.length" class="d2-filter">
            <div class="d2-filter-head">
              <span class="d2-label" style="margin: 0">{{ t("filter.title") }}</span>
              <button class="d2-link" @click="selectAllCategories">{{ t("filter.all") }}</button>
            </div>
            <div class="d2-cats">
              <button
                v-for="c in state.categories"
                :key="c.index"
                class="d2-cat"
                :class="{ active: isCatSelected(c), other: c.other }"
                :title="t('filter.catTitle', { hex: c.hex, n: c.count.toLocaleString() })"
                @click="toggleCategory(c)"
              >
                <i :style="{ background: c.color }"></i>
                <span>{{ c.other ? t("filter.other") : c.hex }}</span>
                <b>{{ c.count.toLocaleString() }}</b>
              </button>
            </div>
          </div>
          <div v-if="cloudLoaded" class="d2-query">
            <div class="d2-label" style="margin-top: 2px">{{ t("query.title") }}</div>
            <div class="d2-switch-line">
              <span>{{ t("query.visibleOnly") }}</span>
              <button
                class="d2-toggle"
                :class="{ on: state.queryVisible }"
                role="switch"
                :aria-checked="state.queryVisible"
                :aria-label="t('query.visibleOnly')"
                @click="state.queryVisible = !state.queryVisible"
              >
                <span class="d2-toggle-knob"></span>
              </button>
            </div>
            <div class="d2-row d2-gap" style="margin-top: 6px">
              <select v-model="state.queryWhere" class="d2-select">
                <option v-for="(label, key) in queryWhereOptions" :key="key" :value="key">{{ label }}</option>
              </select>
              <button class="d2-btn" :disabled="state.queryBusy || !cloudLoaded" @click="runQuery">
                {{ state.queryBusy ? t("query.running") : t("query.run") }}
              </button>
            </div>
            <div v-if="state.queryError" class="d2-note d2-err">{{ state.queryError }}</div>
            <div v-if="state.queryResult" class="d2-query-result">
              <div>
                {{ t("query.hit") }} <b>{{ (state.queryResult.total ?? 0).toLocaleString() }}</b> {{ t("query.points") }}
                · {{ t("query.returned") }} {{ state.queryResult.count ?? 0 }}
                · {{ t("query.scanned") }} {{ (state.queryResult.scanned ?? state.queryResult.checked ?? 0).toLocaleString() }}
                · {{ Number(state.queryResult.tookMs || 0).toFixed(1) }} ms
              </div>
              <div v-for="p in state.queryResult.points" :key="p.index" class="d2-query-row">
                <i :style="{ background: p.color }"></i>#{{ p.index }} · ({{ Number(p.x).toFixed(0) }}, {{ Number(p.y).toFixed(0) }}) · {{ p.color }}
              </div>
            </div>
          </div>
        </section>
      </aside>

      <section class="d2-stage">
        <div
          ref="osdRef"
          class="d2-osd osd"
          @mouseenter="state.pointerInside = true"
          @mousemove="state.pointerInside = true"
          @mouseleave="state.pointerInside = false"
        ></div>
        <div class="d2-toolbar" role="toolbar" :aria-label="t('toolbar.label')">
          <template v-for="tool in localizedTools" :key="tool.key">
            <span v-if="tool.sep" class="d2-tool-sep" aria-hidden="true"></span>
            <button
              class="d2-tool"
              :class="{ active: state.mode === tool.key }"
              :aria-label="tool.label"
              :aria-pressed="state.mode === tool.key"
              :data-tip="tool.label"
              @click="setMode(tool.key)"
            >
              <component :is="tool.icon" :size="18" :stroke-width="1.9" />
            </button>
          </template>
          <span class="d2-tool-sep" aria-hidden="true"></span>
          <div class="d2-tool-colors" :class="{ 'quick-open': quickColorOpen }" role="group" :aria-label="t('colors.group')">
            <span class="d2-color-picker-wrap" :data-tip="t('colors.custom')">
              <n-color-picker
                class="d2-color-picker"
                :modes="['hex']"
                :show-alpha="false"
                size="small"
                :value="state.brushColor"
                v-model:show="customColorOpen"
                @update:value="setBrushColor"
              />
            </span>
            <div ref="quickColorRef" class="d2-quick-color-wrap">
              <button
                class="d2-quick-color"
                :class="{ open: quickColorOpen }"
                :aria-expanded="quickColorOpen"
                aria-haspopup="listbox"
                :aria-label="t('colors.quick')"
                :data-tip="t('colors.quick')"
                @click="quickColorOpen = !quickColorOpen"
              >
                <Palette :size="18" :stroke-width="1.9" />
              </button>
              <div v-if="quickColorOpen" class="d2-quick-menu" role="listbox" :aria-label="t('colors.quick')">
                <button
                  v-for="c in PALETTE"
                  :key="c"
                  class="d2-quick-option"
                  :class="{ active: state.brushColor.toLowerCase() === c }"
                  :style="{ background: c }"
                  role="option"
                  :aria-selected="state.brushColor.toLowerCase() === c"
                  :aria-label="c"
                  :title="c"
                  @click="pickQuickColor(c)"
                />
              </div>
            </div>
          </div>
          <span class="d2-tool-sep" aria-hidden="true"></span>
          <button
            class="d2-tool"
            :class="{ on: state.flipH }"
            :aria-label="t('view.flipH')"
            :aria-pressed="state.flipH"
            :data-tip="t('view.flipH')"
            @click="toggleFlipH"
          >
            <FlipHorizontal2 :size="18" :stroke-width="1.9" />
          </button>
          <button
            class="d2-tool"
            :class="{ on: state.flipV }"
            :aria-label="t('view.flipV')"
            :aria-pressed="state.flipV"
            :data-tip="t('view.flipV')"
            @click="toggleFlipV"
          >
            <FlipVertical2 :size="18" :stroke-width="1.9" />
          </button>
          <div ref="rotateRef" class="d2-rotate-wrap" :class="{ open: rotateOpen }">
            <button
              class="d2-tool"
              :class="{ on: rotateOpen }"
              :aria-label="t('view.rotate')"
              :aria-expanded="rotateOpen"
              aria-haspopup="dialog"
              :data-tip="t('view.rotate')"
              @click="rotateOpen = !rotateOpen"
            >
              <RotateCw :size="18" :stroke-width="1.9" />
            </button>
            <div v-if="rotateOpen" class="d2-rotate-pop" role="dialog" :aria-label="t('view.rotateAngle')">
              <div
                ref="rotateDialRef"
                class="d2-rotate-dial"
                :title="t('view.dragRotate')"
                @pointerdown="beginRotateDrag"
                @dblclick="resetViewTransform"
              >
                <svg viewBox="0 0 100 100" aria-hidden="true">
                  <defs>
                    <linearGradient id="d2-dial-grad" x1="50" y1="12" x2="50" y2="90" gradientUnits="userSpaceOnUse">
                      <stop stop-color="#58e6ff" />
                      <stop offset="1" stop-color="#ff8aa8" />
                    </linearGradient>
                  </defs>
                  <circle cx="50" cy="50" r="45" class="d2-dial-track" />
                  <g class="d2-dial-ticks">
                    <line
                      v-for="a in dialTickAngles"
                      :key="a"
                      x1="50"
                      y1="6"
                      x2="50"
                      :y2="a % 90 === 0 ? 13 : 10"
                      :transform="`rotate(${a} 50 50)`"
                    />
                  </g>
                  <g class="d2-dial-pointer" :transform="`rotate(${state.rotationDeg} 50 50)`">
                    <line x1="50" y1="50" x2="50" y2="18" />
                    <circle cx="50" cy="15" r="4.8" />
                  </g>
                  <circle cx="50" cy="50" r="3.2" class="d2-dial-hub" />
                </svg>
              </div>
              <div class="d2-rotate-foot">
                <span class="d2-rotate-readout">{{ Math.round(state.rotationDeg) }}°</span>
                <button class="d2-rotate-reset" @click="resetViewTransform">{{ t("view.reset") }}</button>
              </div>
            </div>
          </div>
        </div>
        <div v-if="state.busy" class="d2-busy">
          <div class="d2-busy-card">
            <div class="d2-busy-line">
              <span class="d2-spinner"></span>{{ state.busy }}…
              <b v-if="state.busyProgress != null">{{ Math.round(state.busyProgress * 100) }}%</b>
            </div>
            <div v-if="state.busyProgress != null" class="d2-progress"><i :style="{ width: Math.round(state.busyProgress * 100) + '%' }"></i></div>
            <div v-if="state.busyPhase" class="d2-busy-phase">{{ state.busyPhase }}</div>
          </div>
        </div>
      </section>
    </main>

    <footer class="d2-foot">
      <div class="d2-status" role="status" aria-live="off">
        <template v-for="(item, i) in statusItems" :key="item.key">
          <span v-if="i" class="d2-status-sep" aria-hidden="true"></span>
          <span class="d2-status-item">
            <span class="d2-k">{{ item.key }}</span>
            <span class="d2-v" :class="{ live: item.live }">{{ item.val }}</span>
          </span>
        </template>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.d2-root {
  width: 100vw;
  height: 100vh;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  background: #0c1016;
  color: #dbe3ef;
  color-scheme: dark;
  font-family: Inter, "Segoe UI", "Microsoft YaHei", sans-serif;
}
.d2-top {
  position: relative; z-index: 50;
  height: 52px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 16px;
  border-bottom: 1px solid #202a38;
  background: #0e131b;
}
.d2-brand { display: flex; align-items: center; gap: 8px; }
.d2-logo {
  width: 34px; height: 34px; display: block; flex-shrink: 0;
  filter: drop-shadow(0 2px 8px rgba(72, 141, 255, 0.28));
}
.d2-brand b { font-size: 18px; font-weight: 650; letter-spacing: 0.2px; }
.d2-ver {
  padding: 1px 7px; border-radius: 999px; border: 1px solid #29405a;
  background: #152232; color: #9fc2dd; font-size: 10.5px; font-weight: 600;
  letter-spacing: 0.2px; font-variant-numeric: tabular-nums;
}
.d2-top-actions { display: flex; align-items: center; gap: 6px; }
.d2-hdr-btn {
  position: relative;
  box-sizing: border-box; height: 32px; padding: 0 10px; border-radius: 9px;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  border: 1px solid #26374b; background: #131d2a; color: #b7c8db;
  font: inherit; font-size: 11.5px; cursor: pointer; text-decoration: none; white-space: nowrap;
  transition: background 0.14s, border-color 0.14s, color 0.14s;
}
.d2-hdr-btn:hover { background: #1a2b3d; border-color: #456585; color: #f0f7ff; }
.d2-hdr-btn:focus-visible { outline: 2px solid #6fd5ff; outline-offset: 2px; }
.d2-hdr-icon { width: 32px; padding: 0; }
.d2-hdr-link { font-weight: 600; letter-spacing: 0.1px; }
.d2-hdr-link svg { display: block; }
.d2-lang-wrap { position: relative; display: flex; }
.d2-lang-btn { padding: 0 8px; }
.d2-lang-btn .d2-chev { opacity: 0.75; transition: transform 0.15s; }
.d2-lang-btn.open { background: #1c3246; border-color: #44688b; color: #f1f8ff; }
.d2-lang-btn.open .d2-chev { transform: rotate(180deg); }
.d2-lang-menu {
  position: absolute; top: calc(100% + 8px); right: 0; min-width: 136px; padding: 4px;
  border-radius: 11px; background: rgba(13, 20, 30, 0.98); border: 1px solid #2a3b50;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5); z-index: 40;
  display: flex; flex-direction: column; gap: 2px;
}
.d2-lang-option {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  height: 30px; padding: 0 8px; border: 0; border-radius: 7px; background: transparent;
  color: #b8c9db; font: inherit; font-size: 11.5px; cursor: pointer; text-align: left;
}
.d2-lang-option:hover { background: #1a2a3b; color: #f1f8ff; }
.d2-lang-option.active { background: #1c3a53; color: #e5f4ff; }
.d2-lang-option svg { color: #6fd5ff; flex-shrink: 0; }
.d2-hdr-btn::after {
  content: attr(data-tip);
  position: absolute; left: 50%; top: calc(100% + 9px); transform: translate(-50%, -4px);
  padding: 4px 8px; border-radius: 6px;
  background: #0b121c; border: 1px solid #2a3b50; color: #cfe0f3;
  font-size: 11px; font-weight: 400; line-height: 1.2; letter-spacing: 0; white-space: nowrap;
  opacity: 0; pointer-events: none;
  transition: opacity 0.12s ease, transform 0.12s ease;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
  z-index: 50;
}
.d2-hdr-btn:hover::after,
.d2-hdr-btn:focus-visible::after { opacity: 1; transform: translate(-50%, 0); }
.d2-lang-btn.open::after { opacity: 0; }
.d2-main { flex: 1; min-height: 0; display: flex; position: relative; }
.d2-side {
  position: absolute; left: 12px; bottom: 12px; z-index: 24;
  width: 304px; max-height: calc(100% - 24px);
  box-sizing: border-box; padding: 6px; scrollbar-gutter: stable;
  display: flex; flex-direction: column; gap: 10px;
  overflow-y: auto; overflow-x: hidden;
  scrollbar-width: thin; scrollbar-color: #2c3e53 transparent;
}
.d2-side::-webkit-scrollbar { width: 8px; }
.d2-side::-webkit-scrollbar-thumb { background: #2c3e53; border-radius: 999px; border: 2px solid transparent; background-clip: padding-box; }
.d2-side::-webkit-scrollbar-track { background: transparent; }
.d2-block {
  padding: 12px;
  border: 1px solid rgba(76, 101, 133, 0.48); border-radius: 12px;
  background: rgba(12, 18, 27, 0.9);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
}
.d2-label { font-size: 11px; color: #8594a8; letter-spacing: 0.4px; margin-bottom: 6px; }
.d2-block > .d2-label {
  display: flex; align-items: center; gap: 6px;
  font-size: 11.5px; font-weight: 650; color: #a8bdd3; letter-spacing: 0.6px;
  margin-bottom: 9px;
}
.d2-block > .d2-label::before {
  content: ""; width: 3px; height: 11px; border-radius: 2px; flex-shrink: 0;
  background: linear-gradient(180deg, #58e6ff, #8a9bff 58%, #ff8aa8);
}
.d2-row { display: flex; align-items: center; }
.d2-gap { gap: 5px; }
.d2-wrap { flex-wrap: wrap; }
.d2-between { justify-content: space-between; margin-top: 6px; align-items: center; gap: 4px; }
.d2-grid { display: grid; gap: 6px; }
.d2-grid-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.d2-grid-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.d2-grid-4 .d2-btn { padding: 0 3px; }
.d2-btn {
  box-sizing: border-box; height: 28px; padding: 0 9px; border-radius: 7px;
  cursor: pointer; font-size: 11.5px; font-family: inherit; white-space: nowrap;
  border: 1px solid #26374b; background: #131d2a; color: #c4d2e2;
  transition: background 0.14s, border-color 0.14s, color 0.14s;
}
.d2-btn:hover:not(:disabled) { background: #19283a; border-color: #426486; color: #f2f8ff; }
.d2-btn:disabled { opacity: 0.4; cursor: default; }
.d2-btn.primary { background: linear-gradient(180deg, #2d7eaf, #215d86); border-color: #4a9bca; color: #f2fbff; font-weight: 600; }
.d2-btn.primary:hover:not(:disabled) { background: linear-gradient(180deg, #358dbd, #246a97); border-color: #6ab4dd; }
.d2-btn.ghost { background: transparent; }
.d2-btn.full { width: 100%; }
.d2-cloud-opts {
  margin-top: 10px; display: flex; flex-direction: column; gap: 8px;
}
.d2-seg { display: flex; gap: 0; }
.d2-seg button {
  flex: 1; height: 26px; padding: 0 6px; font-size: 11px; font-family: inherit; cursor: pointer;
  border: 1px solid #26374b; background: #131d2a; color: #93a6ba;
}
.d2-seg button + button { border-left: 0; }
.d2-seg button:first-child { border-radius: 7px 0 0 7px; }
.d2-seg button:last-child { border-radius: 0 7px 7px 0; }
.d2-seg button.active { background: #1b3d56; color: #e3f4ff; border-color: #3d85b7; }
.d2-slider { display: flex; align-items: center; gap: 8px; font-size: 11px; color: #9bacc0; }
.d2-slider > span { width: 56px; flex-shrink: 0; }
.d2-slider :deep(.n-slider) { flex: 1; }
.d2-note { margin-top: 7px; font-size: 10.5px; line-height: 1.55; color: #71849a; }
.d2-toggle-row {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  margin-top: 10px; padding: 8px 10px; border-radius: 9px;
  border: 1px solid #1d2b3c; background: #0c141e;
}
.d2-toggle-title { font-size: 12px; font-weight: 600; color: #d3e0ef; }
.d2-toggle {
  position: relative; width: 38px; height: 22px; padding: 0; border-radius: 999px;
  flex-shrink: 0; cursor: pointer; appearance: none;
  border: 1px solid #2b3d52; background: #1b2736;
  transition: background 0.18s, border-color 0.18s;
}
.d2-toggle-knob {
  position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%;
  background: #7e90a5; transition: transform 0.18s, background 0.18s;
}
.d2-toggle.on { background: linear-gradient(135deg, #2a8fc0, #4c6ad6 60%, #b14bb5); border-color: #6fa9df; }
.d2-toggle.on .d2-toggle-knob { transform: translateX(16px); background: #fff; }
.d2-toggle:focus-visible { outline: 2px solid #6fd5ff; outline-offset: 2px; }
.d2-switch-line {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  font-size: 11px; color: #a8b9cc;
}
.d2-filter { margin-top: 9px; padding-top: 8px; border-top: 1px solid #1a2736; }
.d2-filter-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
.d2-link { border: 0; background: transparent; color: #7dc7f5; cursor: pointer; font-size: 11px; padding: 0; }
.d2-link:hover { text-decoration: underline; }
.d2-cats { display: flex; flex-wrap: wrap; gap: 5px; }
.d2-cat {
  display: inline-flex; align-items: center; gap: 4px; padding: 4px 6px; border-radius: 6px;
  border: 1px solid #223247; background: #101a26; color: #8094a9; font-size: 10px; cursor: pointer;
  font-variant-numeric: tabular-nums;
}
.d2-cat:hover { border-color: #3c5d7b; }
.d2-cat.active { background: #172b3c; border-color: #3a79a4; color: #d6e9f7; }
.d2-cat.other { border-style: dashed; }
.d2-cat i { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; opacity: 0.45; }
.d2-cat.active i { opacity: 1; }
.d2-cat b { font-weight: 500; color: #a8b9cb; }
.d2-query { margin-top: 9px; padding-top: 8px; border-top: 1px solid #1a2736; }
.d2-select {
  box-sizing: border-box; height: 28px; padding: 0 5px; font-size: 11px; font-family: inherit;
  background: #131d2a; color: #b8c6d7; border: 1px solid #26374b; border-radius: 7px;
  max-width: 150px; flex: 1; min-width: 90px;
}
.d2-err { color: #ffb0b8; }
.d2-query-result {
  margin-top: 7px; padding: 6px 8px; border-radius: 8px; font-size: 10.5px; line-height: 1.55;
  background: #101b26; border: 1px solid #20364a; color: #9fc2dd; font-variant-numeric: tabular-nums;
}
.d2-query-result b { color: #e5f2fd; }
.d2-query-row { display: flex; align-items: center; gap: 4px; color: #8ca6bd; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.d2-query-row i { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
.d2-stage { flex: 1; min-width: 0; position: relative; background: #0a0e14; }
.d2-osd { width: 100%; height: 100%; background: #0a0e14; }
.d2-toolbar {
  position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%);
  display: flex; align-items: center; gap: 3px; padding: 5px;
  max-width: calc(100% - 24px);
  border-radius: 14px;
  background: rgba(11, 17, 26, 0.9);
  border: 1px solid rgba(76, 101, 133, 0.55);
  box-shadow: 0 12px 34px rgba(0, 0, 0, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.05);
  backdrop-filter: blur(14px);
  z-index: 20;
}
.d2-tool {
  position: relative; width: 36px; height: 36px; padding: 0; border-radius: 10px;
  display: grid; place-items: center; cursor: pointer; flex-shrink: 0;
  appearance: none; border: 1px solid transparent; background: transparent; color: #a7b6c9;
  transition: background 0.15s, color 0.15s, border-color 0.15s, box-shadow 0.15s;
}
.d2-tool:hover { background: #1a2533; color: #eaf3ff; }
.d2-tool.active {
  background: linear-gradient(135deg, #58e6ff, #8a9bff 58%, #ff8aa8);
  color: #071019; border-color: rgba(255, 255, 255, 0.28);
  box-shadow: 0 4px 16px rgba(88, 200, 255, 0.3);
}
.d2-tool.on { background: #1c3a53; color: #d9f1ff; border-color: #3d85b7; box-shadow: none; }
.d2-tool:focus-visible { outline: 2px solid #6fd5ff; outline-offset: 2px; }
.d2-tool::after,
.d2-quick-color::after,
.d2-color-picker-wrap::after {
  content: attr(data-tip);
  position: absolute; left: 50%; bottom: calc(100% + 11px); transform: translate(-50%, 4px);
  padding: 4px 8px; border-radius: 6px;
  background: #0b121c; border: 1px solid #2a3b50; color: #cfe0f3;
  font-size: 11px; line-height: 1.2; white-space: nowrap;
  opacity: 0; pointer-events: none;
  transition: opacity 0.12s ease, transform 0.12s ease;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
}
.d2-tool:hover::after,
.d2-tool:focus-visible::after,
.d2-quick-color:not(.open):hover::after,
.d2-quick-color:not(.open):focus-visible::after,
.d2-color-picker-wrap:hover::after { opacity: 1; transform: translate(-50%, 0); }
.d2-tool-sep {
  width: 1px; height: 22px; flex-shrink: 0; margin: 0 3px;
  background: #283548;
}
.d2-tool-colors { display: flex; align-items: center; gap: 5px; padding: 0 0 0 3px; }
.d2-quick-color-wrap { position: relative; display: flex; }
.d2-quick-color {
  display: inline-grid; place-items: center;
  width: 36px; height: 36px; padding: 0; border-radius: 10px; cursor: pointer;
  appearance: none; border: none; background: transparent; color: #a7b6c9;
  transition: background 0.15s, color 0.15s;
}
.d2-quick-color:hover, .d2-quick-color.open { background: #1a2533; color: #eaf3ff; }
.d2-quick-color:focus-visible { outline: 2px solid #6fd5ff; outline-offset: 2px; }
.d2-quick-menu {
  position: absolute; left: 50%; bottom: calc(100% + 12px); transform: translateX(-50%);
  display: grid; grid-template-columns: repeat(4, 20px); gap: 7px; padding: 10px;
  border-radius: 12px; background: rgba(11, 17, 26, 0.97);
  border: 1px solid #2a3b50; box-shadow: 0 10px 30px rgba(0, 0, 0, 0.55);
  z-index: 30;
}
.d2-quick-option {
  width: 20px; height: 20px; padding: 0; border-radius: 50%; cursor: pointer;
  border: 2px solid transparent; appearance: none;
  transition: transform 0.12s, border-color 0.12s, box-shadow 0.12s;
}
.d2-quick-option:hover { transform: scale(1.15); }
.d2-quick-option.active { border-color: #fff; box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.16); }
.d2-color-picker-wrap { position: relative; display: inline-flex; }
.d2-tool-colors.quick-open .d2-color-picker-wrap::after { opacity: 0; }
.d2-color-picker { width: 18px; height: 18px; flex-shrink: 0; }
.d2-color-picker :deep(.n-color-picker-trigger) {
  border-radius: 50%; border: none; background: transparent;
  transition: transform 0.12s, filter 0.12s;
}
.d2-color-picker:hover :deep(.n-color-picker-trigger) { transform: scale(1.1); filter: brightness(1.1); }
.d2-color-picker :deep(.n-color-picker-trigger__value) { display: none; }
.d2-color-picker :deep(.n-color-picker-trigger__fill) { left: 0; right: 0; top: 0; bottom: 0; border-radius: 50%; overflow: hidden; }
.d2-color-picker :deep(.n-color-picker-checkboard) { display: none; }
.d2-color-picker :deep(.n-color-picker-trigger__fill > div:not(.n-color-picker-trigger__value)) { border-radius: 50%; }
.d2-rotate-wrap { position: relative; display: flex; }
.d2-rotate-wrap.open .d2-tool::after { opacity: 0; }
.d2-rotate-pop {
  position: absolute; left: 50%; bottom: calc(100% + 12px); transform: translateX(-50%);
  width: 156px; padding: 10px 12px 10px;
  border-radius: 14px; background: rgba(11, 17, 26, 0.97);
  border: 1px solid #2a3b50; box-shadow: 0 12px 34px rgba(0, 0, 0, 0.55);
  z-index: 30;
}
.d2-rotate-dial {
  width: 124px; height: 124px; margin: 0 auto;
  cursor: grab; touch-action: none; user-select: none;
}
.d2-rotate-dial:active { cursor: grabbing; }
.d2-rotate-dial svg { display: block; width: 100%; height: 100%; }
.d2-dial-track { fill: rgba(18, 28, 44, 0.9); stroke: #2c3f55; stroke-width: 1.2; }
.d2-dial-ticks line { stroke: #4e647c; stroke-width: 1.6; stroke-linecap: round; }
.d2-dial-pointer line { stroke: url(#d2-dial-grad); stroke-width: 2.4; stroke-linecap: round; }
.d2-dial-pointer circle { fill: url(#d2-dial-grad); stroke: #0b111a; stroke-width: 1.2; }
.d2-dial-hub { fill: #dbe3ef; }
.d2-rotate-foot { display: flex; align-items: center; justify-content: space-between; margin-top: 4px; padding: 0 2px; }
.d2-rotate-readout { font-size: 13px; font-weight: 600; color: #cfe0f3; font-variant-numeric: tabular-nums; }
.d2-rotate-reset {
  padding: 3px 11px; border-radius: 7px; font-size: 11px; cursor: pointer;
  border: 1px solid #2a4058; background: #152232; color: #cfe0f3;
}
.d2-rotate-reset:hover { border-color: #45617e; color: #fff; }
.d2-busy {
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; gap: 8px;
  background: rgba(6, 10, 15, 0.55); z-index: 30; font-size: 13px; color: #d8e9ff;
}
.d2-busy-card {
  min-width: 300px; padding: 14px 18px; border-radius: 10px; background: #0d1620;
  border: 1px solid #26425a; box-shadow: 0 12px 40px rgba(0, 0, 0, 0.45);
}
.d2-busy-line { display: flex; align-items: center; gap: 8px; font-size: 13px; color: #d8e9ff; }
.d2-busy-line b { margin-left: auto; color: #9ad8ff; font-variant-numeric: tabular-nums; }
.d2-progress { margin-top: 10px; height: 5px; border-radius: 999px; background: #1a2a3b; overflow: hidden; }
.d2-progress i { display: block; height: 100%; border-radius: 999px; background: linear-gradient(90deg, #3d9bd6, #8ad6ff); transition: width 0.12s linear; }
.d2-busy-phase { margin-top: 7px; font-size: 11px; color: #8198b0; }
.d2-spinner { width: 14px; height: 14px; border: 2px solid #3d607d; border-top-color: #8fd2ff; border-radius: 50%; animation: d2spin 0.8s linear infinite; }
@keyframes d2spin { to { transform: rotate(360deg); } }
.d2-foot {
  min-height: 30px; flex-shrink: 0; display: flex; align-items: center;
  padding: 4px 12px; border-top: 1px solid #1b2431; background: #0e131b;
  color: #677689; font-size: 10.5px;
}
.d2-status { display: flex; flex-wrap: wrap; align-items: center; row-gap: 2px; width: 100%; }
.d2-status-item { display: inline-flex; align-items: baseline; gap: 5px; white-space: nowrap; line-height: 1.4; }
.d2-k { color: #748599; }
.d2-v { color: #dfe9f5; font-weight: 550; font-variant-numeric: tabular-nums; }
.d2-v.live { color: #8be3b7; }
.d2-status-sep {
  width: 1px; height: 12px; flex-shrink: 0; margin: 0 8px;
  background: #2a394c; align-self: center;
}

/* Light theme */
.d2-root.d2-light {
  background: #eef2f7;
  color: #1b2a3a;
  color-scheme: light;
}
.d2-root.d2-light .d2-top { background: #ffffff; border-bottom-color: #e1e8f0; }
.d2-root.d2-light .d2-ver { background: #eef4fb; border-color: #cfdbe8; color: #54708c; }
.d2-root.d2-light .d2-hdr-btn { background: #ffffff; border-color: #ced9e5; color: #34485c; }
.d2-root.d2-light .d2-hdr-btn:hover { background: #f0f5fb; border-color: #9db7cf; color: #122335; }
.d2-root.d2-light .d2-hdr-btn:focus-visible { outline-color: #2484b8; }
.d2-root.d2-light .d2-hdr-btn::after {
  background: #ffffff; border-color: #c7d4e1; color: #2c4055;
  box-shadow: 0 6px 18px rgba(20, 42, 68, 0.16);
}
.d2-root.d2-light .d2-lang-btn.open { background: #e8f3fb; border-color: #7fb3d3; color: #0d4d72; }
.d2-root.d2-light .d2-lang-menu { background: #ffffff; border-color: #c9d6e3; box-shadow: 0 12px 30px rgba(20, 42, 68, 0.18); }
.d2-root.d2-light .d2-lang-option { color: #32465a; }
.d2-root.d2-light .d2-lang-option:hover { background: #f0f5fb; color: #122335; }
.d2-root.d2-light .d2-lang-option.active { background: #e5f2fc; color: #0d4d72; }
.d2-root.d2-light .d2-lang-option svg { color: #1a7fb2; }

.d2-root.d2-light .d2-side { scrollbar-color: #b9c8d8 transparent; }
.d2-root.d2-light .d2-side::-webkit-scrollbar-thumb { background: #b9c8d8; border-color: transparent; }
.d2-root.d2-light .d2-block {
  border-color: rgba(163, 183, 203, 0.7);
  background: rgba(255, 255, 255, 0.92);
}
.d2-root.d2-light .d2-label { color: #6c7e91; }
.d2-root.d2-light .d2-block > .d2-label { color: #35495e; }
.d2-root.d2-light .d2-btn { border-color: #ced9e5; background: #ffffff; color: #314458; }
.d2-root.d2-light .d2-btn:hover:not(:disabled) { background: #f0f5fb; border-color: #9cb6cf; color: #132435; }
.d2-root.d2-light .d2-btn.ghost { background: transparent; }
.d2-root.d2-light .d2-seg button { border-color: #ced9e5; background: #ffffff; color: #5b6e82; }
.d2-root.d2-light .d2-seg button.active { background: #e4f2fc; color: #0f587f; border-color: #7fb7d8; }
.d2-root.d2-light .d2-slider { color: #586b7f; }
.d2-root.d2-light .d2-note { color: #78899b; }
.d2-root.d2-light .d2-toggle-row { border-color: #dce5ee; background: #f7fafd; }
.d2-root.d2-light .d2-toggle-title { color: #243648; }
.d2-root.d2-light .d2-toggle { border-color: #bccada; background: #d6e0ea; }
.d2-root.d2-light .d2-toggle-knob { background: #ffffff; box-shadow: 0 1px 3px rgba(20, 40, 65, 0.22); }
.d2-root.d2-light .d2-toggle.on {
  background: linear-gradient(135deg, #2a8fc0, #4c6ad6 60%, #b14bb5);
  border-color: #72a9dd;
}
.d2-root.d2-light .d2-switch-line { color: #455a70; }
.d2-root.d2-light .d2-filter,
.d2-root.d2-light .d2-query { border-top-color: #e4eaf1; }
.d2-root.d2-light .d2-link { color: #167aa9; }
.d2-root.d2-light .d2-cat { border-color: #d5e0eb; background: #f7fafc; color: #5a6f83; }
.d2-root.d2-light .d2-cat:hover { border-color: #9cb9d2; }
.d2-root.d2-light .d2-cat.active { background: #e7f3fc; border-color: #7cb3d4; color: #184f70; }
.d2-root.d2-light .d2-cat b { color: #3d5368; }
.d2-root.d2-light .d2-select { background: #ffffff; border-color: #ced9e5; color: #2c3f52; }
.d2-root.d2-light .d2-err { color: #c0394a; }
.d2-root.d2-light .d2-query-result { background: #f4f9fd; border-color: #cfe0ed; color: #365b77; }
.d2-root.d2-light .d2-query-result b { color: #0d2c44; }
.d2-root.d2-light .d2-query-row { color: #53738c; }

.d2-root.d2-light .d2-stage,
.d2-root.d2-light .d2-osd { background: #e7edf4; }
.d2-root.d2-light .d2-toolbar {
  background: rgba(255, 255, 255, 0.93);
  border-color: #c9d5e2;
  box-shadow: 0 12px 30px rgba(30, 52, 78, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.9);
}
.d2-root.d2-light .d2-tool { color: #4f6277; }
.d2-root.d2-light .d2-tool:hover { background: #eef4fa; color: #142434; }
.d2-root.d2-light .d2-tool.active {
  background: linear-gradient(135deg, #58e6ff, #8a9bff 58%, #ff8aa8);
  color: #071019;
  border-color: rgba(255, 255, 255, 0.4);
  box-shadow: 0 4px 16px rgba(88, 200, 255, 0.28);
}
.d2-root.d2-light .d2-tool.on { background: #dff0fb; color: #0e5e88; border-color: #7ab2d5; }
.d2-root.d2-light .d2-tool:focus-visible { outline-color: #2484b8; }
.d2-root.d2-light .d2-tool::after,
.d2-root.d2-light .d2-quick-color::after,
.d2-root.d2-light .d2-color-picker-wrap::after {
  background: #ffffff; border-color: #c7d4e1; color: #2c4055;
  box-shadow: 0 6px 18px rgba(20, 42, 68, 0.16);
}
.d2-root.d2-light .d2-tool-sep { background: #d4dee9; }
.d2-root.d2-light .d2-quick-color { color: #4f6277; }
.d2-root.d2-light .d2-quick-color:hover,
.d2-root.d2-light .d2-quick-color.open { background: #eef4fa; color: #142434; }
.d2-root.d2-light .d2-quick-color:focus-visible { outline-color: #2484b8; }
.d2-root.d2-light .d2-quick-menu { background: rgba(255, 255, 255, 0.98); border-color: #c8d5e2; box-shadow: 0 10px 30px rgba(20, 42, 68, 0.18); }
.d2-root.d2-light .d2-quick-option.active { border-color: #233448; box-shadow: 0 0 0 2px rgba(25, 50, 80, 0.14); }
.d2-root.d2-light .d2-rotate-pop { background: rgba(255, 255, 255, 0.98); border-color: #c8d5e2; box-shadow: 0 12px 34px rgba(20, 42, 68, 0.18); }
.d2-root.d2-light .d2-dial-track { fill: #f4f9fd; stroke: #bfd0df; }
.d2-root.d2-light .d2-dial-ticks line { stroke: #8da1b5; }
.d2-root.d2-light .d2-dial-hub { fill: #304458; }
.d2-root.d2-light .d2-dial-pointer circle { stroke: #ffffff; }
.d2-root.d2-light .d2-rotate-readout { color: #24374a; }
.d2-root.d2-light .d2-rotate-reset { border-color: #c9d6e3; background: #f2f7fc; color: #2d4155; }
.d2-root.d2-light .d2-rotate-reset:hover { border-color: #8baac4; color: #0f263b; }
.d2-root.d2-light .d2-busy { background: rgba(235, 241, 247, 0.7); color: #223549; }
.d2-root.d2-light .d2-busy-card { background: #ffffff; border-color: #c9d6e3; box-shadow: 0 14px 40px rgba(20, 42, 68, 0.18); }
.d2-root.d2-light .d2-busy-line { color: #223549; }
.d2-root.d2-light .d2-busy-line b { color: #146c98; }
.d2-root.d2-light .d2-progress { background: #e0e9f1; }
.d2-root.d2-light .d2-progress i { background: linear-gradient(90deg, #2f8ac4, #6cc1ef); }
.d2-root.d2-light .d2-busy-phase { color: #65798d; }
.d2-root.d2-light .d2-spinner { border-color: #b6cbdc; border-top-color: #2780b2; }
.d2-root.d2-light .d2-foot { background: #ffffff; border-top-color: #e1e8f0; color: #637589; }
.d2-root.d2-light .d2-k { color: #728396; }
.d2-root.d2-light .d2-v { color: #1d2e40; }
.d2-root.d2-light .d2-v.live { color: #0f7f58; }
.d2-root.d2-light .d2-status-sep { background: #d3dde7; }
</style>
