import { isGroupMember, getGroupMemberDoc, getGroupRequestDoc } from './data-layer.js';
import './theme.js';
import { db } from './firebase.js';
import { subscribeAuth, requireAuth, currentProfile, currentUser, hasRole, isEmailVerified } from './auth.js';
import { doc, getDoc, setDoc, updateDoc, collection, getDocs, query, where, orderBy, limit, serverTimestamp, Timestamp } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';
import { $, getQuery, escapeHtml, initials, timeAgo, toast, showModal } from './utils.js';
import {
  uploadImage,
  createPost,
  requestMembership,
  joinPublicGroup,
  leaveGroup,
  reviewGroupRequest,
  removeGroupMember,
  updateGroupMemberRole,
  revokeGroupInvite
} from './services.js';
import { renderPostCard, hydrateUserReactions, handlePostCardClick, observeLazyImages } from './post-card.js';

let group = null;
let myMemberDoc = null;
let myRequestDoc = null;
let groupPosts = [];
let loadedKey = null;
const pendingUndoTimers = new Map();

function isStaffUser() {
  return hasRole('platformAdmin', 'moderator');
}

function canManageGroup() {
  if (!group || !currentUser) return false;
  if (isStaffUser() || group.createdBy === currentUser.uid) return true;
  return Boolean(myMemberDoc && ['admin', 'moderator'].includes(myMemberDoc.role));
}

function isCreator() {
  return Boolean(group && currentUser && group.createdBy === currentUser.uid);
}

function renderGroupNotFound(title = 'Group not found', message = 'This community does not exist or could not be loaded.') {
  const grid = document.querySelector('[data-app-main] .content-grid') || document.querySelector('[data-app-main]');
  if (!grid) return;
  grid.innerHTML = `<section style="grid-column:1 / -1"><div class="card empty"><i data-lucide="users-round"></i><h2>${escapeHtml(title)}</h2><p class="muted">${escapeHtml(message)}</p><a class="btn primary" href="grouplist.html">Browse communities</a></div></section>`;
  window.lucide?.createIcons({ root: grid });
}

export async function load({ force = false } = {}) {
  if (document.body.dataset.page && document.body.dataset.page !== 'group') return;
  if (!document.querySelector('[data-group-name]')) return;

  const inviteCode = getQuery('invite');
  const id = getQuery('id');
  const requestedTab = getQuery('tab');

  if (!inviteCode && !id) {
    location.replace('grouplist.html');
    return;
  }

  if (!db || !currentUser) {
    renderGroupNotFound('Service unavailable', 'Please sign in and try again.');
    return;
  }

  const key = `${currentUser.uid}:${inviteCode || id}`;
  if (!force && loadedKey === key && group) {
    if (requestedTab) activateGroupTab(requestedTab);
    return;
  }

  let resolvedId = id || '';

  // Handle invite link FIRST before falling back to id
  if (inviteCode) {
    try {
      const res = await joinPublicGroup(id || '', inviteCode);
      if (res?.groupId) {
        resolvedId = res.groupId;
        toast(res.alreadyMember ? 'Opened group via invite link' : 'Joined the group via invite link');
        history.replaceState(null, '', `group.html?id=${encodeURIComponent(resolvedId)}`);
      }
    } catch (err) {
      toast(err?.message || 'This invite link is expired, revoked, or full.', 'error');
      if (!resolvedId) {
        renderGroupNotFound('Invalid invite link', err?.message || 'This invite link has expired or been revoked.');
        return;
      }
    }
  }

  if (!resolvedId) {
    renderGroupNotFound('Group not found', 'No valid group ID was provided.');
    return;
  }

  try {
    const [gSnap, memberDoc, reqDoc] = await Promise.all([
      getDoc(doc(db, 'groups', resolvedId)),
      getGroupMemberDoc(resolvedId),
      getGroupRequestDoc(resolvedId)
    ]);

    if (!gSnap.exists()) {
      renderGroupNotFound('Group not found', 'This community may have been removed.');
      return;
    }

    group = { id: gSnap.id, ...gSnap.data() };
    myMemberDoc = memberDoc;
    myRequestDoc = reqDoc;
    loadedKey = `${currentUser.uid}:${resolvedId}`;

    await renderGroup(requestedTab);
  } catch (e) {
    renderGroupNotFound('Could not load group', e?.message || 'Please check your connection and try again.');
  }
}

