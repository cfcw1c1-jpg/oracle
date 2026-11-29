import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HttpError } from './access.mjs';
import { crashReport, launchBrowser, recoverFromCrash } from './browser.mjs';
import { createGmailOtpReader } from './gmailOtp.mjs';
import { AutomationFailure, loginToOgd } from './ogdLogin.mjs';
import { pickConnection } from './ogdConnections.mjs';
import { decryptSecret, encryptSecret } from './secrets.mjs';

// Repeated failures can lock a Members Portal or Gmail account, so logins are spaced.
const COOLDOWN_MS = 60 * 1000;
// A run that will likely reuse a saved session needs no login, so it may
// follow the last one sooner. If the session turns out to be rejected, the
// login still waits out the full COOLDOWN_MS (see notBeforeMs).
const SESSION_COOLDOWN_MS = 10 * 1000;
const STALE_RUN_MS = 5 * 60 * 1000;
const RUN_LIMIT_MS = 285 * 1000;
// A recorded run stops earlier, leaving time to save and upload the trace.
const RECORDED_RUN_LIMIT_MS = 262 * 1000;
const TRACE_STOP_MS = 15 * 1000;

// Recordings of OGD runs (Playwright traces: a screenshot strip and every
// click and fill), kept in a private bucket for troubleshooting. Page
// snapshots are left out: with them a trace outgrows the storage size limit.
export const RECORDING_BUCKET = 'ogd-recordings';
const RECORDINGS_KEPT = 5;

// Where a push's recording goes, e.g. activity-37/attendees-2026-11-24T14-30-00Z.zip.
export function recordingPathFor(activityId, kind) {
  return `activity-${activityId}/${kind}-${new Date().toISOString().replace(/[:.]/g, '-')}.zip`;
}

// Saved OGD sessions. One older than SESSION_MAX_AGE_MS is not tried. One
// rejected while younger than SESSION_TRUSTED_MS should still have been valid,
// which means OGD does not accept sessions moved between servers, so reuse is
// switched off for that chapter for REUSE_OFF_MS and runs log out as before.
const SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const SESSION_TRUSTED_MS = 10 * 60 * 1000;
const REUSE_OFF_MS = 24 * 60 * 60 * 1000;

function scrub(text, secrets) {
  return secrets.reduce((result, secret) => result.split(secret).join('[hidden]'), String(text).slice(0, 500));
}

// One conditional update, so two simultaneous requests cannot both start.
async function claimRun(db, connectionId, userId, cooldownMs) {
  const now = Date.now();
  const cooldownCutoff = new Date(now - cooldownMs).toISOString();
  const staleCutoff = new Date(now - STALE_RUN_MS).toISOString();
  const { data, error } = await db
    .from('ogd_chapter_connections')
    .update({
      status: 'running',
      failure_code: null,
      status_detail: null,
      last_attempt_at: new Date(now).toISOString(),
      last_attempt_by: userId,
    })
    .eq('id', connectionId)
    .or(`last_attempt_at.is.null,and(status.neq.running,last_attempt_at.lt."${cooldownCutoff}"),last_attempt_at.lt."${staleCutoff}"`)
    .select('id');
  if (error) throw error;
  return data.length > 0;
}

// When a login cannot start yet: how many seconds until it can, and why.
// 'running': another OGD run on this login is still going (it usually ends
// within a few minutes; one that died is given up on after STALE_RUN_MS).
// 'cooldown': the login was used moments ago and logins are spaced out.
async function busyError(db, row, userId, cooldownMs) {
  const { data } = await db.from('ogd_chapter_connections').select('status, last_attempt_at').eq('id', row.id).maybeSingle();
  const now = Date.now();
  const lastAttempt = data?.last_attempt_at ? new Date(data.last_attempt_at).getTime() : now;
  const isRunning = data?.status === 'running';
  const readyAt = isRunning ? lastAttempt + STALE_RUN_MS : lastAttempt + cooldownMs;
  const retryAfter = Math.max(1, Math.ceil((readyAt - now) / 1000));
  const whose = row.profile_id === userId ? 'Your OGD login for this chapter' : 'The OGD login used for this chapter';
  const message = isRunning
    ? `${whose} is busy with another OGD run. It can be used again when that run finishes (at most ${Math.ceil(retryAfter / 60)} min).`
    : `${whose} was used moments ago. OGD logins are spaced out; it can be used again in ${retryAfter} second${retryAfter === 1 ? '' : 's'}.`;
  return new HttpError(429, message, { retryAfter, busyReason: isRunning ? 'running' : 'cooldown', busySince: data?.last_attempt_at ?? null });
}

// The saved cookies, or null when there are none worth trying.
export function savedSession(row, areaId, now) {
  if (!row.ogd_session_enc || !row.ogd_session_saved_at) return null;
  if (now - new Date(row.ogd_session_saved_at).getTime() > SESSION_MAX_AGE_MS) return null;
  try {
    return JSON.parse(decryptSecret(row.ogd_session_enc, areaId, 'session'));
  } catch {
    return null;
  }
}

