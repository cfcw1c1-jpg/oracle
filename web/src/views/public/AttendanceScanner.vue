<script setup>
import { AlertTriangle, CalendarDays, Camera, CameraOff, CheckCircle2, Clock, Fingerprint, Keyboard, Link as LinkIcon, MapPin, QrCode, RefreshCw, SwitchCamera, XCircle } from 'lucide-vue-next';
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import LoadingBlock from '@/components/LoadingBlock.vue';
import PrivacyConsentGate from '@/components/PrivacyConsentGate.vue';
import PublicShell from '@/components/PublicShell.vue';
import { memberIdFromQr } from '@/lib/memberQr';

// The attendance scanner for one activity, opened from the activity's
// scanner QR code (Activities page). The person taking attendance points the
// camera at members' ID QR codes; each Member ID read is sent to
// /api/activity-attendance and added to the activity. Works on phones and
// computers. IDs scanned without internet wait on this device and are sent
// when the connection returns.

const route = useRoute();
const token = typeof route.query.token === 'string' ? route.query.token : '';
const key = typeof route.query.key === 'string' ? route.query.key : '';
const QUEUE_KEY = `oracle-scanner-queue:${token}`;
// The activity as last loaded, so the scanner also opens without internet
// once it has been opened on this device with internet.
const ACTIVITY_KEY = `oracle-scanner-activity:${token}`;
// Every Member ID (IDs only, no names), so a QR that is not a member is
// flagged even without internet. Refreshed when older than MEMBER_IDS_MAX_AGE_MS.
const MEMBER_IDS_KEY = 'oracle-scanner-member-ids';
const MEMBER_IDS_MAX_AGE_MS = 6 * 60 * 60 * 1000;
// The same code held in front of the camera is read once, not every frame.
const SAME_CODE_PAUSE_MS = 4000;
const SCAN_EVERY_MS = 180;
const RETRY_EVERY_MS = 15000;

const activity = ref(null);
// { kind: 'event' | 'unlimited', endsAt }: a QR made "until the event ends" stops then.
const access = ref(null);
const expired = ref(false);
const loadError = ref('');
const isLoading = ref(true);
// True while the activity shown is the copy saved on this device (opened offline).
const fromDevice = ref(false);
// A QR limited to the event: past its end, this device takes no more scans.
const now = ref(Date.now());
const hasEnded = computed(() => access.value?.kind === 'event' && access.value.endsAt && now.value > Date.parse(access.value.endsAt));

// Scans made on this device, newest first:
// { id, memberId, name, status: 'sending' | 'waiting' | 'added' | 'already' | 'not_found' | 'unknown' | 'error', detail, at }
// 'unknown': scanned without internet and not in the Member IDs saved on this
// device; not sent unless the person presses Send anyway.
const scans = ref([]);
const flash = ref(null);
const manualId = ref('');
const manualInput = ref(null);
// Two ways to record a member: scan their ID QR code, or type their Member ID.
const mode = ref('scan');

async function setMode(next) {
  if (mode.value === next) return;
  if (next === 'manual') stopCamera();
  mode.value = next;
  flash.value = null;
  if (next === 'manual') {
    await nextTick();
    manualInput.value?.focus();
  }
}
const camera = reactive({ state: 'off', error: '', facing: 'environment', canSwitch: false });
const online = ref(navigator.onLine);

const video = ref(null);
let stream = null;
let scanTimer = null;
let retryTimer = null;
let detector = null;
let jsQR = null;
let canvas = null;
let lastCode = { text: '', at: 0 };
let isSending = false;
let flashTimer = null;
// Set of Member IDs from MEMBER_IDS_KEY, or null when this device has none yet.
let knownIds = null;

const waitingCount = computed(() => scans.value.filter((scan) => scan.status === 'waiting' || scan.status === 'sending').length);
const sessionAdded = computed(() => scans.value.filter((scan) => scan.status === 'added').length);

function formatWhen(iso) {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
}
function formatTime(iso) {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(new Date(iso));
}

