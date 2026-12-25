import resolve from "@rollup/plugin-node-resolve"
import commonjs from "@rollup/plugin-commonjs"
import terser from "@rollup/plugin-terser"

// Doodle 2.0 library bundle. Build: pnpm build-doodle2
export default {
  input: "doodle2/main.js",
  output: [
    {
      file: "doodle2-dist/doodle2.js",
      format: "es",
      inlineDynamicImports: true,
    },
    {
      file: "doodle2-dist/doodle2.min.js",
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
