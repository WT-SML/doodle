// Doodle 2.0 — ShapeRenderer correctness + benchmark driver.
//
//   node doodle2/tests/shape-smoke.mjs                     # correctness + full bench (DPR1 & DPR2, 2 rounds)
//   node doodle2/tests/shape-smoke.mjs --correctness-only  # just the pixel/API assertions
//   node doodle2/tests/shape-smoke.mjs --rounds=1 --dpr=1  # quicker
//   node doodle2/tests/shape-smoke.mjs --no-lock           # skip the shared research bench lock (not recommended)
//
// Requirements:
//   * Vite dev server at http://127.0.0.1:5180/doodle/ (research/vite.research.config.mjs)
//   * research/node_modules/playwright-core (already installed for research)
//   * Chrome at C:\Program Files\Google\Chrome\Application\chrome.exe
//
// It drives doodle2/tests/shape-bench.html (window.__shape):
//   - correctness (193 assertions per DPR): 9 shape types, hidden primitives/
//     paths, update/add/remove/clear, 2px/4px stroke integrals, point radius,
//     rotation/flip, general affine (anisotropic / shear / flip / rotation+
//     shear: rect quad, circle/ellipse inverse-affine), miter/bevel/round
//     joins, butt/round caps, miterLimit fallback, culling stats, destroy().
//   - benchmark: DPR1 10k & 100k mixed primitives, 1k x 100-pt polygons;
//     DPR2 10k + 100k full-resolution (what full DPR2 can do), then the
//     facade-style interaction mode at shapeDpr=1 for 100k mixed and
//     1k x 100-pt polygons, then a full-DPR2 settle frame.  static / pan /
//     zoom / rotate rAF phases.
//
// Output: summary on stdout + JSON (default %TEMP%/doodle2-shape-results.json).

import { chromium } from "../../research/node_modules/playwright-core/index.mjs"
import { withBenchLock } from "../../research/tools/bench-lock.mjs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const here = path.dirname(fileURLToPath(import.meta.url))
const PAGE_URL = "http://127.0.0.1:5180/doodle/doodle2/tests/shape-bench.html?bench=1"
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
const ARGS = [
  "--enable-gpu",
  "--ignore-gpu-blocklist",
  "--use-angle=d3d11",
  "--enable-webgl",
  "--force-high-performance-gpu",
  "--disable-background-timer-throttling",
  "--disable-renderer-backgrounding",
  "--disable-backgrounding-occluded-windows",
  "--enable-precise-memory-info",
  "--js-flags=--expose-gc",
  "--hide-scrollbars",
  "--disable-features=Translate",
]

const argv = process.argv.slice(2)
const flag = (name) => argv.includes(name)
const opt = (name, def) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : def
}
const DPRS = opt("dpr", "1,2").split(",").map(Number).filter((n) => n > 0)
const ROUNDS = Math.max(1, Number(opt("rounds", "2")) || 1)
const CORRECTNESS_ONLY = flag("--correctness-only")
const NO_BENCH = CORRECTNESS_ONLY || flag("--no-bench")
const NO_CORRECTNESS = flag("--no-correctness")
const NO_LOCK = flag("--no-lock")
const OUT = opt("out", path.join(os.tmpdir(), "doodle2-shape-results.json"))
const SHOT_DIR = opt("shot-dir", os.tmpdir())

function round3(x) { return Math.round(x * 1000) / 1000 }
function median(a) {
  const s = [...a].sort((x, y) => x - y)
  if (!s.length) return null
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}
const agg = (arr) => ({ median: round3(median(arr)), min: round3(Math.min(...arr)), max: round3(Math.max(...arr)), values: arr.map(round3) })

async function launch() {
  return chromium.launch({ executablePath: CHROME, headless: true, args: ARGS })
}

async function openPage(browser, dpr) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: dpr })
  const page = await context.newPage()
  const errors = []
  page.on("pageerror", (e) => errors.push(String(e.message)))
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()) })
  await page.goto(PAGE_URL, { waitUntil: "load" })
  await page.waitForFunction(() => window.__shapeReady === true, { timeout: 30000 })
  return { context, page, errors }
}

