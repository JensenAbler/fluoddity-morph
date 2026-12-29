import assert from 'node:assert/strict';
import test from 'node:test';
import { matchingRules } from './inspectRules.ts';

const rules = {
  Core: ['Medusa'],
  Custom: ['Medusa', 'Café Rain'],
  Favorites: ['New 115', 'Wild 114 · Midnight Sky'],
  Archive: ['Old Orbit'],
};

test('Rules preserve folder identity and include archived and user saves', () => {
  assert.equal(matchingRules(rules, '', '').length, 6);
  assert.deepEqual(matchingRules(rules, '', 'medusa'), [
    { category: 'Core', name: 'Medusa' },
    { category: 'Custom', name: 'Medusa' },
  ]);
  assert.deepEqual(matchingRules(rules, 'Custom', 'medusa'), [{ category: 'Custom', name: 'Medusa' }]);
  assert.deepEqual(matchingRules(rules, 'Core', '115'), []);
});

test('Rule search combines folder and name and tolerates partial words and accents', () => {
  assert.deepEqual(matchingRules(rules, '', 'SKY  favorites 114'), [
    { category: 'Favorites', name: 'Wild 114 · Midnight Sky' },
  ]);
  assert.deepEqual(matchingRules(rules, '', 'cafe'), [{ category: 'Custom', name: 'Café Rain' }]);
});
