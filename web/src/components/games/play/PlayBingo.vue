<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { colorOf, letterOf, LETTERS, PATTERNS } from '@/lib/bingo';
import { loadSaved, saveLocal } from '@/lib/gameKit';

// Bingo on a player's phone: join with Member ID or name, get a card, mark it
// (or let it mark itself), and press BINGO. The host checks the claim.
const props = defineProps({ state: Object, player: Object, send: Function, bus: Object });
const emit = defineEmits(['player']);

const joinText = ref(props.player.bingoText ?? '');
const joining = ref(false);
const joinError = ref('');
// { card, label, round }: the host sends the card, so no Member ID reaches the phone.
const isCard = (card) => Array.isArray(card) && card.length === 5 && card.every((column) => Array.isArray(column) && column.length === 5);
const joined = ref(props.player.bingo && props.player.bingo.round === props.state.round && isCard(props.player.bingo.card) ? props.player.bingo : null);
const claim = ref(null); // { pending } | { ok, message }

function join() {
  if (!joinText.value.trim()) return;
  joining.value = true;
  joinError.value = '';
  props.send({ type: 'join', text: joinText.value.trim() });
}
const off = props.bus.on((message) => {
  if (message.type === 'joined') {
    joining.value = false;
    if (!message.ok) {
      joinError.value = message.message;
      return;
    }
    if (!isCard(message.card)) return;
    joined.value = { card: message.card, label: message.label, round: message.round };
    emit('player', { bingo: joined.value, bingoText: joinText.value.trim() });
  } else if (message.type === 'claimResult') {
    claim.value = { ok: message.ok, message: message.message };
  }
});
onBeforeUnmount(off);
// A new game: same player, new card (join again quietly).
watch(() => props.state.round, (round) => {
  claim.value = null;
  if (joined.value && joined.value.round !== round && props.player.bingoText) {
    joinText.value = props.player.bingoText;
    joined.value = null;
    join();
  }
});
// Rejoin after a refresh so the host knows this phone.
if (joined.value && props.player.bingoText) props.send({ type: 'join', text: props.player.bingoText });

const card = computed(() => joined.value?.card ?? null);
const calledSet = computed(() => new Set(props.state.called ?? []));
const last = computed(() => (props.state.called ?? []).slice(-1)[0] ?? null);

const MARKS_KEY = computed(() => `oracle-bingo-marks:${props.state.round}:${props.player.id}`);
const marks = ref(new Set());
const autoMark = ref(props.player.bingoAuto ?? true);
watch(MARKS_KEY, (key) => { marks.value = new Set(loadSaved(key, [])); }, { immediate: true });
watch(autoMark, (value) => emit('player', { bingoAuto: value }));
function toggle(number) {
  if (!number) return;
  const next = new Set(marks.value);
  if (next.has(number)) next.delete(number); else next.add(number);
  marks.value = next;
  saveLocal(MARKS_KEY.value, [...next]);
}
const isMarked = (number) => number === 0 || marks.value.has(number) || (autoMark.value && calledSet.value.has(number));

function callBingo() {
  claim.value = { pending: true };
  props.send({ type: 'claim' });
  navigator.vibrate?.(80);
}
</script>