const STATUS = {
  sending: { label: 'Sending…', tone: 'info' },
  waiting: { label: 'Waiting for internet', tone: 'warning' },
  added: { label: 'Added', tone: 'success' },
  already: { label: 'Already recorded', tone: 'info' },
  not_found: { label: 'Not in members list', tone: 'danger' },
  unknown: { label: 'Not in members list', tone: 'danger' },
  error: { label: 'Not saved', tone: 'danger' },
};

// ---------- Waiting scans, kept on this device ----------

function saveQueue() {
  const waiting = scans.value.filter((scan) => scan.status === 'waiting' || scan.status === 'sending').map(({ id, memberId, at }) => ({ id, memberId, at }));
  try {
    if (waiting.length) localStorage.setItem(QUEUE_KEY, JSON.stringify(waiting));
    else localStorage.removeItem(QUEUE_KEY);
  } catch {
    // Storage full or blocked: the scans still show on this page.
  }
}

function restoreQueue() {
  try {
    const saved = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
    if (Array.isArray(saved)) scans.value = saved.map((scan) => ({ ...scan, name: null, status: 'waiting', detail: null }));
  } catch {
    // Nothing usable saved.
  }
}

function saveActivity() {
  try {
    localStorage.setItem(ACTIVITY_KEY, JSON.stringify({ key, activity: activity.value, access: access.value, savedAt: new Date().toISOString() }));
  } catch {
    // Storage full or blocked.
  }
}
function savedActivity() {
  try {
    const saved = JSON.parse(localStorage.getItem(ACTIVITY_KEY) || 'null');
    return saved?.key === key && saved.activity ? saved : null;
  } catch {
    return null;
  }
}

// ---------- Member IDs, kept on this device ----------

function useMemberIds(text) {
  knownIds = new Set(String(text).split('\n').filter(Boolean));
}

// Loads the saved Member IDs, and fetches them again when there are none or
// they are old. Without them, scans are only checked once sent.
async function loadMemberIds() {
  let savedAt = 0;
  try {
    const saved = JSON.parse(localStorage.getItem(MEMBER_IDS_KEY) || 'null');
    if (saved?.ids) {
      useMemberIds(saved.ids);
      savedAt = Date.parse(saved.savedAt) || 0;
    }
  } catch {
    // Nothing usable saved.
  }
  if (!navigator.onLine || Date.now() - savedAt < MEMBER_IDS_MAX_AGE_MS) return;
  try {
    const response = await fetch(`/api/activity-attendance?token=${encodeURIComponent(token)}&key=${encodeURIComponent(key)}&memberIds=1`);
    const payload = await response.json().catch(() => null);
    if (!response.ok || typeof payload?.memberIds !== 'string' || !payload.memberIds) return;
    useMemberIds(payload.memberIds);
    try {
      localStorage.setItem(MEMBER_IDS_KEY, JSON.stringify({ ids: payload.memberIds, savedAt: new Date().toISOString() }));
    } catch {
      // Storage full or blocked: the IDs still work while this page is open.
    }
  } catch {
    // No connection: keep what was saved.
  }
}

// ---------- Sending ----------

function updateScans(results) {
  const byId = new Map(results.map((result) => [result.memberId.toUpperCase(), result]));
  scans.value = scans.value.map((scan) => {
    if (scan.status !== 'sending') return scan;
    const result = byId.get(scan.memberId);
    return result ? { ...scan, status: result.status, name: result.name ?? null, memberId: result.memberId } : scan;
  });
}

const isConnectionProblem = (error) => error instanceof TypeError || !navigator.onLine;

