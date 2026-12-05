<script setup>
import {
  Download, Maximize2, Minimize2, RotateCcw, Shuffle, Sparkles, Trophy, Undo2, Volume2, VolumeX, X,
} from 'lucide-vue-next';
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import LoadingBlock from '@/components/LoadingBlock.vue';
import SearchInput from '@/components/SearchInput.vue';
import { confirmAction, exportCsv } from '@/lib/data';
import { fetchGameActivities } from '@/lib/ogdApi';

// ---------- Dates (Manila) ----------

const TZ = 'Asia/Manila';
function manilaDay(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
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
const formatDay = (iso) => (iso ? new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso)) : '');
const formatTime = (iso) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

// ---------- Saved state (this device) ----------
// Settings, the chosen activity, and per activity: who was drawn and removed,
// who was left out by hand, and the draw history. A refresh mid-raffle keeps it all.

const STORE_KEY = 'oracle-roulette:v1';
const MAX_HISTORY = 300;
function readStore() {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || 'null') ?? {};
  } catch {
    return {};
  }
}
const stored = readStore();
const settings = reactive({ mode: 'remove', sound: true, speed: 'normal', ...(stored.settings ?? {}) });
const perActivity = reactive(stored.perActivity ?? {});
const selectedId = ref(stored.activityId ?? null);

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ settings, activityId: selectedId.value, perActivity }));
  } catch {
    // Private browsing can refuse storage; the game still works for this visit.
  }
}
watch([settings, perActivity, selectedId], save, { deep: true });

function sessionFor(id) {
  if (!perActivity[id]) perActivity[id] = { removed: [], excluded: [], history: [] };
  return perActivity[id];
}

// ---------- Activities ----------

// Opened from an activity on the Activities page (?activity=<id>&day=<date>):
// that activity is chosen, and the range starts on its day.
const route = useRoute();
const linkedId = Number(route.query.activity) || null;
const linkedDay = /^\d{4}-\d{2}-\d{2}$/.test(String(route.query.day ?? '')) ? String(route.query.day) : null;
if (linkedId) selectedId.value = linkedId;
const defaultRange = { from: addMonths(today, -2), to: today };
const inDefault = linkedDay && linkedDay >= defaultRange.from && linkedDay <= defaultRange.to;
const range = reactive(linkedDay && !inDefault ? { from: linkedDay, to: linkedDay } : defaultRange);
const activities = ref([]);
const loadState = reactive({ status: 'loading', message: '' });
let loadToken = 0;

async function load() {
  const token = ++loadToken;
  Object.assign(loadState, { status: 'loading', message: '' });
  try {
    const result = await fetchGameActivities(range.from, range.to);
    if (token !== loadToken) return;
    activities.value = result.activities.filter((activity) => activity.attendees.length);
    if (!activities.value.some((activity) => activity.id === selectedId.value)) selectedId.value = activities.value[0]?.id ?? null;
    Object.assign(loadState, { status: 'success', message: '' });
  } catch (error) {
    if (token !== loadToken) return;
    Object.assign(loadState, { status: 'error', message: error.message || 'Could not load activities.' });
  }
}
function applyPreset(preset) {
  range.from = preset.from();
  range.to = preset.to();
  load();
}

const activity = computed(() => activities.value.find((entry) => entry.id === selectedId.value) ?? null);
const session = computed(() => (activity.value ? sessionFor(activity.value.id) : null));

// "LASTNAME, FIRSTNAME" reads better on a wheel as "Firstname Lastname".
function displayName(name) {
  const [last, first] = name.split(/,\s*/);
  const ordered = first ? `${first} ${last}` : name;
  return ordered.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, gap, letter) => gap + letter.toUpperCase());
}
const people = computed(() => (activity.value?.attendees ?? []).map((attendee) => ({
  key: attendee.memberId || `name:${attendee.name.toUpperCase()}`,
  memberId: attendee.memberId,
  name: attendee.name,
  label: displayName(attendee.name),
})));

// The wheel's order is shuffled once per activity (and on Shuffle), so
// neighbours are not always alphabetical.
const order = ref([]);
function shuffleOrder() {
  const keys = people.value.map((person) => person.key);
  for (let index = keys.length - 1; index > 0; index -= 1) {
    const swap = randomInt(index + 1);
    [keys[index], keys[swap]] = [keys[swap], keys[index]];
  }
  order.value = keys;
}

const removedSet = computed(() => new Set(session.value?.removed ?? []));
const excludedSet = computed(() => new Set(session.value?.excluded ?? []));
const entries = computed(() => {
  const byKey = new Map(people.value.map((person) => [person.key, person]));
  return order.value.map((key) => byKey.get(key)).filter((person) => person && !removedSet.value.has(person.key) && !excludedSet.value.has(person.key));
});
const history = computed(() => session.value?.history ?? []);

// ---------- Randomness ----------
// crypto.getRandomValues, with rejection sampling so every name is equally likely.

function randomInt(max) {
  if (max <= 1) return 0;
  const limit = Math.floor(0x100000000 / max) * max;
  const buffer = new Uint32Array(1);
  do {
    crypto.getRandomValues(buffer);
  } while (buffer[0] >= limit);
  return buffer[0] % max;
}
const randomFloat = () => randomInt(1_000_000) / 1_000_000;

