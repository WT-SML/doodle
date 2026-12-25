// Doodle — point-cloud Data Worker (module worker; no DOM / Node-only imports).
//
// Owned by task-9. The matching main-thread client is point-cloud-worker-client.js.
// Protocol (all messages carry an `id`; one operation per id):
//
//   main -> worker
//     {type:'build-begin', id, n, positions:{totalElements}, colors:null|{kind:'u8'|'u32', totalElements},
//      opts, uploadShare}         start a chunked build (typed positions/colors)
//     {type:'chunk', id, stream:'positions'|'colors', data:ArrayBuffer}   transferred chunk copy
//     {type:'build-commit', id}   all chunks sent -> assemble + buildPointCloud
//     {type:'build-whole', id, input, opts}   unstructured fallback (hex[]/number[] etc.)
//     {type:'filter', id, categories, opts}   filter the retained base dataset
//     {type:'clear', id}          drop the retained base dataset (memory release)
//     {type:'cancel', id}         abort a build/filter (best effort; result ignored)
//   worker -> main
//     {type:'progress', id, kind:'build'|'filter', phase, fraction, phaseFraction?, ...}
//     {type:'result', id, dataset}    structured clone + transferred buffers (worker base kept)
//     {type:'error', id, message, name, stack}
//     {type:'cleared', id}
//
// Progress `fraction` is the OVERALL operation fraction, monotonic 0..1:
//   chunked build:  upload 0..uploadShare (client emits while posting chunks),
//                   then buildPointCloud phases parse->colors->tileSort->hit->lod->done
//                   mapped uploadShare..1 (worker).
//   whole build:    parse->...->done mapped 0..1 (no chunk upload).
//   filter:         filterSelect->filterSort->filterHit->filterLod->filterDone 0..1.
//
// The worker retains the base dataset for later filter() calls. Results sent to the
// main thread are structuredClone'd first and the CLONE's buffers are transferred, so
// the worker's own base cannot be detached. Every filter() reuses the original base.

import { buildPointCloud, filterPointCloud } from "./point-cloud.ts"

const UPLOAD_SHARE_DEFAULT = 0.12
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)

let baseDataset = null
let baseId = null
/** id -> {n, colors, opts, uploadShare, pos:[], col:[], posElements, colElements} */
const builders = new Map()
/** aborted build ids whose remaining chunks/commit should be ignored (+ late cancel) */
const cancelled = new Set()

function safePost(message: any, transfer: any = undefined) {
  try {
    if (transfer && transfer.length) self.postMessage(message, transfer)
    else self.postMessage(message)
  } catch (err) {
    // Last-resort: report the failure to the main thread (no transfer).
    try { self.postMessage({ type: "error", id: message && message.id, message: String(err?.message || err), name: err?.name || "WorkerPostError", stack: String(err?.stack || "") }) } catch { /* nothing left to do */ }
  }
}

function sendProgress(id, kind, phase, fraction, extra) {
  if (id == null || cancelled.has(id)) return
  safePost({ type: "progress", id, kind, phase, fraction: clamp01(fraction), ...(extra || {}) })
}

/** Clone a dataset and collect the clone's typed-array buffers for zero-copy transfer. */
function cloneForTransfer(dataset) {
  const clone = structuredClone(dataset)
  const set = new Set()
  const add = (a) => { if (a && a.buffer && typeof a.buffer.byteLength === "number") set.add(a.buffer) }
  add(clone.exact?.pos); add(clone.exact?.colors); add(clone.exact?.cats); add(clone.exact?.origin)
  for (const l of clone.lod || []) { add(l.pos); add(l.colors); add(l.counts) }
  add(clone.hit?.start); add(clone.hit?.idx)
  return { dataset: clone, transfer: [...set] }
}

function sendDatasetResult(id, dataset) {
  if (cancelled.has(id)) { cancelled.delete(id); return false }
  const { dataset: clone, transfer } = cloneForTransfer(dataset)
  safePost({ type: "result", id, dataset: clone }, transfer)
  return true
}

function sendError(id, err) {
  safePost({
    type: "error", id,
    message: String(err?.message || err),
    name: err?.name || "Error",
    stack: String(err?.stack || ""),
  })
}

function makeBuildProgress(id, share) {
  const s = clamp01(share)
  return (p) => {
    const pf = clamp01(Number(p?.fraction) || 0)
    sendProgress(id, "build", p?.phase || "build", s + pf * (1 - s), {
      phaseFraction: pf,
      ...(p?.level != null ? { level: p.level } : {}),
      ...(p?.levels != null ? { levels: p.levels } : {}),
      ...(p?.cell != null ? { cell: p.cell } : {}),
    })
  }
}

function makeFilterProgress(id) {
  return (p) => {
    const pf = clamp01(Number(p?.fraction) || 0)
    sendProgress(id, "filter", p?.phase || "filter", pf, {
      phaseFraction: pf,
      ...(p?.level != null ? { level: p.level } : {}),
      ...(p?.levels != null ? { levels: p.levels } : {}),
      ...(p?.cell != null ? { cell: p.cell } : {}),
    })
  }
}

