import './theme.js';
import { db } from './firebase.js';
import { subscribeAuth, requireAuth, currentUser, currentProfile } from './auth.js';
import { getLatestPosts, getLatestIssues } from './services.js';
import { getMyGroups, getMyEventInterest } from './data-layer.js';
import { $, escapeHtml, initials, timeAgo, formatDateTime } from './utils.js';
import { loadEventPreviewsInto } from './quick-rsvp.js';
import { isPushSupported, isVapidConfigured } from './push.js';

let loadedForUid = null;

function totalPostScore(p) {
  const reactions = Number(p.likes || 0) + Number(p.hearts || 0) + Number(p.fires || 0);
  const comments = Number(p.comments || 0);
  const reposts = Number(p.reposts || 0);
  return reactions + comments * 2 + reposts * 2;
}

function postCard(p) {
  const reactions = Number(p.likes || 0) + Number(p.hearts || 0) + Number(p.fires || 0);
  const authorUid = p.authorId || p.authorUid || '';
  const authorHref = authorUid ? `profile.html?uid=${encodeURIComponent(authorUid)}` : 'profile.html';
  return `<article class="card post-card compact-post">
    <div class="post-head">
      <a href="${authorHref}" class="avatar">${p.photoURL ? `<img src="${escapeHtml(p.photoURL)}" alt="">` : initials(p.authorName)}</a>
      <div class="post-meta">
        <strong><a href="${authorHref}" class="post-author-link">${escapeHtml(p.authorName || 'Campus Student')}</a></strong>
        <span>${escapeHtml(p.branch || 'Student')}${p.college ? ` · ${escapeHtml(p.college)}` : ''} · ${timeAgo(p.createdAt)}</span>
      </div>
    </div>
    <div class="post-text">${escapeHtml(p.text || '')}</div>
    <div class="post-actions">
      <span class="action"><i data-lucide="heart"></i>${reactions}</span>
      <span class="action"><i data-lucide="message-circle"></i>${p.comments || 0}</span>
      <a class="action" href="feed.html?post=${encodeURIComponent(p.id)}">Open discussion <i data-lucide="arrow-up-right"></i></a>
    </div>
  </article>`;
}

function renderNudge(profile) {
  const slot = document.getElementById('homeNudgeSlot');
  if (!slot) return;
  const incompleteProfile = !profile?.bio || !profile?.college || !profile?.branch;
  const canAskPush = isPushSupported() && isVapidConfigured() && Notification.permission === 'default';

  if (incompleteProfile) {
    slot.innerHTML = `<div class="card cc-home-nudge" style="margin-top:16px">
      <div class="split" style="gap:12px;flex-wrap:wrap">
        <div>
          <strong>Complete your profile</strong>
          <div class="small muted">Add your bio and department so classmates and club leads recognize you.</div>
        </div>
        <a class="btn sm primary" href="profile.html">Update profile</a>
      </div>
    </div>`;
    return;
  }
  if (canAskPush) {
    slot.innerHTML = `<div class="card cc-home-nudge" style="margin-top:16px">
      <div class="split" style="gap:12px;flex-wrap:wrap">
        <div>
          <strong>Stay notified</strong>
          <div class="small muted">Enable push alerts for replies, group updates, and campus announcements.</div>
        </div>
        <a class="btn sm" href="settings.html">Notification settings</a>
      </div>
    </div>`;
    return;
  }
  slot.innerHTML = '';
}

export function unmount() {
  loadedForUid = null;
}