const BENCH_PLAN = {
  1: [
    { key: "mixed10k", load: "loadMixed", args: [10000, 20261225], shapeDpr: 1 },
    { key: "mixed100k", load: "loadMixed", args: [100000, 20261225], shapeDpr: 1 },
    { key: "polygon1k100", load: "loadPolygons", args: [1000, 100, 20261226], shapeDpr: 1 },
  ],
  2: [
    { key: "mixed10k", load: "loadMixed", args: [10000, 20261225], shapeDpr: 2 },
    { key: "mixed100k-full", load: "loadMixed", args: [100000, 20261225], shapeDpr: 2 },
    { key: "mixed100k-shapeDpr1", load: "loadMixed", args: [100000, 20261225], shapeDpr: 1, settle: true },
    { key: "polygon1k100-shapeDpr1", load: "loadPolygons", args: [1000, 100, 20261226], shapeDpr: 1, settle: true },
  ],
}
const MODES_DPR1 = [["static", 1500], ["pan", 2000], ["zoom", 2400], ["rotate", 1200]]
const MODES_DPR2 = [["static", 1500], ["pan", 2000], ["zoom", 2400]]

async function visualShot(page, dpr) {
  // A mixed annotation scene for eyeballing crispness / rotation / paths.
  await page.evaluate(() => {
    const S = window.__shape
    S.reset()
    S.renderer.setCamera(S.makeCamera({ zoom: 1.55, rotation: -9, flip: false }))
    S.renderer.addShapes(S.makeMixedPrimitives(260, 7))
    S.renderer.addShapes(S.makePolygons(10, 48, 11))
    S.renderer.render()
  })
  const file = path.join(SHOT_DIR, `doodle2-shape-visual-dpr${dpr}.png`)
  await page.screenshot({ path: file })
  await page.evaluate(() => window.__shape.reset())
  return file
}

