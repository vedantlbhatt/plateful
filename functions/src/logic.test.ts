import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alertBody, alertBuildings, buildingName, bundledCoords } from './config';
import { ALERT_RADIUS_M, LOCATION_MAX_AGE_MS, nearness, pickNextStudent, splitWaves, type Student } from './recipients';
import { sendExpoPush } from './push';

test('alert text matches "[Food], [Building room], [N] plates left, [tags]"', () => {
  assert.equal(
    alertBody({ food: 'Chipotle burritos', building: 'klaus', room: '1116', platesLeft: 12, tags: ['vegetarian', 'halal'] }),
    'Chipotle burritos, Klaus 1116, 12 plates left, Vegetarian, Halal',
  );
  assert.equal(alertBody({ building: 'coc', platesLeft: 1 }), 'Free food, College of Computing, 1 plate left');
});

test('alert text uses the post\'s stored buildingName for custom and restored buildings', () => {
  assert.equal(
    alertBody({ food: 'Bagels', building: 'campusrecreationcenter', buildingName: 'Campus Recreation Center', room: '', platesLeft: 3 }),
    'Bagels, Campus Recreation Center, 3 plates left',
  );
  // Restored rows can carry slugs outside the bundled list.
  assert.equal(alertBody({ building: 'CRC', platesLeft: 2 }), 'Free food, CRC, 2 plates left');
  assert.equal(buildingName('klaus', '  '), 'Klaus');
  assert.equal(buildingName('klaus', 'Klaus Advanced Computing'), 'Klaus Advanced Computing');
});

test('custom buildings have no bundled neighbours (coordinates decide their range)', () => {
  assert.deepEqual(alertBuildings('campusrecreationcenter'), ['campusrecreationcenter']);
});

const NOW = 1_800_000_000_000;
const st = (uid: string, buildings: string[], extra: Partial<Student> = {}): Student => ({ uid, buildings, pushToken: 'tok', createdAtMs: 0, ...extra });
const KLAUS = bundledCoords.get('klaus')!;

test('every bundled building has coordinates', () => {
  assert.equal(bundledCoords.size, 19);
});

test('wave 1: picked building within 600 m of the post; Tech Square is out of range of Klaus', () => {
  assert.equal(ALERT_RADIUS_M, 600);
  assert.equal(nearness(st('a', ['klaus']), 'klaus', bundledCoords, NOW), 'building');
  // CULC is about 280 m from Klaus; it is not in the old adjacency list for Klaus.
  assert.ok(!alertBuildings('klaus').includes('culc'));
  assert.equal(nearness(st('b', ['culc']), 'klaus', bundledCoords, NOW), 'building');
  // Scheller and CODA are about 780-810 m away.
  assert.equal(nearness(st('c', ['scheller', 'coda']), 'klaus', bundledCoords, NOW), null);
});

test('wave 1: a recent shared location within the radius counts; stale or far ones do not', () => {
  const near = { lat: KLAUS.lat + 0.001, lng: KLAUS.lng, atMs: NOW - 60_000 }; // ~110 m north
  assert.equal(nearness(st('a', ['scheller'], { location: near }), 'klaus', bundledCoords, NOW), 'location');
  const stale = { ...near, atMs: NOW - LOCATION_MAX_AGE_MS - 1 };
  assert.equal(nearness(st('b', ['scheller'], { location: stale }), 'klaus', bundledCoords, NOW), null);
  const far = { lat: KLAUS.lat + 0.01, lng: KLAUS.lng, atMs: NOW }; // ~1.1 km
  assert.equal(nearness(st('c', ['scheller'], { location: far }), 'klaus', bundledCoords, NOW), null);
});

test('wave 1: custom buildings use their saved coordinates, else only exact picks', () => {
  const coords = new Map(bundledCoords);
  coords.set('crc', { lat: 33.7756, lng: -84.4038 }); // west campus, about 750 m from Klaus
  assert.equal(nearness(st('a', ['ic']), 'crc', coords, NOW), 'building'); // IC is about 230 m away
  assert.equal(nearness(st('b', ['klaus']), 'crc', coords, NOW), null);
  // No coordinates: only students who picked it, or its bundled neighbours (none).
  assert.equal(nearness(st('c', ['klaus']), 'nocoords', bundledCoords, NOW), null);
  assert.equal(nearness(st('d', ['nocoords']), 'nocoords', bundledCoords, NOW), 'building');
});

