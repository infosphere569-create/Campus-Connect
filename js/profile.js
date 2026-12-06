import { getSavedPosts, getMyGroups, getMyEventInterest } from './data-layer.js';
import { getMyReposts, getPublicProfile, uploadImage } from './services.js';
import './theme.js';
import { db } from './firebase.js';
import { subscribeAuth, requireAuth, currentProfile, currentUser, invalidateProfileCache } from './auth.js';
import { doc, getDoc, updateDoc, deleteDoc, serverTimestamp, collection, getDocs, query, where, orderBy, limit } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';
import {
  $,
  escapeHtml,
  linkifyHtml,
  initials,
  timeAgo,
  toast,
  showModal,
  getQuery,
  COLLEGE_CATALOG,
  resolveCanonicalCollege
} from './utils.js';

let profile = null;
let viewedUid = null;
let isOwnProfile = true;
let loadedKey = null;
let delegationBound = false;

function render(p) {
  profile = p;
  $('[data-profile-name]').textContent = p.displayName || 'Student';
  $('[data-profile-bio]').textContent = p.isPrivate
    ? 'This student profile is set to private.'
    : (p.bio || 'Part of the Campus Connect One community.');
  $('[data-profile-avatar]').innerHTML = p.photoURL
    ? `<img src="${escapeHtml(p.photoURL)}" alt="Profile photo">`
    : escapeHtml(initials(p.displayName));
  $('[data-profile-academic]').textContent = p.isPrivate
    ? 'Campus member'
    : ([p.course, p.branch, p.year].filter(Boolean).join(' · ') || 'Student');
  $('#profileCollege').textContent = p.college || '';
  const sectionEl = $('#profileSection');
  if (sectionEl) sectionEl.textContent = !p.isPrivate && p.section ? `Section ${p.section}` : '';

  const emailEl = $('#profileEmailRow');
  if (emailEl) {
    const emailToShow = isOwnProfile ? (currentUser?.email || p.email || '') : (p.email || '');
    if (emailToShow) {
      emailEl.textContent = emailToShow;
      emailEl.hidden = false;
    } else {
      emailEl.hidden = true;
    }
  }

  const linksEl = $('#profileLinksRow');
  if (linksEl) {
    const links = [
      p.githubURL ? `<a class="btn sm ghost" href="${escapeHtml(p.githubURL)}" target="_blank" rel="noopener noreferrer"><i data-lucide="github"></i>GitHub</a>` : '',
      p.linkedinURL ? `<a class="btn sm ghost" href="${escapeHtml(p.linkedinURL)}" target="_blank" rel="noopener noreferrer"><i data-lucide="linkedin"></i>LinkedIn</a>` : '',
      p.websiteURL ? `<a class="btn sm ghost" href="${escapeHtml(p.websiteURL)}" target="_blank" rel="noopener noreferrer"><i data-lucide="globe"></i>Website</a>` : ''
    ].filter(Boolean);
    linksEl.innerHTML = links.join('');
    linksEl.hidden = links.length === 0;
  }

  // Toggle own-only UI elements
  const editBtn = $('[data-edit-profile]');
  if (editBtn) editBtn.hidden = !isOwnProfile;
  const logoutCard = $('.profile-logout-card');
  if (logoutCard) logoutCard.style.display = isOwnProfile ? 'flex' : 'none';
  const savedTabBtn = document.querySelector('[data-ptab="saved"]');
  if (savedTabBtn) savedTabBtn.hidden = !isOwnProfile;
  const savedStatWrap = document.querySelector('[data-stat-saved-wrap]');
  if (savedStatWrap) savedStatWrap.hidden = !isOwnProfile;
  const ownSettingsCard = document.querySelector('[data-own-settings-card]');
  if (ownSettingsCard) ownSettingsCard.hidden = !isOwnProfile;

  window.lucide?.createIcons();
}

