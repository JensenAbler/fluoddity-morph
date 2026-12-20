import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadImported, normName, pendingFavorites, saveImported } from './favoritesInbox.ts';

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k: string) => data.get(k) ?? null,
    key: (i: number) => [...data.keys()][i] ?? null,
    removeItem: (k: string) => void data.delete(k),
    setItem: (k: string, v: string) => void data.set(k, String(v)),
  };
}

test('pending favorites skip names already in the pool or brought in before', () => {
  const pending = pendingFavorites(
    ['Paisley', 'Whisker Pearls', 'Night Sail', 'Kelp-Snake'],
    ['night sail', 'Liked 1'],
    new Set(['kelp snake']),
  );
  assert.deepEqual(pending, ['Paisley', 'Whisker Pearls']);
});

test('imported names round-trip through storage, normalized', () => {
  const storage = memoryStorage();
  assert.deepEqual([...loadImported(storage)], []);
  assert.equal(saveImported(['Paisley', 'Whisker_Pearls', 'paisley'], storage), true);
  assert.deepEqual([...loadImported(storage)].sort(), ['paisley', 'whisker pearls']);
  assert.equal(normName(' Comet-Seeds '), 'comet seeds');
});

test('unreadable or missing storage gives an empty set and never throws', () => {
  const storage = memoryStorage();
  storage.setItem('fluoddity-morph.favorites-imported.v1', '{not json');
  assert.deepEqual([...loadImported(storage)], []);
  assert.deepEqual([...loadImported(null)], []);
  assert.equal(saveImported(['x'], null), false);
});
