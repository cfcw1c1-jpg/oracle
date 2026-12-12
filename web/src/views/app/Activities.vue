<script setup>
import { CalendarPlus, Check, Clock, Copy, CopyPlus, Disc3, Users, Download, ExternalLink, Infinity as InfinityIcon, Link2, Mail, Pencil, QrCode, RefreshCw, Send, Trash2, UserPlus, X } from 'lucide-vue-next';
import { computed, markRaw, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import AppModal from '@/components/AppModal.vue';
import DataTable from '@/components/DataTable.vue';
import LoadingBlock from '@/components/LoadingBlock.vue';
import PageHead from '@/components/PageHead.vue';
import PushProgress from '@/components/PushProgress.vue';
import SearchInput from '@/components/SearchInput.vue';
import { confirmAction, emailFile, exportCsv, formatDateTime, saveBlob } from '@/lib/data';
import {
  copyActivityAttendees, deleteActivity, FAILURE_MESSAGES, fetchActivities, fetchActivityMembers, fetchActivityProgress, pushActivity, pushActivityAttendees, readActivityForm, saveActivity, syncActivities, updateActivityAttendees,
} from '@/lib/ogdApi';
import { describeProgress } from '@/lib/pushProgress';
import { isNetworkError, kvGet, kvSet, useOnline } from '@/lib/offline';
import { enqueue, outbox } from '@/lib/outbox';
import { qrPng, qrSvg } from '@/lib/qr';
import { canView } from '@/stores/session';

// Each chapter signs in to OGD in its own browser, so only a couple run at once.
const CONCURRENT_RUNS = 2;
// OGD's types seen so far; types read from OGD are added to these.
const DEFAULT_TYPES = ['CHAPTER PRAYER ASSEMBLY', 'FORMATION', 'TRAINING', 'TEACHING', 'FELLOWSHIP', 'OTHER MEETING', 'WORK WITH THE POOR', 'MISSION', 'CONFERENCE', 'OTHER ASSEMBLY', 'FIG ACTIVITY'];
const TZ = 'Asia/Manila';

// ---------- Dates (Manila) ----------

function manilaDay(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
function addMonths(day, months) {
  const [year, month] = day.split('-').map(Number);
  const first = new Date(Date.UTC(year, month - 1 + months, 1));
  return first.toISOString().slice(0, 10);
}
const today = manilaDay();
const PRESETS = [
  { label: 'This month', from: () => `${today.slice(0, 8)}01`, to: () => today },
  { label: 'Last 3 months', from: () => addMonths(today, -2), to: () => today },
  { label: 'This year', from: () => `${today.slice(0, 4)}-01-01`, to: () => today },
  { label: 'Upcoming', from: () => today, to: () => addMonths(today, 3) },
];

function formatWhen(iso) {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: '2-digit', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}
// <input type="datetime-local"> value, in Manila time.
function toLocalInput(iso) {
  if (!iso) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(iso)).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}
function fromLocalInput(value) {
  return value ? new Date(`${value}:00+08:00`).toISOString() : null;
}

// ---------- State ----------

const range = reactive({ from: addMonths(today, -2), to: today });
const chapters = ref([]);
const activities = ref([]);
const knownTypes = ref([]);
// OGD's New Activity form as read by Oracle: its fields, and the extra fields each Type brings.
const ogdForm = ref(null);
const formChapterId = ref(null);
const isReadingForm = ref(false);
const formError = ref('');
const showFormFields = ref(false);
const loadState = reactive({ status: 'loading', message: '' });
const chapterFilter = ref('');
const typeFilter = ref('');
const search = ref('');
const expandedId = ref(null);
const runningIds = ref(new Set());
const rowErrors = ref({});
const isSyncingAll = ref(false);
const pushingIds = ref(new Set());
// "Save in Oracle only": nothing goes to OGD on its own (saving, adding
// attendees, offline adds syncing). The Push buttons still work when clicked.
// Kept on this device, for testing without touching OGD.
const HOLD_KEY = 'oracle-activities-hold-ogd';
const holdPushes = ref(localStorage.getItem(HOLD_KEY) === '1');
watch(holdPushes, (isOn) => {
  if (isOn) localStorage.setItem(HOLD_KEY, '1');
  else localStorage.removeItem(HOLD_KEY);
  editor.pushAfter = !isOn;
});
const sendingIds = ref(new Set());
const actionErrors = ref({});
const copied = ref('');
let isActive = true;
let loadToken = 0;

const chapterById = computed(() => new Map(chapters.value.map((chapter) => [chapter.areaId, chapter])));
const readyCount = computed(() => chapters.value.filter((row) => row.isReady).length);
const isBusy = computed(() => isSyncingAll.value || runningIds.value.size > 0);
const typeOptions = computed(() => [...new Set([...DEFAULT_TYPES, ...knownTypes.value])].sort());

function isPlaceholder(text) {
  return !text || /^-+|^select\b|^choose\b|^show all/i.test(text.trim());
}
const formTypeField = computed(() => ogdForm.value?.fields?.find((field) => field.label === ogdForm.value.typeFieldLabel) ?? null);
// OGD's own Type choices once its form has been read; until then, the usual ones.
const editorTypes = computed(() => (formTypeField.value
  ? formTypeField.value.options.map((option) => option.text).filter((text) => !isPlaceholder(text))
  : DEFAULT_TYPES));
// The editor's pick list, keeping an older activity's own type choosable.
const editorTypeChoices = computed(() => {
  const current = editor.form?.activityType;
  return current && !editorTypes.value.includes(current) ? [...editorTypes.value, current] : editorTypes.value;
});
const editorAreaChoices = computed(() => {
  const current = editor.form?.areaName;
  const chapter = chapterById.value.get(editor.form?.areaId)?.chapter;
  return [...new Set([chapter, current, ...editorAreas.value].filter(Boolean))];
});
const formAreaField = computed(() => ogdForm.value?.fields?.find((field) => field.kind === 'select' && /^area/i.test(field.label)) ?? null);
const formSummary = computed(() => {
  const form = ogdForm.value;
  if (!form) return null;
  const withExtras = Object.keys(form.dependents ?? {}).filter((key) => !key.includes(' >> ')).length;
  return { types: editorTypes.value.length, withExtras, chapter: chapterById.value.get(form.areaId)?.chapter };
});
function choicesOf(field) {
  return (field.options ?? []).filter((option) => !isPlaceholder(option.text));
}

// The extra fields for the Type chosen in the editor, and those its own lists bring.
const extraFields = computed(() => {
  const form = ogdForm.value;
  if (!form?.typeFieldLabel || !editor.open || !editor.form.activityType) return [];
  // A list found again deeper down (Talk(s) for the chosen Formation) keeps
  // its place but takes the deeper, narrower choices.
  const shown = new Map();
  const visit = (key, depth) => {
    for (const field of form.dependents?.[key] ?? []) {
      shown.set(field.label, { ...field, depth, uid: field.label });
    }
    for (const field of form.dependents?.[key] ?? []) {
      const value = editor.form.ogdFields?.[field.label];
      if ((field.kind === 'select' || field.kind === 'radio') && value && depth < 3) visit(`${key} >> ${field.label}::${value}`, depth + 1);
    }
  };
  visit(`${form.typeFieldLabel}::${editor.form.activityType}`, 0);
  return [...shown.values()];
});

// OGD's own checkboxes on every New Activity form, whatever the Type:
// Attendees (which services may log attendance in their Members Portal),
// *MISSION CORE only and *GOVERNANCE TEAM only. Saved under OGD's label so the
// push finds the same boxes.
const baseChoiceFields = computed(() => (ogdForm.value?.fields ?? []).filter((field) => field.kind === 'checkboxes' || field.kind === 'checkbox'));
function baseTitle(label) {
  return String(label ?? '').replace(/\s*check all\s*uncheck all\s*$/i, '').replace(/:\s*$/, '').trim() || label;
}
// Until changed, every Attendees role is ticked (as on OGD's form) and the
// "only" boxes are not.
function baseValue(field) {
  const value = editor.form?.ogdFields?.[field.label];
  if (value !== undefined) return value;
  return field.kind === 'checkboxes' ? choicesOf(field).map((option) => option.text) : false;
}
function toggleBaseChoice(field, text) {
  const list = baseValue(field);
  editor.form.ogdFields[field.label] = list.includes(text) ? list.filter((entry) => entry !== text) : [...list, text];
}
function setAllBaseChoices(field, isOn) {
  editor.form.ogdFields[field.label] = isOn ? choicesOf(field).map((option) => option.text) : [];
}

// A value is kept only while the field shows it as a choice.
function keptValue(field, value) {
  if (value === undefined || value === '' || (Array.isArray(value) && !value.length)) return undefined;
  if (!['select', 'radio', 'checkboxes', 'multiselect'].includes(field.kind)) return value;
  const texts = new Set(choicesOf(field).map((option) => option.text));
  if (Array.isArray(value)) {
    const list = value.filter((entry) => texts.has(entry));
    return list.length ? list : undefined;
  }
  return texts.has(value) ? value : undefined;
}
function toggleExtraChoice(label, text) {
  const list = Array.isArray(editor.form.ogdFields[label]) ? editor.form.ogdFields[label] : [];
  editor.form.ogdFields[label] = list.includes(text) ? list.filter((entry) => entry !== text) : [...list, text];
}

async function readForm() {
  const areaId = formChapterId.value || chapters.value.find((row) => row.isReady)?.areaId;
  if (!areaId) return;
  isReadingForm.value = true;
  formError.value = '';
  try {
    await readActivityForm(areaId);
  } catch (error) {
    if (isActive) formError.value = error.message;
  } finally {
    if (isActive) {
      isReadingForm.value = false;
      load();
    }
  }
}

function readFormFromEditor() {
  if (chapterById.value.get(editor.form.areaId)?.isReady) formChapterId.value = editor.form.areaId;
  readForm();
}

const visibleActivities = computed(() => {
  const query = search.value.trim().toLowerCase();
  return activities.value.filter((activity) => (!chapterFilter.value || activity.areaId === Number(chapterFilter.value))
    && (!typeFilter.value || activity.activityType === typeFilter.value)
    && (!query || [activity.name, activity.activityType, activity.areaName, activity.teamLeader, activity.venue, chapterById.value.get(activity.areaId)?.chapter]
      .some((value) => value?.toLowerCase().includes(query))
      || activity.attendees.some((attendee) => `${attendee.name} ${attendee.memberId ?? ''}`.toLowerCase().includes(query))));
});

const totals = computed(() => ({
  activities: visibleActivities.value.length,
  attendance: visibleActivities.value.reduce((sum, activity) => sum + attendeeCount(activity), 0),
  members: new Set(visibleActivities.value.flatMap((activity) => activity.attendees.filter((attendee) => attendee.memberId).map((attendee) => attendee.memberId))).size,
}));

function attendeeCount(activity) {
  return Math.max(activity.attendees.length, activity.attendanceCount ?? 0);
}
function attendeeKey(attendee) {
  return attendee.memberId ? `id:${attendee.memberId.toUpperCase()}` : `name:${String(attendee.name).toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()}`;
}
function attendanceLink(activity) {
  return `${window.location.origin}/activity-attendance?token=${activity.publicToken}`;
}

// ---------- Attendance scanner QR ----------
// Each activity's scanner QR opens /attendance-scanner on the phone of the
// person taking attendance; they then scan members' ID QR codes and each
// Member ID is added to this activity. The key in the link is signed by the
// server, so the members' self check-in link cannot open the scanner.
//
// Two kinds of scanner QR: 'event' stops working once the event has ended
// (its end time, else the end of its start day); 'unlimited' always works.
// New QR codes are 'event' unless the event is already over.
const qrKinds = reactive({});
function eventEnd(activity) {
  if (activity?.endsAt) return new Date(activity.endsAt);
  if (!activity?.startsAt) return null;
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(activity.startsAt));
  return new Date(`${day}T23:59:59.999+08:00`);
}
const hasEnded = (activity) => Boolean(eventEnd(activity) && Date.now() > eventEnd(activity).getTime());
function qrKindOf(activity) {
  if (!activity?.scanKeyEvent) return 'unlimited';
  return qrKinds[activity.id] ?? (hasEnded(activity) ? 'unlimited' : 'event');
}
function qrKindNote(activity) {
  if (qrKindOf(activity) === 'unlimited') return 'Works any time, including after the event.';
  const end = eventEnd(activity);
  if (hasEnded(activity)) return 'The event has ended, so this QR code no longer works. Choose No time limit.';
  return end ? `Stops working when the event ends (${formatWhen(end.toISOString())}).` : 'Stops working when the event ends.';
}
const qrKindLabel = (activity) => (qrKindOf(activity) === 'event' ? 'valid until the event ends' : 'no time limit');

