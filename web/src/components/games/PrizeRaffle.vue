<script setup>
import { ArrowDown, ArrowUp, Download, Gift, Plus, RotateCcw, Trash2, Undo2 } from 'lucide-vue-next';
import { computed, nextTick, reactive, ref, watch } from 'vue';
import ActivityPicker from '@/components/games/ActivityPicker.vue';
import LivePanel from '@/components/games/LivePanel.vue';
import RouletteWheel from '@/components/games/RouletteWheel.vue';
import { useGameHost } from '@/composables/useGameHost';
import { confirmAction, exportCsv } from '@/lib/data';
import { formatDay, loadSaved, peopleOf, randomId, saveLocal, shuffle } from '@/lib/gameKit';
import './gameHost.css';

// Prize Raffle: a wheel of an activity's attendees and a list of prizes. Each
// spin draws for the next prize (smallest first, building up to the grand
// prize, or the other way). A winner who is not present can be skipped, and
// the prize is drawn again.
const STORE_KEY = 'oracle-raffle:v1';
const stored = loadSaved(STORE_KEY, {});
const settings = reactive({ sound: true, speed: 'normal', onePrizeEach: true, order: 'smallest', ...(stored.settings ?? {}) });
const perActivity = reactive(stored.perActivity ?? {});
watch([settings, perActivity], () => saveLocal(STORE_KEY, { settings, perActivity }), { deep: true });

const SAMPLE_PRIZES = [
  { name: 'Grand Prize', qty: 1 },
  { name: '2nd Prize', qty: 1 },
  { name: '3rd Prize', qty: 2 },
  { name: 'Consolation Prize', qty: 5 },
];

const activity = ref(null);
const session = computed(() => {
  const id = activity.value?.id;
  if (!id) return null;
  if (!perActivity[id]) perActivity[id] = { prizes: SAMPLE_PRIZES.map((prize) => ({ ...prize, id: randomId() })), awards: [], absent: [] };
  return perActivity[id];
});
const subtitle = computed(() => (activity.value ? `${formatDay(activity.value.startsAt)}${activity.value.areaName ? ` · ${activity.value.areaName}` : ''}` : ''));

// ---------- Prizes ----------
// The list is top = biggest. Each prize gives one slot per quantity.

// A prize never has fewer places than winners already drawn for it, so
// lowering its quantity cannot hide a winner.
const awardedCount = (prize) => {
  const indexes = (session.value?.awards ?? []).filter((award) => award.prizeId === prize.id).map((award) => Number(String(award.slotId).split(':').pop()) || 0);
  return indexes.length ? Math.max(...indexes) + 1 : 0;
};
const qtyOf = (prize) => Math.max(1, Number(prize.qty) || 1, awardedCount(prize));
const slots = computed(() => {
  const list = (session.value?.prizes ?? []).flatMap((prize) => Array.from({ length: qtyOf(prize) }, (_, index) => ({
    id: `${prize.id}:${index}`, prizeId: prize.id, name: prize.name || 'Prize', index, qty: qtyOf(prize),
  })));
  const ordered = settings.order === 'smallest' ? list.reverse() : list;
  // Numbered in drawing order: "1 of 5" is the first of that prize drawn.
  const seen = new Map();
  return ordered.map((slot) => {
    const index = seen.get(slot.prizeId) ?? 0;
    seen.set(slot.prizeId, index + 1);
    return { ...slot, index };
  });
});
const awardBySlot = computed(() => new Map((session.value?.awards ?? []).map((award) => [award.slotId, award])));
const nextSlot = computed(() => slots.value.find((slot) => !awardBySlot.value.has(slot.id)) ?? null);
const slotDetail = (slot) => (slot.qty > 1 ? `${slot.index + 1} of ${slot.qty}` : '');

function addPrize() {
  session.value?.prizes.push({ id: randomId(), name: '', qty: 1 });
}
function movePrize(index, step) {
  const list = session.value.prizes;
  const target = index + step;
  if (target < 0 || target >= list.length) return;
  [list[index], list[target]] = [list[target], list[index]];
}
const prizeHasAwards = (prize) => (session.value?.awards ?? []).some((award) => award.prizeId === prize.id);
function removePrize(index) {
  if (prizeHasAwards(session.value.prizes[index])) return; // undo its winners first
  session.value.prizes.splice(index, 1);
}

// ---------- Wheel ----------

const people = computed(() => peopleOf(activity.value));
const order = ref([]);
const winner = ref(null); // { person, slot }
watch(() => activity.value?.id, () => {
  order.value = shuffle(people.value.map((person) => person.key));
  winner.value = null;
}, { immediate: true });

const awardedKeys = computed(() => new Set((session.value?.awards ?? []).map((award) => award.key)));
const absentKeys = computed(() => new Set(session.value?.absent ?? []));
const entries = computed(() => {
  const byKey = new Map(people.value.map((person) => [person.key, person]));
  return order.value.map((key) => byKey.get(key))
    .filter((person) => person && !absentKeys.value.has(person.key) && !(settings.onePrizeEach && awardedKeys.value.has(person.key)));
});
const wheelEntries = computed(() => entries.value.map((person) => ({ key: person.key, label: person.label })));

