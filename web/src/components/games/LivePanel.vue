<script setup>
import { Copy, ExternalLink, MonitorPlay, QrCode, RefreshCw, Smartphone } from 'lucide-vue-next';
import { computed, ref } from 'vue';
import { confirmAction } from '@/lib/data';
import { qrSvg } from '@/lib/qr';

// The display screen's link (and, for games played on phones, the players'
// link), with copy, open, QR and how many are connected.
const props = defineProps({ host: { type: Object, required: true }, players: Boolean });
const showQr = ref(null); // 'display' | 'play'
const copied = ref('');
const qrImage = computed(() => (showQr.value && props.host.links.value[showQr.value] ? qrSvg(props.host.links.value[showQr.value]) : ''));
const status = computed(() => props.host.status.value);

async function copy(kind) {
  const link = props.host.links.value[kind];
  if (!link) return;
  try {
    await navigator.clipboard.writeText(link);
    copied.value = kind;
    setTimeout(() => { copied.value = ''; }, 1600);
  } catch {
    window.prompt('Copy the link', link);
  }
}
function renew() {
  if (!confirmAction('Make new links?', 'Screens and phones on the current links stop updating. Open the new links on them.')) return;
  props.host.renew();
}
const label = computed(() => {
  if (status.value !== 'live') return status.value === 'error' ? 'Not connected' : 'Connecting…';
  const screens = props.host.screens.value;
  return screens ? `${screens} screen${screens === 1 ? '' : 's'} open` : 'No screen open';
});
</script>

<template>
  <section class="card panel">
    <div class="panel-head">
      <h3 class="panel-title"><MonitorPlay :size="15" />Display screen</h3>
      <span class="live-pill" :class="status"><span class="dot" />{{ label }}</span>
    </div>
    <p class="muted tiny">Open on a projector or TV. It shows the game you have open here, view only. The same link works for every game.</p>
    <input class="input link-input" :value="host.links.value.display" readonly aria-label="Display link" @focus="$event.target.select()" />
    <div class="row-btns">
      <button class="btn btn-sm btn-primary" @click="copy('display')"><Copy :size="13" />{{ copied === 'display' ? 'Copied' : 'Copy' }}</button>
      <a class="btn btn-sm" :href="host.links.value.display" target="_blank" rel="noopener"><ExternalLink :size="13" />Open</a>
      <button class="btn btn-sm" :aria-pressed="showQr === 'display'" @click="showQr = showQr === 'display' ? null : 'display'"><QrCode :size="13" />QR</button>
    </div>
    <template v-if="players">
      <div class="panel-head sep">
        <h3 class="panel-title"><Smartphone :size="15" />Players' link</h3>
        <span class="muted tiny">{{ host.players.value }} phone{{ host.players.value === 1 ? '' : 's' }} connected</span>
      </div>
      <p class="muted tiny">Players open this on their phones. The display screen also shows it as a QR code.</p>
      <input class="input link-input" :value="host.links.value.play" placeholder="Preparing…" readonly aria-label="Players' link" @focus="$event.target.select()" />
      <div class="row-btns">
        <button class="btn btn-sm btn-primary" @click="copy('play')"><Copy :size="13" />{{ copied === 'play' ? 'Copied' : 'Copy' }}</button>
        <a class="btn btn-sm" :href="host.links.value.play" target="_blank" rel="noopener"><ExternalLink :size="13" />Open</a>
        <button class="btn btn-sm" :aria-pressed="showQr === 'play'" @click="showQr = showQr === 'play' ? null : 'play'"><QrCode :size="13" />QR</button>
      </div>
    </template>
    <!-- eslint-disable-next-line vue/no-v-html -->
    <div v-if="showQr" class="qr" v-html="qrImage" />
    <button class="link-btn tiny renew" @click="renew"><RefreshCw :size="12" />New links</button>
  </section>
</template>

<style scoped>
.panel { display: flex; flex-direction: column; gap: 8px; padding: 16px; }
.panel-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.panel-head.sep { margin-top: 6px; padding-top: 10px; border-top: 1px solid var(--line); }
.panel-title { margin: 0; font-size: 13.5px; font-weight: var(--fw-heading); display: inline-flex; align-items: center; gap: 6px; }
.tiny { font-size: 11.5px; margin: 0; }
.row-btns { display: flex; flex-wrap: wrap; gap: 6px; }
.link-input { width: 100%; font-size: 12px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.live-pill { display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; font-weight: var(--fw-medium); color: var(--muted); white-space: nowrap; }
.live-pill .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--warning); }
.live-pill.live .dot { background: var(--success); box-shadow: 0 0 0 3px var(--success-soft); }
.live-pill.error .dot { background: var(--danger); }
.qr { display: flex; justify-content: center; padding: 8px; background: #fff; border-radius: var(--radius-md); }
.qr :deep(svg) { width: 200px; height: 200px; }
.renew { align-self: flex-start; }
</style>