async function edit() {
  if (!isOwnProfile || !profile) return;
  const userEmail = currentUser?.email || profile.email || '';

  let firestoreColleges = [];
  if (db) {
    try {
      const cSnap = await getDocs(query(collection(db, 'colleges'), limit(60)));
      firestoreColleges = cSnap.docs.map((d) => d.data()?.name).filter(Boolean);
    } catch {}
  }
  const collegeNames = [...new Set([...COLLEGE_CATALOG.map((c) => c.name), ...firestoreColleges])].sort();
  const datalistHtml = collegeNames.map((n) => `<option value="${escapeHtml(n)}"></option>`).join('');

  let removePhotoFlag = false;
  const modal = showModal('Edit profile', `<form class="form" id="profileForm">
    <div class="field"><label>Name (Locked)</label><input value="${escapeHtml(profile.displayName || '')}" disabled style="opacity:.7;cursor:not-allowed"><small class="muted">Name credentials are locked.</small></div>
    <div class="field"><label>Email (Locked)</label><input value="${escapeHtml(userEmail)}" disabled style="opacity:.7;cursor:not-allowed"><small class="muted">Account email is locked.</small></div>
    <div class="field">
      <label>College / Institution</label>
      <input name="college" list="profileCollegeList" value="${escapeHtml(profile.college || '')}" required placeholder="e.g. NIT / IIT / DU">
      <datalist id="profileCollegeList">${datalistHtml}</datalist>
    </div>
    <div class="field"><label>Bio</label><textarea name="bio" maxlength="250">${escapeHtml(profile.bio || '')}</textarea></div>
    <div class="field">
      <label>Profile photo</label>
      <div class="toolbar" style="flex-wrap:wrap">
        <input id="profilePhoto" type="file" accept="image/*">
        ${profile.photoURL ? '<button type="button" class="btn sm ghost danger" id="removeProfilePhotoBtn">Remove photo</button>' : ''}
      </div>
      <div id="profileUploadStatus" class="small muted">Use a clear image under 8 MB.</div>
    </div>
    <div class="grid grid-2">
      <div class="field"><label>Course</label><input name="course" value="${escapeHtml(profile.course || '')}" placeholder="e.g. B.Tech"></div>
      <div class="field"><label>Branch</label><input name="branch" value="${escapeHtml(profile.branch || '')}" placeholder="e.g. CSE"></div>
      <div class="field"><label>Year</label><input name="year" value="${escapeHtml(profile.year || '')}" placeholder="e.g. 2nd Year"></div>
      <div class="field"><label>Section</label><input name="section" value="${escapeHtml(profile.section || '')}" placeholder="e.g. A"></div>
    </div>
    <div class="field"><label>GitHub Profile URL</label><input name="githubURL" type="url" value="${escapeHtml(profile.githubURL || '')}" placeholder="https://github.com/username"></div>
    <div class="field"><label>LinkedIn Profile URL</label><input name="linkedinURL" type="url" value="${escapeHtml(profile.linkedinURL || '')}" placeholder="https://linkedin.com/in/username"></div>
    <div class="field"><label>Website / Portfolio URL</label><input name="websiteURL" type="url" value="${escapeHtml(profile.websiteURL || '')}" placeholder="https://portfolio.dev"></div>
    <div style="text-align:right"><button class="btn primary" type="submit">Save changes</button></div>
  </form>`);

  modal.querySelector('#removeProfilePhotoBtn')?.addEventListener('click', () => {
    removePhotoFlag = true;
    const status = modal.querySelector('#profileUploadStatus');
    if (status) status.textContent = 'Photo will be removed when you save.';
    const btn = modal.querySelector('#removeProfilePhotoBtn');
    if (btn) btn.hidden = true;
  });

  modal.querySelector('#profileForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!db || !currentUser?.uid) {
      toast('Service unavailable. Could not save profile.', 'error');
      return;
    }
    const btn = e.currentTarget.querySelector('button[type="submit"]');
    btn.disabled = true;
    const fd = new FormData(e.currentTarget);
    try {
      let photoURL = removePhotoFlag ? '' : (profile.photoURL || '');
      const file = modal.querySelector('#profilePhoto')?.files?.[0];
      if (file) {
        photoURL = await uploadImage(file, `users/${currentUser.uid}/avatar-${Date.now()}`, (p) => {
          const st = modal.querySelector('#profileUploadStatus');
          if (st) st.textContent = `Uploading… ${p}%`;
        });
      }
      const resolved = resolveCanonicalCollege(String(fd.get('college') || '').trim());
      const values = {
        college: resolved.college,
        collegeKey: resolved.collegeKey,
        collegeId: resolved.collegeId,
        bio: String(fd.get('bio') || '').trim(),
        course: String(fd.get('course') || '').trim(),
        branch: String(fd.get('branch') || '').trim(),
        year: String(fd.get('year') || '').trim(),
        section: String(fd.get('section') || '').trim(),
        githubURL: String(fd.get('githubURL') || '').trim(),
        linkedinURL: String(fd.get('linkedinURL') || '').trim(),
        websiteURL: String(fd.get('websiteURL') || '').trim(),
        photoURL,
        updatedAt: serverTimestamp()
      };
      await updateDoc(doc(db, 'users', currentUser.uid), values);
      invalidateProfileCache(currentUser.uid);
      Object.assign(profile, values);
      render(profile);
      modal.remove();
      toast('Profile updated');
    } catch (err) {
      btn.disabled = false;
      toast(err.message || 'Could not update profile.', 'error');
    }
  });
}