const wheelRef = ref(null);
const spinning = ref(false);
let currentSpin = null;
const drawCount = computed(() => (session.value?.awards.length ?? 0) + (winner.value ? 1 : 0));
const winnerView = computed(() => (winner.value ? { label: winner.value.person.label, sub: `Wins: ${winner.value.slot.name}`, drawNo: drawCount.value } : null));

async function onRequestSpin(options) {
  if (spinning.value || !nextSlot.value) return;
  if (winner.value) award();
  await nextTick();
  if (!entries.value.length || !nextSlot.value || !wheelRef.value) return;
  const params = wheelRef.value.spin(options);
  if (!params) return;
  spinning.value = true;
  currentSpin = { params, startedAt: performance.now() };
  host?.toScreens({ type: 'spin', ...params, entries: wheelEntries.value });
}
function onLanded(index) {
  spinning.value = false;
  currentSpin = null;
  const person = entries.value[index];
  if (person && nextSlot.value) winner.value = { person, slot: nextSlot.value };
}
function award() {
  const current = winner.value;
  winner.value = null;
  if (!current || !session.value) return;
  session.value.awards.push({
    slotId: current.slot.id, prizeId: current.slot.prizeId, prize: current.slot.name,
    key: current.person.key, label: current.person.label, memberId: current.person.memberId, at: new Date().toISOString(),
  });
}
// Not present: leaves the wheel without the prize; the same prize is drawn again.
function skipAbsent() {
  const current = winner.value;
  winner.value = null;
  if (current && session.value && !session.value.absent.includes(current.person.key)) session.value.absent.push(current.person.key);
}
function undoAward(awardEntry) {
  session.value.awards = session.value.awards.filter((entry) => entry !== awardEntry);
}
function bringBack(key) {
  session.value.absent = session.value.absent.filter((entry) => entry !== key);
}
function resetRaffle() {
  if (!confirmAction('Start the raffle over?', 'All winners and skipped names for this activity are cleared. The prize list stays.')) return;
  winner.value = null;
  session.value.awards = [];
  session.value.absent = [];
}
const awardsInOrder = computed(() => slots.value.map((slot) => ({ slot, award: awardBySlot.value.get(slot.id) })).filter((row) => row.award));
function exportWinners() {
  exportCsv(`raffle-${activity.value?.name ?? 'winners'}`, [
    { key: 'prize', label: 'Prize' },
    { key: 'label', label: 'Winner' },
    { key: 'memberId', label: 'Member ID' },
    { key: 'at', label: 'Drawn At', value: (row) => new Date(row.at).toLocaleString() },
  ], awardsInOrder.value.map((row) => row.award));
}
const absentPeople = computed(() => people.value.filter((person) => absentKeys.value.has(person.key)));

// ---------- Display screen ----------

const host = useGameHost(() => ({
  game: 'raffle',
  title: activity.value?.name ?? 'Prize Raffle',
  subtitle: subtitle.value,
  hasActivity: Boolean(activity.value),
  entries: wheelEntries.value,
  rotation: wheelRef.value?.rotation() ?? 0,
  winner: winnerView.value,
  prize: nextSlot.value && !winner.value ? { name: nextSlot.value.name, detail: slotDetail(nextSlot.value) } : null,
  recent: [...(session.value?.awards ?? [])].reverse().slice(0, 6).map((entry) => `${entry.prize}: ${entry.label}`),
  spin: currentSpin ? { ...currentSpin.params, elapsed: performance.now() - currentSpin.startedAt } : null,
}));
watch([wheelEntries, winnerView, nextSlot, () => session.value?.awards.length, subtitle], () => host?.publish(), { deep: true });
let lastRotateAt = 0;
function onRotate(degrees) {
  const now = performance.now();
  if (now - lastRotateAt < 50) return;
  lastRotateAt = now;
  host?.toScreens({ type: 'rotate', rotation: degrees });
}
</script>

