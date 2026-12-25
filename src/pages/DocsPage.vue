<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue"
import {
  ChevronDown,
  Cloud,
  FileCode2,
  HelpCircle,
  Lightbulb,
  Radio,
  Rocket,
  Settings2,
  Shapes,
  TriangleAlert,
  Zap,
  type LucideIcon,
} from "@lucide/vue"
import InfoLayout from "../components/InfoLayout.vue"
import { docsContent, type DocsContent } from "../content/docs"
import { uiState } from "../ui-state"

const content = computed<DocsContent>(() => docsContent[uiState.lang] || docsContent.zh)
const sectionIds = ["quickstart", "config", "shapes", "cloud", "events", "performance", "testing", "limits", "faq"] as const
type DocsSectionId = (typeof sectionIds)[number]
const sectionIcons: Record<DocsSectionId, LucideIcon> = {
  quickstart: Rocket,
  config: Settings2,
  shapes: Shapes,
  cloud: Cloud,
  events: Radio,
  performance: Zap,
  testing: FileCode2,
  limits: TriangleAlert,
  faq: HelpCircle,
}
const activeId = ref<DocsSectionId>("quickstart")

function scrollTo(id: DocsSectionId): void {
  activeId.value = id
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" })
}
function onScroll(): void {
  let current: DocsSectionId = sectionIds[0]
  for (const id of sectionIds) {
    const el = document.getElementById(id)
    if (el && el.getBoundingClientRect().top <= 108) current = id
  }
  activeId.value = current
}
onMounted(() => {
  window.addEventListener("scroll", onScroll, { passive: true })
  nextTick(onScroll)
})
onBeforeUnmount(() => window.removeEventListener("scroll", onScroll))
</script>

