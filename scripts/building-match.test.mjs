// Unit tests for the custom-building helpers. Run: npm test (Node 23.6+ runs the .ts import directly).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  candidateSlugs,
  cleanBuildingName,
  findBuildingByName,
  matchPlaceName,
  nearestBuilding,
  slugifyBuilding,
  suggestedNameFromAddress,
} from '../src/lib/building-match.ts';

const { buildings: KNOWN } = JSON.parse(readFileSync(new URL('../config/buildings.json', import.meta.url), 'utf8'));

test('slugs follow the existing style: lowercase letters and digits', () => {
  assert.equal(slugifyBuilding('Campus Recreation Center'), 'campusrecreationcenter');
  assert.equal(slugifyBuilding('  ES&T  '), 'esandt');
  assert.equal(slugifyBuilding('Café Ünique #2'), 'cafeunique2');
  assert.equal(slugifyBuilding('x'.repeat(80)).length, 40);
});

test('typed names find bundled buildings by slug, name or parenthetical', () => {
  assert.equal(findBuildingByName('klaus', KNOWN)?.id, 'klaus');
  assert.equal(findBuildingByName('  College of Computing ', KNOWN)?.id, 'coc');
  assert.equal(findBuildingByName('COC', KNOWN)?.id, 'coc');
  assert.equal(findBuildingByName('Clough Commons', KNOWN)?.id, 'culc');
  assert.equal(findBuildingByName('culc', KNOWN)?.id, 'culc');
  assert.equal(findBuildingByName('scheller', KNOWN)?.id, 'scheller');
  assert.equal(findBuildingByName('es&t', KNOWN)?.id, 'est');
  assert.equal(findBuildingByName('Campus Recreation Center', KNOWN), null);
  assert.equal(findBuildingByName('   ', KNOWN), null);
});

test('typed names find organizer-added buildings too', () => {
  const list = [...KNOWN, { id: 'campusrecreationcenter', name: 'Campus Recreation Center' }];
  assert.equal(findBuildingByName('campus recreation center', list)?.id, 'campusrecreationcenter');
});

test('geocoded place names match a contained building name, longest first, never short slugs', () => {
  assert.equal(matchPlaceName('Klaus Advanced Computing Building', KNOWN)?.id, 'klaus');
  assert.equal(matchPlaceName('College of Computing Building', KNOWN)?.id, 'coc');
  assert.equal(matchPlaceName('Clough Undergraduate Learning Commons', KNOWN)?.id, undefined);
  // "ic" and "coc" are too short to match inside unrelated words.
  assert.equal(matchPlaceName('Picnic Pavilion', KNOWN), null);
  assert.equal(matchPlaceName(null, KNOWN), null);
});

test('nearest building uses only saved coordinates within the radius', () => {
  const list = [
    { id: 'a', name: 'A', lat: 33.7756, lng: -84.3963 },
    { id: 'b', name: 'B', lat: 33.776, lng: -84.3963 },
    { id: 'c', name: 'C' },
  ];
  assert.equal(nearestBuilding(33.7757, -84.3963, list)?.id, 'a'); // ~11 m from A
  assert.equal(nearestBuilding(33.7759, -84.3963, list)?.id, 'b');
  assert.equal(nearestBuilding(33.79, -84.3963, list), null); // ~1.6 km away
});

test('suggested names come from the place name, else the street address', () => {
  assert.equal(suggestedNameFromAddress({ name: 'Campus Recreation Center', street: 'Ferst Dr', streetNumber: '750' }), 'Campus Recreation Center');
  assert.equal(suggestedNameFromAddress({ name: null, street: 'Ferst Dr', streetNumber: '750' }), '750 Ferst Dr');
  assert.equal(suggestedNameFromAddress({}), '');
});

test('candidate slugs skip bundled slugs and add numeric suffixes', () => {
  const taken = new Set(KNOWN.map((b) => b.id));
  assert.deepEqual(candidateSlugs('Klaus', taken).slice(0, 2), ['klaus2', 'klaus3']);
  assert.equal(candidateSlugs('CRC', taken)[0], 'crc');
  assert.deepEqual(candidateSlugs('!', taken), []);
});

test('names are trimmed, single-spaced and capped at 60 characters', () => {
  assert.equal(cleanBuildingName('  Campus   Rec  '), 'Campus Rec');
  assert.equal(cleanBuildingName('y'.repeat(100)).length, 60);
});
