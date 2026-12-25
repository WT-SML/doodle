import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

// GitHub Pages has no SPA fallback. Copy the built shell into each clean route
// so /doodle/docs and /doodle/changelog (and their trailing-slash forms) load
// the app directly; the client router takes over from the pathname.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const outDir = path.join(root, "docs")
const shell = path.join(outDir, "index.html")

if (!fs.existsSync(shell)) {
  console.error("[routes] docs/index.html not found — run vite build first")
  process.exit(1)
}

for (const route of ["docs", "changelog"]) {
  const dir = path.join(outDir, route)
  fs.mkdirSync(dir, { recursive: true })
  fs.copyFileSync(shell, path.join(dir, "index.html"))
}
fs.writeFileSync(path.join(outDir, ".nojekyll"), "")
console.log("[routes] wrote docs/docs/index.html and docs/changelog/index.html")
