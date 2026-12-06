import { watchMyNotifications } from './realtime.js';
import { initSPARouter, navigateTo } from './spa-router.js';
import { initChatbot } from './chatbot.js';
import './theme.js';
import './contact.js';
import { subscribeAuth, currentProfile, isEmailVerified, resendVerificationEmail } from './auth.js';
import { auth } from './firebase.js';
import { initPush } from './push.js';
import { renderNotificationDropdownItems, resolveNotificationUrl } from './notifications.js';
import { markNotificationRead } from './services.js';
import { initials, escapeHtml, $, toast } from './utils.js';

let liveNotifUnsub = null;
let liveNotifUid = null;
let foregroundHooksBound = false;
const toastedNotifIds = new Set();

function playSubtleChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, now);
    osc.frequency.setValueAtTime(880, now + 0.08);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.04, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.25);
  } catch {}
}

function bindForegroundNotificationHooks() {
  if (foregroundHooksBound) return;
  foregroundHooksBound = true;

  const handleIncoming = (detail) => {
    if (!detail) return;
    const id = detail.id || detail.notificationId || '';
    if (id && toastedNotifIds.has(id)) return;
    if (id) {
      toastedNotifIds.add(id);
      if (toastedNotifIds.size > 100) toastedNotifIds.clear();
    }
    const page = document.body?.dataset?.page || '';
    const title = detail.title || 'Campus Connect One';
    const body = detail.body || detail.text || detail.message || '';
    const msg = body ? `${title}: ${body}` : title;
    const url = resolveNotificationUrl(detail);

    if (currentProfile?.notifications?.sound === true && document.visibilityState === 'visible') {
      playSubtleChime();
    }

    if (page !== 'notifications') {
      toast(msg, 'info', {
        duration: 5000,
        actionLabel: 'View',
        onAction: () => {
          if (id && currentProfile?.uid) markNotificationRead(currentProfile.uid, id).catch(() => {});
          navigateTo(url);
        }
      });
    }
  };

  window.addEventListener('cc:new-notification', (e) => handleIncoming(e.detail));
  window.addEventListener('cc:push-message', (e) => handleIncoming(e.detail));
}

function getAdminNavGroups(isPlatformAdmin) {
  const groups = [
    {
      label: 'OVERVIEW',
      items: [['dashboard', 'layout-dashboard', 'Dashboard']]
    },
    {
      label: 'MODERATION',
      items: [
        ['reports', 'flag', 'Reports'],
        ['posts', 'file-text', 'Posts'],
        ['issues', 'shield-alert', 'Campus issues']
      ]
    },
    {
      label: 'COMMUNITY',
      items: [
        ['groups', 'users-round', 'Groups'],
        ['events', 'calendar-days', 'Events'],
        ['requests', 'user-plus', 'Join requests']
      ]
    },
    {
      label: 'PEOPLE',
      items: [
        ['users', 'users', 'Users'],
        ...(isPlatformAdmin ? [['roles', 'shield', 'Roles']] : [])
      ]
    },
    {
      label: 'COMMUNICATION',
      items: [
        ['announcements', 'megaphone', 'Announcements'],
        ['mail-studio', 'mail', 'Mail Studio'],
        ['newsletter', 'newspaper', 'Newsletter'],
        ['email-log', 'history', 'Email log']
      ]
    },
    {
      label: 'SYSTEM',
      items: [
        ['audit', 'scroll-text', 'Audit log'],
        ...(isPlatformAdmin ? [['health', 'activity', 'Platform health']] : [])
      ]
    }
  ];
  return groups;
}

function buildAdminSidebarHtml(isPlatformAdmin, activeSection = 'dashboard') {
  const groups = getAdminNavGroups(isPlatformAdmin);
  return `
    <a class="nav-item cc-back-to-app" href="home.html" data-title="Back to app"><i data-lucide="arrow-left"></i><span>Back to app</span></a>
    ${groups.map((g) => `
      <div class="sidebar-lbl">${g.label}</div>
      <div class="side-nav cc-admin-nav-group">
        ${g.items.map(([sec, icon, lbl]) => `
          <a class="nav-item ${activeSection === sec ? 'active' : ''}" data-admin-nav="${sec}" data-title="${lbl}" href="#${sec}">
            <i data-lucide="${icon}"></i><span>${lbl}</span>
          </a>
        `).join('')}
      </div>
    `).join('')}
  `;
}

