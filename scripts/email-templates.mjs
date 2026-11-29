#!/usr/bin/env node
// Oracle-branded Supabase Auth emails (sign-up confirmation, invite, magic
// link, email change, password reset, verification code, and the security
// notifications). Writes each template to supabase/templates/<name>.html and,
// with --push, saves them with their subjects to the linked Supabase project
// through the Management API (token from supabase/.env.cli).
//
//   node scripts/email-templates.mjs          # write the files only
//   node scripts/email-templates.mjs --push   # write and upload

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://oracle-cfc.vercel.app';
const LOGO = `${SITE}/oracle-logo.png`;

const NAVY = '#002060';
const NAVY_2 = '#1d3f9e';
const GOLD = '#a58e72';
const INK = '#0f172a';
const INK_2 = '#334155';
const MUTED = '#64748b';
const LINE = '#e2e8f0';
const SOFT = '#f1f5f9';
const FONT = "'DM Sans', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

const button = (label, url = '{{ .ConfirmationURL }}') => `
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 8px;">
                <tr><td align="center" bgcolor="${NAVY}" style="border-radius:12px;background:${NAVY};background-image:linear-gradient(135deg,${NAVY},${NAVY_2});">
                  <a href="${url}" target="_blank" style="display:inline-block;padding:14px 30px;font-family:${FONT};font-size:15px;font-weight:600;line-height:1;color:#ffffff;text-decoration:none;border-radius:12px;">${label}</a>
                </td></tr>
              </table>
              <p style="margin:18px 0 0;font-family:${FONT};font-size:12.5px;line-height:1.6;color:${MUTED};">If the button does not work, copy this link into your browser:<br><a href="${url}" target="_blank" style="color:${NAVY_2};word-break:break-all;">${url}</a></p>`;

const codeBox = (label = 'Your verification code') => `
              <p style="margin:26px 0 8px;font-family:${FONT};font-size:12px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:${MUTED};">${label}</p>
              <div style="display:inline-block;padding:14px 22px;border:1px solid ${LINE};border-left:5px solid ${GOLD};border-radius:12px;background:${SOFT};font-family:'SFMono-Regular',Consolas,'Liberation Mono',monospace;font-size:28px;font-weight:700;letter-spacing:0.28em;color:${NAVY};">{{ .Token }}</div>`;

const note = (text, tone = 'info') => {
  const colors = tone === 'warn' ? ['#fef3c7', '#b45309'] : [SOFT, INK_2];
  return `
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:26px 0 0;">
                <tr><td style="padding:12px 14px;border-radius:10px;background:${colors[0]};font-family:${FONT};font-size:13px;line-height:1.55;color:${colors[1]};">${text}</td></tr>
              </table>`;
};

const detail = (label, value) => `
                <tr>
                  <td style="padding:8px 0;width:38%;font-family:${FONT};font-size:13px;font-weight:600;color:${MUTED};vertical-align:top;">${label}</td>
                  <td style="padding:8px 0;width:14px;font-family:${FONT};font-size:13px;font-weight:600;color:${MUTED};vertical-align:top;">:</td>
                  <td style="padding:8px 0;font-family:${FONT};font-size:14px;color:${INK};vertical-align:top;word-break:break-word;">${value}</td>
                </tr>`;

const details = (rows) => `
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0 0;border-top:1px solid ${LINE};border-bottom:1px solid ${LINE};">${rows.join('')}
              </table>`;

