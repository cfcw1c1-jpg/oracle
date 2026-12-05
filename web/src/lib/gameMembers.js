import { supabase } from '@/lib/supabase';

// Member details for games (Team Picker households, Who Am I clues, the
// Spotlight's celebrants). Row-level security limits them to the account's areas.
export const GAME_MEMBER_COLUMNS = 'MemberIDNo, Lastname, Firstname, AreaName, PastoralService, NameOfHouseholdHead, SpouseName, YearRegistered, Status, Birthday, WeddingDate, ClpGraduationDate';

export async function membersByIds(ids) {
  const unique = [...new Set(ids.filter(Boolean).map((id) => String(id).trim().toUpperCase()))];
  const found = new Map();
  for (let index = 0; index < unique.length; index += 200) {
    const { data, error } = await supabase.from('members').select(GAME_MEMBER_COLUMNS).in('MemberIDNo', unique.slice(index, index + 200));
    if (error) throw error;
    (data ?? []).forEach((member) => found.set(String(member.MemberIDNo).toUpperCase(), member));
  }
  return found;
}

// Every member the account can see, a page at a time.
export async function allMembers(columns = GAME_MEMBER_COLUMNS) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('members').select(columns).order('MemberIDNo').range(from, from + 999);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) return rows;
  }
}

// "1987-03-14" (or a timestamp) → { month: 3, day: 14, year: 1987 }.
export function dateParts(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ''));
  return match ? { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) } : null;
}
