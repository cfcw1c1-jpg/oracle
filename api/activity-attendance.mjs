import { createAdminClient, fetchAllRows, HttpError, route } from './_lib/access.mjs';
import { attendeeKey, eventEndsAt, memberName, newAttendees } from './_lib/activities.mjs';
import { normalizeText } from './_lib/ogdActivities.mjs';
import { scanKeyKind } from './_lib/secrets.mjs';
import { ogdEventInfo, ogdEventParams, ogdScan, ogdSignIn } from './_lib/ogdAttendance.mjs';

// Two public ways to record attendance for one activity, no sign-in:
//
// Self check-in (/activity-attendance?token=...): a member gives their Member
// ID and last name, which must match Oracle's members list.
//
// Attendance scanner (/attendance-scanner?token=...&key=...): the person
// taking attendance opens the activity's scanner QR code, then scans members'
// ID QR codes. Only the Member ID is needed, so the link also carries a key
// signed from the activity's token (secrets.mjs); the self check-in link
// alone cannot open the scanner.
//
// The token is a random UUID, so a link only reaches its own activity.
//
// OGD attendance (/ogd-attendance?m=CFC&e=...): the same m and e as an OGD
// attendance link; scans and sign-ins go straight to that OGD event
// (_lib/ogdAttendance.mjs). Requests carry ogd=1 (GET) or ogd: true (POST).

const TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IDS_PER_REQUEST = 50;
const SAVE_ATTEMPTS = 4;
const RECENT_SHOWN = 15;

async function findActivity(db, token) {
  if (!TOKEN.test(String(token ?? ''))) throw new HttpError(404, 'This attendance link is not valid.');
  const { data, error } = await db.from('activities')
    .select('id, name, activity_type, area_name, starts_at, ends_at, venue, team_leader, attendees, public_token, updated_at, areas ( name )')
    .eq('public_token', token).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, 'This attendance link is not valid.');
  return data;
}

// Scans taken without internet are sent later with the time they were taken.
// For a QR limited to the event, those taken before the event ended are still
// accepted for SYNC_GRACE_MS after it.
const SYNC_GRACE_MS = 3 * 24 * 60 * 60 * 1000;

// Returns the QR's kind. One made "until the event ends" stops working then.
// scannedAt (ms): when the scans being sent were taken, if before now.
function requireScanKey(row, key, scannedAt = null) {
  let kind = null;
  try {
    kind = scanKeyKind(row.public_token, key);
  } catch {
    kind = null;
  }
  if (!kind) throw new HttpError(403, 'This scanner link is not valid. Scan the activity\'s attendance QR code again.');
  const endsAt = eventEndsAt(row);
  const takenInTime = scannedAt !== null && scannedAt <= endsAt?.getTime() && Date.now() <= endsAt.getTime() + SYNC_GRACE_MS;
  if (kind === 'event' && endsAt && Date.now() > endsAt.getTime() && !takenInTime) {
    throw new HttpError(410, 'This attendance QR code has expired: the event has ended. Ask the organizer for a QR code with no time limit if attendance still needs to be taken.');
  }
  return { kind, endsAt: kind === 'event' && endsAt ? endsAt.toISOString() : null };
}

function publicView(row) {
  return {
    name: row.name, activityType: row.activity_type, areaName: row.area_name, chapter: row.areas?.name ?? null,
    startsAt: row.starts_at, endsAt: row.ends_at, venue: row.venue, teamLeader: row.team_leader,
    attendeeCount: (row.attendees ?? []).length,
  };
}

// The scanner also shows who was added most recently.
function scannerView(row) {
  const recent = [...(row.attendees ?? [])]
    .filter((entry) => entry.at)
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, RECENT_SHOWN)
    .map((entry) => ({ memberId: entry.memberId ?? null, name: entry.name, at: entry.at }));
  return { ...publicView(row), recent };
}

function toAttendee(member, source, at) {
  return {
    memberId: member.MemberIDNo, name: memberName(member), area: member.AreaName ?? null, service: member.PastoralService ?? null,
    matched: true, source, at,
  };
}

// Adds attendees to the activity. Saved only if nobody else saved the
// activity meanwhile (updated_at), re-reading and retrying otherwise, so two
// scanners at the same activity never overwrite each other.
async function addAttendees(db, row, newcomers) {
  let current = row;
  for (let attempt = 1; attempt <= SAVE_ATTEMPTS; attempt += 1) {
    const attendees = current.attendees ?? [];
    const added = newAttendees(attendees, newcomers);
    if (!added.length) return { row: current, addedKeys: new Set() };
    const next = [...attendees, ...added];
    const updatedAt = new Date().toISOString();
    const query = db.from('activities').update({ attendees: next, updated_at: updatedAt }).eq('id', current.id);
    const { data, error } = await (current.updated_at ? query.eq('updated_at', current.updated_at) : query.is('updated_at', null)).select('id');
    if (error) throw error;
    if (data.length) return { row: { ...current, attendees: next, updated_at: updatedAt }, addedKeys: new Set(added.map(attendeeKey)) };
    current = await findActivity(db, row.public_token);
  }
  throw new HttpError(409, 'The activity was busy. Please scan again.');
}

const cleanId = (value) => String(value ?? '').trim().toUpperCase().slice(0, 40);

