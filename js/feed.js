import './theme.js';
import { db } from './firebase.js';
import { doc, getDoc } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';
import { subscribeAuth, requireAuth, currentUser, isEmailVerified } from './auth.js';
import { createPost, uploadImage } from './services.js';
import { paginatePosts } from './content-actions.js';
import {
  renderPostCard,
  hydrateUserReactions,
  handlePostCardClick,
  openCommentsModal,
  observeLazyImages
} from './post-card.js';
import { $, $$, escapeHtml, initials, toast, showModal, getQuery, isSameInstitution } from './utils.js';
import { rankPosts } from './algorithm.js';
import { loadEventPreviewsInto } from './quick-rsvp.js';

let profile;
let allFetchedPosts = [];
let activeTab = 'For You';
let feedCursor = null;
let feedLoading = false;
let feedExhausted = false;
let loadedForUid = null;
let delegationBound = false;
let staggerApplied = false;

function emptyState(icon, title, body, ctaHtml = '') {
  return `<div class="card empty" id="feedEmpty"><i data-lucide="${icon}"></i><h3>${escapeHtml(title)}</h3><p class="muted">${escapeHtml(body)}</p>${ctaHtml}</div>`;
}

function renderActivePosts() {
  const box = $('[data-feed]');
  if (!box) return;

  let filtered = [...allFetchedPosts];
  if (activeTab === 'My campus') {
    filtered = filtered.filter((p) => isSameInstitution(p.college, profile?.college) || p.authorId === currentUser?.uid || p.role === 'platformAdmin');
  } else if (activeTab === 'Latest') {
    filtered.sort((a, b) => (b.createdAt?.toMillis?.() || new Date(b.createdAt).getTime() || 0) - (a.createdAt?.toMillis?.() || new Date(a.createdAt).getTime() || 0));
  } else {
    filtered = rankPosts(filtered, profile || {});
  }

  if (!filtered.length) {
    box.innerHTML = emptyState(
      'pen-line',
      activeTab === 'My campus' ? 'No campus posts yet' : 'No posts yet',
      activeTab === 'My campus'
        ? 'No posts matched your campus yet — be the first to share!'
        : 'Be the first to share an update, question or idea with your campus.',
      '<button type="button" class="btn primary sm" style="margin-top:12px" data-create-post><i data-lucide="pen-line"></i>Create post</button>'
    );
  } else {
    box.innerHTML = filtered.map((p, idx) => {
      const card = renderPostCard(p, { profile, showCampusBadge: true });
      if (!staggerApplied && idx < 12) {
        return card.replace('<article class="card post-card"', `<article class="card post-card stagger-item" style="--stagger:${idx}"`);
      }
      return card;
    }).join('');
    staggerApplied = true;
  }
  window.lucide?.createIcons({ root: box });
  observeLazyImages(box);
}

