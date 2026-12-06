// Standalone invite-only Volunteer Attendance Portal (accessible solely via host-generated share link)
import { initBg } from './hk-bg.js';
import * as C from './hk-core.js';
import * as HC from './hk-cert.js';
import { googleLogin, ensureProfile } from '../auth.js';
import { initPush, removePushTokenOnLogout } from '../push.js';
import { onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js';

const { $, $$, esc, icons, toast } = C;
const toggleTheme = C.initTheme();
initBg($('#hkBg'));

const root = $('#portalRoot');
const qs = new URLSearchParams(location.search);
const hid = (qs.get('h') || '').trim();
const urlToken = (qs.get('token') || '').trim();
const IDLE_LIMIT_MS = 30 * 60 * 1000;
const ACT_KEY = `hk-vp-act-${hid || 'none'}`;

const S = {
  user: null,
  h: null,
  previewH: null,
  isHost: false,
  volunteerEntry: null,
  regs: [],
  logs: [],
  tab: 'scan', // 'scan' | 'teams' | 'history'
  q: '',
  filterAtt: 'all', // 'all' | 'pending' | 'checked'
  facingMode: 'environment',
  camStatus: 'Camera idle — tap Start Camera to scan QR passes',
  lastScanBanner: null, // { tone, title, sub }
  targetScan: null, // { regId, memberKey, memberName, teamName } optional focused member scan
  sessionNotice: '',
  scanner: null,
  unsubs: [],
  shellMounted: false
};

const googleSvg = `<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#EA4335" d="M12 10.2v3.9h5.5c-.24 1.26-.96 2.33-2.04 3.05l3.3 2.56c1.92-1.77 3.04-4.38 3.04-7.47 0-.72-.06-1.41-.19-2.04H12z"/><path fill="#4285F4" d="M23.8 12.24c0-.72-.06-1.41-.19-2.04H12v3.9h5.5c-.24 1.26-.96 2.33-2.04 3.05l3.3 2.56c1.92-1.77 3.04-4.38 3.04-7.47z" opacity=".9"/><path fill="#34A853" d="M5.27 14.27A7.19 7.19 0 0 1 4.9 12c0-.79.14-1.56.37-2.27L1.96 7.16A11.97 11.97 0 0 0 0 12c0 1.93.46 3.76 1.96 5.13l3.31-2.86z"/><path fill="#FBBC05" d="M12 24c3.24 0 5.95-1.08 7.93-2.92l-3.3-2.56c-1.08.73-2.46 1.16-4.63 1.16-3.56 0-6.58-2.4-7.66-5.63l-3.31 2.86C3.03 21.31 7.18 24 12 24z"/><path fill="#EA4335" d="M12 4.32c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95.98 15.24 0 12 0 7.18 0 3.03 2.69 1.96 7.16l3.31 2.57C6.35 6.72 9.37 4.32 12 4.32z"/></svg>`;

function getLastActivity(){
  try { return Number(localStorage.getItem(ACT_KEY) || 0) || 0; } catch { return 0; }
}
function touchActivity(){
  try { localStorage.setItem(ACT_KEY, String(Date.now())); } catch {}
}
function clearActivity(){
  try { localStorage.removeItem(ACT_KEY); } catch {}
}

let lastTouch = 0;
window.addEventListener('pointerdown', () => {
  const now = Date.now();
  if(now - lastTouch > 4000){ lastTouch = now; touchActivity(); }
}, { passive: true });
window.addEventListener('keydown', () => {
  const now = Date.now();
  if(now - lastTouch > 4000){ lastTouch = now; touchActivity(); }
}, { passive: true });

function eventPreviewBox(h){
  const title = h?.title || 'Hackathon Venue Desk';
  const sub = [h?.brandName || h?.hostName, h?.city].filter(Boolean).join(' · ') || 'Campus Connect One Hackathons';
  const imgUrl = C.safeUrl(h?.thumbURL || h?.bannerURL || '');
  const initials = String(title).trim().slice(0, 2).toUpperCase() || 'VP';
  return `<div class="hk-ext-event">
    ${imgUrl ? `<img class="hk-ext-thumb" src="${esc(imgUrl)}" alt="" onerror="this.style.display='none'">` : `<div class="hk-ext-thumb hk-ext-thumb-ph">${esc(initials)}</div>`}
    <div style="min-width:0">
      <b>${esc(title)}</b>
      <span>${esc(sub)}</span>
    </div>
  </div>`;
}

function volunteerDisplayName(){
  return S.volunteerEntry?.name || S.user?.displayName || (S.user?.email || '').split('@')[0] || 'Volunteer';
}

function renderLoginGate({ errorMsg = '', infoMsg = '', allowSwitch = false } = {}){
  stopScanner();
  cleanupLive();
  S.shellMounted = false;
  const h = S.h || S.previewH;
  root.innerHTML = `<div class="hk-ext-auth">
    <div class="hk-card-s hk-ext-card">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <span class="hk-ext-kicker"><i data-lucide="qr-code" style="width:14px;height:14px;vertical-align:-2px"></i> Volunteer Portal</span>
        <button type="button" class="hk-btn icon sm ghost" id="extThemeBtn" aria-label="Toggle theme"><i data-lucide="sun-moon"></i></button>
      </div>
      <div style="display:grid;gap:6px">
        <h1 style="font-size:1.5rem;margin:0;letter-spacing:-.02em">Check-In Volunteer Desk</h1>
        <p class="hk-sm hk-muted" style="margin:0">Sign in with your assigned Google Gmail account to scan participant QR passes and verify venue attendance.</p>
      </div>
      ${h ? eventPreviewBox(h) : `<div class="hk-ext-event"><div class="hk-ext-thumb hk-ext-thumb-ph"><i data-lucide="qr-code"></i></div><div><b>Official Venue Attendance Desk</b><span>Invite-only Check-In Volunteers</span></div></div>`}
      ${infoMsg ? `<div class="hk-msg ok" style="text-align:left"><i data-lucide="info"></i><span>${esc(infoMsg)}</span></div>` : ''}
      ${errorMsg ? `<div class="hk-msg err" style="text-align:left"><i data-lucide="shield-alert"></i><span>${esc(errorMsg)}</span></div>` : ''}
      ${!hid ? `<div class="hk-msg err" style="text-align:left"><i data-lucide="link-2-off"></i><span>This link is missing the hackathon ID. Ask the organiser to send the full Volunteer Portal link.</span></div>` : `
        <button type="button" class="hk-google-btn" id="volGoogleBtn">
          ${googleSvg}
          <span>${allowSwitch ? 'Sign in with Invited Google Account' : 'Continue with Google'}</span>
        </button>
        ${S.user && allowSwitch ? `<button type="button" class="hk-btn ghost sm" id="volSignOutBtn"><i data-lucide="log-out"></i>Sign out (${esc(S.user.email || '')})</button>` : ''}
      `}
      <div class="hk-xs hk-muted">Verified volunteers only · Real-time single-use QR pass verification</div>
    </div>
  </div>`;
  icons(root);

  $('#extThemeBtn', root)?.addEventListener('click', toggleTheme);
  $('#volSignOutBtn', root)?.addEventListener('click', async () => {
    clearActivity();
    await signOut(C.auth);
  });
  $('#volGoogleBtn', root)?.addEventListener('click', async ev => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    btn.innerHTML = `<span class="hk-spin"></span> Signing in…`;
    try {
      S.sessionNotice = '';
      touchActivity();
      if(S.user) await signOut(C.auth).catch(() => {});
      const u = await googleLogin();
      await ensureProfile(u).catch(() => {});
      touchActivity();
    } catch(err){
      btn.disabled = false;
      btn.innerHTML = `${googleSvg}<span>Continue with Google</span>`;
      toast(err?.message || 'Google sign-in failed or was cancelled.', 'error');
    }
  });
}

