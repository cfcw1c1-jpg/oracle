<script setup>
import {
  Copy, Download, ExternalLink, MonitorPlay, QrCode, RefreshCw, RotateCcw, Shuffle, Undo2,
} from 'lucide-vue-next';
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import LoadingBlock from '@/components/LoadingBlock.vue';
import SearchInput from '@/components/SearchInput.vue';
import RouletteWheel from '@/components/games/RouletteWheel.vue';
import { confirmAction, exportCsv } from '@/lib/data';
import { fetchGameActivities } from '@/lib/ogdApi';
import { qrSvg } from '@/lib/qr';
import { displayLink, isDisplayToken, newDisplayToken, openRouletteChannel } from '@/lib/rouletteLive';

// ---------- Dates (Manila) ----------

const TZ = 'Asia/Manila';
function manilaDay(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
function addMonths(day, months) {
  const [year, month] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + months, 1)).toISOString().slice(0, 10);
}
const today = manilaDay();
const PRESETS = [
  { label: 'This month', from: () => `${today.slice(0, 8)}01`, to: () => today },
  { label: 'Last 3 months', from: () => addMonths(today, -2), to: () => today },
  { label: 'This year', from: () => `${today.slice(0, 4)}-01-01`, to: () => today },
];
const formatDay = (iso) => (iso ? new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso)) : '');
const formatTime = (iso) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

// ---------- Saved state (this device) ----------
// Settings (with the display screen's link), the chosen activity, and per
// activity: who was drawn and removed, who was left out by hand, and the draw
// history. A refresh mid-raffle keeps it all.

const STORE_KEY = 'oracle-roulette:v1';
const MAX_HISTORY = 300;
function readStore() {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || 'null') ?? {};
  } catch {
    return {};
  }
}
const stored = readStore();
const settings = reactive({ mode: 'remove', sound: true, speed: 'normal', displayToken: null, ...(stored.settings ?? {}) });
if (!isDisplayToken(settings.displayToken)) settings.displayToken = newDisplayToken();
const perActivity = reactive(stored.perActivity ?? {});
const selectedId = ref(stored.activityId ?? null);

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ settings, activityId: selectedId.value, perActivity }));
  } catch {
    // Private browsing can refuse storage; the game still works for this visit.
  }
}
watch([settings, perActivity, selectedId], save, { deep: true });

function sessionFor(id) {
  if (!perActivity[id]) perActivity[id] = { removed: [], excluded: [], history: [] };
  return perActivity[id];
}

// ---------- Activities ----------

// Opened from an activity on the Activities page (?activity=<id>&day=<date>):
// that activity is chosen, and the range starts on its day.
const route = useRoute();
const linkedId = Number(route.query.activity) || null;
const linkedDay = /^\d{4}-\d{2}-\d{2}$/.test(String(route.query.day ?? '')) ? String(route.query.day) : null;
if (linkedId) selectedId.value = linkedId;
const defaultRange = { from: addMonths(today, -2), to: today };
const inDefault = linkedDay && linkedDay >= defaultRange.from && linkedDay <= defaultRange.to;
const range = reactive(linkedDay && !inDefault ? { from: linkedDay, to: linkedDay } : defaultRange);
const activities = ref([]);
const loadState = reactive({ status: 'loading', message: '' });
let loadToken = 0;

async function load() {
  const token = ++loadToken;
  Object.assign(loadState, { status: 'loading', message: '' });
  try {
    const result = await fetchGameActivities(range.from, range.to);
    if (token !== loadToken) return;
    activities.value = result.activities.filter((activity) => activity.attendees.length);
    if (!activities.value.some((activity) => activity.id === selectedId.value)) selectedId.value = activities.value[0]?.id ?? null;
    Object.assign(loadState, { status: 'success', message: '' });
  } catch (error) {
    if (token !== loadToken) return;
    Object.assign(loadState, { status: 'error', message: error.message || 'Could not load activities.' });
  }
}
function applyPreset(preset) {
  range.from = preset.from();
  range.to = preset.to();
  load();
}