function layout({ preheader, eyebrow, title, intro, body, footerNote }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${title}</title>
</head>
<body style="margin:0;padding:0;background:#eef2f7;-webkit-text-size-adjust:100%;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${preheader}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#eef2f7" style="background:#eef2f7;">
    <tr>
      <td align="center" style="padding:32px 14px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
          <tr>
            <td bgcolor="${NAVY}" style="padding:22px 28px;border-radius:18px 18px 0 0;background:${NAVY};background-image:linear-gradient(135deg,${NAVY},#001540);">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td style="padding-right:12px;vertical-align:middle;"><img src="${LOGO}" width="38" height="33" alt="Oracle" style="display:block;border:0;width:38px;height:33px;"></td>
                  <td style="vertical-align:middle;font-family:${FONT};">
                    <div style="font-size:18px;font-weight:700;letter-spacing:0.22em;color:#ffffff;">ORACLE</div>
                    <div style="font-size:11px;letter-spacing:0.06em;color:rgba(255,255,255,0.72);">Couples for Christ · Member Portal</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr><td height="4" bgcolor="${GOLD}" style="height:4px;line-height:4px;font-size:0;background:${GOLD};">&nbsp;</td></tr>
          <tr>
            <td bgcolor="#ffffff" style="padding:34px 32px 30px;background:#ffffff;border-radius:0 0 18px 18px;box-shadow:0 10px 30px rgba(15,23,42,0.08);">
              <p style="margin:0 0 8px;font-family:${FONT};font-size:12px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:${GOLD};">${eyebrow}</p>
              <h1 style="margin:0;font-family:${FONT};font-size:24px;font-weight:700;line-height:1.3;color:${INK};">${title}</h1>
              <p style="margin:14px 0 0;font-family:${FONT};font-size:15px;line-height:1.65;color:${INK_2};">${intro}</p>${body}
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:22px 20px 0;font-family:${FONT};font-size:12px;line-height:1.6;color:${MUTED};">
              ${footerNote}<br>
              Sent by Oracle Portal to {{ .Email }} · <a href="${SITE}" target="_blank" style="color:${MUTED};">${SITE.replace('https://', '')}</a><br>
              This is an automated message; replies are not read.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
`;
}

const IGNORE = 'If you did not ask for this, you can ignore this email. Your account stays as it is.';
const SECURITY = 'If you did not make this change, reset your password right away and tell your Oracle administrator.';

// key: Supabase's template name. subject, then the HTML.
const TEMPLATES = {
  confirmation: {
    subject: 'Confirm your email for Oracle',
    html: layout({
      preheader: 'Confirm your email address to finish setting up your Oracle account.',
      eyebrow: 'Welcome to Oracle', title: 'Confirm your email address',
      intro: 'Thanks for joining Oracle, the Couples for Christ member portal. Confirm that <b>{{ .Email }}</b> is your email address to finish setting up your account.',
      body: button('Confirm Email'),
      footerNote: IGNORE,
    }),
  },
  invite: {
    subject: "You're invited to Oracle",
    html: layout({
      preheader: 'You have been invited to the Oracle member portal.',
      eyebrow: 'Invitation', title: "You're invited to Oracle",
      intro: 'You have been given an account on Oracle, the Couples for Christ member portal for directories, formation tracking, activities and reports. Accept the invitation to set your password and sign in.',
      body: button('Accept Invitation') + note('The invitation link works once and expires after a while. If it has expired, ask your Oracle administrator to send a new one.'),
      footerNote: 'If you were not expecting this invitation, you can ignore this email.',
    }),
  },
  magic_link: {
    subject: 'Your Oracle sign-in link',
    html: layout({
      preheader: 'Use this link to sign in to Oracle.',
      eyebrow: 'Sign in', title: 'Your sign-in link',
      intro: 'Use the button below to sign in to Oracle as <b>{{ .Email }}</b>. No password is needed.',
      body: button('Sign In to Oracle') + note('The link works once and expires in one hour.'),
      footerNote: IGNORE,
    }),
  },
  email_change: {
    subject: 'Confirm your new email for Oracle',
    html: layout({
      preheader: 'Confirm the new email address for your Oracle account.',
      eyebrow: 'Account', title: 'Confirm your new email address',
      intro: 'You asked to change the email address on your Oracle account. Confirm the change to start signing in with the new address.',
      body: details([detail('Current email', '{{ .Email }}'), detail('New email', '{{ .NewEmail }}')]) + button('Confirm New Email'),
      footerNote: 'If you did not ask to change your email, ignore this email and your address stays the same.',
    }),
  },
  recovery: {
    subject: 'Reset your Oracle password',
    html: layout({
      preheader: 'Reset the password for your Oracle account.',
      eyebrow: 'Password reset', title: 'Reset your password',
      intro: 'We received a request to reset the password for <b>{{ .Email }}</b> on Oracle. Use the button below to choose a new one.',
      body: button('Reset Password') + note('This link works once and expires in one hour. For your security, never share it with anyone, including Oracle administrators.', 'warn'),
      footerNote: 'If you did not ask to reset your password, you can ignore this email. Your password stays the same.',
    }),
  },
  reauthentication: {
    subject: '{{ .Token }} is your Oracle verification code',
    html: layout({
      preheader: 'Your Oracle verification code: {{ .Token }}',
      eyebrow: 'Verification', title: 'Confirm it is you',
      intro: 'Enter this code in Oracle to confirm your identity before continuing.',
      body: codeBox() + note('The code expires in one hour. Never share it with anyone.', 'warn'),
      footerNote: 'If you did not ask for this code, someone may know your password. Change it right away.',
    }),
  },
  password_changed_notification: {
    subject: 'Your Oracle password was changed',
    html: layout({
      preheader: 'The password for your Oracle account was changed.',
      eyebrow: 'Security notice', title: 'Your password was changed',
      intro: 'The password for your Oracle account <b>{{ .Email }}</b> was just changed.',
      body: note(SECURITY, 'warn') + button('Open Oracle', SITE),
      footerNote: 'You are receiving this because it concerns the security of your account.',
    }),
  },
  email_changed_notification: {
    subject: 'Your Oracle email address was changed',
    html: layout({
      preheader: 'The email address for your Oracle account was changed.',
      eyebrow: 'Security notice', title: 'Your email address was changed',
      intro: 'The email address for your Oracle account was changed.',
      body: details([detail('Old email', '{{ .OldEmail }}'), detail('New email', '{{ .Email }}')]) + note(SECURITY, 'warn'),
      footerNote: 'You are receiving this because it concerns the security of your account.',
    }),
  },
  phone_changed_notification: {
    subject: 'Your Oracle phone number was changed',
    html: layout({
      preheader: 'The phone number for your Oracle account was changed.',
      eyebrow: 'Security notice', title: 'Your phone number was changed',
      intro: 'The phone number for your Oracle account <b>{{ .Email }}</b> was changed.',
      body: details([detail('Old phone', '{{ .OldPhone }}'), detail('New phone', '{{ .Phone }}')]) + note(SECURITY, 'warn'),
      footerNote: 'You are receiving this because it concerns the security of your account.',
    }),
  },
  identity_linked_notification: {
    subject: 'A sign-in method was added to your Oracle account',
    html: layout({
      preheader: 'A new sign-in method was linked to your Oracle account.',
      eyebrow: 'Security notice', title: 'A sign-in method was added',
      intro: 'Your <b>{{ .Provider }}</b> account can now be used to sign in to Oracle as <b>{{ .Email }}</b>.',
      body: note(SECURITY, 'warn'),
      footerNote: 'You are receiving this because it concerns the security of your account.',
    }),
  },
  identity_unlinked_notification: {
    subject: 'A sign-in method was removed from your Oracle account',
    html: layout({
      preheader: 'A sign-in method was removed from your Oracle account.',
      eyebrow: 'Security notice', title: 'A sign-in method was removed',
      intro: 'Your <b>{{ .Provider }}</b> account can no longer be used to sign in to Oracle as <b>{{ .Email }}</b>.',
      body: note(SECURITY, 'warn'),
      footerNote: 'You are receiving this because it concerns the security of your account.',
    }),
  },
  mfa_factor_enrolled_notification: {
    subject: 'A verification method was added to your Oracle account',
    html: layout({
      preheader: 'A new sign-in verification method was added to your Oracle account.',
      eyebrow: 'Security notice', title: 'A verification method was added',
      intro: 'A <b>{{ .FactorType }}</b> verification method was added to your Oracle account <b>{{ .Email }}</b>.',
      body: note(SECURITY, 'warn'),
      footerNote: 'You are receiving this because it concerns the security of your account.',
    }),
  },
  mfa_factor_unenrolled_notification: {
    subject: 'A verification method was removed from your Oracle account',
    html: layout({
      preheader: 'A sign-in verification method was removed from your Oracle account.',
      eyebrow: 'Security notice', title: 'A verification method was removed',
      intro: 'A <b>{{ .FactorType }}</b> verification method was removed from your Oracle account <b>{{ .Email }}</b>.',
      body: note(SECURITY, 'warn'),
      footerNote: 'You are receiving this because it concerns the security of your account.',
    }),
  },
};

const outDir = join(ROOT, 'supabase', 'templates');
mkdirSync(outDir, { recursive: true });
for (const [name, template] of Object.entries(TEMPLATES)) writeFileSync(join(outDir, `${name}.html`), template.html);
console.log(`Wrote ${Object.keys(TEMPLATES).length} templates to supabase/templates/`);

if (process.argv.includes('--push')) {
  const env = Object.fromEntries(readFileSync(join(ROOT, 'supabase', '.env.cli'), 'utf8').split('\n')
    .map((line) => line.match(/^\s*([A-Z_]+)\s*=\s*"?([^"\n]*)"?\s*$/)).filter(Boolean).map((match) => [match[1], match[2]]));
  const ref = readFileSync(join(ROOT, 'supabase', '.temp', 'project-ref'), 'utf8').trim();
  const body = {};
  for (const [name, template] of Object.entries(TEMPLATES)) {
    body[`mailer_subjects_${name}`] = template.subject;
    body[`mailer_templates_${name}_content`] = template.html;
  }
  const response = await fetch(`https://api.supabase.com/v1/projects/${ref}/config/auth`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    console.error('Upload failed:', response.status, (await response.text()).slice(0, 500));
    process.exit(1);
  }
  console.log('Uploaded the templates and subjects to Supabase.');
}
