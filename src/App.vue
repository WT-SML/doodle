<script setup>
import { computed } from "vue"
import DoodleV2 from "~/doodle2.vue"
import DoodleV1 from "~/doodle.vue"
import { NConfigProvider, NMessageProvider, darkTheme, zhCN, enUS, dateZhCN, dateEnUS } from "naive-ui"
import { uiState } from "./ui-state"

// 2.0 is the default demo. The original 1.x demo stays available at ?legacy=1.
const useLegacy = computed(() => {
  try {
    return new URLSearchParams(window.location.search).get("legacy") === "1"
  } catch {
    return false
  }
})
const Page = computed(() => (useLegacy.value ? DoodleV1 : DoodleV2))
const naiveTheme = computed(() => (uiState.theme === "dark" ? darkTheme : null))
const naiveLocale = computed(() => (uiState.lang === "en" ? enUS : zhCN))
const naiveDateLocale = computed(() => (uiState.lang === "en" ? dateEnUS : dateZhCN))
</script>

<template>
  <n-config-provider :theme="naiveTheme" :locale="naiveLocale" :date-locale="naiveDateLocale">
    <n-message-provider>
      <component :is="Page" />
    </n-message-provider>
  </n-config-provider>
</template>

<style lang="scss" scoped></style>
