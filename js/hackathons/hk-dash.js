// Participant dashboard for one hackathon: round tracker, proctored test, compact submission, prototype round, logistics, winners podium & official certificates.
import * as C from './hk-core.js';
import * as HC from './hk-cert.js';
import { empty, countdownHtml, startCountdowns, applicationStepperHtml, computeApplicationStatus, calendarButtonsHtml } from './hk-ui.js';

const { $, $$, esc, icons, toast, FS } = C;
const extractProto = sub => {
  if(typeof C.getPrototypeSubmission === 'function') return C.getPrototypeSubmission(sub);
  if(!sub || !Array.isArray(sub.customAnswers)) return null;
  const hit = sub.customAnswers.find(a => a && a.id === '__proto_meta');
  if(!hit) return null;
  try {
    const d = typeof hit.value === 'string' ? JSON.parse(hit.value) : (hit.data || hit);
    return d && d.title ? d : null;
  } catch { return null; }
};
const STATUS_TXT = {
  registered: ['Registered', '', 'ticket-check'],
  shortlisted: ['Shortlisted · Next Round', '', 'sparkles'],
  selected: ['Selected · Finalist', 'gold', 'award'],
  waitlisted: ['Waitlisted', 'warn', 'hourglass'],
  rejected: ['Not selected', 'bad', 'circle-x']
};