// Sends every waiting scan in one request, one request at a time.
async function sendWaiting() {
  if (isSending || !activity.value) return;
  const batch = scans.value.filter((scan) => scan.status === 'waiting').slice(0, 50);
  if (!batch.length) return;
  isSending = true;
  const ids = new Set(batch.map((scan) => scan.id));
  scans.value = scans.value.map((scan) => (ids.has(scan.id) ? { ...scan, status: 'sending' } : scan));
  try {
    const response = await fetch('/api/activity-attendance', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      // Each scan's own time, so scans taken offline count from when they were taken.
      body: JSON.stringify({ token, key, memberIds: batch.map((scan) => scan.memberId), scannedAt: Object.fromEntries(batch.map((scan) => [scan.memberId, scan.at])) }),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload) {
      const error = new Error(payload?.error || 'Something went wrong.');
      error.status = response.status;
      throw error;
    }
    updateScans(payload.results);
    activity.value = payload.activity;
    if (payload.access) access.value = payload.access;
    fromDevice.value = false;
    saveActivity();
    // Feedback for the newest scan in the batch.
    const newest = payload.results.find((result) => result.memberId.toUpperCase() === batch[0].memberId) ?? payload.results[0];
    feedback(newest?.status, newest?.name ?? batch[0].memberId);
  } catch (error) {
    if (error.status === 410) {
      expired.value = true;
      stopCamera();
    }
    const retryLater = isConnectionProblem(error) || error.status >= 500 || error.status === 409;
    scans.value = scans.value.map((scan) => (ids.has(scan.id)
      ? { ...scan, status: retryLater ? 'waiting' : 'error', detail: retryLater ? null : error.message }
      : scan));
    feedback(retryLater ? 'waiting' : 'error', batch[0].memberId);
  } finally {
    isSending = false;
    saveQueue();
  }
  if (scans.value.some((scan) => scan.status === 'waiting') && navigator.onLine) setTimeout(sendWaiting, 300);
}

function record(memberId) {
  const id = memberId.trim().toUpperCase();
  if (!id) return;
  now.value = Date.now();
  if (hasEnded.value) {
    expired.value = true;
    stopCamera();
    feedback('error', `${id} (the event has ended)`);
    return;
  }
  // Already scanned and saved on this device: just say so.
  const earlier = scans.value.find((scan) => scan.memberId === id && ['added', 'already', 'waiting', 'sending', 'unknown'].includes(scan.status));
  if (earlier) {
    const status = { added: 'already', already: 'already', unknown: 'unknown' }[earlier.status] ?? 'waiting';
    feedback(status, earlier.name ?? id);
    return;
  }
  // Without internet, an ID not among the saved Member IDs is flagged now
  // instead of waiting to be sent. (With internet the server checks it.)
  if (!navigator.onLine && knownIds && !knownIds.has(id)) {
    scans.value = [{ id: crypto.randomUUID(), memberId: id, name: null, status: 'unknown', detail: 'checked on this device', at: new Date().toISOString() }, ...scans.value];
    feedback('unknown', id);
    return;
  }
  scans.value = [{ id: crypto.randomUUID(), memberId: id, name: null, status: 'waiting', detail: null, at: new Date().toISOString() }, ...scans.value];
  saveQueue();
  if (navigator.onLine) {
    feedback('sending', id);
    sendWaiting();
  } else {
    feedback('waiting', id);
  }
}

function submitManual() {
  const id = memberIdFromQr(manualId.value) ?? manualId.value.trim();
  if (!id) return;
  record(id);
  manualId.value = '';
  manualInput.value?.focus();
}

function retryScan(scan) {
  scans.value = scans.value.map((entry) => (entry.id === scan.id ? { ...entry, status: 'waiting', detail: null } : entry));
  saveQueue();
  sendWaiting();
}

function removeScan(scan) {
  scans.value = scans.value.filter((entry) => entry.id !== scan.id);
  saveQueue();
}

// ---------- Feedback: a coloured banner, a beep and a buzz ----------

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

function feedback(status, who) {
  const messages = {
    sending: { tone: 'info', text: `Checking ${who}…` },
    added: { tone: 'success', text: `Added: ${who}` },
    already: { tone: 'info', text: `Already recorded: ${who}` },
    waiting: { tone: 'warning', text: `Saved on this device: ${who}. It is sent when the internet returns.` },
    not_found: { tone: 'danger', text: `${who} is not in the members list.` },
    unknown: { tone: 'danger', text: `${who} is not in the members list saved on this device. Not saved; press Send anyway if they are a new member.` },
    error: { tone: 'danger', text: `Could not save ${who}.` },
  };
  flash.value = messages[status] ?? null;
  if (status === 'sending') return;
  beep(status === 'added' || status === 'already' || status === 'waiting');
  navigator.vibrate?.(status === 'added' ? 80 : ['not_found', 'unknown', 'error'].includes(status) ? [60, 60, 60] : 40);
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { flash.value = null; }, 3500);
}

