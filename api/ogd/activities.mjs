import { authorize, fetchAllRows, HttpError, route } from '../_lib/access.mjs';
import {
  ACTIVITY_COLUMNS, attendeeKey, chapterMembers, newAttendees, memberName, membersById, parseRange, rangeBounds, toActivity,
} from '../_lib/activities.mjs';
import { liveProgress } from '../_lib/activityProgress.mjs';

const MAX_TEXT = 500;
const MAX_ATTENDEES = 2000;

function text(value, max = MAX_TEXT) {
  const cleaned = String(value ?? '').replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, max) : null;
}

// The extra OGD fields chosen for an activity: { label: text } or, for a
// checkbox list, { label: [texts] }; checkboxes are true/false.
const MAX_OGD_FIELDS = 40;
function cleanOgdFields(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const entries = Object.entries(value).slice(0, MAX_OGD_FIELDS).flatMap(([label, entry]) => {
    const key = text(label, 80);
    if (!key) return [];
    if (typeof entry === 'boolean') return [[key, entry]];
    // An empty list is kept: for OGD's Attendees boxes, none ticked means open to all.
    if (Array.isArray(entry)) return [[key, entry.map((item) => text(item, 200)).filter(Boolean).slice(0, 100)]];
    const cleaned = text(entry, 1000);
    return cleaned ? [[key, cleaned]] : [];
  });
  return Object.fromEntries(entries);
}

function isoOrNull(value, label) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new HttpError(400, `Please enter a valid ${label}.`);
  return date.toISOString();
}

// The activities that start in a date range, for every chapter the caller can
// see, plus each chapter's OGD readiness and last sync.
export const GET = route(async (request) => {
  const params = new URL(request.url).searchParams;
  // ?progress=<id>: just the live progress of a push, polled while it runs.
  const progressId = Number(params.get('progress'));
  if (progressId) {
    const { db, chapters } = await authorize(request, 'activities');
    const { data, error } = await db.from('activities').select('id, area_id, ogd_progress, push_status, attendee_push_status').eq('id', progressId).maybeSingle();
    if (error) throw error;
    if (!data || !chapters.some((chapter) => chapter.areaId === data.area_id)) throw new HttpError(404, 'This activity no longer exists.');
    return { progress: liveProgress(data) };
  }
  const range = parseRange(params.get('from'), params.get('to'));
  // ?for=games: the Games page's roulette, which needs only each activity's
  // name, date and attendee names, so it is open to the 'games' page alone.
  if (params.get('for') === 'games') return gamesActivities(request, range);
  const { db, chapters } = await authorize(request, 'activities');
  const areaIds = chapters.map((chapter) => chapter.areaId);
  if (!areaIds.length) return { range, chapters: [], activities: [], types: [], form: null };
  const { startIso, endIso } = rangeBounds(range);

  const [connections, syncs, rows, typeRows, forms] = await Promise.all([
    fetchAllRows(() => db.from('ogd_chapter_connections').select('area_id, gmail_updated_at, ogd_updated_at').in('area_id', areaIds).order('area_id').order('id')),
    fetchAllRows(() => db.from('activity_syncs').select('*').in('area_id', areaIds).order('area_id')),
    fetchAllRows(() => db.from('activities').select(ACTIVITY_COLUMNS).in('area_id', areaIds).gte('starts_at', startIso).lte('starts_at', endIso).order('starts_at', { ascending: false }).order('id')),
    fetchAllRows(() => db.from('activities').select('activity_type').in('area_id', areaIds).not('activity_type', 'is', null).order('id')),
    fetchAllRows(() => db.from('ogd_activity_forms').select('*').in('area_id', areaIds).order('area_id')),
  ]);
  const formByArea = new Map(forms.map((row) => [row.area_id, row]));
  // The newest form read from any of the caller's chapters.
  const newestForm = forms.filter((row) => row.schema).sort((a, b) => String(b.captured_at).localeCompare(String(a.captured_at)))[0];
  const connectionByArea = new Map(connections.filter((row) => row.gmail_updated_at && row.ogd_updated_at).map((row) => [row.area_id, row]));
  const syncByArea = new Map(syncs.map((row) => [row.area_id, row]));

  return {
    range,
    types: [...new Set(typeRows.map((row) => row.activity_type))].sort(),
    chapters: chapters.map((chapter) => {
      const connection = connectionByArea.get(chapter.areaId);
      const sync = syncByArea.get(chapter.areaId);
      return {
        ...chapter,
        isReady: Boolean(connection?.gmail_updated_at && connection?.ogd_updated_at),
        formRead: formByArea.has(chapter.areaId) ? {
          status: formByArea.get(chapter.areaId).status, capturedAt: formByArea.get(chapter.areaId).captured_at, isPartial: formByArea.get(chapter.areaId).is_partial,
          failureCode: formByArea.get(chapter.areaId).failure_code, statusDetail: formByArea.get(chapter.areaId).status_detail,
        } : null,
        sync: sync ? {
          status: sync.status, from: sync.date_from, to: sync.date_to, found: sync.found, isPartial: sync.is_partial,
          failureCode: sync.failure_code, statusDetail: sync.status_detail, syncedAt: sync.synced_at,
        } : null,
      };
    }),
    activities: rows.map(toActivity),
    form: newestForm ? { areaId: newestForm.area_id, capturedAt: newestForm.captured_at, isPartial: newestForm.is_partial, ...newestForm.schema } : null,
  };
});

