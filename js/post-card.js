// Shared interactive Post Card, Reaction Bar & Paginated Comments modal (used by feed.js & group.js)
import { db } from './firebase.js';
import {
  collection,
  doc,
  getDocs,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  limit,
  startAfter,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';
import {
  FEED_REACTIONS,
  getUserPostReactions,
  togglePostReaction,
  addComment,
  editComment,
  deleteComment,
  toggleSave,
  toggleRepost
} from './services.js';
import { $, escapeHtml, linkifyHtml, initials, timeAgo, toast, showModal, isSameInstitution } from './utils.js';
import { observeLazyImages } from './performance.js';

export function getReactionCount(p, type) {
  if (type === 'like') return Math.max(0, Number(p.likes ?? p.reactions?.like ?? 0));
  if (type === 'heart') return Math.max(0, Number(p.hearts ?? p.reactions?.heart ?? 0));
  if (type === 'fire') return Math.max(0, Number(p.fires ?? p.reactions?.fire ?? 0));
  return 0;
}

export function setReactionCount(p, type, nextVal) {
  const v = Math.max(0, nextVal);
  if (type === 'like') p.likes = v;
  else if (type === 'heart') p.hearts = v;
  else if (type === 'fire') p.fires = v;
}

export function totalReactions(p) {
  return getReactionCount(p, 'like') + getReactionCount(p, 'heart') + getReactionCount(p, 'fire');
}

export async function hydrateUserReactions(items, uid) {
  let remoteMap = new Map();
  if (db && uid) {
    remoteMap = await getUserPostReactions(uid);
  }
  for (const p of items) {
    p._reactions = new Set(remoteMap.get(p.id) || []);
  }
}

export function renderPostCard(p, { profile = null, showCampusBadge = true } = {}) {
  const myReactions = p._reactions instanceof Set ? p._reactions : new Set();
  const saved = Boolean(p._saved);
  const reposted = Boolean(p._reposted);
  const sameCollege = showCampusBadge && p.college && profile?.college && isSameInstitution(p.college, profile.college);
  const totalReact = totalReactions(p);

  const reactionsHtml = FEED_REACTIONS.map(({ type, emoji, label }) => {
    const active = myReactions.has(type);
    const count = getReactionCount(p, type);
    return `<button type="button" class="reaction-btn ${active ? 'active' : ''}" data-react="${type}" aria-pressed="${active}" aria-label="${label} (${count})" title="${label}">
      <span class="reaction-emoji" aria-hidden="true">${emoji}</span>
      <span class="reaction-label">${label}</span>
      <span class="reaction-count">${count}</span>
    </button>`;
  }).join('');

  const authorUid = p.authorId || p.authorUid || '';
  const authorHref = authorUid ? `profile.html?uid=${encodeURIComponent(authorUid)}` : 'profile.html';
  const avatarInner = p.photoURL
    ? `<img data-src="${escapeHtml(p.photoURL)}" alt="" loading="lazy" decoding="async">`
    : escapeHtml(initials(p.authorName || 'Student'));

  return `<article class="card post-card" data-post-id="${escapeHtml(p.id || '')}" data-author-id="${escapeHtml(authorUid)}">
    <div class="post-head">
      <a href="${authorHref}" class="avatar" aria-label="${escapeHtml(p.authorName || 'Student profile')}">${avatarInner}</a>
      <div class="post-meta">
        <strong>
          <a href="${authorHref}" class="post-author-link">${escapeHtml(p.authorName || 'Campus Student')}</a>
          ${p.role === 'platformAdmin' ? ` <span class="badge primary">Official</span>` : ''}
        </strong>
        <span>${escapeHtml(p.branch || 'Student')}${p.college ? ` · ${escapeHtml(p.college)}` : ''} · ${timeAgo(p.createdAt)}</span>
      </div>
      ${sameCollege ? '<span class="badge success" style="flex:0 0 auto">Your campus</span>' : ''}
      <button class="btn icon ghost" data-post-menu aria-label="More post actions"><i data-lucide="more-horizontal"></i></button>
    </div>
    <div class="post-text" data-raw="${escapeHtml(p.text || '')}">${linkifyHtml(p.text || '')}</div>
    ${p.imageURL ? `<img class="post-media" data-src="${escapeHtml(p.imageURL)}" alt="Post image" loading="lazy" decoding="async">` : ''}
    <div class="post-reactions" role="group" aria-label="Reactions">
      ${reactionsHtml}
      <span class="reaction-total" ${totalReact > 0 ? '' : 'hidden'}>${totalReact} ${totalReact === 1 ? 'reaction' : 'reactions'}</span>
    </div>
    <div class="post-actions">
      <button class="action" data-comment><i data-lucide="message-circle"></i><span data-comment-count>${Math.max(0, Number(p.comments || 0))}</span></button>
      <button class="action ${reposted ? 'active' : ''}" data-repost><i data-lucide="repeat-2"></i><span>${Math.max(0, Number(p.reposts || 0))}</span></button>
      <button class="action" data-share><i data-lucide="share-2"></i>Share</button>
      <button class="action ${saved ? 'active' : ''}" data-save><i data-lucide="bookmark"></i><span>${saved ? 'Saved' : 'Save'}</span></button>
    </div>
  </article>`;
}

function commentNode(c, depth, currentUid) {
  const indent = depth > 0 ? `style="margin-left:${Math.min(depth, 3) * 24}px"` : '';
  const isMine = currentUid && c.authorId === currentUid;
  const ownActions = isMine
    ? `<button class="muted-link" data-edit-comment="${escapeHtml(c.id)}" style="background:none;border:0;padding:0;cursor:pointer;font:inherit;color:inherit">Edit</button><button class="muted-link" data-delete-comment="${escapeHtml(c.id)}" style="background:none;border:0;padding:0;cursor:pointer;font:inherit;color:var(--danger)">Delete</button>`
    : '';
  const authorHref = c.authorId ? `profile.html?uid=${encodeURIComponent(c.authorId)}` : 'profile.html';

  return `<div class="comment" ${indent} data-comment-id="${escapeHtml(c.id)}" data-raw="${escapeHtml(c.text || '')}">
    <div class="avatar sm">${initials(c.authorName || 'Student')}</div>
    <div style="flex:1;min-width:0">
      <strong><a href="${authorHref}" class="post-author-link">${escapeHtml(c.authorName || 'Student')}</a></strong>
      <div class="comment-text-body">${linkifyHtml(c.text || '')}</div>
      <div class="row small muted" style="gap:10px;flex-wrap:wrap">
        <span>${timeAgo(c.createdAt)}${c.edited ? ' · edited' : ''}</span>
        <button class="muted-link" data-reply-to="${escapeHtml(c.id)}" data-reply-name="${escapeHtml(c.authorName || 'Student')}" style="background:none;border:0;padding:0;cursor:pointer;font:inherit;color:inherit">Reply</button>
        ${ownActions}
      </div>
    </div>
  </div>`;
}

function renderCommentTree(comments, currentUid) {
  const byParent = new Map();
  for (const c of comments) {
    const p = c.parentId || '_root';
    if (!byParent.has(p)) byParent.set(p, []);
    byParent.get(p).push(c);
  }
  let html = '';
  (function walk(parent, depth) {
    for (const c of byParent.get(parent) || []) {
      html += commentNode(c, depth, currentUid);
      walk(c.id, depth + 1);
    }
  })('_root', 0);
  return html;
}

export async function openCommentsModal(postId, { currentUser, profile, onCountDelta } = {}) {
  let commentList = [];
  let lastDoc = null;
  let hasMore = false;
  let loadFailed = false;

  async function fetchPage(cursor = null) {
    const constraints = [
      collection(db, 'posts', postId, 'comments'),
      orderBy('createdAt', 'asc'),
      ...(cursor ? [startAfter(cursor)] : []),
      limit(20)
    ];
    const snap = await getDocs(query(...constraints));
    lastDoc = snap.docs[snap.docs.length - 1] || lastDoc;
    hasMore = snap.docs.length === 20;
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }

  if (db) {
    try {
      commentList = await fetchPage(null);
    } catch {
      loadFailed = true;
    }
  } else {
    loadFailed = true;
  }

  const modal = showModal('Comments', `<div class="comment-list" id="modalCommentList"></div>
    <div id="loadMoreCommentsWrap" style="margin-top:8px" hidden><button type="button" class="btn sm ghost" id="loadMoreCommentsBtn" style="width:100%">Load more comments</button></div>
    <form id="commentForm" class="form" style="margin-top:14px">
      <div id="replyingBanner" class="small muted" hidden style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
        <span></span>
        <button type="button" id="cancelReply" class="muted-link" style="background:none;border:0;cursor:pointer">Cancel</button>
      </div>
      <div class="field">
        <label for="commentText">Add a comment</label>
        <textarea id="commentText" maxlength="800" required placeholder="Write something useful..."></textarea>
      </div>
      <div style="text-align:right">
        <button class="btn primary" type="submit">Comment</button>
      </div>
    </form>`);

  const listEl = modal.querySelector('#modalCommentList');
  const moreWrap = modal.querySelector('#loadMoreCommentsWrap');
  const moreBtn = modal.querySelector('#loadMoreCommentsBtn');

  function paintList() {
    if (!listEl) return;
    if (loadFailed) {
      listEl.innerHTML = '<div class="empty"><i data-lucide="wifi-off"></i><h3>Could not load comments</h3><p>Check connection and try again.</p></div>';
    } else if (!commentList.length) {
      listEl.innerHTML = '<div class="empty"><i data-lucide="message-circle"></i><h3>No comments yet</h3><p>Start the conversation.</p></div>';
    } else {
      listEl.innerHTML = renderCommentTree(commentList, currentUser?.uid);
    }
    if (moreWrap) moreWrap.hidden = !hasMore;
    window.lucide?.createIcons({ root: modal });
  }

  paintList();

  moreBtn?.addEventListener('click', async () => {
    if (!lastDoc) return;
    moreBtn.disabled = true;
    moreBtn.textContent = 'Loading…';
    try {
      const next = await fetchPage(lastDoc);
      commentList = [...commentList, ...next];
      paintList();
    } catch (err) {
      toast(err?.message || 'Could not load more comments.', 'error');
    } finally {
      moreBtn.disabled = false;
      moreBtn.textContent = 'Load more comments';
    }
  });

  let replyTo = null;
  listEl?.addEventListener('click', async (e) => {
    const r = e.target.closest('[data-reply-to]');
    if (r) {
      replyTo = r.dataset.replyTo;
      const banner = modal.querySelector('#replyingBanner');
      if (banner) {
        banner.hidden = false;
        banner.querySelector('span').textContent = `Replying to ${r.dataset.replyName}`;
      }
      modal.querySelector('#commentText')?.focus();
      return;
    }

    const editBtn = e.target.closest('[data-edit-comment]');
    if (editBtn) {
      const row = editBtn.closest('[data-comment-id]');
      const commentId = row.dataset.commentId;
      const textBody = row.querySelector('.comment-text-body');
      const raw = row.dataset.raw || '';
      textBody.innerHTML = `<form class="form" data-inline-edit style="margin-top:4px"><textarea rows="3" maxlength="800" required>${escapeHtml(raw)}</textarea><div class="toolbar" style="justify-content:flex-end;margin-top:6px"><button type="button" class="btn sm" data-cancel-edit>Cancel</button><button type="submit" class="btn sm primary">Save</button></div></form>`;
      row.querySelector('[data-cancel-edit]').addEventListener('click', () => { textBody.innerHTML = linkifyHtml(raw); });
      row.querySelector('[data-inline-edit]').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const newText = ev.currentTarget.querySelector('textarea').value.trim();
        if (!newText) return;
        try {
          await editComment(postId, commentId, newText);
          const item = commentList.find((c) => c.id === commentId);
          if (item) { item.text = newText; item.edited = true; }
          row.dataset.raw = newText;
          textBody.innerHTML = linkifyHtml(newText);
          toast('Comment updated');
        } catch (err) {
          toast(err?.message || 'Could not update comment.', 'error');
        }
      });
      return;
    }

    const delBtn = e.target.closest('[data-delete-comment]');
    if (delBtn) {
      if (!confirm('Delete this comment?')) return;
      const commentId = delBtn.closest('[data-comment-id]').dataset.commentId;
      try {
        await deleteComment(postId, commentId);
        commentList = commentList.filter((c) => c.id !== commentId);
        paintList();
        onCountDelta?.(-1);
        toast('Comment deleted');
      } catch (err) {
        toast(err?.message || 'Could not delete comment.', 'error');
      }
    }
  });

  modal.querySelector('#cancelReply')?.addEventListener('click', () => {
    replyTo = null;
    const b = modal.querySelector('#replyingBanner');
    if (b) b.hidden = true;
  });

  modal.querySelector('#commentForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const commentInput = modal.querySelector('#commentText');
    const textVal = commentInput.value.trim();
    if (!textVal) return;
    const btn = e.currentTarget.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    try {
      if (!db || !currentUser?.uid) throw new Error('Service unavailable.');
      const newId = await addComment(postId, {
        authorId: currentUser.uid,
        authorName: profile?.displayName || 'Student',
        photoURL: profile?.photoURL || '',
        parentId: replyTo || null,
        text: textVal
      });
      commentList.push({
        id: newId,
        authorId: currentUser.uid,
        authorName: profile?.displayName || 'Student',
        parentId: replyTo || null,
        text: textVal,
        createdAt: { toDate: () => new Date() }
      });
      commentInput.value = '';
      replyTo = null;
      const b = modal.querySelector('#replyingBanner');
      if (b) b.hidden = true;
      paintList();
      onCountDelta?.(1);
      toast('Comment added');
    } catch (err) {
      toast(err?.message || 'Could not add comment.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

export async function handlePostCardClick(e, { getPosts, getUser, getProfile, onDelete, onEdit } = {}) {
  const postEl = e.target.closest('[data-post-id]');
  if (!postEl) return false;
  const id = postEl.dataset.postId;
  const currentUser = getUser?.();
  const profile = getProfile?.();
  const posts = getPosts?.() || [];
  const postItem = posts.find((x) => x.id === id);

  if (e.target.closest('[data-react]')) {
    const btn = e.target.closest('[data-react]');
    const type = btn.dataset.react;
    const countEl = btn.querySelector('.reaction-count');
    const totalEl = postEl.querySelector('.reaction-total');
    const prevCount = postItem ? getReactionCount(postItem, type) : Number(countEl?.textContent || 0);
    const wasActive = btn.classList.contains('active');
    const nextActive = !wasActive;
    const nextCount = Math.max(0, prevCount + (nextActive ? 1 : -1));

    const applyUi = (active, count) => {
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
      const lbl = btn.getAttribute('title') || type;
      btn.setAttribute('aria-label', `${lbl} (${count})`);
      if (countEl) countEl.textContent = String(count);
      if (postItem) {
        if (!(postItem._reactions instanceof Set)) postItem._reactions = new Set();
        if (active) postItem._reactions.add(type);
        else postItem._reactions.delete(type);
        setReactionCount(postItem, type, count);
      }
      if (totalEl) {
        const tot = postItem
          ? totalReactions(postItem)
          : [...postEl.querySelectorAll('.reaction-count')].reduce((s, el) => s + Number(el.textContent || 0), 0);
        totalEl.hidden = tot <= 0;
        totalEl.textContent = `${tot} ${tot === 1 ? 'reaction' : 'reactions'}`;
      }
    };

    if (!db || !currentUser?.uid) {
      toast('Please sign in to react.', 'error');
      return true;
    }

    applyUi(nextActive, nextCount);
    if (nextActive) {
      btn.classList.remove('is-popping');
      void btn.offsetWidth;
      btn.classList.add('is-popping');
    }

    togglePostReaction(id, currentUser.uid, type).catch((err) => {
      applyUi(wasActive, prevCount);
      toast(err?.message || 'Could not save reaction.', 'error');
    });
    return true;
  }

  if (e.target.closest('[data-comment]')) {
    openCommentsModal(id, {
      currentUser,
      profile,
      onCountDelta: (delta) => {
        if (postItem) postItem.comments = Math.max(0, Number(postItem.comments || 0) + delta);
        const span = postEl.querySelector('[data-comment-count]');
        if (span) span.textContent = String(Math.max(0, Number(span.textContent || 0) + delta));
      }
    });
    return true;
  }

  if (e.target.closest('[data-repost]')) {
    if (!db || !currentUser?.uid) {
      toast('Please sign in to repost.', 'error');
      return true;
    }
    const btn = e.target.closest('[data-repost]');
    const span = btn.querySelector('span');
    const n = Number(span.textContent || 0);
    const wasActive = btn.classList.contains('active');
    const nextActive = !wasActive;
    btn.classList.toggle('active', nextActive);
    span.textContent = String(Math.max(0, n + (nextActive ? 1 : -1)));
    if (postItem) {
      postItem._reposted = nextActive;
      postItem.reposts = Math.max(0, n + (nextActive ? 1 : -1));
    }

    toggleRepost(id, currentUser.uid, profile?.displayName)
      .then(() => toast(nextActive ? 'Reposted to your profile' : 'Repost removed'))
      .catch((err) => {
        btn.classList.toggle('active', wasActive);
        span.textContent = String(n);
        if (postItem) { postItem._reposted = wasActive; postItem.reposts = n; }
        toast(err?.message || 'Could not save repost.', 'error');
      });
    return true;
  }

  if (e.target.closest('[data-save]')) {
    if (!db || !currentUser?.uid) {
      toast('Please sign in to save posts.', 'error');
      return true;
    }
    const btn = e.target.closest('[data-save]');
    const wasActive = btn.classList.contains('active');
    const nextActive = !wasActive;
    btn.classList.toggle('active', nextActive);
    const sp = btn.querySelector('span');
    if (sp) sp.textContent = nextActive ? 'Saved' : 'Save';
    if (postItem) postItem._saved = nextActive;

    toggleSave(id, currentUser.uid)
      .then(() => toast(nextActive ? 'Post saved' : 'Removed from saved'))
      .catch((err) => {
        btn.classList.toggle('active', wasActive);
        if (sp) sp.textContent = wasActive ? 'Saved' : 'Save';
        if (postItem) postItem._saved = wasActive;
        toast(err?.message || 'Could not save post.', 'error');
      });
    return true;
  }

  if (e.target.closest('[data-share]')) {
    const isGroupPost = Boolean(postItem?.groupId);
    const url = isGroupPost
      ? new URL(`group.html?id=${encodeURIComponent(postItem.groupId)}`, location.href)
      : new URL(`feed.html?post=${encodeURIComponent(id)}`, location.href);
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Campus Connect One', text: 'See this discussion on Campus Connect One', url: url.href });
      } else {
        await navigator.clipboard.writeText(url.href);
        toast('Link copied to clipboard');
      }
    } catch {}
    return true;
  }

  if (e.target.closest('[data-post-menu]')) {
    const isMine = Boolean(postEl.dataset.authorId && currentUser && postEl.dataset.authorId === currentUser.uid);
    const m = showModal('Post actions', `<div class="stack">
      <a class="btn" href="report.html?type=post&targetId=${encodeURIComponent(id)}"><i data-lucide="flag"></i>Report post</a>
      ${isMine ? `<button class="btn" id="editPost"><i data-lucide="pencil"></i>Edit post</button><button class="btn danger" id="deletePost"><i data-lucide="trash-2"></i>Delete post</button>` : ''}
    </div>`);

    m.querySelector('#deletePost')?.addEventListener('click', async () => {
      if (!confirm('Delete this post? This cannot be undone.')) return;
      try {
        await deleteDoc(doc(db, 'posts', id));
        m.remove();
        toast('Post deleted');
        onDelete?.(id);
      } catch (err) {
        toast(err?.message || 'Could not delete post.', 'error');
      }
    });

    m.querySelector('#editPost')?.addEventListener('click', () => {
      m.remove();
      const currentText = postEl.querySelector('.post-text')?.dataset.raw || postEl.querySelector('.post-text')?.textContent || '';
      const em = showModal('Edit post', `<form class="form" id="editPostForm">
        <div class="field"><textarea id="editPostText" rows="6" maxlength="2000" required>${escapeHtml(currentText)}</textarea></div>
        <div id="editPostError" class="small" style="color:var(--danger)"></div>
        <div style="text-align:right"><button class="btn primary" type="submit">Save changes</button></div>
      </form>`);
      em.querySelector('#editPostForm').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const text = em.querySelector('#editPostText').value.trim();
        if (!text) return;
        const btn = ev.currentTarget.querySelector('button[type="submit"]');
        btn.disabled = true;
        try {
          await updateDoc(doc(db, 'posts', id), { text, edited: true, updatedAt: serverTimestamp() });
          if (postItem) postItem.text = text;
          const textNode = postEl.querySelector('.post-text');
          if (textNode) {
            textNode.dataset.raw = text;
            textNode.innerHTML = linkifyHtml(text);
          }
          em.remove();
          toast('Post updated');
          onEdit?.(id, text);
        } catch (err) {
          em.querySelector('#editPostError').textContent = err?.message || 'Could not update post.';
          btn.disabled = false;
        }
      });
    });
    return true;
  }

  return false;
}

export { observeLazyImages };
