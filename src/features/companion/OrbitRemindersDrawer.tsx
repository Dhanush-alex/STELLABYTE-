import { AlarmClock, Bell, BellRing, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CompanionVoiceOption } from './companionTypes.ts';
import {
  ensurePhonePushSubscription,
  formatReminderClock,
  formatReminderCountdown,
  getBrowserNotificationPermission,
  isInsideIframe,
  isIOSDevice,
  isStandalonePWA,
  requestBrowserNotificationPermission,
  type OrbitReminder,
  type PhonePushStatus,
} from './reminderStore.ts';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface OrbitRemindersDrawerProps {
  open: boolean;
  onClose: () => void;
  activeVoice: CompanionVoiceOption;
  reminders: OrbitReminder[];
  onAddReminder: (title: string, dueAtMs: number) => void;
  onDeleteReminder: (id: string) => void;
  onPreviewNotification: () => Promise<PhonePushStatus>;
}

const QUICK_DELAYS = [
  { label: '15s', ms: 15_000 },
  { label: '1m', ms: 60_000 },
  { label: '5m', ms: 5 * 60_000 },
  { label: '15m', ms: 15 * 60_000 },
  { label: '1h', ms: 60 * 60_000 },
] as const;

export function OrbitRemindersDrawer({
  open,
  onClose,
  activeVoice,
  reminders,
  onAddReminder,
  onDeleteReminder,
  onPreviewNotification,
}: OrbitRemindersDrawerProps) {
  const [title, setTitle] = useState('');
  const [delayMs, setDelayMs] = useState<number>(60_000);
  const [customTime, setCustomTime] = useState('');
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    getBrowserNotificationPermission()
  );
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosHint, setShowIosHint] = useState(false);
  const [pushStatus, setPushStatus] = useState<PhonePushStatus | null>(null);
  const [testingPush, setTestingPush] = useState(false);

  const isIos = isIOSDevice();
  const isStandalone = isStandalonePWA();
  const inIframe = isInsideIframe();

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setInstallPrompt(null);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const perm = getBrowserNotificationPermission();
    setPermission(perm);
    if (perm === 'granted' && !inIframe) {
      void ensurePhonePushSubscription();
    }
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open, inIframe]);

  if (!open) return null;

  const upcoming = [...reminders]
    .filter((r) => !r.fired)
    .sort((a, b) => a.dueAtMs - b.dueAtMs);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) return;

    let dueAtMs = Date.now() + delayMs;
    if (customTime) {
      const parsed = new Date(customTime).getTime();
      if (Number.isFinite(parsed) && parsed > Date.now() + 2000) {
        dueAtMs = parsed;
      }
    }

    onAddReminder(cleanTitle, dueAtMs);
    setTitle('');
    setCustomTime('');
    if (permission === 'default') {
      void requestBrowserNotificationPermission().then((next) => {
        setPermission(next);
        if (next === 'granted') {
          void ensurePhonePushSubscription().then((sub) => {
            if (!sub.ok && sub.error) {
              setPushStatus({ ok: false, message: sub.error });
            }
          });
        }
      });
    }
  };

  const handleEnablePush = async () => {
    setPushStatus(null);
    if (inIframe) {
      setPushStatus({
        ok: false,
        message: 'Open this app directly on your phone (outside the preview frame) to allow notifications.',
      });
      return;
    }
    const next = await requestBrowserNotificationPermission();
    setPermission(next);
    if (next === 'granted') {
      const sub = await ensurePhonePushSubscription();
      if (sub.ok) {
        setPushStatus({
          ok: true,
          channel: 'push',
          message: 'Phone push connected! Tap Test phone to verify.',
        });
      } else {
        setPushStatus({
          ok: false,
          message: sub.error || 'Allowed in browser, but push subscription could not connect.',
        });
      }
    } else if (next === 'denied') {
      setPushStatus({
        ok: false,
        message: 'Blocked by browser. Open Site Settings → Notifications → Allow.',
      });
    }
  };

  const handleTestPhone = async () => {
    setTestingPush(true);
    setPushStatus(null);
    try {
      const result = await onPreviewNotification();
      setPermission(getBrowserNotificationPermission());
      setPushStatus(result);
    } finally {
      setTestingPush(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="ORBITS Reminders"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="sb-companion-surface relative w-full max-w-[420px] overflow-hidden rounded-3xl p-5 shadow-2xl"
        style={{
          background: 'rgba(19, 24, 42, 0.94)',
          color: '#f4f2fb',
        }}
      >
        {/* Top shimmer bar */}
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-[3px]"
          style={{
            background: `linear-gradient(90deg, transparent, ${activeVoice.palette.chip}, transparent)`,
          }}
        />

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className="flex h-8 w-8 items-center justify-center rounded-xl text-[#2b2740]"
              style={{ backgroundColor: activeVoice.palette.chip }}
            >
              <AlarmClock className="h-4 w-4" />
            </span>
            <div>
              <h3 className="font-display text-sm font-semibold tracking-wide">
                ORBITS Reminders
              </h3>
              <p className="text-[11px] opacity-65">
                Setting from <span className="font-medium">{activeVoice.name}</span> orbit
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 opacity-70 hover:bg-white/10 hover:opacity-100 transition-opacity"
            aria-label="Close reminders"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Add Reminder Form */}
        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Remind me to..."
            maxLength={140}
            className="w-full rounded-xl border border-white/15 bg-white/8 px-3.5 py-2.5 text-sm text-white placeholder:text-white/45 focus:border-white/35 focus:outline-none"
          />

          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_DELAYS.map((q) => {
              const active = !customTime && delayMs === q.ms;
              return (
                <button
                  key={q.label}
                  type="button"
                  onClick={() => {
                    setCustomTime('');
                    setDelayMs(q.ms);
                  }}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition-all ${
                    active
                      ? 'text-[#232036]'
                      : 'border border-white/15 bg-white/5 text-white/80 hover:bg-white/12'
                  }`}
                  style={active ? { backgroundColor: activeVoice.palette.chip } : undefined}
                >
                  {q.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <input
              type="datetime-local"
              value={customTime}
              onChange={(e) => setCustomTime(e.target.value)}
              aria-label="Custom reminder date and time"
              className="min-w-0 flex-1 rounded-xl border border-white/15 bg-white/8 px-3 py-2 text-xs text-white/90 focus:border-white/35 focus:outline-none [color-scheme:dark]"
            />
            <button
              type="submit"
              disabled={!title.trim()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-[#232036] hover:opacity-90 disabled:opacity-35 transition-opacity"
              style={{ backgroundColor: activeVoice.palette.chip }}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Set</span>
            </button>
          </div>
        </form>

        {/* Phone & Browser Push Permission + Fancy Preview */}
        <div className="mt-4 space-y-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 opacity-85">
              {permission === 'granted' ? (
                <BellRing className="h-3.5 w-3.5" style={{ color: activeVoice.palette.chip }} />
              ) : (
                <Bell className="h-3.5 w-3.5 opacity-70" />
              )}
              <span>
                {permission === 'granted'
                  ? 'Phone alerts enabled'
                  : permission === 'denied'
                    ? 'Alerts blocked in settings'
                    : permission === 'unsupported'
                      ? isIos && !isStandalone
                        ? 'Add to Home Screen for phone alerts'
                        : 'In-app alerts active'
                      : 'Enable phone alerts'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {permission === 'default' ? (
                <button
                  type="button"
                  onClick={() => void handleEnablePush()}
                  className="rounded-full bg-white/12 px-2.5 py-1 text-[11px] font-medium hover:bg-white/20 transition-colors"
                >
                  Allow
                </button>
              ) : null}
              {!isStandalone && installPrompt ? (
                <button
                  type="button"
                  onClick={() => {
                    void installPrompt.prompt().then(() => setInstallPrompt(null));
                  }}
                  className="rounded-full bg-white/12 px-2.5 py-1 text-[11px] font-medium hover:bg-white/20 transition-colors"
                >
                  Add to phone
                </button>
              ) : !isStandalone && isIos ? (
                <button
                  type="button"
                  onClick={() => setShowIosHint((v) => !v)}
                  className="rounded-full bg-white/12 px-2.5 py-1 text-[11px] font-medium hover:bg-white/20 transition-colors"
                >
                  iPhone setup
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void handleTestPhone()}
                disabled={testingPush}
                className="inline-flex items-center gap-1 rounded-full border border-white/15 px-2.5 py-1 text-[11px] font-medium hover:bg-white/12 disabled:opacity-50 transition-colors"
              >
                <Sparkles className="h-3 w-3" style={{ color: activeVoice.palette.chip }} />
                <span>{testingPush ? 'Sending...' : 'Test phone'}</span>
              </button>
            </div>
          </div>
          {pushStatus ? (
            <p
              className={`text-[11px] leading-relaxed ${
                pushStatus.ok ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {pushStatus.message}
            </p>
          ) : null}
          {inIframe ? (
            <p className="text-[11px] leading-relaxed text-amber-300/90">
              Preview frame blocks phone notifications. Open the app URL directly on your phone.
            </p>
          ) : null}
          {showIosHint && !isStandalone && isIos ? (
            <p className="text-[11px] leading-relaxed text-white/70">
              Tap <strong>Share</strong> in Safari, then <strong>Add to Home Screen</strong>, and open from there to receive phone notifications.
            </p>
          ) : null}
        </div>

        {/* Upcoming Reminders List */}
        <div className="mt-4 max-h-48 space-y-2 overflow-y-auto pr-0.5 custom-scrollbar">
          {upcoming.length === 0 ? (
            <p className="py-5 text-center text-xs opacity-55">
              No reminders yet. Say &ldquo;remind me in 1 minute to stretch&rdquo; or add one above.
            </p>
          ) : (
            upcoming.map((rem) => (
              <div
                key={rem.id}
                className="flex items-center justify-between gap-2.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5"
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: rem.chipColor }}
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-white">{rem.title}</div>
                  <div className="text-[11px] opacity-60">
                    {rem.toneName} · {formatReminderClock(rem.dueAtMs)} ·{' '}
                    {formatReminderCountdown(rem.dueAtMs, nowMs)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onDeleteReminder(rem.id)}
                  className="shrink-0 rounded-lg p-1.5 opacity-55 hover:bg-rose-500/20 hover:text-rose-300 hover:opacity-100 transition-all"
                  aria-label={`Delete reminder ${rem.title}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
