<script setup>
import { Download, Eye, EyeOff, Pause, Play, Shuffle, SkipForward, Users } from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import ActivityPicker from '@/components/games/ActivityPicker.vue';
import LivePanel from '@/components/games/LivePanel.vue';
import SearchInput from '@/components/SearchInput.vue';
import { useGameHost } from '@/composables/useGameHost';
import { exportCsv } from '@/lib/data';
import { formatDay, loadSaved, normalizeKey, peopleOf, saveLocal, shuffle, titleCase } from '@/lib/gameKit';
import { membersByIds } from '@/lib/gameMembers';
import './gameHost.css';

// Team Picker: splits an activity's attendees into balanced teams, keeping
// households together and spreading areas if asked, then reveals the teams on
// the display screen one name at a time.
const TEAM_COLORS = [
  { name: 'Red', color: '#e11d48' }, { name: 'Blue', color: '#2563eb' }, { name: 'Green', color: '#16a34a' }, { name: 'Yellow', color: '#eab308' },
  { name: 'Purple', color: '#9333ea' }, { name: 'Orange', color: '#ea580c' }, { name: 'Teal', color: '#0d9488' }, { name: 'Pink', color: '#db2777' },
  { name: 'Indigo', color: '#4f46e5' }, { name: 'Lime', color: '#65a30d' }, { name: 'Cyan', color: '#0891b2' }, { name: 'Brown', color: '#92400e' },
];

const STORE_KEY = 'oracle-teams:v1';
const stored = loadSaved(STORE_KEY, {});
const settings = reactive({ by: 'count', count: 4, size: 6, households: true, areas: true, naming: 'colors', ...(stored.settings ?? {}) });
const perActivity = reactive(stored.perActivity ?? {});
watch([settings, perActivity], () => saveLocal(STORE_KEY, { settings, perActivity }), { deep: true });

const activity = ref(null);
const session = computed(() => {
  const id = activity.value?.id;
  if (!id) return null;
  if (!perActivity[id]) perActivity[id] = { teams: [], revealed: 0, excluded: [] };
  return perActivity[id];
});
const subtitle = computed(() => (activity.value ? `${formatDay(activity.value.startsAt)}${activity.value.areaName ? ` · ${activity.value.areaName}` : ''}` : ''));
const people = computed(() => peopleOf(activity.value));
const excludedSet = computed(() => new Set(session.value?.excluded ?? []));
const included = computed(() => people.value.filter((person) => !excludedSet.value.has(person.key)));

// ---------- Making teams ----------

const making = ref(false);
const makeError = ref('');

function teamName(index) {
  if (settings.naming === 'colors') return `Team ${TEAM_COLORS[index % TEAM_COLORS.length].name}${index >= TEAM_COLORS.length ? ` ${Math.floor(index / TEAM_COLORS.length) + 1}` : ''}`;
  return `Team ${index + 1}`;
}

async function makeTeams() {
  if (!session.value || !included.value.length) return;
  making.value = true;
  makeError.value = '';
  try {
    // Households and areas come from Members; people without a Member ID go alone.
    const details = settings.households || settings.areas ? await membersByIds(included.value.map((person) => person.memberId)) : new Map();
    const units = new Map();
    for (const person of included.value) {
      const member = person.memberId ? details.get(person.memberId.toUpperCase()) : null;
      const household = settings.households && member?.NameOfHouseholdHead ? `hh:${normalizeKey(member.NameOfHouseholdHead)}` : `p:${person.key}`;
      if (!units.has(household)) units.set(household, { people: [], area: member?.AreaName ?? '' });
      units.get(household).people.push({ key: person.key, label: person.label, area: member?.AreaName ? titleCase(member.AreaName) : '' });
    }
    const total = included.value.length;
    const count = Math.max(1, Math.min(total, settings.by === 'count' ? Number(settings.count) || 2 : Math.ceil(total / Math.max(1, Number(settings.size) || 1))));
    const teams = Array.from({ length: count }, (_, index) => ({ id: `t${index}`, name: teamName(index), color: TEAM_COLORS[index % TEAM_COLORS.length].color, members: [] }));
    // Biggest households first; each goes to the smallest team, then (if
    // spreading areas) the one with fewest from its area; ties broken at random.
    const ordered = shuffle([...units.values()]).sort((a, b) => b.people.length - a.people.length);
    for (const unit of ordered) {
      const areaCount = (team) => (settings.areas && unit.area ? team.members.filter((member) => member.area === titleCase(unit.area)).length : 0);
      const candidates = shuffle(teams).sort((a, b) => (a.members.length - b.members.length) || (areaCount(a) - areaCount(b)));
      candidates[0].members.push(...unit.people);
    }
    teams.forEach((team) => { team.members = shuffle(team.members); });
    session.value.teams = teams;
    session.value.revealed = 0;
  } catch (error) {
    makeError.value = error.message || 'Could not make the teams.';
  } finally {
    making.value = false;
  }
}

// ---------- Revealing ----------
// One name per team in turn: everyone's first member, then everyone's second...

