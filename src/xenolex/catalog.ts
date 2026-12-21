// The existing v9 notes channel survives Save As, JSON export and binary share links.
// Never select a solver from a project name (users can freely rename a save).
export const XENOLEX = 'Xenolex';
export interface Letter {
  readonly mode: 'Wild' | 'Guided';
  readonly key: string;
}
const wild = new Set(['X0', 'Pip2', 'U2', 'O1', 'Y1']);
export function readLetter(notes: string): Letter | undefined {
  const m = /^Xenolex\/1 (Wild|Guided) ((?:[A-Z]|Ion|Ix|Ph|Pip|Tek|Wy)[012])(?:\n|$)/.exec(notes);
  if (!m || (m[1] === 'Wild' && !wild.has(m[2]!))) return undefined;
  return { mode: m[1] === 'Wild' ? 'Wild' : 'Guided', key: m[2]! };
}
export function letterNotes(letter?: Letter): string {
  if (!letter) return '';
  return 'Xenolex/1 ' + letter.mode + ' ' + letter.key +
    '\nXenolex after Jade Ellipsis, A Read Her, p. 7. CC BY-NC-SA 4.0 https://creativecommons.org/licenses/by-nc-sa/4.0/';
}
