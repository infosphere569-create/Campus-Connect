import './theme.js';
import {
  setUserSuspension,
  setUserRole,
  approveGroup,
  rejectGroup,
  banGroup,
  approveEvent,
  rejectEvent,
  removeEventAdmin,
  removePostAdmin,
  reviewReport,
  reviewGroupRequestAdmin,
  updateIssueStatus,
  sendAnnouncement,
  sendAdminMail,
  refreshDailyPublicStats,
  checkPlatformHealth
} from './admin-control.js';
import { db } from './firebase.js';
import { subscribeAuth, requireAuth, hasRole } from './auth.js';
import {
  addDoc,
  collection,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  where,
  doc
} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';
import {
  $,
  $$,
  escapeHtml,
  formatDateTime,
  timeAgo,
  toast,
  showModal,
  initials,
  getQuery
} from './utils.js';
import {
  getNewsletterSubscribers,
  broadcastNewsletter,
  removeGroupMember,
  updateGroupMemberRole
} from './services.js';
import { isVapidConfigured } from './push.js';
import { renderCampusPulseChart } from './dashboard-charts.js';
import {
  EVENT_TYPES,
  COMMON_VARIABLE_CHIPS,
  createDefaultBlock,
  eventTypeToDefaultBlocks,
  validateMailVariables,
  renderBlocksEmailClient,
  buildSamplePayloads,
  listCustomMailTemplates,
  saveCustomMailTemplate,
  renameCustomMailTemplate,
  deleteCustomMailTemplate,
  listAutoEmailLogs,
  listEmailLogRecipients,
  buildGmailComposeUrl
} from './email-templates.js';

const SECTION_META = {
  dashboard: ['OVERVIEW', 'Dashboard', 'Platform health, items needing review, and recent activity.'],
  reports: ['MODERATION', 'Reports', 'Review flagged posts, groups, and user reports with inline context.'],
  posts: ['MODERATION', 'Posts', 'Browse recent or reported campus posts and moderate violations.'],
  issues: ['MODERATION', 'Campus issues', 'Move anonymous campus issues through the resolution pipeline.'],
  groups: ['COMMUNITY', 'Groups', 'Approve new student communities and manage active directories.'],
  events: ['COMMUNITY', 'Events', 'Publish official events and review student proposals.'],
  requests: ['COMMUNITY', 'Join requests', 'Oversight queue for stalled (>48h) or leaderless group requests.'],
  users: ['PEOPLE', 'Users', 'Search accounts, inspect activity, and enforce suspensions.'],
  roles: ['PEOPLE', 'Roles', 'Assign moderator and platform admin privileges.'],
  announcements: ['COMMUNICATION', 'Announcements', 'Send targeted in-app, push, and optional email notices.'],
  'mail-studio': ['COMMUNICATION', 'Mail Studio', 'Compose block-based emails, manage templates, and send segments.'],
  newsletter: ['COMMUNICATION', 'Newsletter', 'View confirmed subscribers and publish email digests.'],
  'email-log': ['COMMUNICATION', 'Email log', 'Inspect delivery batches, recipient errors, and retry failures.'],
  audit: ['SYSTEM', 'Audit log', 'Immutable record of administrative and moderation actions.'],
  health: ['SYSTEM', 'Platform health', 'Cloud Functions, SMTP, Web Push, and daily stats diagnostics.']
};

const PLATFORM_ADMIN_ONLY = new Set(['roles', 'health']);
const SECTION_STORAGE_KEY = 'cc-admin-section';

let adminProfile = null;
let loadedForUid = null;
let activeSection = 'dashboard';

let rawReports = [];
let reportsCursor = null;
let selectedReportIds = new Set();

let rawPosts = [];
let postsCursor = null;
let selectedPostIds = new Set();

let rawUsers = [];
let userCursor = null;
let rawGroups = [];
let rawIssues = [];
let rawAuditLogs = [];
let allEmailLogs = [];

let studioState = {
  templateKey: 'announcement',
  customTemplateId: '',
  templateName: 'Campus Announcement',
  subject: EVENT_TYPES.announcement.defaultSubject,
  preheader: '',
  supportsUnsubscribe: true,
  blocks: eventTypeToDefaultBlocks('announcement'),
  vars: { ...buildSamplePayloads().announcement },
  customTemplates: [],
  recipientMode: 'single',
  segment: 'newsletter_active',
  previewMode: 'html',
  mobilePreview: false,
  lastFocusedInput: null,
  rendered: null
};

const PLAIN_AUDIT_LABELS = {
  update_issue_status: 'Updated campus issue',
  suspend_user: 'Suspended account',
  reactivate_user: 'Reactivated account',
  set_user_role: 'Changed user role',
  approve_group: 'Approved community',
  reject_group: 'Rejected community',
  ban_group: 'Banned community',
  unban_group: 'Unbanned community',
  approve_event: 'Approved event',
  reject_event: 'Rejected event',
  remove_event: 'Removed event',
  remove_post: 'Removed post',
  review_report: 'Reviewed report',
  group_request_approved: 'Approved join request',
  group_request_rejected: 'Declined join request',
  remove_group_member: 'Removed group member',
  update_group_member_role: 'Changed group member role',
  send_announcement: 'Published announcement',
  send_admin_mail: 'Sent Mail Studio batch'
};

function errorBox(msg) {
  return `<div class="card empty"><i data-lucide="alert-triangle"></i><h3>Could not load data</h3><p class="muted">${escapeHtml(msg || 'Please try again.')}</p></div>`;
}

function errorRow(cols, msg) {
  return `<tr><td colspan="${cols}" class="muted">${escapeHtml(msg || 'Could not load records.')}</td></tr>`;
}

function animateCount(el, target) {
  if (!el) return;
  const num = Number(target);
  if (!Number.isFinite(num)) {
    el.textContent = target;
    return;
  }
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || num === 0) {
    el.textContent = String(num);
    return;
  }
  const start = performance.now();
  const dur = 360;
  const step = (now) => {
    const t = Math.min(1, (now - start) / dur);
    el.textContent = String(Math.round(num * (1 - Math.pow(1 - t, 3))));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function confirmModal({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const back = showModal(
      title,
      `<div class="stack" style="gap:14px">
        <p style="margin:0">${escapeHtml(message)}</p>
        <div class="toolbar" style="justify-content:flex-end">
          <button type="button" class="btn sm" data-cancel>Cancel</button>
          <button type="button" class="btn sm ${danger ? 'danger' : 'primary'}" data-confirm>${escapeHtml(confirmLabel)}</button>
        </div>
      </div>`
    );
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      back.remove();
      resolve(val);
    };
    back.querySelector('[data-confirm]')?.addEventListener('click', () => finish(true));
    back.querySelector('[data-cancel]')?.addEventListener('click', () => finish(false));
    back.querySelector('[data-close]')?.addEventListener('click', () => finish(false));
  });
}

function resolveInitialSection() {
  const hash = (location.hash || '').replace(/^#/, '').trim();
  const qs = getQuery('section') || '';
  let saved = '';
  try { saved = localStorage.getItem(SECTION_STORAGE_KEY) || ''; } catch {}
  const cand = hash || qs || saved || 'dashboard';
  if (!SECTION_META[cand]) return 'dashboard';
  if (PLATFORM_ADMIN_ONLY.has(cand) && !hasRole('platformAdmin')) return 'dashboard';
  return cand;
}

function switchSection(sectionName, updateUrl = true) {
  let target = SECTION_META[sectionName] ? sectionName : 'dashboard';
  if (PLATFORM_ADMIN_ONLY.has(target) && !hasRole('platformAdmin')) {
    toast('Platform admin access is required for that section.', 'warning');
    target = 'dashboard';
  }
  activeSection = target;
  try { localStorage.setItem(SECTION_STORAGE_KEY, target); } catch {}
  if (updateUrl && location.hash !== `#${target}`) {
    history.pushState({ section: target }, '', `#${target}`);
  }

  const [kicker, title, sub] = SECTION_META[target];
  if ($('#adminSectionKicker')) $('#adminSectionKicker').textContent = kicker;
  if ($('#adminSectionTitle')) $('#adminSectionTitle').textContent = title;
  if ($('#adminSectionSubtitle')) $('#adminSectionSubtitle').textContent = sub;

  $$('.admin-panel[data-admin-section]').forEach((p) => {
    p.classList.toggle('active', p.dataset.adminSection === target);
  });

  window.dispatchEvent(new CustomEvent('cc:admin-section', { detail: { section: target } }));
  loadSection(target);
}

function loadSection(section) {
  switch (section) {
    case 'dashboard': loadDashboard(); break;
    case 'reports': loadReports(true); break;
    case 'posts': loadPosts(true); break;
    case 'issues': loadIssues(); break;
    case 'groups': loadGroups(); loadGroupsTable(); break;
    case 'events': loadEvents(); break;
    case 'requests': loadGroupRequestsOversight(); break;
    case 'users': loadUsers(true); break;
    case 'roles': loadRolesDirectory(); break;
    case 'announcements': loadAnnouncementsSection(); break;
    case 'mail-studio': initMailStudio(); break;
    case 'newsletter': loadNewsletter(); break;
    case 'email-log': loadEmailLogsSection(); break;
    case 'audit': loadAuditSection(); break;
    case 'health': loadHealthSection(); break;
  }
}

async function countCol(colName, q) {
  if (!db) return '—';
  try {
    return (await getCountFromServer(q || collection(db, colName))).data().count;
  } catch {
    return '—';
  }
}

/* =====================================================================
   DASHBOARD
   ===================================================================== */
async function loadDashboard() {
  if (!db) return;

  // 1. Needs attention queue + KPIs + 7-day deltas + recent audit + system chips
  const threeDaysAgo = new Timestamp(Math.floor((Date.now() - 3 * 86400 * 1000) / 1000), 0);
  const [
    pendingGroupsCount,
    pendingEventsCount,
    openReportsCount,
    staleIssuesCount,
    usersCount,
    postsCount,
    groupsCount,
    eventsCount,
    activeIssuesCount,
    dailySnap,
    auditSnap
  ] = await Promise.all([
    countCol('groups', query(collection(db, 'groups'), where('status', '==', 'pending'))),
    countCol('events', query(collection(db, 'events'), where('status', '==', 'pending'))),
    countCol('reports', query(collection(db, 'reports'), where('status', '==', 'pending'))),
    countCol('issues', query(collection(db, 'issues'), where('status', '==', 'Open'), where('createdAt', '<=', threeDaysAgo))),
    countCol('users'),
    countCol('posts'),
    countCol('groups'),
    countCol('events'),
    countCol('issues', query(collection(db, 'issues'), where('status', 'in', ['Open', 'Under Review', 'In Progress']))),
    getDocs(query(collection(db, 'publicStats', 'daily', 'days'), orderBy('date', 'desc'), limit(7))).catch(() => null),
    getDocs(query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(10))).catch(() => null)
  ]);

  // Needs attention cards
  const attnItems = [
    { key: 'groups', label: 'Pending groups', count: pendingGroupsCount, section: 'groups', icon: 'users-round' },
    { key: 'events', label: 'Pending events', count: pendingEventsCount, section: 'events', icon: 'calendar-days' },
    { key: 'reports', label: 'Open reports', count: openReportsCount, section: 'reports', icon: 'flag' },
    { key: 'issues', label: 'Issues open > 3d', count: staleIssuesCount, section: 'issues', icon: 'shield-alert' }
  ].filter((x) => Number(x.count || 0) > 0);

  const attnGrid = $('#needsAttentionGrid');
  const totalAttn = attnItems.reduce((acc, x) => acc + Number(x.count || 0), 0);
  if ($('#attentionTotalLabel')) {
    $('#attentionTotalLabel').textContent = totalAttn ? `${totalAttn} item(s) waiting` : 'All clear';
  }
  if (attnGrid) {
    if (!attnItems.length) {
      attnGrid.innerHTML = `<div class="empty" style="grid-column:1/-1;padding:18px"><i data-lucide="check-circle-2"></i><h3>Nothing needs review</h3><p class="small muted">Pending groups, events, reports, and overdue issues are clear.</p></div>`;
    } else {
      attnGrid.innerHTML = attnItems.map((item) => `
        <div class="cc-attention-card">
          <div>
            <div class="small muted"><i data-lucide="${item.icon}"></i> ${escapeHtml(item.label)}</div>
            <strong>${escapeHtml(String(item.count))}</strong>
          </div>
          <button type="button" class="btn sm primary" data-admin-jump="${item.section}">Review</button>
        </div>
      `).join('');
    }
    window.lucide?.createIcons({ root: attnGrid });
  }

  // Compute 7d deltas from daily stats
  let weeklyPosts = 0;
  let weeklyIssues = 0;
  let weeklyUsers = 0;
  let lastStatsDate = '';
  if (dailySnap && !dailySnap.empty) {
    const days = dailySnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    lastStatsDate = days[0]?.date || days[0]?.id || '';
    days.forEach((d) => {
      weeklyPosts += Number(d.posts || 0);
      weeklyIssues += Number(d.issues || 0);
      weeklyUsers += Number(d.newUsers || 0);
    });
  }

  const statValues = {
    users: [usersCount, weeklyUsers ? `+${weeklyUsers} (7d)` : ''],
    posts: [postsCount, weeklyPosts ? `+${weeklyPosts} (7d)` : ''],
    groups: [groupsCount, pendingGroupsCount > 0 ? `${pendingGroupsCount} pending` : ''],
    events: [eventsCount, pendingEventsCount > 0 ? `${pendingEventsCount} pending` : ''],
    reports: [openReportsCount, 'Open queue'],
    issues: [activeIssuesCount, weeklyIssues ? `+${weeklyIssues} logged (7d)` : '']
  };
  Object.entries(statValues).forEach(([key, [val, delta]]) => {
    animateCount($(`[data-stat="${key}"]`), val);
    const dEl = $(`[data-delta="${key}"]`);
    if (dEl) dEl.textContent = delta;
  });

  // Campus Pulse chart
  renderCampusPulseChart();

  // Recent Audit Log
  const auditBox = $('#dashRecentAudit');
  if (auditBox) {
    const entries = auditSnap ? auditSnap.docs.map((d) => ({ id: d.id, ...d.data() })) : [];
    auditBox.innerHTML = entries.length
      ? entries.map((a) => `
          <div class="cc-audit-mini">
            <div>
              <strong>${escapeHtml(a.actorName || 'Admin')}</strong>
              <span class="small muted">${escapeHtml(PLAIN_AUDIT_LABELS[a.action] || a.action || 'Action')}</span>
              ${a.summary ? `<div class="small muted">${escapeHtml(a.summary)}</div>` : ''}
            </div>
            <span class="small muted">${timeAgo(a.createdAt)}</span>
          </div>
        `).join('')
      : '<div class="small muted">No recent activity logged yet.</div>';
  }

  // System status chips
  const chipsEl = $('#dashSystemChips');
  if (chipsEl) {
    let fnOk = false;
    let smtpOk = false;
    try {
      const h = await checkPlatformHealth();
      fnOk = Boolean(h?.ok);
      smtpOk = Boolean(h?.smtpConfigured);
    } catch {}
    const pushOk = isVapidConfigured();
    chipsEl.innerHTML = `
      <span class="badge ${fnOk ? 'success' : 'danger'}"><i data-lucide="server"></i> Functions: ${fnOk ? 'Connected' : 'Unreachable'}</span>
      <span class="badge ${smtpOk ? 'success' : 'warning'}"><i data-lucide="mail"></i> SMTP: ${smtpOk ? 'Configured' : 'Check env/secret'}</span>
      <span class="badge ${pushOk ? 'success' : 'warning'}"><i data-lucide="bell"></i> Push VAPID: ${pushOk ? 'Configured' : 'Placeholder key'}</span>
      <span class="badge"><i data-lucide="bar-chart-3"></i> Last stats: ${escapeHtml(lastStatsDate || 'Not yet run')}</span>
    `;
    window.lucide?.createIcons({ root: chipsEl });
  }
}

