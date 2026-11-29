import nodemailer from 'nodemailer';
import { HttpError } from './access.mjs';
import { decryptSecret } from './secrets.mjs';

// Emails a report (any file Oracle exports: CSV, Excel, text, images) from the
// sender's own Gmail, the one saved on OGD Accounts for the Members Portal
// OTP. Its App Password also signs in to Gmail's SMTP, so no other mail
// service is needed and the email comes from the person who sent it.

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

  const transport = nodemailer.createTransport({
    host: 'smtp.gmail.com', port: 465, secure: true,
    auth: { user: sender.gmail_address, pass: password },
    connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 60000,
  });
  const footer = '\n\n—\nSent from Oracle.';
  try {
    const info = await transport.sendMail({
      from: senderName ? { name: oneLine(senderName, 80), address: sender.gmail_address } : sender.gmail_address,
      to, cc: cc.length ? cc : undefined,
      subject,
      text: `${message || `Attached: ${filename}`}${footer}`,
      attachments: [{ filename, content, contentType: oneLine(attachment.contentType, 120) || 'application/octet-stream' }],
    });
    return { ok: true, from: sender.gmail_address, accepted: info.accepted?.length ?? to.length + cc.length, rejected: info.rejected ?? [] };
  } catch (error) {
    const text = String(error?.message ?? '');
    console.error('[report-mail] send failed:', error?.code, text.split('\n')[0].split(password).join('[hidden]'));
    if (error?.code === 'EAUTH' || /535|Username and Password not accepted|Application-specific password/i.test(text)) {
      throw new HttpError(502, `Gmail did not accept the App Password saved for ${sender.gmail_address}. Make a new App Password in your Google account and save it on OGD Accounts.`);
    }
    if (/552|size/i.test(text)) throw new HttpError(413, 'Gmail refused the file as too large.');
    throw new HttpError(502, 'Gmail could not send the email right now. Please try again.');
  } finally {
    transport.close();
  }
}
