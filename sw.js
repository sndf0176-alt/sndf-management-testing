/* SNDF Management Web Push Service Worker */
self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (_) { data = { title: 'SNDF Alert', body: event.data ? event.data.text() : 'New notification' }; }
  if(data.type==='scheduled-alarm-stop'){
    event.waitUntil(self.registration.getNotifications({tag:data.tag}).then(notifications=>{
      notifications.forEach(notification=>notification.close());
    }));
    return;
  }
  if(data.type==='point-update-stop'){
    event.waitUntil(self.registration.getNotifications().then(notifications=>{
      notifications.filter(notification=>Number(notification.data?.alert_id)===Number(data.alert_id))
        .forEach(notification=>notification.close());
    }));
    return;
  }
  const isScheduledAlarm = data.type === 'scheduled-alarm';
  const isNightDutyPhotoReminder = data.type === 'night-duty-photo-reminder';
  const isPointUpdateAlert = String(data.type || '').startsWith('point-update-');
  const title = data.title || 'SNDF Point Update Due';
  const options = {
    body: data.body || 'Your Point Update is due.',
    icon: '/assets-logo.png',
    badge: '/assets-logo.png',
    tag: data.tag || 'sndf-alert',
    renotify: true,
    requireInteraction: true,
    silent: false,
    vibrate: data.vibrate || (isScheduledAlarm ? [500, 250, 500, 250, 1000] : [300, 150, 300]),
    data: { url: data.url || '/guard.html#point-update', type: data.type || 'general', alert_id: data.alert_id || null },
    actions: isNightDutyPhotoReminder
      ? [{ action: 'upload-photo', title: 'Upload Photo' }]
      : isScheduledAlarm || isPointUpdateAlert
        ? [{ action: 'update', title: '📷 Update Now' }]
        : []
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = event.notification.data?.url || '/guard.html#point-update';
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clients) {
      if ('focus' in client) {
        await client.focus();
        if ('navigate' in client) await client.navigate(new URL(target, self.location.origin).href);
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(new URL(target, self.location.origin).href);
  })());
});

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