function showWelcomeSplash(volName, hackTitle){
  const key = `hk-v-wel-${hid}`;
  try {
    if(sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
  } catch {}
  const sp = document.createElement('div');
  sp.className = 'hk-welcome-splash';
  sp.innerHTML = `<div class="hk-welcome-box">
    <div class="hk-welcome-ic"><i data-lucide="qr-code"></i></div>
    <span class="hk-ext-kicker">Verified Volunteer</span>
    <h2 style="margin:0;font-size:1.3rem">Welcome, ${esc(volName)}</h2>
    <p class="hk-sm hk-muted" style="margin:0">${esc(hackTitle)}</p>
  </div>`;
  document.body.appendChild(sp);
  icons(sp);
  setTimeout(() => sp.remove(), 1450);
}

function mountShell(){
  if(S.shellMounted && $('#app', root)) return;
  S.shellMounted = true;
  root.innerHTML = `<div class="hk-app" id="app">
    <header class="hk-top">
      <button class="hk-btn icon ghost" id="menuBtn" aria-label="Toggle sidebar" aria-expanded="false"><i data-lucide="panel-left"></i></button>
      <div style="display:flex;align-items:center;gap:10px;min-width:0">
        <span style="min-width:0">
          <b id="topHackTitle" style="display:block;font-size:.96rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(S.h?.title || 'Volunteer Desk')}</b>
          <small id="topVolSub" class="hk-xs hk-muted" style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"></small>
        </span>
      </div>
      <div class="hk-portal-topstats" id="topStats"></div>
    </header>
    <div class="hk-shell">
      <aside class="hk-side" id="side" aria-label="Sidebar"></aside>
      <main class="hk-main" id="view" tabindex="-1"></main>
    </div>
    <div class="hk-scrim" id="scrim"></div>
    <nav class="hk-bottom" id="bottom" aria-label="Primary"></nav>
  </div>`;

  const app = $('#app', root);
  $('#menuBtn', root).onclick = () => {
    if(matchMedia('(max-width:900px)').matches){
      const o = app.classList.toggle('open');
      $('#menuBtn', root).setAttribute('aria-expanded', o);
    } else {
      app.classList.toggle('collapsed');
    }
  };
  $('#scrim', root).onclick = () => {
    app.classList.remove('open');
    $('#menuBtn', root).setAttribute('aria-expanded', 'false');
  };
}

function statsSummary(){
  const eligible = S.regs.filter(r => r.status !== 'rejected');
  const checkedTeams = eligible.filter(r => r.attendanceStatus === 'checked_in').length;
  const myCount = S.logs.filter(l => l.volunteerUid === S.user?.uid).length;
  return { total: eligible.length, checked: checkedTeams, pending: Math.max(0, eligible.length - checkedTeams), myCount };
}

function paintShellMeta(){
  const name = volunteerDisplayName();
  const email = S.user?.email || '';
  const photo = C.safeUrl(S.user?.photoURL || '') || 'icon.png';
  const st = statsSummary();
  const closedForVolunteers = C.isVolunteerPortalClosed(S.h);
  const closed = !S.isHost && closedForVolunteers;

  const tt = $('#topHackTitle', root);
  const tv = $('#topVolSub', root);
  if(tt) tt.textContent = S.h?.title || 'Volunteer Portal';
  if(tv) tv.textContent = `${S.isHost && !S.volunteerEntry ? 'Organiser Desk' : 'Volunteer'} · ${name}`;

  const ts = $('#topStats', root);
  if(ts){
    ts.innerHTML = S.isHost
      ? `<span class="hk-chip gold"><i data-lucide="shield-check"></i>Host Desk (Active)</span>
         ${closedForVolunteers ? `<span class="hk-chip neutral"><i data-lucide="lock"></i>Volunteers Closed</span>` : `<span class="hk-chip"><i data-lucide="radio"></i>Volunteers Live</span>`}
         <span class="hk-chip"><i data-lucide="users"></i>Checked ${st.checked}/${st.total}</span>
         <span class="hk-chip gold"><i data-lucide="hourglass"></i>Pending ${st.pending}</span>`
      : `<span class="hk-chip ${closed ? 'bad' : ''}"><i data-lucide="${closed ? 'lock' : 'radio'}"></i>${closed ? 'Check-In Closed' : 'Live Sync'}</span>
         <span class="hk-chip"><i data-lucide="users"></i>Checked ${st.checked}/${st.total}</span>
         <span class="hk-chip gold"><i data-lucide="hourglass"></i>Pending ${st.pending}</span>`;
  }

  const navItems = [
    ['scan', 'qr-code', 'Scan Attendance', st.checked],
    ['teams', 'users-round', 'Teams & Members', st.total],
    ['history', 'history', 'My Scan History', st.myCount]
  ];
  const side = $('#side', root);
  if(side){
    side.innerHTML = `
      <div class="lbl">Volunteer Desk</div>
      ${navItems.map(([k, ic, lbl, cnt]) => `<button type="button" class="hk-nav-i ${S.tab === k ? 'on' : ''}" data-vtab="${k}"><i data-lucide="${ic}"></i><span class="t">${lbl}</span><span class="badge">${cnt}</span></button>`).join('')}
      <div class="hk-side-footer">
        <div class="hk-side-user">
          <img src="${esc(photo)}" alt="" onerror="this.src='icon.png'">
          <div class="su-txt">
            <b>${esc(name)}</b>
            <small title="${esc(email)}">${esc(email)}</small>
          </div>
        </div>
        <button type="button" class="hk-nav-i" id="sideThemeBtn"><i data-lucide="sun-moon"></i><span class="t">Theme</span></button>
        <button type="button" class="hk-nav-i" id="sideLogoutBtn" style="color:var(--hk-bad)"><i data-lucide="log-out"></i><span class="t">Log out</span></button>
      </div>`;
  }

  const bottom = $('#bottom', root);
  if(bottom){
    bottom.innerHTML = navItems.map(([k, ic, lbl]) => `<button type="button" class="${S.tab === k ? 'on' : ''}" data-vtab="${k}"><i data-lucide="${ic}"></i><span>${lbl.split(' ')[0]}</span></button>`).join('');
  }
  icons(root);
}

function stopScanner(){
  if(S.scanner){
    try { S.scanner.stop(); } catch {}
    S.scanner = null;
  }
}

function renderCamPromptOverlay(show, msg = 'Allow camera access to scan QR passes', opts = {}){
  const frame = $('#volScanFrame', root);
  if(!frame) return;
  frame.querySelector('.hk-cam-prompt')?.remove();
  if(!show) return;
  const isDenied = !!opts.denied;
  const sub = opts.sub || (isDenied
    ? 'Enable Camera in browser site settings (lock icon → Camera → Allow) and tap Retry.'
    : 'Your device will ask for camera permission to scan participant QR passes.');
  const btnLabel = isDenied ? 'Retry Camera' : 'Allow Camera';
  const ov = document.createElement('div');
  ov.className = 'hk-cam-prompt';
  ov.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center;padding:16px;text-align:center;background:rgba(10,12,18,0.84);backdrop-filter:blur(4px);z-index:4';
  ov.innerHTML = `<div style="display:grid;gap:8px;justify-items:center;max-width:300px">
    <i data-lucide="${isDenied ? 'shield-alert' : 'camera'}" style="width:32px;height:32px;color:${isDenied ? 'var(--hk-gold)' : 'var(--hk-p)'}"></i>
    <b style="color:#fff;font-size:.96rem">${esc(msg)}</b>
    <span style="color:rgba(255,255,255,.78);font-size:.78rem;line-height:1.35">${esc(sub)}</span>
    <button type="button" class="hk-btn sm primary" id="volCamAllowBtn"><i data-lucide="shield-check"></i>${btnLabel}</button>
  </div>`;
  frame.appendChild(ov);
  icons(ov);
}

async function startScanner(preacquiredStream = null){
  if(!S.isHost && C.isVolunteerPortalClosed(S.h)){
    if(preacquiredStream) try { preacquiredStream.getTracks().forEach(t => t.stop()); } catch {}
    return toast('Volunteer Portal Closed', 'error');
  }
  const videoEl = $('#volQrVideo', root);
  if(!videoEl){
    if(preacquiredStream) try { preacquiredStream.getTracks().forEach(t => t.stop()); } catch {}
    return;
  }
  stopScanner();
  renderCamPromptOverlay(false);
  S.camStatus = 'Requesting camera permission…';
  updateCamUi();
  S.scanner = await HC.createQrScanner(videoEl, {
    facingMode: S.facingMode,
    stream: preacquiredStream,
    onStatus: txt => {
      S.camStatus = txt;
      const el = $('#volCamStat', root);
      if(el) el.textContent = txt;
    },
    onError: (txt, err) => {
      const msg = typeof txt === 'string' ? txt : (txt?.message || 'Camera permission needed — tap Allow Camera.');
      S.camStatus = msg;
      const el = $('#volCamStat', root);
      if(el) el.textContent = msg;
      renderCamPromptOverlay(true, err?.permissionDenied ? 'Camera permission required' : 'Camera unavailable', {
        denied: !!err?.permissionDenied,
        sub: msg
      });
    },
    onScan: async rawValue => {
      await handleCheckInToken(rawValue);
    }
  });
  if(S.scanner?.isRunning?.()){
    renderCamPromptOverlay(false);
  }
  updateCamUi();
}

function requestAndStartScanner(){
  // Request camera permission synchronously inside click handler to preserve mobile user-gesture activation
  S.camStatus = 'Requesting camera permission — tap Allow when prompted…';
  updateCamUi();
  C.requestCameraPermission({ facingMode: S.facingMode })
    .then(stream => startScanner(stream))
    .catch(err => {
      const msg = err?.message || 'Camera permission needed — tap Allow Camera.';
      S.camStatus = msg;
      updateCamUi();
      renderCamPromptOverlay(true, err?.permissionDenied ? 'Camera permission blocked' : 'Camera unavailable', {
        denied: !!err?.permissionDenied,
        sub: msg
      });
      toast(msg, 'error');
    });
}

function updateCamUi(){
  const btn = $('#volCamToggleBtn', root);
  const stEl = $('#volCamStat', root);
  if(btn){
    const on = S.scanner?.isRunning?.();
    btn.innerHTML = `<i data-lucide="${on ? 'pause' : 'camera'}"></i>${on ? 'Pause Camera' : 'Allow / Start Camera'}`;
    icons(btn);
  }
  if(stEl) stEl.textContent = S.camStatus;
}

function flashSuccessOverlay(label){
  const host = $('#volScanFrame', root);
  if(!host) return;
  host.querySelector('.hk-scan-flash')?.remove();
  const ov = document.createElement('div');
  ov.className = 'hk-scan-flash';
  ov.innerHTML = `<div style="display:grid;justify-items:center;gap:6px;text-align:center;padding:12px">
    <i data-lucide="circle-check-big" style="width:42px;height:42px"></i>
    <span>${esc(label)}</span>
  </div>`;
  host.appendChild(ov);
  icons(ov);
  setTimeout(() => ov.remove(), 1450);
}

async function handleCheckInToken(rawInput){
  if(!S.isHost && C.isVolunteerPortalClosed(S.h)){
    toast('Volunteer check-in is closed by the organiser.', 'error');
    return;
  }
  const actor = { uid: S.user.uid, displayName: volunteerDisplayName(), email: S.user.email || '' };
  try {
    const res = await C.verifyAndCheckInPass(S.h, S.regs, actor, rawInput, {
      targetMemberKey: S.targetScan?.memberKey || ''
    });
    const rIdx = S.regs.findIndex(x => x.id === res.reg.id);
    if(rIdx >= 0) S.regs[rIdx] = res.reg;
    const names = res.entries.map(x => x.name).join(', ');
    const teamLabel = res.reg.teamMode === 'solo' ? res.reg.name : (res.reg.teamName || res.reg.name);
    const stamp = C.fmtSec(res.verifiedAtMs);
    S.lastScanBanner = {
      tone: 'ok',
      title: `Verified ✓ · ${teamLabel}`,
      sub: `${names} checked in at ${stamp}`
    };
    S.targetScan = null;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate([80, 40, 80]);
      }
    } catch {}
    flashSuccessOverlay(`Verified ✓ ${teamLabel}`);
    toast(`Verified ✓ ${teamLabel} (${names})`);
    refreshViewPreserveCamera();
  } catch(err){
    const msg = err?.message || 'Could not verify QR pass.';
    S.lastScanBanner = {
      tone: 'err',
      title: err?.code === 'ALREADY_SCANNED' ? 'Already Scanned / Expired Pass' : err?.code === 'WRONG_HACKATHON' ? 'Wrong Hackathon QR' : 'Verification Failed',
      sub: msg
    };
    toast(msg, 'error');
    const bEl = $('#volScanResultBox', root);
    if(bEl){
      bEl.innerHTML = renderResultBanner();
      icons(bEl);
    }
  }
}

