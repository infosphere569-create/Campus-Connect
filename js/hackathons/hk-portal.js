// Hackathons portal: shell (header / sidebar / bottom nav), hash router, participant views.
// Host views (dashboard, create wizard, manage) live in hk-host.js.
import { initBg } from './hk-bg.js';
import * as C from './hk-core.js';
import { card, spot, empty, skeletonCards, detailHeader, detailBody, factsCard, bindTabs, statusBadge, countdownHtml, startCountdowns, mediaStyle, applicationStepperHtml, computeApplicationStatus, calendarButtonsHtml, isWinnerRevealOpen, MODE, showApprovalCheckModal } from './hk-ui.js';
import { hostDash, wizard } from './hk-host.js';
import { manage } from './hk-manage.js';
import { dash } from './hk-dash.js';
import * as HC from './hk-cert.js';
import { participantForm, organiserForm } from './hk-forms.js';
import { mountQaPanel, mountGalleryPanel, mountTeammatesPanel } from './hk-community.js';
import { initPush, removePushTokenOnLogout } from '../push.js';
import { signOut } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js';

const { $, $$, esc, icons, toast, modal, FS } = C;
const toggleTheme = C.initTheme();
initBg($('#hkBg'));

const S = { user: null, site: null, hk: null, role: 'participant', all: null, allAt: 0, mine: null, regs: null, loc: C.cachedLocation(), notifs: [], bookmarks: new Set(), unsubBookmarks: null, rt: 0, booted: false,
  f: { q: '', mode: '', fee: '', when: '', sort: 'trending', tag: '', savedOnly: false }, cleanup: null };
const view = $('#view'), app = $('#app');
const myCollege = () => S.hk?.college || S.site?.college || '';
const firstName = () => (S.hk?.displayName || S.site?.displayName || S.user?.displayName || 'there').split(' ')[0];
const stale = t => t !== S.rt;
const nav = h => { if(location.hash === h) route(); else location.hash = h; };
const fail = e => { console.error(e); const perm = /permission|insufficient/i.test(e?.message || ''); return `<div class="hk-view">${empty('triangle-alert', perm ? 'Hackathon rules not deployed yet' : 'Could not load this', perm ? 'Ask the admin to deploy the updated firestore.rules, then refresh.' : (e?.message || 'Please check your connection and try again.'), '<button class="hk-btn" onclick="location.reload()">Retry</button>')}</div>`; };

/* ---------- data helpers ---------- */
async function ensureAll(force){
  if(force || !S.all || Date.now() - S.allAt > 60000){ S.all = await C.fetchApproved(); S.allAt = Date.now(); }
  return S.all;
}
const enriched = () => C.enrich(S.all || [], { loc: S.loc, college: myCollege() });
const active = list => list.filter(h => ((h._phase || C.phase(h))?.key) !== 'ended' && ((h._phase || C.phase(h))?.key) !== 'closed');
async function ensureRegs(force){ if(force || !S.regs) S.regs = await C.myRegistrations(S.user.uid); return S.regs; }
async function ensureMine(force){ if(force || !S.mine) S.mine = await C.fetchMine(S.user.uid, S.user.email || ''); return S.mine; }
const refreshMine = async () => { S.mine = null; return ensureMine(true); };

/* ---------- shell ---------- */
const NAV = () => S.role === 'host'
  ? [['/host', 'layout-dashboard', 'Dashboard'], ['/host/new', 'circle-plus', 'Create hackathon'], ['/home', 'compass', 'Browse hackathons'], ['/alerts', 'bell', 'Notifications'], ['/profile', 'user-round', 'Profile']]
  : [['/home', 'house', 'Home'], ['/explore', 'compass', 'Explore'], ['/my', 'ticket', 'My hackathons'], ['/alerts', 'bell', 'Notifications'], ['/profile', 'user-round', 'Profile']];
