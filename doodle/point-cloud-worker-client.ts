// Doodle — main-thread client for the point-cloud Data Worker.
//
//   const client = new PointCloudWorkerClient()              // default module worker
//   const client = new PointCloudWorkerClient({ workerFactory, chunkBytes }) // injectable
//   const ds = await client.build(input, opts, { onProgress, signal })
//   const sub = await client.filter({ categories: [0, 2, 5] }, { onProgress, signal })
//   await client.clear()        // drop worker's retained base dataset (memory release)
//   client.dispose() / client.terminate()
//
// Default worker: new Worker(new URL('./point-cloud-worker.ts', import.meta.url), {type:'module'})
// (Vite dev/build understands this literal pattern and compiles the TS worker from
//  source; the library build rewrites this URL to './point-cloud-worker.js' so it
//  matches the worker emitted next to the bundled library.  A bundler config for a
//  library build can also inject workerFactory).
//
// build():
//   * Typed path (chunked streaming): positions is a Float32Array and colors is one of
//     undefined / single color / Uint8Array(3N|4N) / Uint32Array(N).
//     Chunks of `chunkBytes` (default 1 MiB) are COPIED from the caller's buffers
//     (caller keeps ownership), transferred to the worker, and the main thread yields
//     (setTimeout 0) after each chunk so rAF keeps ticking. The worker reassembles,
//     calls buildPointCloud() and keeps the base dataset for filter().
//   * Any other recognized input shape (number[] positions, hex[] colors, other typed
//     arrays, ...) is sent WHOLE (structured clone) to the worker and built there.
//   * No Worker available / worker creation failed -> synchronous main-thread fallback.
//   * Results come back as a structuredClone'd dataset; the clone's buffers are
//     transferred. The worker's retained base is never detached.
//
// filter({categories}, ...):
//   * Runs filterPointCloud() on the worker's retained base (base kept for later
//     filters); same result as calling filterPointCloud(base, categories) on main.
//   * Worker unavailable -> main-thread filter of the last main-built dataset.
//
// clear(): tells the worker to drop its retained base (in-flight chunk builds are
//          cancelled). No-op when there is nothing to drop.
//
// dispose()/terminate(): reject pending operations, terminate the worker, release
//                         references; idempotent. Subsequent calls reject.
//
// Progress events: { kind: 'build'|'filter', phase, fraction, phaseFraction?,
//                    loadedBytes?, totalBytes?, chunkIndex?, chunksTotal?, level?, cell? }
//   fraction is the monotonic 0..1 fraction of the WHOLE operation.
//   build (chunked): prepare(0) -> upload(0..0.12, one event per chunk) ->
//                    parse -> colors -> tileSort -> hit -> lod -> done (0.12..1)
//   build (whole):   prepare(0) -> parse ... done (0..1)
//   filter:          prepare(0) -> filterSelect -> filterSort -> filterHit ->
//                    filterLod -> filterDone (0..1)
//   The client also enforces non-decreasing fraction and suppresses onProgress
//   exceptions so a UI callback cannot break the operation.

import { buildPointCloud, filterPointCloud } from "./point-cloud.ts"

const DEFAULT_CHUNK_BYTES = 1 << 20 // 1 MiB per chunk (contract: e.g. 1–2 MB)
const DEFAULT_UPLOAD_SHARE = 0.12
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)
const yieldToMain = () => new Promise((resolve) => setTimeout(resolve, 0))

export interface PointCloudWorkerClientOptions {
  workerFactory?: () => any
  chunkBytes?: number
  uploadShare?: number
}

export interface PointCloudWorkerControlOptions {
  onProgress?: (event: any) => void
  signal?: AbortSignal
}

interface PendingOperation {
  id: number
  kind: string
  promise: Promise<any>
  signal: AbortSignal | null | undefined
  lastFraction: number
  settled: boolean
  onAbort: (() => void) | null
  cleanup: (() => void) | null
  emit: ((evt: any) => void) | null
  resolve: (value?: any) => void
  reject: (reason?: any) => void
}

function abortError() {
  try { return new DOMException("Aborted", "AbortError") } catch { const e = new Error("Aborted"); e.name = "AbortError"; return e }
}

