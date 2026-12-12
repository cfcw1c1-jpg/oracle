<script setup>
import { Gamepad2, MonitorPlay } from 'lucide-vue-next';
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { loadSaved, saveLocal } from '@/lib/gameKit';
import { isPublicKey, isToken, joinGame, loadSigner, playerIdOf } from '@/lib/gameLive';

// Players' page, opened from the QR on the display screen or the players' link.
// Shows the phone side of the game the host has open (Bingo card, quiz
// answers, poll); for other games it asks people to watch the screen.
const PLAYS = {
  bingo: defineAsyncComponent(() => import('@/components/games/play/PlayBingo.vue')),
  couple: defineAsyncComponent(() => import('@/components/games/play/PlayCouple.vue')),
  quiz: defineAsyncComponent(() => import('@/components/games/play/PlayQuiz.vue')),
  poll: defineAsyncComponent(() => import('@/components/games/play/PlayPoll.vue')),
};
const GAME_NAMES = { roulette: 'Roulette', raffle: 'Prize Raffle', teams: 'Team Picker', whoami: 'Who Am I?', spotlight: 'Celebrants Spotlight' };

const route = useRoute();
const token = String(route.query.s ?? '');
// The host's public key: only messages it signed are believed (see gameLive.js).
const hostKey = String(route.query.k ?? '');
const isValid = isToken(token) && isPublicKey(hostKey);

// This phone's signing key and player id for this link, so a refresh keeps
// the same player. The id is made from the key, so no one else can use it.
const PLAYER_KEY = `oracle-game-player:${token}`;
const player = ref(null);
const failed = ref(false);
function updatePlayer(changes) {
  player.value = { ...player.value, ...changes };
  saveLocal(PLAYER_KEY, { ...player.value, jwk: signer?.jwk });
}

const state = ref({});
const status = ref('connecting');
const heard = ref(false);
const listeners = new Set();
const bus = { on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); } };
let live = null;
let signer = null;
let closed = false;

function send(payload) {
  if (player.value) live?.send({ ...payload, from: player.value.id });
}

onMounted(async () => {
  if (!isValid) return;
  const saved = loadSaved(PLAYER_KEY, null) ?? {};
  try {
    signer = await loadSigner(saved.jwk);
  } catch {
    failed.value = true;
    return;
  }
  if (closed) return;
  const rest = { ...saved };
  delete rest.jwk;
  player.value = { ...rest, id: await playerIdOf(signer.publicKey) };
  saveLocal(PLAYER_KEY, { ...player.value, jwk: signer.jwk });
  live = joinGame('play', token, 'player', {
    signer,
    trust: hostKey,
    onState: (next) => { heard.value = true; state.value = next; },
    // Only messages for everyone, or for this phone.
    onMessage: (message) => { if (!message.to || message.to === player.value?.id) listeners.forEach((fn) => fn(message)); },
    onStatus: (next) => { status.value = next; },
  });
});
onBeforeUnmount(() => {
  closed = true;
  live?.close();
});

const playComponent = computed(() => PLAYS[state.value.game] ?? null);
</script>

<template>
  <div class="play-page">
    <header class="top">
      <img src="/oracle-logo.png" alt="" />
      <strong>ORACLE</strong>
      <small>Games</small>
      <span class="status" :class="status"><span class="dot" />{{ status === 'live' ? (heard ? 'Live' : 'Waiting for host') : status === 'error' ? 'Reconnecting…' : 'Connecting…' }}</span>
    </header>
    <main class="body">
      <div v-if="!isValid" class="card message">
        <h1>This link is not valid.</h1>
        <p class="muted">Scan the QR code on the screen again.</p>
      </div>
      <div v-else-if="failed" class="card message">
        <h1>This browser cannot join.</h1>
        <p class="muted">Open the link in an up-to-date browser such as Chrome or Safari.</p>
      </div>
      <component :is="playComponent" v-else-if="playComponent && player" :key="state.game" :state="state" :player="player" :send="send" :bus="bus" @player="updatePlayer" />
      <div v-else class="card message">
        <span class="icon"><component :is="state.game ? MonitorPlay : Gamepad2" :size="34" /></span>
        <h1>{{ state.game ? `${GAME_NAMES[state.game] || 'The game'} is on the screen` : heard ? 'Get ready!' : 'Waiting for the host…' }}</h1>
        <p class="muted">{{ state.game ? 'Watch the big screen. When a game needs your phone, it appears here by itself.' : 'Keep this page open. The game appears here when the host starts it.' }}</p>
      </div>
    </main>
  </div>
</template>

<style scoped>
.play-page { min-height: 100vh; min-height: 100dvh; display: flex; flex-direction: column; background: var(--bg); }
.top { display: flex; align-items: center; gap: 8px; padding: 12px 16px; background: var(--surface); border-bottom: 1px solid var(--line); position: sticky; top: 0; z-index: 5; }
.top img { width: 24px; height: 21px; object-fit: contain; }
.top strong { font-size: 15px; letter-spacing: 2px; }
.top small { font-size: 11px; letter-spacing: 1px; color: var(--muted); margin-top: 2px; }
.status { margin-left: auto; display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--muted); }
.status .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--warning); }
.status.live .dot { background: var(--success); }
.status.error .dot { background: var(--danger); }
.body { flex: 1; width: 100%; max-width: 520px; margin: 0 auto; padding: 16px; display: flex; flex-direction: column; gap: 14px; }
.message { padding: 28px 20px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 8px; }
.message h1 { margin: 0; font-size: 20px; }
.message p { margin: 0; }
.icon { width: 64px; height: 64px; display: grid; place-items: center; border-radius: 50%; background: var(--accent-soft); color: var(--accent); }
</style>
