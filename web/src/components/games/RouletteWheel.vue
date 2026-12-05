<script setup>
import { Maximize2, Minimize2, Sparkles, Trophy, Volume2, VolumeX, X } from 'lucide-vue-next';
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';

// The Roulette's stage: the wheel, its lights and pointer, the name bar, the
// winner card and confetti. Used by the host's page (interactive) and by the
// public display screen (view only), so both look and spin the same.
//
// The wheel never decides to spin by itself: a tap, flick, SPIN or Space
// emits request-spin, and the parent calls spin() (which picks the winner and
// returns the spin) or play(spin) to replay a spin made elsewhere.
const props = defineProps({
  entries: { type: Array, required: true }, // [{ key, label }]
  title: { type: String, default: '' },
  subtitle: { type: String, default: '' },
  interactive: Boolean,
  sound: { type: Boolean, default: true },
  speed: { type: String, default: 'normal' },
  winner: { type: Object, default: null }, // { label, sub?, drawNo }
  hint: { type: String, default: '' },
  emptyText: { type: String, default: 'Nobody left on the wheel' },
  fill: Boolean, // fills the window (the display screen)
});
const emit = defineEmits(['request-spin', 'landed', 'rotate', 'close-winner', 'update:sound']);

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
const audioLocked = ref(true);
function audioContext() {
  if (!props.sound) return null;
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume().catch(() => null);
    audioLocked.value = audio.state !== 'running';
    return audio;
  } catch {
    return null;
  }
}
// Browsers allow sound only after a tap or key press on the page.
function unlockAudio() {
  const context = audioContext();
  context?.resume?.().then(() => { audioLocked.value = false; }).catch(() => null);
}
function tone(frequency, start, length, { type = 'triangle', volume = 0.15 } = {}) {
  const context = audioContext();
  if (!context || context.state !== 'running') return;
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

// ---------- Drawing ----------

const PALETTE = [
  { fill: '#e11d48', text: '#fff' }, { fill: '#f59e0b', text: '#1f1300' }, { fill: '#2563eb', text: '#fff' }, { fill: '#16a34a', text: '#fff' },
  { fill: '#9333ea', text: '#fff' }, { fill: '#06b6d4', text: '#03222a' }, { fill: '#ea580c', text: '#fff' }, { fill: '#db2777', text: '#fff' },
  { fill: '#0d9488', text: '#fff' }, { fill: '#facc15', text: '#2a2100' }, { fill: '#4f46e5', text: '#fff' }, { fill: '#65a30d', text: '#fff' },
];
const LABEL_LIMIT = 90;
const BULBS = 28;

const stageEl = ref(null);
const wheelBoxEl = ref(null);
const canvasEl = ref(null);
const confettiEl = ref(null);
const pointerEl = ref(null);
const wheelSize = ref(420);
const isFullscreen = ref(false);
const hubRadius = () => ((isFullscreen.value || props.fill) && wheelSize.value > 520 ? 60 : 42);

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
  const list = props.entries;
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
  const labelRoom = radius - 14 - hubRadius() - 8;
  const fontSize = Math.max(9, Math.min(26, radius * 0.66 * slice * 0.62, radius / 11));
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
  context.beginPath();
  context.arc(center, center, radius, 0, Math.PI * 2);
  context.lineWidth = 4;
  context.strokeStyle = 'rgba(255,255,255,0.9)';
  context.stroke();
}

// ---------- Spinning ----------

let liveRotation = 0; // degrees, clockwise; a plain number so frames skip Vue
const spinning = ref(false);
const pointerName = ref('');
const SPEEDS = { short: { ms: 3500, turns: 4 }, normal: { ms: 6500, turns: 7 }, long: { ms: 10000, turns: 11 } };
const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
let frame = 0;

function setRotation(degrees) {
  liveRotation = degrees;
  if (canvasEl.value) canvasEl.value.style.transform = `rotate(${degrees}deg)`;
  followPointer(degrees, false);
}

// The slice under the pointer (at the top) for a given rotation.
function indexAt(degrees) {
  const count = props.entries.length;
  if (!count) return -1;
  const local = (((-degrees) % 360) + 360) % 360;
  return Math.min(count - 1, Math.floor(local / (360 / count)));
}

