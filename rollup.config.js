import resolve from "@rollup/plugin-node-resolve"
import commonjs from "@rollup/plugin-commonjs"
import terser from "@rollup/plugin-terser"

// Doodle library bundle. Build: pnpm build-lib
// Two entries:
//   1) main ESM (doodle.js / doodle.min.js)
//   2) point-cloud module Worker emitted next to it (new URL('./point-cloud-worker.js', import.meta.url))
const main = {
  input: "doodle/main.js",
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
  plugins: [resolve({ browser: true }), commonjs()],
  onwarn(warning, warn) {
    // OSD / rbush ship a few harmless circular / eval-ish warnings when bundled.
    if (warning.code === "CIRCULAR_DEPENDENCY" || warning.code === "EVAL") return
    warn(warning)
  },
}

const worker = {
  input: "doodle/point-cloud-worker.js",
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
