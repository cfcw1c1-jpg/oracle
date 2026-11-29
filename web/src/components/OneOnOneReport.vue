<script setup>
// Leaders' 1-on-1 summary: OGD's "Leaders conducting 1 to 1 Summary Report"
// (Reports > 1 to 1 / 2 on 2 Reports) for a year, generated per chapter and
// shown together: every leader, each month's count, and the actual and
// standard counts OGD gives.
import { Download, RefreshCw } from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import DataTable from '@/components/DataTable.vue';
import LoadingBlock from '@/components/LoadingBlock.vue';
import SearchInput from '@/components/SearchInput.vue';
import { exportCsv, formatDateTime } from '@/lib/data';
import { FAILURE_MESSAGES, fetchOneOnOne, generateOneOnOne } from '@/lib/ogdApi';

const CONCURRENT_RUNS = 2;
const SERVICES = ['AREA DIRECTOR', 'CHAPTER HEAD', 'CLUSTER HEAD', 'IM COUNTRY HEAD', 'FAMIN HOUSEHOLD HEAD', 'HOUSEHOLD HEAD', 'SECTOR HEAD', 'UNIT HEAD', 'GOVERNANCE TEAM', 'MISSION CORE'];
const DEFAULT_SERVICES = ['CHAPTER HEAD', 'HOUSEHOLD HEAD', 'UNIT HEAD'];
const SERVICES_KEY = 'oracle-one-on-one-services';
const thisYear = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric' }).format(new Date()));
const YEARS = [thisYear, thisYear - 1, thisYear - 2];

const year = ref(thisYear);
const services = ref(readServices());
const chapters = ref([]);
const loadState = reactive({ status: 'loading', message: '' });
const chapterSearch = ref('');
const leaderSearch = ref('');
const runningIds = ref(new Set());
const rowErrors = ref({});
const isRunningAll = ref(false);
let loadToken = 0;
let isActive = true;

function readServices() {
  try {
    const saved = JSON.parse(localStorage.getItem(SERVICES_KEY) || 'null');
    if (Array.isArray(saved) && saved.length && saved.every((service) => SERVICES.includes(service))) return saved;
  } catch {
    // Falls back to the defaults.
  }
  return [...DEFAULT_SERVICES];
}
watch(services, (next) => localStorage.setItem(SERVICES_KEY, JSON.stringify(next)), { deep: true });

const niceLabel = (text) => String(text).toLowerCase().replace(/\b([a-z])/g, (letter) => letter.toUpperCase()).replace(/\bIm\b/, 'IM').replace(/\bFamin\b/, 'FamIn');
const readyCount = computed(() => chapters.value.filter((row) => row.isReady).length);
const isBusy = computed(() => isRunningAll.value || runningIds.value.size > 0);

function toggleService(service) {
  services.value = services.value.includes(service) ? services.value.filter((entry) => entry !== service) : [...services.value, service];
}

function reportStatus(row) {
  if (runningIds.value.has(row.areaId)) return { label: 'Generating…', tone: 'info' };
  if (!row.report) return row.isReady ? { label: 'Not generated', tone: '' } : { label: 'Needs setup', tone: '' };
  if (row.report.status === 'failed') return { label: 'Failed', tone: 'danger' };
  return { label: `${row.report.records.length} leader${row.report.records.length === 1 ? '' : 's'}`, tone: 'success' };
}

const chapterColumns = [
  { key: 'sector', label: 'Sector' },
  { key: 'chapter', label: 'Chapter' },
  { key: 'report', label: 'Leaders', value: (row) => row.report?.records?.length ?? -1 },
  { key: 'generatedAt', label: 'Last Generated', value: (row) => row.report?.generatedAt ?? '' },
  { key: 'actions', label: 'Actions', action: true },
];
const visibleChapters = computed(() => {
  const query = chapterSearch.value.trim().toLowerCase();
  return query ? chapters.value.filter((row) => [row.sector, row.cluster, row.chapter].some((value) => value?.toLowerCase().includes(query))) : chapters.value;
});