const activity = computed(() => activities.value.find((entry) => entry.id === selectedId.value) ?? null);
const session = computed(() => (activity.value ? sessionFor(activity.value.id) : null));
const activitySubtitle = computed(() => (activity.value ? `${formatDay(activity.value.startsAt)}${activity.value.areaName ? ` · ${activity.value.areaName}` : ''}` : ''));

// "LASTNAME, FIRSTNAME" reads better on a wheel as "Firstname Lastname".
function displayName(name) {
  const [last, first] = name.split(/,\s*/);
  const ordered = first ? `${first} ${last}` : name;
  return ordered.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, gap, letter) => gap + letter.toUpperCase());
}
const people = computed(() => (activity.value?.attendees ?? []).map((attendee) => ({
  key: attendee.memberId || `name:${attendee.name.toUpperCase()}`,
  memberId: attendee.memberId,
  name: attendee.name,
  label: displayName(attendee.name),
})));

// The wheel's order is shuffled once per activity (and on Shuffle), so
// neighbours are not always alphabetical.
const order = ref([]);
function shuffleOrder() {
  const keys = people.value.map((person) => person.key);
  for (let index = keys.length - 1; index > 0; index -= 1) {
    const swap = crypto.getRandomValues(new Uint32Array(1))[0] % (index + 1);
    [keys[index], keys[swap]] = [keys[swap], keys[index]];
  }
  order.value = keys;
}

const removedSet = computed(() => new Set(session.value?.removed ?? []));
const excludedSet = computed(() => new Set(session.value?.excluded ?? []));
const entries = computed(() => {
  const byKey = new Map(people.value.map((person) => [person.key, person]));
  return order.value.map((key) => byKey.get(key)).filter((person) => person && !removedSet.value.has(person.key) && !excludedSet.value.has(person.key));
});
const history = computed(() => session.value?.history ?? []);

// ---------- Drawing ----------

const wheelRef = ref(null);
const spinning = ref(false);
const winner = ref(null); // { person, entry, drawNo }
const winnerView = computed(() => (winner.value ? { label: winner.value.person.label, sub: winner.value.person.memberId, drawNo: winner.value.drawNo } : null));
let currentSpin = null; // { params, startedAt } while a spin plays, for screens that join mid-spin

async function onRequestSpin(options) {
  if (spinning.value) return;
  if (winner.value) closeWinner(true);
  await nextTick();
  if (!entries.value.length || !wheelRef.value) return;
  const params = wheelRef.value.spin(options);
  if (!params) return;
  spinning.value = true;
  currentSpin = { params, startedAt: performance.now() };
  live?.send('spin', { ...params, entries: wheelEntries.value, title: activity.value?.name ?? '', subtitle: activitySubtitle.value });
}

function onLanded(index) {
  spinning.value = false;
  currentSpin = null;
  const person = entries.value[index];
  if (!person || !session.value) return;
  const entry = { key: person.key, memberId: person.memberId, name: person.name, label: person.label, at: new Date().toISOString(), kept: settings.mode === 'retain' };
  session.value.history.unshift(entry);
  if (session.value.history.length > MAX_HISTORY) session.value.history.length = MAX_HISTORY;
  winner.value = { person, entry, drawNo: session.value.history.length };
}

// Closing the winner card applies the choice: remove from the wheel, or keep.
function closeWinner(apply = true, keep = null) {
  const current = winner.value;
  winner.value = null;
  if (!current || !apply || !session.value) return;
  const kept = keep ?? settings.mode === 'retain';
  current.entry.kept = kept;
  if (!kept && !session.value.removed.includes(current.person.key)) session.value.removed.push(current.person.key);
}

watch(() => activity.value?.id, () => {
  shuffleOrder();
  closeWinner(false);
}, { immediate: true });

function putBack(entry) {
  if (!session.value) return;
  session.value.removed = session.value.removed.filter((key) => key !== entry.key);
  session.value.history.filter((item) => item.key === entry.key).forEach((item) => { item.kept = true; item.returned = true; });
}