const curPath = () => (location.hash || '').replace(/^#/, '') || (S.role === 'host' ? '/host' : '/home');
const isOn = p => { const c = curPath(); return p === '/home' ? (c === '/home' || c.startsWith('/h/')) && S.role !== 'host' || (S.role === 'host' && c === '/home') : p === '/host' ? c === '/host' || /^\/host\/(edit|manage)/.test(c) : c === p || c.startsWith(p + '/'); };

function paintHeader(){
  const img = $('#avatar'), src = C.safeUrl(S.hk?.photoURL || S.site?.photoURL || S.user?.photoURL || '') || 'icon.png';
  img.src = src; img.onerror = () => { img.onerror = null; img.src = 'icon.png'; };
  $('#uName').textContent = S.hk?.displayName || S.site?.displayName || S.user?.displayName || 'Campus Connect One';
  const r = $('#uRole'); r.textContent = S.role === 'host' ? 'Host' : 'Participant'; r.className = S.role === 'host' ? 'host' : '';
}
function paintNav(){
  const unread = S.notifs.filter(n => !n.read).length;
  $('#side').innerHTML = `<div class="lbl">${S.role === 'host' ? 'Host space' : 'Participant space'}</div>` +
    NAV().map(([p, ic, l]) => `<a class="hk-nav-i ${isOn(p) ? 'on' : ''}" href="#${p}" title="${l}"><i data-lucide="${ic}"></i><span class="t">${l}</span>${p === '/alerts' && unread ? `<span class="badge">${unread}</span>` : ''}</a>`).join('') +
    `<div class="sp"></div><div class="lbl">More</div>
     ${C.isAdminUser(S.site) ? '<a class="hk-nav-i" href="hackthons-admin.html" title="Admin portal"><i data-lucide="shield-check"></i><span class="t">Admin portal</span></a>' : ''}
     <a class="hk-nav-i" href="home.html" title="Campus Connect One"><i data-lucide="school"></i><span class="t">Campus Connect One</span></a>
     <button class="hk-nav-i" data-act="theme" title="Theme"><i data-lucide="sun-moon"></i><span class="t">Theme</span></button>
     <button class="hk-nav-i" data-act="logout" title="Log out"><i data-lucide="log-out"></i><span class="t">Log out</span></button>`;
  const b = (p, ic, l, extra = '') => `<a href="#${p}" class="${isOn(p) ? 'on' : ''} ${extra}" aria-label="${l}"><i data-lucide="${ic}"></i><span>${extra === 'mid' ? '' : l}</span>${p === '/alerts' && unread ? `<span class="badge">${unread}</span>` : ''}</a>`;
  $('#bottom').innerHTML = S.role === 'host'
    ? b('/host', 'layout-dashboard', 'Dashboard') + b('/home', 'compass', 'Browse') + b('/host/new', 'plus', 'Create', 'mid') + b('/alerts', 'bell', 'Alerts') + b('/profile', 'user-round', 'Profile')
    : b('/home', 'house', 'Home') + b('/explore', 'compass', 'Explore') + b('/my', 'ticket', 'My hacks') + b('/alerts', 'bell', 'Alerts') + b('/profile', 'user-round', 'Profile');
  const dot = $('#bellDot'); dot.textContent = unread > 9 ? '9+' : unread; dot.classList.toggle('hk-hidden', !unread);
  icons();
}
function closeDrawer(){ app.classList.remove('open'); $('#menuBtn').setAttribute('aria-expanded', 'false'); }
$('#menuBtn').onclick = () => {
  if(matchMedia('(max-width:900px)').matches){ const o = app.classList.toggle('open'); $('#menuBtn').setAttribute('aria-expanded', o); }
  else { const c = app.classList.toggle('collapsed'); try { localStorage.setItem('hk-collapsed', c ? '1' : ''); } catch {} }
};
$('#scrim').onclick = closeDrawer;
$('#bellBtn').onclick = () => nav('#/alerts');
if(localStorage.getItem('hk-collapsed')) app.classList.add('collapsed');

/* ---------- location ---------- */
const locLabel = () => S.loc ? `${S.loc.city}${S.loc.state ? ', ' + S.loc.state : ''}` : 'Set your location';
function locChip(){ return `<button class="hk-chip btn" data-act="loc" aria-label="Change location"><i data-lucide="map-pin"></i>${esc(locLabel())}<i data-lucide="chevron-down"></i></button>`; }
function locModal(){
  const popularCities = ['Delhi', 'Mumbai', 'Bengaluru', 'Hyderabad', 'Pune', 'Chennai', 'Kolkata', 'Ahmedabad'];
  modal('Your location', `<div class="hk-form">
    <p class="hk-muted hk-sm">We use your location only to rank nearby hackathons by distance. Your exact coordinates stay on your device.</p>
    <div id="gpsPermBox" class="hk-msg" style="margin:0"><i data-lucide="shield-check"></i><span>Tap Allow Location below and accept the device permission prompt.</span></div>
    <button type="button" class="hk-btn primary block" id="gps"><i data-lucide="crosshair"></i>Allow / Use my current location</button>
    <div class="hk-divider">or pick popular city</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">
      ${popularCities.map(c => `<button type="button" class="hk-chip btn" data-citypick="${esc(c)}">${esc(c)}</button>`).join('')}
    </div>
    <div class="hk-field"><input class="hk-input" id="cityIn" list="hkCities" placeholder="Type any other city" autocomplete="off"><datalist id="hkCities">${Object.keys(C.CITIES).map(c => `<option value="${c}">`).join('')}</datalist></div>
    <button type="button" class="hk-btn block" id="setCity">Use selected city</button></div>`, { onMount(b, close){
    const permBox = $('#gpsPermBox', b);
    const gpsBtn = $('#gps', b);
    const setPermNote = (tone, icon, html) => {
      if(!permBox) return;
      permBox.className = `hk-msg ${tone || ''}`.trim();
      permBox.innerHTML = `<i data-lucide="${icon}"></i><div>${html}</div>`;
      icons(permBox);
    };
    const renderPermState = state => {
      const openLink = C.isInEmbeddedFrame()
        ? ` <a href="${esc(location.href)}" target="_blank" rel="noopener noreferrer" style="font-weight:700;text-decoration:underline">Open in phone browser</a>`
        : '';
      if(state === 'granted'){
        setPermNote('ok', 'badge-check', 'Location permission is allowed — tap below to detect your city.');
      } else if(state === 'policy-blocked'){
        setPermNote('warn', 'alert-triangle', `Phone location popup is blocked inside this embedded preview.${openLink} or pick your city below.`);
      } else if(state === 'denied'){
        setPermNote('warn', 'shield-alert', `Location is blocked in your phone or browser settings. Enable Location in browser site settings (lock/tune icon next to the URL) or pick your city below.${openLink}`);
      } else if(state === 'insecure'){
        setPermNote('err', 'lock', 'Location access requires HTTPS. Please pick your city below.');
      } else {
        setPermNote('', 'navigation', 'Tap <b>Allow / Use my current location</b> and tap <b>Allow</b> on your phone popup.');
      }
    };
    const unwatchPerm = C.watchPermissionState('geolocation', renderPermState);
    const modalWrap = b.closest('.hk-modal-b');
    $$('[data-x]', modalWrap || document).forEach(btn => btn.addEventListener('click', unwatchPerm, { once: true }));
    const done = l => { unwatchPerm(); S.loc = l; close(); toast(`Location set to ${l.city}`); route(); };
    gpsBtn.onclick = () => {
      // Initiate Navigator geolocation synchronously inside click handler so phone OS prompt opens immediately
      const req = C.locateGps({ highAccuracy: false });
      gpsBtn.disabled = true;
      gpsBtn.innerHTML = '<span class="hk-spin"></span> Requesting device permission…';
      req.then(done).catch(err => {
        const openLink = err?.inIframe
          ? ` <a href="${esc(location.href)}" target="_blank" rel="noopener noreferrer" style="font-weight:700;text-decoration:underline">Open in phone browser</a>`
          : '';
        setPermNote('err', 'shield-alert', `${esc(err?.message || 'Could not detect your location.')}${openLink}`);
        toast(err?.message || 'Could not detect location.', 'error');
        gpsBtn.disabled = false;
        gpsBtn.innerHTML = '<i data-lucide="crosshair"></i>Allow / Retry current location';
        icons(gpsBtn);
      });
    };
    $$('[data-citypick]', b).forEach(btn => btn.onclick = () => {
      const l = C.locateCity(btn.dataset.citypick);
      if(l) done(l);
    });
    $('#setCity', b).onclick = () => {
      const l = C.locateCity($('#cityIn', b).value);
      l ? done(l) : toast('City not found. Pick one from the list.', 'error');
    };
  } });
}

/* ---------- router ---------- */
const ROUTES = [
  [/^\/home$/, home], [/^\/explore$/, explore], [/^\/h\/([\w-]+)$/, detail], [/^\/my$/, myHacks],
  [/^\/my\/([\w-]+)(?:\/(cert|result|sub)(?:\/([\w-]+))?)?$/, (t, id, focusSection, focusCertId) => guardPart(t, () => dash(ctx(t), id, { focusSection: focusSection || '', focusCertId: focusCertId || '' }))],
  [/^\/host$/, (t) => guardHost(t, () => hostDash(ctx(t)))], [/^\/host\/new$/, (t) => guardHost(t, () => wizard(ctx(t), null))],
  [/^\/host\/edit\/([\w-]+)$/, (t, id) => guardHost(t, () => wizard(ctx(t), id))], [/^\/host\/manage\/([\w-]+)(?:\/([\w-]+))?$/, (t, id, initTab) => guardHost(t, () => manage({ ...ctx(t), initialTab: initTab || 'overview' }, id))],
  [/^\/judge\/([\w-]+)$/, (t, id) => {
    if(S.role === 'host'){
      location.replace(C.judgeInviteUrl(id));
      return;
    }
    view.innerHTML = `<div class="hk-view">${empty('scale', 'Judges Portal Uses Direct Invite Links', 'Ask the hackathon organiser to share the official Judges Portal link with you directly.', '<a class="hk-btn" href="#/home">Back to home</a>')}</div>`;
  }],
  [/^\/alerts$/, alerts], [/^\/profile$/, profile]
];
const ctx = t => ({ S, view, stale: () => stale(t), nav, refreshMine, ensureAll, fail, myCollege });
function guardHost(t, fn){
  if(S.role !== 'host'){ view.innerHTML = `<div class="hk-view">${empty('megaphone', 'Organiser area', 'You are logged in as a participant. To organise hackathons, log out and log in again as an organiser.', '<button class="hk-btn gold" data-act="logout"><i data-lucide="log-out"></i>Log out</button>')}</div>`; icons(); return; }
  return fn();
}
function guardPart(t, fn){
  if(S.role === 'host'){ view.innerHTML = `<div class="hk-view">${empty('rocket', 'Participant area', 'You are logged in as an organiser. Log out and log in as a participant to register and submit projects.', '<button class="hk-btn primary" data-act="logout"><i data-lucide="log-out"></i>Log out</button>')}</div>`; icons(); return; }
  return fn();
}
async function route(){
  const path = curPath(); const t = ++S.rt;
  S.cleanup?.(); S.cleanup = null; closeDrawer(); paintNav();
  if(S.booted){
    const gate = S.role === 'host' ? !C.hostComplete(S.hk) : !C.participantComplete(S.hk);
    if(gate){
      const f = S.role === 'host' ? organiserForm : participantForm;
      f({ S, view }, () => { paintHeader(); paintNav(); location.hash.length > 2 ? route() : nav(S.role === 'host' ? '#/host' : '#/home'); });
      icons();
      return;
    }
  }
  for(const [re, fn] of ROUTES){
    const m = path.match(re); if(!m) continue;
    view.innerHTML = `<div class="hk-view">${skeletonCards(3)}</div>`;
    try { await fn(t, ...m.slice(1)); } catch(e){ if(!stale(t)){ view.innerHTML = fail(e); icons(); } }
    if(!stale(t)){ icons(); if(!/\/(cert|result|sub)(?:\/|$)/.test(path)) scrollTo({ top: 0 }); }
    return;
  }
  nav(S.role === 'host' ? '#/host' : '#/home');
}
addEventListener('hashchange', route);

/* ---------- Home ---------- */
const secH = (ic, t, right = '') => `<div class="hk-sec"><h2><i data-lucide="${ic}"></i>${t}</h2>${right}</div>`;
async function home(t){
  await Promise.all([ensureAll(), S.role !== 'host' ? ensureRegs() : Promise.resolve()]); if(stale(t)) return;
  const now = Date.now();
  const allH = active(enriched()), college = myCollege();
  const regList = S.regs || [];
  const hMap = new Map((S.all || []).map(h => [h.id, h]));

  // Section A: "Your hackathons" - active registrations whose events have not ended and are not closed by host
  const activeRegs = regList.filter(r => {
    const h = hMap.get(r.hackathonId);
    if(!h) return false;
    const ended = (h._phase || C.phase(h))?.key === 'ended' || (h._phase || C.phase(h))?.key === 'closed' || (h.endMs && now > h.endMs);
    return !ended;
  }).sort((a, b) => {
    const ha = hMap.get(a.hackathonId), hb = hMap.get(b.hackathonId);
    const da = ha?.regDeadlineMs || ha?.startMs || 9e15;
    const db = hb?.regDeadlineMs || hb?.startMs || 9e15;
    return da - db;
  });

  const activeRegIds = new Set(activeRegs.map(r => r.hackathonId));

  // Section B: All hackathons below, excluding events already in Section A
  let homeFilter = 'all'; // 'all' | 'campus' | 'nearby' | 'closing'
  let displayList = allH.filter(h => !activeRegIds.has(h.id));

  const ST_MAP = {
    selected: { cls: 'selected', ic: 'award', label: 'Finalist · Selected' },
    shortlisted: { cls: 'shortlisted', ic: 'sparkles', label: 'Shortlisted · Next Round' },
    waitlisted: { cls: 'waitlisted', ic: 'hourglass', label: 'Waitlisted' },
    rejected: { cls: 'rejected', ic: 'circle-x', label: 'Not Selected' },
    registered: { cls: 'registered', ic: 'clock', label: 'Registered · Pending' }
  };

  let pendingReqMap = new Map();
  let homeReqUnsub = null;
  if(S.role !== 'host' && activeRegs.some(r => C.isRegLeader(r, S.user.uid) && r.teamMode === 'team')){
    homeReqUnsub = C.watchLeaderTeamRequests(S.user.uid, list => {
      pendingReqMap = new Map();
      (list || []).forEach(rq => {
        if(!rq?.hackathonId) return;
        pendingReqMap.set(rq.hackathonId, (pendingReqMap.get(rq.hackathonId) || 0) + 1);
      });
      if(curPath() === '/home' && !stale(t)){
        $$('[data-home-req]', view).forEach(el => {
          const cnt = pendingReqMap.get(el.dataset.homeReq) || 0;
          el.classList.toggle('hk-hidden', !cnt);
          el.textContent = `${cnt} Join Request${cnt === 1 ? '' : 's'}`;
        });
      }
    });
    const prevClean = S.cleanup;
    S.cleanup = () => { homeReqUnsub?.(); prevClean?.(); };
  }

  const renderYourHacks = () => {
    if(!activeRegs.length) return '';
    return `<div style="margin-bottom:28px">
      <div class="hk-sec"><h2><i data-lucide="ticket"></i>Your hackathons</h2><span class="hk-chip p">${activeRegs.length} active</span></div>
      <div class="hk-stack" style="gap:14px">
        ${activeRegs.map(r => {
          const h = hMap.get(r.hackathonId) || { id: r.hackathonId, title: r.hackathonTitle || 'Hackathon' };
          const st = ST_MAP[r.status] || ST_MAP.registered;
          const stepper = applicationStepperHtml({ reg: r, hasSubmission: h.submission?.open !== false, compact: true });
          const isRejected = r.status === 'rejected';
          const reqCount = C.isRegLeader(r, S.user.uid) ? (pendingReqMap.get(h.id) || 0) : 0;
          const actionBtn = isRejected
            ? ''
            : `<a class="hk-btn sm primary" href="#/my/${esc(h.id)}"><i data-lucide="layout-dashboard"></i>Open dashboard</a>`;
          return `<div class="hk-card-s" style="display:grid;gap:12px;border-left:4px solid var(--hk-p)">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
              <div style="display:flex;align-items:center;gap:10px">
                <div style="width:40px;height:40px;border-radius:10px;background-size:cover;background-position:center;${mediaStyle(h)}"></div>
                <div>
                  <h3 style="font-size:1.02rem">${esc(h.title || r.hackathonTitle)}</h3>
                  <div class="hk-xs hk-muted">${esc(h.brandName || h.hostName || 'Organiser')} · ${r.teamMode === 'solo' ? 'Solo' : 'Team ' + esc(r.teamName || '')}</div>
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <a class="hk-chip warn ${reqCount ? '' : 'hk-hidden'}" href="#/my/${esc(h.id)}" data-home-req="${esc(h.id)}">${reqCount} Join Request${reqCount === 1 ? '' : 's'}</a>
                <span class="hk-chip ${st.cls}"><i data-lucide="${st.ic}"></i>${st.label}</span>
                ${actionBtn}
              </div>
            </div>
            ${stepper}
          </div>`;
        }).join('')}
      </div>
    </div>`;
  };

  const renderHorizontalCard = (h, i) => {
    const [ml, mi] = MODE[h.mode] || MODE.offline || ['In-person', 'map-pin'];
    const hasImg = !!C.safeUrl(h.thumbURL || h.bannerURL);
    return `<a class="hk-card-h" href="hackathon.html?id=${esc(h.id)}" data-open="${esc(h.id)}" style="animation-delay:${Math.min(i, 12) * 40}ms">
      <div class="hk-card-media ${hasImg ? '' : 'hk-ph'}" style="${mediaStyle(h)}">${hasImg ? '' : esc(C.initials(h.title))}
        <div class="tl"><span class="hk-chip"><i data-lucide="${mi}"></i>${ml}</span>${h._campus ? '<span class="hk-chip gold"><i data-lucide="graduation-cap"></i>Campus</span>' : ''}</div>
      </div>
      <div class="hk-card-body">
        <div class="hk-card-host">${h.hostVerified ? '<i data-lucide="badge-check"></i>' : ''}<span>${esc(h.brandName || h.hostName || 'Host')}</span></div>
        <h3 class="hk-clamp2">${esc(h.title)}</h3>
        <p class="hk-clamp2">${esc(h.tagline || '')}</p>
        <div class="hk-meta"><span><i data-lucide="calendar-days"></i>${C.dateRange(h.startMs, h.endMs)}</span><span><i data-lucide="map-pin"></i>${esc(h.mode === 'online' ? 'Online' : (h.city || 'TBA'))}${h._dist != null && h.mode !== 'online' ? ` · ${C.fmtKm(h._dist)}` : ''}</span></div>
        <div class="hk-card-foot"><span class="hk-prize"><i data-lucide="trophy"></i>${h.prizePool ? C.money(h.prizePool) : 'Perks & swag'}</span><span class="hk-reg"><i data-lucide="users"></i>${h.regCount || 0} joined</span></div>
      </div>
    </a>`;
  };

  view.innerHTML = `<div class="hk-view">
    <div class="hk-page-h"><div><span class="hk-eyebrow">Discover</span><h1>Hey ${esc(firstName())}, ready to build?</h1></div><div class="hk-loc">${locChip()}</div></div>
    <div class="hk-search" style="margin-bottom:16px"><i data-lucide="search"></i><input class="hk-input" id="homeQ" placeholder="Search hackathons, colleges, cities, tags…" aria-label="Search hackathons"></div>
    ${renderYourHacks()}
    <div class="hk-sec">
      <h2><i data-lucide="compass"></i>All hackathons</h2>
      <div class="hk-chseg" id="homeFilters" style="margin-left:auto">
        <button type="button" class="on" data-filt="all">All</button>
        <button type="button" data-filt="campus">My campus</button>
        <button type="button" data-filt="nearby">Nearby</button>
        <button type="button" data-filt="closing">Closing soon</button>
      </div>
    </div>
    <div id="homeList" class="hk-stack" style="gap:14px"></div>
  </div>`;

  const drawList = () => {
    let filtered = [...displayList];
    if(homeFilter === 'campus'){
      filtered = filtered.filter(h => h._campus);
    } else if(homeFilter === 'nearby'){
      if(!S.loc){
        locModal();
        homeFilter = 'all';
        $$('#homeFilters button').forEach(b => b.classList.toggle('on', b.dataset.filt === 'all'));
        return;
      }
      filtered = filtered.filter(h => h._dist != null && h.mode !== 'online').sort((a, b) => a._dist - b._dist);
    } else if(homeFilter === 'closing'){
      filtered = filtered.filter(h => (h._phase || C.phase(h))?.key === 'closing').sort((a, b) => (a.regDeadlineMs || a.startMs) - (b.regDeadlineMs || b.startMs));
    } else {
      // Default order: my campus first, then registration closing soonest
      filtered.sort((a, b) => (b._campus ? 1 : 0) - (a._campus ? 1 : 0) || (a.regDeadlineMs || a.startMs || 9e15) - (b.regDeadlineMs || b.startMs || 9e15));
    }

    const listEl = $('#homeList', view);
    if(!listEl) return;
    listEl.innerHTML = filtered.length
      ? filtered.map((h, i) => renderHorizontalCard(h, i)).join('')
      : empty('compass', 'No hackathons in this view', 'Try switching to All or check back for new events.', '');
    icons();
  };

  $('#homeFilters', view)?.addEventListener('click', e => {
    const btn = e.target.closest('[data-filt]');
    if(!btn) return;
    homeFilter = btn.dataset.filt;
    $$('#homeFilters button', view).forEach(b => b.classList.toggle('on', b === btn));
    if(homeFilter === 'nearby' && !S.loc){
      locModal();
    }
    drawList();
  });

  $('#homeQ', view)?.addEventListener('keydown', e => {
    if(e.key === 'Enter'){
      S.f = { ...S.f, q: e.target.value.trim() };
      nav('#/explore');
    }
  });

  drawList();
}


/* ---------- Explore ---------- */
async function explore(t){
  await Promise.all([ensureAll(), S.role !== 'host' ? ensureRegs() : Promise.resolve()]); if(stale(t)) return;
  const all = enriched(), tagCount = {}, regIds = new Set((S.regs || []).map(r => r.hackathonId));
  all.forEach(h => (h.tags || []).forEach(x => tagCount[x] = (tagCount[x] || 0) + 1));
  const tags = Object.entries(tagCount).sort((a, b) => b[1] - a[1]).slice(0, 12).map(x => x[0]);
  const sel = (id, opts, v) => `<select class="hk-select" id="${id}" style="min-height:46px;width:auto;min-width:130px">${opts.map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  view.innerHTML = `<div class="hk-view">
    <div class="hk-page-h"><div><span class="hk-eyebrow">Explore</span><h1>All hackathons</h1><p>Filter by mode, fee, timing and more.</p></div><div class="hk-loc">${locChip()}</div></div>
    <div class="hk-toolbar"><div class="hk-search"><i data-lucide="search"></i><input class="hk-input" id="fq" value="${esc(S.f.q)}" placeholder="Search…" aria-label="Search"></div>
      ${sel('fmode', [['', 'Any mode'], ['offline', 'In-person'], ['online', 'Online'], ['hybrid', 'Hybrid']], S.f.mode)}${sel('ffee', [['', 'Any fee'], ['free', 'Free'], ['paid', 'Paid']], S.f.fee)}
      ${sel('fwhen', [['', 'Upcoming & live'], ['open', 'Registration open'], ['live', 'Live now'], ['ended', 'Ended']], S.f.when)}${sel('fsort', [['trending', 'Trending'], ['nearest', 'Nearest'], ['soonest', 'Starting soon'], ['prize', 'Prize pool'], ['newest', 'Newest']], S.f.sort)}
      <button type="button" class="hk-chip btn ${S.f.savedOnly ? 'on' : ''}" id="fSavedBtn"><i data-lucide="${S.f.savedOnly ? 'bookmark-check' : 'bookmark'}"></i>Saved (${S.bookmarks.size})</button></div>
    ${tags.length ? `<div class="hk-rail" style="display:flex;gap:8px;margin-bottom:10px">${tags.map(x => `<button class="hk-chip btn ${S.f.tag === x ? 'on' : ''}" style="flex:0 0 auto" data-tag="${esc(x)}">#${esc(x)}</button>`).join('')}</div>` : ''}
    <div id="exGrid"></div></div>`;
  const draw = () => {
    const f = S.f, q = f.q.toLowerCase();
    let l = all.filter(h => {
      if(f.savedOnly && !S.bookmarks.has(h.id)) return false;
      const k = (h._phase || C.phase(h))?.key;
      if(f.when === 'ended' ? !(k === 'ended' || k === 'closed') : (k === 'ended' || k === 'closed')) return false;
      if(f.when === 'open' && !['open', 'closing'].includes(k)) return false;
      if(f.when === 'live' && k !== 'live') return false;
      if(f.mode && h.mode !== f.mode) return false;
      if(f.fee === 'free' && +h.fee > 0) return false; if(f.fee === 'paid' && !(+h.fee > 0)) return false;
      if(f.tag && !(h.tags || []).includes(f.tag)) return false;
      if(q && ![h.title, h.tagline, h.brandName, h.college, h.city, (h.tags || []).join(' ')].join(' ').toLowerCase().includes(q)) return false;
      return true;
    });
    const by = { trending: (a, b) => b._trend - a._trend, nearest: (a, b) => (a._dist ?? 1e9) - (b._dist ?? 1e9), soonest: (a, b) => (a.startMs || 9e15) - (b.startMs || 9e15), prize: (a, b) => (b.prizePool || 0) - (a.prizePool || 0), newest: (a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0) };
    l.sort(by[f.sort] || by.trending);
    $('#exGrid').innerHTML = l.length ? `<div class="hk-cards">${l.map((h, i) => card(h, i, { registered: regIds.has(h.id), role: S.role, showBookmark: true, bookmarked: S.bookmarks.has(h.id) })).join('')}</div>` : empty('search-x', f.savedOnly ? 'No saved hackathons match' : 'No hackathons match', f.savedOnly ? 'Tap the bookmark icon on any hackathon card to save it here.' : 'Try clearing a filter or searching something broader.', '<button class="hk-btn" data-act="clear-filters">Clear filters</button>');
    icons();
  };
  const bind = (id, k) => $(id).addEventListener('input', e => { S.f[k] = e.target.value; draw(); });
  bind('#fq', 'q'); bind('#fmode', 'mode'); bind('#ffee', 'fee'); bind('#fwhen', 'when'); bind('#fsort', 'sort');
  $('#fSavedBtn')?.addEventListener('click', () => {
    S.f.savedOnly = !S.f.savedOnly;
    const sb = $('#fSavedBtn');
    if(sb){
      sb.classList.toggle('on', S.f.savedOnly);
      sb.innerHTML = `<i data-lucide="${S.f.savedOnly ? 'bookmark-check' : 'bookmark'}"></i>Saved (${S.bookmarks.size})`;
    }
    draw();
  });
  $$('[data-tag]').forEach(b => b.onclick = () => { S.f.tag = S.f.tag === b.dataset.tag ? '' : b.dataset.tag; $$('[data-tag]').forEach(x => x.classList.toggle('on', x.dataset.tag === S.f.tag)); draw(); });
  draw();
}

/* ---------- Detail ---------- */
async function getH(id, { fresh = false } = {}){
  let h = fresh ? null : S.all?.find(x => x.id === id);
  if(!h){
    try { h = await C.fetchOne(id, { fresh }); } catch { h = null; }
    if(!h && fresh) h = S.all?.find(x => x.id === id) || null;
  }
  if(h && Array.isArray(S.all)){
    const idx = S.all.findIndex(x => x.id === id);
    if(idx >= 0) S.all[idx] = h;
  }
  return h ? C.enrich([h], { loc: S.loc, college: myCollege() })[0] : null;
}
async function getReg(id){
  return C.getRegistration(id, S.user.uid, { fresh: true }).catch(() => null);
}
async function detail(t, id){
  if(!S.all) await ensureAll();
  const h = await getH(id, { fresh: true }); if(stale(t)) return;
  if(!h){ view.innerHTML = `<div class="hk-view">${empty('search-x', 'Hackathon not found', 'It may have been removed or is not published yet.', '<a class="hk-btn" href="#/home">Back to home</a>')}</div>`; return; }
  const reg = await getReg(id); if(stale(t)) return;
  const own = C.isHackHost(h, S.user), ph = h._phase;
  const partBanned = !!(S.hk?.participantBlocked || S.hk?.banned);
  const isLeaderReg = !!(reg && reg.uid === S.user.uid);
  const isSaved = S.bookmarks.has(h.id);
  let cta;
  if(own) cta = `<a class="hk-btn gold" href="#/host/manage/${h.id}"><i data-lucide="users"></i>Manage</a><a class="hk-btn" href="#/host/edit/${h.id}"><i data-lucide="pencil"></i>Edit</a>`;
  else if(S.role === 'host') cta = `<button class="hk-btn" disabled>Log in as participant to register</button>`;
  else if(partBanned) cta = `<button class="hk-btn danger" type="button" data-act="part-banned"><i data-lucide="ban"></i>Participation paused · Resolve</button>`;
  else if(reg) cta = `<a class="hk-btn primary" href="#/my/${h.id}"><i data-lucide="layout-dashboard"></i>Open my dashboard</a>${isLeaderReg ? `<button class="hk-btn danger" data-act="cancel-reg" data-id="${h.id}">Cancel</button>` : ''}`;
  else if(h.status !== 'approved') cta = `<button class="hk-btn" disabled>Not open for registration</button>`;
  else if(C.canRegister(h)) cta = `<button class="hk-btn primary lg" data-act="register" data-id="${h.id}"><i data-lucide="ticket-check"></i>Register now</button>`;
  else cta = `<button class="hk-btn" disabled>${ph.label}</button>`;
  const bmSidebarBtn = `<button type="button" class="hk-btn sm ${isSaved ? 'gold' : ''}" data-act="bookmark" data-id="${esc(h.id)}"><i data-lucide="${isSaved ? 'bookmark-check' : 'bookmark'}"></i>${isSaved ? 'Saved' : 'Save hackathon'}</button>`;
  const notice = h.status !== 'approved' ? `<div class="hk-banner" style="margin:14px 0 0"><i data-lucide="eye"></i><div class="grow"><b>Preview</b><div class="hk-sm hk-muted">Status: ${statusBadge(h.status)} ${h.adminNote ? '· ' + esc(h.adminNote) : ''}</div></div></div>` : '';
  const banNote = partBanned ? `<div class="hk-msg err" style="margin:14px 0 0"><i data-lucide="ban"></i><span>Your participant access has been paused by an admin.${S.hk?.banReason ? ' Reason: ' + esc(S.hk.banReason) : ''} You cannot register for new hackathons. <a href="mailto:support@campusconnectone.online" style="text-decoration:underline;font-weight:700">Contact support</a></span></div>` : '';
  const regNote = reg ? `<div class="hk-banner" style="margin:14px 0 0"><i data-lucide="party-popper" style="color:var(--hk-p)"></i><div class="grow"><b>You're registered${!isLeaderReg ? ' (Joined as teammate)' : ''}</b><div class="hk-sm hk-muted">${reg.teamMode === 'solo' ? 'Solo' : 'Team ' + esc(reg.teamName || '')} · status: ${esc(reg.status)}</div></div></div>` : '';
  const cd = countdownHtml(h, reg, reg?.status === 'selected');
  view.innerHTML = `<div class="hk-view"><button class="hk-btn ghost sm" data-act="back" style="margin-bottom:12px"><i data-lucide="arrow-left"></i>Back</button>
    ${detailHeader(h)}${notice}${banNote}${regNote}${cd ? `<div style="margin:14px 0 0">${cd}</div>` : ''}
    <div class="hk-detail"><div>${detailBody(h, { showTeammates: true, showQa: true, showGallery: isWinnerRevealOpen(h) })}</div>${factsCard(h, `<div class="hk-cta-inline" style="display:grid;gap:10px">${cta}${bmSidebarBtn}</div>${calendarButtonsHtml(h)}`)}</div>
    <div class="hk-sticky-cta">${cta}</div>
    <div style="margin-top:18px"><button class="hk-btn sm" data-act="share" data-id="${h.id}" data-title="${esc(h.title)}"><i data-lucide="share-2"></i>Share</button></div></div>`;
  bindTabs(view);
  mountTeammatesPanel($('#hkTeammatesPanel', view), { h, user: S.user, hk: S.hk, reg, onJoined: code => registerModal(h, code) });
  mountQaPanel($('#hkQaPanel', view), { h, user: S.user, hk: S.hk, isHost: own });
  if(isWinnerRevealOpen(h)) mountGalleryPanel($('#hkGalleryPanel', view), { h });
  const stopTimer = startCountdowns(view);
  S.cleanup = () => { stopTimersSafe(stopTimer); };
  S.cur = h;
}
function stopTimersSafe(fn){ try { fn?.(); } catch {} }

function showBannedParticipantModal(){
  modal('Participation paused', `<div class="hk-stack">
    <div class="hk-msg err"><i data-lucide="ban"></i><span>Your participant account is blocked from registering for new hackathons.${S.hk?.banReason ? ' <b>Reason:</b> ' + esc(S.hk.banReason) : ''}</span></div>
    <p class="hk-sm hk-muted">You can still view your existing registered hackathons and submissions under <b>My hackathons</b>, but new registrations are disabled.</p>
    <div class="hk-card-s" style="padding:14px;display:grid;gap:8px">
      <b style="font-size:.9rem">How to resolve this</b>
      <p class="hk-sm hk-muted">Email our support team from your registered Gmail (<b>${esc(S.user?.email || '')}</b>) explaining your issue or appeal. Our team reviews requests within 24–48 hours.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px">
        <a class="hk-btn primary sm" href="mailto:support@campusconnectone.online?subject=${encodeURIComponent('Participant account review: ' + (S.user?.email || ''))}"><i data-lucide="mail"></i>Email support@campusconnectone.online</a>
        <button type="button" class="hk-btn sm" id="copySupBtn"><i data-lucide="copy"></i>Copy email</button>
        <a class="hk-btn sm" href="contact.html"><i data-lucide="life-buoy"></i>Support page</a>
      </div>
    </div>
  </div>`, {
    onMount(b){
      $('#copySupBtn', b)?.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText('support@campusconnectone.online'); toast('Support email copied'); }
        catch { toast('support@campusconnectone.online', 'info'); }
      });
    }
  });
}