/* =====================================================================
   REPORTS (INLINE REPORTED PREVIEW + BULK ACTIONS)
   ===================================================================== */
async function hydrateReportTargets(reports) {
  const uniqueTargets = new Map();
  reports.forEach((r) => {
    if (r.type && r.targetId) uniqueTargets.set(`${r.type}:${r.targetId}`, { type: r.type, id: r.targetId });
  });
  const cache = new Map();
  await Promise.all(
    Array.from(uniqueTargets.entries()).map(async ([k, refInfo]) => {
      try {
        const col = refInfo.type === 'post' ? 'posts'
          : refInfo.type === 'group' ? 'groups'
            : refInfo.type === 'event' ? 'events'
              : refInfo.type === 'issue' ? 'issues'
                : refInfo.type === 'profile' ? 'users' : '';
        if (!col) return;
        const s = await getDoc(doc(db, col, refInfo.id));
        if (s.exists()) cache.set(k, { id: s.id, ...s.data() });
      } catch {}
    })
  );
  reports.forEach((r) => {
    r._target = cache.get(`${r.type}:${r.targetId}`) || null;
  });
}

async function loadReports(reset = true) {
  const tbody = $('[data-report-rows]');
  const moreBtn = $('#loadMoreReportsBtn');
  if (reset) {
    reportsCursor = null;
    rawReports = [];
    selectedReportIds.clear();
    updateReportBulkBar();
    if (tbody) tbody.innerHTML = '<tr><td colspan="6" class="muted">Loading reports…</td></tr>';
  }
  try {
    const constraints = [collection(db, 'reports'), orderBy('createdAt', 'desc'), limit(25)];
    if (reportsCursor) constraints.splice(1, 0, startAfter(reportsCursor));
    const snap = await getDocs(query(...constraints));
    reportsCursor = snap.docs.at(-1) || reportsCursor;
    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    await hydrateReportTargets(rows);
    rawReports = reset ? rows : rawReports.concat(rows);
    renderReports();
    if (moreBtn) moreBtn.hidden = rows.length < 25;
  } catch (e) {
    if (tbody) tbody.innerHTML = errorRow(6, e?.message || 'Could not load reports.');
    if (moreBtn) moreBtn.hidden = true;
  }
}

function targetSnippetHtml(r) {
  const t = r._target;
  const openUrl = r.type === 'post' ? `feed.html?post=${encodeURIComponent(r.targetId || '')}`
    : r.type === 'group' ? `group.html?id=${encodeURIComponent(r.targetId || '')}`
      : r.type === 'event' ? `events.html`
        : r.type === 'issue' ? `issues.html`
          : r.type === 'profile' ? `profile.html?uid=${encodeURIComponent(r.targetId || '')}`
            : '';

  let preview = '<span class="small muted">Target deleted or unavailable</span>';
  if (t) {
    const title = t.text || t.name || t.title || t.displayName || r.targetId;
    const extraCount = Number(t.reportCount || 0) > 1 ? `<span class="badge danger">${t.reportCount} reports</span>` : '';
    preview = `
      <div style="max-width:280px">
        <div class="small" style="font-weight:600;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical">${escapeHtml(String(title).slice(0, 140))}</div>
        ${t.imageURL ? `<img src="${escapeHtml(t.imageURL)}" alt="" style="width:52px;height:36px;object-fit:cover;border-radius:6px;margin-top:4px">` : ''}
        <div class="toolbar" style="margin-top:4px">${extraCount}${openUrl ? `<a class="small" href="${openUrl}" style="color:var(--primary)">Open</a>` : ''}</div>
      </div>`;
  } else if (openUrl && r.targetId) {
    preview = `<div class="small muted">Removed or missing (${escapeHtml(r.targetId)})</div>`;
  }
  return `<div class="stack" style="gap:4px"><span class="badge primary">${escapeHtml(r.type || 'content')}</span>${preview}</div>`;
}

function renderReports() {
  const filter = $('#reportFilterChips .chip.active')?.dataset.reportFilter || 'all';
  const term = ($('#reportSearchInput')?.value || '').trim().toLowerCase();
  const filtered = rawReports.filter((r) => {
    const okStatus = filter === 'all' || (r.status || 'pending') === filter;
    const okTerm = !term
      || (r.reason || '').toLowerCase().includes(term)
      || (r.description || '').toLowerCase().includes(term)
      || (r.targetId || '').toLowerCase().includes(term);
    return okStatus && okTerm;
  });

  const tbody = $('[data-report-rows]');
  if (!tbody) return;
  tbody.innerHTML = filtered.length
    ? filtered.map((r) => `
      <tr>
        <td data-label="Select"><input type="checkbox" data-report-check="${escapeHtml(r.id)}" ${selectedReportIds.has(r.id) ? 'checked' : ''} aria-label="Select report"></td>
        <td data-label="Content">${targetSnippetHtml(r)}</td>
        <td data-label="Reason">
          <strong>${escapeHtml(r.reason || 'Reported')}</strong>
          ${r.description ? `<div class="small muted">${escapeHtml(String(r.description).slice(0, 120))}</div>` : ''}
        </td>
        <td data-label="Status"><span class="badge ${r.status === 'resolved' ? 'success' : r.status === 'dismissed' ? 'muted' : 'warning'}">${escapeHtml(r.status || 'pending')}</span></td>
        <td data-label="Submitted" class="small muted">${formatDateTime(r.createdAt)}</td>
        <td data-label="Actions"><button type="button" class="btn sm" data-review-report="${escapeHtml(r.id)}"><i data-lucide="shield-check"></i>Review</button></td>
      </tr>
    `).join('')
    : '<tr><td colspan="6" class="muted">No reports match this filter.</td></tr>';
  window.lucide?.createIcons({ root: tbody });
}

function updateReportBulkBar() {
  const bar = $('#reportBulkBar');
  if (!bar) return;
  const n = selectedReportIds.size;
  bar.hidden = n === 0;
  if ($('#reportSelectedCount')) $('#reportSelectedCount').textContent = String(n);
}

async function openReportReviewModal(id) {
  const rep = rawReports.find((r) => r.id === id) || {};
  const back = showModal(
    'Review Report',
    `<form class="form" id="reportReviewForm">
      <div class="notice small">${escapeHtml(rep.reason || 'Report')} — ${escapeHtml(rep.type || 'content')} (${escapeHtml(rep.targetId || '—')})</div>
      <div class="grid grid-2">
        <div class="field">
          <label>Decision</label>
          <select name="status">
            <option value="resolved">Resolved</option>
            <option value="reviewed">Reviewed</option>
            <option value="dismissed">Dismissed</option>
          </select>
        </div>
        <div class="field">
          <label>Enforcement action</label>
          <select name="action">
            <option value="none">No content action</option>
            <option value="remove_content">Remove reported content</option>
            <option value="warn_user">Send warning to author</option>
            <option value="suspend_user">Suspend author account</option>
          </select>
        </div>
      </div>
      <div class="field">
        <label>Internal moderator note</label>
        <textarea name="note" maxlength="500" placeholder="Reason or audit note…">${escapeHtml(rep.moderatorNote || '')}</textarea>
      </div>
      <div id="reviewError" class="small" style="color:var(--danger)"></div>
      <div class="toolbar" style="justify-content:flex-end">
        <button type="button" class="btn sm" data-close>Cancel</button>
        <button type="submit" class="btn sm primary">Save review</button>
      </div>
    </form>`
  );

  back.querySelector('#reportReviewForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.currentTarget.querySelector('button[type="submit"]');
    const errEl = back.querySelector('#reviewError');
    btn.disabled = true;
    if (errEl) errEl.textContent = '';
    try {
      const fd = new FormData(e.currentTarget);
      await reviewReport({
        reportId: id,
        status: String(fd.get('status')),
        action: String(fd.get('action') || 'none'),
        note: String(fd.get('note') || '')
      });
      back.remove();
      toast('Report reviewed.');
      loadReports(true);
    } catch (err) {
      btn.disabled = false;
      if (errEl) errEl.textContent = err?.message || 'Could not review report.';
    }
  });
}

/* =====================================================================
   POSTS MODERATION
   ===================================================================== */
async function loadPosts(reset = true) {
  const box = $('[data-admin-posts]');
  const moreBtn = $('#loadMorePostsBtn');
  if (reset) {
    postsCursor = null;
    rawPosts = [];
    selectedPostIds.clear();
    updatePostBulkBar();
    if (box) box.innerHTML = '<div class="skeleton" style="height:100px"></div>';
  }
  try {
    const constraints = [collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(25)];
    if (postsCursor) constraints.splice(1, 0, startAfter(postsCursor));
    const snap = await getDocs(query(...constraints));
    postsCursor = snap.docs.at(-1) || postsCursor;
    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    rawPosts = reset ? rows : rawPosts.concat(rows);
    renderPosts();
    if (moreBtn) moreBtn.hidden = rows.length < 25;
  } catch (e) {
    if (box) box.innerHTML = errorBox(e?.message || 'Could not load posts.');
    if (moreBtn) moreBtn.hidden = true;
  }
}

function renderPosts() {
  const box = $('[data-admin-posts]');
  if (!box) return;
  const filter = $('#postFilterChips .chip.active')?.dataset.postFilter || 'all';
  const term = ($('#postSearchInput')?.value || '').trim().toLowerCase();
  const rows = rawPosts.filter((p) => {
    const okFlag = filter !== 'reported' || Number(p.reportCount || 0) > 0;
    const okTerm = !term || (p.text || '').toLowerCase().includes(term) || (p.authorName || '').toLowerCase().includes(term);
    return okFlag && okTerm;
  });

  box.innerHTML = rows.length
    ? rows.map((p) => `
      <article class="card" style="padding:16px" data-admin-post="${escapeHtml(p.id)}">
        <div class="split" style="align-items:flex-start;gap:12px">
          <div style="display:flex;gap:10px;align-items:flex-start;min-width:0">
            <input type="checkbox" data-post-check="${escapeHtml(p.id)}" ${selectedPostIds.has(p.id) ? 'checked' : ''} aria-label="Select post">
            <div style="min-width:0">
              <div class="row small muted" style="gap:6px">
                <strong style="color:var(--text)">${escapeHtml(p.authorName || 'Student')}</strong>
                <span>· ${timeAgo(p.createdAt)}</span>
                ${Number(p.reportCount || 0) > 0 ? `<span class="badge danger">${p.reportCount} report(s)</span>` : ''}
              </div>
              <p style="margin:6px 0">${escapeHtml((p.text || '').slice(0, 260))}${(p.text || '').length > 260 ? '…' : ''}</p>
              ${p.imageURL ? `<img src="${escapeHtml(p.imageURL)}" alt="" style="max-width:150px;max-height:96px;object-fit:cover;border-radius:8px;margin-bottom:6px">` : ''}
              <div class="small muted">${Number(p.likes || 0) + Number(p.hearts || 0) + Number(p.fires || 0)} reactions · ${Number(p.comments || 0)} comments</div>
            </div>
          </div>
          <div class="toolbar">
            <a class="btn sm" href="feed.html?post=${encodeURIComponent(p.id)}"><i data-lucide="eye"></i>View</a>
            <button type="button" class="btn sm danger" data-remove-post="${escapeHtml(p.id)}"><i data-lucide="trash-2"></i>Remove</button>
          </div>
        </div>
      </article>
    `).join('')
    : '<div class="card empty"><i data-lucide="file-text"></i><h3>No posts found</h3></div>';
  window.lucide?.createIcons({ root: box });
}

