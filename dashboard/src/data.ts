import { collection, doc, onSnapshot, query, where, type Firestore, type Timestamp } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import buildingsFile from '../../config/buildings.json';

const buildingNames = new Map(buildingsFile.buildings.map((b: { id: string; name: string }) => [b.id, b.name]));
/** `stored` is the row's own buildingName (custom and restored buildings); it wins. */
export const buildingName = (id?: string, stored?: string | null) => stored?.trim() || (id ? buildingNames.get(id) ?? id : '');

export type Post = {
  id: string;
  /** Null on posts restored from the Sprint 5 sheet (sheet_event_*). */
  organizerId?: string | null;
  /** Set on restored posts: club name, event name, and the counts the app logged as events. */
  organization?: string | null;
  eventName?: string | null;
  servedAt?: Timestamp | null;
  fromReminder?: boolean | null;
  countEdits?: number | null;
  food?: string;
  building: string;
  buildingName?: string;
  room?: string;
  platesStart: number;
  platesLeft: number;
  pickups?: number;
  status: 'active' | 'closed';
  createdAt?: Timestamp | null;
  closedAt?: Timestamp | null;
  closeReason?: string | null;
  platesThrownOut?: number | null;
  postTimeMs?: number | null;
  scheduleId?: string | null;
  photoUrl?: string | null;
  servedAt?: Timestamp | null;
  tags?: string[];
  organization?: string;
  eventName?: string;
  buildingName?: string;
  fromReminder?: boolean;
  firstEstimate?: number | null;
  countEdits?: number | null;
  walkIns?: number | null;
  alertsSent?: number | null;
  groupmePost?: { text?: string; group?: string } | null;
  /** Per-post reach counts stored on the post when the event log has no rows for it. */
  sheetCounts?: {
    appAlertsSent?: number;
    linkOpens?: number;
    linkUniqueDevices?: number;
    claimSoldOutTaps?: number;
    claimConflicts?: number;
  } | null;
};

export type Claim = {
  id: string;
  postId: string;
  studentId: string;
  status: 'active' | 'released' | 'expired' | 'picked_up';
  source?: 'app' | 'web';
  createdAt?: Timestamp | null;
  expiresAt?: Timestamp | null;
  resolvedAt?: Timestamp | null;
  holdMinutes?: number | null;
  holdVariant?: string | null;
};

export type LogEvent = {
  id: string;
  type: string;
  postId?: string | null;
  userId?: string | null;
  timestamp?: Timestamp | null;
  metadata?: Record<string, unknown>;
};

export type User = { id: string; role?: string; email?: string; displayName?: string };

export type Flags = { webHoldSplit?: number; updatedAt?: Timestamp | null; updatedBy?: string | null };

/** Event types the dashboard reads. Firestore `in` allows up to 30 values. */
const EVENT_TYPES = [
  'alert_sent',
  'renotify_sent',
  'link_opened',
  'get_app_tapped',
  'post_created',
  'count_edited',
  'claim_sold_out',
  'claim_conflict',
];

export type Live = {
  posts: Post[];
  claims: Claim[];
  events: LogEvent[];
  users: Map<string, User>;
  flags: Flags | null;
  ready: boolean;
  error: string | null;
};

/** Live listeners on everything the dashboard shows. Every view re-renders as documents change. */
export function useLive(db: Firestore): Live {
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [claims, setClaims] = useState<Claim[] | null>(null);
  const [events, setEvents] = useState<LogEvent[] | null>(null);
  const [users, setUsers] = useState<Map<string, User>>(new Map());
  const [flags, setFlags] = useState<Flags | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fail = (where: string) => (e: { message?: string }) => setError(`${where}: ${e.message ?? e}`);
    const rows = <T,>(snap: { docs: { id: string; data: () => unknown }[] }) =>
      snap.docs.map((d) => ({ id: d.id, ...(d.data() as object) }) as T);
    const unsubs = [
      onSnapshot(collection(db, 'posts'), (s) => setPosts(rows<Post>(s)), fail('posts')),
      onSnapshot(collection(db, 'claims'), (s) => setClaims(rows<Claim>(s)), fail('claims')),
      onSnapshot(query(collection(db, 'events'), where('type', 'in', EVENT_TYPES)), (s) => setEvents(rows<LogEvent>(s)), fail('events')),
      onSnapshot(query(collection(db, 'users'), where('role', '==', 'organizer')), (s) =>
        setUsers(new Map(rows<User>(s).map((u) => [u.id, u]))), fail('users')),
      onSnapshot(doc(db, 'config', 'flags'), (s) => setFlags((s.data() as Flags) ?? {}), fail('config/flags')),
    ];
    return () => unsubs.forEach((u) => u());
  }, [db]);

  return {
    posts: posts ?? [],
    claims: claims ?? [],
    events: events ?? [],
    users,
    flags,
    ready: posts !== null && claims !== null && events !== null,
    error,
  };
}

// ---------------------------------------------------------------- helpers

export const ms = (t?: Timestamp | null) => (t && typeof t.toMillis === 'function' ? t.toMillis() : null);
export const pct = (num: number, den: number) => (den > 0 ? `${Math.round((num / den) * 100)}%` : '–');
export const mins = (msVal: number | null) => (msVal == null ? '–' : `${(msVal / 60000).toFixed(msVal < 600000 ? 1 : 0)} min`);
export const secs = (msVal: number | null | undefined) => (msVal == null ? '–' : `${(msVal / 1000).toFixed(1)} sec`);
export const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
export const countBy = <T,>(xs: T[], key: (x: T) => string | null | undefined) => {
  const m = new Map<string, number>();
  for (const x of xs) {
    const k = key(x);
    if (k != null) m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
};
export const claimSource = (c: Claim) => (c.source === 'web' ? 'web' : 'app');
export const postLabel = (p: Post) => [p.food?.trim() || 'Free food', [buildingName(p.building, p.buildingName), p.room].filter(Boolean).join(' ')].join(' · ');
export const dateLabel = (t?: Timestamp | null) =>
  ms(t) == null ? '–' : new Date(ms(t)!).toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' });
