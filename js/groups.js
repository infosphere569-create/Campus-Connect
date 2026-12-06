import './theme.js';
import { db } from './firebase.js';
import { subscribeAuth, requireAuth, currentProfile, currentUser, isEmailVerified } from './auth.js';
import { collection, getDocs, query, where, limit, addDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';
import { $, $$, escapeHtml, initials, toast, showModal } from './utils.js';
import { requestMembership, joinPublicGroup } from './services.js';

let all = [];
let myGroupIds = new Set();
let myPendingIds = new Set();
let loadedForUid = null;

function card(g, idx = 0) {
  const joined = myGroupIds.has(g.id);
  const requested = myPendingIds.has(g.id);
  const isCreator = Boolean(currentUser && g.createdBy === currentUser.uid);
  const isPendingGroup = g.status === 'pending';
  const isRejectedGroup = g.status === 'rejected';
  const coverStyle = g.coverURL ? ` style="background-image:url('${escapeHtml(g.coverURL)}');background-size:cover;background-position:center"` : '';
  const stagger = idx < 8 ? ` style="--stagger:${idx}"` : '';

  let statusBadge = '';
  if (isPendingGroup) statusBadge = '<span class="badge warning">Awaiting approval</span>';
  else if (isRejectedGroup) statusBadge = '<span class="badge danger">Declined</span>';
  else if (joined) statusBadge = '<span class="badge success">Joined</span>';
  else if (requested) statusBadge = '<span class="badge">Request sent</span>';

  const joinBtn = (joined || isCreator || isPendingGroup || isRejectedGroup)
    ? ''
    : requested
      ? '<button class="btn sm" disabled><i data-lucide="clock"></i>Request sent</button>'
      : `<button class="btn sm primary" data-join-group="${escapeHtml(g.id || '')}"><i data-lucide="user-plus"></i>${g.privacy === 'approval' ? 'Request' : 'Join'}</button>`;

  return `<article class="card group-card group-card-enhanced stagger-item" data-group data-name="${escapeHtml((g.name || '').toLowerCase())}" data-category="${escapeHtml(g.category || '')}" style="padding:0;${idx < 8 ? `--stagger:${idx}` : ''}">
    <div class="group-cover"${coverStyle}>
      <div class="cover-label">
        <span class="badge">${escapeHtml(g.category || 'Community')}</span>
        ${statusBadge}
      </div>
    </div>
    <div class="group-body">
      <div class="group-avatar">${g.imageURL ? `<img src="${escapeHtml(g.imageURL)}" alt="">` : initials(g.name)}</div>
      <div class="split" style="align-items:flex-start;margin-top:10px">
        <div style="min-width:0">
          <h3 style="margin:0" class="truncate">${escapeHtml(g.name)}</h3>
          <div class="small muted">${Number(g.memberCount || 0)} members · Led by ${escapeHtml(g.leaderName || 'Student leader')}</div>
        </div>
        ${g.privacy === 'approval' ? '<span class="badge">Private</span>' : '<span class="badge">Public</span>'}
      </div>
      <p class="muted small">${escapeHtml(g.description || 'A community on Campus Connect One.')}</p>
      <div class="toolbar">
        <a class="btn sm" href="group.html?id=${encodeURIComponent(g.id || '')}"><i data-lucide="arrow-up-right"></i>Open</a>
        ${joinBtn}
      </div>
    </div>
  </article>`;
}

export async function load({ force = false } = {}) {
  if (document.body.dataset.page && document.body.dataset.page !== 'groups') return;
  const box = $('[data-groups]');
  if (!box) return;
  const uid = currentUser?.uid || 'anon';
  if (!force && loadedForUid === uid && all.length) {
    render(all);
    return;
  }

  all = [];
  if (!db) {
    render([]);
    return;
  }

  try {
    const queries = [
      getDocs(query(collection(db, 'groups'), where('status', '==', 'approved'), limit(60))),
      currentUser ? getDocs(query(collection(db, 'groupMembers'), where('uid', '==', currentUser.uid))) : Promise.resolve({ docs: [] }),
      currentUser ? getDocs(query(collection(db, 'groupRequests'), where('uid', '==', currentUser.uid), where('status', '==', 'pending'))) : Promise.resolve({ docs: [] }),
      currentUser ? getDocs(query(collection(db, 'groups'), where('createdBy', '==', currentUser.uid), limit(20))) : Promise.resolve({ docs: [] })
    ];
    const [approvedSnap, myMemberSnap, myReqSnap, myCreatedSnap] = await Promise.all(queries);

    myGroupIds = new Set(myMemberSnap.docs.map((d) => d.data().groupId));
    myPendingIds = new Set(myReqSnap.docs.map((d) => d.data().groupId));

    const byId = new Map();
    approvedSnap.docs.forEach((d) => byId.set(d.id, { id: d.id, ...d.data() }));
    myCreatedSnap.docs.forEach((d) => {
      if (!byId.has(d.id)) byId.set(d.id, { id: d.id, ...d.data() });
    });

    // Show user's joined/created groups first, then sort by memberCount
    all = [...byId.values()].sort((a, b) => {
      const aMine = myGroupIds.has(a.id) || a.createdBy === currentUser?.uid ? 0 : 1;
      const bMine = myGroupIds.has(b.id) || b.createdBy === currentUser?.uid ? 0 : 1;
      if (aMine !== bMine) return aMine - bMine;
      return Number(b.memberCount || 0) - Number(a.memberCount || 0);
    });
    loadedForUid = uid;
    render(all);
  } catch (e) {
    console.warn('Groups fetch error:', e);
    box.innerHTML = '<div class="card empty"><i data-lucide="alert-triangle"></i><h3>Could not load communities</h3><p class="muted">Please check your connection and try again.</p><button class="btn sm primary" id="retryGroupsBtn" type="button">Retry</button></div>';
    window.lucide?.createIcons({ root: box });
  }
}

export function unmount() {
  loadedForUid = null;
}

function render(items) {
  const box = $('[data-groups]');
  const countEl = $('[data-group-count]');
  if (!box) return;
  box.innerHTML = items.length
    ? items.map((g, i) => card(g, i)).join('')
    : '<div class="card empty"><i data-lucide="users-round"></i><h3>No communities yet</h3><p class="muted">Be the first to start one.</p></div>';
  if (countEl) countEl.textContent = `${items.length} communities`;
  window.lucide?.createIcons({ root: box });
}

function filter() {
  const term = ($('#groupSearch')?.value || '').toLowerCase().trim();
  const cat = $('.chip.active')?.dataset.category || 'All';
  render(
    all.filter(
      (g) =>
        (!term || (g.name || '').toLowerCase().includes(term) || (g.description || '').toLowerCase().includes(term)) &&
        (cat === 'All' || g.category === cat)
    )
  );
}

function createGroup() {
  if (!isEmailVerified()) {
    toast('Please verify your email address before creating a community.', 'warning');
    return;
  }
  showModal('Create a group', `<form class="form" id="groupForm">
    <div class="field"><label>Group name</label><input required name="name" maxlength="80" placeholder="e.g. Campus Developers"></div>
    <div class="field"><label>Description</label><textarea required name="description" maxlength="500" placeholder="What is this community for?"></textarea></div>
    <div class="grid grid-2">
      <div class="field"><label>Category</label><select name="category"><option>Coding</option><option>Placement</option><option>Study</option><option>Music</option><option>Sports</option><option>Gaming</option><option>Photography</option><option>Entrepreneurship</option><option>Clubs</option><option>Department</option></select></div>
      <div class="field"><label>Privacy</label><select name="privacy"><option value="public">Public</option><option value="approval">Request to join</option></select></div>
    </div>
    <div class="field"><label>Community rules</label><textarea name="rules" maxlength="800" placeholder="Be respectful, stay on topic..."></textarea></div>
    <div class="notice small">New groups start as awaiting approval until reviewed by platform staff.</div>
    <div style="text-align:right"><button class="btn primary" type="submit"><i data-lucide="send"></i>Submit for approval</button></div>
  </form>`);

  $('#groupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!db || !currentUser) {
      toast('Service unavailable. Sign in to create a group.', 'error');
      return;
    }
    const fd = new FormData(e.currentTarget);
    const name = String(fd.get('name')).trim();
    if (!name) return;

    const btn = e.currentTarget.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    try {
      const payload = {
        name,
        searchName: name.toLowerCase(),
        description: String(fd.get('description')).trim(),
        category: fd.get('category'),
        privacy: fd.get('privacy'),
        rules: String(fd.get('rules') || '').trim(),
        createdBy: currentUser.uid,
        leaderName: currentProfile?.displayName || 'Student leader',
        memberCount: 1,
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      };
      const ref = await addDoc(collection(db, 'groups'), payload);
      myGroupIds.add(ref.id);
      all.unshift({ id: ref.id, ...payload, createdAt: { toDate: () => new Date() } });
      toast('Group submitted for approval');
      document.querySelector('.modal-backdrop')?.remove();
      render(all);
    } catch (err) {
      toast(err.message || 'Could not submit group.', 'error');
      if (btn) btn.disabled = false;
    }
  });
}

