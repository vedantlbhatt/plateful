import { getFirestore } from 'firebase-admin/firestore';

/**
 * Readable, sequential document ids:
 *   posts p001…, claims c001…, events e001…, eventSchedules s001…
 * The last number used lives in counters/<collection> ({ last: n }) and is bumped
 * in a transaction, so two writers never get the same id. Past 999 the number
 * simply grows (p1000). The app and web page use the same format.
 */
export const ID_PREFIX = { posts: 'p', claims: 'c', events: 'e', eventSchedules: 's' } as const;
export type Counter = keyof typeof ID_PREFIX;

export function seqId(prefix: string, n: number): string {
  if (!Number.isInteger(n) || n < 1) throw new Error(`bad sequence number ${n}`);
  return `${prefix}${String(n).padStart(3, '0')}`;
}

/** Reserves `count` consecutive ids from counters/<counter> in one transaction. */
export async function reserveIds(counter: Counter, count: number): Promise<string[]> {
  if (count <= 0) return [];
  const db = getFirestore();
  const ref = db.doc(`counters/${counter}`);
  const first = await db.runTransaction(async (tx) => {
    const last = ((await tx.get(ref)).get('last') as number | undefined) ?? 0;
    tx.set(ref, { last: last + count }, { merge: true });
    return last + 1;
  });
  return Array.from({ length: count }, (_, i) => seqId(ID_PREFIX[counter], first + i));
}
