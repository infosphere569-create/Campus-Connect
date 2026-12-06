import { watchMyNotifications } from './realtime.js';
import './theme.js';
import { db } from './firebase.js';
import { subscribeAuth, requireAuth, currentUser } from './auth.js';
import { markNotificationRead } from './services.js';
import { $, $$, escapeHtml, timeAgo, toast } from './utils.js';
import {
  collection,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  getDocs,
  deleteDoc,
  doc,
  writeBatch
} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';

let activeTab = 'All';
let liveItems = [];
let olderItems = [];
let lastOlderDoc = null;
let hasMoreOlder = true;
let liveUnsub = null;
let loadedUid = null;
let delegationBound = false;

export function notifIcon(type) {
  return {
    like: 'heart',
    comment: 'message-circle',
    mention: 'at-sign',
    group: 'users-round',
    group_request: 'user-plus',
    group_broadcast: 'megaphone',
    event: 'calendar-days',
    issue: 'circle-alert',
    system: 'bell',
    admin: 'shield',
    welcome: 'sparkles'
  }[type] || 'bell';
}

function tabCategory(type) {
  const t = String(type || '').toLowerCase();
  if (['mention', 'comment', 'like', 'repost', 'post'].includes(t)) return 'Mentions';
  if (['group', 'group_request', 'group_broadcast', 'group_role'].includes(t)) return 'Groups';
  return 'System';
}

export function resolveNotificationUrl(n) {
  if (n?.url && typeof n.url === 'string') return n.url;
  const t = String(n?.type || '').toLowerCase();
  if (n?.targetId && (t === 'group' || t === 'group_request' || t === 'group_broadcast')) {
    return `group.html?id=${encodeURIComponent(n.targetId)}`;
  }
  if (n?.targetId && (t === 'like' || t === 'comment' || t === 'mention')) {
    return `feed.html?post=${encodeURIComponent(n.targetId)}`;
  }
  if (t === 'event') return 'events.html';
  if (t === 'issue') return 'issues.html';
  return 'notifications.html';
}

export function renderNotificationDropdownItems(items) {
  if (!items || !items.length) {
    return '<div class="small muted" style="padding:12px">No recent notifications</div>';
  }
  return items.slice(0, 6).map((n) => `
    <a class="notif-item ${n.read ? '' : 'unread'}" href="${escapeHtml(resolveNotificationUrl(n))}" data-dropdown-notif="${escapeHtml(n.id)}">
      <span class="notif-drop-icon"><i data-lucide="${notifIcon(n.type)}"></i></span>
      <span class="notif-drop-copy">
        ${n.title ? `<strong class="notif-drop-title">${escapeHtml(n.title)}</strong>` : ''}
        <span class="notif-text">${escapeHtml(n.body || n.text || n.message || 'New notification')}</span>
        <span class="notif-time">${timeAgo(n.createdAt)}</span>
      </span>
      ${n.read ? '' : '<span class="unread-dot" aria-hidden="true"></span>'}
    </a>
  `).join('');
}

function getAllMergedItems() {
  const map = new Map();
  for (const item of [...liveItems, ...olderItems]) {
    if (item?.id && !map.has(item.id)) map.set(item.id, item);
  }
  return [...map.values()];
}

function isToday(value) {
  const d = value?.toDate ? value.toDate() : new Date(value);
  if (Number.isNaN(d.getTime())) return true;
  const now = new Date();
  return d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
}

