<script setup>
// After any report is exported (CSV, Excel, text, image), a bar offers to email
// that file. It is sent from the person's own Gmail saved on OGD Accounts.
import { Mail, Send, X } from 'lucide-vue-next';
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import AppModal from '@/components/AppModal.vue';
import { reportEmailState } from '@/lib/data';
import { fetchEmailSenders, sendReportEmail } from '@/lib/ogdApi';
import { canView } from '@/stores/session';

const OFFER_MS = 20000;
const RECENT_KEY = 'oracle-report-recipients';

const offer = ref(null);
const composing = ref(null);
const senders = ref({ status: 'idle', list: [], maxBytes: 3 * 1024 * 1024, error: '' });
const form = reactive({ from: '', to: '', cc: '', subject: '', message: '', error: '', sending: false });
const sent = ref('');
let hideTimer;

const recent = ref(readRecent());
function readRecent() {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]').slice(0, 8);
  } catch {
    return [];
  }
}

watch(() => reportEmailState.offer, (next) => {
  if (!next) return;
  offer.value = next;
  sent.value = '';
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => { offer.value = null; }, OFFER_MS);
});
onBeforeUnmount(() => clearTimeout(hideTimer));

const sizeText = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const tooBig = computed(() => composing.value && composing.value.blob.size > senders.value.maxBytes);
const titleFromName = (name) => name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());

watch(() => reportEmailState.compose, (next) => {
  if (next) openCompose(next);
});

async function openCompose(file = offer.value) {
  clearTimeout(hideTimer);
  composing.value = file;
  offer.value = null;
  Object.assign(form, { to: '', cc: '', subject: file.subject || titleFromName(file.filename), message: file.message || '', error: '', sending: false });
  senders.value = { ...senders.value, status: 'loading', error: '' };
  try {
    const result = await fetchEmailSenders();
    senders.value = { status: 'ready', list: result.senders, maxBytes: result.maxBytes || senders.value.maxBytes, error: '' };
    form.from = result.senders[0] ?? '';
  } catch (error) {
    senders.value = { ...senders.value, status: 'error', error: error.message };
  }
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('The file could not be read.'));
    reader.readAsDataURL(blob);
  });
}

function addRecipient(address) {
  const list = form.to.split(/[,;\s]+/).filter(Boolean);
  if (!list.includes(address)) form.to = [...list, address].join(', ');
}

async function send() {
  if (!form.to.trim()) {
    form.error = 'Enter at least one email address to send to.';
    return;
  }
  form.error = '';
  form.sending = true;
  try {
    const file = composing.value;
    const result = await sendReportEmail({
      from: form.from, to: form.to, cc: form.cc, subject: form.subject, message: form.message,
      attachment: { filename: file.filename, contentType: file.blob.type || 'application/octet-stream', base64: await blobToBase64(file.blob) },
    });
    const addresses = form.to.split(/[,;\s]+/).filter(Boolean).map((entry) => entry.toLowerCase());
    recent.value = [...new Set([...addresses, ...recent.value])].slice(0, 8);
    localStorage.setItem(RECENT_KEY, JSON.stringify(recent.value));
    sent.value = `Emailed ${file.filename} from ${result.from}.`;
    composing.value = null;
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { sent.value = ''; }, 6000);
  } catch (error) {
    form.error = error.message;
  } finally {
    form.sending = false;
  }
}
</script>

