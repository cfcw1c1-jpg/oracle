<script setup>
import { onMounted, reactive, ref, watch } from 'vue';
import LoadingBlock from '@/components/LoadingBlock.vue';
import { fetchGameActivities } from '@/lib/ogdApi';
import { formatDay, loadSaved, manilaDay, saveLocal } from '@/lib/gameKit';

// Chooses an activity (with attendees) for a game. v-model is the activity
// object. The choice is remembered per game (storageKey).
const props = defineProps({
  modelValue: { type: Object, default: null },
  storageKey: { type: String, required: true },
  disabled: Boolean,
});
const emit = defineEmits(['update:modelValue']);

function addMonths(day, months) {
  const [year, month] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + months, 1)).toISOString().slice(0, 10);
}
const today = manilaDay();
const PRESETS = [
  { label: 'This month', from: () => `${today.slice(0, 8)}01`, to: () => today },
  { label: 'Last 3 months', from: () => addMonths(today, -2), to: () => today },
  { label: 'This year', from: () => `${today.slice(0, 4)}-01-01`, to: () => today },
];

const saved = loadSaved(`oracle-game-activity:${props.storageKey}`, {});
const range = reactive({ from: saved.from || addMonths(today, -2), to: saved.to || today });
const selectedId = ref(saved.id ?? null);
const activities = ref([]);
const state = reactive({ status: 'loading', message: '' });
let token = 0;

async function load() {
  const mine = ++token;
  Object.assign(state, { status: 'loading', message: '' });
  try {
    const result = await fetchGameActivities(range.from, range.to);
    if (mine !== token) return;
    activities.value = result.activities.filter((activity) => activity.attendees.length);
    if (!activities.value.some((activity) => activity.id === selectedId.value)) selectedId.value = activities.value[0]?.id ?? null;
    emit('update:modelValue', activities.value.find((activity) => activity.id === selectedId.value) ?? null);
    Object.assign(state, { status: 'success', message: '' });
  } catch (error) {
    if (mine !== token) return;
    Object.assign(state, { status: 'error', message: error.message || 'Could not load activities.' });
  }
}
function applyPreset(preset) {
  range.from = preset.from();
  range.to = preset.to();
  load();
}
watch(selectedId, (id) => emit('update:modelValue', activities.value.find((activity) => activity.id === id) ?? null));
watch([selectedId, () => range.from, () => range.to], () => saveLocal(`oracle-game-activity:${props.storageKey}`, { id: selectedId.value, from: range.from, to: range.to }));
onMounted(load);
</script>

<template>
  <section class="card pick">
    <div class="pick-row">
      <label class="field date"><span class="field-label">From</span><input v-model="range.from" type="date" class="input" :max="range.to" :disabled="disabled" @change="load" /></label>
      <label class="field date"><span class="field-label">Until</span><input v-model="range.to" type="date" class="input" :min="range.from" :disabled="disabled" @change="load" /></label>
      <div class="presets">
        <button v-for="preset in PRESETS" :key="preset.label" class="btn btn-sm" :disabled="disabled" @click="applyPreset(preset)">{{ preset.label }}</button>
      </div>
    </div>
    <LoadingBlock v-if="state.status === 'loading'" variant="text" :rows="1" />
    <p v-else-if="state.status === 'error'" class="notice">{{ state.message }} <button class="btn btn-sm" @click="load">Try again</button></p>
    <p v-else-if="!activities.length" class="muted small">No activities with attendees from {{ range.from }} until {{ range.to }}. Choose another range, or record attendance on the Activities page first.</p>
    <label v-else class="field activity-field">
      <span class="field-label">Activity</span>
      <select v-model="selectedId" class="input" :disabled="disabled">
        <option v-for="item in activities" :key="item.id" :value="item.id">
          {{ formatDay(item.startsAt) }} · {{ item.name }}{{ item.areaName ? ` · ${item.areaName}` : '' }} ({{ item.attendees.length }})
        </option>
      </select>
    </label>
  </section>
</template>

<style scoped>
.pick { display: flex; flex-direction: column; gap: 12px; padding: 16px; }
.pick-row { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px; }
.presets { display: flex; flex-wrap: wrap; gap: 6px; }
.activity-field { max-width: 720px; }
</style>