function updatePostBulkBar() {
  const bar = $('#postBulkBar');
  if (!bar) return;
  const n = selectedPostIds.size;
  bar.hidden = n === 0;
  if ($('#postSelectedCount')) $('#postSelectedCount').textContent = String(n);
}

/* =====================================================================
   CAMPUS ISSUES (4-STAGE PIPELINE, NO DOUBLE CLIENT EMAIL)
   ===================================================================== */
async function loadIssues() {
  const box = $('[data-admin-issues]');
  if (!box) return;
  try {
    const snap = await getDocs(query(collection(db, 'issues'), orderBy('createdAt', 'desc'), limit(40)));
    rawIssues = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderIssues();
  } catch (e) {
    box.innerHTML = errorBox(e?.message || 'Could not load issues.');
  }
}

function renderIssues() {
  const box = $('[data-admin-issues]');
  if (!box) return;
  const filter = $('#issueStatusFilter')?.value || 'all';
  const term = ($('#issueSearchInput')?.value || '').trim().toLowerCase();
  const rows = rawIssues.filter((i) => {
    const okSt = filter === 'all' || (i.status || 'Open') === filter;
    const okTerm = !term || (i.title || '').toLowerCase().includes(term) || (i.category || '').toLowerCase().includes(term) || (i.location || '').toLowerCase().includes(term);
    return okSt && okTerm;
  });
  const stages = ['Open', 'Under Review', 'In Progress', 'Resolved'];

  box.innerHTML = rows.length
    ? rows.map((d) => {
        const cur = d.status || 'Open';
        return `<article class="card stack" style="padding:16px">
          <div class="split" style="align-items:flex-start;flex-wrap:wrap;gap:10px">
            <div>
              <div class="row" style="gap:8px;margin-bottom:6px">
                <span class="badge primary"><i data-lucide="shield-check"></i> Anonymous</span>
                <span class="badge ${cur === 'Resolved' ? 'success' : cur === 'In Progress' || cur === 'Under Review' ? 'warning' : ''}">${escapeHtml(cur)}</span>
                <span class="badge">${escapeHtml(d.category || 'Other')}</span>
              </div>
              <strong>${escapeHtml(d.title || 'Untitled issue')}</strong>
              <p class="small muted" style="margin:6px 0">${escapeHtml(d.description || '')}</p>
              <div class="small muted">${Number(d.supportCount || 0)} supports · ${escapeHtml(d.location || 'Campus')} · ${formatDateTime(d.createdAt)}</div>
            </div>
            <button type="button" class="btn sm" data-admin-issue="${escapeHtml(d.id)}"><i data-lucide="message-square-reply"></i>Public response</button>
          </div>
          <div class="cc-stage-bar" role="group" aria-label="Issue status stage">
            ${stages.map((st) => `
              <button type="button" class="cc-stage-btn ${cur === st ? 'active' : ''}" data-issue-stage="${escapeHtml(st)}" data-issue-id="${escapeHtml(d.id)}">${escapeHtml(st)}</button>
            `).join('')}
          </div>
          ${d.adminResponse ? `<div class="notice small"><strong>Public response:</strong> ${escapeHtml(d.adminResponse)}</div>` : ''}
        </article>`;
      }).join('')
    : '<div class="card empty"><i data-lucide="shield-alert"></i><h3>No matching issues</h3></div>';
  window.lucide?.createIcons({ root: box });
}

