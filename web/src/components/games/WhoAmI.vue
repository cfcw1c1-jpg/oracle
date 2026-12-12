<script setup>
import { CircleQuestionMark, Eye, EyeOff, Lightbulb, PartyPopper, SkipForward, UserX } from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import ActivityPicker from '@/components/games/ActivityPicker.vue';
import LivePanel from '@/components/games/LivePanel.vue';
import { useGameHost } from '@/composables/useGameHost';
import { formatDay, loadSaved, MONTHS, peopleOf, randomInt, saveLocal } from '@/lib/gameKit';
import { dateParts, membersByIds } from '@/lib/gameMembers';
import { memberRoleLabel } from '@/lib/members';
import './gameHost.css';

// Who Am I?: a mystery attendee is described on the display screen one clue at
// a time, from vague to specific, until the room guesses; then the name is revealed.
const STORE_KEY = 'oracle-whoami:v1';
const perActivity = reactive(loadSaved(STORE_KEY, {}));
watch(perActivity, () => saveLocal(STORE_KEY, perActivity), { deep: true });

const activity = ref(null);
const session = computed(() => {
  const id = activity.value?.id;
  if (!id) return null;
  if (!perActivity[id]) perActivity[id] = { featured: [], round: 0 };
  return perActivity[id];
});
const subtitle = computed(() => (activity.value ? `${formatDay(activity.value.startsAt)}${activity.value.areaName ? ` · ${activity.value.areaName}` : ''}` : ''));

// ---------- Clues ----------

function cluesFor(member, label) {
  const first = label.split(' ')[0] ?? '';
  const birthday = dateParts(member.Birthday);
  const wedding = dateParts(member.WeddingDate);
  const clp = dateParts(member.ClpGraduationDate);
  const role = member.PastoralService ? memberRoleLabel(member.PastoralService) : '';
  return [
    member.YearRegistered && `I joined the community in ${member.YearRegistered}.`,
    role && role !== 'Member' && `I serve as ${/^[aeiou]/i.test(role) ? 'an' : 'a'} ${role}.`,
    clp && `I graduated from CLP in ${clp.year}.`,
    wedding && `Our wedding anniversary is in ${MONTHS[wedding.month - 1]}.`,
    birthday && `My birthday is in ${MONTHS[birthday.month - 1]}.`,
    member.AreaName && `I belong to ${member.AreaName}.`,
    first && `My first name has ${first.replace(/[^\p{L}]/gu, '').length} letters.`,
    `My initials are ${label.split(' ').filter(Boolean).map((part) => `${part[0]}.`).join(' ')}`,
  ].filter(Boolean);
}

const details = ref(new Map());
const loading = ref(false);
const loadError = ref('');
// Each lookup has a number; a slower one for an earlier activity is ignored.
let lookup = 0;
watch(() => activity.value?.id, async () => {
  const mine = ++lookup;
  current.value = null;
  details.value = new Map();
  loadError.value = '';
  if (!activity.value) {
    loading.value = false;
    return;
  }
  loading.value = true;
  try {
    const found = await membersByIds(peopleOf(activity.value).map((person) => person.memberId));
    if (mine === lookup) details.value = found;
  } catch (error) {
    if (mine === lookup) loadError.value = error.message || 'Could not load member details.';
  } finally {
    if (mine === lookup) loading.value = false;
  }
});

// People with enough details to make a fair puzzle (at least four clues).
const candidates = computed(() => peopleOf(activity.value).flatMap((person) => {
  const member = person.memberId ? details.value.get(person.memberId.toUpperCase()) : null;
  if (!member) return [];
  const clues = cluesFor(member, person.label);
  return clues.length >= 4 ? [{ ...person, clues }] : [];
}));
const remaining = computed(() => candidates.value.filter((person) => !(session.value?.featured ?? []).includes(person.key)));

// ---------- Rounds ----------

const current = ref(null); // { person, shown, revealed }
const peek = ref(false);

function newRound() {
  const pool = remaining.value.length ? remaining.value : candidates.value;
  if (!pool.length || !session.value) return;
  if (!remaining.value.length) session.value.featured = [];
  const person = pool[randomInt(pool.length)];
  session.value.featured.push(person.key);
  session.value.round += 1;
  current.value = { person, shown: 1, revealed: false, round: session.value.round };
  peek.value = false;
}
function nextClue() {
  if (current.value && !current.value.revealed && current.value.shown < current.value.person.clues.length) current.value.shown += 1;
}
function reveal() {
  if (current.value) current.value.revealed = true;
}
function onKey(event) {
  if (event.target.closest?.('input, textarea, select, button')) return;
  if (event.key === ' ' || event.key === 'ArrowRight') {
    event.preventDefault();
    if (!current.value || current.value.revealed) newRound();
    else if (current.value.shown < current.value.person.clues.length) nextClue();
    else reveal();
  }
}
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));

