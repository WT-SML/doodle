// Doodle 2.0 — Playwright smoke / acceptance for point-cloud.js + point-renderer.js
//
//   node doodle2/tests/point-smoke.mjs [--dpr=1,2] [--n=1000000] [--no-lock] [--json]
//
// Starts a fresh page on the Vite dev server (5180, base /doodle/) and drives
// `window.__pointBench` in point-bench.html:
//   * cold start: buildPointCloud + setDataset (incl. gl.finish) + first render
//   * 1M auto LOD: home/2x/4x/8x/16x — continuous pan + zoom rAF intervals (60fps gate)
//   * 1M exact: 4x/8x/16x (60fps gate) and exact home (capped 6 frames, reported only)
//   * pick(): nearest exact point under cursor, round-trip via the affine camera
//   * rotated 30° + flipped camera: render + pick
//   * WEBGL_lose_context: context lost / restored, auto re-upload + render
//   * non-square negative bounds + Uint8 RGBA input (generic path)
//
// Performance numbers are measured under research/tools/bench-lock.mjs unless --no-lock.
// No files are written; results are printed (last line __POINT_SMOKE_JSON__…).
import { createRequire } from "node:module"
import { withBenchLock } from "../../research/tools/bench-lock.mjs"

const require = createRequire(new URL("../../research/package.json", import.meta.url))
const { chromium } = require("playwright-core")

const arg = (name, dflt) => {
  const p = process.argv.find((a) => a.startsWith(`--${name}=`))
  return p ? p.slice(name.length + 3) : dflt
}
const hasFlag = (name) => process.argv.includes(`--${name}`)
const PAGE_URL = arg("url", "http://127.0.0.1:5180/doodle/doodle2/tests/point-bench.html")
const DPRS = arg("dpr", "1,2").split(",").map(Number).filter((n) => n > 0)
const N = +arg("n", "1000000")
const NO_LOCK = hasFlag("no-lock")
const JSON_ONLY = hasFlag("json")
const COLD_LIMIT_MS = +arg("cold-limit", "700")
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
const ARGS = [
  "--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=d3d11", "--enable-webgl", "--force-high-performance-gpu",
  "--hide-scrollbars", "--enable-precise-memory-info",
  "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
]
const AUTO_ZOOMS = [1, 2, 4, 8, 16]
const EXACT_ZOOMS = [4, 8, 16]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const f1 = (v) => (v == null || Number.isNaN(v) ? "—" : (+v).toFixed(1))
const f2 = (v) => (v == null || Number.isNaN(v) ? "—" : (+v).toFixed(2))

const failures = []
const report = { startedAt: new Date().toISOString(), url: PAGE_URL, n: N, dprs: {}, failures }
function check(cond, msg) {
  if (!cond) failures.push(msg)
  return !!cond
}
function pass60(s) {
  return !!s && s.pan.interval.mean <= 17.5 && s.pan.interval.p95 <= 20 && s.zoom.interval.p95 <= 20
}

async function waitReady(page) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await page.waitForFunction(() => window.__pointBenchReady === true, null, { timeout: 30000 })
      return
    } catch {
      if (attempt === 3) throw new Error("point-bench did not become ready (module load failed?)")
      await sleep(700)
      await page.goto(PAGE_URL, { waitUntil: "load", timeout: 60000 }).catch(() => {})
    }
  }
}

const tStart = Date.now()

