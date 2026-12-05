<script setup>
import { Check, Heart, Trophy } from 'lucide-vue-next';
import { computed, ref, watch } from 'vue';
import { sounds } from '@/lib/gameKit';
import DisplayShell from './DisplayShell.vue';

// Couple's Quiz on the display screen: who has answered, then both answers
// side by side with the matches, and the scores.
const props = defineProps({ state: { type: Object, required: true }, bus: { type: Object, required: true } });
const shellRef = ref(null);
const couples = computed(() => props.state.couples ?? []);
const matchCount = computed(() => couples.value.filter((couple) => couple.match).length);

watch(() => props.state.phase, (phase) => {
  if (phase === 'reveal') sounds.ding();
  if (phase === 'final') { sounds.fanfare(); shellRef.value?.burst(); }
});
watch(matchCount, (now, before) => { if (now > (before ?? 0)) sounds.pop(); });
</script>

<template>
  <DisplayShell ref="shellRef" :title="state.title" :subtitle="state.subtitle" :join-url="state.phase === 'lobby' || state.phase === 'answering' ? state.playUrl : ''">
    <template v-if="state.phase === 'lobby'">
      <div class="lobby">
        <span class="heart"><Heart :size="60" /></span>
        <h1>Couple's Quiz</h1>
        <p>Husband and wife: join on your own phones with the same couple name.</p>
      </div>
      <div class="chips"><span v-for="couple in couples" :key="couple.key" class="chip">{{ couple.name }}<small>{{ (couple.joined.husband ? 1 : 0) + (couple.joined.wife ? 1 : 0) }}/2</small></span></div>
    </template>

    <template v-else-if="state.phase === 'final'">
      <h1 class="final-title"><Trophy :size="40" />Final scores</h1>
      <ol class="podium">
        <li v-for="(couple, index) in couples" :key="couple.key" :class="`p${index + 1}`"><span class="rank">{{ index + 1 }}</span><strong>{{ couple.name }}</strong><span class="pts">{{ couple.score }}</span></li>
      </ol>
    </template>

    <template v-else>
      <h1 class="question">{{ state.question }}</h1>
      <div class="tiles">
        <div v-for="couple in couples" :key="couple.key" class="tile" :class="{ match: couple.match }">
          <div class="tile-head"><strong>{{ couple.name }}</strong><span class="score">{{ couple.score }}</span></div>
          <template v-if="state.phase === 'reveal'">
            <div class="answer"><small>Husband</small>{{ couple.answers?.husband || '—' }}</div>
            <div class="answer"><small>Wife</small>{{ couple.answers?.wife || '—' }}</div>
            <div v-if="couple.match" class="match-badge"><Check :size="18" />Match!</div>
          </template>
          <div v-else class="answered">
            <span :class="{ on: couple.answered.husband }"><Check v-if="couple.answered.husband" :size="14" />Husband</span>
            <span :class="{ on: couple.answered.wife }"><Check v-if="couple.answered.wife" :size="14" />Wife</span>
          </div>
        </div>
      </div>
    </template>
  </DisplayShell>
</template>

<style scoped>
.lobby { display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center; padding: 30px 0 10px; }
.lobby h1 { margin: 0; font-size: 56px; }
.lobby p { margin: 0; font-size: 20px; opacity: 0.8; }
.heart { color: #fb7185; animation: beat 1.2s ease-in-out infinite; }
@keyframes beat { 0%, 100% { transform: scale(1); } 15% { transform: scale(1.18); } 30% { transform: scale(1); } 45% { transform: scale(1.12); } }
.chips { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; }
.chip { display: inline-flex; align-items: center; gap: 8px; padding: 8px 16px; border-radius: 999px; background: rgba(255,255,255,0.1); font-size: 20px; font-weight: 700; animation: pop 0.4s cubic-bezier(0.2, 1.4, 0.4, 1) both; }
.chip small { font-size: 13px; opacity: 0.7; }
@keyframes pop { from { transform: scale(0.4); opacity: 0; } to { transform: scale(1); opacity: 1; } }
.question { margin: 0; font-size: clamp(30px, 4.4vw, 52px); text-align: center; }
.tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; }
.tile { position: relative; display: flex; flex-direction: column; gap: 8px; padding: 14px 16px; border-radius: 18px; background: rgba(255,255,255,0.08); border: 2px solid rgba(255,255,255,0.12); transition: border-color 0.3s, box-shadow 0.3s; }
.tile.match { border-color: #22c55e; box-shadow: 0 0 24px rgba(34, 197, 94, 0.45); }
.tile-head { display: flex; justify-content: space-between; align-items: center; font-size: 20px; }
.score { min-width: 34px; text-align: center; padding: 2px 10px; border-radius: 999px; background: #facc15; color: #2a2100; font-weight: 900; }
.answer { padding: 8px 12px; border-radius: 12px; background: rgba(0,0,0,0.25); font-size: 20px; font-weight: 600; animation: pop 0.4s ease both; }
.answer small { display: block; font-size: 12px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; opacity: 0.6; }
.match-badge { display: inline-flex; align-items: center; gap: 6px; align-self: flex-start; padding: 4px 12px; border-radius: 999px; background: #22c55e; color: #fff; font-weight: 800; animation: pop 0.4s ease both; }
.answered { display: flex; gap: 10px; }
.answered span { display: inline-flex; align-items: center; gap: 4px; padding: 4px 10px; border-radius: 999px; background: rgba(255,255,255,0.08); opacity: 0.6; font-size: 15px; }
.answered span.on { background: #22c55e; opacity: 1; font-weight: 700; }
.final-title { display: flex; align-items: center; justify-content: center; gap: 12px; margin: 0; font-size: 48px; color: #facc15; }
.podium { list-style: none; margin: 0 auto; padding: 0; width: min(800px, 100%); display: flex; flex-direction: column; gap: 10px; }
.podium li { display: flex; align-items: center; gap: 16px; padding: 14px 20px; border-radius: 16px; background: rgba(255,255,255,0.08); font-size: 24px; animation: pop 0.5s ease both; }
.podium li.p1 { background: linear-gradient(90deg, #facc15, #f59e0b); color: #2a2100; font-size: 32px; }
.podium li.p2 { background: rgba(226, 232, 240, 0.25); }
.podium li.p3 { background: rgba(217, 119, 6, 0.3); }
.rank { width: 44px; height: 44px; display: grid; place-items: center; border-radius: 50%; background: rgba(0,0,0,0.25); font-weight: 900; }
.podium strong { flex: 1; }
.pts { font-weight: 900; }
@media (prefers-reduced-motion: reduce) { .heart, .chip, .answer, .match-badge, .podium li { animation: none; } }
</style>