const revealOrder = computed(() => {
  const teams = session.value?.teams ?? [];
  const longest = Math.max(0, ...teams.map((team) => team.members.length));
  const order = [];
  for (let row = 0; row < longest; row += 1) teams.forEach((team, teamIndex) => { if (team.members[row]) order.push({ teamIndex, row }); });
  return order;
});
const totalMembers = computed(() => revealOrder.value.length);
const revealed = computed(() => Math.min(session.value?.revealed ?? 0, totalMembers.value));
const isShown = (teamIndex, row) => revealOrder.value.findIndex((item) => item.teamIndex === teamIndex && item.row === row) < revealed.value;

function revealNext() {
  if (session.value && revealed.value < totalMembers.value) session.value.revealed = revealed.value + 1;
}
function revealAll() {
  if (session.value) session.value.revealed = totalMembers.value;
  stopAuto();
}
function hideAll() {
  if (session.value) session.value.revealed = 0;
  stopAuto();
}
const auto = ref(false);
let autoTimer = 0;
function stopAuto() {
  auto.value = false;
  clearInterval(autoTimer);
}
function toggleAuto() {
  if (auto.value) return stopAuto();
  auto.value = true;
  revealNext();
  autoTimer = setInterval(() => {
    revealNext();
    if (revealed.value >= totalMembers.value) stopAuto();
  }, 1400);
}
onBeforeUnmount(stopAuto);

function onKey(event) {
  if (event.target.closest?.('input, textarea, select, button')) return;
  if (event.key === ' ' || event.key === 'ArrowRight') {
    event.preventDefault();
    revealNext();
  }
}
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));

// ---------- Editing ----------

function moveMember(fromIndex, member, toIndex) {
  const teams = session.value.teams;
  teams[fromIndex].members = teams[fromIndex].members.filter((entry) => entry.key !== member.key);
  teams[toIndex].members.push(member);
}
function reshuffleNames() {
  if (!session.value?.teams.length) return;
  const all = shuffle(session.value.teams.flatMap((team) => team.members));
  session.value.teams.forEach((team) => { team.members = []; });
  all.forEach((member, index) => session.value.teams[index % session.value.teams.length].members.push(member));
  session.value.revealed = 0;
}
function exportTeams() {
  const rows = (session.value?.teams ?? []).flatMap((team) => team.members.map((member) => ({ team: team.name, ...member })));
  exportCsv(`teams-${activity.value?.name ?? 'teams'}`, [
    { key: 'team', label: 'Team' }, { key: 'label', label: 'Name' }, { key: 'area', label: 'Area' },
  ], rows);
}

const listQuery = ref('');
const filteredPeople = computed(() => {
  const query = listQuery.value.trim().toLowerCase();
  return people.value.filter((person) => !query || person.label.toLowerCase().includes(query));
});
function toggleExcluded(person) {
  const list = session.value.excluded;
  session.value.excluded = list.includes(person.key) ? list.filter((key) => key !== person.key) : [...list, person.key];
}

// ---------- Display screen ----------

const lastShown = computed(() => (revealed.value ? revealOrder.value[revealed.value - 1] : null));
const host = useGameHost(() => ({
  game: 'teams',
  title: activity.value?.name ?? 'Team Picker',
  subtitle: subtitle.value,
  teams: (session.value?.teams ?? []).map((team, teamIndex) => ({
    name: team.name, color: team.color, size: team.members.length,
    members: team.members.filter((_, row) => isShown(teamIndex, row)).map((member) => member.label),
  })),
  revealed: revealed.value,
  total: totalMembers.value,
  last: lastShown.value ? { teamIndex: lastShown.value.teamIndex, label: session.value.teams[lastShown.value.teamIndex].members[lastShown.value.row]?.label } : null,
}));
watch(() => [session.value?.teams, revealed.value, subtitle.value], () => host?.publish(), { deep: true });
</script>

