import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ConfigStore } from '../config/configStore.ts';
import type { Manifest } from '../config/manifest.ts';
import { fromDocument, toDocument } from '../config/persistence.ts';
import { encodeDocument, decodeDocument } from '../config/shareCodec.ts';
import { loadSavedInto } from '../orchestrator/projectCommands.ts';
import { makeProject, renamed, editSelected } from '../project/project.ts';
import { readLetter, letterNotes, XENOLEX } from './catalog.ts';
import { xenolexEntries } from './folder.ts';
import { createPhysics } from './guided/physics.js';

const read = (file: string) =>
  JSON.parse(readFileSync(new URL('../../public/configs/' + file, import.meta.url), 'utf8'));
const manifest = read('manifest.json') as Manifest;
const saves = manifest.categories.find(c => c.name === XENOLEX)!.entries;

test('File > Load lists one protected category outside the ordinary cycle', () => {
  const store = ConfigStore.forTesting(manifest);
  const catalog = store.catalog();
  assert.equal(catalog.categories[XENOLEX]!.length, 101);
  assert.equal(saves.filter(s => s.name.startsWith('Wild - ')).length, 5);
  for (const script of ['Abrahadabra', 'Ogdoad', 'CZN']) {
    assert.equal(saves.filter(s => s.name.startsWith('Guided - ' + script + ' ')).length, 32);
  }
  for (const s of saves) {
    assert.equal(store.entry(XENOLEX, s.name)?.source, 'manifest');
    assert.equal(catalog.order.includes(s.name), false);
  }
});

test('File > Load follows the Xenolex order in all four groups', () => {
  const names = ConfigStore.forTesting(manifest).catalog().categories[XENOLEX]!;
  const expected = [
    'A B C D E G H I', 'J K L M N O P Q', 'U R S T V F X W', 'Y Z Ph Ix Ion Wy Pip Tek',
  ].join(' ').split(' ');
  for (const script of ['Abrahadabra', 'Ogdoad', 'CZN']) {
    const prefix = 'Guided - ' + script + ' ';
    assert.deepEqual(xenolexEntries(names, prefix), expected.map(sign => prefix + sign));
  }
  assert.deepEqual(xenolexEntries(names, 'Wild - '), [
    'Wild - Ogdoad O', 'Wild - CZN U', 'Wild - Abrahadabra X', 'Wild - Ogdoad Y', 'Wild - CZN Pip',
  ]);
});

test('Every Xenolex save keeps its identity in Save As, export and Studio links', () => {
  const ids = new Set<string>();
  for (const entry of saves) {
    const saved = fromDocument(read(entry.path));
    const project = loadSavedInto(makeProject({configs:saved.configs}), entry.name, saved);
    const letter = project.xenolex!;
    assert.ok(letter);
    const script = ['Abrahadabra', 'Ogdoad', 'CZN'][Number(letter.key.slice(-1))];
    assert.equal(entry.name, letter.mode + ' - ' + script + ' ' + letter.key.slice(0,-1));
    ids.add(letter.mode + letter.key);
    const copy = renamed(project, 'My own save');
    const doc = toDocument(copy.configs, copy.world, letterNotes(copy.xenolex));
    const restored = fromDocument(decodeDocument(encodeDocument(doc)));
    assert.deepEqual(readLetter(restored.notes), letter);
    assert.deepEqual(restored.configs[0]!.rule, saved.configs[0]!.rule.map(Math.fround));
    const regular = loadSavedInto(copy, entry.name, { ...saved, notes: '' });
    assert.equal(regular.xenolex, undefined);
    assert.equal(editSelected(copy, 'drag', .3).xenolex, undefined);
    assert.equal(editSelected(copy, 'colorOffset', .1).xenolex, letter);
  }
  assert.equal(ids.size, 101);
  for (const text of ['CZN U', 'Xenolex/1 Wild A0', 'Xenolex/1 Guided A3', 'Xenolex/1 Guided A1x']) {
    assert.equal(readLetter(text), undefined);
  }
});

test('Changing a Guided save retains the swarm, while reset starts a new one', () => {
  const player = createPhysics('Pip0');
  const before = player.p;
  const tags = player.tag;
  const first = before.slice();
  player.setKey('I2');
  player.step(30);
  player.setKey('K1');
  player.step(9);
  assert.equal(player.p, before);
  assert.equal(player.tag, tags);
  assert.ok(player.p.every(Number.isFinite));
  assert.notDeepEqual(player.p, first);
  player.reset();
  assert.notEqual(player.p, before);
  assert.equal(player.p.length, 6000 * 4);
});