function isSingleColor(v) {
  if (v == null) return true
  if (typeof v === "string" || typeof v === "number") return true
  if (Array.isArray(v) && (v.length === 3 || v.length === 4) && v.every((x) => typeof x === "number")) return true
  if (typeof v === "object" && !Array.isArray(v) && !ArrayBuffer.isView(v) && Number.isFinite(v.r) && Number.isFinite(v.g) && Number.isFinite(v.b)) return true
  return false
}

/**
 * Decide between the chunked typed path and the whole-package path.
 * Exposed for tests/diagnostics: returns {kind:'chunked'|'whole', ...}.
 */
export function planPointCloudWorkerInput(input: any, opts: Record<string, any> = {}) {
  const baseOpts: Record<string, any> = { ...opts }
  delete baseOpts.onProgress
  delete baseOpts.signal
  const isObj = input && typeof input === "object" && !Array.isArray(input) && !ArrayBuffer.isView(input)
  const positions = isObj ? (input.positions ?? input.pos ?? input.points) : input
  const inputColors = isObj ? (input.colors ?? input.color) : undefined
  const colorSource = inputColors !== undefined ? inputColors : (opts.colors !== undefined ? opts.colors : opts.color)

  if (!(positions instanceof Float32Array) || (positions.length & 1) !== 0) {
    return { kind: "whole", input, opts: baseOpts }
  }
  const n = positions.length >> 1
  const chunkOpts = { ...baseOpts }
  let colors = null

  if (colorSource == null) {
    delete chunkOpts.colors // buildPointCloud falls back to opts.color / DEFAULT_COLOR
  } else if (isSingleColor(colorSource)) {
    chunkOpts.color = colorSource
    delete chunkOpts.colors
  } else if (colorSource instanceof Uint8Array || colorSource instanceof Uint8ClampedArray) {
    if (colorSource.length === n * 4 || colorSource.length === n * 3) {
      colors = { kind: "u8", totalElements: colorSource.length, source: colorSource }
      delete chunkOpts.colors
    } else return { kind: "whole", input, opts: baseOpts }
  } else if (colorSource instanceof Uint32Array) {
    if (colorSource.length === n) {
      colors = { kind: "u32", totalElements: n, source: colorSource }
      delete chunkOpts.colors
    } else return { kind: "whole", input, opts: baseOpts }
  } else {
    return { kind: "whole", input, opts: baseOpts }
  }

  const posBytes = positions.byteLength
  const colBytes = colors ? colors.source.byteLength : 0
  return {
    kind: "chunked", n, positions, colors, chunkOpts,
    posBytes, colBytes, totalBytes: posBytes + colBytes,
  }
}

export class PointCloudWorkerClient {
  declare chunkBytes: number
  declare uploadShare: number
  declare worker: any
  declare _workerBroken: boolean
  declare _workerError: any
  declare _pending: Map<number, PendingOperation>
  declare _seq: number
  declare _disposed: boolean
  declare _fallbackBase: any
  declare _onMessage: (ev: any) => void
  declare _onError: (ev: any) => void
  declare _onMessageError: () => void