function registerModal(h, initJoinCode = ''){
  if(S.hk?.participantBlocked || S.hk?.banned){ showBannedParticipantModal(); return; }
  const hk = S.hk, max = Math.max(1, +h.teamMax || 1), min = Math.max(1, +h.teamMin || 1), soloOnly = max <= 1, teamOnly = min > 1;
  const cleanInitCode = String(initJoinCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const initMode = (!soloOnly && cleanInitCode) ? 'join' : (teamOnly ? 'team' : 'solo');
  const rf = h.regFields || {};
  const optList = (arr, sel = '') => arr.map(v => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(v)}</option>`).join('');
  const memRow = (i, m = {}) => `<div class="hk-mem-card hk-mem" data-i="${i}">
    <div class="hk-mem-head"><span>Member #${i + 2}</span><button type="button" class="hk-btn icon sm ghost" data-rm aria-label="Remove member"><i data-lucide="x"></i></button></div>
    <div class="hk-grid3">
      <div class="hk-field"><label>Full name *</label><input class="hk-input" name="mn" placeholder="Full name *" required value="${esc(m.name || '')}" maxlength="80"></div>
      <div class="hk-field"><label>Gmail / Email *</label><input class="hk-input" name="me" type="email" placeholder="Gmail / Email *" required value="${esc(m.email || '')}"></div>
      <div class="hk-field"><label>Contact no.</label><input class="hk-input" name="mp" inputmode="tel" placeholder="Optional phone" value="${esc(m.phone || '')}"></div>
    </div>
    <div class="hk-grid3">
      <div class="hk-field"><label>College / University *</label><input class="hk-input" name="mcol" placeholder="College / University *" required value="${esc(m.college || '')}" maxlength="120"></div>
      <div class="hk-field"><label>Course *</label><select class="hk-select" name="mc" required aria-label="Course"><option value="">Select course *</option>${optList(C.COURSES, m.course || '')}</select></div>
      <div class="hk-field"><label>Year *</label><select class="hk-select" name="my" required aria-label="Year"><option value="">Select year *</option>${optList(C.YEARS, m.year || '')}</select></div>
    </div>
    <div class="hk-xs hk-muted hk-hidden" data-mem-lookup></div>
    <div class="hk-field-err hk-hidden" data-mem-err></div>
  </div>`;

  const extraProfileFields = [
    (rf.askGithub || rf.reqGithub) ? `<div class="hk-field"><label>GitHub profile URL <small>${rf.reqGithub ? 'required' : 'optional'}</small></label><input class="hk-input" name="github" type="url" ${rf.reqGithub ? 'required' : ''} placeholder="https://github.com/username" value="${esc(hk.github || S.site?.githubURL || '')}"></div>` : '',
    (rf.askLinkedin || rf.reqLinkedin) ? `<div class="hk-field"><label>LinkedIn profile URL <small>${rf.reqLinkedin ? 'required' : 'optional'}</small></label><input class="hk-input" name="linkedin" type="url" ${rf.reqLinkedin ? 'required' : ''} placeholder="https://linkedin.com/in/username" value="${esc(hk.linkedin || S.site?.linkedinURL || '')}"></div>` : '',
    (rf.askPortfolio || rf.reqPortfolio) ? `<div class="hk-field"><label>Portfolio / Resume link <small>${rf.reqPortfolio ? 'required' : 'optional'}</small></label><input class="hk-input" name="portfolio" type="url" ${rf.reqPortfolio ? 'required' : ''} placeholder="https://…" value="${esc(hk.portfolio || S.site?.websiteURL || '')}"></div>` : ''
  ].filter(Boolean).join('');

  const customRegFields = (rf.customFields || []).filter(cf => (cf.label || '').trim()).map((cf, i) => `
    <div class="hk-field"><label>${esc(cf.label)} <small>${cf.required ? 'required' : 'optional'}</small></label>
      ${cf.type === 'textarea'
        ? `<textarea class="hk-textarea" data-cf-ans="${i}" style="min-height:80px" ${cf.required ? 'required' : ''} placeholder="Enter your answer…"></textarea>`
        : `<input class="hk-input" data-cf-ans="${i}" type="${cf.type === 'url' ? 'url' : 'text'}" ${cf.required ? 'required' : ''} placeholder="${cf.type === 'url' ? 'https://…' : 'Enter your answer…'}">`
      }
    </div>`).join('');

  modal(`Register · ${h.title}`, `<form class="hk-form" id="regForm" novalidate>
    <div class="hk-msg ok"><i data-lucide="mail-check"></i><span>A confirmation email goes to <b>${esc(S.user.email || '')}</b> from team@campusconnectone.online. The team leader receives all updates.</span></div>
    ${soloOnly ? '<input type="hidden" name="teamMode" value="solo"><div class="hk-chip">Solo hackathon</div>' : `<div class="hk-field"><label>How are you joining?</label><div class="hk-seg" id="tm">${teamOnly ? '' : `<button type="button" class="${initMode === 'solo' ? 'on' : ''}" data-m="solo">Solo</button>`}<button type="button" class="${initMode === 'team' ? 'on' : ''}" data-m="team">Create Team</button><button type="button" class="${initMode === 'join' ? 'on' : ''}" data-m="join">Join with Code</button></div><input type="hidden" name="teamMode" value="${initMode}"></div>
    <div id="joinBox" class="${initMode === 'join' ? '' : 'hk-hidden'} hk-form">
      <div class="hk-card-s hk-stack" style="gap:10px">
        <div class="hk-field" style="margin:0"><label for="joinCodeIn">Team invite code</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <input class="hk-input" id="joinCodeIn" name="joinCode" maxlength="12" value="${esc(cleanInitCode)}" placeholder="e.g. X7K9P2" style="flex:1;min-width:160px;text-transform:uppercase;font-weight:700;letter-spacing:.08em">
            <button type="button" class="hk-btn sm" id="joinLookupBtn"><i data-lucide="search"></i>Check Team</button>
          </div>
        </div>
        <div id="joinPreview" class="hk-sm hk-muted">Ask your team leader for their 6-character invite code from their dashboard, then join using your own account.</div>
      </div>
    </div>
    <div id="teamBox" class="${initMode === 'team' ? '' : 'hk-hidden'} hk-form"><div class="hk-field"><label>Team name</label><input class="hk-input" name="teamName" maxlength="60" placeholder="e.g. Null Pointers"></div>
      <div class="hk-field"><label>Team members <small>you are the team leader · ${min > 1 ? `${min - 1} to ` : 'up to '}${max - 1} more (optional if members join via invite code later)</small></label><div id="mems" class="hk-stack"></div><button type="button" class="hk-btn sm" id="addMem"><i data-lucide="user-plus"></i>Add member manually</button></div></div>`}
    <div id="leaderFs" class="${initMode === 'join' ? 'hk-hidden' : ''} hk-stack">
      <fieldset class="hk-fs"><legend>Team leader (you)</legend><div class="hk-grid2"><div class="hk-field"><label>Full name</label><input class="hk-input" name="name" required value="${esc(hk.displayName || '')}"></div><div class="hk-field"><label>Phone</label><input class="hk-input" name="phone" inputmode="tel" required value="${esc(hk.phone || '')}"></div></div>
      <div class="hk-grid2"><div class="hk-field"><label>College</label><input class="hk-input" name="college" required value="${esc(myCollege())}"></div><div class="hk-field"><label>Course &amp; Year</label><input class="hk-input" name="year" value="${esc([hk.course, hk.year].filter(Boolean).join(' · '))}"></div></div></fieldset>
      ${(extraProfileFields || customRegFields) ? `<fieldset class="hk-fs"><legend>Additional organiser questions</legend>${extraProfileFields}${customRegFields}</fieldset>` : ''}
      ${+h.fee > 0 ? `<div class="hk-msg ok"><i data-lucide="ticket"></i><span>Entry fee ${C.money(h.fee)} per team. The organiser will contact you to collect it.</span></div>` : ''}
      <label class="hk-check"><input type="checkbox" name="agree"><span>I have read the rules and agree to share these details with the organisers.</span></label>
    </div>
    <div id="regErr" class="hk-msg err hk-hidden"></div>
    <button class="hk-btn primary lg block" id="regSubmitBtn" type="submit">${initMode === 'join' ? 'Join Team Now' : 'Confirm registration'}</button></form>`, { wide: !soloOnly, onMount(b, close){
    const f = $('#regForm', b), err = m => { const e = $('#regErr', b); e.classList.toggle('hk-hidden', !m); e.innerHTML = m ? `<i data-lucide="circle-alert"></i><span>${esc(m)}</span>` : ''; icons(); };
    const mems = $('#mems', b), count = () => mems ? mems.children.length : 0;
    const bannedCache = new Map();
    const checkMemberBan = async (cardEl) => {
      const emailEl = $('[name="me"]', cardEl), errEl = $('[data-mem-err]', cardEl);
      if(!emailEl || !errEl) return false;
      const em = emailEl.value.trim().toLowerCase();
      if(!em || !/^\S+@\S+\.\S+$/.test(em)){
        emailEl.classList.remove('err'); errEl.classList.add('hk-hidden'); errEl.innerHTML = '';
        return false;
      }
      let res = bannedCache.has(em) ? bannedCache.get(em) : await C.checkBannedEmail(em);
      bannedCache.set(em, res);
      if(res){
        emailEl.classList.add('err');
        errEl.classList.remove('hk-hidden');
        errEl.innerHTML = `<i data-lucide="ban"></i><span><b>Banned:</b> ${esc(em)} is blocked from participating.${res.reason ? ' (' + esc(res.reason) + ')' : ''}</span>`;
        icons();
        return true;
      }
      emailEl.classList.remove('err');
      errEl.classList.add('hk-hidden');
      errEl.innerHTML = '';
      return false;
    };
    const profileCache = new Map();
    const lookupTimers = new WeakMap();
    const runMemberEmailLookup = async (cardEl) => {
      const emailEl = $('[name="me"]', cardEl), lookEl = $('[data-mem-lookup]', cardEl);
      if(!emailEl || !lookEl) return;
      const em = emailEl.value.trim().toLowerCase();
      if(!em || !/^\S+@\S+\.\S+$/.test(em)){
        lookEl.classList.add('hk-hidden');
        lookEl.textContent = '';
        return;
      }
      lookEl.classList.remove('hk-hidden');
      lookEl.style.color = 'var(--hk-muted)';
      lookEl.textContent = 'Checking registered profile…';
      let prof = profileCache.has(em) ? profileCache.get(em) : await C.lookupProfileByEmail(em).catch(() => null);
      profileCache.set(em, prof || null);
      if(emailEl.value.trim().toLowerCase() !== em) return;
      if(prof){
        const fillField = (sel, val) => {
          const inp = $(sel, cardEl);
          if(!inp || !val) return;
          if(!inp.value.trim() || inp.dataset.autofill === '1'){
            inp.value = val;
            inp.dataset.autofill = '1';
          }
        };
        fillField('[name="mn"]', prof.displayName || prof.name || '');
        fillField('[name="mcol"]', prof.college || '');
        fillField('[name="mc"]', prof.course || '');
        fillField('[name="my"]', prof.year || '');
        lookEl.style.color = 'var(--hk-p)';
        lookEl.textContent = '✓ Found registered student profile — prefilled (you can edit)';
      } else {
        lookEl.style.color = 'var(--hk-muted)';
        lookEl.textContent = 'Not registered on Campus Connect One yet — enter details manually.';
      }
    };
    const add = () => { if(count() >= max - 1) return toast(`Maximum team size is ${max}.`, 'error'); mems.insertAdjacentHTML('beforeend', memRow(count())); icons(); };
    if(mems){
      for(let i = 0; i < Math.max(0, min - 1); i++) mems.insertAdjacentHTML('beforeend', memRow(i));
      $('#addMem', b).onclick = add;
      mems.onclick = e => { const r = e.target.closest('[data-rm]'); if(r) r.closest('.hk-mem').remove(); };
      mems.addEventListener('change', e => {
        const cardEl = e.target.closest('.hk-mem');
        if(e.target.name === 'me' && cardEl){ checkMemberBan(cardEl); runMemberEmailLookup(cardEl); }
        else if(['mn', 'mcol', 'mc', 'my'].includes(e.target.name)){ delete e.target.dataset.autofill; }
      });
      mems.addEventListener('focusout', e => {
        const cardEl = e.target.closest('.hk-mem');
        if(e.target.name === 'me' && cardEl) checkMemberBan(cardEl);
      });
      mems.addEventListener('input', e => {
        const cardEl = e.target.closest('.hk-mem');
        if(e.target.name === 'me' && cardEl){
          $('[data-mem-err]', cardEl)?.classList.add('hk-hidden');
          e.target.classList.remove('err');
          clearTimeout(lookupTimers.get(cardEl));
          lookupTimers.set(cardEl, setTimeout(() => runMemberEmailLookup(cardEl), 320));
        } else if(['mn', 'mcol', 'mc', 'my'].includes(e.target.name)){
          delete e.target.dataset.autofill;
        }
      });
    }
    const syncModeUi = mode => {
      $('#teamBox', b)?.classList.toggle('hk-hidden', mode !== 'team');
      $('#joinBox', b)?.classList.toggle('hk-hidden', mode !== 'join');
      $('#leaderFs', b)?.classList.toggle('hk-hidden', mode === 'join');
      const sb = $('#regSubmitBtn', b);
      if(sb) sb.textContent = mode === 'join' ? 'Join / Request Team' : 'Confirm registration';
    };
    const runJoinLookup = async () => {
      const code = ($('#joinCodeIn', b)?.value || '').trim().toUpperCase();
      const prev = $('#joinPreview', b);
      if(!prev) return;
      if(code.length < 4){ prev.innerHTML = '<span style="color:var(--hk-bad)">Enter at least 4 characters.</span>'; return; }
      prev.innerHTML = '<span class="hk-spin"></span> Checking team code…';
      try {
        const res = await C.lookupTeamCode(code);
        const cd = res.codeDoc || {};
        if(cd.hackathonId !== h.id){
          prev.innerHTML = `<span style="color:var(--hk-bad)">Code <b>${esc(res.code)}</b> belongs to "${esc(res.h?.title || 'another hackathon')}".</span>`;
          return;
        }
        const slotsLeft = Math.max(0, (+h.teamMax || +cd.teamMax || 1) - (+cd.teamSize || 1));
        const posterThumb = C.safeUrl(cd.posterURL || h.thumbURL || h.bannerURL);
        prev.innerHTML = `<div class="hk-msg ok" style="padding:10px 12px;align-items:center">
          ${posterThumb ? `<img src="${esc(posterThumb)}" alt="" style="width:42px;height:42px;border-radius:8px;object-fit:cover;flex:none">` : `<i data-lucide="users"></i>`}
          <span>Team <b>${esc(cd.teamName || cd.leaderName || 'Team')}</b> · Leader: ${esc(cd.leaderName || 'Organiser')}${cd.college ? ' · ' + esc(cd.college) : ''} · ${slotsLeft > 0 ? `${slotsLeft} open spot${slotsLeft === 1 ? '' : 's'}` : 'Team is currently full'}</span>
        </div>`;
        icons(prev);
      } catch(e){
        prev.innerHTML = `<span style="color:var(--hk-bad)">${esc(e?.message || 'Team code not found.')}</span>`;
      }
    };
    $('#joinLookupBtn', b)?.addEventListener('click', runJoinLookup);
    if(initMode === 'join' && cleanInitCode) runJoinLookup();
    $('#tm', b)?.addEventListener('click', e => {
      const bt = e.target.closest('[data-m]');
      if(!bt) return;
      $$('#tm button', b).forEach(x => x.classList.toggle('on', x === bt));
      f.teamMode.value = bt.dataset.m;
      syncModeUi(bt.dataset.m);
      err('');
    });
    icons();
    f.onsubmit = async ev => {
      ev.preventDefault(); err('');
      const d = Object.fromEntries(new FormData(f).entries());
      if(d.teamMode === 'join'){
        const code = ($('#joinCodeIn', b)?.value || '').trim().toUpperCase();
        if(!code) return err('Enter a team invite code.');
        const btn = $('#regSubmitBtn', b);
        btn.disabled = true; btn.innerHTML = '<span class="hk-spin"></span> Sending request…';
        try {
          const res = await C.joinTeamByCodeOrRequest(h, S.user, S.hk, S.site, code);
          S.regs = null; S.all = null; close();
          if(res?.mode === 'joined'){
            showApprovalCheckModal({
              title: 'Joined Team!',
              subtitle: `You claimed your pre-approved slot on Team ${res.reg?.teamName || ''}. Opening your dashboard.`,
              onDone: () => nav('#/my/' + h.id)
            });
          } else {
            toast('Join request sent to the Team Leader for approval!', 'info');
            nav('#/h/' + h.id);
          }
        } catch(e){
          err(e?.message || 'Could not join team.');
          btn.disabled = false; btn.textContent = 'Join / Request Team';
        }
        return;
      }
      if(d.name.trim().length < 2) return err('Enter your full name.');
      if(!/^[6-9]\d{9}$/.test(d.phone.replace(/\D/g, '').slice(-10))) return err('Enter a valid 10-digit mobile number.');
      if(!d.college.trim()) return err('Enter your college.');
      let members = [];
      if(d.teamMode === 'team'){
        if(!(d.teamName || '').trim()) return err('Give your team a name.');
        const memCards = $$('.hk-mem', b);
        members = memCards.map(r => ({
          el: r,
          name: ($('[name="mn"]', r)?.value || '').trim(),
          email: ($('[name="me"]', r)?.value || '').trim().toLowerCase(),
          phone: ($('[name="mp"]', r)?.value || '').trim(),
          college: ($('[name="mcol"]', r)?.value || '').trim(),
          course: ($('[name="mc"]', r)?.value || '').trim(),
          year: ($('[name="my"]', r)?.value || '').trim()
        }));
        if(members.length + 1 < min) return err(`This hackathon needs at least ${min} members including you.`);
        if(members.length + 1 > max) return err(`Maximum team size is ${max}.`);
        for(let idx = 0; idx < members.length; idx++){
          const m = members[idx], n = idx + 2;
          if(m.name.length < 2) return err(`Enter full name for Member #${n}.`);
          if(!/^\S+@\S+\.\S+$/.test(m.email)) return err(`Enter a valid Gmail / email for Member #${n}.`);
          if(m.phone && m.phone.replace(/\D/g, '').length < 10) return err(`Member #${n} phone must be 10 digits or left blank.`);
          if(m.college.length < 2) return err(`Enter college / university for Member #${n}.`);
          if(!m.course) return err(`Select course for Member #${n}.`);
          if(!m.year) return err(`Select year for Member #${n}.`);
        }
        const leaderEmail = (S.user.email || '').trim().toLowerCase();
        if(members.some(m => m.email === leaderEmail)) return err('You are already listed as Team Leader; do not repeat your own email in members.');
        const seenEmails = new Set();
        for(const m of members){
          if(seenEmails.has(m.email)) return err(`Duplicate team member email: ${m.email}`);
          seenEmails.add(m.email);
        }
        const banFlags = await Promise.all(members.map(m => checkMemberBan(m.el)));
        if(banFlags.some(Boolean)) return err('One or more team member emails are banned from hackathons.');
        members = members.map(({ el, ...clean }) => clean);
      }
      if(rf.reqGithub && !(d.github || '').trim()) return err('GitHub profile URL is required.');
      if((d.github || '').trim() && !C.isUrl(d.github)) return err('GitHub URL must start with https://');
      if(rf.reqLinkedin && !(d.linkedin || '').trim()) return err('LinkedIn profile URL is required.');
      if((d.linkedin || '').trim() && !C.isUrl(d.linkedin)) return err('LinkedIn URL must start with https://');
      if(rf.reqPortfolio && !(d.portfolio || '').trim()) return err('Portfolio / Resume link is required.');
      if((d.portfolio || '').trim() && !C.isUrl(d.portfolio)) return err('Portfolio / Resume link must start with https://');

      const customAnswers = [];
      const activeCustom = (rf.customFields || []).filter(cf => (cf.label || '').trim());
      for(let i = 0; i < activeCustom.length; i++){
        const cf = activeCustom[i];
        const val = ($(`[data-cf-ans="${i}"]`, b)?.value || '').trim();
        if(cf.required && !val) return err(`${cf.label} is required.`);
        if(val && cf.type === 'url' && !C.isUrl(val)) return err(`${cf.label} must be a valid link starting with https://`);
        if(val) customAnswers.push({ id: cf.id || ('q' + i), label: cf.label, type: cf.type || 'text', value: val });
      }

      if(!d.agree) return err('Please accept the rules to continue.');
      const btn = $('button[type=submit]', b); btn.disabled = true; btn.innerHTML = '<span class="hk-spin"></span> Registering…';
      try {
        await C.registerFor(h, S.user, {
          name: d.name.trim(), phone: d.phone.replace(/\D/g, '').slice(-10), email: S.user.email || '',
          college: d.college.trim(), year: (d.year || '').trim(), course: hk.course || S.site?.course || '', branch: hk.branch || S.site?.branch || '',
          city: hk.city || '', level: hk.level || '', gender: hk.gender || '', skills: hk.skills || '', bio: hk.bio || S.site?.bio || '',
          github: (d.github || '').trim() || hk.github || S.site?.githubURL || '',
          linkedin: (d.linkedin || '').trim() || hk.linkedin || S.site?.linkedinURL || '',
          portfolio: (d.portfolio || '').trim() || hk.portfolio || S.site?.websiteURL || '',
          customAnswers,
          photoURL: hk.photoURL || S.site?.photoURL || S.user?.photoURL || '',
          teamMode: d.teamMode, teamName: d.teamMode === 'team' ? d.teamName.trim() : '', members, teamSize: members.length + 1
        });
        S.regs = null; S.all = null; close(); toast('You are registered! Check your email.');
        const subCfg = C.normalizeSubmissionConfig(h.submission);
        const dl = +(subCfg.ideaDeadlineMs || subCfg.deadlineMs || 0);
        const subOpenNow = subCfg.open !== false && (!dl || Date.now() <= dl);
        nav(subOpenNow ? ('#/my/' + h.id + '/sub') : ('#/my/' + h.id));
      } catch(e){
        console.error('[Registration]', e);
        const isPerm = e?.code === 'permission-denied' || /permission|insufficient/i.test(e?.message || '');
        err(isPerm ? 'Registration blocked by Firestore rules (or your account was restricted). Deploy the updated firestore.rules in Firebase Console and refresh.' : (e?.message || 'Registration failed. Please try again.'));
        btn.disabled = false; btn.textContent = 'Confirm registration';
      }
    };
  } });
}

