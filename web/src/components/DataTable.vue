<script setup>
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsLeft } from 'lucide-vue-next';
import { computed, ref, watch } from 'vue';

// columns: [{ key, label, value?(row), sortable?, action?, width?, align? }]
// Every column sorts except action columns. A slot named cell-<key> overrides
// how a cell renders. On phones each row becomes a card: a coloured accent
// bar, the first column as its title, every other column on its own line
// as "Label : value", and labelled action columns as a button row along the
// bottom. rowTone(row) may colour the bar by meaning ('success', 'warning',
// 'danger', 'info'); otherwise the bars take turns through a few colours.
const props = defineProps({
  columns: { type: Array, required: true },
  rows: { type: Array, required: true },
  rowKey: { type: [String, Function], default: 'id' },
  emptyText: { type: String, default: 'No records found.' },
  initialSort: { type: Object, default: null },
  selectedKey: { type: [String, Number], default: null },
  expandedKey: { type: [String, Number], default: null },
  clickable: Boolean,
  rowTone: { type: Function, default: null },
});
const emit = defineEmits(['row-click']);

const PAGE_SIZES = [10, 20, 30, 50, 100, 200];
const page = ref(1);
const pageSize = ref(PAGE_SIZES[0]);
const sort = ref(props.initialSort);

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function valueOf(column, row) {
  return column.value ? column.value(row) : row[column.key];
}

// The card's title on phones: the first column that is not a control.
const titleKey = computed(() => props.columns.find((column) => !column.action)?.key ?? null);
const CYCLE = ['violet', 'green', 'amber', 'red'];
function toneOf(row, index) {
  const tone = props.rowTone?.(row);
  return tone ? `dt-tone-${tone}` : `dt-tone-${CYCLE[index % CYCLE.length]}`;
}
function cellClass(column) {
  return {
    'td-action': column.action,
    'td-corner': column.action && !column.label,
    'dt-title': column.key === titleKey.value,
  };
}

function keyOf(row) {
  return typeof props.rowKey === 'function' ? props.rowKey(row) : row[props.rowKey];
}

const sortedRows = computed(() => {
  if (!sort.value) return props.rows;
  const column = props.columns.find((candidate) => candidate.key === sort.value.key);
  if (!column) return props.rows;
  const direction = sort.value.ascending ? 1 : -1;
  return [...props.rows].sort((a, b) => {
    const left = valueOf(column, a);
    const right = valueOf(column, b);
    const leftEmpty = left === null || left === undefined || left === '';
    const rightEmpty = right === null || right === undefined || right === '';
    if (leftEmpty || rightEmpty) return Number(leftEmpty) - Number(rightEmpty);
    if (typeof left === 'number' && typeof right === 'number') return direction * (left - right);
    return direction * collator.compare(String(left), String(right));
  });
});

const pageCount = computed(() => Math.max(1, Math.ceil(sortedRows.value.length / pageSize.value)));
const safePage = computed(() => Math.min(page.value, pageCount.value));
const pageRows = computed(() => sortedRows.value.slice((safePage.value - 1) * pageSize.value, safePage.value * pageSize.value));
const rangeStart = computed(() => (sortedRows.value.length ? (safePage.value - 1) * pageSize.value + 1 : 0));
const rangeEnd = computed(() => Math.min(safePage.value * pageSize.value, sortedRows.value.length));

const pageList = computed(() => {
  const total = pageCount.value;
  const current = safePage.value;
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  const pages = [...new Set([1, total, current, Math.max(2, current - 1), Math.min(total - 1, current + 1)])].sort((a, b) => a - b);
  return pages.flatMap((value, index) => (index && value - pages[index - 1] > 1 ? ['gap', value] : [value]));
});

watch(() => props.rows, () => {
  page.value = Math.min(page.value, pageCount.value);
});

function toggleSort(column) {
  if (column.action || column.sortable === false) return;
  sort.value = sort.value?.key === column.key ? { key: column.key, ascending: !sort.value.ascending } : { key: column.key, ascending: true };
  page.value = 1;
}

function setPageSize(size) {
  pageSize.value = size;
  page.value = 1;
}

defineExpose({ sortedRows });
</script>

