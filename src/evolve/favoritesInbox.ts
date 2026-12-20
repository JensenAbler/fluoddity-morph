/**
 * Shipped favorites (`configs/Favorites/`) that join a pool this browser
 * ALREADY HAS.
 *
 * The pool only seeds from the save library when localStorage holds no pool
 * (`Orchestrator.initPool`), so a creature added to the library later never
 * reached a device that had evolved before. Jensen rated the nursery and
 * review-study creatures (Dec 20) and asked for every one he liked, Claude's
 * and ChatGPT's, to join the pool he evolves from. This adds each shipped
 * favorite to an existing pool ONCE: the names already brought in are kept
 * here, so one he removes or mutes later stays as he left it.
 *
 * Every access is guarded, like the pool itself: a browser with no storage
 * simply has nothing remembered, and the merge never stops the app.
 */

/** The shipped category whose entries are merged into existing pools. */
export const FAVORITES_CATEGORY = 'Favorites';

const KEY = 'fluoddity-morph.favorites-imported.v1';

/** The pool's name comparison: case-free, dashes and underscores as spaces. */
export function normName(name: string): string {
  return name.toLowerCase().replace(/[-_]+/g, ' ').trim();
}

/**
 * Favorites still to add: not brought in before, and not already in the pool
 * under the same name. In shipped order.
 */
export function pendingFavorites(
  favorites: readonly string[],
  poolNames: readonly string[],
  imported: ReadonlySet<string>,
): string[] {
  const inPool = new Set(poolNames.map(normName));
  return favorites.filter((n) => !imported.has(normName(n)) && !inPool.has(normName(n)));
}

export function loadImported(storage: Storage | null = safeStorage()): Set<string> {
  if (storage === null) return new Set();
  try {
    const raw = storage.getItem(KEY);
    const parsed: unknown = raw === null ? [] : JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

export function saveImported(
  names: Iterable<string>,
  storage: Storage | null = safeStorage(),
): boolean {
  if (storage === null) return false;
  try {
    storage.setItem(KEY, JSON.stringify([...new Set([...names].map(normName))].sort()));
    return true;
  } catch {
    return false;
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