function rowHtml(n) {
  const url = resolveNotificationUrl(n);
  return `<div class="notif-row-wrap ${n.read ? 'read' : ''}" data-notif-wrap="${escapeHtml(n.id)}">
    <button type="button" class="notification-item ${n.read ? 'read' : ''}" data-notification="${escapeHtml(n.id)}" data-url="${escapeHtml(url)}" data-type="${escapeHtml(n.type || '')}" data-target="${escapeHtml(n.targetId || '')}">
      <span class="notif-icon"><i data-lucide="${notifIcon(n.type)}"></i></span>
      <span class="notification-copy">
        <strong>${escapeHtml(n.title || 'Campus Connect One')}</strong>
        <span>${escapeHtml(n.body || n.text || n.message || '')}</span>
        <small>${timeAgo(n.createdAt)}</small>
      </span>
      ${n.read ? '' : '<span class="unread-dot"></span>'}
    </button>
    <button type="button" class="btn icon ghost sm notif-delete-btn" data-delete-notif="${escapeHtml(n.id)}" title="Delete notification" aria-label="Delete notification"><i data-lucide="x"></i></button>
  </div>`;
}

function renderList() {
  const box = $('#notificationList');
  if (!box) return;

  const all = getAllMergedItems();
  const filtered = activeTab === 'All' ? all : all.filter((n) => tabCategory(n.type) === activeTab);

  const moreWrap = document.getElementById('loadMoreNotifsWrap');
  if (moreWrap) moreWrap.hidden = !hasMoreOlder || all.length < 30;

  if (!filtered.length) {
    box.innerHTML = `<div class="card empty">
      <i data-lucide="bell"></i>
      <h3>${activeTab === 'All' ? 'All caught up' : `No ${activeTab.toLowerCase()} notifications`}</h3>
      <p class="muted">New activity from your communities and campus will appear here.</p>
    </div>`;
    window.lucide?.createIcons({ root: box });
    return;
  }

  const today = filtered.filter((n) => isToday(n.createdAt));
  const earlier = filtered.filter((n) => !isToday(n.createdAt));
  let html = '';
  if (today.length) {
    html += `<div class="notif-group-label">Today</div>${today.map(rowHtml).join('')}`;
  }
  if (earlier.length) {
    html += `<div class="notif-group-label" style="${today.length ? 'margin-top:14px' : ''}">Earlier</div>${earlier.map(rowHtml).join('')}`;
  }

  box.innerHTML = html;
  window.lucide?.createIcons({ root: box });
}

async function markAllRead() {
  if (!db || !currentUser?.uid) return;
  const unread = getAllMergedItems().filter((n) => !n.read);
  if (!unread.length) {
    toast('All notifications are already read', 'info');
    return;
  }
  try {
    for (let i = 0; i < unread.length; i += 400) {
      const batch = writeBatch(db);
      for (const n of unread.slice(i, i + 400)) {
        batch.update(doc(db, 'notifications', n.id), { read: true });
        n.read = true;
      }
      await batch.commit();
    }
    renderList();
    toast('Marked all as read');
  } catch (err) {
    toast(err?.message || 'Could not mark notifications read.', 'error');
  }
}

async function clearReadNotifications() {
  if (!db || !currentUser?.uid) return;
  const readItems = getAllMergedItems().filter((n) => n.read);
  if (!readItems.length) {
    toast('No read notifications to clear', 'info');
    return;
  }
  try {
    for (let i = 0; i < readItems.length; i += 400) {
      const batch = writeBatch(db);
      for (const n of readItems.slice(i, i + 400)) {
        batch.delete(doc(db, 'notifications', n.id));
      }
      await batch.commit();
    }
    const readIds = new Set(readItems.map((x) => x.id));
    liveItems = liveItems.filter((x) => !readIds.has(x.id));
    olderItems = olderItems.filter((x) => !readIds.has(x.id));
    renderList();
    toast('Cleared read notifications');
  } catch (err) {
    toast(err?.message || 'Could not clear notifications.', 'error');
  }
}