<template>
  <div class="dt">
    <div class="dt-scroll">
      <table>
        <thead>
          <tr>
            <th v-for="column in columns" :key="column.key" :style="{ width: column.width, textAlign: column.align }">
              <span v-if="column.action || column.sortable === false" class="th-text">{{ column.label }}</span>
              <button v-else class="th-sort" :aria-label="`Sort by ${column.label}`" @click="toggleSort(column)">
                <span>{{ column.label }}</span>
                <component :is="sort.ascending ? ArrowUp : ArrowDown" v-if="sort?.key === column.key" :size="11" />
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          <template v-for="(row, index) in pageRows" :key="keyOf(row)">
            <tr
              :class="[toneOf(row, index), { clickable, selected: selectedKey !== null && keyOf(row) === selectedKey }]"
              @click="clickable && emit('row-click', row)"
            >
              <td v-for="column in columns" :key="column.key" :data-label="column.label" :class="cellClass(column)" :style="{ textAlign: column.align }">
                <div class="td-val"><slot :name="`cell-${column.key}`" :row="row" :value="valueOf(column, row)">{{ valueOf(column, row) ?? '—' }}</slot></div>
              </td>
            </tr>
            <tr v-if="expandedKey !== null && keyOf(row) === expandedKey" class="expanded">
              <td :colspan="columns.length"><slot name="expanded" :row="row" /></td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>
    <div v-if="!rows.length" class="empty">{{ emptyText }}</div>
    <footer v-else class="dt-foot">
      <span class="muted small">{{ rangeStart }}–{{ rangeEnd }} of {{ sortedRows.length }}</span>
      <div class="row row-wrap">
        <div class="row dt-sizes">
          <span class="muted small">Rows</span>
          <button v-for="size in PAGE_SIZES" :key="size" class="chip" :class="{ on: size === pageSize }" @click="setPageSize(size)">{{ size }}</button>
        </div>
        <nav v-if="pageCount > 1" class="row dt-pages" aria-label="Pagination">
          <button class="chip" :disabled="safePage === 1" aria-label="First page" @click="page = 1"><ChevronsLeft :size="13" /></button>
          <button class="chip" :disabled="safePage === 1" aria-label="Previous page" @click="page = safePage - 1"><ChevronLeft :size="13" /></button>
          <template v-for="(value, index) in pageList" :key="`${value}-${index}`">
            <span v-if="value === 'gap'" class="muted">…</span>
            <button v-else class="chip" :class="{ on: value === safePage }" @click="page = value">{{ value }}</button>
          </template>
          <button class="chip" :disabled="safePage === pageCount" aria-label="Next page" @click="page = safePage + 1"><ChevronRight :size="13" /></button>
        </nav>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.dt-scroll { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th { text-align: left; padding: 9px 14px; font-size: 11.5px; font-weight: 500; color: var(--muted); border-bottom: 1px solid var(--line); white-space: nowrap; }
.th-sort { display: inline-flex; align-items: center; gap: 4px; border: 0; background: none; padding: 0; font-size: inherit; font-weight: inherit; color: inherit; }
.th-sort:hover { color: var(--ink); }
td { padding: 12px 14px; border-bottom: 1px solid var(--line); vertical-align: middle; color: var(--ink-2); }
tbody tr:last-child td { border-bottom: 0; }
tbody tr td { transition: background 0.18s; }
tbody tr:hover td { background: var(--surface-hover); }
tr.clickable { cursor: pointer; }
tr.clickable:hover td { background: var(--surface-hover); }
tr.selected td { background: var(--accent-soft); }
tr.expanded td { background: var(--surface-hover); }
.td-action { white-space: nowrap; }
/* Desktop: the wrapper is invisible to layout, so cells behave as before. */
.td-val { display: contents; }
.dt-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 14px; border-top: 1px solid var(--line); flex-wrap: wrap; }
.dt-sizes, .dt-pages { gap: 3px; }
.dt-sizes { margin-right: 6px; }
.dt-sizes .muted { margin-right: 4px; }
.chip { display: inline-flex; align-items: center; justify-content: center; min-width: 27px; height: 27px; padding: 0 6px; border: 0; border-radius: 7px; background: transparent; color: var(--ink-2); font-size: 12px; font-weight: var(--fw-medium); }
.chip { transition: background 0.2s, color 0.2s, transform 0.15s; }
.chip:hover:not(:disabled) { background: var(--surface-soft); transform: translateY(-1px); }
.chip.on { background: var(--primary); color: var(--primary-ink); }