async function gamesActivities(request, range) {
  const { db, chapters } = await authorize(request, 'games');
  const areaIds = chapters.map((chapter) => chapter.areaId);
  if (!areaIds.length) return { range, activities: [] };
  const { startIso, endIso } = rangeBounds(range);
  const rows = await fetchAllRows(() => db.from('activities').select('id, name, activity_type, area_name, starts_at, attendees')
    .in('area_id', areaIds).gte('starts_at', startIso).lte('starts_at', endIso).order('starts_at', { ascending: false }).order('id'));
  return {
    range,
    activities: rows.map((row) => {
      // One entry per person: by Member ID when known, otherwise by name.
      const seen = new Set();
      const attendees = (row.attendees ?? []).flatMap((attendee) => {
        const name = String(attendee?.name ?? '').trim();
        const memberId = attendee?.memberId ? String(attendee.memberId).trim().toUpperCase() : null;
        const key = memberId || name.toUpperCase();
        if (!key || !name || seen.has(key)) return [];
        seen.add(key);
        return [{ memberId, name }];
      });
      return { id: row.id, name: row.name, activityType: row.activity_type, areaName: row.area_name, startsAt: row.starts_at, attendees };
    }),
  };
}

async function loadOwned(db, chapters, id) {
  const { data: row, error } = await db.from('activities').select(ACTIVITY_COLUMNS).eq('id', Number(id)).maybeSingle();
  if (error) throw error;
  if (!row) throw new HttpError(404, 'This activity no longer exists.');
  if (!chapters.some((chapter) => chapter.areaId === row.area_id)) throw new HttpError(403, 'You cannot manage this chapter.');
  return row;
}

// Members chosen in Oracle, as attendee entries.
async function resolveAttendees(db, memberIds, source) {
  if (memberIds.length > MAX_ATTENDEES) throw new HttpError(400, 'That is too many attendees for one activity.');
  const byId = await membersById(db, memberIds);
  const at = new Date().toISOString();
  return memberIds.map((id) => byId.get(String(id).trim().toUpperCase())).filter(Boolean).map((member) => ({
    memberId: member.MemberIDNo, name: memberName(member), area: member.AreaName ?? null, service: member.PastoralService ?? null, matched: true, source, at,
  }));
}

