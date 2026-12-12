<script setup>
import { CircleCheck, CircleX, Dices, Pause, Play, Printer, RotateCcw, Search, Undo2 } from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import ActivityPicker from '@/components/games/ActivityPicker.vue';
import LivePanel from '@/components/games/LivePanel.vue';
import { useGameHost } from '@/composables/useGameHost';
import { colorOf, letterOf, LETTERS, makeCard, PATTERNS, winningSquares } from '@/lib/bingo';
import { confirmAction } from '@/lib/data';
import { formatDay, loadSaved, normalizeKey, peopleOf, randomId, randomInt, saveLocal, sounds } from '@/lib/gameKit';
import './gameHost.css';

// Bingo: the host draws the balls; players join on their phones with their
// Member ID or name (from the activity's attendees) and get their own card.
// A BINGO claim is checked here against the numbers called. Cards can also be
// printed for people without a phone, and checked by Member ID.
const STORE_KEY = 'oracle-bingo:v1';
const saved = loadSaved(STORE_KEY, {});
const settings = reactive({ pattern: 'line', guests: false, autoSeconds: 8, ...(saved.settings ?? {}) });
const game = reactive({ round: randomId(), called: [], winners: [], claims: [], players: {}, ...(saved.game ?? {}) });
watch([settings, game], () => saveLocal(STORE_KEY, { settings, game }), { deep: true });

const activity = ref(null);
const subtitle = computed(() => (activity.value ? `${formatDay(activity.value.startsAt)}${activity.value.areaName ? ` · ${activity.value.areaName}` : ''}` : ''));
const people = computed(() => peopleOf(activity.value));
const calledSet = computed(() => new Set(game.called));
const last = computed(() => game.called[game.called.length - 1] ?? null);

// ---------- Drawing ----------

const rolling = ref(false);
const rollingNumber = ref(null);
function draw() {
  if (rolling.value || game.called.length >= 75) return;
  const remaining = Array.from({ length: 75 }, (_, index) => index + 1).filter((number) => !calledSet.value.has(number));
  const number = remaining[randomInt(remaining.length)];
  rolling.value = true;
  let ticks = 0;
  const roll = setInterval(() => {
    rollingNumber.value = remaining[randomInt(remaining.length)];
    sounds.tick();
    ticks += 1;
    if (ticks < 12) return;
    clearInterval(roll);
    rollingNumber.value = null;
    rolling.value = false;
    game.called.push(number);
    sounds.ding();
  }, 70);
}
function undoLast() {
  if (game.called.length && confirmAction('Take back the last number?', `${letterOf(last.value)} ${last.value} is removed from the numbers called.`)) game.called.pop();
}
const autoOn = ref(false);
let autoTimer = 0;
function stopAuto() {
  autoOn.value = false;
  clearInterval(autoTimer);
}
function toggleAuto() {
  if (autoOn.value) return stopAuto();
  autoOn.value = true;
  draw();
  autoTimer = setInterval(() => {
    if (game.called.length >= 75) return stopAuto();
    draw();
  }, Math.max(4, Number(settings.autoSeconds) || 8) * 1000);
}
onBeforeUnmount(stopAuto);
function newGame() {
  if (game.called.length && !confirmAction('Start a new game?', 'Numbers, winners and claims are cleared, and every player gets a new card.')) return;
  stopAuto();
  Object.assign(game, { round: randomId(), called: [], winners: [], claims: [] });
}
function onKey(event) {
  if (event.target.closest?.('input, textarea, select, button')) return;
  if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault();
    draw();
  }
}
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));

// ---------- Players and claims ----------

