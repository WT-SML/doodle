<script setup lang="ts">
import SiteHeader from "./SiteHeader.vue"
import { uiState } from "../ui-state"

defineSlots<{
  default?: () => unknown
}>()

const year = new Date().getFullYear()
</script>

<template>
  <div class="info-root" :class="{ 'info-light': uiState.theme === 'light' }">
    <SiteHeader />
    <div class="info-top-fade" aria-hidden="true"></div>
    <main class="info-main">
      <slot />
    </main>
    <footer class="info-foot">
      <div class="info-foot-inner">
        <span class="info-foot-brand"><b>Doodle</b> · v2.0.0</span>
        <span class="info-foot-copy">© {{ year }}</span>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.info-root {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  color-scheme: dark;
  background:
    radial-gradient(880px 420px at 10% -8%, rgba(88, 230, 255, 0.065), transparent 62%),
    radial-gradient(820px 420px at 94% 0%, rgba(177, 75, 181, 0.055), transparent 62%),
    #0c1016;
  color: #dbe3ef;
  font-family: Inter, "Segoe UI", "Microsoft YaHei", sans-serif;
}
.info-light {
  color-scheme: light;
  background:
    radial-gradient(880px 420px at 10% -8%, rgba(88, 180, 255, 0.12), transparent 62%),
    radial-gradient(820px 420px at 94% 0%, rgba(177, 120, 220, 0.08), transparent 62%),
    #eef2f7;
  color: #1b2a3a;
}
.info-main {
  flex: 1;
  width: 100%;
  max-width: 1160px;
  margin: 0 auto;
  padding: 34px 28px 72px;
  box-sizing: border-box;
}
.info-foot { border-top: 1px solid #1b2634; background: #0b1119; color: #6f8298; font-size: 11px; }
.info-foot-inner {
  max-width: 1160px; margin: 0 auto; padding: 16px 28px;
  display: flex; align-items: center; justify-content: space-between; gap: 12px 20px; flex-wrap: wrap;
  box-sizing: border-box;
}
.info-foot-brand b { color: #c9d8e8; font-weight: 650; letter-spacing: 0.2px; }
.info-foot-copy { color: #5f7186; font-variant-numeric: tabular-nums; }
.info-light .info-foot { background: #ffffff; border-top-color: #e1e8f0; color: #65798e; }
.info-light .info-foot-brand b { color: #1b2a3a; }
.info-light .info-foot-copy { color: #899aab; }
.info-top-fade {
  position: fixed; left: 0; right: 0; top: 52px; height: 30px;
  pointer-events: none; z-index: 49;
  background: linear-gradient(180deg, #0c1016 0%, rgba(12, 16, 22, 0.92) 28%, rgba(12, 16, 22, 0) 100%);
}
.info-light .info-top-fade {
  background: linear-gradient(180deg, #eef2f7 0%, rgba(238, 242, 247, 0.92) 28%, rgba(238, 242, 247, 0) 100%);
}

@media (max-width: 760px) {
  .info-main { padding: 24px 16px 52px; }
  .info-foot-inner { padding: 14px 16px; }
}
</style>