function openIssueResponseModal(id) {
  const existing = rawIssues.find((x) => x.id === id) || {};
  const back = showModal(
    'Update Campus Issue',
    `<form class="form" id="issueUpdateForm">
      <div class="field">
        <label>Status</label>
        <select name="status">
          ${['Open', 'Under Review', 'In Progress', 'Resolved', 'Closed'].map((s) => `<option value="${s}" ${(existing.status || 'Open') === s ? 'selected' : ''}>${s}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label>Official Public Response</label>
        <textarea name="adminResponse" maxlength="1000" placeholder="Share progress with campus students…">${escapeHtml(existing.adminResponse || '')}</textarea>
      </div>
      <div class="small muted">The server automatically notifies and emails the private reporter when saved.</div>
      <div id="issueErr" class="small" style="color:var(--danger)"></div>
      <div class="toolbar" style="justify-content:flex-end">
        <button type="button" class="btn sm" data-close>Cancel</button>
        <button type="submit" class="btn sm primary">Save update</button>
      </div>
    </form>`
  );
  back.querySelector('#issueUpdateForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.currentTarget.querySelector('button[type="submit"]');
    const errEl = back.querySelector('#issueErr');
    btn.disabled = true;
    try {
      const fd = new FormData(e.currentTarget);
      await updateIssueStatus({
        issueId: id,
        status: String(fd.get('status')),
        adminResponse: String(fd.get('adminResponse') || '')
      });
      back.remove();
      toast('Issue updated.');
      loadIssues();
    } catch (err) {
      btn.disabled = false;
      if (errEl) errEl.textContent = err?.message || 'Could not update issue.';
    }
  });
}

/* =====================================================================
   GROUPS & MEMBERS & REQUESTS OVERSIGHT
   ===================================================================== */
async function loadGroups() {
  const box = $('[data-pending-groups]');
  if (!box) return;
  try {
    const snap = await getDocs(query(collection(db, 'groups'), where('status', '==', 'pending'), orderBy('createdAt', 'desc'), limit(25)));
    const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const badge = $('#badgePendingGroups');
    if (badge) { badge.textContent = String(items.length); badge.hidden = items.length === 0; }
    box.innerHTML = items.length
      ? items.map((g) => `
          <div class="moderation-item">
            <div>
              <strong>${escapeHtml(g.name || 'Community')}</strong>
              <div class="small muted">${escapeHtml(g.category || 'General')} · Leader: ${escapeHtml(g.leaderName || g.createdBy || 'Student')} · ${formatDateTime(g.createdAt)}</div>
              <p class="small muted">${escapeHtml(g.description || '')}</p>
            </div>
            <div class="toolbar">
              <a class="btn sm" href="group.html?id=${encodeURIComponent(g.id)}">View</a>
              <button type="button" class="btn sm primary" data-approve-group="${escapeHtml(g.id)}">Approve</button>
              <button type="button" class="btn sm danger" data-reject-group="${escapeHtml(g.id)}">Reject</button>
            </div>
          </div>
        `).join('')
      : '<div class="empty"><i data-lucide="check-circle-2"></i><h3>No communities awaiting approval</h3></div>';
    window.lucide?.createIcons({ root: box });
  } catch (e) {
    box.innerHTML = errorBox(e?.message || 'Could not load pending groups.');
  }
}

async function loadGroupsTable() {
  const tbody = $('[data-group-rows]');
  try {
    const snap = await getDocs(query(collection(db, 'groups'), orderBy('createdAt', 'desc'), limit(80)));
    rawGroups = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderGroupsTable();
  } catch (e) {
    if (tbody) tbody.innerHTML = errorRow(6, e?.message || 'Could not load communities.');
  }
}

function renderGroupsTable() {
  const tbody = $('[data-group-rows]');
  if (!tbody) return;
  const term = ($('#groupSearchInput')?.value || '').trim().toLowerCase();
  const statusF = $('#groupStatusFilter')?.value || 'all';
  const rows = rawGroups.filter((g) => {
    const okSt = statusF === 'all' || (g.status || 'pending') === statusF;
    const okTerm = !term || (g.name || '').toLowerCase().includes(term) || (g.leaderName || '').toLowerCase().includes(term) || (g.category || '').toLowerCase().includes(term);
    return okSt && okTerm;
  });

  tbody.innerHTML = rows.length
    ? rows.map((g) => `
      <tr>
        <td data-label="Community"><strong>${escapeHtml(g.name || 'Untitled')}</strong></td>
        <td data-label="Leader" class="small muted">${escapeHtml(g.leaderName || g.createdBy || '—')}</td>
        <td data-label="Category"><span class="badge">${escapeHtml(g.category || 'General')}</span></td>
        <td data-label="Members">${Number(g.memberCount || 0)}</td>
        <td data-label="Status"><span class="badge ${g.status === 'approved' ? 'success' : g.status === 'rejected' || g.status === 'banned' ? 'danger' : 'warning'}">${escapeHtml(g.status || 'pending')}</span></td>
        <td data-label="Actions">
          <div class="toolbar">
            <a class="btn sm" href="group.html?id=${encodeURIComponent(g.id)}">Open</a>
            <button type="button" class="btn sm" data-manage-members="${escapeHtml(g.id)}">Members</button>
            ${g.status === 'pending'
              ? `<button type="button" class="btn sm primary" data-approve-group="${escapeHtml(g.id)}">Approve</button><button type="button" class="btn sm danger" data-reject-group="${escapeHtml(g.id)}">Reject</button>`
              : g.status === 'banned'
                ? `<button type="button" class="btn sm primary" data-unban-group="${escapeHtml(g.id)}">Unban</button>`
                : `<button type="button" class="btn sm danger" data-ban-group="${escapeHtml(g.id)}">Ban</button>`}
          </div>
        </td>
      </tr>
    `).join('')
    : '<tr><td colspan="6" class="muted">No communities match this filter.</td></tr>';
}

async function openManageMembersModal(groupId) {
  const g = rawGroups.find((x) => x.id === groupId);
  const back = showModal(
    `Members · ${g?.name || 'Community'}`,
    '<div class="stack" id="adminMemberList"><div class="skeleton" style="height:60px"></div></div>'
  );
  const box = back.querySelector('#adminMemberList');
  const reload = async () => {
    try {
      const snap = await getDocs(query(collection(db, 'groupMembers'), where('groupId', '==', groupId), limit(60)));
      if (snap.empty) {
        box.innerHTML = '<div class="empty"><h3>No members yet</h3></div>';
        return;
      }
      box.innerHTML = snap.docs.map((d) => {
        const m = d.data();
        const isCreator = g?.createdBy && g.createdBy === m.uid;
        return `<div class="moderation-item">
          <div>
            <strong>${escapeHtml(m.displayName || m.uid)}</strong> ${isCreator ? '<span class="badge primary">Leader</span>' : ''}
            <div class="small muted">Joined ${formatDateTime(m.joinedAt)}</div>
          </div>
          <div class="toolbar">
            <select class="btn sm" data-admin-member-role data-group-id="${escapeHtml(groupId)}" data-uid="${escapeHtml(m.uid)}" ${isCreator ? 'disabled' : ''}>
              <option value="member" ${(!m.role || m.role === 'member') ? 'selected' : ''}>Member</option>
              <option value="moderator" ${m.role === 'moderator' ? 'selected' : ''}>Moderator</option>
              <option value="admin" ${m.role === 'admin' ? 'selected' : ''}>Admin</option>
            </select>
            ${!isCreator ? `<button type="button" class="btn sm danger" data-admin-remove-member="${escapeHtml(m.uid)}" data-group-id="${escapeHtml(groupId)}">Remove</button>` : ''}
          </div>
        </div>`;
      }).join('');
    } catch (e) {
      box.innerHTML = errorBox(e?.message || 'Could not load members.');
    }
  };
  await reload();

  back.addEventListener('change', async (e) => {
    const sel = e.target.closest('[data-admin-member-role]');
    if (!sel) return;
    sel.disabled = true;
    try {
      await updateGroupMemberRole(sel.dataset.groupId, sel.dataset.uid, sel.value);
      toast('Member role updated.');
    } catch (err) {
      toast(err?.message || 'Could not update role.', 'error');
    } finally {
      sel.disabled = false;
    }
  });

  back.addEventListener('click', async (e) => {
    const rmBtn = e.target.closest('[data-admin-remove-member]');
    if (!rmBtn) return;
    rmBtn.disabled = true;
    try {
      await removeGroupMember(rmBtn.dataset.groupId, rmBtn.dataset.adminRemoveMember);
      toast('Member removed.');
      await reload();
    } catch (err) {
      rmBtn.disabled = false;
      toast(err?.message || 'Could not remove member.', 'error');
    }
  });
}

async function loadGroupRequestsOversight() {
  const box = $('[data-group-requests]');
  if (!box) return;
  try {
    const snap = await getDocs(query(collection(db, 'groupRequests'), where('status', '==', 'pending'), orderBy('createdAt', 'desc'), limit(40)));
    const allPending = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const groupIds = Array.from(new Set(allPending.map((r) => r.groupId).filter(Boolean)));
    const groupsById = new Map();
    await Promise.all(groupIds.map(async (gid) => {
      try {
        const gs = await getDoc(doc(db, 'groups', gid));
        if (gs.exists()) groupsById.set(gid, gs.data());
      } catch {}
    }));
    const cutoffMs = Date.now() - 48 * 3600 * 1000;
    const oversight = allPending.filter((r) => {
      const createdMs = r.createdAt?.toMillis?.() || 0;
      const grp = groupsById.get(r.groupId);
      const isLeaderless = !grp || !grp.createdBy;
      const isStale = createdMs > 0 && createdMs < cutoffMs;
      return isLeaderless || isStale;
    });

    box.innerHTML = oversight.length
      ? oversight.map((r) => {
          const grp = groupsById.get(r.groupId);
          const why = !grp || !grp.createdBy ? 'No active group leader' : 'Waiting > 48 hours';
          return `<div class="moderation-item">
            <div>
              <strong>${escapeHtml(r.displayName || 'Student')}</strong>
              <span class="badge warning">${escapeHtml(why)}</span>
              <div class="small muted">Requested ${escapeHtml(r.groupName || r.groupId || 'group')} · ${formatDateTime(r.createdAt)}</div>
            </div>
            <div class="toolbar">
              <button type="button" class="btn sm primary" data-override-request="approved" data-req-id="${escapeHtml(r.id)}">Override Approve</button>
              <button type="button" class="btn sm danger" data-override-request="rejected" data-req-id="${escapeHtml(r.id)}">Override Reject</button>
            </div>
          </div>`;
        }).join('')
      : '<div class="empty"><i data-lucide="check-circle-2"></i><h3>No overdue or orphaned requests</h3><p class="small muted">All pending group requests are within normal leader response time.</p></div>';
    window.lucide?.createIcons({ root: box });
  } catch (e) {
    box.innerHTML = errorBox(e?.message || 'Could not load oversight queue.');
  }
}

/* =====================================================================
   EVENTS
   ===================================================================== */
async function loadEvents() {
  const pendingBox = $('[data-pending-events]');
  const allBox = $('[data-admin-events]');
  try {
    const [pSnap, aSnap] = await Promise.all([
      getDocs(query(collection(db, 'events'), where('status', '==', 'pending'), orderBy('createdAt', 'desc'), limit(25))),
      getDocs(query(collection(db, 'events'), orderBy('date', 'asc'), limit(40)))
    ]);

    if (pendingBox) {
      const pItems = pSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      pendingBox.innerHTML = pItems.length
        ? pItems.map((ev) => `
            <div class="moderation-item">
              <div>
                <strong>${escapeHtml(ev.title || 'Untitled event')}</strong>
                <div class="small muted">${escapeHtml(ev.organizer || 'Student organizer')} · Submitted by ${escapeHtml(ev.creatorName || ev.createdBy || 'Student')}</div>
                <div class="small muted">${formatDateTime(ev.date)} · ${escapeHtml(ev.venue || 'Campus')}</div>
              </div>
              <div class="toolbar">
                <button type="button" class="btn sm primary" data-approve-event="${escapeHtml(ev.id)}">Approve</button>
                <button type="button" class="btn sm danger" data-reject-event="${escapeHtml(ev.id)}">Reject</button>
              </div>
            </div>
          `).join('')
        : '<div class="empty"><i data-lucide="check-circle-2"></i><h3>No events awaiting approval</h3></div>';
      window.lucide?.createIcons({ root: pendingBox });
    }

    if (allBox) {
      const items = aSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      allBox.innerHTML = items.length
        ? items.map((ev) => `
            <div class="moderation-item">
              <div>
                <strong>${escapeHtml(ev.title || 'Untitled event')}</strong>
                <span class="badge ${ev.status === 'approved' ? 'success' : ev.status === 'rejected' ? 'danger' : 'warning'}">${escapeHtml(ev.status || 'pending')}</span>
                <div class="small muted">${escapeHtml(ev.organizer || '')} · ${formatDateTime(ev.date)} · ${escapeHtml(ev.venue || '')}</div>
              </div>
              <div class="toolbar">
                <span class="badge">${Number(ev.interestedCount || 0)} interested</span>
                <button type="button" class="btn sm danger" data-remove-event="${escapeHtml(ev.id)}">Remove</button>
              </div>
            </div>
          `).join('')
        : '<div class="empty"><i data-lucide="calendar"></i><h3>No events found</h3></div>';
      window.lucide?.createIcons({ root: allBox });
    }
  } catch (e) {
    if (allBox) allBox.innerHTML = errorBox(e?.message || 'Could not load events.');
  }
}

/* =====================================================================
   USERS & ROLES
   ===================================================================== */
async function loadUsers(reset = true) {
  const box = $('[data-user-rows]');
  const moreBtn = $('#loadMoreUsers');
  if (reset) {
    userCursor = null;
    rawUsers = [];
    if (box) box.innerHTML = '<tr><td colspan="6" class="muted">Loading users…</td></tr>';
  }
  try {
    const constraints = [collection(db, 'users'), orderBy('createdAt', 'desc'), limit(25)];
    if (userCursor) constraints.splice(1, 0, startAfter(userCursor));
    const snap = await getDocs(query(...constraints));
    userCursor = snap.docs.at(-1) || userCursor;
    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    rawUsers = reset ? rows : rawUsers.concat(rows);
    renderUsers();
    if (moreBtn) moreBtn.hidden = rows.length < 25;
  } catch (e) {
    if (box) box.innerHTML = errorRow(6, e?.message || 'Could not load users.');
    if (moreBtn) moreBtn.hidden = true;
  }
}

function renderUsers() {
  const box = $('[data-user-rows]');
  if (!box) return;
  const term = ($('#userSearch')?.value || '').trim().toLowerCase();
  const roleF = $('#userRoleFilter')?.value || 'all';
  const statusF = $('#userStatusFilter')?.value || 'all';
  const isPlatformAdmin = hasRole('platformAdmin');

  const rows = rawUsers.filter((u) => {
    const okTerm = !term || (u.displayName || '').toLowerCase().includes(term) || (u.email || '').toLowerCase().includes(term) || (u.college || '').toLowerCase().includes(term);
    const okRole = roleF === 'all' || (u.role || 'student') === roleF;
    const okStatus = statusF === 'all' || (statusF === 'suspended' ? !!u.suspended : !u.suspended);
    return okTerm && okRole && okStatus;
  });

  box.innerHTML = rows.length
    ? rows.map((u) => {
        const lastActive = u.lastActiveAt || u.updatedAt || u.createdAt;
        const canToggleSuspend = u.id !== adminProfile?.uid && (u.role !== 'platformAdmin' || isPlatformAdmin);
        return `<tr>
          <td data-label="Member">
            <div class="row" style="align-items:center;gap:10px">
              <div class="avatar sm">${u.photoURL ? `<img src="${escapeHtml(u.photoURL)}" alt="">` : initials(u.displayName)}</div>
              <div>
                <strong>${escapeHtml(u.displayName || 'Student')}</strong>
                <div class="small muted">${escapeHtml(u.email || '')}</div>
              </div>
            </div>
          </td>
          <td data-label="College" class="small muted">${escapeHtml(u.college || '—')}</td>
          <td data-label="Role">
            ${isPlatformAdmin
              ? `<select class="btn sm" data-role-select data-uid="${escapeHtml(u.id)}">
                  <option value="student" ${u.role === 'student' || !u.role ? 'selected' : ''}>Student</option>
                  <option value="moderator" ${u.role === 'moderator' ? 'selected' : ''}>Moderator</option>
                  <option value="platformAdmin" ${u.role === 'platformAdmin' ? 'selected' : ''}>Platform Admin</option>
                </select>`
              : `<span class="badge">${escapeHtml(u.role || 'student')}</span>`}
          </td>
          <td data-label="Status"><span class="badge ${u.suspended ? 'danger' : 'success'}">${u.suspended ? 'Suspended' : 'Active'}</span></td>
          <td data-label="Last active" class="small muted">${timeAgo(lastActive)}</td>
          <td data-label="Actions">
            ${canToggleSuspend
              ? `<button type="button" class="btn sm ${u.suspended ? '' : 'danger'}" data-toggle-suspend="${escapeHtml(u.id)}" data-state="${!!u.suspended}">${u.suspended ? 'Reactivate' : 'Suspend'}</button>`
              : '<span class="small muted">Protected</span>'}
          </td>
        </tr>`;
      }).join('')
    : '<tr><td colspan="6" class="muted">No matching accounts.</td></tr>';
}

async function loadRolesDirectory() {
  if (!hasRole('platformAdmin')) return;
  const tbody = $('[data-role-rows]');
  if (!tbody) return;
  if (!rawUsers.length) await loadUsers(true);
  renderRolesDirectory();
}

function renderRolesDirectory() {
  const tbody = $('[data-role-rows]');
  if (!tbody) return;
  const term = ($('#roleSearchInput')?.value || '').trim().toLowerCase();
  const rows = rawUsers
    .filter((u) => !term || (u.displayName || '').toLowerCase().includes(term) || (u.email || '').toLowerCase().includes(term))
    .sort((a, b) => ((b.role || 'student') === 'student' ? -1 : 1));

  tbody.innerHTML = rows.length
    ? rows.map((u) => `
      <tr>
        <td data-label="Account"><strong>${escapeHtml(u.displayName || 'Student')}</strong><div class="small muted">${escapeHtml(u.email || '')}</div></td>
        <td data-label="College" class="small muted">${escapeHtml(u.college || '—')}</td>
        <td data-label="Role"><span class="badge ${u.role === 'platformAdmin' ? 'primary' : u.role === 'moderator' ? 'warning' : ''}">${escapeHtml(u.role || 'student')}</span></td>
        <td data-label="Change">
          <select class="btn sm" data-role-select data-uid="${escapeHtml(u.id)}">
            <option value="student" ${u.role === 'student' || !u.role ? 'selected' : ''}>Student</option>
            <option value="moderator" ${u.role === 'moderator' ? 'selected' : ''}>Moderator</option>
            <option value="platformAdmin" ${u.role === 'platformAdmin' ? 'selected' : ''}>Platform Admin</option>
          </select>
        </td>
      </tr>
    `).join('')
    : '<tr><td colspan="4" class="muted">No matching accounts.</td></tr>';
}

/* =====================================================================
   ANNOUNCEMENTS
   ===================================================================== */
async function populateGroupOptions(selectEl) {
  if (!selectEl || !db) return;
  if (!rawGroups.length) {
    try {
      const snap = await getDocs(query(collection(db, 'groups'), where('status', '==', 'approved'), limit(60)));
      rawGroups = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch {}
  }
  selectEl.innerHTML = rawGroups
    .filter((g) => g.status === 'approved')
    .map((g) => `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name || g.id)}</option>`)
    .join('') || '<option value="">No approved groups</option>';
}

async function loadAnnouncementsSection() {
  populateGroupOptions($('#annAudienceGroupSelect'));
  const box = $('#announcementsHistory');
  if (!box) return;
  try {
    const snap = await getDocs(query(collection(db, 'announcements'), orderBy('createdAt', 'desc'), limit(15)));
    box.innerHTML = snap.empty
      ? '<div class="empty"><i data-lucide="megaphone"></i><h3>No announcements sent yet</h3></div>'
      : snap.docs.map((d) => {
          const a = d.data();
          return `<div class="moderation-item">
            <div>
              <strong>${escapeHtml(a.title || 'Announcement')}</strong>
              <div class="small muted">${escapeHtml(a.audience || 'all')} ${a.audienceValue ? `(${escapeHtml(a.audienceValue)})` : ''} · ${Number(a.recipientCount || 0)} recipients · ${timeAgo(a.createdAt)}</div>
              <p class="small muted" style="margin:4px 0 0">${escapeHtml(String(a.body || '').slice(0, 140))}</p>
            </div>
            <span class="badge ${a.priority === 'high' ? 'warning' : ''}">${escapeHtml(a.priority || 'normal')}</span>
          </div>`;
        }).join('');
    window.lucide?.createIcons({ root: box });
  } catch (e) {
    box.innerHTML = errorBox(e?.message || 'Could not load announcements.');
  }
}

/* =====================================================================
   MAIL STUDIO (PROMPT E)
   ===================================================================== */
async function initMailStudio() {
  try {
    studioState.customTemplates = await listCustomMailTemplates();
  } catch {
    studioState.customTemplates = [];
  }
  populateGroupOptions($('#studioSegGroupSelect'));
  renderStudioTemplatesList();
  renderStudioVarChips();
  renderStudioBlockEditor();
  renderStudioVarInputs();
  renderStudioLivePreview();
}

function renderStudioTemplatesList() {
  const term = ($('#studioTplSearch')?.value || '').trim().toLowerCase();
  const sysBox = $('#studioSystemTplList');
  const cusBox = $('#studioCustomTplList');

  if (cusBox) {
    const filtered = studioState.customTemplates.filter((t) => !term || (t.name || '').toLowerCase().includes(term));
    cusBox.innerHTML = filtered.length
      ? filtered.map((t) => `
        <div class="cc-tpl-item ${studioState.customTemplateId === t.id ? 'active' : ''}">
          <button type="button" class="cc-tpl-pick" data-pick-custom-tpl="${escapeHtml(t.id)}">
            <strong>${escapeHtml(t.name)}</strong>
            <span class="small muted">${escapeHtml(t.subject || '')}</span>
          </button>
          <div class="toolbar">
            <button type="button" class="btn icon ghost sm" data-rename-tpl="${escapeHtml(t.id)}" title="Rename"><i data-lucide="pencil"></i></button>
            <button type="button" class="btn icon ghost sm" data-dup-custom-tpl="${escapeHtml(t.id)}" title="Duplicate"><i data-lucide="copy"></i></button>
            <button type="button" class="btn icon ghost sm" data-del-tpl="${escapeHtml(t.id)}" title="Delete"><i data-lucide="trash-2"></i></button>
          </div>
        </div>
      `).join('')
      : '<div class="small muted">No custom templates saved yet.</div>';
    window.lucide?.createIcons({ root: cusBox });
  }

  if (sysBox) {
    const entries = Object.values(EVENT_TYPES).filter((d) => !term || d.label.toLowerCase().includes(term) || d.category.toLowerCase().includes(term));
    sysBox.innerHTML = entries.map((def) => `
      <button type="button" class="cc-tpl-item ${!studioState.customTemplateId && studioState.templateKey === def.key ? 'active' : ''}" data-pick-sys-tpl="${escapeHtml(def.key)}">
        <div class="cc-tpl-pick">
          <strong>${escapeHtml(def.label)}</strong>
          <span class="small muted">${escapeHtml(def.category)}</span>
        </div>
      </button>
    `).join('');
  }
}

function renderStudioVarChips() {
  const box = $('#studioVarChips');
  if (!box) return;
  const def = EVENT_TYPES[studioState.templateKey] || EVENT_TYPES.plain_message;
  const seen = new Set();
  const chips = [...(def.placeholders || []), ...COMMON_VARIABLE_CHIPS].filter((c) => {
    if (seen.has(c.key)) return false;
    seen.add(c.key);
    return true;
  });
  box.innerHTML = chips.map((c) => `
    <button type="button" class="chip" data-insert-var="{{${escapeHtml(c.key)}}}">{{${escapeHtml(c.key)}}}</button>
  `).join('');
}

function renderStudioVarInputs() {
  const box = $('#studioVarInputs');
  if (!box) return;
  const def = EVENT_TYPES[studioState.templateKey] || EVENT_TYPES.plain_message;
  const seen = new Set();
  const fields = [...(def.placeholders || []), ...COMMON_VARIABLE_CHIPS].filter((p) => {
    if (p.key === 'recipientEmail') return false;
    if (seen.has(p.key)) return false;
    seen.add(p.key);
    return true;
  });
  box.innerHTML = fields.map((p) => `
    <div class="field">
      <label class="small">${escapeHtml(p.label)} <span class="auto-email-token">{{${escapeHtml(p.key)}}}</span></label>
      <input data-studio-var="${escapeHtml(p.key)}" value="${escapeHtml(studioState.vars[p.key] ?? '')}" placeholder="${escapeHtml(p.example || '')}">
    </div>
  `).join('');
}

function renderStudioBlockEditor() {
  const list = $('#studioBlockList');
  if (!list) return;
  if ($('#studioActiveTplName')) $('#studioActiveTplName').textContent = studioState.templateName || 'Custom Email';
  if ($('#studioSubjectInput')) $('#studioSubjectInput').value = studioState.subject || '';
  if ($('#studioPreheaderInput')) $('#studioPreheaderInput').value = studioState.preheader || '';

  const total = studioState.blocks.length;
  list.innerHTML = total
    ? studioState.blocks.map((b, idx) => {
        const upDisabled = idx === 0 ? 'disabled' : '';
        const downDisabled = idx === total - 1 ? 'disabled' : '';
        let fieldsHtml = '';
        if (b.type === 'header') {
          fieldsHtml = `
            <div class="grid grid-2">
              <div class="field"><label class="small">Category label</label><input data-blk-field="category" data-blk-idx="${idx}" value="${escapeHtml(b.category || '')}"></div>
              <div class="field"><label class="small">Badge</label><input data-blk-field="badge" data-blk-idx="${idx}" value="${escapeHtml(b.badge || '')}"></div>
            </div>
            <div class="field"><label class="small">Headline</label><input data-blk-field="headline" data-blk-idx="${idx}" value="${escapeHtml(b.headline || '')}"></div>
          `;
        } else if (b.type === 'heading' || b.type === 'footer') {
          fieldsHtml = `<div class="field"><label class="small">Text</label><input data-blk-field="text" data-blk-idx="${idx}" value="${escapeHtml(b.text || '')}"></div>`;
        } else if (b.type === 'paragraph') {
          fieldsHtml = `<div class="field"><label class="small">Body (supports **bold**, *italic*, [label](https://...))</label><textarea rows="3" data-blk-field="text" data-blk-idx="${idx}">${escapeHtml(b.text || '')}</textarea></div>`;
        } else if (b.type === 'note') {
          fieldsHtml = `
            <div class="field"><label class="small">Note label</label><input data-blk-field="title" data-blk-idx="${idx}" value="${escapeHtml(b.title || '')}"></div>
            <div class="field"><label class="small">Note text</label><textarea rows="2" data-blk-field="text" data-blk-idx="${idx}">${escapeHtml(b.text || '')}</textarea></div>
          `;
        } else if (b.type === 'button') {
          fieldsHtml = `
            <div class="grid grid-2">
              <div class="field"><label class="small">Button label</label><input data-blk-field="label" data-blk-idx="${idx}" value="${escapeHtml(b.label || '')}"></div>
              <div class="field"><label class="small">Button URL</label><input data-blk-field="url" data-blk-idx="${idx}" value="${escapeHtml(b.url || '')}"></div>
            </div>
          `;
        } else if (b.type === 'image') {
          fieldsHtml = `
            <div class="grid grid-2">
              <div class="field"><label class="small">Image URL (https://)</label><input data-blk-field="url" data-blk-idx="${idx}" value="${escapeHtml(b.url || '')}"></div>
              <div class="field"><label class="small">Alt text</label><input data-blk-field="alt" data-blk-idx="${idx}" value="${escapeHtml(b.alt || '')}"></div>
            </div>
          `;
        } else if (b.type === 'details') {
          const rows = Array.isArray(b.rows) ? b.rows : [];
          fieldsHtml = rows.map((r, rIdx) => `
            <div class="grid grid-2" style="gap:8px;align-items:center">
              <input data-blk-row-label="${idx}:${rIdx}" value="${escapeHtml(r.label || '')}" placeholder="Label">
              <div style="display:flex;gap:6px">
                <input data-blk-row-val="${idx}:${rIdx}" value="${escapeHtml(r.value || '')}" placeholder="Value or {{var}}">
                <button type="button" class="btn icon ghost sm" data-del-detail-row="${idx}:${rIdx}" title="Remove row"><i data-lucide="x"></i></button>
              </div>
            </div>
          `).join('') + `<button type="button" class="btn sm ghost" data-add-detail-row="${idx}">+ Add row</button>`;
        } else if (b.type === 'divider') {
          fieldsHtml = '<div class="small muted">Horizontal divider rule</div>';
        }

        return `<div class="cc-block-card" data-blk-card="${idx}">
          <div class="split" style="margin-bottom:8px">
            <span class="badge">${escapeHtml(b.type)}</span>
            <div class="toolbar">
              <button type="button" class="btn icon ghost sm" data-blk-move="${idx}:-1" ${upDisabled} title="Move up"><i data-lucide="arrow-up"></i></button>
              <button type="button" class="btn icon ghost sm" data-blk-move="${idx}:1" ${downDisabled} title="Move down"><i data-lucide="arrow-down"></i></button>
              <button type="button" class="btn icon ghost sm" data-blk-dup="${idx}" title="Duplicate"><i data-lucide="copy"></i></button>
              <button type="button" class="btn icon ghost sm" data-blk-del="${idx}" title="Delete"><i data-lucide="trash-2"></i></button>
            </div>
          </div>
          <div class="stack" style="gap:8px">${fieldsHtml}</div>
        </div>`;
      }).join('')
    : '<div class="empty"><h3>No sections yet</h3><p class="small muted">Add a section above to start composing.</p></div>';
  window.lucide?.createIcons({ root: list });
}

