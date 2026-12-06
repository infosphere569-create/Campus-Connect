// Real-time chat for a group: desc limit(60) + reverse, Load earlier pagination,
// manager pin/delete & broadcast, failed message retry (never fake success), and unmount().
import './theme.js';
import { db } from './firebase.js';
import { subscribeAuth, requireAuth, currentUser, currentProfile, hasRole } from './auth.js';
import {
  collection,
  addDoc,
  doc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  limit,
  startAfter,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-functions.js';
import { getQuery, escapeHtml, linkifyHtml, initials, timeAgo, toast } from './utils.js';

let groupId = null;
let canManage = false;
let isMember = false;
let unsub = null;
let loadedKey = null;
let liveMsgs = [];
let olderMsgs = [];
let oldestDoc = null;
let hasOlder = false;
let failedMsgs = [];

function bubble(m) {
  if (m._failed) {
    return `<div class="chat-row mine" data-failed-id="${escapeHtml(m.id)}">
      <div class="chat-bubble chat-bubble-failed">
        <div class="chat-text">${linkifyHtml(m.text || '')}</div>
        <div class="chat-time" style="color:var(--danger)">Failed to send ·
          <button type="button" class="muted-link" data-retry-msg="${escapeHtml(m.id)}" style="background:none;border:0;color:var(--primary);font-weight:600;cursor:pointer">Retry</button> ·
          <button type="button" class="muted-link" data-discard-msg="${escapeHtml(m.id)}" style="background:none;border:0;color:var(--danger);cursor:pointer">Discard</button>
        </div>
      </div>
    </div>`;
  }
  const mine = m.authorId === currentUser?.uid;
  const pinned = m.pinned ? '<div class="chat-pinned-tag"><i data-lucide="pin"></i>Pinned</div>' : '';
  const broadcastTag = m.broadcast ? '<div class="chat-broadcast-tag"><i data-lucide="megaphone"></i>Announcement</div>' : '';
  return `<div class="chat-row ${mine ? 'mine' : ''}" data-msg-id="${escapeHtml(m.id)}" data-raw="${escapeHtml(m.text || '')}">
    ${mine ? '' : `<div class="avatar sm">${initials(m.authorName)}</div>`}
    <div class="chat-bubble ${m.broadcast ? 'chat-bubble-broadcast' : ''}">
      ${broadcastTag}${pinned}
      ${mine ? '' : `<div class="chat-author">${escapeHtml(m.authorName || 'Student')}</div>`}
      <div class="chat-text">${linkifyHtml(m.text || '')}</div>
      <div class="chat-time">${timeAgo(m.createdAt)}${m.edited ? ' · edited' : ''}</div>
      <div class="chat-bubble-actions">
        ${canManage && !mine ? `<button type="button" class="chat-pin-btn" data-toggle-pin="${escapeHtml(m.id)}" title="${m.pinned ? 'Unpin' : 'Pin'}"><i data-lucide="pin"></i></button><button type="button" class="chat-pin-btn" data-delete-msg="${escapeHtml(m.id)}" title="Delete"><i data-lucide="trash-2"></i></button>` : ''}
        ${mine ? `<button type="button" class="chat-pin-btn" data-edit-msg="${escapeHtml(m.id)}" title="Edit"><i data-lucide="pencil"></i></button><button type="button" class="chat-pin-btn" data-delete-msg="${escapeHtml(m.id)}" title="Delete"><i data-lucide="trash-2"></i></button>${canManage ? `<button type="button" class="chat-pin-btn" data-toggle-pin="${escapeHtml(m.id)}" title="${m.pinned ? 'Unpin' : 'Pin'}"><i data-lucide="pin"></i></button>` : ''}` : ''}
      </div>
    </div>
  </div>`;
}

function renderAllMessages() {
  const win = document.getElementById('chatWindow');
  if (!win) return;
  const combined = [...olderMsgs, ...liveMsgs, ...failedMsgs];
  const wasAtBottom = win.scrollTop + win.clientHeight >= win.scrollHeight - 40;

  if (!combined.length) {
    win.innerHTML = '<div class="empty"><i data-lucide="message-circle"></i><h3>No messages yet</h3><p class="muted">Say hello to the group.</p></div>';
  } else {
    win.innerHTML = combined.map(bubble).join('');
  }
  window.lucide?.createIcons({ root: win });

  const earlierWrap = document.getElementById('loadEarlierWrap');
  if (earlierWrap) earlierWrap.hidden = !hasOlder;

  const pinned = [...liveMsgs, ...olderMsgs].find((m) => m.pinned);
  const pinBar = document.getElementById('pinnedMessageBar');
  if (pinBar) {
    if (pinned) {
      pinBar.hidden = false;
      pinBar.className = 'chat-pinned-bar';
      pinBar.innerHTML = `<i data-lucide="pin"></i><span>${escapeHtml((pinned.text || '').slice(0, 90))}</span>`;
      window.lucide?.createIcons({ root: pinBar });
    } else {
      pinBar.hidden = true;
    }
  }
  if (wasAtBottom) win.scrollTop = win.scrollHeight;
}

export function unmount() {
  if (unsub) {
    try { unsub(); } catch {}
    unsub = null;
  }
  loadedKey = null;
  liveMsgs = [];
  olderMsgs = [];
  failedMsgs = [];
  oldestDoc = null;
  hasOlder = false;
}

export async function start({ force = false } = {}) {
  if (document.body.dataset.page && document.body.dataset.page !== 'group') return;
  if (!document.getElementById('chatWindow')) return;

  groupId = getQuery('id');
  const uid = currentUser?.uid || '';
  if (!groupId || !db || !uid) {
    unmount();
    renderAllMessages();
    return;
  }

  const key = `${uid}:${groupId}`;
  if (!force && loadedKey === key && unsub) return;
  unmount();
  loadedKey = key;

  try {
    const [gSnap, mSnap] = await Promise.all([
      getDoc(doc(db, 'groups', groupId)),
      getDoc(doc(db, 'groupMembers', `${groupId}_${uid}`))
    ]);
    const gData = gSnap.exists() ? gSnap.data() : {};
    const mRole = mSnap.exists() ? (mSnap.data()?.role || 'member') : '';
    const isStaff = hasRole('platformAdmin', 'moderator');
    isMember = Boolean(mSnap.exists() || gData.createdBy === uid || isStaff);
    canManage = Boolean(isStaff || gData.createdBy === uid || ['admin', 'moderator'].includes(mRole));
    const bcOption = document.getElementById('broadcastOption');
    if (bcOption) bcOption.hidden = !canManage;
  } catch {
    isMember = false;
    canManage = false;
  }

  if (!isMember) {
    const win = document.getElementById('chatWindow');
    if (win) {
      win.innerHTML = '<div class="empty"><i data-lucide="lock"></i><h3>Members only</h3><p class="muted">Join this community to view and send chat messages.</p></div>';
      window.lucide?.createIcons({ root: win });
    }
    return;
  }

  const q = query(collection(db, 'groups', groupId, 'messages'), orderBy('createdAt', 'desc'), limit(60));
  unsub = onSnapshot(
    q,
    (snap) => {
      if (!olderMsgs.length) {
        oldestDoc = snap.docs[snap.docs.length - 1] || null;
        hasOlder = snap.docs.length === 60;
      }
      const existingOlderIds = new Set(olderMsgs.map((m) => m.id));
      liveMsgs = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((m) => !existingOlderIds.has(m.id))
        .reverse();
      renderAllMessages();
    },
    () => {
      const win = document.getElementById('chatWindow');
      if (win) {
        win.innerHTML = '<div class="empty"><i data-lucide="alert-triangle"></i><h3>Chat unavailable</h3><p class="muted">Could not connect to group chat. Check membership or network.</p></div>';
        window.lucide?.createIcons({ root: win });
      }
    }
  );
}

async function sendMessageText(text, wantsBroadcast = false) {
  if (wantsBroadcast) {
    await httpsCallable(getFunctions(), 'broadcastGroupMessage')({ groupId, text });
    const broadcastCheck = document.getElementById('broadcastCheck');
    if (broadcastCheck) broadcastCheck.checked = false;
    toast('Announcement sent to all members');
  } else {
    await addDoc(collection(db, 'groups', groupId, 'messages'), {
      text,
      authorId: currentUser.uid,
      authorName: currentProfile?.displayName || 'Student',
      pinned: false,
      broadcast: false,
      createdAt: serverTimestamp()
    });
  }
}

document.addEventListener('submit', async (e) => {
  if (e.target?.id !== 'chatForm') return;
  e.preventDefault();
  if (!groupId || !db || !currentUser || !isMember) {
    toast('Join this group to send messages.', 'error');
    return;
  }
  const input = document.getElementById('chatInput');
  const text = input?.value?.trim() || '';
  if (!text) return;
  const broadcastCheck = document.getElementById('broadcastCheck');
  const wantsBroadcast = canManage && Boolean(broadcastCheck?.checked);
  input.value = '';
  const btn = e.currentTarget.querySelector('button[type="submit"]');
  if (btn) btn.disabled = true;
  try {
    await sendMessageText(text, wantsBroadcast);
  } catch (err) {
    failedMsgs.push({
      id: `fail_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      text,
      wantsBroadcast,
      _failed: true
    });
    renderAllMessages();
    toast(err?.message || 'Message failed to send.', 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
});

document.addEventListener('click', async (e) => {
  if (document.body.dataset.page && document.body.dataset.page !== 'group') return;

  if (e.target.closest('#loadEarlierBtn')) {
    const btn = e.target.closest('#loadEarlierBtn');
    if (!oldestDoc || !groupId) return;
    btn.disabled = true;
    btn.textContent = 'Loading…';
    try {
      const snap = await getDocs(
        query(collection(db, 'groups', groupId, 'messages'), orderBy('createdAt', 'desc'), startAfter(oldestDoc), limit(60))
      );
      if (snap.docs.length) {
        oldestDoc = snap.docs[snap.docs.length - 1];
        hasOlder = snap.docs.length === 60;
        const batch = snap.docs.map((d) => ({ id: d.id, ...d.data() })).reverse();
        olderMsgs = [...batch, ...olderMsgs];
      } else {
        hasOlder = false;
      }
      renderAllMessages();
    } catch (err) {
      toast(err?.message || 'Could not load earlier messages.', 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<i data-lucide="history"></i>Load earlier';
      window.lucide?.createIcons({ root: btn });
    }
    return;
  }

  const retryBtn = e.target.closest('[data-retry-msg]');
  if (retryBtn) {
    const fid = retryBtn.dataset.retryMsg;
    const item = failedMsgs.find((m) => m.id === fid);
    if (!item) return;
    failedMsgs = failedMsgs.filter((m) => m.id !== fid);
    renderAllMessages();
    try {
      await sendMessageText(item.text, item.wantsBroadcast);
    } catch (err) {
      failedMsgs.push(item);
      renderAllMessages();
      toast(err?.message || 'Retry failed.', 'error');
    }
    return;
  }

  const discardBtn = e.target.closest('[data-discard-msg]');
  if (discardBtn) {
    failedMsgs = failedMsgs.filter((m) => m.id !== discardBtn.dataset.discardMsg);
    renderAllMessages();
    return;
  }

  const pinBtn = e.target.closest('[data-toggle-pin]');
  if (pinBtn && groupId) {
    const id = pinBtn.dataset.togglePin;
    const row = pinBtn.closest('[data-msg-id]');
    const currentlyPinned = row?.querySelector('.chat-pinned-tag');
    try {
      await updateDoc(doc(db, 'groups', groupId, 'messages', id), { pinned: !currentlyPinned });
    } catch (err) {
      toast(err.message || 'Could not update pin.', 'error');
    }
    return;
  }

  const editBtn = e.target.closest('[data-edit-msg]');
  if (editBtn && groupId) {
    const row = editBtn.closest('[data-msg-id]');
    const id = row.dataset.msgId;
    const raw = row.dataset.raw || '';
    const textEl = row.querySelector('.chat-text');
    textEl.innerHTML = `<form data-inline-edit style="display:flex;gap:6px;align-items:center"><input value="${escapeHtml(raw)}" maxlength="2000" style="flex:1;background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:6px 10px;color:var(--text)"><button type="submit" class="btn sm primary" style="padding:6px 10px">Save</button><button type="button" data-cancel-msg-edit class="btn sm" style="padding:6px 10px">Cancel</button></form>`;
    textEl.querySelector('[data-cancel-msg-edit]').addEventListener('click', () => { textEl.innerHTML = linkifyHtml(raw); });
    textEl.querySelector('[data-inline-edit]').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const newText = ev.currentTarget.querySelector('input').value.trim();
      if (!newText) return;
      try {
        await updateDoc(doc(db, 'groups', groupId, 'messages', id), { text: newText, edited: true });
        row.dataset.raw = newText;
      } catch (err) {
        toast(err.message || 'Could not edit message.', 'error');
        textEl.innerHTML = linkifyHtml(raw);
      }
    });
    return;
  }

  const delBtn = e.target.closest('[data-delete-msg]');
  if (delBtn && groupId) {
    if (!confirm('Delete this message?')) return;
    const id = delBtn.closest('[data-msg-id]').dataset.msgId;
    try {
      await deleteDoc(doc(db, 'groups', groupId, 'messages', id));
    } catch (err) {
      toast(err.message || 'Could not delete message.', 'error');
    }
  }
});

subscribeAuth((u) => {
  if (document.body.dataset.page && document.body.dataset.page !== 'group') return;
  if (!requireAuth()) return;
  const target = `${u?.uid}:${getQuery('id')}`;
  if (u?.uid && loadedKey !== target) start();
});