function empty(icon, title, body) {
  return `<div class="card empty"><i data-lucide="${icon}"></i><h3>${escapeHtml(title)}</h3><p class="muted">${escapeHtml(body)}</p></div>`;
}

async function loadPosts() {
  const box = $('[data-ptab-panel="posts"]');
  if (!box) return;
  if (!db || !viewedUid) {
    $('[data-stat-posts]').textContent = '0';
    box.innerHTML = empty('pen-line', 'No posts yet', 'Share your first update with your campus.');
    window.lucide?.createIcons({ root: box });
    return;
  }
  try {
    const [snap, reposts] = await Promise.all([
      getDocs(query(collection(db, 'posts'), where('authorId', '==', viewedUid), orderBy('createdAt', 'desc'), limit(30))),
      isOwnProfile ? getMyReposts(viewedUid).catch(() => []) : Promise.resolve([])
    ]);
    const posts = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((p) => !p.groupId && p.visibility !== 'group');
    const combined = [...posts, ...reposts].sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
    $('[data-stat-posts]').textContent = String(combined.length);

    box.innerHTML = combined.length
      ? combined.map((p) => `
      <article class="card post-card" data-post-id="${escapeHtml(p.id)}">
        ${p._reposted ? `<div class="small muted row" style="gap:4px;margin-bottom:6px"><i data-lucide="repeat-2"></i>You reposted</div>` : ''}
        <div class="split" style="margin-bottom:8px">
          <div class="row" style="gap:8px">
            ${(p.college || profile?.college) ? `<span class="badge primary">${escapeHtml(p.college || profile.college)}</span>` : ''}
            <span class="small muted">${timeAgo(p.createdAt)}</span>
          </div>
          ${isOwnProfile && !p._reposted ? `<button type="button" class="btn icon ghost danger sm" data-delete-my-post="${escapeHtml(p.id)}" title="Delete post"><i data-lucide="trash-2"></i></button>` : ''}
        </div>
        <div class="post-text">${linkifyHtml(p.text || '')}</div>
        ${p.imageURL ? `<img class="post-media" src="${escapeHtml(p.imageURL)}" alt="Post image">` : ''}
        <div class="small muted" style="margin-top:8px">${Number(p.likes || 0)} likes · ${Number(p.comments || 0)} comments · <a href="feed.html?post=${encodeURIComponent(p.id)}">Open</a></div>
      </article>
    `).join('')
      : empty('pen-line', 'No posts yet', isOwnProfile ? 'Share your first update with your campus.' : 'This student has not published public posts yet.');
    window.lucide?.createIcons({ root: box });
  } catch (e) {
    console.warn('Error loading posts:', e);
    $('[data-stat-posts]').textContent = '0';
    box.innerHTML = empty('alert-triangle', 'Could not load posts', e.message || 'Please check your connection and try again.');
    window.lucide?.createIcons({ root: box });
  }
}

async function loadGroups() {
  const box = $('[data-ptab-panel="groups"]');
  if (!box || !viewedUid) return;
  let groups = [];
  if (db) {
    try {
      if (isOwnProfile) {
        groups = await getMyGroups();
      } else {
        const snap = await getDocs(query(collection(db, 'groupMembers'), where('uid', '==', viewedUid), limit(30)));
        groups = (
          await Promise.all(
            snap.docs.map(async (d) => {
              try {
                const gs = await getDoc(doc(db, 'groups', d.data().groupId));
                if (!gs.exists()) return null;
                const gd = gs.data();
                if (gd.visibility === 'private' || gd.isPrivate) return null;
                return { id: gs.id, ...gd };
              } catch {
                return null;
              }
            })
          )
        ).filter(Boolean);
      }
    } catch {}
  }
  $('[data-stat-groups]').textContent = String(groups.length);
  box.innerHTML = groups.length
    ? groups.map((g) => `<a class="card" href="group.html?id=${encodeURIComponent(g.id)}"><strong>${escapeHtml(g.name || 'Group')}</strong><div class="small muted">${escapeHtml(g.category || '')}</div></a>`).join('')
    : empty('users-round', 'No groups yet', isOwnProfile ? 'Join a community from the Groups tab.' : 'No public groups visible.');
  window.lucide?.createIcons({ root: box });
}