export async function loadPosts({ force = false } = {}) {
  if (document.body.dataset.page && document.body.dataset.page !== 'feed') return;
  const uid = currentUser?.uid || 'anon';
  if (!force && loadedForUid === uid && allFetchedPosts.length) {
    renderActivePosts();
    return;
  }
  loadedForUid = uid;
  staggerApplied = false;

  loadEventPreviewsInto({
    listSelector: '[data-feed-event-list]',
    mobileSelector: '[data-feed-event-mobile]',
    limitCount: 3
  }).catch(() => {});

  const box = $('[data-feed]');
  feedCursor = null;
  feedExhausted = false;
  const loadMoreBtn = document.getElementById('loadMoreFeed');
  if (loadMoreBtn) {
    loadMoreBtn.disabled = false;
    loadMoreBtn.textContent = 'Load more';
    loadMoreBtn.hidden = false;
  }

  let items = [];
  let loadError = null;
  if (db) {
    try {
      const page = await paginatePosts(20, null);
      feedCursor = page.lastDoc;
      feedExhausted = !page.hasMore;
      items = page.items;
    } catch (e) {
      console.warn('Feed load error:', e);
      loadError = e;
    }
  } else {
    loadError = new Error('Service unavailable.');
  }

  if (loadError) {
    allFetchedPosts = [];
    if (box) {
      box.innerHTML = `<div class="card empty">
        <i data-lucide="wifi-off"></i>
        <h3>Could not load feed</h3>
        <p class="muted">${escapeHtml(loadError.message || 'Check your connection and try again.')}</p>
        <button type="button" class="btn sm primary" id="retryFeedBtn" style="margin-top:12px"><i data-lucide="refresh-cw"></i>Retry</button>
      </div>`;
      window.lucide?.createIcons({ root: box });
      document.getElementById('retryFeedBtn')?.addEventListener('click', () => loadPosts({ force: true }));
    }
    if (loadMoreBtn) loadMoreBtn.hidden = true;
    return;
  }

  // Deep link ?post=ID fallback when post isn't in latest 20
  const targetPostId = getQuery('post');
  if (targetPostId && db && !items.some((x) => x.id === targetPostId)) {
    try {
      const snap = await getDoc(doc(db, 'posts', targetPostId));
      if (snap.exists()) {
        const d = snap.data();
        if (!d.groupId && d.visibility !== 'group') {
          items.unshift({ id: snap.id, ...d });
        }
      }
    } catch {}
  }

  await hydrateUserReactions(items, currentUser?.uid);
  allFetchedPosts = items;
  renderActivePosts();

  if (loadMoreBtn) {
    loadMoreBtn.hidden = items.length === 0;
    if (feedExhausted) {
      loadMoreBtn.textContent = 'No more posts';
      loadMoreBtn.disabled = true;
    }
  }

  if (targetPostId) {
    setTimeout(() => {
      const esc = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(targetPostId) : targetPostId;
      const el = document.querySelector(`[data-post-id="${esc}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.style.outline = '2px solid var(--primary)';
        setTimeout(() => { el.style.outline = ''; }, 3000);
      }
      openCommentsModal(targetPostId, {
        currentUser,
        profile,
        onCountDelta: (delta) => {
          const item = allFetchedPosts.find((x) => x.id === targetPostId);
          if (item) item.comments = Math.max(0, Number(item.comments || 0) + delta);
          const span = document.querySelector(`[data-post-id="${esc}"] [data-comment-count]`);
          if (span) span.textContent = String(Math.max(0, Number(span.textContent || 0) + delta));
        }
      });
    }, 300);
  }
}

function composer() {
  if (!isEmailVerified()) {
    toast('Please verify your email before creating a post. Check the banner above or resend the link.', 'warning');
    return;
  }
  const modal = showModal('Create a post', `<form class="form" id="postForm">
    <div class="composer-row">
      <div class="avatar">${profile?.photoURL ? `<img src="${escapeHtml(profile.photoURL)}" alt="">` : initials(profile?.displayName)}</div>
      <textarea name="text" id="postText" required maxlength="2000" rows="6" style="min-height:160px" placeholder="Share an update, ask a question or start a discussion..."></textarea>
    </div>
    <label class="upload-box" id="uploadBox">
      <input id="postImage" type="file" accept="image/*" hidden>
      <i data-lucide="image"></i><span id="uploadLabel">Add a photo</span>
    </label>
    <div id="uploadPreviewWrap"></div>
    <div id="uploadStatus" class="small muted"></div>
    <div class="notice small">Keep posts useful and respectful. Report content that breaks community guidelines.</div>
    <div class="toolbar" style="justify-content:flex-end">
      <button class="btn primary" type="submit"><i data-lucide="send"></i>Publish post</button>
    </div>
  </form>`, { wide: true });

  modal.querySelector('#postImage')?.addEventListener('change', () => {
    const file = modal.querySelector('#postImage').files[0];
    if (!file) return;
    modal.querySelector('#uploadLabel').textContent = file.name;
    const reader = new FileReader();
    reader.onload = (ev) => {
      modal.querySelector('#uploadPreviewWrap').innerHTML = `<img src="${ev.target.result}" alt="Selected image" style="max-width:100%;max-height:220px;border-radius:12px;margin-top:8px;display:block">`;
    };
    reader.readAsDataURL(file);
    modal.querySelector('#uploadStatus').textContent = '';
  });

  modal.querySelector('#postForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const text = String(fd.get('text') || '').trim();
    const file = modal.querySelector('#postImage')?.files?.[0];
    if (!text) return;

    const submitBtn = e.currentTarget.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    const statusEl = modal.querySelector('#uploadStatus');

    try {
      if (!db || !currentUser?.uid) throw new Error('Service unavailable.');
      let imageURL = '';
      if (file) {
        try {
          if (statusEl) statusEl.textContent = 'Uploading image… 0%';
          imageURL = await uploadImage(file, `posts/${currentUser.uid}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`, (pct) => {
            if (statusEl) statusEl.textContent = `Uploading image… ${pct}%`;
          });
          if (statusEl) statusEl.innerHTML = '<span style="color:var(--success)">Photo uploaded</span>';
        } catch (uploadErr) {
          if (statusEl) statusEl.innerHTML = `<span style="color:var(--danger)">${escapeHtml(uploadErr?.message || 'Image upload failed.')}</span>`;
          if (!confirm(`Photo upload failed (${uploadErr?.message || 'network error'}). Publish post without the photo?`)) {
            submitBtn.disabled = false;
            return;
          }
          imageURL = '';
        }
      }

      await createPost({
        text,
        imageURL,
        authorId: currentUser.uid,
        authorName: profile?.displayName || currentUser.displayName || 'Student',
        photoURL: profile?.photoURL || '',
        branch: profile?.branch || '',
        college: profile?.college || '',
        category: profile?.branch || 'community',
        originalityScore: 0.7
      });
      modal.remove();
      toast('Post published');
      loadPosts({ force: true });
    } catch (err) {
      submitBtn.disabled = false;
      toast(err.message || 'Could not publish post.', 'error');
    }
  });
}

function bindEvents() {
  if (delegationBound) return;
  delegationBound = true;

  document.addEventListener('click', async (e) => {
    if (document.body.dataset.page && document.body.dataset.page !== 'feed') return;

    if (e.target.closest('#loadMoreFeed')) {
      loadMoreFeed();
      return;
    }
    if (e.target.closest('#refreshFeedBtn')) {
      loadPosts({ force: true });
      return;
    }

    const tabBtn = e.target.closest('.feed-toolbar .tab');
    if (tabBtn) {
      $$('.feed-toolbar .tab').forEach((t) => t.classList.remove('active'));
      tabBtn.classList.add('active');
      activeTab = tabBtn.dataset.feedTab || tabBtn.textContent.trim();
      renderActivePosts();
      return;
    }

    if (e.target.closest('[data-create-post]')) {
      composer();
      return;
    }

    await handlePostCardClick(e, {
      getPosts: () => allFetchedPosts,
      getUser: () => currentUser,
      getProfile: () => profile,
      onDelete: (deletedId) => {
        allFetchedPosts = allFetchedPosts.filter((x) => x.id !== deletedId);
        renderActivePosts();
      }
    });
  });
}

export function unmount() {
  loadedForUid = null;
}

bindEvents();

subscribeAuth((u, p) => {
  if (document.body.dataset.page && document.body.dataset.page !== 'feed') return;
  if (!requireAuth()) return;
  profile = p;
  loadPosts();

  if (new URLSearchParams(location.search).get('compose') === '1') {
    composer();
    history.replaceState(null, '', 'feed.html');
  }
});

export async function loadMoreFeed() {
  if (feedLoading || feedExhausted) return;
  feedLoading = true;
  const btn = document.getElementById('loadMoreFeed');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Loading…';
  }
  try {
    if (db && feedCursor) {
      const page = await paginatePosts(20, feedCursor);
      feedCursor = page.lastDoc;
      if (page.items.length) {
        await hydrateUserReactions(page.items, currentUser?.uid);
        const existingIds = new Set(allFetchedPosts.map((x) => x.id));
        const fresh = page.items.filter((x) => !existingIds.has(x.id));
        allFetchedPosts.push(...fresh);
        renderActivePosts();
      }
      if (!page.hasMore) {
        feedExhausted = true;
        if (btn) { btn.textContent = 'No more posts'; btn.disabled = true; }
      } else if (btn) {
        btn.disabled = false;
        btn.textContent = 'Load more';
      }
    } else if (btn) {
      btn.textContent = 'All caught up';
      btn.disabled = true;
    }
  } catch {
    toast('Could not load more posts.', 'error');
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Load more';
    }
  } finally {
    feedLoading = false;
  }
}
