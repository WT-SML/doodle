<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch } from "vue"
import Doodle from "~/doodle.vue"
import DocsPage from "~/pages/DocsPage.vue"
import ChangelogPage from "~/pages/ChangelogPage.vue"
import { NConfigProvider, NMessageProvider, darkTheme, zhCN, enUS, dateZhCN, dateEnUS } from "naive-ui"
import { pageFromPath, routeHref, syncPageFromLocation, t, uiState, type Page } from "./ui-state"

const naiveTheme = computed(() => (uiState.theme === "dark" ? darkTheme : null))
const naiveLocale = computed(() => (uiState.lang === "en" ? enUS : zhCN))
const naiveDateLocale = computed(() => (uiState.lang === "en" ? dateEnUS : dateZhCN))
const pageTitle = computed(() => {
  if (uiState.page === "docs") return t("meta.docs")
  if (uiState.page === "changelog") return t("meta.changelog")
  return "Doodle"
})

function normalizeLocation(): void {
  const url = new URL(window.location.href)
  let changed = false
  if (url.searchParams.has("legacy")) {
    url.searchParams.delete("legacy")
    changed = true
  }
  if (url.hash) {
    const raw = url.hash.replace(/^#\/?/, "").split("?")[0]
    if (raw === "" || raw === "docs" || raw === "changelog") {
      const page: Page = raw === "docs" || raw === "changelog" ? raw : "home"
      url.pathname = routeHref(page)
      url.hash = ""
      changed = true
    }
  }
  if (changed) window.history.replaceState(null, "", url.pathname + url.search)
}

function onDocumentClick(e: MouseEvent): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  const anchor = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null
  if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) return
  const url = new URL(anchor.href, window.location.href)
  if (url.origin !== window.location.origin) return
  const page = pageFromPath(url.pathname)
  if (!page) return
  e.preventDefault()
  if (url.pathname !== window.location.pathname || url.search !== window.location.search) {
    window.history.pushState(null, "", url.pathname + url.search)
    syncPageFromLocation()
  }
  window.scrollTo(0, 0)
}

function onPopState(): void {
  syncPageFromLocation()
}

watch(pageTitle, (title: string) => {
  document.title = title
}, { immediate: true })
watch(() => uiState.page, () => {
  window.scrollTo(0, 0)
})

onMounted(() => {
  normalizeLocation()
  syncPageFromLocation()
  window.addEventListener("popstate", onPopState)
  document.addEventListener("click", onDocumentClick)
})
onBeforeUnmount(() => {
  window.removeEventListener("popstate", onPopState)
  document.removeEventListener("click", onDocumentClick)
})
</script>

<template>
  <n-config-provider :theme="naiveTheme" :locale="naiveLocale" :date-locale="naiveDateLocale">
    <n-message-provider>
      <DocsPage v-if="uiState.page === 'docs'" />
      <ChangelogPage v-else-if="uiState.page === 'changelog'" />
      <Doodle v-else />
    </n-message-provider>
  </n-config-provider>
</template>

<style lang="scss" scoped></style>
