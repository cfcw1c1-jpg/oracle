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

// kind: 'one-on-one' (default) or 'two-on-two'. Both come from the same OGD
// page, form and table; only the report link differs.
const props = defineProps({ kind: { type: String, default: 'one-on-one' } });
const KIND = props.kind === 'two-on-two'
  ? { short: '2-on-2', ogd: '2 on 2', file: 'two-on-two' }
  : { short: '1-on-1', ogd: '1 to 1', file: 'one-on-one' };

const CONCURRENT_RUNS = 2;
const SERVICES = ['AREA DIRECTOR', 'CHAPTER HEAD', 'CLUSTER HEAD', 'IM COUNTRY HEAD', 'FAMIN HOUSEHOLD HEAD', 'HOUSEHOLD HEAD', 'SECTOR HEAD', 'UNIT HEAD', 'GOVERNANCE TEAM', 'MISSION CORE'];
const DEFAULT_SERVICES = ['CHAPTER HEAD', 'HOUSEHOLD HEAD', 'UNIT HEAD'];
const SERVICES_KEY = `oracle-${KIND.file}-services`;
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
// One chapter (Chapter Head, MSG): no chapters table, no Generate All.
const isSingle = computed(() => chapters.value.length <= 1);
const onlyChapter = computed(() => (chapters.value.length === 1 ? chapters.value[0] : null));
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
// Month filter: the months shown and counted (all twelve = the whole year).
const MONTH_KEYS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const pickedMonths = ref(new Set(MONTH_KEYS));
const isWholeYear = computed(() => pickedMonths.value.size === MONTH_KEYS.length);
function toggleMonth(key) {
  const next = new Set(isWholeYear.value ? [] : pickedMonths.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  pickedMonths.value = next.size ? next : new Set(MONTH_KEYS);
}
const monthKeyOf = (header) => header.trim().slice(0, 3).toUpperCase();
const periodLabel = computed(() => {
  if (isWholeYear.value) return `${year.value}`;
  const picked = MONTH_KEYS.filter((key) => pickedMonths.value.has(key)).map((key) => key[0] + key.slice(1).toLowerCase());
  return `${picked.join(', ')} ${year.value}`;
});
const allMonthHeaders = computed(() => headers.value.filter((header) => /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\s*\d{4}$/i.test(header.trim())));
const monthHeaders = computed(() => allMonthHeaders.value.filter((header) => pickedMonths.value.has(monthKeyOf(header))));
// The columns shown: OGD's, with LAST and FIRST joined into one Name column,
// without GT, MC and AREA, and without months not picked.
const NAME = 'NAME';
const isLast = (header) => /^last/i.test(header.trim());
const isFirst = (header) => /^first/i.test(header.trim());
const HIDDEN = /^(gt|mc|area)$/i;
const shownHeaders = computed(() => headers.value
  .filter((header) => !isFirst(header) && !HIDDEN.test(header.trim()))
  .filter((header) => !allMonthHeaders.value.includes(header) || monthHeaders.value.includes(header))
  .map((header) => (isLast(header) ? NAME : header)));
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
    // OGD numbers its rows in the LAST column ("1. ABARRO").
    const lastHeader = report.headers.find(isLast);
    if (lastHeader) record[lastHeader] = String(record[lastHeader]).replace(/^\s*\d+\s*[.)]\s*/, '');
    const firstHeader = report.headers.find(isFirst);
    record[NAME] = [firstHeader ? record[firstHeader] : '', lastHeader ? record[lastHeader] : ''].map((part) => String(part ?? '').trim()).filter(Boolean).join(' ');
    record._order = index;
    // When OGD gives no Actual column, it is the sum of the months.
    // Whole year: OGD's Actual (or the sum of the months). Some months: their sum.
    const monthSum = monthHeaders.value.reduce((sum, header) => sum + (toNumber(record[header]) ?? 0), 0);
    record._actual = isWholeYear.value && actualHeader.value ? toNumber(record[actualHeader.value]) : monthSum;
    record._standard = standardHeader.value ? toNumber(record[standardHeader.value]) : null;
    return record;
  });
}));

function metLabel(row) {
  if (row._actual === null || row._standard === null) return '—';
  return row._actual >= row._standard ? 'Yes' : `${row._standard - row._actual} short`;
}