export async function load({ force = false } = {}) {
  if (document.body.dataset.page && document.body.dataset.page !== 'home') return;
  const root = $('[data-home-content]');
  if (!root) return;
  const uid = currentUser?.uid || 'anon';
  if (!force && loadedForUid === uid && root.dataset.rendered === '1') return;
  loadedForUid = uid;

  renderNudge(currentProfile);

  const [postsRes, issuesRes, groupsRes, rsvpsRes] = await Promise.all([
    db ? getLatestPosts(30).catch(() => []) : Promise.resolve([]),
    db ? getLatestIssues(3).catch(() => []) : Promise.resolve([]),
    db && currentUser?.uid ? getMyGroups(12).catch(() => []) : Promise.resolve([]),
    db && currentUser?.uid ? getMyEventInterest(12).catch(() => []) : Promise.resolve([])
  ]);

  const nowMs = Date.now();
  const weekAgoMs = nowMs - 7 * 86400 * 1000;
  const weeklyTrending = (postsRes || [])
    .filter((p) => {
      const ms = p.createdAt?.toMillis?.() || new Date(p.createdAt || 0).getTime();
      return ms >= weekAgoMs;
    })
    .sort((a, b) => totalPostScore(b) - totalPostScore(a))
    .slice(0, 4);

  const upcomingRsvps = (rsvpsRes || [])
    .filter((ev) => {
      const ms = ev.date?.toDate ? ev.date.toDate().getTime() : new Date(ev.date || 0).getTime();
      return Number.isFinite(ms) && ms >= nowMs - 3600000;
    })
    .sort((a, b) => {
      const am = a.date?.toDate ? a.date.toDate().getTime() : new Date(a.date || 0).getTime();
      const bm = b.date?.toDate ? b.date.toDate().getTime() : new Date(b.date || 0).getTime();
      return am - bm;
    })
    .slice(0, 4);

  const groupsHtml = `
    <div class="section-title" style="margin-top:20px">
      <div><div class="kicker">Communities</div><h2>Your groups</h2></div>
      <a class="muted-link small" href="grouplist.html">Browse all <i data-lucide="arrow-right"></i></a>
    </div>
    ${groupsRes.length ? `<div class="cc-hscroll-row">
      ${groupsRes.slice(0, 8).map((g) => `
        <a class="card compact-group-card" href="group.html?id=${encodeURIComponent(g.id)}">
          <div class="row" style="gap:10px;align-items:center">
            <div class="group-avatar">${escapeHtml(initials(g.name || 'GP'))}</div>
            <div style="min-width:0">
              <strong class="truncate-line">${escapeHtml(g.name || 'Group')}</strong>
              <div class="small muted">${escapeHtml(g.category || 'Community')} · ${Number(g.memberCount || 0)} members</div>
            </div>
          </div>
        </a>
      `).join('')}
    </div>` : `<div class="card empty">
      <i data-lucide="users-round"></i>
      <h3>No groups joined yet</h3>
      <p class="muted">Join coding clubs, placement circles, or department communities.</p>
      <a class="btn sm primary" href="grouplist.html" style="margin-top:10px">Discover groups</a>
    </div>`}
  `;

  const rsvpsHtml = `
    <div class="section-title" style="margin-top:24px">
      <div><div class="kicker">Your schedule</div><h2>Upcoming events you're interested in</h2></div>
      <a class="muted-link small" href="events.html">See all <i data-lucide="arrow-right"></i></a>
    </div>
    ${upcomingRsvps.length ? `<div class="grid grid-2">
      ${upcomingRsvps.map((ev) => `
        <a class="card compact-post" href="events.html">
          <strong>${escapeHtml(ev.title || 'Event')}</strong>
          <div class="small muted" style="margin-top:4px">${escapeHtml(formatDateTime(ev.date))} · ${escapeHtml(ev.venue || 'Campus')}</div>
        </a>
      `).join('')}
    </div>` : `<div class="card empty">
      <i data-lucide="calendar-days"></i>
      <h3>No upcoming saved events</h3>
      <p class="muted">Mark yourself interested on campus events to track them here.</p>
      <a class="btn sm" href="events.html" style="margin-top:10px">Browse events</a>
    </div>`}
  `;

  const trendingHtml = `
    <div class="section-title" style="margin-top:24px">
      <div><div class="kicker">Community pulse</div><h2>Trending this week</h2></div>
      <a class="muted-link small" href="feed.html">View feed <i data-lucide="arrow-right"></i></a>
    </div>
    ${weeklyTrending.length ? `<div class="stack">${weeklyTrending.map(postCard).join('')}</div>` : `<div class="card empty">
      <i data-lucide="pen-line"></i>
      <h3>No trending posts this week</h3>
      <p class="muted">Start the week's first campus discussion.</p>
      <a class="btn primary sm" href="feed.html?compose=1" style="margin-top:10px">Create post</a>
    </div>`}
  `;

  const issuesHtml = `
    <div class="section-title" style="margin-top:24px">
      <div><div class="kicker">Campus Hub</div><h2>Recent campus issues</h2></div>
      <a class="muted-link small" href="issues.html">View all <i data-lucide="arrow-right"></i></a>
    </div>
    ${issuesRes.length ? `<div class="stack">${issuesRes.map((i) => `
      <a class="card compact-post" href="issues.html">
        <div class="split" style="margin-bottom:4px">
          <strong>${escapeHtml(i.title)}</strong>
          <span class="badge ${i.status === 'Resolved' ? 'success' : i.status === 'In Progress' ? 'warning' : 'primary'}">${escapeHtml(i.status || 'Open')}</span>
        </div>
        <p class="small muted" style="margin:0">${escapeHtml((i.description || '').slice(0, 96))}${(i.description || '').length > 96 ? '…' : ''}</p>
        <div class="toolbar small muted" style="margin-top:8px">
          <span class="badge">${escapeHtml(i.category || 'General')}</span>
          <span>${Number(i.supportCount || 0)} support</span>
        </div>
      </a>
    `).join('')}</div>` : `<div class="card empty">
      <i data-lucide="shield-check"></i>
      <h3>No open issues right now</h3>
      <p class="muted">Everything looks good — or report an anonymous concern anytime.</p>
    </div>`}
  `;

  root.innerHTML = `${groupsHtml}${rsvpsHtml}${trendingHtml}${issuesHtml}`;
  root.dataset.rendered = '1';
  window.lucide?.createIcons({ root });

  loadEventPreviewsInto({
    listSelector: '[data-event-list]',
    mobileSelector: '[data-home-event-mobile]',
    limitCount: 3
  }).catch(() => {});

  import('./dashboard-charts.js').then((m) => m.renderCampusPulseChart()).catch(() => {});
}

subscribeAuth((user, profile) => {
  if (document.body.dataset.page && document.body.dataset.page !== 'home') return;
  if (!requireAuth()) return;
  const hour = new Date().getHours();
  const greetingEl = $('[data-greeting]');
  if (greetingEl) {
    greetingEl.textContent = `Good ${hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'}, ${profile?.displayName?.split(' ')[0] || 'there'}`;
  }
  const subEl = document.getElementById('homeCampusSub');
  if (subEl && profile?.college) {
    subEl.textContent = `What's happening at ${profile.college}`;
  }
  load();
});