<template>
  <div v-if="offer || sent" class="mail-bar" role="status">
    <template v-if="offer">
      <Mail :size="16" class="mail-bar-icon" />
      <span class="mail-bar-text"><strong>{{ offer.filename }}</strong> downloaded.</span>
      <button class="btn btn-sm btn-primary" @click="openCompose()"><Send :size="13" />Email it</button>
      <button class="mail-bar-close" aria-label="Dismiss" @click="offer = null"><X :size="15" /></button>
    </template>
    <template v-else>
      <Mail :size="16" class="mail-bar-icon" />
      <span class="mail-bar-text">{{ sent }}</span>
      <button class="mail-bar-close" aria-label="Dismiss" @click="sent = ''"><X :size="15" /></button>
    </template>
  </div>

  <AppModal v-if="composing" :title="composing.subject && composing.filename.endsWith('.png') ? 'Email QR Code' : 'Email Report'" :subtitle="`${composing.filename} · ${sizeText(composing.blob.size)}`" :width="520" :locked="form.sending" @close="composing = null">
    <div v-if="senders.status === 'loading'" class="muted small">Checking your Gmail…</div>
    <div v-else-if="senders.status === 'error'" class="stack">
      <p class="small text-danger">{{ senders.error }}</p>
    </div>
    <div v-else-if="!senders.list.length" class="stack">
      <p class="small">Reports are sent from your own Gmail: the one you save on <b>OGD Accounts</b> with its App Password (also used for the Members Portal OTP). You have not saved one yet.</p>
      <p v-if="!canView('ogdAccounts')" class="muted small">Your role cannot open OGD Accounts. Ask an admin for access, or download the file and send it yourself.</p>
      <div class="row actions">
        <button class="btn" @click="composing = null">Close</button>
        <RouterLink v-if="canView('ogdAccounts')" class="btn btn-primary" to="/ogdAccounts" @click="composing = null">Open OGD Accounts</RouterLink>
      </div>
    </div>
    <form v-else class="stack" @submit.prevent="send">
      <label v-if="senders.list.length > 1" class="field"><span class="field-label">From</span>
        <select v-model="form.from" class="select"><option v-for="address in senders.list" :key="address">{{ address }}</option></select>
      </label>
      <p v-else class="muted small">From: <b>{{ form.from }}</b></p>
      <label class="field"><span class="field-label">To</span><input v-model="form.to" class="input" type="text" inputmode="email" placeholder="name@example.com, another@example.com" autocapitalize="none" spellcheck="false" /></label>
      <div v-if="recent.length" class="row row-wrap recent">
        <span class="muted tiny">Recent:</span>
        <button v-for="address in recent" :key="address" type="button" class="chip-btn" @click="addRecipient(address)">{{ address }}</button>
      </div>
      <label class="field"><span class="field-label">Cc (optional)</span><input v-model="form.cc" class="input" type="text" inputmode="email" autocapitalize="none" spellcheck="false" /></label>
      <label class="field"><span class="field-label">Subject</span><input v-model="form.subject" class="input" maxlength="200" /></label>
      <label class="field"><span class="field-label">Message (optional)</span><textarea v-model="form.message" class="input" rows="4" maxlength="5000" placeholder="Hi, attached is the report." /></label>
      <p class="muted small">The file is attached as it was downloaded.</p>
      <p v-if="tooBig" class="small text-danger">This file is over {{ sizeText(senders.maxBytes) }}, too large to email from here. Share the downloaded file another way.</p>
      <p v-if="form.error" class="small text-danger">{{ form.error }}</p>
      <div class="row actions">
        <button type="button" class="btn" :disabled="form.sending" @click="composing = null">Cancel</button>
        <button class="btn btn-primary" :disabled="form.sending || tooBig"><Send :size="14" />{{ form.sending ? 'Sending…' : 'Send' }}</button>
      </div>
    </form>
  </AppModal>
</template>

<style scoped>
.mail-bar {
  position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 90; display: flex; align-items: center; gap: 10px;
  width: min(560px, calc(100vw - 24px)); padding: 10px 10px 10px 14px; border-radius: 14px; background: var(--primary); color: #fff;
  box-shadow: 0 20px 40px -12px rgba(0, 32, 96, 0.55); animation: bar-in 0.3s ease both;
}
.mail-bar-icon { flex: none; opacity: 0.85; }
.mail-bar-text { flex: 1; min-width: 0; font-size: 13px; overflow-wrap: anywhere; }
.mail-bar .btn { flex: none; background: #fff; color: var(--primary); border-color: #fff; }
.mail-bar-close { flex: none; border: 0; background: none; color: rgba(255, 255, 255, 0.75); padding: 4px; }
.actions { justify-content: flex-end; gap: 10px; }
.recent { gap: 6px; margin-top: -4px; }
.chip-btn { border: 1px solid var(--line); background: var(--surface-soft); border-radius: 999px; padding: 3px 10px; font-size: 12px; color: var(--ink-2); max-width: 100%; overflow-wrap: anywhere; }
@keyframes bar-in { from { opacity: 0; transform: translate(-50%, 10px); } to { opacity: 1; transform: translate(-50%, 0); } }
/* Phones: above the bottom tabs. */
@media (max-width: 767.98px) { .mail-bar { bottom: calc(92px + env(safe-area-inset-bottom)); } }
@media (prefers-reduced-motion: reduce) { .mail-bar { animation: none; } }
</style>