async function runDpr(dpr, results) {
  const browser = await launch()
  const roundResults = []
  const settleResults = []
  let correctness = null
  let errorsAll = []
  try {
    for (let round = 1; round <= ROUNDS; round++) {
      const { context, page, errors } = await openPage(browser, dpr)
      try {
        const env = await page.evaluate(() => {
          const gl = window.__shape.renderer.gl
          const ext = gl.getExtension("WEBGL_debug_renderer_info")
          return {
            chrome: navigator.userAgent,
            dpr: window.devicePixelRatio,
            css: [window.innerWidth, window.innerHeight],
            canvas: [window.__shape.canvas.width, window.__shape.canvas.height],
            gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
          }
        })
        if (round === 1) {
          results.env = results.env || {}
          results.env[`dpr${dpr}`] = env
        }
        if (round === 1 && !NO_CORRECTNESS) {
          const c = await page.evaluate(() => window.__shape.runCorrectness())
          correctness = c
          console.log(`\n=== DPR${dpr} correctness: ${c.passed} passed, ${c.failed} failed ===`)
          if (c.failed) for (const f of c.failures) console.log("  FAIL:", f)
        }
        if (round === 1) {
          try {
            const shot = await visualShot(page, dpr)
            results.shots = results.shots || []
            results.shots.push(shot)
            console.log("visual screenshot:", shot)
          } catch (e) {
            console.log("visual screenshot failed:", e.message)
          }
        }
        if (!NO_BENCH) {
          const rr = { round, datasets: [] }
          for (const ds of BENCH_PLAN[dpr] || []) {
            const shapeDpr = ds.shapeDpr || dpr
            await page.evaluate((n) => window.__shape.setShapeDpr(n), shapeDpr)
            const load = await page.evaluate(({ load, args }) => {
              const S = window.__shape
              return S[load](...args)
            }, ds)
            const phases = {}
            const modes = dpr === 1 || shapeDpr < dpr ? MODES_DPR1 : MODES_DPR2
            for (const [mode, durationMs] of modes) {
              phases[mode] = await page.evaluate(({ mode, durationMs }) => window.__shape.measure({ mode, durationMs, warmupMs: 250 }), { mode, durationMs })
            }
            const after = await page.evaluate(() => ({
              stats: window.__shape.stats(),
              heap: performance.memory ? performance.memory.usedJSHeapSize : null,
              jsHeapLimit: performance.memory ? performance.memory.jsHeapSizeLimit : null,
            }))
            rr.datasets.push({ ...ds, shapeDpr, load, phases, after })
            const m = phases
            console.log(
              `DPR${dpr} r${round} ${ds.key} (shapeDpr=${after.stats.dpr}): add ${load.addMs}ms, gen ${load.genMs}ms, first ${load.firstMs}ms | static ${m.static.meanFps}fps p95 ${m.static.interval.p95} worst ${m.static.interval.worst} js ${m.static.js.mean}ms | pan ${m.pan.meanFps} | zoom ${m.zoom.meanFps} |${m.rotate ? " rotate " + m.rotate.meanFps + " |" : ""} draws ${after.stats.drawCalls}, visPrim ${after.stats.visiblePrimitiveInstances}/${after.stats.primitiveInstancesTotal}, visPath ${after.stats.visiblePathInstances}/${after.stats.pathInstancesTotal}, gpu ${(after.stats.gpuBytes / 1048576).toFixed(2)}MB, uploads ${after.stats.bufferUploads}, heap ${after.heap ? (after.heap / 1048576).toFixed(1) + "MB" : "n/a"}`,
            )
            if (ds.settle) {
              // Facade-style settle: after interaction at shapeDpr=1, resize back to
              // full DPR and render one full-resolution frame (must complete & be correct).
              const settle = await page.evaluate(() => window.__shape.settleFullDpr())
              settleResults.push({ round, key: ds.key, ...settle })
              const sst = settle.stats
              console.log(
                `DPR${dpr} r${round} settle ${ds.key} -> full DPR (dpr=${settle.dpr}): ${settle.ms}ms; visiblePrim ${sst.visiblePrimitiveInstances}, visPath ${sst.visiblePathInstances}, drawCalls ${sst.drawCalls}, lastRenderMs ${sst.lastRenderMs}`,
              )
            }
          }
          roundResults.push(rr)
        }
        if (errors.length) {
          errorsAll.push(...errors)
          console.log(`DPR${dpr} r${round} page errors:`, errors.slice(0, 6))
        }
      } finally {
        await context.close()
      }
    }
  } finally {
    await browser.close()
  }
  return { dpr, correctness, rounds: roundResults, settle: settleResults, errors: errorsAll }
}