  /**
   * @param {object} [options]
   *   workerFactory?: () => Worker-like   (defaults to the Vite-friendly module Worker)
   *   chunkBytes?: number                 (default 1 MiB; 256 KiB..8 MiB clamped)
   *   uploadShare?: number                (default 0.12 of overall progress for chunks)
   */
  constructor(options: PointCloudWorkerClientOptions = {}) {
    this.chunkBytes = Number.isFinite(Number(options.chunkBytes))
      ? Math.max(256 * 1024, Math.min(8 * 1024 * 1024, Math.floor(Number(options.chunkBytes))))
      : DEFAULT_CHUNK_BYTES
    this.uploadShare = Number.isFinite(Number(options.uploadShare))
      ? clamp01(Number(options.uploadShare))
      : DEFAULT_UPLOAD_SHARE
    this.worker = null
    this._workerBroken = false
    this._workerError = null
    this._pending = new Map()
    this._seq = 0
    this._disposed = false
    this._fallbackBase = null

    this._onMessage = (ev) => {
      try { this._handleMessage(ev && ev.data !== undefined ? ev.data : ev) }
      catch (err) { this._workerError = err }
    }
    this._onError = (ev) => {
      const msg = ev && (ev.message || ev.error?.message || ev.error) ? String(ev.message || ev.error?.message || ev.error) : "worker error"
      this._workerBroken = true
      this._workerError = ev?.error || new Error(msg)
      const err = new Error("PointCloudWorkerClient: worker error: " + msg)
      for (const p of [...this._pending.values()]) {
        this._pending.delete(p.id)
        p.cleanup()
        p.promise.catch(() => {})
        p.reject(err)
      }
    }
    this._onMessageError = () => { this._onError({ message: "messageerror (uncloneable message)" }) }

    try {
      if (typeof options.workerFactory === "function") this.worker = options.workerFactory()
      else if (typeof Worker !== "undefined") {
        this.worker = new Worker(new URL("./point-cloud-worker.ts", import.meta.url), { type: "module" })
      }
    } catch (err) {
      this._workerError = err
      this.worker = null
    }
    if (this.worker) {
      if (typeof this.worker.addEventListener === "function") {
        this.worker.addEventListener("message", this._onMessage)
        this.worker.addEventListener("error", this._onError)
        this.worker.addEventListener("messageerror", this._onMessageError)
      } else {
        this.worker.onmessage = this._onMessage
        this.worker.onerror = this._onError
        this.worker.onmessageerror = this._onMessageError
      }
    }
  }

  // -------------------------------------------------------------- internals
  _post(message: any, transfer: any = undefined) {
    if (!this.worker) throw new Error("PointCloudWorkerClient: no worker")
    if (transfer && transfer.length) this.worker.postMessage(message, transfer)
    else this.worker.postMessage(message)
  }

  _usableWorker() {
    return !!this.worker && !this._workerBroken
  }

  _track(id: number, kind: string, onProgress: any, signal: any): PendingOperation {
    let resolve: (value?: any) => void
    let reject: (reason?: any) => void
    const promise = new Promise((res, rej) => { resolve = res; reject = rej })
    const p: PendingOperation = {
      id, kind, promise, signal, lastFraction: -1, settled: false,
      onAbort: null, cleanup: null, emit: null,
      resolve: (v) => { if (p.settled) return; p.settled = true; resolve(v) },
      reject: (e) => { if (p.settled) return; p.settled = true; reject(e) },
    }
    p.emit = (evt) => {
      let f = Number(evt && evt.fraction)
      if (!Number.isFinite(f)) f = 0
      f = clamp01(f)
      if (f < p.lastFraction) f = p.lastFraction
      p.lastFraction = f
      if (typeof onProgress === "function") {
        try { onProgress({ ...evt, kind, fraction: f }) } catch { /* UI must not break the op */ }
      }
    }
    p.cleanup = () => {
      if (p.onAbort && signal && typeof signal.removeEventListener === "function") {
        try { signal.removeEventListener("abort", p.onAbort) } catch { /* ignore */ }
      }
      p.onAbort = null
    }
    this._pending.set(id, p)
    if (signal && typeof signal.addEventListener === "function") {
      p.onAbort = () => {
        if (!this._pending.has(id)) return
        this._pending.delete(id)
        p.cleanup()
        try { this.worker?.postMessage({ type: "cancel", id }) } catch { /* ignore */ }
        p.promise.catch(() => {})
        p.reject(abortError())
      }
      signal.addEventListener("abort", p.onAbort, { once: true })
      if (signal.aborted) p.onAbort()
    }
    return p
  }

  _handleMessage(msg: any) {
    if (!msg || typeof msg !== "object") return
    if (msg.type === "progress") {
      const p = this._pending.get(msg.id)
      if (p && p.kind !== "clear") {
        const { type: _t, id: _i, kind: _k, ...rest } = msg
        p.emit(rest)
      }
      return
    }
    if (msg.type === "result" || msg.type === "error" || msg.type === "cleared") {
      const p = this._pending.get(msg.id)
      if (!p) return
      this._pending.delete(msg.id)
      p.cleanup()
      if (msg.type === "result") { p.resolve(msg.dataset); return }
      if (msg.type === "cleared") { p.resolve(undefined); return }
      const err = new Error(msg.message || "PointCloudWorker error") as Error & { workerStack?: string }
      err.name = msg.name || "PointCloudWorkerError"
      if (msg.stack) err.workerStack = msg.stack
      p.reject(err)
    }
  }

