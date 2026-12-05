import { reactive } from 'vue';
import { supabase } from './supabase';

// While an OGD run waits for the chapter's OGD login to be free: the reason
// ('cooldown' or 'running'), when the next try is, and the message. Shown by
// OgdWaitBanner; cancel() gives up waiting.
export const ogdWait = reactive({ active: false, reason: '', message: '', retryAt: 0, attempt: 0, cancel: null });

// OGD runs that find the login busy (429) wait the time the server gives and
// try again by themselves, up to MAX_WAIT_MS in all. A run still going is
// checked every RUNNING_POLL_S seconds, since it often ends early.
const MAX_WAIT_MS = 6 * 60 * 1000;
const RUNNING_POLL_S = 20;

async function send(path, options) {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error('Please sign in again.');
  const response = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` } });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    const error = new Error(payload?.error || 'The server could not complete this request.');
    error.status = response.status;
    error.retryAfter = Number(payload?.retryAfter) || null;
    error.busyReason = payload?.busyReason || '';
    throw error;
  }
  return payload;
}

function waitFor(seconds, reason, message, attempt) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(done, seconds * 1000);
    function done() {
      Object.assign(ogdWait, { active: false, cancel: null });
      resolve();
    }
    Object.assign(ogdWait, {
      active: true, reason, message, attempt, retryAt: Date.now() + seconds * 1000,
      cancel: () => {
        clearTimeout(timer);
        Object.assign(ogdWait, { active: false, cancel: null });
        reject(new Error('Stopped waiting for OGD. Try again when it is free.'));
      },
    });
  });
}

async function request(path, options = {}) {
  const waits = path.startsWith('/api/ogd/browser') && options.method === 'POST';
  const startedAt = Date.now();
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await send(path, options);
    } catch (error) {
      if (!waits || error.status !== 429 || !error.retryAfter) throw error;
      const seconds = error.busyReason === 'running' ? Math.min(error.retryAfter, RUNNING_POLL_S) : error.retryAfter + 1;
      if (Date.now() - startedAt + seconds * 1000 > MAX_WAIT_MS) throw error;
      await waitFor(seconds, error.busyReason, error.message, attempt);
    }
  }
}

export async function fetchOgdChapters(scope) {
  return (await request(`/api/ogd/chapters?scope=${encodeURIComponent(scope)}`)).chapters;
}

export function saveOgdCredential(values) {
  return request('/api/ogd/credentials', { method: 'POST', body: JSON.stringify(values) });
}

export function runOgdTestLogin(values) {
  return request('/api/ogd/browser?task=test-login', { method: 'POST', body: JSON.stringify(values) });
}

// Touches each saved OGD session so it does not time out while Oracle is open.
export function keepOgdSessionsAlive() {
  return request('/api/ogd/keepalive', { method: 'POST', body: '{}' });
}

export function syncOgdMembers(values) {
  return request('/api/ogd/browser?task=sync-members', { method: 'POST', body: JSON.stringify(values) });
}

// Returns { changes, pushProgress }.
export async function fetchOgdChanges(scope) {
  const { changes, pushProgress } = await request(`/api/ogd/changes?scope=${encodeURIComponent(scope)}`);
  return { changes, pushProgress: pushProgress ?? [] };
}

// action: 'discard' (drop from the queue) or 'revert' (also restore Oracle's old value).
export function updateOgdChanges(values) {
  return request('/api/ogd/changes', { method: 'POST', body: JSON.stringify(values) });
}

export function pushOgdChanges(values) {
  return request('/api/ogd/browser?task=push-changes', { method: 'POST', body: JSON.stringify(values) });
}

export function fetchPastoralReports() {
  return request('/api/ogd/reports');
}

export function checkPastoralReport(values) {
  return request('/api/ogd/browser?task=check-report', { method: 'POST', body: JSON.stringify(values) });
}

export function fetchCelebrants(month) {
  return request(`/api/ogd/celebrants?month=${encodeURIComponent(month)}`);
}

export function generateCelebrants(values) {
  return request('/api/ogd/browser?task=celebrants', { method: 'POST', body: JSON.stringify(values) });
}

// Leaders' 1-on-1 summary (OGD's "Leaders conducting 1 to 1 Summary Report").
// kind: 'one-on-one' or 'two-on-two' (Leaders conducting 2 on 2 Summary Report).
export function fetchOneOnOne(year, kind = 'one-on-one') {
  return request(`/api/ogd/celebrants?report=one-on-one&kind=${encodeURIComponent(kind)}&year=${encodeURIComponent(year)}`);
}

export function generateOneOnOne(values) {
  return request('/api/ogd/browser?task=one-on-one', { method: 'POST', body: JSON.stringify(values) });
}

export function fetchActivities(from, to) {
  return request(`/api/ogd/activities?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
}