async function findMemberRole(db, id) {
  const memberId = cleanId(id);
  if (!memberId) return null;
  const { data, error } = await db.from('members').select('MemberIDNo, Lastname, Firstname, AreaName, PastoralService').eq('MemberIDNo', memberId).maybeSingle();
  if (error) throw error;
  return data ? { memberId: data.MemberIDNo, name: memberName(data), role: data.PastoralService || null, area: data.AreaName || null } : null;
}

export const GET = route(async (request) => {
  const params = new URL(request.url).searchParams;
  if (params.get('ogd') === '1') return { event: await ogdEventInfo(ogdEventParams(params.get('m'), params.get('e'))) };
  const db = createAdminClient();
  const row = await findActivity(db, params.get('token'));
  if (params.has('key')) {
    const access = requireScanKey(row, params.get('key'));
    // The scanner keeps every Member ID (IDs only, no names) on the device, so
    // a QR that is not a member is flagged even without internet. One string,
    // one ID per line, to keep the reply small.
    if (params.get('memberIds') === '1') {
      const members = await fetchAllRows(() => db.from('members').select('MemberIDNo').order('MemberIDNo'));
      const memberIds = [...new Set(members.map((member) => cleanId(member.MemberIDNo)).filter(Boolean))].join('\n');
      return { memberIds, count: members.length };
    }
    return { activity: scannerView(row), access };
  }
  return { activity: publicView(row) };
});

// Scanner: { token, key, memberIds: [...] }. Each ID gets its own result:
// added, already (on the list before), or not_found.
// scannedAt: { [memberId]: ISO time } for scans taken earlier on the device
// (without internet); each attendee keeps that time.
async function recordScans(db, body) {
  const row = await findActivity(db, body.token);
  const now = Date.now();
  const takenAt = new Map(Object.entries(body.scannedAt && typeof body.scannedAt === 'object' ? body.scannedAt : {})
    .map(([id, iso]) => [cleanId(id), Date.parse(iso)])
    .filter(([id, time]) => id && Number.isFinite(time))
    .map(([id, time]) => [id, Math.min(time, now)]));
  const ids = [...new Set((Array.isArray(body.memberIds) ? body.memberIds : []).map(cleanId).filter(Boolean))];
  // The latest scan in the batch decides whether an event-limited QR still applies.
  const latest = ids.length && ids.every((id) => takenAt.has(id)) ? Math.max(...ids.map((id) => takenAt.get(id))) : null;
  const access = requireScanKey(row, body.key, latest);
  if (!ids.length) throw new HttpError(400, 'Scan a Member ID first.');
  if (ids.length > MAX_IDS_PER_REQUEST) throw new HttpError(400, `Send at most ${MAX_IDS_PER_REQUEST} Member IDs at a time.`);

  const { data: members, error } = await db.from('members').select('MemberIDNo, Lastname, Firstname, AreaName, PastoralService').in('MemberIDNo', ids);
  if (error) throw error;
  const byId = new Map(members.map((member) => [member.MemberIDNo.toUpperCase(), member]));
  const at = new Date(now).toISOString();
  const atFor = (id) => (takenAt.has(id) ? new Date(takenAt.get(id)).toISOString() : at);
  const found = ids.filter((id) => byId.has(id)).map((id) => toAttendee(byId.get(id), 'scan', atFor(id)));
  const { row: saved, addedKeys } = await addAttendees(db, row, found);

  const results = ids.map((id) => {
    const member = byId.get(id);
    if (!member) return { memberId: id, status: 'not_found' };
    const attendee = toAttendee(member, 'scan', atFor(id));
    return { memberId: member.MemberIDNo, name: attendee.name, status: addedKeys.has(attendeeKey(attendee)) ? 'added' : 'already' };
  });
  return { results, activity: scannerView(saved), access };
}

export const POST = route(async (request) => {
  const body = await request.json().catch(() => null);
  if (!body) throw new HttpError(400, 'Invalid request.');
  if (body.ogd === true) {
    const event = ogdEventParams(body.m, body.e);
    if (body.password !== undefined) return ogdSignIn(event, body.memberId, body.password);
    const result = await ogdScan(event, body.code);
    // Once OGD recognises the ID, Oracle's members list gives the member's
    // name and position (Pastoral Service) to show on the scanner.
    const recognised = result.status === 'added' || result.status === 'already';
    const [info, member] = await Promise.all([
      ogdEventInfo(event).catch(() => null),
      recognised ? findMemberRole(createAdminClient(), result.idno).catch(() => null) : null,
    ]);
    return { ...result, member, attendeeCount: info?.attendeeCount ?? null };
  }
  const db = createAdminClient();
  if (body.key !== undefined) return recordScans(db, body);

  const row = await findActivity(db, body.token);
  const memberId = cleanId(body.memberId);
  const lastName = normalizeText(body.lastName);
  if (!memberId || !lastName) throw new HttpError(400, 'Please enter your Member ID and last name.');
  const { data: member, error } = await db.from('members').select('MemberIDNo, Lastname, Firstname, AreaName, PastoralService').eq('MemberIDNo', memberId).maybeSingle();
  if (error) throw error;
  if (!member || normalizeText(member.Lastname) !== lastName) throw new HttpError(404, 'That Member ID and last name do not match our members list.');

  const attendee = toAttendee(member, 'link', new Date().toISOString());
  const { row: saved, addedKeys } = await addAttendees(db, row, [attendee]);
  return { ok: true, alreadyRecorded: !addedKeys.has(attendeeKey(attendee)), name: attendee.name, activity: publicView(saved) };
});