// ---------- Camera ----------

async function loadDecoder() {
  if ('BarcodeDetector' in window) {
    try {
      const formats = await window.BarcodeDetector.getSupportedFormats();
      if (formats.includes('qr_code')) {
        detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        return;
      }
    } catch {
      // Fall back to jsQR.
    }
  }
  jsQR ??= (await import('jsqr')).default;
  canvas ??= document.createElement('canvas');
}

async function readFrame() {
  const element = video.value;
  if (!element || element.readyState < 2 || !element.videoWidth) return null;
  if (detector) {
    const codes = await detector.detect(element).catch(() => []);
    return codes[0]?.rawValue ?? null;
  }
  // jsQR reads a scaled-down copy of the frame, which is plenty for a QR code.
  const scale = Math.min(1, 640 / Math.max(element.videoWidth, element.videoHeight));
  canvas.width = Math.round(element.videoWidth * scale);
  canvas.height = Math.round(element.videoHeight * scale);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(element, 0, 0, canvas.width, canvas.height);
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  return jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' })?.data ?? null;
}

async function scanLoop() {
  if (camera.state !== 'on') return;
  try {
    const text = await readFrame();
    if (text) onCode(text);
  } finally {
    if (camera.state === 'on') scanTimer = setTimeout(scanLoop, SCAN_EVERY_MS);
  }
}

function onCode(text) {
  const now = Date.now();
  if (text === lastCode.text && now - lastCode.at < SAME_CODE_PAUSE_MS) return;
  lastCode = { text, at: now };
  if (/\/attendance-scanner\?/i.test(text) || /\/activity-attendance\?/i.test(text)) {
    feedback('error', 'That is an activity QR code');
    return;
  }
  const memberId = memberIdFromQr(text);
  if (!memberId) {
    feedback('not_found', 'This QR code');
    return;
  }
  record(memberId);
}

async function startCamera() {
  camera.error = '';
  if (!navigator.mediaDevices?.getUserMedia) {
    camera.state = 'error';
    camera.error = 'This browser cannot use the camera. Open this page in Chrome or Safari, or type the Member IDs below.';
    return;
  }
  camera.state = 'starting';
  try {
    await loadDecoder();
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: camera.facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    video.value.srcObject = stream;
    await video.value.play();
    const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    camera.canSwitch = devices.filter((device) => device.kind === 'videoinput').length > 1;
    camera.state = 'on';
    scanLoop();
  } catch (error) {
    stopCamera();
    camera.state = 'error';
    camera.error = error?.name === 'NotAllowedError'
      ? 'Camera access was blocked. Allow the camera for this site in your browser settings, then press Start Scanning again.'
      : error?.name === 'NotFoundError'
        ? 'No camera was found on this device. Type the Member IDs below instead.'
        : 'The camera could not start. Close other apps using it and try again, or type the Member IDs below.';
  }
}

function stopCamera() {
  clearTimeout(scanTimer);
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  if (video.value) video.value.srcObject = null;
  if (camera.state === 'on' || camera.state === 'starting') camera.state = 'off';
}

async function switchCamera() {
  camera.facing = camera.facing === 'environment' ? 'user' : 'environment';
  stopCamera();
  await startCamera();
}

// ---------- Page ----------

function goOnline() {
  online.value = true;
  if (fromDevice.value) loadActivity();
  else sendWaiting();
}
function goOffline() {
  online.value = false;
}
// The camera is let go while the page is hidden (phone locked, other tab).
function onVisibility() {
  if (document.hidden && camera.state === 'on') {
    stopCamera();
    camera.state = 'paused';
  } else if (!document.hidden && camera.state === 'paused') {
    startCamera();
  }
}

onMounted(async () => {
  window.addEventListener('online', goOnline);
  window.addEventListener('offline', goOffline);
  document.addEventListener('visibilitychange', onVisibility);
  retryTimer = setInterval(() => {
    now.value = Date.now();
    if (!navigator.onLine) return;
    if (fromDevice.value) loadActivity();
    else sendWaiting();
  }, RETRY_EVERY_MS);
  restoreQueue();
  // Saved IDs are ready before any scan, even when the page opens offline.
  if (!navigator.onLine) loadMemberIds();
  if (!token || !key) {
    loadError.value = 'This scanner link is incomplete. Scan the activity\'s attendance QR code again.';
    isLoading.value = false;
    return;
  }
  await loadActivity();
  isLoading.value = false;
});

