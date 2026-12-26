import resolve from "@rollup/plugin-node-resolve"
import commonjs from "@rollup/plugin-commonjs"
import terser from "@rollup/plugin-terser"

// Doodle library bundle. Build: pnpm build-lib
// Three outputs:
//   1) lean main ESM (doodle.js / doodle.min.js) — OpenSeadragon external
//   2) standalone CDN ESM (doodle.standalone.min.js) — OpenSeadragon inlined
//   3) point-cloud module Worker emitted next to them (new URL('./point-cloud-worker.js', import.meta.url))
//
// The TS source references `./point-cloud-worker.ts` so Vite can bundle the
// worker during the demo build. Compiled bundles must point at the emitted
// `point-cloud-worker.js` next to them, so rewrite that URL before bundling.
//
// OpenSeadragon is a peer dependency (`openseadragon`), so keep it external:
// bundling it duplicated ~275 KB minified in every consumer and inside the
// library. Bundler consumers use the lean main build. Direct browser/CDN use
// (no bundler or import map) can load the standalone build, which inlines OSD.
const external = ["openseadragon"]

const onwarn = (warning, warn) => {
  // rbush / quickselect (and OSD in the standalone build) emit a few harmless
  // circular / eval-ish warnings when bundled.
  if (warning.code === "CIRCULAR_DEPENDENCY" || warning.code === "EVAL") return
  warn(warning)
}

const workerUrlForDist = {
  name: "doodle-worker-url-for-dist",
  transform(code, id) {
    if (!id.endsWith("point-cloud-worker-client.js")) return null
    return code.replaceAll("./point-cloud-worker.ts", "./point-cloud-worker.js")
  },
}

const main = {
  input: ".build-lib/main.js",
  output: [
    {
      file: "doodle-dist/doodle.js",
      format: "es",
      inlineDynamicImports: true,
    },
    {
      file: "doodle-dist/doodle.min.js",
      format: "es",
      inlineDynamicImports: true,
      plugins: [terser()],
    },
  ],
  external,
  plugins: [workerUrlForDist, resolve({ browser: true }), commonjs()],
  onwarn,
}

// CDN / no-bundler fallback: same public API as the lean main build, with
// OpenSeadragon inlined so the file has no bare-specifier imports.
const standalone = {
  input: ".build-lib/main.js",
  output: {
    file: "doodle-dist/doodle.standalone.min.js",
    format: "es",
    inlineDynamicImports: true,
    plugins: [terser()],
  },
  plugins: [workerUrlForDist, resolve({ browser: true }), commonjs()],
  onwarn,
}

const worker = {
  input: ".build-lib/point-cloud-worker.js",
  output: {
    file: "doodle-dist/point-cloud-worker.js",
    format: "es",
    inlineDynamicImports: true,
    plugins: [terser()],
  },
  external,
  plugins: [resolve({ browser: true }), commonjs()],
  onwarn,
}

export default [main, standalone, worker]
