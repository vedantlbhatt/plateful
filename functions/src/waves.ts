import { FieldValue, getFirestore, Timestamp, type DocumentReference } from 'firebase-admin/firestore';
import { alertBody } from './config';
import { logEvents } from './log';
import { sendExpoPush, type PushOptions } from './push';
import { loadBuildingCoords, loadStudents, splitWaves, WAVE2_DELAY_MS, type Student } from './recipients';

/**
 * Two-wave post alerts.
 *   Wave 1, right when the post goes up: students whose picked buildings, or shared
 *   location, are within ALERT_RADIUS_M of the post's building.
 *   Wave 2, WAVE2_DELAY_MS later and only if plates are left: every other student
 *   with alerts on.
 * Every student sees every active post in the feed either way; waves only decide who
 * gets pinged, and when. Who was pinged is kept in `postAlerts/{postId}` (server-only).
 */

const db = () => getFirestore();
const newId = () => db().collection('_ids').doc().id;

async function pushAndLog(
  postId: string,
  post: Record<string, any>,
  students: (Student & { why?: string })[],
  wave: 1 | 2,
  title: string,
  push: PushOptions,
): Promise<number> {
  const body = alertBody(post as any);
  const targets = students.filter((s) => s.pushToken);
  const messages = targets.map((s) => ({
    uid: s.uid,
    to: s.pushToken!,
    title,
    body,
    data: { type: 'post_alert', postId, alertId: newId(), wave },
  }));
  const results = await sendExpoPush(messages, push);
  await logEvents(
    messages.map((m, i) => ({
      type: 'alert_sent',
      postId,
      userId: m.uid,
      metadata: {
        kind: wave === 1 ? 'new_post' : 'wave2',
        wave,
        why: targets[i].why ?? 'everyone',
        alertId: m.data.alertId,
        channel: 'push',
        ok: results[i]?.ok ?? false,
        error: results[i]?.error ?? null,
        body,
      },
    })),
  );
  return messages.length;
}

/** Wave 1. Called from onPostCreated. */
export async function sendWave1(ref: DocumentReference, post: Record<string, any>, push: PushOptions) {
  const [students, coords] = await Promise.all([loadStudents(), loadBuildingCoords()]);
  const pool = students.filter((s) => s.uid !== post.organizerId);
  const { first } = splitWaves(pool, post.building, coords, Date.now());
  const sent = await pushAndLog(ref.id, post, first, 1, 'Free food nearby', push);
  await db().doc(`postAlerts/${ref.id}`).set({ postId: ref.id, wave1: first.map((s) => s.uid), wave1At: FieldValue.serverTimestamp() }, { merge: true });
  const createdMs = post.createdAt?.toMillis?.() ?? Date.now();
  await ref.update({
    alertsSent: sent,
    studentsInRange: first.length,
    alertWave: 1,
    wave1Count: sent,
    wave2DueAt: Timestamp.fromMillis(createdMs + WAVE2_DELAY_MS),
  });
  return { inRange: first.length, sent };
}

/** Wave 2 for every active post that is due. Called from the every-minute sweep. */
export async function sendDueWave2s(push: PushOptions, nowMs = Date.now()) {
  const snap = await db().collection('posts').where('status', '==', 'active').get();
  let posts = 0;
  let sent = 0;
  for (const d of snap.docs) {
    const p = d.data();
    if (p.wave2Status) continue;
    const due = p.wave2DueAt?.toMillis?.() ?? (p.createdAt?.toMillis?.() ?? nowMs) + WAVE2_DELAY_MS;
    if (due > nowMs) continue;
    const n = await sendWave2(d.ref, push);
    if (n !== null) {
      posts += 1;
      sent += n;
    }
  }
  return { posts, sent };
}

async function sendWave2(ref: DocumentReference, push: PushOptions): Promise<number | null> {
  // Claim the post first, so overlapping sweeps never send wave 2 twice.
  const post = await db().runTransaction(async (tx) => {
    const p = (await tx.get(ref)).data();
    if (!p || p.status !== 'active' || p.wave2Status) return null;
    if ((p.platesLeft ?? 0) <= 0) {
      tx.update(ref, { wave2Status: 'skipped_no_plates', wave2At: FieldValue.serverTimestamp() });
      return null;
    }
    tx.update(ref, { wave2Status: 'sending', wave2At: FieldValue.serverTimestamp(), alertWave: 2 });
    return p;
  });
  if (!post) return null;

  const [students, alerts, claims] = await Promise.all([
    loadStudents(),
    db().doc(`postAlerts/${ref.id}`).get(),
    db().collection('claims').where('postId', '==', ref.id).get(),
  ]);
  const skip = new Set<string>([post.organizerId, ...(alerts.data()?.wave1 ?? []), ...claims.docs.map((c) => c.data().studentId)]);
  const rest = students.filter((s) => !skip.has(s.uid));
  const sent = await pushAndLog(ref.id, post, rest, 2, 'Free food, still up for grabs', push);
  await alerts.ref.set({ postId: ref.id, wave2: rest.map((s) => s.uid), wave2At: FieldValue.serverTimestamp() }, { merge: true });
  await ref.update({ wave2Status: 'sent', wave2Count: sent, alertsSent: FieldValue.increment(sent) });
  return sent;
}
