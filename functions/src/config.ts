import data from './buildings.json';

export const REGION = 'us-east1';
/** Claim hold times in minutes. Web claims are A/B tested; the split lives in config/flags (see claims.ts pickHold). */
export const APP_HOLD_MIN = 8;
export const WEB_HOLD_A_MIN = 8;
export const WEB_HOLD_B_MIN = 12;
export const POST_TTL_MS = 4 * 60 * 60 * 1000;
export const REMINDER_LEAD_MS = 10 * 60 * 1000;

export type Coords = { lat: number; lng: number };

const names = new Map(data.buildings.map((b) => [b.id, b.name]));
/** Building centres from config/buildings.json (organizer-added ones live in Firestore `buildings`). */
export const bundledCoords = new Map<string, Coords>(
  (data.buildings as { id: string; lat?: number; lng?: number }[])
    .filter((b) => typeof b.lat === 'number' && typeof b.lng === 'number')
    .map((b) => [b.id, { lat: b.lat!, lng: b.lng! }]),
);
const adjacency = new Map<string, Set<string>>();
for (const [a, list] of Object.entries(data.adjacency as Record<string, string[]>)) {
  for (const b of list) {
    if (!adjacency.has(a)) adjacency.set(a, new Set());
    if (!adjacency.has(b)) adjacency.set(b, new Set());
    adjacency.get(a)!.add(b);
    adjacency.get(b)!.add(a);
  }
}

/** `stored` is the post's own `buildingName` (custom and restored buildings); it wins over the bundled list. */
export function buildingName(id: string, stored?: string | null): string {
  return stored?.trim() || names.get(id) || id;
}

/** `building` plus its bundled neighbours: the fallback range for buildings without coordinates. */
export function alertBuildings(building: string): string[] {
  return [building, ...(adjacency.get(building) ?? [])];
}

const TAG_LABELS: Record<string, string> = {
  vegetarian: 'Vegetarian',
  vegan: 'Vegan',
  halal: 'Halal',
  nuts: 'Contains nuts',
};

/** "[Food], [Building room], [N] plates left, [tags]" */
export function alertBody(post: {
  food?: string;
  building: string;
  buildingName?: string | null;
  room?: string;
  platesLeft: number;
  tags?: string[];
}): string {
  const where = [buildingName(post.building, post.buildingName), post.room].filter(Boolean).join(' ');
  const plates = `${post.platesLeft} ${post.platesLeft === 1 ? 'plate' : 'plates'} left`;
  const parts = [post.food?.trim() || 'Free food', where, plates];
  const tags = (post.tags ?? []).map((t) => TAG_LABELS[t] ?? t);
  if (tags.length) parts.push(tags.join(', '));
  return parts.join(', ');
}
