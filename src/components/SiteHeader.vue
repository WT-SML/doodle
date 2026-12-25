<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue"
import { Sun, Moon, Globe, ChevronDown, Check } from "@lucide/vue"
import {
  GITHUB_URL,
  routeHref,
  setLang,
  t,
  toggleTheme,
  uiState,
  type Lang,
  type MessageKey,
  type Page,
} from "../ui-state"

const baseUrl = import.meta.env.BASE_URL
const langOpen = ref(false)
const langRef = ref<HTMLElement | null>(null)
const navItems: { key: Page; labelKey: MessageKey }[] = [
  { key: "home", labelKey: "nav.home" },
  { key: "docs", labelKey: "nav.docs" },
  { key: "changelog", labelKey: "nav.changelog" },
]

function pickLang(lang: Lang): void {
  setLang(lang)
  langOpen.value = false
}
function onDocPointerDown(e: PointerEvent): void {
  if (langOpen.value && langRef.value && !langRef.value.contains(e.target as Node | null)) langOpen.value = false
}
function onDocKeydown(e: KeyboardEvent): void {
  if (e.key === "Escape") langOpen.value = false
}

onMounted(() => {
  document.addEventListener("pointerdown", onDocPointerDown, true)
  document.addEventListener("keydown", onDocKeydown)
})
onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onDocPointerDown, true)
  document.removeEventListener("keydown", onDocKeydown)
})
</script>

<template>
  <header class="d2-top" :class="{ 'd2-light': uiState.theme === 'light' }">
    <div class="d2-top-left">
      <a class="d2-brand" :href="routeHref('home')" :aria-label="'Doodle · ' + t('nav.home')">
        <img class="d2-logo" :src="baseUrl + 'doodle-logo.svg'" alt="" aria-hidden="true" />
        <b>Doodle</b>
        <span class="d2-ver">v2.0.0</span>
      </a>
      <nav class="d2-nav" :aria-label="t('nav.label')">
        <a
          v-for="item in navItems"
          :key="item.key"
          class="d2-nav-link"
          :class="{ active: uiState.page === item.key }"
          :href="routeHref(item.key)"
          :aria-current="uiState.page === item.key ? 'page' : undefined"
        >
          {{ t(item.labelKey) }}
        </a>
      </nav>
    </div>

    <div class="d2-top-actions">
      <button
        class="d2-hdr-btn d2-hdr-icon"
        :data-tip="t(uiState.theme === 'light' ? 'theme.toDark' : 'theme.toLight')"
        :aria-label="t(uiState.theme === 'light' ? 'theme.toDark' : 'theme.toLight')"
        @click="toggleTheme"
      >
        <Moon v-if="uiState.theme === 'light'" :size="17" :stroke-width="1.8" />
        <Sun v-else :size="17" :stroke-width="1.8" />
      </button>
      <div ref="langRef" class="d2-lang-wrap">
        <button
          class="d2-hdr-btn d2-lang-btn"
          :class="{ open: langOpen }"
          :aria-expanded="langOpen"
          aria-haspopup="menu"
          :aria-label="t('header.language')"
          :data-tip="t('header.language')"
          @click="langOpen = !langOpen"
        >
          <Globe :size="16" :stroke-width="1.8" />
          <span>{{ uiState.lang === "zh" ? "中文" : "EN" }}</span>
          <ChevronDown :size="13" :stroke-width="2.2" class="d2-chev" />
        </button>
        <div v-if="langOpen" class="d2-lang-menu" role="menu" :aria-label="t('header.language')">
          <button
            class="d2-lang-option"
            :class="{ active: uiState.lang === 'zh' }"
            role="menuitemradio"
            :aria-checked="uiState.lang === 'zh'"
            @click="pickLang('zh')"
          >
            <span>{{ t("lang.zh") }}</span>
            <Check v-if="uiState.lang === 'zh'" :size="14" :stroke-width="2.2" />
          </button>
          <button
            class="d2-lang-option"
            :class="{ active: uiState.lang === 'en' }"
            role="menuitemradio"
            :aria-checked="uiState.lang === 'en'"
            @click="pickLang('en')"
          >
            <span>{{ t("lang.en") }}</span>
            <Check v-if="uiState.lang === 'en'" :size="14" :stroke-width="2.2" />
          </button>
        </div>
      </div>
      <a
        class="d2-hdr-btn d2-hdr-link"
        :href="GITHUB_URL"
        target="_blank"
        rel="noopener noreferrer"
        :aria-label="t('header.github')"
        :data-tip="t('header.github')"
      >
        <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
          <path
            fill="currentColor"
            d="M12 .5C5.73.5.5 5.73.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.23-1.28-5.23-5.7 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.1 11.1 0 0 1 5.8 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.43-2.69 5.41-5.25 5.69.41.35.78 1.05.78 2.12 0 1.53-.01 2.76-.01 3.14 0 .31.21.68.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.73 18.27.5 12 .5Z"
          />
        </svg>
        <span>GitHub</span>
      </a>
    </div>
  </header>
