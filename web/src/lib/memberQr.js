import { qrPng } from '@/lib/qr';

// Reads a Member ID out of whatever a member's QR code holds: the ID itself
// ("PM-2021-337029"), a link carrying it (?memberId=... or as the last part
// of the path), or a few lines of text with the ID among them.

const ID_PATTERN = /\b[A-Z]{2,4}-\d{4,}(?:-\d{3,})?\b/i;
const ID_PARAMS = ['memberId', 'memberid', 'member_id', 'MemberIDNo', 'id', 'member', 'mid'];

export function memberIdFromQr(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;

  if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      for (const name of ID_PARAMS) {
        const value = url.searchParams.get(name);
        if (value?.trim()) return clean(value);
      }
      const last = url.pathname.split('/').filter(Boolean).pop();
      if (last && ID_PATTERN.test(decodeURIComponent(last))) return clean(decodeURIComponent(last).match(ID_PATTERN)[0]);
    } catch {
      // Not a usable link; read it as text below.
    }
  }

  const match = raw.match(ID_PATTERN);
  if (match) return clean(match[0]);
  // A bare ID in another shape (digits only, say): one short word.
  if (raw.length <= 40 && !/\s/.test(raw) && !/^https?:/i.test(raw)) return clean(raw);
  return null;
}

const clean = (value) => String(value).trim().toUpperCase();

// What a member's own QR code holds: their Member ID and nothing else, so
// any scanner (a phone camera, the Attendance Scanner) reads back exactly the ID.
export function memberQrValue(member) {
  return String(member?.MemberIDNo ?? '').trim();
}

// File-name-safe form of an ID, for downloaded QR images.
export const memberQrFileName = (member) => `qr-${memberQrValue(member).replace(/[^\w-]+/g, '-') || 'member'}.png`;

// Caption under a downloaded QR: the ID first so it is never cut off, then the name.
export function memberQrCaption(member) {
  const name = [member?.Lastname, member?.Firstname].map((part) => String(part ?? '').trim()).filter(Boolean).join(', ');
  return name ? `${memberQrValue(member)} · ${name}` : memberQrValue(member);
}

// One zip of QR images, one PNG per member (named by Member ID), for printing
// ID cards in bulk. onProgress(done, total) reports as it goes.
export async function downloadMemberQrZip(members, fileName, onProgress = () => {}) {
  const { zipSync } = await import('fflate');
  const files = {};
  const withIds = members.filter((member) => memberQrValue(member));
  for (const [index, member] of withIds.entries()) {
    let name = memberQrFileName(member);
    for (let n = 2; files[name]; n += 1) name = memberQrFileName(member).replace(/\.png$/, `-${n}.png`);
    const blob = await qrPng(memberQrValue(member), memberQrCaption(member), 600);
    files[name] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
    onProgress(index + 1, withIds.length);
  }
  const url = URL.createObjectURL(new Blob([zipSync(files)], { type: 'application/zip' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
  return withIds.length;
}