// Loads the activity. Without internet, the copy saved on this device is
// used, and the real one is loaded when the connection returns.
async function loadActivity() {
  try {
    const response = await fetch(`/api/activity-attendance?token=${encodeURIComponent(token)}&key=${encodeURIComponent(key)}`);
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.activity) {
      const error = new Error(payload?.error || 'This scanner link is not valid.');
      error.status = response.status;
      throw error;
    }
    activity.value = payload.activity;
    access.value = payload.access ?? null;
    fromDevice.value = false;
    loadError.value = '';
    saveActivity();
    sendWaiting();
    loadMemberIds();
  } catch (error) {
    if (error.status === 410) {
      // Expired QR: scans already waiting may still be accepted (taken before the end).
      const saved = savedActivity();
      if (saved && scans.value.some((scan) => scan.status === 'waiting')) {
        activity.value = saved.activity;
        access.value = saved.access;
        expired.value = true;
        fromDevice.value = false;
        sendWaiting();
        return;
      }
    }
    const offline = error instanceof TypeError || !navigator.onLine || error.status >= 500;
    const saved = offline ? savedActivity() : null;
    if (saved) {
      activity.value = saved.activity;
      access.value = saved.access;
      fromDevice.value = true;
      expired.value = hasEnded.value;
      return;
    }
    if (activity.value) return;
    loadError.value = offline
      ? 'No internet connection, and this scanner has not been opened on this device before. Open it once with internet; after that it also works offline.'
      : error.message;
  }
}

onBeforeUnmount(() => {
  stopCamera();
  clearInterval(retryTimer);
  clearTimeout(flashTimer);
  window.removeEventListener('online', goOnline);
  window.removeEventListener('offline', goOffline);
  document.removeEventListener('visibilitychange', onVisibility);
  audio?.close?.().catch(() => null);
});
</script>