function scannerLink(activity, kind = qrKindOf(activity)) {
  const key = kind === 'event' ? activity?.scanKeyEvent : activity?.scanKey;
  return key ? `${window.location.origin}/attendance-scanner?token=${activity.publicToken}&key=${encodeURIComponent(key)}` : '';
}
const qrActivity = ref(null);
const qrImage = computed(() => (qrActivity.value ? qrSvg(scannerLink(qrActivity.value)) : ''));
const isSavingQr = ref(false);

function qrCaption(activity) {
  const day = activity.startsAt ? new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(activity.startsAt)) : '';
  return [activity.name, day].filter(Boolean).join(' · ');
}

const qrFileName = (activity) => `attendance-qr-${String(activity.name).replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || activity.id}-${qrKindOf(activity) === 'event' ? 'until-event-ends' : 'no-time-limit'}.png`;

// The QR has its own Email button, so Download saves it straight away.
async function downloadScannerQr(activity) {
  isSavingQr.value = true;
  try {
    saveBlob(await qrPng(scannerLink(activity), `Attendance: ${qrCaption(activity)} (${qrKindLabel(activity)})`), qrFileName(activity));
  } finally {
    isSavingQr.value = false;
  }
}

// Emails the QR image to the people taking attendance, with the scanner link
// in the message for those reading it on the phone they would scan with.
async function emailScannerQr(activity) {
  isSavingQr.value = true;
  try {
    const caption = qrCaption(activity);
    emailFile(await qrPng(scannerLink(activity), `Attendance: ${caption} (${qrKindLabel(activity)})`), qrFileName(activity), {
      subject: `Attendance scanner QR: ${caption}`,
      message: `Hi,\n\nYou are taking attendance for ${caption}. Scan the attached QR code with your phone camera (or open the link below), then scan each member's ID QR code or type their Member ID.\n\n${scannerLink(activity)}\n\n${qrKindOf(activity) === 'event' ? `This QR code stops working when the event ends${eventEnd(activity) ? ` (${formatWhen(eventEnd(activity).toISOString())})` : ''}.` : 'This QR code has no time limit.'}\n\nPlease keep this QR code and link to the people taking attendance: anyone with them can add members to this activity.`,
    });
  } finally {
    isSavingQr.value = false;
  }
}

function statusOf(activity) {
  if (pushingIds.value.has(activity.id) || activity.pushStatus === 'pushing') return { label: 'Pushing to OGD…', tone: 'info' };
  if (activity.source === 'ogd') return { label: 'From OGD', tone: '' };
  if (activity.pushStatus === 'pushed') return { label: 'In OGD', tone: 'success' };
  if (activity.pushStatus === 'failed') return { label: 'Push failed', tone: 'danger' };
  return { label: 'Oracle only', tone: 'warning' };
}

function syncStatus(row) {
  if (runningIds.value.has(row.areaId)) return { label: 'Syncing…', tone: 'info' };
  if (!row.sync) return row.isReady ? { label: 'Not synced', tone: '' } : { label: 'Needs OGD setup', tone: '' };
  if (row.sync.status === 'failed') return { label: 'Failed', tone: 'danger' };
  return { label: `${row.sync.found} activit${row.sync.found === 1 ? 'y' : 'ies'}${row.sync.isPartial ? ' (partial)' : ''}`, tone: row.sync.isPartial ? 'warning' : 'success' };
}

// One chapter (Chapter Head, MSG): no Chapters table, just its sync status.
const isSingle = computed(() => chapters.value.length <= 1);
const onlyChapter = computed(() => (chapters.value.length === 1 ? chapters.value[0] : null));

const chapterColumns = [
  { key: 'sector', label: 'Sector' },
  { key: 'chapter', label: 'Chapter' },
  { key: 'sync', label: 'Last Sync', value: (row) => row.sync?.syncedAt ?? '' },
  { key: 'range', label: 'Synced Range', value: (row) => row.sync?.from ?? '' },
  { key: 'actions', label: 'Actions', action: true },
];

const activityColumns = [
  { key: 'name', label: 'Activity Name' },
  { key: 'activityType', label: 'Type' },
  { key: 'areaName', label: 'Area', value: (row) => row.areaName || chapterById.value.get(row.areaId)?.chapter },
  { key: 'startsAt', label: 'Start Date' },
  { key: 'endsAt', label: 'End Date' },
  { key: 'teamLeader', label: 'Team Leader' },
  { key: 'venue', label: 'Venue' },
  { key: 'attendance', label: 'Attendance', value: attendeeCount, align: 'right' },
  { key: 'status', label: 'Status', value: (row) => statusOf(row).label },
];

// ---------- Loading and syncing ----------

// ---------- Offline ----------
// The last loaded activities and each chapter's members stay on the device,
// so attendance can be taken without internet. Attendees added or removed
// offline wait in the device's outbox (lib/outbox.js), show as "Waiting to
// sync", and are sent to Oracle, then on to OGD, when the connection returns.
const online = useOnline();
const offlineCopy = ref(null);
const CACHE_KEY = 'activities:last';

function applyResult(result) {
  chapters.value = result.chapters;
  activities.value = applyWaitingAttendance(result.activities);
  knownTypes.value = result.types;
  ogdForm.value = result.form;
  if (!formChapterId.value) formChapterId.value = result.form?.areaId ?? result.chapters.find((row) => row.isReady)?.areaId ?? null;
}

// Shows attendance changes still waiting on this device.
function applyWaitingAttendance(list) {
  const waiting = outbox.items.filter((item) => item.kind === 'attendance' && item.status !== 'failed');
  if (!waiting.length) return list;
  return list.map((activity) => {
    const mine = waiting.filter((item) => item.payload.activityId === activity.id);
    if (!mine.length) return activity;
    let attendees = activity.attendees;
    for (const item of mine) {
      const removed = new Set(item.payload.remove ?? []);
      attendees = attendees.filter((attendee) => !removed.has(attendeeKey(attendee)));
      const present = new Set(attendees.map((attendee) => attendee.memberId).filter(Boolean));
      for (const member of item.payload.members ?? []) {
        if (!present.has(member.memberId)) attendees = [...attendees, { ...member, source: 'offline', waitingSync: true, matched: true }];
      }
    }
    return { ...activity, attendees };
  });
}

async function load() {
  const token = ++loadToken;
  try {
    const result = await fetchActivities(range.from, range.to);
    if (token !== loadToken || !isActive) return;
    applyResult(result);
    offlineCopy.value = null;
    kvSet(CACHE_KEY, { from: range.from, to: range.to, savedAt: new Date().toISOString(), result }).catch(() => null);
    Object.assign(loadState, { status: 'success', message: '' });
  } catch (error) {
    if (token !== loadToken || !isActive) return;
    const saved = isNetworkError(error) ? await kvGet(CACHE_KEY).catch(() => null) : null;
    if (saved) {
      applyResult(saved.result);
      offlineCopy.value = saved;
      Object.assign(loadState, { status: 'success', message: '' });
    } else {
      Object.assign(loadState, { status: 'error', message: isNetworkError(error) ? 'You are offline, and no activities were saved on this device yet. Open Activities once with internet to use it offline.' : error.message });
    }
  }
}

// Saves an attendance change for later and shows it right away.
async function queueAttendance(activity, { add = [], remove = [] }) {
  const members = add.map((memberId) => (memberCache.value[activity.areaId] ?? []).find((member) => member.memberId === memberId) ?? { memberId, name: memberId });
  const parts = [add.length ? `add ${add.length}` : '', remove.length ? `remove ${remove.length}` : ''].filter(Boolean).join(', ');
  await enqueue('attendance', `Attendance for "${activity.name}": ${parts}`, { activityId: activity.id, activityName: activity.name, add, remove, members });
  replaceActivity(applyWaitingAttendance([stripWaiting(activity)])[0]);
}

const stripWaiting = (activity) => ({ ...activity, attendees: activity.attendees.filter((attendee) => !attendee.waitingSync) });

// Back online: reload, then send newly saved attendees on to OGD.
async function onOutboxSynced(event) {
  const attendance = (event.detail?.items ?? []).filter((item) => item.kind === 'attendance');
  if (!attendance.length) return;
  await load();
  for (const activityId of new Set(attendance.map((item) => item.payload.activityId))) {
    const activity = activities.value.find((entry) => entry.id === activityId);
    if (!holdPushes.value && activity?.isInOgd && activity.pendingInOgd && !sendingIds.value.has(activity.id)) sendAttendees(activity);
  }
}
const onBackOnline = () => load();

function applyRange() {
  if (!range.from || !range.to) return;
  Object.assign(loadState, { status: 'loading', message: '' });
  load();
}
function applyPreset(preset) {
  range.from = preset.from();
  range.to = preset.to();
  applyRange();
}

function setIn(setRef, id, isOn) {
  const next = new Set(setRef.value);
  if (isOn) next.add(id);
  else next.delete(id);
  setRef.value = next;
}

async function syncChapter(areaId) {
  setIn(runningIds, areaId, true);
  rowErrors.value = { ...rowErrors.value, [areaId]: null };
  try {
    await syncActivities({ areaId, from: range.from, to: range.to });
  } catch (error) {
    if (isActive) rowErrors.value = { ...rowErrors.value, [areaId]: error.message };
  } finally {
    if (isActive) {
      setIn(runningIds, areaId, false);
      load();
    }
  }
}

async function syncAll() {
  const queue = chapters.value.filter((row) => row.isReady && (!chapterFilter.value || row.areaId === Number(chapterFilter.value))).map((row) => row.areaId);
  isSyncingAll.value = true;
  async function worker() {
    while (queue.length && isActive) await syncChapter(queue.shift());
  }
  try {
    await Promise.all(Array.from({ length: CONCURRENT_RUNS }, worker));
  } finally {
    if (isActive) isSyncingAll.value = false;
  }
}

function replaceActivity(updated) {
  activities.value = activities.value.map((activity) => (activity.id === updated.id ? updated : activity));
}

async function copy(text, key) {
  try {
    await navigator.clipboard.writeText(text);
    copied.value = key;
    setTimeout(() => { if (copied.value === key) copied.value = ''; }, 2000);
  } catch {
    window.prompt('Copy this link:', text);
  }
}

// ---------- Push progress (bar and time left while OGD works) ----------

const progressRuns = ref({});
const nowTick = ref(Date.now());
let progressTimer = null;
let progressTicks = 0;

function startProgress(kind, activity, count = 0) {
  progressRuns.value = { ...progressRuns.value, [`${kind}:${activity.id}`]: { startedAt: Date.now(), progress: null, memo: markRaw({}), count } };
  if (progressTimer) return;
  progressTimer = setInterval(async () => {
    nowTick.value = Date.now();
    progressTicks += 1;
    if (progressTicks % 2) return;
    for (const key of Object.keys(progressRuns.value)) {
      const [kindOf, id] = key.split(':');
      const progress = await fetchActivityProgress(Number(id)).catch(() => undefined);
      const run = progressRuns.value[key];
      if (run && progress?.kind === kindOf) run.progress = progress;
    }
  }, 1000);
}

function stopProgress(kind, activityId) {
  const next = { ...progressRuns.value };
  delete next[`${kind}:${activityId}`];
  progressRuns.value = next;
  if (!Object.keys(next).length && progressTimer) { clearInterval(progressTimer); progressTimer = null; }
}

