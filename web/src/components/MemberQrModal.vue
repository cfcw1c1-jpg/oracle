<script setup>
import { Check, Copy, Download, Printer } from 'lucide-vue-next';
import { computed, ref } from 'vue';
import AppModal from '@/components/AppModal.vue';
import { memberQrCaption, memberQrFileName, memberQrValue } from '@/lib/memberQr';
import { qrPng, qrSvg } from '@/lib/qr';

// A member's QR code. It holds only their Member ID, so scanning it gives
// back exactly that ID (the Attendance Scanner reads it to mark attendance).
const props = defineProps({ member: { type: Object, required: true } });
defineEmits(['close']);

const memberId = computed(() => memberQrValue(props.member));
const name = computed(() => `${props.member.Lastname || ''}, ${props.member.Firstname || ''}`.replace(/^, |, $/g, ''));
const svg = computed(() => (memberId.value ? qrSvg(memberId.value) : ''));
const copied = ref(false);

async function download() {
  const blob = await qrPng(memberId.value, memberQrCaption(props.member));
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = memberQrFileName(props.member);
  link.click();
  URL.revokeObjectURL(url);
}

async function copyId() {
  try {
    await navigator.clipboard.writeText(memberId.value);
    copied.value = true;
    setTimeout(() => {
      copied.value = false;
    }, 2000);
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
  </style></head><body><div><div class="qr">${svg.value}</div><p class="id">${escapeHtml(memberId.value)}</p><p class="name">${escapeHtml(name.value)}</p></div></body></html>`);
  win.document.close();
  win.focus();
  win.print();
}
</script>

<template>
  <AppModal title="Member QR Code" :subtitle="name" :width="440" @close="$emit('close')">
    <div v-if="memberId" class="stack center">
      <div class="qr" role="img" :aria-label="`QR code for Member ID ${memberId}`" v-html="svg" />
      <p class="id">{{ memberId }}</p>
      <p class="muted small">Scanning this code gives the Member ID <strong>{{ memberId }}</strong> and nothing else. Use it at the Attendance Scanner or anywhere the ID is needed.</p>
      <div class="row row-wrap actions">
        <button class="btn btn-sm" @click="download"><Download :size="14" />Download PNG</button>
        <button class="btn btn-sm" @click="print"><Printer :size="14" />Print</button>
        <button class="btn btn-sm" @click="copyId"><component :is="copied ? Check : Copy" :size="14" />{{ copied ? 'Copied' : 'Copy ID' }}</button>
      </div>
    </div>
    <p v-else class="muted">This member has no Member ID, so there is no QR code to show.</p>
  </AppModal>
</template>

<style scoped>
.center { align-items: center; text-align: center; }
.qr { width: 220px; height: 220px; padding: 8px; background: #fff; border-radius: 12px; border: 1px solid var(--line); }
.qr :deep(svg) { width: 100%; height: 100%; display: block; }
.id { margin: 0; font-size: 18px; font-weight: 700; letter-spacing: 0.02em; }
.actions { justify-content: center; }
</style>
