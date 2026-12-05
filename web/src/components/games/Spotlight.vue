<script setup>
import { Cake, ChevronLeft, ChevronRight, Heart, LayoutGrid, Pause, Play, Presentation } from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import LoadingBlock from '@/components/LoadingBlock.vue';
import LivePanel from '@/components/games/LivePanel.vue';
import { useGameHost } from '@/composables/useGameHost';
import { isActiveStatus } from '@/lib/data';
import { loadSaved, manilaDay, memberLabel, MONTHS, normalizeKey, saveLocal, titleCase } from '@/lib/gameKit';
import { allMembers, dateParts } from '@/lib/gameMembers';
import './gameHost.css';

// Celebrants Spotlight: the month's birthday and wedding anniversary
// celebrants (active members in the account's areas) shown on the display
// screen, one at a time or all together.
const settings = reactive({ kind: 'both', seconds: 6, mode: 'slide', area: '', ...loadSaved('oracle-spotlight:v1', {}) });
watch(settings, () => saveLocal('oracle-spotlight:v1', settings), { deep: true });
const thisYear = Number(manilaDay().slice(0, 4));
const month = ref(Number(manilaDay().slice(5, 7)));

const members = ref([]);
const loadState = reactive({ status: 'loading', message: '' });
async function load() {
  Object.assign(loadState, { status: 'loading', message: '' });
  try {
    members.value = (await allMembers()).filter((member) => isActiveStatus(member.Status));
    loadState.status = 'success';
  } catch (error) {
    Object.assign(loadState, { status: 'error', message: error.message || 'Could not load members.' });
  }
}
onMounted(load);

const areas = computed(() => [...new Set(members.value.map((member) => member.AreaName).filter(Boolean))].sort());
const inArea = (member) => !settings.area || String(member.AreaName ?? '').startsWith(settings.area);

const ordinal = (n) => `${n}${['th', 'st', 'nd', 'rd'][(n % 100 >= 11 && n % 100 <= 13) ? 0 : Math.min(n % 10, 4) % 4] ?? 'th'}`;
const dayLabel = (parts) => `${MONTHS[parts.month - 1]} ${parts.day}`;

const birthdays = computed(() => members.value.flatMap((member) => {
  const parts = dateParts(member.Birthday);
  if (!parts || parts.month !== month.value || !inArea(member)) return [];
  return [{ key: `b:${member.MemberIDNo}`, kind: 'birthday', label: memberLabel(member), line: 'Happy Birthday!', day: dayLabel(parts), sort: parts.day }];
}));
// One card per couple: members sharing a household head and wedding date.
const anniversaries = computed(() => {
  const couples = new Map();
  members.value.forEach((member) => {
    const parts = dateParts(member.WeddingDate);
    if (!parts || parts.month !== month.value || !inArea(member)) return;
    const key = `a:${normalizeKey(member.NameOfHouseholdHead || member.MemberIDNo)}:${member.WeddingDate}`;
    if (!couples.has(key)) couples.set(key, { key, parts, people: [] });
    couples.get(key).people.push(member);
  });
  return [...couples.values()].map(({ key, parts, people }) => {
    const firsts = people.slice(0, 2).map((member) => titleCase(member.Firstname));
    const last = titleCase(people[0].Lastname);
    const years = thisYear - parts.year;
    return {
      key, kind: 'anniversary', label: firsts.length > 1 ? `${firsts.join(' & ')} ${last}` : memberLabel(people[0]),
      line: years > 0 ? `Happy ${ordinal(years)} Wedding Anniversary!` : 'Happy Wedding Anniversary!', day: dayLabel(parts), sort: parts.day,
    };
  });
});
const hidden = ref(new Set());
const allItems = computed(() => [
  ...(settings.kind !== 'anniversaries' ? birthdays.value : []),
  ...(settings.kind !== 'birthdays' ? anniversaries.value : []),
].sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label)));
const items = computed(() => allItems.value.filter((item) => !hidden.value.has(item.key)));
function toggleHidden(item) {
  const next = new Set(hidden.value);
  if (next.has(item.key)) next.delete(item.key); else next.add(item.key);
  hidden.value = next;
}

// ---------- Slideshow ----------

const index = ref(0);
const playing = ref(false);
let timer = 0;
watch(items, () => { if (index.value >= items.value.length) index.value = 0; });
function go(step) {
  if (!items.value.length) return;
  index.value = (index.value + step + items.value.length) % items.value.length;
}
function play() {
  clearInterval(timer);
  playing.value = true;
  timer = setInterval(() => go(1), Math.max(3, Number(settings.seconds) || 6) * 1000);
}
function pause() {
  playing.value = false;
  clearInterval(timer);
}
watch(() => settings.seconds, () => { if (playing.value) play(); });
onBeforeUnmount(pause);

const monthTitle = computed(() => `${MONTHS[month.value - 1]} Celebrants`);
const host = useGameHost(() => ({
  game: 'spotlight',
  title: monthTitle.value,
  subtitle: settings.area || '',
  mode: settings.mode,
  items: items.value.map(({ label, kind, line, day }) => ({ label, kind, line, day })),
  index: index.value,
}));
watch(() => [items.value, index.value, settings.mode, settings.area, month.value], () => host?.publish(), { deep: true });
</script>