export function unmount() {
  loadedKey = null;
  for (const timer of pendingUndoTimers.values()) {
    // Let pending actions flush immediately on unmount if needed
    clearTimeout(timer.timeout);
    timer.commit?.();
  }
  pendingUndoTimers.clear();
}

function updateHeroActions() {
  const joinBtn = document.querySelector('[data-group-join]');
  const leaveBtn = document.querySelector('[data-group-leave]');
  const editBtn = document.querySelector('[data-group-edit]');
  const inviteBtn = document.querySelector('[data-group-invite]');
  const coverLabel = document.getElementById('coverUploadLabel');

  const member = Boolean(myMemberDoc || isCreator());
  const manage = canManageGroup();

  if (coverLabel) coverLabel.hidden = !manage;
  if (inviteBtn) inviteBtn.hidden = !manage;
  if (editBtn) editBtn.hidden = !manage;
  if (leaveBtn) leaveBtn.hidden = !(member && !isCreator());

  if (joinBtn) {
    if (isCreator()) {
      joinBtn.innerHTML = '<i data-lucide="crown"></i>Leader';
      joinBtn.disabled = true;
      joinBtn.classList.remove('primary');
    } else if (myMemberDoc) {
      joinBtn.innerHTML = '<i data-lucide="check"></i>Joined';
      joinBtn.disabled = true;
      joinBtn.classList.remove('primary');
    } else if (myRequestDoc?.status === 'pending') {
      joinBtn.innerHTML = '<i data-lucide="clock"></i>Request sent';
      joinBtn.disabled = true;
      joinBtn.classList.remove('primary');
    } else if (group.status === 'pending') {
      joinBtn.innerHTML = '<i data-lucide="clock"></i>Awaiting approval';
      joinBtn.disabled = true;
      joinBtn.classList.remove('primary');
    } else {
      joinBtn.innerHTML = `<i data-lucide="user-plus"></i>${group.privacy === 'approval' ? 'Request to join' : 'Join group'}`;
      joinBtn.disabled = false;
      joinBtn.classList.add('primary');
    }
  }
  window.lucide?.createIcons();
}

function applyAccessLock(requestedTab) {
  const isMemberOrStaff = Boolean(myMemberDoc || isCreator() || isStaffUser());
  const restrictedTabs = ['chat', 'discussion', 'members'];
  for (const tabBtn of document.querySelectorAll('[data-group-tabs] .tab')) {
    const key = tabBtn.dataset.gtab;
    tabBtn.hidden = !isMemberOrStaff && restrictedTabs.includes(key);
  }
  const lockNotice = document.getElementById('groupMemberLockNotice');
  if (lockNotice) lockNotice.hidden = isMemberOrStaff;

  if (!isMemberOrStaff) {
    activateGroupTab('about');
  } else if (requestedTab && ['chat', 'discussion', 'members', 'about'].includes(requestedTab)) {
    activateGroupTab(requestedTab);
  } else {
    activateGroupTab('chat');
  }
}