// Finds an attendee by Member ID or full name (either order).
function findAttendee(text) {
  const wanted = normalizeKey(text);
  if (!wanted) return { error: 'Enter your Member ID or name.' };
  const byId = people.value.find((person) => person.memberId && normalizeKey(person.memberId) === wanted);
  if (byId) return { person: byId };
  const byName = people.value.filter((person) => {
    const [last, first] = person.name.split(/,\s*/);
    return [normalizeKey(person.label), normalizeKey(`${last} ${first ?? ''}`), normalizeKey(`${first ?? ''} ${last}`)].includes(wanted);
  });
  if (byName.length === 1) return { person: byName[0] };
  if (byName.length > 1) return { error: 'More than one attendee has that name. Enter your Member ID.' };
  return { error: null };
}
function identify(text) {
  const found = findAttendee(text);
  if (found.person) return { key: found.person.memberId || found.person.key, label: found.person.label };
  if (found.error) return { error: found.error };
  if (settings.guests) return { key: `guest:${normalizeKey(text)}`, label: String(text).trim().slice(0, 40) };
  return { error: activity.value ? "You're not on this activity's attendance. Check your Member ID or ask the host." : 'The host has not chosen the activity yet.' };
}

function checkClaim(key) {
  return Boolean(winningSquares(makeCard(game.round, key), calledSet.value, settings.pattern));
}
function recordWin(player) {
  if (game.winners.some((winner) => winner.key === player.key)) return;
  game.winners.push({ key: player.key, label: player.label, at: new Date().toISOString(), calls: game.called.length });
  sounds.fanfare();
}

const host = useGameHost(() => ({
  game: 'bingo',
  title: activity.value?.name ?? 'Bingo',
  subtitle: subtitle.value,
  round: game.round,
  pattern: settings.pattern,
  allowGuests: settings.guests,
  called: game.called,
  winners: game.winners.map((winner) => winner.label),
  players: Object.keys(game.players).length,
}));
watch(() => [game.called.length, game.winners.length, game.round, settings.pattern, settings.guests, subtitle.value, Object.keys(game.players).length], () => host?.publish());

host?.on('join', (message) => {
  const found = identify(message.text);
  if (found.error) {
    host.reply(message.from, { type: 'joined', ok: false, message: found.error });
    return;
  }
  game.players[message.from] = { key: found.key, label: found.label };
  // The card itself, not the Member ID: replies reach every phone on the link.
  host.reply(message.from, { type: 'joined', ok: true, card: makeCard(game.round, found.key), label: found.label, round: game.round });
});
host?.on('claim', (message) => {
  const player = game.players[message.from];
  if (!player) {
    host.reply(message.from, { type: 'claimResult', ok: false, message: 'Join the game first.' });
    return;
  }
  const ok = checkClaim(player.key);
  game.claims.unshift({ ...player, ok, at: new Date().toISOString(), calls: game.called.length });
  if (ok) recordWin(player);
  else sounds.wrong();
  host.reply(message.from, { type: 'claimResult', ok, message: ok ? 'BINGO! You won! Go to the host.' : 'Not yet: your card does not have the pattern with the numbers called so far.' });
});

// ---------- Checking a card by hand (printed cards) ----------

const checkText = ref('');
const checkResult = ref(null);
function checkByHand() {
  const found = identify(checkText.value);
  if (found.error) {
    checkResult.value = { ok: false, message: found.error };
    return;
  }
  const ok = checkClaim(found.key);
  checkResult.value = { ok, label: found.label, message: ok ? `${found.label} has BINGO.` : `${found.label} does not have the pattern yet.` };
  if (ok) recordWin(found);
}