export async function dash(cx, hid, opts = {}){
  const { S, view } = cx;
  const { focusSection = '', focusCertId = '' } = opts || {};
  let editingSub = false, showFullIdea = false, justSubmittedSub = false;
  let editingProto = false, justSubmittedProto = false;
  let pendingFocusCert = focusSection === 'cert', highlightCertSection = focusSection === 'cert', pendingFocusId = focusCertId || '';
  let pendingFocusResult = focusSection === 'result', highlightResultSection = focusSection === 'result', autoFinalizingDraft = false;
  let pendingFocusSub = focusSection === 'sub';
  let pendingFocusPass = focusSection === 'pass' || (typeof location !== 'undefined' && (location.hash.includes('/pass') || new URLSearchParams(location.search).has('pass') || new URLSearchParams(location.search).has('wallet')));
  let h = null, reg = null, sub = null, meta = null, att = null, myCerts = [], selectedCertIdx = 0;
  let selectedPassKey = 'team';
  let rootUid = S.user.uid, leaderUid = S.user.uid, regDocId = `${hid}_${S.user.uid}`, isLeader = true, pendingJoinReqs = [];
  let stopTimer = null, unsubReg = null, unsubHack = null, unsubSub = null, unsubCerts = null, unsubTest = null, unsubAtt = null, unsubReqs = null, revealReloadTimer = 0, highlightClearTimer = 0;
  const viewedCertIds = new Set();

  const sortCerts = list => [...(list || [])]
    .filter(c => c && c.hackathonId === hid && c.status !== 'revoked')
    .sort((a, b) => (a.category === 'winner' ? -1 : 1) - (b.category === 'winner' ? -1 : 1) || (b.issuedAtMs || 0) - (a.issuedAtMs || 0));

  async function loadAll(){
    [h, reg] = await Promise.all([C.fetchOne(hid, { fresh: true }), C.getRegistration(hid, S.user.uid, { fresh: true })]);
    if(cx.stale()) return false;
    if(!h || !reg){
      view.innerHTML = `<div class="hk-view">${empty('ticket', 'No registration found', 'Register for this hackathon first, then your dashboard appears here.', `<a class="hk-btn primary" href="#/h/${esc(hid)}">View hackathon</a>`)}</div>`;
      return false;
    }
    rootUid = C.regRootUid(reg, S.user.uid);
    leaderUid = C.regLeaderUid(reg, S.user.uid);
    regDocId = reg.id || `${hid}_${rootUid}`;
    isLeader = C.isRegLeader(reg, S.user.uid);
    const [subRes, metaRes, attRes, allMyCerts] = await Promise.all([
      C.getSubmission(hid, rootUid, { fresh: true }).catch(() => null),
      C.getTestMeta(hid),
      C.myAttempt(hid, S.user.uid),
      HC.fetchMyHackathonCerts(S.user.uid).catch(() => [])
    ]);
    sub = subRes; meta = metaRes; att = attRes;
    myCerts = sortCerts(allMyCerts);
    if(pendingFocusId){
      const idx = myCerts.findIndex(c => c.id === pendingFocusId);
      if(idx >= 0) selectedCertIdx = idx;
      pendingFocusId = '';
    }
    if(selectedCertIdx >= myCerts.length) selectedCertIdx = 0;
    if(cx.stale()) return false;
    await maybeAutoFinalizeExpiredAttempt();
    if(cx.stale()) return false;
    return true;
  }

  async function maybeAutoFinalizeExpiredAttempt(){
    if(autoFinalizingDraft || !meta || !att || att.submittedAtMs) return;
    const tEnd = C.toMs(meta.endMs);
    const tLimit = (+meta.durationMin || 30) * 60000;
    const attStart = C.toMs(att.startedAtMs);
    const attDeadline = attStart ? (tEnd > 0 ? Math.min(attStart + tLimit, tEnd) : (attStart + tLimit)) : 0;
    const now = Date.now();
    if(!attDeadline || now <= attDeadline || now > attDeadline + 120000) return;

    const dKey = `hk-test-draft-${hid}_${S.user.uid}`;
    let savedAns = null;
    try {
      const raw = JSON.parse(localStorage.getItem(dKey) || 'null');
      if(raw && typeof raw === 'object'){
        savedAns = (raw.answers && typeof raw.answers === 'object') ? raw.answers : raw;
      }
    } catch {}
    if(!savedAns) return;

    autoFinalizingDraft = true;
    try {
      const reason = (tEnd > 0 && now >= tEnd) ? 'window_closed' : 'time_up';
      await C.submitTestSession({ hackathonId: hid, answers: savedAns, tabSwitches: 0, submitReason: reason }, S.user);
      try { localStorage.removeItem(dKey); } catch {}
      att = await C.myAttempt(hid, S.user.uid).catch(() => ({ ...att, submittedAtMs: Date.now(), submitReason: reason, pendingGrade: true }));
      pendingFocusResult = true;
      highlightResultSection = true;
      try { history.replaceState(null, '', `#/my/${hid}/result`); } catch {}
      toast('Test window ended — saved answers auto-submitted!', 'info');
    } catch {
    } finally {
      autoFinalizingDraft = false;
    }
  }

  function computeNextStep(now, rounds, subCfg, ideaDl, subOpen, isSubReviewed, protoCfg, protoSub, winCfg, winnersRevealed, myWin, logi, appStatus){
    const curIdx = reg.stage || 0;
    const curRound = rounds[curIdx];
    const nextRound = rounds[curIdx + 1];
    const roundLabel = nextRound?.name || curRound?.name || (protoCfg.open ? (protoCfg.title || 'Prototype Round') : '');
    const protoEligible = !!(protoCfg.open && (protoCfg.audience !== 'shortlisted' || ['shortlisted', 'selected'].includes(reg.status) || protoSub));
    const protoDl = +protoCfg.deadlineMs || 0;
    const offlineGateNeeded = (h.mode !== 'online' || logi?.mode === 'offline' || logi?.mode === 'hybrid' || C.hasOfflineMode(h))
      && (logi?.mode === 'offline' || logi?.mode === 'hybrid' || (C.hasOfflineMode(h) && protoCfg.audience === 'shortlisted'));
    const memMapStep = reg.checkedInMembers && typeof reg.checkedInMembers === 'object' ? reg.checkedInMembers : {};
    const checkedInStep = reg.attendanceStatus === 'checked_in' || Object.values(memMapStep).some(v => v && v.checkedInAtMs > 0);
    const lockedByAttStep = offlineGateNeeded && !checkedInStep && !protoSub;
    const protoOpenNow = (!protoDl || now <= protoDl) && !lockedByAttStep;

    if(winnersRevealed){
      if(myWin){
        return {
          tone: 'gold', icon: 'trophy', roundLabel: rounds[rounds.length - 1]?.name || 'Grand Finale',
          title: `Result Published · ${myWin?.place ? myWin.place + ' — ' : ''}Official Winner`,
          desc: myWin?.prize
            ? `Awarded ${myWin.prize}. Check the Official Winners podium and logistics details below.`
            : (reg.hostNote ? `Organiser note: ${reg.hostNote}` : 'Your team has been announced as an Official Winner! View the podium below.'),
          cta: `<button type="button" class="hk-btn sm gold" data-jump="#winnersSection"><i data-lucide="trophy"></i>View Winner Podium</button>`
        };
      }
      return {
        tone: reg.status === 'rejected' ? 'bad' : 'sky',
        icon: 'trophy',
        roundLabel: rounds[rounds.length - 1]?.name || 'Final Result',
        title: 'Official Results Published',
        desc: myCerts.length
          ? 'Hackathon winners have been published. View the podium and download your official certificate below.'
          : 'The organiser has published the official hackathon results. Check the Winner Podium below.',
        cta: myCerts.length
          ? `<button type="button" class="hk-btn sm primary" data-jump="#certSection"><i data-lucide="award"></i>View Certificate</button>`
          : `<button type="button" class="hk-btn sm" data-jump="#winnersSection"><i data-lucide="trophy"></i>View Result Podium</button>`
      };
    }

    if(reg.status === 'rejected'){
      return {
        tone: 'bad', icon: 'circle-x', roundLabel,
        title: 'Not shortlisted for the Next Round',
        desc: reg.hostNote || 'Your team was not shortlisted for the next stage of this hackathon. Thank you for participating!',
        cta: ''
      };
    }

    // Active / Upcoming Screening Test takes priority when unattempted
    if(meta){
      const testClosed = meta.endMs && now > meta.endMs;
      const testNotYet = meta.startMs && now < meta.startMs;
      if(!att?.submittedAtMs && !testClosed){
        if(testNotYet){
          return {
            tone: 'sky', icon: 'clock', roundLabel: meta.title || roundLabel,
            title: `${appStatus.label} · ${meta.title || 'Screening test'} opens ${C.fmtDT(meta.startMs)}`,
            desc: `${meta.count} questions · ${meta.durationMin} minutes · ${meta.total} marks. Review instructions below before starting.`,
            cta: `<button type="button" class="hk-btn sm" data-jump="#testCard"><i data-lucide="clipboard-check"></i>View test details</button>`
          };
        }
        return {
          tone: 'warn', icon: 'clipboard-check', roundLabel: meta.title || roundLabel,
          title: `Action required: Take ${meta.title || 'Screening test'}${meta.endMs ? ' before ' + C.fmtDT(meta.endMs) : ''}`,
          desc: `Live now · ${meta.count} questions · ${meta.durationMin} minutes · ${meta.total} marks.`,
          cta: `<button type="button" class="hk-btn sm primary" data-start><i data-lucide="play"></i>${att ? 'Resume test' : 'Start test'}</button>`
        };
      }
    }

    // Round 2 Finalist
    if(reg.status === 'selected'){
      if(protoEligible && !protoSub && protoOpenNow){
        return {
          tone: 'gold', icon: 'rocket', roundLabel: protoCfg.title || roundLabel || 'Final Round',
          title: `Finalist · Submit ${protoCfg.title || 'Final Prototype'}${protoDl ? ' by ' + C.fmtDT(protoDl) : ''}`,
          desc: protoCfg.instructions || 'Your team is a Finalist! Submit your working prototype and demo links below.',
          cta: `<button type="button" class="hk-btn sm gold" data-jump="#protoCard"><i data-lucide="rocket"></i>Submit prototype</button>`
        };
      }
      if(winCfg.revealAtMs && now < winCfg.revealAtMs){
        return {
          tone: 'gold', icon: 'award', roundLabel: roundLabel || 'Grand Finale',
          title: `Finalist confirmed · Results publish ${C.fmtDT(winCfg.revealAtMs)}`,
          desc: reg.hostNote || 'Your team qualified for the Final Round. Watch the live reveal countdown and logistics below.',
          cta: logi && logi.mode ? `<button type="button" class="hk-btn sm gold" data-jump="#logisticsCard"><i data-lucide="map-pin"></i>Reporting Details</button>` : ''
        };
      }
      return {
        tone: 'gold', icon: 'award', roundLabel: curRound?.name || 'Grand Finale',
        title: `Selected as Finalist${curRound ? ' · ' + curRound.name : ''}`,
        desc: reg.hostNote || 'Your team qualified for the final stage. Watch logistics and official result updates here in real-time.',
        cta: logi && logi.mode ? `<button type="button" class="hk-btn sm gold" data-jump="#logisticsCard"><i data-lucide="map-pin"></i>Reporting Details</button>` : ''
      };
    }

    // Shortlisted for Next Round
    if(reg.status === 'shortlisted'){
      if(protoEligible && !protoSub && lockedByAttStep){
        return {
          tone: 'warn', icon: 'qr-code', roundLabel: protoCfg.title || roundLabel,
          title: 'Shortlisted · Venue QR Attendance Required for Next Round',
          desc: 'Show your Venue QR Pass at the check-in desk. As soon as a volunteer scans it, Next Round submission unlocks automatically.',
          cta: `<button type="button" class="hk-btn sm primary" data-jump="#qrPassCard"><i data-lucide="qr-code"></i>Open Venue QR Pass</button>`
        };
      }
      if(protoEligible && !protoSub && protoOpenNow){
        return {
          tone: 'p', icon: 'rocket', roundLabel: protoCfg.title || roundLabel,
          title: `Shortlisted for Next Round · Submit ${protoCfg.title || 'Prototype'}${protoDl ? ' by ' + C.fmtDT(protoDl) : ''}`,
          desc: protoCfg.instructions || 'Upload your working prototype build details, GitHub repository, and demo links below.',
          cta: `<button type="button" class="hk-btn sm primary" data-jump="#protoCard"><i data-lucide="rocket"></i>Submit prototype</button>`
        };
      }
      if(protoSub){
        return {
          tone: winCfg.revealAtMs && now < winCfg.revealAtMs ? 'gold' : 'p',
          icon: 'circle-check',
          roundLabel: protoCfg.title || roundLabel,
          title: winCfg.revealAtMs && now < winCfg.revealAtMs
            ? `Shortlisted · Prototype saved · Results reveal ${C.fmtDT(winCfg.revealAtMs)}`
            : 'Shortlisted · Next Round prototype submitted',
          desc: `Your prototype "${protoSub.title}" is submitted for final judging. Result updates will appear here in real-time.`,
          cta: `<button type="button" class="hk-btn sm" data-jump="#protoCard"><i data-lucide="eye"></i>View prototype</button>`
        };
      }
      return {
        tone: 'p', icon: 'sparkles', roundLabel,
        title: `Shortlisted for Next Round${nextRound ? ' · ' + nextRound.name : ''}`,
        desc: reg.hostNote || (logi && logi.mode
          ? 'Check your reporting & next-round instructions below.'
          : 'You are shortlisted! Next-round instructions, prototype form, or result updates will appear here in real-time.'),
        cta: logi && logi.mode
          ? `<button type="button" class="hk-btn sm primary" data-jump="#logisticsCard"><i data-lucide="map-pin"></i>View details</button>`
          : ''
      };
    }

    // Waitlisted
    if(reg.status === 'waitlisted'){
      return {
        tone: 'warn', icon: 'hourglass', roundLabel,
        title: 'Waitlisted for Next Round',
        desc: reg.hostNote || 'Your team is currently waitlisted. Any promotion to Shortlisted or Finalist updates here automatically in real-time.',
        cta: ''
      };
    }

    // Default ('registered' -> Application Pending)
    if(protoEligible && !protoSub && protoOpenNow){
      return {
        tone: 'p', icon: 'rocket', roundLabel: protoCfg.title || roundLabel,
        title: `Next Round open: Submit ${protoCfg.title || 'Prototype'}${protoDl ? ' by ' + C.fmtDT(protoDl) : ''}`,
        desc: protoCfg.instructions || 'Upload your working prototype build details, GitHub repository, and demo links below.',
        cta: `<button type="button" class="hk-btn sm primary" data-jump="#protoCard"><i data-lucide="rocket"></i>Submit prototype</button>`
      };
    }
    if(subCfg.open !== false){
      if(!sub && subOpen){
        return {
          tone: 'warn', icon: 'upload-cloud', roundLabel,
          title: `Submit your project details${ideaDl ? ' by ' + C.fmtDT(ideaDl) : ''}`,
          desc: 'Status is Pending. Fill in your project title, approach, and links below before the organiser starts shortlisting.',
          cta: `<button type="button" class="hk-btn sm primary" data-jump="#subCard"><i data-lucide="lightbulb"></i>Go to submission</button>`
        };
      }
      if(sub && isSubReviewed){
        return {
          tone: 'sky', icon: 'clock', roundLabel,
          title: `Submission reviewed${sub.score != null ? ` (${sub.score}/100)` : ''} · Pending Next Round shortlist`,
          desc: sub.feedback
            ? `Judge feedback: ${sub.feedback}`
            : 'Your submission is reviewed. Waiting for the organiser to publish Next Round shortlists.',
          cta: `<button type="button" class="hk-btn sm" data-jump="#subCard"><i data-lucide="eye"></i>View project card</button>`
        };
      }
      if(sub){
        return {
          tone: 'sky', icon: 'clock', roundLabel,
          title: subOpen
            ? 'Application Pending · Submitted & editable before review'
            : 'Application Pending · Submission under evaluation',
          desc: subOpen
            ? `Your project "${sub.title}" is saved. Shortlist updates for the Next Round will appear here automatically in real-time.`
            : 'Submissions are locked for evaluation. Your Next Round shortlist status will update here in real-time.',
          cta: `<button type="button" class="hk-btn sm" data-jump="#subCard"><i data-lucide="eye"></i>View project card</button>`
        };
      }
      if(!sub && !subOpen){
        return {
          tone: 'bad', icon: 'timer-off', roundLabel,
          title: 'Project submission window has closed',
          desc: ideaDl ? `The deadline (${C.fmtDT(ideaDl)}) has passed and no submission was recorded.` : 'The organiser has closed submissions for this hackathon.',
          cta: ''
        };
      }
    }

    if(att?.submittedAtMs){
      return {
        tone: 'sky', icon: 'clock', roundLabel,
        title: 'Screening test submitted · Pending Next Round shortlist',
        desc: 'Your test response is recorded. Next Round qualification and result updates will appear here in real-time.',
        cta: `<button type="button" class="hk-btn sm" data-jump="#testCard"><i data-lucide="clipboard-check"></i>View test status</button>`
      };
    }

    if(curRound){
      return {
        tone: 'sky', icon: 'clock', roundLabel: curRound.name,
        title: `Pending · Current stage: ${curRound.name}`,
        desc: curRound.startMs ? `Scheduled ${C.fmtDT(curRound.startMs)}${curRound.endMs ? ' → ' + C.fmtDT(curRound.endMs) : ''}. Live status updates automatically.` : (curRound.desc || 'Watch here for real-time Next Round updates.'),
        cta: ''
      };
    }

    return {
      tone: 'sky', icon: 'clock', roundLabel,
      title: h.startMs > now ? `Pending · Hackathon starts ${C.fmtDT(h.startMs)}` : 'Pending · Hackathon is underway',
      desc: 'Live shortlist and Next Round updates will appear here automatically.',
      cta: ''
    };
  }

  function render(){
    if(cx.stale()) return;
    stopTimer?.();
    clearTimeout(revealReloadTimer);
    const now = Date.now(), rounds = C.roundsOf(h), st = STATUS_TXT[reg.status] || STATUS_TXT.registered;
    const subCfg = C.normalizeSubmissionConfig(h.submission);
    const ideaDl = +(subCfg.ideaDeadlineMs || subCfg.deadlineMs || 0);
    const protoCfg = subCfg.prototype && typeof subCfg.prototype === 'object' ? subCfg.prototype : {};
    const logi = subCfg.logistics && typeof subCfg.logistics === 'object' ? subCfg.logistics : null;
    const winCfg = subCfg.winnerReveal && typeof subCfg.winnerReveal === 'object' ? subCfg.winnerReveal : {};
    const winnersList = Array.isArray(winCfg.winners) ? winCfg.winners : [];
    const winnersRevealed = !!(winCfg.announced && (!winCfg.revealAtMs || now >= winCfg.revealAtMs));
    const myWin = winnersRevealed ? winnersList.find(w => w.uid === rootUid || w.uid === S.user.uid) : null;

    const protoSub = extractProto(sub);
    const isSubReviewed = !!(sub && sub.reviewStatus === 'reviewed');
    const isSubReviewing = !!(sub && sub.reviewStatus === 'reviewing');
    const subOpen = isLeader && subCfg.open !== false && (!ideaDl || now <= ideaDl) && reg.status !== 'rejected';
    const canEditSub = subOpen && !isSubReviewed;
    const members = reg.members || [];

    const tLimitDash = meta ? (+meta.durationMin || 30) * 60000 : 0;
    const attStartDash = C.toMs(att?.startedAtMs);
    const activeAttDeadline = (!att?.submittedAtMs && attStartDash && tLimitDash)
      ? (C.toMs(meta?.endMs) > 0 ? Math.min(attStartDash + tLimitDash, C.toMs(meta?.endMs)) : (attStartDash + tLimitDash))
      : 0;

    const logiRepMs = C.toMs(logi?.reportingTime);
    const logiExpired = !!(logiRepMs > 0 && now >= logiRepMs);

    // Schedule auto re-render when test opens/closes, attempt expires, logistics hides, prototype opens/closes/reveals, or winnerReveal.revealAtMs hits
    const nextBoundary = [meta?.startMs, meta?.endMs, activeAttDeadline, meta?.resultRevealMs, logiRepMs, protoCfg?.startMs, protoCfg?.deadlineMs, protoCfg?.resultRevealMs, winCfg?.revealAtMs].map(C.toMs).filter(ms => ms > now).sort((a, b) => a - b)[0];
    if(nextBoundary){
      const waitMs = Math.min((nextBoundary - now) + 600, 3600000);
      revealReloadTimer = setTimeout(() => {
        if(cx.stale()) return;
        if(Date.now() >= nextBoundary) loadAll().then(ok => { if(ok) render(); });
        else render();
      }, waitMs);
    }

    const tracker = rounds.length
      ? `<ol class="hk-rounds">${rounds.map((r, i) => `<li class="${i < (reg.stage || 0) ? 'done' : i === (reg.stage || 0) ? 'cur' : ''}"><span class="n">${i < (reg.stage || 0) ? '<i data-lucide="check"></i>' : i + 1}</span><b>${esc(r.name)}</b>${r.desc ? `<small>${esc(r.desc)}</small>` : ''}${r.startMs ? `<small>${C.fmtDate(r.startMs)}${r.endMs ? ' → ' + C.fmtDate(r.endMs) : ''}</small>` : ''}</li>`).join('')}</ol>`
      : '<p class="hk-sm hk-muted">The organiser has not defined separate rounds for this hackathon.</p>';

    const effectiveMyWin = myWin || (winnersRevealed && !winnersList.length && reg.status === 'selected' ? { place: 'Official Winner', uid: S.user.uid } : null);
    const appStatus = computeApplicationStatus({
      reg,
      sub,
      hasSubmission: subCfg.open !== false,
      att,
      protoOpen: !!protoCfg.open,
      protoSub,
      isWinner: !!effectiveMyWin,
      winPlace: effectiveMyWin?.place || '',
      winnersRevealed,
      winRevealAtMs: winCfg.revealAtMs || 0,
      meta,
      now
    });
    const nextStep = computeNextStep(now, rounds, subCfg, ideaDl, subOpen, isSubReviewed, protoCfg, protoSub, winCfg, winnersRevealed, effectiveMyWin, logiExpired ? null : logi, appStatus);

    /* ---------- 1. Winning Celebration & Official Winners Podium ---------- */
    let winnersSection = '';
    if(winnersRevealed && (winnersList.length || effectiveMyWin)){
      const isWinner = !!effectiveMyWin;
      const confetti = isWinner ? `<div class="hk-confetti" aria-hidden="true">${Array.from({ length: 18 }, (_, i) => `<i style="--i:${i}"></i>`).join('')}</div>` : '';
      const heroBanner = isWinner ? `<div class="hk-win-hero">
        ${confetti}
        <div class="wh-ic"><i data-lucide="trophy"></i></div>
        <div class="wh-body">
          <span class="hk-chip gold"><i data-lucide="sparkles"></i>${esc(effectiveMyWin?.place || 'Official Winner')}</span>
          <h3>Congratulations, ${esc(reg.teamMode === 'solo' ? reg.name : (reg.teamName || reg.name))}!</h3>
          <p>${effectiveMyWin?.prize ? `Awarded: <b>${esc(effectiveMyWin.prize)}</b>. ` : ''}You have been officially selected as a winner of <b>${esc(h.title)}</b>.</p>
        </div>
      </div>` : '';

      const podiumGrid = winnersList.length ? `<div class="hk-podium-grid">${winnersList.map((w, idx) => `<div class="hk-podium-card ${(w.uid === rootUid || w.uid === S.user.uid) ? 'me' : ''}">
        <div class="pc-top"><span class="hk-rank top${Math.min(idx + 1, 3)}">${esc(w.place || `#${idx + 1}`)}</span>${w.scoreLabel ? `<span class="hk-chip">${esc(w.scoreLabel)}</span>` : ''}</div>
        <b>${esc(w.teamName || w.leaderName || 'Team')}</b>
        <div class="hk-xs hk-muted">${esc(w.leaderName || '')}${w.college ? ' · ' + esc(w.college) : ''}</div>
        ${w.projectTitle ? `<div class="hk-xs" style="margin-top:4px">Project: <b>${esc(w.projectTitle)}</b></div>` : ''}
        ${w.prize ? `<div class="hk-xs" style="color:var(--hk-gold);font-weight:700;margin-top:4px"><i data-lucide="award" style="width:13px;height:13px"></i> ${esc(w.prize)}</div>` : ''}
      </div>`).join('')}</div>` : '';

      winnersSection = `<section class="hk-card-s hk-dcard hk-winners-public" id="winnersSection" style="margin-bottom:16px">
        <div class="dh"><i data-lucide="trophy" style="color:var(--hk-gold)"></i><h3>Official Winners · ${esc(h.title)}</h3><span class="hk-chip gold">Announced</span></div>
        ${heroBanner}
        ${podiumGrid}
      </section>`;
    } else if(winCfg.revealAtMs && now < winCfg.revealAtMs){
      winnersSection = `<div class="hk-countdown gold" style="margin-bottom:14px">
        <i data-lucide="trophy"></i>
        <span>Official Winners Reveal (${C.fmtDT(winCfg.revealAtMs)})</span>
        <span class="tval" data-cd="${winCfg.revealAtMs}">${C.countdownText(winCfg.revealAtMs, now)}</span>
      </div>`;
    }

    /* ---------- 1B. Official Hackathon Certificates (Winner & Participant) ---------- */
    const activeCert = myCerts.length ? (myCerts[selectedCertIdx] || myCerts[0]) : null;
    let certSection = '';
    if(activeCert){
      const isWinCert = activeCert.category === 'winner';
      const certVerify = HC.certVerifyUrl(activeCert.id);
      const certCd = HC.certCode(activeCert.id);
      const switcher = myCerts.length > 1
        ? `<div class="hk-chseg" role="group" aria-label="Choose certificate">${myCerts.map((c, idx) => `<button type="button" class="${idx === selectedCertIdx ? 'on' : ''}" data-pickcert="${idx}"><i data-lucide="${c.category === 'winner' ? 'trophy' : 'award'}"></i>${esc(c.category === 'winner' ? (c.rankTitle || 'Winner') : 'Participation')}</button>`).join('')}</div>`
        : '';
      certSection = `<section class="hk-card-s hk-dcard ${highlightCertSection ? 'hkc-focus-highlight' : ''}" id="certSection" style="margin-bottom:16px">
        ${highlightCertSection ? `<div class="hkc-focus-strip"><i data-lucide="award"></i><span>Highlighted below your progress steps &mdash; download PNG/PDF, share, or add to LinkedIn right here.</span></div>` : ''}
        <div class="hk-sub-head">
          <div class="dh" style="margin-bottom:0;flex:1">
            <i data-lucide="${isWinCert ? 'trophy' : 'award'}" style="color:${isWinCert ? 'var(--hk-gold)' : 'var(--hk-p)'}"></i>
            <div>
              <h3>Official Hackathon Certificate${myCerts.length > 1 ? 's' : ''}</h3>
              <div class="hk-xs hk-muted">Campus Connect One &middot; Digitally signed by <b>${esc(activeCert.signatoryName)}</b> &middot; Event Date: <b>${esc(activeCert.eventDateLabel)}</b></div>
            </div>
          </div>
          ${switcher}
          <span class="hk-chip ${isWinCert ? 'gold' : ''}"><i data-lucide="shield-check"></i>${esc(certCd)}</span>
        </div>

        <div id="dashCertPreview" style="margin-top:12px"></div>

        <div class="hkc-verify-bar" style="margin-top:12px">
          <div class="vb-copy">
            <small>PUBLIC VERIFY URL &middot; ${esc(certCd)}</small>
            <span>${esc(certVerify)}</span>
          </div>
          <button type="button" class="hk-btn sm" id="dashCertCopy"><i data-lucide="copy"></i>Copy Link</button>
          <a class="hk-btn sm" href="${esc(certVerify)}" target="_blank" rel="noopener noreferrer"><i data-lucide="external-link"></i>Verify Page</a>
        </div>

        <div class="hkc-act-bar" id="dashCertActs" style="margin-top:10px">
          <button type="button" class="hk-btn primary" id="dashCertPng"><i data-lucide="image"></i><span>Download PNG</span>${activeCert.certDownloadAtMs ? '<span class="hkc-btn-badge"><i data-lucide="check"></i></span>' : ''}</button>
          <button type="button" class="hk-btn" id="dashCertPdf"><i data-lucide="file-down"></i><span>Download PDF</span></button>
          <button type="button" class="hk-btn ${activeCert.certShareAtMs ? 'hkc-btn-done' : ''}" id="dashCertShare"><i data-lucide="share-2"></i><span>${activeCert.certShareAtMs ? 'Shared ✓' : 'Share Certificate'}</span></button>
          <button type="button" class="hk-btn hkc-li-btn" id="dashCertLi"><i data-lucide="linkedin"></i><span>${activeCert.certLinkedInAtMs ? 'Add to LinkedIn ✓' : 'Add to LinkedIn'}</span></button>
        </div>

        <div class="hkc-track-strip" id="dashCertTrack" style="margin-top:10px">${HC.certStatusChipsHtml(activeCert)}</div>
      </section>`;
    }

    /* ---------- 2. Selected / Shortlisted Event Logistics Card (Online / Offline / Hybrid — auto-hides once round starts) ---------- */
    let logisticsCard = '';
    const canSeeLogi = !!(logi && logi.mode && !logiExpired && (['selected', 'shortlisted'].includes(reg.status) || logi.visibleTo === 'all'));
    if(canSeeLogi){
      const modeLabel = logi.mode === 'online' ? 'Online / Virtual Event' : logi.mode === 'hybrid' ? 'Hybrid (Online + Campus)' : 'Offline In-Person Venue';
      const modeIc = logi.mode === 'online' ? 'video' : 'map-pin';
      const meetUrl = C.safeUrl(logi.meetLink);
      const mapUrl = C.safeUrl(logi.mapUrl);
      logisticsCard = `<section class="hk-card-s hk-dcard hk-logi-card" id="logisticsCard">
        <div class="hk-sub-head">
          <div class="dh" style="margin-bottom:0;flex:1">
            <i data-lucide="${modeIc}"></i>
            <div>
              <h3>Final Round &amp; Reporting Details</h3>
              <div class="hk-xs hk-muted">${esc(modeLabel)}</div>
            </div>
          </div>
          <span class="hk-chip ${logi.mode === 'online' ? 'sky' : 'gold'}">${esc(logi.mode.toUpperCase())}</span>
        </div>
        <div class="hk-kv-grid" style="margin-top:12px">
          ${logi.reportingTime ? `<div class="hk-kv-item"><small>Reporting Date &amp; Time</small><b>${esc(C.fmtDT(logi.reportingTime) !== '—' ? C.fmtDT(logi.reportingTime) : logi.reportingTime)}</b></div>` : ''}
          ${logi.venueName ? `<div class="hk-kv-item"><small>Venue / Hall</small><b>${esc(logi.venueName)}</b></div>` : ''}
          ${logi.address ? `<div class="hk-kv-item"><small>Full Address</small><b>${esc(logi.address)}</b></div>` : ''}
          ${logi.deskContact ? `<div class="hk-kv-item"><small>Coordinator / Desk</small><b>${esc(logi.deskContact)}</b></div>` : ''}
        </div>
        ${logi.instructions ? `<div class="hk-msg ok" style="margin-top:10px"><i data-lucide="info"></i><span>${esc(logi.instructions)}</span></div>` : ''}
        ${(meetUrl || mapUrl) ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
          ${meetUrl ? `<a class="hk-btn sm primary" href="${esc(meetUrl)}" target="_blank" rel="noopener noreferrer"><i data-lucide="video"></i>Join Online Meet</a>` : ''}
          ${mapUrl ? `<a class="hk-btn sm" href="${esc(mapUrl)}" target="_blank" rel="noopener noreferrer"><i data-lucide="navigation"></i>Open Venue Map</a>` : ''}
        </div>` : ''}
      </section>`;
    }

    /* ---------- 3. Clean Screening Test Card ---------- */
    let testCard = '';
    if(meta){
      const tStart = C.toMs(meta.startMs);
      const tEnd = C.toMs(meta.endMs);
      const closed = tEnd > 0 && now > tEnd;
      const notYet = tStart > 0 && now < tStart;
      const revMs = C.toMs(meta.resultRevealMs);
      const revMode = meta.revealMode || 'ranks_and_marks';
      const myRank = meta.revealedRanks?.[rootUid];
      const scoreHidden = revMs > 0 && now < revMs;

      let body;
      if(att?.submittedAtMs){
        const total = att.total ?? meta.total ?? 0;
        const hasScore = att.score != null && !att.pendingGrade;
        const pct = hasScore && total ? Math.round((att.score / total) * 100) : 0;
        const ansCount = att.answers ? Object.values(att.answers).filter(v => v !== undefined && v !== null && v !== '' && (!Array.isArray(v) || v.length > 0)).length : (att.correctCount != null ? (att.correctCount + (att.wrongCount || 0)) : null);
        const reasonChip = att.submitReason === 'window_closed'
          ? '<span class="hk-chip gold"><i data-lucide="timer-off"></i>Auto-submitted · Window Closed</span>'
          : att.submitReason === 'time_up'
            ? '<span class="hk-chip gold"><i data-lucide="timer"></i>Auto-submitted · Time Up</span>'
            : att.submitReason === 'tab_switch'
              ? '<span class="hk-chip bad"><i data-lucide="log-out"></i>Auto-submitted · Left Tab</span>'
              : '<span class="hk-chip"><i data-lucide="circle-check"></i>Test Submitted</span>';

        body = `<div class="hk-test-done">
          <div class="td-head">
            ${reasonChip}
            <span class="hk-xs hk-muted">${C.fmtDT(att.submittedAtMs)} (${C.ago(att.submittedAtMs)})</span>
          </div>
          ${ansCount != null ? `<div class="hk-kv-grid">
            <div class="hk-kv-item"><small>Progress Saved</small><b>${ansCount} / ${meta.count} Answered</b></div>
            <div class="hk-kv-item"><small>Result Reveal Time</small><b>${revMs > 0 ? C.fmtDT(revMs) : 'Immediate'}</b></div>
          </div>` : `<div class="hk-kv-grid"><div class="hk-kv-item"><small>Result Reveal Time</small><b>${revMs > 0 ? C.fmtDT(revMs) : 'Immediate'}</b></div></div>`}
          ${scoreHidden
            ? `<div class="hk-countdown gold"><i data-lucide="clock"></i><span>Results &amp; points reveal on ${C.fmtDT(revMs)}</span><span class="tval" data-cd="${revMs}">${C.countdownText(revMs, now)}</span></div>`
            : revMode === 'ranks_only'
              ? `<div class="hk-test-scorebox">
                  <div class="ts-main">
                    <small class="hk-eyebrow">Official Screening Rank</small>
                    <b>${myRank?.rank ? `Rank #${myRank.rank} <small>of ${myRank.totalTeams || 'all'} teams</small>` : 'Completed'}</b>
                  </div>
                  <div class="ts-pills"><span class="hk-chip sky"><i data-lucide="eye-off"></i>Ranks Only Mode · Scores hidden by organiser</span></div>
                </div>`
            : !hasScore
              ? `<div class="hk-msg warn"><i data-lucide="hourglass"></i><span>Submission recorded. Score is awaiting verification from the organiser.</span></div>`
              : `<div class="hk-test-scorebox">
                  <div class="ts-main">
                    <small class="hk-eyebrow">Your Test Result${myRank?.rank ? ` · Rank #${myRank.rank}/${myRank.totalTeams}` : ''}</small>
                    <b>${att.score} <small>/ ${total} pts (${pct}%)</small></b>
                  </div>
                  ${(att.correctCount != null) ? `<div class="ts-pills">
                    <span class="hk-chip"><i data-lucide="check"></i>${att.correctCount} Right</span>
                    <span class="hk-chip bad"><i data-lucide="x"></i>${att.wrongCount || 0} Wrong</span>
                    ${att.skippedCount ? `<span class="hk-chip neutral">${att.skippedCount} Skipped</span>` : ''}
                  </div>` : ''}
                </div>`}
        </div>`;
      } else if(reg.status === 'rejected'){
        body = '<p class="hk-sm hk-muted">Tests are not available for this registration.</p>';
      } else if(closed && !att){
        body = `<div class="hk-msg err"><i data-lucide="timer-off"></i><span>The test window closed on ${C.fmtDT(meta.endMs)}.</span></div>`;
      } else if(notYet){
        body = `<div class="hk-stack" style="gap:10px">
          <div class="hk-kv-grid">
            <div class="hk-kv-item"><small>Questions &amp; Marks</small><b>${meta.count} Questions · ${meta.total} Marks</b></div>
            <div class="hk-kv-item"><small>Duration · Reveal</small><b>${meta.durationMin} min · ${revMs > 0 ? C.fmtDT(revMs) : 'Instant'}</b></div>
          </div>
          ${meta.endMs ? `<div class="hk-kv-grid"><div class="hk-kv-item"><small>Test Window</small><b>${C.fmtDT(meta.startMs)} &rarr; ${C.fmtDT(meta.endMs)}</b></div></div>` : ''}
          <div class="hk-countdown"><i data-lucide="clock"></i><span>Test starts at ${C.fmtDT(meta.startMs)}</span><span class="tval" data-cd="${meta.startMs}">${C.countdownText(meta.startMs, now)}</span></div>
        </div>`;
      } else {
        const tLimit = (+meta.durationMin || 30) * 60000;
        const attStart = C.toMs(att?.startedAtMs);
        const attDeadline = att && attStart ? (tEnd > 0 ? Math.min(attStart + tLimit, tEnd) : (attStart + tLimit)) : 0;
        const attExpiredGrace = att && attDeadline && now > attDeadline && now <= attDeadline + 120000;
        const attExpiredLost = att && attDeadline && now > attDeadline + 120000;
        if(attExpiredLost){
          body = `<div class="hk-stack" style="gap:10px">
            <div class="hk-msg err"><i data-lucide="timer-off"></i><span>Your test timer ended on ${C.fmtDT(attDeadline)} before final submission completed.</span></div>
            ${revMs > 0 ? `<div class="hk-kv-grid"><div class="hk-kv-item"><small>Scheduled Result Reveal</small><b>${C.fmtDT(revMs)}</b></div></div>` : ''}
          </div>`;
        } else if(attExpiredGrace){
          body = `<div class="hk-stack" style="gap:12px">
            <div class="hk-msg warn"><i data-lucide="timer"></i><span>Your test window ended on ${C.fmtDT(attDeadline)}. Tap below right away to submit your saved progress.</span></div>
            <button type="button" class="hk-btn gold lg block" data-finalize-att><i data-lucide="send"></i>Finalize Saved Progress Now</button>
          </div>`;
        } else {
          body = `<div class="hk-stack" style="gap:12px">
            <div class="hk-kv-grid">
              <div class="hk-kv-item"><small>Format</small><b>${meta.count} Questions · ${meta.total} Marks</b></div>
              <div class="hk-kv-item"><small>Time Limit · Reveal</small><b>${meta.durationMin} min · ${revMs > 0 ? C.fmtDT(revMs) : 'Instant'}</b></div>
            </div>
            ${meta.endMs ? `<div class="hk-countdown"><i data-lucide="timer"></i><span>Window closes ${C.fmtDT(meta.endMs)}</span><span class="tval" data-cd="${meta.endMs}">${C.countdownText(meta.endMs, now)}</span></div>` : ''}
            <ul class="hk-test-rules">
              <li><i data-lucide="zap"></i><span>Single attempt per team; answers auto-save continuously as you mark them.</span></li>
              <li><i data-lucide="shield-alert"></i><span>Leaving the test tab or closing the window immediately saves your progress and auto-submits your test.</span></li>
              <li><i data-lucide="clock"></i><span>Automatically saves &amp; finalizes when the timer hits 00:00 or when the window closes, then displays your result reveal time.</span></li>
            </ul>
            <button type="button" class="hk-btn primary lg block" data-start><i data-lucide="play"></i>${att ? 'Resume Test Now' : 'Start Test'}</button>
          </div>`;
        }
      }

      testCard = `<section class="hk-card-s hk-dcard hk-test-card-clean ${highlightResultSection ? 'hkc-focus-highlight' : ''}" id="testCard">
        ${highlightResultSection && att?.submittedAtMs ? `<div class="hkc-focus-strip"><i data-lucide="clock"></i><span>Result Reveal Window &mdash; your test submission and reveal status are shown below.</span></div>` : ''}
        <div class="dh"><i data-lucide="clipboard-check"></i><h3>${esc(meta.title || 'Screening test')}</h3>${!att?.submittedAtMs && !closed && !notYet ? '<span class="hk-chip">Live</span>' : ''}</div>
        ${body}
      </section>`;
    }

    /* ---------- 4. Compact Profile-Style Project Submission Card + Review Lock ---------- */
    const f = k => esc(sub?.[k] || '');
    const hasExplicitFlags = ['askPpt', 'askRepo', 'askVideo', 'askIntroVideo', 'askDemo', 'askExtra', 'reqPpt', 'reqRepo', 'reqVideo', 'reqIntroVideo', 'reqDemo', 'reqExtra'].some(k => k in subCfg);
    const stdFields = [
      { key: 'pptUrl', ask: hasExplicitFlags ? !!(subCfg.askPpt || subCfg.reqPpt) : true, req: !!subCfg.reqPpt, label: 'Presentation (PPT / PDF link)', short: 'Presentation / PPT', icon: 'presentation', ph: 'https://drive.google.com/…', help: 'drive' },
      { key: 'repoUrl', ask: hasExplicitFlags ? !!(subCfg.askRepo || subCfg.reqRepo) : true, req: !!subCfg.reqRepo, label: 'Repository link', short: 'GitHub / Code', icon: 'git-branch', ph: 'https://github.com/…', help: '' },
      { key: 'videoUrl', ask: hasExplicitFlags ? !!(subCfg.askVideo || subCfg.reqVideo) : true, req: !!subCfg.reqVideo, label: 'Prototype / Demo video link', short: 'Demo Video', icon: 'video', ph: 'https://drive.google.com/… or YouTube', help: 'video' },
      { key: 'introVideoUrl', ask: !!(subCfg.askIntroVideo || subCfg.reqIntroVideo), req: !!subCfg.reqIntroVideo, label: 'Intro / Pitch video link', short: 'Pitch Video', icon: 'clapperboard', ph: 'https://drive.google.com/… or YouTube', help: 'video' },
      { key: 'demoUrl', ask: hasExplicitFlags ? !!(subCfg.askDemo || subCfg.reqDemo) : true, req: !!subCfg.reqDemo, label: 'Live demo link', short: 'Live Demo', icon: 'globe', ph: 'https://…', help: 'web' },
      { key: 'extraUrl', ask: hasExplicitFlags ? !!(subCfg.askExtra || subCfg.reqExtra) : true, req: !!subCfg.reqExtra, label: 'Other link (design, docs, dataset)', short: 'Other Link', icon: 'link-2', ph: 'https://…', help: 'drive' }
    ].filter(x => x.ask);

    const customSubFields = (subCfg.customFields || []).filter(cf => (cf.label || '').trim());
    const getCustomSubVal = (cf, i) => {
      const arr = Array.isArray(sub?.customAnswers) ? sub.customAnswers.filter(x => x && x.id !== '__proto_meta') : [];
      const hit = arr.find(a => (cf.id && a.id === cf.id) || a.label === cf.label) || arr[i];
      return hit?.value || '';
    };

    const urlFieldHtml = (name, label, ph, val, req, helpKind, attrExtra = '') => `
      <div class="hk-field"><label>${esc(label)} <small>${req ? 'required' : 'optional'}</small></label>
        <div class="hk-url-wrap">
          <input class="hk-input" ${name ? `name="${esc(name)}"` : ''} ${attrExtra} type="url" placeholder="${esc(ph)}" value="${esc(val)}" ${req ? 'required' : ''} ${canEditSub || (!sub && subOpen) ? '' : 'disabled'}>
          ${helpKind ? `<button type="button" class="hk-help-ic" data-drive-help="${esc(helpKind)}" data-help-label="${esc(label)}" title="How to upload &amp; share link" aria-label="How to upload and share ${esc(label)}"><i data-lucide="info"></i></button>` : ''}
        </div>
      </div>`;

    const stdInputsHtml = stdFields.map(x => urlFieldHtml(x.key, x.label, x.ph, sub?.[x.key] || '', x.req, x.help)).join('');
    const customInputsHtml = customSubFields.map((cf, i) => cf.type === 'url'
      ? urlFieldHtml('', cf.label, 'https://drive.google.com/…', getCustomSubVal(cf, i), !!cf.required, 'drive', `data-sub-cf="${i}"`)
      : `<div class="hk-field"><label>${esc(cf.label)} <small>${cf.required ? 'required' : 'optional'}</small></label><input class="hk-input" data-sub-cf="${i}" type="text" placeholder="Enter your answer…" value="${esc(getCustomSubVal(cf, i))}" ${cf.required ? 'required' : ''} ${canEditSub || (!sub && subOpen) ? '' : 'disabled'}></div>`
    ).join('');

    const showSavedSub = !!(sub && (!editingSub || !canEditSub));
    let subCard = '';
    if(subCfg.open !== false){
      if(showSavedSub){
        const savedLinks = [
          { key: 'pptUrl', label: 'Presentation / PPT', icon: 'presentation' },
          { key: 'repoUrl', label: 'GitHub Repo', icon: 'git-branch' },
          { key: 'demoUrl', label: 'Live Demo', icon: 'globe' },
          { key: 'videoUrl', label: 'Demo Video', icon: 'video' },
          { key: 'introVideoUrl', label: 'Pitch Video', icon: 'clapperboard' },
          { key: 'extraUrl', label: 'Additional Link', icon: 'link-2' }
        ].map(x => ({ ...x, href: C.safeUrl(sub[x.key]) })).filter(x => x.href);
        const savedCustom = (Array.isArray(sub.customAnswers) ? sub.customAnswers : []).filter(a => a && a.value && a.id !== '__proto_meta');
        const ideaLong = (sub.idea || '').length > 165;
        const revAt = C.toMs(subCfg.reviewRevealMs);
        const revModeSub = subCfg.reviewRevealMode || 'ranks_and_marks';
        const reviewHidden = revAt > 0 && now < revAt;
        const revRank = subCfg.reviewRanks?.[rootUid];
        const showSubMarks = !reviewHidden && revModeSub !== 'ranks_only';
        const statusChip = isSubReviewed
          ? `<span class="hk-chip gold"><i data-lucide="badge-check"></i>Marked as Reviewed${!reviewHidden && revRank?.rank ? ` · Rank #${revRank.rank}` : ''}${showSubMarks && sub.score != null ? ` · ${esc(sub.score)}/100` : ''}</span>`
          : isSubReviewing
            ? `<span class="hk-chip sky"><i data-lucide="hourglass"></i>Reviewing (Editable)</span>`
            : `<span class="hk-chip"><i data-lucide="circle-check"></i>Submitted</span>`;
        const lockChip = !canEditSub ? `<span class="hk-chip neutral"><i data-lucide="lock"></i>Edit Disabled</span>` : '';

        subCard = `<section class="hk-card-s hk-dcard hk-sub-saved ${justSubmittedSub ? 'hk-submit-celeb' : ''}" id="subCard">
          ${justSubmittedSub ? `<div class="hk-celeb-strip"><i data-lucide="sparkles"></i><span>Project submitted &amp; saved cleanly! You can edit anytime before review.</span></div>` : ''}
          <div class="hk-prof-head hk-sub-compact-head">
            <div class="hk-sub-badge ${isSubReviewed ? 'gold' : ''}"><i data-lucide="${isSubReviewed ? 'badge-check' : 'lightbulb'}"></i></div>
            <div class="grow">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <h3 style="font-size:1.12rem">${esc(sub.title)}</h3>
                ${statusChip}
                ${lockChip}
              </div>
              <div class="hk-xs hk-muted" style="margin-top:3px">Project Submission · Saved ${sub.updatedAtMs ? C.ago(sub.updatedAtMs) : 'now'}${isSubReviewed ? ' · Marked as Reviewed (Locked)' : (ideaDl ? ` · Editable until ${C.fmtDT(ideaDl)}` : '')}</div>
            </div>
            ${canEditSub
              ? `<button type="button" class="hk-btn primary sm" id="editSubBtn"><i data-lucide="pencil"></i>Edit</button>`
              : `<button type="button" class="hk-btn sm ghost" disabled title="Editing disabled after review"><i data-lucide="lock"></i>Edit Disabled</button>`}
          </div>

          ${reviewHidden && isSubReviewed
            ? `<div class="hk-countdown gold" style="margin-top:12px"><i data-lucide="clock"></i><span>Review rank &amp; scores reveal on ${C.fmtDT(revAt)}</span><span class="tval" data-cd="${revAt}">${C.countdownText(revAt, now)}</span></div>`
            : (isSubReviewed ? `<div class="hk-msg ok" style="margin-top:12px"><i data-lucide="badge-check"></i><span><b>Marked as Reviewed</b>${revRank?.rank ? ` · Rank <b>#${revRank.rank}</b> of ${revRank.totalTeams || 'all'}` : ''}${showSubMarks && sub.score != null ? ` · Score: <b>${esc(sub.score)} / 100</b>` : (!showSubMarks ? ' · Ranks Only mode (scores hidden)' : '')}. ${sub.feedback ? `Judge feedback: ${esc(sub.feedback)}` : 'Editing is disabled for this finalized submission.'}</span></div>` : '')}

          <div class="hk-kv-grid" style="margin-top:12px">
            <div class="hk-kv-item"><small>Project Title</small><b>${esc(sub.title)}</b></div>
            <div class="hk-kv-item"><small>Submission Status</small><b>${isSubReviewed ? 'Marked as Reviewed (Locked)' : (isSubReviewing ? 'Reviewing (Editable)' : (subOpen ? 'Submitted (Editable)' : 'Submitted (Locked)'))}</b></div>
          </div>

          <div class="hk-sub-compact-idea" style="margin-top:10px">
            <small class="hk-eyebrow" style="margin-bottom:4px">Idea &amp; Approach</small>
            <p class="hk-sm ${showFullIdea ? '' : 'hk-clamp2'}" style="margin:0;white-space:pre-wrap;line-height:1.5">${esc(sub.idea)}</p>
            ${ideaLong ? `<button type="button" class="hk-linkbtn" id="toggleIdeaBtn">${showFullIdea ? 'Show less' : 'Read full idea'}</button>` : ''}
          </div>

          ${(savedLinks.length || savedCustom.length) ? `<div style="margin-top:12px">
            <small class="hk-eyebrow" style="margin-bottom:8px">Attached Links</small>
            <div class="hk-prof-links">
              ${savedLinks.map(l => `<a class="hk-chip btn" href="${esc(l.href)}" target="_blank" rel="noopener noreferrer"><i data-lucide="${l.icon}"></i>${esc(l.label)}<i data-lucide="external-link" style="width:12px;height:12px"></i></a>`).join('')}
              ${savedCustom.map(a => C.safeUrl(a.value)
                ? `<a class="hk-chip btn" href="${esc(C.safeUrl(a.value))}" target="_blank" rel="noopener noreferrer"><i data-lucide="link"></i>${esc(a.label || 'Link')}</a>`
                : `<span class="hk-chip neutral">${esc(a.label)}: ${esc(a.value)}</span>`).join('')}
            </div>
          </div>` : ''}
          <div style="margin-top:12px;padding-top:10px;border-top:1px dashed var(--hk-line)">
            <label class="hk-check" style="margin:0"><input type="checkbox" id="galleryConsentCb" ${sub.galleryConsent ? 'checked' : ''} ${isLeader ? '' : 'disabled'}><span>Showcase our project in the public Project Gallery once results are published</span></label>
          </div>
        </section>`;
      } else {
        subCard = `<section class="hk-card-s hk-dcard" id="subCard">
          <div class="hk-sub-head">
            <div class="dh" style="margin-bottom:0;flex:1;min-width:180px">
              <i data-lucide="lightbulb"></i>
              <h3>${sub ? 'Edit project submission' : 'Project submission'}</h3>
            </div>
            <div class="hk-sub-head-acts">
              ${sub ? `<button type="button" class="hk-btn sm ghost" id="cancelEditSubBtn"><i data-lucide="x"></i>Cancel</button>` : `<span class="hk-chip neutral">Not submitted</span>`}
            </div>
          </div>
          <p class="hk-sm hk-muted" style="margin-top:8px">Fill in your idea and links. Editable until the organiser reviews your submission${ideaDl ? ` (or deadline <b>${C.fmtDT(ideaDl)}</b>)` : ''}. ${subCfg.instructions ? esc(subCfg.instructions) : ''}</p>
          <form id="subForm" class="hk-form" novalidate style="margin-top:12px">
            <div class="hk-field"><label>Project / idea title</label><input class="hk-input" name="title" maxlength="140" required placeholder="e.g. Smart Campus Utility App" value="${f('title')}" ${subOpen ? '' : 'disabled'}></div>
            <div class="hk-field"><label>Idea &amp; approach <small>problem, solution, tech used</small></label><textarea class="hk-textarea" name="idea" maxlength="4000" required placeholder="Describe the problem you solve, approach, and tech stack (min 30 characters)…" style="min-height:110px" ${subOpen ? '' : 'disabled'}>${f('idea')}</textarea></div>
            ${stdInputsHtml ? `<div class="hk-grid2">${stdInputsHtml}</div>` : ''}
            ${customInputsHtml}
            <div id="subErr" class="hk-msg err hk-hidden"></div>
            ${subOpen
              ? `<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
                  <button class="hk-btn primary" type="submit"><i data-lucide="check"></i>${sub ? 'Save changes' : 'Submit to organiser'}</button>
                  ${sub ? `<button type="button" class="hk-btn ghost" id="cancelEditSubBtn2">Cancel</button>` : ''}
                </div>`
              : `<div class="hk-msg ${!isLeader ? 'ok' : 'err'}"><i data-lucide="${!isLeader ? 'users' : 'lock'}"></i><span>${!isLeader ? `Only your team leader (${esc(reg.name)}) submits and edits team project details.` : reg.status === 'rejected' ? 'Submissions are not available for this registration.' : (ideaDl && now > ideaDl ? `The submission window closed on ${C.fmtDT(ideaDl)}.` : 'Submissions are locked.')}</span></div>`}
          </form>
        </section>`;
      }
    }

    /* ---------- 5. Venue Attendance State & Prototype / Build Round Card ---------- */
    const offlineEvent = h.mode !== 'online' || logi?.mode === 'offline' || logi?.mode === 'hybrid' || C.hasOfflineMode(h);
    const showQrPass = offlineEvent && ['shortlisted', 'selected'].includes(reg.status);
    const requiresVenueCheckIn = showQrPass && (
      logi?.mode === 'offline'
      || logi?.mode === 'hybrid'
      || (C.hasOfflineMode(h) && protoCfg.audience === 'shortlisted')
    );
    const memMap = reg.checkedInMembers && typeof reg.checkedInMembers === 'object' ? reg.checkedInMembers : {};
    const membersAll = C.regMembersList(reg);
    const checkedInCount = membersAll.filter(m => C.isMemberCheckedIn(reg, m.key)).length;
    const allMembersCheckedIn = membersAll.length > 0 && checkedInCount === membersAll.length;
    const anyMemberCheckedIn = reg.attendanceStatus === 'checked_in' || checkedInCount > 0 || Object.values(memMap).some(v => v && v.checkedInAtMs > 0);
    const lockedByAttendance = requiresVenueCheckIn && !anyMemberCheckedIn && !protoSub;

    let protoCard = '';
    const protoEligible = !!(protoCfg.open && (protoCfg.audience !== 'shortlisted' || ['shortlisted', 'selected'].includes(reg.status) || protoSub));
    if(protoEligible){
      const protoStart = +protoCfg.startMs || 0;
      const protoDl = +protoCfg.deadlineMs || 0;
      const protoRev = +protoCfg.resultRevealMs || 0;
      const protoNotStarted = protoStart > 0 && now < protoStart;
      const protoOpenNow = isLeader && !protoNotStarted && (!protoDl || now <= protoDl) && reg.status !== 'rejected' && !lockedByAttendance;
      const pLinks = protoSub ? [
        { url: protoSub.repoUrl, label: 'GitHub Repo', icon: 'git-branch' },
        { url: protoSub.demoUrl, label: 'Prototype Link', icon: 'rocket' },
        { url: protoSub.videoUrl, label: 'Demo Video', icon: 'video' },
        { url: protoSub.extraUrl, label: 'Other Doc / Link', icon: 'link-2' }
      ].map(x => ({ ...x, href: C.safeUrl(x.url) })).filter(x => x.href) : [];

      if(protoSub && !editingProto){
        const protoRevPending = protoRev > 0 && now < protoRev;
        protoCard = `<section class="hk-card-s hk-dcard hk-proto-card ${justSubmittedProto ? 'hk-submit-celeb' : ''}" id="protoCard">
          ${justSubmittedProto ? `<div class="hk-celeb-strip"><i data-lucide="sparkles"></i><span>Prototype submitted cleanly! ${winCfg.revealAtMs && now < winCfg.revealAtMs ? 'Winners reveal countdown started below.' : 'Track winner updates here.'}</span></div>` : ''}
          <div class="hk-prof-head hk-sub-compact-head">
            <div class="hk-sub-badge gold"><i data-lucide="rocket"></i></div>
            <div class="grow">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <h3 style="font-size:1.12rem">${esc(protoSub.title)}</h3>
                <span class="hk-chip"><i data-lucide="circle-check"></i>Prototype Submitted</span>
                <span class="hk-chip ${esc(appStatus.chipCls)}"><i data-lucide="${appStatus.icon}"></i>${esc(appStatus.label)}</span>
              </div>
              <div class="hk-xs hk-muted" style="margin-top:3px">${esc(protoCfg.title || 'Prototype Development Round')} · Submitted ${C.ago(protoSub.submittedAtMs)}${protoDl ? ` · Deadline ${C.fmtDT(protoDl)}` : ''}</div>
            </div>
            ${protoOpenNow ? `<button type="button" class="hk-btn primary sm" id="editProtoBtn"><i data-lucide="pencil"></i>Edit</button>` : ''}
          </div>
          ${protoSub.details ? `<div class="hk-sub-compact-idea" style="margin-top:10px"><small class="hk-eyebrow" style="margin-bottom:4px">Prototype Build Details</small><p class="hk-sm" style="margin:0;white-space:pre-wrap;line-height:1.5">${esc(protoSub.details)}</p></div>` : ''}
          ${pLinks.length ? `<div style="margin-top:12px"><small class="hk-eyebrow" style="margin-bottom:8px">Submitted Prototype Links</small><div class="hk-prof-links">${pLinks.map(l => `<a class="hk-chip btn" href="${esc(l.href)}" target="_blank" rel="noopener noreferrer"><i data-lucide="${l.icon}"></i>${esc(l.label)}<i data-lucide="external-link" style="width:12px;height:12px"></i></a>`).join('')}</div></div>` : ''}
          ${protoRevPending ? `<div class="hk-countdown" style="margin-top:12px"><i data-lucide="clock"></i><span>Prototype results reveal on ${C.fmtDT(protoRev)}</span><span class="tval" data-cd="${protoRev}">${C.countdownText(protoRev, now)}</span></div>` : (sub?.protoScore != null ? `<div class="hk-msg ok" style="margin-top:12px"><i data-lucide="badge-check"></i><span><b>Evaluated Prototype Score: ${esc(sub.protoScore)} / 100</b>${sub.feedback ? ` · ${esc(sub.feedback)}` : ''}</span></div>` : '')}
          ${winCfg.revealAtMs && now < winCfg.revealAtMs ? `<div class="hk-countdown gold" style="margin-top:12px"><i data-lucide="trophy"></i><span>Winners reveal on ${C.fmtDT(winCfg.revealAtMs)}</span><span class="tval" data-cd="${winCfg.revealAtMs}">${C.countdownText(winCfg.revealAtMs, now)}</span></div>` : ''}
        </section>`;
      } else {
        const askRepo = protoCfg.askRepo !== false;
        const askDemo = protoCfg.askDemo !== false;
        const askVideo = !!protoCfg.askVideo;
        const askExtra = !!protoCfg.askExtra;
        protoCard = `<section class="hk-card-s hk-dcard hk-proto-card" id="protoCard">
          <div class="hk-sub-head">
            <div class="dh" style="margin-bottom:0;flex:1;min-width:180px">
              <i data-lucide="rocket"></i>
              <div>
                <h3>${esc(protoCfg.title || 'Prototype Development Submission')}</h3>
                <div class="hk-xs hk-muted">${protoNotStarted ? `Opens ${C.fmtDT(protoStart)}` : (protoDl ? `Deadline: ${C.fmtDT(protoDl)}` : 'Open for submission')}</div>
              </div>
            </div>
            <div class="hk-sub-head-acts">
              ${protoSub ? `<button type="button" class="hk-btn sm ghost" id="cancelEditProtoBtn"><i data-lucide="x"></i>Cancel</button>` : `<span class="hk-chip gold">Prototype Round</span><span class="hk-chip ${esc(appStatus.chipCls)}"><i data-lucide="${appStatus.icon}"></i>${esc(appStatus.label)}</span>`}
            </div>
          </div>
          ${lockedByAttendance ? `<div class="hk-msg err" style="margin-top:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px"><div style="display:flex;align-items:flex-start;gap:8px;flex:1;min-width:220px"><i data-lucide="qr-code"></i><span><b>Venue Attendance Check-In Required:</b> Show your Venue QR Pass at the check-in desk first. Once scanned by a volunteer or organiser, Prototype submission unlocks automatically here.</span></div><button type="button" class="hk-btn sm primary" data-jump="#qrPassCard"><i data-lucide="qr-code"></i>Open Venue QR Pass</button></div>` : ''}
          ${protoCfg.instructions ? `<div class="hk-msg ok" style="margin-top:10px"><i data-lucide="clipboard-list"></i><span>${esc(protoCfg.instructions)}</span></div>` : ''}
          ${protoNotStarted
            ? `<div class="hk-countdown gold" style="margin-top:10px"><i data-lucide="clock"></i><span>Prototype submission starts on ${C.fmtDT(protoStart)}</span><span class="tval" data-cd="${protoStart}">${C.countdownText(protoStart, now)}</span></div>`
            : (protoDl && now < protoDl ? `<div class="hk-countdown" style="margin-top:10px"><i data-lucide="timer"></i><span>Prototype window closes in</span><span class="tval" data-cd="${protoDl}">${C.countdownText(protoDl, now)}</span></div>` : '')}
          <form id="protoForm" class="hk-form" novalidate style="margin-top:12px">
            <div class="hk-field"><label>Prototype / Build Name</label><input class="hk-input" name="title" maxlength="140" required placeholder="e.g. Working Prototype v1" value="${esc(protoSub?.title || sub?.title || '')}" ${protoOpenNow ? '' : 'disabled'}></div>
            <div class="hk-field"><label>What did you build? <small>features, working flow, tech stack</small></label><textarea class="hk-textarea" name="details" maxlength="3500" required placeholder="Describe what works in your prototype, architecture, and any test credentials…" style="min-height:96px" ${protoOpenNow ? '' : 'disabled'}>${esc(protoSub?.details || '')}</textarea></div>
            <div class="hk-grid2">
              ${askRepo ? `<div class="hk-field"><label>GitHub Repository Link <small>${protoCfg.reqRepo ? 'required' : 'optional'}</small></label><div class="hk-verify-row"><input class="hk-input" name="repoUrl" type="url" placeholder="https://github.com/owner/repo" value="${esc(protoSub?.repoUrl || sub?.repoUrl || '')}" ${protoCfg.reqRepo ? 'required' : ''} ${protoOpenNow ? '' : 'disabled'}><button type="button" class="hk-btn sm" data-verify-link="repoUrl" data-verify-kind="github" ${protoOpenNow ? '' : 'disabled'}><i data-lucide="shield-check"></i>Verify</button></div><div class="hk-verify-stat hk-hidden" id="verify_repoUrl"></div></div>` : ''}
              ${askDemo ? `<div class="hk-field"><label>Hosted Prototype / Live Link <small>${protoCfg.reqDemo ? 'required' : 'optional'}</small></label><div class="hk-verify-row"><input class="hk-input" name="demoUrl" type="url" placeholder="https://..." value="${esc(protoSub?.demoUrl || sub?.demoUrl || '')}" ${protoCfg.reqDemo ? 'required' : ''} ${protoOpenNow ? '' : 'disabled'}><button type="button" class="hk-btn sm" data-verify-link="demoUrl" data-verify-kind="web" ${protoOpenNow ? '' : 'disabled'}><i data-lucide="shield-check"></i>Verify</button></div><div class="hk-verify-stat hk-hidden" id="verify_demoUrl"></div></div>` : ''}
              ${askVideo ? `<div class="hk-field"><label>Demo Video Link <small>${protoCfg.reqVideo ? 'required' : 'optional'}</small></label><input class="hk-input" name="videoUrl" type="url" placeholder="https://drive.google.com/... or YouTube" value="${esc(protoSub?.videoUrl || sub?.videoUrl || '')}" ${protoCfg.reqVideo ? 'required' : ''} ${protoOpenNow ? '' : 'disabled'}></div>` : ''}
              ${askExtra ? `<div class="hk-field"><label>Additional Docs / Figma Link <small>${protoCfg.reqExtra ? 'required' : 'optional'}</small></label><input class="hk-input" name="extraUrl" type="url" placeholder="https://..." value="${esc(protoSub?.extraUrl || '')}" ${protoCfg.reqExtra ? 'required' : ''} ${protoOpenNow ? '' : 'disabled'}></div>` : ''}
            </div>
            <div id="protoErr" class="hk-msg err hk-hidden"></div>
            ${protoOpenNow
              ? `<div style="display:flex;gap:10px;flex-wrap:wrap"><button class="hk-btn primary" type="submit"><i data-lucide="rocket"></i>${protoSub ? 'Update Prototype' : 'Submit Prototype'}</button>${protoSub ? `<button type="button" class="hk-btn ghost" id="cancelEditProtoBtn2">Cancel</button>` : ''}</div>`
              : `<div class="hk-msg ${protoNotStarted ? 'warn' : (lockedByAttendance ? 'err' : (!isLeader ? 'ok' : 'err'))}"><i data-lucide="${protoNotStarted ? 'clock' : (lockedByAttendance ? 'qr-code' : (!isLeader ? 'users' : 'lock'))}"></i><span>${protoNotStarted ? `Submission opens on ${C.fmtDT(protoStart)}.` : (lockedByAttendance ? 'Locked until a team member checks in via QR at the offline venue desk.' : (!isLeader ? `Only your team leader (${esc(reg.name)}) submits the Prototype round.` : `The prototype deadline (${C.fmtDT(protoDl)}) has passed.`))}</span></div>`}
          </form>
        </section>`;
      }
    }

    const teamCodeBox = reg.teamMode === 'team' ? `<div class="hk-team-code-box">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <b class="hk-sm"><i data-lucide="link" style="width:14px;height:14px;vertical-align:-2px;color:var(--hk-p)"></i> Team Invite Link &amp; Code</b>
        <span class="hk-xs hk-muted">${membersAll.length} / ${Math.max(1, +h.teamMax || 1)} members</span>
      </div>
      ${reg.teamCode ? `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px">
        <span class="hk-code-pill">${esc(reg.teamCode)}</span>
        <button type="button" class="hk-btn sm primary" id="copyInviteUrlBtn"><i data-lucide="copy"></i>Copy Invite Link</button>
        <button type="button" class="hk-btn sm" id="shareTeamCardBtn"><i data-lucide="share-2"></i>Share Invite Card</button>
        ${isLeader ? `<button type="button" class="hk-btn sm ghost" id="rotateCodeBtn" title="Generate a new invite code"><i data-lucide="refresh-cw"></i>New Code</button>` : ''}
      </div>` : (isLeader ? `<div style="margin-top:8px"><button type="button" class="hk-btn sm primary" id="genCodeBtn"><i data-lucide="key-round"></i>Generate Invite Code for Teammates</button></div>` : `<div class="hk-xs hk-muted" style="margin-top:6px">Team leader has not generated an invite code yet.</div>`)}
    </div>` : '';

    const pendingReqBox = (isLeader && pendingJoinReqs.length) ? `<div class="hk-card-s" style="margin-top:12px;padding:12px;border:1.5px solid color-mix(in srgb,var(--hk-warn) 42%,var(--hk-line));background:color-mix(in srgb,var(--hk-warn) 6%,var(--hk-surface2))">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">
        <b class="hk-sm"><i data-lucide="user-plus" style="width:14px;height:14px;vertical-align:-2px;color:var(--hk-warn)"></i> Pending Join Requests</b>
        <span class="hk-chip warn">${pendingJoinReqs.length} pending</span>
      </div>
      <div class="hk-stack" style="gap:8px">${pendingJoinReqs.map(rq => `<div class="hk-lrow" style="padding:8px 10px;background:var(--hk-surface);border-radius:10px">
        <div class="info">
          <b>${esc(rq.name || 'Participant')}</b>
          <div class="hk-xs hk-muted">${esc(rq.email || '')}${rq.college ? ' · ' + esc(rq.college) : ''}${rq.course || rq.year ? ' · ' + esc([rq.course, rq.year].filter(Boolean).join(' ')) : ''}</div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button type="button" class="hk-btn sm primary" data-req-approve="${esc(rq.id)}"><i data-lucide="check"></i>Approve</button>
          <button type="button" class="hk-btn sm danger" data-req-reject="${esc(rq.id)}"><i data-lucide="x"></i>Decline</button>
        </div>
      </div>`).join('')}</div>
    </div>` : '';

    const memberTickBadge = m => {
      const rec = memMap[m.key];
      const verifiedChip = m.verified
        ? '<span class="hk-chip"><i data-lucide="badge-check"></i>Verified ✓</span>'
        : '<span class="hk-chip warn"><i data-lucide="clock"></i>Pending Join</span>';
      const chkChip = (rec?.checkedInAtMs || (reg.attendanceStatus === 'checked_in' && !Object.keys(memMap).length && m.key === 'leader'))
        ? '<span class="hk-chip"><i data-lucide="circle-check"></i>Checked In ✓</span>'
        : '';
      const leaderBtn = (isLeader && m.verified && m.uid && m.uid !== S.user.uid)
        ? `<button type="button" class="hk-btn sm" data-transfer-leader="${esc(m.uid)}" data-transfer-name="${esc(m.name)}" title="Transfer team leadership"><i data-lucide="crown"></i>Make Leader</button>`
        : '';
      return `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">${m.isLeader ? '<span class="hk-chip gold"><i data-lucide="crown"></i>Leader</span>' : ''}${verifiedChip}${chkChip}${leaderBtn}</div>`;
    };
    const team = `<section class="hk-card-s hk-dcard"><div class="dh"><i data-lucide="users-round"></i><h3>${reg.teamMode === 'solo' ? 'Solo entry' : esc(reg.teamName || 'Your team')}</h3></div>
      ${membersAll.map(m => `<div class="hk-lrow" style="padding:8px 0;gap:10px;flex-wrap:wrap"><div class="info"><b>${esc(m.name)}</b><span class="hk-sm hk-muted">${esc(m.role)}${m.email ? ' · ' + esc(m.email) : ''}${m.college ? ' · ' + esc(m.college) : ''}</span></div>${memberTickBadge(m)}</div>`).join('')}
      ${pendingReqBox}
      ${teamCodeBox}
      <p class="hk-xs hk-muted" style="margin-top:8px">${isLeader ? 'You are the active Team Leader and can submit projects &amp; manage teammates.' : `Active Team Leader: ${esc(membersAll.find(m => m.isLeader)?.name || reg.name)}`} · Updates are emailed from team@campusconnectone.online.</p></section>`;

    const passOptions = membersAll.length > 1
      ? [{ key: 'team', label: 'Whole Team' }, ...membersAll.map(m => ({ key: m.key, label: m.name }))]
      : [{ key: 'leader', label: membersAll[0]?.name || 'Solo Pass' }];
    const activePassKey = passOptions.some(o => o.key === selectedPassKey) ? selectedPassKey : passOptions[0].key;
    const chkPayload = showQrPass ? C.qrPassToken(h, reg, activePassKey) : '';
    const usedArr = Array.isArray(reg.usedQrTokens) ? reg.usedQrTokens : [];
    const activeMemRec = activePassKey === 'team'
      ? (allMembersCheckedIn ? { checkedInAtMs: reg.checkedInAtMs || memMap.leader?.checkedInAtMs || 0 } : null)
      : (memMap[activePassKey]?.checkedInAtMs ? memMap[activePassKey] : null);
    const legacyTeamChecked = activePassKey === 'team' && reg.attendanceStatus === 'checked_in' && !Object.keys(memMap).length;
    const passUsed = !!(usedArr.includes(chkPayload) || activeMemRec?.checkedInAtMs || (activePassKey === 'leader' && reg.attendanceStatus === 'checked_in' && !Object.keys(memMap).length) || legacyTeamChecked);
    const passUsedAt = activeMemRec?.checkedInAtMs || reg.checkedInAtMs || 0;
    const isCheckedIn = anyMemberCheckedIn;
    const qrPassCard = showQrPass ? `<section class="hk-card-s hk-dcard" id="qrPassCard">
      <div class="dh"><i data-lucide="qr-code"></i><h3>Venue Check-In Pass</h3><span class="hk-chip ${isCheckedIn ? '' : 'neutral'}">${isCheckedIn ? `${checkedInCount || 1}/${membersAll.length} Verified ✓` : 'Not Checked In'}</span></div>
      ${passOptions.length > 1 ? `<div class="hk-chseg" style="margin-bottom:10px;flex-wrap:wrap;display:flex">${passOptions.map(o => `<button type="button" class="${o.key === activePassKey ? 'on' : ''}" data-passkey="${esc(o.key)}">${esc(o.label)}</button>`).join('')}</div>` : ''}
      <div class="hk-qr-pass ${passUsed ? 'is-used' : ''}">
        <img id="dashQrImg" alt="Event check-in QR pass" width="160" height="160" style="border-radius:10px;background:#fff;padding:6px;cursor:pointer" title="Click to view full pass &amp; wallet" data-google-wallet>
        <div class="grow" style="min-width:140px;display:grid;gap:6px">
          ${passUsed ? `<span class="hk-qr-used-badge"><i data-lucide="circle-check"></i>Pass Scanned &amp; Consumed${passUsedAt ? ' · ' + esc(C.fmtSec(passUsedAt)) : ''}</span>` : `<span class="hk-chip neutral"><i data-lucide="scan-line"></i>Ready for Single-Use Scan</span>`}
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><span class="hk-xs hk-muted">Pass Code:</span><code class="hk-code-pill" style="padding:4px 10px;font-size:.94rem;letter-spacing:.14em">${esc(chkPayload)}</code></div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px">
            <button type="button" class="hk-btn sm primary" data-download-qr><i data-lucide="download"></i>Download QR</button>
            <button type="button" class="hk-btn sm" data-google-wallet><i data-lucide="wallet"></i>Add to Google Wallet</button>
            <button type="button" class="hk-btn sm" data-transfer-qr><i data-lucide="share-2"></i>Auto Transfer QR</button>
          </div>
        </div>
      </div>
      ${membersAll.length > 1 ? `<div class="hk-mem-att-list">${membersAll.map(m => {
        const rec = memMap[m.key];
        const done = !!(rec?.checkedInAtMs || (reg.attendanceStatus === 'checked_in' && !Object.keys(memMap).length && m.key === 'leader'));
        return `<div class="hk-mem-att-row ${done ? 'done' : ''}">
          <div><b class="hk-sm">${esc(m.name)}</b><div class="hk-xs hk-muted">${esc(m.role)}${rec?.checkedInByName ? ' · By ' + esc(rec.checkedInByName) : ''}</div></div>
          ${done ? `<span class="hk-chip"><i data-lucide="circle-check"></i>Verified ✓${rec?.checkedInAtMs ? ' · ' + esc(C.fmtSec(rec.checkedInAtMs)) : ''}</span>` : `<span class="hk-chip neutral">Pending Scan</span>`}
        </div>`;
      }).join('')}</div>` : ''}
      <p class="hk-xs hk-muted" style="margin-top:8px">${requiresVenueCheckIn ? 'Single-use QR pass. Show this at the offline venue desk to verify attendance and unlock Next Round submission.' : 'Single-use QR pass. Show this at the venue check-in desk for instant attendance scan.'}</p>
    </section>` : '';

    const org = h.organiser || {};
    const cd = countdownHtml(h, reg, !!effectiveMyWin);
    const curRound = rounds[reg.stage || 0]?.name || '';

    const appProgressSection = applicationStepperHtml({
      reg,
      sub,
      hasSubmission: subCfg.open !== false,
      att,
      isWinner: !!effectiveMyWin,
      winPlace: effectiveMyWin?.place || '',
      winnersRevealed,
      teamLabel: reg.teamMode === 'solo' ? `Solo · ${reg.name}` : `Team ${reg.teamName || reg.name}`,
      roundName: curRound || '',
      hostNote: reg.hostNote || ''
    });

    const nextStepCard = `<section class="hk-next-step ${esc(nextStep.tone)}" id="nextStepCard" aria-live="polite" aria-label="Next Round and Application Status">
      <div class="ns-ic"><i data-lucide="${nextStep.icon}"></i></div>
      <div class="ns-body">
        <div class="ns-eyebrow-row">
          <span class="ns-kicker"><span class="hk-live-dot" aria-hidden="true"></span>Next Round${nextStep.roundLabel ? ` · ${esc(nextStep.roundLabel)}` : ''}</span>
          <span class="hk-chip ${esc(appStatus.chipCls)}" data-live-app-status><i data-lucide="${appStatus.icon}"></i>${esc(appStatus.label)}</span>
        </div>
        <div class="ns-top"><b>${esc(nextStep.title)}</b></div>
        <p class="hk-sm hk-muted">${esc(nextStep.desc)}</p>
      </div>
      ${nextStep.cta ? `<div class="ns-cta">${nextStep.cta}</div>` : ''}
    </section>`;

    view.innerHTML = `<div class="hk-view"><a class="hk-btn ghost sm" href="#/my" style="margin-bottom:12px"><i data-lucide="arrow-left"></i>My hackathons</a>
      <div class="hk-page-h"><div><span class="hk-eyebrow">My dashboard</span><h1>${esc(h.title)}</h1><p>Hosted by ${esc(org.name || h.hostName || 'the organiser')}${org.org ? ' · ' + esc(org.org) : ''}</p></div><span class="hk-chip ${winnersRevealed ? esc(appStatus.chipCls) : st[1]}" data-live-page-status>${winnersRevealed ? esc(appStatus.label) : st[0]}</span></div>
      ${appProgressSection}
      ${winnersSection}
      ${certSection}
      ${nextStepCard}
      ${cd ? `<div style="margin-bottom:14px">${cd}</div>` : ''}
      <section class="hk-card-s hk-dcard"><div class="dh"><i data-lucide="list-ordered"></i><h3>Process &amp; round timeline</h3></div>${tracker}</section>
      <div class="hk-dgrid">
        <div class="hk-stack">${logisticsCard}${protoCard}${testCard}${subCard}</div>
        <aside class="hk-stack">${qrPassCard}${team}
          <section class="hk-card-s hk-dcard"><div class="dh"><i data-lucide="calendar-days"></i><h3>Key dates</h3></div><ul class="hk-kv"><li><span>Starts</span><b>${C.fmtDT(h.startMs)}</b></li><li><span>Ends</span><b>${C.fmtDT(h.endMs)}</b></li>${ideaDl ? `<li><span>Submission</span><b>${C.fmtDT(ideaDl)}</b></li>` : ''}${protoCfg.open && protoCfg.deadlineMs ? `<li><span>Prototype</span><b>${C.fmtDT(protoCfg.deadlineMs)}</b></li>` : ''}${winCfg.revealAtMs ? `<li><span>Winners Reveal</span><b>${C.fmtDT(winCfg.revealAtMs)}</b></li>` : ''}</ul>
          ${calendarButtonsHtml(h)}
          ${org.email ? `<a class="hk-btn sm block" style="margin-top:10px" href="mailto:${esc(org.email)}"><i data-lucide="mail"></i>Contact organiser</a>` : ''}<a class="hk-btn sm block" style="margin-top:8px" href="#/h/${esc(h.id)}">View hackathon page</a></section>
        </aside>
      </div></div>`;

    stopTimer = startCountdowns(view);

    const qrImg = $('#dashQrImg', view);
    if(qrImg && chkPayload){
      HC.makeQrDataUrl(chkPayload).then(url => {
        const curImg = $('#dashQrImg', view);
        if(url && curImg) curImg.src = url;
      }).catch(() => {});
    }

    $('#copyInviteUrlBtn', view)?.addEventListener('click', async () => {
      const link = C.teamInviteUrl(h.id, reg.teamCode);
      const copied = await HC.copyTextSafe(link);
      toast(copied ? 'Team invite link copied!' : link, copied ? 'success' : 'info');
    });
    $('#shareTeamCardBtn', view)?.addEventListener('click', async () => {
      const link = C.teamInviteUrl(h.id, reg.teamCode);
      const shareData = {
        title: `Join Team ${reg.teamName || ''} · ${h.title}`,
        text: `Join my hackathon team "${reg.teamName || reg.name}" for ${h.title} using code ${reg.teamCode}!`,
        url: link
      };
      try {
        if(navigator.share){ await navigator.share(shareData); toast('Team invite card shared!'); }
        else { await HC.copyTextSafe(`${shareData.text}\n${link}`); toast('Team invite details copied!'); }
      } catch(e){ if(e?.name !== 'AbortError') toast('Could not share invite card', 'error'); }
    });
    const handleTeamCode = async rotate => {
      try {
        const code = await C.ensureTeamInviteCode(reg, h, rotate);
        reg.teamCode = code;
        toast(rotate ? `New team invite code: ${code}` : `Team invite code ready: ${code}`);
        render();
      } catch(err){ toast(err?.message || 'Could not update invite code.', 'error'); }
    };
    $('#genCodeBtn', view)?.addEventListener('click', () => handleTeamCode(false));
    $('#rotateCodeBtn', view)?.addEventListener('click', () => handleTeamCode(true));

    $$('[data-transfer-leader]', view).forEach(btn => {
      btn.onclick = async () => {
        const toUid = btn.dataset.transferLeader;
        const toName = btn.dataset.transferName || 'this teammate';
        if(!toUid) return;
        btn.disabled = true; btn.innerHTML = '<span class="hk-spin"></span>';
        try {
          reg = await C.transferTeamLeader(reg, toUid, h);
          isLeader = C.isRegLeader(reg, S.user.uid);
          leaderUid = C.regLeaderUid(reg, S.user.uid);
          toast(`Team leadership transferred to ${toName}!`);
          render();
        } catch(err){
          toast(err?.message || 'Could not transfer team leader.', 'error');
          btn.disabled = false; btn.innerHTML = '<i data-lucide="crown"></i>Make Leader'; icons(btn);
        }
      };
    });
    $$('[data-req-approve]', view).forEach(btn => {
      btn.onclick = async () => {
        const rq = pendingJoinReqs.find(x => x.id === btn.dataset.reqApprove);
        if(!rq) return;
        btn.disabled = true; btn.innerHTML = '<span class="hk-spin"></span>';
        try {
          const nextReg = await C.approveTeamRequest(rq, h);
          if(nextReg) reg = { ...reg, ...nextReg };
          pendingJoinReqs = pendingJoinReqs.filter(x => x.id !== rq.id);
          toast(`Approved ${rq.name} to join Team ${reg.teamName || ''}!`);
          render();
        } catch(err){
          toast(err?.message || 'Could not approve request.', 'error');
          btn.disabled = false; btn.innerHTML = '<i data-lucide="check"></i>Approve'; icons(btn);
        }
      };
    });
    $$('[data-req-reject]', view).forEach(btn => {
      btn.onclick = async () => {
        const rq = pendingJoinReqs.find(x => x.id === btn.dataset.reqReject);
        if(!rq) return;
        btn.disabled = true;
        try {
          await C.rejectTeamRequest(rq);
          pendingJoinReqs = pendingJoinReqs.filter(x => x.id !== rq.id);
          toast(`Declined ${rq.name}'s request`, 'info');
          render();
        } catch(err){
          toast(err?.message || 'Could not decline request.', 'error');
          btn.disabled = false;
        }
      };
    });

    $('#galleryConsentCb', view)?.addEventListener('change', async ev => {
      const cb = ev.currentTarget;
      const next = !!cb.checked;
      cb.disabled = true;
      try {
        await C.setGalleryConsent(hid, rootUid, next);
        if(sub) sub.galleryConsent = next;
        toast(next ? 'Project will be showcased in Public Gallery after results!' : 'Removed from Public Gallery showcase.');
      } catch(err){
        cb.checked = !next;
        toast(err?.message || 'Could not update gallery setting.', 'error');
      } finally {
        cb.disabled = false;
      }
    });

    if(pendingFocusSub){
      pendingFocusSub = false;
      const sCard = $('#subCard', view);
      if(sCard){
        requestAnimationFrame(() => sCard.scrollIntoView({ behavior: 'smooth', block: 'center' }));
        sCard.classList.add('hkc-focus-highlight');
        clearTimeout(highlightClearTimer);
        highlightClearTimer = setTimeout(() => sCard.classList.remove('hkc-focus-highlight'), 4200);
      }
    }

    if(pendingFocusResult){
      pendingFocusResult = false;
      const tCard = $('#testCard', view);
      if(tCard){
        requestAnimationFrame(() => tCard.scrollIntoView({ behavior: 'smooth', block: 'center' }));
        clearTimeout(highlightClearTimer);
        highlightClearTimer = setTimeout(() => {
          highlightResultSection = false;
          tCard.classList.remove('hkc-focus-highlight');
        }, 4200);
      }
    }

    if(pendingFocusPass){
      pendingFocusPass = false;
      const passCard = $('#qrPassCard', view);
      if(passCard){
        requestAnimationFrame(() => passCard.scrollIntoView({ behavior: 'smooth', block: 'center' }));
        passCard.classList.add('hkc-focus-highlight');
        clearTimeout(highlightClearTimer);
        highlightClearTimer = setTimeout(() => passCard.classList.remove('hkc-focus-highlight'), 4200);
      }
      setTimeout(() => {
        const gw = $('[data-google-wallet]', view);
        if(gw) gw.click();
      }, 350);
    }

    if(activeCert){
      const stageHost = $('#dashCertPreview', view);
      const scrollCertIntoFocus = () => {
        if(!pendingFocusCert || cx.stale()) return;
        pendingFocusCert = false;
        const sec = $('#certSection', view);
        if(!sec) return;
        requestAnimationFrame(() => {
          sec.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
        clearTimeout(highlightClearTimer);
        highlightClearTimer = setTimeout(() => {
          highlightCertSection = false;
          sec.classList.remove('hkc-focus-highlight');
        }, 4200);
      };
      if(stageHost) HC.mountCertPreview(stageHost, activeCert).then(scrollCertIntoFocus);
      else scrollCertIntoFocus();
      if(!viewedCertIds.has(activeCert.id)){
        viewedCertIds.add(activeCert.id);
        HC.markCertActivity(activeCert, 'certViewedAtMs');
      }
      const refreshDashTrack = () => {
        const strip = $('#dashCertTrack', view);
        if(strip){
          strip.innerHTML = HC.certStatusChipsHtml(activeCert);
          icons(strip);
        }
        const pngBtn = $('#dashCertPng', view);
        if(pngBtn){
          pngBtn.innerHTML = `<i data-lucide="image"></i><span>Download PNG</span>${activeCert.certDownloadAtMs ? '<span class="hkc-btn-badge"><i data-lucide="check"></i></span>' : ''}`;
          icons(pngBtn);
        }
        const shBtn = $('#dashCertShare', view);
        if(shBtn){
          shBtn.classList.toggle('hkc-btn-done', !!activeCert.certShareAtMs);
          shBtn.innerHTML = `<i data-lucide="share-2"></i><span>${activeCert.certShareAtMs ? 'Shared ✓' : 'Share Certificate'}</span>`;
          icons(shBtn);
        }
        const liBtn = $('#dashCertLi', view);
        if(liBtn){
          liBtn.innerHTML = `<i data-lucide="linkedin"></i><span>${activeCert.certLinkedInAtMs ? 'Add to LinkedIn ✓' : 'Add to LinkedIn'}</span>`;
          icons(liBtn);
        }
      };
      const verifyLink = HC.certVerifyUrl(activeCert.id);
      $('#dashCertCopy', view)?.addEventListener('click', async () => {
        const ok = await HC.copyTextSafe(verifyLink);
        toast(ok ? 'Verification link copied!' : verifyLink, ok ? 'success' : 'info');
      });
      $('#dashCertPng', view)?.addEventListener('click', ev => HC.downloadCertPng(activeCert, ev.currentTarget, refreshDashTrack));
      $('#dashCertPdf', view)?.addEventListener('click', ev => HC.downloadCertPdf(activeCert, ev.currentTarget, refreshDashTrack));
      $('#dashCertShare', view)?.addEventListener('click', ev => HC.shareCertImage(activeCert, ev.currentTarget, refreshDashTrack));
      $('#dashCertLi', view)?.addEventListener('click', ev => HC.openLinkedInAdd(activeCert, ev.currentTarget, refreshDashTrack));
    }

    const sf = $('#subForm');
    if(sf && subOpen) sf.onsubmit = async e => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(sf).entries()), err = m => { const b = $('#subErr'); b.classList.toggle('hk-hidden', !m); b.innerHTML = m ? `<i data-lucide="circle-alert"></i><span>${esc(m)}</span>` : ''; icons(); };
      err('');
      for(const k of Object.keys(d)) d[k] = String(d[k]).trim();
      if(d.title.length < 3) return err('Add a project title.');
      if(d.idea.length < 30) return err('Describe your idea in a few sentences (at least 30 characters).');
      for(const x of stdFields){
        const val = d[x.key] || '';
        if(x.req && !val) return err(`${x.label} is required.`);
        if(val && !C.isUrl(val)) return err(`${x.label} must start with https://`);
      }
      const customAnswers = [];
      for(let i = 0; i < customSubFields.length; i++){
        const cf = customSubFields[i];
        const val = ($(`[data-sub-cf="${i}"]`, sf)?.value || '').trim();
        if(cf.required && !val) return err(`${cf.label} is required.`);
        if(val && cf.type === 'url' && !C.isUrl(val)) return err(`${cf.label} must start with https://`);
        if(val) customAnswers.push({ id: cf.id || ('sf_' + i), label: cf.label, type: cf.type || 'url', value: val });
      }
      const hasAnyStd = ['pptUrl', 'repoUrl', 'demoUrl', 'videoUrl', 'introVideoUrl', 'extraUrl'].some(k => !!d[k]);
      if(!hasAnyStd && !customAnswers.length) return err('Add at least one submission link or answer.');
      d.customAnswers = customAnswers;

      const formElements = $$('input, textarea, button', sf);
      formElements.forEach(el => el.disabled = true);
      const btn = $('button[type=submit]', sf);
      if(btn) btn.innerHTML = '<span class="hk-spin"></span> Saving project…';
      try {
        await C.saveSubmission(h, S.user, reg, d);
        editingSub = false;
        justSubmittedSub = true;
        toast(sub ? 'Project updated and saved!' : 'Project submitted cleanly!', 'success');
        await loadAll();
        render();
        setTimeout(() => { justSubmittedSub = false; }, 5000);
      } catch(ex){
        formElements.forEach(el => el.disabled = false);
        err(ex?.message || 'Could not submit right now.');
        if(btn) btn.innerHTML = `<i data-lucide="check"></i>${sub ? 'Save changes' : 'Submit to organiser'}`;
        icons();
      }
    };

    const pf = $('#protoForm');
    if(pf) pf.onsubmit = async e => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(pf).entries());
      const perr = m => { const b = $('#protoErr'); b.classList.toggle('hk-hidden', !m); b.innerHTML = m ? `<i data-lucide="circle-alert"></i><span>${esc(m)}</span>` : ''; icons(); };
      perr('');
      if(lockedByAttendance) return perr('Venue QR attendance check-in is required before submitting for the Next Round.');
      for(const k of Object.keys(d)) d[k] = String(d[k]).trim();
      if((d.title || '').length < 3) return perr('Add a prototype title.');
      if((d.details || '').length < 15) return perr('Describe what you built (at least 15 characters).');
      if(protoCfg.reqRepo && !d.repoUrl) return perr('GitHub Repository link is required.');
      if(protoCfg.reqDemo && !d.demoUrl) return perr('Prototype live link is required.');
      if(protoCfg.reqVideo && !d.videoUrl) return perr('Demo video link is required.');
      if(protoCfg.reqExtra && !d.extraUrl) return perr('Additional docs / Figma link is required.');
      for(const k of ['repoUrl', 'demoUrl', 'videoUrl', 'extraUrl']){
        if(d[k] && !C.isUrl(d[k])) return perr('Links must start with https://');
      }
      const btn = $('button[type=submit]', pf);
      if(btn){ btn.disabled = true; btn.innerHTML = '<span class="hk-spin"></span> Submitting prototype…'; }
      try {
        await C.savePrototypeSubmission(h, S.user, reg, d);
        editingProto = false;
        justSubmittedProto = true;
        toast('Prototype submitted cleanly! 🚀', 'success');
        await loadAll();
        render();
        setTimeout(() => { justSubmittedProto = false; }, 5000);
      } catch(ex){
        perr(ex?.message || 'Could not submit prototype.');
        if(btn){ btn.disabled = false; btn.innerHTML = `<i data-lucide="rocket"></i>${protoSub ? 'Update Prototype' : 'Submit Prototype'}`; icons(); }
      }
    };

    icons();
  }

  const ok = await loadAll();
  if(!ok) return;

  const showDriveHelp = (label, kind) => {
    C.modal(`How to share · ${label}`, `<div class="hk-stack">
      <div class="hk-msg ok"><i data-lucide="hard-drive-upload"></i><span>Upload your file to <b>Google Drive</b>${kind === 'video' ? ' (or YouTube as <b>Unlisted</b>)' : ''}, set access to <b>Anyone with the link</b>, and paste the URL here.</span></div>
      <ol style="margin:0;padding-left:20px;display:grid;gap:8px;font-size:.9rem">
        <li>Open <b>drive.google.com</b> and upload your ${kind === 'video' ? 'video (MP4/MOV)' : 'PPT / PDF / document'}.</li>
        <li>Click the three dots (<b>⋮</b>) on your uploaded file &rarr; choose <b>Share</b> &rarr; <b>Share</b>.</li>
        <li>Under <b>General access</b>, change <b>Restricted</b> to <b>Anyone with the link</b> (Viewer role is fine).</li>
        <li>Click <b>Copy link</b> and paste that <code>https://...</code> URL into the <b>${esc(label)}</b> box.</li>
      </ol>
      <div class="hk-hint">Tip: Verify your link in an incognito window so organisers can open it without permission prompts.</div>
    </div>`);
  };

  const generateWalletPassCard = async (qrDataUrl, { title, holderName, teamLabel, venueLabel, dateLabel, token }) => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 920;
      const ctx = canvas.getContext('2d');
      if(!ctx) return qrDataUrl;

      // Dark sleek card background
      ctx.fillStyle = '#0b0d13';
      ctx.fillRect(0, 0, 640, 920);

      // Card border
      ctx.strokeStyle = '#273142';
      ctx.lineWidth = 3;
      if(ctx.roundRect){
        ctx.beginPath();
        ctx.roundRect(8, 8, 624, 904, 20);
        ctx.stroke();
      } else {
        ctx.strokeRect(8, 8, 624, 904);
      }

      // Top Header Gradient
      const grad = ctx.createLinearGradient(8, 8, 632, 100);
      grad.addColorStop(0, '#1a73e8');
      grad.addColorStop(1, '#0b57d0');
      ctx.fillStyle = grad;
      ctx.fillRect(8, 8, 624, 96);

      // Header Brand with Wallet emblem
      ctx.beginPath();
      ctx.arc(46, 56, 16, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(46, 56, 12, 0, Math.PI * 2);
      ctx.fillStyle = '#1a73e8';
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 22px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('Google Wallet Event Pass', 74, 63);

      // Issuer
      ctx.fillStyle = '#8ab4f8';
      ctx.font = '13px system-ui, -apple-system, sans-serif';
      ctx.fillText('Campus Connect One · Verified Attendance Pass', 28, 140);

      // Event Title
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 24px system-ui, -apple-system, sans-serif';
      const cleanTitle = (title || 'Hackathon').length > 36 ? (title || 'Hackathon').slice(0, 34) + '…' : (title || 'Hackathon');
      ctx.fillText(cleanTitle, 28, 178);

      // Details Grid
      ctx.fillStyle = '#64748b';
      ctx.font = '12px system-ui, -apple-system, sans-serif';
      ctx.fillText('ATTENDEE / PARTICIPANT', 28, 226);
      ctx.fillText('ENTRY / TEAM', 340, 226);

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 18px system-ui, -apple-system, sans-serif';
      ctx.fillText((holderName || 'Participant').slice(0, 26), 28, 252);
      ctx.fillText((teamLabel || 'Team').slice(0, 24), 340, 252);

      ctx.fillStyle = '#64748b';
      ctx.font = '12px system-ui, -apple-system, sans-serif';
      ctx.fillText('EVENT DATE & TIME', 28, 300);
      ctx.fillText('VENUE', 340, 300);

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 15px system-ui, -apple-system, sans-serif';
      ctx.fillText((dateLabel || 'Dates TBA').slice(0, 30), 28, 324);
      ctx.fillText((venueLabel || 'Venue Desk').slice(0, 26), 340, 324);

      // White QR Container Box
      ctx.fillStyle = '#ffffff';
      if(ctx.roundRect){
        ctx.beginPath();
        ctx.roundRect(160, 370, 320, 320, 16);
        ctx.fill();
      } else {
        ctx.fillRect(160, 370, 320, 320);
      }

      // Draw QR Image with safe load timeout
      if(qrDataUrl){
        const img = new Image();
        img.crossOrigin = 'anonymous';
        await new Promise(res => {
          img.onload = () => res(true);
          img.onerror = () => res(false);
          setTimeout(() => res(false), 2000);
          img.src = qrDataUrl;
        });
        try {
          ctx.drawImage(img, 180, 390, 280, 280);
        } catch {}
      }

      // Pass token
      ctx.fillStyle = '#94a3b8';
      ctx.font = '13px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(token || '', 320, 730);

      // Gate & Verification
      ctx.fillStyle = '#22c55e';
      ctx.font = 'bold 14px system-ui, -apple-system, sans-serif';
      ctx.fillText('✓ VERIFIED SINGLE-USE VENUE PASS', 320, 775);

      ctx.fillStyle = '#64748b';
      ctx.font = '12px system-ui, -apple-system, sans-serif';
      ctx.fillText('Present this pass at the desk to unlock Next Round attendance', 320, 810);

      return canvas.toDataURL('image/png');
    } catch {
      return qrDataUrl;
    }
  };

  const autoTransferQrPass = async ({ activePassKey, chkPayload, qrUrl }) => {
    const membersAll = C.regMembersList(reg);
    const passHolder = membersAll.find(m => m.key === activePassKey) || { name: reg.name, role: 'Participant' };
    const holderName = passHolder.name || reg.name || 'Participant';
    const teamLabel = reg.teamMode === 'solo' ? 'Solo Entry' : (reg.teamName || 'Team');
    const venueLabel = h.mode === 'online' ? 'Online Virtual Event' : ([h.venue, h.city].filter(Boolean).join(', ') || 'Campus Venue');
    const shareTitle = `${h.title} — Venue QR Pass`;
    const shareText = `*${h.title} — Official Venue Check-In Pass*\n\nAttendee: ${holderName}\nTeam: ${teamLabel}\nEvent Date: ${C.fmtDT(h.startMs)}\nVenue: ${venueLabel}\n\n*Single-Use Pass Token:* \`${chkPayload}\`\n\nShow this QR at the venue check-in desk to unlock Next Round attendance!`;

    try {
      let file = null;
      if(qrUrl && qrUrl.startsWith('data:image')){
        const res = await fetch(qrUrl);
        const blob = await res.blob();
        file = new File([blob], `venue-pass-${h.id}-${activePassKey}.png`, { type: 'image/png' });
      }

      if(navigator.canShare && file && navigator.canShare({ files: [file] })){
        await navigator.share({
          title: shareTitle,
          text: shareText,
          files: [file]
        });
        toast('Pass transferred successfully!', 'success');
        return true;
      } else if(navigator.share){
        await navigator.share({
          title: shareTitle,
          text: shareText
        });
        toast('Pass details shared!', 'success');
        return true;
      }
    } catch(err){
      if(err?.name === 'AbortError') return false;
    }

    try {
      await navigator.clipboard.writeText(shareText);
      toast('Pass details copied to clipboard!', 'info');
    } catch {}

    if(qrUrl){
      const a = document.createElement('a');
      a.href = qrUrl;
      a.download = `venue-pass-${h.id}-${activePassKey}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast('Pass QR downloaded for transfer!', 'success');
    }
    return true;
  };

  view.onclick = async e => {
    const startBtn = e.target.closest('[data-start]');
    if(startBtn){
      runTest(cx, h, meta, () => dash(cx, hid).then(icons));
      return;
    }
    const finBtn = e.target.closest('[data-finalize-att]');
    if(finBtn){
      finBtn.disabled = true;
      finBtn.innerHTML = '<span class="hk-spin"></span> Finalizing submission…';
      let savedAns = {};
      try {
        const raw = JSON.parse(localStorage.getItem(`hk-test-draft-${h.id}_${S.user.uid}`) || 'null');
        if(raw && typeof raw === 'object') savedAns = (raw.answers && typeof raw.answers === 'object') ? raw.answers : raw;
      } catch {}
      try {
        await C.submitTestSession({ hackathonId: h.id, answers: savedAns, tabSwitches: 0, submitReason: meta?.endMs && Date.now() >= meta.endMs ? 'window_closed' : 'time_up' }, S.user);
        try { localStorage.removeItem(`hk-test-draft-${h.id}_${S.user.uid}`); } catch {}
        toast('Saved progress finalized!');
        await loadAll();
        render();
      } catch(err){
        toast(err?.message || 'Could not finalize submission.', 'error');
        finBtn.disabled = false;
        finBtn.innerHTML = '<i data-lucide="send"></i>Finalize Saved Progress Now';
        icons();
      }
      return;
    }
    const hb = e.target.closest('[data-drive-help]');
    if(hb){
      e.preventDefault();
      showDriveHelp(hb.dataset.helpLabel || 'Submission link', hb.dataset.driveHelp);
      return;
    }
    if(e.target.closest('#editSubBtn')){
      editingSub = true;
      render();
      $('#subCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if(e.target.closest('#cancelEditSubBtn, #cancelEditSubBtn2')){
      editingSub = false;
      render();
      return;
    }
    if(e.target.closest('#toggleIdeaBtn')){
      showFullIdea = !showFullIdea;
      render();
      return;
    }
    if(e.target.closest('#editProtoBtn')){
      editingProto = true;
      render();
      $('#protoCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if(e.target.closest('#cancelEditProtoBtn, #cancelEditProtoBtn2')){
      editingProto = false;
      render();
      return;
    }
    const vBtn = e.target.closest('[data-verify-link]');
    if(vBtn){
      const fieldName = vBtn.dataset.verifyLink;
      const kind = vBtn.dataset.verifyKind || 'web';
      const pfEl = $('#protoForm', view);
      const inputEl = pfEl ? pfEl.querySelector(`[name="${fieldName}"]`) : null;
      const statEl = pfEl ? $(`#verify_${fieldName}`, pfEl) : null;
      const rawUrl = (inputEl?.value || '').trim();
      if(!statEl) return;
      statEl.className = 'hk-verify-stat wait';
      statEl.innerHTML = '<span class="hk-spin" style="width:12px;height:12px"></span><span>Checking URL live reachability…</span>';
      vBtn.disabled = true;
      try {
        const res = await C.verifyProjectLink(rawUrl, kind);
        statEl.className = `hk-verify-stat ${res.valid ? 'ok' : 'bad'}`;
        statEl.innerHTML = `<i data-lucide="${res.valid ? 'circle-check' : 'circle-alert'}" style="width:14px;height:14px;flex:none"></i><span>${esc(res.message || (res.valid ? 'Link verified!' : 'Could not verify link.'))}</span>`;
      } catch(err){
        statEl.className = 'hk-verify-stat bad';
        statEl.innerHTML = `<i data-lucide="circle-alert" style="width:14px;height:14px;flex:none"></i><span>${esc(err?.message || 'Verification failed.')}</span>`;
      } finally {
        vBtn.disabled = false;
        icons(statEl);
      }
      return;
    }
    const pickC = e.target.closest('[data-pickcert]');
    if(pickC){
      selectedCertIdx = Math.max(0, Math.min(myCerts.length - 1, +pickC.dataset.pickcert || 0));
      render();
      return;
    }
    const actBtn = e.target.closest('[data-act="dl-ics"]');
    if(actBtn){
      C.downloadHackathonIcs(h);
      return;
    }
    const passBtn = e.target.closest('[data-passkey]');
    if(passBtn){
      selectedPassKey = passBtn.dataset.passkey || 'team';
      render();
      return;
    }
    const dlQrBtn = e.target.closest('[data-download-qr]');
    if(dlQrBtn){
      const membersAll = C.regMembersList(reg);
      const passOptions = membersAll.length > 1
        ? [{ key: 'team', label: 'Whole Team' }, ...membersAll.map(m => ({ key: m.key, label: m.name }))]
        : [{ key: 'leader', label: membersAll[0]?.name || 'Solo Pass' }];
      const activePassKey = passOptions.some(o => o.key === selectedPassKey) ? selectedPassKey : passOptions[0].key;
      const chkPayload = C.qrPassToken(h, reg, activePassKey);
      if(!chkPayload){ toast('No QR pass token available.', 'error'); return; }
      dlQrBtn.disabled = true;
      const oldHtml = dlQrBtn.innerHTML;
      dlQrBtn.innerHTML = '<span class="hk-spin"></span> Generating…';
      try {
        const url = await HC.makeQrDataUrl(chkPayload);
        if(!url) throw new Error('Could not generate QR code');
        const a = document.createElement('a');
        a.href = url;
        a.download = `venue-pass-${h.id}-${activePassKey}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        toast('Venue QR pass downloaded successfully!', 'success');
      } catch(err){
        toast(err?.message || 'Could not download QR pass.', 'error');
      } finally {
        dlQrBtn.disabled = false;
        dlQrBtn.innerHTML = oldHtml;
        icons();
      }
      return;
    }
    const transferBtn = e.target.closest('[data-transfer-qr]');
    if(transferBtn){
      const membersAll = C.regMembersList(reg);
      const passOptions = membersAll.length > 1
        ? [{ key: 'team', label: 'Whole Team' }, ...membersAll.map(m => ({ key: m.key, label: m.name }))]
        : [{ key: 'leader', label: membersAll[0]?.name || 'Solo Pass' }];
      const activePassKey = passOptions.some(o => o.key === selectedPassKey) ? selectedPassKey : passOptions[0].key;
      const chkPayload = C.qrPassToken(h, reg, activePassKey);
      if(!chkPayload){ toast('No QR pass token available.', 'error'); return; }
      transferBtn.disabled = true;
      const oldHtml = transferBtn.innerHTML;
      transferBtn.innerHTML = '<span class="hk-spin"></span> Transferring…';
      try {
        const url = await HC.makeQrDataUrl(chkPayload);
        const passHolder = membersAll.find(m => m.key === activePassKey) || { name: reg.name, role: 'Participant' };
        const holderName = passHolder.name || reg.name || 'Participant';
        const teamLabel = reg.teamMode === 'solo' ? 'Solo Entry' : (reg.teamName || 'Team');
        const venueLabel = h.mode === 'online' ? 'Online Virtual Event' : ([h.venue, h.city].filter(Boolean).join(', ') || 'Campus Venue');
        const cardUrl = await generateWalletPassCard(url, {
          title: h.title,
          holderName,
          teamLabel,
          venueLabel,
          dateLabel: C.fmtDT(h.startMs),
          token: chkPayload
        });
        await autoTransferQrPass({ activePassKey, chkPayload, qrUrl: cardUrl || url });
      } catch(err){
        toast(err?.message || 'Could not transfer QR pass.', 'error');
      } finally {
        transferBtn.disabled = false;
        transferBtn.innerHTML = oldHtml;
        icons();
      }
      return;
    }
    const gwBtn = e.target.closest('[data-google-wallet]');
    if(gwBtn){
      const membersAll = C.regMembersList(reg);
      const passOptions = membersAll.length > 1
        ? [{ key: 'team', label: 'Whole Team' }, ...membersAll.map(m => ({ key: m.key, label: m.name }))]
        : [{ key: 'leader', label: membersAll[0]?.name || 'Solo Pass' }];
      const activePassKey = passOptions.some(o => o.key === selectedPassKey) ? selectedPassKey : passOptions[0].key;
      const chkPayload = C.qrPassToken(h, reg, activePassKey);
      if(!chkPayload){ toast('No QR pass token available.', 'error'); return; }
      const passHolder = membersAll.find(m => m.key === activePassKey) || { name: reg.name, role: 'Participant' };
      const holderName = passHolder.name || reg.name || 'Participant';
      const teamLabel = reg.teamMode === 'solo' ? 'Solo Entry' : (reg.teamName || 'Team');
      const venueLabel = h.mode === 'online' ? 'Online Virtual Event' : ([h.venue, h.city].filter(Boolean).join(', ') || 'Campus Venue');
      const gwMemMap = reg.checkedInMembers && typeof reg.checkedInMembers === 'object' ? reg.checkedInMembers : {};
      const gwUsedArr = Array.isArray(reg.usedQrTokens) ? reg.usedQrTokens : [];
      const gwAllChecked = membersAll.length > 0 && membersAll.every(m => C.isMemberCheckedIn(reg, m.key));
      const gwUsed = !!(
        gwUsedArr.includes(chkPayload)
        || (activePassKey === 'team' ? gwAllChecked : gwMemMap[activePassKey]?.checkedInAtMs)
        || (reg.attendanceStatus === 'checked_in' && !Object.keys(gwMemMap).length)
      );

      const origHtml = gwBtn.innerHTML;
      if(gwBtn.tagName === 'BUTTON'){
        gwBtn.disabled = true;
        gwBtn.innerHTML = '<span class="hk-spin"></span> Loading Wallet Pass…';
      }

      try {
        const walletPromise = fetch('/api/wallet-pass', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            hackathonId: h.id,
            title: h.title,
            holderName,
            teamLabel,
            venueLabel,
            token: chkPayload,
            passKey: `${reg.id || S.user.uid}_${activePassKey}`,
            startMs: C.toMs(h.startMs),
            used: gwUsed
          })
        }).then(r => r.ok ? r.json() : null).catch(() => null);

        const [qrUrl, walletRes] = await Promise.all([
          HC.makeQrDataUrl(chkPayload),
          walletPromise
        ]);
        const walletCardUrl = await generateWalletPassCard(qrUrl, {
          title: h.title,
          holderName,
          teamLabel,
          venueLabel,
          dateLabel: C.fmtDT(h.startMs),
          token: chkPayload
        });
        const directSaveUrl = walletRes?.saveUrl || '';

        const modalEl = document.createElement('div');
        modalEl.className = 'hk-modal-overlay';
        modalEl.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.75);display:flex;align-items:center;justify-content:center;z-index:9999;padding:12px;backdrop-filter:blur(6px);overflow-y:auto;box-sizing:border-box;';
        modalEl.innerHTML = `<div class="hk-card-s hk-dcard" style="max-width:440px;width:100%;max-height:92vh;display:flex;flex-direction:column;box-shadow:0 24px 48px rgba(0,0,0,0.55);border-radius:18px;overflow:hidden;padding:0;background:var(--hk-surface2,#161b22);margin:auto;border:1px solid rgba(255,255,255,0.14)">
          <div style="background:#0a0c10;color:#fff;padding:12px 16px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid rgba(255,255,255,0.12);flex-shrink:0">
            <div style="display:flex;align-items:center;gap:10px">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none"><path d="M21 7.28V5c0-1.1-.9-2-2-2H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2v-2.28c.59-.35 1-.98 1-1.72V9c0-.74-.41-1.37-1-1.72zM20 9v6h-7V9h7zM5 5h14v2H5V5zm0 14V9h6v2H9c-.55 0-1 .45-1 1s.45 1 1 1h2v6H5z" fill="#4285F4"/><circle cx="15.5" cy="12" r="1.5" fill="#34A853"/></svg>
              <div>
                <b style="font-size:0.95rem;color:#fff;display:block;line-height:1.2">Google Wallet Event Pass</b>
                <span style="font-size:0.75rem;color:#8ab4f8">Campus Connect One · Verified Attendance Pass</span>
              </div>
            </div>
            <button type="button" class="hk-btn sm ghost" id="closeGwModal" style="color:#aaa;padding:4px 8px" aria-label="Close">✕</button>
          </div>
          <div style="padding:16px;overflow-y:auto;flex:1;-webkit-overflow-scrolling:touch">
            <div style="text-align:center;margin:0 0 14px">
              <div style="background:#0b0d13;border:1px solid rgba(255,255,255,0.12);border-radius:14px;padding:6px;display:inline-block;box-shadow:0 8px 24px rgba(0,0,0,0.35);max-width:100%">
                <img src="${esc(walletCardUrl || qrUrl)}" alt="Google Wallet Pass Card" style="width:100%;max-width:320px;height:auto;border-radius:10px;display:block;margin:0 auto">
              </div>
            </div>
            <div class="hk-msg ${gwUsed ? 'warn' : 'ok'}" style="margin-bottom:12px;font-size:0.8rem;padding:8px 12px">
              <i data-lucide="${gwUsed ? 'badge-check' : 'check-circle-2'}"></i>
              <span>${gwUsed
                ? '<b>Pass Already Scanned:</b> Attendance for this pass has already been verified.'
                : (directSaveUrl
                  ? '<b>Ready for Google Wallet:</b> Click Save below to add this QR pass directly to Google Wallet.'
                  : '<b>Wallet Pass Ready:</b> Downloads your QR pass card and opens Google Wallet (Add → Photo) so you can store it offline.')}</span>
            </div>
            <div class="hk-kv-grid" style="margin-bottom:14px;background:rgba(0,0,0,0.22);padding:10px;border-radius:10px">
              <div class="hk-kv-item"><small>Pass Holder</small><b>${esc(holderName)}</b></div>
              <div class="hk-kv-item"><small>Entry / Team</small><b>${esc(teamLabel)}</b></div>
              <div class="hk-kv-item"><small>Date &amp; Time</small><b>${esc(C.fmtDT(h.startMs))}</b></div>
              <div class="hk-kv-item"><small>Pass Status</small><b>${gwUsed ? 'Scanned ✓' : 'Ready for Check-In'}</b></div>
            </div>
            <div style="text-align:center;margin-bottom:14px">
              <small class="hk-muted" style="display:block;margin-bottom:2px">Single-Use Security Token</small>
              <code class="hk-xs" style="word-break:break-all;user-select:all;background:rgba(255,255,255,0.06);padding:4px 8px;border-radius:6px;display:inline-block">${esc(chkPayload)}</code>
            </div>
            <div style="display:grid;gap:8px">
              <a class="hk-btn primary block" id="openWalletDirectly" href="${esc(directSaveUrl || 'https://wallet.google.com/')}" target="_blank" rel="noopener noreferrer" style="background:#1a73e8;border-color:#1a73e8;color:#fff;text-decoration:none;display:flex;align-items:center;justify-content:center;gap:8px;font-weight:600;padding:10px 14px">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M21 7.28V5c0-1.1-.9-2-2-2H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2v-2.28c.59-.35 1-.98 1-1.72V9c0-.74-.41-1.37-1-1.72zM20 9v6h-7V9h7zM5 5h14v2H5V5zm0 14V9h6v2H9c-.55 0-1 .45-1 1s.45 1 1 1h2v6H5z" fill="#fff"/></svg>
                <span>${directSaveUrl ? 'Add Directly to Google Wallet' : 'Open Google Wallet & Save Pass Card'}</span>
              </a>
              <button type="button" class="hk-btn block" id="autoTransferBtn" style="display:flex;align-items:center;justify-content:center;gap:8px">
                <i data-lucide="share-2"></i><span>Auto Transfer QR Pass</span>
              </button>
              <div style="display:flex;gap:8px">
                <a class="hk-btn sm block" id="transferWhatsApp" target="_blank" rel="noopener noreferrer" style="flex:1;text-decoration:none;display:flex;align-items:center;justify-content:center;gap:6px">
                  <i data-lucide="message-circle"></i>WhatsApp
                </a>
                <button type="button" class="hk-btn sm block" id="dlPassPng" style="flex:1;display:flex;align-items:center;justify-content:center;gap:6px">
                  <i data-lucide="download"></i>Download Pass
                </button>
              </div>
            </div>
          </div>
        </div>`;
        document.body.appendChild(modalEl);
        icons(modalEl);

        const close = () => modalEl.remove();
        modalEl.querySelector('#closeGwModal').onclick = close;
        modalEl.onclick = ev => { if(ev.target === modalEl) close(); };

        const passSummary = `Google Wallet Event Pass: ${h.title}\nAttendee: ${holderName} (${teamLabel})\nVenue: ${venueLabel}\nDate: ${C.fmtDT(h.startMs)}\nPass Token: ${chkPayload}`;

        modalEl.querySelector('#openWalletDirectly').onclick = () => {
          try {
            if(navigator.clipboard && navigator.clipboard.writeText){
              navigator.clipboard.writeText(passSummary).catch(() => {});
            }
          } catch {}
          if(!directSaveUrl){
            try {
              const a = document.createElement('a');
              a.href = walletCardUrl || qrUrl;
              a.download = `google-wallet-pass-${h.id}-${activePassKey}.png`;
              document.body.appendChild(a);
              a.click();
              a.remove();
            } catch {}
          }
          toast(directSaveUrl ? 'Opening Google Wallet pass save link…' : 'Pass PNG downloaded — tap Add → Photo in Google Wallet.', 'success');
        };

        modalEl.querySelector('#autoTransferBtn').onclick = async () => {
          await autoTransferQrPass({ activePassKey, chkPayload, qrUrl: walletCardUrl || qrUrl });
        };

        const waText = `*${h.title} — Official Venue Check-In Pass*\n\nAttendee: ${holderName}\nTeam: ${teamLabel}\nEvent Date: ${C.fmtDT(h.startMs)}\nVenue: ${venueLabel}\n\n*Single-Use Pass Token:* \`${chkPayload}\`\n\nShow this QR at the venue check-in desk to unlock Next Round attendance!`;
        modalEl.querySelector('#transferWhatsApp').href = `https://wa.me/?text=${encodeURIComponent(waText)}`;

        modalEl.querySelector('#dlPassPng').onclick = () => {
          const a = document.createElement('a');
          a.href = walletCardUrl || qrUrl;
          a.download = `google-wallet-pass-${h.id}-${activePassKey}.png`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          toast('Digital pass card downloaded successfully!', 'success');
        };
      } catch(err) {
        toast(err?.message || 'Could not open Google Wallet pass.', 'error');
      } finally {
        if(gwBtn.tagName === 'BUTTON'){
          gwBtn.disabled = false;
          gwBtn.innerHTML = origHtml;
          icons(gwBtn);
        }
      }
      return;
    }
    const jp = e.target.closest('[data-jump]');
    if(jp){
      const el = $(jp.dataset.jump);
      if(el){
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if(jp.dataset.jump === '#certSection'){
          el.classList.add('hkc-focus-highlight');
          clearTimeout(highlightClearTimer);
          highlightClearTimer = setTimeout(() => el.classList.remove('hkc-focus-highlight'), 3200);
        }
      }
    }
  };

  function isEditingForm(){
    const activeTag = document.activeElement?.tagName;
    return editingSub || editingProto || ['INPUT', 'TEXTAREA'].includes(activeTag);
  }

  function syncLivePanelsInPlace(){
    const now = Date.now(), rounds = C.roundsOf(h), st = STATUS_TXT[reg.status] || STATUS_TXT.registered;
    const subCfg = C.normalizeSubmissionConfig(h.submission);
    const ideaDl = +(subCfg.ideaDeadlineMs || subCfg.deadlineMs || 0);
    const protoCfg = subCfg.prototype && typeof subCfg.prototype === 'object' ? subCfg.prototype : {};
    const logi = subCfg.logistics && typeof subCfg.logistics === 'object' ? subCfg.logistics : null;
    const winCfg = subCfg.winnerReveal && typeof subCfg.winnerReveal === 'object' ? subCfg.winnerReveal : {};
    const winnersList = Array.isArray(winCfg.winners) ? winCfg.winners : [];
    const winnersRevealed = !!(winCfg.announced && (!winCfg.revealAtMs || now >= winCfg.revealAtMs));
    const myWin = winnersRevealed ? winnersList.find(w => w.uid === rootUid || w.uid === S.user.uid) : null;
    const effectiveMyWin = myWin || (winnersRevealed && !winnersList.length && reg.status === 'selected' ? { place: 'Official Winner', uid: rootUid } : null);
    const protoSub = extractProto(sub);
    const isSubReviewed = !!(sub && sub.reviewStatus === 'reviewed');
    const subOpen = subCfg.open !== false && (!ideaDl || now <= ideaDl) && reg.status !== 'rejected';
    const curRound = rounds[reg.stage || 0]?.name || '';
    const appStatus = computeApplicationStatus({
      reg, sub, hasSubmission: subCfg.open !== false, att,
      protoOpen: !!protoCfg.open, protoSub, isWinner: !!effectiveMyWin,
      winPlace: effectiveMyWin?.place || '', winnersRevealed,
      winRevealAtMs: winCfg.revealAtMs || 0, meta, now
    });
    const nextStep = computeNextStep(now, rounds, subCfg, ideaDl, subOpen, isSubReviewed, protoCfg, protoSub, winCfg, winnersRevealed, effectiveMyWin, logi, appStatus);

    const apEl = $('#appProgressCard', view);
    if(apEl){
      const tmp = document.createElement('div');
      tmp.innerHTML = applicationStepperHtml({
        reg, sub, hasSubmission: subCfg.open !== false, att,
        isWinner: !!effectiveMyWin, winPlace: effectiveMyWin?.place || '', winnersRevealed,
        teamLabel: reg.teamMode === 'solo' ? `Solo · ${reg.name}` : `Team ${reg.teamName || reg.name}`,
        roundName: curRound || '', hostNote: reg.hostNote || ''
      });
      if(tmp.firstElementChild){
        apEl.replaceWith(tmp.firstElementChild);
        icons($('#appProgressCard', view));
      }
    }

    const nsEl = $('#nextStepCard', view);
    if(nsEl){
      const tmp = document.createElement('div');
      tmp.innerHTML = `<section class="hk-next-step ${esc(nextStep.tone)}" id="nextStepCard" aria-live="polite" aria-label="Next Round and Application Status">
        <div class="ns-ic"><i data-lucide="${nextStep.icon}"></i></div>
        <div class="ns-body">
          <div class="ns-eyebrow-row">
            <span class="ns-kicker"><span class="hk-live-dot" aria-hidden="true"></span>Next Round${nextStep.roundLabel ? ` · ${esc(nextStep.roundLabel)}` : ''}</span>
            <span class="hk-chip ${esc(appStatus.chipCls)}" data-live-app-status><i data-lucide="${appStatus.icon}"></i>${esc(appStatus.label)}</span>
          </div>
          <div class="ns-top"><b>${esc(nextStep.title)}</b></div>
          <p class="hk-sm hk-muted">${esc(nextStep.desc)}</p>
        </div>
        ${nextStep.cta ? `<div class="ns-cta">${nextStep.cta}</div>` : ''}
      </section>`;
      if(tmp.firstElementChild){
        nsEl.replaceWith(tmp.firstElementChild);
        icons($('#nextStepCard', view));
      }
    }

    const pgChip = $('[data-live-page-status]', view);
    if(pgChip){
      pgChip.className = `hk-chip ${winnersRevealed ? esc(appStatus.chipCls) : st[1]}`;
      pgChip.textContent = winnersRevealed ? appStatus.label : st[0];
    }
    return appStatus;
  }

  function applyLiveUpdate(){
    if(isEditingForm()) return syncLivePanelsInPlace();
    render();
    return null;
  }

  unsubReg = FS.onSnapshot(FS.doc(C.db, 'hkRegistrations', regDocId), snap => {
    if(!snap.exists() || cx.stale()) return;
    const live = snap.data();
    const statusChanged = live.status !== reg.status;
    const changed = statusChanged
      || (live.stage || 0) !== (reg.stage || 0)
      || (live.hostNote || '') !== (reg.hostNote || '')
      || (live.attendanceStatus || '') !== (reg.attendanceStatus || '')
      || (live.checkedInAtMs || 0) !== (reg.checkedInAtMs || 0)
      || JSON.stringify(live.checkedInMembers || {}) !== JSON.stringify(reg.checkedInMembers || {})
      || JSON.stringify(live.usedQrTokens || []) !== JSON.stringify(reg.usedQrTokens || [])
      || (live.teamCode || '') !== (reg.teamCode || '')
      || (live.leaderUid || live.uid || '') !== (reg.leaderUid || reg.uid || '')
      || JSON.stringify(live.members || []) !== JSON.stringify(reg.members || [])
      || JSON.stringify(live.memberUids || []) !== JSON.stringify(reg.memberUids || [])
      || (live.teamSize || 1) !== (reg.teamSize || 1);
    if(changed){
      const prevLeader = isLeader;
      reg = { ...reg, ...live };
      rootUid = C.regRootUid(reg, S.user.uid);
      leaderUid = C.regLeaderUid(reg, S.user.uid);
      isLeader = C.isRegLeader(reg, S.user.uid);
      const liveAppStatus = applyLiveUpdate();
      if(statusChanged){
        const lbl = liveAppStatus?.label || computeApplicationStatus({ reg, sub, hasSubmission: C.normalizeSubmissionConfig(h.submission).open !== false, att }).label;
        toast(`Next Round status updated: ${lbl}`, 'info');
      }
      if(!prevLeader && isLeader){
        toast('You are now the active Team Leader!', 'info');
      }
      if(live.status === 'selected'){
        HC.fetchMyHackathonCerts(S.user.uid).then(all => {
          if(cx.stale()) return;
          const sorted = sortCerts(all);
          if(sorted.length !== myCerts.length){ myCerts = sorted; if(!isEditingForm()) render(); }
        }).catch(() => {});
      }
    }
  }, () => {});

  unsubHack = FS.onSnapshot(FS.doc(C.db, 'hkHackathons', hid), snap => {
    if(!snap.exists() || cx.stale()) return;
    const liveH = { id: snap.id, ...snap.data() };
    const keyOf = x => JSON.stringify({
      r: x?.rounds, st: x?.status,
      so: x?.submission?.open, dl: x?.submission?.deadlineMs, idl: x?.submission?.ideaDeadlineMs,
      rr: x?.submission?.reviewRevealMs, rm: x?.submission?.reviewRevealMode, rrk: x?.submission?.reviewRanks,
      p: x?.submission?.prototype, l: x?.submission?.logistics, w: x?.submission?.winnerReveal
    });
    if(keyOf(h) !== keyOf(liveH)){
      const prevRev = !!(h?.submission?.winnerReveal?.announced && (!h?.submission?.winnerReveal?.revealAtMs || Date.now() >= h.submission.winnerReveal.revealAtMs));
      h = liveH;
      const nowRev = !!(h?.submission?.winnerReveal?.announced && (!h?.submission?.winnerReveal?.revealAtMs || Date.now() >= h.submission.winnerReveal.revealAtMs));
      applyLiveUpdate();
      if(!prevRev && nowRev) toast('Official results published!', 'info');
    }
  }, () => {});

  unsubSub = FS.onSnapshot(FS.doc(C.db, 'hkSubmissions', `${hid}_${rootUid}`), snap => {
    if(cx.stale()) return;
    const liveSub = snap.exists() ? { id: snap.id, ...snap.data() } : null;
    const changed = (!liveSub !== !sub)
      || liveSub?.reviewStatus !== sub?.reviewStatus
      || liveSub?.score !== sub?.score
      || liveSub?.protoScore !== sub?.protoScore
      || Boolean(liveSub?.galleryConsent) !== Boolean(sub?.galleryConsent)
      || (liveSub?.feedback || '') !== (sub?.feedback || '')
      || (liveSub?.updatedAtMs || 0) !== (sub?.updatedAtMs || 0);
    if(changed){
      const becameFinal = liveSub?.reviewStatus === 'reviewed' && sub?.reviewStatus !== 'reviewed';
      sub = liveSub;
      if(becameFinal){
        editingSub = false;
        toast('Your project was Marked as Reviewed — editing is now disabled.', 'info');
        render();
      } else {
        applyLiveUpdate();
      }
    }
  }, () => {});

  unsubCerts = FS.onSnapshot(FS.query(FS.collection(C.db, 'hkCertificates'), FS.where('uid', '==', S.user.uid)), snap => {
    if(cx.stale()) return;
    const nextList = sortCerts(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    const keyOf = arr => JSON.stringify(arr.map(c => [c.id, c.status, c.updatedAtMs, c.rankTitle, c.eventDateLabel, c.certDownloadAtMs, c.certShareAtMs, c.certLinkedInAtMs]));
    if(keyOf(nextList) !== keyOf(myCerts)){
      const gotNew = nextList.length > myCerts.length;
      myCerts = nextList;
      if(selectedCertIdx >= myCerts.length) selectedCertIdx = 0;
      if(gotNew) toast('Your official Hackathon Certificate is ready!', 'success');
      applyLiveUpdate();
    }
  }, () => {});

  unsubTest = FS.onSnapshot(FS.doc(C.db, 'hkTests', hid), snap => {
    if(cx.stale()) return;
    const liveMeta = snap.exists() ? { id: snap.id, ...snap.data() } : null;
    const prevKey = JSON.stringify([meta?.title, meta?.startMs, meta?.endMs, meta?.resultRevealMs, meta?.revealMode, meta?.revealedRanks, meta?.durationMin, meta?.count, meta?.updatedAtMs]);
    const nextKey = JSON.stringify([liveMeta?.title, liveMeta?.startMs, liveMeta?.endMs, liveMeta?.resultRevealMs, liveMeta?.revealMode, liveMeta?.revealedRanks, liveMeta?.durationMin, liveMeta?.count, liveMeta?.updatedAtMs]);
    if(prevKey !== nextKey){
      meta = liveMeta;
      applyLiveUpdate();
    }
  }, () => {});

  unsubAtt = FS.onSnapshot(FS.doc(C.db, 'hkAttempts', `${hid}_${S.user.uid}`), snap => {
    if(cx.stale()) return;
    const liveAtt = snap.exists() ? snap.data() : null;
    const prevKey = JSON.stringify([att?.submittedAtMs, att?.score, att?.pendingGrade, att?.correctCount, att?.submitReason]);
    const nextKey = JSON.stringify([liveAtt?.submittedAtMs, liveAtt?.score, liveAtt?.pendingGrade, liveAtt?.correctCount, liveAtt?.submitReason]);
    if(prevKey !== nextKey){
      att = liveAtt;
      applyLiveUpdate();
    }
  }, () => {});

  if(reg.teamMode === 'team'){
    unsubReqs = C.watchLeaderTeamRequests(S.user.uid, list => {
      if(cx.stale()) return;
      const mine = (list || []).filter(rq => rq.hackathonId === hid && rq.status === 'pending');
      if(JSON.stringify(mine.map(x => x.id)) !== JSON.stringify(pendingJoinReqs.map(x => x.id))){
        pendingJoinReqs = mine;
        if(!isEditingForm()) render();
      }
    });
  }

  cx.S.cleanup = () => {
    stopTimer?.();
    clearTimeout(revealReloadTimer);
    clearTimeout(highlightClearTimer);
    unsubReg?.();
    unsubHack?.();
    unsubSub?.();
    unsubCerts?.();
    unsubTest?.();
    unsubAtt?.();
    unsubReqs?.();
    view.onclick = null;
    view.oninput = null;
  };
  render();
}

