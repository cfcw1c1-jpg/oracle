<script setup>
import { Cake, Heart } from 'lucide-vue-next';
import { computed, ref, watch } from 'vue';
import { sounds } from '@/lib/gameKit';
import DisplayShell from './DisplayShell.vue';

// Celebrants Spotlight on the display screen: one celebrant at a time with a
// greeting, or everyone together.
const props = defineProps({ state: { type: Object, required: true }, bus: { type: Object, required: true } });
const shellRef = ref(null);
const items = computed(() => props.state.items ?? []);
const current = computed(() => items.value[props.state.index] ?? items.value[0] ?? null);
const birthdays = computed(() => items.value.filter((item) => item.kind === 'birthday'));
const anniversaries = computed(() => items.value.filter((item) => item.kind === 'anniversary'));

watch(() => [props.state.index, current.value?.label], () => {
  if (props.state.mode !== 'slide' || !current.value) return;
  sounds.ding();
  shellRef.value?.burst({ count: 90, originY: 0.3 });
});
</script>

<template>
  <DisplayShell ref="shellRef" :title="state.title || 'Celebrants'" :subtitle="state.subtitle">
    <div v-if="!items.length" class="empty"><h1>{{ state.title }}</h1><p>No celebrants to show.</p></div>
    <Transition v-else-if="state.mode === 'slide' && current" name="slide" mode="out-in">
      <div :key="current.label + state.index" class="slide" :class="current.kind">
        <span class="badge"><component :is="current.kind === 'birthday' ? Cake : Heart" :size="64" /></span>
        <p class="line">{{ current.line }}</p>
        <h1 class="name">{{ current.label }}</h1>
        <p class="day">{{ current.day }}</p>
        <div class="dots"><span v-for="(item, i) in items" :key="i" :class="{ on: i === state.index }" /></div>
      </div>
    </Transition>
    <div v-else class="grid-wrap">
      <section v-if="birthdays.length">
        <h2><Cake :size="26" />Happy Birthday!</h2>
        <div class="grid"><div v-for="item in birthdays" :key="item.label + item.day" class="tile birthday"><strong>{{ item.label }}</strong><span>{{ item.day }}</span></div></div>
      </section>
      <section v-if="anniversaries.length">
        <h2><Heart :size="26" />Happy Anniversary!</h2>
        <div class="grid"><div v-for="item in anniversaries" :key="item.label + item.day" class="tile anniversary"><strong>{{ item.label }}</strong><span>{{ item.line.replace('Happy ', '').replace('!', '') }} · {{ item.day }}</span></div></div>
      </section>
    </div>
  </DisplayShell>
</template>

<style scoped>
.empty { min-height: 50vh; display: grid; place-content: center; text-align: center; }
.slide { min-height: 64vh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; text-align: center; }
.badge { width: 140px; height: 140px; display: grid; place-items: center; border-radius: 50%; color: #fff; background: radial-gradient(circle at 35% 30%, #ff9ab0, #e11d48 60%, #9f1239); box-shadow: 0 18px 50px rgba(225, 29, 72, 0.45); animation: bob 2.4s ease-in-out infinite; }
.slide.birthday .badge { background: radial-gradient(circle at 35% 30%, #fff3b0, #f59e0b 60%, #b45309); box-shadow: 0 18px 50px rgba(245, 158, 11, 0.45); }
@keyframes bob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-10px); } }
.line { margin: 14px 0 0; font-size: 30px; font-weight: 700; color: #facc15; }
.name { margin: 0; font-size: clamp(48px, 8vw, 96px); line-height: 1.05; }
.day { margin: 0; font-size: 26px; opacity: 0.8; }
.dots { display: flex; gap: 6px; margin-top: 20px; flex-wrap: wrap; justify-content: center; max-width: 80vw; }
.dots span { width: 10px; height: 10px; border-radius: 50%; background: rgba(255,255,255,0.25); }
.dots span.on { background: #facc15; transform: scale(1.3); }
.slide-enter-active, .slide-leave-active { transition: transform 0.5s ease, opacity 0.5s ease; }
.slide-enter-from { transform: translateX(80px); opacity: 0; }
.slide-leave-to { transform: translateX(-80px); opacity: 0; }
.grid-wrap { display: flex; flex-direction: column; gap: 22px; }
.grid-wrap h2 { display: flex; align-items: center; gap: 10px; margin: 0 0 10px; font-size: 32px; color: #facc15; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; }
.tile { display: flex; flex-direction: column; gap: 4px; padding: 14px 18px; border-radius: 16px; background: rgba(255,255,255,0.08); border-left: 6px solid #f59e0b; }
.tile.anniversary { border-left-color: #e11d48; }
.tile strong { font-size: 22px; }
.tile span { font-size: 16px; opacity: 0.75; }
@media (prefers-reduced-motion: reduce) { .badge { animation: none; } .slide-enter-active, .slide-leave-active { transition: none; } }
</style>