  // ------------------------------------------------------------ public API
  /** Build in the worker from chunked/whole input. Resolves to the dataset. */
  async build(input: any, opts: Record<string, any> = {}, control: PointCloudWorkerControlOptions = {}) {
    if (this._disposed) throw new Error("PointCloudWorkerClient is disposed")
    const { onProgress, signal } = control || {}
    if (signal && signal.aborted) throw abortError()
    if (!this._usableWorker()) return this._buildOnMain(input, opts, onProgress, signal)

    const plan = planPointCloudWorkerInput(input, opts)
    const id = ++this._seq
    const p = this._track(id, "build", onProgress, signal)
    if (p.settled) { p.promise.catch(() => {}); throw abortError() } // signal aborted synchronously
    p.emit({ phase: "prepare", fraction: 0 })
    if (p.settled) { p.promise.catch(() => {}); throw abortError() }

    try {
      if (plan.kind === "chunked") await this._sendChunkedBuild(p, plan)
      else this._post({ type: "build-whole", id, input, opts: plan.opts })
    } catch (err) {
      this._pending.delete(id)
      p.cleanup()
      if (!p.settled) p.reject(err)
      p.promise.catch(() => {})
      // Uncloneable opts/input: build synchronously on the main thread instead.
      if (err && err.name === "DataCloneError") return this._buildOnMain(input, opts, onProgress, signal)
      throw err
    }
    return p.promise
  }

  async _sendChunkedBuild(p: PendingOperation, plan: any) {
    const id = p.id
    const share = this.uploadShare
    const n = plan.n
    const posLen = plan.positions.length
    const posChunkBytes = Math.max(4, Math.floor(this.chunkBytes / 4) * 4)
    const posChunkElems = posChunkBytes / 4
    const posChunks = Math.ceil(posLen / posChunkElems)
    let colChunks = 0
    let colChunkElems = 0
    if (plan.colors) {
      colChunkElems = plan.colors.kind === "u32"
        ? Math.max(1, Math.floor(this.chunkBytes / 4))
        : Math.max(1, Math.floor(this.chunkBytes))
      colChunks = Math.ceil(plan.colors.source.length / colChunkElems)
    }
    const chunksTotal = posChunks + colChunks
    const totalBytes = Math.max(1, plan.totalBytes)
    let sentBytes = 0
    let chunkIndex = 0

    this._post({
      type: "build-begin", id, n,
      positions: { totalElements: posLen },
      colors: plan.colors ? { kind: plan.colors.kind, totalElements: plan.colors.totalElements } : null,
      opts: plan.chunkOpts,
      uploadShare: share,
    })

    const emitUpload = (done) => {
      p.emit({
        phase: "upload",
        fraction: share * (done ? 1 : sentBytes / totalBytes),
        loadedBytes: sentBytes,
        totalBytes: plan.totalBytes,
        chunkIndex,
        chunksTotal,
        ...(done ? { done: true } : {}),
      })
    }
    const checkAbort = () => { if (p.settled || (p.signal && p.signal.aborted)) throw abortError() }

    for (let start = 0; start < posLen; start += posChunkElems) {
      checkAbort()
      const chunk = plan.positions.slice(start, Math.min(posLen, start + posChunkElems))
      this._post({ type: "chunk", id, stream: "positions", data: chunk.buffer }, [chunk.buffer])
      sentBytes += chunk.byteLength
      chunkIndex++
      emitUpload(false)
      await yieldToMain()
    }
    if (plan.colors) {
      const src = plan.colors.source
      for (let start = 0; start < src.length; start += colChunkElems) {
        checkAbort()
        const chunk = src.slice(start, Math.min(src.length, start + colChunkElems))
        this._post({ type: "chunk", id, stream: "colors", data: chunk.buffer }, [chunk.buffer])
        sentBytes += chunk.byteLength
        chunkIndex++
        emitUpload(false)
        await yieldToMain()
      }
    }
    checkAbort()
    emitUpload(true)
    this._post({ type: "build-commit", id })
  }