</template>

<style scoped>
.d2-top {
  position: sticky; top: 0; z-index: 50;
  height: 52px; flex-shrink: 0;
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 0 16px;
  border-bottom: 1px solid #202a38;
  background: #0e131b;
  color: #dbe3ef;
  font-family: Inter, "Segoe UI", "Microsoft YaHei", sans-serif;
}
.d2-top-left { display: flex; align-items: center; gap: 14px; min-width: 0; height: 100%; }
.d2-brand { display: flex; align-items: center; gap: 8px; color: inherit; text-decoration: none; flex-shrink: 0; }
.d2-logo {
  width: 34px; height: 34px; display: block; flex-shrink: 0;
  filter: drop-shadow(0 2px 8px rgba(72, 141, 255, 0.28));
}
.d2-brand b { font-size: 18px; font-weight: 650; letter-spacing: 0.2px; }
.d2-ver {
  padding: 1px 7px; border-radius: 999px; border: 1px solid #29405a;
  background: #152232; color: #9fc2dd; font-size: 10.5px; font-weight: 600;
  letter-spacing: 0.2px; font-variant-numeric: tabular-nums;
}
.d2-nav { display: flex; align-items: center; gap: 2px; height: 100%; margin-left: 4px; }
.d2-nav-link {
  position: relative; height: 100%; display: inline-flex; align-items: center;
  padding: 0 11px; color: #8ea2b8; text-decoration: none;
  font-size: 12.5px; font-weight: 550; letter-spacing: 0.15px; white-space: nowrap;
  transition: color 0.15s;
}
.d2-nav-link:hover { color: #dfeaf7; }
.d2-nav-link:focus-visible { outline: 2px solid #6fd5ff; outline-offset: -4px; border-radius: 6px; }
.d2-nav-link.active { color: #f0f8ff; }
.d2-nav-link.active::after {
  content: ""; position: absolute; left: 11px; right: 11px; bottom: 0; height: 2px;
  border-radius: 2px 2px 0 0;
  background: linear-gradient(90deg, #58e6ff, #8a9bff 58%, #ff8aa8);
}
.d2-top-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
.d2-hdr-btn {
  position: relative;
  box-sizing: border-box; height: 32px; padding: 0 10px; border-radius: 9px;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  border: 1px solid #26374b; background: #131d2a; color: #b7c8db;
  font: inherit; font-size: 11.5px; cursor: pointer; text-decoration: none; white-space: nowrap;
  transition: background 0.14s, border-color 0.14s, color 0.14s;
}
.d2-hdr-btn:hover { background: #1a2b3d; border-color: #456585; color: #f0f7ff; }
.d2-hdr-btn:focus-visible { outline: 2px solid #6fd5ff; outline-offset: 2px; }
.d2-hdr-icon { width: 32px; padding: 0; }
.d2-hdr-link { font-weight: 600; letter-spacing: 0.1px; }
.d2-hdr-link svg { display: block; }
.d2-lang-wrap { position: relative; display: flex; }
.d2-lang-btn { padding: 0 8px; }
.d2-lang-btn .d2-chev { opacity: 0.75; transition: transform 0.15s; }
.d2-lang-btn.open { background: #1c3246; border-color: #44688b; color: #f1f8ff; }
.d2-lang-btn.open .d2-chev { transform: rotate(180deg); }
.d2-lang-menu {
  position: absolute; top: calc(100% + 8px); right: 0; min-width: 136px; padding: 4px;
  border-radius: 11px; background: rgba(13, 20, 30, 0.98); border: 1px solid #2a3b50;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5); z-index: 40;
  display: flex; flex-direction: column; gap: 2px;
}
.d2-lang-option {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  height: 30px; padding: 0 8px; border: 0; border-radius: 7px; background: transparent;
  color: #b8c9db; font: inherit; font-size: 11.5px; cursor: pointer; text-align: left;
}
.d2-lang-option:hover { background: #1a2a3b; color: #f1f8ff; }
.d2-lang-option.active { background: #1c3a53; color: #e5f4ff; }
.d2-lang-option svg { color: #6fd5ff; flex-shrink: 0; }
.d2-hdr-btn::after {
  content: attr(data-tip);
  position: absolute; left: 50%; top: calc(100% + 9px); transform: translate(-50%, -4px);
  padding: 4px 8px; border-radius: 6px;
  background: #0b121c; border: 1px solid #2a3b50; color: #cfe0f3;
  font-size: 11px; font-weight: 400; line-height: 1.2; letter-spacing: 0; white-space: nowrap;
  opacity: 0; pointer-events: none;
  transition: opacity 0.12s ease, transform 0.12s ease;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
  z-index: 50;
}
.d2-hdr-btn:hover::after,
.d2-hdr-btn:focus-visible::after { opacity: 1; transform: translate(-50%, 0); }
.d2-lang-btn.open::after { opacity: 0; }

.d2-top.d2-light { background: #ffffff; border-bottom-color: #e1e8f0; color: #1b2a3a; }
.d2-top.d2-light .d2-ver { background: #eef4fb; border-color: #cfdbe8; color: #54708c; }
.d2-top.d2-light .d2-nav-link { color: #6a7d92; }
.d2-top.d2-light .d2-nav-link:hover { color: #203245; }
.d2-top.d2-light .d2-nav-link.active { color: #122335; }
.d2-top.d2-light .d2-nav-link:focus-visible { outline-color: #2484b8; }
.d2-top.d2-light .d2-hdr-btn { background: #ffffff; border-color: #ced9e5; color: #34485c; }
.d2-top.d2-light .d2-hdr-btn:hover { background: #f0f5fb; border-color: #9db7cf; color: #122335; }
.d2-top.d2-light .d2-hdr-btn:focus-visible { outline-color: #2484b8; }
.d2-top.d2-light .d2-hdr-btn::after {
  background: #ffffff; border-color: #c7d4e1; color: #2c4055;
  box-shadow: 0 6px 18px rgba(20, 42, 68, 0.16);
}
.d2-top.d2-light .d2-lang-btn.open { background: #e8f3fb; border-color: #7fb3d3; color: #0d4d72; }
.d2-top.d2-light .d2-lang-menu { background: #ffffff; border-color: #c9d6e3; box-shadow: 0 12px 30px rgba(20, 42, 68, 0.18); }
.d2-top.d2-light .d2-lang-option { color: #32465a; }
.d2-top.d2-light .d2-lang-option:hover { background: #f0f5fb; color: #122335; }
.d2-top.d2-light .d2-lang-option.active { background: #e5f2fc; color: #0d4d72; }
.d2-top.d2-light .d2-lang-option svg { color: #1a7fb2; }

@media (max-width: 960px) {
  .d2-top-left { gap: 6px; }
  .d2-nav-link { padding: 0 8px; font-size: 12px; }
  .d2-nav-link.active::after { left: 8px; right: 8px; }
  .d2-hdr-link span { display: none; }
  .d2-hdr-link { padding: 0 8px; }
}
</style>
