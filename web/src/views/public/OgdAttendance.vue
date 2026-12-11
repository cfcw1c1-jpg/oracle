<script setup>
import { CalendarDays, Camera, CameraOff, CheckCircle2, Clock, Fingerprint, Link as LinkIcon, MapPin, QrCode, RefreshCw, SwitchCamera, Users, X, XCircle } from 'lucide-vue-next';
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import LoadingBlock from '@/components/LoadingBlock.vue';
import PasswordField from '@/components/PasswordField.vue';
import PublicShell from '@/components/PublicShell.vue';
import { useQrCamera } from '@/composables/useQrCamera';
import { memberIdFromQr } from '@/lib/memberQr';
import { memberRoleLabel } from '@/lib/members';

// Attendance for an OGD event, opened with the same m and e as the OGD link:
//   https://www.cfcglobaldata.com/attendance/?m=CFC&e=668DED27X1D28X43
//   → /ogd-attendance?m=CFC&e=668DED27X1D28X43
// Works like OGD's own page: sign in with Member ID and password, or press the
// QR button and scan members' ID QR codes. Every scan goes straight to that
// OGD event (through /api/activity-attendance with ogd), nothing is kept in
// Oracle. Nothing about the event is fixed in code: the page also takes the
// whole OGD link as ?link=..., and without one shows a box to paste it;
// "Change link" switches to another OGD activity.

const route = useRoute();
const router = useRouter();
const OGD_HOST = /(^|\.)cfcglobaldata\.com$/i;

// m and e from an OGD attendance link, or null if it is not one.
function paramsFromLink(link) {
  try {
    const url = new URL(String(link ?? '').trim());
    const m = url.searchParams.get('m');
    const e = url.searchParams.get('e');
    return OGD_HOST.test(url.hostname) && m && e ? { m: m.trim(), e: e.trim() } : null;
  } catch {
    return null;
  }
}

const params = computed(() => {
  const m = typeof route.query.m === 'string' ? route.query.m.trim() : '';
  const e = typeof route.query.e === 'string' ? route.query.e.trim() : '';
  if (m && e) return { m, e };
  return typeof route.query.link === 'string' ? paramsFromLink(route.query.link) : null;
});
const ogdLink = computed(() => (params.value ? `https://www.cfcglobaldata.com/attendance/?m=${encodeURIComponent(params.value.m)}&e=${encodeURIComponent(params.value.e)}` : ''));

const event = ref(null);
const loadError = ref('');
const isLoading = ref(false);

// ---------- Paste an OGD link ----------

const pasted = ref('');
const pasteError = ref('');
function openPasted() {
  pasteError.value = '';
  const next = paramsFromLink(pasted.value);
  if (!next) {
    pasteError.value = 'Paste the whole OGD attendance link, like https://www.cfcglobaldata.com/attendance/?m=CFC&e=…';
    return;
  }
  resetEvent();
  router.push({ query: next });
}

function resetEvent() {
  stop();
  scannerOpen.value = false;
  event.value = null;
  loadError.value = '';
  scans.value = [];
  signInResult.value = null;
  password.value = '';
}

// Back to the paste box, for another OGD activity.
function changeLink() {
  pasted.value = ogdLink.value;
  resetEvent();
  router.push({ query: {} });
}

// Opening the page with another link (back/forward) loads that activity.
watch(params, (next, previous) => {
  if (next && (next.m !== previous?.m || next.e !== previous?.e)) {
    resetEvent();
    load();
  }
});

async function call(init) {
  const response = await fetch(init ? '/api/activity-attendance' : `/api/activity-attendance?ogd=1&m=${encodeURIComponent(params.value.m)}&e=${encodeURIComponent(params.value.e)}`, init && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ogd: true, ...params.value, ...init }),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error(payload?.error || (navigator.onLine ? 'Something went wrong. Try again.' : 'No internet connection.'));
  return payload;
}

async function load() {
  if (!params.value) return;
  isLoading.value = !event.value;
  try {
    event.value = (await call()).event;
    loadError.value = '';
  } catch (error) {
    if (!event.value) loadError.value = error.message;
  } finally {
    isLoading.value = false;
  }
}

