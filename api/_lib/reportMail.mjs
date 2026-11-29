import nodemailer from 'nodemailer';
import { HttpError } from './access.mjs';
import { decryptSecret } from './secrets.mjs';

// Emails a report (any file Oracle exports: CSV, Excel, text, images).
//
// With RESEND_API_KEY set (the same Resend SMTP that Supabase Auth uses), it
// goes out as "Oracle Portal" <noreply@mail.defyne.solutions> in Oracle's
// email design, with replies going to the person who sent it. Without it, it
// is sent from the person's own Gmail saved on OGD Accounts (its App Password
// also signs in to Gmail's SMTP).

const ORACLE_SMTP = {
  host: process.env.REPORT_SMTP_HOST || 'smtp.resend.com',
  port: Number(process.env.REPORT_SMTP_PORT || 465),
  user: process.env.REPORT_SMTP_USER || 'resend',
  pass: process.env.RESEND_API_KEY || process.env.REPORT_SMTP_PASSWORD || '',
  from: process.env.REPORT_MAIL_FROM || 'noreply@mail.defyne.solutions',
  name: process.env.REPORT_MAIL_NAME || 'Oracle Portal',
};
export const usesOracleMail = () => Boolean(ORACLE_SMTP.pass);
const SITE = 'https://oracle-cfc.vercel.app';

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const linkify = (html) => html.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" style="color:#1d3f9e;word-break:break-all;">$1</a>');