function resetWheel() {
  if (!session.value) return;
  if (!confirmAction('Start over?', 'Everyone drawn goes back on the wheel and the draw history for this activity is cleared.')) return;
  closeWinner(false);
  session.value.removed = [];
  session.value.history = [];
}

function exportWinners() {
  if (!activity.value || !history.value.length) return;
  const rows = [...history.value].reverse().map((entry, index) => ({ ...entry, number: index + 1 }));
  exportCsv(`roulette-${activity.value.name}`, [
    { key: 'number', label: 'Draw #' },
    { key: 'label', label: 'Name' },
    { key: 'memberId', label: 'Member ID' },
    { key: 'at', label: 'Drawn At', value: (row) => new Date(row.at).toLocaleString() },
    { key: 'kept', label: 'After Draw', value: (row) => (row.kept ? 'Retained' : 'Removed') },
  ], rows);
}

// ---------- Display screen (public, view only) ----------
// Names only go to the screen: no Member IDs.

const wheelEntries = computed(() => entries.value.map((person) => ({ key: person.key, label: person.label })));
const screenLink = computed(() => displayLink(settings.displayToken));
const screens = ref(0);
const liveStatus = ref('connecting');
const showQr = ref(false);
const copied = ref(false);
const qrImage = computed(() => (showQr.value ? qrSvg(screenLink.value) : ''));
let live = null;

function stateMessage() {
  return {
    title: activity.value?.name ?? '',
    subtitle: activitySubtitle.value,
    entries: wheelEntries.value,
    rotation: wheelRef.value?.rotation() ?? 0,
    winner: winnerView.value ? { label: winnerView.value.label, drawNo: winnerView.value.drawNo } : null,
    recent: history.value.slice(0, 6).map((entry) => entry.label),
    spin: currentSpin ? { ...currentSpin.params, elapsed: performance.now() - currentSpin.startedAt } : null,
    hasActivity: Boolean(activity.value),
  };
}
function sendState() {
  live?.send('state', stateMessage());
}
let stateTimer = 0;
watch([wheelEntries, winnerView, () => history.value.length, activitySubtitle], () => {
  clearTimeout(stateTimer);
  stateTimer = setTimeout(sendState, 120);
});

let lastRotateAt = 0;
function onRotate(degrees) {
  const now = performance.now();
  if (now - lastRotateAt < 50) return;
  lastRotateAt = now;
  live?.send('rotate', { rotation: degrees });
}

function connect() {
  live?.close();
  screens.value = 0;
  liveStatus.value = 'connecting';
  live = openRouletteChannel(settings.displayToken, 'host', {
    onMessage: (event) => { if (event === 'hello') sendState(); },
    onStatus: (status) => {
      liveStatus.value = status === 'SUBSCRIBED' ? 'live' : status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' ? 'error' : 'connecting';
      if (status === 'SUBSCRIBED') sendState();
    },
    onScreens: (count) => { screens.value = count; },
  });
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(screenLink.value);
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 1600);
  } catch {
    window.prompt('Copy the display link', screenLink.value);
  }
}
function newLink() {
  if (!confirmAction('Make a new display link?', 'Screens open on the current link stop updating. Open the new link on them.')) return;
  settings.displayToken = newDisplayToken();
  connect();
}

onMounted(() => {
  load();
  connect();
});
onBeforeUnmount(() => {
  clearTimeout(stateTimer);
  live?.close();
});

// ---------- Attendee list (leave out by hand) ----------

const listQuery = ref('');
const filteredPeople = computed(() => {
  const query = listQuery.value.trim().toLowerCase();
  return people.value.filter((person) => !query || `${person.label} ${person.memberId ?? ''}`.toLowerCase().includes(query));
});
function toggleExcluded(person) {
  if (!session.value || spinning.value) return;
  const list = session.value.excluded;
  session.value.excluded = list.includes(person.key) ? list.filter((key) => key !== person.key) : [...list, person.key];
}
function includeAll(include) {
  if (!session.value || spinning.value) return;
  session.value.excluded = include ? [] : people.value.map((person) => person.key);
}