function renderResultBanner(){
  if(!S.lastScanBanner) return '';
  const isOk = S.lastScanBanner.tone === 'ok';
  return `<div class="hk-msg ${isOk ? 'ok' : 'err'}">
    <i data-lucide="${isOk ? 'badge-check' : 'shield-alert'}"></i>
    <div><b>${esc(S.lastScanBanner.title)}</b><div class="hk-xs">${esc(S.lastScanBanner.sub)}</div></div>
  </div>`;
}

function renderScanStrip(){
  const myLogs = S.logs.filter(l => l.volunteerUid === S.user?.uid);
  const shown = myLogs.length ? myLogs : S.logs;
  return `<section class="hk-card-s hk-stack" style="gap:10px">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <div style="display:flex;align-items:center;gap:8px">
        <i data-lucide="badge-check" style="color:var(--hk-p)"></i>
        <b>Verified Scans Strip (${myLogs.length} by you${S.logs.length !== myLogs.length ? ` · ${S.logs.length} total` : ''})</b>
      </div>
      ${S.logs.length ? `<button type="button" class="hk-btn sm ghost" data-vtab="history">View Full Log</button>` : ''}
    </div>
    ${shown.length
      ? `<div class="hk-scan-strip" id="volScanStrip">
          ${shown.slice(0, 40).map(l => `<article class="hk-scan-card">
            <div class="hk-scan-card-top">
              <b style="font-size:.9rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(l.teamName || 'Team')}</b>
              <span class="hk-scan-tick" title="Verified Check-In"><i data-lucide="check"></i></span>
            </div>
            <div class="hk-xs" style="font-weight:600">${esc(l.memberName || 'Member')}</div>
            <div class="hk-scan-time">${esc(C.fmtSec(l.verifiedAtMs))}</div>
          </article>`).join('')}
        </div>`
      : `<div class="hk-xs hk-muted" style="padding:8px 2px">Verified check-ins will appear here horizontally in real time with exact date &amp; time.</div>`}
  </section>`;
}