document.addEventListener('input', (e) => {
  if (e.target.id === 'groupSearch') filter();
});

document.addEventListener('click', async (e) => {
  if (document.body.dataset.page && document.body.dataset.page !== 'groups') return;
  if (e.target.closest('#retryGroupsBtn')) { load({ force: true }); return; }
  const chip = e.target.closest('[data-groups]') ? null : e.target.closest('[data-category]');
  if (chip && $('[data-groups]')) {
    $$('[data-category]').forEach((x) => x.classList.remove('active'));
    chip.classList.add('active');
    filter();
  }
  if (e.target.closest('[data-create-group]')) createGroup();
  const btn = e.target.closest('[data-join-group]');
  if (btn) {
    const id = btn.dataset.joinGroup;
    if (!id) return;
    if (!db || !currentUser) {
      toast('Please sign in to join groups.', 'error');
      return;
    }
    const g = all.find((x) => x.id === id);
    btn.disabled = true;
    try {
      if (g && g.privacy === 'approval') {
        await requestMembership(id, currentUser.uid, {
          groupName: g.name || '',
          displayName: currentProfile?.displayName || '',
          photoURL: currentProfile?.photoURL || '',
          branch: currentProfile?.branch || '',
          year: currentProfile?.year || ''
        });
        myPendingIds.add(id);
        toast('Membership request sent to group leader');
        render(all);
      } else {
        await joinPublicGroup(id);
        myGroupIds.add(id);
        if (g) g.memberCount = Number(g.memberCount || 0) + 1;
        toast('Joined the group');
        render(all);
      }
    } catch (err) {
      toast(err.message || 'Could not join group.', 'error');
      btn.disabled = false;
    }
  }
});

subscribeAuth((u) => {
  if (document.body.dataset.page && document.body.dataset.page !== 'groups') return;
  if (!requireAuth()) return;
  if (u?.uid && loadedForUid !== u.uid) load();
});
