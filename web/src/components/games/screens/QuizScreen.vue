<script setup>
import { Brain, Check, Trophy } from 'lucide-vue-next';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { sounds } from '@/lib/gameKit';
import DisplayShell from './DisplayShell.vue';

// Live Quiz on the display screen: lobby with players joining, the question
// with a countdown, the answer with how everyone voted, and the leaderboard.
const props = defineProps({ state: { type: Object, required: true }, bus: { type: Object, required: true } });
const COLORS = ['#e11d48', '#2563eb', '#f59e0b', '#16a34a'];
const SHAPES = ['▲', '◆', '●', '■'];
const shellRef = ref(null);

// Countdown from the time left when the host sent it.
const secondsLeft = ref(0);
let deadline = 0;
let timer = 0;
watch(() => [props.state.phase, props.state.questionId, props.state.remainingMs], () => {
  clearInterval(timer);
  if (props.state.phase !== 'question') { secondsLeft.value = 0; return; }
  deadline = performance.now() + (props.state.remainingMs ?? 0);
  const tick = () => {
    const left = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
    if (left !== secondsLeft.value && left <= 5 && left > 0) sounds.tick();
    secondsLeft.value = left;
    if (left <= 0) clearInterval(timer);
  };
  tick();
  timer = setInterval(tick, 200);
}, { immediate: true });
onBeforeUnmount(() => clearInterval(timer));
const ring = computed(() => {
  const total = props.state.question?.seconds ?? 20;
  return Math.max(0, Math.min(1, secondsLeft.value / total));
});
const maxCount = computed(() => Math.max(1, ...(props.state.counts ?? [0])));

watch(() => props.state.phase, (phase) => {
  if (phase === 'question') sounds.ding();
  if (phase === 'result') sounds.pop();
  if (phase === 'final') { sounds.fanfare(); shellRef.value?.burst(); }
});
watch(() => props.state.players, (now, before) => { if (props.state.phase === 'lobby' && now > (before ?? 0)) sounds.pop(); });
</script>

<template>
  <DisplayShell ref="shellRef" :title="state.title" :subtitle="state.subtitle" :join-url="state.phase === 'lobby' ? state.playUrl : ''">
    <template v-if="state.phase === 'lobby'">
      <div class="lobby"><span class="icon"><Brain :size="64" /></span><h1>Live Quiz</h1><p>{{ state.players }} player{{ state.players === 1 ? '' : 's' }} ready · join on your phone</p></div>
      <TransitionGroup tag="div" name="pop" class="chips"><span v-for="name in state.names" :key="name" class="chip">{{ name }}</span></TransitionGroup>
    </template>

    <template v-else-if="state.question && (state.phase === 'question' || state.phase === 'result')">
      <div class="q-row">
        <h1 class="question">{{ state.question.text }}</h1>
        <div v-if="state.phase === 'question'" class="timer" :style="{ '--p': ring }"><span>{{ secondsLeft }}</span></div>
      </div>
      <div class="choices">
        <div v-for="(choice, index) in state.question.choices" :key="index" class="choice" :class="{ dim: state.phase === 'result' && index !== state.correct, correct: state.phase === 'result' && index === state.correct }" :style="{ '--c': COLORS[index] }">
          <span class="shape">{{ SHAPES[index] }}</span><span class="text">{{ choice }}</span>
          <Check v-if="state.phase === 'result' && index === state.correct" :size="34" />
          <span v-if="state.phase === 'result'" class="bar"><span :style="{ width: `${((state.counts?.[index] ?? 0) / maxCount) * 100}%` }" /><b>{{ state.counts?.[index] ?? 0 }}</b></span>
        </div>
      </div>
      <p class="answered">{{ state.answered }} of {{ state.players }} answered</p>
    </template>

    <template v-else-if="state.phase === 'leaderboard' || state.phase === 'final'">
      <h1 class="lb-title"><Trophy :size="40" />{{ state.phase === 'final' ? 'Final results' : 'Leaderboard' }}</h1>
      <TransitionGroup tag="ol" name="lb" class="board">
        <li v-for="(entry, index) in state.leaderboard" :key="entry.name + index" :class="`r${index + 1}`"><span class="rank">{{ index + 1 }}</span><strong>{{ entry.name }}</strong><span class="pts">{{ entry.score }}</span></li>
      </TransitionGroup>
    </template>
  </DisplayShell>
