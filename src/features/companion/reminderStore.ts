import { COMPANION_VOICE_OPTIONS, type CompanionVoiceId } from './companionTypes.ts';

export const ORBIT_REMINDERS_KEY = 'stellabyte-orbit-reminders-v1';

export interface OrbitReminder {
  id: string;
  title: string;
  dueAtMs: number;
  voiceId: CompanionVoiceId;
  toneName: string;
  chipColor: string;
  createdAtMs: number;
  fired: boolean;
}

export interface PhonePushStatus {
  ok: boolean;
  channel?: 'push' | 'local-sw' | 'browser';
  message: string;
}

export function createOrbitReminder(input: {
  title: string;
  dueAtMs: number;
  voiceId: CompanionVoiceId;
}): OrbitReminder {
  const voiceMeta =
    COMPANION_VOICE_OPTIONS.find((v) => v.id === input.voiceId) ?? COMPANION_VOICE_OPTIONS[0];
  return {
    id: `rem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    title: input.title.trim().slice(0, 140),
    dueAtMs: input.dueAtMs,
    voiceId: voiceMeta.id,
    toneName: voiceMeta.name,
    chipColor: voiceMeta.palette.chip,
    createdAtMs: Date.now(),
    fired: false,
  };
}

export function loadOrbitReminders(): OrbitReminder[] {
  try {
    const raw = localStorage.getItem(ORBIT_REMINDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is OrbitReminder =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.title === 'string' &&
          typeof item.dueAtMs === 'number' &&
          Number.isFinite(item.dueAtMs)
      )
      .slice(0, 50);
  } catch {
    return [];
  }
}

export function saveOrbitReminders(items: OrbitReminder[]): void {
  try {
    localStorage.setItem(ORBIT_REMINDERS_KEY, JSON.stringify(items.slice(0, 50)));
  } catch {
    // ignore quota errors
  }
}

export function formatReminderClock(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function formatReminderCountdown(dueAtMs: number, nowMs: number): string {
  const diffSec = Math.round((dueAtMs - nowMs) / 1000);
  if (diffSec <= 0) return 'Now';
  if (diffSec < 60) return `in ${diffSec}s`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `in ${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  const remMin = diffMin % 60;
  if (diffHr < 24) return remMin > 0 ? `in ${diffHr}h ${remMin}m` : `in ${diffHr}h`;
  return new Date(dueAtMs).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

export function isStandalonePWA(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function isInsideIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function uint8Equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

async function getReadyServiceWorker(timeoutMs = 4500): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    if (reg.active) return reg;
  } catch {
    return null;
  }
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), timeoutMs)),
    ]);
  } catch {
    return null;
  }
}

export function registerOrbitServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
    // Ignore registration errors in unsupported/restricted environments
  });
}

let cachedSubscription: PushSubscription | null = null;

export async function ensurePhonePushSubscription(): Promise<{
  ok: boolean;
  subscription?: PushSubscription;
  error?: string;
}> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return { ok: false, error: 'This browser does not support mobile push notifications.' };
  }
  if (!('PushManager' in window)) {
    return { ok: false, error: 'Push messaging is unavailable here. Use Chrome on Android or Home Screen on iPhone.' };
  }

  const reg = await getReadyServiceWorker();
  if (!reg) {
    return { ok: false, error: 'Notification service worker did not activate. Reload the page directly on your phone.' };
  }

  let publicKey = '';
  try {
    const cfgRes = await fetch('/api/push/config', { cache: 'no-store' });
    if (!cfgRes.ok) {
      return { ok: false, error: 'Push server is not ready yet. Please redeploy and try again.' };
    }
    const cfg = (await cfgRes.json()) as { enabled?: boolean; publicKey?: string };
    if (!cfg.enabled || !cfg.publicKey) {
      return { ok: false, error: 'Push server key is missing.' };
    }
    publicKey = cfg.publicKey;
  } catch {
    return { ok: false, error: 'Could not reach the push server. Check your internet connection.' };
  }

  try {
    const appServerKey = urlBase64ToUint8Array(publicKey);
    let sub = await reg.pushManager.getSubscription();

    // Re-subscribe cleanly if VAPID key changed on the server
    if (sub && sub.options?.applicationServerKey) {
      const currentKey = new Uint8Array(sub.options.applicationServerKey);
      if (!uint8Equal(currentKey, appServerKey)) {
        await sub.unsubscribe().catch(() => undefined);
        sub = null;
      }
    }

    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey,
      });
    }

    cachedSubscription = sub;
    await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sub.toJSON()),
    });

    return { ok: true, subscription: sub };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: msg || 'Could not subscribe this device for push alerts.' };
  }
}

export function scheduleServerPushReminder(reminder: OrbitReminder): void {
  if (typeof window === 'undefined' || getBrowserNotificationPermission() !== 'granted') return;
  if (reminder.fired) return;

  void (async () => {
    const sub = cachedSubscription || (await ensurePhonePushSubscription()).subscription;
    if (!sub) return;
    await fetch('/api/push/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription: sub.toJSON(),
        reminder: {
          id: reminder.id,
          title: reminder.title,
          toneName: reminder.toneName,
          voiceId: reminder.voiceId,
          dueAtMs: reminder.dueAtMs,
        },
      }),
    }).catch(() => undefined);
  })();
}

export function cancelServerPushReminder(id: string): void {
  if (typeof window === 'undefined') return;
  void fetch('/api/push/cancel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id }),
  }).catch(() => undefined);
}