let lastIndex = -1;
function followPointer(degrees, moving = true) {
  const index = indexAt(degrees);
  if (index === lastIndex) return;
  lastIndex = index;
  pointerName.value = props.entries[index]?.label ?? '';
  if (!moving) return;
  tick();
  pointerEl.value?.animate?.([{ transform: 'translateX(-50%) rotate(-18deg)' }, { transform: 'translateX(-50%) rotate(0deg)' }], { duration: 120, easing: 'ease-out' });
}

// Fast at first, a long slow crawl at the end.
const easeOut = (t) => 1 - (1 - t) ** 4;

// Picks the winner and plays the spin. Returns it, for the display screen.
function spin({ direction = 1, power = 1 } = {}) {
  if (spinning.value || !props.entries.length) return null;
  const count = props.entries.length;
  const winnerIndex = randomInt(count);
  const slice = 360 / count;
  // Land somewhere inside the slice, away from its edges.
  const local = winnerIndex * slice + slice * (0.15 + 0.7 * randomFloat());
  const targetMod = ((360 - local) % 360 + 360) % 360;
  const speed = SPEEDS[props.speed] ?? SPEEDS.normal;
  const strength = Math.min(power, 1.5);
  const duration = reducedMotion ? 1200 : Math.round(speed.ms * (0.85 + 0.3 * strength));
  const turns = reducedMotion ? 1 : Math.round(speed.turns * (0.8 + 0.4 * strength));
  const from = liveRotation;
  const currentMod = ((from % 360) + 360) % 360;
  const delta = direction > 0
    ? turns * 360 + ((targetMod - currentMod + 360) % 360)
    : -(turns * 360 + ((currentMod - targetMod + 360) % 360));
  const params = { from, delta, duration, winnerIndex, count };
  play(params);
  return params;
}

// Plays a spin exactly as given. offset: ms already elapsed (a late screen catches up).
// A timer also ends it on time: browsers pause animation frames in hidden tabs
// (say, the host's tab while the display screen is open in front of it).
let finishTimer = 0;
function play({ from, delta, duration, winnerIndex }, offset = 0) {
  cancelAnimationFrame(frame);
  clearTimeout(finishTimer);
  audioContext();
  const startAt = performance.now() - Math.max(0, Math.min(offset, duration));
  spinning.value = true;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(frame);
    clearTimeout(finishTimer);
    liveRotation = from + delta;
    if (canvasEl.value) canvasEl.value.style.transform = `rotate(${liveRotation}deg)`;
    followPointer(liveRotation, false);
    spinning.value = false;
    emit('landed', winnerIndex);
  };
  const step = (now) => {
    if (done) return;
    const t = Math.min(1, (now - startAt) / duration);
    if (t >= 1) {
      finish();
      return;
    }
    const degrees = from + delta * easeOut(t);
    liveRotation = degrees;
    if (canvasEl.value) canvasEl.value.style.transform = `rotate(${degrees}deg)`;
    followPointer(degrees);
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  finishTimer = setTimeout(finish, Math.max(0, startAt + duration - performance.now()) + 60);
}

// ---------- Drag / flick ----------

let dragging = false;
let dragMoved = false;
let lastAngle = 0;
let samples = [];

function pointerAngle(event) {
  const rect = canvasEl.value.getBoundingClientRect();
  return (Math.atan2(event.clientY - (rect.top + rect.height / 2), event.clientX - (rect.left + rect.width / 2)) * 180) / Math.PI;
}
function onPointerDown(event) {
  if (!props.interactive || spinning.value || !props.entries.length) return;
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
  liveRotation = next;
  canvasEl.value.style.transform = `rotate(${next}deg)`;
  followPointer(next);
  emit('rotate', next);
  samples.push({ t: performance.now(), r: next });
  if (samples.length > 6) samples.shift();
}
function onPointerUp() {
  if (!dragging) return;
  dragging = false;
  if (!dragMoved) {
    requestSpin();
    return;
  }
  emit('rotate', liveRotation);
  const first = samples[0];
  const last = samples[samples.length - 1];
  const velocity = (last.r - first.r) / Math.max(16, last.t - first.t); // degrees per ms
  if (Math.abs(velocity) > 0.25) requestSpin({ direction: Math.sign(velocity), power: Math.min(1.5, Math.abs(velocity) / 1.2) });
}