async function renderGroup(requestedTab = '') {
  if (!group) return;
  const setText = (sel, val) => { const el = document.querySelector(sel); if (el) el.textContent = val; };
  setText('[data-group-name]', group.name || 'Community');
  setText('[data-group-category]', group.category || 'Community');
  setText('[data-group-description]', group.description || '');
  setText('[data-member-count]', `${Number(group.memberCount || 0)} members`);
  setText('[data-group-avatar]', initials(group.name || 'C'));
  setText('[data-group-rules]', group.rules || 'Be respectful and on-topic.');
  setText('[data-group-rules-aside]', group.rules || 'Be respectful and on-topic.');
  setText('[data-group-leader-name]', group.leaderName ? `Led by ${group.leaderName}` : '');

  const statusPill = document.getElementById('groupStatusBadge');
  if (statusPill) {
    if (group.status === 'pending') {
      statusPill.hidden = false;
      statusPill.className = 'badge warning';
      statusPill.textContent = 'Awaiting approval';
    } else if (group.status === 'banned' || group.status === 'rejected') {
      statusPill.hidden = false;
      statusPill.className = 'badge danger';
      statusPill.textContent = group.status;
    } else {
      statusPill.hidden = true;
    }
  }

  const cover = document.querySelector('[data-group-cover]');
  if (cover && group.coverURL) {
    cover.style.backgroundImage = `url("${group.coverURL}")`;
    cover.style.backgroundSize = 'cover';
    cover.style.backgroundPosition = 'center';
  }

  updateHeroActions();
  applyAccessLock(requestedTab);

  const manage = canManageGroup();
  const requestsBox = document.getElementById('leaderRequestsBox');
  if (requestsBox) {
    requestsBox.hidden = !manage;
    if (manage) loadLeaderRequests();
  }

  if (myMemberDoc || isCreator() || isStaffUser()) {
    await Promise.all([loadGroupPosts(), loadMembers()]);
  } else {
    const membersAside = document.querySelector('[data-members]');
    if (membersAside) membersAside.innerHTML = `<div class="small muted">${Number(group.memberCount || 0)} campus members</div>`;
  }
}

async function loadLeaderRequests() {
  const box = document.querySelector('[data-group-pending-requests]');
  if (!box || !canManageGroup()) return;
  try {
    const snap = await getDocs(
      query(collection(db, 'groupRequests'), where('groupId', '==', group.id), where('status', '==', 'pending'), limit(40))
    );
    if (!snap.docs.length) {
      box.innerHTML = '<div class="empty"><h3>No pending requests</h3><p class="small muted">New student join requests will appear here.</p></div>';
      return;
    }
    box.innerHTML = snap.docs.map((d) => {
      const r = d.data() || {};
      const meta = [r.branch, r.year, r.createdAt ? timeAgo(r.createdAt) : ''].filter(Boolean).join(' · ') || 'Requested recently';
      return `<div class="moderation-item" data-req-row="${escapeHtml(d.id)}">
        <div class="row" style="gap:10px;min-width:0">
          <div class="avatar sm">${r.photoURL ? `<img src="${escapeHtml(r.photoURL)}" alt="">` : initials(r.displayName || 'Student')}</div>
          <div style="min-width:0">
            <strong class="truncate" style="display:block">${escapeHtml(r.displayName || 'Student')}</strong>
            <div class="small muted">${escapeHtml(meta)}</div>
          </div>
        </div>
        <div class="toolbar">
          <button type="button" class="btn sm primary" data-approve-req="${escapeHtml(d.id)}">Approve</button>
          <button type="button" class="btn sm" data-reject-req="${escapeHtml(d.id)}">Decline</button>
        </div>
      </div>`;
    }).join('');
    window.lucide?.createIcons({ root: box });
  } catch (e) {
    box.innerHTML = `<div class="empty"><i data-lucide="alert-triangle"></i><h3>Could not load requests</h3><p class="muted">${escapeHtml(e.message || '')}</p></div>`;
    window.lucide?.createIcons({ root: box });
  }
}

async function loadGroupPosts() {
  const box = document.querySelector('[data-group-posts]');
  if (!box) return;
  if (!db || !group) {
    box.innerHTML = '<div class="card empty"><i data-lucide="wifi-off"></i><h3>Service unavailable</h3></div>';
    window.lucide?.createIcons({ root: box });
    return;
  }
  try {
    const snap = await getDocs(
      query(collection(db, 'posts'), where('groupId', '==', group.id), orderBy('createdAt', 'desc'), limit(30))
    );
    groupPosts = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    await hydrateUserReactions(groupPosts, currentUser?.uid);
  } catch {
    groupPosts = [];
  }
  if (!groupPosts.length) {
    box.innerHTML = '<div class="card empty"><i data-lucide="message-circle"></i><h3>No posts yet</h3><p class="muted">Share the first update, question or resource with this group.</p></div>';
    window.lucide?.createIcons({ root: box });
    return;
  }
  box.innerHTML = groupPosts.map((p) => renderPostCard(p, { profile: currentProfile, showCampusBadge: false })).join('');
  window.lucide?.createIcons({ root: box });
  observeLazyImages(box);
}

