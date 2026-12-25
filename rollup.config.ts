import resolve from "@rollup/plugin-node-resolve"
import commonjs from "@rollup/plugin-commonjs"
import terser from "@rollup/plugin-terser"

// Doodle library bundle. Build: pnpm build-lib
// Two entries:
//   1) main ESM (doodle.js / doodle.min.js)
//   2) point-cloud module Worker emitted next to it (new URL('./point-cloud-worker.js', import.meta.url))
//
// The TS source references `./point-cloud-worker.ts` so Vite can bundle the
// worker during the demo build. Compiled bundles must point at the emitted
// `point-cloud-worker.js` next to them, so rewrite that URL before bundling.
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
  plugins: [workerUrlForDist, resolve({ browser: true }), commonjs()],
  onwarn(warning, warn) {
    // OSD / rbush ship a few harmless circular / eval-ish warnings when bundled.
    if (warning.code === "CIRCULAR_DEPENDENCY" || warning.code === "EVAL") return
    warn(warning)
  },
}

const worker = {
  input: ".build-lib/point-cloud-worker.js",
  output: {
    file: "doodle-dist/point-cloud-worker.js",
    format: "es",
    inlineDynamicImports: true,
    plugins: [terser()],
  },
  plugins: [resolve({ browser: true }), commonjs()],
  onwarn(warning, warn) {
    if (warning.code === "CIRCULAR_DEPENDENCY" || warning.code === "EVAL") return
    warn(warning)
  },
}

export default [main, worker]