function buildAdminMobileNavHtml(activeSection = 'dashboard') {
  const items = [
    ['dashboard', 'layout-dashboard', 'Dashboard'],
    ['reports', 'flag', 'Reports'],
    ['groups', 'users-round', 'Groups'],
    ['users', 'users', 'Users']
  ];
  return `${items.map(([sec, icon, lbl]) => `
    <a class="${activeSection === sec ? 'active' : ''}" href="#${sec}" data-admin-nav="${sec}">
      <i data-lucide="${icon}"></i><span>${lbl}</span>
    </a>
  `).join('')}
  <button type="button" class="cc-bottom-more" id="adminMoreNavBtn">
    <i data-lucide="menu"></i><span>More</span>
  </button>`;
}

function getActiveAdminSectionFromLocation() {
  const hash = (location.hash || '').replace(/^#/, '').trim();
  const qs = new URLSearchParams(location.search).get('section');
  const saved = (() => {
    try { return localStorage.getItem('cc-admin-section') || ''; } catch { return ''; }
  })();
  return hash || qs || saved || 'dashboard';
}

export function syncAdminNavHighlight(section) {
  document.querySelectorAll('[data-admin-nav]').forEach((el) => {
    el.classList.toggle('active', el.dataset.adminNav === section);
  });
}

function renderEmailVerificationBanner(profile) {
  const slot = document.querySelector('[data-shell-slot]');
  if (!slot) return;
  const existing = document.getElementById('ccVerifyEmailBanner');
  if (!profile?.uid || isEmailVerified() || sessionStorage.getItem('cc-verify-dismissed') === '1') {
    existing?.remove();
    return;
  }
  if (existing) return;

  const banner = document.createElement('div');
  banner.id = 'ccVerifyEmailBanner';
  banner.className = 'card cc-verify-banner';
  banner.innerHTML = `
    <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;justify-content:space-between">
      <div style="display:flex;align-items:center;gap:10px;min-width:0">
        <span class="badge warning"><i data-lucide="mail-warning"></i> Verify email</span>
        <span class="small">Check your inbox to verify your email before posting, messaging groups, or proposing events.</span>
      </div>
      <div class="toolbar">
        <button type="button" class="btn sm primary" id="resendVerifyBtn">Resend email</button>
        <button type="button" class="btn sm" id="refreshVerifyBtn">I've verified</button>
        <button type="button" class="btn icon ghost sm" id="dismissVerifyBanner" aria-label="Dismiss"><i data-lucide="x"></i></button>
      </div>
    </div>
  `;
  slot.prepend(banner);
  window.lucide?.createIcons({ root: banner });

  banner.querySelector('#resendVerifyBtn')?.addEventListener('click', async () => {
    const btn = banner.querySelector('#resendVerifyBtn');
    if (btn) btn.disabled = true;
    try {
      await resendVerificationEmail();
      toast('Verification email sent. Check your inbox.');
    } catch (err) {
      toast(err?.message || 'Could not send verification email.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  banner.querySelector('#refreshVerifyBtn')?.addEventListener('click', async () => {
    try {
      await auth?.currentUser?.reload();
      if (isEmailVerified()) {
        banner.remove();
        toast('Email verified!');
      } else {
        toast('Email is not verified yet — open the link sent to your inbox.', 'info');
      }
    } catch {
      toast('Could not refresh verification status.', 'error');
    }
  });

  banner.querySelector('#dismissVerifyBanner')?.addEventListener('click', () => {
    sessionStorage.setItem('cc-verify-dismissed', '1');
    banner.remove();
  });
}

function wireSearch(inputId, resultsId) {
  const input = document.getElementById(inputId);
  const box = document.getElementById(resultsId);
  if (!input || !box || input.dataset.wired) return;
  input.dataset.wired = '1';
  let timer = null;
  const iconFor = (cat) => cat === 'Club' ? 'users-round' : cat === 'Event' ? 'calendar-days' : cat === 'Hackathon' ? 'terminal' : cat === 'Post' ? 'file-text' : 'circle-alert';
  input.addEventListener('input', () => {
    const term = input.value.trim();
    clearTimeout(timer);
    if (term.length < 2) {
      box.innerHTML = '';
      box.hidden = true;
      return;
    }
    box.hidden = false;
    box.innerHTML = '<div class="small muted" style="padding:10px">Searching…</div>';
    timer = setTimeout(async () => {
      try {
        const { globalSearch } = await import('./search.js');
        const results = await globalSearch(term);
        box.innerHTML = results.length
          ? results.map((r) => `<a class="search-result-row" href="${escapeHtml(r.url)}"><i data-lucide="${iconFor(r.category)}"></i><span>${escapeHtml(r.title)}</span><span class="small muted" style="margin-left:auto">${escapeHtml(r.category)}</span></a>`).join('')
          : '<div class="small muted" style="padding:10px">No results found.</div>';
        window.lucide?.createIcons({ root: box });
      } catch {
        box.innerHTML = '<div class="small muted" style="padding:10px">Search is unavailable right now.</div>';
      }
    }, 250);
  });
  if (inputId !== 'mobileSearch') {
    input.addEventListener('blur', () => setTimeout(() => { box.hidden = true; }, 250));
  }
  input.addEventListener('focus', () => { if (input.value.trim().length >= 2) box.hidden = false; });
}

function bindNotifications(root, profile) {
  if (!profile?.uid) return;
  const notifBtn = root.querySelector('#notifDropdownBtn');
  const notifDropdown = root.querySelector('#notifDropdown');

  if (notifBtn && !notifBtn.dataset.bound) {
    notifBtn.dataset.bound = '1';
    notifBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (notifDropdown) notifDropdown.hidden = !notifDropdown.hidden;
    });
    document.addEventListener('click', (e) => {
      if (notifBtn && !notifBtn.contains(e.target) && notifDropdown && !notifDropdown.contains(e.target)) {
        notifDropdown.hidden = true;
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && notifDropdown && !notifDropdown.hidden) {
        notifDropdown.hidden = true;
      }
    });
    notifDropdown?.addEventListener('click', (e) => {
      const row = e.target.closest('[data-dropdown-notif]');
      if (!row) return;
      const id = row.dataset.dropdownNotif;
      if (id && profile?.uid) {
        markNotificationRead(profile.uid, id).catch(() => {});
      }
      notifDropdown.hidden = true;
    });
  }

  if (liveNotifUid === profile.uid && liveNotifUnsub) return;
  if (typeof liveNotifUnsub === 'function') {
    liveNotifUnsub();
    liveNotifUnsub = null;
  }
  liveNotifUid = profile.uid;

  liveNotifUnsub = watchMyNotifications((notifications) => {
    const unread = notifications.filter((n) => !n.read).length;
    const notifDot = root.querySelector('[data-unread-dot]');
    const notifList = root.querySelector('#notifList');
    const links = [...document.querySelectorAll('a[href*="notifications.html"]')];

    links.forEach((a) => {
      let b = a.querySelector('.nav-badge');
      if (!b) {
        b = document.createElement('span');
        b.className = 'nav-badge';
        a.appendChild(b);
      }
      b.textContent = unread > 99 ? '99+' : String(unread);
      b.hidden = unread === 0;
    });

    if (notifDot) {
      notifDot.textContent = unread > 9 ? '9+' : String(unread);
      notifDot.hidden = unread === 0;
    }

    if (notifList) {
      notifList.innerHTML = renderNotificationDropdownItems(notifications);
      window.lucide?.createIcons({ root: notifList });
    }
  });
}

export function renderShell(profile) {
  initChatbot();
  bindForegroundNotificationHooks();
  const root = $('[data-app-root]');
  if (!root) return;

  const page = document.body.dataset.page;
  const isAdmin = Boolean(profile?.role === 'platformAdmin' || profile?.role === 'moderator');
  const isPlatformAdmin = profile?.role === 'platformAdmin';
  const displayName = profile?.displayName || 'Campus Connect One';
  const roleSubtitle = !profile
    ? 'Campus Network'
    : profile.role === 'platformAdmin'
      ? 'Admin'
      : profile.role === 'moderator'
        ? 'Moderator'
        : (profile.branch ? `${profile.branch}${profile.year ? ` · ${profile.year}` : ''}` : 'Student');
  const brandAvatar = profile?.photoURL
    ? `<img src="${escapeHtml(profile.photoURL)}" alt="" onerror="this.onerror=null;this.src='icon.png'" style="width:100%;height:100%;object-fit:cover;border-radius:50%">`
    : (profile?.displayName
      ? `<span>${escapeHtml(initials(profile.displayName))}</span>`
      : `<img src="icon.png" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%">`);

  const activeAdminSec = page === 'admin' ? getActiveAdminSectionFromLocation() : 'dashboard';

  if (root.dataset.shellMounted === 'true') {
    const whoLink = root.querySelector('.cc-who');
    if (whoLink) whoLink.setAttribute('href', profile?.uid ? 'profile.html' : 'home.html');

    const brandMark = root.querySelector('.brand-mark');
    if (brandMark) brandMark.innerHTML = brandAvatar;

    const brandName = root.querySelector('.brand-name');
    if (brandName) brandName.textContent = displayName;

    const roleEl = root.querySelector('.cc-who-role');
    if (roleEl) {
      roleEl.textContent = roleSubtitle;
      roleEl.classList.toggle('is-admin', isAdmin);
    }

    if (page === 'admin') {
      const sideAdminWrap = root.querySelector('#ccAdminSidebarWrap');
      if (sideAdminWrap) {
        sideAdminWrap.innerHTML = buildAdminSidebarHtml(isPlatformAdmin, activeAdminSec);
      }
      const bnav = root.querySelector('.bottom-nav');
      if (bnav) {
        bnav.innerHTML = buildAdminMobileNavHtml(activeAdminSec);
      }
    } else {
      const sideNav = root.querySelector('.side-nav');
      if (sideNav) {
        const existingAdmin = sideNav.querySelector('a[href="admin.html"]');
        if (isAdmin && !existingAdmin) {
          const adminBtn = document.createElement('a');
          adminBtn.className = `nav-item ${page === 'admin' ? 'active' : ''}`;
          adminBtn.dataset.title = 'Admin';
          adminBtn.href = 'admin.html';
          adminBtn.innerHTML = '<i data-lucide="shield"></i><span>Admin</span>';
          sideNav.appendChild(adminBtn);
        } else if (!isAdmin && existingAdmin) {
          existingAdmin.remove();
        }
      }
    }

    bindNotifications(root, profile);
    renderEmailVerificationBanner(profile);
    window.lucide?.createIcons({ root });
    return;
  }

  root.dataset.shellMounted = 'true';

  const nav = [
    ['home.html', 'house', 'Home', 'home'],
    ['feed.html', 'rss', 'Feed', 'feed'],
    ['grouplist.html', 'users-round', 'Groups', 'groups'],
    ['issues.html', 'shield-alert', 'Issues', 'issues'],
    ['events.html', 'calendar-days', 'Events', 'events'],
    ['hackthons-portal.html', 'terminal', 'Hackathons', 'hackathons'],
    ['notifications.html', 'bell', 'Notifications', 'notifications'],
    ['profile.html', 'user-round', 'Profile', 'profile']
  ];
  const isCurrent = (key) => page === key || (key === 'groups' && page === 'group');
  const desktop = nav.map(([href, icon, label, key]) => `<a class="nav-item ${isCurrent(key) ? 'active' : ''}" data-title="${label}" href="${href}"><i data-lucide="${icon}"></i><span>${label}</span></a>`).join('');
  const adminLink = isAdmin ? `<a class="nav-item ${page === 'admin' ? 'active' : ''}" data-title="Admin" href="admin.html"><i data-lucide="shield"></i><span>Admin</span></a>` : '';
  // Mobile bottom nav: strictly 5 most-used items (Profile lives in top-left .cc-who)
  const mobile = nav.filter((_, i) => [0, 1, 2, 3, 4].includes(i)).map(([href, icon, label, key]) => `<a class="${isCurrent(key) ? 'active' : ''}" href="${href}"><i data-lucide="${icon}"></i><span>${label}</span></a>`).join('');

  const top = `<header class="topbar cc-portal-top">
    <button class="btn icon ghost cc-menu-btn" id="ccMenuBtn" type="button" aria-label="Toggle sidebar" aria-expanded="false"><i data-lucide="panel-left"></i></button>
    <a class="cc-who" href="${profile?.uid ? 'profile.html' : 'home.html'}" title="View Profile" aria-label="Your profile">
      <span class="brand-mark cc-who-avatar">${brandAvatar}</span>
      <span class="cc-who-meta">
        <b class="brand-name">${escapeHtml(displayName)}</b>
        <small class="cc-who-role ${isAdmin ? 'is-admin' : ''}">${escapeHtml(roleSubtitle)}</small>
      </span>
    </a>
    <div class="top-actions">
      <button class="btn icon ghost" data-open-search title="Search" aria-label="Search"><i data-lucide="search"></i></button>
      <button class="btn icon ghost" id="quickAddBtn" title="Create post or issue" aria-label="Create"><i data-lucide="plus"></i></button>
      <button class="btn icon ghost" id="themeToggleBtn" title="Switch theme" aria-label="Switch theme"><i data-lucide="sun-moon"></i></button>
      <div class="notif-container" style="position:relative">
        <button class="btn icon ghost notif-link cc-bell" id="notifDropdownBtn" title="Notifications" aria-label="Notifications"><i data-lucide="bell"></i><span class="cc-bell-dot" data-unread-dot hidden>0</span></button>
        <div class="notif-dropdown" id="notifDropdown" hidden>
          <div class="notif-head">Recent Activity</div>
          <div class="notif-list" id="notifList"></div>
          <a class="notif-footer" href="notifications.html">View all notifications</a>
        </div>
      </div>
    </div>
  </header>`;

  const sidebarBody = page === 'admin'
    ? `<div id="ccAdminSidebarWrap">${buildAdminSidebarHtml(isPlatformAdmin, activeAdminSec)}</div>`
    : `<div class="sidebar-lbl">Campus Space</div><div class="side-nav">${desktop}${adminLink}</div>`;

  const bottomNavHtml = page === 'admin' ? buildAdminMobileNavHtml(activeAdminSec) : mobile;

  const mainContent = document.querySelector('[data-app-main]');
  if (mainContent && mainContent.parentNode) mainContent.parentNode.removeChild(mainContent);

  const shell = `<div class="app-shell">
    <aside class="sidebar">
      ${sidebarBody}
      <div class="sidebar-footer">
        <a class="nav-item ${page === 'settings' ? 'active' : ''}" style="width:100%" data-title="Settings" href="settings.html"><i data-lucide="settings"></i><span>Settings</span></a>
        <a class="nav-item ${page === 'contact' ? 'active' : ''}" style="width:100%" data-title="Contact Us" href="contact.html"><i data-lucide="help-circle"></i><span>Contact Us</span></a>
        <button class="nav-item" style="width:100%" data-logout><i data-lucide="log-out"></i><span>Logout</span></button>
      </div>
    </aside>
    <main class="main" data-shell-slot></main>
    ${page === 'admin' ? '' : '<button class="quick-post-fab" id="quickPostFab" aria-label="Quick Action"><i data-lucide="plus"></i></button>'}
  </div>
  <div class="cc-scrim" id="ccScrim"></div>
  <nav class="bottom-nav">${bottomNavHtml}</nav>`;

  root.innerHTML = top + shell;
  try {
    if (localStorage.getItem('cc-sidebar-collapsed') === '1') root.classList.add('cc-app-collapsed');
  } catch {}
  const slot = root.querySelector('[data-shell-slot]');
  if (mainContent && slot) slot.appendChild(mainContent);
  window.lucide?.createIcons({ root });
  initSPARouter();

  const menuBtn = document.getElementById('ccMenuBtn');
  const scrim = document.getElementById('ccScrim');
  const sidebar = root.querySelector('.sidebar');
  const closeDrawer = () => {
    root.classList.remove('cc-drawer-open');
    if (matchMedia('(max-width:900px)').matches) menuBtn?.setAttribute('aria-expanded', 'false');
  };
  const openDrawer = () => {
    if (matchMedia('(max-width:900px)').matches) {
      const open = root.classList.toggle('cc-drawer-open');
      menuBtn?.setAttribute('aria-expanded', open ? 'true' : 'false');
    } else {
      const collapsed = root.classList.toggle('cc-app-collapsed');
      menuBtn?.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      try { localStorage.setItem('cc-sidebar-collapsed', collapsed ? '1' : ''); } catch {}
    }
  };
  menuBtn?.addEventListener('click', openDrawer);
  scrim?.addEventListener('click', closeDrawer);
  sidebar?.addEventListener('click', (e) => { if (e.target.closest('a, button[data-logout]')) closeDrawer(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && root.classList.contains('cc-drawer-open')) closeDrawer(); });

  if (page === 'admin') {
    root.addEventListener('click', (e) => {
      if (e.target.closest('#adminMoreNavBtn')) {
        const open = root.classList.toggle('cc-drawer-open');
        menuBtn?.setAttribute('aria-expanded', open ? 'true' : 'false');
        return;
      }
      const adminLinkEl = e.target.closest('[data-admin-nav]');
      if (adminLinkEl) {
        const sec = adminLinkEl.dataset.adminNav;
        syncAdminNavHighlight(sec);
        window.dispatchEvent(new CustomEvent('cc:admin-nav-click', { detail: { section: sec } }));
      }
    });
    window.addEventListener('cc:admin-section', (e) => {
      if (e.detail?.section) syncAdminNavHighlight(e.detail.section);
    });
  }

  document.getElementById('themeToggleBtn')?.addEventListener('click', async () => {
    const { getTheme, setTheme } = await import('./theme.js');
    const current = getTheme();
    const next = current === 'system' ? 'light' : current === 'light' ? 'dark' : 'system';
    setTheme(next);
    toast(`Theme: ${next.charAt(0).toUpperCase() + next.slice(1)} mode`);
  });

  bindNotifications(root, profile);
  renderEmailVerificationBanner(profile);

  document.querySelector('[data-open-search]')?.addEventListener('click', () => {
    const panel = document.createElement('div');
    panel.className = 'search-overlay';
    panel.innerHTML = '<div class="search-dialog"><div class="split"><h2>Search Campus Connect One</h2><button class="btn icon ghost" data-close><i data-lucide="x"></i></button></div><input id="mobileSearch" autocomplete="off" placeholder="Search groups, events, hackathons, posts or issues..."><div id="mobileSearchResults" class="search-results"></div></div>';
    document.body.appendChild(panel);
    window.lucide?.createIcons({ root: panel });
    const closePanel = () => { panel.remove(); document.removeEventListener('keydown', escHandler); };
    panel.addEventListener('click', (e) => {
      if (e.target === panel || e.target.closest('[data-close]') || e.target.closest('a.search-result-row')) closePanel();
    });
    const escHandler = (e) => { if (e.key === 'Escape') closePanel(); };
    document.addEventListener('keydown', escHandler);
    panel.querySelector('input').focus();
    wireSearch('mobileSearch', 'mobileSearchResults');
  });
}

if ($('[data-app-root]')) {
  renderShell(null);
}

subscribeAuth((u, p) => {
  if ($('[data-app-root]')) renderShell(p);
  if (p?.uid) {
    initPush({ app: 'cc', uid: p.uid }).catch(() => {});
  } else if (typeof liveNotifUnsub === 'function') {
    liveNotifUnsub();
    liveNotifUnsub = null;
    liveNotifUid = null;
  }
});

document.addEventListener('click', (e) => {
  if (e.target.closest('#quickPostFab') || e.target.closest('#quickAddBtn')) {
    import('./utils.js').then(({ showModal }) => {
      showModal('Quick Action', `<div class="stack" style="gap:12px">
        <button class="btn primary" id="quickNewPost" style="width:100%;height:56px;justify-content:center"><i data-lucide="plus-circle"></i>Create a New Post</button>
        <button class="btn" id="quickRaiseIssue" style="width:100%;height:56px;justify-content:center;border:1px dashed var(--border)"><i data-lucide="shield-alert"></i>Raise Anonymous Issue</button>
      </div>`);
      window.lucide?.createIcons();

      document.getElementById('quickNewPost')?.addEventListener('click', () => {
        document.querySelector('.modal-backdrop')?.remove();
        navigateTo('feed.html?compose=1');
        setTimeout(() => document.querySelector('[data-create-post]')?.click(), 120);
      });

      document.getElementById('quickRaiseIssue')?.addEventListener('click', () => {
        document.querySelector('.modal-backdrop')?.remove();
        navigateTo('issues.html?action=new');
        setTimeout(() => document.querySelector('[data-raise-issue]')?.click(), 120);
      });
    });
  }
});

import('./pwa.js').catch(() => {});