/* ---------- My hackathons ---------- */
async function myHacks(t){
  await ensureAll(); if(stale(t)) return;
  const hMap = new Map((S.all || []).map(h => [h.id, h]));
  let stopTimers = null, unsubRegs = null, unsubSubs = null, unsubCerts = null, certById = new Map();
  const hackUnsubs = new Map(), teamSubUnsubs = new Map();
  let curRegs = [], subMap = new Map(), certMap = new Map();
  const ST_MAP = {
    selected: { cls: 'selected', ic: 'award', label: 'Finalist · Selected' },
    shortlisted: { cls: 'shortlisted', ic: 'sparkles', label: 'Shortlisted · Next Round' },
    waitlisted: { cls: 'waitlisted', ic: 'hourglass', label: 'Waitlisted' },
    rejected: { cls: 'rejected', ic: 'circle-x', label: 'Not Selected' },
    registered: { cls: 'registered', ic: 'clock', label: 'Registered · Pending' }
  };

  const paintRegs = () => {
    if(stale(t) || curPath() !== '/my') return;
    const regs = curRegs;
    const now = Date.now();
    const cardsHtml = regs.map(r => {
      const h = hMap.get(r.hackathonId) || { id: r.hackathonId, title: r.hackathonTitle || 'Hackathon' };
      const st = ST_MAP[r.status] || ST_MAP.registered;
      const rounds = C.roundsOf(h);
      const curIdx = r.stage || 0;
      const curRound = rounds[curIdx]?.name || '';
      const roundLine = rounds.length
        ? `<div class="hk-sm hk-muted">Process: <b>${esc(curRound || 'Completed')}</b> (Step ${Math.min(curIdx + 1, rounds.length)} of ${rounds.length})</div>`
        : '';

      const winRev = h.submission?.winnerReveal || {};
      const winArr = Array.isArray(winRev.winners) ? winRev.winners : [];
      const isRevealed = !!(winRev.announced && (!winRev.revealAtMs || now >= winRev.revealAtMs));
      const leaderUid = r.uid || S.user.uid;
      const myWin = isRevealed ? winArr.find(w => w.uid === leaderUid || w.uid === S.user.uid) : null;
      const isWinnerCard = !!(myWin || (isRevealed && !winArr.length && r.status === 'selected'));
      const mySub = subMap.get(r.hackathonId) || null;
      const protoSub = typeof C.getPrototypeSubmission === 'function' ? C.getPrototypeSubmission(mySub) : null;
      const appStatus = computeApplicationStatus({
        reg: r,
        sub: mySub,
        hasSubmission: h.submission?.open !== false,
        protoOpen: !!h.submission?.prototype?.open,
        protoSub,
        isWinner: isWinnerCard,
        winPlace: myWin?.place || '',
        winnersRevealed: isRevealed,
        winRevealAtMs: winRev.revealAtMs || 0,
        now
      });
      const earnedCerts = certMap.get(r.hackathonId) || [];
      const topCert = earnedCerts[0] || null;
      const stepperHtml = applicationStepperHtml({
        reg: r,
        sub: mySub,
        hasSubmission: h.submission?.open !== false,
        isWinner: isWinnerCard,
        winPlace: myWin?.place || '',
        winnersRevealed: isRevealed,
        compact: true
      });
      const cd = countdownHtml(h, r, isWinnerCard);
      const winRibbon = isWinnerCard
        ? `<div class="hk-my-winribbon"><i data-lucide="trophy"></i><span>Winner · ${esc(myWin?.place || 'Official Winner')}${myWin?.prize ? ' · ' + esc(myWin.prize) : ''}</span></div>`
        : (winRev.revealAtMs && now < winRev.revealAtMs
            ? `<div class="hk-countdown gold"><i data-lucide="trophy"></i><span>Winners reveal ${C.fmtDT(winRev.revealAtMs)}</span><span class="tval" data-cd="${winRev.revealAtMs}">${C.countdownText(winRev.revealAtMs, now)}</span></div>`
            : '');

      const logi = h.submission?.logistics;
      const showLogiChip = !!(logi && logi.mode && (['selected', 'shortlisted'].includes(r.status) || logi.visibleTo === 'all'));
      const logiLine = showLogiChip
        ? `<div class="hk-my-logi"><span class="hk-chip ${logi.mode === 'online' ? 'sky' : 'gold'}"><i data-lucide="${logi.mode === 'online' ? 'video' : 'map-pin'}"></i>${esc(logi.mode.toUpperCase())}</span>${logi.venueName || logi.reportingTime ? `<span class="hk-xs hk-muted">${esc(logi.venueName || '')}${logi.venueName && logi.reportingTime ? ' · ' : ''}${logi.reportingTime ? esc(C.fmtDT(logi.reportingTime) !== '—' ? C.fmtDT(logi.reportingTime) : logi.reportingTime) : ''}</span>` : ''}</div>`
        : '';

      const certLine = topCert
        ? `<div class="hkc-my-certstrip" data-certstrip="${esc(topCert.id)}">
            <div class="hk-my-logi" style="flex-wrap:wrap;gap:6px">
              <span class="hk-chip ${topCert.category === 'winner' ? 'gold' : ''}"><i data-lucide="${topCert.category === 'winner' ? 'trophy' : 'award'}"></i>${topCert.category === 'winner' ? esc(topCert.rankTitle || 'Winner Certificate') : 'Participation Certificate'}</span>
              ${HC.certStatusChipsHtml(topCert, { compact: true })}
            </div>
          </div>`
        : '';

      const certButtonsHtml = [
        ...earnedCerts.map(c => `<a class="hk-btn sm ${c.category === 'winner' ? 'gold' : ''}" href="#/my/${esc(r.hackathonId)}/cert/${esc(c.id)}"><i data-lucide="${c.category === 'winner' ? 'trophy' : 'award'}"></i>${earnedCerts.length > 1 ? (c.category === 'winner' ? 'Winner Cert' : 'Participation Cert') : 'Certificate'}</a>`),
        ...(topCert ? [
          `<button type="button" class="hk-btn sm ${topCert.certShareAtMs ? 'hkc-btn-done' : ''}" data-cert-share="${esc(topCert.id)}"><i data-lucide="share-2"></i><span>${topCert.certShareAtMs ? 'Shared ✓' : 'Share Cert'}</span></button>`,
          `<button type="button" class="hk-btn sm hkc-li-btn" data-cert-li="${esc(topCert.id)}"><i data-lucide="linkedin"></i><span>${topCert.certLinkedInAtMs ? 'On LinkedIn ✓' : 'Add to LinkedIn'}</span></button>`
        ] : [])
      ].join('');

      const bannerCls = isRevealed ? (isWinnerCard ? 'selected' : (r.status === 'rejected' ? 'rejected' : st.cls)) : st.cls;
      const bannerLabel = isRevealed ? (isWinnerCard ? `Result Published · ${myWin?.place || 'Winner'}` : 'Result Published') : st.label;
      const bannerIc = isRevealed ? 'trophy' : st.ic;

      return `<article class="hk-my-card ${isWinnerCard ? 'is-winner' : ''}">
        <div class="hk-my-banner ${bannerCls}">
          <span style="display:inline-flex;align-items:center;gap:6px"><i data-lucide="${bannerIc}"></i>${esc(bannerLabel)}</span>
          <span>${curRound ? esc(curRound) : esc(appStatus.label)}</span>
        </div>
        <div class="hk-my-body">
          ${winRibbon}
          <div class="hk-my-top">
            <div class="th" style="${mediaStyle(h)}"></div>
            <div class="info">
              <h3>${esc(h.title || r.hackathonTitle || 'Hackathon')}${!C.isRegLeader(r, S.user.uid) ? ' <span class="hk-chip sky">Teammate</span>' : ''}</h3>
              <div class="hk-sm hk-muted">${esc(h.brandName || h.hostName || 'Organiser')}${h.city ? ' · ' + esc(h.city) : ''} · ${r.teamMode === 'solo' ? 'Solo' : 'Team ' + esc(r.teamName || '')} · ${C.ago(r.createdAtMs)}</div>
              ${roundLine}
            </div>
          </div>
          ${stepperHtml}
          ${logiLine}
          ${certLine}
          ${r.hostNote ? `<div class="hk-msg ok" style="padding:8px 12px"><i data-lucide="message-square-text"></i><span><b>Organiser note:</b> ${esc(r.hostNote)}</span></div>` : ''}
          ${cd || ''}
          <div class="hk-my-acts">
            ${certButtonsHtml}
            <button type="button" class="hk-btn sm" data-act="share" data-id="${esc(r.hackathonId)}" data-title="${esc(h.title || r.hackathonTitle || '')}"><i data-lucide="share-2"></i>Share Event</button>
            <a class="hk-btn sm" href="#/h/${esc(r.hackathonId)}"><i data-lucide="info"></i>View</a>
            <a class="hk-btn sm primary" href="#/my/${esc(r.hackathonId)}"><i data-lucide="layout-dashboard"></i>Open dashboard</a>
          </div>
        </div>
      </article>`;
    }).join('');

    view.innerHTML = `<div class="hk-view"><div class="hk-page-h"><div><span class="hk-eyebrow">Your activity</span><h1>My hackathons</h1><p>Track selection updates, round progress, live countdowns, certificates, and submissions.</p></div><a class="hk-btn primary" href="#/explore"><i data-lucide="compass"></i>Find more</a></div>
      ${regs.length ? `<div class="hk-stack">${cardsHtml}</div>` : empty('ticket', 'No registrations yet', 'Register for a hackathon and it will show up here.', '<a class="hk-btn primary" href="#/explore">Explore hackathons</a>')}</div>`;
    stopTimers?.();
    stopTimers = startCountdowns(view);
    icons();
  };

  const syncHackathonWatchers = regs => {
    const ids = new Set(regs.map(r => r.hackathonId).filter(Boolean));
    for(const [hid, unsub] of hackUnsubs.entries()){
      if(!ids.has(hid)){ unsub?.(); hackUnsubs.delete(hid); }
    }
    for(const hid of ids){
      if(hackUnsubs.has(hid)) continue;
      const u = FS.onSnapshot(FS.doc(C.db, 'hkHackathons', hid), snap => {
        if(!snap.exists() || stale(t) || curPath() !== '/my') return;
        const liveH = { id: snap.id, ...snap.data() };
        const prev = hMap.get(hid);
        const keyOf = x => JSON.stringify({ st: x?.status, r: x?.rounds, s: x?.submission?.open, p: x?.submission?.prototype, w: x?.submission?.winnerReveal });
        if(!prev || keyOf(prev) !== keyOf(liveH)){
          hMap.set(hid, liveH);
          paintRegs();
        }
      }, () => {});
      hackUnsubs.set(hid, u);
    }

    const teamSubKeys = new Map();
    regs.filter(r => r.hackathonId && r.uid && r.uid !== S.user.uid).forEach(r => teamSubKeys.set(`${r.hackathonId}_${r.uid}`, r.hackathonId));
    for(const [k, unsub] of teamSubUnsubs.entries()){
      if(!teamSubKeys.has(k)){ unsub?.(); teamSubUnsubs.delete(k); }
    }
    for(const [subDocId, hid] of teamSubKeys.entries()){
      if(teamSubUnsubs.has(subDocId)) continue;
      const u = FS.onSnapshot(FS.doc(C.db, 'hkSubmissions', subDocId), snap => {
        if(stale(t) || curPath() !== '/my') return;
        if(snap.exists()) subMap.set(hid, { id: snap.id, ...snap.data() });
        else subMap.delete(hid);
        if(curRegs.length) paintRegs();
      }, () => {});
      teamSubUnsubs.set(subDocId, u);
    }
  };

  const renderRegs = async regs => {
    if(stale(t) || curPath() !== '/my') return;
    S.regs = regs;
    curRegs = regs;
    const missingIds = [...new Set(regs.map(r => r.hackathonId).filter(id => id && !hMap.has(id)))];
    if(missingIds.length){
      const extra = await Promise.all(missingIds.map(id => C.fetchOne(id).catch(() => null)));
      extra.forEach(x => { if(x) hMap.set(x.id, x); });
      if(stale(t) || curPath() !== '/my') return;
    }

    if(!subMap.size && regs.length){
      const subDocs = await Promise.all(regs.map(r => r.hackathonId ? C.getSubmission(r.hackathonId, r.uid || S.user.uid).catch(() => null) : null));
      if(stale(t) || curPath() !== '/my') return;
      regs.forEach((r, idx) => { if(r.hackathonId && subDocs[idx]) subMap.set(r.hackathonId, subDocs[idx]); });
    }
    if(!certById.size && regs.length){
      const myCertList = await HC.fetchMyHackathonCerts(S.user.uid).catch(() => []);
      if(stale(t) || curPath() !== '/my') return;
      certMap = new Map();
      certById = new Map();
      (myCertList || []).filter(c => c && c.status !== 'revoked' && c.hackathonId).forEach(c => {
        certById.set(c.id, c);
        if(!certMap.has(c.hackathonId)) certMap.set(c.hackathonId, []);
        certMap.get(c.hackathonId).push(c);
      });
      certMap.forEach(arr => arr.sort((a, b) => (a.category === 'winner' ? -1 : 1) - (b.category === 'winner' ? -1 : 1) || (b.issuedAtMs || 0) - (a.issuedAtMs || 0)));
    }

    syncHackathonWatchers(regs);
    paintRegs();
  };

  const refreshCardCertUi = cert => {
    if(!cert) return;
    const strip = view.querySelector(`[data-certstrip="${cert.id}"] .hk-my-logi`);
    if(strip){
      strip.innerHTML = `
        <span class="hk-chip ${cert.category === 'winner' ? 'gold' : ''}"><i data-lucide="${cert.category === 'winner' ? 'trophy' : 'award'}"></i>${cert.category === 'winner' ? esc(cert.rankTitle || 'Winner Certificate') : 'Participation Certificate'}</span>
        ${HC.certStatusChipsHtml(cert, { compact: true })}`;
      icons(strip);
    }
    const shBtn = view.querySelector(`[data-cert-share="${cert.id}"]`);
    if(shBtn){
      shBtn.classList.toggle('hkc-btn-done', !!cert.certShareAtMs);
      shBtn.innerHTML = `<i data-lucide="share-2"></i><span>${cert.certShareAtMs ? 'Shared ✓' : 'Share Cert'}</span>`;
      icons(shBtn);
    }
    const liBtn = view.querySelector(`[data-cert-li="${cert.id}"]`);
    if(liBtn){
      liBtn.innerHTML = `<i data-lucide="linkedin"></i><span>${cert.certLinkedInAtMs ? 'On LinkedIn ✓' : 'Add to LinkedIn'}</span>`;
      icons(liBtn);
    }
  };

  const onCertQuickAction = e => {
    const sh = e.target.closest('[data-cert-share]');
    if(sh){
      const cert = certById.get(sh.dataset.certShare);
      if(cert) HC.shareCertImage(cert, sh, () => refreshCardCertUi(cert));
      return;
    }
    const li = e.target.closest('[data-cert-li]');
    if(li){
      const cert = certById.get(li.dataset.certLi);
      if(cert) HC.openLinkedInAdd(cert, li, () => refreshCardCertUi(cert));
    }
  };
  view.addEventListener('click', onCertQuickAction);

  unsubRegs = C.watchMyRegistrations(S.user.uid, regs => { renderRegs(regs); });
  unsubSubs = FS.onSnapshot(FS.query(FS.collection(C.db, 'hkSubmissions'), FS.where('uid', '==', S.user.uid)), snap => {
    if(stale(t) || curPath() !== '/my') return;
    snap.docs.forEach(d => {
      const data = { id: d.id, ...d.data() };
      if(data.hackathonId) subMap.set(data.hackathonId, data);
    });
    if(curRegs.length) paintRegs();
  }, () => {});
  unsubCerts = FS.onSnapshot(FS.query(FS.collection(C.db, 'hkCertificates'), FS.where('uid', '==', S.user.uid)), snap => {
    if(stale(t) || curPath() !== '/my') return;
    certMap = new Map();
    certById = new Map();
    snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(c => c && c.status !== 'revoked' && c.hackathonId).forEach(c => {
      certById.set(c.id, c);
      if(!certMap.has(c.hackathonId)) certMap.set(c.hackathonId, []);
      certMap.get(c.hackathonId).push(c);
    });
    certMap.forEach(arr => arr.sort((a, b) => (a.category === 'winner' ? -1 : 1) - (b.category === 'winner' ? -1 : 1) || (b.issuedAtMs || 0) - (a.issuedAtMs || 0)));
    if(curRegs.length) paintRegs();
  }, () => {});
  S.cleanup = () => {
    stopTimers?.();
    unsubRegs?.();
    unsubSubs?.();
    unsubCerts?.();
    hackUnsubs.forEach(u => u?.());
    hackUnsubs.clear();
    teamSubUnsubs.forEach(u => u?.());
    teamSubUnsubs.clear();
    view.removeEventListener('click', onCertQuickAction);
  };
}

