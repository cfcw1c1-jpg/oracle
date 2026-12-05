<script setup>
import { computed, watch } from 'vue';
import { sounds } from '@/lib/gameKit';
import DisplayShell from './DisplayShell.vue';

// Live Poll on the display screen: live bars or a word cloud.
const props = defineProps({ state: { type: Object, required: true }, bus: { type: Object, required: true } });
const COLORS = ['#facc15', '#38bdf8', '#fb7185', '#4ade80', '#c084fc', '#fb923c', '#2dd4bf', '#f472b6'];
const total = computed(() => props.state.total ?? 0);
const maxWord = computed(() => Math.max(1, ...(props.state.words ?? []).map((word) => word.count)));
// Repeatable shuffle by text, so words keep their place as counts change.
const cloud = computed(() => [...(props.state.words ?? [])]
  .map((word) => ({ ...word, order: [...word.text].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) % 9973, 7) }))
  .sort((a, b) => a.order - b.order));
const sizeOf = (count) => `${18 + 54 * Math.sqrt(count / maxWord.value)}px`;
const colorOf = (word) => COLORS[word.order % COLORS.length];

watch(total, (now, before) => { if (now > (before ?? 0)) sounds.pop(); });
</script>

<template>
  <DisplayShell :title="state.title" :subtitle="state.subtitle" :join-url="state.open ? state.playUrl : ''">
    <h1 class="question">{{ state.question }}</h1>
    <p class="total">{{ total }} answer{{ total === 1 ? '' : 's' }}</p>
    <div v-if="!state.showResults" class="hidden-note">Results will be shown soon…</div>
    <div v-else-if="state.kind === 'choice'" class="bars">
      <div v-for="(option, index) in state.options" :key="index" class="bar-row">
        <span class="label">{{ option }}</span>
        <span class="bar"><span :style="{ width: `${total ? ((state.counts?.[index] ?? 0) / total) * 100 : 0}%`, background: COLORS[index % COLORS.length] }" /></span>
        <span class="pct">{{ total ? Math.round(((state.counts?.[index] ?? 0) / total) * 100) : 0 }}%</span>
      </div>
    </div>
    <TransitionGroup v-else tag="div" name="word" class="cloud">
      <span v-for="word in cloud" :key="word.text" class="word" :style="{ fontSize: sizeOf(word.count), color: colorOf(word) }">{{ word.text }}</span>
    </TransitionGroup>
  </DisplayShell>
</template>

<style scoped>
.question { margin: 0; font-size: clamp(30px, 4.4vw, 54px); text-align: center; }
.total { margin: 0; text-align: center; font-size: 18px; opacity: 0.7; }
.hidden-note { margin-top: 10vh; text-align: center; font-size: 28px; opacity: 0.7; }
.bars { display: flex; flex-direction: column; gap: 16px; width: min(1100px, 100%); margin: 0 auto; }
.bar-row { display: grid; grid-template-columns: minmax(160px, 28%) 1fr 90px; gap: 16px; align-items: center; font-size: 26px; font-weight: 700; }
.bar { height: 44px; border-radius: 12px; background: rgba(255,255,255,0.1); overflow: hidden; }
.bar span { display: block; height: 100%; border-radius: 12px; transition: width 0.7s cubic-bezier(0.2, 1, 0.4, 1); }
.pct { text-align: right; font-variant-numeric: tabular-nums; }
.cloud { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 10px 26px; padding: 20px 4vw; }
.word { font-weight: 800; line-height: 1.1; transition: font-size 0.6s ease; }
.word-enter-active { transition: transform 0.5s cubic-bezier(0.2, 1.4, 0.4, 1), opacity 0.4s; }
.word-enter-from { transform: scale(0.2); opacity: 0; }
.word-move { transition: transform 0.5s ease; }
@media (prefers-reduced-motion: reduce) { .bar span, .word, .word-enter-active, .word-move { transition: none; } }
</style>