<template>
  <div class="bingo">
    <div class="card intro">
      <h1>Bingo</h1>
      <p class="muted small">Win with: <strong>{{ PATTERNS[state.pattern]?.label }}</strong> ({{ PATTERNS[state.pattern]?.hint }})</p>
    </div>

    <div v-if="!joined" class="card join">
      <label class="field"><span class="field-label">Your Member ID or full name</span>
        <input v-model="joinText" class="input" autocomplete="off" placeholder="e.g. 1234-5678 or Juan Dela Cruz" @keydown.enter="join" />
      </label>
      <p v-if="state.allowGuests" class="muted small">Guests can join with their name.</p>
      <button class="btn btn-primary btn-block" :disabled="joining || !joinText.trim()" @click="join">{{ joining ? 'Joining…' : 'Get my card' }}</button>
      <p v-if="joinError" class="text-danger small">{{ joinError }}</p>
    </div>

    <template v-else>
      <div class="last" :style="{ '--ball': colorOf(last ?? 1) }">
        <span class="last-ball"><template v-if="last"><small>{{ letterOf(last) }}</small>{{ last }}</template><template v-else>–</template></span>
        <span>{{ last ? 'Last number called' : 'Waiting for the first number' }}<br /><small class="muted">{{ (state.called ?? []).length }} of 75 called</small></span>
      </div>
      <div class="grid" role="grid" :aria-label="`Bingo card for ${joined.label}`">
        <span v-for="(letter, column) in LETTERS" :key="letter" class="head" :style="{ background: colorOf(column * 15 + 1) }">{{ letter }}</span>
        <template v-for="row in 5" :key="row">
          <button v-for="column in 5" :key="`${row}-${column}`" class="square" :class="{ marked: isMarked(card[column - 1][row - 1]), free: card[column - 1][row - 1] === 0, called: calledSet.has(card[column - 1][row - 1]) }" :style="{ '--ball': colorOf((column - 1) * 15 + 1) }" @click="toggle(card[column - 1][row - 1])">
            {{ card[column - 1][row - 1] === 0 ? '★' : card[column - 1][row - 1] }}
          </button>
        </template>
      </div>
      <label class="check auto"><input v-model="autoMark" type="checkbox" />Mark called numbers for me</label>
      <button class="bingo-btn" :disabled="claim?.pending" @click="callBingo">BINGO!</button>
      <p v-if="claim?.pending" class="muted small center">Checking with the host…</p>
      <p v-else-if="claim" class="claim" :class="claim.ok ? 'ok' : 'no'">{{ claim.message }}</p>
      <p class="muted tiny center">Playing as {{ joined.label }}</p>
    </template>
  </div>
</template>

<style scoped>
.bingo { display: flex; flex-direction: column; gap: 12px; }
.intro { padding: 14px 16px; }
.intro h1 { margin: 0; font-size: 22px; }
.intro p { margin: 4px 0 0; }
.join { padding: 16px; display: flex; flex-direction: column; gap: 10px; }
.last { display: flex; align-items: center; gap: 12px; }
.last-ball { width: 64px; height: 64px; flex: none; border-radius: 50%; display: flex; flex-direction: column; align-items: center; justify-content: center; font-size: 24px; font-weight: 900; line-height: 1; color: #fff; background: radial-gradient(circle at 28% 22%, rgba(255,255,255,0.75) 0 5%, var(--ball) 40%, color-mix(in srgb, var(--ball) 55%, #000)); text-shadow: 0 2px 6px rgba(0,0,0,0.45); }
.last-ball small { font-size: 12px; }
.grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; }
.head { display: grid; place-items: center; height: 40px; border-radius: 10px; color: #fff; font-weight: 900; font-size: 22px; }
.square { aspect-ratio: 1; border-radius: 12px; border: 2px solid var(--line); background: var(--surface); color: var(--ink); font: inherit; font-size: 22px; font-weight: 800; cursor: pointer; transition: background 0.2s, transform 0.1s; }
.square:active { transform: scale(0.94); }
.square.called:not(.marked) { border-color: var(--ball); }
.square.marked { background: var(--ball); border-color: var(--ball); color: #fff; }
.square.free { background: #facc15; border-color: #facc15; color: #2a2100; }
.auto { align-self: center; }
.bingo-btn { padding: 18px; border: 0; border-radius: 18px; font: inherit; font-size: 28px; font-weight: 900; letter-spacing: 0.08em; color: #fff; background: linear-gradient(135deg, #e11d48, #9333ea); box-shadow: 0 10px 24px rgba(225, 29, 72, 0.35); cursor: pointer; }
.bingo-btn:active { transform: scale(0.97); }
.bingo-btn:disabled { opacity: 0.6; }
.claim { margin: 0; padding: 12px; border-radius: 12px; text-align: center; font-weight: 700; }
.claim.ok { background: var(--success-soft); color: var(--success); }
.claim.no { background: var(--danger-soft); color: var(--danger); }
.center { text-align: center; margin: 0; }
.tiny { font-size: 11.5px; }
</style>
