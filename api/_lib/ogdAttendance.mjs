import { HttpError } from './access.mjs';

// OGD's own public attendance link for one event:
//   https://www.cfcglobaldata.com/attendance/?m=CFC&e=668DED27X1D28X43
// Oracle's /ogd-attendance page takes the same m and e, and records
// attendance on that OGD event through these helpers, the same two ways the
// OGD page does:
//   - QR: OGD's scanner sends each scanned code to
//     qr.aspx?m=..&e=..&mode=scan&idno=<code>; no password is needed.
//   - Sign-in: Member ID (or username) and password, posted to the
//     ASP.NET form on default.aspx.
// Nothing is stored in Oracle; the password is only passed on to OGD.

const BASE = 'https://www.cfcglobaldata.com/attendance/';
const TIMEOUT_MS = 20000;
const HEADERS = { 'User-Agent': 'Mozilla/5.0 (compatible; OracleAttendance/1.0)', Accept: 'text/html' };

const MISSION = /^[A-Za-z0-9]{1,12}$/;
const EVENT = /^[A-Za-z0-9]{4,64}$/;

export function ogdEventParams(m, e) {
  const mission = String(m ?? '').trim();
  const event = String(e ?? '').trim();
  if (!MISSION.test(mission) || !EVENT.test(event)) throw new HttpError(400, 'This OGD attendance link is not valid. It should look like https://www.cfcglobaldata.com/attendance/?m=CFC&e=...');
  return { m: mission, e: event };
}

const query = ({ m, e }, extra = {}) => new URLSearchParams({ m, e, ...extra }).toString();