<template>
  <PrivacyConsentGate purpose="take attendance for this activity">
    <PublicShell subtitle="ATTENDANCE SCANNER">
      <section class="card card-pad stack">
        <LoadingBlock v-if="isLoading" variant="text" :rows="3" />
        <div v-else-if="!activity" class="center">
          <LinkIcon :size="40" class="muted" />
          <h1 class="page-title">Scanner Not Available</h1>
          <p class="muted">{{ loadError }}</p>
        </div>
        <template v-else>
          <div class="banner stack">
            <p class="strong title">{{ activity.name }}</p>
            <p v-if="activity.activityType" class="muted small">{{ activity.activityType }}<template v-if="activity.areaName || activity.chapter"> · {{ activity.areaName || activity.chapter }}</template></p>
            <p class="row small"><CalendarDays :size="14" />{{ formatWhen(activity.startsAt) }}<template v-if="activity.endsAt"> – {{ formatWhen(activity.endsAt) }}</template></p>
            <p v-if="activity.venue" class="row small"><MapPin :size="14" />{{ activity.venue }}</p>
            <p v-if="access?.kind === 'event' && access.endsAt" class="row small validity"><Clock :size="14" />This QR code works until {{ formatWhen(access.endsAt) }}, when the event ends.</p>
            <p class="row small strong">{{ activity.attendeeCount }} attendee{{ activity.attendeeCount === 1 ? '' : 's' }} recorded<template v-if="sessionAdded"> · {{ sessionAdded }} added by this scanner</template></p>
          </div>

          <p v-if="expired" class="notice error row small"><AlertTriangle :size="15" />This attendance QR code has expired because the event has ended. Scans can no longer be recorded. Ask the organizer for a QR code with no time limit.<template v-if="waitingCount"> The {{ waitingCount }} scan{{ waitingCount === 1 ? '' : 's' }} taken before it ended {{ waitingCount === 1 ? 'is' : 'are' }} still sent.</template></p>
          <p v-if="!online || fromDevice" class="notice warning row small"><AlertTriangle :size="15" />{{ fromDevice ? 'Opened without internet, from this device.' : 'No internet.' }} Keep going: IDs are saved on this device and sent when the connection returns. Names show once they are sent. IDs not in the members list are flagged right away.</p>
          <p v-else-if="waitingCount" class="notice info row small"><RefreshCw :size="15" />Sending {{ waitingCount }} saved scan{{ waitingCount === 1 ? '' : 's' }}…</p>

          <div class="modes" role="tablist" aria-label="How to record attendance">
            <button role="tab" class="mode" :class="{ active: mode === 'scan' }" :aria-selected="mode === 'scan'" @click="setMode('scan')"><QrCode :size="20" /><span><strong>Scan QR</strong><span class="tiny">Member ID QR code</span></span></button>
            <button role="tab" class="mode" :class="{ active: mode === 'manual' }" :aria-selected="mode === 'manual'" @click="setMode('manual')"><Keyboard :size="20" /><span><strong>Type ID</strong><span class="tiny">Enter the Member ID</span></span></button>
          </div>

          <template v-if="mode === 'scan'">
            <div class="viewer" :class="{ live: camera.state === 'on' }">
              <video ref="video" muted playsinline autoplay aria-label="Camera view for scanning member QR codes" />
              <div v-if="camera.state === 'on'" class="frame" aria-hidden="true" />
              <div v-if="camera.state !== 'on'" class="viewer-idle">
                <Camera v-if="camera.state !== 'error'" :size="36" />
                <CameraOff v-else :size="36" />
                <p v-if="camera.state === 'starting'" class="small">Starting the camera…</p>
                <p v-else-if="camera.state === 'error'" class="small">{{ camera.error }}</p>
                <p v-else class="small">Press Start Scanning, then point the camera at a member's ID QR code.</p>
              </div>
              <div v-if="flash" class="flash" :class="flash.tone" role="status" aria-live="assertive">{{ flash.text }}</div>
            </div>

            <div class="row row-wrap controls">
              <button v-if="camera.state !== 'on'" class="btn btn-primary grow" :disabled="camera.state === 'starting'" @click="startCamera"><Camera :size="16" />{{ camera.state === 'error' ? 'Try Again' : 'Start Scanning' }}</button>
              <button v-else class="btn grow" @click="stopCamera"><CameraOff :size="16" />Stop Camera</button>
              <button v-if="camera.state === 'on' && camera.canSwitch" class="btn" title="Use the other camera" @click="switchCamera"><SwitchCamera :size="16" />Switch</button>
            </div>
          </template>

          <form v-else class="manual stack" @submit.prevent="submitManual">
            <label class="field"><span class="field-label">Member ID</span><span class="icon-input"><Fingerprint :size="17" /><input ref="manualInput" v-model="manualId" class="input input-lg" placeholder="e.g. PM-2021-337029" autocapitalize="characters" autocomplete="off" spellcheck="false" enterkeyhint="send" /></span></label>
            <button class="btn btn-primary btn-block" :disabled="!manualId.trim()">Add to Attendance</button>
            <p class="muted tiny">Only the Member ID is needed. Press Enter or Add, then type the next one.</p>
            <div v-if="flash" class="flash static" :class="flash.tone" role="status" aria-live="assertive">{{ flash.text }}</div>
          </form>

          <div v-if="scans.length" class="stack list">
            <h2 class="card-title">Scanned on this device</h2>
            <div v-for="scan in scans" :key="scan.id" class="scan">
              <CheckCircle2 v-if="scan.status === 'added' || scan.status === 'already'" :size="18" class="text-success" />
              <Clock v-else-if="scan.status === 'waiting' || scan.status === 'sending'" :size="18" class="muted" />
              <XCircle v-else :size="18" class="text-danger" />
              <div class="grow scan-text">
                <span class="strong">{{ scan.name || scan.memberId }}</span>
                <span class="muted tiny">{{ scan.name ? `${scan.memberId} · ` : '' }}{{ formatTime(scan.at) }}<template v-if="scan.detail"> · {{ scan.detail }}</template></span>
              </div>
              <span class="pill" :class="STATUS[scan.status].tone">{{ STATUS[scan.status].label }}</span>
              <button v-if="scan.status === 'error'" class="link-btn" @click="retryScan(scan)">Retry</button>
              <button v-if="scan.status === 'unknown'" class="link-btn" @click="retryScan(scan)">Send anyway</button>
              <button v-if="['not_found', 'unknown', 'error'].includes(scan.status)" class="link-btn" @click="removeScan(scan)">Remove</button>
            </div>
          </div>

          <div v-if="activity.recent?.length" class="stack list">
            <h2 class="card-title">Recently recorded</h2>
            <div v-for="entry in activity.recent" :key="`${entry.memberId}-${entry.at}`" class="scan recent">
              <span class="grow scan-text"><span>{{ entry.name }}</span><span class="muted tiny">{{ entry.memberId ? `${entry.memberId} · ` : '' }}{{ formatTime(entry.at) }}</span></span>
            </div>
          </div>
        </template>
      </section>
    </PublicShell>
  </PrivacyConsentGate>