// The report email in Oracle's design (matches the Supabase Auth templates).
export function reportHtml({ subject, message, filename, size, senderName, senderEmail }) {
  const font = "'DM Sans','Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const body = message ? linkify(escapeHtml(message)).replace(/\n/g, '<br>') : `Please find the report attached.`;
  const sender = senderName ? `${escapeHtml(senderName)}${senderEmail ? ` (${escapeHtml(senderEmail)})` : ''}` : escapeHtml(senderEmail || 'Oracle');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#eef2f7;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(subject)}: ${escapeHtml(filename)} attached</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#eef2f7"><tr><td align="center" style="padding:32px 14px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
<tr><td bgcolor="#002060" style="padding:22px 28px;border-radius:18px 18px 0 0;background:#002060;background-image:linear-gradient(135deg,#002060,#001540);">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="padding-right:12px;vertical-align:middle;"><img src="${SITE}/oracle-logo.png" width="38" height="33" alt="Oracle" style="display:block;border:0;"></td>
<td style="vertical-align:middle;font-family:${font};"><div style="font-size:18px;font-weight:700;letter-spacing:0.22em;color:#ffffff;">ORACLE</div><div style="font-size:11px;letter-spacing:0.06em;color:rgba(255,255,255,0.72);">Couples for Christ · Member Portal</div></td>
</tr></table></td></tr>
<tr><td height="4" bgcolor="#a58e72" style="height:4px;line-height:4px;font-size:0;">&nbsp;</td></tr>
<tr><td bgcolor="#ffffff" style="padding:34px 32px 30px;border-radius:0 0 18px 18px;">
<p style="margin:0 0 8px;font-family:${font};font-size:12px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#a58e72;">Report</p>
<h1 style="margin:0;font-family:${font};font-size:22px;font-weight:700;line-height:1.3;color:#0f172a;">${escapeHtml(subject)}</h1>
<p style="margin:16px 0 0;font-family:${font};font-size:15px;line-height:1.65;color:#334155;">${body}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 0;border:1px solid #e2e8f0;border-left:5px solid #002060;border-radius:12px;">
<tr><td style="padding:14px 16px;font-family:${font};">
<div style="font-size:12px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;color:#64748b;">Attached file</div>
<div style="margin-top:4px;font-size:15px;font-weight:600;color:#0f172a;word-break:break-all;">📎 ${escapeHtml(filename)}</div>
<div style="margin-top:2px;font-size:13px;color:#64748b;">${escapeHtml(size)}</div>
</td></tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0 0;border-top:1px solid #e2e8f0;">
<tr><td style="padding:12px 0 0;width:30%;font-family:${font};font-size:13px;font-weight:600;color:#64748b;">Sent by</td><td style="padding:12px 0 0;width:14px;font-family:${font};font-size:13px;color:#64748b;">:</td><td style="padding:12px 0 0;font-family:${font};font-size:14px;color:#0f172a;">${sender}</td></tr>
</table>
</td></tr>
<tr><td align="center" style="padding:22px 20px 0;font-family:${font};font-size:12px;line-height:1.6;color:#64748b;">Sent from <a href="${SITE}" target="_blank" style="color:#64748b;">Oracle</a>, the Couples for Christ member portal.${senderEmail ? `<br>Reply to this email to reach ${escapeHtml(senderName || senderEmail)}.` : ''}</td></tr>
</table></td></tr></table></body></html>`;
}

const sizeText = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

const EMAIL_PATTERN = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const MAX_RECIPIENTS = 20;
// Requests are capped at 4.5 MB and base64 adds a third.
export const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024;
const SAFE_NAME = /[^\w.\- ()]+/g;

// The caller's own Gmail addresses (one per chapter row; usually the same).
export async function senderRows(db, userId) {
  const { data, error } = await db
    .from('ogd_chapter_connections')
    .select('area_id, gmail_address, gmail_password_enc, gmail_updated_at')
    .eq('profile_id', userId)
    .not('gmail_password_enc', 'is', null)
    .order('gmail_updated_at', { ascending: false });
  if (error) throw error;
  const seen = new Set();
  return (data ?? []).filter((row) => {
    const key = row.gmail_address?.toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function recipientList(value) {
  const list = (Array.isArray(value) ? value : String(value ?? '').split(/[,;\s]+/))
    .map((entry) => String(entry).trim()).filter(Boolean);
  const unique = [...new Set(list.map((entry) => entry.toLowerCase()))];
  const invalid = unique.filter((entry) => !EMAIL_PATTERN.test(entry));
  if (invalid.length) throw new HttpError(400, `Not a valid email address: ${invalid.slice(0, 3).join(', ')}`);
  return unique;
}

const oneLine = (value, max) => String(value ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);

export async function sendReportEmail(db, userId, senderName, body) {
  const to = recipientList(body.to);
  const cc = recipientList(body.cc);
  if (!to.length) throw new HttpError(400, 'Enter at least one email address to send to.');
  if (to.length + cc.length > MAX_RECIPIENTS) throw new HttpError(400, `Send to at most ${MAX_RECIPIENTS} addresses at a time.`);

  const subject = oneLine(body.subject, 200) || 'Report from Oracle';
  const message = String(body.message ?? '').slice(0, 5000);
  const attachment = body.attachment;
  const filename = oneLine(attachment?.filename, 150).replace(SAFE_NAME, '_') || 'report';
  const content = typeof attachment?.base64 === 'string' ? Buffer.from(attachment.base64, 'base64') : null;
  if (!content?.length) throw new HttpError(400, 'The report file is missing. Export it again.');
  if (content.length > MAX_ATTACHMENT_BYTES) throw new HttpError(413, 'This report is too large to email (over 3 MB). Download it and share it another way.');

  const contentType = oneLine(attachment.contentType, 120) || 'application/octet-stream';
  const html = (from) => reportHtml({ subject, message, filename, size: sizeText(content.length), senderName, senderEmail: from });
  const text = `${message || `Attached: ${filename}`}\n\n—\nSent from Oracle.`;
  const mail = { to, cc: cc.length ? cc : undefined, subject, text, attachments: [{ filename, content, contentType }] };

  if (usesOracleMail()) {
    const replyTo = body.replyTo && EMAIL_PATTERN.test(String(body.replyTo)) ? String(body.replyTo) : null;
    return deliver({ host: ORACLE_SMTP.host, port: ORACLE_SMTP.port, user: ORACLE_SMTP.user, pass: ORACLE_SMTP.pass }, {
      ...mail,
      from: { name: senderName ? `${oneLine(senderName, 60)} via ${ORACLE_SMTP.name}` : ORACLE_SMTP.name, address: ORACLE_SMTP.from },
      replyTo: replyTo ?? undefined,
      html: html(replyTo),
    }, { label: ORACLE_SMTP.from, isOracle: true });
  }

  const senders = await senderRows(db, userId);
  if (!senders.length) {
    throw new HttpError(409, 'Save your Gmail (with its App Password) on OGD Accounts first. Reports are sent from it.');
  }
  const sender = senders.find((row) => row.gmail_address.toLowerCase() === String(body.from ?? '').toLowerCase()) ?? senders[0];
  let password;
  try {
    password = decryptSecret(sender.gmail_password_enc, sender.area_id, 'gmail');
  } catch {
    throw new HttpError(409, 'Your saved Gmail App Password could not be read. Save it again on OGD Accounts.');
  }
  return deliver({ host: 'smtp.gmail.com', port: 465, user: sender.gmail_address, pass: password }, {
    ...mail,
    from: senderName ? { name: oneLine(senderName, 80), address: sender.gmail_address } : sender.gmail_address,
    html: html(sender.gmail_address),
  }, { label: sender.gmail_address, isOracle: false });
}

async function deliver(smtp, mail, { label, isOracle }) {
  const transport = nodemailer.createTransport({
    host: smtp.host, port: smtp.port, secure: smtp.port === 465,
    auth: { user: smtp.user, pass: smtp.pass },
    connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 60000,
  });
  try {
    const info = await transport.sendMail(mail);
    return { ok: true, from: label, accepted: info.accepted?.length ?? 0, rejected: info.rejected ?? [] };
  } catch (error) {
    const text = String(error?.message ?? '');
    console.error('[report-mail] send failed:', error?.code, text.split('\n')[0].split(smtp.pass).join('[hidden]'));
    if (error?.code === 'EAUTH' || /535|Username and Password not accepted|Application-specific password|API key/i.test(text)) {
      throw new HttpError(502, isOracle
        ? 'The Oracle mail service rejected its key. Ask the administrator to check RESEND_API_KEY.'
        : `Gmail did not accept the App Password saved for ${label}. Make a new App Password in your Google account and save it on OGD Accounts.`);
    }
    if (/552|size|too large/i.test(text)) throw new HttpError(413, 'The mail service refused the file as too large.');
    throw new HttpError(502, 'The email could not be sent right now. Please try again.');
  } finally {
    transport.close();
  }
}
