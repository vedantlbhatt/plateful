import { FieldValue, getFirestore, type WriteBatch } from 'firebase-admin/firestore';
import { reserveIds } from './ids';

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

export function logEventIn(batch: WriteBatch, e: EventRow, id: string) {
  batch.set(getFirestore().doc(`events/${id}`), row(e));
}

/** Writes the rows as events/e001, e002… (ids reserved up front from counters/events). */
export async function logEvents(rows: EventRow[]) {
  if (rows.length === 0) return;
  const db = getFirestore();
  const ids = await reserveIds('events', rows.length);
  for (let i = 0; i < rows.length; i += 450) {
    const batch = db.batch();
    rows.slice(i, i + 450).forEach((e, j) => logEventIn(batch, e, ids[i + j]));
    await batch.commit();
  }
}
