import data from '../../config/buildings.json';
import { distanceMeters } from './building-match';

export type Building = {
  id: string;
  name: string;
  lat?: number | null;
  lng?: number | null;
  /** True for buildings organizers added in the app (Firestore `buildings` collection). */
  custom?: boolean;
};

/** The bundled campus list (config/buildings.json). Custom buildings live in Firestore; see customBuildings.ts. */
export const BUILDINGS: Building[] = data.buildings;

const byId = new Map(BUILDINGS.map((b) => [b.id, b]));
/** Names of organizer-added buildings, filled in by customBuildings.ts once Firestore answers. */
const customById = new Map<string, Building>();

export function isKnownBuilding(id: string): boolean {
  return byId.has(id);
}

/** Replaces the custom-building registry (bundled slugs always win). */
export function setCustomBuildings(list: Building[]) {
  customById.clear();
  for (const b of list) if (!byId.has(b.id)) customById.set(b.id, { ...b, custom: true });
}

/** Bundled buildings in config order, then custom ones A to Z. */
export function allBuildings(): Building[] {
  return [...BUILDINGS, ...[...customById.values()].sort((a, b) => a.name.localeCompare(b.name))];
}

const adjacency = new Map<string, Set<string>>();
for (const [a, list] of Object.entries(data.adjacency as Record<string, string[]>)) {
  for (const b of list) {
    if (!adjacency.has(a)) adjacency.set(a, new Set());
    if (!adjacency.has(b)) adjacency.set(b, new Set());
    adjacency.get(a)!.add(b);
    adjacency.get(b)!.add(a);
  }
}

/**
 * Display name for a building slug. `stored` is the `buildingName` saved on the
 * post/claim/event; it wins, so restored and custom buildings show the name the
 * organizer saw. Then the bundled list, then custom buildings, then the slug.
 */
export function buildingName(id: string | undefined | null, stored?: string | null): string {
  return stored?.trim() || (id && (byId.get(id)?.name ?? customById.get(id)?.name)) || id || 'Unknown building';
}

/** Same values as functions/src/recipients.ts. */
export const ALERT_RADIUS_M = 600;
export const WAVE2_DELAY_MIN = 3;
export const LOCATION_MAX_AGE_MS = 2 * 60 * 60 * 1000;

export type SharedLocation = { lat: number; lng: number; atMs: number } | null;

function coordsOf(id: string): { lat: number; lng: number } | null {
  const b = byId.get(id) ?? customById.get(id);
  return b && typeof b.lat === 'number' && typeof b.lng === 'number' ? { lat: b.lat, lng: b.lng } : null;
}

/**
 * Is a post in `building` close to this student (wave 1)? Mirrors nearness() in
 * functions/src/recipients.ts: picked the building; picked one within the radius;
 * or a recent shared location within the radius. Buildings without coordinates fall
 * back to the bundled adjacency list.
 */
export function isNearBuilding(building: string, picked: string[], location: SharedLocation = null, nowMs = Date.now()): boolean {
  if (picked.includes(building)) return true;
  const at = coordsOf(building);
  if (!at) return picked.some((id) => adjacency.get(building)?.has(id));
  for (const id of picked) {
    const c = coordsOf(id);
    if (c && distanceMeters(c, at) <= ALERT_RADIUS_M) return true;
  }
  return Boolean(location && nowMs - location.atMs <= LOCATION_MAX_AGE_MS && distanceMeters(location, at) <= ALERT_RADIUS_M);
}

export const TAGS = [
  { id: 'vegetarian', label: 'Vegetarian' },
  { id: 'vegan', label: 'Vegan' },
  { id: 'halal', label: 'Halal' },
  { id: 'nuts', label: 'Contains nuts' },
] as const;

export function tagLabel(id: string): string {
  return TAGS.find((t) => t.id === id)?.label ?? id;
}

/** "[Food], [Building room], [N] plates left, [tags]" (same as functions/src/config.ts alertBody). */
export function alertText(p: { food?: string; building: string; buildingName?: string | null; room?: string; platesLeft: number; tags?: string[] }): string {
  const where = [buildingName(p.building, p.buildingName), p.room].filter(Boolean).join(' ');
  const parts = [p.food?.trim() || 'Free food', where, `${p.platesLeft} ${p.platesLeft === 1 ? 'plate' : 'plates'} left`];
  if (p.tags?.length) parts.push(p.tags.map(tagLabel).join(', '));
  return parts.join(', ');
}

/** "Klaus 1116", or just "Klaus" when no room was given. */
export function placeLabel(building: string, room?: string | null, name?: string | null): string {
  return [buildingName(building, name), room?.trim()].filter(Boolean).join(' ');
}
