<script setup>
import { computed, ref, watch } from 'vue';
import { sounds } from '@/lib/gameKit';
import DisplayShell from './DisplayShell.vue';

// Who Am I? on the display screen: clues appear one by one, then the name.
const props = defineProps({ state: { type: Object, required: true }, bus: { type: Object, required: true } });
const shellRef = ref(null);
const clues = computed(() => props.state.clues ?? []);
const initials = computed(() => (props.state.name ?? '').split(' ').filter(Boolean).map((part) => part[0]).join('').slice(0, 3));

watch(() => clues.value.length, (now, before) => { if (now > (before ?? 0)) sounds.ding(); });
watch(() => props.state.name, (name) => {
  if (!name) return;
  sounds.fanfare();
  shellRef.value?.burst();
});
</script>

<template>
  <DisplayShell ref="shellRef" :title="state.title || 'Who Am I?'" :subtitle="state.round ? `Round ${state.round}` : state.subtitle">
    <div class="stage">
      <div class="avatar" :class="{ revealed: state.name }">
        <span v-if="state.name">{{ initials }}</span>
        <span v-else>?</span>
      </div>
      <h1 v-if="state.name" class="name">{{ state.name }}</h1>
      <h1 v-else class="heading">{{ clues.length ? 'Who am I?' : 'Get ready to guess!' }}</h1>
      <TransitionGroup tag="ol" name="clue" class="clues">
        <li v-for="(clue, index) in clues" :key="`${state.round}-${index}`"><span class="no">{{ index + 1 }}</span>{{ clue }}</li>
      </TransitionGroup>
      <p v-if="clues.length && !state.name" class="count">Clue {{ clues.length }} of {{ state.totalClues }}</p>
    </div>
  </DisplayShell>
</template>

<style scoped>
.stage { display: flex; flex-direction: column; align-items: center; gap: 18px; padding-top: 8px; }
.avatar { width: 150px; height: 150px; border-radius: 50%; display: grid; place-items: center; font-size: 84px; font-weight: 900; color: #2a2100; background: radial-gradient(circle at 35% 30%, #fff3b0, #facc15 60%, #d49b06); box-shadow: 0 0 0 6px rgba(250, 204, 21, 0.25), 0 18px 40px rgba(0,0,0,0.4); animation: wobble 2.4s ease-in-out infinite; }
.avatar.revealed { font-size: 60px; color: #fff; background: radial-gradient(circle at 35% 30%, #ff6b8a, #e11d48 60%, #9f1239); animation: flip 0.8s ease both; }
@keyframes wobble { 0%, 100% { transform: rotate(-4deg); } 50% { transform: rotate(4deg); } }
@keyframes flip { 0% { transform: rotateY(90deg) scale(0.6); } 100% { transform: rotateY(0) scale(1); } }
.heading { margin: 0; font-size: 46px; letter-spacing: 0.02em; }
.name { margin: 0; font-size: clamp(44px, 7vw, 84px); color: #facc15; text-align: center; animation: grow 0.6s cubic-bezier(0.2, 1.4, 0.4, 1) both; }
@keyframes grow { from { transform: scale(0.5); opacity: 0; } to { transform: scale(1); opacity: 1; } }
.clues { list-style: none; margin: 0; padding: 0; width: min(900px, 100%); display: flex; flex-direction: column; gap: 10px; }
.clues li { display: flex; align-items: center; gap: 14px; padding: 14px 20px; border-radius: 16px; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.15); font-size: 26px; font-weight: 600; }
.no { width: 40px; height: 40px; flex: none; display: grid; place-items: center; border-radius: 50%; background: #facc15; color: #2a2100; font-weight: 900; font-size: 20px; }
.count { margin: 0; opacity: 0.7; font-size: 16px; }
.clue-enter-active { transition: transform 0.5s cubic-bezier(0.2, 1.4, 0.4, 1), opacity 0.3s; }
.clue-enter-from { transform: translateX(-40px) scale(0.9); opacity: 0; }
@media (prefers-reduced-motion: reduce) { .avatar { animation: none; } .clue-enter-active, .name { transition: none; animation: none; } }
</style>
