import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alertBody, alertBuildings, buildingName } from './config';
import { pickNextStudent } from './recipients';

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

test('custom buildings alert only students who picked them (no adjacency yet)', () => {
  assert.deepEqual(alertBuildings('campusrecreationcenter'), ['campusrecreationcenter']);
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
