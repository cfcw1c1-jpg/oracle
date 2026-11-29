// Kept apart from ogdRun.mjs so pages that only list logins do not load the browser.

export const isComplete = (row) => Boolean(row?.gmail_password_enc && row?.ogd_password_enc);

// Whose logins a run uses. Each person keeps their own Members Portal login
// and Gmail per chapter (a Chapter Head and the MSG never share one), and a
// task runs with the logins of the person who started it. Someone with no
// logins of their own for the chapter (an Activities encoder, say) borrows a
// teammate's: the one that last signed in, else the newest saved.
export function pickConnection(rows, userId) {
  const own = rows.find((row) => row.profile_id === userId);
  if (isComplete(own)) return own;
  const usable = rows.filter(isComplete);
  usable.sort((a, b) => String(b.last_success_at ?? '').localeCompare(String(a.last_success_at ?? '')));
  return usable[0] ?? null;
}