async function loadMembers() {
  const mainBox = document.querySelector('[data-members-main]');
  const asideBox = document.querySelector('[data-members]');
  if (!db || !group) return;
  try {
    const snap = await getDocs(query(collection(db, 'groupMembers'), where('groupId', '==', group.id), limit(80)));
    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const manage = canManageGroup();

    const makeRow = (m, showMenu) => {
      const isLeader = m.uid === group.createdBy;
      const role = isLeader ? 'Leader' : (m.role === 'admin' ? 'Admin' : m.role === 'moderator' ? 'Moderator' : 'Member');
      const roleClass = isLeader || m.role === 'admin' ? 'primary' : m.role === 'moderator' ? 'success' : '';
      const actions = (showMenu && manage && !isLeader && m.uid !== currentUser?.uid)
        ? `<div class="toolbar" style="margin-left:auto">
            <button type="button" class="btn sm ghost" data-member-role-toggle="${escapeHtml(m.uid)}" data-next-role="${m.role === 'moderator' ? 'member' : 'moderator'}">
              ${m.role === 'moderator' ? 'Demote' : 'Make mod'}
            </button>
            <button type="button" class="btn sm ghost danger" data-member-remove="${escapeHtml(m.uid)}" data-member-name="${escapeHtml(m.displayName || 'member')}">Remove</button>
          </div>`
        : '';
      const href = m.uid ? `profile.html?uid=${encodeURIComponent(m.uid)}` : '#';
      return `<div class="list-row row" data-member-uid="${escapeHtml(m.uid || '')}">
        <a href="${href}" class="avatar sm">${initials(m.displayName || 'Student')}</a>
        <div style="min-width:0">
          <a href="${href}" class="post-author-link"><strong>${escapeHtml(m.displayName || 'Student')}</strong></a>
          <div class="small muted"><span class="badge ${roleClass}">${escapeHtml(role)}</span>${m.branch ? ` · ${escapeHtml(m.branch)}` : ''}</div>
        </div>
        ${actions}
      </div>`;
    };

    if (mainBox) {
      mainBox.innerHTML = rows.length ? rows.map((m) => makeRow(m, true)).join('') : '<div class="empty"><h3>No members listed yet</h3></div>';
    }
    if (asideBox) {
      asideBox.innerHTML = rows.slice(0, 12).map((m) => makeRow(m, false)).join('') || '<div class="small muted">No members yet</div>';
    }
  } catch {
    if (mainBox) mainBox.innerHTML = '<div class="empty"><h3>Members unavailable</h3></div>';
  }
}

function activateGroupTab(name) {
  for (const btn of document.querySelectorAll('[data-group-tabs] .tab')) {
    btn.classList.toggle('active', btn.dataset.gtab === name);
  }
  for (const panel of document.querySelectorAll('[data-gtab-panel]')) {
    panel.hidden = panel.dataset.gtabPanel !== name;
  }
}

function generateInviteCode() {
  if (crypto?.randomUUID) return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
}