const showChapter = computed(() => new Set(leaders.value.map((row) => row.Chapter)).size > 1);
function columnClass(header) {
  if (header === standardHeader.value || header === actualHeader.value) return 'num total';
  if (monthHeaders.value.includes(header)) return 'num month';
  if (/^service$/i.test(header.trim())) return 'center';
  return 'left';
}
const isZero = (row, header) => monthHeaders.value.includes(header) && toNumber(row[header]) === 0;
function isMet(row) {
  if (!isWholeYear.value || row._actual === null || row._standard === null) return null;
  return row._actual >= row._standard;
}
// Chapter by chapter, in OGD's order, numbered like OGD within each chapter.
const sortedLeaders = computed(() => {
  const list = [...visibleLeaders.value].sort((a, b) => String(a.Chapter).localeCompare(String(b.Chapter)) || a._order - b._order);
  const counters = new Map();
  return list.map((row) => {
    const number = (counters.get(row.Chapter) ?? 0) + 1;
    counters.set(row.Chapter, number);
    return { ...row, _number: number };
  });
});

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
    standard: standardHeader.value && isWholeYear.value ? standard : null,
    met: standardHeader.value && isWholeYear.value ? withStandard.filter((row) => row._actual >= row._standard).length : null,
    percent: standardHeader.value && standard && isWholeYear.value ? Math.round((actual / standard) * 1000) / 10 : null,
  };
});