function progressOf(kind, activity) {
  const run = activity && progressRuns.value[`${kind}:${activity.id}`];
  if (!run) return null;
  return describeProgress(kind, run.progress, { startedAt: run.startedAt, now: nowTick.value, memo: run.memo, count: run.count });
}

async function push(activity) {
  setIn(pushingIds, activity.id, true);
  startProgress('activity', activity);
  actionErrors.value = { ...actionErrors.value, [activity.id]: null };
  try {
    const result = await pushActivity(activity.id);
    if (isActive) replaceActivity(result.activity);
    // Its attendees follow it into OGD.
    if (result.activity.pushStatus === 'pushed' && result.activity.pendingInOgd) sendAttendees(result.activity);
    return result.activity;
  } catch (error) {
    if (isActive) actionErrors.value = { ...actionErrors.value, [activity.id]: error.message };
    load();
    return null;
  } finally {
    stopProgress('activity', activity.id);
    if (isActive) setIn(pushingIds, activity.id, false);
  }
}

// Adds the attendees OGD does not have yet to the activity's attendees in OGD.
const MAX_ATTENDEE_ROUNDS = 6;
async function sendAttendees(activity) {
  if (sendingIds.value.has(activity.id) || !chapterById.value.get(activity.areaId)?.isReady) return;
  setIn(sendingIds, activity.id, true);
  startProgress('attendees', activity, Math.min(activity.pendingInOgd || 0, 40));
  actionErrors.value = { ...actionErrors.value, [activity.id]: null };
  try {
    // OGD allows about 40 attendees per run; more rounds follow while each one adds someone.
    for (let round = 1; round <= MAX_ATTENDEE_ROUNDS && isActive; round += 1) {
      if (round > 1) startProgress('attendees', activity, Math.min(activity.pendingInOgd || 0, 40));
      const result = await pushActivityAttendees(activity.id);
      if (!isActive) break;
      replaceActivity(result.activity);
      activity = result.activity;
      if (!result.added || !result.activity.pendingInOgd) break;
    }
  } catch (error) {
    if (isActive) actionErrors.value = { ...actionErrors.value, [activity.id]: error.message };
    load();
  } finally {
    stopProgress('attendees', activity.id);
    if (isActive) setIn(sendingIds, activity.id, false);
  }
}

function ogdStateOf(activity, attendee) {
  if (attendee.waitingSync) return { label: 'Waiting to sync', tone: 'warning' };
  if (attendee.source === 'ogd') return { label: 'In OGD', tone: 'success' };
  if (attendee.ogd === 'added') return { label: attendee.ogdNote ? 'Already in OGD' : 'Added to OGD', tone: 'success' };
  if (!activity.isInOgd) return { label: 'Goes with push', tone: '' };
  if (!attendee.memberId) return { label: 'No Member ID', tone: 'warning' };
  if (attendee.ogd === 'skipped') return { label: 'Not in OGD (skipped)', tone: '' };
  if (!attendee.isPendingInOgd) return { label: 'Already in OGD', tone: 'success' };
  if (sendingIds.value.has(activity.id)) return { label: 'Adding…', tone: 'info' };
  if (attendee.ogd === 'failed') return { label: 'Not added', tone: 'danger' };
  return { label: 'Waiting', tone: 'warning' };
}

async function remove(activity) {
  if (!confirmAction('Delete this activity?', `"${activity.name}" will be removed from Oracle. Its attendance link will stop working.`)) return;
  try {
    await deleteActivity(activity.id);
    activities.value = activities.value.filter((entry) => entry.id !== activity.id);
  } catch (error) {
    actionErrors.value = { ...actionErrors.value, [activity.id]: error.message };
  }
}

async function removeAttendee(activity, attendee) {
  if (!confirmAction('Remove this attendee?', `${attendee.name} will be removed from "${activity.name}" in Oracle.`)) return;
  if (attendee.waitingSync) {
    // Added offline and not sent yet: drop it from the waiting change.
    const item = outbox.items.find((entry) => entry.kind === 'attendance' && entry.payload.activityId === activity.id && entry.payload.add?.includes(attendee.memberId));
    if (item) await queueAttendance(activity, { remove: [attendeeKey(attendee)] });
    replaceActivity({ ...activity, attendees: activity.attendees.filter((entry) => entry !== attendee) });
    return;
  }
  if (!online.value) {
    await queueAttendance(activity, { remove: [attendeeKey(attendee)] });
    return;
  }
  try {
    replaceActivity(await updateActivityAttendees(activity.id, { remove: [attendeeKey(attendee)] }));
  } catch (error) {
    if (isNetworkError(error)) await queueAttendance(activity, { remove: [attendeeKey(attendee)] });
    else actionErrors.value = { ...actionErrors.value, [activity.id]: error.message };
  }
}

// ---------- Exports ----------

function exportActivities() {
  exportCsv(`activities-${range.from}-to-${range.to}`, [
    { key: 'chapter', label: 'Chapter', value: (row) => chapterById.value.get(row.areaId)?.chapter },
    { key: 'name', label: 'Activity Name' },
    { key: 'activityType', label: 'Type' },
    { key: 'areaName', label: 'Area' },
    { key: 'startsAt', label: 'Start Date', value: (row) => formatWhen(row.startsAt) },
    { key: 'endsAt', label: 'End Date', value: (row) => formatWhen(row.endsAt) },
    { key: 'teamLeader', label: 'Team Leader' },
    { key: 'venue', label: 'Venue' },
    { key: 'description', label: 'Description' },
    { key: 'attendance', label: 'Attendance', value: attendeeCount },
    { key: 'status', label: 'Status', value: (row) => statusOf(row).label },
    { key: 'ogdUrl', label: 'OGD Link' },
    { key: 'link', label: 'Attendance Link', value: attendanceLink },
  ], visibleActivities.value);
}

function exportAttendees(list = visibleActivities.value) {
  const rows = list.flatMap((activity) => activity.attendees.map((attendee, index) => ({ activity, attendee, rowId: `${activity.id}-${index}` })));
  exportCsv(list.length === 1 ? `attendees-${list[0].name}` : `activity-attendees-${range.from}-to-${range.to}`, [
    { key: 'chapter', label: 'Chapter', value: (row) => chapterById.value.get(row.activity.areaId)?.chapter },
    { key: 'activity', label: 'Activity', value: (row) => row.activity.name },
    { key: 'type', label: 'Type', value: (row) => row.activity.activityType },
    { key: 'start', label: 'Start Date', value: (row) => formatWhen(row.activity.startsAt) },
    { key: 'memberId', label: 'Member ID', value: (row) => row.attendee.memberId },
    { key: 'name', label: 'Name', value: (row) => row.attendee.name },
    { key: 'area', label: 'Area', value: (row) => row.attendee.area },
    { key: 'service', label: 'Pastoral Service', value: (row) => row.attendee.service },
    { key: 'source', label: 'Added By', value: (row) => SOURCE_LABELS[row.attendee.source] ?? row.attendee.source },
    { key: 'matched', label: 'In Members List', value: (row) => (row.attendee.matched ? 'Yes' : 'No') },
  ], rows);
}

const SOURCE_LABELS = { ogd: 'OGD', oracle: 'Oracle', link: 'Attendance link', scan: 'Scanned QR' };

// ---------- New / edit ----------

const editor = reactive({ open: false, saving: false, pushAfter: !holdPushes.value, error: '', saved: null, copiedFrom: null, form: {} });
const memberCache = ref({});
const membersState = reactive({ status: 'idle', message: '' });
const memberSearch = ref('');
const attendeeSearch = ref('');
const addingFor = ref(null);
const addSelection = ref([]);

const editorMembers = computed(() => memberCache.value[editor.form.areaId] ?? []);
const editorAreas = computed(() => [...new Set(editorMembers.value.map((member) => member.area).filter(Boolean))].sort());

function blankForm() {
  const areaId = Number(chapterFilter.value) || chapters.value.find((row) => row.isReady)?.areaId || chapters.value[0]?.areaId || null;
  return {
    id: null, areaId, name: '', activityType: '', areaName: chapterById.value.get(areaId)?.chapter ?? '',
    start: '', end: '', teamLeader: '', teamLeaderMemberId: '', venue: '', description: '', attendeeIds: [], ogdFields: {},
  };
}

async function ensureMembers(areaId) {
  if (!areaId || memberCache.value[areaId]) return;
  membersState.status = 'loading';
  try {
    const members = await fetchActivityMembers(areaId);
    memberCache.value = { ...memberCache.value, [areaId]: members };
    kvSet(`activities:members:${areaId}`, members).catch(() => null);
    membersState.status = 'success';
  } catch (error) {
    // Offline: the chapter's members saved on this device.
    const saved = isNetworkError(error) ? await kvGet(`activities:members:${areaId}`).catch(() => null) : null;
    if (saved) {
      memberCache.value = { ...memberCache.value, [areaId]: saved };
      membersState.status = 'success';
    } else {
      Object.assign(membersState, { status: 'error', message: isNetworkError(error) ? 'You are offline, and this chapter\'s members were not saved on this device yet.' : error.message });
    }
  }
}

function openNew() {
  Object.assign(editor, { open: true, saving: false, error: '', saved: null, pushAfter: !holdPushes.value, copiedFrom: null, form: blankForm() });
  memberSearch.value = '';
  ensureMembers(editor.form.areaId);
}

function openEdit(activity) {
  Object.assign(editor, {
    open: true, saving: false, error: '', saved: null, pushAfter: !holdPushes.value, copiedFrom: null,
    form: {
      id: activity.id, areaId: activity.areaId, name: activity.name, activityType: activity.activityType ?? '', areaName: activity.areaName ?? '',
      start: toLocalInput(activity.startsAt), end: toLocalInput(activity.endsAt), teamLeader: activity.teamLeader ?? '',
      teamLeaderMemberId: activity.teamLeaderMemberId ?? '', venue: activity.venue ?? '', description: activity.description ?? '',
      attendeeIds: activity.attendees.filter((attendee) => attendee.memberId && attendee.source !== 'link' && attendee.source !== 'scan').map((attendee) => attendee.memberId),
      ogdFields: { ...(activity.ogdFields ?? {}) },
    },
  });
  memberSearch.value = '';
  ensureMembers(activity.areaId);
}

// A new activity filled in from another one, with all its attendees, so only
// the title, type and dates need changing. Works for activities from OGD too.
function openDuplicate(activity) {
  const attendeeIds = [...new Set(activity.attendees.filter((attendee) => attendee.memberId).map((attendee) => attendee.memberId))];
  Object.assign(editor, {
    open: true, saving: false, error: '', saved: null, pushAfter: !holdPushes.value,
    copiedFrom: { name: activity.name, start: toLocalInput(activity.startsAt), skipped: activity.attendees.filter((attendee) => !attendee.memberId).length },
    form: {
      id: null, areaId: activity.areaId, name: activity.name, activityType: activity.activityType ?? '', areaName: activity.areaName || (chapterById.value.get(activity.areaId)?.chapter ?? ''),
      start: toLocalInput(activity.startsAt), end: toLocalInput(activity.endsAt), teamLeader: activity.teamLeader ?? '',
      teamLeaderMemberId: activity.teamLeaderMemberId ?? '', venue: activity.venue ?? '', description: activity.description ?? '',
      attendeeIds,
      ogdFields: { ...(activity.ogdFields ?? {}) },
    },
  });
  memberSearch.value = '';
  ensureMembers(activity.areaId);
}

function changeEditorChapter() {
  editor.form.areaName = chapterById.value.get(editor.form.areaId)?.chapter ?? '';
  editor.form.attendeeIds = [];
  editor.form.teamLeaderMemberId = '';
  ensureMembers(editor.form.areaId);
}

function onLeaderInput() {
  const match = editorMembers.value.find((member) => member.name.toUpperCase() === editor.form.teamLeader.trim().toUpperCase());
  editor.form.teamLeaderMemberId = match?.memberId ?? '';
}