async function get(url, init = {}) {
  let response;
  try {
    response = await fetch(url, { ...init, headers: { ...HEADERS, ...init.headers }, redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new HttpError(502, 'OGD could not be reached. Check the connection and try again.');
  }
  if (!response.ok) throw new HttpError(502, `OGD answered with an error (${response.status}). Try again in a moment.`);
  return response;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', times: '' };
function text(html) {
  return String(html ?? '')
    .replace(/<audio[\s\S]*?<\/audio>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#\d+|[a-z]+);/gi, (all, name) => (name[0] === '#' ? String.fromCharCode(Number(name.slice(1))) : ENTITIES[name.toLowerCase()] ?? all))
    .replace(/[ \t]+/g, ' ')
    .split('\n').map((line) => line.trim()).filter(Boolean).join('\n');
}

// The content of <span id="...">...</span>, nested spans included.
function spanById(html, id) {
  const start = html.search(new RegExp(`<span[^>]*id="${id}"[^>]*>`, 'i'));
  if (start < 0) return '';
  let depth = 0;
  const tag = /<(\/?)span\b[^>]*>/gi;
  tag.lastIndex = start;
  let match;
  let open = -1;
  while ((match = tag.exec(html))) {
    if (!match[1]) {
      if (depth === 0) open = tag.lastIndex;
      depth += 1;
    } else {
      depth -= 1;
      if (depth === 0) return html.slice(open, match.index);
    }
  }
  return '';
}

// The content of <div id="...">...</div>, nested divs included.
function divById(html, id) {
  const start = html.search(new RegExp(`<div[^>]*id="${id}"[^>]*>`, 'i'));
  if (start < 0) return '';
  let depth = 0;
  const tag = /<(\/?)div\b[^>]*>/gi;
  tag.lastIndex = start;
  let match;
  let open = -1;
  while ((match = tag.exec(html))) {
    if (!match[1]) {
      if (depth === 0) open = tag.lastIndex;
      depth += 1;
    } else {
      depth -= 1;
      if (depth === 0) return html.slice(open, match.index);
    }
  }
  return '';
}

// OGD shows its answer as a Bootstrap alert (alert-success, alert-danger, ...)
// and plays a sound: beeperror.wav for an error. The text is kept word for
// word, so Oracle shows exactly what OGD said.
function readAlert(fragment) {
  if (!fragment || !fragment.trim()) return null;
  const sound = fragment.match(/<source[^>]*src="([^"]*)"/i)?.[1] ?? '';
  const tone = fragment.match(/alert-(success|danger|warning|info)/i)?.[1]?.toLowerCase()
    ?? (/error|fail/i.test(sound) ? 'danger' : sound ? 'success' : null);
  const message = text(fragment.replace(/<button[\s\S]*?<\/button>/gi, ''));
  return message ? { tone, message } : null;
}

// Sign-in page: OGD's message is in lblError; when the reply has no alert,
// whatever OGD shows between the event banner and the footer links is the
// message (form fields and links left out).
function signInMessage(html) {
  const alert = readAlert(spanById(html, 'lblError'));
  if (alert) return alert;
  const start = html.search(/<span[^>]*id="lblError"/i);
  if (start < 0) return null;
  // Up to the footer links (Forgot your password?, No account yet?), cut
  // before the tag that holds them so no half tag is left.
  const tail = html.slice(start);
  const end = tail.search(/forgotpw\.aspx|login\.aspx|&copy;/i);
  const rest = (end < 0 ? tail : tail.slice(0, end)).replace(/<[^>]*$/, '');
  const cleaned = rest
    .replace(/<(script|style|label|button|select|a)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<input[^>]*>/gi, '');
  const message = text(cleaned);
  if (!message) return null;
  return readAlert(`<div>${cleaned}</div>`) ?? { tone: null, message };
}

function readEvent(html) {
  const banner = html.match(/<div(?:[^>"]|"[^"]*")*id="area"(?:[^>"]|"[^"]*")*>[\s\S]*?<div class="text-muted">[\s\S]*?<\/div>/i)?.[0] ?? '';
  // Attribute values may hold ">" (the area path does), so quoted values are skipped whole.
  const areaTag = banner.match(/<div((?:[^>"]|"[^"]*")*?id="area"(?:[^>"]|"[^"]*")*)>([\s\S]*?)<\/div>/i);
  const name = text(banner.match(/<strong[^>]*>([\s\S]*?)<\/strong>/i)?.[1]);
  const afterName = banner.split(/<\/strong>/i)[1] ?? '';
  const lines = text(afterName.replace(/<div class="text-muted">[\s\S]*$/i, '')).split('\n');
  const venueLine = lines.find((line) => line.startsWith('@'));
  const countText = text(banner.match(/<div class="text-muted">([\s\S]*?)<\/div>/i)?.[1]);
  const count = Number.parseInt(countText, 10);
  const title = text(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1]);
  return {
    title: title || null,
    area: text(areaTag?.[2]) || null,
    areaPath: text(areaTag?.[1]?.match(/title="([^"]*)"/i)?.[1]) || null,
    name: name || null,
    when: lines.find((line) => !line.startsWith('@')) || null,
    venue: venueLine ? venueLine.replace(/^@\s*/, '') : null,
    attendeeCount: Number.isFinite(count) ? count : null,
    hasForm: /id="txtMemberID"/i.test(html),
    notice: signInMessage(html),
  };
}

export async function ogdEventInfo(params) {
  const html = await (await get(`${BASE}default.aspx?${query(params)}`)).text();
  const event = readEvent(html);
  if (!event.name && !event.hasForm) throw new HttpError(404, event.notice?.message || 'OGD did not find this attendance link. Check that it was copied whole.');
  return event;
}

function outcome(alert) {
  if (!alert) return { status: 'unknown', message: 'OGD gave no answer. Check the attendee count, then try again if needed.' };
  if (/already/i.test(alert.message)) return { status: 'already', message: alert.message };
  if (alert.tone === 'success') return { status: 'added', message: alert.message };
  if (alert.tone === 'danger' || /error/i.test(alert.message)) return { status: 'error', message: alert.message };
  return { status: alert.tone === 'warning' ? 'error' : 'added', message: alert.message };
}

// A scanned QR code (or a typed Member ID), sent exactly as OGD's own scanner does.
export async function ogdScan(params, code) {
  const idno = String(code ?? '').trim();
  if (!idno) throw new HttpError(400, 'Scan a QR code or type a Member ID first.');
  if (idno.length > 200) throw new HttpError(400, 'That QR code is too long to be a CFC ID.');
  const html = await (await get(`${BASE}qr.aspx?${query(params, { mode: 'scan', idno })}`)).text();
  // The alert in lblMessage; failing that, anything else OGD wrote in
  // divMessage (its New QR Scan / Close buttons left out).
  const alert = readAlert(spanById(html, 'lblMessage')) ?? readAlert(divById(html, 'divMessage'));
  return { idno, ...outcome(alert), ogd: alert };
}

const hidden = (html, name) => html.match(new RegExp(`name="${name}"[^>]*value="([^"]*)"`, 'i'))?.[1] ?? '';

// Member ID or username and password, posted to OGD's sign-in form.
export async function ogdSignIn(params, memberId, password) {
  const user = String(memberId ?? '').trim().toUpperCase().slice(0, 16);
  const secret = String(password ?? '').slice(0, 50);
  if (!user || !secret) throw new HttpError(400, 'Enter your Member ID or username and your password.');
  const url = `${BASE}default.aspx?${query(params)}`;
  const first = await get(url);
  const cookie = (first.headers.getSetCookie?.() ?? []).map((value) => value.split(';')[0]).join('; ');
  const form = await first.text();
  const body = new URLSearchParams({
    __VIEWSTATE: hidden(form, '__VIEWSTATE'),
    __VIEWSTATEGENERATOR: hidden(form, '__VIEWSTATEGENERATOR'),
    __EVENTVALIDATION: hidden(form, '__EVENTVALIDATION'),
    txtMemberID: user,
    txtPassword: secret,
    btnLogin: 'Sign in for attendance',
  });
  const html = await (await get(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { Cookie: cookie } : {}) },
    body,
  })).text();
  const event = readEvent(html);
  const result = outcome(event.notice);
  result.ogd = event.notice;
  // Some OGD replies show the thank-you outside the alert; a sign-in with no
  // error that raised the count is a success.
  return { ...result, event };
}