const stats = computed(() => ({
  onWheel: entries.value.length,
  drawn: history.value.length,
  removed: removedSet.value.size,
  excluded: excludedSet.value.size,
}));
</script>

<template>
  <div class="roulette">
    <!-- Choose the activity -->
    <section class="card pick">
      <div class="pick-row">
        <label class="field date"><span class="field-label">From</span><input v-model="range.from" type="date" class="input" :max="range.to" :disabled="spinning" @change="load" /></label>
        <label class="field date"><span class="field-label">Until</span><input v-model="range.to" type="date" class="input" :min="range.from" :disabled="spinning" @change="load" /></label>
        <div class="presets">
          <button v-for="preset in PRESETS" :key="preset.label" class="btn btn-sm" :disabled="spinning" @click="applyPreset(preset)">{{ preset.label }}</button>
        </div>
      </div>
      <label v-if="activities.length" class="field activity-field">
        <span class="field-label">Activity</span>
        <select v-model="selectedId" class="input" :disabled="spinning">
          <option v-for="item in activities" :key="item.id" :value="item.id">
            {{ formatDay(item.startsAt) }} · {{ item.name }}{{ item.areaName ? ` · ${item.areaName}` : '' }} ({{ item.attendees.length }})
          </option>
        </select>
      </label>
    </section>

    <LoadingBlock v-if="loadState.status === 'loading'" variant="text" />
    <p v-else-if="loadState.status === 'error'" class="notice error-notice">{{ loadState.message }} <button class="btn btn-sm" @click="load">Try again</button></p>
    <div v-else-if="!activities.length" class="card empty">No activities with attendees from {{ range.from }} until {{ range.to }}. Choose another range, or record attendance on the Activities page first.</div>

    <div v-else-if="activity" class="layout">
      <RouletteWheel
        ref="wheelRef"
        v-model:sound="settings.sound"
        :entries="entries"
        :title="activity.name"
        :subtitle="activitySubtitle"
        :speed="settings.speed"
        :winner="winnerView"
        interactive
        :hint="entries.length ? 'Press SPIN, tap the wheel, flick it with your finger or mouse, or press Space.' : 'Everyone has been drawn.'"
        @request-spin="onRequestSpin"
        @landed="onLanded"
        @rotate="onRotate"
        @close-winner="closeWinner(true)"
      >
        <template #tools>
          <button class="tool" title="Shuffle the wheel" aria-label="Shuffle the wheel" :disabled="spinning" @click="shuffleOrder"><Shuffle :size="18" /></button>
        </template>
        <template #below>
          <div v-if="!entries.length && stats.removed" class="row-center"><button class="btn btn-primary" @click="resetWheel"><RotateCcw :size="14" />Put everyone back</button></div>
        </template>
        <template #winner-actions>
          <template v-if="settings.mode === 'remove'">
            <button class="btn btn-primary" @click="closeWinner(true, false)">Remove from wheel</button>
            <button class="btn" @click="closeWinner(true, true)">Keep on wheel</button>
          </template>
          <template v-else>
            <button class="btn btn-primary" @click="closeWinner(true, true)">Keep on wheel</button>
            <button class="btn" @click="closeWinner(true, false)">Remove from wheel</button>
          </template>
        </template>
      </RouletteWheel>

      <!-- Side panel: display screen, rules, draws, attendees -->
      <aside class="side">
        <section class="card panel">
          <div class="panel-head">
            <h3 class="panel-title"><MonitorPlay :size="15" />Display screen</h3>
            <span class="live-pill" :class="liveStatus">
              <span class="dot" />{{ liveStatus === 'live' ? (screens ? `${screens} screen${screens === 1 ? '' : 's'} open` : 'No screen open') : liveStatus === 'error' ? 'Not connected' : 'Connecting…' }}
            </span>
          </div>
          <p class="muted tiny">Open this link on a projector or TV. It shows the wheel only and follows every spin you make here. No sign-in needed, and Member IDs are not shown.</p>
          <div class="link-row">
            <input class="input link-input" :value="screenLink" readonly aria-label="Display link" @focus="$event.target.select()" />
          </div>
          <div class="row gap-sm wrap">
            <button class="btn btn-sm btn-primary" @click="copyLink"><Copy :size="13" />{{ copied ? 'Copied' : 'Copy link' }}</button>
            <a class="btn btn-sm" :href="screenLink" target="_blank" rel="noopener"><ExternalLink :size="13" />Open</a>
            <button class="btn btn-sm" :aria-pressed="showQr" @click="showQr = !showQr"><QrCode :size="13" />QR</button>
            <button class="btn btn-sm" title="Make a new link; screens on the old link stop updating" @click="newLink"><RefreshCw :size="13" />New link</button>
          </div>
          <!-- eslint-disable-next-line vue/no-v-html -->
          <div v-if="showQr" class="qr" v-html="qrImage" />
        </section>

        <section class="card panel">
          <h3 class="panel-title">After a member is drawn</h3>
          <div class="segmented" role="radiogroup" aria-label="After a member is drawn">
            <button role="radio" :aria-checked="settings.mode === 'remove'" :class="{ on: settings.mode === 'remove' }" @click="settings.mode = 'remove'">Remove from wheel</button>
            <button role="radio" :aria-checked="settings.mode === 'retain'" :class="{ on: settings.mode === 'retain' }" @click="settings.mode = 'retain'">Retain on wheel</button>
          </div>
          <p class="muted tiny">{{ settings.mode === 'remove' ? 'Each member can be drawn once. You can still keep a winner from the winner card.' : 'Everyone stays in, so a member can be drawn again.' }}</p>
          <h3 class="panel-title">Spin length</h3>
          <div class="segmented" role="radiogroup" aria-label="Spin length">
            <button v-for="(label, key) in { short: 'Quick', normal: 'Normal', long: 'Suspense' }" :key="key" role="radio" :aria-checked="settings.speed === key" :class="{ on: settings.speed === key }" @click="settings.speed = key">{{ label }}</button>
          </div>
          <div class="stat-row">
            <span><strong>{{ stats.onWheel }}</strong> on the wheel</span>
            <span><strong>{{ stats.drawn }}</strong> drawn</span>
            <span v-if="stats.excluded"><strong>{{ stats.excluded }}</strong> left out</span>
          </div>
        </section>

        <section class="card panel">
          <div class="panel-head">
            <h3 class="panel-title">Draws</h3>
            <div class="row gap-sm">
              <button class="btn btn-sm" :disabled="!history.length" title="Download the draws as CSV" @click="exportWinners"><Download :size="13" />CSV</button>
              <button class="btn btn-sm" :disabled="spinning || (!history.length && !stats.removed)" @click="resetWheel"><RotateCcw :size="13" />Reset</button>
            </div>
          </div>
          <ol v-if="history.length" class="history">
            <li v-for="(entry, index) in history" :key="`${entry.key}-${entry.at}`" :class="{ fresh: index === 0 && winner }">
              <span class="draw-no">#{{ history.length - index }}</span>
              <span class="draw-name">{{ entry.label }}<small>{{ formatTime(entry.at) }}</small></span>
              <span v-if="entry.kept" class="pill success">{{ entry.returned ? 'Put back' : 'Retained' }}</span>
              <template v-else>
                <span class="pill warning">Removed</span>
                <button v-if="removedSet.has(entry.key)" class="icon-btn-sm" title="Put back on the wheel" aria-label="Put back on the wheel" :disabled="spinning" @click="putBack(entry)"><Undo2 :size="14" /></button>
              </template>
            </li>
          </ol>
          <p v-else class="muted small">No draws yet. Winners appear here.</p>
        </section>

        <section class="card panel">
          <div class="panel-head">
            <h3 class="panel-title">Attendees ({{ people.length }})</h3>
            <div class="row gap-sm">
              <button class="link-btn tiny" :disabled="spinning" @click="includeAll(true)">All</button>
              <button class="link-btn tiny" :disabled="spinning" @click="includeAll(false)">None</button>
            </div>
          </div>
          <p class="muted tiny">Untick anyone who should not be in the draw.</p>
          <SearchInput v-model="listQuery" placeholder="Search attendees" />
          <ul class="people">
            <li v-for="person in filteredPeople" :key="person.key">
              <label class="check" :class="{ drawn: removedSet.has(person.key) }">
                <input type="checkbox" :checked="!excludedSet.has(person.key)" :disabled="spinning" @change="toggleExcluded(person)" />
                <span>{{ person.label }}</span>
                <span v-if="removedSet.has(person.key)" class="pill warning tiny-pill">drawn</span>
              </label>
            </li>
          </ul>
        </section>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.roulette { display: flex; flex-direction: column; gap: 16px; }