// Activities with only their name, date and attendee names, for the Games page.
export function fetchGameActivities(from, to) {
  return request(`/api/ogd/activities?for=games&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
}

export async function fetchActivityMembers(areaId) {
  return (await request('/api/ogd/activities', { method: 'POST', body: JSON.stringify({ action: 'members', areaId }) })).members;
}

export async function saveActivity(activity) {
  return (await request('/api/ogd/activities', { method: 'POST', body: JSON.stringify({ action: 'save', activity }) })).activity;
}

export function deleteActivity(id) {
  return request('/api/ogd/activities', { method: 'POST', body: JSON.stringify({ action: 'delete', id }) });
}

// add: Member IDs to add; remove: attendee keys ("id:PM-..." or "name:...").
export async function updateActivityAttendees(id, { add = [], remove = [] }) {
  return (await request('/api/ogd/activities', { method: 'POST', body: JSON.stringify({ action: 'attendees', id, add, remove }) })).activity;
}

// Copies one activity's attendees (those with a Member ID) into each target.
// Returns { results: [{ activity, added, alreadyThere }], copied, skippedNoId, notInMembers }.
export function copyActivityAttendees(id, targetIds) {
  return request('/api/ogd/activities', { method: 'POST', body: JSON.stringify({ action: 'copyAttendees', id, targetIds }) });
}

export function syncActivities(values) {
  return request('/api/ogd/browser?task=sync-activities', { method: 'POST', body: JSON.stringify(values) });
}

export function pushActivity(activityId) {
  return request('/api/ogd/browser?task=push-activity', { method: 'POST', body: JSON.stringify({ activityId }) });
}

// The live progress of a push while it runs, or null.
export async function fetchActivityProgress(activityId) {
  return (await request(`/api/ogd/activities?progress=${encodeURIComponent(activityId)}`)).progress ?? null;
}

export function pushActivityAttendees(activityId) {
  return request('/api/ogd/browser?task=push-attendees', { method: 'POST', body: JSON.stringify({ activityId }) });
}

export function readActivityForm(areaId) {
  return request('/api/ogd/browser?task=read-activity-form', { method: 'POST', body: JSON.stringify({ areaId }) });
}

export const FAILURE_MESSAGES = {
  ogd_bad_credentials: 'The Members Portal did not accept this login.',
  otp_rejected: 'The emailed code was not accepted.',
  portal_ogd_missing: 'Signed in to the Members Portal, but it offers no One Global Data access for this account.',
  sso_failed: 'The Members Portal could not sign in to OGD.',
  otp_not_found: 'No OTP email reached this Gmail in time.',
  gmail_bad_password: 'Google rejected this Gmail address and App Password. Check them, or create a new App Password.',
  gmail_connection_error: 'Could not connect to Gmail. Please try again.',
  unexpected_page: 'OGD showed a page the automation does not recognize.',
  run_interrupted: 'The last login did not finish. Please try again.',
  automation_error: 'The automated browser hit an error.',
  report_page_unexpected: 'Signed in, but could not read the Pastoral Report page.',
  members_page_unexpected: 'Signed in, but could not read the Members Database list.',
  celebrants_link_missing: 'Signed in, but could not find the Celebrants page in OGD.',
  celebrants_form_unexpected: 'Signed in, but could not fill in the Celebrants form.',
  celebrants_result_unexpected: 'Signed in, but could not read the celebrant list.',
  activities_page_unexpected: 'Signed in, but could not read the Activities page in OGD.',
  activity_form_unexpected: 'Signed in, but could not fill in OGD\'s New Activity form. Nothing was saved in OGD.',
  activity_save_failed: 'OGD did not save the new activity.',
  activity_attendees_unexpected: 'Signed in, but could not add every attendee in OGD.',
  clp_page_unexpected: 'Signed in, but could not read the Evangelization (CLP) page in OGD.',
  one_on_one_link_missing: 'Signed in, but could not find the report under Reports > 1 to 1 / 2 on 2 Reports in OGD.',
  one_on_one_form_unexpected: 'Signed in, but could not fill in the Leaders conducting report form.',
  one_on_one_result_unexpected: 'Signed in, but could not read the Leaders conducting report table.',
};

// CLP Maintenance: the caller's chapters with their OGD readiness and last CLP sync.
export async function fetchClpSyncStatus() {
  return (await request('/api/ogd/browser?task=sync-clp', { method: 'POST', body: JSON.stringify({ action: 'status' }) })).chapters;
}

// Reads a chapter's CLPs from OGD's Evangelization page into CLP Maintenance.
export function syncClps(areaId) {
  return request('/api/ogd/browser?task=sync-clp', { method: 'POST', body: JSON.stringify({ areaId }) });
}

// Reports by email: the caller's own Gmail senders (saved on OGD Accounts),
// and sending an exported file from one of them.
export function fetchEmailSenders() {
  return request('/api/email-report');
}

export function sendReportEmail(values) {
  return request('/api/email-report', { method: 'POST', body: JSON.stringify(values) });
}
