// Small, dependency-free deep clone for the plain-data objects Doodle passes
// around (shapes, anchors, public callback payloads, the demo's OSD config).
// Replaces lodash.cloneDeep, whose CJS default import pulled the whole library
// (~71 KB minified) into the bundle just for this one helper.

const propertyIsEnumerable = Object.prototype.propertyIsEnumerable

/**
 * Deep-clone arrays, plain objects and common built-ins (Date, RegExp, Map,
 * Set, ArrayBuffer, typed arrays), preserving shared references and cycles.
 * Functions, symbols and primitives are returned as-is. Accessor properties are
 * evaluated and copied as values. Extra own properties attached to built-in
 * instances are not copied (shapes are plain objects/arrays in practice).
 */
export function cloneDeep<T>(value: T): T {
  return cloneValue(value, new WeakMap())
}

function cloneValue(value: any, seen: WeakMap<object, any>): any {
  if (value === null || typeof value !== "object") return value

  const cached = seen.get(value)
  if (cached !== undefined) return cached

  if (Array.isArray(value)) {
    const out: any[] = new Array(value.length)
    seen.set(value, out)
    for (let i = 0; i < value.length; i++) out[i] = cloneValue(value[i], seen)
    return out
  }

  if (value instanceof Date) {
    const out = new Date(value.getTime())
    seen.set(value, out)
    return out
  }

  if (value instanceof RegExp) {
    const out = new RegExp(value.source, value.flags)
    out.lastIndex = value.lastIndex
    seen.set(value, out)
    return out
  }

  if (value instanceof Map) {
    // lodash keeps Map keys by reference and clones values; mirror that here.
    const out = new Map()
    seen.set(value, out)
    for (const [key, item] of value) out.set(key, cloneValue(item, seen))
    return out
  }

  if (value instanceof Set) {
    const out = new Set()
    seen.set(value, out)
    for (const item of value) out.add(cloneValue(item, seen))
    return out
  }

  if (ArrayBuffer.isView(value)) {
    let buffer = seen.get(value.buffer)
    if (buffer === undefined) {
      buffer = value.buffer.slice(0)
      seen.set(value.buffer, buffer)
    }
    const out =
      value instanceof DataView
        ? new DataView(buffer, value.byteOffset, value.byteLength)
        : new (value.constructor as new (buffer: ArrayBufferLike, byteOffset: number, length: number) => any)(
            buffer,
            value.byteOffset,
            (value as any).length,
          )
    seen.set(value, out)
    return out
  }

  if (value instanceof ArrayBuffer) {
    const out = value.slice(0)
    seen.set(value, out)
    return out
  }

  const out = Object.create(Object.getPrototypeOf(value))
  seen.set(value, out)
  for (const key of Object.keys(value)) {
    const cloned = cloneValue(value[key], seen)
    // Plain assignment to an own "__proto__" key (e.g. from JSON.parse) would
    // mutate the clone's prototype instead of copying the property.
    if (key === "__proto__") {
      Object.defineProperty(out, key, { value: cloned, enumerable: true, writable: true, configurable: true })
    } else {
      out[key] = cloned
    }
  }
  for (const key of Object.getOwnPropertySymbols(value)) {
    if (propertyIsEnumerable.call(value, key)) out[key] = cloneValue(value[key], seen)
  }
  return out
}
