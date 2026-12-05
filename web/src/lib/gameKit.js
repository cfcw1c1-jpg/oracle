// Shared helpers for the Games page: fair randomness, names, dates, sound.

// ---------- Randomness ----------
// crypto.getRandomValues with rejection sampling, so every outcome is equally likely.

export function randomInt(max) {
  if (max <= 1) return 0;
  const limit = Math.floor(0x100000000 / max) * max;
  const buffer = new Uint32Array(1);
  do {
    crypto.getRandomValues(buffer);
  } while (buffer[0] >= limit);
  return buffer[0] % max;
}

export function shuffle(list) {
  const copy = [...list];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = randomInt(index + 1);
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

export const randomId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 12);

// Repeatable random numbers from a text seed (Bingo cards: the same player in
// the same round always gets the same card, so the host can check a claim).
function hashText(text) {
  let hash = 1779033703 ^ text.length;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 3432918353);
    hash = (hash << 13) | (hash >>> 19);
  }
  return () => {
    hash = Math.imul(hash ^ (hash >>> 16), 2246822507);
    hash = Math.imul(hash ^ (hash >>> 13), 3266489909);
    return (hash ^= hash >>> 16) >>> 0;
  };
}
export function seededRandom(seedText) {
  let state = hashText(seedText)();
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- Names and dates ----------

const TZ = 'Asia/Manila';
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function titleCase(text) {
  return String(text ?? '').toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, gap, letter) => gap + letter.toUpperCase()).trim();
}

// "LASTNAME, FIRSTNAME" reads better on a screen as "Firstname Lastname".
export function displayName(name) {
  const [last, first] = String(name ?? '').split(/,\s*/);
  return titleCase(first ? `${first} ${last}` : name);
}

export function memberLabel(member) {
  return titleCase(`${member.Firstname ?? ''} ${member.Lastname ?? ''}`) || member.MemberIDNo;
}

export function manilaDay(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

export function formatDay(iso) {
  return iso ? new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso)) : '';
}

export function normalizeKey(text) {
  return String(text ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// The people of an activity, one per Member ID (or name), as game entries.
export function peopleOf(activity) {
  return (activity?.attendees ?? []).map((attendee) => ({
    key: attendee.memberId || `name:${attendee.name.toUpperCase()}`,
    memberId: attendee.memberId,
    name: attendee.name,
    label: displayName(attendee.name),
  }));
}

// ---------- Saved state (this device) ----------

export function loadSaved(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null');
    return value ?? fallback;
  } catch {
    return fallback;
  }
}
export function saveLocal(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private browsing can refuse storage; the game still works for this visit.
  }
}

// ---------- Sound (Web Audio, no files) ----------
// Browsers allow sound only after a tap or key press on the page.

let audio = null;
let muted = false;
export function setMuted(value) {
  muted = Boolean(value);
}
export function unlockSound() {
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume().catch(() => null);
  } catch {
    audio = null;
  }
}
export function tone(frequency, start = 0, length = 0.2, { type = 'triangle', volume = 0.15 } = {}) {
  if (muted) return;
  unlockSound();
  if (!audio || audio.state !== 'running') return;
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  oscillator.type = type;
  oscillator.frequency.value = frequency;
  const at = audio.currentTime + start;
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(volume, at + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  oscillator.connect(gain).connect(audio.destination);
  oscillator.start(at);
  oscillator.stop(at + length + 0.02);
}
export const sounds = {
  tick: () => tone(1400 + Math.random() * 200, 0, 0.04, { type: 'square', volume: 0.05 }),
  ding: () => { tone(880, 0, 0.25, { volume: 0.14 }); tone(1318.5, 0.08, 0.35, { volume: 0.1 }); },
  pop: () => tone(660 + Math.random() * 220, 0, 0.12, { type: 'sine', volume: 0.12 }),
  wrong: () => { tone(220, 0, 0.25, { type: 'sawtooth', volume: 0.06 }); tone(180, 0.15, 0.35, { type: 'sawtooth', volume: 0.06 }); },
  fanfare: () => {
    [523.25, 659.25, 783.99, 1046.5].forEach((frequency, index) => tone(frequency, index * 0.11, 0.35, { volume: 0.16 }));
    tone(1318.5, 0.5, 0.7, { volume: 0.12 });
  },
};
