import { AlarmClock, Check, Sparkles, X } from 'lucide-react';
import { formatReminderClock, type OrbitReminder } from './reminderStore.ts';

interface OrbitNotificationBannerProps {
  alerts: OrbitReminder[];
  onDismiss: (id: string) => void;
  onSnooze: (id: string, minutes: number) => void;
}

export function OrbitNotificationBanner({
  alerts,
  onDismiss,
  onSnooze,
}: OrbitNotificationBannerProps) {
  if (alerts.length === 0) return null;

  return (
    <div
      aria-live="assertive"
      className="pointer-events-none fixed inset-x-0 top-4 z-[80] flex flex-col items-center gap-3 px-4"
    >
      {alerts.slice(0, 3).map((alert) => (
        <div
          key={alert.id}
          role="alert"
          className="sb-orbit-toast pointer-events-auto relative w-full max-w-[420px] overflow-hidden rounded-2xl p-4 shadow-2xl"
          style={{
            ['--orbit-toast-color' as string]: alert.chipColor,
          }}
        >
          {/* Glowing pastel shimmer top accent */}
          <span
            aria-hidden="true"
            className="sb-orbit-toast-shimmer absolute inset-x-0 top-0 h-[3px]"
            style={{
              background: `linear-gradient(90deg, transparent, ${alert.chipColor}, #ffffff, ${alert.chipColor}, transparent)`,
            }}
          />

          <div className="flex items-start gap-3.5">
            {/* Cute animated pastel dot friend badge */}
            <div
              className="sb-orbit-toast-dot relative mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl"
              style={{
                background: `radial-gradient(circle at 35% 30%, #ffffff 0%, ${alert.chipColor} 72%)`,
                boxShadow: `0 0 22px ${alert.chipColor}88`,
              }}
              aria-hidden="true"
            >
              <span className="flex items-center gap-1.5 -mt-0.5">
                <span className="h-1.5 w-1.5 rounded-full bg-[#2b2740]" />
                <span className="h-1.5 w-1.5 rounded-full bg-[#2b2740]" />
              </span>
              <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#1a1f36] text-white shadow">
                <Sparkles className="h-2.5 w-2.5" style={{ color: alert.chipColor }} />
              </span>
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider opacity-85">
                  <AlarmClock className="h-3.5 w-3.5" style={{ color: alert.chipColor }} />
                  <span>ORBITS · {alert.toneName}</span>
                  <span className="opacity-50">•</span>
                  <span className="font-mono normal-case opacity-80">
                    {formatReminderClock(alert.dueAtMs)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onDismiss(alert.id)}
                  className="rounded-full p-1 opacity-65 hover:bg-white/10 hover:opacity-100 transition-opacity"
                  aria-label="Close notification"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <p className="mt-1 font-display text-[15px] font-semibold leading-snug break-words">
                {alert.title}
              </p>

              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSnooze(alert.id, 5)}
                  className="rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-medium hover:bg-white/20 transition-colors"
                >
                  Snooze 5m
                </button>
                <button
                  type="button"
                  onClick={() => onDismiss(alert.id)}
                  className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold text-[#232036] hover:opacity-90 transition-opacity"
                  style={{ backgroundColor: alert.chipColor }}
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Done</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