// ---------- Sound (Web Audio, no files) ----------

let audio = null;
function audioContext() {
  if (!settings.sound) return null;
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
    return audio;
  } catch {
    return null;
  }
}
function tone(frequency, start, length, { type = 'triangle', volume = 0.15 } = {}) {
  const context = audioContext();
  if (!context) return;
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = type;
  oscillator.frequency.value = frequency;
  const at = context.currentTime + start;
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(volume, at + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  oscillator.connect(gain).connect(context.destination);
  oscillator.start(at);
  oscillator.stop(at + length + 0.02);
}
let lastTickAt = 0;
function tick() {
  const now = performance.now();
  if (now - lastTickAt < 35) return;
  lastTickAt = now;
  tone(1400 + Math.random() * 200, 0, 0.04, { type: 'square', volume: 0.05 });
}
function fanfare() {
  [523.25, 659.25, 783.99, 1046.5].forEach((frequency, index) => tone(frequency, index * 0.11, 0.35, { volume: 0.16 }));
  tone(1318.5, 0.5, 0.7, { volume: 0.12 });
}

// ---------- Wheel drawing ----------

const PALETTE = [
  { fill: '#e11d48', text: '#fff' }, { fill: '#f59e0b', text: '#1f1300' }, { fill: '#2563eb', text: '#fff' }, { fill: '#16a34a', text: '#fff' },
  { fill: '#9333ea', text: '#fff' }, { fill: '#06b6d4', text: '#03222a' }, { fill: '#ea580c', text: '#fff' }, { fill: '#db2777', text: '#fff' },
  { fill: '#0d9488', text: '#fff' }, { fill: '#facc15', text: '#2a2100' }, { fill: '#4f46e5', text: '#fff' }, { fill: '#65a30d', text: '#fff' },
];
const LABEL_LIMIT = 90;

const stageEl = ref(null);
const wheelBoxEl = ref(null);
const canvasEl = ref(null);
const confettiEl = ref(null);
const pointerEl = ref(null);
const wheelSize = ref(420);

// Neighbouring slices never share a colour, including the last and the first.
function colorFor(index, count) {
  const size = PALETTE.length;
  if (count > 1 && index === count - 1 && (count - 1) % size === 0) return PALETTE[(index + 2) % size];
  return PALETTE[index % size];
}

function fitText(context, text, maxWidth) {
  if (context.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && context.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
  return `${cut}…`;
}

function drawWheel() {
  const canvas = canvasEl.value;
  if (!canvas) return;
  const size = wheelSize.value;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = size * ratio;
  canvas.height = size * ratio;
  canvas.style.width = `${size}px`;
  canvas.style.height = `${size}px`;
  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, size, size);
  const center = size / 2;
  const radius = center - 4;
  const list = entries.value;
  if (!list.length) {
    context.beginPath();
    context.arc(center, center, radius, 0, Math.PI * 2);
    context.fillStyle = '#e5e7eb';
    context.fill();
    return;
  }
  const slice = (Math.PI * 2) / list.length;
  const showLabels = list.length <= LABEL_LIMIT;
  // Names run from the rim inward and stop short of the SPIN hub.
  const labelRoom = radius - 14 - (isFullscreen.value ? 60 : 42) - 8;
  const fontSize = Math.max(9, Math.min(20, radius * 0.66 * slice * 0.62, radius / 11));
  list.forEach((person, index) => {
    const start = -Math.PI / 2 + index * slice;
    const color = colorFor(index, list.length);
    context.beginPath();
    context.moveTo(center, center);
    context.arc(center, center, radius, start, start + slice);
    context.closePath();
    context.fillStyle = color.fill;
    context.fill();
    if (list.length <= 160) {
      context.strokeStyle = 'rgba(255,255,255,0.55)';
      context.lineWidth = list.length > 60 ? 0.6 : 1.5;
      context.stroke();
    }
    if (!showLabels) return;
    context.save();
    context.translate(center, center);
    context.rotate(start + slice / 2);
    context.textAlign = 'right';
    context.textBaseline = 'middle';
    context.font = `600 ${fontSize}px "DM Sans Variable", "Inter Variable", system-ui, sans-serif`;
    context.fillStyle = color.text;
    context.fillText(fitText(context, person.label, labelRoom), radius - 14, 0);
    context.restore();
  });
  // Rim
  context.beginPath();
  context.arc(center, center, radius, 0, Math.PI * 2);
  context.lineWidth = 4;
  context.strokeStyle = 'rgba(255,255,255,0.9)';
  context.stroke();
}

// ---------- Spinning ----------

const rotation = ref(0); // degrees, clockwise; kept as a plain number during frames
let liveRotation = 0;
const spinning = ref(false);
const pointerName = ref('');
const winner = ref(null); // { person, index }
const SPEEDS = { short: { ms: 3500, turns: 4 }, normal: { ms: 6500, turns: 7 }, long: { ms: 10000, turns: 11 } };
const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
let frame = 0;

function applyRotation(degrees) {
  liveRotation = degrees;
  if (canvasEl.value) canvasEl.value.style.transform = `rotate(${degrees}deg)`;
}

// The slice under the pointer (at the top) for a given rotation.
function indexAt(degrees) {
  const count = entries.value.length;
  if (!count) return -1;
  const local = (((-degrees) % 360) + 360) % 360;
  return Math.min(count - 1, Math.floor(local / (360 / count)));
}

let lastIndex = -1;
function followPointer(degrees) {
  const index = indexAt(degrees);
  if (index === lastIndex) return;
  lastIndex = index;
  pointerName.value = entries.value[index]?.label ?? '';
  if (spinning.value || dragging) {
    tick();
    pointerEl.value?.animate?.([{ transform: 'translateX(-50%) rotate(-18deg)' }, { transform: 'translateX(-50%) rotate(0deg)' }], { duration: 120, easing: 'ease-out' });
  }
}

// Fast at first, a long slow crawl at the end.
const easeOut = (t) => 1 - (1 - t) ** 4;

function spin({ direction = 1, power = 1 } = {}) {
  if (spinning.value || !entries.value.length) return;
  if (winner.value) closeWinner(true);
  if (!entries.value.length) return;
  audioContext(); // unlocks audio on this gesture
  const count = entries.value.length;
  const winnerIndex = randomInt(count);
  const slice = 360 / count;
  // Land somewhere inside the slice, away from its edges.
  const local = winnerIndex * slice + slice * (0.15 + 0.7 * randomFloat());
  const targetMod = ((360 - local) % 360 + 360) % 360;
  const speed = SPEEDS[settings.speed] ?? SPEEDS.normal;
  const duration = reducedMotion ? 1200 : speed.ms * (0.85 + 0.3 * Math.min(power, 1.5));
  const turns = reducedMotion ? 1 : Math.round(speed.turns * (0.8 + 0.4 * Math.min(power, 1.5)));
  const startDeg = liveRotation;
  const currentMod = ((startDeg % 360) + 360) % 360;
  const delta = direction > 0
    ? turns * 360 + ((targetMod - currentMod + 360) % 360)
    : -(turns * 360 + ((currentMod - targetMod + 360) % 360));
  const startAt = performance.now();
  spinning.value = true;
  const step = (now) => {
    const t = Math.min(1, (now - startAt) / duration);
    const degrees = startDeg + delta * easeOut(t);
    applyRotation(degrees);
    followPointer(degrees);
    if (t < 1) {
      frame = requestAnimationFrame(step);
      return;
    }
    rotation.value = degrees;
    spinning.value = false;
    announce(entries.value[winnerIndex]);
  };
  frame = requestAnimationFrame(step);
}

function announce(person) {
  if (!person || !session.value) return;
  const entry = { key: person.key, memberId: person.memberId, name: person.name, label: person.label, at: new Date().toISOString(), kept: settings.mode === 'retain' };
  session.value.history.unshift(entry);
  if (session.value.history.length > MAX_HISTORY) session.value.history.length = MAX_HISTORY;
  winner.value = { person, entry };
  fanfare();
  burstConfetti();
}

// Closing the winner card applies the choice: remove from the wheel, or keep.
function closeWinner(apply = true, keep = null) {
  const current = winner.value;
  winner.value = null;
  if (!current || !apply || !session.value) return;
  const kept = keep ?? settings.mode === 'retain';
  current.entry.kept = kept;
  if (!kept && !session.value.removed.includes(current.person.key)) session.value.removed.push(current.person.key);
}

function putBack(entry) {
  if (!session.value) return;
  session.value.removed = session.value.removed.filter((key) => key !== entry.key);
  session.value.history.filter((item) => item.key === entry.key).forEach((item) => { item.kept = true; item.returned = true; });
}

function resetWheel() {
  if (!session.value) return;
  if (!confirmAction('Start over?', 'Everyone drawn goes back on the wheel and the draw history for this activity is cleared.')) return;
  closeWinner(false);
  session.value.removed = [];
  session.value.history = [];
}

function exportWinners() {
  if (!activity.value || !history.value.length) return;
  const rows = [...history.value].reverse().map((entry, index) => ({ ...entry, number: index + 1 }));
  exportCsv(`roulette-${activity.value.name}`, [
    { key: 'number', label: 'Draw #' },
    { key: 'label', label: 'Name' },
    { key: 'memberId', label: 'Member ID' },
    { key: 'at', label: 'Drawn At', value: (row) => new Date(row.at).toLocaleString() },
    { key: 'kept', label: 'After Draw', value: (row) => (row.kept ? 'Retained' : 'Removed') },
  ], rows);
}

// ---------- Drag / flick the wheel ----------

let dragging = false;
let dragMoved = false;
let lastAngle = 0;
let samples = [];

function pointerAngle(event) {
  const rect = canvasEl.value.getBoundingClientRect();
  return (Math.atan2(event.clientY - (rect.top + rect.height / 2), event.clientX - (rect.left + rect.width / 2)) * 180) / Math.PI;
}
function onPointerDown(event) {
  if (spinning.value || !entries.value.length) return;
  dragging = true;
  dragMoved = false;
  lastAngle = pointerAngle(event);
  samples = [{ t: performance.now(), r: liveRotation }];
  event.currentTarget.setPointerCapture?.(event.pointerId);
}
// The wheel follows the pointer around its centre.
function onPointerMove(event) {
  if (!dragging) return;
  const angle = pointerAngle(event);
  let change = angle - lastAngle;
  if (change > 180) change -= 360;
  if (change < -180) change += 360;
  lastAngle = angle;
  const next = liveRotation + change;
  if (Math.abs(next - samples[0].r) > 3) dragMoved = true;
  applyRotation(next);
  followPointer(next);
  samples.push({ t: performance.now(), r: next });
  if (samples.length > 6) samples.shift();
}
function onPointerUp() {
  if (!dragging) return;
  dragging = false;
  rotation.value = liveRotation;
  if (!dragMoved) {
    spin();
    return;
  }
  const first = samples[0];
  const last = samples[samples.length - 1];
  const velocity = (last.r - first.r) / Math.max(16, last.t - first.t); // degrees per ms
  if (Math.abs(velocity) > 0.25) spin({ direction: Math.sign(velocity), power: Math.min(1.5, Math.abs(velocity) / 1.2) });
}

// ---------- Confetti ----------

let confettiFrame = 0;
function burstConfetti() {
  const canvas = confettiEl.value;
  const stage = stageEl.value;
  if (!canvas || !stage || reducedMotion) return;
  const width = stage.clientWidth;
  const height = stage.clientHeight;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  const pieces = Array.from({ length: 180 }, () => ({
    x: width / 2 + (Math.random() - 0.5) * 80,
    y: height * 0.42,
    vx: (Math.random() - 0.5) * 16,
    vy: -6 - Math.random() * 12,
    size: 5 + Math.random() * 7,
    spin: Math.random() * Math.PI,
    spinSpeed: (Math.random() - 0.5) * 0.4,
    color: PALETTE[Math.floor(Math.random() * PALETTE.length)].fill,
    round: Math.random() < 0.3,
  }));
  const startAt = performance.now();
  cancelAnimationFrame(confettiFrame);
  const step = (now) => {
    const elapsed = now - startAt;
    context.clearRect(0, 0, width, height);
    pieces.forEach((piece) => {
      piece.vy += 0.32;
      piece.vx *= 0.985;
      piece.x += piece.vx;
      piece.y += piece.vy;
      piece.spin += piece.spinSpeed;
      context.save();
      context.globalAlpha = Math.max(0, 1 - elapsed / 3800);
      context.translate(piece.x, piece.y);
      context.rotate(piece.spin);
      context.fillStyle = piece.color;
      if (piece.round) {
        context.beginPath();
        context.arc(0, 0, piece.size / 2.4, 0, Math.PI * 2);
        context.fill();
      } else {
        context.fillRect(-piece.size / 2, -piece.size / 4, piece.size, piece.size / 2);
      }
      context.restore();
    });
    if (elapsed < 3800) confettiFrame = requestAnimationFrame(step);
    else context.clearRect(0, 0, width, height);
  };
  confettiFrame = requestAnimationFrame(step);
}

// ---------- Fullscreen, sizing, keyboard ----------

const isFullscreen = ref(false);
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else stageEl.value?.requestFullscreen?.().catch(() => null);
}
function onFullscreenChange() {
  isFullscreen.value = document.fullscreenElement === stageEl.value;
  nextTick(resize);
}

