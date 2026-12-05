<script setup>
import { Trophy } from 'lucide-vue-next';
import { computed, ref, watch } from 'vue';
import { colorOf, letterOf, LETTERS, PATTERNS, patternSquares } from '@/lib/bingo';
import { sounds } from '@/lib/gameKit';
import DisplayShell from './DisplayShell.vue';

// Bingo on the display screen: the latest ball, the board of numbers called,
// the pattern to win, winners, and a QR to join.
const props = defineProps({ state: { type: Object, required: true }, bus: { type: Object, required: true } });
const shellRef = ref(null);
const called = computed(() => props.state.called ?? []);
const calledSet = computed(() => new Set(called.value));
const last = computed(() => called.value[called.value.length - 1] ?? null);
const recent = computed(() => called.value.slice(-6, -1).reverse());
const shape = computed(() => patternSquares(props.state.pattern || 'line'));
const board = computed(() => LETTERS.map((letter, column) => ({ letter, numbers: Array.from({ length: 15 }, (_, index) => column * 15 + index + 1) })));

watch(() => called.value.length, (now, before) => { if (now > (before ?? 0)) sounds.ding(); });
watch(() => (props.state.winners ?? []).length, (now, before) => {
  if (now > (before ?? 0)) {
    sounds.fanfare();
    shellRef.value?.burst();
  }
});
</script>

<template>
  <DisplayShell ref="shellRef" :title="state.title || 'Bingo'" :subtitle="state.subtitle" :join-url="state.playUrl">
    <div class="top">
      <Transition name="ball" mode="out-in">
        <div :key="last ?? 'none'" class="ball" :style="{ '--ball': colorOf(last ?? 1) }">
          <template v-if="last"><small>{{ letterOf(last) }}</small>{{ last }}</template>
          <template v-else>?</template>
        </div>
      </Transition>
      <div class="side">
        <p class="count">{{ called.length }} <span>of 75 called</span></p>
        <div v-if="recent.length" class="recent">
          <span v-for="number in recent" :key="number" class="mini" :style="{ '--ball': colorOf(number) }">{{ letterOf(number) }}{{ number }}</span>
        </div>
        <div class="pattern">
          <div class="pattern-grid"><span v-for="cell in 25" :key="cell" :class="{ on: shape.has(`${(cell - 1) % 5}-${Math.floor((cell - 1) / 5)}`) }" /></div>
          <div><strong>{{ PATTERNS[state.pattern]?.label }}</strong><br /><span>{{ PATTERNS[state.pattern]?.hint }}</span></div>
        </div>
      </div>
    </div>
    <div class="board">
      <div v-for="(row, column) in board" :key="row.letter" class="board-row">
        <span class="letter" :style="{ background: colorOf(column * 15 + 1) }">{{ row.letter }}</span>
        <span v-for="number in row.numbers" :key="number" class="cell" :class="{ on: calledSet.has(number), last: number === last }" :style="{ '--ball': colorOf(number) }">{{ number }}</span>
      </div>
    </div>
    <div v-if="state.winners?.length" class="winners"><Trophy :size="22" /><span v-for="(name, index) in state.winners" :key="index" class="winner">{{ name }}</span></div>
    <template #join-extra><span class="players">{{ state.players || 0 }} playing</span></template>
  </DisplayShell>
</template>

<style scoped>
.top { display: flex; align-items: center; gap: 32px; flex-wrap: wrap; }
.ball { width: 220px; height: 220px; border-radius: 50%; display: flex; flex-direction: column; align-items: center; justify-content: center; font-size: 96px; font-weight: 900; line-height: 1; color: #fff; background: radial-gradient(circle at 28% 22%, rgba(255,255,255,0.75) 0 5%, var(--ball) 40%, color-mix(in srgb, var(--ball) 55%, #000)); text-shadow: 0 2px 6px rgba(0,0,0,0.45); box-shadow: 0 20px 50px rgba(0,0,0,0.55); }
.ball small { font-size: 40px; }
.ball-enter-active { transition: transform 0.6s cubic-bezier(0.2, 1.4, 0.4, 1), opacity 0.3s; }
.ball-enter-from { transform: translateY(-120px) rotate(-200deg) scale(0.4); opacity: 0; }
.ball-leave-active { transition: opacity 0.15s; }
.ball-leave-to { opacity: 0; }
.side { display: flex; flex-direction: column; gap: 14px; }
.count { margin: 0; font-size: 56px; font-weight: 900; color: #facc15; line-height: 1; }
.count span { font-size: 22px; color: #fff; opacity: 0.75; font-weight: 600; }
.recent { display: flex; gap: 8px; }
.mini { padding: 6px 12px; border-radius: 999px; background: var(--ball); font-weight: 800; font-size: 20px; }
.pattern { display: flex; align-items: center; gap: 12px; font-size: 16px; }
.pattern span { opacity: 0.7; font-size: 14px; }
.pattern-grid { display: grid; grid-template-columns: repeat(5, 14px); gap: 3px; }
.pattern-grid span { width: 14px; height: 14px; border-radius: 3px; background: rgba(255,255,255,0.15); opacity: 1; }
.pattern-grid span.on { background: #facc15; }
.board { display: flex; flex-direction: column; gap: 6px; }
.board-row { display: grid; grid-template-columns: 54px repeat(15, minmax(0, 1fr)); gap: 6px; }
.letter { display: grid; place-items: center; border-radius: 10px; font-size: 28px; font-weight: 900; }
.cell { display: grid; place-items: center; height: clamp(36px, 5.2vh, 56px); border-radius: 10px; font-size: clamp(16px, 2.4vh, 24px); font-weight: 800; background: rgba(255,255,255,0.05); color: rgba(255,255,255,0.3); transition: background 0.4s, color 0.4s, transform 0.4s; }
.cell.on { background: var(--ball); color: #fff; }
.cell.last { transform: scale(1.12); box-shadow: 0 0 0 3px #fff, 0 0 20px var(--ball); }
.winners { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; color: #facc15; }
.winner { padding: 6px 14px; border-radius: 999px; background: #facc15; color: #2a2100; font-weight: 800; font-size: 20px; }
.players { font-weight: 700; color: #facc15; }
@media (prefers-reduced-motion: reduce) { .ball-enter-active { transition: none; } }
</style>
