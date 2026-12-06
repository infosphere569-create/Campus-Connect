// Campus Connect One Service Worker v60
const CACHE_VERSION = 'cc-v60';
const SHELL_CACHE = `${CACHE_VERSION}-shell`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;

const SHELL_ASSETS = [
  '/',
  'index.html',
  'home.html',
  'feed.html',
  'grouplist.html',
  'group.html',
  'issues.html',
  'events.html',
  'notifications.html',
  'profile.html',
  'settings.html',
  'saved.html',
  'contact.html',
  'about.html',
  'admin.html',
  'login.html',
  'hackathons.html',
  'hackathon.html',
  'login-hackthons.html',
  'hackthons-portal.html',
  'hackthons-admin.html',
  'hackathon-certificate.html',
  'css/hackathons.css',
  'js/hackathons/hk-public.js',
  'js/hackathons/hk-mailer.js',
  'js/hackathons/hk-cert-core.js',
  'js/hackathons/hk-cert.js',
  'js/email-templates.js',
  'onboarding.html',
  'report.html',
  'css/global.css',
  'css/components.css',
  'css/pages.css',
  'css/responsive.css',
  'js/app.js',
  'js/push.js',
  'js/post-card.js',
  'js/spa-router.js',
  'js/contact.js',
  'js/firebase.js',
  'js/auth.js',
  'js/theme.js',
  'js/utils.js',
  'js/pwa.js',
  'js/pwa-install.js',
  'js/quick-rsvp.js',
  'manifest.json',
  'icon.png',
  'icon/icon-192.png',
  'icon/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .catch((err) => console.warn('[PWA SW] Pre-caching partial:', err))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => !k.startsWith(CACHE_VERSION)).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

function sameOriginTargetUrl(rawUrl, fallback = '/notifications.html') {
  try {
    const resolved = new URL(String(rawUrl || fallback), self.location.origin);
    if (resolved.origin === self.location.origin) return resolved.href;
  } catch {}
  return new URL(fallback, self.location.origin).href;
}

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let payload = {};
    try {
      payload = event.data ? event.data.json() : {};
    } catch {
      payload = { title: 'Campus Connect One', body: event.data?.text?.() || 'You have a new update.' };
    }
    const data = payload.data && typeof payload.data === 'object' ? payload.data : payload;
    const title = String(data.title || 'Campus Connect One');
    const body = String(data.body || 'You have a new update.');
    const targetUrl = sameOriginTargetUrl(data.url || '/notifications.html', '/notifications.html');
    const tag = String(data.tag || data.type || 'cc-general');
    const badgeCount = Number(data.badgeCount || 0);

    if (self.navigator?.setAppBadge && Number.isFinite(badgeCount)) {
      try {
        if (badgeCount > 0) await self.navigator.setAppBadge(badgeCount);
        else if (self.navigator.clearAppBadge) await self.navigator.clearAppBadge();
      } catch {}
    }

    const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const focused = clientList.filter((c) => c.focused && c.visibilityState === 'visible');
    if (focused.length > 0) {
      focused.forEach((c) => {
        c.postMessage({
          type: 'CC_PUSH_FOREGROUND',
          payload: { title, body, url: targetUrl, tag, notifId: data.notifId || '', app: data.app || 'cc', badgeCount }
        });
      });
      return;
    }

    await self.registration.showNotification(title, {
      body,
      icon: data.icon || '/icon.png',
      badge: '/icon.png',
      tag,
      renotify: false,
      data: { url: targetUrl, notifId: data.notifId || '', app: data.app || 'cc' }
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = sameOriginTargetUrl(event.notification?.data?.url || '/notifications.html', '/notifications.html');
  event.waitUntil((async () => {
    const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clientList) {
      if (client.url.startsWith(self.location.origin) && 'focus' in client) {
        await client.focus();
        if ('navigate' in client) {
          try { await client.navigate(targetUrl); } catch {}
        }
        return;
      }
    }
    if (self.clients.openWindow) {
      await self.clients.openWindow(targetUrl);
    }
  })());
});

function isFirebaseOrApi(url) {
  return /firestore\.googleapis\.com|firebaseio\.com|securetoken\.googleapis\.com|googleapis\.com|apis\.google\.com|gstatic\.com\/firebasejs|firebaseapp\.com|cloudfunctions\.net|identitytoolkit|firebasestorage|cloudinary\.com|\/__\/|\/api\//.test(url);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return; // never intercept non-GET
  const url = req.url;

  // Firebase/Firestore/Cloudinary/API requests must always bypass SW cache to prevent stale auth/data
  if (isFirebaseOrApi(url)) return;

  // Page navigations: network-first, fallback to cached home.html/shell
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then((res) => {
        if (res.redirected) {
          return new Response(res.body, {
            status: res.status,
            statusText: res.statusText,
            headers: res.headers
          });
        }
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(RUNTIME_CACHE).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => {
        return caches.match(req).then((r) => r || caches.match('home.html') || caches.match('index.html'));
      })
    );
    return;
  }

  // Same-origin static assets: Network-First for code/style, stale-while-revalidate for media
  if (url.startsWith(self.location.origin)) {
    let isCodeOrStyle = false;
    try { isCodeOrStyle = /\.(js|mjs|css|json)$/i.test(new URL(url).pathname); } catch {}
    if (isCodeOrStyle) {
      event.respondWith(
        fetch(req, { cache: 'no-store' })
          .then((res) => {
            if (res && res.status === 200) {
              const copy = res.clone();
              caches.open(RUNTIME_CACHE).then((c) => c.put(req, copy));
            }
            return res;
          })
          .catch(() => caches.match(req, { ignoreSearch: true }))
      );
      return;
    }
    event.respondWith(
      caches.match(req).then((cached) => {
        const network = fetch(req).then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(RUNTIME_CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }).catch(() => cached);
        return cached || network;
      })
    );
  }
});
