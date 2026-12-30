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

function buildPastelDotIconDataUrl(hexColor: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="34" fill="#13182b"/><circle cx="64" cy="64" r="38" fill="${hexColor}"/><circle cx="50" cy="58" r="5" fill="#2b2740"/><circle cx="78" cy="58" r="5" fill="#2b2740"/><circle cx="48" cy="56" r="1.8" fill="#ffffff"/><circle cx="76" cy="56" r="1.8" fill="#ffffff"/><path d="M54 74 Q64 83 74 74" fill="none" stroke="#2b2740" stroke-width="4" stroke-linecap="round"/><circle cx="38" cy="70" r="5.5" fill="#ff9eb8" opacity="0.8"/><circle cx="90" cy="70" r="5.5" fill="#ff9eb8" opacity="0.8"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function sendBrowserPushNotification(reminder: OrbitReminder): boolean {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;
  try {
    const n = new Notification(`ORBITS · ${reminder.toneName}`, {
      body: reminder.title,
      icon: buildPastelDotIconDataUrl(reminder.chipColor),
      badge: buildPastelDotIconDataUrl(reminder.chipColor),
      tag: `orbit-reminder-${reminder.id}`,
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