function renderStudioLivePreview() {
  const vars = {
    ...studioState.vars,
    recipientEmail: $('#studioSingleEmail')?.value?.trim() || studioState.vars.recipientEmail || 'student@campus.edu'
  };
  const check = validateMailVariables({
    subject: studioState.subject,
    preheader: studioState.preheader,
    blocks: studioState.blocks,
    vars,
    eventType: studioState.templateKey
  });

  const alertEl = $('#studioVarAlert');
  if (alertEl) {
    if (check.unknown.length) {
      alertEl.innerHTML = `<span style="color:var(--warning)">Unknown variable(s): ${check.unknown.map((k) => `{{${escapeHtml(k)}}}`).join(', ')}</span>`;
    } else if (check.missingRequired.length) {
      alertEl.innerHTML = `<span style="color:var(--danger)">Missing required value: ${check.missingRequired.map((k) => `{{${escapeHtml(k)}}}`).join(', ')}</span>`;
    } else {
      alertEl.innerHTML = `<span class="muted">${check.used.length} variable(s) validated</span>`;
    }
  }

  const supportsUnsubscribe = Boolean(studioState.supportsUnsubscribe || studioState.segment === 'newsletter_active');
  const rendered = renderBlocksEmailClient({
    subject: studioState.subject,
    preheader: studioState.preheader,
    blocks: studioState.blocks,
    vars,
    supportsUnsubscribe
  });
  studioState.rendered = rendered;

  const iframe = $('#studioPreviewFrame');
  if (iframe) iframe.srcdoc = rendered.html;
  if ($('#studioTextOutput')) $('#studioTextOutput').value = rendered.text;
  if ($('#studioSourceOutput')) $('#studioSourceOutput').value = rendered.html;

  const gmailBtn = $('#studioOpenGmailBtn');
  if (gmailBtn) {
    const to = studioState.recipientMode === 'single' ? ($('#studioSingleEmail')?.value?.trim() || '') : '';
    gmailBtn.href = buildGmailComposeUrl({ to, subject: rendered.subject, body: rendered.text });
  }
}

function getStudioRecipientPayload() {
  const mode = studioState.recipientMode;
  if (mode === 'single') {
    const email = ($('#studioSingleEmail')?.value || '').trim();
    return { recipientMode: 'single', recipients: email ? [email] : [] };
  }
  if (mode === 'list') {
    const raw = ($('#studioBulkEmails')?.value || '').split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
    const unique = Array.from(new Set(raw));
    return { recipientMode: 'list', recipients: unique };
  }
  const seg = $('#studioSegmentSelect')?.value || 'newsletter_active';
  const segVal = seg === 'group' ? ($('#studioSegGroupSelect')?.value || '') : ($('#studioSegValInput')?.value?.trim() || '');
  return { recipientMode: 'segment', segment: seg, segmentValue: segVal };
}

/* =====================================================================
   NEWSLETTER, EMAIL LOGS, AUDIT LOG, PLATFORM HEALTH
   ===================================================================== */
async function loadNewsletter() {
  const tbody = $('[data-newsletter-rows]');
  const badge = $('#badgeNewsletterSubs');
  try {
    const subs = await getNewsletterSubscribers();
    const activeCount = subs.filter((s) => s.active !== false).length;
    if (badge) badge.textContent = `${activeCount} active`;
    if (tbody) {
      tbody.innerHTML = subs.length
        ? subs.map((s) => `
          <tr>
            <td data-label="Email">${escapeHtml(s.email || '—')}</td>
            <td data-label="Status"><span class="badge ${s.active === false ? 'danger' : s.confirmed ? 'success' : 'warning'}">${s.active === false ? 'Unsubscribed' : s.confirmed ? 'Confirmed' : 'Pending opt-in'}</span></td>
            <td data-label="Joined" class="small muted">${formatDateTime(s.createdAt)}</td>
          </tr>
        `).join('')
        : '<tr><td colspan="3" class="muted">No subscribers yet.</td></tr>';
    }
  } catch (e) {
    if (tbody) tbody.innerHTML = errorRow(3, e?.message || 'Could not load subscribers.');
  }
}

async function loadEmailLogsSection() {
  const tbody = $('[data-auto-email-logs]');
  if (!tbody) return;
  try {
    allEmailLogs = await listAutoEmailLogs(40);
    tbody.innerHTML = allEmailLogs.length
      ? allEmailLogs.map((l) => `
        <tr>
          <td data-label="Date" class="small muted">${formatDateTime(l.createdAt || l.createdAtMs)}</td>
          <td data-label="Subject"><strong>${escapeHtml(l.subject || '—')}</strong><div class="small muted">${escapeHtml(l.templateName || l.eventType || '')}</div></td>
          <td data-label="Audience" class="small">${escapeHtml(l.audience || l.recipientEmail || '—')}</td>
          <td data-label="Delivery">
            <span class="badge ${l.status === 'sent' ? 'success' : l.status === 'failed' ? 'danger' : 'warning'}">${escapeHtml(l.status || 'logged')}</span>
            ${l.totalCount ? `<div class="small muted">${Number(l.sentCount || 0)}/${Number(l.totalCount || 0)} sent</div>` : ''}
          </td>
          <td data-label="Sender" class="small muted">${escapeHtml(l.senderName || l.actorUid || 'System')}</td>
          <td data-label="Actions">
            <div class="toolbar">
              <button type="button" class="btn sm" data-inspect-log="${escapeHtml(l.id)}">Details</button>
              ${Number(l.failedCount || 0) > 0 ? `<button type="button" class="btn sm primary" data-retry-log="${escapeHtml(l.id)}">Retry failed</button>` : ''}
            </div>
          </td>
        </tr>
      `).join('')
      : '<tr><td colspan="6" class="muted">No email logs yet.</td></tr>';
  } catch (e) {
    tbody.innerHTML = errorRow(6, e?.message || 'Could not load email logs.');
  }
}

