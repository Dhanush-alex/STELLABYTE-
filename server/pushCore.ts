import fs from 'node:fs';
import path from 'node:path';
import * as webpushNs from 'web-push';
import type { PushSubscription } from 'web-push';
import { z } from 'zod';

const webpush =
  ('default' in webpushNs && (webpushNs as unknown as { default?: typeof webpushNs }).default) ||
  webpushNs;

const KEYS_FILE = path.resolve(process.cwd(), '.orbit-push-keys.json');
const STORE_FILE = path.resolve(process.cwd(), '.orbit-push-store.json');

interface VapidKeys {
  publicKey: string;
  privateKey: string;
  subject: string;
}

interface StoredReminder {
  id: string;
  title: string;
  toneName: string;
  voiceId: string;
  dueAtMs: number;
  endpoint: string;
  fired: boolean;
}

interface PushStore {
  subscriptions: Record<string, PushSubscription>;
  reminders: Record<string, StoredReminder>;
}

const httpsEndpointSchema = z
  .string()
  .min(10)
  .max(2048)
  .refine((value) => {
    try {
      const u = new URL(value);
      if (u.protocol !== 'https:') return false;
      const host = u.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '::1' ||
        host.endsWith('.local') ||
        /^10\./.test(host) ||
        /^192\.168\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
        /^169\.254\./.test(host)
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }, 'Subscription endpoint must be a public HTTPS URL.');

export const pushSubscriptionSchema = z.object({
  endpoint: httpsEndpointSchema,
  expirationTime: z.number().nullable().optional(),
  keys: z.object({
    p256dh: z.string().min(10).max(256),
    auth: z.string().min(6).max(128),
  }),
});

export const schedulePushRequestSchema = z.object({
  subscription: pushSubscriptionSchema,
  reminder: z.object({
    id: z.string().min(1).max(128),
    title: z.string().min(1).max(160),
    toneName: z.string().min(1).max(40).optional(),
    voiceId: z.string().min(1).max(40).optional(),
    dueAtMs: z.number().finite(),
  }),
});

export const cancelPushRequestSchema = z.object({
  id: z.string().min(1).max(128),
});

export const testPushRequestSchema = z.object({
  subscription: pushSubscriptionSchema,
  title: z.string().min(1).max(160).optional(),
  toneName: z.string().min(1).max(40).optional(),
  voiceId: z.string().min(1).max(40).optional(),
});

let cachedVapid: VapidKeys | null = null;
let cachedStore: PushStore | null = null;
let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let dispatchRunning = false;

function loadVapidKeys(): VapidKeys {
  if (cachedVapid) return cachedVapid;

  const envPub = process.env.VAPID_PUBLIC_KEY?.trim();
  const envPriv = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject =
    process.env.VAPID_SUBJECT?.trim() || 'mailto:notifications@stellabyte.app';

  if (envPub && envPriv) {
    cachedVapid = { publicKey: envPub, privateKey: envPriv, subject };
    webpush.setVapidDetails(subject, envPub, envPriv);
    return cachedVapid;
  }

  try {
    if (fs.existsSync(KEYS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(KEYS_FILE, 'utf8')) as Partial<VapidKeys>;
      if (parsed.publicKey && parsed.privateKey) {
        cachedVapid = {
          publicKey: parsed.publicKey,
          privateKey: parsed.privateKey,
          subject: parsed.subject || subject,
        };
        webpush.setVapidDetails(cachedVapid.subject, cachedVapid.publicKey, cachedVapid.privateKey);
        return cachedVapid;
      }
    }
  } catch {
    // ignore read error and regenerate
  }

  const generated = webpush.generateVAPIDKeys();
  cachedVapid = {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
    subject,
  };

  try {
    fs.writeFileSync(KEYS_FILE, JSON.stringify(cachedVapid, null, 2), { mode: 0o600 });
  } catch {
    // Read-only filesystem (e.g. serverless); keep in memory for this instance
  }

  webpush.setVapidDetails(cachedVapid.subject, cachedVapid.publicKey, cachedVapid.privateKey);
  return cachedVapid;
}

function getStore(): PushStore {
  if (cachedStore) return cachedStore;
  try {
    if (fs.existsSync(STORE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8')) as Partial<PushStore>;
      cachedStore = {
        subscriptions: parsed.subscriptions && typeof parsed.subscriptions === 'object' ? parsed.subscriptions : {},
        reminders: parsed.reminders && typeof parsed.reminders === 'object' ? parsed.reminders : {},
      };
      return cachedStore;
    }
  } catch {
    // ignore
  }
  cachedStore = { subscriptions: {}, reminders: {} };
  return cachedStore;
}

function persistStore(): void {
  if (!cachedStore) return;
  try {
    fs.writeFileSync(STORE_FILE, JSON.stringify(cachedStore), { mode: 0o600 });
  } catch {
    // Read-only filesystem in serverless; keep in memory
  }
}

export function getVapidPublicKey(): string {
  return loadVapidKeys().publicKey;
}

export function isVapidFromEnv(): boolean {
  return Boolean(process.env.VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim());
}

export function upsertSubscription(subscription: PushSubscription): void {
  const store = getStore();
  store.subscriptions[subscription.endpoint] = subscription;
  persistStore();
}

export function schedulePushReminder(
  subscription: PushSubscription,
  reminder: {
    id: string;
    title: string;
    toneName?: string;
    voiceId?: string;
    dueAtMs: number;
  }
): void {
  const store = getStore();
  store.subscriptions[subscription.endpoint] = subscription;
  store.reminders[reminder.id] = {
    id: reminder.id,
    title: reminder.title.trim().slice(0, 160),
    toneName: (reminder.toneName || 'Bright').slice(0, 40),
    voiceId: (reminder.voiceId || 'Zephyr').slice(0, 40),
    dueAtMs: reminder.dueAtMs,
    endpoint: subscription.endpoint,
    fired: false,
  };
  persistStore();
}

export function cancelPushReminder(id: string): void {
  const store = getStore();
  if (store.reminders[id]) {
    delete store.reminders[id];
    persistStore();
  }
}

export async function sendImmediatePush(
  subscription: PushSubscription,
  payload: {
    id: string;
    title: string;
    toneName?: string;
    voiceId?: string;
    dueAtMs?: number;
  }
): Promise<{ ok: true } | { ok: false; statusCode?: number; error: string }> {
  loadVapidKeys();
  const body = JSON.stringify({
    id: payload.id,
    heading: `ORBITS · ${payload.toneName || 'Bright'}`,
    title: payload.title,
    body: payload.title,
    toneName: payload.toneName || 'Bright',
    voiceId: payload.voiceId || 'Zephyr',
    dueAtMs: payload.dueAtMs || Date.now(),
  });

  try {
    await webpush.sendNotification(subscription, body, {
      TTL: 3600,
      urgency: 'high',
    });
    return { ok: true };
  } catch (err) {
    const statusCode =
      err && typeof err === 'object' && 'statusCode' in err
        ? Number((err as { statusCode: unknown }).statusCode)
        : undefined;
    const message =
      err && typeof err === 'object' && 'body' in err && typeof (err as { body: unknown }).body === 'string'
        ? (err as { body: string }).body
        : err instanceof Error
          ? err.message
          : String(err);

    // Clean up expired/unsubscribed phone tokens
    if (statusCode === 404 || statusCode === 410) {
      const store = getStore();
      delete store.subscriptions[subscription.endpoint];
      persistStore();
    }

    return { ok: false, statusCode, error: message };
  }
}

export async function dispatchDuePushReminders(): Promise<number> {
  if (dispatchRunning) return 0;
  dispatchRunning = true;
  let sentCount = 0;

  try {
    const store = getStore();
    const now = Date.now();
    const due = Object.values(store.reminders).filter(
      (rem) => !rem.fired && rem.dueAtMs <= now + 500
    );

    if (due.length === 0) return 0;

    for (const rem of due) {
      rem.fired = true;
      const sub = store.subscriptions[rem.endpoint];
      if (!sub) continue;

      const result = await sendImmediatePush(sub, {
        id: rem.id,
        title: rem.title,
        toneName: rem.toneName,
        voiceId: rem.voiceId,
        dueAtMs: rem.dueAtMs,
      });
      if (result.ok) {
        sentCount++;
      }
      // Drop fired items older than 1 hour to keep store compact
      if (now - rem.dueAtMs > 60 * 60 * 1000) {
        delete store.reminders[rem.id];
      }
    }

    persistStore();
  } finally {
    dispatchRunning = false;
  }

  return sentCount;
}

export function startPushScheduler(): void {
  if (schedulerTimer) return;
  loadVapidKeys();
  schedulerTimer = setInterval(() => {
    void dispatchDuePushReminders();
  }, 1000);
  // Don't hold the Node event loop open if shutting down
  schedulerTimer.unref?.();
}
