/**
 * Pure helpers for custom buildings: slugs, name matching and location
 * matching. No imports, so they run under `node --test` (building-match.test.ts).
 */

export type BuildingLike = { id: string; name: string; lat?: number | null; lng?: number | null };

/** Lowercase letters and digits only, like the existing slugs (`bungerhenry`, `studentcenter`). */
export function normalizeName(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]/g, '');
}

/** Slug for a new building, e.g. "Campus Recreation Center" -> "campusrecreationcenter". */
export function slugifyBuilding(name: string): string {
  return normalizeName(name).slice(0, 40);
}

/** Tidy a typed or geocoded name for display: trimmed, single spaces, at most 60 characters. */
export function cleanBuildingName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').slice(0, 60);
}

/** Every normalized form a building answers to: its slug, its name, and the name with and without a parenthetical. */
function keysFor(b: BuildingLike): string[] {
  const keys = new Set<string>([b.id.toLowerCase(), normalizeName(b.name)]);
  const paren = b.name.match(/^(.*?)\s*\((.*)\)\s*$/);
  if (paren) {
    keys.add(normalizeName(paren[1]));
    keys.add(normalizeName(paren[2]));
  }
  keys.delete('');
  return [...keys];
}

/** The building a typed name refers to, if it is already known ("klaus", "Clough Commons", "CULC"). */
export function findBuildingByName<B extends BuildingLike>(name: string, list: B[]): B | null {
  const n = normalizeName(name);
  if (!n) return null;
  return list.find((b) => keysFor(b).includes(n)) ?? null;
}

/**
 * The building a reverse-geocoded place name contains, e.g. "Klaus Advanced
 * Computing Building" -> Klaus. Keys shorter than 4 letters ("ic", "coc") are
 * skipped so they can't match by accident; the longest match wins.
 */
export function matchPlaceName<B extends BuildingLike>(placeName: string | null | undefined, list: B[]): B | null {
  const n = normalizeName(placeName ?? '');
  if (!n) return null;
  let best: { b: B; len: number } | null = null;
  for (const b of list) {
    for (const k of keysFor(b)) {
      if (k.length >= 4 && n.includes(k) && (!best || k.length > best.len)) best = { b, len: k.length };
    }
  }
  return best?.b ?? null;
}

/** Great-circle distance in metres. */
export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Closest building with saved coordinates within `maxMeters`, or null. */
export function nearestBuilding<B extends BuildingLike>(lat: number, lng: number, list: B[], maxMeters = 80): B | null {
  let best: { b: B; d: number } | null = null;
  for (const b of list) {
    if (typeof b.lat !== 'number' || typeof b.lng !== 'number') continue;
    const d = distanceMeters({ lat, lng }, { lat: b.lat, lng: b.lng });
    if (d <= maxMeters && (!best || d < best.d)) best = { b, d };
  }
  return best?.b ?? null;
}

/** A name to suggest from a reverse-geocoded address: the place name, else "number street". */
export function suggestedNameFromAddress(a: { name?: string | null; streetNumber?: string | null; street?: string | null }): string {
  const street = [a.streetNumber, a.street].filter(Boolean).join(' ');
  const name = a.name?.trim();
  // iOS often returns the street address itself as `name`; that's fine as a suggestion.
  return cleanBuildingName(name || street || '');
}

/**
 * Slugs to try for a new building, in order: the plain slug, then slug2..slug9.
 * `taken` holds slugs that belong to a different building (e.g. the bundled list).
 */
export function candidateSlugs(name: string, taken: Set<string>): string[] {
  const base = slugifyBuilding(name);
  if (base.length < 2) return [];
  const out: string[] = [];
  for (const s of [base, ...Array.from({ length: 8 }, (_, i) => `${base.slice(0, 39)}${i + 2}`)]) {
    if (!taken.has(s)) out.push(s);
  }
  return out;
}