// ---------- Sign in with Member ID and password ----------

const memberId = ref('');
const password = ref('');
const isSigningIn = ref(false);
const signInResult = ref(null);

async function signIn() {
  if (isSigningIn.value) return;
  isSigningIn.value = true;
  signInResult.value = null;
  const before = event.value?.attendeeCount;
  try {
    const result = await call({ memberId: memberId.value, password: password.value });
    if (result.event?.name) event.value = { ...event.value, ...result.event, notice: null };
    const count = result.event?.attendeeCount;
    const status = result.status === 'unknown' && Number.isFinite(count) && Number.isFinite(before) && count > before ? 'added' : result.status;
    signInResult.value = { status, ogd: Boolean(result.ogd?.message), message: result.ogd?.message || (status === 'added' ? 'Signed in. Your attendance was recorded.' : result.message) };
    if (status === 'added' || status === 'already') password.value = '';
  } catch (error) {
    signInResult.value = { status: 'error', message: error.message };
  } finally {
    isSigningIn.value = false;
  }
}

// ---------- QR scanner ----------

const scannerOpen = ref(false);
const video = ref(null);
// Codes sent from this device, only to spot a repeat scan (not shown).
const scans = ref([]);
// The latest scan, shown under the camera: who it is and their position.
const lastScan = ref(null);
const flash = ref(null);
const typedId = ref('');
let flashTimer = null;

const STATUS = {
  sending: { label: 'Sending…', tone: 'info' },
  added: { label: 'Recorded', tone: 'success' },
  already: { label: 'Already recorded', tone: 'info' },
  unknown: { label: 'Sent', tone: 'info' },
  error: { label: 'Not recorded', tone: 'danger' },
};

// What OGD gets as idno: the code's text, as OGD's own scanner sends it, or
// the Member ID when the code is a link carrying one.
function codeToSend(text) {
  const raw = String(text ?? '').trim();
  if (/^https?:\/\//i.test(raw)) return memberIdFromQr(raw);
  return raw.toUpperCase();
}

const { camera, start, stop, switchCamera } = useQrCamera(video, (text) => {
  if (/cfcglobaldata\.com\/attendance|\/ogd-attendance\?/i.test(text)) {
    feedback('error', 'That is an attendance link, not a member QR code.');
    return;
  }
  const code = codeToSend(text);
  if (!code) feedback('error', 'This QR code has no Member ID.');
  else record(code);
});

async function openScanner() {
  scannerOpen.value = true;
  await nextTick();
  start();
}
function closeScanner() {
  stop();
  scannerOpen.value = false;
  load();
}

let audio = null;
function beep(ok) {
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    tone.frequency.value = ok ? 880 : 220;
    gain.gain.value = 0.08;
    tone.connect(gain).connect(audio.destination);
    tone.start();
    tone.stop(audio.currentTime + (ok ? 0.12 : 0.3));
  } catch {
    // No sound available.
  }
}

function feedback(status, text) {
  const tone = STATUS[status]?.tone ?? 'danger';
  flash.value = { tone, text };
  if (status === 'sending') return;
  beep(status !== 'error');
  navigator.vibrate?.(status === 'error' ? [60, 60, 60] : 80);
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { flash.value = null; }, 3500);
}

async function record(code) {
  const earlier = scans.value.find((scan) => scan.code === code && scan.status !== 'error');
  if (earlier) {
    if (earlier.status !== 'sending') lastScan.value = { ...earlier, status: 'already', message: 'Already scanned on this device.' };
    feedback(earlier.status === 'sending' ? 'sending' : 'already', `Already scanned: ${earlier.member?.name ?? code}`);
    return;
  }
  const scan = { id: crypto.randomUUID(), code, status: 'sending', message: '', at: new Date().toISOString() };
  scans.value = [scan, ...scans.value.filter((entry) => entry.code !== code)];
  feedback('sending', `Sending ${code} to OGD…`);
  lastScan.value = scan;
  const update = (patch) => {
    scans.value = scans.value.map((entry) => (entry.id === scan.id ? { ...entry, ...patch } : entry));
    if (lastScan.value?.id === scan.id) lastScan.value = { ...lastScan.value, ...patch };
  };
  try {
    const result = await call({ code });
    update({ status: result.status, message: result.message, member: result.member ?? null, ogdMessage: result.ogd?.message ?? '', ogdTone: result.ogd?.tone === 'danger' ? 'danger' : result.ogd?.tone === 'success' ? 'success' : 'info' });
    if (Number.isFinite(result.attendeeCount) && event.value) event.value = { ...event.value, attendeeCount: result.attendeeCount };
    const who = result.member ? `${result.member.name} · ${memberRoleLabel(result.member.role)}` : code;
    feedback(result.status, result.ogd?.message ? `OGD: ${result.ogd.message}` : `${STATUS[result.status].label}: ${who}`);
  } catch (error) {
    update({ status: 'error', message: error.message });
    feedback('error', `${code}: ${error.message}`);
  }
}