function resize() {
  const box = wheelBoxEl.value;
  if (!box) return;
  const limit = isFullscreen.value ? Math.min(window.innerHeight - 190, 820) : 520;
  wheelSize.value = Math.max(240, Math.floor(Math.min(box.clientWidth - 24, limit)));
}

function onKeyDown(event) {
  if (event.target.closest?.('input, textarea, select, button, [contenteditable="true"]')) return;
  if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault();
    spin();
  } else if (event.key === 'Escape' && winner.value) {
    closeWinner(true);
  }
}

let observer = null;
onMounted(() => {
  load();
  observer = new ResizeObserver(resize);
  if (wheelBoxEl.value) observer.observe(wheelBoxEl.value);
  window.addEventListener('keydown', onKeyDown);
  document.addEventListener('fullscreenchange', onFullscreenChange);
  resize();
});
onBeforeUnmount(() => {
  cancelAnimationFrame(frame);
  cancelAnimationFrame(confettiFrame);
  observer?.disconnect();
  window.removeEventListener('keydown', onKeyDown);
  document.removeEventListener('fullscreenchange', onFullscreenChange);
  audio?.close?.().catch(() => null);
});

// The wheel box only exists once an activity is shown.
watch(wheelBoxEl, (element, previous) => {
  if (previous) observer?.unobserve(previous);
  if (element) {
    observer?.observe(element);
    resize();
  }
});
watch([entries, wheelSize, canvasEl], () => nextTick(() => {
  drawWheel();
  applyRotation(liveRotation);
  lastIndex = -1;
  followPointer(liveRotation);
}), { deep: false });