/* ---------- Notifications ---------- */
async function alerts(t){
  const ic = {
    approved: 'badge-check', rejected: 'circle-x', changes_requested: 'message-square-warning',
    registration: 'user-plus', announcement: 'megaphone', status: 'refresh-cw',
    submission: 'lightbulb', submission_review: 'message-square-text', test: 'clipboard-check',
    certificate: 'award', verified: 'shield-check', featured: 'sparkles', closed: 'lock', reopened: 'unlock'
  };
  const draw = () => {
    if(curPath() !== '/alerts') return;
    view.innerHTML = `<div class="hk-view"><div class="hk-page-h"><div><span class="hk-eyebrow">Inbox</span><h1>Notifications</h1><p>Updates from hosts, selection status changes, reviews and announcements.</p></div>${S.notifs.some(n => !n.read) ? '<button class="hk-btn" data-act="read-all"><i data-lucide="check-check"></i>Mark all read</button>' : ''}</div>
      ${S.notifs.length ? `<div class="hk-stack">${S.notifs.map(n => `<button class="hk-notif ${n.read ? '' : 'un'}" data-notif="${esc(n.id)}" data-h="${esc(n.hackathonId || '')}" data-type="${esc(n.type || '')}"><span class="ni"><i data-lucide="${ic[n.type] || 'bell'}"></i></span><span><b>${esc(n.title)}</b><span class="hk-sm hk-muted" style="display:block">${esc(n.body)}</span><span class="hk-xs hk-muted">${C.ago(n.createdAtMs)}</span></span></button>`).join('')}</div>` : empty('bell', 'You are all caught up', 'Updates from organisers, registrations and announcements will appear here.')}</div>`;
    icons();
  };
  draw(); S.redrawAlerts = draw; S.cleanup = () => { S.redrawAlerts = null; };
}

