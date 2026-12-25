import { reactive } from "vue"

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
})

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