// action: 'save' (create or edit an Oracle activity), 'delete', 'attendees'
// (add or remove attendees on any activity), 'copyAttendees' (copy them into
// other activities), or 'members' (the chapter's
// members, for choosing attendees and the team leader).
export const POST = route(async (request) => {
  const body = await request.json().catch(() => null);
  if (!body) throw new HttpError(400, 'Invalid request.');
  const { db, userId, chapters } = await authorize(request, 'activities');

  if (body.action === 'members') {
    const chapter = chapters.find((entry) => entry.areaId === Number(body.areaId));
    if (!chapter) throw new HttpError(403, 'You cannot manage this chapter.');
    const members = await chapterMembers(db, chapter.chapter);
    return {
      members: members.filter((member) => !member.Status || member.Status === 'Active')
        .map((member) => ({ memberId: member.MemberIDNo, name: memberName(member), area: member.AreaName, service: member.PastoralService })),
    };
  }

  if (body.action === 'save') {
    const values = body.activity ?? {};
    const name = text(values.name, 200);
    if (!name) throw new HttpError(400, 'Please enter the activity name.');
    const startsAt = isoOrNull(values.startsAt, 'start date and time');
    if (!startsAt) throw new HttpError(400, 'Please enter the start date and time.');
    const endsAt = isoOrNull(values.endsAt, 'end date and time');
    if (endsAt && endsAt < startsAt) throw new HttpError(400, 'The end must be after the start.');
    const fields = {
      name, starts_at: startsAt, ends_at: endsAt,
      activity_type: text(values.activityType, 100), area_name: text(values.areaName, 100),
      team_leader: text(values.teamLeader, 200), team_leader_member_id: text(values.teamLeaderMemberId, 40),
      venue: text(values.venue, 300), description: text(values.description, 2000), updated_at: new Date().toISOString(),
    };
    const memberIds = Array.isArray(values.attendeeIds) ? values.attendeeIds.map(String) : null;
    fields.ogd_fields = cleanOgdFields(values.ogdFields);

    if (values.id) {
      const row = await loadOwned(db, chapters, values.id);
      if (row.source !== 'oracle' || row.push_status === 'pushed') throw new HttpError(409, 'This activity is already in OGD. Change it there, then sync.');
      const update = { ...fields };
      if (memberIds) {
        const chosen = newAttendees([], await resolveAttendees(db, memberIds, 'oracle'));
        const kept = (row.attendees ?? []).filter((attendee) => attendee.source === 'link' || attendee.source === 'scan');
        update.attendees = [...chosen, ...newAttendees(chosen, kept)];
      }
      const { data, error } = await db.from('activities').update(update).eq('id', row.id).select(ACTIVITY_COLUMNS).single();
      if (error) throw error;
      return { activity: toActivity(data) };
    }

    const areaId = Number(values.areaId);
    if (!chapters.some((chapter) => chapter.areaId === areaId)) throw new HttpError(403, 'You cannot manage this chapter.');
    const attendees = memberIds ? newAttendees([], await resolveAttendees(db, memberIds, 'oracle')) : [];
    const { data, error } = await db.from('activities')
      .insert({ ...fields, area_id: areaId, source: 'oracle', attendees, created_by: userId })
      .select(ACTIVITY_COLUMNS).single();
    if (error) throw error;
    return { activity: toActivity(data) };
  }

  if (body.action === 'delete') {
    const row = await loadOwned(db, chapters, body.id);
    if (row.source !== 'oracle' || row.push_status === 'pushed') throw new HttpError(409, 'This activity is in OGD, so it can only be removed there.');
    const { error } = await db.from('activities').delete().eq('id', row.id);
    if (error) throw error;
    return { ok: true };
  }

  if (body.action === 'attendees') {
    const row = await loadOwned(db, chapters, body.id);
    const removeKeys = new Set((body.remove ?? []).map(String));
    let attendees = (row.attendees ?? []).filter((attendee) => !removeKeys.has(attendeeKey(attendee)));
    const added = await resolveAttendees(db, (body.add ?? []).map(String), 'oracle');
    attendees = [...attendees, ...newAttendees(attendees, added)];
    const { data, error } = await db.from('activities').update({ attendees, updated_at: new Date().toISOString() }).eq('id', row.id).select(ACTIVITY_COLUMNS).single();
    if (error) throw error;
    return { activity: toActivity(data) };
  }

  // Copies every attendee of one activity that has a Member ID into each of
  // the chosen activities, skipping anyone already listed there. The copies
  // count as added in Oracle, so they wait to be added in OGD like any other.
  if (body.action === 'copyAttendees') {
    const source = await loadOwned(db, chapters, body.id);
    const targetIds = [...new Set((Array.isArray(body.targetIds) ? body.targetIds : []).map(Number))].filter((id) => id && id !== source.id);
    if (!targetIds.length) throw new HttpError(400, 'Choose at least one activity to copy the attendees to.');
    if (targetIds.length > 50) throw new HttpError(400, 'Choose up to 50 activities at a time.');
    const targets = await Promise.all(targetIds.map((id) => loadOwned(db, chapters, id)));

    const memberIds = [...new Set((source.attendees ?? []).map((attendee) => attendee.memberId).filter(Boolean).map((id) => String(id).toUpperCase()))];
    const copies = await resolveAttendees(db, memberIds, 'oracle');
    const skippedNoId = (source.attendees ?? []).filter((attendee) => !attendee.memberId).length;
    const notInMembers = memberIds.length - copies.length;

    const results = [];
    for (const target of targets) {
      const added = newAttendees(target.attendees, copies);
      if (!added.length) {
        results.push({ activity: toActivity(target), added: 0, alreadyThere: copies.length });
        continue;
      }
      if ((target.attendees ?? []).length + added.length > MAX_ATTENDEES) throw new HttpError(400, `"${target.name}" would have too many attendees.`);
      const { data, error } = await db.from('activities')
        .update({ attendees: [...(target.attendees ?? []), ...added], updated_at: new Date().toISOString() })
        .eq('id', target.id).select(ACTIVITY_COLUMNS).single();
      if (error) throw error;
      results.push({ activity: toActivity(data), added: added.length, alreadyThere: copies.length - added.length });
    }
    return { results, copied: copies.length, skippedNoId, notInMembers };
  }

  throw new HttpError(400, 'Unknown action.');
});
