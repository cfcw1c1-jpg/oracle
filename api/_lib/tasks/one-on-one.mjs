import { authorize, HttpError, route } from '../access.mjs';
import { createOneOnOneReport, DEFAULT_ONE_ON_ONE_SERVICES, ONE_ON_ONE_SERVICES, OneOnOneFailure, REPORT_KINDS } from '../oneOnOneReport.mjs';
import { runChapterLogin } from '../ogdRun.mjs';

// Generates one chapter's "Leaders conducting 1 to 1 Summary Report" for a
// year in OGD and saves the table. A failed run keeps the last good table.
export const POST = route(async (request) => {
  const body = await request.json().catch(() => null);
  if (!body) throw new HttpError(400, 'Invalid request.');

  const { db, userId, chapters } = await authorize(request, 'oneOnOne');
  const areaId = Number(body.areaId);
  if (!chapters.some((chapter) => chapter.areaId === areaId)) throw new HttpError(403, 'You cannot manage this chapter.');
  const thisYear = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric' }).format(new Date()));
  const year = Number(body.year ?? thisYear);
  if (!Number.isInteger(year) || year < 2015 || year > thisYear + 1) throw new HttpError(400, 'Please choose a year.');
  const services = Array.isArray(body.services) && body.services.length
    ? [...new Set(body.services.map((service) => String(service).trim().toUpperCase()))].filter((service) => ONE_ON_ONE_SERVICES.includes(service))
    : DEFAULT_ONE_ON_ONE_SERVICES;
  if (!services.length) throw new HttpError(400, 'Choose at least one Service.');
  const kind = body.kind ?? 'one-on-one';
  if (!REPORT_KINDS[kind]) throw new HttpError(400, 'Unknown report.');

  const { error: tableError } = await db.from('ogd_one_on_one_reports').select('area_id, report_kind').limit(1);
  if (tableError?.code === 'PGRST205' || tableError?.code === '42P01') throw new HttpError(503, 'The Leaders\' 1-on-1 report is not set up yet: its database table still needs to be created.');
  if (tableError?.code === '42703' || tableError?.code === 'PGRST204') throw new HttpError(503, 'The Leaders\' 2-on-2 report is not set up yet (supabase/migrations/20261129030000_ogd_two_on_two_reports.sql).');

  let result = null;
  let failure = null;
  const run = await runChapterLogin({
    db, areaId, userId,
    afterLogin: async (page) => {
      try {
        result = await createOneOnOneReport(year, services, kind)(page);
      } catch (error) {
        failure = error instanceof OneOnOneFailure
          ? { code: error.code, detail: error.message }
          : { code: 'automation_error', detail: String(error?.message ?? 'Unknown error').split('\n')[0].slice(0, 500) };
      }
    },
  });

  const base = { area_id: areaId, report_year: year, report_kind: kind, services, generated_at: new Date().toISOString(), generated_by: userId };
  const row = result
    ? { ...base, status: 'generated', headers: result.headers, records: result.records, failure_code: null, status_detail: null }
    : { ...base, status: 'failed', failure_code: failure?.code ?? run.failure_code, status_detail: failure?.detail ?? run.status_detail };
  const { error } = await db.from('ogd_one_on_one_reports').upsert(row, { onConflict: 'area_id,report_year,report_kind' });
  if (error) throw error;
  return { ok: Boolean(result), rows: result?.records.length ?? 0, failureCode: row.failure_code, statusDetail: row.status_detail };
});
