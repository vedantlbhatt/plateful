import { initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore';
import { defineString } from 'firebase-functions/params';
import { logger, setGlobalOptions } from 'firebase-functions/v2';
import { onDocumentCreated, onDocumentUpdated, onDocumentWritten } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { claimPlate as claimPlateTx, resolveClaim as resolveClaimTx, type ClaimAction, type ClaimSource } from './claims';
import { alertBody, buildingName, REGION } from './config';
import { claimUrl, closedMessage, newPostMessage, pickBotId, postToGroupMe } from './groupme';
import { logEvents, type EventRow } from './log';
import { sendExpoPush, type PushOptions } from './push';
import { loadStudents, pickNextStudent } from './recipients';
import { sendDueWave2s, sendWave1 } from './waves';

initializeApp();
setGlobalOptions({ region: REGION, maxInstances: 10 });

// Set in functions/.env (see .env.example). Empty bot id = GroupMe posting off.
const GROUPME_BOT_ID = defineString('GROUPME_BOT_ID', { default: '' });
// Bot in the test GroupMe. Posts made with the organizer's Test mode on go only here.
const GROUPME_TEST_BOT_ID = defineString('GROUPME_TEST_BOT_ID', { default: '' });
const WEB_BASE_URL = defineString('WEB_BASE_URL', { default: '' });
// Only for local testing against a local GroupMe test server.
const GROUPME_API_URL = defineString('GROUPME_API_URL', { default: '' });
// Push: PUSH_DISABLED=true is the kill switch (nothing is sent); PUSH_API_URL points at a local test server while testing.
const PUSH_DISABLED = defineString('PUSH_DISABLED', { default: '' });
const PUSH_API_URL = defineString('PUSH_API_URL', { default: '' });
const pushOpts = (): PushOptions => ({ disabled: PUSH_DISABLED.value() === 'true', url: PUSH_API_URL.value() || undefined });
const groupme = (text: string, testMode: boolean) =>
  postToGroupMe(pickBotId(testMode, GROUPME_BOT_ID.value(), GROUPME_TEST_BOT_ID.value()), text, GROUPME_API_URL.value() || undefined);
const webBase = () => WEB_BASE_URL.value() || `https://${process.env.GCLOUD_PROJECT}.web.app`;

const db = () => getFirestore();
const alertId = () => db().collection('_ids').doc().id;

// ---------------------------------------------------------------------------
// onPostCreated: wave 1 of alerts (students near the post); wave 2 is in the sweep.
// ---------------------------------------------------------------------------
export const onPostCreated = onDocumentCreated('posts/{postId}', async (event) => {
  const post = event.data?.data();
  if (!post || post.status !== 'active') return;
  const postId = event.params.postId;

  const { inRange, sent } = await sendWave1(event.data!.ref, post, pushOpts());
  logger.info('post alerts wave 1', { postId, inRange, sent });

  // Cross-post to the Free Food GroupMe with a web claim link (no install needed).
  const link = claimUrl(webBase(), postId);
  const testMode = post.testMode === true;
  const gm = await groupme(newPostMessage(post as any, link), testMode);
  await event.data!.ref.update({ groupmePosted: gm.ok, claimLink: link });
  await logEvents([
    { type: 'groupme_posted', postId, userId: post.organizerId, metadata: { ok: gm.ok, skipped: gm.skipped ?? false, status: gm.status ?? null, error: gm.error ?? null, link, testMode } },
  ]);
});

// ---------------------------------------------------------------------------
// onPostUpdated: auto-close at 0 plates with no holds; log every close once.
// ---------------------------------------------------------------------------
export const onPostUpdated = onDocumentUpdated('posts/{postId}', async (event) => {
  const before = event.data?.before.data();
  const after = event.data?.after.data();
  if (!before || !after) return;
  const postId = event.params.postId;

  if (before.status === 'active' && after.status === 'closed') {
    await logEvents([
      {
        type: 'post_closed',
        postId,
        userId: after.organizerId,
        metadata: {
          reason: after.closeReason ?? null,
          platesStart: after.platesStart,
          platesLeft: after.platesLeft,
          pickups: after.pickups ?? 0,
          organizerLeft: after.organizerLeft ?? false,
          liveMs: after.createdAt ? Date.now() - after.createdAt.toMillis() : null,
        },
      },
    ]);
    if (after.groupmePosted) {
      const gm = await groupme(closedMessage(after as any), after.testMode === true);
      await logEvents([{ type: 'groupme_closed_posted', postId, userId: after.organizerId, metadata: { ok: gm.ok, error: gm.error ?? null } }]);
    }
    return;
  }

  if (after.status === 'active' && (after.platesLeft ?? 0) <= 0 && (after.activeClaims ?? 0) <= 0) {
    await event.data!.after.ref.update({
      status: 'closed',
      closedAt: FieldValue.serverTimestamp(),
      closeReason: 'no_plates_left',
    });
  }
});

// ---------------------------------------------------------------------------
// Claims. Mutations are callables so the claim and the plate count move together.
// ---------------------------------------------------------------------------
export const claimPlate = onCall(async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const postId = req.data?.postId;
  if (typeof postId !== 'string') throw new HttpsError('invalid-argument', 'postId required');
  const source: ClaimSource = req.data?.source === 'web' ? 'web' : 'app';
  return claimPlateTx(req.auth.uid, postId, source);
});