const pickerMembers = computed(() => {
  const query = memberSearch.value.trim().toLowerCase();
  const list = editorMembers.value;
  return (query ? list.filter((member) => `${member.name} ${member.memberId} ${member.area}`.toLowerCase().includes(query)) : list).slice(0, 300);
});

function toggleAttendee(memberId) {
  const ids = editor.form.attendeeIds;
  editor.form.attendeeIds = ids.includes(memberId) ? ids.filter((id) => id !== memberId) : [...ids, memberId];
}

async function submitEditor() {
  editor.error = '';
  if (!editor.form.name.trim()) { editor.error = 'Please enter the activity name.'; return; }
  if (!editor.form.start) { editor.error = 'Please enter the start date and time.'; return; }
  if (editor.form.end && editor.form.end < editor.form.start) { editor.error = 'The end must be after the start.'; return; }
  if (editor.copiedFrom && editor.form.start === editor.copiedFrom.start && editor.form.name.trim() === editor.copiedFrom.name) {
    editor.error = 'This copy has the same title and start as the original. Change the title or the date first.';
    return;
  }
  editor.saving = true;
  try {
    const saved = await saveActivity({
      id: editor.form.id, areaId: editor.form.areaId, name: editor.form.name, activityType: editor.form.activityType, areaName: editor.form.areaName,
      startsAt: fromLocalInput(editor.form.start), endsAt: fromLocalInput(editor.form.end), teamLeader: editor.form.teamLeader,
      teamLeaderMemberId: editor.form.teamLeaderMemberId, venue: editor.form.venue, description: editor.form.description, attendeeIds: editor.form.attendeeIds,
      // Only the extra fields the chosen Type shows; values left from another Type are dropped.
      ogdFields: {
        ...Object.fromEntries(extraFields.value.map((field) => [field.label, keptValue(field, editor.form.ogdFields?.[field.label])])
          .filter(([, value]) => value !== undefined)),
        // Always sent, even with nothing ticked: none ticked means open to all in OGD.
        ...Object.fromEntries(baseChoiceFields.value.map((field) => [field.label, baseValue(field)])),
      },
    });
    if (!isActive) return;
    const inRange = saved.startsAt >= fromLocalInput(`${range.from}T00:00`) && saved.startsAt <= fromLocalInput(`${range.to}T23:59`);
    if (activities.value.some((activity) => activity.id === saved.id)) replaceActivity(saved);
    else if (inRange) activities.value = [saved, ...activities.value];
    editor.saved = saved;
    expandedId.value = saved.id;
    if (editor.pushAfter && chapterById.value.get(saved.areaId)?.isReady) {
      const pushed = await push(saved);
      if (pushed && isActive) editor.saved = pushed;
    }
  } catch (error) {
    if (isActive) editor.error = error.message;
  } finally {
    if (isActive) editor.saving = false;
  }
}

// Saves in Oracle without pushing to OGD, whatever the checkbox says.
function saveOnly() {
  editor.pushAfter = false;
  submitEditor();
}

const savedActivity = computed(() => (editor.saved ? activities.value.find((activity) => activity.id === editor.saved.id) ?? editor.saved : null));

// ---------- Roulette ----------
// Opens the Games page's Roulette on this activity, drawing from its attendees.
const router = useRouter();
const canPlayRoulette = computed(() => canView('games'));
function openRoulette(activity) {
  router.push({ path: '/games', query: { game: 'roulette', activity: String(activity.id), day: activity.startsAt ? manilaDay(new Date(activity.startsAt)) : today } });
}

// ---------- Adding attendees to an existing activity ----------

function openAddAttendees(activity) {
  addingFor.value = activity;
  addSelection.value = [];
  attendeeSearch.value = '';
  ensureMembers(activity.areaId);
}

const addCandidates = computed(() => {
  if (!addingFor.value) return [];
  const present = new Set(addingFor.value.attendees.map((attendee) => attendee.memberId).filter(Boolean));
  const query = attendeeSearch.value.trim().toLowerCase();
  return (memberCache.value[addingFor.value.areaId] ?? [])
    .filter((member) => !present.has(member.memberId))
    .filter((member) => !query || `${member.name} ${member.memberId} ${member.area}`.toLowerCase().includes(query))
    .slice(0, 300);
});

async function confirmAddAttendees() {
  const activity = addingFor.value;
  if (!activity || !addSelection.value.length) return;
  if (!online.value) {
    await queueAttendance(activity, { add: addSelection.value });
    addingFor.value = null;
    return;
  }
  try {
    const updated = await updateActivityAttendees(activity.id, { add: addSelection.value });
    replaceActivity(updated);
    addingFor.value = null;
    // Added in Oracle means added in OGD too, when the activity is there.
    if (!holdPushes.value && updated.isInOgd && updated.pendingInOgd) sendAttendees(updated);
  } catch (error) {
    if (isNetworkError(error)) await queueAttendance(activity, { add: addSelection.value });
    else actionErrors.value = { ...actionErrors.value, [activity.id]: error.message };
    addingFor.value = null;
  }
}

// ---------- Copying attendees into other activities ----------

const copyingFrom = ref(null);
const copyTargets = ref([]);
const copySearch = ref('');
const copyState = reactive({ status: 'idle', message: '' });

function openCopyAttendees(activity) {
  copyingFrom.value = activity;
  copyTargets.value = [];
  copySearch.value = '';
  Object.assign(copyState, { status: 'idle', message: '' });
}

// Members the activity lists with a Member ID; others cannot be copied.
const copyableCount = computed(() => new Set((copyingFrom.value?.attendees ?? []).map((attendee) => attendee.memberId).filter(Boolean)).size);

// Every other activity loaded for the chosen dates, newest first.
const copyCandidates = computed(() => {
  if (!copyingFrom.value) return [];
  const query = copySearch.value.trim().toLowerCase();
  return activities.value
    .filter((activity) => activity.id !== copyingFrom.value.id)
    .filter((activity) => !query || `${activity.name} ${activity.activityType ?? ''} ${chapterById.value.get(activity.areaId)?.chapter ?? ''}`.toLowerCase().includes(query));
});

async function confirmCopyAttendees() {
  const source = copyingFrom.value;
  if (!source || !copyTargets.value.length) return;
  Object.assign(copyState, { status: 'saving', message: '' });
  try {
    const result = await copyActivityAttendees(source.id, copyTargets.value);
    result.results.forEach(({ activity }) => replaceActivity(activity));
    const added = result.results.reduce((sum, item) => sum + item.added, 0);
    const notes = [];
    if (result.skippedNoId) notes.push(`${result.skippedNoId} without a Member ID`);
    if (result.notInMembers) notes.push(`${result.notInMembers} not in Oracle's members`);
    const message = `Added ${added} attendee entr${added === 1 ? 'y' : 'ies'} across ${result.results.length} activit${result.results.length === 1 ? 'y' : 'ies'}; anyone already listed was skipped.${notes.length ? ` Not copied: ${notes.join(', ')}.` : ''}`;
    Object.assign(copyState, { status: 'done', message });
  } catch (error) {
    Object.assign(copyState, { status: 'error', message: error.message });
  }
}

// OGD sends some labels in capitals ("UNIT HEAD"); shown as "Unit Head".
function niceLabel(label) {
  const text = String(label ?? '');
  if (!/[A-Z]/.test(text) || text !== text.toUpperCase()) return text;
  return text.toLowerCase().replace(/\b([a-z])/g, (letter) => letter.toUpperCase()).replace(/\b(Ogd|Clp|Cfc|Id|Msg|Hold|Sold|Sfc|Kfc|Yfc)\b/g, (word) => word.toUpperCase());
}

// OGD's "Attendees" checkboxes: which roles the activity is open to. OGD
// returns each ticked role as its own detail ("UNIT HEAD": "Yes"); they are
// shown together as one set of ticked boxes, in OGD's order.
const ATTENDEE_ROLES = [
  'AREA DIRECTOR', 'CHAPTER HEAD', 'CHAPTER LEADER', 'CLUSTER HEAD', 'CLUSTER LEADER', 'IM COUNTRY HEAD',
  'FAMIN HOUSEHOLD HEAD', 'FAMIN HOUSEHOLD LEADER', 'HOUSEHOLD HEAD', 'HOUSEHOLD LEADER', 'MEMBER',
  'SECTOR HEAD', 'SECTOR LEADER', 'UNIT HEAD', 'UNIT LEADER',
];
const ROLE_SET = new Set(ATTENDEE_ROLES);
const isRole = (label) => ROLE_SET.has(String(label).trim().toUpperCase());
const isRoleList = (value) => Array.isArray(value) && value.length > 0 && value.every(isRole);

function detailEntries(activity) {
  return Object.entries(activity.details ?? {}).filter(([label, value]) => value && !isRole(label));
}
function fieldEntries(activity) {
  return Object.entries(activity.ogdFields ?? {}).filter(([, value]) => !isRoleList(value));
}
// null when OGD gave no roles for this activity.
function attendeeRoles(activity) {
  const ticked = new Set();
  for (const [label, value] of Object.entries(activity.details ?? {})) {
    if (isRole(label) && /^(yes|true|1|on|checked)$/i.test(String(value).trim())) ticked.add(label.trim().toUpperCase());
  }
  for (const value of Object.values(activity.ogdFields ?? {})) if (isRoleList(value)) value.forEach((role) => ticked.add(String(role).trim().toUpperCase()));
  return ticked.size ? ticked : null;
}

onMounted(() => {
  load();
  window.addEventListener('oracle-outbox-synced', onOutboxSynced);
  window.addEventListener('online', onBackOnline);
});
onBeforeUnmount(() => {
  isActive = false;
  window.removeEventListener('oracle-outbox-synced', onOutboxSynced);
  window.removeEventListener('online', onBackOnline);
  if (progressTimer) clearInterval(progressTimer);
});
</script>