async function loadMoreOlder() {
  if (!db || !currentUser?.uid || !hasMoreOlder) return;
  const btn = document.getElementById('loadMoreNotifsBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Loading…'; }
  try {
    let cursor = lastOlderDoc;
    if (!cursor && liveItems.length) {
      const snap0 = await getDocs(query(collection(db, 'notifications'), where('uid', '==', currentUser.uid), orderBy('createdAt', 'desc'), limit(40)));
      cursor = snap0.docs[snap0.docs.length - 1] || null;
      hasMoreOlder = snap0.docs.length === 40;
    }
    if (!cursor || !hasMoreOlder) {
      hasMoreOlder = false;
      renderList();
      return;
    }
    const snap = await getDocs(
      query(collection(db, 'notifications'), where('uid', '==', currentUser.uid), orderBy('createdAt', 'desc'), startAfter(cursor), limit(30))
    );
    lastOlderDoc = snap.docs[snap.docs.length - 1] || lastOlderDoc;
    hasMoreOlder = snap.docs.length === 30;
    const more = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    olderItems = [...olderItems, ...more];
    renderList();
  } catch (err) {
    toast(err?.message || 'Could not load older notifications.', 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Load more'; }
  }
}

function bindEvents() {
  if (delegationBound) return;
  delegationBound = true;

  document.addEventListener('click', async (e) => {
    const page = document.body.dataset.page;
    if (page && page !== 'notifications') return;

    if (e.target.closest('#retryNotifsBtn')) {
      loadedUid = null;
      load();
      return;
    }

    const tab = e.target.closest('.notification-tabs .tab');
    if (tab) {
      $$('.notification-tabs .tab').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      activeTab = tab.dataset.ntab || tab.textContent.trim() || 'All';
      renderList();
      return;
    }

    if (e.target.closest('#markAllReadBtn')) {
      markAllRead();
      return;
    }

    if (e.target.closest('#clearReadBtn')) {
      clearReadNotifications();
      return;
    }

    if (e.target.closest('#loadMoreNotifsBtn')) {
      loadMoreOlder();
      return;
    }

    const delBtn = e.target.closest('[data-delete-notif]');
    if (delBtn) {
      const id = delBtn.dataset.deleteNotif;
      const wrap = delBtn.closest('[data-notif-wrap]');
      if (wrap) wrap.remove();
      try {
        await deleteDoc(doc(db, 'notifications', id));
        liveItems = liveItems.filter((x) => x.id !== id);
        olderItems = olderItems.filter((x) => x.id !== id);
        renderList();
      } catch (err) {
        toast(err?.message || 'Could not delete notification.', 'error');
        renderList();
      }
      return;
    }

    const n = e.target.closest('[data-notification]');
    if (!n) return;
    const id = n.dataset.notification;
    n.classList.add('read');
    n.querySelector('.unread-dot')?.remove();

    if (db && currentUser?.uid && id) {
      markNotificationRead(currentUser.uid, id).catch(() => {});
    }

    const dest = n.dataset.url;
    if (dest && dest !== 'notifications.html') {
      import('./spa-router.js').then(({ navigateTo }) => navigateTo(dest)).catch(() => { location.href = dest; });
    }
  });
}

export function unmount() {
  if (typeof liveUnsub === 'function') {
    liveUnsub();
    liveUnsub = null;
  }
  loadedUid = null;
  liveItems = [];
  olderItems = [];
  lastOlderDoc = null;
  hasMoreOlder = true;
}

export async function load() {
  if (document.body.dataset.page && document.body.dataset.page !== 'notifications') return;
  bindEvents();
  const box = $('#notificationList');
  if (!box) return;

  if (!db || !currentUser?.uid) {
    box.innerHTML = '<div class="card empty"><i data-lucide="bell"></i><h3>All caught up</h3><p class="muted">You have no notifications right now.</p></div>';
    window.lucide?.createIcons({ root: box });
    return;
  }

  if (loadedUid === currentUser.uid && liveUnsub) {
    renderList();
    return;
  }

  unmount();
  loadedUid = currentUser.uid;
  activeTab = 'All';

  liveUnsub = watchMyNotifications((items) => {
    liveItems = items;
    renderList();
  });
}

subscribeAuth((u) => {
  if (document.body.dataset.page && document.body.dataset.page !== 'notifications') return;
  if (!requireAuth()) return;
  load();
});

export function startLiveNotifications(render) {
  return watchMyNotifications((items) => render(items));
}