function requestSpin(options = {}) {
  if (!props.interactive || spinning.value) return;
  unlockAudio();
  emit('request-spin', options);
}

// ---------- Winner: fanfare and confetti ----------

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
watch(() => props.winner?.drawNo, (drawNo, previous) => {
  if (drawNo && drawNo !== previous) {
    fanfare();
    burstConfetti();
  }
});

// ---------- Fullscreen, sizing, keyboard ----------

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
  const big = isFullscreen.value || props.fill;
  const limit = big ? Math.min(window.innerHeight - (props.fill ? 330 : 190), 900) : 520;
  wheelSize.value = Math.max(240, Math.floor(Math.min(box.clientWidth - 24, limit)));
}

function onKeyDown(event) {
  if (!props.interactive) return;
  if (event.target.closest?.('input, textarea, select, button, [contenteditable="true"]')) return;
  if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault();
    requestSpin();
  } else if (event.key === 'Escape' && props.winner) {
    emit('close-winner');
  }
}

let observer = null;
onMounted(() => {
  observer = new ResizeObserver(resize);
  if (wheelBoxEl.value) observer.observe(wheelBoxEl.value);
  window.addEventListener('resize', resize);
  window.addEventListener('keydown', onKeyDown);
  document.addEventListener('fullscreenchange', onFullscreenChange);
  resize();
});
onBeforeUnmount(() => {
  cancelAnimationFrame(frame);
  clearTimeout(finishTimer);
  cancelAnimationFrame(confettiFrame);
  observer?.disconnect();
  window.removeEventListener('resize', resize);
  window.removeEventListener('keydown', onKeyDown);
  document.removeEventListener('fullscreenchange', onFullscreenChange);
  audio?.close?.().catch(() => null);
});

watch(() => [props.entries, wheelSize.value, isFullscreen.value], () => nextTick(() => {
  drawWheel();
  lastIndex = -1;
  setRotation(liveRotation);
}), { immediate: true });

defineExpose({ spin, play, setRotation, unlockAudio, isSpinning: () => spinning.value, rotation: () => liveRotation });
</script>

<template>
  <section ref="stageEl" class="stage" :class="{ fullscreen: isFullscreen, fill }" @pointerdown="unlockAudio">
    <div class="stage-top">
      <div class="stage-title">
        <strong>{{ title }}</strong>
        <span v-if="subtitle">{{ subtitle }}</span>
      </div>
      <div class="stage-tools">
        <slot name="tools" />
        <button class="tool" :title="sound ? 'Mute' : 'Sound on'" :aria-label="sound ? 'Mute' : 'Sound on'" @click="emit('update:sound', !sound)">
          <Volume2 v-if="sound" :size="18" /><VolumeX v-else :size="18" />
        </button>
        <button class="tool" :title="isFullscreen ? 'Exit full screen' : 'Full screen'" :aria-label="isFullscreen ? 'Exit full screen' : 'Full screen'" @click="toggleFullscreen">
          <Minimize2 v-if="isFullscreen" :size="18" /><Maximize2 v-else :size="18" />
        </button>
      </div>
    </div>

    <div class="ticker" :class="{ live: spinning }" aria-live="off">
      <span>{{ entries.length ? pointerName || '—' : emptyText }}</span>
    </div>

    <div ref="wheelBoxEl" class="wheel-box">
      <div class="wheel" :class="{ spinning, won: Boolean(winner) }" :style="{ width: `${wheelSize + 36}px`, height: `${wheelSize + 36}px` }">
        <span v-for="bulb in BULBS" :key="bulb" class="bulb" :style="{ transform: `rotate(${(bulb * 360) / BULBS}deg) translateY(-${wheelSize / 2 + 9}px)`, animationDelay: `${(bulb % 2) * 0.25}s` }" />
        <div ref="pointerEl" class="pointer" aria-hidden="true" />
        <canvas
          ref="canvasEl"
          class="wheel-canvas"
          :class="{ grab: interactive && !spinning && entries.length }"
          role="img"
          :aria-label="`Roulette wheel with ${entries.length} names`"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerUp"
        />
        <button v-if="interactive" class="hub" :class="{ big: hubRadius() > 42 }" :disabled="spinning || !entries.length" @click="requestSpin()">
          <span>{{ spinning ? '…' : 'SPIN' }}</span>
        </button>
        <div v-else class="hub hub-static" :class="{ big: hubRadius() > 42 }" aria-hidden="true"><span>{{ spinning ? '…' : 'SPIN' }}</span></div>
      </div>
    </div>

    <p v-if="hint" class="hint">{{ hint }}</p>
    <slot name="below" />

    <canvas ref="confettiEl" class="confetti" aria-hidden="true" />

    <Transition name="pop">
      <div v-if="winner" class="winner-backdrop" @click.self="interactive && emit('close-winner')">
        <div class="winner-card" role="dialog" aria-live="assertive" aria-label="Winner">
          <button v-if="interactive" class="winner-close" aria-label="Close" @click="emit('close-winner')"><X :size="18" /></button>
          <div class="trophy"><Trophy :size="34" /></div>
          <p class="winner-kicker"><Sparkles :size="14" />Draw #{{ winner.drawNo }}</p>
          <h2 class="winner-name">{{ winner.label }}</h2>
          <p v-if="winner.sub" class="winner-id">{{ winner.sub }}</p>
          <div v-if="$slots['winner-actions']" class="winner-actions"><slot name="winner-actions" /></div>
          <p v-if="interactive" class="winner-note">Press Space to spin again.</p>
        </div>
      </div>
    </Transition>
  </section>
