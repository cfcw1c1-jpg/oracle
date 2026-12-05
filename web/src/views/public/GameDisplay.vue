<script setup>
import { Gamepad2 } from 'lucide-vue-next';
import { defineAsyncComponent, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import DisplayShell from '@/components/games/screens/DisplayShell.vue';
import { provideDisplay } from '@/components/games/screens/displayContext';
import { setMuted, unlockSound } from '@/lib/gameKit';
import { isToken, joinGame } from '@/lib/gameLive';

// The Games page's display screen (projector or TV), opened from the link on
// Games. View only: it shows whichever game the host has open and follows it.
const SCREENS = {
  roulette: defineAsyncComponent(() => import('@/components/games/screens/WheelScreen.vue')),
  raffle: defineAsyncComponent(() => import('@/components/games/screens/WheelScreen.vue')),
  teams: defineAsyncComponent(() => import('@/components/games/screens/TeamsScreen.vue')),
  bingo: defineAsyncComponent(() => import('@/components/games/screens/BingoScreen.vue')),
  whoami: defineAsyncComponent(() => import('@/components/games/screens/WhoAmIScreen.vue')),
  couple: defineAsyncComponent(() => import('@/components/games/screens/CoupleScreen.vue')),
  quiz: defineAsyncComponent(() => import('@/components/games/screens/QuizScreen.vue')),
  poll: defineAsyncComponent(() => import('@/components/games/screens/PollScreen.vue')),
  spotlight: defineAsyncComponent(() => import('@/components/games/screens/SpotlightScreen.vue')),
};

const route = useRoute();
const token = String(route.query.s ?? '');
const isValid = isToken(token);

const SOUND_KEY = 'oracle-game-display-sound';
const state = ref({});
const status = ref('connecting');
const heard = ref(false);
const tapped = ref(false);
const sound = ref(localStorage.getItem(SOUND_KEY) !== 'off');
setMuted(!sound.value);
function setSound(value) {
  sound.value = value;
  setMuted(!value);
  try {
    localStorage.setItem(SOUND_KEY, value ? 'on' : 'off');
  } catch {
    // Storage can be refused; sound still follows the button for this visit.
  }
}
provideDisplay({ status, heard, sound, setSound, tapped });

// Messages other than state (a spin, a drag), for the open screen to hear.
const listeners = new Map();
const bus = {
  on(type, fn) {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
    return () => listeners.get(type)?.delete(fn);
  },
};

let live = null;
onMounted(() => {
  if (!isValid) return;
  live = joinGame('screen', token, 'screen', {
    onState: (next) => { heard.value = true; state.value = next; },
    onMessage: (message) => { heard.value = true; listeners.get(message.type)?.forEach((fn) => fn(message)); },
    onStatus: (next) => { status.value = next; },
  });
});
onBeforeUnmount(() => live?.close());

function onTap() {
  tapped.value = true;
  unlockSound();
}
</script>

<template>
  <div class="display" @pointerdown="onTap">
    <div v-if="!isValid" class="invalid">
      <img src="/oracle-logo.png" alt="" />
      <h1>This display link is not valid.</h1>
      <p>Open the display link from the Games page again.</p>
    </div>
    <component :is="SCREENS[state.game]" v-else-if="SCREENS[state.game]" :key="state.game" :state="state" :bus="bus" />
    <DisplayShell v-else title="Games" :subtitle="heard ? 'The host is choosing a game' : 'Waiting for the host'">
      <div class="idle">
        <span class="idle-icon"><Gamepad2 :size="56" /></span>
        <h1>{{ heard ? 'Get ready…' : 'Waiting for the host…' }}</h1>
        <p>The game appears here as soon as the host opens it.</p>
      </div>
    </DisplayShell>
  </div>
</template>

<style scoped>
.display { min-height: 100vh; min-height: 100dvh; background: #0b0c24; }
.invalid { min-height: 100vh; display: grid; place-content: center; justify-items: center; gap: 8px; padding: 24px; text-align: center; color: #fff; background: radial-gradient(120% 90% at 50% 0%, #2b2f77 0%, #151741 55%, #0b0c24 100%); }
.invalid img { width: 48px; opacity: 0.9; }
.invalid h1 { margin: 8px 0 0; font-size: 22px; }
.invalid p { margin: 0; opacity: 0.75; }
.idle { flex: 1; min-height: 60vh; display: grid; place-content: center; justify-items: center; gap: 10px; text-align: center; }
.idle-icon { width: 110px; height: 110px; display: grid; place-items: center; border-radius: 50%; background: rgba(255,255,255,0.08); color: #facc15; animation: float 3s ease-in-out infinite; }
.idle h1 { margin: 8px 0 0; font-size: 38px; }
.idle p { margin: 0; opacity: 0.7; font-size: 16px; }
@keyframes float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-10px); } }
@media (prefers-reduced-motion: reduce) { .idle-icon { animation: none; } }
</style>
