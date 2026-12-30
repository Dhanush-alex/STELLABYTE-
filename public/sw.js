/* STELLABYTE Y1 — ORBITS Mobile Notification Service Worker */

const DEFAULT_ICON = '/pwa-192x192.png';
const DEFAULT_BADGE = '/pwa-192x192.png';
const scheduledTimers = new Map();

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function buildNotificationOptions(payload, minimal) {
  const id = payload.id || String(Date.now());
  const toneName = payload.toneName || 'ORBITS';
  const body = payload.body || payload.title || 'Reminder from ORBITS';
  const base = {
    body,
    icon: DEFAULT_ICON,
    badge: DEFAULT_BADGE,
    tag: `orbit-reminder-${id}`,
    data: {
      id,
      title: body,
      toneName,
      voiceId: payload.voiceId || 'Zephyr',
      dueAtMs: payload.dueAtMs || Date.now(),
      url: '/',
    },
  };
  if (minimal) return base;
  return {
    ...base,
    renotify: true,
    requireInteraction: true,
    vibrate: [180, 70, 180, 70, 260],
    timestamp: payload.dueAtMs || Date.now(),
    actions: [
      { action: 'snooze', title: 'Snooze 5m' },
      { action: 'done', title: 'Done' },
    ],
  };
}

async function showOrbitNotification(payload) {
  const toneName = payload.toneName || 'Bright';
  const title = payload.heading || `ORBITS · ${toneName}`;
  try {
    await self.registration.showNotification(title, buildNotificationOptions(payload, false));
  } catch {
    // Fallback for browsers (e.g. iOS Safari / older mobile WebKit) that reject actions/vibrate options
    await self.registration.showNotification(title, buildNotificationOptions(payload, true));
  }
}

async function notifyClients(message) {
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of clients) {
    client.postMessage(message);
  }
}

function clearScheduled(id) {
  const existing = scheduledTimers.get(id);
  if (existing) {
    clearTimeout(existing);
    scheduledTimers.delete(id);
  }
}

function scheduleReminder(rem) {
  if (!rem || typeof rem.id !== 'string' || typeof rem.dueAtMs !== 'number') return;
  clearScheduled(rem.id);

  const delay = rem.dueAtMs - Date.now();
  if (delay <= -5000 || delay > 24 * 60 * 60 * 1000) return;

  const waitMs = Math.max(0, delay);
  const timerId = setTimeout(async () => {
    scheduledTimers.delete(rem.id);
    try {
      await showOrbitNotification(rem);
      await notifyClients({
        type: 'ORBIT_REMINDER_ACTION',
        action: 'fired',
        id: rem.id,
      });
    } catch {
      // ignore if permission revoked
    }
  }, waitMs);

  scheduledTimers.set(rem.id, timerId);
}

self.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'ORBIT_SHOW_NOTIFICATION' && msg.reminder) {
    event.waitUntil(showOrbitNotification(msg.reminder));
    return;
  }

  if (msg.type === 'ORBIT_SYNC_REMINDERS' && Array.isArray(msg.reminders)) {
    const activeIds = new Set();
    for (const rem of msg.reminders) {
      if (rem && !rem.fired && typeof rem.id === 'string') {
        activeIds.add(rem.id);
        scheduleReminder(rem);
      }
    }
    for (const id of scheduledTimers.keys()) {
      if (!activeIds.has(id)) {
        clearScheduled(id);
      }
    }
    return;
  }

  if (msg.type === 'ORBIT_CANCEL_REMINDER' && typeof msg.id === 'string') {
    clearScheduled(msg.id);
  }
});

// Real W3C Web Push handler (delivers to phone lock screen even when browser is closed)
self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      payload = { body: event.data.text() };
    }
  }
  event.waitUntil(
    showOrbitNotification(payload).then(() => {
      if (payload.id) {
        return notifyClients({
          type: 'ORBIT_REMINDER_ACTION',
          action: 'fired',
          id: payload.id,
        });
      }
      return undefined;
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  const data = notification.data || {};
  const action = event.action || 'open';
  notification.close();

  if (action === 'snooze' && data.id) {
    const newDueAtMs = Date.now() + 5 * 60 * 1000;
    scheduleReminder({
      id: data.id,
      title: data.title,
      toneName: data.toneName,
      voiceId: data.voiceId,
      dueAtMs: newDueAtMs,
    });
    event.waitUntil(
      (async () => {
        try {
          if (self.registration.pushManager) {
            const sub = await self.registration.pushManager.getSubscription();
            if (sub) {
              await fetch('/api/push/schedule', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  subscription: sub.toJSON(),
                  reminder: {
                    id: data.id,
                    title: data.title,
                    toneName: data.toneName,
                    voiceId: data.voiceId,
                    dueAtMs: newDueAtMs,
                  },
                }),
              });
            }
          }
        } catch {
          // ignore network error
        }
        await notifyClients({
          type: 'ORBIT_REMINDER_ACTION',
          action: 'snooze',
          id: data.id,
          minutes: 5,
          dueAtMs: newDueAtMs,
        });
      })()
    );
    return;
  }

  if (action === 'done' && data.id) {
    clearScheduled(data.id);
    event.waitUntil(
      (async () => {
        try {
          await fetch('/api/push/cancel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: data.id }),
          });
        } catch {
          // ignore
        }
        await notifyClients({
          type: 'ORBIT_REMINDER_ACTION',
          action: 'done',
          id: data.id,
        });
      })()
    );
    return;
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(data.url || '/');
      }
      return undefined;
    })
  );
});