function submitTyped() {
  const code = codeToSend(typedId.value);
  if (!code) return;
  record(code);
  typedId.value = '';
}

const recorded = computed(() => scans.value.filter((scan) => scan.status === 'added').length);

onMounted(load);
</script>

<template>
  <PublicShell subtitle="OGD ATTENDANCE">
    <section class="card card-pad stack">
      <form v-if="!params" class="stack" @submit.prevent="openPasted">
        <h1 class="page-title">OGD Activity Attendance</h1>
        <p class="muted small">Paste the OGD attendance link of the activity. Members can then sign in, or you can scan their ID QR codes, and each one is recorded on that OGD activity.</p>
        <label class="field"><span class="field-label">OGD attendance link</span><input v-model="pasted" class="input" placeholder="https://www.cfcglobaldata.com/attendance/?m=CFC&e=…" autocomplete="off" spellcheck="false" /></label>
        <p v-if="pasteError" class="notice error small">{{ pasteError }}</p>
        <button class="btn btn-primary btn-block" :disabled="!pasted.trim()">Open Attendance</button>
      </form>

      <LoadingBlock v-else-if="isLoading" variant="text" :rows="4" />

      <div v-else-if="!event" class="center">
        <LinkIcon :size="40" class="muted" />
        <h1 class="page-title">Attendance Not Available</h1>
        <p class="muted">{{ loadError }}</p>
        <div class="actions"><button class="btn" @click="load"><RefreshCw :size="15" />Try Again</button><button class="btn" @click="changeLink"><LinkIcon :size="15" />Change link</button></div>
      </div>

      <template v-else>
        <div class="banner">
          <p v-if="event.area" class="area" :title="event.areaPath || ''">{{ event.area }}</p>
          <p class="title">{{ event.name }}</p>
          <p v-if="event.when" class="row small center-row"><CalendarDays :size="14" />{{ event.when }}</p>
          <p v-if="event.venue" class="row small center-row"><MapPin :size="14" />{{ event.venue }}</p>
          <p v-if="event.attendeeCount !== null" class="row small center-row muted"><Users :size="14" />{{ event.attendeeCount }} attendee{{ event.attendeeCount === 1 ? '' : 's' }}</p>
        </div>

        <p v-if="event.notice" class="notice small" :class="event.notice.tone === 'success' ? 'success' : 'error'">{{ event.notice.message }}</p>

        <template v-if="!scannerOpen">
          <form v-if="event.hasForm" class="stack" @submit.prevent="signIn">
            <label class="field"><span class="sr-only">Member ID or Username</span><span class="icon-input"><Fingerprint :size="17" /><input v-model="memberId" class="input" maxlength="16" placeholder="Member ID or Username" autocapitalize="characters" autocomplete="username" spellcheck="false" required /></span></label>
            <PasswordField v-model="password" placeholder="Password" autocomplete="current-password" :maxlength="50" />
            <div class="actions">
              <button class="btn btn-primary grow" :disabled="isSigningIn || !memberId.trim() || !password">{{ isSigningIn ? 'Signing in…' : 'Sign in for attendance' }}</button>
              <button type="button" class="btn btn-qr" title="Sign in using a CFC QR code" aria-label="Scan member QR codes" @click="openScanner"><QrCode :size="22" /></button>
            </div>
            <p v-if="signInResult" class="notice small" :class="signInResult.status === 'error' ? 'error' : 'success'"><span v-if="signInResult.ogd" class="ogd-tag">OGD</span>{{ signInResult.message }}</p>
          </form>
          <button v-else type="button" class="btn btn-qr btn-block" @click="openScanner"><QrCode :size="20" />Scan Member QR Codes</button>
          <div class="links small">
            <a href="https://www.couplesforchristglobal.org/forgotpw.aspx" target="_blank" rel="noopener">Forgot your password?</a>
            <a href="https://www.couplesforchristglobal.org/login.aspx" target="_blank" rel="noopener">No account yet?</a>
          </div>
        </template>

        <div v-else class="stack">
          <div class="row between">
            <h2 class="card-title">Scan Member QR Codes</h2>
            <button class="btn" @click="closeScanner"><X :size="16" />Close</button>
          </div>
          <div class="viewer" :class="{ live: camera.state === 'on' }">
            <video ref="video" muted playsinline autoplay aria-label="Camera view for scanning member QR codes" />
            <div v-if="camera.state === 'on'" class="frame" aria-hidden="true" />
            <div v-if="camera.state !== 'on'" class="viewer-idle">
              <CameraOff v-if="camera.state === 'error'" :size="36" />
              <Camera v-else :size="36" />
              <p class="small">{{ camera.state === 'starting' ? 'Starting the camera…' : camera.state === 'error' ? camera.error : 'Press Start Camera, then point it at a member\'s ID QR code.' }}</p>
            </div>
            <div v-if="flash" class="flash" :class="flash.tone" role="status" aria-live="assertive">{{ flash.text }}</div>
          </div>
          <div class="actions">
            <button v-if="camera.state !== 'on'" class="btn btn-primary grow" :disabled="camera.state === 'starting'" @click="start"><Camera :size="16" />{{ camera.state === 'error' ? 'Try Again' : 'Start Camera' }}</button>
            <button v-else class="btn grow" @click="stop"><CameraOff :size="16" />Stop Camera</button>
            <button v-if="camera.state === 'on' && camera.canSwitch" class="btn" title="Use the other camera" @click="switchCamera"><SwitchCamera :size="16" />Switch</button>
          </div>
          <form class="actions" @submit.prevent="submitTyped">
            <span class="icon-input grow"><Fingerprint :size="17" /><input v-model="typedId" class="input" placeholder="Or type a Member ID" autocapitalize="characters" autocomplete="off" spellcheck="false" enterkeyhint="send" /></span>
            <button class="btn" :disabled="!typedId.trim()">Add</button>
          </form>
          <p class="muted tiny">Each code is sent straight to the OGD activity, the same as OGD's own QR scanner.<template v-if="recorded"> {{ recorded }} recorded from this device.</template></p>

          <div v-if="lastScan" class="who" :class="STATUS[lastScan.status].tone" aria-live="polite">
            <template v-if="lastScan.member">
              <span class="who-role">{{ memberRoleLabel(lastScan.member.role) }}</span>
              <span class="who-name">{{ lastScan.member.name }}</span>
              <span class="muted tiny">{{ lastScan.member.memberId }}<template v-if="lastScan.member.area"> · {{ lastScan.member.area }}</template></span>
            </template>
            <template v-else>
              <span class="who-name">{{ lastScan.code }}</span>
              <span v-if="lastScan.status === 'added' || lastScan.status === 'already'" class="muted tiny">Recognised by OGD; not in Oracle's members list, so no position to show.</span>
            </template>
            <span class="row small who-status">
              <CheckCircle2 v-if="lastScan.status === 'added' || lastScan.status === 'already'" :size="16" class="text-success" />
              <Clock v-else-if="lastScan.status === 'sending' || lastScan.status === 'unknown'" :size="16" class="muted" />
              <XCircle v-else :size="16" class="text-danger" />
              {{ STATUS[lastScan.status].label }}
            </span>
            <p v-if="lastScan.ogdMessage" class="ogd-says" :class="lastScan.ogdTone"><span class="ogd-tag">OGD</span>{{ lastScan.ogdMessage }}</p>
            <p v-else-if="lastScan.message && lastScan.status !== 'sending'" class="muted tiny">{{ lastScan.message }}</p>
            <button v-if="lastScan.status === 'error'" class="link-btn" @click="scans = scans.filter((entry) => entry.id !== lastScan.id); record(lastScan.code)">Retry</button>
          </div>
        </div>

        <p class="muted tiny center-text">OGD activity: <a :href="ogdLink" target="_blank" rel="noopener">{{ ogdLink }}</a> · <button type="button" class="link-btn" @click="changeLink">Change link</button></p>
      </template>
    </section>
  </PublicShell>
