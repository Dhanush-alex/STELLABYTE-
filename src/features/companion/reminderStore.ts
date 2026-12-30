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

export function registerOrbitServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
    // Ignore registration errors in unsupported/restricted environments
  });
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
    return;
  }
  navigator.serviceWorker.ready
    .then((reg) => {
      post(reg.active);
    })
    .catch(() => undefined);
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
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function sendBrowserPushNotification(reminder: OrbitReminder): boolean {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  const title = `ORBITS · ${reminder.toneName}`;
  const icon = '/pwa-192x192.png';
  const tag = `orbit-reminder-${reminder.id}`;

  // Mobile browsers (Android Chrome, iOS Home Screen PWA, Edge Mobile) require
  // ServiceWorkerRegistration.showNotification instead of new Notification().
  if ('serviceWorker' in navigator) {
    const swOptions = {
      body: reminder.title,
      icon,
      badge: icon,
      tag,
      renotify: true,
      requireInteraction: true,
      vibrate: [180, 70, 180, 70, 260],
      timestamp: reminder.dueAtMs || Date.now(),
      data: {
        id: reminder.id,
        title: reminder.title,
        toneName: reminder.toneName,
        voiceId: reminder.voiceId,
        dueAtMs: reminder.dueAtMs,
        url: '/',
      },
      actions: [
        { action: 'snooze', title: 'Snooze 5m' },
        { action: 'done', title: 'Done' },
      ],
    } as NotificationOptions;

    navigator.serviceWorker.ready
      .then((reg) => reg.showNotification(title, swOptions))
      .catch(() => {
        try {
          const n = new Notification(title, { body: reminder.title, icon, badge: icon, tag });
          n.onclick = () => {
            window.focus();
            n.close();
          };
        } catch {
          // ignore on browsers that strictly forbid Notification constructor
        }
      });
    return true;
  }

  try {
    const n = new Notification(title, {
      body: reminder.title,
      icon,
      badge: icon,
      tag,
      silent: false,
    });
    n.onclick = () => {
      window.focus();
      n.close();
    };
    return true;
  } catch {
    return false;
  }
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