<template>
  <div class="gh">
    <section class="card gh-panel">
      <div class="gh-row">
        <label class="field"><span class="field-label">Month</span>
          <select v-model.number="month" class="input"><option v-for="(name, i) in MONTHS" :key="name" :value="i + 1">{{ name }}</option></select>
        </label>
        <label class="field"><span class="field-label">Area</span>
          <select v-model="settings.area" class="input"><option value="">All my areas</option><option v-for="area in areas" :key="area" :value="area">{{ area }}</option></select>
        </label>
        <div class="field"><span class="field-label">Show</span>
          <div class="gh-seg">
            <button :class="{ on: settings.kind === 'both' }" @click="settings.kind = 'both'">Both</button>
            <button :class="{ on: settings.kind === 'birthdays' }" @click="settings.kind = 'birthdays'"><Cake :size="13" />Birthdays</button>
            <button :class="{ on: settings.kind === 'anniversaries' }" @click="settings.kind = 'anniversaries'"><Heart :size="13" />Anniversaries</button>
          </div>
        </div>
      </div>
    </section>
    <LoadingBlock v-if="loadState.status === 'loading'" variant="text" />
    <p v-else-if="loadState.status === 'error'" class="notice">{{ loadState.message }} <button class="btn btn-sm" @click="load">Try again</button></p>
    <div v-else class="gh-layout">
      <div class="gh-main">
        <section class="gh-hero">
          <div class="gh-panel-head">
            <h3 class="gh-big-title">{{ monthTitle }} · {{ items.length }}</h3>
            <div class="gh-seg mode">
              <button :class="{ on: settings.mode === 'slide' }" @click="settings.mode = 'slide'"><Presentation :size="13" />One by one</button>
              <button :class="{ on: settings.mode === 'grid' }" @click="settings.mode = 'grid'"><LayoutGrid :size="13" />All together</button>
            </div>
          </div>
          <template v-if="items.length">
            <div v-if="settings.mode === 'slide'" class="now">
              <component :is="items[index].kind === 'birthday' ? Cake : Heart" :size="28" />
              <div><strong>{{ items[index].label }}</strong><br /><span class="muted-light">{{ items[index].line }} · {{ items[index].day }}</span></div>
              <span class="pos">{{ index + 1 }} / {{ items.length }}</span>
            </div>
            <div v-if="settings.mode === 'slide'" class="gh-row">
              <button class="btn" aria-label="Previous" @click="go(-1)"><ChevronLeft :size="16" /></button>
              <button class="btn btn-primary" @click="playing ? pause() : play()"><component :is="playing ? Pause : Play" :size="14" />{{ playing ? 'Pause' : 'Play slideshow' }}</button>
              <button class="btn" aria-label="Next" @click="go(1)"><ChevronRight :size="16" /></button>
              <label class="secs">Every <select v-model.number="settings.seconds" class="input"><option v-for="s in [4, 6, 8, 12]" :key="s" :value="s">{{ s }}s</option></select></label>
            </div>
          </template>
          <p v-else class="muted-light">No {{ settings.kind === 'both' ? 'birthday or anniversary' : settings.kind === 'birthdays' ? 'birthday' : 'anniversary' }} celebrants in {{ MONTHS[month - 1] }}{{ settings.area ? ` in ${settings.area}` : '' }}. Members need a Birthday or Wedding Date.</p>
        </section>
        <section class="card gh-panel">
          <h3 class="gh-title">Celebrants ({{ items.length }} of {{ allItems.length }} shown)</h3>
          <p class="gh-tiny">Untick anyone who should not appear on the screen. Click a name to show it now.</p>
          <ul class="gh-list tall">
            <li v-for="item in allItems" :key="item.key" :class="{ current: settings.mode === 'slide' && items[index]?.key === item.key }">
              <input type="checkbox" :checked="!hidden.has(item.key)" :aria-label="`Show ${item.label}`" @change="toggleHidden(item)" />
              <component :is="item.kind === 'birthday' ? Cake : Heart" :size="14" class="kind" />
              <button class="link-btn name" :disabled="hidden.has(item.key)" @click="index = items.findIndex((entry) => entry.key === item.key)">{{ item.label }}</button>
              <span class="gh-tiny">{{ item.day }}</span>
            </li>
          </ul>
        </section>
      </div>
      <aside class="gh-side"><LivePanel v-if="host" :host="host" /></aside>
    </div>
  </div>
</template>

<style scoped>
.mode { min-width: 260px; }
.now { display: flex; align-items: center; gap: 14px; padding: 14px 16px; border-radius: 14px; background: rgba(255,255,255,0.08); color: #facc15; }
.now strong { font-size: 20px; color: #fff; }
.pos { margin-left: auto; font-weight: 700; color: #fff; opacity: 0.8; }
.secs { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; color: rgba(255,255,255,0.8); }
.secs .input { width: auto; padding: 4px 8px; }
.tall { max-height: 420px; }
.gh-list li.current { outline: 2px solid var(--accent); }
.kind { color: var(--accent); flex: none; }
.name { flex: 1; text-align: left; color: var(--ink); }
</style>
