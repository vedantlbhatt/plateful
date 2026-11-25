import { doc, runTransaction, type DocumentData, type DocumentReference } from 'firebase/firestore';
import { db } from './firebase';

/**
 * Readable, sequential document ids, the same format as functions/src/ids.ts:
 *   posts p001…, claims c001… (server), events e001…, eventSchedules s001…
 */
const PREFIX = { posts: 'p', events: 'e', eventSchedules: 's' } as const;
type Collection = keyof typeof PREFIX;

export function seqId(prefix: string, n: number): string {
  return `${prefix}${String(n).padStart(3, '0')}`;
}

/**
 * Creates `collection/<next id>` by bumping counters/<collection> in the same
 * transaction, so two devices can never take the same number.
 */
export async function createWithSeqId(collection: Collection, data: DocumentData): Promise<DocumentReference> {
  const counterRef = doc(db, 'counters', collection);
  return runTransaction(db, async (tx) => {
    const n = (((await tx.get(counterRef)).data()?.last as number | undefined) ?? 0) + 1;
    const ref = doc(db, collection, seqId(PREFIX[collection], n));
    tx.set(counterRef, { last: n });
    tx.set(ref, data);
    return ref;
  });
}