.pick { display: flex; flex-direction: column; gap: 12px; padding: 16px; }
.pick-row { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px; }
.presets { display: flex; flex-wrap: wrap; gap: 6px; }
.activity-field { max-width: 720px; }
.error-notice { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }

.layout { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 16px; align-items: start; }
@media (max-width: 1000px) { .layout { grid-template-columns: minmax(0, 1fr); } }
.row-center { display: flex; justify-content: center; }

.side { display: flex; flex-direction: column; gap: 12px; }
.panel { display: flex; flex-direction: column; gap: 10px; padding: 16px; }
.panel-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.panel-title { margin: 0; font-size: 13.5px; font-weight: var(--fw-heading); display: inline-flex; align-items: center; gap: 6px; }
.segmented { display: flex; padding: 3px; border-radius: 10px; background: var(--surface-soft); gap: 3px; }
.segmented button { flex: 1; padding: 7px 8px; border: 0; border-radius: 8px; background: transparent; color: var(--ink-2); font: inherit; font-size: 12.5px; font-weight: var(--fw-medium); cursor: pointer; transition: background 0.2s, color 0.2s, box-shadow 0.2s; }
.segmented button.on { background: var(--surface); color: var(--ink); box-shadow: 0 1px 3px rgba(0,0,0,0.12); }
.segmented button:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.stat-row { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 12.5px; color: var(--muted); }
.stat-row strong { color: var(--ink); font-size: 15px; }
.tiny { font-size: 11.5px; margin: 0; }
.row { display: flex; align-items: center; }
.gap-sm { gap: 6px; }
.wrap { flex-wrap: wrap; }

