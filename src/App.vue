<script setup>
import { computed } from "vue"
import DoodleV2 from "~/doodle2.vue"
import DoodleV1 from "~/doodle.vue"
import { NMessageProvider } from "naive-ui"

// 2.0 is the default demo. The original 1.x demo stays available at ?legacy=1.
const useLegacy = computed(() => {
  try {
    return new URLSearchParams(window.location.search).get("legacy") === "1"
  } catch {
    return false
  }
})
const Page = computed(() => (useLegacy.value ? DoodleV1 : DoodleV2))
</script>

<template>
  <n-message-provider>
    <component :is="Page" />
  </n-message-provider>
</template>

<style lang="scss" scoped></style>
