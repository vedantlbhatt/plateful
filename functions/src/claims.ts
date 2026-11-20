import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { APP_HOLD_MIN, buildingName, WEB_HOLD_A_MIN, WEB_HOLD_B_MIN } from './config';
import { logEvents } from './log';

export type ClaimAction = 'release' | 'pickup' | 'expire';

const STATUS_FOR: Record<ClaimAction, string> = {
  release: 'released',
  pickup: 'picked_up',
  expire: 'expired',
};

export type ClaimSource = 'app' | 'web';

/**
 * Share of web claims that get the 12-minute hold (variant B), from 0 to 1.
 * The operations dashboard writes it to config/flags.webHoldSplit; 0.5 is a
 * 50/50 A/B test, 1 gives every web claim 12 minutes, 0 gives every one 8.
 * A missing or invalid value falls back to 50/50.
 */
export const DEFAULT_WEB_HOLD_SPLIT = 0.5;

export function normalizeSplit(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : DEFAULT_WEB_HOLD_SPLIT;
}

export async function readWebHoldSplit(): Promise<number> {
  try {
    const snap = await getFirestore().doc('config/flags').get();
    return normalizeSplit(snap.get('webHoldSplit'));
  } catch {
    return DEFAULT_WEB_HOLD_SPLIT;
  }
}

/**
 * Hold time for a new claim. App students picked a nearby building, so they
 * keep 8 minutes. Web claims come from the GroupMe link, where students can be
 * anywhere on campus, so they get 12 minutes with probability `split` and
 * 8 minutes otherwise (the A/B test the dashboard controls).
 */
export function pickHold(
  source: ClaimSource,
  rand: () => number = Math.random,
  split: number = DEFAULT_WEB_HOLD_SPLIT,
): { minutes: number; variant: string } {
  if (source === 'app') return { minutes: APP_HOLD_MIN, variant: 'app_8' };
  return rand() < 1 - normalizeSplit(split)
    ? { minutes: WEB_HOLD_A_MIN, variant: 'web_A_8' }
    : { minutes: WEB_HOLD_B_MIN, variant: 'web_B_12' };
}

/**
 * Claim and plate count change in one transaction, so plates can never be
 * over-claimed and every client's post listener sees the decrement at once.
 * When the last plate is taken by someone else between our read and our
 * commit, Firestore retries the transaction; a retry that then finds 0 plates
 * is a conflict (two people raced for the last plate), not a plain sell-out.
 */
export async function claimPlate(
  uid: string,
  postId: string,
  source: ClaimSource = 'app',
): Promise<{ claimId: string; expiresAt: number; holdMinutes: number }> {
  const db = getFirestore();
  const postRef = db.doc(`posts/${postId}`);
  const hold = pickHold(source, Math.random, source === 'web' ? await readWebHoldSplit() : DEFAULT_WEB_HOLD_SPLIT);
  let attempts = 0;
  let sawPlates = false;
  try {
    return await db.runTransaction(async (tx) => {
      attempts++;
      const post = await tx.get(postRef);
      if (!post.exists) throw new HttpsError('not-found', 'That post is gone.');
      const p = post.data()!;
      if (p.status !== 'active') throw new HttpsError('failed-precondition', 'This post is closed.');
      if (p.organizerId === uid) throw new HttpsError('failed-precondition', 'You posted this one.');
      if ((p.platesLeft ?? 0) <= 0) throw new HttpsError('resource-exhausted', 'No plates left.');
      sawPlates = true;
      if (p.expiresAt && p.expiresAt.toMillis() <= Date.now()) {
        throw new HttpsError('failed-precondition', 'This food has been out too long.');
      }

      const existing = await tx.get(
        db.collection('claims').where('postId', '==', postId).where('studentId', '==', uid).where('status', '==', 'active'),
      );
      if (!existing.empty) throw new HttpsError('already-exists', 'You already have a plate held here.');

      const now = Timestamp.now();
      const expiresAt = Timestamp.fromMillis(now.toMillis() + hold.minutes * 60 * 1000);
      const claimRef = db.collection('claims').doc();
      tx.set(claimRef, {
        postId,
        studentId: uid,
        status: 'active',
        createdAt: now,
        expiresAt,
        resolvedAt: null,
        building: p.building,
        buildingName: buildingName(p.building, p.buildingName),
        source,
        holdMinutes: hold.minutes,
        holdVariant: hold.variant,
      });
      tx.update(postRef, {
        platesLeft: FieldValue.increment(-1),
        activeClaims: FieldValue.increment(1),
        updatedAt: now,
      });
      return { claimId: claimRef.id, expiresAt: expiresAt.toMillis(), holdMinutes: hold.minutes };
    });
  } catch (err) {
    if (err instanceof HttpsError && err.code === 'resource-exhausted') {
      const conflict = attempts > 1 && sawPlates;
      await logEvents([
        { type: conflict ? 'claim_conflict' : 'claim_sold_out', postId, userId: uid, metadata: { source, attempts } },
      ]).catch(() => {});
      if (conflict) throw new HttpsError('resource-exhausted', 'Someone just took the last plate.');
    }
    throw err;
  }
}

/**
 * Resolves an active claim. `actorUid` null means the scheduler is expiring it.
 * Release and expiry return the plate; pickup counts it as eaten. Idempotent:
 * resolving an already-resolved claim returns its current status.
 */
export async function resolveClaim(
  claimId: string,
  action: ClaimAction,
  actorUid: string | null,
): Promise<{ status: string }> {
  const db = getFirestore();
  const claimRef = db.doc(`claims/${claimId}`);
  return db.runTransaction(async (tx) => {
    const claim = await tx.get(claimRef);
    if (!claim.exists) throw new HttpsError('not-found', 'Claim not found.');
    const c = claim.data()!;
    if (actorUid && c.studentId !== actorUid) throw new HttpsError('permission-denied', 'Not your claim.');
    if (c.status !== 'active') return { status: c.status as string };

    const now = Timestamp.now();
    const expired = c.expiresAt.toMillis() <= now.toMillis();
    let finalAction = action;
    // A pickup tapped after the hold ran out does not count: the plate was already up for grabs.
    if (action === 'pickup' && expired) finalAction = 'expire';
    // Clients call expire when their countdown hits zero; allow a little clock skew, nothing more.
    if (action === 'expire' && actorUid && c.expiresAt.toMillis() > now.toMillis() + 5000) {
      throw new HttpsError('failed-precondition', 'This claim has not expired yet.');
    }

    const postRef = db.doc(`posts/${c.postId}`);
    tx.update(claimRef, { status: STATUS_FOR[finalAction], resolvedAt: now, resolvedBy: actorUid ? 'student' : 'scheduler' });
    tx.update(postRef, {
      activeClaims: FieldValue.increment(-1),
      ...(finalAction === 'pickup'
        ? { pickups: FieldValue.increment(1) }
        : { platesLeft: FieldValue.increment(1) }),
      updatedAt: now,
    });
    return { status: STATUS_FOR[finalAction] };
  });
}