<template>
  <InfoLayout>
    <section class="doc-hero">
      <h1>{{ content.title }}</h1>
      <p class="doc-lead">{{ content.lead }}</p>
    </section>

    <div class="doc-layout">
      <aside class="doc-toc" :aria-label="content.tocTitle">
        <div class="doc-toc-title">{{ content.tocTitle }}</div>
        <button
          v-for="id in sectionIds"
          :key="id"
          class="doc-toc-link"
          :class="{ active: activeId === id }"
          type="button"
          @click="scrollTo(id)"
        >
          <span class="doc-toc-dot"></span>{{ content[id].title }}
        </button>
      </aside>

      <div class="doc-body">
        <section id="quickstart" class="doc-section">
          <div class="doc-h">
            <span class="doc-h-icon"><component :is="sectionIcons.quickstart" :size="16" :stroke-width="1.9" /></span>
            <h2>{{ content.quickstart.title }}</h2>
          </div>
          <p class="doc-p">{{ content.quickstart.lead }}</p>
          <div class="doc-code-stack">
            <div v-for="(step, i) in content.quickstart.steps" :key="step.title" class="doc-code-card">
              <div class="doc-code-head">
                <span class="doc-step-no">{{ i + 1 }}</span>
                <b>{{ step.title }}</b>
              </div>
              <p v-if="step.text" class="doc-code-note">{{ step.text }}</p>
              <pre class="doc-code"><code>{{ step.code }}</code></pre>
            </div>
          </div>
          <div class="doc-tip" style="margin-top: 9px">
            <Lightbulb :size="15" :stroke-width="1.9" />
            <span>{{ content.quickstart.note }}</span>
          </div>
        </section>

        <section id="config" class="doc-section">
          <div class="doc-h">
            <span class="doc-h-icon"><component :is="sectionIcons.config" :size="16" :stroke-width="1.9" /></span>
            <h2>{{ content.config.title }}</h2>
          </div>
          <p class="doc-p">{{ content.config.lead }}</p>
          <div class="doc-table-wrap">
            <table class="doc-table">
              <thead>
                <tr>
                  <th v-for="c in content.config.cols" :key="c">{{ c }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in content.config.rows" :key="row.name">
                  <td><code>{{ row.name }}</code></td>
                  <td><code class="doc-default">{{ row.def }}</code></td>
                  <td>{{ row.desc }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="doc-tip">
            <Lightbulb :size="15" :stroke-width="1.9" />
            <span>{{ content.config.note }}</span>
          </div>
        </section>

        <section id="shapes" class="doc-section">
          <div class="doc-h">
            <span class="doc-h-icon"><component :is="sectionIcons.shapes" :size="16" :stroke-width="1.9" /></span>
            <h2>{{ content.shapes.title }}</h2>
          </div>
          <p class="doc-p">{{ content.shapes.lead }}</p>
          <div class="doc-code-card">
            <div class="doc-code-head">
              <span class="doc-code-tag">JS</span>
              <b>{{ content.shapes.exampleTitle }}</b>
            </div>
            <pre class="doc-code"><code>{{ content.shapes.example }}</code></pre>
          </div>
          <div class="doc-subhead">{{ content.shapes.typeTitle }}</div>
          <div class="doc-table-wrap">
            <table class="doc-table">
              <thead>
                <tr>
                  <th v-for="c in content.shapes.typeCols" :key="c">{{ c }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in content.shapes.types" :key="row.type">
                  <td><code>{{ row.type }}</code></td>
                  <td><code class="doc-default">{{ row.pos }}</code></td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="doc-subhead">{{ content.shapes.fieldsTitle }}</div>
          <div class="doc-table-wrap">
            <table class="doc-table">
              <tbody>
                <tr v-for="f in content.shapes.fields" :key="f.name">
                  <td><code>{{ f.name }}</code></td>
                  <td>{{ f.desc }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="doc-subhead">{{ content.shapes.methodsTitle }}</div>
          <div class="doc-table-wrap">
            <table class="doc-table">
              <tbody>
                <tr v-for="m in content.shapes.methods" :key="m.name">
                  <td><code>{{ m.name }}</code></td>
                  <td>{{ m.desc }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="doc-subhead">{{ content.shapes.notesTitle }}</div>
          <ul class="doc-bullets">
            <li v-for="n in content.shapes.notes" :key="n">{{ n }}</li>
          </ul>
        </section>

        <section id="cloud" class="doc-section">
          <div class="doc-h">
            <span class="doc-h-icon"><component :is="sectionIcons.cloud" :size="16" :stroke-width="1.9" /></span>
            <h2>{{ content.cloud.title }}</h2>
          </div>
          <p class="doc-p">{{ content.cloud.lead }}</p>
          <div class="doc-code-card">
            <div class="doc-code-head">
              <span class="doc-code-tag">JS</span>
              <b>{{ content.cloud.exampleTitle }}</b>
            </div>
            <pre class="doc-code"><code>{{ content.cloud.example }}</code></pre>
          </div>
          <div class="doc-subhead">{{ content.cloud.inputTitle }}</div>
          <ul class="doc-bullets">
            <li v-for="n in content.cloud.inputs" :key="n">{{ n }}</li>
          </ul>
          <div class="doc-subhead">{{ content.cloud.methodsTitle }}</div>
          <div class="doc-table-wrap">
            <table class="doc-table">
              <tbody>
                <tr v-for="m in content.cloud.methods" :key="m.name">
                  <td><code>{{ m.name }}</code></td>
                  <td>{{ m.desc }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="doc-code-grid">
            <div class="doc-code-card">
              <div class="doc-code-head">
                <span class="doc-code-tag">JS</span>
                <b>{{ content.cloud.filterTitle }}</b>
              </div>
              <pre class="doc-code"><code>{{ content.cloud.filterCode }}</code></pre>
            </div>
            <div class="doc-code-card">
              <div class="doc-code-head">
                <span class="doc-code-tag">JS</span>
                <b>{{ content.cloud.queryTitle }}</b>
              </div>
              <pre class="doc-code"><code>{{ content.cloud.queryCode }}</code></pre>
            </div>
          </div>
          <div class="doc-tip" style="margin-top: 9px">
            <Lightbulb :size="15" :stroke-width="1.9" />
            <span>{{ content.cloud.note }}</span>
          </div>
          <div class="doc-subhead">{{ content.cloud.notesTitle }}</div>
          <ul class="doc-bullets">
            <li v-for="n in content.cloud.notes" :key="n">{{ n }}</li>
          </ul>
        </section>

        <section id="events" class="doc-section">
          <div class="doc-h">
            <span class="doc-h-icon"><component :is="sectionIcons.events" :size="16" :stroke-width="1.9" /></span>
            <h2>{{ content.events.title }}</h2>
          </div>
          <p class="doc-p">{{ content.events.lead }}</p>
          <div class="doc-table-wrap">
            <table class="doc-table">
              <thead>
                <tr>
                  <th v-for="c in content.events.cols" :key="c">{{ c }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in content.events.rows" :key="row.name">
                  <td><code>{{ row.name }}</code></td>
                  <td>{{ row.desc }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="doc-tip">
            <Lightbulb :size="15" :stroke-width="1.9" />
            <span>{{ content.events.note }}</span>
          </div>
        </section>

        <section id="performance" class="doc-section">
          <div class="doc-h">
            <span class="doc-h-icon"><component :is="sectionIcons.performance" :size="16" :stroke-width="1.9" /></span>
            <h2>{{ content.performance.title }}</h2>
          </div>
          <p class="doc-p">{{ content.performance.lead }}</p>
          <div class="doc-grid2">
            <div v-for="item in content.performance.cards" :key="item.title" class="doc-card">
              <h3>{{ item.title }}</h3>
              <p>{{ item.text }}</p>
            </div>
          </div>
          <div class="doc-tip" style="margin-top: 9px">
            <Lightbulb :size="15" :stroke-width="1.9" />
            <span>{{ content.performance.note }}</span>
          </div>
        </section>

        <section id="testing" class="doc-section">
          <div class="doc-h">
            <span class="doc-h-icon"><component :is="sectionIcons.testing" :size="16" :stroke-width="1.9" /></span>
            <h2>{{ content.testing.title }}</h2>
          </div>
          <p class="doc-p">{{ content.testing.lead }}</p>
          <div class="doc-code-card">
            <div class="doc-code-head">
              <span class="doc-code-tag">SH</span>
              <b>{{ content.testing.codeTitle }}</b>
            </div>
            <pre class="doc-code"><code>{{ content.testing.code }}</code></pre>
          </div>
          <ul class="doc-bullets" style="margin-top: 10px">
            <li v-for="n in content.testing.notes" :key="n">{{ n }}</li>
          </ul>
        </section>

        <section id="limits" class="doc-section">
          <div class="doc-h">
            <span class="doc-h-icon"><component :is="sectionIcons.limits" :size="16" :stroke-width="1.9" /></span>
            <h2>{{ content.limits.title }}</h2>
          </div>
          <p class="doc-p">{{ content.limits.lead }}</p>
          <div class="doc-grid2">
            <div v-for="item in content.limits.items" :key="item.title" class="doc-card">
              <h3>{{ item.title }}</h3>
              <p>{{ item.text }}</p>
            </div>
          </div>
        </section>

        <section id="faq" class="doc-section">
          <div class="doc-h">
            <span class="doc-h-icon"><component :is="sectionIcons.faq" :size="16" :stroke-width="1.9" /></span>
            <h2>{{ content.faq.title }}</h2>
          </div>
          <details v-for="(item, i) in content.faq.items" :key="i" class="doc-faq">
            <summary>
              <span>{{ item.q }}</span>
              <ChevronDown :size="15" :stroke-width="2" class="doc-faq-chev" />
            </summary>
            <p>{{ item.a }}</p>
          </details>
        </section>
      </div>
    </div>
  </InfoLayout>
</template>

<style scoped>
.doc-hero { padding: 16px 2px 28px; max-width: 760px; }
.doc-hero h1 {
  margin: 0 0 10px; font-size: 30px; line-height: 1.2;
  letter-spacing: -0.6px; color: #f1f8ff; font-weight: 700;
}
.doc-lead { margin: 0; max-width: 640px; color: #93a9c0; font-size: 13.5px; line-height: 1.8; }

.doc-layout { display: grid; grid-template-columns: 184px minmax(0, 1fr); gap: 34px; align-items: start; }
.doc-toc {
  position: sticky; top: 76px; padding: 14px 10px 10px;
  border: 1px solid #1b2838; border-radius: 12px;
  background: rgba(13, 20, 30, 0.62); backdrop-filter: blur(12px);
}
.doc-toc-title { padding: 0 8px 8px; font-size: 10px; font-weight: 650; letter-spacing: 1.1px; text-transform: uppercase; color: #6f8399; }
.doc-toc-link {
  width: 100%; display: flex; align-items: center; gap: 8px; padding: 7px 8px; margin: 1px 0;
  border: 0; border-radius: 7px; background: transparent; color: #8da2b8;
  font: inherit; font-size: 12px; text-align: left; cursor: pointer;
  transition: background 0.14s, color 0.14s;
}
.doc-toc-link:hover { color: #e4f0fc; background: #142334; }
.doc-toc-link:focus-visible { outline: 2px solid #6fd5ff; outline-offset: -2px; }
.doc-toc-dot { width: 5px; height: 5px; border-radius: 50%; background: #3b4d61; flex-shrink: 0; transition: background 0.14s, box-shadow 0.14s; }
.doc-toc-link.active { color: #eff8ff; background: #162a3c; }
.doc-toc-link.active .doc-toc-dot { background: #63dcff; box-shadow: 0 0 0 3px rgba(99, 220, 255, 0.14); }

.doc-body { min-width: 0; }
.doc-section { scroll-margin-top: 76px; padding-bottom: 34px; margin-bottom: 32px; border-bottom: 1px solid #192534; }
.doc-section:last-of-type { border-bottom: 0; }
.doc-h { display: flex; align-items: center; gap: 10px; margin: 0 0 12px; }
.doc-h-icon {
  width: 30px; height: 30px; border-radius: 9px; display: grid; place-items: center;
  color: #7be2ff; background: rgba(88, 230, 255, 0.08); border: 1px solid rgba(88, 230, 255, 0.18); flex-shrink: 0;
}
.doc-h h2 { margin: 0; font-size: 21px; font-weight: 650; letter-spacing: -0.2px; color: #eef6ff; }
.doc-p { margin: 0 0 14px; font-size: 13px; line-height: 1.8; color: #98adc3; }
.doc-subhead { font-size: 11px; font-weight: 650; letter-spacing: 0.8px; text-transform: uppercase; color: #73889e; margin: 18px 0 8px; }
.doc-subhead:first-child { margin-top: 0; }

.doc-code-stack { display: flex; flex-direction: column; gap: 8px; }
.doc-code-grid { display: grid; grid-template-columns: 1fr; gap: 8px; }
.doc-code-card {
  border: 1px solid #1c2b3d; border-radius: 10px; overflow: hidden;
  background: #0a121b;
}
.doc-code-head {
  display: flex; align-items: center; gap: 8px; padding: 9px 12px;
  border-bottom: 1px solid #1a2838; background: rgba(17, 28, 41, 0.72);
}
.doc-code-head b { font-size: 12px; color: #dbe9f8; font-weight: 600; }
.doc-code-tag {
  font-family: "JetBrains Mono", Consolas, monospace; font-size: 9px; font-weight: 650;
  color: #071019; background: linear-gradient(135deg, #58e6ff, #8a9bff);
  padding: 2px 5px; border-radius: 4px; letter-spacing: 0.3px;
}
.doc-step-no {
  width: 21px; height: 21px; border-radius: 50%; display: grid; place-items: center;
  font-size: 10px; font-weight: 650; color: #06131c;
  background: linear-gradient(135deg, #58e6ff, #8a9bff); flex-shrink: 0;
}
.doc-code-note { margin: 0; padding: 8px 12px 0; font-size: 11px; line-height: 1.65; color: #8297ad; }
.doc-code {
  margin: 0; padding: 12px 14px; overflow-x: auto; white-space: pre; tab-size: 2;
  font-family: "JetBrains Mono", Consolas, monospace; font-size: 10.8px; line-height: 1.72;
  color: #c8dbef;
}
.doc-code code { font-family: inherit; }

.doc-table-wrap {
  border: 1px solid #1c2b3d; border-radius: 10px; overflow-x: auto;
  margin-bottom: 12px; background: rgba(13, 22, 33, 0.55);
}
.doc-table { width: 100%; border-collapse: collapse; font-size: 11.5px; line-height: 1.65; }
.doc-table th {
  text-align: left; padding: 8px 11px; color: #8ca3b9; font-weight: 600;
  font-size: 10.5px; letter-spacing: 0.3px; border-bottom: 1px solid #1e2e40;
  background: rgba(15, 25, 38, 0.6); white-space: nowrap;
}
.doc-table td { padding: 8px 11px; border-bottom: 1px solid #172433; color: #91a7bd; vertical-align: top; }
.doc-table tr:last-child td { border-bottom: 0; }
.doc-table td:first-child { white-space: nowrap; }
.doc-table code {
  font-family: "JetBrains Mono", Consolas, monospace; font-size: 10.6px;
  color: #c3d9ee; white-space: nowrap;
}
.doc-table code.doc-default { color: #8198ae; white-space: normal; }
.doc-bullets { margin: 0 0 12px; padding-left: 17px; font-size: 11.5px; line-height: 1.8; color: #91a7bd; }
.doc-bullets li { margin-bottom: 3px; }
.doc-bullets li::marker { color: #5c8bad; }
.doc-bullets code { font-family: "JetBrains Mono", Consolas, monospace; font-size: 10.6px; color: #c3d9ee; }

.doc-tip {
  display: flex; align-items: flex-start; gap: 8px; padding: 10px 12px; border-radius: 10px;
  border: 1px solid rgba(88, 230, 255, 0.2); background: rgba(88, 230, 255, 0.055);
  color: #a9d8e8; font-size: 11.5px; line-height: 1.65;
}
.doc-tip svg { flex-shrink: 0; margin-top: 2px; color: #6fd5ff; }
.doc-card { padding: 12px 14px; border: 1px solid #1c2b3d; border-radius: 10px; background: rgba(13, 22, 33, 0.55); }
.doc-card h3 { margin: 0 0 4px; font-size: 12.5px; color: #dce9f7; font-weight: 600; }
.doc-card p { margin: 0; font-size: 11.5px; line-height: 1.68; color: #8da2b8; }
.doc-grid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.doc-faq { border: 1px solid #1c2b3d; border-radius: 10px; background: rgba(13, 22, 33, 0.55); overflow: hidden; }
.doc-faq + .doc-faq { margin-top: 7px; }
.doc-faq summary {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 11px 13px; cursor: pointer; list-style: none; color: #d6e5f4; font-size: 12.5px; font-weight: 550;
}
.doc-faq summary::-webkit-details-marker { display: none; }
.doc-faq summary:hover { background: rgba(255, 255, 255, 0.025); }
.doc-faq-chev { color: #71879d; transition: transform 0.18s; flex-shrink: 0; }
.doc-faq[open] .doc-faq-chev { transform: rotate(180deg); }
.doc-faq p { margin: 0; padding: 0 13px 12px; font-size: 11.5px; line-height: 1.72; color: #8ca2b8; }
.info-light .doc-hero h1 { color: #102132; }
.info-light .doc-lead { color: #5b6f84; }
.info-light .doc-toc { border-color: #dbe4ee; background: rgba(255, 255, 255, 0.72); }
.info-light .doc-toc-title { color: #6a7e92; }
.info-light .doc-toc-link { color: #61758a; }
.info-light .doc-toc-link:hover { color: #162b3f; background: #eef4fa; }
.info-light .doc-toc-link.active { color: #0e2a40; background: #e4f1fb; }
.info-light .doc-toc-link:focus-visible { outline-color: #2484b8; }
.info-light .doc-toc-dot { background: #b5c4d3; }
.info-light .doc-toc-link.active .doc-toc-dot { background: #1596c8; box-shadow: 0 0 0 3px rgba(21, 150, 200, 0.14); }
.info-light .doc-section { border-bottom-color: #dfe7ef; }
.info-light .doc-h h2 { color: #152b40; }
.info-light .doc-h-icon { color: #187fa9; background: #e9f5fc; border-color: #c4deee; }
.info-light .doc-p { color: #4f6479; }
.info-light .doc-subhead { color: #6c7e91; }
.info-light .doc-card { border-color: #dbe4ee; background: rgba(255, 255, 255, 0.82); }
.info-light .doc-card h3 { color: #1d3348; }
.info-light .doc-card p { color: #5b6f83; }
.info-light .doc-tip { border-color: #c9e3f1; background: #eef8fd; color: #2b627d; }
.info-light .doc-tip svg { color: #1a83ad; }
.info-light .doc-faq { border-color: #dbe4ee; background: rgba(255, 255, 255, 0.82); }
.info-light .doc-faq summary { color: #1b3147; }
.info-light .doc-faq summary:hover { background: #f5f9fd; }
.info-light .doc-faq-chev { color: #6c7f92; }
.info-light .doc-faq p { color: #5b6f83; }
.info-light .doc-code-card { border-color: #c9d6e3; background: #0b131d; box-shadow: 0 6px 18px rgba(20, 42, 68, 0.1); }
.info-light .doc-table-wrap { border-color: #d5e0eb; background: rgba(255, 255, 255, 0.85); }
.info-light .doc-table th { border-bottom-color: #dce5ee; background: #f5f9fd; color: #5b7188; }
.info-light .doc-table td { border-bottom-color: #e6edf4; color: #475d73; }
.info-light .doc-table code { color: #174d70; }
.info-light .doc-table code.doc-default { color: #5a6f84; }
.info-light .doc-bullets { color: #475d73; }
.info-light .doc-bullets li::marker { color: #2a86b2; }
.info-light .doc-bullets code { color: #174d70; }

@media (max-width: 980px) {
  .doc-layout { grid-template-columns: 1fr; gap: 18px; }
  .doc-toc { position: static; display: flex; align-items: center; flex-wrap: wrap; gap: 2px; padding: 8px; }
  .doc-toc-title { width: 100%; padding: 2px 6px 4px; }
  .doc-toc-link { width: auto; padding: 6px 9px; }
  .doc-toc-dot { display: none; }
}
@media (max-width: 720px) {
  .doc-code-grid { grid-template-columns: 1fr; }
  .doc-grid2 { grid-template-columns: 1fr; }
}
@media (max-width: 640px) {
  .doc-h h2 { font-size: 19px; }
  .doc-table td:first-child { white-space: normal; }
  .doc-table code { white-space: normal; word-break: break-word; }
}
</style>