// OGD's own column headings, in order, across every generated chapter.
const headers = computed(() => {
  const list = [];
  for (const row of chapters.value) for (const header of row.report?.headers ?? []) if (header && !list.includes(header)) list.push(header);
  return list;
});
const actualHeader = computed(() => headers.value.find((header) => /actual/i.test(header)) ?? null);
const standardHeader = computed(() => headers.value.find((header) => /standard|\bstd\b|target|required/i.test(header)) ?? null);
const monthHeaders = computed(() => headers.value.filter((header) => /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\s*\d{4}$/i.test(header.trim())));
const toNumber = (value) => {
  const number = Number(String(value ?? '').replace(/[^\d.-]/g, ''));
  return String(value ?? '').trim() !== '' && Number.isFinite(number) ? number : null;
};

const leaders = computed(() => chapters.value.flatMap((row) => {
  const report = row.report;
  if (report?.status !== 'generated') return [];
  return (report.records ?? []).map((cells, index) => {
    const record = { rowId: `${row.areaId}-${index}`, Chapter: row.chapter, Sector: row.sector };
    report.headers.forEach((header, column) => { record[header] = cells[column] ?? ''; });
    // When OGD gives no Actual column, it is the sum of the months.
    record._actual = actualHeader.value ? toNumber(record[actualHeader.value]) : monthHeaders.value.reduce((sum, header) => sum + (toNumber(record[header]) ?? 0), 0);
    record._standard = standardHeader.value ? toNumber(record[standardHeader.value]) : null;
    return record;
  });
}));

const leaderColumns = computed(() => [
  { key: 'Chapter', label: 'Chapter' },
  ...headers.value.map((header) => ({ key: header, label: header, align: monthHeaders.value.includes(header) || header === actualHeader.value || header === standardHeader.value ? 'center' : undefined, value: (row) => toNumber(row[header]) ?? row[header] })),
  ...(!actualHeader.value && monthHeaders.value.length ? [{ key: '_actual', label: 'Actual (sum)', align: 'center' }] : []),
  ...(standardHeader.value ? [{ key: '_met', label: 'Met Standard', value: (row) => metLabel(row) }] : []),
]);

function metLabel(row) {
  if (row._actual === null || row._standard === null) return '—';
  return row._actual >= row._standard ? 'Yes' : `${row._standard - row._actual} short`;
}

const visibleLeaders = computed(() => {
  const query = leaderSearch.value.trim().toLowerCase();
  return query ? leaders.value.filter((row) => Object.values(row).some((value) => String(value).toLowerCase().includes(query))) : leaders.value;
});

const summary = computed(() => {
  const list = visibleLeaders.value;
  const actual = list.reduce((sum, row) => sum + (row._actual ?? 0), 0);
  const standard = list.reduce((sum, row) => sum + (row._standard ?? 0), 0);
  const withStandard = list.filter((row) => row._standard !== null && row._actual !== null);
  return {
    leaders: list.length,
    actual,
    standard: standardHeader.value ? standard : null,
    met: standardHeader.value ? withStandard.filter((row) => row._actual >= row._standard).length : null,
    percent: standardHeader.value && standard ? Math.round((actual / standard) * 1000) / 10 : null,
  };
});

async function load() {
  const token = ++loadToken;
  try {
    const result = await fetchOneOnOne(year.value);
    if (token !== loadToken || !isActive) return;
    chapters.value = result.chapters;
    Object.assign(loadState, { status: 'success', message: '' });
  } catch (error) {
    if (token !== loadToken || !isActive) return;
    Object.assign(loadState, { status: 'error', message: error.message });
  }
}

function setRunning(areaId, isRunning) {
  const next = new Set(runningIds.value);
  if (isRunning) next.add(areaId);
  else next.delete(areaId);
  runningIds.value = next;
}