</template>

<style scoped>
.lobby { display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center; padding: 30px 0 10px; }
.lobby h1 { margin: 0; font-size: 60px; }
.lobby p { margin: 0; font-size: 22px; opacity: 0.8; }
.icon { color: #facc15; }
.chips { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; }
.chip { padding: 8px 16px; border-radius: 999px; background: rgba(255,255,255,0.1); font-size: 20px; font-weight: 700; }
.pop-enter-active { transition: transform 0.4s cubic-bezier(0.2, 1.4, 0.4, 1), opacity 0.3s; }
.pop-enter-from { transform: scale(0.3); opacity: 0; }
.q-row { display: flex; align-items: center; gap: 24px; }
.question { flex: 1; margin: 0; font-size: clamp(30px, 4.4vw, 54px); }
.timer { width: 120px; height: 120px; flex: none; border-radius: 50%; display: grid; place-items: center; background: conic-gradient(#facc15 calc(var(--p) * 360deg), rgba(255,255,255,0.12) 0); }
.timer span { width: 96px; height: 96px; display: grid; place-items: center; border-radius: 50%; background: #151741; font-size: 46px; font-weight: 900; }
.choices { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
.choice { position: relative; display: flex; align-items: center; gap: 16px; min-height: 110px; padding: 16px 22px; border-radius: 18px; background: var(--c); font-size: clamp(22px, 2.6vw, 34px); font-weight: 800; box-shadow: 0 8px 20px rgba(0,0,0,0.3); transition: opacity 0.4s, transform 0.4s; overflow: hidden; }
.choice.dim { opacity: 0.35; }
.choice.correct { transform: scale(1.03); box-shadow: 0 0 0 5px #fff, 0 0 30px var(--c); }
.shape { font-size: 30px; opacity: 0.85; }
.text { flex: 1; }
.bar { position: absolute; left: 0; right: 0; bottom: 0; height: 26px; display: flex; align-items: center; background: rgba(0,0,0,0.25); }
.bar span { height: 100%; background: rgba(255,255,255,0.45); transition: width 0.8s ease; }
.bar b { position: absolute; right: 12px; font-size: 18px; }
.answered { margin: 0; text-align: center; font-size: 20px; opacity: 0.8; }
.lb-title { display: flex; align-items: center; justify-content: center; gap: 12px; margin: 0; font-size: 48px; color: #facc15; }
.board { list-style: none; margin: 0 auto; padding: 0; width: min(820px, 100%); display: flex; flex-direction: column; gap: 10px; }
.board li { display: flex; align-items: center; gap: 16px; padding: 12px 20px; border-radius: 16px; background: rgba(255,255,255,0.08); font-size: 24px; }
.board li.r1 { background: linear-gradient(90deg, #facc15, #f59e0b); color: #2a2100; font-size: 30px; }
.board li.r2 { background: rgba(226, 232, 240, 0.25); }
.board li.r3 { background: rgba(217, 119, 6, 0.3); }
.rank { width: 44px; height: 44px; display: grid; place-items: center; border-radius: 50%; background: rgba(0,0,0,0.25); font-weight: 900; }
.board strong { flex: 1; }
.pts { font-weight: 900; font-variant-numeric: tabular-nums; }
.lb-enter-active { transition: transform 0.5s ease, opacity 0.5s; }
.lb-enter-from { transform: translateX(-60px); opacity: 0; }
.lb-move { transition: transform 0.6s ease; }
@media (prefers-reduced-motion: reduce) { .pop-enter-active, .lb-enter-active, .lb-move, .choice, .bar span { transition: none; } }
</style>