watch(() => activity.value?.id, () => {
  shuffleOrder();
  closeWinner(false);
}, { immediate: true });

// ---------- Attendee list (leave out by hand) ----------

const listQuery = ref('');
const filteredPeople = computed(() => {
  const query = listQuery.value.trim().toLowerCase();
  return people.value.filter((person) => !query || `${person.label} ${person.memberId ?? ''}`.toLowerCase().includes(query));
});
function toggleExcluded(person) {
  if (!session.value || spinning.value) return;
  const list = session.value.excluded;
  session.value.excluded = list.includes(person.key) ? list.filter((key) => key !== person.key) : [...list, person.key];
}
function includeAll(include) {
  if (!session.value || spinning.value) return;
  session.value.excluded = include ? [] : people.value.map((person) => person.key);
}

const BULBS = 28;
const stats = computed(() => ({
  onWheel: entries.value.length,
  drawn: history.value.length,
  removed: removedSet.value.size,
  excluded: excludedSet.value.size,
}));
</script>

<template>
  <div class="roulette">
    <!-- Choose the activity -->
    <section class="card pick">
      <div class="pick-row">
        <label class="field date"><span class="field-label">From</span><input v-model="range.from" type="date" class="input" :max="range.to" :disabled="spinning" @change="load" /></label>
        <label class="field date"><span class="field-label">Until</span><input v-model="range.to" type="date" class="input" :min="range.from" :disabled="spinning" @change="load" /></label>
        <div class="presets">
          <button v-for="preset in PRESETS" :key="preset.label" class="btn btn-sm" :disabled="spinning" @click="applyPreset(preset)">{{ preset.label }}</button>
        </div>
      </div>
      <label v-if="activities.length" class="field activity-field">
        <span class="field-label">Activity</span>
        <select v-model="selectedId" class="input" :disabled="spinning">
          <option v-for="item in activities" :key="item.id" :value="item.id">
            {{ formatDay(item.startsAt) }} · {{ item.name }}{{ item.areaName ? ` · ${item.areaName}` : '' }} ({{ item.attendees.length }})
          </option>
        </select>
      </label>
    </section>

    <LoadingBlock v-if="loadState.status === 'loading'" variant="text" />
    <p v-else-if="loadState.status === 'error'" class="notice error-notice">{{ loadState.message }} <button class="btn btn-sm" @click="load">Try again</button></p>
    <div v-else-if="!activities.length" class="card empty">No activities with attendees from {{ range.from }} until {{ range.to }}. Choose another range, or record attendance on the Activities page first.</div>

    <div v-else-if="activity" class="layout">
      <!-- Stage: the wheel, and the winner card over it -->
      <section ref="stageEl" class="stage" :class="{ fullscreen: isFullscreen }">
        <div class="stage-top">
          <div class="stage-title">
            <strong>{{ activity.name }}</strong>
            <span>{{ formatDay(activity.startsAt) }}{{ activity.areaName ? ` · ${activity.areaName}` : '' }}</span>
          </div>
          <div class="stage-tools">
            <button class="tool" :title="settings.sound ? 'Mute' : 'Sound on'" :aria-label="settings.sound ? 'Mute' : 'Sound on'" @click="settings.sound = !settings.sound">
              <Volume2 v-if="settings.sound" :size="18" /><VolumeX v-else :size="18" />
            </button>
            <button class="tool" title="Shuffle the wheel" aria-label="Shuffle the wheel" :disabled="spinning" @click="shuffleOrder"><Shuffle :size="18" /></button>
            <button class="tool" :title="isFullscreen ? 'Exit full screen' : 'Full screen'" :aria-label="isFullscreen ? 'Exit full screen' : 'Full screen'" @click="toggleFullscreen">
              <Minimize2 v-if="isFullscreen" :size="18" /><Maximize2 v-else :size="18" />
            </button>
          </div>
        </div>

        <div class="ticker" :class="{ live: spinning }" aria-live="off">
          <span>{{ entries.length ? pointerName || '—' : 'Nobody left on the wheel' }}</span>
        </div>

        <div ref="wheelBoxEl" class="wheel-box">
          <div class="wheel" :class="{ spinning, won: Boolean(winner) }" :style="{ width: `${wheelSize + 36}px`, height: `${wheelSize + 36}px` }">
            <span v-for="bulb in BULBS" :key="bulb" class="bulb" :style="{ transform: `rotate(${(bulb * 360) / BULBS}deg) translateY(-${wheelSize / 2 + 9}px)`, animationDelay: `${(bulb % 2) * 0.25}s` }" />
            <div ref="pointerEl" class="pointer" aria-hidden="true" />
            <canvas
              ref="canvasEl"
              class="wheel-canvas"
              :class="{ grab: !spinning && entries.length }"
              role="img"
              :aria-label="`Roulette wheel with ${entries.length} names`"
              @pointerdown="onPointerDown"
              @pointermove="onPointerMove"
              @pointerup="onPointerUp"
              @pointercancel="onPointerUp"
            />
            <button class="hub" :disabled="spinning || !entries.length" @click="spin()">
              <span>{{ spinning ? '…' : 'SPIN' }}</span>
            </button>
          </div>
        </div>

        <p class="hint">{{ entries.length ? 'Press SPIN, tap the wheel, flick it with your finger or mouse, or press Space.' : 'Everyone has been drawn.' }}</p>
        <div v-if="!entries.length && stats.removed" class="row-center"><button class="btn btn-primary" @click="resetWheel"><RotateCcw :size="14" />Put everyone back</button></div>

        <canvas ref="confettiEl" class="confetti" aria-hidden="true" />

        <Transition name="pop">
          <div v-if="winner" class="winner-backdrop" @click.self="closeWinner(true)">
            <div class="winner-card" role="dialog" aria-live="assertive" aria-label="Winner">
              <button class="winner-close" aria-label="Close" @click="closeWinner(true)"><X :size="18" /></button>
              <div class="trophy"><Trophy :size="34" /></div>
              <p class="winner-kicker"><Sparkles :size="14" />Draw #{{ history.length }}</p>
              <h2 class="winner-name">{{ winner.person.label }}</h2>
              <p v-if="winner.person.memberId" class="winner-id">{{ winner.person.memberId }}</p>
              <div class="winner-actions">
                <template v-if="settings.mode === 'remove'">
                  <button class="btn btn-primary" @click="closeWinner(true, false)">Remove from wheel</button>
                  <button class="btn" @click="closeWinner(true, true)">Keep on wheel</button>
                </template>
                <template v-else>
                  <button class="btn btn-primary" @click="closeWinner(true, true)">Keep on wheel</button>
                  <button class="btn" @click="closeWinner(true, false)">Remove from wheel</button>
                </template>
              </div>
              <p class="winner-note">Press Space to spin again.</p>
            </div>
          </div>
        </Transition>
      </section>

      <!-- Side panel: rules, attendees, history -->
      <aside class="side">
        <section class="card panel">
          <h3 class="panel-title">After a member is drawn</h3>
          <div class="segmented" role="radiogroup" aria-label="After a member is drawn">
            <button role="radio" :aria-checked="settings.mode === 'remove'" :class="{ on: settings.mode === 'remove' }" @click="settings.mode = 'remove'">Remove from wheel</button>
            <button role="radio" :aria-checked="settings.mode === 'retain'" :class="{ on: settings.mode === 'retain' }" @click="settings.mode = 'retain'">Retain on wheel</button>
          </div>
          <p class="muted tiny">{{ settings.mode === 'remove' ? 'Each member can be drawn once. You can still keep a winner from the winner card.' : 'Everyone stays in, so a member can be drawn again.' }}</p>
          <h3 class="panel-title">Spin length</h3>
          <div class="segmented" role="radiogroup" aria-label="Spin length">
            <button v-for="(label, key) in { short: 'Quick', normal: 'Normal', long: 'Suspense' }" :key="key" role="radio" :aria-checked="settings.speed === key" :class="{ on: settings.speed === key }" @click="settings.speed = key">{{ label }}</button>
          </div>
          <div class="stat-row">
            <span><strong>{{ stats.onWheel }}</strong> on the wheel</span>
            <span><strong>{{ stats.drawn }}</strong> drawn</span>
            <span v-if="stats.excluded"><strong>{{ stats.excluded }}</strong> left out</span>
          </div>
        </section>

        <section class="card panel">
          <div class="panel-head">
            <h3 class="panel-title">Draws</h3>
            <div class="row gap-sm">
              <button class="btn btn-sm" :disabled="!history.length" title="Download the draws as CSV" @click="exportWinners"><Download :size="13" />CSV</button>
              <button class="btn btn-sm" :disabled="spinning || (!history.length && !stats.removed)" @click="resetWheel"><RotateCcw :size="13" />Reset</button>
            </div>
          </div>
          <ol v-if="history.length" class="history">
            <li v-for="(entry, index) in history" :key="`${entry.key}-${entry.at}`" :class="{ fresh: index === 0 && winner }">
              <span class="draw-no">#{{ history.length - index }}</span>
              <span class="draw-name">{{ entry.label }}<small>{{ formatTime(entry.at) }}</small></span>
              <span v-if="entry.kept" class="pill success">{{ entry.returned ? 'Put back' : 'Retained' }}</span>
              <template v-else>
                <span class="pill warning">Removed</span>
                <button v-if="removedSet.has(entry.key)" class="icon-btn-sm" title="Put back on the wheel" aria-label="Put back on the wheel" :disabled="spinning" @click="putBack(entry)"><Undo2 :size="14" /></button>
              </template>
            </li>
          </ol>
          <p v-else class="muted small">No draws yet. Winners appear here.</p>
        </section>

        <section class="card panel">
          <div class="panel-head">
            <h3 class="panel-title">Attendees ({{ people.length }})</h3>
            <div class="row gap-sm">
              <button class="link-btn tiny" :disabled="spinning" @click="includeAll(true)">All</button>
              <button class="link-btn tiny" :disabled="spinning" @click="includeAll(false)">None</button>
            </div>
          </div>
          <p class="muted tiny">Untick anyone who should not be in the draw.</p>
          <SearchInput v-model="listQuery" placeholder="Search attendees" />
          <ul class="people">
            <li v-for="person in filteredPeople" :key="person.key">
              <label class="check" :class="{ drawn: removedSet.has(person.key) }">
                <input type="checkbox" :checked="!excludedSet.has(person.key)" :disabled="spinning" @change="toggleExcluded(person)" />
                <span>{{ person.label }}</span>
                <span v-if="removedSet.has(person.key)" class="pill warning tiny-pill">drawn</span>
              </label>
            </li>
          </ul>
        </section>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.roulette { display: flex; flex-direction: column; gap: 16px; }
