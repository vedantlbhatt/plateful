import * as Location from 'expo-location';
import { serverTimestamp } from 'firebase/firestore';
import type { SharedLocation } from './buildings';
import type { UserProfile } from './types';

/** Re-read the position at most this often while the feed is open. */
const REFRESH_MS = 5 * 60 * 1000;
let lastFixMs = 0;

export type LocationResult = { ok: true; lat: number; lng: number } | { ok: false; reason: 'denied' | 'error'; message?: string };

/**
 * Optional "Use my location" for students: one foreground fix, saved on the profile
 * so the server can include this student in wave-1 alerts for nearby posts.
 * Never runs in the background.
 */
export async function shareLocationNow(
  updateProfile: (patch: Partial<UserProfile>) => Promise<void>,
  { ask }: { ask: boolean },
): Promise<LocationResult> {
  try {
    const perm = ask ? await Location.requestForegroundPermissionsAsync() : await Location.getForegroundPermissionsAsync();
    if (!perm.granted) return { ok: false, reason: 'denied' };
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    const { latitude: lat, longitude: lng } = pos.coords;
    lastFixMs = Date.now();
    await updateProfile({ location: { lat, lng, at: serverTimestamp() as any } });
    return { ok: true, lat, lng };
  } catch (e: any) {
    return { ok: false, reason: 'error', message: e?.message };
  }
}

/** Called when the feed opens: refreshes a shared location if it is getting old. */
export async function refreshSharedLocation(profile: UserProfile | null, updateProfile: (patch: Partial<UserProfile>) => Promise<void>) {
  if (!profile?.shareLocation || Date.now() - lastFixMs < REFRESH_MS) return;
  await shareLocationNow(updateProfile, { ask: false });
}

/** The profile's location in the shape isNearBuilding() wants. */
export function sharedLocation(profile: UserProfile | null): SharedLocation {
  const l = profile?.shareLocation ? profile.location : null;
  const atMs = l?.at?.toMillis?.();
  return l && typeof l.lat === 'number' && typeof l.lng === 'number' && atMs ? { lat: l.lat, lng: l.lng, atMs } : null;
}
