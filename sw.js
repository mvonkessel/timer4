const CACHE_NAME = 'pomodoro-v6';
const ASSETS = ['./index.html', './manifest.json', './icon-192.png', './icon-512.png'];

// ── Install: cache all assets for offline use ──
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

// ── Activate: clean old caches ──
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// ── Fetch: serve from cache, fallback to network ──
self.addEventListener('fetch', e => {
  e.respondWith(
    caches.match(e.request).then(r => r || fetch(e.request))
  );
});

// ── Timer state ──
let alarmTimeout = null;
let checkInterval = null;
let timerState = null; // { task, duration, endTime }

function clearTimers() {
  clearTimeout(alarmTimeout);
  clearInterval(checkInterval);
  alarmTimeout = null;
  checkInterval = null;
}

// ── Message handling ──
self.addEventListener('message', e => {
  const data = e.data;

  if (data.type === 'START_TIMER') {
    clearTimers();
    timerState = { task: data.task, duration: data.duration, endTime: data.endTime };
    const ms = data.endTime - Date.now();
    if (ms > 0) {
      alarmTimeout = setTimeout(() => fireAlarm(data.task, data.duration), ms);
      // Safety: check every 5s if timer should have fired
      checkInterval = setInterval(() => {
        if (timerState && Date.now() >= timerState.endTime) {
          clearInterval(checkInterval);
          checkInterval = null;
          fireAlarm(timerState.task, timerState.duration);
        }
      }, 5000);
    } else {
      fireAlarm(data.task, data.duration);
    }
  }

  if (data.type === 'CANCEL_TIMER') {
    clearTimers();
    timerState = null;
    self.registration.getNotifications().then(notifs => notifs.forEach(n => n.close()));
  }

  if (data.type === 'STOP_ALARM') {
    clearTimers();
    clearInterval(self._alarmRepeat);
    timerState = null;
    self.registration.getNotifications().then(notifs => notifs.forEach(n => n.close()));
  }

  // Heartbeat: re-establish timer if SW was restarted
  if (data.type === 'HEARTBEAT') {
    if (data.endTime && data.isRunning) {
      const remaining = data.endTime - Date.now();
      if (remaining <= 0) {
        fireAlarm(data.task, data.duration);
      } else if (!alarmTimeout) {
        // SW timer was lost — re-establish
        timerState = { task: data.task, duration: data.duration, endTime: data.endTime };
        alarmTimeout = setTimeout(() => fireAlarm(data.task, data.duration), remaining);
        if (!checkInterval) {
          checkInterval = setInterval(() => {
            if (timerState && Date.now() >= timerState.endTime) {
              clearInterval(checkInterval);
              checkInterval = null;
              fireAlarm(timerState.task, timerState.duration);
            }
          }, 5000);
        }
      }
    }
  }

  // Ping: keep SW alive
  if (data.type === 'PING') {
    e.source && e.source.postMessage({ type: 'PONG' });
  }
});

async function fireAlarm(task, duration) {
  clearTimers();
  timerState = null;

  // Show persistent notification with vibration
  try {
    await self.registration.showNotification('Pomodoro fertig!', {
      body: task + ' — ' + duration + ' min abgeschlossen',
      icon: './icon-192.png',
      badge: './icon-192.png',
      tag: 'pomodoro-alarm',
      renotify: true,
      requireInteraction: true,
      vibrate: [300, 100, 300, 100, 300, 100, 300, 100, 300],
      actions: [
        { action: 'stop', title: 'Ausschalten' }
      ],
      silent: false
    });
  } catch (err) {
    console.error('Notification error:', err);
  }

  // Repeat notification every 12s for persistent alarm
  self._alarmRepeat = setInterval(async () => {
    try {
      await self.registration.showNotification('🔔 Pomodoro fertig!', {
        body: task + ' — Zeit ist um!',
        icon: './icon-192.png',
        tag: 'pomodoro-alarm',
        renotify: true,
        requireInteraction: true,
        vibrate: [300, 100, 300, 100, 300, 100, 300],
        actions: [
          { action: 'stop', title: 'Ausschalten' }
        ],
        silent: false
      });
    } catch (err) {}
  }, 12000);

  // Notify main thread to play sound
  const clients = await self.clients.matchAll({ type: 'window' });
  clients.forEach(client => client.postMessage({ type: 'ALARM_FIRED' }));
}

// ── Handle notification click ──
self.addEventListener('notificationclick', e => {
  e.notification.close();
  clearInterval(self._alarmRepeat);
  timerState = null;

  e.waitUntil(
    self.clients.matchAll({ type: 'window' }).then(clients => {
      clients.forEach(c => c.postMessage({ type: 'ALARM_STOPPED' }));
      if (clients.length > 0) {
        clients[0].focus();
      } else {
        self.clients.openWindow('./index.html');
      }
    })
  );
});

// ── Handle notification close (swipe dismiss) ──
self.addEventListener('notificationclose', e => {
  clearInterval(self._alarmRepeat);
  timerState = null;

  self.clients.matchAll({ type: 'window' }).then(clients => {
    clients.forEach(c => c.postMessage({ type: 'ALARM_STOPPED' }));
  });
});