</template>

<style scoped>
.center { display: flex; flex-direction: column; align-items: center; gap: 10px; text-align: center; padding: 20px 0; }
.banner { padding: 12px 14px; background: var(--accent-soft); border-radius: var(--radius-sm); gap: 4px; }
.banner p { margin: 0; }
.title { font-size: 16px; }
.row { display: flex; align-items: center; gap: 6px; }
.row-wrap { flex-wrap: wrap; }
.grow { flex: 1; min-width: 0; }
.notice { margin: 0; padding: 8px 12px; border-radius: var(--radius-sm); }
.notice.warning { background: color-mix(in srgb, #f59e0b 16%, transparent); color: #92400e; }
.notice.info { background: var(--accent-soft); }

.viewer { position: relative; aspect-ratio: 1 / 1; max-height: 62vh; width: 100%; margin: 0 auto; border-radius: 14px; overflow: hidden; background: #0b0f17; color: #cbd5e1; }
.viewer video { width: 100%; height: 100%; object-fit: cover; display: block; }
.viewer:not(.live) video { visibility: hidden; }
.frame { position: absolute; inset: 18%; border: 3px solid rgba(255, 255, 255, 0.9); border-radius: 16px; box-shadow: 0 0 0 999px rgba(0, 0, 0, 0.35); pointer-events: none; }
.viewer-idle { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 24px; text-align: center; }
.viewer-idle p { margin: 0; max-width: 320px; }
.flash { position: absolute; left: 12px; right: 12px; bottom: 12px; padding: 10px 14px; border-radius: 10px; font-weight: 600; font-size: 14px; text-align: center; color: #fff; }
.flash.success { background: #15803d; }
.flash.info { background: #1d4ed8; }
.flash.warning { background: #b45309; }
.flash.danger { background: #b91c1c; }
.controls { gap: 8px; }
.controls .btn { justify-content: center; min-height: 44px; }

.modes { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.mode { display: flex; align-items: center; gap: 10px; padding: 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface, transparent); color: inherit; text-align: left; cursor: pointer; min-height: 56px; }
.mode > span { display: flex; flex-direction: column; gap: 2px; }
.mode .tiny { color: var(--muted); }
.mode.active { border-color: var(--accent, #2563eb); box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent, #2563eb) 30%, transparent); background: var(--accent-soft); }
.mode:focus-visible { outline: 2px solid var(--accent, #2563eb); outline-offset: 2px; }
.manual { gap: 10px; }
.manual .btn { min-height: 44px; justify-content: center; }
.input-lg { font-size: 18px; min-height: 48px; letter-spacing: 0.02em; }
.flash.static { position: static; }
.icon-input { position: relative; display: flex; align-items: center; }
.icon-input svg { position: absolute; left: 11px; color: var(--muted); }
.icon-input .input { padding-left: 36px; }

.list { gap: 0; }
.list .card-title { margin-bottom: 6px; }
.scan { display: flex; align-items: center; gap: 10px; padding: 9px 0; border-top: 1px solid var(--line); }
.scan-text { display: flex; flex-direction: column; gap: 2px; }
.recent { padding: 7px 0; }
@media (prefers-reduced-motion: reduce) { .flash { transition: none; } }
</style>