test('splitWaves puts everyone not near into wave 2', () => {
  const { first, rest } = splitWaves([st('a', ['klaus']), st('b', ['scheller']), st('c', ['coda'], { location: { ...KLAUS, atMs: NOW } })], 'klaus', bundledCoords, NOW);
  assert.deepEqual(first.map((s) => [s.uid, s.why]), [['a', 'building'], ['c', 'location']]);
  assert.deepEqual(rest.map((s) => s.uid), ['b']);
});

test('freed plates stay with wave 1 until wave 2 has gone out', () => {
  const near = new Set(['a']);
  const far = st('z', ['scheller']);
  assert.equal(pickNextStudent([far], 'klaus', new Set(), near, false), null);
  assert.equal(pickNextStudent([far], 'klaus', new Set(), near, true)?.uid, 'z');
  assert.equal(pickNextStudent([far, st('a', ['culc'])], 'klaus', new Set(), near, true)?.uid, 'a');
});

test('PUSH_DISABLED sends nothing', async () => {
  const r = await sendExpoPush([{ uid: 'u', to: 'tok', title: 't', body: 'b', data: {} }], { disabled: true, url: 'http://127.0.0.1:1/never' });
  assert.deepEqual(r, [{ uid: 'u', ok: false, error: 'push_disabled' }]);
});

test('adjacency is symmetric', () => {
  assert.ok(alertBuildings('klaus').includes('coc'));
  assert.ok(alertBuildings('coc').includes('klaus'));
  assert.equal(alertBuildings('klaus')[0], 'klaus');
});

test('next student prefers the exact building, skips claimants and token-less users', () => {
  const s = (uid: string, buildings: string[], createdAtMs: number, pushToken: string | null = 'tok') => ({ uid, buildings, createdAtMs, pushToken });
  const pick = pickNextStudent(
    [s('a', ['coc'], 1), s('b', ['klaus'], 3), s('c', ['klaus'], 2), s('d', ['klaus'], 0, null)],
    'klaus',
    new Set(['c']),
  );
  assert.equal(pick?.uid, 'b');
  assert.equal(pickNextStudent([s('a', ['coc'], 1)], 'klaus', new Set(['a'])), null);
});

test('app claims hold 8 min; web claims split between 8 and 12 (A/B)', async () => {
  const { pickHold } = await import('./claims');
  assert.deepEqual(pickHold('app', () => 0.9), { minutes: 8, variant: 'app_8' });
  assert.deepEqual(pickHold('web', () => 0.1), { minutes: 8, variant: 'web_A_8' });
  assert.deepEqual(pickHold('web', () => 0.9), { minutes: 12, variant: 'web_B_12' });
});

test('web hold split comes from config/flags: 1 = all 12 min, 0 = all 8 min, bad values = 50/50', async () => {
  const { pickHold, normalizeSplit } = await import('./claims');
  assert.equal(pickHold('web', () => 0.01, 1).minutes, 12);
  assert.equal(pickHold('web', () => 0.99, 0).minutes, 8);
  assert.equal(pickHold('web', () => 0.6, 0.5).minutes, 12);
  assert.equal(pickHold('web', () => 0.4, 0.5).minutes, 8);
  assert.equal(pickHold('web', () => 0.1, 0.8).minutes, 8);
  assert.equal(pickHold('web', () => 0.3, 0.8).minutes, 12);
  assert.equal(pickHold('app', () => 0.99, 1).minutes, 8);
  assert.equal(normalizeSplit(undefined), 0.5);
  assert.equal(normalizeSplit('1'), 0.5);
  assert.equal(normalizeSplit(1.5), 0.5);
  assert.equal(normalizeSplit(0), 0);
});

test('GroupMe messages carry the alert text and a claim link', async () => {
  const { claimUrl, newPostMessage, closedMessage } = await import('./groupme');
  const link = claimUrl('https://plateful-gt.web.app/', 'abc123');
  assert.equal(link, 'https://plateful-gt.web.app/c/abc123');
  assert.equal(
    newPostMessage({ food: 'Pizza', building: 'klaus', room: '1447', platesLeft: 10, tags: ['vegetarian'] }, link),
    'Free food: Pizza, Klaus 1447, 10 plates left, Vegetarian. Claim a plate (no app needed): https://plateful-gt.web.app/c/abc123',
  );
  assert.equal(closedMessage({ food: 'Pizza', building: 'klaus', room: '1447' }), 'All gone: Pizza in Klaus 1447. Thanks for grabbing a plate!');
});

test('posting to GroupMe is skipped when no bot id is set', async () => {
  const { postToGroupMe } = await import('./groupme');
  assert.deepEqual(await postToGroupMe('', 'hi'), { ok: false, skipped: true, error: 'GROUPME_BOT_ID not set' });
});
