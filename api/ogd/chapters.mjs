import { authorize, fetchAllRows, HttpError, route } from '../_lib/access.mjs';
import { isBackgroundStalled } from '../_lib/backgroundSync.mjs';
import { pickConnection } from '../_lib/ogdConnections.mjs';

// A run this old has outlived the function that started it.
const STALE_RUN_MS = 5 * 60 * 1000;

// A background sync, flagged stalled once it has shown no progress for a while.
function backgroundOf(sync) {
  if (!sync.bg_state) return null;
  const stalled = isBackgroundStalled(sync);
  return { state: sync.bg_state, part: sync.bg_part, run: sync.bg_run, retries: sync.bg_retries, startedAt: sync.bg_started_at, stalled };
}

// Each person keeps their own OGD logins per chapter. The Logins tab shows the
// caller's own (and who else in the chapter has theirs saved); the Status tab
// shows the login a task started there would use. Selects non-secret columns
// only: the Members Portal username and the Gmail address, never a password.
export const GET = route(async (request) => {
  const scopeName = new URL(request.url).searchParams.get('scope');
  const { db, userId, scope, chapters } = await authorize(request, scopeName);
  if (!scope.credentials) throw new HttpError(400, 'Unknown scope.');

  const [rows, syncs] = await Promise.all([
    fetchAllRows(() =>
      db
        .from('ogd_chapter_connections')
        .select('id, area_id, profile_id, gmail_address, gmail_updated_at, ogd_username, ogd_updated_at, status, failure_code, status_detail, last_attempt_at, last_success_at, profiles!ogd_chapter_connections_profile_id_fkey ( full_name, email, roles ( name ) )')
        .order('area_id')
        .order('id'),
    ),
    // Until 2026111701_ogd_member_syncs.sql runs, every chapter reads as never synced.
    fetchAllRows(() => db.from('ogd_member_syncs').select('area_id, status, sync_part, members_saved, households_saved, formations_saved, hh_next_page, fm_next_page, failure_code, status_detail, synced_at, progress_part, progress_stage, progress_done, progress_total, progress_page, progress_at, bg_state, bg_part, bg_run, bg_retries, bg_started_at').order('area_id')).catch(
      (error) => {
        if (error?.code === 'PGRST205' || error?.code === '42P01') return [];
        throw error;
      },
    ),
  ]);
  const rowsByArea = new Map();
  for (const row of rows) rowsByArea.set(row.area_id, [...(rowsByArea.get(row.area_id) ?? []), row]);
  // pickConnection needs the password columns only to tell complete rows apart.
  const asPickable = (row) => ({ ...row, ogd_password_enc: row.ogd_updated_at, gmail_password_enc: row.gmail_updated_at });
  const ownRow = (areaRows) => (scope.credentials.length > 0
    ? areaRows.find((row) => row.profile_id === userId)
    : areaRows.find((row) => row.id === pickConnection(areaRows.map(asPickable), userId)?.id));
  const personOf = (row) => ({
    name: row.profiles?.full_name || row.profiles?.email || 'Someone',
    role: row.profiles?.roles?.name ?? null,
    ready: Boolean(row.ogd_updated_at && row.gmail_updated_at),
    status: row.status,
    lastSuccessAt: row.last_success_at,
  });
  const syncByArea = new Map(syncs.map((row) => [row.area_id, row]));

  return {
    chapters: chapters.map((chapter) => {
      const areaRows = rowsByArea.get(chapter.areaId) ?? [];
      const row = ownRow(areaRows);
      const sync = syncByArea.get(chapter.areaId);
      const isStale = row?.status === 'running' && Date.now() - new Date(row.last_attempt_at).getTime() > STALE_RUN_MS;
      return {
        ...chapter,
        // ownConfigured: the Members Portal login; otherConfigured: the Gmail.
        identifier: row?.ogd_username ?? null,
        ogdUsername: row?.ogd_username ?? null,
        gmailAddress: row?.gmail_address ?? null,
        canEdit: scope.credentials.length > 0,
        ownConfigured: Boolean(row?.ogd_updated_at),
        otherConfigured: Boolean(row?.gmail_updated_at),
        status: isStale ? 'failed' : (row?.status ?? 'idle'),
        failureCode: isStale ? 'run_interrupted' : (row?.failure_code ?? null),
        statusDetail: isStale ? null : (row?.status_detail ?? null),
        lastAttemptAt: row?.last_attempt_at ?? null,
        lastSuccessAt: row?.last_success_at ?? null,
        // Others in the chapter with their own logins saved (Logins tab).
        teammates: scope.credentials.length > 0 ? areaRows.filter((other) => other !== row && other.profile_id).map(personOf) : [],
        // Status tab: whose logins a task here would use.
        loginOwner: scope.credentials.length > 0 || !row?.profile_id ? null : personOf(row).name,
        memberSync: sync
          ? { status: sync.status, part: sync.sync_part, infoNextPage: sync.hh_next_page ?? 1, formationsNextPage: sync.fm_next_page ?? 1, membersSaved: sync.members_saved, householdsSaved: sync.households_saved, formationsSaved: sync.formations_saved, failureCode: sync.failure_code, statusDetail: sync.status_detail, syncedAt: sync.synced_at,
              background: backgroundOf(sync),
            progress: sync.progress_stage ? { part: sync.progress_part, stage: sync.progress_stage, done: sync.progress_done, total: sync.progress_total, page: sync.progress_page, at: sync.progress_at } : null }
          : null,
      };
    }),
  };
});
