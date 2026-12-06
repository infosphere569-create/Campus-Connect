import { db, auth } from './firebase.js';
import { collection, query, where, orderBy, limit, onSnapshot } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';

let activeUid = null;
let activeUnsub = null;
let initialDone = false;
let latestItems = [];
let baseTitle = '';
const listeners = new Set();

function syncDocumentTitle(unreadCount) {
  if (typeof document === 'undefined') return;
  const cleaned = document.title.replace(/^\(\d+\+?\)\s+/, '');
  if (!baseTitle || (cleaned && cleaned !== baseTitle)) {
    baseTitle = cleaned;
  }
  if (unreadCount > 0) {
    const prefix = unreadCount > 99 ? '(99+) ' : `(${unreadCount}) `;
    document.title = prefix + baseTitle;
  } else {
    document.title = baseTitle;
  }
}

function stopSharedListener() {
  if (typeof activeUnsub === 'function') {
    try { activeUnsub(); } catch {}
  }
  activeUnsub = null;
  activeUid = null;
  initialDone = false;
  latestItems = [];
  syncDocumentTitle(0);
}

function ensureSharedListener(uid) {
  if (!uid || !db) return;
  if (activeUid === uid && activeUnsub) return;
  stopSharedListener();
  activeUid = uid;
  initialDone = false;

  const q = query(
    collection(db, 'notifications'),
    where('uid', '==', uid),
    orderBy('createdAt', 'desc'),
    limit(40)
  );

  activeUnsub = onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      latestItems = items;
      const unreadCount = items.filter((x) => !x.read).length;
      syncDocumentTitle(unreadCount);

      if (initialDone && typeof window !== 'undefined') {
        for (const change of snap.docChanges()) {
          if (change.type === 'added') {
            const payload = { id: change.doc.id, ...change.doc.data() };
            if (!payload.read) {
              window.dispatchEvent(new CustomEvent('cc:new-notification', { detail: payload }));
            }
          }
        }
      }
      initialDone = true;

      for (const cb of listeners) {
        try { cb(items); } catch {}
      }
    },
    () => {
      latestItems = [];
      for (const cb of listeners) {
        try { cb([]); } catch {}
      }
    }
  );
}

export function watchMyNotifications(callback) {
  const uid = auth?.currentUser?.uid;
  if (!uid || typeof callback !== 'function') return () => {};
  listeners.add(callback);
  ensureSharedListener(uid);
  if (initialDone) {
    try { callback(latestItems); } catch {}
  }
  return () => {
    listeners.delete(callback);
    if (listeners.size === 0) {
      stopSharedListener();
    }
  };
}

export function watchUnreadCount(callback) {
  return watchMyNotifications((items) => callback(items.filter((x) => !x.read).length));
}

export function resetRealtimeTitle() {
  baseTitle = '';
  const unread = latestItems.filter((x) => !x.read).length;
  syncDocumentTitle(unread);
}

export function unmountRealtime() {
  listeners.clear();
  stopSharedListener();
}