.pick { display: flex; flex-direction: column; gap: 12px; padding: 16px; }
.pick-row { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px; }
.presets { display: flex; flex-wrap: wrap; gap: 6px; }
.activity-field { max-width: 720px; }
.error-notice { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }

.layout { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 16px; align-items: start; }
@media (max-width: 1000px) { .layout { grid-template-columns: minmax(0, 1fr); } }

/* Stage */
.stage {
  position: relative; overflow: hidden; border-radius: var(--radius-lg); padding: 16px 16px 20px;
  background: radial-gradient(120% 90% at 50% 0%, #2b2f77 0%, #151741 55%, #0b0c24 100%); color: #fff;
  box-shadow: var(--shadow-card); display: flex; flex-direction: column; align-items: center; gap: 10px;
}
.stage.fullscreen { border-radius: 0; justify-content: center; padding: 24px; }
.stage-top { width: 100%; display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.stage-title { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.stage-title strong { font-size: 16px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.stage-title span { font-size: 12px; opacity: 0.7; }
.fullscreen .stage-title strong { font-size: 24px; }
.stage-tools { display: flex; gap: 6px; flex-shrink: 0; }
.tool { width: 36px; height: 36px; display: grid; place-items: center; border-radius: 10px; border: 1px solid rgba(255,255,255,0.18); background: rgba(255,255,255,0.08); color: #fff; cursor: pointer; transition: background 0.2s; }
.tool:hover:not(:disabled) { background: rgba(255,255,255,0.18); }
.tool:disabled { opacity: 0.4; cursor: default; }
.tool:focus-visible { outline: none; box-shadow: 0 0 0 3px rgba(250, 204, 21, 0.6); }

.ticker {
  min-width: min(100%, 360px); max-width: 100%; padding: 8px 18px; border-radius: 999px; text-align: center;
  background: rgba(0,0,0,0.35); border: 1px solid rgba(255,255,255,0.15); font-weight: 700; font-size: 18px; letter-spacing: 0.01em;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; transition: box-shadow 0.3s, border-color 0.3s;
}
.ticker.live { border-color: #facc15; box-shadow: 0 0 18px rgba(250, 204, 21, 0.45); }
.fullscreen .ticker { font-size: 28px; padding: 10px 28px; }

.wheel-box { width: 100%; display: flex; justify-content: center; }
.wheel { position: relative; display: grid; place-items: center; border-radius: 50%; background: radial-gradient(circle, #3a2a0a 0%, #6b4b12 60%, #b8860b 100%); box-shadow: 0 0 0 4px #facc15, 0 18px 50px rgba(0,0,0,0.55), inset 0 0 20px rgba(0,0,0,0.6); }
.wheel-canvas { position: relative; border-radius: 50%; touch-action: none; user-select: none; will-change: transform; box-shadow: 0 0 0 3px rgba(0,0,0,0.25); }
.wheel-canvas.grab { cursor: grab; }
.wheel-canvas.grab:active { cursor: grabbing; }

.bulb { position: absolute; top: 50%; left: 50%; width: 10px; height: 10px; margin: -5px 0 0 -5px; border-radius: 50%; background: #fde68a; box-shadow: 0 0 6px #fbbf24; opacity: 0.55; pointer-events: none; }
.wheel.spinning .bulb { animation: blink 0.5s steps(1) infinite; }
.wheel.won .bulb { animation: blink 0.25s steps(1) infinite; }
@keyframes blink { 0% { opacity: 1; background: #fff7cc; box-shadow: 0 0 12px #facc15, 0 0 4px #fff; } 50% { opacity: 0.35; } }

.pointer {
  position: absolute; top: -6px; left: 50%; z-index: 3; width: 34px; height: 44px; transform: translateX(-50%); transform-origin: 50% 22%;
  background: linear-gradient(180deg, #fff 0%, #e5e7eb 100%); clip-path: polygon(50% 100%, 0 0, 100% 0); filter: drop-shadow(0 3px 3px rgba(0,0,0,0.5));
}
.pointer::after { content: ''; position: absolute; inset: 4px 7px 14px; background: #e11d48; clip-path: polygon(50% 100%, 0 0, 100% 0); }

.hub {
  position: absolute; z-index: 2; width: 84px; height: 84px; border-radius: 50%; border: 4px solid #fff; cursor: pointer;
  background: radial-gradient(circle at 35% 30%, #ff6b8a 0%, #e11d48 55%, #9f1239 100%); color: #fff; font: inherit; font-weight: 800; font-size: 17px; letter-spacing: 0.08em;
  box-shadow: 0 6px 18px rgba(0,0,0,0.45), inset 0 -4px 8px rgba(0,0,0,0.25); transition: transform 0.15s ease, box-shadow 0.2s;
}
.hub:hover:not(:disabled) { transform: scale(1.07); box-shadow: 0 8px 24px rgba(225, 29, 72, 0.6), inset 0 -4px 8px rgba(0,0,0,0.25); }
.hub:active:not(:disabled) { transform: scale(0.95); }
.hub:disabled { cursor: default; filter: saturate(0.6); }
.hub:focus-visible { outline: none; box-shadow: 0 0 0 4px rgba(250, 204, 21, 0.8); }
.wheel:not(.spinning):not(.won) .hub:not(:disabled) { animation: pulse 2s ease-in-out infinite; }
@keyframes pulse { 0%, 100% { box-shadow: 0 6px 18px rgba(0,0,0,0.45), 0 0 0 0 rgba(225, 29, 72, 0.5); } 50% { box-shadow: 0 6px 18px rgba(0,0,0,0.45), 0 0 0 14px rgba(225, 29, 72, 0); } }
.fullscreen .hub { width: 120px; height: 120px; font-size: 24px; }

.hint { font-size: 12px; opacity: 0.7; text-align: center; margin: 0; }
.row-center { display: flex; justify-content: center; }
.confetti { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 5; }

/* Winner */
.winner-backdrop { position: absolute; inset: 0; z-index: 6; display: grid; place-items: center; padding: 16px; background: rgba(5, 6, 20, 0.55); backdrop-filter: blur(2px); }
.winner-card { position: relative; width: min(440px, 100%); padding: 28px 24px 20px; border-radius: 20px; text-align: center; color: var(--ink); background: var(--surface); box-shadow: 0 24px 60px rgba(0,0,0,0.5); }
.winner-close { position: absolute; top: 10px; right: 10px; border: 0; background: transparent; color: var(--muted); cursor: pointer; padding: 6px; border-radius: 8px; }
.winner-close:hover { background: var(--surface-hover); }
.trophy { width: 68px; height: 68px; margin: -62px auto 8px; border-radius: 50%; display: grid; place-items: center; color: #7c4a03; background: radial-gradient(circle at 35% 30%, #fff3b0, #facc15 60%, #d49b06); border: 4px solid var(--surface); box-shadow: 0 8px 20px rgba(0,0,0,0.3); animation: bounce 0.9s ease 0.15s both; }
@keyframes bounce { 0% { transform: scale(0) rotate(-30deg); } 60% { transform: scale(1.2) rotate(8deg); } 100% { transform: scale(1) rotate(0); } }
.winner-kicker { display: inline-flex; align-items: center; gap: 6px; margin: 0; font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--accent); }
.winner-name { margin: 6px 0 2px; font-size: clamp(24px, 5vw, 34px); line-height: 1.15; font-weight: 800; word-break: break-word; }
.fullscreen .winner-card { width: min(640px, 100%); }
.fullscreen .winner-name { font-size: clamp(32px, 6vw, 56px); }
.winner-id { margin: 0; font-size: 13px; color: var(--muted); font-variant-numeric: tabular-nums; }
.winner-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 18px; }
.winner-note { margin: 12px 0 0; font-size: 11.5px; color: var(--muted); }
.pop-enter-active { transition: opacity 0.25s ease; }
.pop-enter-active .winner-card { transition: transform 0.4s cubic-bezier(0.2, 1.4, 0.4, 1); }
.pop-leave-active { transition: opacity 0.18s ease; }
.pop-enter-from, .pop-leave-to { opacity: 0; }
.pop-enter-from .winner-card { transform: scale(0.6) translateY(20px); }

/* Side panel */
.side { display: flex; flex-direction: column; gap: 12px; }
.panel { display: flex; flex-direction: column; gap: 10px; padding: 16px; }
.panel-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.panel-title { margin: 0; font-size: 13.5px; font-weight: var(--fw-heading); }
.segmented { display: flex; padding: 3px; border-radius: 10px; background: var(--surface-soft); gap: 3px; }
.segmented button { flex: 1; padding: 7px 8px; border: 0; border-radius: 8px; background: transparent; color: var(--ink-2); font: inherit; font-size: 12.5px; font-weight: var(--fw-medium); cursor: pointer; transition: background 0.2s, color 0.2s, box-shadow 0.2s; }
.segmented button.on { background: var(--surface); color: var(--ink); box-shadow: 0 1px 3px rgba(0,0,0,0.12); }
.segmented button:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.stat-row { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 12.5px; color: var(--muted); }
.stat-row strong { color: var(--ink); font-size: 15px; }
.tiny { font-size: 11.5px; margin: 0; }
.row { display: flex; align-items: center; }
.gap-sm { gap: 6px; }

.history { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; max-height: 280px; overflow-y: auto; }
.history li { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 8px; transition: background 0.4s; }
.history li.fresh { background: var(--warning-soft); }
.draw-no { width: 34px; flex-shrink: 0; font-size: 12px; font-weight: 700; color: var(--muted); font-variant-numeric: tabular-nums; }
.draw-name { flex: 1; min-width: 0; display: flex; flex-direction: column; font-size: 13px; font-weight: var(--fw-medium); overflow: hidden; }
.draw-name small { font-size: 11px; font-weight: 400; color: var(--muted); }
.icon-btn-sm { border: 1px solid var(--line); background: var(--surface); color: var(--ink-2); border-radius: 7px; padding: 4px; cursor: pointer; display: grid; place-items: center; }
.icon-btn-sm:hover:not(:disabled) { background: var(--surface-hover); }

.people { list-style: none; margin: 0; padding: 0; max-height: 320px; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; }
.people .check { width: 100%; padding: 5px 4px; border-radius: 6px; }
.people .check:hover { background: var(--surface-hover); }
.people .check.drawn span:first-of-type { text-decoration: line-through; color: var(--muted); }
.tiny-pill { padding: 1px 7px; font-size: 10.5px; margin-left: auto; }

@media (prefers-reduced-motion: reduce) {
  .wheel .bulb, .hub, .trophy { animation: none !important; }
  .pop-enter-active .winner-card { transition: none; }
}
</style>