export const resolveClaim = onCall(async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const { claimId, action } = req.data ?? {};
  if (typeof claimId !== 'string' || !['release', 'pickup', 'expire'].includes(action)) {
    throw new HttpsError('invalid-argument', 'claimId and action required');
  }
  return resolveClaimTx(claimId, action as ClaimAction, req.auth.uid);
});

// onClaimWrite: log each transition; on release/expiry, hand the plate to the next student.
export const onClaimWrite = onDocumentWritten('claims/{claimId}', async (event) => {
  const before = event.data?.before.data();
  const after = event.data?.after.data();
  if (!after) return;
  const claimId = event.params.claimId;
  const base = { postId: after.postId, userId: after.studentId };

  if (!before) {
    await logEvents([
      { type: 'claim_created', ...base, metadata: { claimId, source: after.source ?? 'app', holdMinutes: after.holdMinutes ?? null, holdVariant: after.holdVariant ?? null } },
    ]);
    return;
  }
  if (before.status !== 'active' || after.status === 'active') return;

  const heldMs = after.resolvedAt && after.createdAt ? after.resolvedAt.toMillis() - after.createdAt.toMillis() : null;
  const type = { released: 'claim_released', expired: 'claim_expired', picked_up: 'pickup_confirmed' }[after.status as string];
  if (!type) return;
  const rows: EventRow[] = [{ type, ...base, metadata: { claimId, heldMs, resolvedBy: after.resolvedBy ?? null, source: after.source ?? 'app', holdVariant: after.holdVariant ?? null } }];

  if (after.status === 'released' || after.status === 'expired') {
    const next = await notifyNextStudent(after.postId, after.status);
    if (next) rows.push(next);
  }
  await logEvents(rows);
});

