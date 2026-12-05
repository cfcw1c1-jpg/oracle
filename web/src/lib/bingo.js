import { seededRandom } from '@/lib/gameKit';

// Bingo (75 balls). A player's card comes from the round and the player's key
// (Member ID, or "guest:<name>"), so the phone, a printed card and the host's
// check always agree without storing cards anywhere.
export const LETTERS = ['B', 'I', 'N', 'G', 'O'];
export const LETTER_COLORS = ['#2563eb', '#e11d48', '#16a34a', '#f59e0b', '#9333ea'];
export const letterOf = (number) => LETTERS[Math.min(4, Math.floor((number - 1) / 15))];
export const colorOf = (number) => LETTER_COLORS[Math.min(4, Math.floor((number - 1) / 15))];

export const PATTERNS = {
  line: { label: 'Any line', hint: 'A full row, column or diagonal' },
  corners: { label: 'Four corners', hint: 'All four corner squares' },
  x: { label: 'Letter X', hint: 'Both diagonals' },
  full: { label: 'Blackout', hint: 'Every square on the card' },
};

// card[column][row]; the centre is 0 (FREE).
export function makeCard(round, playerKey) {
  const random = seededRandom(`${round}|${playerKey}`);
  return LETTERS.map((_, column) => {
    const pool = Array.from({ length: 15 }, (__, index) => column * 15 + index + 1);
    for (let index = pool.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(random() * (index + 1));
      [pool[index], pool[swap]] = [pool[swap], pool[index]];
    }
    const picked = pool.slice(0, 5).sort((a, b) => a - b);
    if (column === 2) picked[2] = 0;
    return picked;
  });
}

// The squares (column, row) a pattern needs, as lists; any one list completes it.
function patternLines(pattern) {
  const rows = [0, 1, 2, 3, 4];
  const diagonals = [rows.map((index) => [index, index]), rows.map((index) => [index, 4 - index])];
  if (pattern === 'corners') return [[[0, 0], [4, 0], [0, 4], [4, 4]]];
  if (pattern === 'x') return [[...diagonals[0], ...diagonals[1]]];
  if (pattern === 'full') return [rows.flatMap((column) => rows.map((row) => [column, row]))];
  return [
    ...rows.map((row) => rows.map((column) => [column, row])),
    ...rows.map((column) => rows.map((row) => [column, row])),
    ...diagonals,
  ];
}

// The winning squares if the card has the pattern with the numbers called, else null.
export function winningSquares(card, called, pattern) {
  const calledSet = called instanceof Set ? called : new Set(called);
  const isMarked = ([column, row]) => card[column][row] === 0 || calledSet.has(card[column][row]);
  return patternLines(pattern).find((line) => line.every(isMarked)) ?? null;
}

// For the pattern picture: which squares (column-row) it uses.
export function patternSquares(pattern) {
  if (pattern === 'line') return new Set([0, 1, 2, 3, 4].map((column) => `${column}-2`));
  return new Set(patternLines(pattern)[0].map(([column, row]) => `${column}-${row}`));
}