export function syncRemindersWithServiceWorker(reminders: OrbitReminder[]): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  const payload = reminders
    .filter((r) => !r.fired)
    .map((r) => ({
      id: r.id,
      title: r.title,
      toneName: r.toneName,
      voiceId: r.voiceId,
      dueAtMs: r.dueAtMs,
      fired: r.fired,
    }));

  const post = (worker: ServiceWorker | null | undefined) => {
    if (!worker) return;
    try {
      worker.postMessage({ type: 'ORBIT_SYNC_REMINDERS', reminders: payload });
    } catch {
      // ignore postMessage errors
    }
  };

  if (navigator.serviceWorker.controller) {
    post(navigator.serviceWorker.controller);
  } else {
    navigator.serviceWorker.ready
      .then((reg) => {
        post(reg.active);
      })
      .catch(() => undefined);
  }

  // Also keep server-side Web Push queue in sync for locked/closed phone delivery
  if (getBrowserNotificationPermission() === 'granted') {
    for (const rem of reminders) {
      if (!rem.fired && rem.dueAtMs > Date.now() - 2000) {
        scheduleServerPushReminder(rem);
      }
    }
  }
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    const result = await Notification.requestPermission();
    if (result === 'granted') {
      void ensurePhonePushSubscription();
    }
    return result;
  } catch {
    return Notification.permission;
  }
}

async function showViaServiceWorker(
  reg: ServiceWorkerRegistration,
  reminder: OrbitReminder
): Promise<void> {
  const title = `ORBITS · ${reminder.toneName}`;
  const icon = '/pwa-192x192.png';
  const tag = `orbit-reminder-${reminder.id}`;
  const baseOptions: NotificationOptions = {
    body: reminder.title,
    icon,
    badge: icon,
    tag,
    data: {
      id: reminder.id,
      title: reminder.title,
      toneName: reminder.toneName,
      voiceId: reminder.voiceId,
      dueAtMs: reminder.dueAtMs,
      url: '/',
    },
  };
  const richOptions = {
    ...baseOptions,
    renotify: true,
    requireInteraction: true,
    vibrate: [180, 70, 180, 70, 260],
    timestamp: reminder.dueAtMs || Date.now(),
    actions: [
      { action: 'snooze', title: 'Snooze 5m' },
      { action: 'done', title: 'Done' },
    ],
  } as NotificationOptions;

  try {
    await reg.showNotification(title, richOptions);
  } catch {
    await reg.showNotification(title, baseOptions);
  }
}

export async function sendPhoneNotificationWithStatus(
  reminder: OrbitReminder,
  options?: { preferServerPush?: boolean; requestPermission?: boolean }
): Promise<PhonePushStatus> {
  if (typeof window === 'undefined') {
    return { ok: false, message: 'Notifications are unavailable here.' };
  }

  if (isInsideIframe()) {
    return {
      ok: false,
      message: 'Open this app directly on your phone (not inside the preview frame) for phone notifications.',
    };
  }

  if (!('Notification' in window)) {
    if (isIOSDevice() && !isStandalonePWA()) {
      return {
        ok: false,
        message: 'On iPhone, tap Share → Add to Home Screen in Safari and open it from there first.',
      };
    }
    return { ok: false, message: 'This browser does not support phone notifications.' };
  }

  let perm = Notification.permission;
  if (perm === 'default' && options?.requestPermission) {
    perm = await Notification.requestPermission().catch(() => Notification.permission);
  }

  if (perm === 'denied') {
    return {
      ok: false,
      message: 'Notifications are blocked. Open browser Site Settings → Notifications → Allow.',
    };
  }
  if (perm !== 'granted') {
    return {
      ok: false,
      message: 'Tap Allow first so your phone can receive ORBITS notifications.',
    };
  }

  // 1. Real W3C Web Push (travels via FCM/APNs straight to the phone lock screen)
  if (options?.preferServerPush) {
    const subRes = await ensurePhonePushSubscription();
    if (subRes.ok && subRes.subscription) {
      try {
        const pushRes = await fetch('/api/push/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            subscription: subRes.subscription.toJSON(),
            title: reminder.title,
            toneName: reminder.toneName,
            voiceId: reminder.voiceId,
          }),
        });
        if (pushRes.ok) {
          return {
            ok: true,
            channel: 'push',
            message: 'Push sent straight to your phone! Check your notification shade.',
          };
        }
      } catch {
        // fall through to local service worker notification
      }
    }
  }

  // 2. Active Service Worker notification (works on Android Chrome & iOS Home Screen PWA)
  const reg = await getReadyServiceWorker();
  if (reg) {
    try {
      await showViaServiceWorker(reg, reminder);
      return {
        ok: true,
        channel: 'local-sw',
        message: 'Notification sent to your device! Check your notification bar.',
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, message: `Phone notification failed: ${msg}` };
    }
  }

  // 3. Desktop browser fallback
  try {
    const n = new Notification(`ORBITS · ${reminder.toneName}`, {
      body: reminder.title,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: `orbit-reminder-${reminder.id}`,
      silent: false,
    });
    n.onclick = () => {
      window.focus();
      n.close();
    };
    return {
      ok: true,
      channel: 'browser',
      message: 'Notification sent to this browser.',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `Could not send notification: ${msg}` };
  }
}

export function sendBrowserPushNotification(reminder: OrbitReminder): boolean {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;
  void sendPhoneNotificationWithStatus(reminder, {
    preferServerPush: false,
    requestPermission: false,
  });
  return true;
}

/**
 * Plays a gentle, twinkling 3-note pastel celesta chime via Web Audio API.
 */
export function playReminderChime(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5]; // C5 E5 G5 C6

    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.09);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.11, now + idx * 0.09 + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.09 + 0.72);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.09);
      osc.stop(now + idx * 0.09 + 0.75);
    });

    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 1400);
  } catch {
    // ignore autoplay restrictions
  }
}
