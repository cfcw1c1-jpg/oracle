import { authorize, createAdminClient, fetchAllRows, HttpError, requireUser, route } from '../_lib/access.mjs';
import { currentReportMonth } from '../_lib/pastoralReport.mjs';
import { MAX_ATTACHMENT_BYTES, senderRows, sendReportEmail, usesOracleMail } from '../_lib/reportMail.mjs';

// Also serves /api/email-report (rewritten here with ?action=email, keeping the
// deployment within 12 functions): GET lists the caller's own Gmail senders,
// POST emails an exported report from one of them (reportMail.mjs).

async function emailSenders(request) {
  const user = await requireUser(request);
  // Oracle's own mail service: everyone can send; replies go to them.
  if (usesOracleMail()) return { mode: 'oracle', senders: [], replyTo: user.email ?? null, maxBytes: MAX_ATTACHMENT_BYTES };
  const rows = await senderRows(createAdminClient(), user.id);
  return { mode: 'gmail', senders: rows.map((row) => row.gmail_address), maxBytes: MAX_ATTACHMENT_BYTES };
}

export const POST = route(async (request) => {
  if (new URL(request.url).searchParams.get('action') !== 'email') throw new HttpError(404, 'Not found.');
  const user = await requireUser(request);
  const body = await request.json().catch(() => null);
  if (!body) throw new HttpError(400, 'Invalid request.');
  const db = createAdminClient();
  const { data: profile } = await db.from('profiles').select('full_name').eq('id', user.id).maybeSingle();
  return sendReportEmail(db, user.id, profile?.full_name ?? null, { ...body, replyTo: user.email ?? null });
});

export const GET = route(async (request) => {
  if (new URL(request.url).searchParams.get('action') === 'email') return emailSenders(request);
  const { db, chapters } = await authorize(request, 'reports');
  const target = currentReportMonth();

  const [connections, reports] = await Promise.all([
    fetchAllRows(() => db.from('ogd_chapter_connections').select('area_id, gmail_updated_at, ogd_updated_at').order('area_id').order('id')),
    fetchAllRows(() =>
      db
        .from('ogd_monthly_reports')
        .select('area_id, status, latest_month_year, failure_code, status_detail, checked_at')
        .eq('report_month', target.reportMonth)
        .order('area_id'),
    ),
  ]);
  const connectionByArea = new Map(connections.filter((row) => row.gmail_updated_at && row.ogd_updated_at).map((row) => [row.area_id, row]));
  const reportByArea = new Map(reports.map((row) => [row.area_id, row]));

  return {
    month: target.label,
    chapters: chapters.map((chapter) => {
      const connection = connectionByArea.get(chapter.areaId);
      const report = reportByArea.get(chapter.areaId);
      return {
        ...chapter,
        isReady: Boolean(connection?.gmail_updated_at && connection?.ogd_updated_at),
        status: report?.status ?? null,
        latestMonthYear: report?.latest_month_year ?? null,
        failureCode: report?.failure_code ?? null,
        statusDetail: report?.status_detail ?? null,
        checkedAt: report?.checked_at ?? null,
      };
    }),
  };
});