<template>
  <div class="page">
    <PageHead title="Activities" subtitle="Every chapter activity from OGD with its attendees, plus new activities you create here and push to OGD.">
      <button v-if="loadState.status === 'success' && chapters.length" class="btn" :disabled="!readyCount || isBusy" @click="syncAll">
        <RefreshCw :size="14" />{{ isSyncingAll ? 'Syncing…' : 'Sync from OGD' }}
      </button>
      <button v-if="loadState.status === 'success' && chapters.length" class="btn btn-primary" @click="openNew"><CalendarPlus :size="14" />New Activity</button>
    </PageHead>

    <div v-if="!online || offlineCopy" class="offline-note" role="status">
      <strong>{{ online ? 'Showing activities saved on this device.' : "You're offline." }}</strong>
      <span>{{ offlineCopy ? `Saved list from ${offlineCopy.from} to ${offlineCopy.to}.` : '' }} You can still add and remove attendees; they sync when the connection returns. Creating, syncing and pushing activities need internet.</span>
    </div>

    <div class="controls">
      <label class="field date"><span class="field-label">From</span><input v-model="range.from" type="date" class="input" :max="range.to" :disabled="isBusy" @change="applyRange" /></label>
      <label class="field date"><span class="field-label">Until</span><input v-model="range.to" type="date" class="input" :min="range.from" :disabled="isBusy" @change="applyRange" /></label>
      <div class="presets">
        <button v-for="preset in PRESETS" :key="preset.label" class="btn btn-sm" :disabled="isBusy" @click="applyPreset(preset)">{{ preset.label }}</button>
      </div>
      <p v-if="isBusy" class="muted small busy-note">Dates are locked while syncing from OGD. They unlock when it finishes.</p>
    </div>
    <label class="row gap check hold-toggle"><input v-model="holdPushes" type="checkbox" />
      <span>Save in Oracle only <span class="muted small">(don't push to OGD automatically; the Push buttons still work)</span></span>
    </label>
    <p v-if="holdPushes" class="notice" role="status">OGD pushes are on hold on this device. New and edited activities and added attendees are saved in Oracle only; nothing is sent to OGD unless you click a Push button. Untick "Save in Oracle only" to go back to normal.</p>

    <p class="muted small range-note">Showing activities that start from {{ range.from }} until {{ range.to }}. Sync from OGD reads the same range.</p>

    <p v-if="isBusy" class="notice">{{ isSingle ? 'Oracle' : 'Each chapter' }} signs in to OGD and opens every activity in the range for its details and attendees, which can take a few minutes. Keep this page open until it finishes.</p>

    <!-- A Chapter Head or MSG has one chapter: its sync status in one line instead of a Chapters table. -->
    <template v-if="isSingle">
      <LoadingBlock v-if="loadState.status === 'loading'" />
      <div v-else-if="loadState.status === 'error'" class="stack">
        <p class="text-danger">{{ loadState.message }}</p>
        <div><button class="btn btn-sm" @click="load">Try again</button></div>
      </div>
      <p v-else-if="!onlyChapter" class="muted small">No chapter is assigned to your account yet.</p>
      <div v-else class="sync-line">
        <span class="pill" :class="syncStatus(onlyChapter).tone">{{ syncStatus(onlyChapter).label }}</span>
        <span v-if="onlyChapter.sync && !runningIds.has(onlyChapter.areaId)" class="muted small">Last synced {{ formatDateTime(onlyChapter.sync.syncedAt) }} · {{ onlyChapter.sync.from }} to {{ onlyChapter.sync.to }}</span>
        <span v-if="!onlyChapter.isReady" class="muted small">Save your Members Portal login and Gmail under OGD Accounts first.</span>
        <p v-if="onlyChapter.sync?.status === 'failed' && FAILURE_MESSAGES[onlyChapter.sync.failureCode]" class="small text-danger full">{{ FAILURE_MESSAGES[onlyChapter.sync.failureCode] }}</p>
        <p v-if="onlyChapter.sync?.statusDetail" class="muted tiny detail full">{{ onlyChapter.sync.statusDetail }}</p>
        <p v-if="rowErrors[onlyChapter.areaId]" class="small text-danger full">{{ rowErrors[onlyChapter.areaId] }}</p>
      </div>
    </template>

    <section v-else class="card">
      <div class="card-pad section-head"><h2 class="section-title">Chapters</h2></div>
      <LoadingBlock v-if="loadState.status === 'loading'" />
      <div v-else-if="loadState.status === 'error'" class="card-pad stack">
        <p class="text-danger">{{ loadState.message }}</p>
        <div><button class="btn btn-sm" @click="load">Try again</button></div>
      </div>
      <DataTable v-else :columns="chapterColumns" :rows="chapters" row-key="areaId" :initial-sort="{ key: 'chapter', ascending: true }" empty-text="No chapters are assigned to your account yet.">
        <template #cell-sector="{ value }">{{ value || '—' }}</template>
        <template #cell-chapter="{ value }"><span class="strong">{{ value }}</span></template>
        <template #cell-sync="{ row }">
          <div class="status">
            <span class="pill" :class="syncStatus(row).tone">{{ syncStatus(row).label }}</span>
            <p v-if="row.sync && !runningIds.has(row.areaId)" class="muted tiny">{{ formatDateTime(row.sync.syncedAt) }}</p>
            <p v-if="row.sync?.status === 'failed' && FAILURE_MESSAGES[row.sync.failureCode]" class="small text-danger">{{ FAILURE_MESSAGES[row.sync.failureCode] }}</p>
            <p v-if="row.sync?.statusDetail" class="muted tiny detail">{{ row.sync.statusDetail }}</p>
            <p v-if="rowErrors[row.areaId]" class="small text-danger">{{ rowErrors[row.areaId] }}</p>
          </div>
        </template>
        <template #cell-range="{ row }"><span class="nowrap">{{ row.sync ? `${row.sync.from} to ${row.sync.to}` : '—' }}</span></template>
        <template #cell-actions="{ row }">
          <button v-if="row.isReady && !runningIds.has(row.areaId) && !isSyncingAll" class="link-btn" @click="syncChapter(row.areaId)"><RefreshCw :size="13" />Sync</button>
          <span v-else-if="!row.isReady" class="muted tiny">Save its Members Portal login and Gmail under OGD Accounts first.</span>
        </template>
      </DataTable>
    </section>

    <section v-if="loadState.status === 'success' && chapters.length" class="card card-pad stack">
      <div class="section-head sub">
        <div>
          <h2 class="section-title">OGD New Activity form</h2>
          <p class="muted small">Oracle opens OGD's New Activity form, tries every Type to see which extra fields each one asks for (like Formation), and saves them here. Nothing is saved in OGD.</p>
        </div>
        <div class="row gap">
          <select v-if="chapters.filter((row) => row.isReady).length > 1" v-model.number="formChapterId" class="select select-sm" :disabled="isReadingForm">
            <option v-for="row in chapters.filter((entry) => entry.isReady)" :key="row.areaId" :value="row.areaId">{{ row.chapter }}</option>
          </select>
          <button class="btn btn-sm" :disabled="isReadingForm || !readyCount" @click="readForm"><RefreshCw :size="13" />{{ isReadingForm ? 'Reading OGD form…' : (ogdForm ? 'Read again' : 'Read form from OGD') }}</button>
        </div>
      </div>
      <p v-if="isReadingForm" class="notice">Signing in to OGD and trying each Type on the New Activity form. This takes a minute or two; keep this page open.</p>
      <p v-if="formError" class="small text-danger">{{ formError }}</p>
      <template v-if="formChapterId && chapterById.get(formChapterId)?.formRead?.status === 'failed' && !isReadingForm">
        <p class="small text-danger">{{ FAILURE_MESSAGES[chapterById.get(formChapterId).formRead.failureCode] || 'Reading the form failed.' }}</p>
        <p v-if="chapterById.get(formChapterId).formRead.statusDetail" class="muted tiny detail wide">{{ chapterById.get(formChapterId).formRead.statusDetail }}</p>
      </template>
      <template v-if="ogdForm">
        <p class="small">Read {{ formatDateTime(ogdForm.capturedAt) }}<template v-if="formSummary.chapter"> from {{ formSummary.chapter }}</template>: {{ formSummary.types }} types, {{ formSummary.withExtras }} with extra fields.<template v-if="ogdForm.isPartial"> Not every choice fit in one run; read it again for the rest.</template></p>
        <p v-if="formChapterId && chapterById.get(formChapterId)?.formRead?.statusDetail && chapterById.get(formChapterId)?.formRead?.status === 'read'" class="muted tiny detail wide">{{ chapterById.get(formChapterId).formRead.statusDetail }}</p>
        <div><button class="link-btn" @click="showFormFields = !showFormFields">{{ showFormFields ? 'Hide fields' : 'Show fields' }}</button></div>
        <div v-if="showFormFields" class="form-fields stack">
          <div>
            <p class="field-label">Always on the form</p>
            <p class="small">{{ ogdForm.fields.map((field) => field.label + (field.required ? ' *' : '')).join(' · ') }}</p>
          </div>
          <div v-for="(fields, key) in ogdForm.dependents" :key="key">
            <p class="field-label">{{ key.replaceAll('::', ' = ').replaceAll(' >> ', ', then ') }}</p>
            <p class="small">{{ fields.map((field) => `${field.label}${field.options?.length ? ` (${choicesOf(field).map((option) => option.text).slice(0, 12).join(', ')}${choicesOf(field).length > 12 ? ', …' : ''})` : ''}`).join(' · ') }}</p>
          </div>
          <p v-if="!Object.keys(ogdForm.dependents ?? {}).length" class="muted small">No Type brought extra fields.</p>
        </div>
      </template>
      <p v-else-if="!isReadingForm" class="muted small">Not read yet. Until it is, New Activity offers the usual types and no extra fields.</p>
    </section>

    <section v-if="loadState.status === 'success'" class="card">
      <div class="card-pad section-head">
        <h2 class="section-title">Activities ({{ totals.activities }}) · {{ totals.attendance }} attendance · {{ totals.members }} members</h2>
        <div class="row gap">
          <button class="btn btn-sm" :disabled="!visibleActivities.length" @click="exportActivities"><Download :size="14" />Activities CSV</button>
          <button class="btn btn-sm" :disabled="!visibleActivities.length" @click="exportAttendees()"><Download :size="14" />Attendees CSV</button>
        </div>
      </div>
      <div class="card-pad filters">
        <SearchInput v-model="search" placeholder="Search activity, venue, leader or attendee..." />
        <select v-if="chapters.length > 1" v-model="chapterFilter" class="select" aria-label="Chapter">
          <option value="">All chapters</option>
          <option v-for="row in chapters" :key="row.areaId" :value="String(row.areaId)">{{ row.chapter }}</option>
        </select>
        <select v-model="typeFilter" class="select" aria-label="Type">
          <option value="">All types</option>
          <option v-for="type in typeOptions" :key="type" :value="type">{{ type }}</option>
        </select>
      </div>
      <DataTable
        :columns="activityColumns" :rows="visibleActivities" row-key="id" clickable :expanded-key="expandedId" :row-tone="(row) => statusOf(row).tone || 'info'"
        :initial-sort="{ key: 'startsAt', ascending: false }"
        :empty-text="activities.length ? 'No activities match your filters.' : 'No activities in this range yet. Sync from OGD, or create one.'"
        @row-click="(row) => (expandedId = expandedId === row.id ? null : row.id)"
      >
        <template #cell-name="{ row }"><span class="strong link-like">{{ row.name }}</span></template>
        <template #cell-startsAt="{ row }"><span class="nowrap">{{ formatWhen(row.startsAt) }}</span></template>
        <template #cell-endsAt="{ row }"><span class="nowrap">{{ formatWhen(row.endsAt) }}</span></template>
        <template #cell-attendance="{ row }"><span class="nowrap">{{ attendeeCount(row) }} member{{ attendeeCount(row) === 1 ? '' : 's' }}</span></template>
        <template #cell-status="{ row }">
          <span class="pill" :class="statusOf(row).tone">{{ statusOf(row).label }}</span>
          <span v-if="sendingIds.has(row.id)" class="pill info tiny-pill">adding attendees…</span>
          <span v-else-if="row.pendingInOgd" class="pill warning tiny-pill" :title="`${row.pendingInOgd} attendee(s) not in OGD yet`">{{ row.pendingInOgd }} not in OGD</span>
        </template>
        <template #expanded="{ row }">
          <div class="expanded stack" @click.stop>
            <div class="detail-grid">
              <div><span class="muted tiny">Chapter</span><p>{{ chapterById.get(row.areaId)?.chapter ?? '—' }}</p></div>
              <div v-if="row.description"><span class="muted tiny">Description</span><p>{{ row.description }}</p></div>
              <div v-for="[label, value] in fieldEntries(row)" :key="`f-${label}`"><span class="muted tiny">{{ niceLabel(baseTitle(label)) }}</span><p>{{ Array.isArray(value) ? (value.length ? value.join(', ') : 'None (open to all)') : (value === true ? 'Yes' : value === false ? 'No' : value) }}</p></div>
              <div v-for="[label, value] in detailEntries(row)" :key="label"><span class="muted tiny">{{ niceLabel(label) }}</span><p>{{ value }}</p></div>
              <div v-if="row.syncedAt"><span class="muted tiny">Read from OGD</span><p>{{ formatDateTime(row.syncedAt) }}</p></div>
            </div>
            <section v-if="attendeeRoles(row)" class="roles" aria-label="Who can attend">
              <p class="roles-title">Attendees <span class="muted">· {{ attendeeRoles(row).size }} of {{ ATTENDEE_ROLES.length }} roles</span></p>
              <div class="roles-grid">
                <div v-for="role in ATTENDEE_ROLES" :key="role" class="role" :class="{ on: attendeeRoles(row).has(role) }" role="checkbox" :aria-checked="attendeeRoles(row).has(role)" aria-readonly="true">
                  <span class="box"><Check v-if="attendeeRoles(row).has(role)" :size="12" :stroke-width="3" /></span>
                  <span>{{ niceLabel(role) }}</span>
                </div>
              </div>
            </section>

            <div class="links">
              <section class="lk">
                <div class="lk-head">
                  <span class="lk-icon"><Link2 :size="16" /></span>
                  <div class="lk-text"><p class="lk-title">Attendance link</p><p class="lk-sub">For members: they open it, enter their Member ID and last name, and are added.</p></div>
                </div>
                <code class="lk-url">{{ attendanceLink(row) }}</code>
                <div class="lk-actions">
                  <button class="btn btn-sm" @click="copy(attendanceLink(row), `a${row.id}`)"><component :is="copied === `a${row.id}` ? Check : Copy" :size="13" />{{ copied === `a${row.id}` ? 'Copied' : 'Copy Link' }}</button>
                </div>
              </section>
              <section v-if="row.scanKey" class="lk">
                <div class="lk-head">
                  <span class="lk-icon scan"><QrCode :size="16" /></span>
                  <div class="lk-text"><p class="lk-title">Attendance scanner</p><p class="lk-sub">For the person taking attendance: they scan this QR, then scan members' ID QR codes or type their Member ID.</p></div>
                </div>
                <div class="qr-kind" role="radiogroup" aria-label="QR code validity">
                  <button type="button" role="radio" :aria-checked="qrKindOf(row) === 'event'" :class="{ on: qrKindOf(row) === 'event' }" :disabled="!row.scanKeyEvent" @click="qrKinds[row.id] = 'event'"><Clock :size="13" />Until event ends</button>
                  <button type="button" role="radio" :aria-checked="qrKindOf(row) === 'unlimited'" :class="{ on: qrKindOf(row) === 'unlimited' }" @click="qrKinds[row.id] = 'unlimited'"><InfinityIcon :size="13" />No time limit</button>
                </div>
                <p class="lk-sub" :class="{ 'text-danger': qrKindOf(row) === 'event' && hasEnded(row) }">{{ qrKindNote(row) }}</p>
                <div class="lk-actions">
                  <button class="btn btn-sm btn-primary" @click="qrActivity = row"><QrCode :size="13" />Show QR</button>
                  <button class="btn btn-sm" :disabled="isSavingQr" @click="downloadScannerQr(row)"><Download :size="13" />Download</button>
                  <button class="btn btn-sm" :disabled="isSavingQr" @click="emailScannerQr(row)"><Mail :size="13" />Email</button>
                </div>
              </section>
              <section v-if="row.ogdUrl" class="lk">
                <div class="lk-head">
                  <span class="lk-icon ogd"><ExternalLink :size="16" /></span>
                  <div class="lk-text"><p class="lk-title">OGD link</p><p class="lk-sub">This activity in OGD. Opening it needs the chapter's Members Portal login.</p></div>
                </div>
                <code class="lk-url">{{ row.ogdUrl }}</code>
                <div class="lk-actions">
                  <button class="btn btn-sm" @click="copy(row.ogdUrl, `o${row.id}`)"><component :is="copied === `o${row.id}` ? Check : Copy" :size="13" />{{ copied === `o${row.id}` ? 'Copied' : 'Copy Link' }}</button>
                  <a class="btn btn-sm" :href="row.ogdUrl" target="_blank" rel="noopener"><ExternalLink :size="13" />Open</a>
                </div>
              </section>
            </div>

            <div v-if="row.source === 'oracle'" class="stack">
              <p v-if="row.pushStatus === 'failed' && !pushingIds.has(row.id)" class="small text-danger">{{ FAILURE_MESSAGES[row.pushFailureCode] || 'The push to OGD failed.' }}</p>
              <p v-if="row.pushDetail" class="muted tiny detail wide">{{ row.pushDetail }}</p>
              <div class="row gap">
                <button v-if="row.pushStatus !== 'pushed'" class="btn btn-sm btn-primary" :disabled="pushingIds.has(row.id) || !chapterById.get(row.areaId)?.isReady" @click="push(row)">
                  <Send :size="13" />{{ pushingIds.has(row.id) ? 'Pushing to OGD…' : (row.pushStatus === 'failed' ? 'Try push again' : 'Push to OGD') }}
                </button>
                <button v-if="row.pushStatus !== 'pushed'" class="btn btn-sm" :disabled="pushingIds.has(row.id)" @click="openEdit(row)"><Pencil :size="13" />Edit</button>
                <button v-if="row.pushStatus !== 'pushed'" class="btn btn-sm danger" :disabled="pushingIds.has(row.id)" @click="remove(row)"><Trash2 :size="13" />Delete</button>
              </div>
              <PushProgress v-if="progressOf('activity', row)" :view="progressOf('activity', row)" note="Creating the activity in OGD. Its attendees follow right after." />
            </div>
            <div class="row gap"><button class="btn btn-sm" @click="openDuplicate(row)"><CopyPlus :size="13" />Duplicate</button><span class="muted tiny">A new activity with the same details and attendees; change the title, type and dates.</span></div>
            <p v-if="actionErrors[row.id]" class="small text-danger">{{ actionErrors[row.id] }}</p>

            <div class="section-head sub">
              <h3 class="section-title small-title">Attendees ({{ row.attendees.length }}<template v-if="row.attendanceCount && row.attendanceCount !== row.attendees.length"> listed, OGD counts {{ row.attendanceCount }}</template>)</h3>
              <div class="row gap">
                <button v-if="row.isInOgd && (row.pendingInOgd || sendingIds.has(row.id))" class="btn btn-sm btn-primary" :disabled="sendingIds.has(row.id) || !chapterById.get(row.areaId)?.isReady" @click="sendAttendees(row)">
                  <Send :size="13" />{{ sendingIds.has(row.id) ? 'Adding in OGD…' : `Add ${row.pendingInOgd} to OGD` }}
                </button>
                <button class="btn btn-sm" @click="openAddAttendees(row)"><UserPlus :size="13" />Add attendees</button>
                <button class="btn btn-sm" :disabled="!row.attendees.some((attendee) => attendee.memberId)" title="Copy these attendees into other activities" @click="openCopyAttendees(row)"><Users :size="13" />Copy to…</button>
                <button class="btn btn-sm" :disabled="!row.attendees.length" @click="exportAttendees([row])"><Download :size="13" />CSV</button>
                <button v-if="canPlayRoulette" class="btn btn-sm" :disabled="!row.attendees.length" title="Draw names from these attendees on a roulette wheel" @click="openRoulette(row)"><Disc3 :size="13" />Roulette</button>
              </div>
            </div>
            <PushProgress v-if="sendingIds.has(row.id) && progressOf('attendees', row)" :view="progressOf('attendees', row)" note="Adding the attendees to this activity in OGD. Keep this page open." />
            <template v-else-if="row.attendeePushStatus && row.attendeePushStatus !== 'pushing'">
              <p v-if="row.attendeePushStatus === 'pushed'" class="small text-success">Attendees added in OGD {{ formatDateTime(row.attendeesPushedAt) }}.</p>
              <p v-else class="small text-danger">{{ FAILURE_MESSAGES[row.attendeePushFailureCode] || 'Some attendees could not be added in OGD.' }}<template v-if="row.pendingInOgd"> Use "Add {{ row.pendingInOgd }} to OGD" to try again.</template></p>
              <p v-if="row.attendeePushDetail" class="muted tiny detail wide">{{ row.attendeePushDetail }}</p>
            </template>
            <p v-if="row.isInOgd && row.pendingInOgd && !chapterById.get(row.areaId)?.isReady" class="muted tiny">This chapter needs its Members Portal login before attendees can be added in OGD.</p>
            <div v-if="row.attendees.length" class="table-scroll">
              <table class="mini mcards">
                <thead><tr><th>#</th><th>Name</th><th>Member ID</th><th>Area</th><th>Service</th><th>Added by</th><th>In OGD</th><th></th></tr></thead>
                <tbody>
                  <tr v-for="(attendee, index) in row.attendees" :key="attendeeKey(attendee)">
                    <td class="mc-hide">{{ index + 1 }}</td>
                    <td class="strong mc-title">{{ attendee.name }}<span v-if="!attendee.matched" class="pill warning tiny-pill" title="Not found in Oracle's members list">not in members</span></td>
                    <td class="nowrap" data-label="Member ID"><span class="mc-v">{{ attendee.memberId || '—' }}</span></td>
                    <td data-label="Area"><span class="mc-v">{{ attendee.area || '—' }}</span></td>
                    <td data-label="Service"><span class="mc-v">{{ attendee.service || '—' }}</span></td>
                    <td data-label="Added by"><span class="mc-v">{{ SOURCE_LABELS[attendee.source] ?? attendee.source }}</span></td>
                    <td data-label="In OGD"><span class="mc-v"><span class="pill tiny-pill" :class="ogdStateOf(row, attendee).tone" :title="attendee.ogdNote || ''">{{ ogdStateOf(row, attendee).label }}</span></span></td>
                    <td class="mc-corner"><button v-if="attendee.source !== 'ogd' && attendee.ogd !== 'added'" class="icon-btn" aria-label="Remove attendee" @click="removeAttendee(row, attendee)"><X :size="14" /></button></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-else class="muted small">{{ row.source === 'ogd' ? 'No attendees were read from OGD for this activity yet. Sync again to fetch them.' : 'No attendees yet. Share the attendance link or add them here.' }}</p>
          </div>
        </template>
      </DataTable>
    </section>

    <AppModal v-if="qrActivity" title="Attendance Scanner QR" :subtitle="qrCaption(qrActivity)" :width="520" @close="qrActivity = null">
      <div class="qr-card">
        <div class="qr" role="img" :aria-label="`Attendance scanner QR code for ${qrActivity.name}`" v-html="qrImage" />
        <ol class="qr-steps small">
          <li>The person taking attendance scans this QR code with their phone camera (or opens the link on a computer with a camera).</li>
          <li>The attendance page opens for this activity with two options: <strong>Scan QR</strong> or <strong>Type ID</strong>.</li>
          <li>They scan each member's ID QR code, or type the Member ID. The member is added to this activity's attendees; only the Member ID is needed.</li>
        </ol>
      </div>
      <div class="qr-kind" role="radiogroup" aria-label="QR code validity">
        <button type="button" role="radio" :aria-checked="qrKindOf(qrActivity) === 'event'" :class="{ on: qrKindOf(qrActivity) === 'event' }" :disabled="!qrActivity.scanKeyEvent" @click="qrKinds[qrActivity.id] = 'event'"><Clock :size="13" />Until event ends</button>
        <button type="button" role="radio" :aria-checked="qrKindOf(qrActivity) === 'unlimited'" :class="{ on: qrKindOf(qrActivity) === 'unlimited' }" @click="qrKinds[qrActivity.id] = 'unlimited'"><InfinityIcon :size="13" />No time limit</button>
      </div>
      <p class="small" :class="qrKindOf(qrActivity) === 'event' && hasEnded(qrActivity) ? 'text-danger' : 'muted'">{{ qrKindNote(qrActivity) }}</p>
      <p class="muted tiny">Give this QR code only to the people taking attendance: anyone with it can add members to this activity. Members checking themselves in use the attendance link instead.</p>
      <template #footer>
        <button class="btn" @click="copy(scannerLink(qrActivity), 'scan-link')"><component :is="copied === 'scan-link' ? Check : Copy" :size="14" />{{ copied === 'scan-link' ? 'Copied' : 'Copy Link' }}</button>
        <a class="btn" :href="scannerLink(qrActivity)" target="_blank" rel="noopener"><ExternalLink :size="14" />Open Scanner</a>
        <button class="btn" :disabled="isSavingQr" @click="emailScannerQr(qrActivity)"><Mail :size="14" />Email QR</button>
        <button class="btn btn-primary" :disabled="isSavingQr" @click="downloadScannerQr(qrActivity)"><Download :size="14" />Download QR</button>
      </template>
    </AppModal>

    <AppModal v-if="editor.open" :title="editor.saved ? 'Activity saved' : (editor.form.id ? 'Edit Activity' : (editor.copiedFrom ? 'Duplicate Activity' : 'New Activity'))" :width="720" :locked="editor.saving" @close="editor.open = false">
      <div v-if="savedActivity" class="stack">
        <p><span class="strong">{{ savedActivity.name }}</span> · {{ formatWhen(savedActivity.startsAt) }}</p>
        <div class="links">
            <section class="lk">
              <div class="lk-head">
                <span class="lk-icon"><Link2 :size="16" /></span>
                <div class="lk-text"><p class="lk-title">Attendance link</p><p class="lk-sub">For members: they open it, enter their Member ID and last name, and are added.</p></div>
              </div>
              <code class="lk-url">{{ attendanceLink(savedActivity) }}</code>
              <div class="lk-actions">
                <button class="btn btn-sm" @click="copy(attendanceLink(savedActivity), 'saved-a')"><component :is="copied === 'saved-a' ? Check : Copy" :size="13" />{{ copied === 'saved-a' ? 'Copied' : 'Copy Link' }}</button>
              </div>
            </section>
            <section v-if="savedActivity.scanKey" class="lk">
              <div class="lk-head">
                <span class="lk-icon scan"><QrCode :size="16" /></span>
                <div class="lk-text"><p class="lk-title">Attendance scanner</p><p class="lk-sub">For the person taking attendance: they scan this QR, then scan members' ID QR codes or type their Member ID.</p></div>
              </div>
              <div class="qr-kind" role="radiogroup" aria-label="QR code validity">
                <button type="button" role="radio" :aria-checked="qrKindOf(savedActivity) === 'event'" :class="{ on: qrKindOf(savedActivity) === 'event' }" :disabled="!savedActivity.scanKeyEvent" @click="qrKinds[savedActivity.id] = 'event'"><Clock :size="13" />Until event ends</button>
                <button type="button" role="radio" :aria-checked="qrKindOf(savedActivity) === 'unlimited'" :class="{ on: qrKindOf(savedActivity) === 'unlimited' }" @click="qrKinds[savedActivity.id] = 'unlimited'"><InfinityIcon :size="13" />No time limit</button>
              </div>
              <p class="lk-sub" :class="{ 'text-danger': qrKindOf(savedActivity) === 'event' && hasEnded(savedActivity) }">{{ qrKindNote(savedActivity) }}</p>
              <div class="lk-actions">
                <button class="btn btn-sm btn-primary" @click="qrActivity = savedActivity"><QrCode :size="13" />Show QR</button>
                <button class="btn btn-sm" :disabled="isSavingQr" @click="emailScannerQr(savedActivity)"><Mail :size="13" />Email</button>
              </div>
            </section>
            <section v-if="savedActivity.ogdUrl" class="lk">
              <div class="lk-head">
                <span class="lk-icon ogd"><ExternalLink :size="16" /></span>
                <div class="lk-text"><p class="lk-title">OGD link</p><p class="lk-sub">This activity in OGD. Opening it needs the chapter's Members Portal login.</p></div>
              </div>
              <code class="lk-url">{{ savedActivity.ogdUrl }}</code>
              <div class="lk-actions">
                <button class="btn btn-sm" @click="copy(savedActivity.ogdUrl, 'saved-o')"><component :is="copied === 'saved-o' ? Check : Copy" :size="13" />{{ copied === 'saved-o' ? 'Copied' : 'Copy Link' }}</button>
                <a class="btn btn-sm" :href="savedActivity.ogdUrl" target="_blank" rel="noopener"><ExternalLink :size="13" />Open</a>
              </div>
            </section>
          </div>
        <PushProgress v-if="pushingIds.has(savedActivity.id) && progressOf('activity', savedActivity)" :view="progressOf('activity', savedActivity)" note="Creating the activity in OGD. Keep this open." />
        <PushProgress v-if="sendingIds.has(savedActivity.id) && progressOf('attendees', savedActivity)" :view="progressOf('attendees', savedActivity)" note="Created in OGD. Now adding its attendees there; you can close this, it keeps going while this page is open." />
        <p v-else-if="savedActivity.pushStatus === 'pushed'" class="small text-success">Created in OGD. {{ savedActivity.pushDetail }}</p>
        <template v-else-if="savedActivity.pushStatus === 'failed'">
          <p class="small text-danger">{{ FAILURE_MESSAGES[savedActivity.pushFailureCode] || 'The push to OGD failed.' }} The activity is saved in Oracle; you can push it again from the list.</p>
          <p v-if="savedActivity.pushDetail" class="muted tiny detail wide">{{ savedActivity.pushDetail }}</p>
        </template>
        <p v-else-if="actionErrors[savedActivity.id]" class="small text-danger">{{ actionErrors[savedActivity.id] }}</p>
        <p v-else class="muted small">Saved in Oracle only. Use Push to OGD in the list when you're ready.</p>
      </div>
      <form v-else class="stack" @submit.prevent="submitEditor">
        <p v-if="editor.copiedFrom" class="notice">Copied from <span class="strong">{{ editor.copiedFrom.name }}</span> with {{ editor.form.attendeeIds.length }} attendee{{ editor.form.attendeeIds.length === 1 ? '' : 's' }}. Change the title, type and dates, then save.<template v-if="editor.copiedFrom.skipped"> {{ editor.copiedFrom.skipped }} attendee{{ editor.copiedFrom.skipped === 1 ? ' has' : 's have' }} no Member ID and {{ editor.copiedFrom.skipped === 1 ? 'was' : 'were' }} not copied.</template></p>
        <div class="grid2">
          <label v-if="chapters.length > 1 && !editor.form.id" class="field"><span class="field-label">Chapter</span>
            <select v-model.number="editor.form.areaId" class="select" @change="changeEditorChapter">
              <option v-for="row in chapters" :key="row.areaId" :value="row.areaId">{{ row.chapter }}</option>
            </select>
          </label>
          <label class="field span2"><span class="field-label">Activity Name *</span><input v-model="editor.form.name" class="input" maxlength="200" required placeholder="e.g. Chapter Assembly" /></label>
          <label class="field"><span class="field-label">Type</span>
            <select v-model="editor.form.activityType" class="select">
              <option value="">Choose a type…</option>
              <option v-for="type in editorTypeChoices" :key="type" :value="type">{{ type }}</option>
            </select>
          </label>
          <label class="field"><span class="field-label">Area</span>
            <select v-if="formAreaField" v-model="editor.form.areaName" class="select">
              <option value="">Choose an area…</option>
              <option v-for="option in choicesOf(formAreaField)" :key="option.value" :value="option.text">{{ option.text }}</option>
            </select>
            <select v-else v-model="editor.form.areaName" class="select">
              <option value="">Choose an area…</option>
              <option v-for="area in editorAreaChoices" :key="area" :value="area">{{ area }}</option>
            </select>
          </label>
          <div v-if="!ogdForm && editor.form.activityType" class="extra span2 stack">
            <p class="small">OGD's extra fields for {{ editor.form.activityType }} (like Formation and Talk(s)) haven't been read yet. Oracle reads them once from OGD's New Activity form and then shows them here.</p>
            <p v-if="isReadingForm" class="muted small">Reading OGD's form… this takes a few minutes. You can keep filling in the rest.</p>
            <p v-if="formError" class="small text-danger">{{ formError }}</p>
            <div><button type="button" class="btn btn-sm" :disabled="isReadingForm || !readyCount" @click="readFormFromEditor"><RefreshCw :size="13" />{{ isReadingForm ? 'Reading OGD form…' : 'Read form from OGD' }}</button></div>
          </div>
          <div v-for="field in baseChoiceFields.filter((entry) => entry.kind === 'checkboxes')" :key="`base-${field.label}`" class="extra span2">
            <div class="row gap">
              <span class="field-label grow">{{ baseTitle(field.label) }}</span>
              <button type="button" class="link-btn" @click="setAllBaseChoices(field, true)">check all</button>
              <button type="button" class="link-btn" @click="setAllBaseChoices(field, false)">uncheck all</button>
            </div>
            <div class="choice-list">
              <label v-for="option in choicesOf(field)" :key="option.text" class="row gap check">
                <input type="checkbox" :checked="baseValue(field).includes(option.text)" @change="toggleBaseChoice(field, option.text)" /><span>{{ option.text }}</span>
              </label>
            </div>
            <div class="stack">
              <label v-for="single in baseChoiceFields.filter((entry) => entry.kind === 'checkbox')" :key="single.label" class="row gap check">
                <input type="checkbox" :checked="baseValue(single) === true" @change="editor.form.ogdFields[single.label] = $event.target.checked" /><span>{{ single.label }}</span>
              </label>
            </div>
            <p class="muted tiny">When checked, the leader or member can log attendance in their Members Portal. When none are checked, it is open to all.</p>
          </div>
          <div v-if="extraFields.length" class="extra span2">
            <p class="field-label">{{ editor.form.activityType }} details (OGD asks for these)</p>
            <div class="grid2">
              <div v-for="field in extraFields" :key="field.uid" class="field" :class="{ span2: ['checkboxes', 'multiselect', 'radio', 'textarea'].includes(field.kind) }">
                <span class="field-label">{{ field.label }}<template v-if="field.required"> *</template></span>
                <select v-if="field.kind === 'select'" v-model="editor.form.ogdFields[field.label]" class="select">
                  <option :value="undefined">Choose…</option>
                  <option v-for="option in choicesOf(field)" :key="option.value" :value="option.text">{{ option.text }}</option>
                </select>
                <div v-else-if="field.kind === 'checkboxes' || field.kind === 'multiselect'" class="choice-list">
                  <label v-for="option in choicesOf(field)" :key="option.value + option.text" class="row gap check">
                    <input type="checkbox" :checked="(editor.form.ogdFields[field.label] ?? []).includes(option.text)" @change="toggleExtraChoice(field.label, option.text)" /><span>{{ option.text }}</span>
                  </label>
                </div>
                <div v-else-if="field.kind === 'radio'" class="choice-list">
                  <label v-for="option in field.options" :key="option.value + option.text" class="row gap check">
                    <input v-model="editor.form.ogdFields[field.label]" type="radio" :value="option.text" /><span>{{ option.text }}</span>
                  </label>
                </div>
                <label v-else-if="field.kind === 'checkbox'" class="row gap check"><input v-model="editor.form.ogdFields[field.label]" type="checkbox" /><span>Yes</span></label>
                <textarea v-else-if="field.kind === 'textarea'" v-model="editor.form.ogdFields[field.label]" class="input" rows="2" />
                <input v-else v-model="editor.form.ogdFields[field.label]" class="input" :type="['date', 'number', 'time'].includes(field.kind) ? field.kind : 'text'" />
              </div>
            </div>
          </div>
          <label class="field"><span class="field-label">Start *</span><input v-model="editor.form.start" type="datetime-local" class="input" required /></label>
          <label class="field"><span class="field-label">End</span><input v-model="editor.form.end" type="datetime-local" class="input" :min="editor.form.start" /></label>
          <label class="field"><span class="field-label">Team Leader</span>
            <input v-model="editor.form.teamLeader" class="input" list="activity-leaders" placeholder="LASTNAME, FIRSTNAME" @input="onLeaderInput" />
            <datalist id="activity-leaders"><option v-for="member in editorMembers" :key="member.memberId" :value="member.name" /></datalist>
          </label>
          <label class="field"><span class="field-label">Venue</span><input v-model="editor.form.venue" class="input" maxlength="300" /></label>
          <label class="field span2"><span class="field-label">Description</span><textarea v-model="editor.form.description" class="input" rows="2" maxlength="2000" /></label>
        </div>
        <p class="muted tiny">Times are Philippine time. Type and Area must match a choice in OGD's New Activity form for the push to work.</p>

        <div class="stack picker">
          <div class="section-head"><span class="field-label">Attendees ({{ editor.form.attendeeIds.length }} selected)</span></div>
          <SearchInput v-model="memberSearch" placeholder="Search members by name, ID or area..." />
          <LoadingBlock v-if="membersState.status === 'loading' && !editorMembers.length" variant="text" :rows="3" />
          <p v-else-if="membersState.status === 'error'" class="small text-danger">{{ membersState.message }}</p>
          <div v-else class="member-list">
            <label v-for="member in pickerMembers" :key="member.memberId" class="member-option">
              <input type="checkbox" :checked="editor.form.attendeeIds.includes(member.memberId)" @change="toggleAttendee(member.memberId)" />
              <span class="grow">{{ member.name }}</span><span class="muted tiny">{{ member.memberId }} · {{ member.area }}</span>
            </label>
            <p v-if="!pickerMembers.length" class="muted small">No members match.</p>
          </div>
          <p class="muted tiny">You can also add attendees later, or share the attendance link so members add themselves.</p>
        </div>

        <label class="row gap check"><input v-model="editor.pushAfter" type="checkbox" :disabled="!chapterById.get(editor.form.areaId)?.isReady" />
          <span>Push to OGD after saving<span v-if="!chapterById.get(editor.form.areaId)?.isReady" class="muted tiny"> (this chapter needs its Members Portal login first)</span></span>
        </label>
        <p v-if="editor.error" class="small text-danger">{{ editor.error }}</p>
      </form>
      <template #footer>
        <template v-if="savedActivity">
          <button class="btn" :disabled="pushingIds.has(savedActivity.id)" @click="editor.open = false">Done</button>
        </template>
        <template v-else>
          <button class="btn" :disabled="editor.saving" @click="editor.open = false">Cancel</button>
          <button v-if="editor.pushAfter && chapterById.get(editor.form.areaId)?.isReady" class="btn" :disabled="editor.saving" @click="saveOnly">Save Only</button>
          <button class="btn btn-primary" :disabled="editor.saving" @click="submitEditor">{{ editor.saving ? 'Saving…' : (editor.pushAfter && chapterById.get(editor.form.areaId)?.isReady ? 'Save and push to OGD' : 'Save') }}</button>
        </template>
      </template>
    </AppModal>

    <AppModal v-if="addingFor" title="Add attendees" :subtitle="addingFor.name" :width="560" @close="addingFor = null">
      <div class="stack">
        <SearchInput v-model="attendeeSearch" placeholder="Search members by name, ID or area..." />
        <LoadingBlock v-if="membersState.status === 'loading' && !memberCache[addingFor.areaId]" variant="text" :rows="3" />
        <div v-else class="member-list">
          <label v-for="member in addCandidates" :key="member.memberId" class="member-option">
            <input v-model="addSelection" type="checkbox" :value="member.memberId" />
            <span class="grow">{{ member.name }}</span><span class="muted tiny">{{ member.memberId }} · {{ member.area }}</span>
          </label>
          <p v-if="!addCandidates.length" class="muted small">No members to add.</p>
        </div>
      </div>
      <template #footer>
        <button class="btn" @click="addingFor = null">Cancel</button>
        <button class="btn btn-primary" :disabled="!addSelection.length" @click="confirmAddAttendees">Add {{ addSelection.length || '' }}</button>
      </template>
    </AppModal>

    <AppModal v-if="copyingFrom" title="Copy attendees to other activities" :subtitle="`${copyableCount} attendee(s) from ${copyingFrom.name}`" :width="600" :locked="copyState.status === 'saving'" @close="copyingFrom = null">
      <div class="stack">
        <template v-if="copyState.status !== 'done'">
          <SearchInput v-model="copySearch" placeholder="Search activities by name, type or chapter..." />
          <div class="member-list">
            <label v-for="activity in copyCandidates" :key="activity.id" class="member-option">
              <input v-model="copyTargets" type="checkbox" :value="activity.id" />
              <span class="grow">{{ activity.name }}</span>
              <span class="muted tiny">{{ formatWhen(activity.startsAt) }} · {{ activity.attendees.length }} attendee(s)</span>
            </label>
            <p v-if="!copyCandidates.length" class="muted small">No other activities in the chosen dates.</p>
          </div>
          <p class="muted tiny">Lists the activities for the dates chosen above; widen them to see more. Anyone already in an activity is skipped. Copies into an activity that is in OGD wait there until you use "Add … to OGD".</p>
        </template>
        <p v-if="copyState.status === 'done'" class="small text-success" role="status">{{ copyState.message }}</p>
        <p v-if="copyState.status === 'error'" class="small text-danger">{{ copyState.message }}</p>
      </div>
      <template #footer>
        <button class="btn" :disabled="copyState.status === 'saving'" @click="copyingFrom = null">{{ copyState.status === 'done' ? 'Close' : 'Cancel' }}</button>
        <button v-if="copyState.status !== 'done'" class="btn btn-primary" :disabled="!copyTargets.length || copyState.status === 'saving'" @click="confirmCopyAttendees">
          {{ copyState.status === 'saving' ? 'Copying…' : `Copy to ${copyTargets.length || ''} activit${copyTargets.length === 1 ? 'y' : 'ies'}` }}
        </button>
      </template>
    </AppModal>
  </div>
</template>

<style scoped>
.sync-line { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; }
.sync-line .full { flex-basis: 100%; margin: 0; }
.offline-note { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 14px; padding: 10px 14px; border-radius: var(--radius-md, 10px); background: color-mix(in srgb, #f59e0b 16%, transparent); font-size: 13px; }
.controls { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px 16px; }
.date { width: 170px; max-width: 100%; }
.busy-note { flex-basis: 100%; margin: -4px 0 0; }
/* Phones: From and Until side by side in two equal columns, presets below. */
@media (max-width: 767.98px) {
  .controls { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; align-items: end; }
  .date { width: auto; min-width: 0; }
  .presets, .busy-note { grid-column: 1 / -1; }
}
.presets { display: flex; flex-wrap: wrap; gap: 6px; padding-bottom: 2px; }
.range-note { margin: -4px 0 0; }
.hold-toggle { margin: 4px 0 0; }
.section-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding-bottom: 0; }
.section-head.sub { padding: 0; }
.section-title { font-size: 15px; font-weight: var(--fw-heading); margin: 0; }
.small-title { font-size: 14px; }
.filters { display: flex; flex-wrap: wrap; gap: 8px; padding-top: 12px; padding-bottom: 12px; }
.filters > :first-child { flex: 1 1 260px; }
.filters .select { width: auto; min-width: 150px; }
.status { text-align: left; min-width: 150px; }
.tiny { font-size: 11px; margin-top: 2px; }
.detail { max-width: 380px; max-height: 6em; overflow: auto; word-break: break-word; }
.detail.wide { max-width: none; }
.gap { gap: 8px; flex-wrap: wrap; }
.link-like { color: var(--accent); }
.expanded { padding: 12px 4px; text-align: left; cursor: default; }
.detail-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 10px 16px; }
.detail-grid p { margin: 2px 0 0; word-break: break-word; }
.roles { padding: 12px 14px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); }
.roles-title { margin: 0 0 10px; font-size: 13.5px; font-weight: 600; color: var(--ink); }
.roles-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 8px 16px; }
.role { display: flex; align-items: center; gap: 8px; font-size: 13px; line-height: 1.3; color: var(--muted); }
.role.on { color: var(--ink); font-weight: 500; }
.role .box { flex: none; width: 18px; height: 18px; border-radius: 5px; border: 1.5px solid var(--line); background: var(--surface); display: grid; place-items: center; color: #fff; }
.role.on .box { background: var(--primary); border-color: var(--primary); }
@media (max-width: 767.98px) { .roles-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 10px 12px; } }
/* Phones: one compact "Label : value" line per detail, like the cards. */
@media (max-width: 767.98px) {
  .detail-grid { grid-template-columns: minmax(0, 1fr); gap: 0; }
  .detail-grid > div { display: grid; grid-template-columns: minmax(96px, 38%) auto minmax(0, 1fr); column-gap: 8px; align-items: baseline; padding: 7px 0; border-bottom: 1px dashed var(--line); }
  .detail-grid > div:last-child { border-bottom: 0; }
  .detail-grid > div::after { content: ':'; grid-column: 2; grid-row: 1; color: var(--muted); font-weight: 600; }
  .detail-grid > div > span { grid-column: 1; grid-row: 1; font-size: 13px; font-weight: 600; line-height: 1.4; color: var(--muted); overflow-wrap: anywhere; text-transform: none; }
  .detail-grid > div > p { grid-column: 3; grid-row: 1; margin: 0; font-size: 14px; line-height: 1.4; color: var(--ink); overflow-wrap: anywhere; }
}
.links { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr)); gap: 10px; }
.lk { display: flex; flex-direction: column; gap: 10px; min-width: 0; padding: 12px 14px; background: var(--surface); border: 1px solid var(--line); border-radius: 12px; }
.lk-head { display: flex; align-items: flex-start; gap: 10px; }
.lk-icon { flex: none; width: 32px; height: 32px; border-radius: 9px; display: grid; place-items: center; background: var(--accent-soft); color: var(--primary); }
.lk-icon.scan { background: color-mix(in srgb, #16a34a 14%, transparent); color: #15803d; }
.lk-icon.ogd { background: color-mix(in srgb, #d97706 14%, transparent); color: #b45309; }
.lk-text { min-width: 0; }
.lk-title { margin: 0; font-size: 14px; font-weight: 600; color: var(--ink); }
.lk-sub { margin: 2px 0 0; font-size: 12.5px; line-height: 1.45; color: var(--muted); }
.lk-url { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 8px 10px; background: var(--surface-soft); border: 1px solid var(--line); border-radius: 8px; font-size: 12px; line-height: 1.45; color: var(--ink-2); }
.qr-kind { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; padding: 4px; border-radius: 10px; background: var(--surface-soft); border: 1px solid var(--line); }
.qr-kind button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 36px; border: 0; border-radius: 8px; background: none; font-size: 13px; font-weight: 500; color: var(--ink-2); }
.qr-kind button.on { background: var(--surface); color: var(--primary); font-weight: 600; box-shadow: 0 1px 3px rgba(15, 23, 42, 0.12); }
.qr-kind button:disabled { opacity: 0.5; }
.lk-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: auto; }
.lk-actions .btn { flex: 1 1 calc(33% - 8px); min-width: 96px; justify-content: center; min-height: 38px; }
.url { flex: 1 1 240px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; padding: 4px 8px; background: var(--surface); border-radius: 6px; }
.table-scroll { overflow-x: auto; }
.mini { width: 100%; border-collapse: collapse; font-size: 13px; }
.mini th, .mini td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); vertical-align: middle; }
.mini th { font-size: 12px; color: var(--muted); font-weight: 600; }
.tiny-pill { margin-left: 6px; font-size: 10px; padding: 1px 6px; }
.danger { color: var(--danger); }
.select-sm { width: auto; min-width: 140px; padding: 5px 8px; font-size: 13px; }
.extra { border: 1px solid var(--line); border-radius: var(--radius-sm); padding: 12px; }
.choice-list { display: flex; flex-wrap: wrap; gap: 6px 16px; }
.form-fields > div { border-top: 1px solid var(--line); padding-top: 8px; }
.grid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.span2 { grid-column: 1 / -1; }
@media (max-width: 600px) { .grid2 { grid-template-columns: 1fr; } }
.picker { border-top: 1px solid var(--line); padding-top: 12px; }
.member-list { max-height: 260px; overflow-y: auto; border: 1px solid var(--line); border-radius: var(--radius-sm); }
.member-option { display: flex; align-items: center; gap: 10px; padding: 7px 10px; border-bottom: 1px solid var(--line); cursor: pointer; font-size: 13px; }
.member-option:last-child { border-bottom: 0; }
.check { align-items: flex-start; font-size: 14px; }
.qr-card { display: flex; gap: 18px; align-items: center; flex-wrap: wrap; padding: 16px; border: 1px solid var(--line); border-radius: var(--radius-md, 10px); background: var(--surface-hover); }
.qr { width: 200px; height: 200px; flex: none; padding: 6px; background: #fff; border-radius: 10px; margin: 0 auto; }
.qr :deep(svg) { width: 100%; height: 100%; display: block; }
.qr-steps { flex: 1; min-width: 220px; margin: 0; padding-left: 18px; display: grid; gap: 6px; }
</style>
