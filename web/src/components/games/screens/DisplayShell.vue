<script setup>
import { Maximize2, Minimize2, Smartphone, Volume2, VolumeX } from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import Confetti from '@/components/games/Confetti.vue';
import { qrSvg } from '@/lib/qr';
import DisplayFooter from './DisplayFooter.vue';
import { useDisplay } from './displayContext';

// The display screen's frame for every game except the wheels: title, sound
// and full-screen buttons, an optional "join on your phone" QR, confetti, footer.
const props = defineProps({
  title: { type: String, default: '' },
  subtitle: { type: String, default: '' },
  joinUrl: { type: String, default: '' },
});
const display = useDisplay();
const shellEl = ref(null);
const confettiRef = ref(null);
const isFullscreen = ref(false);
const joinQr = computed(() => (props.joinUrl ? qrSvg(props.joinUrl) : ''));

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else document.documentElement.requestFullscreen?.().catch(() => null);
}
const onFullscreenChange = () => { isFullscreen.value = Boolean(document.fullscreenElement); };
onMounted(() => document.addEventListener('fullscreenchange', onFullscreenChange));
onBeforeUnmount(() => document.removeEventListener('fullscreenchange', onFullscreenChange));

defineExpose({ burst: (options) => confettiRef.value?.burst(options) });
</script>

<template>
  <section ref="shellEl" class="shell">
    <header class="shell-top">
      <div class="shell-title">
        <strong>{{ title }}</strong>
        <span v-if="subtitle">{{ subtitle }}</span>
      </div>
      <div class="shell-tools">
        <button class="tool" :title="display.sound.value ? 'Mute' : 'Sound on'" :aria-label="display.sound.value ? 'Mute' : 'Sound on'" @click="display.setSound(!display.sound.value)">
          <Volume2 v-if="display.sound.value" :size="18" /><VolumeX v-else :size="18" />
        </button>
        <button class="tool" :title="isFullscreen ? 'Exit full screen' : 'Full screen'" :aria-label="isFullscreen ? 'Exit full screen' : 'Full screen'" @click="toggleFullscreen">
          <Minimize2 v-if="isFullscreen" :size="18" /><Maximize2 v-else :size="18" />
        </button>
      </div>
    </header>
    <div class="shell-body" :class="{ 'with-join': joinUrl }">
      <div class="shell-main"><slot /></div>
      <aside v-if="joinUrl" class="join">
        <span class="join-title"><Smartphone :size="16" />Join on your phone</span>
        <!-- eslint-disable-next-line vue/no-v-html -->
        <div class="join-qr" v-html="joinQr" />
        <span class="join-note">Scan with your camera</span>
        <slot name="join-extra" />
      </aside>
    </div>
    <DisplayFooter />
    <Confetti ref="confettiRef" />
  </section>
</template>

<style scoped>
.shell {
  position: relative; overflow: hidden; min-height: 100vh; min-height: 100dvh; padding: 24px; display: flex; flex-direction: column; gap: 16px; color: #fff;
  background: radial-gradient(120% 90% at 50% 0%, #2b2f77 0%, #151741 55%, #0b0c24 100%);
}
.shell-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.shell-title { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.shell-title strong { font-size: 24px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.shell-title span { font-size: 14px; opacity: 0.7; }
.shell-tools { display: flex; gap: 6px; flex-shrink: 0; }
.tool { width: 36px; height: 36px; display: grid; place-items: center; border-radius: 10px; border: 1px solid rgba(255,255,255,0.18); background: rgba(255,255,255,0.08); color: #fff; cursor: pointer; }
.tool:hover { background: rgba(255,255,255,0.18); }
.shell-body { flex: 1; display: grid; grid-template-columns: minmax(0, 1fr); gap: 24px; align-items: start; }
.shell-body.with-join { grid-template-columns: minmax(0, 1fr) 220px; }
@media (max-width: 800px) { .shell-body.with-join { grid-template-columns: minmax(0, 1fr); } .join { display: none; } }
.shell-main { min-width: 0; display: flex; flex-direction: column; align-items: stretch; gap: 16px; }
.join { position: sticky; top: 0; display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 16px; border-radius: 18px; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.15); }
.join-title { display: inline-flex; align-items: center; gap: 6px; font-weight: 700; font-size: 14px; }
.join-qr { width: 180px; height: 180px; padding: 8px; background: #fff; border-radius: 12px; }
.join-qr :deep(svg) { width: 100%; height: 100%; display: block; }
.join-note { font-size: 12px; opacity: 0.7; }
</style>