export function isReuseOff(row, now) {
  return Boolean(row.ogd_session_reuse_off_until && new Date(row.ogd_session_reuse_off_until).getTime() > now);
}

function successDetail({ otpRequired, sessionReused }) {
  if (sessionReused) return 'Signed in to OGD using the saved session. No login or OTP was needed.';
  return otpRequired
    ? 'Signed in to OGD through the Members Portal using the emailed OTP.'
    : 'Signed in to OGD through the Members Portal. No OTP was requested.';
}

// Stops the trace into tracePath, giving up after TRACE_STOP_MS.
async function stopTrace(context, tracePath) {
  if (!context || !tracePath) return;
  let timer;
  await Promise.race([
    context.tracing.stop({ path: tracePath }),
    new Promise((resolve) => { timer = setTimeout(resolve, TRACE_STOP_MS); }),
  ]).catch((error) => console.error('[ogd] could not save the recording:', error?.message?.split('\n')[0]));
  clearTimeout(timer);
}

// Uploads the trace and keeps only the newest few in its folder.
async function uploadRecording(db, tracePath, path) {
  let data;
  try {
    data = await readFile(tracePath);
  } catch {
    return null;
  }
  await rm(tracePath, { force: true }).catch(() => null);
  const storage = db.storage.from(RECORDING_BUCKET);
  const { error } = await storage.upload(path, data, { contentType: 'application/zip', upsert: true });
  if (error) {
    console.error('[ogd] could not upload the recording:', error.message);
    return null;
  }
  const folder = path.split('/').slice(0, -1).join('/');
  const { data: listed } = await storage.list(folder, { limit: 100, sortBy: { column: 'name', order: 'desc' } });
  const old = (listed ?? []).slice(RECORDINGS_KEPT).map((file) => `${folder}/${file.name}`);
  if (old.length) await storage.remove(old).catch(() => null);
  console.log(`[ogd] recording saved: ${RECORDING_BUCKET}/${path} (${Math.round(data.length / 1024)} KB)`);
  return path;
}

const BROWSER_DIED = /Target (page|crashed)|has been closed|browser has disconnected/i;

// A browser that dies before any page has loaded has not touched the portal
// (no password, no OTP), so one fresh browser is tried before giving up.
async function attemptLogin(row, areaId, afterLogin, options) {
  const first = await attemptOnce(row, areaId, afterLogin, options);
  if (!first.diedBeforeLoading) return withoutFlags(first);
  console.error('[ogd] the browser died before opening a page; trying once more with a fresh browser');
  return withoutFlags(await attemptOnce(row, areaId, afterLogin, options));
}

function withoutFlags({ diedBeforeLoading: _flag, ...result }) {
  return result;
}

async function attemptOnce(row, areaId, afterLogin, { storageState, notBeforeMs, keepSession, tracePath }) {
  // ogd_username and ogd_password_enc hold the Members Portal login.
  const ogdPassword = decryptSecret(row.ogd_password_enc, areaId, 'ogd');
  const gmailPassword = decryptSecret(row.gmail_password_enc, areaId, 'gmail');
  const secrets = [ogdPassword, gmailPassword];
  const session = { state: null, rejected: false, context: null };

  let browser;
  let isOutOfTime = false;
  // Close the browser before Vercel's 300s limit cuts the request off, so the
  // run still records how it ended instead of staying "running".
  const guard = setTimeout(async () => {
    isOutOfTime = true;
    await stopTrace(session.context, tracePath);
    browser?.close().catch(() => null);
  }, tracePath ? RECORDED_RUN_LIMIT_MS : RUN_LIMIT_MS);
  // Notes when any page first loads something, so a crash before that is known to be harmless to retry.
  let hasLoaded = false;
  const onContext = async (context) => {
    context.on('page', (page) => page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame() && frame.url() !== 'about:blank') hasLoaded = true;
    }));
    if (tracePath) await context.tracing.start({ screenshots: true, snapshots: false }).catch((error) => console.error('[ogd] could not start recording:', error?.message));
  };
  try {
    browser = await launchBrowser();
    const readOtp = createGmailOtpReader({ address: row.gmail_address, password: gmailPassword });
    const login = await loginToOgd({
      browser, username: row.ogd_username, password: ogdPassword, readOtp, afterLogin, storageState, notBeforeMs, keepSession, session, onContext,
    });
    return {
      status: 'connected',
      failure_code: null,
      status_detail: successDetail(login),
      afterLoginResult: login.afterLoginResult,
      sessionState: session.state,
      sessionRejected: login.sessionRejected,
    };
  } catch (error) {
    // A failure after signing in (session.state is set) still leaves a usable session.
    const base = { sessionState: session.state, sessionRejected: session.rejected };
    if (error instanceof AutomationFailure) {
      return { ...base, status: 'failed', failure_code: error.code, status_detail: scrub(error.message, secrets) };
    }
    if (isOutOfTime) {
      return { ...base, status: 'failed', failure_code: 'automation_error', status_detail: 'OGD took too long to answer, so the run was stopped. Please try again.' };
    }
    console.error('[ogd] automation error:', scrub(error?.message, secrets));
    if (BROWSER_DIED.test(error?.message ?? '')) {
      console.error('[ogd] browser died:', scrub(crashReport(browser), secrets));
      await browser?.close().catch(() => null);
      recoverFromCrash();
      if (!hasLoaded && !session.state) return { ...base, diedBeforeLoading: true, status: 'failed', failure_code: 'automation_error', status_detail: scrub(error.message.split('\n')[0], secrets) };
    }
    return { ...base, status: 'failed', failure_code: 'automation_error', status_detail: scrub(error?.message?.split('\n')[0] ?? 'Unknown error', secrets) };
  } finally {
    clearTimeout(guard);
    if (!isOutOfTime) await stopTrace(session.context, tracePath);
    await browser?.close().catch(() => null);
  }
}