async function openInviteModal() {
  if (!db || !group || !currentUser || !canManageGroup()) return;
  let existingInvites = [];
  try {
    const snap = await getDocs(query(collection(db, 'groupInvites'), where('groupId', '==', group.id), limit(20)));
    existingInvites = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((x) => !x.revoked);
  } catch {}

  const modal = showModal(`Invite to ${group.name}`, `<form class="form" id="inviteForm">
    <div class="field">
      <label for="inviteMaxUses">Maximum uses (optional, 0 = unlimited for 7 days)</label>
      <input id="inviteMaxUses" type="number" min="0" max="500" value="25">
    </div>
    <button type="submit" class="btn primary sm"><i data-lucide="link"></i>Create 7-day invite link</button>
  </form>
  <div class="section-title" style="margin-top:18px"><h3>Active invite links</h3></div>
  <div id="activeInvitesList" class="stack">${existingInvites.length ? existingInvites.map((inv) => {
    const link = `${location.origin}${location.pathname.replace(/[^/]*$/, '')}group.html?invite=${encodeURIComponent(inv.id)}`;
    return `<div class="moderation-item" data-invite-row="${escapeHtml(inv.id)}">
      <div style="min-width:0">
        <code class="small">${escapeHtml(inv.id)}</code>
        <div class="small muted">${inv.uses || 0}${inv.maxUses ? ` / ${inv.maxUses}` : ''} uses</div>
      </div>
      <div class="toolbar">
        <button type="button" class="btn sm" data-copy="${escapeHtml(link)}">Copy</button>
        <button type="button" class="btn sm ghost danger" data-revoke-invite="${escapeHtml(inv.id)}">Revoke</button>
      </div>
    </div>`;
  }).join('') : '<div class="small muted">No active invite links.</div>'}</div>`);

  modal.querySelector('#inviteForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const maxUses = Math.max(0, Number(modal.querySelector('#inviteMaxUses')?.value || 0));
    const code = generateInviteCode();
    const expiresAt = Timestamp.fromDate(new Date(Date.now() + 7 * 86400 * 1000));
    try {
      await setDoc(doc(db, 'groupInvites', code), {
        groupId: group.id,
        createdBy: currentUser.uid,
        maxUses,
        uses: 0,
        revoked: false,
        expiresAt,
        createdAt: serverTimestamp()
      });
      const url = `${location.origin}${location.pathname.replace(/[^/]*$/, '')}group.html?invite=${code}`;
      await navigator.clipboard?.writeText(url).catch(() => {});
      toast('7-day invite link created and copied');
      modal.remove();
      openInviteModal();
    } catch (err) {
      toast(err?.message || 'Could not create invite link.', 'error');
    }
  });

  modal.addEventListener('click', async (e) => {
    const revBtn = e.target.closest('[data-revoke-invite]');
    if (!revBtn) return;
    revBtn.disabled = true;
    try {
      await revokeGroupInvite(revBtn.dataset.revokeInvite);
      revBtn.closest('[data-invite-row]')?.remove();
      toast('Invite link revoked');
    } catch (err) {
      toast(err?.message || 'Could not revoke invite.', 'error');
      revBtn.disabled = false;
    }
  });
}

