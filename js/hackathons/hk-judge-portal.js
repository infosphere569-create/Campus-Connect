// Standalone invite-only Judges Portal (accessible solely via host-generated share link)
import { initBg } from './hk-bg.js';
import * as C from './hk-core.js';
import { googleLogin, ensureProfile } from '../auth.js';
import { initPush, removePushTokenOnLogout } from '../push.js';
import { onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js';

const { $, $$, esc, icons, toast, FS } = C;
const toggleTheme = C.initTheme();
initBg($('#hkBg'));

const root = $('#portalRoot');
const qs = new URLSearchParams(location.search);
const hid = (qs.get('h') || '').trim();
const urlToken = (qs.get('token') || '').trim();
const IDLE_LIMIT_MS = 30 * 60 * 1000;
const ACT_KEY = `hk-jp-act-${hid || 'none'}`;
let roundTimer = null;
let roundBoundaryTimer = 0;

const S = {
  user: null,
  h: null,
  previewH: null,
  isHost: false,
  judgeEntry: null,
  subs: [],
  regs: [],
  scores: [],
  tab: 'all', // 'all' | 'mine' | 'rubric'
  q: '',
  filterStatus: 'all', // 'all' | 'pending' | 'scored'
  editingSubId: '',
  sessionNotice: '',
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
function bindActivityTracker(){
  const bump = () => {
    const now = Date.now();
    if(now - lastTouch > 4000){
      lastTouch = now;
      touchActivity();
    }
  };
  ['pointerdown', 'keydown', 'input', 'scroll'].forEach(ev => window.addEventListener(ev, bump, { passive: true }));
}
bindActivityTracker();

function eventPreviewBox(h){
  const title = h?.title || 'Hackathon Event';
  const sub = [h?.brandName || h?.hostName, h?.city].filter(Boolean).join(' · ') || 'Campus Connect One Hackathons';
  const imgUrl = C.safeUrl(h?.thumbURL || h?.bannerURL || '');
  const initials = String(title).trim().slice(0, 2).toUpperCase() || 'CC';
  return `<div class="hk-ext-event">
    ${imgUrl ? `<img class="hk-ext-thumb" src="${esc(imgUrl)}" alt="" onerror="this.style.display='none'">` : `<div class="hk-ext-thumb hk-ext-thumb-ph">${esc(initials)}</div>`}
    <div style="min-width:0">
      <b>${esc(title)}</b>
      <span>${esc(sub)}</span>
    </div>
  </div>`;
}

function renderLoginGate({ errorMsg = '', infoMsg = '', allowSwitch = false } = {}){
  cleanupLive();
  S.shellMounted = false;
  const h = S.h || S.previewH;
  root.innerHTML = `<div class="hk-ext-auth">
    <div class="hk-card-s hk-ext-card">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <span class="hk-ext-kicker"><i data-lucide="scale" style="width:14px;height:14px;vertical-align:-2px"></i> Judges Portal</span>
        <button type="button" class="hk-btn icon sm ghost" id="extThemeBtn" aria-label="Toggle theme"><i data-lucide="sun-moon"></i></button>
      </div>
      <div style="display:grid;gap:6px">
        <h1 style="font-size:1.5rem;margin:0;letter-spacing:-.02em">Judges Evaluation Desk</h1>
        <p class="hk-sm hk-muted" style="margin:0">Sign in with your invited Google Gmail account to review team submissions and submit rubric scores.</p>
      </div>
      ${h ? eventPreviewBox(h) : `<div class="hk-ext-event"><div class="hk-ext-thumb hk-ext-thumb-ph"><i data-lucide="scale"></i></div><div><b>Official Evaluation Workspace</b><span>Invite-only Hackathon Judging</span></div></div>`}
      ${infoMsg ? `<div class="hk-msg ok" style="text-align:left"><i data-lucide="info"></i><span>${esc(infoMsg)}</span></div>` : ''}
      ${errorMsg ? `<div class="hk-msg err" style="text-align:left"><i data-lucide="shield-alert"></i><span>${esc(errorMsg)}</span></div>` : ''}
      ${!hid ? `<div class="hk-msg err" style="text-align:left"><i data-lucide="link-2-off"></i><span>This link is missing the hackathon ID. Ask the organiser to send the full Judges Portal link.</span></div>` : `
        <button type="button" class="hk-google-btn" id="judgeGoogleBtn">
          ${googleSvg}
          <span>${allowSwitch ? 'Sign in with Invited Google Account' : 'Continue with Google'}</span>
        </button>
        ${S.user && allowSwitch ? `<button type="button" class="hk-btn ghost sm" id="judgeSignOutBtn"><i data-lucide="log-out"></i>Sign out (${esc(S.user.email || '')})</button>` : ''}
      `}
      <div class="hk-xs hk-muted">Verified invitees only · Scores save securely per judge</div>
    </div>
  </div>`;
  icons(root);

  $('#extThemeBtn', root)?.addEventListener('click', toggleTheme);
  $('#judgeSignOutBtn', root)?.addEventListener('click', async () => {
    clearActivity();
    await signOut(C.auth);
  });
  $('#judgeGoogleBtn', root)?.addEventListener('click', async ev => {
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

function showWelcomeSplash(judgeName, hackTitle){
  const key = `hk-j-wel-${hid}`;
  try {
    if(sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
  } catch {}
  const sp = document.createElement('div');
  sp.className = 'hk-welcome-splash';
  sp.innerHTML = `<div class="hk-welcome-box">
    <div class="hk-welcome-ic"><i data-lucide="scale"></i></div>
    <span class="hk-ext-kicker">Verified Judge</span>
    <h2 style="margin:0;font-size:1.3rem">Welcome, ${esc(judgeName)}</h2>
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
          <b id="topHackTitle" style="display:block;font-size:.96rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(S.h?.title || 'Hackathon')}</b>
          <small id="topJudgeSub" class="hk-xs hk-muted" style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"></small>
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

function judgeDisplayName(){
  return S.judgeEntry?.name || S.user?.displayName || (S.user?.email || '').split('@')[0] || 'Judge';
}

function paintShellMeta(){
  const name = judgeDisplayName();
  const email = S.user?.email || '';
  const photo = C.safeUrl(S.user?.photoURL || '') || 'icon.png';
  const closedForJudges = C.isJudgePortalClosed(S.h);
  const judgingClosed = !S.isHost && closedForJudges;

  const tt = $('#topHackTitle', root);
  const tj = $('#topJudgeSub', root);
  if(tt) tt.textContent = S.h?.title || 'Judges Portal';
  if(tj) tj.textContent = `${S.isHost && !S.judgeEntry ? 'Organiser View' : 'Judge'} · ${name}`;

  const rubric = C.normalizeRubric(S.h?.rubric);
  const scoredByMe = new Set(S.scores.filter(s => s.judgeUid === S.user?.uid).map(s => s.subId));
  const ts = $('#topStats', root);
  if(ts){
    ts.innerHTML = S.isHost
      ? `<span class="hk-chip gold"><i data-lucide="shield-check"></i>Host View (Active)</span>
         ${closedForJudges ? `<span class="hk-chip neutral"><i data-lucide="lock"></i>Judges Closed</span>` : `<span class="hk-chip"><i data-lucide="scale"></i>Judging Live</span>`}
         <span class="hk-chip gold"><i data-lucide="scale"></i>Scored ${scoredByMe.size} / ${S.subs.length}</span>`
      : `<span class="hk-chip ${judgingClosed ? 'bad' : ''}"><i data-lucide="${judgingClosed ? 'lock' : 'check-circle-2'}"></i>${judgingClosed ? 'Round Closed' : 'Judging Live'}</span>
         <span class="hk-chip gold"><i data-lucide="scale"></i>Scored ${scoredByMe.size} / ${S.subs.length}</span>`;
  }

  const navItems = [
    ['all', 'layers', 'All Submissions', S.subs.length],
    ['mine', 'check-check', 'My Scored Teams', scoredByMe.size],
    ['rubric', 'sliders-horizontal', 'Rubric', rubric.length]
  ];
  const side = $('#side', root);
  if(side){
    side.innerHTML = `
      <div class="lbl">Judges Portal</div>
      ${navItems.map(([k, ic, lbl, cnt]) => `<button type="button" class="hk-nav-i ${S.tab === k ? 'on' : ''}" data-jtab="${k}"><i data-lucide="${ic}"></i><span class="t">${lbl}</span><span class="badge">${cnt}</span></button>`).join('')}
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
    bottom.innerHTML = navItems.map(([k, ic, lbl]) => `<button type="button" class="${S.tab === k ? 'on' : ''}" data-jtab="${k}"><i data-lucide="${ic}"></i><span>${lbl.split(' ')[0]}</span></button>`).join('');
  }
  icons(root);
}

function getFilteredSubs(){
  const regMap = new Map(S.regs.map(r => [r.uid, r]));
  const myScores = new Map(S.scores.filter(s => s.judgeUid === S.user?.uid).map(s => [s.subId, s]));
  const needle = S.q.trim().toLowerCase();

  return S.subs.filter(sub => {
    const reg = regMap.get(sub.uid);
    const hasMyScore = myScores.has(sub.id);
    if(S.tab === 'mine' && !hasMyScore) return false;
    if(S.filterStatus === 'scored' && !hasMyScore) return false;
    if(S.filterStatus === 'pending' && hasMyScore) return false;
    if(!needle) return true;
    const memNames = Array.isArray(reg?.members) ? reg.members.map(m => `${m.name || ''} ${m.email || ''}`).join(' ') : '';
    const blob = [sub.title, sub.teamName, sub.leaderName, sub.idea, reg?.college, reg?.email, memNames].join(' ').toLowerCase();
    return blob.includes(needle);
  });
}

function renderSubCard(sub){
  const rubric = C.normalizeRubric(S.h?.rubric);
  const reg = S.regs.find(r => r.uid === sub.uid) || null;
  const members = reg ? C.regMembersList(reg) : [];
  const allForSub = S.scores
    .filter(s => s.subId === sub.id)
    .sort((a, b) => (a.judgeUid === S.user?.uid ? -1 : b.judgeUid === S.user?.uid ? 1 : (a.updatedAtMs || 0) - (b.updatedAtMs || 0)));
  const myScore = allForSub.find(s => s.judgeUid === S.user?.uid) || null;
  const avg = allForSub.length ? Math.round(allForSub.reduce((sum, x) => sum + Number(x.weightedScore || 0), 0) / allForSub.length) : null;
  const closed = !S.isHost && C.isJudgePortalClosed(S.h);
  const isEditing = S.editingSubId === sub.id && !closed;

  let proto = null;
  try { proto = C.getPrototypeSubmission(sub); } catch {}
  const links = [
    ['GitHub Repo', sub.repoUrl, 'git-branch'],
    ['Live Demo', sub.demoUrl, 'globe'],
    ['Presentation / PPT', sub.pptUrl, 'file-text'],
    ['Demo Video', sub.videoUrl, 'video'],
    ['Intro Video', sub.introVideoUrl, 'film'],
    ['Extra Link', sub.extraUrl, 'link-2'],
    ...(proto ? [
      ['Prototype Repo', proto.repoUrl, 'git-branch'],
      ['Prototype Live', proto.demoUrl, 'rocket'],
      ['Prototype Video', proto.videoUrl, 'video'],
      ['Prototype Doc', proto.extraUrl, 'file-code']
    ] : [])
  ].map(([lbl, u, ic]) => ({ lbl, href: C.safeUrl(u), ic })).filter(x => x.href);

  const customItems = (sub.customAnswers || []).filter(a => a && a.value && a.id !== '__proto_meta');
  const memberLine = members.length
    ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">${members.map(m => `<span class="hk-chip neutral"><i data-lucide="${m.key === 'leader' ? 'crown' : 'user'}"></i>${esc(m.name)} <small class="hk-muted">(${esc(m.role)})</small></span>`).join('')}</div>`
    : '';

  const badgesHtml = `<div class="hk-judge-badges">
    <span class="hk-xs hk-muted" style="align-self:center;font-weight:700;margin-right:4px">Judges (${allForSub.length}):</span>
    ${allForSub.length
      ? allForSub.map(js => {
          const isMine = js.judgeUid === S.user?.uid;
          return `<span class="hk-judge-pill ${isMine ? 'mine' : ''}" title="${esc(js.comment || '')}">
            <i data-lucide="user-check" style="width:13px;height:13px;color:var(--hk-p)"></i>
            <b>${esc(js.judgeName || 'Judge')}${isMine ? ' (You)' : ''}</b>
            <span class="jp-sc">${js.weightedScore}/100</span>
          </span>`;
        }).join('')
      : `<span class="hk-xs hk-muted">No judge has scored this team yet.</span>`}
  </div>`;

  // Scoring panel vs Collapsed Scored summary
  let scoringHtml = '';
  if(myScore && !isEditing){
    scoringHtml = `<div class="hk-card-s" style="background:color-mix(in srgb,var(--hk-p) 6%,var(--hk-surface2));padding:14px;display:grid;gap:10px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span class="hk-chip"><i data-lucide="check-circle-2"></i>Submitted by You</span>
          <span class="hk-chip gold">Your Weighted Score: ${myScore.weightedScore}/100</span>
          <span class="hk-xs hk-muted">${C.fmtDT(myScore.updatedAtMs)}</span>
        </div>
        ${myScore.judgeUid === S.user?.uid ? `
          <button type="button" class="hk-btn sm ${closed ? '' : 'primary'}" data-editscore="${esc(sub.id)}" ${closed ? 'disabled title="Judges round is closed by host"' : ''}>
            <i data-lucide="${closed ? 'lock' : 'pencil'}"></i>${closed ? 'Editing Disabled' : 'Edit Score'}
          </button>` : ''}
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${rubric.map(c => `<span class="hk-chip neutral">${esc(c.label)}: <b>${Number(myScore.criteriaScores?.[c.id] ?? 0)}/${c.maxScore}</b></span>`).join('')}
      </div>
      ${myScore.comment ? `<div class="hk-xs" style="color:var(--hk-ink);white-space:pre-wrap"><b>Your note:</b> ${esc(myScore.comment)}</div>` : ''}
    </div>`;
  } else {
    const preVals = myScore?.criteriaScores || {};
    const initialWeighted = C.computeWeightedScore(rubric, preVals);
    scoringHtml = `<form class="hk-stack" data-scoreform="${esc(sub.id)}" style="padding:14px;border-radius:14px;background:var(--hk-surface2);border:1px solid var(--hk-line);gap:10px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <b style="font-size:.9rem">${myScore ? 'Edit Your Score' : 'Evaluate Team Submission'}</b>
        <span class="hk-chip gold" data-livew="${esc(sub.id)}">Total: ${initialWeighted}/100</span>
      </div>
      <div class="hk-rubric-list">
        ${rubric.map(c => {
          const val = preVals[c.id] != null ? Number(preVals[c.id]) : '';
          return `<div class="hk-judge-score-row">
            <div><b style="font-size:.86rem">${esc(c.label)}</b><div class="hk-xs hk-muted">Weight Share: <b>${c.weight}%</b> · Enter Points: <b>0 – ${c.maxScore}</b></div></div>
            <input class="hk-input" data-crit="${esc(c.id)}" type="number" step="0.5" min="0" max="${c.maxScore}" value="${esc(val)}" placeholder="0–${c.maxScore} pts" required ${closed ? 'disabled' : ''}>
          </div>`;
        }).join('')}
      </div>
      <div class="hk-field" style="margin:0">
        <label>Judge Remarks / Feedback <small>optional</small></label>
        <textarea class="hk-textarea" data-jcomment rows="2" maxlength="800" placeholder="Share constructive feedback on implementation, architecture, or pitch…" style="min-height:70px" ${closed ? 'disabled' : ''}>${esc(myScore?.comment || '')}</textarea>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap">
        ${isEditing ? `<button type="button" class="hk-btn sm ghost" data-canceledit>Cancel</button>` : ''}
        <button type="submit" class="hk-btn sm primary" ${closed ? 'disabled' : ''}>
          <i data-lucide="${closed ? 'lock' : 'check'}"></i>${closed ? 'Judging Closed' : (myScore ? 'Save Updated Score' : 'Submit Score')}
        </button>
      </div>
    </form>`;
  }

  return `<article class="hk-sub" data-subcard="${esc(sub.id)}">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
      <div style="min-width:0;flex:1">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <h3 style="margin:0;font-size:1.12rem">${esc(sub.title || 'Untitled Project')}</h3>
          ${reg?.attendanceStatus === 'checked_in' ? `<span class="hk-chip"><i data-lucide="badge-check"></i>Checked In</span>` : ''}
          ${myScore ? `<span class="hk-chip"><i data-lucide="check"></i>My Score: ${myScore.weightedScore}/100</span>` : `<span class="hk-chip neutral">Needs Your Score</span>`}
        </div>
        <div class="hk-xs hk-muted" style="margin-top:4px">
          <b>${esc(sub.teamName || reg?.teamName || sub.leaderName || 'Team')}</b>
          · Leader: ${esc(sub.leaderName || reg?.name || '—')}
          ${reg?.college ? ` · ${esc(reg.college)}` : ''}
        </div>
        ${memberLine}
      </div>
      ${avg != null ? `<span class="hk-chip gold">Panel Avg: ${avg}/100</span>` : ''}
    </div>

    <div style="padding:10px 12px;border-radius:12px;background:var(--hk-surface2);border:1px solid var(--hk-line)">
      <div class="hk-xs hk-muted" style="font-weight:700;margin-bottom:4px">PROJECT IDEA &amp; APPROACH</div>
      <p class="hk-sm" style="margin:0;white-space:pre-wrap;line-height:1.55">${esc(sub.idea || 'No description provided.')}</p>
      ${proto ? `<div style="margin-top:10px;padding-top:10px;border-top:1px dashed var(--hk-line)">
        <div class="hk-xs" style="font-weight:700;color:var(--hk-gold);margin-bottom:3px">PROTOTYPE BUILD · ${esc(proto.title)}</div>
        <p class="hk-sm" style="margin:0;white-space:pre-wrap;line-height:1.5">${esc(proto.details || '')}</p>
      </div>` : ''}
    </div>

    ${(links.length || customItems.length) ? `<div style="display:flex;gap:7px;flex-wrap:wrap">
      ${links.map(l => `<a class="hk-chip btn" href="${esc(l.href)}" target="_blank" rel="noopener noreferrer"><i data-lucide="${l.ic}"></i>${esc(l.lbl)}<i data-lucide="external-link" style="width:12px;height:12px"></i></a>`).join('')}
      ${customItems.map(a => C.safeUrl(a.value)
        ? `<a class="hk-chip btn" href="${esc(C.safeUrl(a.value))}" target="_blank" rel="noopener noreferrer"><i data-lucide="link"></i>${esc(a.label || 'Link')}</a>`
        : `<span class="hk-chip neutral">${esc(a.label)}: ${esc(a.value)}</span>`).join('')}
    </div>` : ''}

    ${badgesHtml}
    ${scoringHtml}
  </article>`;
}

function roundTimingPinHtml(){
  const tm = C.getJudgeRoundTiming(S.h);
  const now = Date.now();
  if(tm.status === 'upcoming' && tm.startMs){
    return `<div class="hk-judge-round-pin upcoming" id="judgeRoundPin">
      <div class="jrp-left">
        <span class="hk-chip gold"><i data-lucide="clock"></i>UPCOMING ROUND</span>
        <div>
          <b>Judging Round: ${esc(tm.roundName)}</b>
          <div class="hk-xs hk-muted">Starts ${esc(C.fmtDT(tm.startMs))}${tm.endMs ? ' · Ends ' + esc(C.fmtDT(tm.endMs)) : ''}</div>
        </div>
      </div>
      <div class="jrp-cd">
        <span class="hk-xs hk-muted">Starts in</span>
        <b class="tval" data-jcd="${tm.startMs}">${esc(C.countdownText(tm.startMs, now))}</b>
      </div>
    </div>`;
  }
  if(tm.status === 'ended'){
    return `<div class="hk-judge-round-pin ended" id="judgeRoundPin">
      <div class="jrp-left">
        <span class="hk-chip neutral"><i data-lucide="flag"></i>ROUND WINDOW ENDED</span>
        <div>
          <b>${esc(tm.roundName)}</b>
          <div class="hk-xs hk-muted">${tm.endMs ? 'Scheduled window closed ' + esc(C.fmtDT(tm.endMs)) : 'Evaluation completed'}</div>
        </div>
      </div>
      <span class="hk-chip neutral">${S.isHost || !C.isJudgePortalClosed(S.h) ? 'Reviewing Scores' : 'Read Only'}</span>
    </div>`;
  }
  return `<div class="hk-judge-round-pin live" id="judgeRoundPin">
    <div class="jrp-left">
      <span class="hk-chip"><span class="live-dot"></span>LIVE NOW</span>
      <div>
        <b>Active Judging Round: ${esc(tm.roundName)}</b>
        <div class="hk-xs hk-muted">${tm.endMs ? 'Submission / judging window until ' + esc(C.fmtDT(tm.endMs)) : 'Pinned live — score & submit evaluations anytime'}</div>
      </div>
    </div>
    ${tm.endMs ? `<div class="jrp-cd"><span class="hk-xs hk-muted">Time left</span><b class="tval" data-jcd="${tm.endMs}">${esc(C.countdownText(tm.endMs, now))}</b></div>` : `<span class="hk-chip gold">Pinned Live</span>`}
  </div>`;
}

function startJudgeRoundTimer(){
  clearInterval(roundTimer);
  clearTimeout(roundBoundaryTimer);
  const tm = C.getJudgeRoundTiming(S.h);
  const now = Date.now();
  const nextEdge = [tm.startMs, tm.endMs].filter(ms => ms && ms > now).sort((a, b) => a - b)[0];
  if(nextEdge){
    roundBoundaryTimer = setTimeout(() => {
      if(S.shellMounted) renderWorkspace();
    }, Math.min((nextEdge - now) + 400, 3600000));
  }
  const tick = () => {
    const els = $$('[data-jcd]', root);
    if(!els.length) return;
    const tNow = Date.now();
    let hit = false;
    els.forEach(el => {
      const target = +el.dataset.jcd || 0;
      if(target && tNow >= target) hit = true;
      el.textContent = C.countdownText(target, tNow);
    });
    if(hit){
      clearInterval(roundTimer);
      renderWorkspace();
    }
  };
  if($$('[data-jcd]', root).length){
    tick();
    roundTimer = setInterval(tick, 1000);
  }
}

function renderWorkspace(){
  mountShell();
  paintShellMeta();
  const view = $('#view', root);
  const rubric = C.normalizeRubric(S.h?.rubric);
  const closedForJudges = C.isJudgePortalClosed(S.h);
  const closed = !S.isHost && closedForJudges;
  const roundBanner = roundTimingPinHtml();

  const closedBanner = closed ? `<div class="hk-msg err" style="margin-bottom:14px">
    <i data-lucide="lock"></i>
    <div>
      <b>Judges Round Closed by Organiser</b>
      <div class="hk-xs">You can review your submitted team scores below. Submitting new scores and editing submitted scores are disabled.</div>
    </div>
  </div>` : (S.isHost && closedForJudges ? `<div class="hk-card-s" style="margin-bottom:14px;background:color-mix(in srgb,var(--hk-gold) 12%,var(--hk-surface2));border-color:color-mix(in srgb,var(--hk-gold) 35%,var(--hk-line));padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
    <div style="display:flex;align-items:center;gap:10px">
      <i data-lucide="shield-check" style="color:var(--hk-gold)"></i>
      <div>
        <b>Host Evaluation View Active</b>
        <div class="hk-xs hk-muted">Judges round is closed to external judges${C.isWinnersAnnounced(S.h) ? ' (Winners Announced)' : ''}, but as the organiser you have full scoring and testing access.</div>
      </div>
    </div>
  </div>` : '');

  if(S.tab === 'rubric'){
    const totalW = rubric.reduce((sum, x) => sum + x.weight, 0);
    view.innerHTML = `<div class="hk-view">
      ${roundBanner}
      <div class="hk-page-h"><div><span class="hk-eyebrow">Scoring Guide</span><h1>Evaluation Rubric</h1><p>${esc(S.h?.title || '')} · <b>Weight %</b> = criterion share of total 100 · <b>Max Points</b> = input rating scale</p></div><span class="hk-chip gold">Total Weight: ${totalW}%</span></div>
      ${closedBanner}
      <div class="hk-card-s hk-stack">
        <div class="hk-msg ok" style="margin:0"><i data-lucide="info"></i><span>Enter points on each criterion's <b>Max Score scale</b> (for example <b>0 to 10</b>). The portal automatically multiplies by its <b>Weight (%)</b> to compute the team's weighted total out of <b>100</b>.</span></div>
        ${rubric.map((c, idx) => `<div class="hk-person-row">
          <div class="hk-person-meta">
            <div class="hk-person-av">${idx + 1}</div>
            <div><b>${esc(c.label)}</b><div class="hk-xs hk-muted">Criterion ${idx + 1}</div></div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <span class="hk-chip">Weight Share: ${c.weight}%</span>
            <span class="hk-chip gold">Score Scale: 0 – ${c.maxScore} pts</span>
          </div>
        </div>`).join('')}
      </div>
    </div>`;
    icons(view);
    bindWorkspaceEvents();
    startJudgeRoundTimer();
    return;
  }

  const list = getFilteredSubs();
  const scoredByMe = new Set(S.scores.filter(s => s.judgeUid === S.user?.uid).map(s => s.subId));
  view.innerHTML = `<div class="hk-view">
    ${roundBanner}
    <div class="hk-page-h">
      <div>
        <span class="hk-eyebrow">${S.tab === 'mine' ? 'My Evaluations' : 'Submissions'}</span>
        <h1>${esc(S.h?.title || 'Hackathon Judging')}</h1>
        <p>Judge: <b>${esc(judgeDisplayName())}</b> · Search by team name, leader, or project and score using the live rubric.</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <span class="hk-chip">${S.subs.length} Projects</span>
        <span class="hk-chip gold">${scoredByMe.size} Scored by You</span>
      </div>
    </div>

    ${closedBanner}

    <div class="hk-portal-search-bar">
      <div class="hk-search">
        <i data-lucide="search"></i>
        <input class="hk-input" id="jSearchIn" value="${esc(S.q)}" placeholder="Search team name, leader name, project title, college…" aria-label="Search teams">
      </div>
      ${S.tab === 'all' ? `<div class="hk-chseg">
        <button type="button" class="${S.filterStatus === 'all' ? 'on' : ''}" data-jfilt="all">All (${S.subs.length})</button>
        <button type="button" class="${S.filterStatus === 'pending' ? 'on' : ''}" data-jfilt="pending">Pending (${Math.max(0, S.subs.length - scoredByMe.size)})</button>
        <button type="button" class="${S.filterStatus === 'scored' ? 'on' : ''}" data-jfilt="scored">Scored (${scoredByMe.size})</button>
      </div>` : ''}
    </div>

    <div id="judgeCardsHost" class="hk-stack">
      ${list.length
        ? list.map(renderSubCard).join('')
        : `<div class="hk-card-s hk-empty" style="text-align:center;padding:34px 20px">
            <i data-lucide="inbox" style="width:36px;height:36px;color:var(--hk-muted);margin:0 auto 8px"></i>
            <b>${S.subs.length ? 'No matching submissions' : 'No projects submitted yet'}</b>
            <p class="hk-sm hk-muted">${S.q ? 'Try clearing your search term.' : (S.tab === 'mine' ? 'You have not submitted any team scores yet.' : 'Submitted participant projects will appear here automatically.')}</p>
          </div>`}
    </div>
  </div>`;

  icons(view);
  bindWorkspaceEvents();
  startJudgeRoundTimer();
}

function redrawCardsOnly(){
  const host = $('#judgeCardsHost', root);
  if(!host) return renderWorkspace();
  const list = getFilteredSubs();
  host.innerHTML = list.length
    ? list.map(renderSubCard).join('')
    : `<div class="hk-card-s" style="text-align:center;padding:28px 18px"><b>No matching submissions</b><p class="hk-sm hk-muted">Try a different team name, leader name, or project keyword.</p></div>`;
  icons(host);
}

let eventsBound = false;
function bindWorkspaceEvents(){
  if(eventsBound) return;
  eventsBound = true;

  root.addEventListener('input', e => {
    const t = e.target;
    if(t.id === 'jSearchIn'){
      S.q = t.value;
      redrawCardsOnly();
      return;
    }
    if(t.dataset.crit){
      const form = t.closest('[data-scoreform]');
      if(!form) return;
      const subId = form.dataset.scoreform;
      const criteria = {};
      $$('[data-crit]', form).forEach(inp => { criteria[inp.dataset.crit] = inp.value === '' ? 0 : Number(inp.value); });
      const w = C.computeWeightedScore(C.normalizeRubric(S.h?.rubric), criteria);
      const badge = $(`[data-livew="${subId}"]`, form);
      if(badge) badge.textContent = `Total: ${w}/100`;
    }
  });

  root.addEventListener('submit', async e => {
    const form = e.target.closest('[data-scoreform]');
    if(!form) return;
    e.preventDefault();
    if(!S.isHost && C.isJudgePortalClosed(S.h)) return toast('Judging round is closed. Scores cannot be modified.', 'error');
    const subId = form.dataset.scoreform;
    const sub = S.subs.find(x => x.id === subId);
    if(!sub) return;
    const rubric = C.normalizeRubric(S.h?.rubric);
    const criteriaScores = {};
    for(const c of rubric){
      const raw = $(`[data-crit="${c.id}"]`, form)?.value;
      if(raw === '' || raw == null) return toast(`Enter a score for "${c.label}".`, 'error');
      const num = Number(raw);
      if(!Number.isFinite(num) || num < 0 || num > c.maxScore) return toast(`"${c.label}" must be between 0 and ${c.maxScore}.`, 'error');
      criteriaScores[c.id] = num;
    }
    const comment = ($('[data-jcomment]', form)?.value || '').trim();
    const btn = $('button[type="submit"]', form);
    if(btn){ btn.disabled = true; btn.innerHTML = '<span class="hk-spin"></span> Saving…'; }
    try {
      const saved = await C.saveJudgeScore(S.h, sub, S.user, null, criteriaScores, comment, judgeDisplayName());
      const idx = S.scores.findIndex(x => x.id === saved.id);
      if(idx >= 0) S.scores[idx] = saved; else S.scores.push(saved);
      S.editingSubId = '';
      toast(`Score saved for ${sub.teamName || sub.title}: ${saved.weightedScore}/100`);
      renderWorkspace();
    } catch(err){
      toast(err?.message || 'Could not save score. Make sure rules allow judge scoring.', 'error');
      if(btn){ btn.disabled = false; btn.innerHTML = '<i data-lucide="check"></i>Submit Score'; icons(btn); }
    }
  });

  root.addEventListener('click', async e => {
    const tb = e.target.closest('[data-jtab]');
    if(tb){
      S.tab = tb.dataset.jtab;
      $('#app', root)?.classList.remove('open');
      renderWorkspace();
      return;
    }
    const jf = e.target.closest('[data-jfilt]');
    if(jf){
      S.filterStatus = jf.dataset.jfilt;
      renderWorkspace();
      return;
    }
    const ed = e.target.closest('[data-editscore]');
    if(ed){
      if(!S.isHost && C.isJudgePortalClosed(S.h)) return toast('Judges round is closed — editing disabled.', 'info');
      S.editingSubId = ed.dataset.editscore;
      redrawCardsOnly();
      return;
    }
    if(e.target.closest('[data-canceledit]')){
      S.editingSubId = '';
      redrawCardsOnly();
      return;
    }
    if(e.target.closest('#sideThemeBtn')){ toggleTheme(); return; }
    if(e.target.closest('#sideLogoutBtn')){
      clearActivity();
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
  const [subsRes, regsRes, scoresRes] = await Promise.all([
    FS.getDocs(FS.query(FS.collection(C.db, 'hkSubmissions'), FS.where('hackathonId', '==', hid), FS.limit(1000))).then(snap => snap.docs.map(d => ({ id: d.id, ...d.data() }))).catch(() => []),
    FS.getDocs(FS.query(FS.collection(C.db, 'hkRegistrations'), FS.where('hackathonId', '==', hid), FS.limit(1000))).then(snap => snap.docs.map(d => ({ id: d.id, ...d.data() }))).catch(() => []),
    C.hackathonJudgeScores(hid).catch(() => [])
  ]);
  S.subs = subsRes.sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
  S.regs = regsRes;
  S.scores = scoresRes;

  S.unsubs.push(C.watchHackathonDoc(hid, liveH => {
    const prevKey = JSON.stringify({
      cl: !!S.h?.judgesPortalClosed,
      st: S.h?.status,
      wr: !!S.h?.submission?.winnerReveal?.announced,
      rb: S.h?.rubric,
      je: S.h?.judgeEmails,
      tk: S.h?.judgeToken
    });
    S.h = liveH;
    S.judgeEntry = C.activeJudgesList(liveH).find(j => j.email === (S.user?.email || '').trim().toLowerCase()) || S.judgeEntry;

    if(!S.isHost && (!C.isHackJudge(liveH, S.user) || (liveH.judgeToken && urlToken !== liveH.judgeToken))){
      renderLoginGate({
        errorMsg: 'Your Judge access or share link was revoked by the organiser.',
        allowSwitch: true
      });
      return;
    }

    const nextKey = JSON.stringify({
      cl: !!liveH?.judgesPortalClosed,
      st: liveH?.status,
      wr: !!liveH?.submission?.winnerReveal?.announced,
      rb: liveH?.rubric,
      je: liveH?.judgeEmails,
      tk: liveH?.judgeToken
    });
    if(prevKey !== nextKey && !$('textarea:focus, input:focus', root)){
      renderWorkspace();
    }
  }));

  S.unsubs.push(FS.onSnapshot(FS.query(FS.collection(C.db, 'hkSubmissions'), FS.where('hackathonId', '==', hid), FS.limit(1000)), snap => {
    const next = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
    if(JSON.stringify(next.map(x => [x.id, x.updatedAtMs])) !== JSON.stringify(S.subs.map(x => [x.id, x.updatedAtMs]))){
      S.subs = next;
      if(!$('textarea:focus, input:focus', root) && !S.editingSubId) renderWorkspace();
    }
  }, () => {}));

  S.unsubs.push(C.watchHackathonJudgeScores(hid, list => {
    S.scores = list;
    if(!$('textarea:focus, input:focus', root) && !S.editingSubId){
      renderWorkspace();
    }
  }));

  renderWorkspace();
  showWelcomeSplash(judgeDisplayName(), S.h?.title || 'Hackathon');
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

    root.innerHTML = `<div class="hk-ext-auth"><div class="hk-card-s hk-ext-card"><span class="hk-spin" style="margin:auto"></span><b>Verifying Judge Access…</b><span class="hk-xs hk-muted">${esc(user.email || '')}</span></div></div>`;
    try {
      const access = await C.claimJudgeAccess(hid, user, urlToken);
      if(access.h) S.previewH = access.h;
      if(!access.ok){
        const msgs = {
          'not-found': 'Hackathon not found or removed.',
          'token-expired': 'This Judges Portal share link has been regenerated or revoked by the host. Ask for the latest link.',
          'token-required': 'Please open the exact Judges Portal invite link shared by the organiser.',
          'not-invited': `Access denied for ${user.email || 'this account'}. Only invited judges can open this portal.`
        };
        renderLoginGate({ errorMsg: msgs[access.reason] || 'Access denied.', allowSwitch: true });
        return;
      }
      S.h = access.h;
      S.isHost = !!access.isHost;
      S.judgeEntry = access.judgeEntry || null;
      await startLivePortal();
    } catch(err){
      renderLoginGate({ errorMsg: err?.message || 'Could not verify Judge access.', allowSwitch: true });
    }
  });
}

boot();