.live-pill { display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; font-weight: var(--fw-medium); color: var(--muted); white-space: nowrap; }
.live-pill .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--warning); }
.live-pill.live .dot { background: var(--success); box-shadow: 0 0 0 3px var(--success-soft); }
.live-pill.error .dot { background: var(--danger); }
.link-input { width: 100%; font-size: 12px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.qr { display: flex; justify-content: center; padding: 8px; background: #fff; border-radius: var(--radius-md); }
.qr :deep(svg) { width: 200px; height: 200px; }

.history { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; max-height: 280px; overflow-y: auto; }
.history li { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 8px; transition: background 0.4s; }
.history li.fresh { background: var(--warning-soft); }
.draw-no { width: 34px; flex-shrink: 0; font-size: 12px; font-weight: 700; color: var(--muted); font-variant-numeric: tabular-nums; }
.draw-name { flex: 1; min-width: 0; display: flex; flex-direction: column; font-size: 13px; font-weight: var(--fw-medium); overflow: hidden; }
.draw-name small { font-size: 11px; font-weight: 400; color: var(--muted); }
.icon-btn-sm { border: 1px solid var(--line); background: var(--surface); color: var(--ink-2); border-radius: 7px; padding: 4px; cursor: pointer; display: grid; place-items: center; }
.icon-btn-sm:hover:not(:disabled) { background: var(--surface-hover); }

.people { list-style: none; margin: 0; padding: 0; max-height: 320px; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; }
.people .check { width: 100%; padding: 5px 4px; border-radius: 6px; }
.people .check:hover { background: var(--surface-hover); }
.people .check.drawn span:first-of-type { text-decoration: line-through; color: var(--muted); }
.tiny-pill { padding: 1px 7px; font-size: 10.5px; margin-left: auto; }
</style>