<template>
  <div class="gh">
    <ActivityPicker v-model="activity" storage-key="teams" :disabled="making" />
    <div v-if="activity && session" class="gh-layout">
      <div class="gh-main">
        <section class="card gh-panel">
          <div class="gh-panel-head">
            <h3 class="gh-big-title">Teams<template v-if="session.teams.length"> · {{ revealed }} of {{ totalMembers }} revealed on screen</template></h3>
            <div class="gh-row">
              <button class="btn btn-primary" :disabled="making || !included.length" @click="makeTeams"><Users :size="14" />{{ making ? 'Making…' : session.teams.length ? 'Make new teams' : 'Make teams' }}</button>
            </div>
          </div>
          <p v-if="makeError" class="notice">{{ makeError }}</p>
          <template v-if="session.teams.length">
            <div class="gh-row">
              <button class="btn btn-sm btn-primary" :disabled="revealed >= totalMembers" @click="revealNext"><SkipForward :size="13" />Reveal next</button>
              <button class="btn btn-sm" :disabled="revealed >= totalMembers" @click="toggleAuto"><component :is="auto ? Pause : Play" :size="13" />{{ auto ? 'Pause' : 'Auto reveal' }}</button>
              <button class="btn btn-sm" :disabled="revealed >= totalMembers" @click="revealAll"><Eye :size="13" />Reveal all</button>
              <button class="btn btn-sm" :disabled="!revealed" @click="hideAll"><EyeOff :size="13" />Hide all</button>
              <button class="btn btn-sm" title="Same number of teams, names mixed again" @click="reshuffleNames"><Shuffle :size="13" />Reshuffle</button>
              <button class="btn btn-sm" @click="exportTeams"><Download :size="13" />CSV</button>
            </div>
            <p class="gh-tiny">Press Space or → to reveal the next name. Names not yet revealed are faded here and hidden on the screen.</p>
            <div class="teams">
              <div v-for="(team, teamIndex) in session.teams" :key="team.id" class="team" :style="{ '--team': team.color }">
                <div class="team-head"><input v-model="team.name" class="team-name" aria-label="Team name" /><span class="team-count">{{ team.members.length }}</span></div>
                <ul>
                  <li v-for="(member, row) in team.members" :key="member.key" :class="{ hidden: !isShown(teamIndex, row) }">
                    <span class="gh-grow">{{ member.label }}<small v-if="member.area">{{ member.area }}</small></span>
                    <select class="move" aria-label="Move to another team" :value="teamIndex" @change="moveMember(teamIndex, member, Number($event.target.value))">
                      <option v-for="(other, otherIndex) in session.teams" :key="other.id" :value="otherIndex">{{ otherIndex === teamIndex ? 'Move…' : other.name }}</option>
                    </select>
                  </li>
                </ul>
              </div>
            </div>
          </template>
          <p v-else class="gh-tiny">Choose how to split {{ included.length }} people on the right, then press Make teams.</p>
        </section>
      </div>

      <aside class="gh-side">
        <LivePanel v-if="host" :host="host" />
        <section class="card gh-panel">
          <h3 class="gh-title">How to split</h3>
          <div class="gh-seg">
            <button :class="{ on: settings.by === 'count' }" @click="settings.by = 'count'">Number of teams</button>
            <button :class="{ on: settings.by === 'size' }" @click="settings.by = 'size'">People per team</button>
          </div>
          <label v-if="settings.by === 'count'" class="field"><span class="field-label">Teams</span><input v-model.number="settings.count" class="input" type="number" min="2" max="30" /></label>
          <label v-else class="field"><span class="field-label">People per team</span><input v-model.number="settings.size" class="input" type="number" min="2" max="100" /></label>
          <label class="check"><input v-model="settings.households" type="checkbox" />Keep households together</label>
          <label class="check"><input v-model="settings.areas" type="checkbox" />Spread areas across teams</label>
          <h3 class="gh-title">Team names</h3>
          <div class="gh-seg">
            <button :class="{ on: settings.naming === 'colors' }" @click="settings.naming = 'colors'">Colors</button>
            <button :class="{ on: settings.naming === 'numbers' }" @click="settings.naming = 'numbers'">Numbers</button>
          </div>
          <p class="gh-tiny">You can rename any team on its card.</p>
        </section>
        <section class="card gh-panel">
          <div class="gh-panel-head">
            <h3 class="gh-title">Attendees ({{ included.length }} of {{ people.length }})</h3>
            <div class="gh-row">
              <button class="link-btn tiny" @click="session.excluded = []">All</button>
              <button class="link-btn tiny" @click="session.excluded = people.map((person) => person.key)">None</button>
            </div>
          </div>
          <SearchInput v-model="listQuery" placeholder="Search attendees" />
          <ul class="people">
            <li v-for="person in filteredPeople" :key="person.key">
              <label class="check"><input type="checkbox" :checked="!excludedSet.has(person.key)" @change="toggleExcluded(person)" />{{ person.label }}</label>
            </li>
          </ul>
        </section>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.teams { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; }
.team { border: 1px solid var(--line); border-top: 5px solid var(--team); border-radius: var(--radius-md); background: var(--surface); overflow: hidden; }
.team-head { display: flex; align-items: center; gap: 6px; padding: 8px 10px; background: color-mix(in srgb, var(--team) 10%, var(--surface)); }
.team-name { flex: 1; min-width: 0; border: 0; background: transparent; font: inherit; font-weight: 700; color: var(--ink); padding: 2px 0; }
.team-name:focus { outline: 2px solid var(--team); border-radius: 4px; }
.team-count { font-size: 12px; font-weight: 700; color: #fff; background: var(--team); border-radius: 999px; padding: 1px 8px; }
.team ul { list-style: none; margin: 0; padding: 6px; display: flex; flex-direction: column; gap: 2px; }
.team li { display: flex; align-items: center; gap: 4px; padding: 4px 6px; border-radius: 6px; font-size: 13px; transition: opacity 0.3s; }
.team li:hover { background: var(--surface-hover); }
.team li small { display: block; font-size: 11px; color: var(--muted); }
.team li.hidden { opacity: 0.4; }
.move { width: 72px; font-size: 11px; border: 1px solid var(--line); border-radius: 6px; background: var(--surface); color: var(--ink-2); padding: 2px; }
.people { list-style: none; margin: 0; padding: 0; max-height: 300px; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; }
.people .check { width: 100%; padding: 4px; }
</style>
