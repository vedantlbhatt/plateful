import { FieldValue, getFirestore, type WriteBatch } from 'firebase-admin/firestore';

export type EventRow = {
  type: string;
  postId?: string | null;
  userId?: string | null;
  metadata?: Record<string, unknown>;
};

function row(e: EventRow) {
  return {
    type: e.type,
    postId: e.postId ?? null,
    userId: e.userId ?? null,
    timestamp: FieldValue.serverTimestamp(),
    source: 'server',
    metadata: e.metadata ?? {},
  };
}

export function logEventIn(batch: WriteBatch, e: EventRow) {
  batch.set(getFirestore().collection('events').doc(), row(e));
}

/** Next number from counters/<name>, which may hold `last` (used) and/or `next` (free). */
export function nextFromCounter(data: { last?: unknown; next?: unknown } | undefined): number {
  return Math.max(1, (Number(data?.last) || 0) + 1, Number(data?.next) || 0);
}

/** Reserves k numbered ids from counters/<name>; returns the first number. */
async function reserve(name: string, k: number): Promise<number> {
  const db = getFirestore();
  const ref = db.doc(`counters/${name}`);
  return db.runTransaction(async (tx) => {
    const first = nextFromCounter((await tx.get(ref)).data());
    tx.set(ref, { last: first + k - 1, next: first + k }, { merge: true });
    return first;
  });
}

export const eventIdFor = (n: number) => `e${String(n).padStart(3, '0')}`;

export async function logEvents(rows: EventRow[]) {
  const db = getFirestore();
  for (let i = 0; i < rows.length; i += 450) {
    const chunk = rows.slice(i, i + 450);
    const first = await reserve('events', chunk.length);
    const batch = db.batch();
    chunk.forEach((e, j) => batch.create(db.doc(`events/${eventIdFor(first + j)}`), row(e)));
    await batch.commit();
  }
}