function filteredTeams(){
  const needle = S.q.trim().toLowerCase();
  return S.regs.filter(r => {
    if(r.status === 'rejected') return false;
    const isChecked = r.attendanceStatus === 'checked_in';
    if(S.filterAtt === 'pending' && isChecked) return false;
    if(S.filterAtt === 'checked' && !isChecked) return false;
    if(!needle) return true;
    const memBlob = (r.members || []).map(m => `${m.name || ''} ${m.email || ''}`).join(' ');
    return [r.teamName, r.name, r.email, r.college, memBlob].join(' ').toLowerCase().includes(needle);
  });
}

function renderTeamCard(r){
  const members = C.regMembersList(r);
  const map = r.checkedInMembers && typeof r.checkedInMembers === 'object' ? r.checkedInMembers : {};
  const doneCnt = members.filter(m => !!(map[m.key]?.checkedInAtMs)).length;
  const closed = !S.isHost && C.isVolunteerPortalClosed(S.h);

  return `<article class="hk-card-s hk-stack" style="gap:10px" data-teamcard="${esc(r.id)}">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap">
      <div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <h3 style="margin:0;font-size:1.05rem">${esc(r.teamMode === 'solo' ? r.name : (r.teamName || r.name))}</h3>
          <span class="hk-chip ${doneCnt === members.length && members.length ? '' : doneCnt > 0 ? 'gold' : 'neutral'}">
            <i data-lucide="${doneCnt === members.length ? 'check-circle-2' : 'users'}"></i>
            ${doneCnt}/${members.length} Checked In
          </span>
        </div>
        <div class="hk-xs hk-muted" style="margin-top:3px">
          Leader: ${esc(r.name)} · ${esc(r.college || '—')}
        </div>
      </div>
      ${S.isHost && doneCnt < members.length && !closed
        ? `<button type="button" class="hk-btn sm primary" data-verifyteam="${esc(r.id)}"><i data-lucide="user-check"></i>Verify Whole Team</button>`
        : (doneCnt === members.length ? `<span class="hk-chip"><i data-lucide="badge-check"></i>All Verified ✓</span>` : '')}
    </div>

    <div class="hk-mem-att-list">
      ${members.map(m => {
        const rec = map[m.key];
        const isDone = !!(rec?.checkedInAtMs);
        return `<div class="hk-mem-att-row ${isDone ? 'done' : ''}">
          <div style="min-width:0">
            <b style="font-size:.88rem">${esc(m.name)}</b>
            <div class="hk-xs hk-muted">${esc(m.role)}${m.email ? ' · ' + esc(m.email) : ''}</div>
          </div>
          ${isDone
            ? `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <span class="hk-scan-tick"><i data-lucide="check"></i></span>
                <span class="hk-scan-time">${esc(C.fmtSec(rec.checkedInAtMs))}</span>
              </div>`
            : `<div style="display:flex;gap:6px;flex-wrap:wrap">
                <button type="button" class="hk-btn sm primary" data-focusqr="${esc(r.id)}:${esc(m.key)}" ${closed ? 'disabled' : ''}><i data-lucide="qr-code"></i>Scan QR</button>
                ${S.isHost ? `<button type="button" class="hk-btn sm" data-verifymem="${esc(r.id)}:${esc(m.key)}" ${closed ? 'disabled' : ''}><i data-lucide="check"></i>Verify Desk</button>` : ''}
              </div>`}
        </div>`;
      }).join('')}
    </div>
  </article>`;
}

