import { reactive } from "vue"
import { translate } from "./i18n"

export const GITHUB_URL = "https://github.com/WT-SML/doodle"

const BASE = import.meta.env.BASE_URL || "/"

function normalizedBase() {
  return BASE.endsWith("/") ? BASE : BASE + "/"
}

/** Clean history-mode path for a page, e.g. /doodle/docs. */
export function routeHref(page) {
  const base = normalizedBase()
  return !page || page === "home" ? base : `${base}${page}`
}

/** Returns "home" | "docs" | "changelog" | null for the current pathname. */
export function pageFromPath(pathname) {
  const base = normalizedBase()
  let rest = String(pathname || "")
  if (rest.startsWith(base)) rest = rest.slice(base.length)
  else if (base !== "/" && rest + "/" === base) rest = ""
  else if (base !== "/") return null
  rest = rest.replace(/^\/+|\/+$/g, "").replace(/\/index\.html$/, "")
  if (rest === "docs" || rest === "docs/index.html") return "docs"
  if (rest === "changelog" || rest === "changelog/index.html") return "changelog"
  if (rest === "" || rest === "index.html") return "home"
  return null
}

function readStored(key) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

// Theme always starts dark (not persisted). Language keeps the visitor's last choice.
export const uiState = reactive({
  theme: "dark",
  lang: readStored("doodle-lang") === "en" ? "en" : "zh",
  page: (typeof window !== "undefined" && pageFromPath(window.location.pathname)) || "home",
})

export function syncPageFromLocation() {
  uiState.page = (typeof window !== "undefined" && pageFromPath(window.location.pathname)) || "home"
}

export function t(key, params) {
  return translate(uiState.lang, key, params)
}

export function toggleTheme() {
  uiState.theme = uiState.theme === "dark" ? "light" : "dark"
}

export function setLang(lang) {
  if (lang !== "zh" && lang !== "en") return
  uiState.lang = lang
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en"
  try {
    localStorage.setItem("doodle-lang", lang)
  } catch {
    /* ignore */
  }
}