// Printable cards for the activity's attendees, for this game only.
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
function printCards() {
  const list = people.value.length ? people.value : [];
  if (!list.length) return;
  const card = (person) => {
    const grid = makeCard(game.round, person.memberId || person.key);
    const cells = [0, 1, 2, 3, 4].map((row) => `<tr>${grid.map((column) => `<td>${column[row] === 0 ? '★' : column[row]}</td>`).join('')}</tr>`).join('');
    return `<div class="card"><div class="who">${escapeHtml(person.label)}<small>${escapeHtml(person.memberId)}</small></div><table><tr>${LETTERS.map((letter) => `<th>${letter}</th>`).join('')}</tr>${cells}</table></div>`;
  };
  const page = window.open('', '_blank');
  if (!page) return;
  page.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Bingo cards</title><style>
    body{font-family:system-ui,sans-serif;margin:16px} .cards{display:grid;grid-template-columns:repeat(2,1fr);gap:18px}
    .card{border:2px solid #222;border-radius:10px;padding:10px;break-inside:avoid} .who{font-weight:700;margin-bottom:6px;display:flex;justify-content:space-between}
    .who small{font-weight:400;color:#555} table{width:100%;border-collapse:collapse;table-layout:fixed} th{font-size:22px;padding:4px;background:#222;color:#fff}
    td{border:1px solid #444;text-align:center;font-size:22px;height:46px;font-weight:600} @media print{.noprint{display:none}}
  </style></head><body><p class="noprint">Cards for this game only. A new game gives new cards. <button onclick="print()">Print</button></p><div class="cards">${list.map(card).join('')}</div></body></html>`);
  page.document.close();
}

const board = computed(() => LETTERS.map((letter, column) => ({ letter, numbers: Array.from({ length: 15 }, (_, index) => column * 15 + index + 1) })));
</script>

<template>
  <div class="gh">
    <ActivityPicker v-model="activity" storage-key="bingo" />
    <div class="gh-layout">
      <div class="gh-main">
        <section class="gh-hero">
          <div class="draw-row">
            <div class="ball" :class="{ rolling }" :style="{ '--ball': colorOf(rollingNumber ?? last ?? 1) }">
              <template v-if="rollingNumber ?? last"><small>{{ letterOf(rollingNumber ?? last) }}</small>{{ rollingNumber ?? last }}</template>
              <template v-else>?</template>
            </div>
            <div class="draw-info">
              <h3 class="gh-big-title">{{ game.called.length }} of 75 called · {{ PATTERNS[settings.pattern].label }}</h3>
              <p class="muted-light">{{ Object.keys(game.players).length }} players joined · {{ game.winners.length }} winner{{ game.winners.length === 1 ? '' : 's' }}</p>
              <div class="gh-row">
                <button class="btn btn-primary" :disabled="rolling || game.called.length >= 75" @click="draw"><Dices :size="15" />Draw number</button>
                <button class="btn" :disabled="game.called.length >= 75" @click="toggleAuto"><component :is="autoOn ? Pause : Play" :size="14" />{{ autoOn ? 'Stop auto' : 'Auto draw' }}</button>
                <button class="btn" :disabled="!game.called.length || rolling" @click="undoLast"><Undo2 :size="14" />Undo</button>
                <button class="btn" @click="newGame"><RotateCcw :size="14" />New game</button>
              </div>
              <p class="muted-light">Press Space or Enter to draw.</p>
            </div>
          </div>
          <div class="board">
            <div v-for="(row, column) in board" :key="row.letter" class="board-row">
              <span class="board-letter" :style="{ background: colorOf(column * 15 + 1) }">{{ row.letter }}</span>
              <span v-for="number in row.numbers" :key="number" class="board-cell" :class="{ on: calledSet.has(number), last: number === last }" :style="{ '--ball': colorOf(number) }">{{ number }}</span>
            </div>
          </div>
        </section>

        <section class="card gh-panel">
          <h3 class="gh-title">Claims</h3>
          <ul v-if="game.claims.length" class="gh-list">
            <li v-for="(claim, index) in game.claims" :key="index">
              <component :is="claim.ok ? CircleCheck : CircleX" :size="16" :class="claim.ok ? 'text-success' : 'text-danger'" />
              <span class="gh-grow">{{ claim.label }}</span>
              <span class="gh-tiny">after {{ claim.calls }} numbers</span>
              <span class="pill" :class="claim.ok ? 'success' : 'danger'">{{ claim.ok ? 'BINGO' : 'Not yet' }}</span>
            </li>
          </ul>
          <p v-else class="gh-tiny">When a player presses BINGO on their phone, it is checked here automatically.</p>
          <h3 class="gh-title">Check a card by hand</h3>
          <div class="gh-input-row">
            <input v-model="checkText" class="input" placeholder="Member ID or name" @keydown.enter="checkByHand" />
            <button class="btn" @click="checkByHand"><Search :size="14" />Check</button>
          </div>
          <p v-if="checkResult" :class="checkResult.ok ? 'text-success' : 'text-danger'" class="small">{{ checkResult.message }}</p>
        </section>
      </div>

      <aside class="gh-side">
        <LivePanel v-if="host" :host="host" players />
        <section class="card gh-panel">
          <h3 class="gh-title">Winning pattern</h3>
          <div class="pattern-list">
            <button v-for="(pattern, key) in PATTERNS" :key="key" class="pattern-btn" :class="{ on: settings.pattern === key }" @click="settings.pattern = key">
              <strong>{{ pattern.label }}</strong><span>{{ pattern.hint }}</span>
            </button>
          </div>
          <label class="check"><input v-model="settings.guests" type="checkbox" />Let guests join by name (not on the attendance)</label>
          <label class="field"><span class="field-label">Auto draw every</span>
            <select v-model.number="settings.autoSeconds" class="input"><option v-for="s in [5, 8, 12, 20]" :key="s" :value="s">{{ s }} seconds</option></select>
          </label>
          <button class="btn btn-sm" :disabled="!people.length" @click="printCards"><Printer :size="13" />Print cards for attendees</button>
        </section>
        <section class="card gh-panel">
          <h3 class="gh-title">Winners</h3>
          <ol v-if="game.winners.length" class="gh-list">
            <li v-for="(winner, index) in game.winners" :key="winner.key"><span class="gh-num">#{{ index + 1 }}</span><span class="gh-grow">{{ winner.label }}</span><span class="gh-tiny">{{ winner.calls }} numbers</span></li>
          </ol>
          <p v-else class="gh-tiny">No winners yet.</p>
        </section>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.draw-row { display: flex; align-items: center; gap: 20px; flex-wrap: wrap; }
.draw-info { flex: 1; min-width: 240px; display: flex; flex-direction: column; gap: 8px; }
.ball { width: 120px; height: 120px; flex: none; border-radius: 50%; display: flex; flex-direction: column; align-items: center; justify-content: center; font-size: 44px; font-weight: 900; color: #fff; line-height: 1; background: radial-gradient(circle at 28% 22%, rgba(255,255,255,0.75) 0 5%, var(--ball) 40%, color-mix(in srgb, var(--ball) 60%, #000)); text-shadow: 0 2px 6px rgba(0,0,0,0.45); box-shadow: 0 10px 30px rgba(0,0,0,0.5); }
.ball small { font-size: 20px; opacity: 0.9; }
.ball.rolling { animation: shake 0.15s linear infinite; }
@keyframes shake { 0% { transform: rotate(-6deg); } 50% { transform: rotate(6deg); } 100% { transform: rotate(-6deg); } }
.board { display: flex; flex-direction: column; gap: 4px; }
.board-row { display: grid; grid-template-columns: 34px repeat(15, minmax(0, 1fr)); gap: 4px; }
.board-letter { display: grid; place-items: center; border-radius: 6px; font-weight: 900; }
.board-cell { display: grid; place-items: center; height: 30px; border-radius: 6px; font-size: 12.5px; font-weight: 700; background: rgba(255,255,255,0.06); color: rgba(255,255,255,0.45); transition: background 0.3s, color 0.3s; }
.board-cell.on { background: var(--ball); color: #fff; }
.board-cell.last { box-shadow: 0 0 0 2px #fff, 0 0 14px var(--ball); }
.pattern-list { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.pattern-btn { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
.pattern-btn span { font-size: 11px; color: var(--muted); }
.pattern-btn.on { border-color: var(--primary); box-shadow: 0 0 0 2px var(--accent-soft); }
@media (prefers-reduced-motion: reduce) { .ball.rolling { animation: none; } }
</style>