async function loadSaved() {
  const box = $('[data-ptab-panel="saved"]');
  if (!box || !isOwnProfile) return;
  let posts = [];
  if (db && currentUser?.uid) {
    try {
      posts = await getSavedPosts();
    } catch {}
  }
  $('[data-stat-saved]').textContent = String(posts.length);
  box.innerHTML = posts.length
    ? posts.map((p) => `<article class="card post-card"><div class="post-text">${linkifyHtml(p.text || '')}</div><div class="small muted" style="margin-top:8px">${timeAgo(p.createdAt)}</div></article>`).join('')
    : empty('bookmark', 'No saved posts', 'Tap Save on a post in the feed to keep it here.');
  window.lucide?.createIcons({ root: box });
}

async function loadEvents() {
  const box = $('[data-ptab-panel="events"]');
  if (!box || !viewedUid) return;
  let events = [];
  if (db && isOwnProfile) {
    try {
      events = await getMyEventInterest();
    } catch {}
  } else if (db) {
    try {
      const snap = await getDocs(query(collection(db, 'events'), where('createdBy', '==', viewedUid), where('status', '==', 'approved'), limit(15)));
      events = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch {}
  }
  box.innerHTML = events.length
    ? events.map((e) => `<a class="card" href="events.html"><strong>${escapeHtml(e.title || 'Event')}</strong><div class="small muted">${escapeHtml(e.venue || '')}</div></a>`).join('')
    : empty('calendar-days', 'No events yet', isOwnProfile ? 'Mark yourself interested in an event to see it here.' : 'No hosted events listed.');
  window.lucide?.createIcons({ root: box });
}

const tabLoaders = { posts: loadPosts, groups: loadGroups, saved: loadSaved, events: loadEvents };
const loadedTabs = new Set();

function activateTab(name) {
  for (const btn of document.querySelectorAll('[data-profile-tabs] .tab')) {
    btn.classList.toggle('active', btn.dataset.ptab === name);
  }
  for (const panel of document.querySelectorAll('[data-ptab-panel]')) {
    panel.hidden = panel.dataset.ptabPanel !== name;
  }
  if (!loadedTabs.has(name)) {
    loadedTabs.add(name);
    tabLoaders[name]?.();
  }
}

function bindEvents() {
  if (delegationBound) return;
  delegationBound = true;

  document.addEventListener('click', async (e) => {
    if (document.body.dataset.page && document.body.dataset.page !== 'profile') return;
    if (e.target.closest('[data-edit-profile]')) {
      edit();
      return;
    }

    const delBtn = e.target.closest('[data-delete-my-post]');
    if (delBtn) {
      const postId = delBtn.dataset.deleteMyPost;
      if (confirm('Are you sure you want to delete this post?')) {
        try {
          if (db && postId) await deleteDoc(doc(db, 'posts', postId));
          toast('Post deleted successfully');
          loadPosts();
        } catch (err) {
          toast(err.message || 'Could not delete post', 'error');
        }
      }
      return;
    }

    const tabBtn = e.target.closest('[data-profile-tabs] .tab');
    if (tabBtn) activateTab(tabBtn.dataset.ptab);
  });
}

export function unmount() {
  loadedKey = null;
}

bindEvents();

export async function load(p = currentProfile) {
  if (document.body.dataset.page && document.body.dataset.page !== 'profile') return;
  if (!$('[data-profile-name]')) return;

  const targetUid = getQuery('uid') || currentUser?.uid || p?.uid;
  if (!targetUid) return;

  const key = `${targetUid}_${currentUser?.uid || ''}`;
  if (loadedKey === key) return;
  loadedKey = key;

  viewedUid = targetUid;
  isOwnProfile = Boolean(currentUser?.uid && targetUid === currentUser.uid);

  let targetProfile = p;
  if (!isOwnProfile) {
    try {
      targetProfile = await getPublicProfile(targetUid);
    } catch (err) {
      toast(err?.message || 'Could not load student profile.', 'error');
      return;
    }
  }
  if (!targetProfile) return;

  loadedTabs.clear();
  render(targetProfile);
  activateTab('posts');
  loadGroups();
  if (isOwnProfile) loadSaved();
}

subscribeAuth((u, p) => {
  if (document.body.dataset.page && document.body.dataset.page !== 'profile') return;
  if (!requireAuth()) return;
  load(p);
});
