<script setup>
import { onMounted, onBeforeUnmount, reactive, ref, markRaw, computed, nextTick } from "vue"
import osd from "openseadragon"
import _ from "lodash"
import { NCheckbox, NColorPicker, NSlider, NSwitch, useMessage } from "naive-ui"
import { createDoodle } from "../doodle2/main.js"
import { defaultOsdConf } from "./tools/default-osd-conf"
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
const modeDesc = {
  move: "移动",
  rect: "矩形",
  polygon: "多边形",
  circle: "圆",
  ellipse: "椭圆",
  path: "路径",
  closed_path: "闭合路径",
  line: "直线",
  arrow_line: "箭头",
  point: "点",
}

const state = reactive({
  viewer: null,
  doodle: null,
  ready: false,
  mode: "move",
  brushColor: "#ff5d6c",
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
  pathStyle: "v1",
  hoverPoint: null,
  selectedCloud: null,
  stats: null,
  fps: 0,
  dpr: 1,
})

const cloudLoaded = computed(() => state.cloudCount > 0)
const shapeCount = computed(() => state.stats?.shapeCount ?? 0)
const pointCount = computed(() => state.stats?.pointCloudCount ?? 0)
const queryWhereOptions = {
  none: "无附加条件",
  red: "R ≥ 200",
  bright: "max(R,G,B) ≥ 220",
  left: "x < 图像宽度 / 2",
}

