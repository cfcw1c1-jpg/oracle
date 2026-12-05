<script setup>
import { computed, ref, watch } from 'vue';
import { sounds } from '@/lib/gameKit';
import DisplayShell from './DisplayShell.vue';

// Team Picker on the display screen: team cards fill in one name at a time.
const props = defineProps({ state: { type: Object, required: true }, bus: { type: Object, required: true } });
const shellRef = ref(null);
const teams = computed(() => props.state.teams ?? []);
const columns = computed(() => Math.min(6, Math.max(2, Math.ceil(Math.sqrt(teams.value.length * 1.6)))));

watch(() => props.state.revealed, (now, before) => {
  if (!(now > (before ?? 0))) return;
  sounds.pop();
  if (now === props.state.total && now > 0) {
    sounds.fanfare();
    shellRef.value?.burst();
  }
});
</script>

<template>
  <DisplayShell ref="shellRef" :title="state.title || 'Team Picker'" :subtitle="state.subtitle">
    <div v-if="!teams.length" class="empty">
      <h1>Teams are on the way…</h1>
      <p>The host is making the teams.</p>
    </div>
    <template v-else>
      <div class="progress">
        <span v-if="state.last && state.revealed < state.total" class="latest" :style="{ '--team': teams[state.last.teamIndex]?.color }">
          <strong>{{ state.last.label }}</strong> joins <strong>{{ teams[state.last.teamIndex]?.name }}</strong>
        </span>
        <span v-else-if="state.revealed === state.total" class="latest done">All teams are complete!</span>
        <span v-else class="latest">Who goes where? Watch the teams fill up…</span>
        <span class="count">{{ state.revealed }} / {{ state.total }}</span>
      </div>
      <div class="grid" :style="{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }">
        <div v-for="(team, index) in teams" :key="team.name + index" class="team" :style="{ '--team': team.color }">
          <div class="team-head"><span>{{ team.name }}</span><small>{{ team.members.length }} / {{ team.size }}</small></div>
          <TransitionGroup tag="ul" name="pop">
            <li v-for="(name, row) in team.members" :key="name + row" :class="{ newest: state.last && state.last.teamIndex === index && row === team.members.length - 1 }">{{ name }}</li>
          </TransitionGroup>
        </div>
      </div>
    </template>
  </DisplayShell>
</template>

<style scoped>
.empty { min-height: 50vh; display: grid; place-content: center; text-align: center; }
.empty h1 { margin: 0; font-size: 40px; }
.empty p { opacity: 0.7; }
.progress { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.latest { font-size: 24px; padding: 8px 18px; border-radius: 999px; background: rgba(255,255,255,0.08); border: 2px solid var(--team, rgba(255,255,255,0.2)); }
.latest.done { border-color: #facc15; color: #facc15; font-weight: 700; }
.count { font-size: 22px; font-weight: 800; color: #facc15; font-variant-numeric: tabular-nums; }
.grid { display: grid; gap: 14px; }
.team { border-radius: 16px; overflow: hidden; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.12); }
.team-head { display: flex; justify-content: space-between; align-items: center; padding: 10px 14px; background: var(--team); color: #fff; font-weight: 800; font-size: 20px; }
.team-head small { font-size: 14px; opacity: 0.9; }
.team ul { list-style: none; margin: 0; padding: 8px; display: flex; flex-direction: column; gap: 4px; }
.team li { padding: 6px 10px; border-radius: 8px; font-size: 18px; font-weight: 600; background: rgba(255,255,255,0.06); }
.team li.newest { background: var(--team); color: #fff; box-shadow: 0 0 18px var(--team); }
.pop-enter-active { transition: transform 0.45s cubic-bezier(0.2, 1.4, 0.4, 1), opacity 0.3s; }
.pop-enter-from { transform: scale(0.4); opacity: 0; }
@media (prefers-reduced-motion: reduce) { .pop-enter-active { transition: none; } }
</style>