</template>

<style scoped>
.stage {
  position: relative; overflow: hidden; border-radius: var(--radius-lg); padding: 16px 16px 20px;
  background: radial-gradient(120% 90% at 50% 0%, #2b2f77 0%, #151741 55%, #0b0c24 100%); color: #fff;
  box-shadow: var(--shadow-card); display: flex; flex-direction: column; align-items: center; gap: 10px;
}
.stage.fullscreen, .stage.fill { border-radius: 0; padding: 24px; }
.stage.fullscreen { justify-content: center; }
.stage.fill { min-height: 100vh; min-height: 100dvh; box-shadow: none; }
.stage-top { width: 100%; display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.stage-title { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.stage-title strong { font-size: 16px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.stage-title span { font-size: 12px; opacity: 0.7; }
.fullscreen .stage-title strong, .fill .stage-title strong { font-size: 24px; }
.fullscreen .stage-title span, .fill .stage-title span { font-size: 14px; }
.stage-tools { display: flex; gap: 6px; flex-shrink: 0; }
.tool { width: 36px; height: 36px; display: grid; place-items: center; border-radius: 10px; border: 1px solid rgba(255,255,255,0.18); background: rgba(255,255,255,0.08); color: #fff; cursor: pointer; transition: background 0.2s; }
.tool:hover:not(:disabled) { background: rgba(255,255,255,0.18); }
.tool:disabled { opacity: 0.4; cursor: default; }
.tool:focus-visible { outline: none; box-shadow: 0 0 0 3px rgba(250, 204, 21, 0.6); }
.stage :slotted(.tool) { width: 36px; height: 36px; display: grid; place-items: center; border-radius: 10px; border: 1px solid rgba(255,255,255,0.18); background: rgba(255,255,255,0.08); color: #fff; cursor: pointer; }
.stage :slotted(.tool:disabled) { opacity: 0.4; cursor: default; }

.ticker {
  min-width: min(100%, 360px); max-width: 100%; padding: 8px 18px; border-radius: 999px; text-align: center;
  background: rgba(0,0,0,0.35); border: 1px solid rgba(255,255,255,0.15); font-weight: 700; font-size: 18px; letter-spacing: 0.01em;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; transition: box-shadow 0.3s, border-color 0.3s;
}
.ticker.live { border-color: #facc15; box-shadow: 0 0 18px rgba(250, 204, 21, 0.45); }
.fullscreen .ticker, .fill .ticker { font-size: 28px; padding: 10px 28px; }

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
  position: absolute; z-index: 2; width: 84px; height: 84px; border-radius: 50%; border: 4px solid #fff; cursor: pointer; display: grid; place-items: center;
  background: radial-gradient(circle at 35% 30%, #ff6b8a 0%, #e11d48 55%, #9f1239 100%); color: #fff; font: inherit; font-weight: 800; font-size: 17px; letter-spacing: 0.08em;
  box-shadow: 0 6px 18px rgba(0,0,0,0.45), inset 0 -4px 8px rgba(0,0,0,0.25); transition: transform 0.15s ease, box-shadow 0.2s;
}
.hub.big { width: 120px; height: 120px; font-size: 24px; }
.hub-static { cursor: default; }
.hub:hover:not(:disabled):not(.hub-static) { transform: scale(1.07); box-shadow: 0 8px 24px rgba(225, 29, 72, 0.6), inset 0 -4px 8px rgba(0,0,0,0.25); }
.hub:active:not(:disabled):not(.hub-static) { transform: scale(0.95); }
.hub:disabled { cursor: default; filter: saturate(0.6); }
.hub:focus-visible { outline: none; box-shadow: 0 0 0 4px rgba(250, 204, 21, 0.8); }
.wheel:not(.spinning):not(.won) .hub:not(:disabled) { animation: pulse 2s ease-in-out infinite; }
@keyframes pulse { 0%, 100% { box-shadow: 0 6px 18px rgba(0,0,0,0.45), 0 0 0 0 rgba(225, 29, 72, 0.5); } 50% { box-shadow: 0 6px 18px rgba(0,0,0,0.45), 0 0 0 14px rgba(225, 29, 72, 0); } }

.hint { font-size: 12px; opacity: 0.7; text-align: center; margin: 0; }
.confetti { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 5; }

.winner-backdrop { position: absolute; inset: 0; z-index: 6; display: grid; place-items: center; padding: 16px; background: rgba(5, 6, 20, 0.55); backdrop-filter: blur(2px); }
.winner-card { position: relative; width: min(440px, 100%); padding: 28px 24px 20px; border-radius: 20px; text-align: center; color: var(--ink); background: var(--surface); box-shadow: 0 24px 60px rgba(0,0,0,0.5); }
.winner-close { position: absolute; top: 10px; right: 10px; border: 0; background: transparent; color: var(--muted); cursor: pointer; padding: 6px; border-radius: 8px; }
.winner-close:hover { background: var(--surface-hover); }
.trophy { width: 68px; height: 68px; margin: -62px auto 8px; border-radius: 50%; display: grid; place-items: center; color: #7c4a03; background: radial-gradient(circle at 35% 30%, #fff3b0, #facc15 60%, #d49b06); border: 4px solid var(--surface); box-shadow: 0 8px 20px rgba(0,0,0,0.3); animation: bounce 0.9s ease 0.15s both; }
@keyframes bounce { 0% { transform: scale(0) rotate(-30deg); } 60% { transform: scale(1.2) rotate(8deg); } 100% { transform: scale(1) rotate(0); } }
.winner-kicker { display: inline-flex; align-items: center; gap: 6px; margin: 0; font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--accent); }
.winner-name { margin: 6px 0 2px; font-size: clamp(24px, 5vw, 34px); line-height: 1.15; font-weight: 800; word-break: break-word; }
.fullscreen .winner-card, .fill .winner-card { width: min(680px, 100%); padding: 40px 32px 28px; }
.fullscreen .winner-name, .fill .winner-name { font-size: clamp(34px, 6vw, 64px); }
.winner-id { margin: 0; font-size: 13px; color: var(--muted); font-variant-numeric: tabular-nums; }
.winner-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 18px; }
.winner-note { margin: 12px 0 0; font-size: 11.5px; color: var(--muted); }
.pop-enter-active { transition: opacity 0.25s ease; }
.pop-enter-active .winner-card { transition: transform 0.4s cubic-bezier(0.2, 1.4, 0.4, 1); }
.pop-leave-active { transition: opacity 0.18s ease; }
.pop-enter-from, .pop-leave-to { opacity: 0; }
.pop-enter-from .winner-card { transform: scale(0.6) translateY(20px); }

@media (prefers-reduced-motion: reduce) {
  .wheel .bulb, .hub, .trophy { animation: none !important; }
  .pop-enter-active .winner-card { transition: none; }
}
</style>
