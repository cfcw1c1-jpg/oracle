<script setup>
import { Gift, Trophy } from 'lucide-vue-next';
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import RouletteWheel from '@/components/games/RouletteWheel.vue';
import DisplayFooter from './DisplayFooter.vue';
import { useDisplay } from './displayContext';

// The wheel on the display screen (Roulette and Prize Raffle): plays each spin
// the host makes, in step, and shows the winner when its own spin lands.
const props = defineProps({ state: { type: Object, required: true }, bus: { type: Object, required: true } });
const display = useDisplay();
const wheelRef = ref(null);
const entries = ref([]);
const winner = ref(null);
let pendingWinner; // the host's winner, held until this screen's spin lands
const offs = [];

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

function applyState(state) {
  if (isSpinning()) {
    showWinner(state.winner ?? null);
    return;
  }
  entries.value = Array.isArray(state.entries) ? state.entries : [];
  if (state.spin) {
    // Joined while a spin is playing: catch up to where it is now.
    playSpin({ ...state.spin, entries: entries.value }, state.spin.elapsed);
    pendingWinner = state.winner ?? null;
    return;
  }
  nextTick(() => wheelRef.value?.setRotation(Number(state.rotation) || 0));
  showWinner(state.winner ?? null);
}

watch(() => props.state, applyState);
onMounted(() => {
  applyState(props.state);
  offs.push(props.bus.on('spin', (message) => playSpin(message)));
  offs.push(props.bus.on('rotate', (message) => { if (!isSpinning()) wheelRef.value?.setRotation(Number(message.rotation) || 0); }));
});
onBeforeUnmount(() => offs.forEach((off) => off()));
</script>

<template>
  <RouletteWheel
    ref="wheelRef"
    :entries="entries"
    :title="state.title || (state.game === 'raffle' ? 'Prize Raffle' : 'Roulette')"
    :subtitle="state.subtitle || ''"
    :winner="winner"
    :sound="display.sound.value"
    :empty-text="state.hasActivity ? 'Nobody left on the wheel' : 'The host is choosing an activity…'"
    fill
    @update:sound="display.setSound"
    @landed="onLanded"
  >
    <template #below>
      <div v-if="state.prize" class="prize-banner">
        <Gift :size="20" />
        <span>Now drawing: <strong>{{ state.prize.name }}</strong><small v-if="state.prize.detail"> · {{ state.prize.detail }}</small></span>
      </div>
      <div v-if="state.recent?.length" class="recent">
        <span class="recent-label"><Trophy :size="14" />Winners</span>
        <span v-for="(name, index) in state.recent" :key="`${name}-${index}`" class="recent-name" :class="{ latest: index === 0 }">{{ name }}</span>
      </div>
      <DisplayFooter />
    </template>
  </RouletteWheel>
</template>

<style scoped>
.prize-banner { display: inline-flex; align-items: center; gap: 10px; padding: 10px 20px; border-radius: 14px; background: linear-gradient(90deg, #facc15, #f59e0b); color: #2a2100; font-size: 18px; box-shadow: 0 8px 24px rgba(245, 158, 11, 0.35); }
.prize-banner small { font-size: 14px; opacity: 0.8; }
.recent { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; max-width: 1000px; margin-top: 4px; }
.recent-label { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #facc15; }
.recent-name { padding: 5px 12px; border-radius: 999px; background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.15); font-size: 15px; font-weight: 600; }
.recent-name.latest { background: #facc15; border-color: #facc15; color: #2a2100; }
</style>
