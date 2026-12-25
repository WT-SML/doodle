<script setup lang="ts">
import { computed } from "vue"
import { Sparkles } from "@lucide/vue"
import InfoLayout from "../components/InfoLayout.vue"
import { changelogContent, type ChangelogContent } from "../content/changelog"
import { uiState } from "../ui-state"

const content = computed<ChangelogContent>(() => changelogContent[uiState.lang] || changelogContent.zh)
</script>

<template>
  <InfoLayout>
    <section class="cl-hero">
      <h1>{{ content.title }}</h1>
    </section>

    <div class="cl-timeline">
      <article v-for="(entry, i) in content.entries" :key="entry.version" class="cl-entry">
        <div class="cl-rail"><span class="cl-dot" :class="{ latest: i === 0 }"></span></div>
        <div class="cl-card">
          <div class="cl-version-row">
            <span class="cl-version">{{ entry.version }}</span>
            <span class="cl-badge" :class="{ latest: i === 0 }">
              <Sparkles v-if="i === 0" :size="11" :stroke-width="2.1" />
              {{ i === 0 ? content.latest : entry.badge }}
            </span>
            <span class="cl-date">{{ entry.date }}</span>
          </div>
          <h2>{{ entry.title }}</h2>
          <p class="cl-summary">{{ entry.summary }}</p>
          <div class="cl-groups">
            <div v-for="g in entry.groups" :key="g.label" class="cl-group">
              <div class="cl-group-label"><span class="cl-group-bar"></span>{{ g.label }}</div>
              <ul>
                <li v-for="item in g.items" :key="item">{{ item }}</li>
              </ul>
            </div>
          </div>
        </div>
      </article>
    </div>
  </InfoLayout>
</template>

<style scoped>
.cl-hero { padding: 16px 2px 28px; max-width: 760px; }
.cl-hero h1 {
  margin: 0; font-size: 30px; line-height: 1.2;
  letter-spacing: -0.6px; color: #f1f8ff; font-weight: 700;
}

.cl-timeline { display: flex; flex-direction: column; gap: 16px; }
.cl-entry { display: grid; grid-template-columns: 26px minmax(0, 1fr); gap: 14px; }
.cl-rail { position: relative; display: flex; justify-content: center; }
.cl-rail::before {
  content: ""; position: absolute; left: 50%; top: 0; bottom: 0; width: 1px;
  transform: translateX(-50%); background: #26384b;
}
.cl-rail::after {
  content: ""; position: absolute; left: 50%; top: 100%; width: 1px; height: 16px;
  transform: translateX(-50%); background: #26384b;
}
.cl-entry:first-child .cl-rail::before { top: 26px; }
.cl-entry:last-child .cl-rail::before { bottom: calc(100% - 26px); }
.cl-entry:last-child .cl-rail::after { display: none; }
.cl-dot {
  position: relative; z-index: 1; width: 9px; height: 9px; border-radius: 50%;
  margin-top: 20px; background: #33485f; border: 2px solid #0c1016;
  box-shadow: 0 0 0 3px rgba(51, 72, 95, 0.25);
}
.cl-dot.latest {
  background: #63dcff;
  box-shadow: 0 0 0 4px rgba(99, 220, 255, 0.14), 0 0 16px rgba(99, 220, 255, 0.45);
}
.cl-card {
  border: 1px solid #1c2b3d; border-radius: 14px;
  background: rgba(13, 20, 30, 0.62); backdrop-filter: blur(12px);
  padding: 18px 20px 17px;
}
.cl-version-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.cl-version {
  font-family: "JetBrains Mono", Consolas, monospace; font-size: 13px;
  font-weight: 650; color: #eaf6ff; letter-spacing: 0.1px;
}
.cl-badge {
  display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 7px;
  border-radius: 999px; border: 1px solid #2a3c50; background: #142131;
  color: #9ab0c7; font-size: 9.5px; font-weight: 600; letter-spacing: 0.3px;
}
.cl-badge.latest {
  border-color: rgba(107, 214, 255, 0.42);
  background: linear-gradient(135deg, rgba(88, 230, 255, 0.16), rgba(177, 75, 181, 0.16));
  color: #9de9ff;
}
.cl-date { margin-left: auto; font-size: 10.5px; color: #6f849a; font-variant-numeric: tabular-nums; }
.cl-card h2 { margin: 9px 0 4px; font-size: 19px; font-weight: 650; color: #eef6ff; letter-spacing: -0.2px; }
.cl-summary { margin: 0; font-size: 12.5px; line-height: 1.65; color: #93a9c0; }
.cl-groups {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 15px 24px;
  margin-top: 15px; padding-top: 14px; border-top: 1px solid #1a2838;
}
.cl-group-label {
  display: flex; align-items: center; gap: 6px;
  font-size: 11px; font-weight: 650; letter-spacing: 0.5px; color: #a9c0d7; margin-bottom: 6px;
}
.cl-group-bar {
  width: 3px; height: 10px; border-radius: 2px; flex-shrink: 0;
  background: linear-gradient(180deg, #58e6ff, #8a9bff 58%, #ff8aa8);
}
.cl-group ul { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 5px; }
.cl-group li {
  position: relative; padding-left: 11px; font-size: 11.5px; line-height: 1.68; color: #8ca2b8;
}
.cl-group li::before {
  content: ""; position: absolute; left: 1px; top: 7px; width: 3px; height: 3px;
  border-radius: 50%; background: #4e6a84;
}

.info-light .cl-hero h1 { color: #102132; }
.info-light .cl-rail::before,
.info-light .cl-rail::after { background: #c9d6e3; }
.info-light .cl-dot { background: #9fb4c8; border-color: #eef2f7; box-shadow: 0 0 0 3px rgba(159, 180, 200, 0.24); }
.info-light .cl-dot.latest { background: #1596c8; box-shadow: 0 0 0 4px rgba(21, 150, 200, 0.14), 0 0 16px rgba(21, 150, 200, 0.28); }
.info-light .cl-card { border-color: #dbe4ee; background: rgba(255, 255, 255, 0.82); }
.info-light .cl-version { color: #162c41; }
.info-light .cl-badge { border-color: #d3dee9; background: #f1f6fb; color: #60758a; }
.info-light .cl-badge.latest { border-color: #b5dcef; background: #e9f6fd; color: #126d95; }
.info-light .cl-date { color: #75889b; }
.info-light .cl-card h2 { color: #152b40; }
.info-light .cl-summary { color: #52677c; }
.info-light .cl-groups { border-top-color: #e1e9f1; }
.info-light .cl-group-label { color: #465c72; }
.info-light .cl-group li { color: #5b6f83; }
.info-light .cl-group li::before { background: #9db3c7; }

@media (max-width: 760px) {
  .cl-groups { grid-template-columns: 1fr; }
  .cl-card { padding: 15px 14px; }
  .cl-entry { grid-template-columns: 16px minmax(0, 1fr); gap: 10px; }
  .cl-hero h1 { font-size: 30px; }
}
</style>
