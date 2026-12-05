<script setup>
import { Trophy } from 'lucide-vue-next';
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import RouletteWheel from '@/components/games/RouletteWheel.vue';
import { isDisplayToken, openRouletteChannel } from '@/lib/rouletteLive';

// The Roulette's display screen, opened from the link on Games > Roulette.
// View only: it shows what the host's page sends (the wheel, each spin, the
// winner) and cannot spin or change anything itself.
const route = useRoute();
const token = String(route.query.s ?? '');
const isValid = isDisplayToken(token);

const SOUND_KEY = 'oracle-roulette-display-sound';
const wheelRef = ref(null);
const title = ref('Roulette');
const subtitle = ref('');
const entries = ref([]);
const winner = ref(null);
const recent = ref([]);
const hasActivity = ref(false);
const heardHost = ref(false);
const status = ref('connecting');
const sound = ref(localStorage.getItem(SOUND_KEY) !== 'off');
const tapped = ref(false);
let pendingWinner; // the host's winner, held until this screen's spin lands
let live = null;
let helloTimer = 0;

function setSound(value) {
  sound.value = value;
  try {
    localStorage.setItem(SOUND_KEY, value ? 'on' : 'off');
  } catch {
    // Storage can be refused; sound still follows the button for this visit.
  }
}

const isSpinning = () => Boolean(wheelRef.value?.isSpinning());

function showWinner(next) {
  if (isSpinning()) {
    pendingWinner = next;
    return;
  }
  pendingWinner = undefined;
  winner.value = next;
}

async function playSpin(spin, offset = 0) {
  winner.value = null;
  pendingWinner = undefined;
  if (spin.entries) entries.value = spin.entries;
  if (spin.title !== undefined) title.value = spin.title || 'Roulette';
  if (spin.subtitle !== undefined) subtitle.value = spin.subtitle;
  await nextTick();
  if (!wheelRef.value || entries.value.length !== spin.count) return;
  wheelRef.value.play(spin, offset);
}

function onLanded() {
  if (pendingWinner !== undefined) {
    winner.value = pendingWinner;
    pendingWinner = undefined;
  }
}

function onMessage(event, payload) {
  heardHost.value = true;
  if (event === 'spin') {
    playSpin(payload);
    return;
  }
  if (event === 'rotate') {
    if (!isSpinning()) wheelRef.value?.setRotation(Number(payload.rotation) || 0);
    return;
  }
  if (event !== 'state') return;
  hasActivity.value = Boolean(payload.hasActivity);
  title.value = payload.title || 'Roulette';
  subtitle.value = payload.subtitle || '';
  recent.value = Array.isArray(payload.recent) ? payload.recent : [];
  if (isSpinning()) {
    showWinner(payload.winner ?? null);
    return;
  }
  entries.value = Array.isArray(payload.entries) ? payload.entries : [];
  if (payload.spin) {
    // Joined while a spin is playing: catch up to where it is now.
    playSpin({ ...payload.spin, entries: entries.value }, payload.spin.elapsed);
    pendingWinner = payload.winner ?? null;
    return;
  }
  nextTick(() => wheelRef.value?.setRotation(Number(payload.rotation) || 0));
  showWinner(payload.winner ?? null);
}

onMounted(() => {
  if (!isValid) return;
  live = openRouletteChannel(token, 'screen', {
    onMessage,
    onStatus: (next) => {
      status.value = next === 'SUBSCRIBED' ? 'live' : next === 'CHANNEL_ERROR' || next === 'TIMED_OUT' ? 'error' : 'connecting';
      if (next === 'SUBSCRIBED') live?.send('hello', {});
    },
  });
  // Asks again now and then until the host's page answers (it may open later).
  helloTimer = setInterval(() => { if (!heardHost.value) live?.send('hello', {}); }, 4000);
});
onBeforeUnmount(() => {
  clearInterval(helloTimer);
  live?.close();
});
</script>

<template>
  <div class="display" @pointerdown="tapped = true">
    <div v-if="!isValid" class="invalid">
      <img src="/oracle-logo.png" alt="" />
      <h1>This display link is not valid.</h1>
      <p>Open the link from Games › Roulette › Display screen again.</p>
    </div>
    <RouletteWheel
      v-else
      ref="wheelRef"
      :entries="entries"
      :title="title"
      :subtitle="subtitle"
      :winner="winner"
      :sound="sound"
      :empty-text="!heardHost ? 'Waiting for the host…' : hasActivity ? 'Nobody left on the wheel' : 'The host is choosing an activity…'"
      fill
      @update:sound="setSound"
      @landed="onLanded"
    >
      <template #below>
        <div v-if="recent.length" class="recent">
          <span class="recent-label"><Trophy :size="14" />Winners</span>
          <span v-for="(name, index) in recent" :key="`${name}-${index}`" class="recent-name" :class="{ latest: index === 0 }">{{ name }}</span>
        </div>
        <div class="foot">
          <span class="status" :class="status"><span class="dot" />{{ status === 'live' ? (heardHost ? 'Live' : 'Connected, waiting for the host') : status === 'error' ? 'Reconnecting…' : 'Connecting…' }}</span>
          <span v-if="sound && !tapped" class="tap">Tap the screen once to turn on sound</span>
          <span class="brand"><img src="/oracle-logo.png" alt="" />ORACLE</span>
        </div>
      </template>
    </RouletteWheel>
  </div>
</template>

<style scoped>
.display { min-height: 100vh; min-height: 100dvh; background: #0b0c24; }
.invalid { min-height: 100vh; display: grid; place-content: center; justify-items: center; gap: 8px; padding: 24px; text-align: center; color: #fff; background: radial-gradient(120% 90% at 50% 0%, #2b2f77 0%, #151741 55%, #0b0c24 100%); }
.invalid img { width: 48px; opacity: 0.9; }
.invalid h1 { margin: 8px 0 0; font-size: 22px; }
.invalid p { margin: 0; opacity: 0.75; }

.recent { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; max-width: 900px; margin-top: 4px; }
.recent-label { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #facc15; }
.recent-name { padding: 5px 12px; border-radius: 999px; background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.15); font-size: 15px; font-weight: 600; }
.recent-name.latest { background: #facc15; border-color: #facc15; color: #2a2100; }

.foot { width: 100%; margin-top: auto; padding-top: 8px; display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; font-size: 12px; opacity: 0.8; }
.status { display: inline-flex; align-items: center; gap: 6px; }
.status .dot { width: 8px; height: 8px; border-radius: 50%; background: #f59e0b; }
.status.live .dot { background: #22c55e; box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.25); }
.status.error .dot { background: #ef4444; }
.tap { padding: 4px 10px; border-radius: 999px; background: rgba(250, 204, 21, 0.15); color: #fde68a; }
.brand { display: inline-flex; align-items: center; gap: 6px; font-weight: 700; letter-spacing: 2px; }
.brand img { width: 18px; height: 16px; object-fit: contain; }
</style>