let rafId = 0
let fpsFrames = 0
let fpsStart = 0
function tickFps(t) {
  if (!fpsStart) fpsStart = t
  fpsFrames++
  if (t - fpsStart >= 500) {
    fps.value = Math.round((fpsFrames * 1000) / (t - fpsStart))
    fpsFrames = 0
    fpsStart = t
  }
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
        if (p) message.info(`只读点 #${p.index} · (${p.x.toFixed(1)}, ${p.y.toFixed(1)})`)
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
function setReadonly(v) {
  state.readonly = v
  state.doodle?.setReadOnly(v)
}
function clearAll() {
  state.doodle?.clearAll()
  resetCloudUi()
  state.stats = state.doodle?.getStats() || null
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
  return withBusy(`生成 ${n.toLocaleString()} 可编辑点`, () => {
    const s = state.viewer.source
    const shapes = randomEditablePoints(n, s.width, s.height)
    state.doodle.addShapes(shapes)
    state.stats = state.doodle.getStats()
  })
}
function addRects(n) {
  return withBusy(`生成 ${n.toLocaleString()} 矩形`, () => {
    const s = state.viewer.source
    state.doodle.addShapes(randomRects(n, s.width, s.height, 2001 + n))
    state.stats = state.doodle.getStats()
  })
}
function addMixed(n) {
  return withBusy(`生成 ${n.toLocaleString()} 混合标注`, () => {
    const s = state.viewer.source
    state.doodle.addShapes(randomMixed(n, s.width, s.height))
    state.stats = state.doodle.getStats()
  })
}

function phaseText(phase) {
  const map = {
    prepare: "准备输入",
    read: "读取位置",
    parse: "解析位置",
    positions: "读取位置",
    colors: "解析颜色",
    palette: "构建调色板",
    "tile-sort": "空间分块排序",
    tileSort: "空间分块排序",
    "tile-sort-ms": "空间分块排序",
    hit: "构建命中索引",
    lod: "聚合 LOD",
    "lod-done": "LOD 收尾",
    build: "构建点云",
    upload: "分块传输输入",
    finalize: "收尾",
    done: "完成",
    "filter-prepare": "准备筛选",
    "filter-build": "筛选构建 LOD",
    filterSelect: "筛选点",
    filterSort: "筛选分块",
    filterHit: "筛选命中索引",
    filterLod: "筛选 LOD 聚合",
    filterDone: "筛选完成",
    "chunk-upload": "分块传输",
  }
  return map[phase] || phase || "处理中"
}

function loadCloud(n) {
  return withBusy(`生成并加载 ${n.toLocaleString()} 点云`, async () => {
    const s = state.viewer.source
    state.busyProgress = 0
    state.busyPhase = "生成输入数据"
    await nextTick()
    await new Promise((r) => requestAnimationFrame(r))
    const t0 = performance.now()
    const data = generatePointCloud(n, s.width, s.height, 0xd00d2026)
    const genMs = performance.now() - t0
    state.busyProgress = 0
    state.busyPhase = "准备 Worker"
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
    const mode = info.worker ? "Worker 异步" : "主线程回退"
    message.success(`${n.toLocaleString()} 点云已加载 · ${mode} · ${Math.round(info.buildMs + (info.uploadMs || 0))} ms`)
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
    if (!res) state.queryError = "当前没有可查询的点云"
  } catch (err) {
    console.error(err)
    state.queryError = String(err?.message || err)
    state.queryResult = null
  } finally {
    state.queryBusy = false
  }
}

function setPathStyle(style) {
  state.pathStyle = style
  if (style === "round") state.doodle?.setStrokeStyle({ join: "round", cap: "round", miterLimit: 10 })
  else state.doodle?.setStrokeStyle({ join: "miter", cap: "butt", miterLimit: 10 })
  state.stats = state.doodle?.getStats() || state.stats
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

function rotate(deg) {
  const vp = state.viewer.viewport
  vp.setRotation(vp.getRotation(true) + deg, true)
}
function mirror() {
  const vp = state.viewer.viewport
  vp.setFlip(!vp.getFlip())
}
function goHome() {
  state.viewer.viewport.goHome(true)
}
function selectFirst() {
  const s = state.doodle?.shapes[0]
  if (s) state.doodle.selectShape(s)
}
function cancelSelect() {
  state.doodle?.cancelSelectShape()
}
function deleteSelected() {
  const d = state.doodle
  if (!d?.tempShape) return
  d.removeShape(d.tempShape)
  state.stats = d.getStats()
}
function copyShapes() {
  const json = JSON.stringify(state.doodle.getShapes())
  navigator.clipboard?.writeText(json).then(
    () => message.success("已复制可编辑 shapes"),
    () => message.error("复制失败"),
  )
}

onMounted(() => {
  initOsd()
  rafId = requestAnimationFrame(tickFps)
})

onBeforeUnmount(() => {
  cancelAnimationFrame(rafId)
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
  <div class="d2-root">
    <header class="d2-top">
      <div class="d2-brand">
        <span class="d2-logo">D2</span>
        <div>
          <b>Doodle 2.0</b>
          <span class="d2-sub">WebGL2 · Worker 流式 LOD · 筛选/查询 · DPR 清晰</span>
        </div>
      </div>
      <div class="d2-top-stats">
        <span class="d2-chip" :class="{ live: fps >= 55 }">rAF {{ fps }} fps</span>
        <span class="d2-chip">DPR {{ state.dpr }}</span>
        <span class="d2-chip">shapes {{ shapeCount.toLocaleString() }}</span>
        <span class="d2-chip">
          cloud {{ pointCount.toLocaleString() }}<template v-if="state.cloudCount && pointCount !== state.cloudCount"> / {{ state.cloudCount.toLocaleString() }}</template>
        </span>
      </div>
    </header>

    <main class="d2-main">
      <aside class="d2-side">
        <section class="d2-block">
          <div class="d2-label">工具</div>
          <div class="d2-modes">
            <button
              v-for="(label, key) in modeDesc"
              :key="key"
              class="d2-mode"
              :class="{ active: state.mode === key }"
              @click="setMode(key)"
            >
              {{ label }}
            </button>
          </div>
          <div class="d2-row">
            <span class="d2-label">画笔</span>
            <div class="d2-swatches">
              <button
                v-for="c in PALETTE"
                :key="c"
                class="d2-swatch"
                :style="{ background: c }"
                :class="{ active: state.brushColor.toLowerCase() === c }"
                @click="setBrushColor(c)"
              />
              <n-color-picker
                :modes="['hex']"
                :show-alpha="false"
                size="small"
                :value="state.brushColor"
                @update:value="setBrushColor"
                style="width: 34px"
              />
            </div>
          </div>
        </section>

        <section class="d2-block">
          <div class="d2-label">百万点只读云</div>
          <div class="d2-row d2-gap">
            <button class="d2-btn primary" :disabled="!!state.busy" @click="loadCloud(1000000)">1M</button>
            <button class="d2-btn" :disabled="!!state.busy" @click="loadCloud(100000)">100k</button>
            <button class="d2-btn" :disabled="!!state.busy" @click="loadCloud(10000)">10k</button>
            <button class="d2-btn ghost" :disabled="!!state.busy || !cloudLoaded" @click="clearCloud">清除</button>
          </div>
          <div class="d2-cloud-opts" :class="{ disabled: !cloudLoaded }">
            <div class="d2-seg">
              <button :class="{ active: state.cloudMode === 'auto' }" @click="setCloudMode('auto')">LOD auto</button>
              <button :class="{ active: state.cloudMode === 'exact' }" @click="setCloudMode('exact')">Exact 全量</button>
            </div>
            <label class="d2-slider">
              <span>点径 {{ state.pointSize }}px</span>
              <n-slider :value="state.pointSize" :min="2" :max="8" :step="1" :tooltip="false" @update:value="setPointSize" />
            </label>
            <n-checkbox :checked="state.density" @update:checked="setDensity" size="small">LOD 密度半径</n-checkbox>
          </div>
          <div v-if="state.cloudInfo" class="d2-note">
            首次可交互 {{ Math.round(state.cloudInfo.buildMs + (state.cloudInfo.uploadMs || 0)) }} ms
            · build {{ Math.round(state.cloudInfo.buildMs) }} ms
            · {{ state.cloudInfo.worker ? 'Worker 异步' : '主线程回退' }}
          </div>
          <div v-if="state.categories.length" class="d2-filter">
            <div class="d2-filter-head">
              <span class="d2-label" style="margin: 0">类别筛选（颜色调色板）</span>
              <button class="d2-link" @click="selectAllCategories">全选</button>
            </div>
            <div class="d2-cats">
              <button
                v-for="c in state.categories"
                :key="c.index"
                class="d2-cat"
                :class="{ active: isCatSelected(c), other: c.other }"
                :title="`${c.hex} · ${c.count.toLocaleString()} 点`"
                @click="toggleCategory(c)"
              >
                <i :style="{ background: c.color }"></i>
                <span>{{ c.other ? "其他" : c.hex }}</span>
                <b>{{ c.count.toLocaleString() }}</b>
              </button>
            </div>
            <div class="d2-note">
              {{ state.filtering ? `筛选构建 ${Math.round(state.filterProgress * 100)}%…` : `显示 ${pointCount.toLocaleString()} / ${state.cloudCount.toLocaleString()}` }}
              · 取消类别 → 子集重新聚合 LOD；筛选用 Worker 异步构建
            </div>
          </div>
          <div class="d2-query" :class="{ disabled: !cloudLoaded }">
            <div class="d2-label" style="margin-top: 2px">属性查询（在 base 点云上）</div>
            <div class="d2-row d2-gap d2-wrap">
              <label class="d2-check"><input v-model="state.queryVisible" type="checkbox" /> 仅当前视野</label>
              <select v-model="state.queryWhere" class="d2-select">
                <option v-for="(label, key) in queryWhereOptions" :key="key" :value="key">{{ label }}</option>
              </select>
              <button class="d2-btn" :disabled="state.queryBusy || !cloudLoaded" @click="runQuery">
                {{ state.queryBusy ? "查询中…" : "查询" }}
              </button>
            </div>
            <div v-if="state.queryError" class="d2-note d2-err">{{ state.queryError }}</div>
            <div v-if="state.queryResult" class="d2-query-result">
              <div>
                命中 <b>{{ (state.queryResult.total ?? 0).toLocaleString() }}</b> 点
                · 返回 {{ state.queryResult.count ?? 0 }}
                · 扫描 {{ (state.queryResult.scanned ?? state.queryResult.checked ?? 0).toLocaleString() }}
                · {{ Number(state.queryResult.tookMs || 0).toFixed(1) }} ms
              </div>
              <div v-for="p in state.queryResult.points" :key="p.index" class="d2-query-row">
                <i :style="{ background: p.color }"></i>#{{ p.index }} · ({{ Number(p.x).toFixed(0) }}, {{ Number(p.y).toFixed(0) }}) · {{ p.color }}
              </div>
            </div>
          </div>
        </section>

        <section class="d2-block">
          <div class="d2-label">可编辑标注（WebGL2 常驻）</div>
          <div class="d2-row d2-gap d2-wrap">
            <button class="d2-btn" :disabled="!!state.busy" @click="addShowcase">示例</button>
            <button class="d2-btn" :disabled="!!state.busy" @click="addEditablePoints(1000)">1k 点</button>
            <button class="d2-btn" :disabled="!!state.busy" @click="addEditablePoints(10000)">10k 点</button>
            <button class="d2-btn" :disabled="!!state.busy" @click="addRects(1000)">1k 矩形</button>
            <button class="d2-btn" :disabled="!!state.busy" @click="addRects(10000)">10k 矩形</button>
            <button class="d2-btn" :disabled="!!state.busy" @click="addMixed(10000)">10k 混合</button>
            <button class="d2-btn" :disabled="!!state.busy" @click="addRects(100000)">100k 矩形</button>
            <button class="d2-btn" :disabled="!!state.busy" @click="addMixed(100000)">100k 混合</button>
          </div>
          <div class="d2-note">
            大量标注请用点云；其余形状与小量点走同一套工具/锚点编辑。DPR2 下 ≥2 万加权图元（100k）交互时自动降 shape 层 DPR 保 60fps，停手约 180ms 后恢复全 DPR2 静帧。
          </div>
        </section>

        <section class="d2-block">
          <div class="d2-label">视图 / 选择</div>
          <div class="d2-row d2-between" style="margin: 0 0 6px">
            <span class="d2-label" style="margin: 0">描边样式</span>
            <div class="d2-seg" style="flex: 1; margin-left: 8px">
              <button :class="{ active: state.pathStyle === 'v1' }" @click="setPathStyle('v1')">miter / butt（v1）</button>
              <button :class="{ active: state.pathStyle === 'round' }" @click="setPathStyle('round')">round / round</button>
            </div>
          </div>
          <div class="d2-row d2-gap d2-wrap">
            <button class="d2-btn" @click="rotate(-5)">↺ 5°</button>
            <button class="d2-btn" @click="rotate(5)">↻ 5°</button>
            <button class="d2-btn" @click="mirror">镜像</button>
            <button class="d2-btn" @click="goHome">回首页</button>
            <button class="d2-btn" @click="selectFirst">选中首个</button>
            <button class="d2-btn" @click="cancelSelect">取消选择</button>
            <button class="d2-btn danger" @click="deleteSelected">删除选中</button>
            <button class="d2-btn" @click="copyShapes">复制 shapes</button>
          </div>
          <div class="d2-row d2-between">
            <label class="d2-switch"><n-switch :value="state.readonly" size="small" @update:value="setReadonly" /> 只读</label>
            <button class="d2-btn ghost" @click="clearShapes">清空可编辑</button>
            <button class="d2-btn ghost" @click="clearAll">清空全部</button>
          </div>
        </section>

        <section class="d2-block d2-stats">
          <div class="d2-label">渲染状态</div>
          <div v-if="state.stats" class="d2-statgrid">
            <span>点云层</span><b>{{ state.stats.point?.kind === 'lod' ? `LOD cell=${state.stats.point.cell}` : state.stats.point?.kind === 'exact' ? 'exact' : '未加载' }}</b>
            <span>提交实例</span><b>{{ (state.stats.point?.instances ?? 0).toLocaleString() }}</b>
            <span>draw calls</span><b>{{ state.stats.point?.drawCalls ?? '—' }} / {{ state.stats.shape?.drawCalls ?? '—' }}</b>
            <span>DPR shape / base</span>
            <b>
              {{ state.stats.shapeDpr ?? '—' }} / {{ state.stats.dpr }}
              <template v-if="state.stats.shapeDprMode === 'interaction'"> · 交互自适应</template>
            </b>
            <span>render CPU</span><b>{{ state.stats.lastRender ? state.stats.lastRender.cpuMs.toFixed(2) + ' ms' : '—' }}</b>
            <span>图元 / 路径边</span><b>{{ state.stats.shape?.primitiveInstances ?? '—' }} / {{ state.stats.shape?.pathInstances ?? state.stats.shape?.pathSegments ?? '—' }}</b>
            <span>缩放</span><b>{{ state.stats.camera ? state.stats.camera.scale.toFixed(3) : '—' }} px/px</b>
            <span>形状数</span><b>{{ state.stats.shapeCount.toLocaleString() }}</b>
            <span>点云数（可见 / 总）</span><b>{{ state.stats.pointCloudCount.toLocaleString() }} / {{ state.cloudCount.toLocaleString() }}</b>
            <template v-if="state.stats.shape?.primitiveInstancesTotal != null">
              <span>图元绘制 / 总</span><b>{{ state.stats.shape?.primitiveInstances?.toLocaleString?.() ?? '—' }} / {{ state.stats.shape?.primitiveInstancesTotal?.toLocaleString?.() ?? '—' }}</b>
            </template>
          </div>
          <div v-else class="d2-note">等待 OSD 打开…</div>
          <div v-if="state.hoverPoint" class="d2-hover">
            读取点 #{{ state.hoverPoint.index }} · {{ state.hoverPoint.color || '' }} · ({{ state.hoverPoint.x.toFixed(1) }}, {{ state.hoverPoint.y.toFixed(1) }})
          </div>
          <div v-if="state.selectedCloud" class="d2-hover">
            已点击只读点 #{{ state.selectedCloud.index }}（仅查看，不参与编辑）
          </div>
        </section>
      </aside>

      <section class="d2-stage">
        <div ref="osdRef" class="d2-osd"></div>
        <div class="d2-hint">
          滚轮缩放 · 拖拽平移 · shape/锚点编辑 · 只读云类别筛选/属性查询 · 悬停/点击读点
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
      <span>Doodle 2.0 · Worker 分块构建 · 类别筛选/属性查询 · miter/butt（v1）· 自适应交互 DPR · LOD 聚合</span>
      <span>观察：1M 加载进度条/主线程不卡 → 类别筛选 → 查询 → 100k 混合 DPR2 自适应</span>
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
  font-family: Inter, "Segoe UI", "Microsoft YaHei", sans-serif;
}
.d2-top {
  height: 52px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 16px;
  border-bottom: 1px solid #202a38;
  background: #0e131b;
}
.d2-brand { display: flex; align-items: center; gap: 10px; }
.d2-logo {
  width: 30px; height: 30px; border-radius: 8px;
  display: grid; place-items: center;
  background: linear-gradient(135deg, #45c8ff, #8a9bff 55%, #ff5d6c);
  color: #071019; font-weight: 800; font-size: 13px;
}
.d2-brand b { font-size: 15px; font-weight: 650; letter-spacing: 0.2px; }
.d2-sub { margin-left: 8px; font-size: 11px; color: #7e8a9b; }
.d2-top-stats { display: flex; gap: 6px; align-items: center; }
.d2-chip {
  padding: 3px 8px; border-radius: 999px; background: #151c27; border: 1px solid #222d3e;
  font-size: 11px; color: #aab7c8; font-variant-numeric: tabular-nums;
}
.d2-chip.live { color: #8be3b7; border-color: #1f4c3c; background: #10251e; }
.d2-main { flex: 1; min-height: 0; display: flex; }
.d2-side {
  width: 292px; flex-shrink: 0; overflow-y: auto;
  border-right: 1px solid #202a38; background: #0e131b;
  padding: 10px 12px 14px;
}
.d2-block { padding-bottom: 10px; margin-bottom: 10px; border-bottom: 1px solid #192230; }
.d2-block:last-child { border-bottom: 0; }
.d2-label { font-size: 11px; color: #8594a8; letter-spacing: 0.4px; margin-bottom: 6px; }
.d2-modes { display: grid; grid-template-columns: repeat(5, 1fr); gap: 4px; }
.d2-mode {
  padding: 5px 0; font-size: 12px; border-radius: 6px; cursor: pointer;
  border: 1px solid #222e40; background: #131a25; color: #a7b4c5;
}
.d2-mode:hover { border-color: #39536d; color: #e7eef8; }
.d2-mode.active { background: #1c3a53; border-color: #3d85b7; color: #d9f1ff; }
.d2-row { display: flex; align-items: center; }
.d2-gap { gap: 5px; }
.d2-wrap { flex-wrap: wrap; }
.d2-between { justify-content: space-between; margin-top: 6px; align-items: center; gap: 4px; }
.d2-btn {
  padding: 5px 8px; border-radius: 6px; cursor: pointer; font-size: 12px;
  border: 1px solid #263245; background: #141b26; color: #c5d0df;
}
.d2-btn:hover:not(:disabled) { border-color: #45617e; color: #fff; }
.d2-btn:disabled { opacity: 0.4; cursor: default; }
.d2-btn.primary { background: #1f4f70; border-color: #3b86b8; color: #eaf7ff; }
.d2-btn.ghost { background: transparent; }
.d2-btn.danger { border-color: #5b2b33; color: #ffb4bd; background: #25161a; }
.d2-swatches { display: flex; gap: 4px; flex-wrap: wrap; align-items: center; margin-left: 8px; }
.d2-swatch { width: 18px; height: 18px; border-radius: 50%; border: 2px solid transparent; cursor: pointer; padding: 0; }
.d2-swatch.active { border-color: #fff; }
.d2-cloud-opts { margin-top: 7px; display: flex; flex-direction: column; gap: 6px; }
.d2-cloud-opts.disabled { opacity: 0.42; pointer-events: none; }
.d2-seg { display: flex; gap: 0; }
.d2-seg button {
  flex: 1; padding: 5px; font-size: 11px; border: 1px solid #263245; background: #131a25; color: #9cabbd; cursor: pointer;
}
.d2-seg button:first-child { border-radius: 6px 0 0 6px; }
.d2-seg button:last-child { border-radius: 0 6px 6px 0; }
.d2-seg button.active { background: #1c3a53; color: #d9f1ff; border-color: #3d85b7; }
.d2-slider { display: flex; align-items: center; gap: 6px; font-size: 11px; color: #98a7b9; }
.d2-slider > span { width: 58px; flex-shrink: 0; }
.d2-slider :deep(.n-slider) { flex: 1; }
.d2-note { margin-top: 6px; font-size: 10.5px; line-height: 1.5; color: #6e7d90; }
.d2-switch { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: #b4c1d1; }
.d2-filter { margin-top: 8px; padding-top: 7px; border-top: 1px dashed #1d2938; }
.d2-filter-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 5px; }
.d2-link { border: 0; background: transparent; color: #7dc7f5; cursor: pointer; font-size: 11px; padding: 0; }
.d2-link:hover { text-decoration: underline; }
.d2-cats { display: flex; flex-wrap: wrap; gap: 4px; }
.d2-cat {
  display: inline-flex; align-items: center; gap: 4px; padding: 3px 5px; border-radius: 5px;
  border: 1px solid #222e40; background: #111823; color: #7c8ca0; font-size: 10px; cursor: pointer;
  font-variant-numeric: tabular-nums;
}
.d2-cat:hover { border-color: #3c5d7b; }
.d2-cat.active { background: #172b3c; border-color: #3a79a4; color: #d6e9f7; }
.d2-cat.other { border-style: dashed; }
.d2-cat i { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; opacity: 0.45; }
.d2-cat.active i { opacity: 1; }
.d2-cat b { font-weight: 500; color: #a8b9cb; }
.d2-query { margin-top: 8px; padding-top: 7px; border-top: 1px dashed #1d2938; }
.d2-query.disabled { opacity: 0.45; pointer-events: none; }
.d2-check { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; color: #a8b7c9; }
.d2-select {
  background: #131a25; color: #b8c6d7; border: 1px solid #263245; border-radius: 5px;
  padding: 3px 4px; font-size: 11px; max-width: 170px;
}
.d2-err { color: #ffb0b8; }
.d2-query-result {
  margin-top: 6px; padding: 5px 7px; border-radius: 6px; font-size: 10.5px; line-height: 1.55;
  background: #101b26; border: 1px solid #20364a; color: #9fc2dd; font-variant-numeric: tabular-nums;
}
.d2-query-result b { color: #e5f2fd; }
.d2-query-row { display: flex; align-items: center; gap: 4px; color: #8ca6bd; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.d2-query-row i { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
.d2-stats { margin-top: 2px; }
.d2-statgrid { display: grid; grid-template-columns: 1fr auto; row-gap: 4px; column-gap: 8px; font-size: 11px; color: #8797aa; }
.d2-statgrid b { color: #d8e3f0; font-weight: 550; text-align: right; font-variant-numeric: tabular-nums; }
.d2-hover {
  margin-top: 7px; padding: 5px 7px; border-radius: 6px; font-size: 11px; line-height: 1.45;
  background: #11231c; border: 1px solid #1e4a3a; color: #a9ebd0;
}
.d2-stage { flex: 1; min-width: 0; position: relative; background: #0a0e14; }
.d2-osd { width: 100%; height: 100%; background: #0a0e14; }
.d2-hint {
  position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%);
  padding: 5px 12px; border-radius: 999px; pointer-events: none;
  background: rgba(8, 13, 20, 0.82); border: 1px solid #223044; color: #9eafc4; font-size: 11px;
  white-space: nowrap; z-index: 20;
}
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
  height: 25px; flex-shrink: 0; display: flex; justify-content: space-between; align-items: center;
  padding: 0 12px; border-top: 1px solid #1b2431; background: #0e131b; color: #677689; font-size: 10.5px;
}
</style>