/* ---------- Modern Proctored Testing Platform Player ---------- */
async function runTest(cx, h, meta, done){
  const { view } = cx;
  const loadEl = view;
  const startBtn = $('[data-start]');
  const prevBtnHtml = startBtn ? startBtn.innerHTML : '';
  if(startBtn){ startBtn.disabled = true; startBtn.innerHTML = '<span class="hk-spin"></span> Starting test…'; }

  let t;
  try { t = await C.startTestSession(h.id, cx.S.user); }
  catch(e){
    if(startBtn){ startBtn.disabled = false; startBtn.innerHTML = prevBtnHtml || '<i data-lucide="play"></i>Start Test'; icons(); }
    return toast(e.message, 'error');
  }
  cx.S.cleanup?.();
  cx.S.cleanup = null;

  let cachedToken = '';
  const refreshToken = () => { C.auth?.currentUser?.getIdToken?.().then(tok => { if(tok) cachedToken = tok; }).catch(() => {}); };
  refreshToken();

  const endMs = C.toMs(t.endMs || meta?.endMs);
  const startedAtMs = C.toMs(t.startedAtMs) || Date.now();
  const limitMs = (+meta?.durationMin || 30) * 60000;
  const fallbackDeadline = endMs > 0 ? Math.min(startedAtMs + limitMs, endMs) : (startedAtMs + limitMs);
  const effectiveDeadline = C.toMs(t.deadlineMs) || fallbackDeadline;
  const revMs = C.toMs(t.resultRevealMs || meta?.resultRevealMs);

  const draftKey = `hk-test-draft-${h.id}_${cx.S.user.uid}`;
  const qs = t.questions || [];
  const totalMarks = qs.reduce((s, q) => s + (+q.marks || 1), 0) || meta?.total || 0;
  let ans = {};
  const flags = new Set();
  let i = 0, timer = 0, backupTimer = 0, over = false, submittedOk = false, keepaliveSent = false, warnings = 0, warnModal = null, lastViolationAt = 0, stopFinalCd = null, revReloadTimer = 0;

  try {
    const saved = JSON.parse(localStorage.getItem(draftKey) || 'null');
    if(saved && typeof saved === 'object'){
      const loadedAns = saved.answers && typeof saved.answers === 'object' ? saved.answers : saved;
      Object.entries(loadedAns).forEach(([k, v]) => {
        if(Number.isInteger(v) || (Array.isArray(v) && v.length) || (typeof v === 'string' && v.trim() !== '') || (typeof v === 'number' && Number.isFinite(v))){
          ans[k] = v;
        }
      });
      if(Array.isArray(saved.flags)) saved.flags.forEach(fid => { if(fid) flags.add(String(fid)); });
      if(Number.isInteger(saved.i) && saved.i >= 0 && saved.i < qs.length) i = saved.i;
    }
  } catch {}

  const isAnswered = q => {
    if(!q) return false;
    const v = ans[q.id];
    if(v === undefined || v === null) return false;
    if((q.type || 'mcq') === 'msq') return Array.isArray(v) && v.length > 0;
    if(q.type === 'integer' || q.type === 'short') return String(v).trim() !== '';
    return Number.isInteger(v);
  };

  const left = () => Math.max(0, Math.floor((effectiveDeadline - Date.now()) / 1000));
  const fmt = s => {
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    const p = n => String(n).padStart(2, '0');
    return hrs > 0 ? `${p(hrs)}:${p(mins)}:${p(secs)}` : `${p(mins)}:${p(secs)}`;
  };
  const flashSavedState = () => {
    const el = $('#draftSavedState');
    if(!el) return;
    el.textContent = 'Progress saved';
    el.classList.add('saved');
  };
  const saveDraft = () => {
    try {
      localStorage.setItem(draftKey, JSON.stringify({
        answers: ans,
        flags: [...flags],
        i,
        savedAtMs: Date.now(),
        deadlineMs: effectiveDeadline
      }));
      flashSavedState();
    } catch {}
  };

  // Build crisp Two-Zone Assessment Platform Workspace
  loadEl.innerHTML = `<div class="hk-view hk-exam">
    <header class="hk-exam-bar">
      <div class="ex-bar-left">
        <strong class="ex-title">${esc(t.title || 'Screening Test')}</strong>
        <div class="ex-meta">
          <span id="qProg">Question 1 of ${qs.length}</span>
          <span aria-hidden="true">&middot;</span>
          <span>${totalMarks} Marks</span>
          <span aria-hidden="true">&middot;</span>
          <span class="ex-save-lbl" id="draftSavedState">Auto-saving</span>
        </div>
      </div>
      <div class="ex-bar-right">
        <div class="hk-exam-timer" id="tleftWrap" title="Remaining time">
          <i data-lucide="clock"></i>
          <span id="tleft">${fmt(left())}</span>
        </div>
        <button type="button" class="hk-btn sm primary" data-finish><i data-lucide="send"></i><span>Submit Test</span></button>
      </div>
      <div class="hk-exam-prog" aria-hidden="true"><i id="qBar" style="width:0%"></i></div>
    </header>

    <div class="hk-exam-grid">
      <section class="hk-exam-stage" aria-label="Question workspace">
        <div id="qBox"></div>
        <footer class="hk-exam-foot">
          <div class="ef-left">
            <button type="button" class="hk-btn sm" data-prev disabled><i data-lucide="arrow-left"></i><span>Previous</span></button>
            <button type="button" class="hk-btn sm ghost" data-clear>Clear</button>
          </div>
          <div class="ef-right">
            <button type="button" class="hk-btn sm" data-flagnext><i data-lucide="bookmark"></i><span>Flag &amp; Next</span></button>
            <button type="button" class="hk-btn sm primary" data-next><span>Save &amp; Next</span><i data-lucide="arrow-right"></i></button>
          </div>
        </footer>
      </section>

      <aside class="hk-exam-nav" aria-label="Question navigator">
        <div class="en-head">
          <h4>Question Navigator</h4>
          <div class="en-stats" id="ansSummary">0/${qs.length} Answered</div>
        </div>
        <div class="hk-qgrid" id="qPal">${qs.map((q, idx) => `<button type="button" class="hk-qtile ${idx === i ? 'cur' : ''} ${isAnswered(q) ? 'ans' : ''} ${flags.has(q.id) ? 'flag' : ''}" data-qidx="${idx}" aria-label="Question ${idx + 1}">${idx + 1}</button>`).join('')}</div>
        <div class="hk-qlegend" aria-hidden="true">
          <span><i class="lg cur"></i>Current</span>
          <span><i class="lg ans"></i>Answered</span>
          <span><i class="lg flag"></i>Flagged</span>
          <span><i class="lg"></i>Unanswered</span>
        </div>
        <div class="en-rules">
          ${endMs > 0 ? `<div class="en-rule-row"><span>Window closes</span><b>${C.fmtDT(endMs)}</b></div>` : ''}
          <div class="en-rule-row"><span>Result reveal</span><b>${revMs > 0 ? C.fmtDT(revMs) : 'Immediate'}</b></div>
          <p class="en-guard-txt" id="warnPill"><i data-lucide="shield-alert"></i><span>Leaving this tab, closing the window, or reaching 00:00 auto-submits and opens your Result Reveal window.</span></p>
        </div>
      </aside>
    </div>
  </div>`;
  icons(view);
  try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch {}

  const qBox = $('#qBox', view), qProg = $('#qProg', view), ansSummaryEl = $('#ansSummary', view);
  const qBar = $('#qBar', view), qPal = $('#qPal', view), warnPill = $('#warnPill', view);
  const prevBtn = $('[data-prev]', view), nextBtn = $('[data-next]', view), flagNextBtn = $('[data-flagnext]', view);

  const updateCounts = () => {
    const answered = qs.filter(isAnswered).length;
    const flagged = qs.filter(q => flags.has(q.id)).length;
    const unanswered = Math.max(0, qs.length - answered);
    if(ansSummaryEl){
      ansSummaryEl.textContent = `${answered} Answered · ${unanswered} Left${flagged ? ` · ${flagged} Flagged` : ''}`;
    }
    if(qBar){
      const pct = qs.length ? Math.round((answered / qs.length) * 100) : 0;
      qBar.style.width = `${pct}%`;
    }
  };

  const syncTile = idx => {
    const dot = qPal?.children[idx];
    const q = qs[idx];
    if(!dot || !q) return;
    dot.classList.toggle('cur', idx === i);
    dot.classList.toggle('ans', isAnswered(q));
    dot.classList.toggle('flag', flags.has(q.id));
  };

  const renderQuestion = () => {
    const q = qs[i];
    if(!q || !qBox) return;
    const qType = q.type || 'mcq';
    const isFlagged = flags.has(q.id);
    qProg.textContent = `Question ${i + 1} of ${qs.length}`;
    updateCounts();

    for(let idx = 0; idx < qs.length; idx++) syncTile(idx);

    let inputArea = '';
    if(qType === 'integer'){
      inputArea = `<div class="hk-field" style="margin-top:8px">
        <label class="hk-xs hk-muted" for="qTxtAns">Enter exact integer or numerical value</label>
        <input class="hk-input hk-test-txtin" id="qTxtAns" data-txtans="integer" type="text" inputmode="decimal" autocomplete="off" placeholder="e.g. 42, -5, or 3.14" value="${esc(ans[q.id] ?? '')}">
      </div>`;
    } else if(qType === 'short'){
      inputArea = `<div class="hk-field" style="margin-top:8px">
        <label class="hk-xs hk-muted" for="qTxtAns">Type your short answer (case-insensitive)</label>
        <input class="hk-input hk-test-txtin" id="qTxtAns" data-txtans="short" type="text" autocomplete="off" placeholder="Enter your concise answer…" value="${esc(ans[q.id] ?? '')}">
      </div>`;
    } else if(qType === 'msq'){
      const picked = new Set((Array.isArray(ans[q.id]) ? ans[q.id] : []).map(Number));
      inputArea = `<div class="hk-xs hk-muted" style="margin-bottom:10px">Select all correct options (keys 1–${(q.options || []).length}):</div>
        <div class="hk-exam-opts">${(q.options || []).map((o, k) => `<button type="button" class="hk-exam-opt msq ${picked.has(k) ? 'on' : ''}" data-mk="${k}"><span class="opt-key">${picked.has(k) ? '✓' : String.fromCharCode(65 + k)}</span><div class="opt-txt">${esc(o)}</div><span class="opt-num">${k + 1}</span></button>`).join('')}</div>`;
    } else {
      inputArea = `<div class="hk-exam-opts">${(q.options || []).map((o, k) => `<button type="button" class="hk-exam-opt ${ans[q.id] === k ? 'on' : ''}" data-k="${k}"><span class="opt-key">${String.fromCharCode(65 + k)}</span><div class="opt-txt">${esc(o)}</div><span class="opt-num">${k + 1}</span></button>`).join('')}</div>`;
    }

    qBox.innerHTML = `<div class="ex-stage-head">
        <div class="ex-qmeta">
          <strong>Question ${String(i + 1).padStart(2, '0')}</strong>
          <span aria-hidden="true">&middot;</span>
          <span>${esc(C.testQTypeLabel(qType))}</span>
          <span aria-hidden="true">&middot;</span>
          <span>${q.marks} Mark${q.marks > 1 ? 's' : ''}</span>
        </div>
        <button type="button" class="hk-btn sm ${isFlagged ? 'gold' : 'ghost'}" data-flag aria-pressed="${isFlagged}">
          <i data-lucide="bookmark"></i>
          <span>${isFlagged ? 'Flagged' : 'Mark for Review'}</span>
        </button>
      </div>
      <h3 class="ex-q-text">${esc(q.text)}</h3>
      ${inputArea}`;
    icons(qBox);

    prevBtn.disabled = i <= 0;
    if(flagNextBtn) flagNextBtn.disabled = i >= qs.length - 1;
    if(i >= qs.length - 1){
      nextBtn.className = 'hk-btn sm gold';
      nextBtn.dataset.finish = '1';
      nextBtn.removeAttribute('data-next');
      nextBtn.innerHTML = '<span>Submit Test</span><i data-lucide="check"></i>';
    } else {
      nextBtn.className = 'hk-btn sm primary';
      nextBtn.dataset.next = '1';
      nextBtn.removeAttribute('data-finish');
      nextBtn.innerHTML = '<span>Save &amp; Next</span><i data-lucide="arrow-right"></i>';
    }
    icons(nextBtn);
  };

  const timeExpiryReason = () => (endMs > 0 && Date.now() >= endMs) ? 'window_closed' : 'time_up';

  const removePageHide = () => window.removeEventListener('pagehide', onPageHide);
  const teardownListeners = (keepPageHide = false) => {
    clearInterval(timer);
    clearInterval(backupTimer);
    clearTimeout(revReloadTimer);
    document.removeEventListener('visibilitychange', onVis);
    if(!keepPageHide) removePageHide();
    window.removeEventListener('popstate', onPop);
    window.removeEventListener('hashchange', onHash);
    window.removeEventListener('beforeunload', onBeforeUnload);
    window.removeEventListener('keydown', onKey);
    warnModal?.close?.();
    warnModal = null;
  };

  const renderFinalizedView = ({ reason, result, errMsg, revAtMs, submittedAtMs, answeredCount }) => {
    const now = Date.now();
    const hidePts = revAtMs > 0 && now < revAtMs;
    const isWindow = reason === 'window_closed';
    const isTime = reason === 'time_up';
    const isTab = reason === 'tab_switch';
    const statusLabel = isWindow
      ? 'Auto-Submitted · Test Window Closed'
      : isTime
        ? 'Auto-Submitted · Time Limit Expired'
        : isTab
          ? 'Auto-Submitted · Window / Tab Left'
          : 'Submitted · Completed';
    const badgeCls = isTab ? 'bad' : (isWindow || isTime) ? 'gold' : '';
    const headline = isWindow
      ? 'Test window closed — redirected to Result Reveal'
      : isTime
        ? 'Time limit reached — redirected to Result Reveal'
        : isTab
          ? 'Test auto-submitted — Result Reveal window'
          : 'Test saved and finalized';

    const revealSection = revAtMs > 0
      ? (hidePts
          ? `<div class="hk-countdown gold" style="margin-top:14px"><i data-lucide="clock"></i><span>Result Reveal Window opens ${C.fmtDT(revAtMs)}</span><span class="tval" data-cd="${revAtMs}">${C.countdownText(revAtMs, now)}</span></div>
             <p class="hk-xs hk-muted" style="margin:8px 0 0">Your attempt is securely locked. Scores will reveal automatically here as soon as the countdown finishes.</p>`
          : `<div class="hk-msg ok" style="margin-top:14px"><i data-lucide="sparkles"></i><span>Result Reveal Window is open (scheduled ${C.fmtDT(revAtMs)}).</span></div>`)
      : `<div class="hk-msg ok" style="margin-top:14px"><i data-lucide="sparkles"></i><span>Result Reveal Window: Immediate (${C.fmtDT(submittedAtMs)})</span></div>`;

    const hasNumericScore = result && typeof result.score === 'number' && !result.pendingGrade;
    const scoreSection = hidePts
      ? ''
      : hasNumericScore
        ? `<div class="hk-test-scorebox" style="margin-top:14px">
            <div class="ts-main">
              <small class="hk-eyebrow">Your Final Score</small>
              <b>${result.score} <small>/ ${result.total} pts (${result.total ? Math.round((result.score / result.total) * 100) : 0}%)</small></b>
            </div>
          </div>`
        : result?.pendingGrade
          ? `<div class="hk-msg warn" style="margin-top:14px"><i data-lucide="hourglass"></i><span>Submission saved! Your score will appear here once verified by the organiser.</span></div>`
          : '';

    view.innerHTML = `<div class="hk-view hk-result-win">
      <section class="hk-card-s hk-dcard hk-test-final">
        <div class="td-head">
          <span class="hk-chip ${badgeCls}"><i data-lucide="${isWindow ? 'timer-off' : isTime ? 'timer' : isTab ? 'log-out' : 'circle-check'}"></i>${statusLabel}</span>
          <span class="hk-xs hk-muted">${C.fmtDT(submittedAtMs)}</span>
        </div>
        <h2 style="margin:12px 0 4px;font-size:1.3rem">${headline}</h2>
        <p class="hk-sm hk-muted">${esc(t.title || 'Screening Test')}</p>
        <div class="hk-kv-grid" style="margin-top:14px">
          <div class="hk-kv-item"><small>Answers Finalized</small><b>${answeredCount} / ${qs.length} Questions</b></div>
          <div class="hk-kv-item"><small>Total Marks</small><b>${totalMarks} Marks</b></div>
          <div class="hk-kv-item"><small>Result Reveal Time</small><b>${revAtMs > 0 ? C.fmtDT(revAtMs) : 'Immediate'}</b></div>
        </div>
        ${errMsg ? `<div class="hk-msg err" style="margin-top:12px"><i data-lucide="wifi-off"></i><span>${esc(errMsg)}</span></div>` : ''}
        ${revealSection}
        ${scoreSection}
        <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:flex-end;margin-top:18px">
          ${errMsg ? `<button type="button" class="hk-btn sm primary" id="retrySubBtn"><i data-lucide="refresh-cw"></i>Retry Finalize Submission</button>` : ''}
          <button type="button" class="hk-btn sm ${errMsg ? '' : 'primary'}" id="testDoneBtn"><i data-lucide="layout-dashboard"></i>Back to Hackathon Dashboard</button>
        </div>
      </section>
    </div>`;
    icons(view);
    try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch {}
    stopFinalCd?.();
    stopFinalCd = startCountdowns(view);

    clearTimeout(revReloadTimer);
    if(hidePts && revAtMs > now){
      const waitMs = Math.min((revAtMs - now) + 600, 3600000);
      revReloadTimer = setTimeout(async () => {
        if(!$('#testDoneBtn', view)) return;
        let freshRes = result;
        if(Date.now() >= revAtMs){
          const freshAtt = await C.myAttempt(h.id, cx.S.user.uid).catch(() => null);
          if(freshAtt && freshAtt.submittedAtMs) freshRes = { score: freshAtt.score, total: freshAtt.total, pendingGrade: freshAtt.pendingGrade };
        }
        renderFinalizedView({ reason, result: freshRes, errMsg, revAtMs, submittedAtMs, answeredCount });
      }, waitMs);
    }

    $('#retrySubBtn', view)?.addEventListener('click', () => {
      over = false;
      finish(true, reason);
    });
    $('#testDoneBtn', view)?.addEventListener('click', () => {
      clearTimeout(revReloadTimer);
      stopFinalCd?.();
      view.onclick = null;
      view.oninput = null;
      try { history.replaceState(null, '', `#/my/${h.id}`); } catch {}
      done();
    });
  };

  const finish = async (auto, reason = 'manual') => {
    if(over) return;
    over = true;
    saveDraft();
    teardownListeners(true);

    const answeredCount = qs.filter(isAnswered).length;
    const submittingMsg = reason === 'window_closed'
      ? 'Test window closed — submitting answers & opening Result Reveal…'
      : reason === 'time_up'
        ? 'Time expired — submitting answers & opening Result Reveal…'
        : reason === 'tab_switch'
          ? 'Session ended — submitting answers & opening Result Reveal…'
          : 'Saving answers & opening Result Reveal window…';

    view.innerHTML = `<div class="hk-view hk-result-win"><div class="hk-card-s" style="text-align:center;padding:40px"><span class="hk-spin" style="margin:0 auto 12px;display:block"></span><b>${submittingMsg}</b><p class="hk-sm hk-muted" style="margin-top:6px">Finalizing responses securely and loading result reveal time.</p></div></div>`;
    try { history.replaceState({ hkResult: h.id }, '', `#/my/${h.id}/result`); } catch {}

    try {
      const r = await C.submitTestSession({
        hackathonId: h.id,
        answers: ans,
        tabSwitches: reason === 'tab_switch' ? Math.max(1, warnings) : warnings,
        submitReason: reason
      }, cx.S.user);
      submittedOk = true;
      removePageHide();
      try { localStorage.removeItem(draftKey); } catch {}
      const submittedAtMs = Date.now();
      const hidePts = revMs > 0 && submittedAtMs < revMs;
      const prefix = reason === 'window_closed'
        ? 'Window closed — auto-submitted! '
        : reason === 'time_up'
          ? 'Time up — auto-submitted! '
          : reason === 'tab_switch'
            ? 'Auto-submitted! '
            : 'Test submitted! ';
      toast(hidePts ? `${prefix}Results reveal on ${C.fmtDT(revMs)}.` : r?.pendingGrade ? `${prefix}Saved for score verification.` : `${prefix}Score ${r.score} / ${r.total}`);
      renderFinalizedView({ reason, result: r, revAtMs: revMs, submittedAtMs, answeredCount });
    } catch(e){
      const msg = String(e?.message || 'Submission could not complete.');
      if(/already submitted/i.test(msg)){
        submittedOk = true;
        removePageHide();
        try { localStorage.removeItem(draftKey); } catch {}
        const freshAtt = await C.myAttempt(h.id, cx.S.user.uid).catch(() => null);
        renderFinalizedView({ reason, result: freshAtt ? { score: freshAtt.score, total: freshAtt.total, pendingGrade: freshAtt.pendingGrade } : null, revAtMs: revMs, submittedAtMs: freshAtt?.submittedAtMs || Date.now(), answeredCount });
        return;
      }
      toast(msg, 'error');
      renderFinalizedView({
        reason,
        result: null,
        errMsg: `${msg} Your ${answeredCount} answer(s) remain saved on this device — tap Retry below.`,
        revAtMs: revMs,
        submittedAtMs: Date.now(),
        answeredCount
      });
    }
  };

  const triggerBackGuard = () => {
    if(over) return;
    const nowMs = Date.now();
    if(nowMs - lastViolationAt < 900) return;
    lastViolationAt = nowMs;
    warnings++;
    saveDraft();
    if(warnPill) warnPill.classList.add('is-warn');

    if(warnings >= 2){
      finish(true, 'tab_switch');
      return;
    }
    if(!warnModal){
      warnModal = C.modal('Confirm Exit or Return to Test', `<div class="hk-stack">
        <div class="hk-msg err"><i data-lucide="shield-alert"></i><span><b>Navigation blocked.</b> Leaving the test automatically submits your answers and opens the Result Reveal window.</span></div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:flex-end">
          <button type="button" class="hk-btn danger sm" id="wAutoSub">Submit &amp; View Result Window</button>
          <button type="button" class="hk-btn primary sm" id="wResume">Return to Test</button>
        </div>
      </div>`, {
        onMount(b, close){
          $('#wResume', b).onclick = () => { close(); warnModal = null; };
          $('#wAutoSub', b).onclick = () => { close(); warnModal = null; finish(true, 'tab_switch'); };
        }
      });
    }
  };

  try { history.pushState({ hkTest: h.id }, '', location.href); } catch {}
  const onPop = () => {
    if(over) return;
    try { history.pushState({ hkTest: h.id }, '', location.href); } catch {}
    triggerBackGuard();
  };
  const onHash = () => {
    if(over) return;
    if(!location.hash.includes(h.id)){
      try { history.replaceState({ hkTest: h.id }, '', `#/my/${h.id}`); } catch {}
    }
    triggerBackGuard();
  };
  const onVis = () => {
    if(over) return;
    if(document.hidden || document.visibilityState === 'hidden'){
      warnings++;
      saveDraft();
      finish(true, left() <= 0 ? timeExpiryReason() : 'tab_switch');
    } else if(left() <= 0){
      saveDraft();
      finish(true, timeExpiryReason());
    }
  };
  const onPageHide = () => {
    if(!submittedOk && !keepaliveSent && !t.fallback){
      keepaliveSent = true;
      C.submitTestKeepalive({
        hackathonId: h.id,
        answers: ans,
        tabSwitches: Math.max(1, warnings),
        submitReason: left() <= 0 ? timeExpiryReason() : 'tab_switch'
      }, cachedToken);
    }
    if(over) return;
    warnings++;
    saveDraft();
    finish(true, left() <= 0 ? timeExpiryReason() : 'tab_switch');
  };
  const onBeforeUnload = () => {
    if(!over) saveDraft();
  };

  const toggleFlag = () => {
    const q = qs[i];
    if(!q) return;
    if(flags.has(q.id)) flags.delete(q.id);
    else flags.add(q.id);
    saveDraft();
    const btn = $('[data-flag]', qBox);
    if(btn){
      const on = flags.has(q.id);
      btn.className = `hk-btn sm ${on ? 'gold' : 'ghost'}`;
      btn.setAttribute('aria-pressed', String(on));
      btn.innerHTML = `<i data-lucide="bookmark"></i><span>${on ? 'Flagged' : 'Mark for Review'}</span>`;
      icons(btn);
    }
    syncTile(i);
    updateCounts();
  };

  const onKey = e => {
    if(over || warnModal || document.querySelector('.hk-modal-b')) return;
    const tag = document.activeElement?.tagName;
    if(['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
    if(e.key === 'ArrowLeft' && i > 0){
      e.preventDefault(); i--; saveDraft(); renderQuestion();
    } else if(e.key === 'ArrowRight' && i < qs.length - 1){
      e.preventDefault(); i++; saveDraft(); renderQuestion();
    } else if(e.key === 'f' || e.key === 'F'){
      e.preventDefault(); toggleFlag();
    } else if(/^[1-6]$/.test(e.key)){
      const k = Number(e.key) - 1;
      const optBtn = $(`[data-k="${k}"], [data-mk="${k}"]`, qBox);
      if(optBtn){ e.preventDefault(); optBtn.click(); }
    }
  };

  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('popstate', onPop);
  window.addEventListener('hashchange', onHash);
  window.addEventListener('beforeunload', onBeforeUnload);
  window.addEventListener('keydown', onKey);

  view.oninput = e => {
    if(over) return;
    const inp = e.target.closest('[data-txtans]');
    if(!inp) return;
    const q = qs[i];
    if(!q) return;
    const val = inp.value;
    if(val.trim() === '') delete ans[q.id];
    else ans[q.id] = val;
    saveDraft();
    syncTile(i);
    updateCounts();
  };

  view.onclick = e => {
    if(over) return;
    const o = e.target.closest('[data-k]');
    if(o){
      const k = +o.dataset.k;
      const q = qs[i];
      ans[q.id] = k;
      saveDraft();
      $$('.hk-exam-opt', qBox).forEach(btn => btn.classList.toggle('on', +btn.dataset.k === k));
      syncTile(i);
      updateCounts();
      return;
    }
    const mo = e.target.closest('[data-mk]');
    if(mo){
      const k = +mo.dataset.mk;
      const q = qs[i];
      const set = new Set((Array.isArray(ans[q.id]) ? ans[q.id] : []).map(Number));
      if(set.has(k)) set.delete(k);
      else set.add(k);
      const next = [...set].sort((a, b) => a - b);
      if(next.length) ans[q.id] = next;
      else delete ans[q.id];
      saveDraft();
      $$('.hk-exam-opt', qBox).forEach(btn => {
        const idx = +btn.dataset.mk;
        const on = set.has(idx);
        btn.classList.toggle('on', on);
        const badge = btn.querySelector('.opt-key');
        if(badge) badge.textContent = on ? '✓' : String.fromCharCode(65 + idx);
      });
      syncTile(i);
      updateCounts();
      return;
    }
    if(e.target.closest('[data-flag]')){
      toggleFlag();
      return;
    }
    if(e.target.closest('[data-flagnext]')){
      const q = qs[i];
      if(q && !flags.has(q.id)) flags.add(q.id);
      if(i < qs.length - 1) i++;
      saveDraft();
      renderQuestion();
      return;
    }
    const qd = e.target.closest('[data-qidx]');
    if(qd){
      i = +qd.dataset.qidx;
      saveDraft();
      renderQuestion();
      return;
    }
    if(e.target.closest('[data-clear]')){
      delete ans[qs[i].id];
      saveDraft();
      const txt = $('[data-txtans]', qBox);
      if(txt) txt.value = '';
      $$('.hk-exam-opt', qBox).forEach(btn => {
        btn.classList.remove('on');
        if(btn.dataset.mk != null){
          const badge = btn.querySelector('.opt-key');
          if(badge) badge.textContent = String.fromCharCode(65 + +btn.dataset.mk);
        }
      });
      syncTile(i);
      updateCounts();
      return;
    }
    if(e.target.closest('[data-prev]') && i > 0){ i--; saveDraft(); renderQuestion(); return; }
    if(e.target.closest('[data-finish]')){
      const un = qs.filter(q => !isAnswered(q)).length;
      const fl = qs.filter(q => flags.has(q.id)).length;
      if(!un && !fl){ finish(false, 'manual'); return; }
      C.modal('Submit Test?', `<div class="hk-stack">
        <p class="hk-sm">${un} question${un === 1 ? ' is' : 's are'} still unanswered${fl ? ` and ${fl} flagged for review` : ''} out of ${qs.length}. Are you sure you want to submit now?</p>
        <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap">
          <button type="button" class="hk-btn sm ghost" id="cfBack">Keep Answering</button>
          <button type="button" class="hk-btn sm gold" id="cfSub">Yes, Submit Test</button>
        </div>
      </div>`, {
        onMount(b, close){
          $('#cfBack', b).onclick = close;
          $('#cfSub', b).onclick = () => { close(); finish(false, 'manual'); };
        }
      });
      return;
    }
    if(e.target.closest('[data-next]') && i < qs.length - 1){ i++; saveDraft(); renderQuestion(); }
  };

  let lastTokenRefresh = Date.now();
  const updateTimerTick = () => {
    const s = left();
    const el = $('#tleft');
    const wrap = $('#tleftWrap');
    if(el) el.textContent = fmt(s);
    if(wrap){
      wrap.classList.toggle('warn', s <= 120 && s > 60);
      wrap.classList.toggle('low', s <= 60);
    }
    if(s <= 0) finish(true, timeExpiryReason());
  };

  timer = setInterval(updateTimerTick, 1000);
  backupTimer = setInterval(() => {
    if(!over) saveDraft();
    if(Date.now() - lastTokenRefresh > 15 * 60000){
      lastTokenRefresh = Date.now();
      refreshToken();
    }
  }, 5000);

  cx.S.cleanup = () => {
    if(!over){
      saveDraft();
      finish(true, left() <= 0 ? timeExpiryReason() : 'tab_switch');
    } else {
      teardownListeners();
      stopFinalCd?.();
    }
    view.onclick = null;
    view.oninput = null;
  };
  updateCounts();
  renderQuestion();
  updateTimerTick();
}