@media (max-width: 767.98px) {
  /* ---------- Phones: each row is a card ---------- */
  .dt-scroll { overflow: visible; padding: 12px; background: var(--surface-soft); }
  thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
  table, tbody { display: block; width: 100%; }

  tbody tr:not(.expanded) {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
    margin: 0 0 12px;
    padding: 14px 16px 14px 20px;
    background: var(--surface);
    border-radius: 14px;
    box-shadow: 0 1px 2px rgba(15, 23, 42, 0.05), 0 6px 18px rgba(15, 23, 42, 0.06);
    overflow: hidden;
  }
  tbody tr:not(.expanded)::before { content: ''; position: absolute; inset: 0 auto 0 0; width: 5px; background: var(--tone, var(--accent)); }
  tbody tr:last-child { margin-bottom: 0; }
  tbody tr:hover td, tr.clickable:hover td { background: none; }
  tr.clickable:active { transform: scale(0.995); }
  tr.selected { box-shadow: 0 0 0 2px var(--tone, var(--accent)), 0 6px 18px rgba(15, 23, 42, 0.08) !important; }

  .dt-tone-violet { --tone: #a855f7; }
  .dt-tone-green { --tone: #22c55e; }
  .dt-tone-amber { --tone: #f59e0b; }
  .dt-tone-red { --tone: #ef4444; }
  .dt-tone-success { --tone: var(--success); }
  .dt-tone-warning { --tone: #f59e0b; }
  .dt-tone-danger { --tone: var(--danger); }
  .dt-tone-info { --tone: var(--info); }
  .dt-tone-neutral { --tone: #94a3b8; }

  /* A field: one line each, "Label : value"; long values wrap under themselves. */
  td { display: grid; grid-template-columns: minmax(92px, 36%) auto minmax(0, 1fr); column-gap: 8px; align-items: baseline; min-width: 0; padding: 0; border: 0; background: none !important; text-align: left !important; color: var(--ink); font-size: 14px; line-height: 1.45; }
  td::before { content: attr(data-label); grid-column: 1; color: var(--muted); font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
  td::after { content: ':'; grid-column: 2; grid-row: 1; color: var(--muted); font-weight: 600; }
  td > .td-val { grid-column: 3; grid-row: 1; }
  td[data-label=""]::before, td[data-label=""]::after, td:not([data-label])::before, td:not([data-label])::after { content: none; }
  td[data-label=""] > .td-val, td:not([data-label]) > .td-val { grid-column: 1 / -1; }
  td.dt-title::after, td.td-corner::after, td.td-action::after, tr.expanded td::after { content: none; }
  td.dt-title > .td-val, td.td-action > .td-val, tr.expanded td > .td-val { grid-column: auto; grid-row: auto; }
  .td-val { display: block; min-width: 0; overflow-wrap: anywhere; }
  .td-val:empty::after { content: '—'; color: var(--muted); }
  .td-val :deep(.row) { flex-wrap: wrap; }
  .td-val :deep(.grow) { min-width: 0; }
  /* Show every value in full: nothing is cut off or kept on one line. */
  td:not(.td-action) .td-val, td:not(.td-action) .td-val :deep(*) { white-space: normal !important; overflow: visible !important; text-overflow: clip !important; -webkit-line-clamp: unset !important; line-clamp: none !important; max-width: 100%; overflow-wrap: anywhere; }
  td:not(.td-action) .td-val :deep(.pill) { display: inline-flex; margin: 2px 4px 2px 0; line-height: 1.3; }
  td:not(.td-action) .td-val :deep(.muted), td:not(.td-action) .td-val :deep(.tiny), td:not(.td-action) .td-val :deep(.small) { font-size: 12.5px; }

  /* The title: the first column, large, across the card. */
  td.dt-title { display: block; grid-column: 1 / -1; margin-bottom: 2px; padding-bottom: 10px; border-bottom: 1px solid var(--line); }
  td.dt-title::before { content: none; }
  td.dt-title .td-val { color: var(--ink); font-size: 16px; font-weight: 600; line-height: 1.3; }
  td.dt-title .td-val :deep(.muted), td.dt-title .td-val :deep(.tiny), td.dt-title .td-val :deep(.small) { font-size: 12.5px; font-weight: 400; color: var(--muted); }

  /* Unlabelled controls (tick boxes, expand arrows) sit in the top-right corner. */
  td.td-corner { display: block; position: absolute; top: 10px; right: 10px; width: auto; z-index: 1; }
  td.td-corner::before { content: none; }
  tr:has(td.td-corner) td.dt-title { padding-right: 40px; }

  /* Labelled actions: a button row along the bottom; buttons wrap, never overlap. */
  td.td-action:not(.td-corner) { display: block; grid-column: 1 / -1; margin-top: 4px; padding-top: 12px; border-top: 1px dashed var(--line); white-space: normal; }
  td.td-action:not(.td-corner)::before { content: none; }
  td.td-action:not(.td-corner) .td-val { width: 100%; }
  td.td-action:not(.td-corner) .td-val > :deep(*) { display: flex; flex-wrap: wrap; gap: 8px; width: 100%; }
  td.td-action:not(.td-corner) .td-val :deep(.btn) { flex: 1 1 calc(50% - 8px); min-width: 0; min-height: 40px; justify-content: center; white-space: normal; text-align: center; line-height: 1.2; }
  td.td-action:not(.td-corner) .td-val :deep(.link-btn) { min-height: 36px; }

  /* The open details of a row: a softer card joined to the one above. */
  tr.expanded { display: block; margin: -8px 0 12px; padding: 14px 16px; background: var(--surface); border-radius: 0 0 14px 14px; border-top: 1px dashed var(--line); box-shadow: 0 6px 18px rgba(15, 23, 42, 0.06); }
  tr.expanded td { display: block; padding: 0; }
  tr.expanded td::before { content: none; }

  .dt-foot { justify-content: center; }
  .dt-foot > .row { justify-content: center; }
}
</style>