  /** Filter the worker-retained base dataset; same semantics as filterPointCloud(base, categories). */
  async filter(params: any = {}, control: PointCloudWorkerControlOptions = {}) {
    if (this._disposed) throw new Error("PointCloudWorkerClient is disposed")
    const { onProgress, signal } = control || {}
    if (signal && signal.aborted) throw abortError()
    const raw = Array.isArray(params) ? params : (params && typeof params === "object" ? params.categories : params)
    let categories = null
    if (raw != null) {
      if (typeof raw === "number") categories = [raw]
      else if (typeof raw === "string" && raw === "all") categories = null
      else categories = Array.from(raw)
    }
    if (!this._usableWorker()) return this._filterOnMain(categories, onProgress, signal)

    const id = ++this._seq
    const p = this._track(id, "filter", onProgress, signal)
    if (p.settled) { p.promise.catch(() => {}); throw abortError() }
    p.emit({ phase: "prepare", fraction: 0 })
    if (p.settled) { p.promise.catch(() => {}); throw abortError() }
    try {
      this._post({ type: "filter", id, categories, opts: {} })
    } catch (err) {
      this._pending.delete(id)
      p.cleanup()
      if (!p.settled) p.reject(err)
      p.promise.catch(() => {})
      throw err
    }
    return p.promise
  }

  /** Tell the worker to drop its retained base dataset (and any in-flight chunk build). */
  async clear() {
    this._fallbackBase = null
    if (this._disposed || !this._usableWorker()) return
    const id = ++this._seq
    const p = this._track(id, "clear", null, null)
    try {
      this._post({ type: "clear", id })
    } catch (err) {
      this._pending.delete(id)
      p.cleanup()
      if (!p.settled) p.reject(err)
      p.promise.catch(() => {})
      throw err
    }
    await p.promise
  }

  /** Terminate the worker and release all references; idempotent. */
  dispose() {
    if (this._disposed) return
    this._disposed = true
    for (const p of [...this._pending.values()]) {
      p.cleanup()
      p.promise.catch(() => {})
      p.reject(new Error("PointCloudWorkerClient disposed"))
    }
    this._pending.clear()
    try { this.worker?.terminate?.() } catch { /* ignore */ }
    this.worker = null
    this._fallbackBase = null
  }
  terminate() { this.dispose() }

  // --------------------------------------------- main-thread fallback paths
  async _buildOnMain(input: any, opts: any, onProgress: any, signal: any) {
    if (signal && signal.aborted) throw abortError()
    let last = -1
    const emit = (p) => {
      let f = Number(p && p.fraction)
      if (!Number.isFinite(f)) f = 0
      f = clamp01(f)
      if (f < last) f = last
      last = f
      if (typeof onProgress === "function") {
        try { onProgress({ ...p, kind: "build", fraction: f }) } catch { /* ignore */ }
      }
    }
    emit({ phase: "prepare", fraction: 0 })
    const ds = buildPointCloud(input, { ...opts, onProgress: emit })
    this._fallbackBase = ds
    return ds
  }

  async _filterOnMain(categories: any, onProgress: any, signal: any) {
    if (signal && signal.aborted) throw abortError()
    if (!this._fallbackBase) throw new Error("PointCloudWorkerClient: no base dataset (worker unavailable and no main-thread build)")
    let last = -1
    const emit = (p) => {
      let f = clamp01(Number(p && p.fraction) || 0)
      if (f < last) f = last
      last = f
      if (typeof onProgress === "function") {
        try { onProgress({ ...p, kind: "filter", fraction: f }) } catch { /* ignore */ }
      }
    }
    emit({ phase: "prepare", fraction: 0 })
    return filterPointCloud(this._fallbackBase, categories, { onProgress: emit })
  }
}

export function createPointCloudWorkerClient(options?: PointCloudWorkerClientOptions) {
  return new PointCloudWorkerClient(options)
}

export default PointCloudWorkerClient
