<script setup>
import { Check, Copy, Download, Fingerprint, Printer, QrCode } from 'lucide-vue-next';
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PublicShell from '@/components/PublicShell.vue';
import { memberQrCaption, memberQrFileName } from '@/lib/memberQr';
import { qrPng, qrSvg } from '@/lib/qr';

// Public QR generator: type a Member ID and get its QR code, the same code
// as the Directory's (it holds only the Member ID, so any scanner, including
// the OGD Attendance and Attendance Scanner pages, reads back exactly the ID).
// Made in the browser: nothing is looked up or sent, so no member details
// are shown. The ID is kept in the address (?id=...) so a link opens the code.

const route = useRoute();
const router = useRouter();
const MAX_LENGTH = 40;

const clean = (value) => String(value ?? '').trim().toUpperCase().slice(0, MAX_LENGTH);

const input = ref(clean(route.query.id));
const caption = ref(typeof route.query.name === 'string' ? route.query.name.slice(0, 80) : '');
const memberId = computed(() => clean(input.value));
const member = computed(() => ({ MemberIDNo: memberId.value, Lastname: caption.value.trim() }));
const svg = computed(() => (memberId.value ? qrSvg(memberId.value) : ''));
const copied = ref(false);

// The address follows the ID, so the page can be bookmarked or shared.
watch(memberId, (id) => {
  router.replace({ query: id ? { id } : {} });
});

async function download() {
  const blob = await qrPng(memberId.value, memberQrCaption(member.value));
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = memberQrFileName(member.value);
  link.click();
  URL.revokeObjectURL(url);
}

async function copyId() {
  try {
    await navigator.clipboard.writeText(memberId.value);
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 2000);
  } catch {
    window.prompt('Copy this Member ID:', memberId.value);
  }
}

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function print() {
  const win = window.open('', '_blank', 'width=480,height=640');
  if (!win) return;
  win.document.write(`<!DOCTYPE html><html><head><title>${escapeHtml(memberId.value)}</title><style>
    body { font-family: system-ui, sans-serif; display: grid; place-items: center; margin: 0; min-height: 100vh; text-align: center; }
    .qr { width: 6cm; height: 6cm; } .qr svg { width: 100%; height: 100%; }
    .id { font-size: 18px; font-weight: 700; margin: 8px 0 2px; } .name { font-size: 14px; margin: 0; }
  </style></head><body><div><div class="qr">${svg.value}</div><p class="id">${escapeHtml(memberId.value)}</p><p class="name">${escapeHtml(caption.value.trim())}</p></div></body></html>`);
  win.document.close();
  win.focus();
  win.print();
}
</script>

<template>
  <PublicShell subtitle="MEMBER QR CODE">
    <section class="card card-pad stack">
      <div class="stack head">
        <h1 class="page-title">Member QR Code Generator</h1>
        <p class="muted small">Type a Member ID to make its QR code. Scanning the code gives back exactly that Member ID, for marking attendance with the QR scanner.</p>
      </div>

      <form class="stack" @submit.prevent>
        <label class="field"><span class="field-label">Member ID</span><span class="icon-input"><Fingerprint :size="17" /><input v-model="input" class="input input-lg" :maxlength="MAX_LENGTH" placeholder="e.g. PM-2021-337029" autocapitalize="characters" autocomplete="off" spellcheck="false" autofocus /></span></label>
        <label class="field"><span class="field-label">Name under the code <span class="muted">(optional)</span></span><input v-model="caption" class="input" maxlength="80" placeholder="e.g. Dela Cruz, Juan" autocomplete="off" /></label>
      </form>

      <div v-if="memberId" class="stack center">
        <div class="qr" role="img" :aria-label="`QR code for Member ID ${memberId}`" v-html="svg" />
        <p class="id">{{ memberId }}</p>
        <p v-if="caption.trim()" class="name">{{ caption.trim() }}</p>
        <div class="row row-wrap actions">
          <button class="btn btn-primary" @click="download"><Download :size="15" />Download PNG</button>
          <button class="btn" @click="print"><Printer :size="15" />Print</button>
          <button class="btn" @click="copyId"><component :is="copied ? Check : Copy" :size="15" />{{ copied ? 'Copied' : 'Copy ID' }}</button>
        </div>
        <p class="muted tiny">Check the Member ID is typed correctly: the code holds exactly what is typed.</p>
      </div>
      <div v-else class="empty center">
        <QrCode :size="44" class="muted" />
        <p class="muted small">The QR code shows here as you type.</p>
      </div>
    </section>
  </PublicShell>
</template>

<style scoped>
.head { gap: 4px; }
.head p, .head h1 { margin: 0; }
.center { display: flex; flex-direction: column; align-items: center; text-align: center; }
.empty { gap: 8px; padding: 28px 0; }
.empty p { margin: 0; }
.qr { width: 240px; height: 240px; padding: 8px; background: #fff; border-radius: 12px; border: 1px solid var(--line); }
.qr :deep(svg) { width: 100%; height: 100%; display: block; }
.id { margin: 0; font-size: 20px; font-weight: 700; letter-spacing: 0.02em; }
.name { margin: 0; font-size: 14px; }
.row { display: flex; align-items: center; gap: 8px; }
.row-wrap { flex-wrap: wrap; }
.actions { justify-content: center; }
.actions .btn { min-height: 44px; }
.input-lg { font-size: 18px; min-height: 48px; letter-spacing: 0.02em; }
.icon-input { position: relative; display: flex; align-items: center; }
.icon-input svg { position: absolute; left: 11px; color: var(--muted); }
.icon-input .input { padding-left: 36px; width: 100%; }
</style>
