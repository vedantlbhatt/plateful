import { logger } from 'firebase-functions';
import { alertBody, buildingName } from './config';

/**
 * Cross-posts to the Free Food @ Tech GroupMe through a GroupMe bot.
 *
 * Setup: create a bot at https://dev.groupme.com/bots for the group, then put
 * its id in functions/.env as GROUPME_BOT_ID. With no id set, posting is
 * skipped (and logged), so local testing never spams the real group.
 */
export const GROUPME_POST_URL = 'https://api.groupme.com/v3/bots/post';
const MAX_LEN = 1000; // GroupMe's limit for bot messages

export function claimUrl(baseUrl: string, postId: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/c/${postId}`;
}

/** "Free food: Pizza, Klaus 1447, 10 plates left, Vegetarian. Claim a plate (no app needed): <link>" */
export function newPostMessage(post: Parameters<typeof alertBody>[0], link: string): string {
  return `Free food: ${alertBody(post)}. Claim a plate (no app needed): ${link}`.slice(0, MAX_LEN);
}

/** Follow-up so GroupMe readers don't walk to an empty room. */
export function closedMessage(post: { food?: string; building: string; room?: string }): string {
  const where = [buildingName(post.building), post.room].filter(Boolean).join(' ');
  return `All gone: ${post.food?.trim() || 'Free food'} in ${where}. Thanks for grabbing a plate!`.slice(0, MAX_LEN);
}

/**
 * Which bot a post goes through. Test-mode posts use only the test bot: with no
 * test bot set they are skipped, never sent to the real group.
 */
export function pickBotId(testMode: boolean, realBotId: string, testBotId: string): string {
  return testMode ? testBotId : realBotId;
}

export type BotResult = { ok: boolean; skipped?: boolean; status?: number; error?: string };

export async function postToGroupMe(botId: string, text: string, url: string = GROUPME_POST_URL): Promise<BotResult> {
  if (!botId) return { ok: false, skipped: true, error: 'GROUPME_BOT_ID not set' };
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bot_id: botId, text }),
    });
    // GroupMe answers 202 Accepted with an empty body on success.
    if (res.status >= 200 && res.status < 300) return { ok: true, status: res.status };
    return { ok: false, status: res.status, error: (await res.text()).slice(0, 200) };
  } catch (err) {
    logger.error('groupme post failed', err);
    return { ok: false, error: String(err) };
  }
}
