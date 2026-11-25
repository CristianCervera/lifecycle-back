import webpush from 'web-push';
import { eq } from 'drizzle-orm';
import { env } from '../config/env.js';
import { db } from '../db/client.js';
import { appConfig } from '../db/schema.js';

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag?: string;
}

/** 'gone' means the subscription no longer exists and must be deleted. */
export type PushResult = 'ok' | 'gone' | 'error';

export interface PushSender {
  send(target: PushTarget, payload: PushPayload): Promise<PushResult>;
}

let keys: { publicKey: string; privateKey: string } | undefined;

/** VAPID keys from env, or generated once and persisted in app_config. */
export async function getVapidKeys() {
  if (keys) return keys;
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) {
    keys = { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY };
    return keys;
  }
  const [stored] = await db.select().from(appConfig).where(eq(appConfig.key, 'vapid'));
  if (stored) {
    keys = JSON.parse(stored.value) as { publicKey: string; privateKey: string };
    return keys;
  }
  const generated = webpush.generateVAPIDKeys();
  await db.insert(appConfig).values({ key: 'vapid', value: JSON.stringify(generated) }).onConflictDoNothing();
  // Another instance may have won the race: always read back the stored pair.
  const [row] = await db.select().from(appConfig).where(eq(appConfig.key, 'vapid'));
  keys = JSON.parse(row!.value) as { publicKey: string; privateKey: string };
  return keys;
}

class WebPushSender implements PushSender {
  async send(target: PushTarget, payload: PushPayload): Promise<PushResult> {
    const { publicKey, privateKey } = await getVapidKeys();
    try {
      await webpush.sendNotification(
        { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
        JSON.stringify(payload),
        { vapidDetails: { subject: env.VAPID_SUBJECT, publicKey, privateKey }, TTL: 6 * 3600, urgency: 'normal', timeout: 10_000 },
      );
      return 'ok';
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) return 'gone';
      console.error('🔔 Push failed:', status ?? err);
      return 'error';
    }
  }
}

let sender: PushSender = new WebPushSender();
export const getPushSender = () => sender;
/** Allows tests to capture notifications. */
export const setPushSender = (s: PushSender) => {
  sender = s;
};
