// Shared FCM Web Push Notification helper for Campus Connect One & Hackathons PWAs
import { app, db, functions, VAPID_KEY } from './firebase.js';
import { getMessaging, getToken, deleteToken, onMessage } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-messaging.js';
import { doc, setDoc, deleteDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-functions.js';

const VISITS_KEY = 'cc-push-visits';
const SESSION_VISIT_KEY = 'cc-push-visit-counted';
const DISMISS_KEY = 'cc-push-prompt-dismiss';
const TOKEN_CACHE_PREFIX = 'cc-push-token-hash-';

let messagingInstance = null;
let foregroundBound = false;

export function isVapidConfigured() {
  return Boolean(VAPID_KEY && !String(VAPID_KEY).includes('REPLACE_WITH') && !String(VAPID_KEY).includes('YOUR_'));
}

export function isIosDevice() {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent || '');
}

export function isStandalonePwa() {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.navigator?.standalone === true
  );
}

export function isPushSupported() {
  return (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  );
}

export function getPushPermission() {
  if (!isPushSupported()) return 'unsupported';
  return Notification.permission;
}

async function sha256Hex(input) {
  const str = String(input || '');
  if (crypto?.subtle) {
    const bytes = new TextEncoder().encode(str);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) - h) + str.charCodeAt(i);
    h |= 0;
  }
  return `h_${Math.abs(h).toString(16)}`;
}

async function resolveExistingSwRegistration(appName = 'cc') {
  if (!('serviceWorker' in navigator)) return null;
  const expectedFile = appName === 'hk' ? 'sw-hackathons.js' : 'sw.js';
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    const match = regs.find((r) => {
      const script = r.active?.scriptURL || r.waiting?.scriptURL || r.installing?.scriptURL || '';
      return script.endsWith('/' + expectedFile) || script.includes(expectedFile);
    });
    if (match) return match;
  } catch {}
  try {
    return await navigator.serviceWorker.ready;
  } catch {
    return null;
  }
}

function getMessagingSafe() {
  if (!app || !isPushSupported()) return null;
  if (!messagingInstance) {
    try {
      messagingInstance = getMessaging(app);
    } catch (e) {
      console.warn('[Push] Messaging init skipped:', e?.message || e);
      return null;
    }
  }
  return messagingInstance;
}

function bindForegroundListeners() {
  if (foregroundBound || typeof window === 'undefined') return;
  foregroundBound = true;

  const messaging = getMessagingSafe();
  if (messaging) {
    try {
      onMessage(messaging, (payload) => {
        const data = payload?.data || payload?.notification || {};
        window.dispatchEvent(new CustomEvent('cc:push-message', { detail: data }));
      });
    } catch {}
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      const msg = event?.data;
      if (!msg || msg.type !== 'CC_PUSH_FOREGROUND') return;
      window.dispatchEvent(new CustomEvent('cc:push-message', { detail: msg.payload || {} }));
    });
  }
}

async function persistPushToken({ uid, token, appName = 'cc' }) {
  if (!db || !uid || !token) return null;
  const tokenHash = await sha256Hex(token);
  const prevHash = localStorage.getItem(`${TOKEN_CACHE_PREFIX}${appName}`);
  if (prevHash && prevHash !== tokenHash) {
    await deleteDoc(doc(db, 'users', uid, 'pushTokens', prevHash)).catch(() => {});
  }
  await setDoc(doc(db, 'users', uid, 'pushTokens', tokenHash), {
    token,
    app: appName,
    platform: (navigator.userAgentData?.platform || navigator.platform || 'web').slice(0, 60),
    userAgent: (navigator.userAgent || '').slice(0, 180),
    createdAt: serverTimestamp(),
    lastSeenAt: serverTimestamp()
  }, { merge: true });
  localStorage.setItem(`${TOKEN_CACHE_PREFIX}${appName}`, tokenHash);
  return tokenHash;
}

export async function syncPushToken({ app: appName = 'cc', uid }) {
  if (!uid || !db || !isPushSupported() || !isVapidConfigured()) {
    return { ok: false, reason: !isVapidConfigured() ? 'vapid_missing' : 'unsupported' };
  }
  if (Notification.permission !== 'granted') {
    return { ok: false, reason: Notification.permission };
  }
  const messaging = getMessagingSafe();
  if (!messaging) return { ok: false, reason: 'messaging_unavailable' };
  const serviceWorkerRegistration = await resolveExistingSwRegistration(appName);
  if (!serviceWorkerRegistration) return { ok: false, reason: 'sw_missing' };

  try {
    const token = await getToken(messaging, {
      vapidKey: VAPID_KEY,
      serviceWorkerRegistration
    });
    if (!token) return { ok: false, reason: 'empty_token' };
    const hash = await persistPushToken({ uid, token, appName });
    bindForegroundListeners();
    return { ok: true, token, hash };
  } catch (err) {
    console.warn('[Push] getToken error:', err?.message || err);
    return { ok: false, reason: err?.message || 'token_error' };
  }
}

export async function enablePush({ app: appName = 'cc', uid }) {
  if (!isPushSupported()) {
    return { ok: false, reason: isIosDevice() && !isStandalonePwa() ? 'ios_install_required' : 'unsupported' };
  }
  if (!isVapidConfigured()) {
    return { ok: false, reason: 'vapid_missing' };
  }
  let perm = Notification.permission;
  if (perm === 'default') {
    perm = await Notification.requestPermission();
  }
  if (perm !== 'granted') {
    return { ok: false, reason: perm };
  }
  return await syncPushToken({ app: appName, uid });
}

