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