async function run() {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ARGS })
  report.browserVersion = await browser.version()
  console.log(`[browser] ${report.browserVersion} · n=${N.toLocaleString()} · DPR ${DPRS.join("/")} · ${NO_LOCK ? "NO LOCK" : "withBenchLock"}`)

  for (const dpr of DPRS) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: dpr })
    const consoleErrors = []
    const pageErrors = []
    const badResponses = []
    page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()) })
    page.on("pageerror", (e) => pageErrors.push(String(e?.message || e)))
    page.on("response", (r) => { if (r.status() >= 400) badResponses.push(`${r.status()} ${r.url()}`) })
    const rec = { dpr, auto: [], exact: [] }
    try {
      await page.goto(PAGE_URL, { waitUntil: "load", timeout: 60000 })
      await waitReady(page)
      await sleep(350)

      const init = await page.evaluate((n) => window.__pointBench.init({ n }), N)
      rec.meta = await page.evaluate(() => window.__pointBench.meta())
      rec.cold = {
        genMs: init.genMs, buildMs: init.buildMs, uploadMs: init.uploadMs, submitMs: init.submitMs,
        firstMs: init.firstMs, coldMs: init.coldMs, gpuBytes: init.gpuBytes,
        bufferCount: init.bufferCount, vaoCount: init.vaoCount, chunkCount: init.chunkCount,
        dpr: init.dpr, cssW: init.cssW, cssH: init.cssH, pixelW: init.pixelW, pixelH: init.pixelH,
        bounds: init.bounds, lodCells: init.lodCells, paletteSize: init.paletteSize, uniqueColors: init.uniqueColors,
        typedBytes: init.bytes?.total, timings: init.timings, firstKind: init.firstStats?.kind, firstCell: init.firstStats?.cell,
        firstInstances: init.firstStats?.instances, firstRuns: init.firstStats?.runs,
      }
      if (!JSON_ONLY) {
        console.log(`[DPR${dpr}] pixels ${init.cssW}×${init.cssH} CSS → ${init.pixelW}×${init.pixelH} px · palette ${init.paletteSize}/${init.uniqueColors} · LOD ${init.lodCells.map((c) => +c.toFixed(2)).join(",")}`)
        console.log(`[DPR${dpr}] cold: build ${f1(init.buildMs)}ms (gen ${f1(init.genMs)} excluded) + upload ${f1(init.uploadMs)}ms + first ${f1(init.firstMs)}ms = ${f1(init.coldMs)}ms · GPU ${f1(init.gpuBytes / 1048576)}MB · TypedArray ${f1((init.bytes?.total || 0) / 1048576)}MB · ${init.vaoCount} VAO / ${init.bufferCount} buffers / ${init.chunkCount} chunks`)
      }
      check(init.pixelW === Math.round(1280 * dpr) && init.pixelH === Math.round(800 * dpr), `DPR${dpr}: canvas backing ${init.pixelW}×${init.pixelH} != expected ${1280 * dpr}×${800 * dpr}`)
      check(init.uniqueColors === 8 && init.paletteSize === 8, `DPR${dpr}: expected 8 palette colours, got ${init.paletteSize}/${init.uniqueColors}`)
      check(init.coldMs <= COLD_LIMIT_MS, `DPR${dpr}: cold start ${init.coldMs.toFixed(0)}ms > ${COLD_LIMIT_MS}ms`)
      check(init.firstStats?.kind === "lod" && init.firstStats?.cell === 64, `DPR${dpr}: home auto should pick cell 64, got ${init.firstStats?.kind}/${init.firstStats?.cell}`)

      // ---- auto LOD: home → 16× ----
      for (const zoom of AUTO_ZOOMS) {
        const s = await page.evaluate((z) => window.__pointBench.measureScenario({ mode: "auto", zoom: z }), zoom)
        rec.auto.push(s)
        const ok = pass60(s)
        check(ok, `DPR${dpr} auto ${zoom}×: pan mean=${f1(s.pan.interval.mean)} p95=${f1(s.pan.interval.p95)} zoom p95=${f1(s.zoom.interval.p95)} (need ≤17.5/20/20)`)
        if (!JSON_ONLY) {
          console.log(`[DPR${dpr}] auto ${String(zoom).padStart(2)}× ${String(s.layer).padEnd(6)} inst=${String(s.instances).padStart(7)} runs=${String(s.runs).padStart(2)} | pan ${f1(s.pan.interval.mean)}/${f1(s.pan.interval.p95)} p99=${f1(s.pan.interval.p99)} worst=${f1(s.pan.interval.max)} | zoom ${f1(s.zoom.interval.mean)}/${f1(s.zoom.interval.p95)} | render ${f2(s.static.renderMs.mean)}ms | ${ok ? "60fps OK" : "FAIL"}`)
        }
      }

      // ---- exact at 4×/8×/16× ----
      for (const zoom of EXACT_ZOOMS) {
        const s = await page.evaluate((z) => window.__pointBench.measureScenario({ mode: "exact", zoom: z }), zoom)
        rec.exact.push(s)
        const ok = pass60(s)
        check(ok, `DPR${dpr} exact ${zoom}×: pan mean=${f1(s.pan.interval.mean)} p95=${f1(s.pan.interval.p95)} zoom p95=${f1(s.zoom.interval.p95)} (need ≤17.5/20/20)`)
        if (!JSON_ONLY) {
          console.log(`[DPR${dpr}] exact ${String(zoom).padStart(2)}× ${String(s.layer).padEnd(6)} inst=${String(s.instances).padStart(7)} runs=${String(s.runs).padStart(2)} | pan ${f1(s.pan.interval.mean)}/${f1(s.pan.interval.p95)} p99=${f1(s.pan.interval.p99)} worst=${f1(s.pan.interval.max)} | zoom ${f1(s.zoom.interval.mean)}/${f1(s.zoom.interval.p95)} | render ${f2(s.static.renderMs.mean)}ms | ${ok ? "60fps OK" : "FAIL"}`)
        }
      }

      // ---- exact @ home (heavy; capped frames, reported only) ----
      rec.exactHome = await page.evaluate(() => window.__pointBench.measureExactHome({ frames: 6 }))
      if (!JSON_ONLY) {
        console.log(`[DPR${dpr}] exact  1× exact  inst=${String(rec.exactHome.instances).padStart(7)} runs=${rec.exactHome.runs} | pan(static) ${f1(rec.exactHome.interval.mean)}/${f1(rec.exactHome.interval.p95)} worst=${f1(rec.exactHome.interval.max)}ms (${rec.exactHome.frames} frames, capped, heavy — not a 60fps target)`)
      }

      // ---- pick ----
      rec.pick = await page.evaluate(() => window.__pointBench.testPick())
      const p1 = rec.pick.zoom1, p8 = rec.pick.zoom8
      if (!JSON_ONLY) {
        console.log(`[DPR${dpr}] pick 1×: index=${p1?.index} src=${p1?.sourceIndex} color=${p1?.color} checked=${p1?.checked}/${N} query=${p1?.queryMs?.toFixed?.(3)}ms roundtrip=${f2(p1?.roundtripCssError)}px | 8×: checked=${p8?.checked} query=${p8?.queryMs?.toFixed?.(3)}ms`)
      }
      check(!!p1 && !!p8, `DPR${dpr}: pick should hit at centre for 1× and 8×`)
      if (p1) {
        check(p1.checked < 5000, `DPR${dpr}: pick checked ${p1.checked} candidates (expected a neighbourhood, << N)`)
        check(p1.roundtripCssError <= 10.6, `DPR${dpr}: pick round-trip css error ${p1.roundtripCssError} > hit radius`)
        check(typeof p1.color === "string" && p1.color.startsWith("#"), `DPR${dpr}: pick color should be a hex string`)
        check(Number.isInteger(p1.sourceIndex), `DPR${dpr}: pick sourceIndex missing`)
      }

      // ---- rotated 30° + flip ----
      rec.rotFlip = await page.evaluate(() => window.__pointBench.testRotationFlip())
      if (!JSON_ONLY) {
        console.log(`[DPR${dpr}] rot30+flip: kind=${rec.rotFlip.kind} cell=${rec.rotFlip.cell} inst=${rec.rotFlip.instances} runs=${rec.rotFlip.runs} hit=${rec.rotFlip.hit?.color} roundtrip=${f2(rec.rotFlip.roundtripCssError)}px`)
      }
      check(rec.rotFlip.instances > 0, `DPR${dpr}: rot30+flip rendered 0 instances`)
      check(!!rec.rotFlip.hit, `DPR${dpr}: rot30+flip pick should hit`)
      check(rec.rotFlip.roundtripCssError != null && rec.rotFlip.roundtripCssError <= 12.6, `DPR${dpr}: rot30+flip pick roundtrip error ${rec.rotFlip.roundtripCssError}`)

      // ---- WebGL context loss / restore ----
      rec.contextLoss = await page.evaluate(() => window.__pointBench.testContextLoss())
      if (!JSON_ONLY) {
        console.log(`[DPR${dpr}] context loss: lost=${rec.contextLoss.during?.contextLost} lostRender=${rec.contextLoss.during?.lostStatsRendered} restored=${rec.contextLoss.after?.restored} autoInst=${rec.contextLoss.after?.autoRestoredInstances} renderInst=${rec.contextLoss.after?.renderInstances} restores=${rec.contextLoss.after?.contextRestoredCount}`)
      }
      check(rec.contextLoss.supported === true, `DPR${dpr}: WEBGL_lose_context unavailable`)
      check(rec.contextLoss.during?.contextLost === true, `DPR${dpr}: contextLost flag not set`)
      check(rec.contextLoss.during?.lostStatsRendered === false, `DPR${dpr}: render during lost context should be a no-op`)
      check(rec.contextLoss.after?.restored === true, `DPR${dpr}: context was not restored`)
      check((rec.contextLoss.after?.renderInstances ?? 0) > 0, `DPR${dpr}: no instances rendered after context restore`)

      // ---- generic bounds / RGBA format ----
      rec.formats = await page.evaluate(() => window.__pointBench.testFormats())
      if (!JSON_ONLY) {
        console.log(`[DPR${dpr}] formats: n=${rec.formats.n} bounds=[${rec.formats.bounds?.minX?.toFixed(1)},${rec.formats.bounds?.minY?.toFixed(1)} .. ${rec.formats.bounds?.maxX?.toFixed(1)},${rec.formats.bounds?.maxY?.toFixed(1)}] colors=${rec.formats.paletteSize}/${rec.formats.uniqueColors} inst=${rec.formats.instances} hit=${rec.formats.hit?.color} checked=${rec.formats.hit?.checked}`)
      }
      check(rec.formats.ok === true, `DPR${dpr}: generic bounds / Uint8 RGBA format check failed: ${JSON.stringify({ ok: rec.formats.ok, hit: rec.formats.hit, inst: rec.formats.instances })}`)

      rec.consoleErrors = consoleErrors
      rec.pageErrors = pageErrors
      rec.badResponses = badResponses
      check(consoleErrors.length === 0, `DPR${dpr}: console errors: ${consoleErrors.join(" | ")}`)
      check(pageErrors.length === 0, `DPR${dpr}: page errors: ${pageErrors.join(" | ")}`)
      check(badResponses.length === 0, `DPR${dpr}: bad responses: ${badResponses.join(" | ")}`)
    } catch (err) {
      rec.error = String(err?.stack || err)
      failures.push(`DPR${dpr}: run failed: ${err?.message || err}`)
      console.error(`[DPR${dpr}] ERROR`, err?.stack || err)
    } finally {
      await page.close().catch(() => {})
    }
    report.dprs[dpr] = rec
  }
  await browser.close()
}

try {
  if (NO_LOCK) await run()
  else await withBenchLock(run, { name: "doodle2-points" })
} catch (err) {
  failures.push(`fatal: ${err?.message || err}`)
  console.error(err?.stack || err)
}

report.durationMs = Date.now() - tStart
report.finishedAt = new Date().toISOString()
report.passed = failures.length === 0
if (!JSON_ONLY) {
  console.log("\n=== RESULT ===")
  console.log(`duration ${(report.durationMs / 1000).toFixed(1)}s · ${report.passed ? "ALL PASS" : failures.length + " FAILURE(S)"}`)
  for (const f of failures) console.log("  ✗ " + f)
}
console.log("__POINT_SMOKE_JSON__" + JSON.stringify(report))
process.exitCode = report.passed ? 0 : 1