export async function disablePush({ app: appName = 'cc', uid }) {
  const messaging = getMessagingSafe();
  if (messaging) {
    await deleteToken(messaging).catch(() => {});
  }
  if (db && uid) {
    const tokenHash = localStorage.getItem(`${TOKEN_CACHE_PREFIX}${appName}`);
    if (tokenHash) {
      await deleteDoc(doc(db, 'users', uid, 'pushTokens', tokenHash)).catch(() => {});
    }
  }
  localStorage.removeItem(`${TOKEN_CACHE_PREFIX}${appName}`);
  return { ok: true };
}

export async function removePushTokenOnLogout(appName = 'cc', uid = '') {
  try {
    await disablePush({ app: appName, uid });
  } catch {}
}

export async function getPushStatus({ app: appName = 'cc', uid = '' } = {}) {
  if (!isPushSupported()) {
    return {
      supported: false,
      iosInstallRequired: isIosDevice() && !isStandalonePwa(),
      permission: 'unsupported',
      vapidConfigured: isVapidConfigured(),
      hasToken: false
    };
  }
  const hasToken = Boolean(uid && localStorage.getItem(`${TOKEN_CACHE_PREFIX}${appName}`));
  return {
    supported: true,
    iosInstallRequired: false,
    permission: Notification.permission,
    vapidConfigured: isVapidConfigured(),
    hasToken
  };
}

export async function sendTestPushNotification(appName = 'cc') {
  if (!functions) throw new Error('Firebase Functions is unavailable.');
  const call = httpsCallable(functions, 'sendTestPush');
  const res = await call({ app: appName });
  return res.data;
}

function recordVisitAndShouldPrompt() {
  let visits = Number(localStorage.getItem(VISITS_KEY) || 0);
  if (!sessionStorage.getItem(SESSION_VISIT_KEY)) {
    visits += 1;
    localStorage.setItem(VISITS_KEY, String(visits));
    sessionStorage.setItem(SESSION_VISIT_KEY, '1');
  }
  if (visits < 2) return false;
  try {
    const raw = JSON.parse(localStorage.getItem(DISMISS_KEY) || '{}');
    if (raw.count >= 2) return false;
    if (raw.nextAskAt && Date.now() < raw.nextAskAt) return false;
  } catch {}
  return true;
}

function recordPromptDismiss() {
  try {
    const raw = JSON.parse(localStorage.getItem(DISMISS_KEY) || '{}');
    const count = Number(raw.count || 0) + 1;
    const nextAskAt = count === 1 ? Date.now() + 7 * 86400 * 1000 : Number.MAX_SAFE_INTEGER;
    localStorage.setItem(DISMISS_KEY, JSON.stringify({ count, nextAskAt }));
  } catch {}
}

function showSoftPushPromptCard({ app: appName, uid }) {
  if (document.getElementById('ccPushPromptCard')) return;
  const page = document.body?.dataset?.page || '';
  if (!page || page === 'login' || page === 'onboarding' || page === 'landing') return;

  const card = document.createElement('aside');
  card.id = 'ccPushPromptCard';
  card.className = 'card cc-push-prompt';
  card.setAttribute('role', 'region');
  card.setAttribute('aria-label', 'Enable notifications');
  card.innerHTML = `
    <div style="display:flex;align-items:flex-start;gap:12px">
      <div class="avatar sm" style="background:color-mix(in srgb, var(--primary) 16%, transparent);color:var(--primary);flex:0 0 auto">
        <i data-lucide="bell-ring"></i>
      </div>
      <div style="flex:1;min-width:0">
        <strong style="display:block;font-size:.94rem">Get notified about replies, group requests and event updates</strong>
        <p class="small muted" style="margin:4px 0 12px">Instant alerts even when Campus Connect One is closed.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn primary sm" data-push-enable>Enable notifications</button>
          <button type="button" class="btn ghost sm" data-push-later>Not now</button>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(card);
  window.lucide?.createIcons({ root: card });

  card.querySelector('[data-push-later]')?.addEventListener('click', () => {
    recordPromptDismiss();
    card.remove();
  });

  card.querySelector('[data-push-enable]')?.addEventListener('click', async () => {
    const btn = card.querySelector('[data-push-enable]');
    if (btn) btn.disabled = true;
    // Call Notification.requestPermission inside click handler for iOS compatibility
    const res = await enablePush({ app: appName, uid });
    card.remove();
    if (res.ok) {
      window.dispatchEvent(new CustomEvent('cc:push-status-changed', { detail: { enabled: true } }));
    }
  });
}

export async function initPush({ app: appName = 'cc', uid = '' } = {}) {
  if (!uid || !isPushSupported()) return { supported: false };
  bindForegroundListeners();

  if (Notification.permission === 'granted') {
    return await syncPushToken({ app: appName, uid });
  }

  if (appName === 'cc' && Notification.permission === 'default' && isVapidConfigured()) {
    if (recordVisitAndShouldPrompt()) {
      setTimeout(() => showSoftPushPromptCard({ app: appName, uid }), 1200);
    }
  }

  return { supported: true, permission: Notification.permission };
}
