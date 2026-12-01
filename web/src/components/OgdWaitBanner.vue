<script setup>
// Shown while an OGD run waits for the chapter's OGD login to be free (see
// ogdWait in ogdApi.js): why, and a countdown to the next try.
import { Hourglass } from 'lucide-vue-next';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { ogdWait } from '@/lib/ogdApi';

const now = ref(Date.now());
let ticker = null;
watch(() => ogdWait.active, (active) => {
  clearInterval(ticker);
  ticker = active ? setInterval(() => { now.value = Date.now(); }, 500) : null;
  now.value = Date.now();
}, { immediate: true });
onBeforeUnmount(() => clearInterval(ticker));

const left = computed(() => Math.max(0, Math.ceil((ogdWait.retryAt - now.value) / 1000)));
const clock = computed(() => `${Math.floor(left.value / 60)}:${String(left.value % 60).padStart(2, '0')}`);
const title = computed(() => (ogdWait.reason === 'running' ? 'Another OGD run is still going' : 'Waiting for OGD'));
const line = computed(() => (ogdWait.reason === 'running'
  ? 'Your chapter\'s OGD login is busy with another run. Oracle checks again in'
  : 'OGD logins are spaced out so the account is not locked. Oracle signs in again in'));
</script>

<template>
  <Transition name="wait">
    <div v-if="ogdWait.active" class="ogd-wait" role="status" aria-live="polite">
      <span class="icon"><Hourglass :size="18" /></span>
      <div class="text">
        <strong>{{ title }}</strong>
        <span>{{ line }} <b class="clock">{{ clock }}</b>.<template v-if="ogdWait.attempt > 1"> (check {{ ogdWait.attempt }})</template> Keep this page open.</span>
      </div>
      <button class="btn btn-sm" @click="ogdWait.cancel?.()">Stop waiting</button>
    </div>
  </Transition>
</template>

<style scoped>
.ogd-wait {
  position: fixed; left: 50%; bottom: calc(18px + env(safe-area-inset-bottom)); transform: translateX(-50%); z-index: 60;
  display: flex; align-items: center; gap: 12px; width: min(560px, calc(100vw - 24px)); padding: 12px 14px;
  background: var(--surface, #fff); border: 1px solid var(--line); border-left: 4px solid var(--accent, #a58e72);
  border-radius: 14px; box-shadow: 0 12px 32px rgba(15, 23, 42, 0.18);
}
.icon { display: grid; place-items: center; width: 34px; height: 34px; flex: none; border-radius: 10px; background: color-mix(in srgb, var(--accent, #a58e72) 16%, transparent); color: var(--accent, #a58e72); }
.text { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; font-size: 13px; line-height: 1.45; }
.text strong { font-size: 14px; }
.clock { font-variant-numeric: tabular-nums; }
@media (max-width: 819px) { .ogd-wait { bottom: calc(76px + env(safe-area-inset-bottom)); flex-wrap: wrap; } .ogd-wait .btn { margin-left: 46px; } }
.wait-enter-active, .wait-leave-active { transition: opacity 0.2s, transform 0.2s; }
.wait-enter-from, .wait-leave-to { opacity: 0; transform: translate(-50%, 10px); }
@media (prefers-reduced-motion: reduce) { .wait-enter-active, .wait-leave-active { transition: none; } }
</style>