/* ---------- Profile ---------- */
async function profile(t){
  const cities = Object.keys(C.CITIES).map(c => `<option value="${c}">`).join('');
  let editing = false;

  const paintProfile = () => {
    if(stale(t) || curPath() !== '/profile') return;
    const h = S.hk, name = h.displayName || S.site?.displayName || S.user.displayName || 'User';
    const email = S.user.email || h.email || '';
    const photo = C.safeUrl(h.photoURL || S.site?.photoURL || S.user.photoURL) || 'icon.png';
    const kv = (k, v) => `<div class="hk-kv-item"><small>${k}</small><b>${v ? esc(v) : '<span class="hk-muted" style="font-weight:500">Not added</span>'}</b></div>`;
    const linkChip = (u, ic, label) => C.safeUrl(u)
      ? `<a class="hk-chip btn" href="${esc(C.safeUrl(u))}" target="_blank" rel="noopener noreferrer"><i data-lucide="${ic}"></i>${label}</a>`
      : `<span class="hk-chip neutral"><i data-lucide="${ic}"></i>${label}: Not added</span>`;

    const mainCard = !editing ? `
      <div class="hk-glass hk-stack" style="padding:clamp(18px,3vw,28px)">
        <div class="hk-prof-head">
          <img class="hk-avatar" style="width:68px;height:68px" src="${esc(photo)}" alt="" onerror="this.src='icon.png'">
          <div class="grow">
            <h2 style="font-size:1.3rem;margin-bottom:2px">${esc(name)}</h2>
            <div class="hk-sm hk-muted">${esc(email)}</div>
            <div style="margin-top:6px;display:flex;gap:8px;flex-wrap:wrap">
              <span class="hk-chip ${S.role === 'host' ? 'gold' : ''}">${S.role === 'host' ? 'Organiser' : 'Participant'}</span>
              ${S.role === 'host' && h.hostVerified ? '<span class="hk-chip"><i data-lucide="badge-check"></i>Verified</span>' : ''}
            </div>
          </div>
          <button type="button" class="hk-btn primary sm" id="editProfBtn"><i data-lucide="pencil"></i>Edit profile</button>
        </div>

        <div class="hk-kv-grid">
          ${kv('Full name', name)}
          ${kv('Email', email)}
          ${kv('Phone', h.phone)}
          ${kv('College / institute', h.college || S.site?.college)}
          ${kv('City', h.city)}
          ${S.role === 'host'
            ? `${kv('Organiser name', h.organiserName)}${kv('Designation', h.designation)}${kv('Organisation / club', h.org)}${kv('Organiser email', h.orgEmail)}${kv('Organiser phone', h.orgPhone)}`
            : `${kv('Course', h.course || S.site?.course)}${kv('Branch / stream', h.branch || S.site?.branch)}${kv('Year', h.year || S.site?.year)}${kv('Experience level', h.level)}${kv('Gender', h.gender)}${kv('Skills', h.skills)}`
          }
        </div>

        ${(S.role === 'host' ? (h.about || h.bio) : (h.bio || S.site?.bio))
          ? `<div class="hk-card-s" style="padding:12px 14px"><small class="hk-eyebrow" style="display:block;margin-bottom:4px">Bio</small><p class="hk-sm hk-prose" style="margin:0">${esc(S.role === 'host' ? (h.about || h.bio) : (h.bio || S.site?.bio))}</p></div>`
          : ''}

        ${S.role === 'host' ? `
          <div class="hkc-sig-banner" style="padding:12px 14px">
            <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
              ${h.digitalSignatoryName
                ? `<div class="hkc-sig-preview">${HC.signatureSvgHtml(h.digitalSignatoryName, '#0C5535')}</div>`
                : `<div class="hk-kpi g" style="padding:8px;border-radius:10px;width:40px;height:40px;display:grid;place-items:center;flex:none"><i data-lucide="pen-tool"></i></div>`}
              <div>
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                  <small class="hk-eyebrow" style="margin:0">Certificate Digital Signature</small>
                  ${h.digitalSignatoryName ? '<span class="hk-chip hkc-green"><i data-lucide="badge-check"></i>Configured</span>' : '<span class="hk-chip warn">Not set</span>'}
                </div>
                <div class="hk-sm" style="font-weight:700;margin-top:2px">${h.digitalSignatoryName ? esc(h.digitalSignatoryName) : 'Not configured yet'}</div>
                <div class="hk-xs hk-muted">${esc(h.digitalSignatoryTitle || h.designation || (h.org ? `Organiser, ${h.org}` : 'Automatically applies to all future certificates'))}</div>
              </div>
            </div>
            <button type="button" class="hk-btn sm ${h.digitalSignatoryName ? '' : 'primary'}" id="profSigBtn"><i data-lucide="${h.digitalSignatoryName ? 'pencil' : 'pen-tool'}"></i>${h.digitalSignatoryName ? 'Edit Signature' : 'Set Signature'}</button>
          </div>
        ` : ''}

        <div>
          <small class="hk-eyebrow" style="display:block;margin-bottom:8px">Links</small>
          <div class="hk-prof-links">
            ${S.role === 'host'
              ? `${linkChip(h.website, 'globe', 'Website')}${linkChip(h.social, 'share-2', 'Instagram / LinkedIn')}${linkChip(h.proofUrl, 'file-check', 'Affiliation link')}`
              : `${linkChip(h.github || S.site?.githubURL, 'github', 'GitHub')}${linkChip(h.linkedin || S.site?.linkedinURL, 'linkedin', 'LinkedIn')}${linkChip(h.portfolio || S.site?.websiteURL, 'globe', 'Portfolio / Website')}`
            }
          </div>
        </div>
      </div>
    ` : `
      <form class="hk-glass hk-form" id="pf" style="padding:clamp(18px,3vw,28px)">
        <div class="hk-prof-head">
          <img class="hk-avatar" style="width:68px;height:68px" src="${esc(photo)}" alt="" onerror="this.src='icon.png'">
          <div class="grow">
            <b>Edit profile details</b>
            <div class="hk-sm hk-muted">Your registered Name and Email are locked for verification consistency.</div>
          </div>
          <button type="button" class="hk-btn ghost sm" id="cancelEditBtn">Cancel</button>
        </div>

        <div class="hk-grid2">
          <div class="hk-field"><label>Full name <small>locked</small></label><input class="hk-input" value="${esc(name)}" disabled></div>
          <div class="hk-field"><label>Account email <small>locked</small></label><input class="hk-input" value="${esc(email)}" disabled></div>
        </div>

        <div class="hk-grid2">
          <div class="hk-field"><label>Phone</label><input class="hk-input" name="phone" inputmode="tel" value="${esc(h.phone || '')}" placeholder="10-digit mobile"></div>
          <div class="hk-field"><label>City</label><input class="hk-input" name="city" list="pc" value="${esc(h.city || '')}" placeholder="e.g. Prayagraj"><datalist id="pc">${cities}</datalist></div>
        </div>
        <div class="hk-field"><label>College / institute</label><input class="hk-input" name="college" value="${esc(h.college || S.site?.college || '')}" placeholder="e.g. IIT Delhi"></div>

        ${S.role === 'host' ? `
          <div class="hk-grid2"><div class="hk-field"><label>Organiser name <small>signed on emails</small></label><input class="hk-input" name="organiserName" value="${esc(h.organiserName || '')}"></div><div class="hk-field"><label>Designation</label><input class="hk-input" name="designation" value="${esc(h.designation || '')}"></div></div>
          <div class="hk-grid2"><div class="hk-field"><label>Digital signatory name <small>auto-stamps all future certificates</small></label><input class="hk-input" name="digitalSignatoryName" maxlength="60" value="${esc(h.digitalSignatoryName || '')}" placeholder="e.g. Dr. Riya Sharma"></div><div class="hk-field"><label>Certificate signatory title <small>shown below signature</small></label><input class="hk-input" name="digitalSignatoryTitle" maxlength="80" value="${esc(h.digitalSignatoryTitle || '')}" placeholder="e.g. Convenor, Coding Club"></div></div>
          <div class="hk-grid2"><div class="hk-field"><label>Organisation / club</label><input class="hk-input" name="org" value="${esc(h.org || '')}"></div><div class="hk-field"><label>Contact email</label><input class="hk-input" name="orgEmail" type="email" value="${esc(h.orgEmail || email)}"></div></div>
          <div class="hk-grid2"><div class="hk-field"><label>Contact phone</label><input class="hk-input" name="orgPhone" inputmode="tel" value="${esc(h.orgPhone || '')}"></div><div class="hk-field"><label>Website <small>optional</small></label><input class="hk-input" name="website" type="url" placeholder="https://…" value="${esc(h.website || '')}"></div></div>
          <div class="hk-grid2"><div class="hk-field"><label>Instagram / LinkedIn <small>optional</small></label><input class="hk-input" name="social" type="url" placeholder="https://…" value="${esc(h.social || '')}"></div><div class="hk-field"><label>Affiliation link <small>optional</small></label><input class="hk-input" name="proofUrl" type="url" placeholder="https://…" value="${esc(h.proofUrl || '')}"></div></div>
          <div class="hk-field"><label>About / bio <small>optional</small></label><textarea class="hk-textarea" name="about" style="min-height:90px" maxlength="400">${esc(h.about || h.bio || '')}</textarea></div>
        ` : `
          <div class="hk-grid3"><div class="hk-field"><label>Course</label><input class="hk-input" name="course" value="${esc(h.course || S.site?.course || '')}"></div><div class="hk-field"><label>Branch</label><input class="hk-input" name="branch" value="${esc(h.branch || S.site?.branch || '')}"></div><div class="hk-field"><label>Year</label><input class="hk-input" name="year" value="${esc(h.year || S.site?.year || '')}"></div></div>
          <div class="hk-grid2"><div class="hk-field"><label>Skills</label><input class="hk-input" name="skills" value="${esc(h.skills || '')}" placeholder="React, Python, UI…"></div><div class="hk-field"><label>Experience level <small>optional</small></label><select class="hk-select" name="level"><option value="">Select</option>${['beginner', 'intermediate', 'advanced'].map(l => `<option value="${l}" ${h.level === l ? 'selected' : ''}>${l[0].toUpperCase() + l.slice(1)}</option>`).join('')}</select></div></div>
          <div class="hk-grid2"><div class="hk-field"><label>GitHub URL <small>optional</small></label><input class="hk-input" name="github" type="url" placeholder="https://github.com/you" value="${esc(h.github || S.site?.githubURL || '')}"></div><div class="hk-field"><label>LinkedIn URL <small>optional</small></label><input class="hk-input" name="linkedin" type="url" placeholder="https://linkedin.com/in/you" value="${esc(h.linkedin || S.site?.linkedinURL || '')}"></div></div>
          <div class="hk-field"><label>Portfolio / website <small>optional</small></label><input class="hk-input" name="portfolio" type="url" placeholder="https://…" value="${esc(h.portfolio || S.site?.websiteURL || '')}"></div>
          <div class="hk-field"><label>Bio <small>optional</small></label><textarea class="hk-textarea" name="bio" style="min-height:90px" maxlength="280">${esc(h.bio || S.site?.bio || '')}</textarea></div>
        `}
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <button class="hk-btn primary" type="submit">Save changes</button>
          <button class="hk-btn ghost" type="button" id="cancelEditBtn2">Cancel</button>
        </div>
      </form>
    `;

    view.innerHTML = `<div class="hk-view"><div class="hk-page-h"><div><span class="hk-eyebrow">Account</span><h1>Profile &amp; settings</h1><p>Manage your details and links shared with organisers or participants.</p></div></div>
      <div class="hk-detail" style="margin-top:0">${mainCard}
      <aside class="hk-stack"><div class="hk-card-s"><b>Logged in as</b><p style="margin-top:8px"><span class="hk-chip ${S.role === 'host' ? 'gold' : ''}">${S.role === 'host' ? 'Organiser' : 'Participant'}</span></p><p class="hk-sm hk-muted" style="margin-top:10px">To use the other side, log out and log in again with that role.</p>${S.role === 'host' ? `<p class="hk-sm hk-muted" style="margin-top:6px">${h.hostVerified ? '<span class="hk-chip"><i data-lucide="badge-check"></i>Verified organiser</span>' : 'Verification is granted to trusted organisers after hosting live events.'}</p>` : ''}</div>
        <div class="hk-card-s"><b>Location</b><p class="hk-sm hk-muted" style="margin:6px 0 12px">${esc(locLabel())}</p><button class="hk-btn sm" data-act="loc">Change</button></div>
        <div class="hk-card-s"><button class="hk-btn block danger" data-act="logout"><i data-lucide="log-out"></i>Log out</button></div></aside></div></div>`;
    icons();

    if(!editing){
      $('#editProfBtn')?.addEventListener('click', () => { editing = true; paintProfile(); });
      $('#profSigBtn')?.addEventListener('click', () => HC.openSignatureConfigModal({ S, onSaved: paintProfile }));
      return;
    }
    const cancel = () => { editing = false; paintProfile(); };
    $('#cancelEditBtn')?.addEventListener('click', cancel);
    $('#cancelEditBtn2')?.addEventListener('click', cancel);
    $('#pf').onsubmit = async e => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(e.target).entries());
      const T = k => (d[k] || '').trim();
      const urlsToCheck = S.role === 'host' ? [T('website'), T('social'), T('proofUrl')] : [T('github'), T('linkedin'), T('portfolio')];
      if(urlsToCheck.some(u => u && !C.isUrl(u))) return toast('All URLs must start with https://', 'error');
      const btn = $('button[type=submit]', e.target);
      btn.disabled = true;
      const extra = S.role === 'host'
        ? {
            organiserName: T('organiserName'),
            designation: T('designation'),
            digitalSignatoryName: T('digitalSignatoryName'),
            digitalSignatoryTitle: T('digitalSignatoryTitle'),
            ...(T('digitalSignatoryName') ? { digitalSignatoryUpdatedAtMs: Date.now() } : {}),
            org: T('org'),
            orgEmail: T('orgEmail'),
            orgPhone: T('orgPhone').replace(/\D/g, '').slice(-10),
            website: T('website'),
            social: T('social'),
            proofUrl: T('proofUrl'),
            about: T('about')
          }
        : { course: T('course'), branch: T('branch'), year: T('year'), skills: T('skills'), level: T('level'), github: T('github'), linkedin: T('linkedin'), portfolio: T('portfolio'), bio: T('bio') };
      const patch = { phone: T('phone').replace(/\D/g, '').slice(-10), college: T('college'), city: T('city'), ...extra };
      try {
        await C.updateHkProfile(S.user.uid, patch);
        Object.assign(S.hk, patch);
        const c = C.findCity(patch.city);
        if(c && S.loc?.source !== 'gps') S.loc = C.saveLocation({ lat: c.lat, lng: c.lng, city: c.city, state: c.state, source: 'profile' });
        paintHeader();
        toast('Profile updated');
        editing = false;
        paintProfile();
      } catch(err){
        toast(err.message, 'error');
        btn.disabled = false;
      }
    };
  };

  paintProfile();
}