// What to store about the session after a run: the new cookies, or nothing
// when the run never got signed in.
function sessionColumns(result, row, areaId, now) {
  const columns = {};
  if (result.sessionState) {
    try {
      columns.ogd_session_enc = encryptSecret(JSON.stringify(result.sessionState), areaId, 'session');
      columns.ogd_session_saved_at = new Date(now).toISOString();
    } catch (error) {
      console.error('[ogd] could not save the session:', error?.message);
    }
  } else if (result.sessionRejected || result.status === 'failed') {
    columns.ogd_session_enc = null;
    columns.ogd_session_saved_at = null;
  }
  const savedAt = row.ogd_session_saved_at ? new Date(row.ogd_session_saved_at).getTime() : 0;
  if (result.sessionRejected && now - savedAt < SESSION_TRUSTED_MS) {
    console.log(`[ogd] area ${areaId}: OGD rejected a fresh saved session; reuse is off for 24 hours`);
    columns.ogd_session_reuse_off_until = new Date(now + REUSE_OFF_MS).toISOString();
    columns.ogd_session_enc = null;
    columns.ogd_session_saved_at = null;
  }
  return columns;
}

const CONNECTION_COLUMNS = 'id, profile_id, status, last_success_at, gmail_address, gmail_password_enc, ogd_username, ogd_password_enc, last_attempt_at, ogd_session_enc, ogd_session_saved_at, ogd_session_reuse_off_until';

// Signs a chapter in to OGD, optionally runs afterLogin on the signed-in page,
// and records the outcome as that login's connection status. With
// recordingPath, the run is traced and saved to that path in RECORDING_BUCKET.
export async function runChapterLogin({ db, areaId, userId, afterLogin, recordingPath = null }) {
  const { data: rows, error } = await db
    .from('ogd_chapter_connections')
    .select(CONNECTION_COLUMNS)
    .eq('area_id', areaId);
  if (error) throw error;
  const row = pickConnection(rows ?? [], userId);
  if (!row) {
    throw new HttpError(409, 'Nobody in this chapter has saved both a Members Portal login and a Gmail yet. Set yours up on OGD Accounts first.');
  }

  const startedAt = Date.now();
  const keepSession = !isReuseOff(row, startedAt);
  const storageState = keepSession ? savedSession(row, areaId, startedAt) : null;
  const isFreshSession = Boolean(storageState) && startedAt - new Date(row.ogd_session_saved_at).getTime() < SESSION_TRUSTED_MS;

  const cooldownMs = isFreshSession ? SESSION_COOLDOWN_MS : COOLDOWN_MS;
  if (!(await claimRun(db, row.id, userId, cooldownMs))) throw await busyError(db, row, userId, cooldownMs);

  // A login after a rejected session still keeps a minute from the last attempt.
  const notBeforeMs = row.last_attempt_at ? new Date(row.last_attempt_at).getTime() + COOLDOWN_MS : 0;
  const tracePath = recordingPath ? join(tmpdir(), `ogd-trace-${randomUUID()}.zip`) : null;
  const result = await attemptLogin(row, areaId, afterLogin, { storageState, notBeforeMs, keepSession, tracePath }).catch((failure) => {
    console.error('[ogd] could not start attempt:', failure?.message);
    return { status: 'failed', failure_code: 'automation_error', status_detail: 'The saved credentials could not be read. Please save them again.' };
  });

  const { afterLoginResult, sessionState: _state, sessionRejected: _rejected, ...statusColumns } = result;
  const finishedAt = new Date().toISOString();
  const { error: updateError } = await db
    .from('ogd_chapter_connections')
    .update({
      ...statusColumns,
      ...sessionColumns(result, row, areaId, Date.now()),
      updated_at: finishedAt,
      ...(result.status === 'connected' ? { last_success_at: finishedAt } : {}),
    })
    .eq('id', row.id);
  if (updateError) throw updateError;

  const recording = tracePath ? await uploadRecording(db, tracePath, recordingPath).catch(() => null) : null;
  return { ...statusColumns, afterLoginResult, recording, connectionId: row.id, usedOwnLogin: row.profile_id === userId };
}
