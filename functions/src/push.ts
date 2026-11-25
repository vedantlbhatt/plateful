import { getFirestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';

export type PushMessage = {
  to: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  /** Used only to clear dead tokens; not sent to Expo. */
  uid?: string;
};

export type PushResult = { uid?: string; ok: boolean; error?: string; ticketId?: string };

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

export type PushOptions = {
  /** Where to send. Empty = Expo. Set PUSH_API_URL to a local test server while testing. */
  url?: string;
  /** PUSH_DISABLED=true: send nothing, report every message as skipped (the push kill switch). */
  disabled?: boolean;
};

/** Sends through Expo's push service (chunks of 100). Clears tokens Expo reports as dead. */
export async function sendExpoPush(messages: PushMessage[], opts: PushOptions = {}): Promise<PushResult[]> {
  if (opts.disabled) return messages.map((m) => ({ uid: m.uid, ok: false, error: 'push_disabled' }));
  const url = opts.url || EXPO_PUSH_URL;
  const results: PushResult[] = [];
  for (let i = 0; i < messages.length; i += 100) {
    const chunk = messages.slice(i, i + 100);
    const body = chunk.map(({ uid: _uid, ...m }) => ({
      ...m,
      sound: 'default',
      priority: 'high',
      channelId: 'default',
    }));
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as { data?: Array<{ status: string; id?: string; message?: string; details?: { error?: string } }> };
      const tickets = json.data ?? [];
      chunk.forEach((m, idx) => {
        const t = tickets[idx];
        if (t?.status === 'ok') {
          results.push({ uid: m.uid, ok: true, ticketId: t.id });
        } else {
          const error = t?.details?.error ?? t?.message ?? `http_${res.status}`;
          results.push({ uid: m.uid, ok: false, error });
          if (error === 'DeviceNotRegistered' && m.uid) {
            void getFirestore().doc(`users/${m.uid}`).update({ pushToken: null }).catch(() => {});
          }
        }
      });
    } catch (err) {
      logger.error('expo push failed', err);
      chunk.forEach((m) => results.push({ uid: m.uid, ok: false, error: String(err) }));
    }
  }
  return results;
}