/* ---------- global click actions ---------- */
document.addEventListener('click', async e => {
  const open = e.target.closest('[data-open]'); if(open){ nav('#/h/' + open.dataset.open); return; }
  const n = e.target.closest('[data-notif]');
  if(n){
    const id = n.dataset.notif, hid = n.dataset.h, tp = n.dataset.type;
    const it = S.notifs.find(x => x.id === id);
    if(it && !it.read){ it.read = true; C.markRead(id).catch(() => {}); paintNav(); S.redrawAlerts?.(); }
    if(S.role === 'host'){
      if(['registration', 'submission'].includes(tp) && hid) nav('#/host/manage/' + hid);
      else if(hid) nav('#/h/' + hid);
      else nav('#/host');
    } else if(hid){
      if(tp === 'certificate') nav('#/my/' + hid + '/cert');
      else if(['status', 'submission_review', 'test'].includes(tp)) nav('#/my/' + hid);
      else nav('#/h/' + hid);
    }
    return;
  }
  const a = e.target.closest('[data-act]'); if(!a) return; const act = a.dataset.act;
  if(act === 'loc') locModal();
  else if(act === 'theme') toggleTheme();
  else if(act === 'logout'){ S.unsubBookmarks?.(); S.unsubBookmarks = null; await removePushTokenOnLogout('hk', S.user?.uid); await signOut(C.auth); sessionStorage.removeItem('hk-role'); const target = location.pathname.endsWith('.html') ? 'login-hackthons.html' : 'login-hackthons'; location.replace(target); }
  else if(act === 'back') history.length > 1 ? history.back() : nav('#/home');
  else if(act === 'clear-filters'){ S.f = { q: '', mode: '', fee: '', when: '', sort: 'trending', tag: '', savedOnly: false }; route(); }
  else if(act === 'bookmark'){
    try {
      const res = await C.toggleBookmark(S.user.uid, a.dataset.id, S.bookmarks);
      S.bookmarks = res.ids;
      const cp = curPath();
      if(['/home', '/explore'].includes(cp) || cp.startsWith('/h/')) route();
    } catch(err){ toast(err?.message || 'Could not update saved state.', 'error'); }
  }
  else if(act === 'dl-ics'){
    const h = S.cur?.id === a.dataset.id ? S.cur : await getH(a.dataset.id);
    if(h) C.downloadHackathonIcs(h);
  }
  else if(act === 'part-banned'){ showBannedParticipantModal(); }
  else if(act === 'register'){
    if(S.hk?.participantBlocked || S.hk?.banned){ showBannedParticipantModal(); return; }
    const h = S.cur?.id === a.dataset.id ? S.cur : await getH(a.dataset.id); if(h) registerModal(h);
  }
  else if(act === 'cancel-reg'){
    if(!(await C.confirmModal('Cancel Registration?', 'Cancel your registration for this hackathon?', { confirmText: 'Cancel Registration', cancelText: 'Keep Registration', tone: 'danger', icon: 'triangle-alert' }))) return;
    try { await C.cancelRegistration(S.cur, S.user); S.regs = null; S.all = null; toast('Registration cancelled', 'info'); route(); } catch(err){ toast(err.message, 'error'); }
  }
  else if(act === 'share'){
    const h = S.cur?.id === a.dataset.id ? S.cur : (S.all?.find(x => x.id === a.dataset.id) || await getH(a.dataset.id) || { id: a.dataset.id, title: a.dataset.title });
    await C.shareHackathon(h, S.role);
  }
  else if(act === 'read-all'){ S.notifs.filter(x => !x.read).forEach(x => { x.read = true; C.markRead(x.id).catch(() => {}); }); paintNav(); S.redrawAlerts?.(); }
});