</template>

<style scoped>
.center { display: flex; flex-direction: column; align-items: center; gap: 10px; text-align: center; padding: 20px 0; }
.banner { display: flex; flex-direction: column; gap: 4px; padding: 14px; text-align: center; background: var(--accent-soft); border-radius: var(--radius-sm); }
.banner p { margin: 0; }
.area { font-weight: 700; letter-spacing: 6px; font-size: 13px; }
.title { font-size: 19px; font-weight: 700; }
.row { display: flex; align-items: center; gap: 6px; }
.center-row { justify-content: center; }
.between { justify-content: space-between; }
.grow { flex: 1; min-width: 0; }
.actions { display: flex; gap: 8px; }
.actions .btn { min-height: 44px; }
.btn-qr { background: #17a2b8; border-color: #17a2b8; color: #fff; min-width: 64px; }
.btn-qr:hover { background: #138496; border-color: #117a8b; }
.notice { margin: 0; padding: 8px 12px; border-radius: var(--radius-sm); }
.notice.success { background: color-mix(in srgb, #16a34a 14%, transparent); color: #166534; }
.links { display: flex; flex-direction: column; align-items: center; gap: 6px; }
.center-text { text-align: center; word-break: break-all; margin: 0; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
.icon-input { position: relative; display: flex; align-items: center; }
.icon-input svg { position: absolute; left: 11px; color: var(--muted); }
.icon-input .input { padding-left: 36px; width: 100%; }

.viewer { position: relative; aspect-ratio: 1 / 1; max-height: 62vh; width: 100%; margin: 0 auto; border-radius: 14px; overflow: hidden; background: #0b0f17; color: #cbd5e1; }
.viewer video { width: 100%; height: 100%; object-fit: cover; display: block; }
.viewer:not(.live) video { visibility: hidden; }
.frame { position: absolute; inset: 18%; border: 3px solid rgba(255, 255, 255, 0.9); border-radius: 16px; box-shadow: 0 0 0 999px rgba(0, 0, 0, 0.35); pointer-events: none; }
.viewer-idle { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 24px; text-align: center; }
.viewer-idle p { margin: 0; max-width: 320px; }
.flash { position: absolute; left: 12px; right: 12px; bottom: 12px; padding: 10px 14px; border-radius: 10px; font-weight: 600; font-size: 14px; text-align: center; color: #fff; }
.flash.success { background: #15803d; }
.flash.info { background: #1d4ed8; }
.flash.danger { background: #b91c1c; }

.who { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 16px; text-align: center; border: 1px solid var(--line); border-left-width: 4px; border-radius: 12px; }
.who.success { border-left-color: #15803d; }
.who.info { border-left-color: #1d4ed8; }
.who.danger { border-left-color: #b91c1c; }
.who-role { font-size: 12px; font-weight: 700; letter-spacing: 1.5px; text-transform: uppercase; color: var(--accent, #2563eb); }
.who-name { font-size: 20px; font-weight: 700; }
.who-status { justify-content: center; margin-top: 4px; }
.ogd-says { margin: 6px 0 0; padding: 8px 12px; border-radius: 8px; font-size: 13px; font-weight: 600; }
.ogd-says.success { background: color-mix(in srgb, #16a34a 14%, transparent); color: #166534; }
.ogd-says.danger { background: var(--danger-soft); color: var(--danger); }
.ogd-says.info { background: var(--accent-soft); }
.ogd-tag { display: inline-block; margin-right: 6px; padding: 1px 6px; border-radius: 4px; font-size: 10px; font-weight: 700; letter-spacing: 1px; background: currentColor; }
.ogd-tag { color: inherit; background: color-mix(in srgb, currentColor 16%, transparent); }
</style>