function renderTeamsSectionHtml(){
  const teams = filteredTeams();
  const st = statsSummary();
  return `<section class="hk-stack" id="volTeamsSection">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
      <div>
        <h2 style="margin:0;font-size:1.15rem">Search Team or Member Attendance</h2>
        <div class="hk-xs hk-muted">${S.isHost ? 'Tap Scan QR or Verify Desk to confirm venue attendance.' : 'Tap Scan QR on any unchecked member to scan their official hackathon QR pass.'}</div>
      </div>
      <div class="hk-chseg">
        <button type="button" class="${S.filterAtt === 'all' ? 'on' : ''}" data-vfilt="all">All (${st.total})</button>
        <button type="button" class="${S.filterAtt === 'pending' ? 'on' : ''}" data-vfilt="pending">Pending (${st.pending})</button>
        <button type="button" class="${S.filterAtt === 'checked' ? 'on' : ''}" data-vfilt="checked">Checked In (${st.checked})</button>
      </div>
    </div>

    <div class="hk-portal-search-bar">
      <div class="hk-search">
        <i data-lucide="search"></i>
        <input class="hk-input" id="vSearchIn" value="${esc(S.q)}" placeholder="Search team name, member name, email, or team code…" aria-label="Search teams">
      </div>
    </div>

    <div id="volTeamsGrid" class="hk-stack">
      ${teams.length
        ? teams.map(renderTeamCard).join('')
        : `<div class="hk-card-s" style="text-align:center;padding:28px 18px"><b>No teams match</b><p class="hk-sm hk-muted">Try clearing the filter or search query.</p></div>`}
    </div>
  </section>`;
}

function refreshViewPreserveCamera(){
  // Update strip, result box, KPIs and team grid in-place so live video stream doesn't reset during scanning!
  paintShellMeta();
  const resBox = $('#volScanResultBox', root);
  if(resBox){ resBox.innerHTML = renderResultBanner(); icons(resBox); }
  const stripHost = $('#volStripHost', root);
  if(stripHost){ stripHost.innerHTML = renderScanStrip(); icons(stripHost); }
  const grid = $('#volTeamsGrid', root);
  if(grid){
    const teams = filteredTeams();
    grid.innerHTML = teams.length
      ? teams.map(renderTeamCard).join('')
      : `<div class="hk-card-s" style="text-align:center;padding:28px 18px"><b>No teams match</b><p class="hk-sm hk-muted">Try clearing the filter or search query.</p></div>`;
    icons(grid);
  }
}

