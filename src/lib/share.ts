import { Share } from 'react-native';

import { alertText } from './buildings';
import type { Post } from './types';

/**
 * The no-app claim link for a post. The server saves it on the post when the
 * post goes live (`claimLink`); before that, build the same link from the
 * project's default hosting site.
 */
export function claimLinkFor(post: Pick<Post, 'id' | 'claimLink'>): string {
  return post.claimLink || `https://${process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID}.web.app/c/${post.id}`;
}

/** Same wording as the GroupMe post, so a forwarded link reads the same anywhere. */
export function shareMessage(post: Post): string {
  return `Free food: ${alertText(post)}. Claim a plate (no app needed): ${claimLinkFor(post)}`;
}

/** Opens the system share sheet (Messages, GroupMe, WhatsApp, Copy, ...). */
export async function sharePost(post: Post): Promise<void> {
  await Share.share({ message: shareMessage(post) });
}