async function generateChapter(areaId) {
  if (!services.value.length) return;
  setRunning(areaId, true);
  rowErrors.value = { ...rowErrors.value, [areaId]: null };
  try {
    await generateOneOnOne({ areaId, year: year.value, services: services.value });
  } catch (error) {
    if (isActive) rowErrors.value = { ...rowErrors.value, [areaId]: error.message };
  } finally {
    if (isActive) {
      setRunning(areaId, false);
      load();
    }
  }
}

async function generateAll() {
  const queue = visibleChapters.value.filter((row) => row.isReady).map((row) => row.areaId);
  isRunningAll.value = true;
  async function worker() {
    while (queue.length && isActive) await generateChapter(queue.shift());
  }
  try {
    await Promise.all(Array.from({ length: CONCURRENT_RUNS }, worker));
  } finally {
    if (isActive) isRunningAll.value = false;
  }
}

function handleExport() {
  if (!visibleLeaders.value.length) return;
  const columns = [{ key: 'Sector', label: 'Sector' }, ...leaderColumns.value.map((column) => ({ key: column.key, label: column.label, value: column.key === '_met' ? metLabel : undefined }))];
  exportCsv(`leaders-one-on-one-summary-${year.value}`, columns, visibleLeaders.value);
}

watch(year, () => {
  rowErrors.value = {};
  Object.assign(loadState, { status: 'loading', message: '' });
  load();
});
onMounted(load);
onBeforeUnmount(() => { isActive = false; });
</script>

