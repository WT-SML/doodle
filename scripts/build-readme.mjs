// Generate the user-facing READMEs (root + npm package) from the DocsPage content.
// Run: pnpm build:readme   (also runs as part of `pnpm build`)
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { docsContent } from "../src/content/docs.js"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const NPM_URL = "https://www.npmjs.com/package/@wtsml/doodle"
const GITHUB_URL = "https://github.com/WT-SML/doodle"
const DOCS_URL = "https://wt-sml.github.io/doodle/docs/"
const DEMO_URL = "https://wt-sml.github.io/doodle/"
const ISSUES_URL = "https://github.com/WT-SML/doodle/issues"
const AUTHOR = "[红叶](https://github.com/WT-SML)"

const slug = (text) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[`*_~]/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-")

const fence = (lang, code) => "```" + lang + "\n" + code + "\n```"

const cell = (text) =>
  String(text)
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, "<br>")

const inlineCode = (text) => "`" + String(text).replace(/`/g, "\\`") + "`"

function table(headers, rows) {
  const out = [
    "| " + headers.map(cell).join(" | ") + " |",
    "| " + headers.map(() => "---").join(" | ") + " |",
  ]
  for (const row of rows) out.push("| " + row.map(cell).join(" | ") + " |")
  return out.join("\n")
}

function bullets(items) {
  return items.map((item) => "- " + item).join("\n")
}

function blockquote(text) {
  return "> " + text
}

const SECTION_ORDER = ["quickstart", "config", "shapes", "cloud", "events", "performance", "testing", "limits", "faq"]

function buildReadme(lang) {
  const c = docsContent[lang]
  const zh = lang === "zh"
  const L = zh
    ? {
        install: "从 npm 安装",
        installColon: "：",
        contribution: `贡献：${AUTHOR} — Doodle 作者与主要开发者`,
        links: `[在线文档](${DOCS_URL}) · [在线 Demo](${DEMO_URL}) · [GitHub](${GITHUB_URL}) · [English README](./README.en.md)`,
        toc: c.tocTitle,
        methodCols: ["方法", "说明"],
        fieldCols: ["字段", "说明"],
        cardSep: "：",
        footerNote: `MIT License · © 2026 红叶`,
      }
    : {
        install: "Install from npm",
        installColon: ":",
        contribution: `Contribution: ${AUTHOR} — author and primary developer of Doodle`,
        links: `[Documentation](${DOCS_URL}) · [Live demo](${DEMO_URL}) · [GitHub](${GITHUB_URL}) · [中文 README](./README.md)`,
        toc: c.tocTitle,
        methodCols: ["Method", "Description"],
        fieldCols: ["Field", "Description"],
        cardSep: ": ",
        footerNote: `MIT License · © 2026 红叶`,
      }

  const parts = []
  parts.push(`# Doodle ${zh ? "开发者文档" : "Developer Docs"}`)
  parts.push("")
  parts.push(c.lead)
  parts.push("")
  parts.push(`> ${L.contribution}`)
  parts.push("")
  parts.push(`[![npm version](https://img.shields.io/npm/v/@wtsml/doodle.svg)](${NPM_URL}) [![license](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE) [![types](https://img.shields.io/badge/types-TypeScript-3178c6.svg)](https://www.typescriptlang.org/)`)
  parts.push("")
  parts.push(L.links)
  parts.push("")
  parts.push(L.install + L.installColon)
  parts.push("")
  parts.push(fence("bash", "npm install @wtsml/doodle openseadragon"))
  parts.push("")
  parts.push(`## ${L.toc}`)
  parts.push("")
  for (const id of SECTION_ORDER) parts.push(`- [${c[id].title}](#${slug(c[id].title)})`)
  parts.push("")

  // quickstart
  {
    const s = c.quickstart
    parts.push(`## ${s.title}`, "", s.lead, "")
    s.steps.forEach((step, i) => {
      parts.push(`### ${i + 1}. ${step.title}`, "")
      if (step.text) parts.push(step.text, "")
      const langFor = i === 0 ? "bash" : "js"
      parts.push(fence(langFor, step.code), "")
    })
    parts.push(blockquote(s.note), "")
  }

  // config
  {
    const s = c.config
    parts.push(`## ${s.title}`, "", s.lead, "")
    parts.push(table(s.cols, s.rows.map((r) => [inlineCode(r.name), inlineCode(r.def), r.desc])), "")
    parts.push(blockquote(s.note), "")
  }

  // shapes
  {
    const s = c.shapes
    parts.push(`## ${s.title}`, "", s.lead, "")
    parts.push(`### ${s.exampleTitle}`, "", fence("js", s.example), "")
    parts.push(`### ${s.typeTitle}`, "")
    parts.push(table(s.typeCols, s.types.map((t) => [inlineCode(t.type), inlineCode(t.pos)])), "")
    parts.push(`### ${s.fieldsTitle}`, "")
    parts.push(table(L.fieldCols, s.fields.map((f) => [inlineCode(f.name), f.desc])), "")
    parts.push(`### ${s.methodsTitle}`, "")
    parts.push(table(L.methodCols, s.methods.map((m) => [inlineCode(m.name), m.desc])), "")
    parts.push(`### ${s.notesTitle}`, "", bullets(s.notes), "")
  }

  // cloud
  {
    const s = c.cloud
    parts.push(`## ${s.title}`, "", s.lead, "")
    parts.push(`### ${s.exampleTitle}`, "", fence("js", s.example), "")
    parts.push(`### ${s.inputTitle}`, "", bullets(s.inputs), "")
    parts.push(`### ${s.methodsTitle}`, "")
    parts.push(table(L.methodCols, s.methods.map((m) => [inlineCode(m.name), m.desc])), "")
    parts.push(`### ${s.filterTitle}`, "", fence("js", s.filterCode), "")
    parts.push(`### ${s.queryTitle}`, "", fence("js", s.queryCode), "")
    parts.push(blockquote(s.note), "")
    parts.push(`### ${s.notesTitle}`, "", bullets(s.notes), "")
  }

  // events
  {
    const s = c.events
    parts.push(`## ${s.title}`, "", s.lead, "")
    parts.push(table(s.cols, s.rows.map((r) => [inlineCode(r.name), r.desc])), "")
    parts.push(blockquote(s.note), "")
  }

  // performance
  {
    const s = c.performance
    parts.push(`## ${s.title}`, "", s.lead, "")
    parts.push(bullets(s.cards.map((card) => `**${card.title}**${L.cardSep}${card.text}`)), "")
    parts.push(blockquote(s.note), "")
  }

  // testing
  {
    const s = c.testing
    parts.push(`## ${s.title}`, "", s.lead, "")
    parts.push(`### ${s.codeTitle}`, "", fence("bash", s.code), "")
    parts.push(bullets(s.notes), "")
  }

  // limits
  {
    const s = c.limits
    parts.push(`## ${s.title}`, "", s.lead, "")
    parts.push(bullets(s.items.map((it) => `**${it.title}**${L.cardSep}${it.text}`)), "")
  }

  // faq
  {
    const s = c.faq
    parts.push(`## ${s.title}`, "")
    for (const it of s.items) parts.push(`### ${it.q}`, "", it.a, "")
  }

  parts.push("---", "")
  parts.push(`**${L.contribution}**`, "")
  parts.push(L.links)
  parts.push("")
  parts.push(L.footerNote)
  parts.push("")
  return parts.join("\n").replace(/\n{3,}/g, "\n\n")
}

const zh = buildReadme("zh")
const en = buildReadme("en")

writeFileSync(path.join(ROOT, "README.md"), zh)
writeFileSync(path.join(ROOT, "README.en.md"), en)
mkdirSync(path.join(ROOT, "doodle-dist"), { recursive: true })
writeFileSync(path.join(ROOT, "doodle-dist", "README.md"), zh)
writeFileSync(path.join(ROOT, "doodle-dist", "README.en.md"), en)
for (const file of ["LICENSE", "THIRD_PARTY_NOTICES.md"]) {
  copyFileSync(path.join(ROOT, file), path.join(ROOT, "doodle-dist", file))
}

console.log("[readme] wrote README.md, README.en.md and sync'd package docs (doodle-dist/)")
