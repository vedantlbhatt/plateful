import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { buildingName, HOLD_MIN } from './config';
import { logEvents, nextFromCounter } from './log';

export type ClaimAction = 'release' | 'pickup' | 'expire';

const STATUS_FOR: Record<ClaimAction, string> = {
  release: 'released',
  pickup: 'picked_up',
  expire: 'expired',
};

export type ClaimSource = 'app' | 'web';

/**
 * Hold time for a new claim: 12 minutes for everyone. Alerts now reach
 * students anywhere on campus after 3 minutes, and the web A/B test favoured
 * 12, so app and web claims match. The variant records the source and length.
 */
/** Claim document id for the nth claim: c001 ... c999, then c1000. */
export function claimIdFor(n: number): string {
  return `c${String(n).padStart(3, '0')}`;
}

export function pickHold(source: ClaimSource): { minutes: number; variant: string } {
  return { minutes: HOLD_MIN, variant: `${source}_${HOLD_MIN}` };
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
  const hold = pickHold(source);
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

      // Numbered ids (c001, c002, ...) like the restored claims. The counter
      // lives in counters/claims; the skip loop guards against an id in use.
      const counterRef = db.doc('counters/claims');
      const counter = await tx.get(counterRef);
      let n = nextFromCounter(counter.data());
      let claimRef = db.doc(`claims/${claimIdFor(n)}`);
      for (let i = 0; i < 500 && (await tx.get(claimRef)).exists; i++) claimRef = db.doc(`claims/${claimIdFor(++n)}`);

      const now = Timestamp.now();
      const expiresAt = Timestamp.fromMillis(now.toMillis() + hold.minutes * 60 * 1000);
      tx.set(counterRef, { last: n, next: n + 1 }, { merge: true });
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