<template>
  <div class="stack-lg">
    <div class="controls">
      <label class="field year">
        <span class="field-label">Year</span>
        <select v-model.number="year" class="select" :disabled="isBusy" aria-label="Year">
          <option v-for="option in YEARS" :key="option" :value="option">{{ option }}</option>
        </select>
      </label>
      <div class="field services">
        <span class="field-label">Service <span class="muted">(leaders included)</span></span>
        <div class="service-grid">
          <label v-for="service in SERVICES" :key="service" class="check">
            <input type="checkbox" :checked="services.includes(service)" :disabled="isBusy" @change="toggleService(service)" />{{ niceLabel(service) }}
          </label>
        </div>
        <p class="muted tiny">The whole year is read. Chapter Head, Household Head and Unit Head are ticked by default.</p>
      </div>
    </div>
    <button class="btn btn-primary generate-all" :disabled="!readyCount || isBusy || !services.length" @click="generateAll"><RefreshCw :size="14" />{{ isRunningAll ? 'Generating…' : 'Generate All Chapters' }}</button>
    <p v-if="!services.length" class="small text-danger">Tick at least one Service.</p>
    <p v-if="isBusy" class="notice">Each chapter signs in to OGD and opens Reports &gt; 1 to 1 / 2 on 2 Reports &gt; Leaders conducting 1 to 1 for {{ year }}, which can take a minute or two. Keep this page open until it finishes.</p>

    <section class="card">
      <div class="card-pad section-head"><h2 class="section-title">Chapters</h2></div>
      <div class="card-pad search-pad"><SearchInput v-model="chapterSearch" placeholder="Search sector or chapter..." /></div>
      <LoadingBlock v-if="loadState.status === 'loading'" />
      <div v-else-if="loadState.status === 'error'" class="card-pad stack">
        <p class="text-danger">{{ loadState.message }}</p>
        <div><button class="btn btn-sm" @click="load">Try again</button></div>
      </div>
      <DataTable v-else :columns="chapterColumns" :rows="visibleChapters" row-key="areaId" :initial-sort="{ key: 'sector', ascending: true }" :empty-text="chapters.length ? 'No chapters match your search.' : 'No chapters are assigned to your account yet.'">
        <template #cell-sector="{ value }">{{ value || '—' }}</template>
        <template #cell-chapter="{ value }"><span class="strong">{{ value }}</span></template>
        <template #cell-report="{ row }">
          <div class="status">
            <span class="pill" :class="reportStatus(row).tone">{{ reportStatus(row).label }}</span>
            <p v-if="row.report?.services?.length && row.report.status === 'generated'" class="muted tiny">{{ row.report.services.map(niceLabel).join(', ') }}</p>
            <template v-if="row.report?.status === 'failed' && !runningIds.has(row.areaId)">
              <p v-if="FAILURE_MESSAGES[row.report.failureCode]" class="small text-danger">{{ FAILURE_MESSAGES[row.report.failureCode] }}</p>
              <p v-if="row.report.statusDetail" class="muted tiny detail">{{ row.report.statusDetail }}</p>
            </template>
          </div>
        </template>
        <template #cell-generatedAt="{ row }">
          <span>{{ formatDateTime(row.report?.generatedAt) }}</span>
          <p v-if="rowErrors[row.areaId]" class="small text-danger">{{ rowErrors[row.areaId] }}</p>
        </template>
        <template #cell-actions="{ row }">
          <button v-if="row.isReady && !runningIds.has(row.areaId) && !isRunningAll" class="link-btn" :disabled="!services.length" @click="generateChapter(row.areaId)"><RefreshCw :size="13" />Generate</button>
        </template>
      </DataTable>
    </section>

    <section v-if="loadState.status === 'success'" class="card">
      <div class="card-pad section-head">
        <h2 class="section-title">Leaders Conducting 1-on-1s in {{ year }} ({{ leaders.length }})</h2>
        <button class="btn btn-sm" :disabled="!visibleLeaders.length" @click="handleExport"><Download :size="14" />Export</button>
      </div>
      <div v-if="leaders.length" class="card-pad summary">
        <div><span class="muted small">Leaders</span><strong>{{ summary.leaders }}</strong></div>
        <div><span class="muted small">Actual 1-on-1s</span><strong>{{ summary.actual }}</strong></div>
        <div v-if="summary.standard !== null"><span class="muted small">Standard</span><strong>{{ summary.standard }}</strong></div>
        <div v-if="summary.percent !== null"><span class="muted small">Actual vs Standard</span><strong>{{ summary.percent }}%</strong></div>
        <div v-if="summary.met !== null"><span class="muted small">Met the standard</span><strong>{{ summary.met }} of {{ summary.leaders }}</strong></div>
      </div>
      <div class="card-pad search-pad"><SearchInput v-model="leaderSearch" placeholder="Search name, service or area..." /></div>
      <DataTable :columns="leaderColumns" :rows="visibleLeaders" row-key="rowId" :initial-sort="{ key: 'Chapter', ascending: true }" :empty-text="leaders.length ? 'No leaders match your search.' : 'Generate a chapter to see its leaders here.'">
        <template #cell-Chapter="{ value }"><span class="strong">{{ value }}</span></template>
        <template #cell-_met="{ row }"><span class="pill" :class="metLabel(row) === 'Yes' ? 'success' : metLabel(row) === '—' ? '' : 'warning'">{{ metLabel(row) }}</span></template>
      </DataTable>
    </section>
  </div>
</template>

<style scoped>
.stack-lg { display: flex; flex-direction: column; gap: 16px; }
.controls { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 14px 24px; }
.year { width: 140px; }
.services { flex: 1 1 320px; }
.service-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 8px 14px; padding: 4px 0; }
.check { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; cursor: pointer; }
.check input { width: 16px; height: 16px; accent-color: var(--primary); }
.generate-all { align-self: flex-start; }
.section-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding-bottom: 0; }
.section-title { font-size: 15px; font-weight: var(--fw-heading); margin: 0; }
.search-pad { padding-top: 12px; padding-bottom: 12px; }
.status { text-align: left; min-width: 150px; }
.tiny { font-size: 11px; margin-top: 2px; }
.detail { max-width: 360px; max-height: 6em; overflow: auto; word-break: break-word; }
.summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; padding-bottom: 0; }
.summary > div { display: flex; flex-direction: column; gap: 2px; padding: 10px 12px; border: 1px solid var(--line); border-radius: var(--radius-md); }
.summary strong { font-size: 18px; font-weight: 600; }
@media (max-width: 767.98px) {
  .year { width: 100%; }
  .service-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .generate-all { align-self: stretch; }
}
</style>