function renderWorkspace(){
  mountShell();
  paintShellMeta();
  const view = $('#view', root);
  const closedForVolunteers = C.isVolunteerPortalClosed(S.h);
  const closed = !S.isHost && closedForVolunteers;
  const st = statsSummary();

  const closedBanner = closed ? `<div class="hk-msg err" style="margin-bottom:14px">
    <i data-lucide="lock"></i>
    <b>Volunteer Portal Closed</b>
  </div>` : (S.isHost ? `<div class="hk-card-s" style="margin-bottom:14px;padding:10px 14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
    <span style="display:inline-flex;align-items:center;gap:8px;font-weight:700">
      <i data-lucide="${closedForVolunteers ? 'lock' : 'radio'}" style="width:16px;height:16px;color:${closedForVolunteers ? 'var(--hk-gold)' : 'var(--hk-p)'}"></i>
      ${closedForVolunteers ? 'Closed for Volunteers' : 'Open for Volunteers'}
    </span>
    <div style="display:flex;gap:8px;align-items:center">
      ${C.isWinnersAnnounced(S.h) && !S.h.volunteersPortalClosed
        ? `<span class="hk-chip neutral">Winners Announced</span>`
        : `<button type="button" class="hk-btn sm ${S.h.volunteersPortalClosed ? 'primary' : 'danger'}" id="hostToggleVolBtn"><i data-lucide="${S.h.volunteersPortalClosed ? 'unlock' : 'lock'}"></i>${S.h.volunteersPortalClosed ? 'Reopen for Volunteers' : 'Close for Volunteers'}</button>`}
    </div>
  </div>` : '');

  if(S.tab === 'history'){
    stopScanner();
    const myLogs = S.logs.filter(l => l.volunteerUid === S.user?.uid);
    const list = myLogs.length ? myLogs : S.logs;
    view.innerHTML = `<div class="hk-view">
      <div class="hk-page-h">
        <div><span class="hk-eyebrow">Verified Records</span><h1>My Attendance Scan Log</h1><p>Real-time timestamped verification log (${myLogs.length} verified by you).</p></div>
        <button type="button" class="hk-btn primary sm" data-vtab="scan"><i data-lucide="qr-code"></i>Back to Scanner</button>
      </div>
      ${closedBanner}
      <div class="hk-person-list">
        ${list.length ? list.map(l => `<div class="hk-person-row">
          <div class="hk-person-meta">
            <span class="hk-scan-tick"><i data-lucide="check"></i></span>
            <div>
              <b>${esc(l.memberName || 'Member')} · <span class="hk-muted">${esc(l.teamName || 'Team')}</span></b>
              <div class="hk-xs hk-muted">By ${esc(l.volunteerName || volunteerDisplayName())} · ${esc((l.method || 'qr').toUpperCase())}</div>
            </div>
          </div>
          <span class="hk-scan-time">${esc(C.fmtSec(l.verifiedAtMs))}</span>
        </div>`).join('') : `<div class="hk-card-s" style="text-align:center;padding:30px"><b>No verified scans yet</b><p class="hk-sm hk-muted">Start scanning participant QR passes from the Scan Attendance tab.</p></div>`}
      </div>
    </div>`;
    icons(view);
    bindWorkspaceEvents();
    return;
  }

  if(S.tab === 'teams'){
    stopScanner();
    view.innerHTML = `<div class="hk-view">
      <div class="hk-page-h">
        <div><span class="hk-eyebrow">Venue Roster</span><h1>Teams &amp; Member Attendance</h1><p>${st.checked} checked in · ${st.pending} pending</p></div>
        <button type="button" class="hk-btn primary sm" data-vtab="scan"><i data-lucide="qr-code"></i>Open QR Scanner</button>
      </div>
      ${closedBanner}
      ${renderTeamsSectionHtml()}
    </div>`;
    icons(view);
    bindWorkspaceEvents();
    return;
  }

  // Default: 'scan' workspace (Top Scanner + Target prompt + Horizontal Strip + Team Search & Member Verification)
  view.innerHTML = `<div class="hk-view hk-stack" style="gap:16px">
    <div class="hk-page-h" style="margin-bottom:0">
      <div>
        <span class="hk-eyebrow">Live Venue Check-In</span>
        <h1>Scan QR for Attendance</h1>
        <p>${esc(S.h?.title || '')} · Volunteer: <b>${esc(volunteerDisplayName())}</b></p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <span class="hk-chip">${st.checked}/${st.total} Teams In</span>
        <span class="hk-chip gold">${st.myCount} Your Scans</span>
      </div>
    </div>

    ${closedBanner}

    <section class="hk-card-s hk-scan-box" id="volScannerCard">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <b><i data-lucide="scan-line" style="width:16px;height:16px;vertical-align:-2px;color:var(--hk-p)"></i> Live QR Scanner</b>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="hk-btn sm primary" id="volCamToggleBtn" ${closed ? 'disabled' : ''}><i data-lucide="camera"></i>Start Camera</button>
          <button type="button" class="hk-btn sm" id="volCamFlipBtn" ${closed ? 'disabled' : ''}><i data-lucide="refresh-cw"></i>Flip Camera</button>
        </div>
      </div>

      ${S.targetScan ? `<div class="hk-msg ok" id="volTargetBanner">
        <i data-lucide="user-check"></i>
        <div class="grow">Scanning specifically for <b>${esc(S.targetScan.memberName)}</b> (${esc(S.targetScan.teamName)})</div>
        <button type="button" class="hk-btn sm ghost" id="volClearTargetBtn">Clear</button>
      </div>` : ''}

      <div class="hk-scan-frame" id="volScanFrame">
        <video id="volQrVideo" autoplay playsinline muted></video>
        <div class="hk-scan-reticle" aria-hidden="true"></div>
      </div>
      <div id="volCamStat" class="hk-xs hk-muted">${esc(S.camStatus)}</div>

      <form id="volManualForm" style="display:flex;gap:8px;flex-wrap:wrap">
        <input class="hk-input" id="volManualIn" placeholder="Enter 8-character QR Pass code (e.g. K7M9P2XQ)…" maxlength="64" autocomplete="off" style="flex:1;min-width:210px;text-transform:uppercase;letter-spacing:.05em" ${closed ? 'disabled' : ''}>
        <button type="submit" class="hk-btn primary sm" ${closed ? 'disabled' : ''}><i data-lucide="badge-check"></i>Verify Pass Code</button>
      </form>
      <div id="volScanResultBox">${renderResultBanner()}</div>
    </section>

    <div id="volStripHost">${renderScanStrip()}</div>
    ${renderTeamsSectionHtml()}
  </div>`;

  icons(view);
  bindWorkspaceEvents();
  if(!closed && !S.scanner?.isRunning?.()){
    renderCamPromptOverlay(true, 'Allow camera access to scan QR passes');
    C.queryPermissionState('camera').then(state => {
      if(!$('#volScanFrame', root) || S.scanner?.isRunning?.()) return;
      if(state === 'granted'){
        startScanner();
      } else if(state === 'denied' || state === 'policy-blocked'){
        const msg = state === 'policy-blocked'
          ? 'Camera is blocked in this embedded view. Open in Chrome or Safari to scan.'
          : 'Camera permission is blocked. Allow Camera in browser site settings, then tap Retry.';
        S.camStatus = msg;
        updateCamUi();
        renderCamPromptOverlay(true, 'Camera permission blocked', { denied: true, sub: msg });
      } else if(state === 'insecure'){
        S.camStatus = 'Camera requires HTTPS on this device.';
        updateCamUi();
        renderCamPromptOverlay(true, 'HTTPS required for camera', { denied: true, sub: S.camStatus });
      }
    }).catch(() => {});
  } else {
    updateCamUi();
  }
}

