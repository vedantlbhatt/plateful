import type { Timestamp } from 'firebase/firestore';

export type Role = 'organizer' | 'student';

export type UserProfile = {
  role: Role;
  /** Building slugs for alerts: bundled ones (config/buildings.json) or organizer-added ones (`buildings` collection). */
  buildings: string[];
  pushToken: string | null;
  alertsEnabled?: boolean;
  /** "Use my location" in Settings. Off by default; only a foreground position is ever read. */
  shareLocation?: boolean;
  /** Last foreground position while shareLocation is on (wave-1 alerts within the radius). */
  location?: { lat: number; lng: number; at: Timestamp } | null;
  email?: string | null;
  /** Organizer Settings > Test mode. On: new posts go to the test GroupMe, never the real one. */
  groupmeTestMode?: boolean;
  createdAt?: Timestamp;
};

export type PostStatus = 'active' | 'closed';
export type CloseReason = 'food_gone' | 'no_plates_left' | 'food_safety_4h';

export type Post = {
  id: string;
  organizerId: string;
  food: string;
  building: string;
  /** Human-readable building name. Missing on posts made before custom buildings. */
  buildingName?: string;
  room: string;
  photoUrl: string | null;
  platesStart: number;
  platesLeft: number;
  activeClaims: number;
  pickups: number;
  servedAt: Timestamp;
  expiresAt: Timestamp;
  tags: string[];
  status: PostStatus;
  createdAt: Timestamp | null;
  closedAt: Timestamp | null;
  closeReason: CloseReason | null;
  organizerLeft?: boolean;
  platesThrownOut?: number | null;
  postTimeMs?: number;
  scheduleId?: string | null;
  /** Set by the server: 1 after the nearby alerts, 2 once everyone else with alerts on was pinged. */
  alertWave?: 1 | 2;
  wave2At?: Timestamp | null;
  wave2Status?: 'sending' | 'sent' | 'skipped_no_plates';
  /** No-app claim link, set by the server when the post goes live. */
  claimLink?: string;
  /** Posted with Test mode on: the server sends it to the test GroupMe only. */
  testMode?: boolean;
  /** Set by the server once the GroupMe bot post went through. */
  groupmePosted?: boolean;
};

export type ClaimStatus = 'active' | 'released' | 'expired' | 'picked_up';

export type Claim = {
  id: string;
  postId: string;
  studentId: string;
  status: ClaimStatus;
  building?: string;
  buildingName?: string;
  createdAt: Timestamp;
  expiresAt: Timestamp;
  resolvedAt: Timestamp | null;
  /** 'app' or 'web' (GroupMe link). Missing on claims made before Sprint 4. */
  source?: 'app' | 'web';
  holdMinutes?: number;
  holdVariant?: string;
};

export const CLAIM_HOLD_MS = 12 * 60 * 1000;
export const POST_TTL_MS = 4 * 60 * 60 * 1000;
export const REMINDER_LEAD_MS = 10 * 60 * 1000;