<template>
  <div class="gh">
    <ActivityPicker v-model="activity" storage-key="raffle" :disabled="spinning" />
    <div v-if="activity && session" class="gh-layout">
      <div class="gh-main">
        <div v-if="nextSlot" class="now-drawing"><Gift :size="18" />Now drawing: <strong>{{ nextSlot.name }}</strong><span v-if="slotDetail(nextSlot)" class="muted">· {{ slotDetail(nextSlot) }}</span></div>
        <div v-else class="now-drawing done"><Gift :size="18" />Every prize has a winner.</div>
        <RouletteWheel
          ref="wheelRef"
          v-model:sound="settings.sound"
          :entries="entries"
          :title="activity.name"
          :subtitle="subtitle"
          :speed="settings.speed"
          :winner="winnerView"
          interactive
          :hint="!nextSlot ? 'All prizes are drawn. Add a prize or start over to draw again.' : entries.length ? 'Press SPIN, tap or flick the wheel, or press Space.' : 'Nobody left to draw.'"
          @request-spin="onRequestSpin"
          @landed="onLanded"
          @rotate="onRotate"
          @close-winner="award"
        >
          <template #winner-actions>
            <button class="btn btn-primary" @click="award">Award prize</button>
            <button class="btn" title="Leaves the wheel without the prize; the prize is drawn again" @click="skipAbsent">Not here, draw again</button>
          </template>
        </RouletteWheel>
      </div>

      <aside class="gh-side">
        <LivePanel v-if="host" :host="host" />

        <section class="card gh-panel">
          <div class="gh-panel-head">
            <h3 class="gh-title"><Gift :size="15" />Prizes</h3>
            <button class="btn btn-sm" @click="addPrize"><Plus :size="13" />Add</button>
          </div>
          <p class="gh-tiny">Biggest prize at the top. Set how many of each.</p>
          <ul class="prize-list">
            <li v-for="(prize, index) in session.prizes" :key="prize.id">
              <input v-model="prize.name" class="input gh-grow" placeholder="Prize name" aria-label="Prize name" />
              <input v-model.number="prize.qty" class="input qty" type="number" :min="Math.max(1, awardedCount(prize))" max="99" aria-label="How many" @change="prize.qty = qtyOf(prize)" />
              <button class="gh-icon-btn" :disabled="index === 0" aria-label="Move up" @click="movePrize(index, -1)"><ArrowUp :size="13" /></button>
              <button class="gh-icon-btn" :disabled="index === session.prizes.length - 1" aria-label="Move down" @click="movePrize(index, 1)"><ArrowDown :size="13" /></button>
              <button class="gh-icon-btn" :disabled="prizeHasAwards(prize)" :title="prizeHasAwards(prize) ? 'Undo its winners first' : 'Remove'" aria-label="Remove prize" @click="removePrize(index)"><Trash2 :size="13" /></button>
            </li>
          </ul>
          <h3 class="gh-title">Draw order</h3>
          <div class="gh-seg">
            <button :class="{ on: settings.order === 'smallest' }" :disabled="spinning" @click="settings.order = 'smallest'">Smallest first</button>
            <button :class="{ on: settings.order === 'biggest' }" :disabled="spinning" @click="settings.order = 'biggest'">Biggest first</button>
          </div>
          <label class="check"><input v-model="settings.onePrizeEach" type="checkbox" />One prize per person</label>
          <h3 class="gh-title">Spin length</h3>
          <div class="gh-seg">
            <button v-for="(label, key) in { short: 'Quick', normal: 'Normal', long: 'Suspense' }" :key="key" :class="{ on: settings.speed === key }" @click="settings.speed = key">{{ label }}</button>
          </div>
        </section>

        <section class="card gh-panel">
          <div class="gh-panel-head">
            <h3 class="gh-title">Winners ({{ session.awards.length }} of {{ slots.length }})</h3>
            <div class="gh-row">
              <button class="btn btn-sm" :disabled="!session.awards.length" @click="exportWinners"><Download :size="13" />CSV</button>
              <button class="btn btn-sm" :disabled="spinning || (!session.awards.length && !session.absent.length)" @click="resetRaffle"><RotateCcw :size="13" />Reset</button>
            </div>
          </div>
          <ul v-if="awardsInOrder.length" class="gh-list">
            <li v-for="row in awardsInOrder" :key="row.slot.id">
              <span class="gh-grow"><strong class="prize-name">{{ row.slot.name }}<template v-if="slotDetail(row.slot)"> ({{ slotDetail(row.slot) }})</template></strong><br />{{ row.award.label }}</span>
              <button class="gh-icon-btn" title="Undo: the prize goes back to be drawn" aria-label="Undo this winner" :disabled="spinning" @click="undoAward(row.award)"><Undo2 :size="14" /></button>
            </li>
          </ul>
          <p v-else class="gh-tiny">No winners yet.</p>
          <template v-if="absentPeople.length">
            <h3 class="gh-title">Skipped (not here)</h3>
            <ul class="gh-list">
              <li v-for="person in absentPeople" :key="person.key">
                <span class="gh-grow">{{ person.label }}</span>
                <button class="gh-icon-btn" title="Put back on the wheel" aria-label="Put back on the wheel" @click="bringBack(person.key)"><Undo2 :size="14" /></button>
              </li>
            </ul>
          </template>
        </section>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.now-drawing { display: flex; align-items: center; gap: 8px; padding: 12px 16px; border-radius: var(--radius-md); background: var(--warning-soft); color: var(--ink); font-size: 15px; }
.now-drawing.done { background: var(--success-soft); }
.prize-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.prize-list li { display: flex; align-items: center; gap: 4px; }
.qty { width: 58px; flex: none; }
.prize-name { font-size: 12px; color: var(--muted); font-weight: 600; }
</style>