async function load() {
  const token = ++loadToken;
  try {
    const result = await fetchOneOnOne(year.value, props.kind);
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
    await generateOneOnOne({ areaId, year: year.value, services: services.value, kind: props.kind });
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
  const columns = [
    { key: 'Sector', label: 'Sector' }, { key: 'Chapter', label: 'Chapter' },
    ...shownHeaders.value.map((header) => ({ key: header, label: header === NAME ? 'Name' : header })),
    ...(!isWholeYear.value || !actualHeader.value ? [{ key: '_actual', label: isWholeYear.value ? 'Actual (sum)' : `Actual (${periodLabel.value})` }] : []),
    ...(standardHeader.value && isWholeYear.value ? [{ key: '_met', label: 'Met Standard', value: metLabel }] : []),
  ];
  const suffix = isWholeYear.value ? '' : `-${MONTH_KEYS.filter((key) => pickedMonths.value.has(key)).join('-').toLowerCase()}`;
  exportCsv(`leaders-${KIND.file}-summary-${year.value}${suffix}`, columns, sortedLeaders.value);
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
    <!-- A Chapter Head or MSG has one chapter: one Generate button and its status, no chapters table. -->
    <template v-if="isSingle">
      <LoadingBlock v-if="loadState.status === 'loading'" />
      <div v-else-if="loadState.status === 'error'" class="stack">
        <p class="text-danger">{{ loadState.message }}</p>
        <div><button class="btn btn-sm" @click="load">Try again</button></div>
      </div>
      <p v-else-if="!onlyChapter" class="muted small">No chapter is assigned to your account yet.</p>
      <div v-else class="single">
        <button class="btn btn-primary" :disabled="!onlyChapter.isReady || isBusy || !services.length" @click="generateChapter(onlyChapter.areaId)"><RefreshCw :size="14" />{{ isBusy ? 'Generating…' : 'Generate' }}</button>
        <div class="single-status">
          <span class="pill" :class="reportStatus(onlyChapter).tone">{{ reportStatus(onlyChapter).label }}</span>
          <span v-if="onlyChapter.report?.generatedAt" class="muted small">Last generated {{ formatDateTime(onlyChapter.report.generatedAt) }}</span>
        </div>
      </div>
      <template v-if="onlyChapter">
        <p v-if="!onlyChapter.isReady" class="muted small">Save your Members Portal login and Gmail on OGD Accounts first.</p>
        <template v-if="onlyChapter.report?.status === 'failed' && !isBusy">
          <p v-if="FAILURE_MESSAGES[onlyChapter.report.failureCode]" class="small text-danger">{{ FAILURE_MESSAGES[onlyChapter.report.failureCode] }}</p>
          <p v-if="onlyChapter.report.statusDetail" class="muted tiny detail">{{ onlyChapter.report.statusDetail }}</p>
        </template>
        <p v-if="rowErrors[onlyChapter.areaId]" class="small text-danger">{{ rowErrors[onlyChapter.areaId] }}</p>
      </template>
    </template>
    <button v-else class="btn btn-primary generate-all" :disabled="!readyCount || isBusy || !services.length" @click="generateAll"><RefreshCw :size="14" />{{ isRunningAll ? 'Generating…' : 'Generate All Chapters' }}</button>
    <p v-if="!services.length" class="small text-danger">Tick at least one Service.</p>
    <p v-if="isBusy" class="notice">{{ isSingle ? 'Oracle' : 'Each chapter' }} signs in to OGD and opens Reports &gt; 1 to 1 / 2 on 2 Reports &gt; Leaders conducting {{ KIND.ogd }} for {{ year }}, which can take a minute or two. Keep this page open until it finishes.</p>

    <section v-if="!isSingle" class="card">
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
        <h2 class="section-title">Leaders Conducting {{ KIND.short }}s · {{ periodLabel }} ({{ leaders.length }})</h2>
        <button class="btn btn-sm" :disabled="!visibleLeaders.length" @click="handleExport"><Download :size="14" />Export</button>
      </div>
      <div v-if="leaders.length" class="card-pad summary">
        <div><span class="muted small">Leaders</span><strong>{{ summary.leaders }}</strong></div>
        <div><span class="muted small">Actual {{ KIND.short }}s{{ isWholeYear ? '' : ' (months shown)' }}</span><strong>{{ summary.actual }}</strong></div>
        <div v-if="summary.standard !== null"><span class="muted small">Standard</span><strong>{{ summary.standard }}</strong></div>
        <div v-if="summary.percent !== null"><span class="muted small">Actual vs Standard</span><strong>{{ summary.percent }}%</strong></div>
        <div v-if="summary.met !== null"><span class="muted small">Met the standard</span><strong>{{ summary.met }} of {{ summary.leaders }}</strong></div>
      </div>
      <div class="card-pad month-pad">
        <span class="field-label">Months</span>
        <div class="month-chips" role="group" aria-label="Filter by month">
          <button type="button" class="mchip" :class="{ on: isWholeYear }" :aria-pressed="isWholeYear" @click="pickedMonths = new Set(MONTH_KEYS)">Whole year</button>
          <button v-for="key in MONTH_KEYS" :key="key" type="button" class="mchip" :class="{ on: !isWholeYear && pickedMonths.has(key) }" :aria-pressed="!isWholeYear && pickedMonths.has(key)" @click="toggleMonth(key)">{{ key[0] + key.slice(1).toLowerCase() }}</button>
        </div>
        <p v-if="!isWholeYear" class="muted tiny">Showing {{ periodLabel }}. Actual counts only these months; Standard and OGD's Actual stay the whole year's, so "met the standard" is shown for the whole year only.</p>
      </div>
      <div class="card-pad search-pad"><SearchInput v-model="leaderSearch" placeholder="Search name or service..." /></div>
      <p v-if="!visibleLeaders.length" class="empty">{{ leaders.length ? 'No leaders match your search.' : 'Generate a chapter to see its leaders here.' }}</p>
      <!-- Laid out like OGD's own table; it grows with the number of leaders. -->
      <div v-else class="grid-wrap">
        <table class="ogd-grid">
          <thead>
            <tr>
              <th v-if="showChapter" class="left">Chapter</th>
              <th v-for="header in shownHeaders" :key="header" :class="columnClass(header)">
                <template v-if="monthHeaders.includes(header)">{{ header.trim().split(/\s+/)[0] }}<br><span class="yr">{{ header.trim().split(/\s+/)[1] }}</span></template>
                <template v-else-if="header === standardHeader && !isWholeYear">{{ header }}<br><span class="yr">year</span></template>
                <template v-else-if="header === actualHeader && !isWholeYear">{{ header }}<br><span class="yr">year</span></template>
                <template v-else-if="header === NAME">Name</template>
                <template v-else>{{ header }}</template>
              </th>
              <th v-if="!isWholeYear || !actualHeader" class="num total">Actual<br><span class="yr">{{ isWholeYear ? 'sum' : 'months shown' }}</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in sortedLeaders" :key="row.rowId" :class="{ met: isMet(row) === true, short: isMet(row) === false }">
              <td v-if="showChapter" class="left strong">{{ row.Chapter }}</td>
              <td v-for="header in shownHeaders" :key="header" :class="[columnClass(header), { zero: isZero(row, header) }]">
                <template v-if="header === NAME"><span class="num-prefix">{{ row._number }}.</span> {{ row[header] }}</template>
                <template v-else>{{ row[header] }}</template>
              </td>
              <td v-if="!isWholeYear || !actualHeader" class="num total period">{{ row._actual }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="visibleLeaders.length" class="card-pad muted tiny legend">Service: CH Chapter Head · UH Unit Head · HH Household Head · GT Governance Team · MC Mission Core. Rows in green met the standard; amber are short of it.</p>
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
.single { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; }
.single-status { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.section-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding-bottom: 0; }
.section-title { font-size: 15px; font-weight: var(--fw-heading); margin: 0; }
.search-pad { padding-top: 12px; padding-bottom: 12px; }
.status { text-align: left; min-width: 150px; }
.tiny { font-size: 11px; margin-top: 2px; }
.detail { max-width: 360px; max-height: 6em; overflow: auto; word-break: break-word; }
.summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; padding-bottom: 0; }
.summary > div { display: flex; flex-direction: column; gap: 2px; padding: 10px 12px; border: 1px solid var(--line); border-radius: var(--radius-md); }
.summary strong { font-size: 18px; font-weight: 600; }
.empty { padding: 30px 20px; text-align: center; color: var(--muted); font-size: 13px; }
.grid-wrap { overflow-x: auto; margin: 0 16px; border: 1px solid var(--line); border-radius: 10px; -webkit-overflow-scrolling: touch; }
.ogd-grid { width: 100%; border-collapse: collapse; font-size: 12.5px; font-variant-numeric: tabular-nums; }
.ogd-grid th { position: sticky; top: 0; padding: 7px 6px; background: #002060; color: #fff; font-size: 11px; font-weight: 600; letter-spacing: 0.02em; line-height: 1.15; text-align: center; white-space: nowrap; border-right: 1px solid rgba(255, 255, 255, 0.14); }
.ogd-grid th .yr { font-weight: 400; opacity: 0.8; }
.ogd-grid td { padding: 7px 6px; border-top: 1px solid var(--line); border-right: 1px solid var(--line); color: var(--ink); vertical-align: middle; }
.ogd-grid tbody tr:nth-child(even) td { background: #f3f5f9; }
.ogd-grid td.left, .ogd-grid th.left { text-align: left; }
.ogd-grid td.left { white-space: nowrap; }
.ogd-grid td.center { text-align: center; }
.ogd-grid td.num { text-align: center; min-width: 34px; }
.ogd-grid td.zero { color: #b6bfcc; }
.ogd-grid td.total { font-weight: 700; min-width: 64px; }
.ogd-grid th.total { background: #1d3f9e; }
.ogd-grid tr.met td.total:last-child { color: #15803d; }
.ogd-grid tr.short td.total:last-child { color: #b45309; }
.ogd-grid tr.met td:first-child { box-shadow: inset 4px 0 0 #22c55e; }
.ogd-grid tr.short td:first-child { box-shadow: inset 4px 0 0 #f59e0b; }
.num-prefix { color: var(--muted); font-weight: 400; }
.legend { padding-top: 10px; }
.month-pad { display: flex; flex-direction: column; gap: 8px; padding-bottom: 0; }
.month-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.mchip { min-height: 32px; padding: 4px 12px; border: 1px solid var(--line); border-radius: 999px; background: var(--surface); font-size: 12.5px; font-weight: 500; color: var(--ink-2); }
.mchip.on { background: var(--primary); border-color: var(--primary); color: var(--primary-ink); }
.ogd-grid td.period { color: var(--primary); }
@media (max-width: 767.98px) {
  .grid-wrap { margin: 0 12px; }
  .year { width: 100%; }
  .service-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .generate-all { align-self: stretch; }
}
</style>
