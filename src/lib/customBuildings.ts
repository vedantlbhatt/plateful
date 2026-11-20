import * as Location from 'expo-location';
import { onAuthStateChanged } from 'firebase/auth';
import { collection, doc, onSnapshot, runTransaction, serverTimestamp, type Unsubscribe } from 'firebase/firestore';
import { useSyncExternalStore } from 'react';
import {
  candidateSlugs,
  cleanBuildingName,
  findBuildingByName,
  matchPlaceName,
  nearestBuilding,
  normalizeName,
  suggestedNameFromAddress,
} from './building-match';
import { allBuildings, BUILDINGS, setCustomBuildings, type Building } from './buildings';
import { auth, db } from './firebase';
import { listenError, logEvent } from './log';

/**
 * Organizer-added buildings: Firestore `buildings/{slug}` =
 * { slug, name, lat, lng, createdBy, createdAt, source: 'typed' | 'location' }.
 * One shared listener feeds every picker; it starts with the first subscriber.
 */

let snapshot: Building[] = allBuildings();
const listeners = new Set<() => void>();
let stopAuth: Unsubscribe | null = null;
let stopDocs: Unsubscribe | null = null;

function publish(list: Building[]) {
  setCustomBuildings(list);
  snapshot = allBuildings();
  listeners.forEach((l) => l());
}

function start() {
  if (stopAuth) return;
  stopAuth = onAuthStateChanged(auth, (user) => {
    stopDocs?.();
    stopDocs = null;
    if (!user) return;
    stopDocs = onSnapshot(
      collection(db, 'buildings'),
      (snap) =>
        publish(
          snap.docs
            .map((d) => {
              const v = d.data();
              return {
                id: d.id,
                name: typeof v.name === 'string' ? v.name : d.id,
                lat: typeof v.lat === 'number' ? v.lat : null,
                lng: typeof v.lng === 'number' ? v.lng : null,
                custom: true,
              };
            })
            .filter((b) => b.name.trim()),
        ),
      listenError('buildings'),
    );
  });
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  start();
  return () => {
    listeners.delete(cb);
  };
}

/** Bundled buildings plus organizer-added ones; re-renders when a building is added. */
export function useBuildings(): Building[] {
  return useSyncExternalStore(subscribe, () => snapshot);
}

/**
 * Saves a new building, or returns the existing one with the same name.
 * Each slug is claimed in a transaction, so two organizers adding "CRC" at once
 * end up on the same document instead of overwriting each other.
 */
export async function addCustomBuilding(input: { name: string; lat?: number | null; lng?: number | null; source: 'typed' | 'location' }): Promise<Building> {
  const name = cleanBuildingName(input.name);
  if (name.length < 2) throw new Error('Type a building name.');
  const existing = findBuildingByName(name, allBuildings());
  if (existing) return existing;

  const taken = new Set(BUILDINGS.map((b) => b.id));
  const slugs = candidateSlugs(name, taken);
  if (!slugs.length) throw new Error('Use letters or numbers in the building name.');
  const uid = auth.currentUser!.uid;
  const lat = typeof input.lat === 'number' ? input.lat : null;
  const lng = typeof input.lng === 'number' ? input.lng : null;

  const saved = await runTransaction(db, async (tx) => {
    for (const slug of slugs) {
      const ref = doc(db, 'buildings', slug);
      const snap = await tx.get(ref);
      if (snap.exists()) {
        const v = snap.data();
        if (normalizeName(String(v.name ?? '')) === normalizeName(name)) {
          return { id: slug, name: String(v.name), lat: v.lat ?? null, lng: v.lng ?? null, custom: true, created: false };
        }
        continue; // A different building already has this slug; try the next one.
      }
      tx.set(ref, { slug, name, lat, lng, createdBy: uid, createdAt: serverTimestamp(), source: input.source });
      return { id: slug, name, lat, lng, custom: true, created: true };
    }
    throw new Error('Could not save that building name. Try a slightly different name.');
  });

  const { created, ...building } = saved;
  // Show it in pickers right away, before the listener catches up.
  if (!snapshot.some((b) => b.id === building.id)) publish([...snapshot.filter((b) => b.custom), building]);
  if (created) logEvent('building_added', { metadata: { building: building.id, buildingName: building.name, source: input.source, hasLocation: lat !== null } });
  return building;
}

export type LocationGuess =
  /** Matched a building we already have (by saved coordinates or by the geocoded place name). */
  | { kind: 'match'; building: Building; lat: number; lng: number }
  /** No match: a name to suggest for a new building (may be empty), plus where the organizer is. */
  | { kind: 'new'; suggestedName: string; lat: number; lng: number }
  | { kind: 'denied' }
  | { kind: 'error'; message: string };

/** "Use my location": foreground permission, one position fix, then match or reverse-geocode it. */
export async function guessBuildingFromLocation(): Promise<LocationGuess> {
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (!perm.granted) return { kind: 'denied' };
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
    const { latitude: lat, longitude: lng } = pos.coords;
    const list = allBuildings();

    const near = nearestBuilding(lat, lng, list);
    if (near) return { kind: 'match', building: near, lat, lng };

    let suggestedName = '';
    try {
      const [addr] = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lng });
      if (addr) {
        const byName = matchPlaceName(addr.name, list);
        if (byName) return { kind: 'match', building: byName, lat, lng };
        suggestedName = suggestedNameFromAddress(addr);
      }
    } catch {
      // Geocoding can fail offline or on web; the organizer can still type a name.
    }
    return { kind: 'new', suggestedName, lat, lng };
  } catch (e: any) {
    return { kind: 'error', message: e?.message ?? 'Could not get your location.' };
  }
}