async function main() {
  const results = {
    startedAt: new Date().toISOString(),
    node: process.version,
    page: PAGE_URL,
    rounds: ROUNDS,
    dprs: DPRS,
    correctness: {},
    bench: {},
    settle: {},
    shots: [],
    errors: [],
  }
  let failed = false
  const work = async () => {
    for (const dpr of DPRS) {
      const r = await runDpr(dpr, results)
      results.correctness[dpr] = r.correctness
      results.bench[dpr] = r.rounds
      results.settle[dpr] = r.settle
      if (r.errors.length) results.errors.push(...r.errors.map((e) => ({ dpr, e })))
      if (r.correctness && r.correctness.failed > 0) failed = true
    }
  }
  if (NO_LOCK) await work()
  else await withBenchLock(work, { name: "doodle2-shape-smoke" })

  // ---- aggregate (median / range across rounds) ----
  const summary = {}
  for (const dpr of DPRS) {
    const rounds = results.bench[dpr] || []
    if (!rounds.length) continue
    const byKey = {}
    const keys = new Set(rounds.flatMap((r) => r.datasets.map((d) => d.key)))
    for (const key of keys) {
      const ds = rounds.map((r) => r.datasets.find((d) => d.key === key)).filter(Boolean)
      if (!ds.length) continue
      const modes = Object.keys(ds[0].phases)
      const m = {}
      for (const mode of modes) {
        const ph = ds.map((d) => d.phases[mode])
        m[mode] = {
          meanFps: agg(ph.map((p) => p.meanFps)),
          p95Fps: agg(ph.map((p) => p.p95Fps)),
          intervalP50: agg(ph.map((p) => p.interval.p50)),
          intervalP95: agg(ph.map((p) => p.interval.p95)),
          intervalWorst: agg(ph.map((p) => p.interval.worst)),
          jsMean: agg(ph.map((p) => p.js.mean)),
          jsP95: agg(ph.map((p) => p.js.p95)),
          frames: agg(ph.map((p) => p.frames)),
          over33pct: agg(ph.map((p) => p.framesOver33msPct)),
        }
      }
      byKey[key] = {
        rounds: ds.length,
        addMs: agg(ds.map((d) => d.load.addMs)),
        genMs: agg(ds.map((d) => d.load.genMs)),
        firstMs: agg(ds.map((d) => d.load.firstMs)),
        gpuBytesMB: agg(ds.map((d) => d.after.stats.gpuBytes / 1048576)),
        bufferUploads: agg(ds.map((d) => d.after.stats.bufferUploads)),
        heapMB: agg(ds.map((d) => (d.after.heap || 0) / 1048576)),
        stats: ds[0].after.stats,
        modes: m,
      }
    }
    summary[dpr] = byKey
    const sr = results.settle[dpr] || []
    if (sr.length) {
      summary[dpr].__settle = {
        rounds: sr.length,
        ms: agg(sr.map((s) => s.ms)),
        dpr: agg(sr.map((s) => s.dpr)),
        stats: sr[0].stats,
      }
    }
  }
  results.summary = summary
  results.finishedAt = new Date().toISOString()
  results.passed = !failed

  await fs.mkdir(path.dirname(OUT), { recursive: true })
  await fs.writeFile(OUT, JSON.stringify(results, null, 2))

  console.log("\n=== SUMMARY ===")
  for (const dpr of DPRS) {
    const c = results.correctness[dpr]
    if (c) console.log(`DPR${dpr} correctness: ${c.passed} passed, ${c.failed} failed`)
    for (const [key, v] of Object.entries(summary[dpr] || {})) {
      if (key === "__settle") continue
      const fm = (x) => `${x.meanFps.median}fps [${x.meanFps.min}-${x.meanFps.max}] p95=${x.intervalP95.median}ms worst=${x.intervalWorst.median}ms js=${x.jsMean.median}ms`
      console.log(`DPR${dpr} ${key} (${v.rounds} rounds): static ${fm(v.modes.static)}`)
      if (v.modes.pan) console.log(`  pan ${fm(v.modes.pan)}`)
      if (v.modes.zoom) console.log(`  zoom ${fm(v.modes.zoom)}`)
      if (v.modes.rotate) console.log(`  rotate ${fm(v.modes.rotate)}`)
      console.log(`  add ${v.addMs.median}ms first ${v.firstMs.median}ms gpu ${v.gpuBytesMB.median}MB uploads ${v.bufferUploads.median} heap ${v.heapMB.median}MB`)
      const st = v.stats
      console.log(`  draws ${st.drawCalls} | prim ${st.primitiveInstancesTotal} (visible ${st.visiblePrimitiveInstances}, culled ${st.culledPrimitiveInstances}) | path ${st.pathInstancesTotal} (visible ${st.visiblePathInstances}, culled ${st.culledPathInstances}, hidden ${st.hiddenPathInstances}) | shapesDrawn ${st.pathShapesDrawn} | edges ${st.pathEdgeInstancesTotal} joins ${st.pathJoinInstancesTotal}`)
    }
    const sv = summary[dpr] && summary[dpr].__settle
    if (sv) {
      console.log(`DPR${dpr} settle -> full DPR: ${sv.ms.median}ms [${sv.ms.min}-${sv.ms.max}] dpr=${sv.dpr.median} visiblePrim=${sv.stats.visiblePrimitiveInstances} visPath=${sv.stats.visiblePathInstances} draws=${sv.stats.drawCalls}`)
    }
  }
  if (results.errors.length) console.log("page errors:", results.errors.slice(0, 10))
  console.log("results json:", OUT)
  console.log("passed:", results.passed)
  if (!results.passed) process.exitCode = 1
}

main().catch((err) => { console.error(err); process.exit(1) })