async function openEmailLogModal(logId) {
  const log = allEmailLogs.find((l) => l.id === logId) || {};
  const back = showModal(
    'Email Batch Details',
    `<div class="stack">
      <div class="small"><strong>Subject:</strong> ${escapeHtml(log.subject || '—')}</div>
      <div class="small muted">Audience: ${escapeHtml(log.audience || log.recipientEmail || '—')} · Sent: ${Number(log.sentCount || 0)} · Failed: ${Number(log.failedCount || 0)}</div>
      <div id="logRecipientsList" class="stack"><div class="skeleton" style="height:60px"></div></div>
    </div>`,
    { wide: true }
  );
  try {
    const rows = await listEmailLogRecipients(logId);
    const listEl = back.querySelector('#logRecipientsList');
    if (listEl) {
      listEl.innerHTML = rows.length
        ? rows.map((r) => `
            <div class="moderation-item">
              <div><strong>${escapeHtml(r.email)}</strong>${r.error ? `<div class="small" style="color:var(--danger)">${escapeHtml(r.error)}</div>` : ''}</div>
              <span class="badge ${r.status === 'sent' ? 'success' : 'danger'}">${escapeHtml(r.status)}</span>
            </div>
          `).join('')
        : '<div class="small muted">Single-dispatch record (no per-recipient subcollection).</div>';
    }
  } catch (e) {
    const listEl = back.querySelector('#logRecipientsList');
    if (listEl) listEl.innerHTML = errorBox(e?.message || 'Could not load recipients.');
  }
}

async function loadAuditSection() {
  const tbody = $('[data-audit-rows]');
  if (!tbody) return;
  try {
    const snap = await getDocs(query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(80)));
    rawAuditLogs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderAuditRows();
  } catch (e) {
    tbody.innerHTML = errorRow(4, e?.message || 'Could not load audit logs.');
  }
}

function renderAuditRows() {
  const tbody = $('[data-audit-rows]');
  if (!tbody) return;
  const term = ($('#auditSearchInput')?.value || '').trim().toLowerCase();
  const grpF = $('#auditActionFilter')?.value || 'all';
  const rows = rawAuditLogs.filter((a) => {
    const act = (a.action || '').toLowerCase();
    const okGrp = grpF === 'all' || act.includes(grpF);
    const okTerm = !term || act.includes(term) || (a.actorName || '').toLowerCase().includes(term) || (a.summary || '').toLowerCase().includes(term) || (a.targetId || '').toLowerCase().includes(term);
    return okGrp && okTerm;
  });
  tbody.innerHTML = rows.length
    ? rows.map((a) => `
      <tr>
        <td data-label="Actor"><strong>${escapeHtml(a.actorName || a.actorUid || 'Admin')}</strong></td>
        <td data-label="Action"><span class="badge">${escapeHtml(PLAIN_AUDIT_LABELS[a.action] || a.action || 'Action')}</span></td>
        <td data-label="Details" class="small">${escapeHtml(a.summary || `${a.targetType || ''} ${a.targetId || ''}`.trim() || '—')}</td>
        <td data-label="When" class="small muted">${formatDateTime(a.createdAt)}</td>
      </tr>
    `).join('')
    : '<tr><td colspan="4" class="muted">No audit logs found.</td></tr>';
}

async function loadHealthSection() {
  if (!hasRole('platformAdmin')) return;
  const list = $('#healthChecklist');
  if (!list) return;
  try {
    const [healthRes, statsSnap] = await Promise.all([
      checkPlatformHealth().catch(() => null),
      getDocs(query(collection(db, 'publicStats', 'daily', 'days'), orderBy('date', 'desc'), limit(1))).catch(() => null)
    ]);
    const lastDay = statsSnap && !statsSnap.empty ? (statsSnap.docs[0].data()?.date || statsSnap.docs[0].id) : 'Not computed yet';
    const items = [
      ['Cloud Functions API', Boolean(healthRes?.ok), healthRes?.ok ? 'Callable endpoints reachable' : 'Call failed or offline'],
      ['SMTP Mail Transport', Boolean(healthRes?.smtpConfigured), healthRes?.smtpConfigured ? 'SMTP_HOST configured for team@campusconnectone.online' : 'Configure SMTP_HOST & SMTP_PASS secret before deploying'],
      ['Web Push VAPID Key', isVapidConfigured(), isVapidConfigured() ? 'Web Push certificate configured' : 'Set VAPID_KEY in js/firebase.js'],
      ['Daily Statistics Job', Boolean(statsSnap && !statsSnap.empty), `Latest snapshot: ${lastDay}`]
    ];
    list.innerHTML = items.map(([name, ok, desc]) => `
      <div class="moderation-item">
        <div><strong>${escapeHtml(name)}</strong><div class="small muted">${escapeHtml(desc)}</div></div>
        <span class="badge ${ok ? 'success' : 'warning'}">${ok ? 'Ready' : 'Attention'}</span>
      </div>
    `).join('');
  } catch (e) {
    list.innerHTML = errorBox(e?.message || 'Diagnostics check failed.');
  }
}

/* =====================================================================
   EVENT DELEGATION & WIRING
   ===================================================================== */