/* ---------- boot ---------- */
C.watchUser(async (user, { site, hk }) => {
  if(S.booted) return;
  const qs = new URLSearchParams(location.search);
  const isPwa = qs.get('pwa') === '1' || window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
  const inviteId = (qs.get('invite') || '').trim();
  const teamCode = (qs.get('team') || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const nextHash = (qs.get('next') || '').trim();
  const params = [];
  if(inviteId){
    params.push('role=host');
    params.push('invite=' + encodeURIComponent(inviteId));
  }
  if(teamCode){
    params.push('team=' + encodeURIComponent(teamCode));
  }
  if(location.hash.length > 2){
    params.push('next=' + encodeURIComponent(location.hash));
  } else if(nextHash){
    params.push('next=' + encodeURIComponent(nextHash));
  }
  if(isPwa){
    params.push('pwa=1');
  }
  const targetBase = location.pathname.endsWith('.html') ? 'login-hackthons.html' : 'login-hackthons';
  const back = targetBase + (params.length ? '?' + params.join('&') : '');
  if(!user || !hk){ location.replace(back); return; }
  // The role is fixed at login (sessionStorage). An explicit invite targets the Host space.
  const chosen = sessionStorage.getItem('hk-role');
  const role = inviteId ? 'host' : (['participant', 'host'].includes(chosen) ? chosen : (hk.activeRole === 'host' ? 'host' : 'participant'));
  S.booted = true; Object.assign(S, { user, site, hk, role });
  sessionStorage.setItem('hk-role', role);
  if(inviteId){
    try {
      const cleanUrl = location.pathname + (location.hash || '#/host');
      history.replaceState(null, '', cleanUrl);
    } catch {}
    try {
      const res = await C.claimCoHost(inviteId, user);
      S.mine = null;
      S.all = null;
      if(res.ok){
        toast(res.alreadyOwner ? `Opened "${res.h?.title || 'Hackathon'}"` : `Shared access activated for "${res.h?.title || 'Hackathon'}"`);
      } else {
        toast('Ask the hackathon owner to add your Gmail (' + (user.email || '') + ') under Give access first.', 'info');
      }
    } catch(e){ console.warn('claimCoHost', e); }
  }
  if(teamCode){
    try { history.replaceState(null, '', location.pathname + (location.hash || '#/home')); } catch {}
  }
  if(nextHash && location.hash.length <= 2){
    try { history.replaceState(null, '', nextHash.startsWith('#') ? nextHash : '#' + nextHash); } catch {}
  }
  paintHeader(); paintNav();
  initPush({ app: 'hk', uid: user.uid }).catch(() => {});
  S.unsubBookmarks = C.watchBookmarks(user.uid, ids => { S.bookmarks = ids; });
  C.watchNotifications(user.uid, list => { S.notifs = list; paintNav(); S.redrawAlerts?.(); });
  if(role !== 'host'){
    let showingApprovalModal = false;
    C.watchMyTeamRequests(user.uid, list => {
      const newlyApproved = (list || []).find(rq => rq.status === 'approved' && !rq.approvalSeenAtMs);
      if(newlyApproved && !showingApprovalModal){
        showingApprovalModal = true;
        C.markTeamRequestApprovalSeen(newlyApproved.id);
        S.regs = null;
        showApprovalCheckModal({
          title: 'Team Request Approved!',
          subtitle: `You have officially joined Team ${newlyApproved.teamName || ''}.`,
          onDone: () => {
            showingApprovalModal = false;
            nav('#/my/' + newlyApproved.hackathonId);
          }
        });
      }
    });
  }
  const gate = role === 'host' ? !C.hostComplete(hk) : !C.participantComplete(hk);
  if(gate){
    // post-login intake form: builds the dashboard (participant) / organiser identity (host)
    const f = role === 'host' ? organiserForm : participantForm;
    f({ S, view }, () => { paintHeader(); paintNav(); location.hash.length > 2 ? route() : nav(role === 'host' ? '#/host' : '#/home'); });
    icons(); return;
  }
  if(inviteId && location.hash !== '#/host') nav('#/host');
  else {
    await route();
    if(teamCode && role !== 'host'){
      try {
        const res = await C.lookupTeamCode(teamCode);
        if(res?.h){
          const existing = await getReg(res.h.id);
          if(existing){
            toast('You are already registered for this hackathon!', 'info');
            nav('#/my/' + res.h.id);
          } else {
            nav('#/h/' + res.h.id);
            setTimeout(() => registerModal(res.h, res.code), 220);
          }
        }
      } catch(err){ toast(err?.message || 'Team invite link expired or invalid.', 'error'); }
    }
  }
});