const host = useGameHost(() => ({
  game: 'whoami',
  title: activity.value?.name ?? 'Who Am I?',
  subtitle: subtitle.value,
  round: current.value?.round ?? 0,
  clues: current.value ? current.value.person.clues.slice(0, current.value.shown) : [],
  totalClues: current.value?.person.clues.length ?? 0,
  name: current.value?.revealed ? current.value.person.label : null,
}));
watch(() => [current.value?.round, current.value?.shown, current.value?.revealed, subtitle.value], () => host?.publish());
</script>

<template>
  <div class="gh">
    <ActivityPicker v-model="activity" storage-key="whoami" />
    <div v-if="activity && session" class="gh-layout">
      <div class="gh-main">
        <section class="gh-hero">
          <div class="gh-panel-head">
            <h3 class="gh-big-title"><CircleQuestionMark :size="18" /> Who Am I?<template v-if="current"> · Round {{ current.round }}</template></h3>
            <span class="muted-light">{{ loading ? 'Loading member details…' : `${remaining.length} of ${candidates.length} people not yet featured` }}</span>
          </div>
          <p v-if="loadError" class="notice">{{ loadError }}</p>
          <p v-else-if="!loading && !candidates.length" class="muted-light">No attendee here has enough member details for clues. Attendees need a Member ID and details such as year joined, birthday and area.</p>
          <template v-if="current">
            <div class="secret">
              <span class="muted-light">The mystery person (only you see this):</span>
              <strong :class="{ blurred: !peek && !current.revealed }">{{ current.person.label }}</strong>
              <button class="btn btn-sm" @click="peek = !peek"><component :is="peek ? EyeOff : Eye" :size="13" />{{ peek ? 'Hide' : 'Peek' }}</button>
            </div>
            <ol class="clues">
              <li v-for="(clue, index) in current.person.clues" :key="index" :class="{ shown: index < current.shown }">
                <span class="clue-no">{{ index + 1 }}</span>{{ clue }}<small v-if="index >= current.shown">(not shown yet)</small>
              </li>
            </ol>
          </template>
          <div class="gh-row">
            <button class="btn btn-primary" :disabled="loading || !candidates.length" @click="newRound"><UserX :size="14" />{{ current ? 'Next mystery person' : 'Start' }}</button>
            <button class="btn" :disabled="!current || current.revealed || current.shown >= current.person.clues.length" @click="nextClue"><Lightbulb :size="14" />Next clue</button>
            <button class="btn" :disabled="!current || current.revealed" @click="reveal"><PartyPopper :size="14" />Reveal name</button>
            <button class="btn" :disabled="!current || current.revealed" title="Pick someone else without revealing" @click="newRound"><SkipForward :size="14" />Skip</button>
          </div>
          <p class="muted-light">Space or → moves on: next clue, then the reveal, then the next person.</p>
        </section>
      </div>
      <aside class="gh-side">
        <LivePanel v-if="host" :host="host" />
        <section class="card gh-panel">
          <h3 class="gh-title">How to play</h3>
          <p class="gh-tiny">A random attendee is chosen. Show the clues one by one on the screen; the first to shout the right name wins the round. Clues come from Members: year joined, service, CLP, anniversary and birthday month, area, then name hints. No dates or Member IDs are shown.</p>
        </section>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.secret { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 10px 14px; border-radius: 12px; background: rgba(0,0,0,0.25); }
.secret strong { font-size: 18px; transition: filter 0.2s; }
.secret strong.blurred { filter: blur(8px); user-select: none; }
.clues { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.clues li { display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-radius: 10px; background: rgba(255,255,255,0.05); opacity: 0.5; font-size: 14px; }
.clues li.shown { opacity: 1; background: rgba(250, 204, 21, 0.15); }
.clues li small { margin-left: auto; font-size: 11px; opacity: 0.7; }
.clue-no { width: 24px; height: 24px; flex: none; display: grid; place-items: center; border-radius: 50%; background: #facc15; color: #2a2100; font-size: 12px; font-weight: 800; }
</style>