function concatTyped(blocks, Ctor, totalElements) {
  const out = new Ctor(totalElements)
  let off = 0
  for (const b of blocks) { out.set(b, off); off += b.length }
  if (off !== totalElements) throw new Error(`point-cloud-worker: chunk assembly mismatch (${off} != ${totalElements})`)
  return out
}

function finishBuild(id, dataset) {
  baseDataset = dataset
  baseId = id
  return sendDatasetResult(id, dataset)
}

function handleBuildCommit(msg) {
  const id = msg.id
  const b = builders.get(id)
  builders.delete(id)
  if (!b) {
    if (cancelled.has(id)) { cancelled.delete(id); return }
    sendError(id, new Error("point-cloud-worker: build-commit without a matching build-begin"))
    return
  }
  if (cancelled.has(id)) { cancelled.delete(id); return }
  try {
    const positions = concatTyped(b.posBlocks, Float32Array, b.posTotal)
    let colors
    if (b.colors) {
      if (b.colors.kind === "u8") colors = concatTyped(b.colBlocks, Uint8Array, b.colors.totalElements)
      else colors = concatTyped(b.colBlocks, Uint32Array, b.colors.totalElements)
    }
    const input = colors === undefined ? { positions } : { positions, colors }
    const ds = buildPointCloud(input, { ...b.opts, onProgress: makeBuildProgress(id, b.uploadShare) })
    finishBuild(id, ds)
  } catch (err) {
    sendError(id, err)
  }
  // release block references promptly
  b.posBlocks = null; b.colBlocks = null
}

function handleBuildWhole(msg) {
  const id = msg.id
  if (cancelled.has(id)) { cancelled.delete(id); return }
  try {
    const ds = buildPointCloud(msg.input, { ...(msg.opts || {}), onProgress: makeBuildProgress(id, 0) })
    finishBuild(id, ds)
  } catch (err) {
    sendError(id, err)
  }
}

function handleFilter(msg) {
  const id = msg.id
  if (cancelled.has(id)) { cancelled.delete(id); return }
  if (!baseDataset) {
    sendError(id, new Error("point-cloud-worker: no base dataset to filter (build first, or it was cleared)"))
    return
  }
  try {
    const ds = filterPointCloud(baseDataset, msg.categories, { onProgress: makeFilterProgress(id) })
    sendDatasetResult(id, ds)
  } catch (err) {
    sendError(id, err)
  }
}

export function handleWorkerMessage(msg: any): void {
  if (!msg || typeof msg !== "object") return
  switch (msg.type) {
    case "build-begin": {
      const id = msg.id
      if (cancelled.has(id)) { cancelled.add(id); return }
      builders.set(id, {
        id,
        n: msg.n | 0,
        colors: msg.colors || null,
        opts: msg.opts || {},
        uploadShare: Number.isFinite(msg.uploadShare) ? msg.uploadShare : UPLOAD_SHARE_DEFAULT,
        posBlocks: [], colBlocks: [],
        posTotal: (msg.positions && msg.positions.totalElements) | 0,
        posGot: 0,
        colGot: 0,
      })
      return
    }
    case "chunk": {
      const id = msg.id
      const b = builders.get(id)
      if (!b || cancelled.has(id)) return
      const data = msg.data
      if (!data) return
      try {
        if (msg.stream === "positions") {
          const a = new Float32Array(data)
          b.posBlocks.push(a)
          b.posGot += a.length
        } else {
          const kind = b.colors && b.colors.kind
          const a = kind === "u32" ? new Uint32Array(data) : new Uint8Array(data)
          b.colBlocks.push(a)
          b.colGot += a.length
        }
      } catch (err) {
        sendError(id, err)
        builders.delete(id)
      }
      return
    }
    case "build-commit": {
      handleBuildCommit(msg)
      return
    }
    case "build-whole": {
      handleBuildWhole(msg)
      return
    }
    case "filter": {
      handleFilter(msg)
      return
    }
    case "cancel": {
      const id = msg.id
      cancelled.add(id)
      if (builders.has(id)) builders.delete(id)
      // Only clear base if it came from this (aborted) build; a finished build result
      // may have been posted already — the client ignores it because it aborted.
      if (baseId === id) { baseDataset = null; baseId = null }
      return
    }
    case "clear": {
      // drop the retained base + any in-flight chunked builds; old chunks get ignored
      for (const id of builders.keys()) cancelled.add(id)
      builders.clear()
      baseDataset = null
      baseId = null
      safePost({ type: "cleared", id: msg.id })
      return
    }
    default:
      return
  }
}

if (typeof self !== "undefined" && typeof self.postMessage === "function") {
  self.onmessage = (ev) => {
    try { handleWorkerMessage(ev.data) }
    catch (err) {
      // ignore malformed messages; if an id is present, tell the client
      const id = ev?.data?.id
      if (id != null) sendError(id, err)
    }
  }
}