function openEditGroupModal() {
  if (!group || !canManageGroup()) return;
  const modal = showModal('Edit community info', `<form class="form" id="editGroupForm">
    <div class="field"><label>Name</label><input name="name" required maxlength="80" value="${escapeHtml(group.name || '')}"></div>
    <div class="field"><label>Description</label><textarea name="description" required maxlength="500">${escapeHtml(group.description || '')}</textarea></div>
    <div class="grid grid-2">
      <div class="field"><label>Category</label><select name="category">${['Coding', 'Placement', 'Study', 'Music', 'Sports', 'Gaming', 'Photography', 'Entrepreneurship', 'Clubs', 'Department'].map((c) => `<option ${group.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
      <div class="field"><label>Privacy</label><select name="privacy"><option value="public" ${group.privacy === 'public' ? 'selected' : ''}>Public</option><option value="approval" ${group.privacy === 'approval' ? 'selected' : ''}>Request to join</option></select></div>
    </div>
    <div class="field"><label>Rules</label><textarea name="rules" maxlength="800">${escapeHtml(group.rules || '')}</textarea></div>
    <div style="text-align:right"><button type="submit" class="btn primary">Save changes</button></div>
  </form>`);

  modal.querySelector('#editGroupForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.currentTarget);
    const values = {
      name: String(fd.get('name') || '').trim(),
      searchName: String(fd.get('name') || '').trim().toLowerCase(),
      description: String(fd.get('description') || '').trim(),
      category: String(fd.get('category') || 'Clubs'),
      privacy: String(fd.get('privacy') || 'public'),
      rules: String(fd.get('rules') || '').trim(),
      updatedAt: serverTimestamp()
    };
    const btn = ev.currentTarget.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      await updateDoc(doc(db, 'groups', group.id), values);
      Object.assign(group, values);
      modal.remove();
      toast('Community details updated');
      renderGroup();
    } catch (err) {
      toast(err?.message || 'Could not update group.', 'error');
      btn.disabled = false;
    }
  });
}

function handleRequestDecision(reqId, decision) {
  const row = document.querySelector(`[data-req-row="${reqId}"]`);
  const parent = row?.parentElement;
  if (!row || !parent) return;

  const placeholder = document.createComment(`undo-${reqId}`);
  parent.insertBefore(placeholder, row);
  row.remove();

  const commit = async () => {
    pendingUndoTimers.delete(reqId);
    try {
      await reviewGroupRequest(reqId, decision);
      if (decision === 'approved') {
        await loadMembers();
        const s = await getDoc(doc(db, 'groups', group.id));
        if (s.exists()) {
          group = { id: s.id, ...s.data() };
          const mc = document.querySelector('[data-member-count]');
          if (mc) mc.textContent = `${group.memberCount || 0} members`;
        }
      }
      if (!parent.querySelector('[data-req-row]')) {
        parent.innerHTML = '<div class="empty"><h3>No pending requests</h3><p class="small muted">New student join requests will appear here.</p></div>';
      }
    } catch (err) {
      if (placeholder.parentNode) placeholder.parentNode.insertBefore(row, placeholder);
      placeholder.remove();
      toast(err?.message || 'Could not update request.', 'error');
    } finally {
      placeholder.remove();
    }
  };

  const timeout = setTimeout(commit, 3200);
  pendingUndoTimers.set(reqId, { timeout, commit });

  toast(decision === 'approved' ? 'Request approved' : 'Request declined', 'info', {
    duration: 3200,
    actionLabel: 'Undo',
    onAction: () => {
      const pending = pendingUndoTimers.get(reqId);
      if (!pending) return;
      clearTimeout(pending.timeout);
      pendingUndoTimers.delete(reqId);
      if (placeholder.parentNode) {
        placeholder.parentNode.insertBefore(row, placeholder);
        placeholder.remove();
      }
      toast('Action undone', 'info');
    }
  });
}

document.addEventListener('click', async (e) => {
  if (document.body.dataset.page && document.body.dataset.page !== 'group') return;

  const tabBtn = e.target.closest('[data-group-tabs] .tab');
  if (tabBtn && !tabBtn.hidden) {
    activateGroupTab(tabBtn.dataset.gtab);
    return;
  }

  if (e.target.closest('[data-group-posts]')) {
    const handled = await handlePostCardClick(e, {
      getPosts: () => groupPosts,
      getUser: () => currentUser,
      getProfile: () => currentProfile,
      onDelete: (deletedId) => {
        groupPosts = groupPosts.filter((p) => p.id !== deletedId);
        loadGroupPosts();
      }
    });
    if (handled) return;
  }

  if (e.target.closest('[data-group-join]')) {
    if (!db || !group || !currentUser) return toast('Service unavailable. Sign in to join.', 'error');
    const btn = e.target.closest('[data-group-join]');
    btn.disabled = true;
    try {
      if (group.privacy === 'approval') {
        await requestMembership(group.id, currentUser.uid, {
          groupName: group.name || '',
          displayName: currentProfile?.displayName || '',
          photoURL: currentProfile?.photoURL || '',
          branch: currentProfile?.branch || '',
          year: currentProfile?.year || ''
        });
        myRequestDoc = { status: 'pending' };
        toast('Membership request sent to group leader');
        updateHeroActions();
      } else {
        await joinPublicGroup(group.id);
        myMemberDoc = { uid: currentUser.uid, role: 'member' };
        group.memberCount = Number(group.memberCount || 0) + 1;
        const mcEl = document.querySelector('[data-member-count]');
        if (mcEl) mcEl.textContent = `${group.memberCount} members`;
        toast('Joined the group');
        await renderGroup('chat');
      }
    } catch (err) {
      toast(err.message || 'Could not join group.', 'error');
      btn.disabled = false;
    }
    return;
  }

  if (e.target.closest('[data-group-leave]')) {
    if (!group || !confirm(`Leave ${group.name}?`)) return;
    try {
      await leaveGroup(group.id);
      myMemberDoc = null;
      group.memberCount = Math.max(0, Number(group.memberCount || 0) - 1);
      toast('You left the group');
      await renderGroup('about');
    } catch (err) {
      toast(err?.message || 'Could not leave group.', 'error');
    }
    return;
  }

  if (e.target.closest('[data-group-invite]')) return openInviteModal();
  if (e.target.closest('[data-group-edit]')) return openEditGroupModal();

  if (e.target.closest('[data-group-post]')) {
    if (!db || !group || !currentUser) return toast('Service unavailable.', 'error');
    if (!isEmailVerified()) return toast('Verify your email before posting.', 'warning');
    const modal = showModal('Post in ' + group.name, `<form class="form" id="groupPostForm">
      <div class="field"><textarea id="groupPostText" rows="5" maxlength="2000" required placeholder="Share something with this group..."></textarea></div>
      <div id="groupPostError" class="small" style="color:var(--danger)"></div>
      <div style="text-align:right"><button class="btn primary" type="submit">Post</button></div>
    </form>`);
    modal.querySelector('#groupPostForm').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const text = modal.querySelector('#groupPostText').value.trim();
      if (!text) return;
      const btn = ev.currentTarget.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        await createPost({
          text,
          authorId: currentUser.uid,
          authorName: currentProfile?.displayName || 'Student',
          photoURL: currentProfile?.photoURL || '',
          branch: currentProfile?.branch || '',
          college: currentProfile?.college || '',
          groupId: group.id,
          visibility: 'group',
          category: 'group'
        });
        modal.remove();
        toast('Posted to the group');
        await loadGroupPosts();
      } catch (err) {
        modal.querySelector('#groupPostError').textContent = err.message || 'Could not post.';
        btn.disabled = false;
      }
    });
    return;
  }

  const approveReq = e.target.closest('[data-approve-req]');
  if (approveReq) {
    handleRequestDecision(approveReq.dataset.approveReq, 'approved');
    return;
  }

  const rejectReq = e.target.closest('[data-reject-req]');
  if (rejectReq) {
    handleRequestDecision(rejectReq.dataset.rejectReq, 'rejected');
    return;
  }

  const roleBtn = e.target.closest('[data-member-role-toggle]');
  if (roleBtn) {
    roleBtn.disabled = true;
    try {
      await updateGroupMemberRole(group.id, roleBtn.dataset.memberRoleToggle, roleBtn.dataset.nextRole);
      toast('Member role updated');
      await loadMembers();
    } catch (err) {
      toast(err?.message || 'Could not update role.', 'error');
      roleBtn.disabled = false;
    }
    return;
  }

  const remBtn = e.target.closest('[data-member-remove]');
  if (remBtn) {
    const targetUid = remBtn.dataset.memberRemove;
    const name = remBtn.dataset.memberName || 'this member';
    if (!confirm(`Remove ${name} from ${group.name}?`)) return;
    remBtn.disabled = true;
    try {
      await removeGroupMember(group.id, targetUid);
      toast('Member removed');
      group.memberCount = Math.max(0, Number(group.memberCount || 0) - 1);
      const mc = document.querySelector('[data-member-count]');
      if (mc) mc.textContent = `${group.memberCount} members`;
      await loadMembers();
    } catch (err) {
      toast(err?.message || 'Could not remove member.', 'error');
      remBtn.disabled = false;
    }
  }
});

document.addEventListener('change', async (e) => {
  if (e.target?.id !== 'coverInput') return;
  const file = e.target.files?.[0];
  if (!file || !db || !group || !canManageGroup()) return;
  try {
    toast('Uploading cover…');
    const url = await uploadImage(file, `groups/${group.id}/cover-${Date.now()}`);
    await updateDoc(doc(db, 'groups', group.id), { coverURL: url });
    group.coverURL = url;
    const cover = document.querySelector('[data-group-cover]');
    if (cover) {
      cover.style.backgroundImage = `url("${url}")`;
      cover.style.backgroundSize = 'cover';
      cover.style.backgroundPosition = 'center';
    }
    toast('Cover photo updated');
  } catch (err) {
    toast(err.message || 'Could not update cover photo.', 'error');
  }
});

subscribeAuth((u) => {
  if (document.body.dataset.page && document.body.dataset.page !== 'group') return;
  if (!requireAuth()) return;
  const target = `${u?.uid}:${getQuery('invite') || getQuery('id')}`;
  if (u?.uid && loadedKey !== target) load();
});

export async function getMembershipState(groupId) {
  const [member, reqDoc] = await Promise.all([isGroupMember(groupId), getGroupRequestDoc(groupId)]);
  return member ? 'member' : reqDoc?.status === 'pending' ? 'pending' : 'none';
}
