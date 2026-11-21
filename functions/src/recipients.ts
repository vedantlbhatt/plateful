import { getFirestore } from 'firebase-admin/firestore';
import { alertBuildings, bundledCoords, type Coords } from './config';

/** Wave 1 reaches students whose picked buildings, or shared location, are this close to the post. */
export const ALERT_RADIUS_M = 600;
/** Wave 2 (everyone else with alerts on) goes out this long after the post, if plates are left. */
export const WAVE2_DELAY_MS = 3 * 60 * 1000;
/** A shared location older than this is ignored (the student has probably moved). */
export const LOCATION_MAX_AGE_MS = 2 * 60 * 60 * 1000;

export type Student = {
  uid: string;
  buildings: string[];
  pushToken: string | null;
  createdAtMs: number;
  /** Last foreground position, only if the student turned on "Use my location". */
  location?: { lat: number; lng: number; atMs: number } | null;
};

export type Nearness = 'building' | 'location' | null;

export function distanceMeters(a: Coords, b: Coords): number {
  const R = 6371000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Why a student is in wave 1 for a post in `building`, or null if they wait for wave 2.
 * In order: picked the post's building; picked a building within the radius; shared a
 * recent location within the radius. A building with no coordinates falls back to the
 * bundled adjacency list.
 */
export function nearness(s: Student, building: string, coords: Map<string, Coords>, nowMs: number): Nearness {
  if (s.buildings.includes(building)) return 'building';
  const at = coords.get(building);
  if (!at) {
    const near = new Set(alertBuildings(building));
    return s.buildings.some((b) => near.has(b)) ? 'building' : null;
  }
  for (const b of s.buildings) {
    const c = coords.get(b);
    if (c && distanceMeters(c, at) <= ALERT_RADIUS_M) return 'building';
  }
  const loc = s.location;
  if (loc && nowMs - loc.atMs <= LOCATION_MAX_AGE_MS && distanceMeters(loc, at) <= ALERT_RADIUS_M) return 'location';
  return null;
}

/** Splits students into wave 1 (near the post) and wave 2 (everyone else). */
export function splitWaves(students: Student[], building: string, coords: Map<string, Coords>, nowMs: number) {
  const first: (Student & { why: Exclude<Nearness, null> })[] = [];
  const rest: Student[] = [];
  for (const s of students) {
    const why = nearness(s, building, coords, nowMs);
    if (why) first.push({ ...s, why });
    else rest.push(s);
  }
  return { first, rest };
}

/** Every student with alerts on (token or not; callers skip token-less ones when pushing). */
export async function loadStudents(): Promise<Student[]> {
  const snap = await getFirestore().collection('users').where('role', '==', 'student').get();
  return snap.docs
    .map((d) => ({ uid: d.id, ...d.data() }) as Record<string, any>)
    .filter((u) => u.alertsEnabled !== false)
    .map((u) => {
      const l = u.shareLocation === true ? u.location : null;
      const atMs = l?.at?.toMillis?.() ?? (typeof l?.atMs === 'number' ? l.atMs : null);
      return {
        uid: u.uid,
        buildings: u.buildings ?? [],
        pushToken: u.pushToken ?? null,
        createdAtMs: u.createdAt?.toMillis?.() ?? 0,
        location: l && typeof l.lat === 'number' && typeof l.lng === 'number' && atMs ? { lat: l.lat, lng: l.lng, atMs } : null,
      };
    });
}

/** Bundled building coordinates plus organizer-added buildings that have them. */
export async function loadBuildingCoords(): Promise<Map<string, Coords>> {
  const out = new Map(bundledCoords);
  const snap = await getFirestore().collection('buildings').get();
  for (const d of snap.docs) {
    const v = d.data();
    if (!out.has(d.id) && typeof v.lat === 'number' && typeof v.lng === 'number') out.set(d.id, { lat: v.lat, lng: v.lng });
  }
  return out;
}

/**
 * "Next student" for a freed plate: has a push token, has not claimed this post, and has
 * not already been handed a release alert for it. Students who picked the post's own
 * building go first, then other wave-1 students, then (once wave 2 has gone out) anyone;
 * ties go to whoever signed up first.
 */
export function pickNextStudent(
  candidates: Student[],
  building: string,
  exclude: Set<string>,
  near?: Set<string>,
  includeFar = false,
): Student | null {
  const rank = (s: Student) => (s.buildings.includes(building) ? 0 : !near || near.has(s.uid) ? 1 : 2);
  const eligible = candidates.filter((s) => s.pushToken && !exclude.has(s.uid) && (includeFar || rank(s) < 2));
  eligible.sort((a, b) => rank(a) - rank(b) || a.createdAtMs - b.createdAtMs);
  return eligible[0] ?? null;
}
