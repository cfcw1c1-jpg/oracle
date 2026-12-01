import { authorize, fetchAllRows, HttpError, route } from '../_lib/access.mjs';

// ?report=one-on-one&year=2026: the saved Leaders' 1-on-1 summaries for a year.
async function oneOnOneReports(request, params) {
  const year = Number(params.get('year'));
  if (!Number.isInteger(year) || year < 2015 || year > 2100) throw new HttpError(400, 'Please choose a year.');
  const kind = params.get('kind') || 'one-on-one';
  if (!['one-on-one', 'two-on-two'].includes(kind)) throw new HttpError(400, 'Unknown report.');
  const { db, chapters } = await authorize(request, 'oneOnOne');
  const [connections, reports] = await Promise.all([
    fetchAllRows(() => db.from('ogd_chapter_connections').select('area_id, gmail_updated_at, ogd_updated_at').order('area_id').order('id')),
    fetchAllRows(() => db.from('ogd_one_on_one_reports')
      .select('area_id, services, status, headers, records, failure_code, status_detail, generated_at').eq('report_year', year).eq('report_kind', kind).order('area_id'))
      .catch((error) => {
        // Until 20261129020000_ogd_one_on_one_reports.sql runs.
        if (error?.code === 'PGRST205' || error?.code === '42P01') throw new HttpError(503, 'The Leaders\' 1-on-1 report is not set up yet: its database table still needs to be created (supabase/migrations/20261129020000_ogd_one_on_one_reports.sql).');
        if (error?.code === '42703') throw new HttpError(503, 'The Leaders\' 2-on-2 report is not set up yet: its database column still needs to be added (supabase/migrations/20261129030000_ogd_two_on_two_reports.sql).');
        throw error;
      }),
  ]);
  const ready = new Set(connections.filter((row) => row.gmail_updated_at && row.ogd_updated_at).map((row) => row.area_id));
  const byArea = new Map(reports.map((row) => [row.area_id, row]));
  return {
    year,
    kind,
    chapters: chapters.map((chapter) => {
      const row = byArea.get(chapter.areaId);
      return {
        ...chapter,
        isReady: ready.has(chapter.areaId),
        report: row ? { status: row.status, services: row.services, headers: row.headers, records: row.records, failureCode: row.failure_code, statusDetail: row.status_detail, generatedAt: row.generated_at } : null,
      };
    }),
  };
}

// The saved celebrant lists for one month, for every chapter the caller can see.
export const GET = route(async (request) => {
  const params = new URL(request.url).searchParams;
  if (params.get('report') === 'one-on-one') return oneOnOneReports(request, params);
  const month = Number(new URL(request.url).searchParams.get('month'));
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new HttpError(400, 'Please choose a month.');
  const { db, chapters } = await authorize(request, 'celebrants');

  const [connections, reports] = await Promise.all([
    fetchAllRows(() => db.from('ogd_chapter_connections').select('area_id, gmail_updated_at, ogd_updated_at').order('area_id').order('id')),
    fetchAllRows(() =>
      db
        .from('ogd_celebrant_reports')
        .select('area_id, kind, status, headers, records, failure_code, status_detail, generated_at')
        .eq('celebration_month', month)
        .order('area_id'),
    ),
  ]);
  const connectionByArea = new Map(connections.filter((row) => row.gmail_updated_at && row.ogd_updated_at).map((row) => [row.area_id, row]));
  const reportsByArea = new Map();
  for (const row of reports) {
    reportsByArea.set(row.area_id, { ...reportsByArea.get(row.area_id), [row.kind]: row });
  }

  const toReport = (row) => (row
    ? { status: row.status, headers: row.headers, records: row.records, failureCode: row.failure_code, statusDetail: row.status_detail, generatedAt: row.generated_at }
    : null);

  return {
    month,
    chapters: chapters.map((chapter) => {
      const connection = connectionByArea.get(chapter.areaId);
      const saved = reportsByArea.get(chapter.areaId) ?? {};
      return {
        ...chapter,
        isReady: Boolean(connection?.gmail_updated_at && connection?.ogd_updated_at),
        birthday: toReport(saved.birthday),
        anniversary: toReport(saved.anniversary),
      };
    }),
  };
});