let eventsBound = false;
function bindAdminEvents() {
  if (eventsBound) return;
  eventsBound = true;

  window.addEventListener('cc:admin-nav-click', (e) => {
    if (e.detail?.section) switchSection(e.detail.section);
  });
  window.addEventListener('popstate', () => {
    switchSection(resolveInitialSection(), false);
  });

  $('#refreshAdminSectionBtn')?.addEventListener('click', () => loadSection(activeSection));
  $('#loadMoreReportsBtn')?.addEventListener('click', () => loadReports(false));
  $('#loadMorePostsBtn')?.addEventListener('click', () => loadPosts(false));
  $('#loadMoreUsers')?.addEventListener('click', () => loadUsers(false));

  $('#userSearch')?.addEventListener('input', renderUsers);
  $('#userRoleFilter')?.addEventListener('change', renderUsers);
  $('#userStatusFilter')?.addEventListener('change', renderUsers);
  $('#roleSearchInput')?.addEventListener('input', renderRolesDirectory);
  $('#groupSearchInput')?.addEventListener('input', renderGroupsTable);
  $('#groupStatusFilter')?.addEventListener('change', renderGroupsTable);
  $('#issueStatusFilter')?.addEventListener('change', renderIssues);
  $('#issueSearchInput')?.addEventListener('input', renderIssues);
  $('#reportSearchInput')?.addEventListener('input', renderReports);
  $('#postSearchInput')?.addEventListener('input', renderPosts);
  $('#auditSearchInput')?.addEventListener('input', renderAuditRows);
  $('#auditActionFilter')?.addEventListener('change', renderAuditRows);
  $('#studioTplSearch')?.addEventListener('input', renderStudioTemplatesList);

  $('#annAudienceSelect')?.addEventListener('change', (e) => {
    const v = e.target.value;
    const wrap = $('#annAudienceValWrap');
    const inp = $('#annAudienceValue');
    const grpSel = $('#annAudienceGroupSelect');
    if (wrap) wrap.hidden = v === 'all';
    if (v === 'group') {
      if (inp) inp.hidden = true;
      if (grpSel) grpSel.hidden = false;
      if ($('#annAudienceValLabel')) $('#annAudienceValLabel').textContent = 'Community';
    } else {
      if (inp) {
        inp.hidden = false;
        inp.placeholder = v === 'role' ? 'student, moderator, or platformAdmin' : 'Enter college name';
      }
      if (grpSel) grpSel.hidden = true;
      if ($('#annAudienceValLabel')) $('#annAudienceValLabel').textContent = v === 'role' ? 'Role' : 'College';
    }
  });

  $('#announcementForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const audience = String(fd.get('audience') || 'all');
    const audienceValue = audience === 'group' ? ($('#annAudienceGroupSelect')?.value || '') : String(fd.get('audienceValue') || '').trim();
    const title = String(fd.get('title') || '').trim();
    const body = String(fd.get('body') || '').trim();
    const url = String(fd.get('url') || 'home.html').trim();
    const priority = String(fd.get('priority') || 'normal');
    const alsoEmail = Boolean(fd.get('alsoEmail'));
    const statusBox = $('#annFormStatus');
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const res = await sendAnnouncement({ title, body, audience, audienceValue, url, priority, sendInApp: true });
      let emailMsg = '';
      if (alsoEmail) {
        const seg = audience === 'role' ? 'staff' : audience;
        const mailRes = await sendAdminMail({
          eventType: 'announcement',
          templateName: 'Announcement Broadcast',
          subject: `${title} — Campus Connect One`,
          recipientMode: 'segment',
          segment: seg,
          segmentValue: audienceValue,
          blocks: [
            { type: 'header', category: 'Announcement', badge: priority === 'high' ? 'PRIORITY' : 'ANNOUNCEMENT', headline: title, accent: '#5b5cf0' },
            { type: 'paragraph', text: body },
            { type: 'button', label: 'Open Campus Connect One', url: `https://campusconnectone.online/${url.replace(/^\/+/, '')}`, accent: '#5b5cf0' }
          ]
        });
        emailMsg = ` · Emailed ${mailRes.sentCount}/${mailRes.totalCount}`;
      }
      if (statusBox) statusBox.textContent = `Notified ${res.recipientCount || 0} student(s)${emailMsg}.`;
      toast('Announcement published.');
      form.reset();
      loadAnnouncementsSection();
    } catch (err) {
      if (statusBox) statusBox.textContent = err?.message || 'Announcement failed.';
      toast(err?.message || 'Failed to publish announcement.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  $('#adminEventForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      await addDoc(collection(db, 'events'), {
        title: String(fd.get('title') || '').trim(),
        organizer: String(fd.get('organizer') || '').trim() || 'Campus Connect One',
        date: String(fd.get('date') || ''),
        venue: String(fd.get('venue') || '').trim() || 'Campus',
        description: String(fd.get('description') || '').trim(),
        status: 'approved',
        interestedCount: 0,
        createdBy: adminProfile?.uid || '',
        creatorName: adminProfile?.displayName || 'Admin',
        createdAt: serverTimestamp()
      });
      form.reset();
      toast('Event published.');
      loadEvents();
    } catch (err) {
      toast(err?.message || 'Could not publish event.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  $('#broadcastNewsletterForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.currentTarget.querySelector('button[type="submit"]');
    const statusBox = $('#broadcastStatus');
    const subject = ($('#newsletterSubject')?.value || '').trim();
    const message = ($('#newsletterBody')?.value || '').trim();
    if (!(await confirmModal({
      title: 'Send newsletter broadcast?',
      message: `This will send "${subject}" to all active newsletter subscribers via SMTP.`,
      confirmLabel: 'Send email batch'
    }))) return;
    btn.disabled = true;
    try {
      const res = await broadcastNewsletter({ subject, message, sendEmail: true, sendInApp: false });
      const sent = res?.email?.sentCount || 0;
      const total = res?.email?.totalCount || sent;
      if (statusBox) statusBox.textContent = `Delivered ${sent}/${total} emails.`;
      toast(`Newsletter sent to ${sent} subscriber(s).`);
      e.currentTarget.reset();
    } catch (err) {
      if (statusBox) statusBox.textContent = err?.message || 'Broadcast failed.';
      toast(err?.message || 'Newsletter send failed.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  $('#recomputeStatsBtn')?.addEventListener('click', async () => {
    const btn = $('#recomputeStatsBtn');
    const out = $('#recomputeStatsStatus');
    btn.disabled = true;
    try {
      const res = await refreshDailyPublicStats(7);
      if (out) out.textContent = `Updated ${(res.days || []).length} day snapshot(s).`;
      toast('Daily statistics refreshed.');
    } catch (err) {
      toast(err?.message || 'Could not refresh statistics.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // Mail Studio editor inputs
  document.addEventListener('focusin', (e) => {
    if (e.target.closest('[data-studio-pane="compose"]') && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) {
      studioState.lastFocusedInput = e.target;
    }
  });

  document.addEventListener('input', (e) => {
    if (e.target.id === 'studioSubjectInput') {
      studioState.subject = e.target.value;
      renderStudioLivePreview();
    } else if (e.target.id === 'studioPreheaderInput') {
      studioState.preheader = e.target.value;
      renderStudioLivePreview();
    } else if (e.target.dataset.blkField) {
      const idx = Number(e.target.dataset.blkIdx);
      const field = e.target.dataset.blkField;
      if (studioState.blocks[idx]) {
        studioState.blocks[idx][field] = e.target.value;
        renderStudioLivePreview();
      }
    } else if (e.target.dataset.blkRowLabel || e.target.dataset.blkRowVal) {
      const raw = e.target.dataset.blkRowLabel || e.target.dataset.blkRowVal;
      const [bIdx, rIdx] = raw.split(':').map(Number);
      const isLabel = Boolean(e.target.dataset.blkRowLabel);
      if (studioState.blocks[bIdx]?.rows?.[rIdx]) {
        studioState.blocks[bIdx].rows[rIdx][isLabel ? 'label' : 'value'] = e.target.value;
        renderStudioLivePreview();
      }
    } else if (e.target.dataset.studioVar) {
      studioState.vars[e.target.dataset.studioVar] = e.target.value;
      renderStudioLivePreview();
    } else if (e.target.id === 'studioSingleEmail') {
      renderStudioLivePreview();
    } else if (e.target.id === 'studioBulkEmails') {
      const parsed = getStudioRecipientPayload().recipients || [];
      if ($('#studioParsedListInfo')) $('#studioParsedListInfo').textContent = `${parsed.length} valid unique email(s)`;
    }
  });

  $('#studioAddBlockSelect')?.addEventListener('change', (e) => {
    const type = e.target.value;
    if (!type) return;
    studioState.blocks.push(createDefaultBlock(type));
    e.target.value = '';
    renderStudioBlockEditor();
    renderStudioLivePreview();
  });

  $('#studioRecipientMode')?.addEventListener('change', (e) => {
    studioState.recipientMode = e.target.value;
    if ($('#studioRecipSingleWrap')) $('#studioRecipSingleWrap').hidden = studioState.recipientMode !== 'single';
    if ($('#studioRecipListWrap')) $('#studioRecipListWrap').hidden = studioState.recipientMode !== 'list';
    if ($('#studioRecipSegmentWrap')) $('#studioRecipSegmentWrap').hidden = studioState.recipientMode !== 'segment';
    renderStudioLivePreview();
  });

  $('#studioSegmentSelect')?.addEventListener('change', (e) => {
    studioState.segment = e.target.value;
    const wrap = $('#studioSegValWrap');
    const inp = $('#studioSegValInput');
    const grpSel = $('#studioSegGroupSelect');
    if (wrap) wrap.hidden = !['college', 'group'].includes(studioState.segment);
    if (inp) inp.hidden = studioState.segment !== 'college';
    if (grpSel) grpSel.hidden = studioState.segment !== 'group';
    if ($('#studioSegValLabel')) $('#studioSegValLabel').textContent = studioState.segment === 'group' ? 'Community' : 'College';
    renderStudioLivePreview();
  });

  // Main click delegate across Admin sections
  document.addEventListener('click', async (e) => {
    const jump = e.target.closest('[data-admin-jump]');
    if (jump) {
      e.preventDefault();
      switchSection(jump.dataset.adminJump);
      return;
    }

    const studioJump = e.target.closest('[data-open-mail-studio]');
    if (studioJump) {
      const key = studioJump.dataset.openMailStudio || 'newsletter';
      studioState.templateKey = key;
      studioState.customTemplateId = '';
      studioState.templateName = EVENT_TYPES[key]?.label || key;
      studioState.subject = EVENT_TYPES[key]?.defaultSubject || '';
      studioState.supportsUnsubscribe = Boolean(EVENT_TYPES[key]?.supportsUnsubscribe);
      studioState.blocks = eventTypeToDefaultBlocks(key);
      studioState.vars = { ...buildSamplePayloads()[key] };
      switchSection('mail-studio');
      return;
    }

    // Filter chips
    const repChip = e.target.closest('#reportFilterChips .chip');
    if (repChip) {
      $$('#reportFilterChips .chip').forEach((c) => c.classList.remove('active'));
      repChip.classList.add('active');
      renderReports();
      return;
    }
    const postChip = e.target.closest('#postFilterChips .chip');
    if (postChip) {
      $$('#postFilterChips .chip').forEach((c) => c.classList.remove('active'));
      postChip.classList.add('active');
      renderPosts();
      return;
    }

    // Bulk reports
    const bulkRepBtn = e.target.closest('[data-bulk-report]');
    if (bulkRepBtn && selectedReportIds.size) {
      const status = bulkRepBtn.dataset.bulkReport;
      const ids = Array.from(selectedReportIds);
      if (!(await confirmModal({ title: `Mark ${ids.length} report(s) as ${status}?`, message: 'This will apply across all selected reports.', confirmLabel: 'Confirm bulk review' }))) return;
      bulkRepBtn.disabled = true;
      try {
        await Promise.all(ids.map((id) => reviewReport({ reportId: id, status, action: 'none', note: `Bulk ${status}` })));
        toast(`Updated ${ids.length} report(s).`);
        loadReports(true);
      } catch (err) {
        toast(err?.message || 'Bulk review failed.', 'error');
      } finally {
        bulkRepBtn.disabled = false;
      }
      return;
    }

    if (e.target.closest('#bulkRemovePostsBtn') && selectedPostIds.size) {
      const ids = Array.from(selectedPostIds);
      if (!(await confirmModal({ title: `Remove ${ids.length} post(s)?`, message: 'This permanently deletes the selected posts.', confirmLabel: 'Remove posts', danger: true }))) return;
      try {
        await Promise.all(ids.map((id) => removePostAdmin(id, 'Bulk moderation')));
        toast(`Removed ${ids.length} post(s).`);
        loadPosts(true);
      } catch (err) {
        toast(err?.message || 'Bulk remove failed.', 'error');
      }
      return;
    }

    // Single moderation actions
    const repBtn = e.target.closest('[data-review-report]');
    if (repBtn) return openReportReviewModal(repBtn.dataset.reviewReport);

    const rmPostBtn = e.target.closest('[data-remove-post]');
    if (rmPostBtn) {
      const id = rmPostBtn.dataset.removePost;
      if (!(await confirmModal({ title: 'Remove post?', message: 'The post will be deleted and the author notified.', confirmLabel: 'Remove post', danger: true }))) return;
      try {
        await removePostAdmin(id);
        toast('Post removed.');
        loadPosts(true);
      } catch (err) {
        toast(err?.message || 'Could not remove post.', 'error');
      }
      return;
    }

    const issueStageBtn = e.target.closest('[data-issue-stage]');
    if (issueStageBtn) {
      const issueId = issueStageBtn.dataset.issueId;
      const status = issueStageBtn.dataset.issueStage;
      const existing = rawIssues.find((i) => i.id === issueId);
      issueStageBtn.disabled = true;
      try {
        await updateIssueStatus({ issueId, status, adminResponse: existing?.adminResponse || '' });
        toast(`Issue marked ${status}.`);
        loadIssues();
      } catch (err) {
        issueStageBtn.disabled = false;
        toast(err?.message || 'Could not update stage.', 'error');
      }
      return;
    }

    const issueBtn = e.target.closest('[data-admin-issue]');
    if (issueBtn) return openIssueResponseModal(issueBtn.dataset.adminIssue);

    const approveGrpBtn = e.target.closest('[data-approve-group]');
    if (approveGrpBtn) {
      const id = approveGrpBtn.dataset.approveGroup;
      const back = showModal('Approve Community', `<form class="form" id="appGrpForm"><div class="field"><label>Optional approval note</label><textarea name="note" maxlength="400" placeholder="Welcome note for the leader (optional)…"></textarea></div><div class="toolbar" style="justify-content:flex-end"><button type="button" class="btn sm" data-close>Cancel</button><button type="submit" class="btn sm primary">Approve community</button></div></form>`);
      back.querySelector('#appGrpForm')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const note = String(new FormData(ev.currentTarget).get('note') || '');
        try {
          await approveGroup(id, note);
          back.remove();
          toast('Community approved.');
          loadGroups();
          loadGroupsTable();
        } catch (err) {
          toast(err?.message || 'Could not approve group.', 'error');
        }
      });
      return;
    }

    const rejectGrpBtn = e.target.closest('[data-reject-group]');
    if (rejectGrpBtn) {
      const id = rejectGrpBtn.dataset.rejectGroup;
      const back = showModal('Reject Community', `<form class="form" id="rejGrpForm"><div class="field"><label>Rejection reason (sent to creator)</label><textarea name="reason" required maxlength="400" placeholder="Explain why this proposal was not approved…"></textarea></div><div class="toolbar" style="justify-content:flex-end"><button type="button" class="btn sm" data-close>Cancel</button><button type="submit" class="btn sm danger">Reject proposal</button></div></form>`);
      back.querySelector('#rejGrpForm')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const reason = String(new FormData(ev.currentTarget).get('reason') || '').trim();
        if (!reason) return;
        try {
          await rejectGroup(id, reason);
          back.remove();
          toast('Community proposal rejected.');
          loadGroups();
          loadGroupsTable();
        } catch (err) {
          toast(err?.message || 'Could not reject group.', 'error');
        }
      });
      return;
    }

    const banGrpBtn = e.target.closest('[data-ban-group]');
    if (banGrpBtn) {
      const id = banGrpBtn.dataset.banGroup;
      if (!(await confirmModal({ title: 'Ban this community?', message: 'Students will no longer be able to access or post in this community.', confirmLabel: 'Ban community', danger: true }))) return;
      try {
        await banGroup(id, true, 'Moderation ban');
        toast('Community banned.');
        loadGroupsTable();
      } catch (err) {
        toast(err?.message || 'Ban failed.', 'error');
      }
      return;
    }

    const unbanGrpBtn = e.target.closest('[data-unban-group]');
    if (unbanGrpBtn) {
      try {
        await banGroup(unbanGrpBtn.dataset.unbanGroup, false);
        toast('Community unbanned.');
        loadGroupsTable();
      } catch (err) {
        toast(err?.message || 'Unban failed.', 'error');
      }
      return;
    }

    const mbrBtn = e.target.closest('[data-manage-members]');
    if (mbrBtn) return openManageMembersModal(mbrBtn.dataset.manageMembers);

    const appEvBtn = e.target.closest('[data-approve-event]');
    if (appEvBtn) {
      try {
        await approveEvent(appEvBtn.dataset.approveEvent);
        toast('Event approved.');
        loadEvents();
      } catch (err) {
        toast(err?.message || 'Could not approve event.', 'error');
      }
      return;
    }

    const rejEvBtn = e.target.closest('[data-reject-event]');
    if (rejEvBtn) {
      const id = rejEvBtn.dataset.rejectEvent;
      const back = showModal('Reject Event', `<form class="form" id="rejEvForm"><div class="field"><label>Reason (sent to organizer)</label><textarea name="reason" required maxlength="350" placeholder="Reason for declining…"></textarea></div><div class="toolbar" style="justify-content:flex-end"><button type="button" class="btn sm" data-close>Cancel</button><button type="submit" class="btn sm danger">Reject event</button></div></form>`);
      back.querySelector('#rejEvForm')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          await rejectEvent(id, String(new FormData(ev.currentTarget).get('reason') || '').trim());
          back.remove();
          toast('Event rejected.');
          loadEvents();
        } catch (err) {
          toast(err?.message || 'Reject failed.', 'error');
        }
      });
      return;
    }

    const rmEvBtn = e.target.closest('[data-remove-event]');
    if (rmEvBtn) {
      if (!(await confirmModal({ title: 'Remove event?', message: 'This deletes the event from the campus calendar.', confirmLabel: 'Remove', danger: true }))) return;
      try {
        await removeEventAdmin(rmEvBtn.dataset.removeEvent);
        toast('Event removed.');
        loadEvents();
      } catch (err) {
        toast(err?.message || 'Remove failed.', 'error');
      }
      return;
    }

    const ovrBtn = e.target.closest('[data-override-request]');
    if (ovrBtn) {
      const decision = ovrBtn.dataset.overrideRequest;
      const reqId = ovrBtn.dataset.reqId;
      if (!(await confirmModal({ title: `Override request (${decision})?`, message: 'This acts on behalf of the group leader.', confirmLabel: 'Confirm override', danger: decision === 'rejected' }))) return;
      try {
        await reviewGroupRequestAdmin(reqId, decision, 'Staff oversight action');
        toast(`Request ${decision}.`);
        loadGroupRequestsOversight();
      } catch (err) {
        toast(err?.message || 'Override failed.', 'error');
      }
      return;
    }

    const suspBtn = e.target.closest('[data-toggle-suspend]');
    if (suspBtn) {
      const uid = suspBtn.dataset.toggleSuspend;
      const next = suspBtn.dataset.state !== 'true';
      if (!(await confirmModal({
        title: next ? 'Suspend user account?' : 'Reactivate account?',
        message: next ? 'The user will be signed out immediately and blocked from reading or writing.' : 'The user will regain access to Campus Connect One.',
        confirmLabel: next ? 'Suspend user' : 'Reactivate user',
        danger: next
      }))) return;
      try {
        await setUserSuspension(uid, next);
        toast(next ? 'User suspended.' : 'User reactivated.');
        loadUsers(true);
      } catch (err) {
        toast(err?.message || 'Action failed.', 'error');
      }
      return;
    }

    // Mail Studio buttons
    const stepBtn = e.target.closest('[data-studio-step]');
    if (stepBtn) {
      const step = stepBtn.dataset.studioStep;
      $$('[data-studio-step]').forEach((b) => b.classList.toggle('active', b.dataset.studioStep === step));
      if ($('#mailStudioRoot')) $('#mailStudioRoot').dataset.activeStep = step;
      return;
    }

    if (e.target.closest('#studioNewBlankBtn')) {
      studioState.templateKey = 'plain_message';
      studioState.customTemplateId = '';
      studioState.templateName = 'Untitled Blank Message';
      studioState.subject = 'Campus Connect One Update';
      studioState.preheader = '';
      studioState.supportsUnsubscribe = false;
      studioState.blocks = [createDefaultBlock('header'), createDefaultBlock('paragraph'), createDefaultBlock('button'), createDefaultBlock('footer')];
      renderStudioTemplatesList();
      renderStudioBlockEditor();
      renderStudioVarChips();
      renderStudioVarInputs();
      renderStudioLivePreview();
      return;
    }

    const pickSys = e.target.closest('[data-pick-sys-tpl]');
    if (pickSys) {
      const key = pickSys.dataset.pickSysTpl;
      const def = EVENT_TYPES[key];
      if (!def) return;
      studioState.templateKey = key;
      studioState.customTemplateId = '';
      studioState.templateName = def.label;
      studioState.subject = def.defaultSubject;
      studioState.preheader = '';
      studioState.supportsUnsubscribe = Boolean(def.supportsUnsubscribe);
      studioState.blocks = eventTypeToDefaultBlocks(key);
      studioState.vars = { ...buildSamplePayloads()[key] };
      renderStudioTemplatesList();
      renderStudioVarChips();
      renderStudioBlockEditor();
      renderStudioVarInputs();
      renderStudioLivePreview();
      return;
    }

    const pickCustom = e.target.closest('[data-pick-custom-tpl]');
    if (pickCustom) {
      const tpl = studioState.customTemplates.find((t) => t.id === pickCustom.dataset.pickCustomTpl);
      if (!tpl) return;
      studioState.templateKey = tpl.eventType || 'plain_message';
      studioState.customTemplateId = tpl.id;
      studioState.templateName = tpl.name;
      studioState.subject = tpl.subject || '';
      studioState.preheader = tpl.preheader || '';
      studioState.blocks = JSON.parse(JSON.stringify(tpl.blocks || []));
      renderStudioTemplatesList();
      renderStudioVarChips();
      renderStudioBlockEditor();
      renderStudioVarInputs();
      renderStudioLivePreview();
      return;
    }

    const dupCustom = e.target.closest('[data-dup-custom-tpl]');
    if (dupCustom) {
      const tpl = studioState.customTemplates.find((t) => t.id === dupCustom.dataset.dupCustomTpl);
      if (!tpl) return;
      try {
        await saveCustomMailTemplate({ name: `${tpl.name} (Copy)`, subject: tpl.subject, preheader: tpl.preheader, blocks: tpl.blocks, eventType: tpl.eventType });
        toast('Template duplicated.');
        studioState.customTemplates = await listCustomMailTemplates();
        renderStudioTemplatesList();
      } catch (err) {
        toast(err?.message || 'Duplicate failed.', 'error');
      }
      return;
    }

    const renTpl = e.target.closest('[data-rename-tpl]');
    if (renTpl) {
      const id = renTpl.dataset.renameTpl;
      const tpl = studioState.customTemplates.find((t) => t.id === id);
      const back = showModal('Rename Template', `<form class="form" id="renTplForm"><div class="field"><label>New name</label><input name="name" required value="${escapeHtml(tpl?.name || '')}"></div><div class="toolbar" style="justify-content:flex-end"><button type="button" class="btn sm" data-close>Cancel</button><button type="submit" class="btn sm primary">Save</button></div></form>`);
      back.querySelector('#renTplForm')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          await renameCustomMailTemplate(id, String(new FormData(ev.currentTarget).get('name') || ''));
          back.remove();
          studioState.customTemplates = await listCustomMailTemplates();
          renderStudioTemplatesList();
          toast('Template renamed.');
        } catch (err) {
          toast(err?.message || 'Rename failed.', 'error');
        }
      });
      return;
    }

    const delTpl = e.target.closest('[data-del-tpl]');
    if (delTpl) {
      const id = delTpl.dataset.delTpl;
      if (!(await confirmModal({ title: 'Delete custom template?', message: 'This removes the saved template permanently.', confirmLabel: 'Delete', danger: true }))) return;
      try {
        await deleteCustomMailTemplate(id);
        if (studioState.customTemplateId === id) studioState.customTemplateId = '';
        studioState.customTemplates = await listCustomMailTemplates();
        renderStudioTemplatesList();
        toast('Template deleted.');
      } catch (err) {
        toast(err?.message || 'Delete failed.', 'error');
      }
      return;
    }

    if (e.target.closest('#studioSaveTplBtn')) {
      const back = showModal('Save Mail Template', `<form class="form" id="saveTplForm"><div class="field"><label>Template name</label><input name="name" required value="${escapeHtml(studioState.templateName || 'My Template')}"></div><div class="toolbar" style="justify-content:flex-end"><button type="button" class="btn sm" data-close>Cancel</button><button type="submit" class="btn sm primary">Save template</button></div></form>`);
      back.querySelector('#saveTplForm')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const name = String(new FormData(ev.currentTarget).get('name') || '').trim();
        try {
          const newId = await saveCustomMailTemplate({
            id: studioState.customTemplateId,
            name,
            subject: studioState.subject,
            preheader: studioState.preheader,
            blocks: studioState.blocks,
            eventType: studioState.templateKey
          });
          studioState.customTemplateId = newId;
          studioState.templateName = name;
          studioState.customTemplates = await listCustomMailTemplates();
          back.remove();
          renderStudioTemplatesList();
          renderStudioBlockEditor();
          toast('Template saved.');
        } catch (err) {
          toast(err?.message || 'Could not save template.', 'error');
        }
      });
      return;
    }

    const varChip = e.target.closest('[data-insert-var]');
    if (varChip) {
      const token = varChip.dataset.insertVar;
      const target = studioState.lastFocusedInput || $('#studioSubjectInput');
      if (target) {
        const start = target.selectionStart ?? target.value.length;
        const end = target.selectionEnd ?? target.value.length;
        target.value = target.value.slice(0, start) + token + target.value.slice(end);
        target.dispatchEvent(new Event('input', { bubbles: true }));
        target.focus();
      }
      return;
    }

    const mvBtn = e.target.closest('[data-blk-move]');
    if (mvBtn) {
      const [idx, dir] = mvBtn.dataset.blkMove.split(':').map(Number);
      const next = idx + dir;
      if (next >= 0 && next < studioState.blocks.length) {
        const tmp = studioState.blocks[idx];
        studioState.blocks[idx] = studioState.blocks[next];
        studioState.blocks[next] = tmp;
        renderStudioBlockEditor();
        renderStudioLivePreview();
      }
      return;
    }

    const dupBlk = e.target.closest('[data-blk-dup]');
    if (dupBlk) {
      const idx = Number(dupBlk.dataset.blkDup);
      studioState.blocks.splice(idx + 1, 0, JSON.parse(JSON.stringify(studioState.blocks[idx])));
      renderStudioBlockEditor();
      renderStudioLivePreview();
      return;
    }

    const delBlk = e.target.closest('[data-blk-del]');
    if (delBlk) {
      studioState.blocks.splice(Number(delBlk.dataset.blkDel), 1);
      renderStudioBlockEditor();
      renderStudioLivePreview();
      return;
    }

    const addRowBtn = e.target.closest('[data-add-detail-row]');
    if (addRowBtn) {
      const idx = Number(addRowBtn.dataset.addDetailRow);
      studioState.blocks[idx].rows = studioState.blocks[idx].rows || [];
      studioState.blocks[idx].rows.push({ label: 'Label', value: '' });
      renderStudioBlockEditor();
      renderStudioLivePreview();
      return;
    }

    const delRowBtn = e.target.closest('[data-del-detail-row]');
    if (delRowBtn) {
      const [bIdx, rIdx] = delRowBtn.dataset.delDetailRow.split(':').map(Number);
      studioState.blocks[bIdx]?.rows?.splice(rIdx, 1);
      renderStudioBlockEditor();
      renderStudioLivePreview();
      return;
    }

    const pvTab = e.target.closest('[data-studio-preview]');
    if (pvTab) {
      studioState.previewMode = pvTab.dataset.studioPreview;
      $$('[data-studio-preview]').forEach((b) => b.classList.toggle('active', b.dataset.studioPreview === studioState.previewMode));
      if ($('#studioHtmlPane')) $('#studioHtmlPane').hidden = studioState.previewMode !== 'html';
      if ($('#studioTextPane')) $('#studioTextPane').hidden = studioState.previewMode !== 'text';
      if ($('#studioSourcePane')) $('#studioSourcePane').hidden = studioState.previewMode !== 'source';
      return;
    }

    if (e.target.closest('#studioWidthToggleBtn')) {
      studioState.mobilePreview = !studioState.mobilePreview;
      $('#studioPreviewFrame')?.classList.toggle('mobile', studioState.mobilePreview);
      const span = $('#studioWidthToggleBtn span');
      if (span) span.textContent = studioState.mobilePreview ? 'Desktop' : 'Mobile (375px)';
      return;
    }

    if (e.target.closest('#studioCopyHtmlBtn')) {
      if (studioState.rendered?.html) {
        await navigator.clipboard?.writeText(studioState.rendered.html).catch(() => {});
        toast('Copied HTML email.');
      }
      return;
    }

    if (e.target.closest('#studioDryRunBtn')) {
      const btn = $('#studioDryRunBtn');
      const sumEl = $('#studioDryRunSummary');
      const payload = getStudioRecipientPayload();
      btn.disabled = true;
      try {
        const res = await sendAdminMail({
          dryRun: true,
          subject: studioState.subject || 'Preview',
          ...payload
        });
        if (sumEl) {
          const sampleTxt = (res.sample || []).map((s) => s.email).join(', ');
          sumEl.innerHTML = `<strong>${res.recipientCount} recipient(s)</strong>${sampleTxt ? ` · Sample: ${escapeHtml(sampleTxt)}` : ''}`;
        }
      } catch (err) {
        toast(err?.message || 'Could not estimate recipients.', 'error');
      } finally {
        btn.disabled = false;
      }
      return;
    }

    if (e.target.closest('#studioSendTestBtn') || e.target.closest('#studioSendBtn')) {
      const isTest = Boolean(e.target.closest('#studioSendTestBtn'));
      const statusBox = $('#studioSendStatus');
      const recip = getStudioRecipientPayload();
      const check = validateMailVariables({
        subject: studioState.subject,
        preheader: studioState.preheader,
        blocks: studioState.blocks,
        vars: studioState.vars,
        eventType: studioState.templateKey
      });
      if (!isTest && check.missingRequired.length) {
        toast(`Fill required variable(s) first: ${check.missingRequired.join(', ')}`, 'warning');
        return;
      }
      if (!isTest) {
        const desc = recip.recipientMode === 'segment'
          ? `Segment "${recip.segment}" (${recip.segmentValue || 'all'})`
          : `${(recip.recipients || []).length} recipient(s)`;
        if (!(await confirmModal({
          title: 'Send email batch?',
          message: `Subject: "${studioState.subject}"\nAudience: ${desc}`,
          confirmLabel: 'Send now'
        }))) return;
      }
      const btn = isTest ? $('#studioSendTestBtn') : $('#studioSendBtn');
      btn.disabled = true;
      if (statusBox) statusBox.textContent = 'Sending via Mail Studio…';
      try {
        const res = await sendAdminMail({
          eventType: studioState.templateKey,
          templateName: studioState.templateName,
          subject: studioState.subject,
          preheader: studioState.preheader,
          blocks: studioState.blocks,
          placeholders: studioState.vars,
          testToMe: isTest,
          ...recip
        });
        const msg = res.ok
          ? `Sent ${res.sentCount}/${res.totalCount} email(s).`
          : `Dispatch finished with ${res.failedCount} failure(s).`;
        if (statusBox) statusBox.textContent = msg;
        toast(msg, res.ok ? 'success' : 'warning');
      } catch (err) {
        if (statusBox) statusBox.textContent = err?.message || 'Send failed.';
        toast(err?.message || 'Send failed.', 'error');
      } finally {
        btn.disabled = false;
      }
      return;
    }

    const logInsp = e.target.closest('[data-inspect-log]');
    if (logInsp) return openEmailLogModal(logInsp.dataset.inspectLog);

    const retryBtn = e.target.closest('[data-retry-log]');
    if (retryBtn) {
      const logId = retryBtn.dataset.retryLog;
      const orig = allEmailLogs.find((l) => l.id === logId);
      if (!orig) return;
      retryBtn.disabled = true;
      try {
        const res = await sendAdminMail({
          retryLogId: logId,
          subject: orig.subject || 'Retry delivery',
          eventType: orig.eventType || 'plain_message',
          blocks: orig.blocks || [],
          placeholders: orig.placeholders || {}
        });
        toast(`Retry complete: ${res.sentCount} sent, ${res.failedCount} failed.`);
        loadEmailLogsSection();
      } catch (err) {
        retryBtn.disabled = false;
        toast(err?.message || 'Retry failed.', 'error');
      }
    }
  });

  // Bulk checkbox & role changes
  document.addEventListener('change', async (e) => {
    if (e.target.id === 'reportSelectAll') {
      const checked = e.target.checked;
      $$('[data-report-check]').forEach((cb) => {
        cb.checked = checked;
        if (checked) selectedReportIds.add(cb.dataset.reportCheck);
        else selectedReportIds.delete(cb.dataset.reportCheck);
      });
      updateReportBulkBar();
      return;
    }
    const rCb = e.target.closest('[data-report-check]');
    if (rCb) {
      if (rCb.checked) selectedReportIds.add(rCb.dataset.reportCheck);
      else selectedReportIds.delete(rCb.dataset.reportCheck);
      updateReportBulkBar();
      return;
    }

    const pCb = e.target.closest('[data-post-check]');
    if (pCb) {
      if (pCb.checked) selectedPostIds.add(pCb.dataset.postCheck);
      else selectedPostIds.delete(pCb.dataset.postCheck);
      updatePostBulkBar();
      return;
    }

    const roleSel = e.target.closest('[data-role-select]');
    if (roleSel) {
      const uid = roleSel.dataset.uid;
      const nextRole = roleSel.value;
      const ok = await confirmModal({
        title: 'Change user role?',
        message: `Update this account's role to "${nextRole}"?`,
        confirmLabel: 'Update role',
        danger: nextRole === 'platformAdmin'
      });
      if (!ok) {
        renderUsers();
        renderRolesDirectory();
        return;
      }
      try {
        await setUserRole(uid, nextRole);
        toast(`Role updated to ${nextRole}.`);
        loadUsers(true);
      } catch (err) {
        toast(err?.message || 'Role update failed.', 'error');
        renderUsers();
      }
    }
  });
}

export function load() {
  bindAdminEvents();
  if (!requireAuth()) return;
  if (db && !hasRole('platformAdmin', 'moderator')) {
    const root = document.querySelector('.cc-admin-workspace');
    if (root) {
      root.innerHTML = '<div class="empty"><i data-lucide="shield-off"></i><h2>Admin access required</h2><p class="muted">This area is restricted to moderators and platform administrators.</p><a class="btn primary" href="home.html">Back to Home</a></div>';
      window.lucide?.createIcons({ root });
    }
    return;
  }
  switchSection(resolveInitialSection(), false);
}

export function unmount() {
  loadedForUid = null;
}

subscribeAuth((u, p) => {
  if (!u || !p) return;
  adminProfile = p;
  if (loadedForUid === u.uid) return;
  loadedForUid = u.uid;
  load();
});