async function notifyNextStudent(postId: string, reason: string): Promise<EventRow | null> {
  const postRef = db().doc(`posts/${postId}`);
  const snap = await postRef.get();
  const post = snap.data();
  if (!post || post.status !== 'active' || (post.platesLeft ?? 0) <= 0) return null;

  const [candidates, claims, alerts] = await Promise.all([
    loadStudents(),
    db().collection('claims').where('postId', '==', postId).get(),
    db().doc(`postAlerts/${postId}`).get(),
  ]);
  const exclude = new Set<string>([post.organizerId, ...(post.releaseNotified ?? [])]);
  claims.docs.forEach((d) => exclude.add(d.data().studentId));

  // Before wave 2, a freed plate stays with wave-1 students; after it, anyone can get it.
  const near = new Set<string>(alerts.data()?.wave1 ?? []);
  const next = pickNextStudent(candidates, post.building, exclude, near, post.wave2Status === 'sent');
  if (!next) return null;

  const id = alertId();
  const body = alertBody(post as any);
  const [result] = await sendExpoPush(
    [{ uid: next.uid, to: next.pushToken!, title: 'A plate just opened up', body, data: { type: 'post_alert', postId, alertId: id } }],
    pushOpts(),
  );
  await postRef.update({ releaseNotified: FieldValue.arrayUnion(next.uid) });
  return {
    type: 'renotify_sent',
    postId,
    userId: next.uid,
    metadata: { kind: 'release', trigger: reason, alertId: id, channel: 'push', ok: result?.ok ?? false, error: result?.error ?? null, body },
  };
}

// ---------------------------------------------------------------------------
// Every minute: expire holds past their expiresAt, close posts 4 hours after serving,
// and send wave 2 of alerts for posts that went up 3+ minutes ago.
// ---------------------------------------------------------------------------
export const sweepClaimsAndPosts = onSchedule({ schedule: 'every 1 minutes', timeZone: 'America/New_York' }, async () => {
  const now = Timestamp.now();

  const staleClaims = await db().collection('claims').where('status', '==', 'active').where('expiresAt', '<=', now).limit(300).get();
  for (const c of staleClaims.docs) {
    try {
      await resolveClaimTx(c.id, 'expire', null);
    } catch (err) {
      logger.warn('expire failed', { claimId: c.id, err: String(err) });
    }
  }

  const stalePosts = await db().collection('posts').where('status', '==', 'active').where('expiresAt', '<=', now).limit(300).get();
  const batch = db().batch();
  stalePosts.docs.forEach((p) =>
    batch.update(p.ref, { status: 'closed', closedAt: FieldValue.serverTimestamp(), closeReason: 'food_safety_4h' }),
  );
  if (!stalePosts.empty) await batch.commit();

  const wave2 = await sendDueWave2s(pushOpts());
  logger.info('sweep', { expiredClaims: staleClaims.size, closedPosts: stalePosts.size, wave2Posts: wave2.posts, wave2Sent: wave2.sent });
});

// ---------------------------------------------------------------------------
// Every minute: end-of-event reminders, 10 minutes before an organizer's event ends.
// ---------------------------------------------------------------------------
export const sendEventReminders = onSchedule({ schedule: 'every 1 minutes', timeZone: 'America/New_York' }, async () => {
  const due = await db()
    .collection('eventSchedules')
    .where('status', '==', 'pending')
    .where('remindAt', '<=', Timestamp.now())
    .limit(100)
    .get();

  for (const doc of due.docs) {
    const ev = doc.data();
    const user = (await db().doc(`users/${ev.organizerId}`).get()).data();
    const token = user?.pushToken;
    const where = [buildingName(ev.building, ev.buildingName), ev.room].filter(Boolean).join(' ');
    let result: { ok: boolean; error?: string } = { ok: false, error: 'no_push_token' };
    if (token) {
      [result] = await sendExpoPush(
        [
          {
            uid: ev.organizerId,
            to: token,
            title: 'Event ending soon',
            body: 'Event ending soon. Any leftovers? Post in 30 sec.',
            data: { type: 'reminder', scheduleId: doc.id, building: ev.building, buildingName: buildingName(ev.building, ev.buildingName), room: ev.room ?? '' },
          },
        ],
        pushOpts(),
      );
    }
    await doc.ref.update({ status: token ? 'sent' : 'failed', reminderSentAt: FieldValue.serverTimestamp() });
    await logEvents([
      {
        type: 'reminder_sent',
        postId: null,
        userId: ev.organizerId,
        metadata: { scheduleId: doc.id, channel: 'push', where, ok: result.ok, error: result.error ?? null },
      },
    ]);
  }
});