let eventsBound = false;
function bindWorkspaceEvents(){
  if(eventsBound) return;
  eventsBound = true;

  root.addEventListener('input', e => {
    if(e.target.id === 'vSearchIn'){
      S.q = e.target.value;
      const grid = $('#volTeamsGrid', root);
      if(grid){
        const teams = filteredTeams();
        grid.innerHTML = teams.length
          ? teams.map(renderTeamCard).join('')
          : `<div class="hk-card-s" style="text-align:center;padding:28px 18px"><b>No teams match</b><p class="hk-sm hk-muted">Try a different search term.</p></div>`;
        icons(grid);
      }
    }
  });

  root.addEventListener('submit', async e => {
    if(e.target.id === 'volManualForm'){
      e.preventDefault();
      const inp = $('#volManualIn', root);
      const val = (inp?.value || '').trim();
      if(!val) return;
      await handleCheckInToken(val);
      if(inp) inp.value = '';
    }
  });

  root.addEventListener('click', async e => {
    const vt = e.target.closest('[data-vtab]');
    if(vt){
      S.tab = vt.dataset.vtab;
      $('#app', root)?.classList.remove('open');
      renderWorkspace();
      return;
    }
    const vf = e.target.closest('[data-vfilt]');
    if(vf){
      S.filterAtt = vf.dataset.vfilt;
      refreshViewPreserveCamera();
      $$('[data-vfilt]', root).forEach(x => x.classList.toggle('on', x.dataset.vfilt === S.filterAtt));
      return;
    }
    if(e.target.closest('#volCamAllowBtn')){
      requestAndStartScanner();
      return;
    }
    if(e.target.closest('#volCamToggleBtn')){
      if(S.scanner?.isRunning?.()){
        stopScanner();
        S.camStatus = 'Camera paused — tap Allow / Start Camera to resume.';
        updateCamUi();
      } else {
        requestAndStartScanner();
      }
      return;
    }
    if(e.target.closest('#volCamFlipBtn')){
      S.facingMode = S.facingMode === 'environment' ? 'user' : 'environment';
      requestAndStartScanner();
      return;
    }
    if(e.target.closest('#volClearTargetBtn')){
      S.targetScan = null;
      renderWorkspace();
      return;
    }
    const htv = e.target.closest('#hostToggleVolBtn');
    if(htv){
      htv.disabled = true;
      try {
        const nextClosed = !S.h.volunteersPortalClosed;
        const patch = await C.updateHackVolunteers(S.h.id, { volunteersPortalClosed: nextClosed });
        Object.assign(S.h, patch, { volunteersPortalClosed: nextClosed });
        toast(nextClosed ? 'Closed for volunteers.' : 'Reopened for volunteers!', nextClosed ? 'info' : 'success');
        renderWorkspace();
      } catch(err){
        toast(err?.message || 'Could not update volunteer portal status.', 'error');
      } finally {
        htv.disabled = false;
        icons(root);
      }
      return;
    }
    const fq = e.target.closest('[data-focusqr]');
    if(fq){
      const [regId, mKey] = fq.dataset.focusqr.split(':');
      const r = S.regs.find(x => x.id === regId);
      const mem = C.regMembersList(r).find(m => m.key === mKey);
      if(r && mem){
        S.targetScan = {
          regId,
          memberKey: mKey,
          memberName: mem.name,
          teamName: r.teamMode === 'solo' ? r.name : (r.teamName || r.name)
        };
        S.tab = 'scan';
        renderWorkspace();
        $('#volScannerCard', root)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      return;
    }
    const vm = e.target.closest('[data-verifymem]');
    if(vm){
      if(!S.isHost){ toast('Only the hackathon host can verify manually without scanning the QR pass.', 'error'); return; }
      const [regId, mKey] = vm.dataset.verifymem.split(':');
      const r = S.regs.find(x => x.id === regId);
      const mem = C.regMembersList(r).find(m => m.key === mKey);
      if(!r || !mem) return;
      if(!(await C.confirmModal('Confirm Member Check-In?', `Mark "${mem.name}" (${r.teamName || r.name}) as checked in now?`, { confirmText: 'Mark Verified ✓', tone: 'primary', icon: 'user-check' }))) return;
      vm.disabled = true;
      try {
        const actor = { uid: S.user.uid, displayName: volunteerDisplayName(), email: S.user.email || '' };
        const res = await C.recordMemberCheckIn(S.h, r, actor, { memberKey: mKey, method: 'desk' });
        const idx = S.regs.findIndex(x => x.id === res.reg.id);
        if(idx >= 0) S.regs[idx] = res.reg;
        S.lastScanBanner = {
          tone: 'ok',
          title: `Verified ✓ · ${mem.name}`,
          sub: `${r.teamName || r.name} verified at ${C.fmtSec(res.verifiedAtMs)}`
        };
        flashSuccessOverlay(`Verified ✓ ${mem.name}`);
        toast(`${mem.name} verified ✓`);
        refreshViewPreserveCamera();
      } catch(err){
        toast(err?.message || 'Verification failed.', 'error');
        vm.disabled = false;
      }
      return;
    }
    const vtTeam = e.target.closest('[data-verifyteam]');
    if(vtTeam){
      if(!S.isHost){ toast('Only the hackathon host can verify a full team manually without scanning QR passes.', 'error'); return; }
      const r = S.regs.find(x => x.id === vtTeam.dataset.verifyteam);
      if(!r) return;
      const tName = r.teamMode === 'solo' ? r.name : (r.teamName || r.name);
      if(!(await C.confirmModal('Verify Whole Team?', `Check in all remaining members of "${tName}" right now?`, { confirmText: 'Check In Team', tone: 'primary', icon: 'users' }))) return;
      vtTeam.disabled = true;
      try {
        const actor = { uid: S.user.uid, displayName: volunteerDisplayName(), email: S.user.email || '' };
        const res = await C.recordMemberCheckIn(S.h, r, actor, { memberKey: 'team', method: 'desk' });
        const idx = S.regs.findIndex(x => x.id === res.reg.id);
        if(idx >= 0) S.regs[idx] = res.reg;
        S.lastScanBanner = {
          tone: 'ok',
          title: `Verified ✓ · ${tName}`,
          sub: `${res.entries.length} member(s) verified at ${C.fmtSec(res.verifiedAtMs)}`
        };
        flashSuccessOverlay(`Verified ✓ ${tName}`);
        toast(`Verified team ${tName}`);
        refreshViewPreserveCamera();
      } catch(err){
        toast(err?.message || 'Team check-in failed.', 'error');
        vtTeam.disabled = false;
      }
      return;
    }
    if(e.target.closest('#sideThemeBtn')){ toggleTheme(); return; }
    if(e.target.closest('#sideLogoutBtn')){
      clearActivity();
      stopScanner();
      cleanupLive();
      await removePushTokenOnLogout('hk', S.user?.uid);
      await signOut(C.auth);
    }
  });
}

function cleanupLive(){
  while(S.unsubs.length){ try { S.unsubs.pop()?.(); } catch {} }
}

async function startLivePortal(){
  cleanupLive();
  initPush({ app: 'hk', uid: S.user?.uid }).catch(() => {});
  const [regsRes, logsRes] = await Promise.all([
    C.hackathonRegistrations(hid).catch(() => []),
    C.fetchAttendanceLogs(hid).catch(() => [])
  ]);
  S.regs = regsRes;
  S.logs = logsRes;

  S.unsubs.push(C.watchHackathonDoc(hid, liveH => {
    const prevClosed = !S.isHost && C.isVolunteerPortalClosed(S.h);
    S.h = liveH;
    S.volunteerEntry = C.activeVolunteersList(liveH).find(v => v.email === (S.user?.email || '').trim().toLowerCase()) || S.volunteerEntry;
    if(!S.isHost && (!C.isHackVolunteer(liveH, S.user) || (liveH.volunteerToken && urlToken !== liveH.volunteerToken))){
      renderLoginGate({ errorMsg: 'Your Volunteer portal link was revoked or updated by the organiser.', allowSwitch: true });
      return;
    }
    const nowClosed = !S.isHost && C.isVolunteerPortalClosed(liveH);
    if(prevClosed !== nowClosed){
      if(nowClosed) stopScanner();
      renderWorkspace();
    } else {
      paintShellMeta();
    }
  }));

  S.unsubs.push(C.watchHackathonRegistrations(hid, '', list => {
    S.regs = list;
    refreshViewPreserveCamera();
  }));

  S.unsubs.push(C.watchAttendanceLogs(hid, logs => {
    S.logs = logs;
    refreshViewPreserveCamera();
  }));

  renderWorkspace();
  showWelcomeSplash(volunteerDisplayName(), S.h?.title || 'Hackathon');
}

async function boot(){
  if(hid){
    S.previewH = await C.fetchOne(hid).catch(() => null);
  }
  onAuthStateChanged(C.auth, async user => {
    S.user = user || null;
    if(!hid){
      renderLoginGate();
      return;
    }
    if(!user){
      renderLoginGate({ infoMsg: S.sessionNotice });
      return;
    }
    const last = getLastActivity();
    if(last && Date.now() - last > IDLE_LIMIT_MS){
      clearActivity();
      S.sessionNotice = 'Your session expired after 30 minutes of inactivity. Sign in with Google to continue.';
      await signOut(C.auth).catch(() => {});
      return;
    }
    touchActivity();

    root.innerHTML = `<div class="hk-ext-auth"><div class="hk-card-s hk-ext-card"><span class="hk-spin" style="margin:auto"></span><b>Verifying Volunteer Access…</b><span class="hk-xs hk-muted">${esc(user.email || '')}</span></div></div>`;
    try {
      if(!S.previewH || !S.previewH.hostUid){
        // Load after signed-in in case hackathon is non-approved preview
        S.previewH = await C.fetchOne(hid, { fresh: true }).catch(() => null);
      }
      const access = await C.claimVolunteerAccess(hid, user, urlToken);
      if(access.h) S.previewH = access.h;
      if(!access.ok){
        const msgs = {
          'not-found': 'Hackathon not found or removed.',
          'token-expired': 'This Volunteer Portal share link has been replaced or revoked by the host. Request the latest link.',
          'not-invited': `Access denied for ${user.email || 'this account'}. Only volunteers added by the organiser can open this portal.`
        };
        renderLoginGate({ errorMsg: msgs[access.reason] || 'Access denied.', allowSwitch: true });
        return;
      }
      if(!access.isHost && access.h?.volunteerToken && !urlToken){
        renderLoginGate({ errorMsg: 'Please open the exact Volunteer Portal invite link shared by the organiser.', allowSwitch: true });
        return;
      }
      S.h = access.h;
      S.isHost = !!access.isHost;
      S.volunteerEntry = access.volunteerEntry || null;
      await startLivePortal();
    } catch(err){
      renderLoginGate({ errorMsg: err?.message || 'Could not verify Volunteer access.', allowSwitch: true });
    }
  });
}

boot();
