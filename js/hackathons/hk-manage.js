// Organiser workspace for one hackathon: registrations, smart Mailer & Outreach, submissions, test, exports.
import * as C from './hk-core.js';
import * as M from './hk-mailer.js';
import * as HC from './hk-cert.js';
import { empty, statusBadge, applicationStepperHtml } from './hk-ui.js';

const { $, $$, esc, icons, toast, modal, FS } = C;
const STS = C.REG_STATUS;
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

export async function manage(cx, id){
  const { S, view } = cx;
  const h = await C.fetchOne(id, { fresh: true }); if(cx.stale()) return;
  if(!h || (!C.isHackHost(h, S.user) && !C.isStaff(S.site))){ view.innerHTML = `<div class="hk-view">${empty('search-x', 'Hackathon not found', 'You can only manage hackathons you host.', `<a class="hk-btn" href="${esc(cx.backHash || '#/host')}">Back to dashboard</a>`)}</div>`; return; }
  const hostUid = h.hostUid, rounds = C.roundsOf(h);
  let [regs, subs, atts, meta, keys, serverMailLogs, certs, ownerProfile, questionsList, judgeScores, attendanceLogs] = await Promise.all([
    C.hackathonRegistrations(id, hostUid),
    C.hackathonSubmissions(id, hostUid).catch(() => []),
    C.hackathonAttempts(id, hostUid).catch(() => []),
    C.getTestMeta(id),
    C.getTestKeys(id).catch(() => null),
    C.hackathonMailLogs(id, hostUid).catch(() => []),
    HC.fetchHackathonCerts(id).catch(() => []),
    cx.ownerProfile
      ? Promise.resolve(cx.ownerProfile)
      : (S.user?.uid === hostUid ? Promise.resolve(S.hk) : C.fetchParticipantProfile(hostUid).catch(() => null)),
    C.fetchQuestions(id).catch(() => []),
    C.hackathonJudgeScores(id, hostUid).catch(() => []),
    C.fetchAttendanceLogs(id).catch(() => [])
  ]);
  if(cx.stale()) return;
  if(meta && keys?.questions?.length){
    if(!Array.isArray(meta.questions) || !meta.questions.length){
      C.syncTestPublicQuestions(id, keys.questions).catch(() => {});
    }
    if(atts.some(a => a && a.submittedAtMs && (a.pendingGrade || a.score == null))){
      await C.gradePendingAttempts(keys, atts).catch(() => {});
    }
  }

  const org = {
    name: ownerProfile?.organiserName || ownerProfile?.displayName || S.hk?.organiserName || S.hk?.displayName || h.organiser?.name || S.site?.displayName || 'The organiser',
    designation: ownerProfile?.designation || S.hk?.designation || h.organiser?.designation || '',
    org: ownerProfile?.org || S.hk?.org || h.brandName || h.hostName || '',
    email: ownerProfile?.orgEmail || S.hk?.orgEmail || h.contactEmail || h.hostEmail || S.user?.email || '',
    phone: ownerProfile?.orgPhone || S.hk?.orgPhone || h.contactPhone || h.organiser?.phone || ''
  };
  const subOf = uid => subs.find(x => x.uid === uid), attOf = uid => atts.find(x => x.uid === uid), regOf = uid => regs.find(x => x.uid === uid);
  const protoCountOf = () => subs.filter(s => !!extractProto(s)).length;
  let subWeight = '50_50'; // '50_50' | '30_70' | '70_30'
  const evalMetrics = uid => {
    const reg = regOf(uid);
    const tMet = C.computeTeamTestMetrics(reg, atts, meta);
    const att = attOf(uid) || tMet.memberAtts[0] || null;
    const sub = subOf(uid);
    const proto = extractProto(sub);
    const subJudgeArr = sub ? judgeScores.filter(js => js.subId === sub.id) : [];
    const judgeAvg = subJudgeArr.length
      ? Math.round(subJudgeArr.reduce((sum, x) => sum + Number(x.weightedScore || 0), 0) / subJudgeArr.length)
      : null;
    const testScore = tMet.attemptedCount ? tMet.earned : null;
    const testTotal = tMet.attemptedCount ? tMet.poolMax : (meta?.total ?? 0);
    const testPct = tMet.equalizedPct;
    const subScore = sub?.score != null ? Number(sub.score) : null;
    const protoScore = sub?.protoScore != null
      ? Number(sub.protoScore)
      : (proto && judgeAvg != null ? judgeAvg : null);
    const [wtT, wtP] = subWeight === '70_30' ? [0.7, 0.3] : subWeight === '30_70' ? [0.3, 0.7] : [0.5, 0.5];
    let combined = -1;
    if(subScore != null && testPct != null) combined = Math.round((testPct * wtT) + (subScore * wtP));
    else if(subScore != null) combined = subScore;
    else if(testPct != null) combined = testPct;
    return { att, sub, proto, judgeArr: subJudgeArr, judgeAvg, protoScore, testScore, testTotal, testPct, tMet, subScore, combined };
  };
  const sel = new Set();
  const subSel = new Set(), testSel = new Set(), shortSel = new Set();
  const stagePlanInit = C.getHackathonStagePlan(h, meta, subs);
  const VALID_TABS = ['overview', 'regs', 'subs', 'test', 'shortlist', 'proto', 'winners', 'mail', 'certs', 'qa', 'judges', 'volunteers'];
  const mappedTab = ['review', 'subs'].includes(cx.initialTab)
    ? 'subs'
    : (cx.initialTab === 'next' ? 'proto' : cx.initialTab);
  const initT = VALID_TABS.includes(mappedTab) ? mappedTab : 'overview';
  let tab = initT, q = '', fs = '', fr = '', fa = '', regSort = 'recent', regView = 'cards';
  let subsView = 'leaderboard', subRankBy = 'combined';
  let subQ = '', subFilter = 'all', subSort = 'score_desc';
  let testQ = '', testFilter = 'attempted', testSort = 'score_desc';
  let shortQ = '', shortFilter = 'all', shortCrit = stagePlanInit.hasTest ? (stagePlanInit.hasSubs ? 'combined' : 'test') : 'project', shortTopN = 5;
  let protoQ = '', protoFilt = 'all';
  let winCriteria = stagePlanInit.finalCriteria || 'combined', winPool = 'qualified', winTopN = 3, winMailMode = 'email';
  let certMode = 'winners', certPartScope = 'all', certDateLabel = HC.defaultEventDateLabel(h);
  let certFilter = 'all', certSearch = '', certPartQ = '', editingSig = false;
  let qaReplyOpenId = '';
  let judgeNameDraft = '', judgeEmailDraft = '';
  let volNameDraft = '', volEmailDraft = '', volSearch = '';
  let rubricDraft = C.normalizeRubric(h.rubric).map(x => ({ ...x }));
  let winCountdownTimer = null;
  const certWinSel = new Set(), certPartSel = new Set(), certRankOverrides = new Map();
  let certWinInit = false;
  const ph = C.phase(h), roundName = i => rounds[i]?.name || (rounds.length ? 'Completed' : '—');
  const slug = (h.title || 'hackathon').replace(/[^\w]+/g, '-').toLowerCase();

  let localMail = M.loadLocalMailState(h.id);
  const getLogs = () => M.mergeMailLogs(serverMailLogs, localMail);

  // Persistent state for the Mailer tab
  const mailer = {
    kind: 'shortlisted',
    channel: 'platform', // 'platform' | 'gmail' | 'whatsapp'
    previewMode: 'email', // 'email' | 'whatsapp'
    roundName: rounds[0]?.name || '',
    scheduleText: '',
    meetLink: M.hackathonVenueText(h),
    customSubject: '',
    note: '',
    quickQ: '',
    recSearch: '',
    recKind: 'all',
    recChannel: 'all',
    showPaste: false,
    queue: [] // [{ qid, regId, uid, name, email, phone, teamName, status, channel, source, sent, sentCount }]
  };

  function defaultScheduleForKind(kind, rName){
    if(kind === 'test_reminder' && meta?.endMs){
      return `${meta.startMs ? C.fmtDT(meta.startMs) + ' to ' : 'Closes '}${C.fmtDT(meta.endMs)}`;
    }
    if(kind === 'submission_reminder' && h.submission?.deadlineMs){
      return `Before ${C.fmtDT(h.submission.deadlineMs)}`;
    }
    const rd = rounds.find(x => x.name === rName);
    if(rd?.startMs){
      return `${C.fmtDT(rd.startMs)}${rd.endMs ? ' – ' + C.fmtDT(rd.endMs) : ''}`;
    }
    return '';
  }

  async function markRegSentLocally(reg, kind, channel, mail, note, roundVal){
    const now = Date.now();
    if(reg){
      reg.lastMailAtMs = now;
      reg.lastMailKind = kind;
      reg.mailSent = { ...(reg.mailSent || {}), [kind]: true, [`${kind}AtMs`]: now };
    }
    localMail = M.recordLocalMailSent(h.id, {
      registrationId: reg?.id || '',
      to: reg?.email || '',
      toName: reg?.name || '',
      phone: reg?.phone || '',
      teamName: reg?.teamName || '',
      kind,
      roundName: roundVal || '',
      subject: mail.subject,
      body: mail.body,
      note: note || '',
      channel,
      byName: org.name,
      createdAtMs: now
    });
    if(reg && channel !== 'platform'){
      // Also push in-app notification & gracefully persist mailSent timestamp on registration
      if(reg.uid){
        C.notify({
          toUid: reg.uid,
          fromUid: S.user.uid,
          hackathonId: h.id,
          type: 'status',
          title: mail.subject,
          body: note ? note.slice(0, 160) : `${M.TPL_BY_KEY[kind]?.label || 'Update'} sent to your team.`
        }).catch(() => {});
      }
      C.updateRegistration(reg.id, {
        lastMailAtMs: now,
        lastMailKind: kind,
        mailSent: reg.mailSent
      }).catch(() => {});
    }
  }

  async function buildVenuePassAsset(regObj, { roundVal = '', meetLink = '' } = {}){
    const isReal = !!regObj?.id;
    const token = isReal
      ? C.qrPassToken(h, regObj, 'team')
      : C.qrPassToken(h, { id: 'preview-reg', uid: 'preview-uid', teamName: regObj?.teamName || 'Sample Team' }, 'team');
    const rawQr = await HC.makeQrDataUrl(token);
    const cardPng = await M.renderVenuePassCardPng(rawQr, {
      title: h.title,
      holderName: regObj?.name || 'Participant',
      teamLabel: regObj?.teamMode !== 'solo' && regObj?.teamName ? regObj.teamName : '',
      venueLabel: meetLink || M.hackathonVenueText(h),
      roundName: roundVal || rounds[regObj?.stage || 0]?.name || 'Next Round',
      qrToken: token
    });
    const emailPng = (cardPng && /^data:image\/png;base64,[A-Za-z0-9+/=]{20,220000}$/.test(cardPng)) ? cardPng : rawQr;
    const whoSlug = String(regObj?.teamName || regObj?.name || 'team').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'pass';
    return { token, rawQr, cardPng, emailPng, filename: `venue-qr-pass-${whoSlug}.png`, isReal };
  }

  async function sendOne(targetReg, opts){
    const { kind, note, roundVal, scheduleText, meetLink, customSubject, channel, winnerPlace, winnerPrize } = opts;
    const regObj = targetReg.reg || regs.find(x => x.id === targetReg.id || x.id === targetReg.regId) || targetReg;
    const winCfg = h.submission?.winnerReveal;
    const winEntry = winCfg?.announced && Array.isArray(winCfg.winners)
      ? winCfg.winners.find(w => (regObj.uid && w.uid === regObj.uid) || (regObj.id && w.regId === regObj.id))
      : null;
    const qrAsset = kind === 'venue_pass' && regObj?.id
      ? await buildVenuePassAsset(regObj, { roundVal, meetLink }).catch(() => null)
      : null;
    const mail = M.buildHackathonEmail(kind, {
      hackathon: h,
      hackathonId: h.id,
      reg: regObj,
      round: roundVal,
      note,
      scheduleText,
      meetLink,
      customSubject,
      qrToken: qrAsset?.token || '',
      winnerPlace: winnerPlace ?? winEntry?.place ?? '',
      winnerPrize: winnerPrize ?? winEntry?.prize ?? '',
      org,
      testMeta: meta,
      att: regObj.uid ? attOf(regObj.uid) : null,
      sub: regObj.uid ? subOf(regObj.uid) : null
    });

    if(channel === 'whatsapp'){
      const ph = regObj.phone || targetReg.phone || '';
      let qrCopied = false;
      if(qrAsset?.cardPng){
        qrCopied = await M.copyPngDataUrlToClipboard(qrAsset.cardPng).catch(() => false);
        M.downloadDataUrlPng(qrAsset.cardPng, qrAsset.filename);
      }
      if(!M.openWhatsAppClient(ph, mail.whatsappText)){
        throw new Error(`No valid 10-digit phone number for ${regObj.name || 'this participant'}.`);
      }
      await markRegSentLocally(regObj.id ? regObj : null, kind, 'whatsapp', mail, note, roundVal);
      if(!regObj.id){
        localMail = M.recordLocalMailSent(h.id, { to: '', toName: targetReg.name, phone: ph, kind, roundName: roundVal, subject: mail.subject, body: mail.body, note, channel: 'whatsapp', byName: org.name });
      }
      return { ok: true, mode: 'whatsapp', mail, qrAttached: !!qrAsset, qrCopied };
    }

    if(channel === 'gmail'){
      const em = regObj.email || targetReg.email || '';
      if(!em || !em.includes('@')) throw new Error(`No valid email address for ${regObj.name || 'this participant'}.`);
      let qrCopied = false;
      if(qrAsset?.cardPng){
        qrCopied = await M.copyPngDataUrlToClipboard(qrAsset.cardPng).catch(() => false);
        M.downloadDataUrlPng(qrAsset.cardPng, qrAsset.filename);
      }
      M.openMailClient(em, mail.subject, mail.body);
      await markRegSentLocally(regObj.id ? regObj : null, kind, 'gmail', mail, note, roundVal);
      if(!regObj.id){
        localMail = M.recordLocalMailSent(h.id, { to: em, toName: targetReg.name, phone: targetReg.phone || '', kind, roundName: roundVal, subject: mail.subject, body: mail.body, note, channel: 'gmail', byName: org.name });
      }
      return { ok: true, mode: 'gmail', mail, qrAttached: !!qrAsset, qrCopied };
    }

    // Platform auto-email via Cloud Function
    if(!regObj.id) throw new Error('Platform auto-email works for registered teams. Switch this external recipient to Gmail or WhatsApp.');
    await C.notifyTeam(
      regObj.id,
      kind,
      note,
      roundVal,
      {
        scheduleText,
        meetLink,
        customSubject,
        ...(qrAsset?.emailPng ? { qrToken: qrAsset.token, qrDataUrl: qrAsset.emailPng } : {})
      }
    );
    await markRegSentLocally(regObj, kind, 'platform', mail, note, roundVal);
    return { ok: true, mode: 'platform', mail, qrAttached: !!qrAsset };
  }

  const filtered = () => {
    const list = regs.filter(r => (!fs || r.status === fs)
      && (fr === '' || (r.stage || 0) === +fr)
      && (!fa
        || (fa === 'checked_in' && r.attendanceStatus === 'checked_in')
        || (fa === 'absent' && r.attendanceStatus !== 'checked_in')
        || (fa === 'shortlisted_checked_in' && ['shortlisted', 'selected'].includes(r.status) && r.attendanceStatus === 'checked_in')
        || (fa === 'shortlisted_not_checked_in' && ['shortlisted', 'selected'].includes(r.status) && r.attendanceStatus !== 'checked_in'))
      && (!q || [r.name, r.email, r.phone, r.college, r.teamName, r.teamCode || '', ...(r.members || []).map(m => m.name)].join(' ').toLowerCase().includes(q)));
    if(regSort === 'combined_desc') return [...list].sort((a, b) => evalMetrics(b.uid).combined - evalMetrics(a.uid).combined || (b.createdAtMs || 0) - (a.createdAtMs || 0));
    if(regSort === 'sub_desc') return [...list].sort((a, b) => (evalMetrics(b.uid).subScore ?? -1) - (evalMetrics(a.uid).subScore ?? -1) || (b.createdAtMs || 0) - (a.createdAtMs || 0));
    if(regSort === 'test_desc') return [...list].sort((a, b) => (evalMetrics(b.uid).testPct ?? -1) - (evalMetrics(a.uid).testPct ?? -1) || (b.createdAtMs || 0) - (a.createdAtMs || 0));
    if(regSort === 'name_asc') return [...list].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    return list;
  };
  const mailBtn = r => {
    const sent = M.isMailSent(r, null, localMail);
    const lastTs = M.lastMailTimestamp(r, null, localMail);
    const kindLbl = C.MAIL_KINDS[r.lastMailKind] || 'email';
    return sent
      ? `<button class="hk-mailbtn sent" data-mail="${esc(r.id)}" title="Sent: ${esc(kindLbl)}${lastTs ? ' · ' + C.ago(lastTs) : ''} (click to mail again)" aria-label="Mail sent"><i data-lucide="check-circle-2"></i><span>Sent</span></button>`
      : `<button class="hk-mailbtn" data-mail="${esc(r.id)}" title="Open smart email composer" aria-label="Notify team"><i data-lucide="mail"></i><span>Mail</span></button>`;
  };

  const isOfflineHack = () => C.hasOfflineMode(h);

  const row = (r, idx) => {
    const em = evalMetrics(r.uid), s = em.sub;
    const isCheckedIn = r.attendanceStatus === 'checked_in';
    const memsAll = C.regMembersList(r);
    const memMap = r.checkedInMembers && typeof r.checkedInMembers === 'object' ? r.checkedInMembers : {};
    const memDone = memsAll.filter(m => !!(memMap[m.key]?.checkedInAtMs)).length;
    const rankBadge = regSort !== 'recent' && regSort !== 'name_asc' && em.combined >= 0 ? `<span class="hk-rank ${idx < 3 ? 'top' + (idx + 1) : ''}">#${idx + 1}</span> ` : '';
    const offline = isOfflineHack();
    const canQrPass = offline && ['shortlisted', 'selected'].includes(r.status);
    return `<tr class="${sel.has(r.id) ? 'sel' : ''}">
    <td><input type="checkbox" data-sel="${esc(r.id)}" ${sel.has(r.id) ? 'checked' : ''} aria-label="Select ${esc(r.name)}"></td>
    <td>${rankBadge}<button type="button" data-prof="${esc(r.id)}" style="background:none;border:0;padding:0;text-align:left;font:inherit;color:inherit;cursor:pointer"><b style="text-decoration:underline;text-underline-offset:2px">${esc(r.name)}</b></button><div class="hk-xs hk-muted">${esc(r.email)} · ${esc(r.phone)}</div>${(isCheckedIn || memDone > 0) ? `<div style="margin-top:4px;display:flex;gap:4px;flex-wrap:wrap"><span class="hk-chip"><i data-lucide="check"></i>Checked in${memsAll.length > 1 ? ` (${memDone}/${memsAll.length} ✓)` : ''}${r.checkedInAtMs ? ' · ' + C.ago(r.checkedInAtMs) : ''}</span>${r.checkedInByName ? `<span class="hk-chip neutral">By ${esc(r.checkedInByName)}</span>` : ''}</div>` : ''}</td>
    <td>${r.teamMode === 'solo' ? '<span class="hk-chip neutral">Solo</span>' : `<b>${esc(r.teamName || 'Team')}</b><div class="hk-xs hk-muted">${memsAll.length} members${r.teamCode ? ` · Code ${esc(r.teamCode)}` : ''}</div>`}</td>
    <td>${esc(r.college)}<div class="hk-xs hk-muted">${esc(r.year || '')}</div></td>
    <td><select class="hk-select sm" data-stage="${esc(r.id)}" aria-label="Round">${(rounds.length ? rounds : [{ name: 'Registered' }]).map((x, i) => `<option value="${i}" ${(r.stage || 0) === i ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></td>
    <td><select class="hk-select sm" data-st="${esc(r.id)}" aria-label="Status">${STS.map(x => `<option ${x === r.status ? 'selected' : ''}>${x}</option>`).join('')}</select> ${canQrPass ? `<span class="hk-chip sm" title="Venue QR Pass Ready · Next Round QR"><i data-lucide="qr-code"></i>QR Ready</span>` : ''}</td>
    <td class="hk-xs">${s ? `<span class="hk-chip">${s.score != null ? 'Project ' + esc(s.score) : 'Submitted'}</span>` : '<span class="hk-muted">—</span>'}${em.testPct != null ? `<div class="hk-muted" style="margin-top:4px">Test ${em.testScore}/${em.testTotal} (${em.testPct}%)</div>` : ''}${em.protoScore != null ? `<div class="hk-muted" style="margin-top:2px">Proto ${em.protoScore}/100</div>` : ''}${em.combined >= 0 ? `<div style="margin-top:3px;font-weight:700;color:var(--hk-p)">Overall ${em.combined}%</div>` : ''}</td>
    <td class="act" style="text-align:right;white-space:nowrap">${offline ? `<button type="button" class="hk-btn sm ${isCheckedIn ? 'primary' : ''}" data-checkin="${esc(r.id)}" title="${isCheckedIn ? 'Mark absent' : 'Check in team'}"><i data-lucide="${isCheckedIn ? 'check-circle-2' : 'qr-code'}"></i>${isCheckedIn ? 'Checked in' : 'Check in'}</button> ` : ''}<button type="button" class="hk-btn sm" data-prof="${esc(r.id)}" title="View full applicant profile"><i data-lucide="user-round"></i>Profile</button> ${mailBtn(r)}</td></tr>`;
  };

  function renderUnifiedTeamCard(r, opts = {}){
    const em = opts.em || evalMetrics(r.uid);
    const rank = opts.rank || 0;
    const selSet = opts.selSet || sel;
    const cbAttr = opts.checkboxAttr || 'data-sel';
    const showShortActions = !!opts.showShortActions;
    const offline = isOfflineHack();
    const isCheckedIn = r.attendanceStatus === 'checked_in';
    const canQrPass = offline && ['shortlisted', 'selected'].includes(r.status);
    const memsAll = C.regMembersList(r);
    const memMap = r.checkedInMembers && typeof r.checkedInMembers === 'object' ? r.checkedInMembers : {};
    const memDone = memsAll.filter(m => !!(memMap[m.key]?.checkedInAtMs)).length;
    const isSolo = r.teamMode === 'solo' || memsAll.length <= 1;
    const isShort = r.status === 'shortlisted';
    const isFinal = r.status === 'selected';
    const isRej = r.status === 'rejected';
    const borderTone = isFinal
      ? 'border-color:color-mix(in srgb,var(--hk-gold) 52%,var(--hk-line))'
      : isShort
        ? 'border-color:color-mix(in srgb,#16a34a 45%,var(--hk-line))'
        : isRej
          ? 'border-color:color-mix(in srgb,#dc2626 42%,var(--hk-line))'
          : '';

    return `<div class="hk-hteam-card ${selSet.has(r.id) ? 'sel' : ''}" style="${borderTone}">
      <div class="hk-hteam-head">
        <div style="display:flex;align-items:flex-start;gap:10px;min-width:0;flex:1">
          <input type="checkbox" ${cbAttr}="${esc(r.id)}" ${selSet.has(r.id) ? 'checked' : ''} aria-label="Select ${esc(r.teamName || r.name)}" style="margin-top:4px">
          <div style="min-width:0">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              ${rank ? `<span class="hk-rank ${rank <= 3 ? 'top' + rank : ''}">#${rank}</span>` : ''}
              <button type="button" class="hk-rowlink" data-prof="${esc(r.id)}" style="font-size:1.02rem"><b>${esc(isSolo ? r.name : (r.teamName || r.name))}</b></button>
              <span class="hk-chip sm neutral">${isSolo ? 'Solo' : `Team · ${memsAll.length}`}</span>
              ${!isSolo && r.teamCode ? `<span class="hk-chip sm neutral" title="Private host invite code">Code ${esc(r.teamCode)}</span>` : ''}
              ${statusChipHtml(r.status)}
              ${canQrPass ? `<span class="hk-chip sm"><i data-lucide="qr-code"></i>QR Ready</span>` : ''}
            </div>
            <div class="hk-xs hk-muted" style="margin-top:3px">
              ${esc(r.college || '')}${r.year ? ` · ${esc(r.year)}` : ''}${em.sub?.title ? ` · Project: <b>${esc(em.sub.title)}</b>` : ''}
            </div>
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
          ${em.subScore != null ? `<span class="hk-chip">Project ${em.subScore}/100</span>` : (em.sub ? '<span class="hk-chip neutral">Submitted</span>' : '')}
          ${em.testPct != null ? `<span class="hk-chip sky" title="${em.tMet.attemptedCount}/${em.tMet.teamSize} attempted · Pool ${em.testTotal}">Test ${em.testScore}/${em.testTotal} (${em.testPct}%)</span>` : ''}
          ${em.protoScore != null ? `<span class="hk-chip gold">Proto ${em.protoScore}/100</span>` : ''}
          ${em.combined >= 0 ? `<span class="hk-chip p">Overall ${em.combined}%</span>` : ''}
          ${(isCheckedIn || memDone > 0) ? `<span class="hk-chip"><i data-lucide="check"></i>Checked in${memsAll.length > 1 ? ` ${memDone}/${memsAll.length}` : ''}</span>` : ''}
        </div>
      </div>

      <div class="hk-hteam-members">
        ${memsAll.map(m => {
          const mAtt = m.uid ? attOf(m.uid) : null;
          const mChecked = !!(memMap[m.key]?.checkedInAtMs);
          return `<div class="hk-hteam-mem ${m.isLeader ? 'leader' : ''}">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap">
              <b class="hk-sm">${m.isLeader ? '👑 ' : ''}${esc(m.name)}</b>
              <span class="hk-chip sm ${m.isLeader ? 'gold' : (m.verified ? '' : 'warn')}">${esc(m.isLeader ? 'Team Leader' : (m.verified ? 'Verified ✓' : 'Pending Join'))}</span>
            </div>
            <div class="hk-xs hk-muted">${esc(m.email || 'No email')}</div>
            <div class="hk-xs hk-muted">${esc([m.college, m.course, m.year].filter(Boolean).join(' · ') || '—')}</div>
            <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:2px">
              ${mAtt?.submittedAtMs ? `<span class="hk-chip sm sky">Test ${mAtt.score ?? 0}/${mAtt.total ?? meta?.total ?? 100}</span>` : ''}
              ${mChecked ? `<span class="hk-chip sm"><i data-lucide="check"></i>In</span>` : ''}
            </div>
          </div>`;
        }).join('')}
      </div>

      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding-top:4px;border-top:1px dashed var(--hk-line)">
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
          ${!showShortActions ? `
            ${rounds.length ? `<select class="hk-select sm" data-stage="${esc(r.id)}" style="width:auto" aria-label="Round">${rounds.map((x, i) => `<option value="${i}" ${(r.stage || 0) === i ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` : ''}
            <select class="hk-select sm" data-st="${esc(r.id)}" style="width:auto" aria-label="Status">${STS.map(x => `<option ${x === r.status ? 'selected' : ''}>${x}</option>`).join('')}</select>
          ` : `<span class="hk-xs hk-muted">Stage: <b>${esc(roundName(r.stage || 0))}</b></span>`}
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
          ${showShortActions ? (
            isFinal
              ? `<button type="button" class="hk-btn sm gold" data-unfinalist="${esc(r.id)}"><i data-lucide="award"></i>Finalist ✓</button>`
              : isShort
                ? `<button type="button" class="hk-btn sm" data-unshortlist="${esc(r.id)}"><i data-lucide="check-circle-2"></i>Shortlisted ✓</button><button type="button" class="hk-btn sm danger" data-rejectteam="${esc(r.id)}">Reject</button>`
                : isRej
                  ? `<button type="button" class="hk-btn sm primary" data-shortlist="${esc(r.id)}"><i data-lucide="sparkles"></i>Restore &amp; Shortlist</button>`
                  : `<button type="button" class="hk-btn sm primary" data-shortlist="${esc(r.id)}"><i data-lucide="sparkles"></i>Shortlist ✓</button><button type="button" class="hk-btn sm danger" data-rejectteam="${esc(r.id)}">Not Selected</button>`
          ) : ''}
          ${offline ? `<button type="button" class="hk-btn sm ${isCheckedIn ? 'primary' : ''}" data-checkin="${esc(r.id)}"><i data-lucide="${isCheckedIn ? 'check-circle-2' : 'qr-code'}"></i>${isCheckedIn ? 'Checked in' : 'Check in'}</button>` : ''}
          <button type="button" class="hk-btn sm" data-prof="${esc(r.id)}"><i data-lucide="user-round"></i>Profile</button>
          ${mailBtn(r)}
        </div>
      </div>
    </div>`;
  }

  const regsTab = () => {
    const l = filtered();
    const checkedCnt = regs.filter(r => r.attendanceStatus === 'checked_in').length;
    const isOffline = isOfflineHack();
    const shortlistedRegs = regs.filter(r => ['shortlisted', 'selected'].includes(r.status));
    const shortlistedCheckedCnt = shortlistedRegs.filter(r => r.attendanceStatus === 'checked_in').length;
    return `
    ${isOffline ? `<div class="hk-card-s" style="margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;background:color-mix(in srgb,var(--hk-p) 6%,var(--hk-surface2))">
      <div style="display:flex;align-items:center;gap:10px">
        <i data-lucide="map-pin" style="color:var(--hk-p)"></i>
        <div>
          <b>Offline / Hybrid Venue Attendance</b>
          <div class="hk-xs hk-muted">${shortlistedRegs.length ? `Shortlisted checked in: <b>${shortlistedCheckedCnt} / ${shortlistedRegs.length}</b>` : `Total checked in: <b>${checkedCnt} / ${regs.length}</b>`} · Shortlisted teams unlock Next Round after QR check-in.</div>
        </div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="hk-btn sm" data-tab="volunteers"><i data-lucide="user-check"></i>Volunteers</button>
        <button type="button" class="hk-btn sm primary" data-qrscan><i data-lucide="qr-code"></i>Scan QR</button>
      </div>
    </div>` : ''}
    <div class="hk-toolbar"><div class="hk-search"><i data-lucide="search"></i><input class="hk-input" id="rq" value="${esc(q)}" placeholder="Search name, email, college, team…"></div>
      <div class="hk-chseg" role="group" aria-label="Registration view mode">
        <button type="button" class="${regView === 'cards' ? 'on' : ''}" data-regview="cards"><i data-lucide="layout-grid"></i>Team Cards</button>
        <button type="button" class="${regView === 'table' ? 'on' : ''}" data-regview="table"><i data-lucide="table-2"></i>Table</button>
      </div>
      <select class="hk-select" id="fs" style="width:auto;min-height:46px"><option value="">All statuses</option>${STS.map(x => `<option ${x === fs ? 'selected' : ''}>${x}</option>`).join('')}</select>
      ${rounds.length ? `<select class="hk-select" id="fr" style="width:auto;min-height:46px"><option value="">All rounds</option>${rounds.map((x, i) => `<option value="${i}" ${fr !== '' && +fr === i ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` : ''}
      <select class="hk-select" id="fa" style="width:auto;min-height:46px">
        <option value="">All attendance (${regs.length})</option>
        <option value="checked_in" ${fa === 'checked_in' ? 'selected' : ''}>Checked in (${checkedCnt})</option>
        <option value="absent" ${fa === 'absent' ? 'selected' : ''}>Not checked in (${regs.length - checkedCnt})</option>
        ${isOffline ? `<option value="shortlisted_checked_in" ${fa === 'shortlisted_checked_in' ? 'selected' : ''}>Shortlisted &amp; Checked In (${shortlistedCheckedCnt})</option>
        <option value="shortlisted_not_checked_in" ${fa === 'shortlisted_not_checked_in' ? 'selected' : ''}>Shortlisted · Not Checked In (${shortlistedRegs.length - shortlistedCheckedCnt})</option>` : ''}
      </select>
      <select class="hk-select" id="rs" style="width:auto;min-height:46px" aria-label="Sort registrations">
        <option value="recent" ${regSort === 'recent' ? 'selected' : ''}>Sort: Newest</option>
        <option value="combined_desc" ${regSort === 'combined_desc' ? 'selected' : ''}>Sort: Overall Rank</option>
        <option value="sub_desc" ${regSort === 'sub_desc' ? 'selected' : ''}>Sort: Project Score</option>
        <option value="test_desc" ${regSort === 'test_desc' ? 'selected' : ''}>Sort: Test Score</option>
        <option value="name_asc" ${regSort === 'name_asc' ? 'selected' : ''}>Sort: Leader A–Z</option>
      </select>
      ${isOffline ? `<button type="button" class="hk-btn sm primary" data-qrscan><i data-lucide="qr-code"></i>QR Check-In</button>` : ''}
      <button type="button" class="hk-btn sm" data-attcsv><i data-lucide="download"></i>Attendance CSV</button></div>
    <div class="hk-bulk ${sel.size ? 'on' : ''}"><b>${sel.size} selected</b>
      <select class="hk-select sm" id="bSt"><option value="">Set status…</option>${STS.map(x => `<option>${x}</option>`).join('')}</select>
      ${rounds.length ? `<select class="hk-select sm" id="bRd"><option value="">Move to round…</option>${rounds.map((x, i) => `<option value="${i}">${esc(x.name)}</option>`).join('')}</select>` : ''}
      <button class="hk-btn sm" data-bulkmail="regs"><i data-lucide="mail"></i>Compose email (${sel.size})</button>
      <button class="hk-btn sm" data-bulkqueue="regs"><i data-lucide="list-plus"></i>Load into Mailer</button>
      <button class="hk-btn sm gold" data-bulkcerts="regs"><i data-lucide="award"></i>Bulk Generate Certs (${sel.size})</button></div>
    ${l.length
      ? (regView === 'cards'
        ? `<div class="hk-stack">${l.map((r, i) => renderUnifiedTeamCard(r, { rank: regSort !== 'recent' && regSort !== 'name_asc' ? i + 1 : 0, selSet: sel, checkboxAttr: 'data-sel' })).join('')}</div>`
        : `<div class="hk-tablewrap"><table class="hk-table"><thead><tr><th><input type="checkbox" id="selAll" ${l.length && l.every(r => sel.has(r.id)) ? 'checked' : ''} aria-label="Select all"></th><th>Team leader</th><th>Team</th><th>College</th><th>Round</th><th>Status</th><th>Work &amp; Rank</th><th class="act" style="text-align:right">Check-in &amp; Actions</th></tr></thead><tbody id="rb">${l.map((r, i) => row(r, i)).join('')}</tbody></table></div>`)
      : empty('users', regs.length ? 'No matches' : 'No registrations yet', regs.length ? 'Try clearing the filters.' : 'Registrations appear here as soon as teams sign up. Share your hackathon link to get started.', regs.length ? '' : '<button class="hk-btn gold" data-share>Copy link</button>')}`;
  };

  const link = (u, l) => C.safeUrl(u) ? `<a class="hk-chip btn" href="${esc(C.safeUrl(u))}" target="_blank" rel="noopener noreferrer"><i data-lucide="external-link"></i>${esc(l)}</a>` : '';
  const subCustomHtml = s => (s.customAnswers || []).filter(a => a && a.value && a.id !== '__proto_meta').map(a => C.isUrl(a.value) ? link(a.value, a.label || 'Link') : `<span class="hk-chip neutral">${esc(a.label)}: ${esc(a.value)}</span>`).join('');

  const statusChipHtml = st => {
    const tone = st === 'selected' ? 'gold' : st === 'rejected' ? 'bad' : st === 'waitlisted' ? 'warn' : (st === 'shortlisted' ? '' : 'neutral');
    const lbl = st === 'selected' ? 'Finalist' : (st === 'rejected' ? 'Not selected' : (st || 'registered'));
    return `<span class="hk-chip ${tone}">${esc(lbl)}</span>`;
  };

  const subStatusToggleHtml = s => {
    const isFinal = s?.reviewStatus === 'reviewed';
    return `<div class="hk-revtoggle" role="group" aria-label="Review status for ${esc(s.title || 'project')}">
      <button type="button" class="rt-btn reviewing ${!isFinal ? 'on' : ''}" data-revstate="${esc(s.id)}:reviewing" title="Mark as Reviewing (student can still edit)"><i data-lucide="hourglass"></i>Reviewing</button>
      <button type="button" class="rt-btn finalized ${isFinal ? 'on' : ''}" data-revstate="${esc(s.id)}:reviewed" title="Mark as Finalized (Marked as Reviewed &amp; locks student editing)"><i data-lucide="lock"></i>Finalized</button>
    </div>`;
  };

  const getFilteredSubs = () => {
    const qLower = subQ.trim().toLowerCase();
    const list = subs.filter(s => {
      const r = regOf(s.uid);
      const st = r?.status || 'registered';
      if(subFilter === 'pending' && s.reviewStatus === 'reviewed') return false;
      if(subFilter === 'reviewed' && s.reviewStatus !== 'reviewed') return false;
      if(['shortlisted', 'selected', 'waitlisted', 'rejected', 'registered'].includes(subFilter) && st !== subFilter) return false;
      if(qLower){
        const hay = [s.title, s.idea, s.teamName, s.leaderName, r?.name, r?.email, r?.college].join(' ').toLowerCase();
        if(!hay.includes(qLower)) return false;
      }
      return true;
    });
    return [...list].sort((a, b) => {
      const ea = evalMetrics(a.uid), eb = evalMetrics(b.uid);
      if(subRankBy === 'test') return (eb.testPct ?? -1) - (ea.testPct ?? -1) || (eb.testScore ?? -1) - (ea.testScore ?? -1) || (ea.att?.submittedAtMs || Infinity) - (eb.att?.submittedAtMs || Infinity);
      if(subRankBy === 'project' || subSort === 'score_desc') return (eb.subScore ?? -1) - (ea.subScore ?? -1) || (b.updatedAtMs || 0) - (a.updatedAtMs || 0);
      if(subRankBy === 'combined' || subSort === 'combined_desc') return eb.combined - ea.combined || (eb.subScore ?? -1) - (ea.subScore ?? -1);
      if(subSort === 'pending_first') return (a.reviewStatus === 'reviewed' ? 1 : 0) - (b.reviewStatus === 'reviewed' ? 1 : 0) || (b.updatedAtMs || 0) - (a.updatedAtMs || 0);
      return (b.updatedAtMs || 0) - (a.updatedAtMs || 0);
    });
  };

  const getLeaderboardTeams = () => {
    const qLower = subQ.trim().toLowerCase();
    const list = regs.filter(r => {
      const em = evalMetrics(r.uid), s = em.sub, a = em.att;
      const st = r.status || 'registered';
      if(subFilter === 'submitted' && !s) return false;
      if(subFilter === 'pending' && (!s || s.reviewStatus === 'reviewed')) return false;
      if(subFilter === 'reviewed' && (!s || s.reviewStatus !== 'reviewed')) return false;
      if(subFilter === 'test_done' && !a?.submittedAtMs) return false;
      if(['shortlisted', 'selected', 'waitlisted', 'rejected', 'registered'].includes(subFilter) && st !== subFilter) return false;
      if(qLower){
        const hay = [r.name, r.email, r.college, r.teamName, s?.title, s?.idea, ...(r.members || []).map(m => m.name)].join(' ').toLowerCase();
        if(!hay.includes(qLower)) return false;
      }
      return true;
    }).map(r => {
      const em = evalMetrics(r.uid);
      let rankVal = -1;
      if(subRankBy === 'test') rankVal = em.testPct ?? -1;
      else if(subRankBy === 'project') rankVal = em.subScore ?? -1;
      else if(subRankBy === 'readiness'){
        const base = (em.sub ? 30 : 0) + (em.att?.submittedAtMs ? 20 : 0) + (r.status === 'selected' ? 20 : r.status === 'shortlisted' ? 10 : 0);
        rankVal = base + (em.combined >= 0 ? Math.round(em.combined * 0.3) : 0);
      } else {
        rankVal = em.combined;
      }
      return { r, s: em.sub, a: em.att, em, rankVal };
    });

    list.sort((x, y) => {
      if(y.rankVal !== x.rankVal) return y.rankVal - x.rankVal;
      if((y.em.subScore ?? -1) !== (x.em.subScore ?? -1)) return (y.em.subScore ?? -1) - (x.em.subScore ?? -1);
      if((y.em.testPct ?? -1) !== (x.em.testPct ?? -1)) return (y.em.testPct ?? -1) - (x.em.testPct ?? -1);
      if(x.a?.submittedAtMs && y.a?.submittedAtMs && x.a.submittedAtMs !== y.a.submittedAtMs) return x.a.submittedAtMs - y.a.submittedAtMs;
      return (x.r.createdAtMs || 0) - (y.r.createdAtMs || 0);
    });
    return list;
  };

  const subsTab = () => {
    const finalists = regs.filter(r => r.status === 'selected');
    const reviewedCount = subs.filter(s => s.reviewStatus === 'reviewed').length;
    const pendingCount = subs.length - reviewedCount;
    const testDoneCount = atts.filter(a => a.submittedAtMs).length;
    const shortlistedCount = regs.filter(r => r.status === 'shortlisted').length;
    const topCombined = regs.reduce((m, r) => Math.max(m, evalMetrics(r.uid).combined), -1);
    const lbRows = subsView === 'leaderboard' ? getLeaderboardTeams() : [];
    const cardList = subsView === 'cards' ? getFilteredSubs() : [];
    const subCfg = C.normalizeSubmissionConfig(h.submission);
    const revMode = subCfg.reviewRevealMode === 'ranks_only' ? 'ranks_only' : 'ranks_and_marks';
    const revMs = Number(subCfg.reviewRevealMs || 0);
    const nowMs = Date.now();
    const revScheduled = revMs > nowMs;

    return `<div class="hk-stack">
      <div class="hk-card-s hk-rev-banner">
        <div>
          <span class="hk-eyebrow" style="color:var(--hk-p)">Round 1 · Project Evaluation</span>
          <h2 style="font-size:1.25rem;margin-top:2px">Project Review &amp; Marks Publishing</h2>
          <p class="hk-sm hk-muted" style="margin-top:2px">Review submitted ideas/links, enter marks &amp; feedback, and configure when Project Review ranks/marks reveal to participants. Shortlisting lives in the dedicated <b>Shortlist</b> tab.</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <div class="hk-chseg" role="group" aria-label="Review Submissions view mode">
            <button type="button" class="${subsView === 'leaderboard' ? 'on' : ''}" data-subview="leaderboard"><i data-lucide="trophy"></i>Leaderboard (${regs.length})</button>
            <button type="button" class="${subsView === 'cards' ? 'on' : ''}" data-subview="cards"><i data-lucide="layout-grid"></i>Project Cards (${subs.length})</button>
          </div>
          <button type="button" class="hk-btn sm primary" data-tab="shortlist"><i data-lucide="sparkles"></i>Go to Shortlist (${shortlistedCount})</button>
        </div>
      </div>

      <div class="hk-card-s" style="display:flex;gap:12px;align-items:flex-end;justify-content:space-between;flex-wrap:wrap">
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;flex:1">
          <div class="hk-field" style="margin:0;min-width:205px">
            <label for="subRevAt">Project Results Reveal Time <small>${revScheduled ? `Hidden until ${C.fmtDT(revMs)}` : 'Instant / Visible'}</small></label>
            <input class="hk-input" type="datetime-local" id="subRevAt" value="${C.toLocalInput(revMs)}">
          </div>
          <div class="hk-field" style="margin:0;min-width:225px">
            <label for="subRevMode">Participant Result Display</label>
            <select class="hk-select" id="subRevMode">
              <option value="ranks_and_marks" ${revMode === 'ranks_and_marks' ? 'selected' : ''}>Reveal Ranks + Project Marks</option>
              <option value="ranks_only" ${revMode === 'ranks_only' ? 'selected' : ''}>Reveal Ranks Only (Hide Marks)</option>
            </select>
          </div>
        </div>
        <button type="button" class="hk-btn sm primary" id="saveSubRevealBtn"><i data-lucide="eye"></i>Save &amp; Publish Review Results</button>
      </div>

      <div class="hk-eval-kpis">
        <div class="hk-ek"><span>Participating teams</span><b>${regs.length}</b></div>
        <div class="hk-ek"><span>Projects submitted</span><b>${subs.length} <small>(${reviewedCount} reviewed)</small></b></div>
        <div class="hk-ek warn"><span>Pending review</span><b>${pendingCount}</b></div>
        <div class="hk-ek p"><span>Shortlisted</span><b>${shortlistedCount}</b></div>
        <div class="hk-ek gold"><span>Finalists</span><b>${finalists.length}</b></div>
        <div class="hk-ek"><span>Top combined score</span><b>${topCombined >= 0 ? `${topCombined}%` : '—'}</b></div>
      </div>

      <div class="hk-toolbar">
        <div class="hk-search"><i data-lucide="search"></i><input class="hk-input" id="sq" value="${esc(subQ)}" placeholder="Search team, leader, college, project title…"></div>
        <select class="hk-select" id="subRankBy" style="width:auto;min-height:46px" aria-label="Rank teams by criteria">
          <option value="combined" ${subRankBy === 'combined' ? 'selected' : ''}>Rank by: Combined (Test + Project)</option>
          <option value="test" ${subRankBy === 'test' ? 'selected' : ''}>Rank by: Screening Test Results</option>
          <option value="project" ${subRankBy === 'project' ? 'selected' : ''}>Rank by: Project Review Score</option>
          <option value="readiness" ${subRankBy === 'readiness' ? 'selected' : ''}>Rank by: Completion + Evaluation</option>
        </select>
        ${subRankBy === 'combined' ? `<select class="hk-select" id="subWeight" style="width:auto;min-height:46px" aria-label="Ranking weight criteria">
          <option value="50_50" ${subWeight === '50_50' ? 'selected' : ''}>Criteria: 50% Test + 50% Project</option>
          <option value="30_70" ${subWeight === '30_70' ? 'selected' : ''}>Criteria: 30% Test + 70% Project</option>
          <option value="70_30" ${subWeight === '70_30' ? 'selected' : ''}>Criteria: 70% Test + 30% Project</option>
        </select>` : ''}
      </div>

      <div class="hk-filter-row" role="group" aria-label="Filter teams and submissions">
        ${[
          ['all', `All Teams (${regs.length})`],
          ['submitted', `Submitted (${subs.length})`],
          ['pending', `Reviewing (${pendingCount})`],
          ['reviewed', `Finalized (${reviewedCount})`],
          ['test_done', `Test Done (${testDoneCount})`]
        ].map(([k, lbl]) => `<button type="button" class="hk-fchip ${subFilter === k ? 'on' : ''}" data-subf="${k}">${lbl}</button>`).join('')}
      </div>

      <div class="hk-bulk ${subSel.size ? 'on' : ''}"><b>${subSel.size} selected</b>
        <select class="hk-select sm" id="bSubRd"><option value="">Move to round…</option>${rounds.map((x, i) => `<option value="${i}">${esc(x.name)}</option>`).join('')}</select>
        <button type="button" class="hk-btn sm" data-bulkmail="subs"><i data-lucide="mail"></i>Compose email (${subSel.size})</button>
        <button type="button" class="hk-btn sm" data-bulkqueue="subs"><i data-lucide="list-plus"></i>Load into Mailer</button>
      </div>

      ${subsView === 'leaderboard'
        ? (lbRows.length ? `<div class="hk-tablewrap"><table class="hk-table hk-lb-table"><thead><tr>
            <th><input type="checkbox" id="subSelAll" ${lbRows.length && lbRows.every(x => subSel.has(x.r.id)) ? 'checked' : ''} aria-label="Select all teams"></th>
            <th>Rank</th>
            <th>Team &amp; Members</th>
            <th>Test (Equalized)</th>
            <th>Project Submission</th>
            <th>Criteria Score</th>
            <th>Status</th>
            <th class="act" style="text-align:right">Review</th>
          </tr></thead><tbody>${lbRows.map((x, idx) => {
            const { r, s, a, em, rankVal } = x;
            const rankCls = idx < 3 && rankVal >= 0 ? `top${idx + 1}` : '';
            const teamTitle = r.teamMode === 'solo' ? `${r.name} (Solo)` : `${r.teamName || 'Team'}`;
            const projLinks = s ? [
              C.safeUrl(s.pptUrl) ? `<a class="hk-chip btn" href="${esc(C.safeUrl(s.pptUrl))}" target="_blank" rel="noopener noreferrer">PPT</a>` : '',
              C.safeUrl(s.repoUrl) ? `<a class="hk-chip btn" href="${esc(C.safeUrl(s.repoUrl))}" target="_blank" rel="noopener noreferrer">Repo</a>` : '',
              C.safeUrl(s.demoUrl) ? `<a class="hk-chip btn" href="${esc(C.safeUrl(s.demoUrl))}" target="_blank" rel="noopener noreferrer">Demo</a>` : '',
              C.safeUrl(s.videoUrl) ? `<a class="hk-chip btn" href="${esc(C.safeUrl(s.videoUrl))}" target="_blank" rel="noopener noreferrer">Video</a>` : ''
            ].filter(Boolean).join('') : '';

            return `<tr class="${subSel.has(r.id) ? 'sel' : ''}">
              <td><input type="checkbox" data-subsel="${esc(r.id)}" ${subSel.has(r.id) ? 'checked' : ''} aria-label="Select ${esc(r.name)}"></td>
              <td><span class="hk-rank ${rankCls}">#${idx + 1}</span></td>
              <td>
                <button type="button" class="hk-rowlink" data-prof="${esc(r.id)}"><b>${esc(teamTitle)}</b></button>
                <div class="hk-xs hk-muted">${r.teamMode === 'solo' ? esc(r.email) : `Leader: ${esc(r.name)} (${C.regMembersList(r).length} members)`}${r.college ? ` · ${esc(r.college)}` : ''}</div>
              </td>
              <td>
                ${em.testPct != null
                  ? `<div><b>${em.testScore}</b> / ${em.testTotal} <span class="hk-chip ${em.testPct >= 75 ? 'gold' : em.testPct >= 50 ? '' : 'warn'}" style="margin-left:4px">${em.testPct}%</span></div><div class="hk-xs hk-muted">${em.tMet.attemptedCount}/${em.tMet.teamSize} attempted</div>`
                  : `<span class="hk-chip neutral">${meta ? 'Pending test' : 'No test'}</span>`}
              </td>
              <td>
                ${s
                  ? `<div style="font-weight:700;max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(s.title)}">${esc(s.title)}</div>
                      <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px;align-items:center">
                        ${s.score != null ? `<span class="hk-chip ${+s.score >= 80 ? 'gold' : ''}">Score ${esc(s.score)}/100</span>` : ''}
                        ${projLinks}
                      </div>
                      <div style="margin-top:6px">${subStatusToggleHtml(s)}</div>`
                  : '<span class="hk-xs hk-muted">No project submitted</span>'}
              </td>
              <td>
                ${rankVal >= 0
                  ? `<div class="hk-crit-meter"><b>${rankVal}${subRankBy === 'readiness' ? ' pts' : '%'}</b><div class="bar"><i style="width:${Math.min(100, Math.max(4, rankVal))}%"></i></div></div>`
                  : '<span class="hk-muted hk-xs">Unranked</span>'}
              </td>
              <td>${statusChipHtml(r.status)}</td>
              <td class="act" style="text-align:right;white-space:nowrap">
                <div style="display:inline-flex;gap:6px;align-items:center;flex-wrap:nowrap">
                  ${s ? `<button type="button" class="hk-btn sm primary" data-openreview="${esc(s.id)}"><i data-lucide="clipboard-pen"></i>Review</button>` : ''}
                  ${mailBtn(r)}
                </div>
              </td>
            </tr>`;
          }).join('')}</tbody></table></div>` : empty('users', regs.length ? 'No matching teams' : 'No participating teams yet', regs.length ? 'Try clearing the search or filter.' : 'Teams appear on the leaderboard once they register, attempt the test, or submit projects.'))
        : (cardList.length ? `<div class="hk-stack">${cardList.map((s, idx) => {
          const r = regOf(s.uid), em = evalMetrics(s.uid);
          const showRank = (subRankBy === 'project' && s.score != null) || (subRankBy === 'test' && em.testPct != null) || (subRankBy === 'combined' && em.combined >= 0);
          const rankCls = idx < 3 ? `top${idx + 1}` : '';
          const teamTitle = r ? (r.teamMode === 'solo' ? `${r.name} (Solo)` : `${r.teamName || 'Team'} · Leader: ${r.name}`) : (s.teamName || s.leaderName);
          return `<div class="hk-card-s hk-eval-card" data-sub="${esc(s.id)}">
            <div class="hk-eval-head">
              <div class="eh-left">
                ${r ? `<input type="checkbox" data-subsel="${esc(r.id)}" ${subSel.has(r.id) ? 'checked' : ''} aria-label="Select ${esc(s.title)}">` : ''}
                ${showRank ? `<span class="hk-rank ${rankCls}">#${idx + 1}</span>` : ''}
                <div style="min-width:0">
                  <b class="eh-title">${esc(s.title)}</b>
                  <div class="hk-sm hk-muted" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:2px">
                    ${r ? `<button type="button" class="hk-rowlink" data-prof="${esc(r.id)}"><b>${esc(teamTitle)}</b></button>` : `<span>${esc(teamTitle)}</span>`}
                    ${r?.college ? `<span>· ${esc(r.college)}</span>` : ''}
                    ${r ? `<span>· ${C.regMembersList(r).length} members</span>` : ''}
                    <span>· Updated ${C.ago(s.updatedAtMs)}</span>
                  </div>
                </div>
              </div>
              <div class="eh-badges">
                ${subStatusToggleHtml(s)}
                ${em.testPct != null ? `<span class="hk-chip sky" title="Equalized team test pool"><i data-lucide="clipboard-check"></i>Test ${em.testScore}/${em.testTotal} (${em.testPct}%)</span>` : ''}
                ${s.reviewStatus === 'reviewed' ? `<span class="hk-chip gold"><i data-lucide="badge-check"></i>Reviewed${s.score != null ? ` · ${esc(s.score)}/100` : ''}</span>` : (s.score != null ? `<span class="hk-chip warn">Draft Score ${esc(s.score)}/100</span>` : '')}
                ${r ? statusChipHtml(r.status) : ''}
              </div>
            </div>

            <p class="hk-sm" style="margin:10px 0;white-space:pre-wrap">${esc(s.idea)}</p>
            <div style="display:flex;gap:8px;flex-wrap:wrap">${link(s.pptUrl, 'PPT')}${link(s.repoUrl, 'Repo')}${link(s.demoUrl, 'Demo')}${link(s.videoUrl, 'Prototype Video')}${link(s.introVideoUrl, 'Intro Video')}${link(s.extraUrl, 'Other')}${subCustomHtml(s)}</div>

            <div class="hk-eval-review">
              <div class="er-inputs">
                <input class="hk-input hk-score-in" type="number" min="0" max="100" placeholder="Score /100" data-score value="${s.score ?? ''}">
                <input class="hk-input" placeholder="Feedback for the team (saved &amp; shown on their dashboard)" data-fb maxlength="500" value="${esc(s.feedback || '')}">
                <button class="hk-btn sm primary" data-review="${esc(s.id)}"><i data-lucide="check"></i>Save &amp; Finalize</button>
              </div>
            </div>
          </div>`;
        }).join('')}</div>` : empty('lightbulb', subs.length ? 'No matching submissions' : 'No submissions yet', subs.length ? 'Try clearing your search or changing the submission filter.' : (h.submission?.open === false ? 'Project submissions are switched off for this hackathon.' : 'Teams submit ideas, project links and PPT links from their dashboard.')))}
    </div>`;
  };

  const shortlistTab = () => {
    const scoreForCrit = em => {
      if(shortCrit === 'project') return em.subScore ?? -1;
      if(shortCrit === 'test') return em.testPct ?? -1;
      return em.combined;
    };
    const sq = shortQ.trim().toLowerCase();
    const ranked = regs.map(r => {
      const em = evalMetrics(r.uid);
      return { r, em, critVal: scoreForCrit(em) };
    }).sort((a, b) => {
      const aFin = a.r.status === 'selected' ? 1 : 0;
      const bFin = b.r.status === 'selected' ? 1 : 0;
      if(aFin !== bFin) return bFin - aFin;
      if(b.critVal !== a.critVal) return b.critVal - a.critVal;
      if((b.em.subScore ?? -1) !== (a.em.subScore ?? -1)) return (b.em.subScore ?? -1) - (a.em.subScore ?? -1);
      if((b.em.testPct ?? -1) !== (a.em.testPct ?? -1)) return (b.em.testPct ?? -1) - (a.em.testPct ?? -1);
      return (a.r.createdAtMs || 0) - (b.r.createdAtMs || 0);
    });

    const filteredShort = ranked.filter(({ r, em }) => {
      if(shortFilter !== 'all' && r.status !== shortFilter) return false;
      if(!sq) return true;
      const hay = [
        r.teamName, r.name, r.email, r.college,
        em.sub?.title,
        ...(r.members || []).map(m => `${m.name || ''} ${m.email || ''} ${m.college || ''}`)
      ].join(' ').toLowerCase();
      return hay.includes(sq);
    });

    const shortCnt = regs.filter(r => ['shortlisted', 'selected'].includes(r.status)).length;
    const rejCnt = regs.filter(r => r.status === 'rejected').length;
    const pendCnt = regs.filter(r => !['shortlisted', 'selected', 'rejected'].includes(r.status)).length;
    const sentCnt = regs.filter(r => M.isMailSent(r, null, localMail)).length;
    const eligibleCount = regs.filter(r => r.status !== 'selected').length;
    const stagePlan = C.getHackathonStagePlan(h, meta, subs);

    return `<div class="hk-stack">
      <div class="hk-card-s hk-rev-banner">
        <div>
          <span class="hk-eyebrow" style="color:var(--hk-p)">Shortlist Control Center</span>
          <h2 style="font-size:1.25rem;margin-top:2px">Shortlist Top Teams &amp; Notify Results</h2>
          <p class="hk-sm hk-muted" style="margin-top:2px">Pick your evaluation criteria and click <b>Apply Shortlist</b> to mark the Top N teams green (Shortlisted) and automatically mark the remaining teams red (Not Selected).</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${shortCnt ? `<button type="button" class="hk-btn sm primary" id="mailShortlistedBtn"><i data-lucide="send"></i>Email Shortlisted (${shortCnt})</button>` : ''}
          ${stagePlan.hasProto ? `<button type="button" class="hk-btn sm gold" data-tab="proto"><i data-lucide="rocket"></i>Prototype Round</button>` : ''}
        </div>
      </div>

      <div class="hk-eval-kpis">
        <div class="hk-ek"><span>Total Teams</span><b>${regs.length}</b></div>
        <div class="hk-ek p"><span>Shortlisted (Green)</span><b>${shortCnt}</b></div>
        <div class="hk-ek warn"><span>Not Selected (Red)</span><b>${rejCnt}</b></div>
        <div class="hk-ek"><span>Pending Decision</span><b>${pendCnt}</b></div>
        <div class="hk-ek gold"><span>Teams Emailed</span><b>${sentCnt}</b></div>
      </div>

      <div class="hk-card-s" style="display:grid;gap:12px">
        <div class="hk-toolbar" style="margin-bottom:0">
          <div class="hk-search"><i data-lucide="search"></i><input class="hk-input" id="shortSearch" value="${esc(shortQ)}" placeholder="Search team name, leader, member, college, project…"></div>
          <select class="hk-select" id="shortFilt" style="width:auto;min-height:46px" aria-label="Filter shortlist status">
            <option value="all" ${shortFilter === 'all' ? 'selected' : ''}>All Teams (${regs.length})</option>
            <option value="shortlisted" ${shortFilter === 'shortlisted' ? 'selected' : ''}>Shortlisted (${regs.filter(r => r.status === 'shortlisted').length})</option>
            <option value="rejected" ${shortFilter === 'rejected' ? 'selected' : ''}>Not Selected (${rejCnt})</option>
            <option value="registered" ${shortFilter === 'registered' ? 'selected' : ''}>Pending Decision (${regs.filter(r => r.status === 'registered').length})</option>
            <option value="selected" ${shortFilter === 'selected' ? 'selected' : ''}>Finalists (${regs.filter(r => r.status === 'selected').length})</option>
          </select>
        </div>
        <div class="hk-qshortbar" style="margin:0">
          <div class="qs-lbl"><i data-lucide="sparkles"></i><b>Auto-Shortlist Top Teams</b><span class="hk-xs hk-muted">Promotes Top N to Shortlisted &amp; marks others Not Selected</span></div>
          <div class="qs-acts">
            <select class="hk-select sm" id="shortCritSel" style="width:auto;min-height:38px" aria-label="Shortlist criteria">
              <option value="combined" ${shortCrit === 'combined' ? 'selected' : ''}>Combined (Project + Test)</option>
              <option value="project" ${shortCrit === 'project' ? 'selected' : ''}>Project Review Marks</option>
              ${meta ? `<option value="test" ${shortCrit === 'test' ? 'selected' : ''}>Screening Test Marks</option>` : ''}
            </select>
            <label class="hk-xs">Top <input class="hk-input hk-num-sm" id="shortTopNIn" type="number" min="1" max="${Math.max(1, eligibleCount)}" value="${shortTopN}"></label>
            <button type="button" class="hk-btn sm primary" id="applyShortlistBtn" ${eligibleCount ? '' : 'disabled'}><i data-lucide="check-circle-2"></i>Apply Top ${shortTopN} Shortlist</button>
          </div>
        </div>
      </div>

      ${filteredShort.length ? `<div class="hk-stack">${filteredShort.map((x, idx) => renderUnifiedTeamCard(x.r, { rank: idx + 1, em: x.em, selSet: shortSel, checkboxAttr: 'data-shortsel', showShortActions: true })).join('')}</div>` : empty('sparkles', regs.length ? 'No matching teams' : 'No teams yet', regs.length ? 'Try adjusting your search or filter.' : 'Teams appear here once registered.')}
    </div>`;
  };

  const getFilteredTestRows = () => {
    const qLower = testQ.trim().toLowerCase();
    let rows = regs.map(r => ({ r, att: attOf(r.uid) || evalMetrics(r.uid).att, em: evalMetrics(r.uid) }));
    atts.filter(a => a.submittedAtMs && !regs.some(r => r.uid === a.uid || (Array.isArray(r.memberUids) && r.memberUids.includes(a.uid)))).forEach(a => {
      rows.push({
        r: null,
        att: a,
        em: {
          att: a,
          testScore: a.score ?? 0,
          testTotal: a.total ?? meta?.total ?? 0,
          testPct: a.total ? Math.round(((a.score ?? 0) / a.total) * 100) : 0,
          tMet: { teamSize: 1, perMemberMax: a.total ?? meta?.total ?? 100, poolMax: a.total ?? meta?.total ?? 100, earned: a.score ?? 0, attemptedCount: 1, memberAtts: [a], equalizedPct: a.total ? Math.round(((a.score ?? 0) / a.total) * 100) : 0 },
          sub: subOf(a.uid),
          subScore: subOf(a.uid)?.score ?? null,
          combined: -1
        }
      });
    });

    if(testFilter === 'attempted') rows = rows.filter(x => x.em.tMet.attemptedCount > 0);
    else if(testFilter === 'pending') rows = rows.filter(x => x.em.tMet.attemptedCount === 0 && x.r?.status !== 'rejected');
    else if(testFilter === 'shortlisted') rows = rows.filter(x => x.r?.status === 'shortlisted');
    else if(testFilter === 'selected') rows = rows.filter(x => x.r?.status === 'selected');

    if(qLower){
      rows = rows.filter(x => [x.r?.name, x.r?.email, x.r?.teamName, x.r?.college, ...(x.r?.members || []).map(m => m.name), x.att?.uid].join(' ').toLowerCase().includes(qLower));
    }

    rows.sort((a, b) => {
      if(testSort === 'combined_desc') return (b.em.combined ?? -1) - (a.em.combined ?? -1);
      if(testSort === 'earliest') return (a.em.tMet.latestSubmittedAtMs || a.att?.submittedAtMs || Infinity) - (b.em.tMet.latestSubmittedAtMs || b.att?.submittedAtMs || Infinity);
      return (b.em.testPct ?? -1) - (a.em.testPct ?? -1) || (b.em.testScore ?? -1) - (a.em.testScore ?? -1);
    });
    return rows;
  };

  const attStats = a => {
    if(!a?.submittedAtMs) return null;
    if(a.correctCount != null) return { right: a.correctCount, wrong: a.wrongCount || 0, skipped: a.skippedCount || 0 };
    if(!keys?.questions?.length || !a.answers) return null;
    let right = 0, wrong = 0, skipped = 0;
    keys.questions.forEach(q => {
      const res = C.evalTestAttemptAnswer(q, a.answers[q.id], keys.answers?.[q.id]);
      if(!res.answered) skipped++;
      else if(res.correct) right++;
      else wrong++;
    });
    return { right, wrong, skipped };
  };

  function viewAttemptModal(a, r){
    const qs = keys?.questions || [];
    const ans = a.answers || {};
    const st = attStats(a);
    const total = a.total ?? meta?.total ?? 0;
    const pct = total > 0 ? Math.round(((a.score ?? 0) / total) * 100) : 0;
    const who = r ? `${r.name}${r.teamName ? ' · ' + r.teamName : ''}` : a.uid;
    modal(`Test Breakdown · ${who}`, `<div class="hk-stack">
      <div class="hk-to">
        <div class="av">${esc((who || 'T').slice(0, 2).toUpperCase())}</div>
        <div style="flex:1;min-width:0">
          <b>${esc(who)}</b>
          <div class="hk-xs hk-muted">Submitted ${C.fmtDT(a.submittedAtMs)}${a.tabSwitches ? ` · ${a.tabSwitches} proctor alert${a.tabSwitches > 1 ? 's' : ''}` : ''}${a.submitReason && a.submitReason !== 'manual' ? ` · ${esc(a.submitReason)}` : ''}</div>
        </div>
        <span class="hk-chip gold">${a.score ?? 0} / ${total} (${pct}%)</span>
      </div>
      ${st ? `<div style="display:flex;gap:8px;flex-wrap:wrap">
        <span class="hk-chip"><i data-lucide="check"></i>${st.right} Right</span>
        <span class="hk-chip bad"><i data-lucide="x"></i>${st.wrong} Wrong</span>
        <span class="hk-chip neutral">${st.skipped} Skipped</span>
      </div>` : ''}
      ${qs.length ? `<div class="hk-stack" style="gap:10px">${qs.map((q, qi) => {
        const qType = q.type || 'mcq';
        const picked = ans[q.id];
        const keyVal = keys.answers?.[q.id];
        const ev = C.evalTestAttemptAnswer(q, picked, keyVal);
        const isSkipped = !ev.answered;
        const isRight = ev.correct;
        let bodyHtml = '';
        if(qType === 'integer' || qType === 'short'){
          bodyHtml = `<div class="qa-ans-box">
            <div class="qa-ans-cell ${isSkipped ? '' : isRight ? 'ok' : 'bad'}">
              <small>Team Answered</small>
              <b>${isSkipped ? 'Skipped' : esc(String(picked))}</b>
            </div>
            <div class="qa-ans-cell ok">
              <small>Expected Answer</small>
              <b>${esc(String(keyVal ?? ''))}</b>
            </div>
          </div>`;
        } else if(qType === 'msq'){
          const corrSet = new Set((Array.isArray(keyVal) ? keyVal : [keyVal]).map(Number));
          const pickSet = new Set((Array.isArray(picked) ? picked : []).map(Number));
          bodyHtml = `<div class="qa-opts">${(q.options || []).map((opt, oi) => {
            const isC = corrSet.has(oi), isP = pickSet.has(oi);
            return `<div class="qa-opt ${isC ? 'correct' : ''} ${isP && !isC ? 'picked-bad' : ''}">
              <span>${String.fromCharCode(65 + oi)}</span>
              <b>${esc(opt)}</b>
              ${isC && isP ? '<small>Correct &amp; Picked</small>' : isC ? '<small>Correct (Missed)</small>' : isP ? '<small>Wrong Pick</small>' : ''}
            </div>`;
          }).join('')}</div>`;
        } else {
          const correctIdx = +keyVal;
          bodyHtml = `<div class="qa-opts">${(q.options || []).map((opt, oi) => {
            const isC = oi === correctIdx, isP = !isSkipped && oi === +picked;
            return `<div class="qa-opt ${isC ? 'correct' : ''} ${isP && !isC ? 'picked-bad' : ''}">
              <span>${String.fromCharCode(65 + oi)}</span>
              <b>${esc(opt)}</b>
              ${isC ? '<small>Correct answer</small>' : isP ? '<small>Team picked</small>' : ''}
            </div>`;
          }).join('')}</div>`;
        }
        return `<div class="hk-qa-item ${isRight ? 'ok' : isSkipped ? 'skip' : 'bad'}">
          <div class="qa-head">
            <div>
              <span class="hk-chip sm neutral" style="margin-bottom:4px">${esc(C.testQTypeLabel(qType))}</span>
              <b style="display:block">Q${qi + 1}. ${esc(q.text)}</b>
            </div>
            <span class="hk-chip ${isRight ? '' : isSkipped ? 'neutral' : 'bad'}">${isRight ? `+${q.marks || 1} Right ✓` : isSkipped ? 'Skipped' : '0 Wrong ✗'}</span>
          </div>
          ${bodyHtml}
        </div>`;
      }).join('')}</div>` : '<p class="hk-sm hk-muted">Question breakdown is unavailable because test keys were not found.</p>'}
    </div>`, { wide: true });
  }

  function openTeamScoringLogicModal(){
    const perMax = Number(meta?.total || 100);
    modal('Equalized Team Screening Test Logic', `<div class="hk-stack">
      <p class="hk-sm">Every team member takes the screening test individually out of <b>${perMax} marks</b>. To keep competition 100% fair between solo participants and 2-, 3-, or 4-member teams, total earned marks are divided by the team’s equalized pool maximum:</p>
      <div class="hk-card-s" style="background:var(--hk-surface2);display:grid;gap:8px">
        <div class="hk-sm"><b>Formula:</b> <code>Pool Max = Team Size × ${perMax}</code> · <code>Equalized % = (Sum of Member Scores / Pool Max) × 100</code></div>
        <div class="hk-tablewrap"><table class="hk-table">
          <thead><tr><th>Team Size</th><th>Pool Maximum</th><th>Example Member Scores</th><th>Equalized Result</th></tr></thead>
          <tbody>
            <tr><td><b>1 Member (Solo)</b></td><td>1 × ${perMax} = <b>${perMax}</b></td><td>${Math.round(perMax * 0.5)}</td><td><b>${Math.round(perMax * 0.5)} / ${perMax} (50%)</b></td></tr>
            <tr><td><b>2 Members</b></td><td>2 × ${perMax} = <b>${perMax * 2}</b></td><td>${Math.round(perMax * 0.5)} + ${Math.round(perMax * 0.75)}</td><td><b>${Math.round(perMax * 0.5) + Math.round(perMax * 0.75)} / ${perMax * 2} (63%)</b></td></tr>
            <tr><td><b>3 Members</b></td><td>3 × ${perMax} = <b>${perMax * 3}</b></td><td>${Math.round(perMax * 0.5)} + ${Math.round(perMax * 0.75)} + ${Math.round(perMax * 0.75)}</td><td><b>${Math.round(perMax * 0.5) + Math.round(perMax * 0.75) * 2} / ${perMax * 3} (67%)</b></td></tr>
            <tr><td><b>4 Members</b></td><td>4 × ${perMax} = <b>${perMax * 4}</b></td><td>${Math.round(perMax * 0.5)} + ${Math.round(perMax * 0.25)} + ${Math.round(perMax * 0.5)} + ${Math.round(perMax * 0.75)}</td><td><b>${Math.round(perMax * 0.5) + Math.round(perMax * 0.25) + Math.round(perMax * 0.5) + Math.round(perMax * 0.75)} / ${perMax * 4} (50%)</b></td></tr>
          </tbody>
        </table></div>
        <div class="hk-xs hk-muted">A member who has not attempted scores 0 inside the team pool, so all team sizes normalize fairly onto the same 0–100% scale.</div>
      </div>
    </div>`, { wide: true });
  }

  const testTab = () => {
    const done = atts.filter(a => a.submittedAtMs);
    const totalPossible = meta?.total || done[0]?.total || 100;
    const rows = meta ? getFilteredTestRows() : [];
    const attemptedTeamRows = rows.filter(x => x.em.tMet.attemptedCount > 0);
    const highTeam = attemptedTeamRows.length ? Math.max(...attemptedTeamRows.map(x => Number(x.em.testPct ?? 0))) : null;
    const avgPct = attemptedTeamRows.length
      ? Math.round(attemptedTeamRows.reduce((sum, x) => sum + Number(x.em.testPct ?? 0), 0) / attemptedTeamRows.length)
      : null;
    const pendCount = regs.filter(r => r.status !== 'rejected' && evalMetrics(r.uid).tMet.attemptedCount === 0).length;
    const testQualCount = regs.filter(r => ['shortlisted', 'selected'].includes(r.status)).length;
    const nowMs = Date.now();
    const revMs = Number(meta?.resultRevealMs || 0);
    const revMode = meta?.revealMode === 'ranks_only' ? 'ranks_only' : 'ranks_and_marks';
    const revScheduled = revMs > nowMs;
    const isUpcoming = !!(meta?.startMs && nowMs < meta.startMs);
    const isClosed = !!(meta?.endMs && nowMs > meta.endMs);

    return `<div class="hk-stack">
      <div class="hk-card-s" style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center">
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <b>${meta ? esc(meta.title) : 'No screening test yet'}</b>
            ${meta ? (isUpcoming ? `<span class="hk-chip sky">Opens ${C.fmtDT(meta.startMs)}</span>` : isClosed ? '<span class="hk-chip bad">Window Closed</span>' : '<span class="hk-chip">Test Live</span>') : ''}
            ${meta ? (revScheduled ? `<span class="hk-chip warn">Results hidden until ${C.fmtDT(revMs)}</span>` : `<span class="hk-chip">${revMode === 'ranks_only' ? 'Visible · Ranks Only' : 'Visible · Ranks + Marks'}</span>`) : ''}
          </div>
          <div class="hk-sm hk-muted">${meta ? `${meta.count} questions · ${meta.durationMin} min · ${totalPossible} marks / member (equalized team pool)${meta.startMs ? ' · opens ' + C.fmtDT(meta.startMs) : ''}${meta.endMs ? ' · closes ' + C.fmtDT(meta.endMs) : ''}` : 'Create a timed test manually or upload a CSV (MCQ, Multiple Select, Integer, True/False, Short Answer).'}</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="hk-btn sm" id="openTeamScoringLogicBtn"><i data-lucide="calculator"></i>Team Scoring Logic</button>
          ${revScheduled ? '<button type="button" class="hk-btn sm primary" data-revealtest><i data-lucide="eye"></i>Reveal Results Now</button>' : ''}
          ${meta ? '<button type="button" class="hk-btn sm primary" data-tab="shortlist"><i data-lucide="sparkles"></i>Go to Shortlist</button>' : ''}
          ${meta ? '<button class="hk-btn sm danger" data-rmtest>Remove</button>' : ''}
          <button class="hk-btn sm gold" data-test>${meta ? 'Edit test' : 'Create test'}</button>
        </div>
      </div>

      ${meta ? `
      <div class="hk-card-s" style="display:flex;gap:12px;align-items:flex-end;justify-content:space-between;flex-wrap:wrap">
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;flex:1">
          <div class="hk-field" style="margin:0;min-width:205px">
            <label for="testRevAt">Test Results Reveal Time <small>${revScheduled ? `Hidden until ${C.fmtDT(revMs)}` : 'Instant / Visible'}</small></label>
            <input class="hk-input" type="datetime-local" id="testRevAt" value="${C.toLocalInput(revMs)}">
          </div>
          <div class="hk-field" style="margin:0;min-width:225px">
            <label for="testRevMode">Participant Result Display</label>
            <select class="hk-select" id="testRevMode">
              <option value="ranks_and_marks" ${revMode === 'ranks_and_marks' ? 'selected' : ''}>Reveal Ranks + Equalized Marks</option>
              <option value="ranks_only" ${revMode === 'ranks_only' ? 'selected' : ''}>Reveal Ranks Only (Hide Marks)</option>
            </select>
          </div>
        </div>
        <button type="button" class="hk-btn sm primary" id="saveTestRevealBtn"><i data-lucide="eye"></i>Save &amp; Publish Test Results</button>
      </div>

      <div class="hk-eval-kpis">
        <div class="hk-ek"><span>Member Attempts</span><b>${done.length}</b></div>
        <div class="hk-ek warn"><span>Teams Pending</span><b>${pendCount}</b></div>
        <div class="hk-ek gold"><span>Top Team Accuracy</span><b>${highTeam != null ? `${highTeam}%` : '—'}</b></div>
        <div class="hk-ek"><span>Average Equalized %</span><b>${avgPct != null ? `${avgPct}%` : '—'}</b></div>
        <div class="hk-ek p"><span>Shortlisted / Finalists</span><b>${testQualCount}</b></div>
      </div>

      <div class="hk-toolbar">
        <div class="hk-search"><i data-lucide="search"></i><input class="hk-input" id="tq" value="${esc(testQ)}" placeholder="Search leader, team, college, email…"></div>
        <select class="hk-select" id="tf" style="width:auto;min-height:46px" aria-label="Filter test results">
          <option value="attempted" ${testFilter === 'attempted' ? 'selected' : ''}>Attempted Teams</option>
          <option value="pending" ${testFilter === 'pending' ? 'selected' : ''}>Not Attempted Yet (${pendCount})</option>
          <option value="all" ${testFilter === 'all' ? 'selected' : ''}>All Teams (${regs.length})</option>
          <option value="shortlisted" ${testFilter === 'shortlisted' ? 'selected' : ''}>Shortlisted Only</option>
          <option value="selected" ${testFilter === 'selected' ? 'selected' : ''}>Finalists Only</option>
        </select>
        <select class="hk-select" id="ts" style="width:auto;min-height:46px" aria-label="Sort test results">
          <option value="score_desc" ${testSort === 'score_desc' ? 'selected' : ''}>Sort: Equalized Team %</option>
          <option value="combined_desc" ${testSort === 'combined_desc' ? 'selected' : ''}>Sort: Combined (Test + Project)</option>
          <option value="earliest" ${testSort === 'earliest' ? 'selected' : ''}>Sort: Earliest Submitted</option>
        </select>
        ${testFilter === 'pending' && pendCount ? `<button type="button" class="hk-btn sm primary" data-qload-pendingtest><i data-lucide="mail-plus"></i>Load ${pendCount} Pending into Mailer</button>` : ''}
      </div>

      <div class="hk-bulk ${testSel.size ? 'on' : ''}"><b>${testSel.size} selected</b>
        <select class="hk-select sm" id="bTestSt"><option value="">Set status…</option>${STS.map(x => `<option>${x}</option>`).join('')}</select>
        ${rounds.length ? `<select class="hk-select sm" id="bTestRd"><option value="">Move to round…</option>${rounds.map((x, i) => `<option value="${i}">${esc(x.name)}</option>`).join('')}</select>` : ''}
        <button class="hk-btn sm" data-bulkmail="test"><i data-lucide="mail"></i>Compose email (${testSel.size})</button>
        <button class="hk-btn sm" data-bulkqueue="test"><i data-lucide="list-plus"></i>Load into Mailer</button>
      </div>

      ${rows.length ? `<div class="hk-tablewrap"><table class="hk-table hk-lb-table"><thead><tr>
        <th><input type="checkbox" id="testSelAll" ${rows.some(x => x.r) && rows.filter(x => x.r).every(x => testSel.has(x.r.id)) ? 'checked' : ''} aria-label="Select all"></th>
        <th>Rank</th><th>Team &amp; Leader</th><th>Equalized Team Score</th><th>Project</th><th>Round &amp; Status</th><th class="act" style="text-align:right">Inspect &amp; Notify</th>
      </tr></thead><tbody>${rows.map((x, i) => {
        const r = x.r, em = x.em, tm = em.tMet;
        const a = x.att || tm.memberAtts[0];
        const pct = em.testPct;
        const pctCls = pct == null ? 'neutral' : pct >= 75 ? 'gold' : pct >= 50 ? '' : 'warn';
        const rankCls = tm.attemptedCount && i < 3 ? `top${i + 1}` : '';
        const st = attStats(a);
        const isFinalist = r?.status === 'selected';
        return `<tr class="${r && testSel.has(r.id) ? 'sel' : ''} ${isFinalist ? 'hk-row-winner' : ''}">
          <td>${r ? `<input type="checkbox" data-testsel="${esc(r.id)}" ${testSel.has(r.id) ? 'checked' : ''} aria-label="Select ${esc(r.name)}">` : ''}</td>
          <td>${tm.attemptedCount ? `<span class="hk-rank ${rankCls}">#${i + 1}</span>` : '<span class="hk-muted">—</span>'}</td>
          <td>${r ? `<button type="button" class="hk-rowlink" data-prof="${esc(r.id)}"><b>${esc(r.teamMode === 'solo' ? r.name : (r.teamName || r.name))}</b></button><div class="hk-xs hk-muted">${r.teamMode !== 'solo' ? `${esc(r.name)} · ` : ''}${tm.teamSize} member${tm.teamSize === 1 ? '' : 's'} · ${esc(r.college || r.email)}</div>` : `<b>${esc(a?.uid || 'Unknown')}</b>`}</td>
          <td>${tm.attemptedCount ? `<div>${pct != null ? `<b>${em.testScore}</b> / ${em.testTotal} <span class="hk-chip ${pctCls}" style="margin-left:4px">${pct}%</span>` : '<span class="hk-chip warn">Pending grade</span>'}</div>
            <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px;align-items:center">
              <span class="hk-chip neutral">${tm.attemptedCount}/${tm.teamSize} attempted</span>
              ${st ? `<span class="hk-chip"><i data-lucide="check"></i>${st.right}</span><span class="hk-chip bad"><i data-lucide="x"></i>${st.wrong}</span>` : ''}
            </div>
            ${tm.latestSubmittedAtMs ? `<div class="hk-xs hk-muted" style="margin-top:2px">${C.ago(tm.latestSubmittedAtMs)}</div>` : ''}` : '<span class="hk-chip warn">Not attempted</span>'}</td>
          <td class="hk-xs">${em.sub ? `<span class="hk-chip">${em.sub.score != null ? `Score ${em.sub.score}` : 'Submitted'}</span>` : '<span class="hk-muted">—</span>'}</td>
          <td>${r ? `<div style="display:grid;gap:4px">${statusChipHtml(r.status)}${rounds.length ? `<select class="hk-select sm" data-stage="${esc(r.id)}" aria-label="Round">${rounds.map((rd, ri) => `<option value="${ri}" ${(r.stage || 0) === ri ? 'selected' : ''}>${esc(rd.name)}</option>`).join('')}</select>` : ''}</div>` : '—'}</td>
          <td class="act" style="text-align:right;white-space:nowrap"><div style="display:inline-flex;gap:6px;align-items:center">
            ${tm.memberAtts.map((ma, mi) => `<button type="button" class="hk-btn sm" data-viewatt="${esc(ma.uid)}" title="Inspect Right / Wrong Q&amp;A breakdown"><i data-lucide="list-checks"></i>${tm.memberAtts.length > 1 ? `Q&amp;A #${mi + 1}` : 'Q&amp;A'}</button>`).join('')}
            ${r ? mailBtn(r) : ''}
          </div></td>
        </tr>`;
      }).join('')}</tbody></table></div>` : empty('clipboard-check', done.length ? 'No matches for this filter' : 'No attempts yet', done.length ? 'Try switching the filter or clearing your search.' : 'Equalized team scores and rankings appear here once members submit.')}
      ` : ''}
    </div>`;
  };

  /* ---------- Overview Tab (Host KPIs, Export, Reg Toggle & Stage Launcher) ---------- */
  const overviewTab = () => {
    const closed = !!h.registrationClosed;
    const mailed = regs.filter(r => M.isMailSent(r, null, localMail)).length;
    const checkedCnt = regs.filter(r => r.attendanceStatus === 'checked_in').length;
    const shortlistedCount = regs.filter(r => ['shortlisted', 'selected'].includes(r.status)).length;
    const stagePlan = C.getHackathonStagePlan(h, meta, subs);
    const subCfg = C.normalizeSubmissionConfig(h.submission);
    const protoCfg = subCfg.prototype && typeof subCfg.prototype === 'object' ? subCfg.prototype : {};
    const winCfg = subCfg.winnerReveal && typeof subCfg.winnerReveal === 'object' ? subCfg.winnerReveal : {};
    const protoDoneCnt = protoCountOf();

    return `<div class="hk-stack">
      <div class="hk-page-h">
        <div>
          <span class="hk-eyebrow" style="color:var(--hk-gold)">Hackathon Overview</span>
          <h1>${esc(h.title)}</h1>
          <p>${statusBadge(h.status)} <span class="hk-chip ${ph.tone}">${esc(ph.label)}</span></p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${cx.viewHref ? `<a class="hk-btn" href="${esc(cx.viewHref)}"><i data-lucide="eye"></i>View page</a>` : `<a class="hk-btn" href="#/h/${h.id}"><i data-lucide="eye"></i>View page</a>`}
          <button type="button" class="hk-btn" data-announce><i data-lucide="megaphone"></i>Announce</button>
          <button type="button" class="hk-btn" data-csv><i data-lucide="file-spreadsheet"></i>CSV</button>
          <button type="button" class="hk-btn primary" data-pdf><i data-lucide="file-down"></i>PDF</button>
        </div>
      </div>

      <div class="hk-kpis">
        <div class="hk-kpi"><div class="ki"><i data-lucide="users"></i></div><strong>${regs.length}</strong><span>Registrations${h.maxParticipants ? ` / ${h.maxParticipants}` : ''}${checkedCnt ? ` · ${checkedCnt} checked in` : ''}</span></div>
        <div class="hk-kpi g"><div class="ki"><i data-lucide="user-check"></i></div><strong>${shortlistedCount}</strong><span>Shortlisted / finalists</span></div>
        <div class="hk-kpi c"><div class="ki"><i data-lucide="lightbulb"></i></div><strong>${subs.length}</strong><span>Projects (${protoDoneCnt} prototype${protoDoneCnt === 1 ? '' : 's'})</span></div>
        <div class="hk-kpi s"><div class="ki"><i data-lucide="mail-check"></i></div><strong>${mailed}</strong><span>Teams emailed</span></div>
      </div>

      <div class="hk-card-s" style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;justify-content:space-between">
        <div>
          <b>Registration is ${closed ? 'closed' : 'open'}</b>
          <div class="hk-sm hk-muted">${h.regDeadlineMs ? 'Deadline ' + C.fmtDT(h.regDeadlineMs) + '. ' : ''}Automatic emails are <b>${h.autoEmail === false ? 'off' : 'on'}</b>.</div>
        </div>
        <button type="button" class="hk-btn sm ${closed ? 'primary' : ''}" data-toggle>${closed ? 'Reopen registration' : 'End registration now'}</button>
      </div>

      <div class="hk-card-s hk-stack">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
          <div>
            <b>Configured Competition Flow</b>
            <div class="hk-xs hk-muted">Manage stages sequentially from the left sidebar. Final round for winners: <b>${esc(stagePlan.finalRoundLabel)}</b>.</div>
          </div>
          <span class="hk-chip">${stagePlan.roundKeys.length} Active Round${stagePlan.roundKeys.length === 1 ? '' : 's'}</span>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px">
          <div class="hk-card-s" style="padding:12px;display:grid;gap:6px;background:var(--hk-surface2)">
            <b class="hk-sm"><i data-lucide="users" style="width:15px;height:15px;vertical-align:-2px;color:var(--hk-p)"></i> 1. Registrations</b>
            <span class="hk-xs hk-muted">${regs.length} team${regs.length === 1 ? '' : 's'} · ${checkedCnt} checked in</span>
            <button type="button" class="hk-btn sm" data-tab="regs">Manage Registrations</button>
          </div>
          ${stagePlan.roundKeys.includes('subs') ? `<div class="hk-card-s" style="padding:12px;display:grid;gap:6px;background:var(--hk-surface2)">
            <b class="hk-sm"><i data-lucide="lightbulb" style="width:15px;height:15px;vertical-align:-2px;color:var(--hk-p)"></i> Project Review</b>
            <span class="hk-xs hk-muted">${subs.length} project${subs.length === 1 ? '' : 's'} submitted</span>
            <button type="button" class="hk-btn sm" data-tab="subs">Open Review Board</button>
          </div>` : ''}
          <div class="hk-card-s" style="padding:12px;display:grid;gap:6px;background:var(--hk-surface2)">
            <b class="hk-sm"><i data-lucide="clipboard-check" style="width:15px;height:15px;vertical-align:-2px;color:var(--hk-p)"></i> Screening Test</b>
            <span class="hk-xs hk-muted">${meta ? `${atts.filter(a => a.submittedAtMs).length} attempted · ${meta.count} Qs` : 'Not set up yet'}</span>
            ${meta ? `<button type="button" class="hk-btn sm" data-tab="test">Open Test Scores</button>` : `<button type="button" class="hk-btn sm primary" data-test>Create Test Round</button>`}
          </div>
          <div class="hk-card-s" style="padding:12px;display:grid;gap:6px;background:var(--hk-surface2)">
            <b class="hk-sm"><i data-lucide="rocket" style="width:15px;height:15px;vertical-align:-2px;color:var(--hk-gold)"></i> Prototype Development</b>
            <span class="hk-xs hk-muted">${protoCfg.open ? `Open · ${protoDoneCnt} received` : (protoDoneCnt ? `${protoDoneCnt} received` : 'Closed / Not open yet')}</span>
            <button type="button" class="hk-btn sm" data-tab="proto">${stagePlan.hasProto ? 'Open Prototype Round' : 'Enable Prototype Round'}</button>
          </div>
          <div class="hk-card-s" style="padding:12px;display:grid;gap:6px;background:var(--hk-surface2)">
            <b class="hk-sm"><i data-lucide="trophy" style="width:15px;height:15px;vertical-align:-2px;color:var(--hk-gold)"></i> Winners &amp; Podium</b>
            <span class="hk-xs hk-muted">${winCfg.announced && (winCfg.winners || []).length ? `${winCfg.winners.length} official winners announced` : 'Decide & reveal after final round'}</span>
            <button type="button" class="hk-btn sm gold" data-tab="winners">Open Winners</button>
          </div>
        </div>
      </div>
    </div>`;
  };

  /* ---------- Prototype Development Round Tab (Config, Mandatory Fields, Offline Logistics, Horizontal Cards with Judge Feedback) ---------- */
  const protoTab = () => {
    const subCfg = C.normalizeSubmissionConfig(h.submission);
    const protoCfg = subCfg.prototype && typeof subCfg.prototype === 'object' ? subCfg.prototype : {};
    const logi = subCfg.logistics && typeof subCfg.logistics === 'object' ? subCfg.logistics : {};
    const qualifiedRegs = regs.filter(r => ['shortlisted', 'selected'].includes(r.status));
    const finalists = regs.filter(r => r.status === 'selected');
    const now = Date.now();
    const repMs = C.toMs(logi.reportingTime);
    const logiStarted = !!(repMs > 0 && now >= repMs);
    const hasLogi = !!(logi && logi.mode);

    const allProtoSubs = subs
      .map(s => {
        const em = evalMetrics(s.uid);
        return { s, r: regOf(s.uid), proto: em.proto, em };
      })
      .filter(x => !!x.proto);

    const pqLower = protoQ.trim().toLowerCase();
    const filteredProtoSubs = allProtoSubs.filter(x => {
      if(protoFilt === 'finalists' && x.r?.status !== 'selected') return false;
      if(protoFilt === 'judged' && !x.em.judgeArr.length) return false;
      if(protoFilt === 'unscored' && (x.em.protoScore != null || x.em.judgeArr.length > 0)) return false;
      if(pqLower){
        const hay = [
          x.proto?.title,
          x.proto?.details,
          x.s?.teamName,
          x.s?.leaderName,
          x.r?.teamName,
          x.r?.name,
          x.r?.email,
          x.r?.college
        ].join(' ').toLowerCase();
        if(!hay.includes(pqLower)) return false;
      }
      return true;
    }).sort((a, b) => ((b.em.protoScore ?? -1) - (a.em.protoScore ?? -1)) || ((b.proto?.submittedAtMs || 0) - (a.proto?.submittedAtMs || 0)));

    return `<div class="hk-stack">
      <div class="hk-card-s hk-rev-banner">
        <div>
          <span class="hk-eyebrow" style="color:var(--hk-p)">Prototype Development Round</span>
          <h2 style="font-size:1.25rem;margin-top:2px">Prototype Builds, Offline Logistics &amp; Judge Scores</h2>
          <p class="hk-sm hk-muted" style="margin-top:2px">Configure mandatory repository/live link fields, post offline reporting details (auto-hides on participants' view once started), and review prototype cards with judge notes.</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <span class="hk-chip ${protoCfg.open ? '' : 'neutral'}">Form: ${protoCfg.open ? 'Open' : 'Closed'}</span>
          <span class="hk-chip ${allProtoSubs.length ? 'sky' : 'neutral'}">Prototypes: ${allProtoSubs.length}</span>
          <span class="hk-chip ${finalists.length ? 'gold' : 'neutral'}">Finalists: ${finalists.length}</span>
          ${judgeScores.length ? `<button type="button" class="hk-btn sm gold" data-applyjudge><i data-lucide="sparkles"></i>Apply Judge Scores</button>` : ''}
        </div>
      </div>

      <!-- 1. Prototype Submission Form Configuration -->
      <section class="hk-card-s hk-stack">
        <div class="hk-sub-head">
          <div class="dh" style="margin-bottom:0">
            <i data-lucide="rocket"></i>
            <div>
              <h3>1. Prototype Form &amp; Schedule Settings</h3>
              <div class="hk-xs hk-muted">Control round timing, visible link fields, and which links are mandatory (with live verification).</div>
            </div>
          </div>
          <span class="hk-chip">${allProtoSubs.length} Received</span>
        </div>
        <form id="protoCfgForm" class="hk-form">
          <div class="hk-grid2" style="grid-template-columns:repeat(auto-fit,minmax(175px,1fr))">
            <div class="hk-field"><label>Prototype Round Status</label>
              <select class="hk-select" name="open">
                <option value="1" ${protoCfg.open ? 'selected' : ''}>Open (Active for Teams)</option>
                <option value="0" ${!protoCfg.open ? 'selected' : ''}>Closed / Hidden</option>
              </select>
            </div>
            <div class="hk-field"><label>Who Can Submit?</label>
              <select class="hk-select" name="audience">
                <option value="shortlisted" ${protoCfg.audience !== 'all' ? 'selected' : ''}>Shortlisted &amp; Finalists (${qualifiedRegs.length})</option>
                <option value="all" ${protoCfg.audience === 'all' ? 'selected' : ''}>All Non-Rejected Teams</option>
              </select>
            </div>
            <div class="hk-field"><label>Round Start Time <small>optional</small></label>
              <input class="hk-input" type="datetime-local" name="start" value="${C.toLocalInput(protoCfg.startMs)}">
            </div>
            <div class="hk-field"><label>Submission Deadline</label>
              <input class="hk-input" type="datetime-local" name="deadline" value="${C.toLocalInput(protoCfg.deadlineMs)}">
            </div>
            <div class="hk-field"><label>Result Reveal Time <small>optional</small></label>
              <input class="hk-input" type="datetime-local" name="resultRevealAt" value="${C.toLocalInput(protoCfg.resultRevealMs)}">
            </div>
          </div>

          <div class="hk-field"><label>Round Title</label>
            <input class="hk-input" name="title" maxlength="90" value="${esc(protoCfg.title || 'Prototype Development Round')}" placeholder="e.g. Prototype Development Round">
          </div>

          <div class="hk-field">
            <label>Requested Fields &amp; Mandatory Rules <small>tick Mandatory to require that link</small></label>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;padding:12px;border-radius:12px;border:1.5px solid var(--hk-line);background:var(--hk-surface2)">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                <label class="hk-check"><input type="checkbox" name="askRepo" ${protoCfg.askRepo !== false ? 'checked' : ''}><span>GitHub Repo</span></label>
                <label class="hk-check hk-xs"><input type="checkbox" name="reqRepo" ${protoCfg.reqRepo ? 'checked' : ''}><span>Mandatory</span></label>
              </div>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                <label class="hk-check"><input type="checkbox" name="askDemo" ${protoCfg.askDemo !== false ? 'checked' : ''}><span>Live Prototype URL</span></label>
                <label class="hk-check hk-xs"><input type="checkbox" name="reqDemo" ${protoCfg.reqDemo ? 'checked' : ''}><span>Mandatory</span></label>
              </div>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                <label class="hk-check"><input type="checkbox" name="askVideo" ${protoCfg.askVideo ? 'checked' : ''}><span>Demo Video</span></label>
                <label class="hk-check hk-xs"><input type="checkbox" name="reqVideo" ${protoCfg.reqVideo ? 'checked' : ''}><span>Mandatory</span></label>
              </div>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                <label class="hk-check"><input type="checkbox" name="askExtra" ${protoCfg.askExtra ? 'checked' : ''}><span>Figma / Extra Docs</span></label>
                <label class="hk-check hk-xs"><input type="checkbox" name="reqExtra" ${protoCfg.reqExtra ? 'checked' : ''}><span>Mandatory</span></label>
              </div>
            </div>
          </div>

          <div class="hk-field"><label>Build Instructions &amp; Rules</label>
            <textarea class="hk-textarea" name="instructions" style="min-height:76px" maxlength="800" placeholder="e.g. Deploy your working prototype link, push full code to a public GitHub repo, and verify your links before submitting.">${esc(protoCfg.instructions || '')}</textarea>
          </div>
          <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap">
            <button type="submit" class="hk-btn primary"><i data-lucide="save"></i>Save &amp; Push Prototype Settings</button>
          </div>
        </form>
      </section>

      <!-- 2. Submitted Prototypes Horizontal Cards with Judge Feedback & Scores -->
      <section class="hk-card-s hk-stack">
        <div class="hk-sub-head">
          <div class="dh" style="margin-bottom:0">
            <i data-lucide="layout-list"></i>
            <div>
              <h3>2. Submitted Prototypes &amp; Judge Panel Notes (${filteredProtoSubs.length}/${allProtoSubs.length})</h3>
              <div class="hk-xs hk-muted">Search by team or leader name. See every judge score, criterion note, and reason right on the card.</div>
            </div>
          </div>
          ${judgeScores.length ? `<button type="button" class="hk-btn sm gold" id="applyJudgeAvgBtn"><i data-lucide="sparkles"></i>Apply Judge Scores</button>` : ''}
        </div>

        <div class="hk-toolbar">
          <div class="hk-search"><i data-lucide="search"></i><input class="hk-input" id="protoSearch" value="${esc(protoQ)}" placeholder="Search team name, leader name, project title, college…"></div>
          <select class="hk-select" id="protoFilter" style="width:auto;min-height:46px" aria-label="Filter prototypes">
            <option value="all" ${protoFilt === 'all' ? 'selected' : ''}>All Prototypes (${allProtoSubs.length})</option>
            <option value="judged" ${protoFilt === 'judged' ? 'selected' : ''}>Judge Scored (${allProtoSubs.filter(x => x.em.judgeArr.length > 0).length})</option>
            <option value="unscored" ${protoFilt === 'unscored' ? 'selected' : ''}>Needs Review (${allProtoSubs.filter(x => x.s.score == null && !x.em.judgeArr.length).length})</option>
            <option value="finalists" ${protoFilt === 'finalists' ? 'selected' : ''}>Finalists (${allProtoSubs.filter(x => x.r?.status === 'selected').length})</option>
          </select>
        </div>

        ${filteredProtoSubs.length ? `<div class="hk-proto-hlist">${filteredProtoSubs.map(({ s, r, proto, em }) => {
          const teamName = r ? (r.teamMode === 'solo' ? r.name : (r.teamName || r.name)) : (s.teamName || s.leaderName || 'Team');
          const leaderName = r?.name || s.leaderName || '';
          const isFinalist = r?.status === 'selected';
          const jList = [...(em.judgeArr || [])].sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
          return `<article class="hk-proto-hcard">
            <div class="hk-proto-hleft">
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                <b style="font-size:1.02rem">${esc(proto.title)}</b>
                <span class="hk-chip neutral">${esc(teamName)}</span>
                ${leaderName && leaderName !== teamName ? `<span class="hk-xs hk-muted">Leader: ${esc(leaderName)}</span>` : ''}
                ${isFinalist ? `<span class="hk-chip gold"><i data-lucide="award"></i>Finalist ✓</span>` : ''}
              </div>
              <p class="hk-sm hk-muted" style="margin:2px 0;white-space:pre-wrap;line-height:1.45">${esc(proto.details || s.idea || '')}</p>
              <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px">
                ${link(proto.repoUrl, 'GitHub Repo')}
                ${link(proto.demoUrl, 'Prototype URL')}
                ${link(proto.videoUrl, 'Demo Video')}
                ${link(proto.extraUrl, 'Extra Link')}
              </div>
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:4px">
                ${em.judgeAvg != null ? `<span class="hk-chip gold">Judge Avg: ${esc(em.judgeAvg)}/100 (${jList.length})</span>` : ''}
                ${s.protoScore != null ? `<span class="hk-chip">Prototype Score: ${esc(s.protoScore)}/100</span>` : (s.score != null ? `<span class="hk-chip neutral">Round 1 Project: ${esc(s.score)}/100</span>` : '')}
                <span class="hk-xs hk-muted">Updated ${C.ago(proto.submittedAtMs || s.updatedAtMs)}</span>
              </div>
            </div>

            <div class="hk-proto-hmid">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                <b class="hk-xs" style="text-transform:uppercase;letter-spacing:.06em;color:var(--hk-muted)">Judges Scores &amp; Notes (${jList.length})</b>
              </div>
              ${jList.length ? jList.map(js => `<div style="display:grid;gap:2px;padding-bottom:6px;border-bottom:1px dashed var(--hk-line)">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                  <span class="hk-xs"><b>${esc(js.judgeName || js.judgeEmail || 'Judge')}</b></span>
                  <span class="hk-chip sm gold">${esc(js.weightedScore)}/100</span>
                </div>
                ${js.comment ? `<div class="hk-judge-note">${esc(js.comment)}</div>` : '<div class="hk-xs hk-muted">No note provided.</div>'}
              </div>`).join('') : '<span class="hk-xs hk-muted">No judge evaluations yet for this team.</span>'}
            </div>

            <div class="hk-proto-hacts">
              <button type="button" class="hk-btn sm" data-openproto="${esc(s.id)}"><i data-lucide="clipboard-pen"></i>Score Prototype</button>
              ${r ? (isFinalist
                ? `<button type="button" class="hk-btn sm gold" data-unfinalist="${esc(r.id)}"><i data-lucide="award"></i>Finalist ✓</button>`
                : `<button type="button" class="hk-btn sm primary" data-finalist="${esc(r.id)}"><i data-lucide="award"></i>Mark Finalist</button>`) : ''}
              ${r ? `<button type="button" class="hk-btn sm" data-prof="${esc(r.id)}"><i data-lucide="user-round"></i>Team Profile</button>` : ''}
            </div>
          </article>`;
        }).join('')}</div>` : empty('rocket', allProtoSubs.length ? 'No matching prototypes' : 'No prototypes submitted yet', allProtoSubs.length ? 'Try clearing your search or filter.' : 'Submitted prototypes and judge evaluations will appear here as horizontal cards.')}
      </section>

      <!-- 3. Offline / Hybrid Round Logistics -->
      <section class="hk-card-s hk-stack">
        <div class="hk-sub-head">
          <div class="dh" style="margin-bottom:0">
            <i data-lucide="map-pin"></i>
            <div>
              <h3>3. Offline / Hybrid Round Reporting Details</h3>
              <div class="hk-xs hk-muted">Shown to shortlisted teams before the offline round starts, and automatically hidden once the reporting time is reached.</div>
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            ${hasLogi ? (logiStarted
              ? `<span class="hk-chip warn"><i data-lucide="eye-off"></i>Round Started · Auto-Hidden on Student Dashboards</span>`
              : `<span class="hk-chip"><i data-lucide="eye"></i>Live on Participant Dashboards</span>`) : ''}
            ${hasLogi ? `<button type="button" class="hk-btn sm danger" id="removeLogiBtn"><i data-lucide="trash-2"></i>Remove Details</button>` : ''}
          </div>
        </div>
        <form id="logiForm" class="hk-form">
          <div class="hk-grid3">
            <div class="hk-field"><label>Round Mode</label>
              <select class="hk-select" name="mode">
                <option value="offline" ${logi.mode === 'offline' ? 'selected' : ''}>Offline (In-Person Campus/Venue)</option>
                <option value="online" ${logi.mode === 'online' ? 'selected' : ''}>Online (Virtual Google Meet)</option>
                <option value="hybrid" ${logi.mode === 'hybrid' ? 'selected' : ''}>Hybrid (Online + Venue)</option>
              </select>
            </div>
            <div class="hk-field"><label>Visible To</label>
              <select class="hk-select" name="visibleTo">
                <option value="selected" ${logi.visibleTo !== 'all' ? 'selected' : ''}>Shortlisted &amp; Finalist Teams</option>
                <option value="all" ${logi.visibleTo === 'all' ? 'selected' : ''}>All Registered Teams</option>
              </select>
            </div>
            <div class="hk-field"><label>Reporting Start Time <small>auto-hides after this time</small></label>
              <input class="hk-input" type="datetime-local" name="reportingTime" value="${C.toLocalInput(logi.reportingTime)}">
            </div>
          </div>
          <div class="hk-grid2">
            <div class="hk-field"><label>Venue / Auditorium / Room</label>
              <input class="hk-input" name="venueName" value="${esc(logi.venueName || h.venue || '')}" placeholder="e.g. Main Auditorium, Block C">
            </div>
            <div class="hk-field"><label>Full Address</label>
              <input class="hk-input" name="address" value="${esc(logi.address || [h.college, h.city].filter(Boolean).join(', '))}" placeholder="Campus address &amp; city">
            </div>
          </div>
          <div class="hk-grid2">
            <div class="hk-field"><label>Google Meet / Video Call Link <small>for online/hybrid</small></label>
              <input class="hk-input" type="url" name="meetLink" value="${esc(logi.meetLink || '')}" placeholder="https://meet.google.com/...">
            </div>
            <div class="hk-field"><label>Google Maps Link <small>optional</small></label>
              <input class="hk-input" name="mapUrl" type="url" value="${esc(logi.mapUrl || '')}" placeholder="https://maps.google.com/...">
            </div>
          </div>
          <div class="hk-grid2">
            <div class="hk-field"><label>Helpdesk / Coordinator Contact</label>
              <input class="hk-input" name="deskContact" value="${esc(logi.deskContact || org.phone || org.email || '')}" placeholder="Phone or email at reporting desk">
            </div>
            <div class="hk-field"><label>Special Reporting Notes</label>
              <input class="hk-input" name="instructions" value="${esc(logi.instructions || '')}" placeholder="e.g. Carry College ID &amp; laptop charger. Check-in starts 9:30 AM.">
            </div>
          </div>
          <div style="display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap">
            <button type="submit" class="hk-btn primary"><i data-lucide="check"></i>Save Offline / Hybrid Details</button>
          </div>
        </form>
      </section>
    </div>`;
  };

  /* ---------- Final Winners & Podium Tab (Resolves Final Round Cleanly) ---------- */
  const winnersTab = () => {
    const subCfg = C.normalizeSubmissionConfig(h.submission);
    const stagePlan = C.getHackathonStagePlan(h, meta, subs);
    const winCfg = subCfg.winnerReveal && typeof subCfg.winnerReveal === 'object' ? subCfg.winnerReveal : {};
    const qualifiedRegs = regs.filter(r => ['shortlisted', 'selected'].includes(r.status));
    const finalists = regs.filter(r => r.status === 'selected');
    const announcedWinners = winCfg.announced && Array.isArray(winCfg.winners) ? winCfg.winners : [];
    const now = Date.now();
    const revealPending = !!(winCfg.announced && winCfg.revealAtMs && winCfg.revealAtMs > now);

    const candidateSource = winPool === 'qualified' && qualifiedRegs.length
      ? qualifiedRegs
      : regs.filter(r => r.status !== 'rejected');

    const scoreForCrit = em => {
      if(winCriteria === 'proto') return em.protoScore ?? -1;
      if(winCriteria === 'project') return em.subScore ?? -1;
      if(winCriteria === 'test') return em.testPct ?? -1;
      return em.combined;
    };

    const rankedCandidates = [...candidateSource]
      .map(r => {
        const em = evalMetrics(r.uid);
        const pts = scoreForCrit(em);
        const hasProto = !!em.proto;
        return { r, em, pts, hasProto };
      })
      .sort((a, b) => (b.r.status === 'selected' ? 1 : 0) - (a.r.status === 'selected' ? 1 : 0) || (b.hasProto ? 1 : 0) - (a.hasProto ? 1 : 0) || b.pts - a.pts || (b.em.protoScore ?? -1) - (a.em.protoScore ?? -1) || (b.em.subScore ?? -1) - (a.em.subScore ?? -1) || (b.em.testPct ?? -1) - (a.em.testPct ?? -1));

    const placeLabels = ['1st Prize · Champion', '2nd Prize · Runner Up', '3rd Prize · 2nd Runner Up'];
    const firstAnnouncedWin = announcedWinners[0] || null;
    const defaultWinnersMailTarget = (firstAnnouncedWin ? regs.find(r => r.uid === firstAnnouncedWin.uid) : null) || finalists[0] || rankedCandidates[0]?.r || { name: 'Team Leader', email: 'team@example.com', teamName: 'Sample Team', status: 'selected' };
    const winMailPreview = M.buildHackathonEmail('selected', {
      hackathon: h, hackathonId: h.id, reg: defaultWinnersMailTarget,
      winnerPlace: firstAnnouncedWin?.place || placeLabels[0],
      winnerPrize: firstAnnouncedWin?.prize || '',
      round: rounds[rounds.length - 1]?.name || 'Grand Finale',
      org, testMeta: meta,
      att: defaultWinnersMailTarget?.uid ? attOf(defaultWinnersMailTarget.uid) : null,
      sub: defaultWinnersMailTarget?.uid ? subOf(defaultWinnersMailTarget.uid) : null
    });

    return `<div class="hk-stack">
      <div class="hk-card-s hk-rev-banner">
        <div>
          <span class="hk-eyebrow" style="color:var(--hk-gold)">Official Finale &amp; Podium</span>
          <h2 style="font-size:1.25rem;margin-top:2px">Winners Selection &amp; Auto-Reveal Podium</h2>
          <p class="hk-sm hk-muted" style="margin-top:2px">Final winners are resolved from your final active stage (<b>${esc(stagePlan.finalRoundLabel)}</b>). Schedule an auto-reveal countdown or publish instantly.</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <span class="hk-chip">${stagePlan.roundKeys.length} Configured Round${stagePlan.roundKeys.length === 1 ? '' : 's'}</span>
          <span class="hk-chip ${finalists.length ? 'sky' : 'neutral'}">Finalists: ${finalists.length}</span>
          <span class="hk-chip ${announcedWinners.length ? 'gold' : 'neutral'}">${revealPending ? 'Scheduled Countdown' : `Winners: ${announcedWinners.length}`}</span>
        </div>
      </div>

      ${revealPending ? `<div class="hk-countdown gold">
        <i data-lucide="timer"></i>
        <span>Winners Podium auto-reveals on <b>${C.fmtDT(winCfg.revealAtMs)}</b></span>
        <span class="tval" id="winRevealCd" data-win-cd="${winCfg.revealAtMs}">${C.countdownText(winCfg.revealAtMs, now)}</span>
        <button type="button" class="hk-btn sm gold" data-revealwinnow><i data-lucide="zap"></i>Reveal Right Now</button>
      </div>` : ''}

      <section class="hk-card-s hk-stack hk-win-studio" id="winSection">
        <div class="hk-sub-head">
          <div class="dh" style="margin-bottom:0">
            <i data-lucide="trophy" style="color:var(--hk-gold)"></i>
            <div>
              <h3>Final Round Ranking &amp; Podium Controls</h3>
              <div class="hk-xs hk-muted">Rank qualified teams, customize place titles &amp; prizes, and set the automatic public reveal countdown.</div>
            </div>
          </div>
          ${winCfg.announced ? `<button type="button" class="hk-btn sm danger" data-unannouncewin>Hide Public Podium</button>` : ''}
        </div>

        <form id="autoWinForm" class="hk-form">
          <div class="hk-grid2" style="grid-template-columns:repeat(auto-fit,minmax(175px,1fr))">
            <div class="hk-field"><label>Candidate Pool</label>
              <select class="hk-select" id="winPoolSel" name="pool">
                <option value="qualified" ${winPool === 'qualified' ? 'selected' : ''}>Shortlisted &amp; Finalists (${qualifiedRegs.length})</option>
                <option value="all" ${winPool === 'all' ? 'selected' : ''}>All Active Teams (${regs.filter(r => r.status !== 'rejected').length})</option>
              </select>
            </div>
            <div class="hk-field"><label>Final Decision Criteria</label>
              <select class="hk-select" id="winCritSel" name="criteria">
                ${stagePlan.hasProto ? `<option value="proto" ${winCriteria === 'proto' ? 'selected' : ''}>Prototype Development Score (Recommended)</option>` : ''}
                <option value="combined" ${winCriteria === 'combined' ? 'selected' : ''}>Combined (Test + Project)</option>
                <option value="project" ${winCriteria === 'project' ? 'selected' : ''}>Project Review Score</option>
                ${meta ? `<option value="test" ${winCriteria === 'test' ? 'selected' : ''}>Screening Test Score</option>` : ''}
              </select>
            </div>
            <div class="hk-field"><label>How Many Top Winners?</label>
              <input class="hk-input" id="winTopNIn" type="number" min="1" max="${Math.max(1, rankedCandidates.length)}" name="topN" value="${Math.min(winTopN, Math.max(1, rankedCandidates.length))}">
            </div>
            <div class="hk-field"><label>Auto-Reveal Date &amp; Time <small>blank = Reveal Now</small></label>
              <input class="hk-input" type="datetime-local" name="revealAt" value="${C.toLocalInput(winCfg.revealAtMs)}">
            </div>
          </div>

          ${rankedCandidates.length ? `<div class="hk-stack" style="gap:8px">
            <small class="hk-eyebrow">Preview Top ${Math.min(winTopN, rankedCandidates.length)} Winner Candidates &amp; Assign Prizes</small>
            ${rankedCandidates.slice(0, Math.min(winTopN, rankedCandidates.length)).map((c, idx) => {
              const tName = c.r.teamMode === 'solo' ? c.r.name : (c.r.teamName || c.r.name);
              const existingW = (winCfg.winners || []).find(w => w.uid === c.r.uid);
              return `<div class="hk-win-pick-row">
                <span class="hk-rank top${Math.min(idx + 1, 3)}">#${idx + 1}</span>
                <div style="flex:1;min-width:160px">
                  <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                    <b>${esc(tName)}</b>
                    ${statusChipHtml(c.r.status)}
                    ${c.hasProto ? '<span class="hk-chip sky">Prototype ✓</span>' : ''}
                  </div>
                  <div class="hk-xs hk-muted">${esc(c.r.name)} · ${c.pts >= 0 ? `Score: <b>${c.pts}%</b>` : 'Not scored yet'}${c.em.judgeAvg != null ? ` (Judges ${c.em.judgeAvg}/100)` : ''}${c.em.sub ? ` · ${esc(c.em.sub.title)}` : ''}</div>
                </div>
                <input class="hk-input" style="max-width:190px;min-height:40px" data-wplace="${esc(c.r.uid)}" value="${esc(existingW?.place || placeLabels[idx] || `${idx + 1}th Place`)}" placeholder="Place label">
                <input class="hk-input" style="max-width:210px;min-height:40px" data-wprize="${esc(c.r.uid)}" value="${esc(existingW?.prize || '')}" placeholder="Prize (e.g. ₹25,000 + Trophy)">
              </div>`;
            }).join('')}
          </div>` : '<p class="hk-sm hk-muted">Shortlist teams first (or switch Candidate Pool to All Active Teams).</p>'}

          <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap">
            <button type="submit" class="hk-btn gold lg" ${rankedCandidates.length ? '' : 'disabled'}><i data-lucide="trophy"></i>Decide Winners &amp; Publish Official Podium</button>
          </div>
        </form>

        ${announcedWinners.length ? `<div class="hk-winners-box" style="margin-top:8px">
          <div class="wb-head">
            <div style="display:flex;align-items:center;gap:8px"><span class="hk-win-ic"><i data-lucide="trophy"></i></span><div><b>Official Announced Winners (${announcedWinners.length})</b><div class="hk-xs hk-muted">${revealPending ? `Countdown active · reveals ${C.fmtDT(winCfg.revealAtMs)}` : 'Live on participants\' dashboards & My Hackathons cards'}</div></div></div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" class="hk-btn sm primary" data-tab="certs"><i data-lucide="award"></i>Generate Winner Certificates</button>
              <button type="button" class="hk-btn sm gold" data-mailwinners><i data-lucide="send"></i>Open Auto-Emailer for Winners</button>
            </div>
          </div>
          <div class="hk-winners-grid">${announcedWinners.map((wMeta, wi) => {
            const w = regs.find(x => x.uid === wMeta.uid) || { id: wMeta.regId || '', uid: wMeta.uid, name: wMeta.leaderName || 'Winner', teamName: wMeta.teamName || '', email: '', phone: '' };
            const tName = wMeta.teamName || w.teamName || w.name;
            return `<div class="hk-winner-card">
              <div class="wc-top"><span class="hk-rank top${Math.min(wi + 1, 3)}">${esc(wMeta.place || `Winner #${wi + 1}`)}</span>${wMeta.prize ? `<span class="hk-chip gold">${esc(wMeta.prize)}</span>` : ''}</div>
              ${w.id ? `<button type="button" class="hk-rowlink" data-prof="${esc(w.id)}"><b>${esc(tName)}</b></button>` : `<b>${esc(tName)}</b>`}
              <div class="hk-xs hk-muted">${esc(w.name)}${w.email ? ' · ' + esc(w.email) : ''}</div>
              ${w.id ? `<div class="wc-acts">
                <button type="button" class="hk-btn sm primary" data-winchan="${esc(w.id)}:platform"><i data-lucide="sparkles"></i>Auto Email</button>
                <button type="button" class="hk-btn sm" data-winchan="${esc(w.id)}:gmail"><i data-lucide="mail"></i>Gmail</button>
                ${w.phone ? `<button type="button" class="hk-btn sm" data-winchan="${esc(w.id)}:whatsapp"><i data-lucide="message-circle"></i>WhatsApp</button>` : ''}
              </div>` : ''}
            </div>`;
          }).join('')}</div>

          <div class="hk-mailprev" style="margin-top:4px">
            <div class="mh" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <div><small style="opacity:.8;letter-spacing:.1em;text-transform:uppercase;display:block;font-size:.66rem">Live Auto-Filled Winner Message Preview (Includes Venue / Meet Logistics &amp; Prize)</small><span>${esc(winMailPreview.subject)}</span></div>
              <div style="display:flex;gap:6px">
                <button type="button" class="hk-btn sm" style="background:rgba(255,255,255,.16);border-color:rgba(255,255,255,.35);color:#fff" data-wprevtoggle>${winMailMode === 'whatsapp' ? 'View Email Format' : 'View WhatsApp Format'}</button>
              </div>
            </div>
            <pre class="mb hk-mailpre">${esc(winMailMode === 'whatsapp' ? winMailPreview.whatsappText : winMailPreview.body)}</pre>
          </div>
        </div>` : ''}
      </section>
    </div>`;
  };

  /* ---------- Mailer & Outreach Tab (inspired by Role Mailer) ---------- */
  function queueAddRegs(list, defaultChannel = mailer.channel){
    let added = 0;
    for(const r of list){
      const em = (r.email || '').trim().toLowerCase();
      const ph = (r.phone || '').replace(/\D/g, '').slice(-10);
      if(!em && !ph) continue;
      if(mailer.queue.some(q => (r.id && q.regId === r.id) || (em && q.email.toLowerCase() === em) || (ph.length === 10 && q.phone.replace(/\D/g, '').slice(-10) === ph))){
        continue;
      }
      const ch = defaultChannel === 'platform' && !r.id ? (em ? 'gmail' : 'whatsapp') : defaultChannel;
      const alreadySent = r.id ? M.isMailSent(r, mailer.kind, localMail) : !!localMail.sentMap?.[`email:${em}:${mailer.kind}`];
      mailer.queue.push({
        qid: `mq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        regId: r.id || '',
        uid: r.uid || '',
        reg: r.id ? r : null,
        name: r.name || (em ? em.split('@')[0] : ph),
        email: r.email || '',
        phone: r.phone || '',
        teamName: r.teamName || '',
        status: r.status || 'guest',
        channel: ch,
        source: r.source || (r.id ? 'Registered' : 'Manual'),
        sent: alreadySent,
        sentCount: alreadySent ? 1 : 0
      });
      added++;
    }
    return added;
  }

  function syncQueueSentFlags(){
    mailer.queue.forEach(item => {
      const reg = item.regId ? regs.find(r => r.id === item.regId) : null;
      const em = (item.email || '').trim().toLowerCase();
      item.sent = reg ? M.isMailSent(reg, mailer.kind, localMail) : !!localMail.sentMap?.[`email:${em}:${mailer.kind}`];
    });
  }

  function getMailerPreviewContext(){
    const first = mailer.queue.find(x => !x.sent) || mailer.queue[0] || regs[0] || { name: 'Team Leader', email: 'team@example.com', teamMode: 'team', teamName: 'Sample Team' };
    const regObj = first.reg || (first.regId ? regs.find(r => r.id === first.regId) : first) || first;
    return {
      regObj,
      mail: M.buildHackathonEmail(mailer.kind, {
        hackathon: h,
        hackathonId: h.id,
        reg: regObj,
        round: mailer.roundName,
        note: mailer.note,
        scheduleText: mailer.scheduleText || defaultScheduleForKind(mailer.kind, mailer.roundName),
        meetLink: mailer.meetLink,
        customSubject: mailer.customSubject,
        org,
        testMeta: meta,
        att: regObj?.uid ? attOf(regObj.uid) : null,
        sub: regObj?.uid ? subOf(regObj.uid) : null
      })
    };
  }
  const getMailerPreviewData = () => getMailerPreviewContext().mail;

  function mailTab(){
    syncQueueSentFlags();
    const pendTest = regs.filter(r => r.status !== 'rejected' && meta && !attOf(r.uid)?.submittedAtMs);
    const pendSub = regs.filter(r => r.status !== 'rejected' && h.submission?.open !== false && !subOf(r.uid));
    const shortlisted = regs.filter(r => r.status === 'shortlisted');
    const selected = regs.filter(r => r.status === 'selected');
    const unmailed = regs.filter(r => !M.isMailSent(r, null, localMail));
    const tplMeta = M.TPL_BY_KEY[mailer.kind] || M.MAIL_TPLS[0];
    const quickMatches = regs.filter(r => !mailer.quickQ || [r.name, r.email, r.phone, r.teamName, r.college].join(' ').toLowerCase().includes(mailer.quickQ)).slice(0, 10);
    const prev = getMailerPreviewData();
    const sentInQ = mailer.queue.filter(x => x.sent).length;
    const logs = getLogs();
    const recQ = mailer.recSearch.toLowerCase();
    const recList = logs.filter(l =>
      (mailer.recKind === 'all' || l.kind === mailer.recKind) &&
      (mailer.recChannel === 'all' || (l.channel || 'platform') === mailer.recChannel) &&
      (!recQ || [l.to, l.toName, l.phone, l.teamName, l.subject, l.note].join(' ').toLowerCase().includes(recQ))
    );

    return `<div class="hk-stack">
      <div class="hk-card-s hk-mailpanel">
        <div class="hk-mailpanel-head">
          <div><b><i data-lucide="send"></i>Smart Team Mailer &amp; Outreach</b><div class="hk-sm hk-muted">Auto-generated structured emails for every hackathon stage, with optional custom note, live preview &amp; multi-channel sending.</div></div>
          <div class="hk-chseg" role="group" aria-label="Default dispatch channel">
            <button type="button" class="${mailer.channel === 'platform' ? 'on' : ''}" data-mch="platform"><i data-lucide="sparkles"></i>Auto Email</button>
            <button type="button" class="${mailer.channel === 'gmail' ? 'on' : ''}" data-mch="gmail"><i data-lucide="mail"></i>Gmail / Mail</button>
            <button type="button" class="${mailer.channel === 'whatsapp' ? 'on wa' : ''}" data-mch="whatsapp"><i data-lucide="message-circle"></i>WhatsApp</button>
          </div>
        </div>

        <label class="hk-eyebrow" style="display:block;margin-top:4px">1. Choose Auto-Generated Template</label>
        <div class="hk-tplgrid" id="mtGrid">
          ${M.MAIL_TPLS.map(t => `<button type="button" class="hk-tpl ${mailer.kind === t.key ? 'on' : ''}" data-mtpl="${t.key}">
            <i data-lucide="${t.icon}"></i>
            <span class="hk-tpl-meta"><b>${esc(t.label)}</b><small>${esc(t.desc)}</small></span>
          </button>`).join('')}
        </div>

        <div class="hk-grid2" style="margin-top:4px">
          ${tplMeta.supportsRound ? `<div class="hk-field"><label>Round / Stage</label>${rounds.length
            ? `<select class="hk-select" id="mtRound">${rounds.map(r => `<option value="${esc(r.name)}" ${mailer.roundName === r.name ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>`
            : `<input class="hk-input" id="mtRound" value="${esc(mailer.roundName)}" placeholder="e.g. Idea Round / Final Presentation">`}</div>` : ''}
          ${tplMeta.supportsSchedule ? `<div class="hk-field"><label>Schedule / Timing <small>auto-filled or custom</small></label><input class="hk-input" id="mtSched" value="${esc(mailer.scheduleText)}" placeholder="${esc(defaultScheduleForKind(mailer.kind, mailer.roundName) || 'e.g. 20 Nov, 10:00 AM IST')}"></div>` : ''}
          <div class="hk-field"><label>Venue / Google Meet Link <small>optional</small></label><input class="hk-input" id="mtMeet" value="${esc(mailer.meetLink)}" placeholder="e.g. https://meet.google.com/... or Room 204"></div>
          <div class="hk-field"><label>Subject Override <small>leave blank to auto-generate</small></label><input class="hk-input" id="mtSubj" value="${esc(mailer.customSubject)}" placeholder="${esc(prev.subject)}"></div>
        </div>

        <div class="hk-field">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <label style="margin:0">Custom Note / Organiser Instructions <small>optional · updates preview live</small></label>
            <div class="hk-sniprow">${M.QUICK_NOTE_SNIPPETS.map((s, i) => `<button type="button" class="hk-snip" data-snip="${i}" title="${esc(s)}">+ ${esc(s.slice(0, 26))}…</button>`).join('')}</div>
          </div>
          <textarea class="hk-textarea" id="mtNote" maxlength="1200" style="min-height:84px" placeholder="Add any custom note, reporting desk details, evaluation feedback, or reminder to inject into the email…">${esc(mailer.note)}</textarea>
        </div>

        <div class="hk-quickbox">
          <div class="hk-quickhead">
            <b>2. Build Recipient Send List</b>
            <div class="hk-quickloads">
              ${meta ? `<button type="button" class="hk-btn sm" data-qload="pend_test"><i data-lucide="clipboard-check"></i>+ Pending Test (${pendTest.length})</button>` : ''}
              <button type="button" class="hk-btn sm" data-qload="pend_sub"><i data-lucide="lightbulb"></i>+ No Submission (${pendSub.length})</button>
              <button type="button" class="hk-btn sm" data-qload="shortlisted"><i data-lucide="sparkles"></i>+ Shortlisted (${shortlisted.length})</button>
              <button type="button" class="hk-btn sm" data-qload="selected"><i data-lucide="trophy"></i>+ Selected (${selected.length})</button>
              <button type="button" class="hk-btn sm" data-qload="unmailed"><i data-lucide="mail-plus"></i>+ Not Emailed (${unmailed.length})</button>
              <button type="button" class="hk-btn sm" data-qload="all"><i data-lucide="users"></i>+ All Teams (${regs.length})</button>
            </div>
          </div>
          <div class="hk-quicksearch">
            <div class="hk-search" style="flex:1;min-width:220px"><i data-lucide="search"></i><input class="hk-input" id="mqSearch" value="${esc(mailer.quickQ)}" placeholder="Search team leader, Gmail, phone, college to add…"></div>
            <button type="button" class="hk-btn sm" data-togglepaste><i data-lucide="clipboard-paste"></i>Paste Emails / Phones</button>
            <label class="hk-btn sm" style="cursor:pointer"><i data-lucide="upload"></i>Upload CSV / TXT<input type="file" id="mqCsv" accept=".csv,.txt,.json,.tsv" style="display:none"></label>
          </div>
          ${quickMatches.length ? `<div class="hk-pickchips">${quickMatches.map(r => `<button type="button" class="hk-pickchip" data-qadd="${esc(r.id)}"><b>${esc(r.name)}</b><span>${esc(r.teamName || r.email)}</span><i data-lucide="plus"></i></button>`).join('')}</div>` : `<div class="hk-xs hk-muted" style="margin-top:6px">No registered teams match "${esc(mailer.quickQ)}".</div>`}
          ${mailer.showPaste ? `<div class="hk-pastebox">
            <label class="hk-sm" style="font-weight:700">Paste comma-separated emails, phones, CSV lines, or JSON</label>
            <textarea class="hk-textarea" id="mqPasteTxt" style="min-height:76px" placeholder="Rahul Sharma, rahul@gmail.com, 9876543210&#10;priya@college.edu"></textarea>
            <div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" class="hk-btn sm ghost" data-togglepaste>Close</button><button type="button" class="hk-btn sm primary" data-analyze>Analyze &amp; Add to List</button></div>
          </div>` : ''}
        </div>

        ${mailer.queue.length ? `<div class="hk-mailq">
          <div class="hk-mailq-head">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <b>Recipient Send Queue (${sentInQ}/${mailer.queue.length} Sent ✓)</b>
              <span class="hk-chip ${sentInQ === mailer.queue.length ? '' : 'warn'}">${mailer.queue.length - sentInQ} pending</span>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
              <button type="button" class="hk-btn sm ${mailer.queue.every(x => !x.sent) ? '' : ''}" data-qallch="platform">All Auto</button>
              <button type="button" class="hk-btn sm" data-qallch="gmail">All Gmail</button>
              <button type="button" class="hk-btn sm" data-qallch="whatsapp">All WhatsApp</button>
              <button type="button" class="hk-btn sm ${mailer.queue.some(x => !x.sent) ? 'primary' : 'gold'}" data-qsendnext><i data-lucide="${mailer.queue.every(x => x.sent) ? 'check-circle-2' : 'send'}"></i>${mailer.queue.every(x => x.sent) ? `All ${mailer.queue.length} Sent ✓` : `Send Next (${mailer.queue.length - sentInQ} left)`}</button>
              <button type="button" class="hk-btn sm gold" data-qsendall><i data-lucide="zap"></i>Send All Pending</button>
              <button type="button" class="hk-btn sm" data-qclearsent>Clear Sent</button>
              <button type="button" class="hk-btn sm danger" data-qclearall>Clear All</button>
            </div>
          </div>
          <div class="hk-mailq-list">
            ${mailer.queue.map((item, idx) => `<div class="hk-qrow ${item.sent ? 'sent' : ''}">
              <div class="hk-qrow-main">
                <span class="hk-qidx">${item.sent ? '✓' : `#${idx + 1}`}</span>
                <div class="hk-qwho">
                  <b>${esc(item.name)}</b>${item.teamName ? ` <span class="hk-chip neutral">${esc(item.teamName)}</span>` : ''}
                  <div class="hk-xs hk-muted">${esc(item.email || 'no email')}${item.phone ? ' · ' + esc(item.phone) : ''} · ${esc(item.source)}</div>
                </div>
              </div>
              <div class="hk-qrow-acts">
                <select class="hk-select sm" data-qch="${esc(item.qid)}" aria-label="Delivery channel">
                  ${item.regId ? `<option value="platform" ${item.channel === 'platform' ? 'selected' : ''}>⚡ Auto Email</option>` : ''}
                  <option value="gmail" ${item.channel === 'gmail' ? 'selected' : ''}>✉️ Gmail / Mail</option>
                  <option value="whatsapp" ${item.channel === 'whatsapp' ? 'selected' : ''}>💬 WhatsApp</option>
                </select>
                <button type="button" class="hk-mailbtn ${item.sent ? 'sent' : 'ready'}" data-qsend="${esc(item.qid)}">
                  <i data-lucide="${item.sent ? 'check-circle-2' : (item.channel === 'whatsapp' ? 'message-circle' : 'send')}"></i>
                  <span>${item.sent ? 'Mail Sent ✓' : (item.channel === 'whatsapp' ? 'Send WhatsApp' : 'Send Mail')}</span>
                </button>
                <button type="button" class="hk-btn icon sm ghost" data-qrm="${esc(item.qid)}" aria-label="Remove from queue"><i data-lucide="x"></i></button>
              </div>
            </div>`).join('')}
          </div>
        </div>` : ''}

        <div class="hk-mailprev" style="margin-top:8px">
          <div class="mh" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
            <div>
              <small style="opacity:.8;letter-spacing:.1em;text-transform:uppercase;display:block;font-size:.68rem">Live ${mailer.previewMode === 'whatsapp' ? 'WhatsApp Message' : 'Email'} Preview</small>
              <span id="mtPrevSubj">${esc(prev.subject)}</span>
            </div>
            <div style="display:flex;gap:6px">
              <button type="button" class="hk-btn sm" style="background:rgba(255,255,255,.16);border-color:rgba(255,255,255,.35);color:#fff" data-mprev="${mailer.previewMode === 'whatsapp' ? 'email' : 'whatsapp'}">${mailer.previewMode === 'whatsapp' ? 'View Email Format' : 'View WhatsApp Format'}</button>
              <button type="button" class="hk-btn sm" style="background:rgba(255,255,255,.16);border-color:rgba(255,255,255,.35);color:#fff" data-mcopy><i data-lucide="copy"></i>Copy</button>
            </div>
          </div>
          <pre class="mb hk-mailpre" id="mtPrevBody">${esc(mailer.previewMode === 'whatsapp' ? prev.whatsappText : prev.body)}</pre>
          <div id="mtPrevQrBox" class="${mailer.kind === 'venue_pass' ? '' : 'hk-hidden'}" style="margin:0 14px 12px;padding:12px;border-radius:12px;background:#f4fbf7;border:1.5px dashed #178a54;display:${mailer.kind === 'venue_pass' ? 'flex' : 'none'};align-items:center;gap:14px;flex-wrap:wrap">
            <img id="mtPrevQrImg" alt="Venue QR Pass" style="width:112px;height:112px;border-radius:8px;background:#fff;padding:6px;border:1px solid #d1fae5;object-fit:contain">
            <div style="flex:1;min-width:190px">
              <div class="hk-xs" style="color:#0c5535;font-weight:700;text-transform:uppercase;letter-spacing:.08em">Attached Venue QR Pass Image</div>
              <div id="mtPrevQrMeta" class="hk-sm" style="margin:2px 0 4px;font-weight:600;color:#0f172a">Preparing pass…</div>
              <code id="mtPrevQrCode" class="hk-xs" style="display:inline-block;padding:2px 7px;border-radius:6px;background:#e6f6ee;color:#0c5535;word-break:break-all"></code>
              <div class="hk-xs hk-muted" style="margin:4px 0 8px">Auto Email attaches this QR inline &amp; as PNG. Gmail/WhatsApp also downloads &amp; copies the QR card for quick attachment.</div>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button type="button" class="hk-btn sm primary" data-mqr-dl><i data-lucide="download"></i>Download QR Pass</button>
                <button type="button" class="hk-btn sm" data-mqr-copy><i data-lucide="copy"></i>Copy QR Image</button>
              </div>
            </div>
          </div>
          <div class="ms hk-xs">From: <b>team@campusconnectone.online</b> (Auto) or your Gmail · Replies to: <b>${esc(org.email || 'host email')}</b> · Auto-includes portal links &amp; team context.</div>
        </div>
      </div>

      <div class="hk-card-s">
        <div class="hk-quickhead" style="margin-bottom:10px">
          <div><b><i data-lucide="history"></i>Sent Mails &amp; Messages History</b> <span class="hk-chip">${logs.length} sent</span></div>
          <span class="hk-xs hk-muted">Showing ${recList.length} of ${logs.length}</span>
        </div>
        <div class="hk-toolbar" style="margin-bottom:12px">
          <div class="hk-search"><i data-lucide="search"></i><input class="hk-input" id="recSearch" value="${esc(mailer.recSearch)}" placeholder="Search recipient name, Gmail, phone, subject or note…"></div>
          <select class="hk-select" id="recKind" style="width:auto;min-height:44px"><option value="all">All templates</option>${M.MAIL_TPLS.map(t => `<option value="${t.key}" ${mailer.recKind === t.key ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select>
          <select class="hk-select" id="recChan" style="width:auto;min-height:44px"><option value="all">All channels</option><option value="platform" ${mailer.recChannel === 'platform' ? 'selected' : ''}>Platform Auto-Email</option><option value="gmail" ${mailer.recChannel === 'gmail' ? 'selected' : ''}>Gmail / Mail App</option><option value="whatsapp" ${mailer.recChannel === 'whatsapp' ? 'selected' : ''}>WhatsApp</option></select>
        </div>
        ${recList.length ? `<div class="hk-stack" style="gap:8px">${recList.slice(0, 60).map(l => {
          const tMeta = M.TPL_BY_KEY[l.kind] || { short: l.kind || 'Update' };
          const chBadge = l.channel === 'whatsapp'
            ? '<span class="hk-chip"><i data-lucide="message-circle"></i>WhatsApp</span>'
            : (l.channel === 'gmail' ? '<span class="hk-chip neutral"><i data-lucide="mail"></i>Gmail</span>' : '<span class="hk-chip gold"><i data-lucide="sparkles"></i>Auto Email</span>');
          return `<div class="hk-lrow" style="align-items:center">
            <div style="min-width:0;flex:1">
              <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">${chBadge}<span class="hk-chip neutral">${esc(tMeta.short)}</span><b>${esc(l.toName || l.to || l.phone || 'Team')}</b>${l.teamName ? `<span class="hk-xs hk-muted">(${esc(l.teamName)})</span>` : ''}</div>
              <div class="hk-xs hk-muted" style="margin-top:4px;overflow-wrap:anywhere">${esc(l.to || l.phone)} · ${esc(l.subject || '')}</div>
              <div class="hk-xs hk-muted" style="margin-top:2px">Sent ${C.fmtDT(l.createdAtMs)}${l.roundName ? ` · Round: ${esc(l.roundName)}` : ''}${l.note ? ` · Note: "${esc(l.note.slice(0, 80))}${l.note.length > 80 ? '…' : ''}"` : ''}</div>
            </div>
            <button type="button" class="hk-mailbtn sent" data-resend="${esc(l.id)}"><i data-lucide="check-circle-2"></i><span>Send Again</span></button>
          </div>`;
        }).join('')}</div>` : empty('mail', logs.length ? 'No matching sent records' : 'No mails sent yet', logs.length ? 'Try clearing the search or filter.' : 'Emails & WhatsApp updates you send to teams appear here with timestamps and 1-tap resend.')}
      </div>
    </div>`;
  }

  const certOf = (uid, category) => certs.find(c => c.uid === uid && c.category === category);
  const getSavedSignatory = () => HC.resolveHostSignature(ownerProfile || S.hk, h, S.hk);
  const getWinnerCandidates = () => {
    const winCfg = h.submission?.winnerReveal || {};
    const announced = Array.isArray(winCfg.winners) ? winCfg.winners : [];
    const teamWinners = announced.length
      ? announced.map((w, idx) => {
          const reg = regs.find(x => (w.uid && x.uid === w.uid) || (w.regId && x.id === w.regId))
            || { id: w.regId || `${h.id}_${w.uid}`, uid: w.uid, name: w.leaderName || w.teamName || 'Winner', teamName: w.teamName || '', teamMode: w.teamName ? 'team' : 'solo', college: w.college || '', email: '' };
          const sub = subOf(reg.uid);
          return {
            reg,
            rank: idx + 1,
            defaultRankTitle: w.place || HC.rankLabelForIndex(idx),
            prize: w.prize || '',
            projectTitle: w.projectTitle || sub?.title || '',
            scoreLabel: w.scoreLabel || '',
            isAnnounced: true
          };
        }).filter(x => x.reg?.uid)
      : regs.filter(r => r.status === 'selected')
          .map(r => ({ r, em: evalMetrics(r.uid) }))
          .sort((a, b) => (b.em.protoScore ?? -1) - (a.em.protoScore ?? -1) || b.em.combined - a.em.combined || (b.em.subScore ?? -1) - (a.em.subScore ?? -1))
          .map((x, idx) => ({
            reg: x.r,
            rank: idx + 1,
            defaultRankTitle: HC.rankLabelForIndex(idx),
            prize: '',
            projectTitle: x.em.sub?.title || '',
            scoreLabel: x.em.protoScore != null ? `${x.em.protoScore}%` : (x.em.combined >= 0 ? `${x.em.combined}%` : ''),
            isAnnounced: false
          }));

    const out = [];
    teamWinners.forEach(tw => {
      HC.expandRegMemberRecipients(tw.reg).forEach(rec => {
        out.push({
          ...tw,
          uid: rec.uid,
          rootUid: rec.rootUid,
          name: rec.name,
          email: rec.email,
          college: rec.college,
          teamName: rec.teamName,
          role: rec.role
        });
      });
    });
    return out;
  };

  const getParticipantOnlyRegs = () => HC.excludeWinnersFromParticipants(regs, getWinnerCandidates().map(w => w.rootUid || w.reg.uid));
  const getParticipantOnlyMembers = () => {
    const out = [];
    getParticipantOnlyRegs().forEach(r => {
      HC.expandRegMemberRecipients(r).forEach(rec => out.push(rec));
    });
    return out;
  };

  function certsTab(){
    const sig = getSavedSignatory();
    const hasSig = sig.configured;
    const winnerList = getWinnerCandidates();
    if(!certWinInit && winnerList.length){
      winnerList.forEach(w => certWinSel.add(w.uid));
      certWinInit = true;
    }

    const partOnlyMembers = getParticipantOnlyMembers();
    const partOnlyUids = new Set(partOnlyMembers.map(m => m.uid));
    certPartSel.forEach(uid => { if(!partOnlyUids.has(uid)) certPartSel.delete(uid); });
    const pq = certPartQ.trim().toLowerCase();
    const filteredParts = partOnlyMembers.filter(m => !pq || [m.name, m.teamName, m.email, m.college].join(' ').toLowerCase().includes(pq));
    const activeIssuedCount = certs.filter(c => c.status !== 'revoked').length;
    const formInitName = sig.name || org.name || S.hk?.displayName || '';
    const formInitTitle = sig.title || org.designation || (org.org ? `Organiser, ${org.org}` : 'Hackathon Organiser');

    const sigBanner = (hasSig && !editingSig) ? `<section class="hkc-sig-banner">
      <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
        <div class="hkc-sig-preview">${HC.signatureSvgHtml(sig.name, '#0C5535')}</div>
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <b>${esc(sig.name)}</b>
            <span class="hk-chip hkc-green"><i data-lucide="badge-check"></i>Digital Signature Active</span>
          </div>
          <div class="hk-xs hk-muted">${esc(sig.title)} &middot; Automatically stamps all future certificates in this &amp; upcoming hackathons</div>
        </div>
      </div>
      <button type="button" class="hk-btn sm" id="editSigBtn"><i data-lucide="pencil"></i>Edit Signatory</button>
    </section>` : `<section class="hk-card-s hk-stack">
      <div class="hk-sub-head">
        <div class="dh" style="margin-bottom:0">
          <i data-lucide="pen-tool"></i>
          <div>
            <h3>${hasSig ? 'Update Saved Digital Signature' : 'One-Time Digital Signatory Setup'}</h3>
            <div class="hk-xs hk-muted">Enter your full name once below. It stays saved on your host profile and automatically updates all future certificates with your digital signature.</div>
          </div>
        </div>
        ${hasSig ? `<button type="button" class="hk-btn sm ghost" id="cancelSigBtn">Cancel</button>` : ''}
      </div>
      <form id="sigSetupForm" class="hk-form">
        <div class="hk-grid2" style="align-items:start">
          <div class="hk-stack" style="gap:12px">
            <div class="hk-field">
              <label for="sigNameIn">Full Signatory Name *</label>
              <input class="hk-input" id="sigNameIn" name="sigName" required maxlength="60" value="${esc(formInitName)}" placeholder="e.g. Dr. Riya Sharma">
            </div>
            <div class="hk-field">
              <label for="sigTitleIn">Designation / Title <small>shown below signature</small></label>
              <input class="hk-input" id="sigTitleIn" name="sigTitle" maxlength="80" value="${esc(formInitTitle)}" placeholder="e.g. Convenor / Organiser, ${esc(org.org || h.college || 'Campus Club')}">
            </div>
            ${activeIssuedCount ? `<label class="hk-check"><input type="checkbox" id="sigSyncExistingCb"><span>Also re-sign all ${activeIssuedCount} active certificate${activeIssuedCount === 1 ? '' : 's'} already issued in this hackathon</span></label>` : ''}
          </div>
          <div id="sigLiveStamp">${HC.signatureStampPreviewHtml(formInitName, formInitTitle)}</div>
        </div>
        <div style="display:flex;justify-content:flex-end">
          <button type="submit" class="hk-btn primary"><i data-lucide="badge-check"></i>Save Digital Signature Permanently</button>
        </div>
      </form>
    </section>`;

    const winnerGenHtml = winnerList.length ? `<div class="hk-stack" style="gap:10px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
        <label class="hk-check" style="margin:0;font-weight:700"><input type="checkbox" id="certWinAll" ${winnerList.every(w => certWinSel.has(w.uid)) ? 'checked' : ''}><span>Select All Winner Members (${winnerList.length})</span></label>
        <span class="hk-xs hk-muted">${winnerList[0]?.isAnnounced ? 'Individual certificates for every member of winning teams' : 'Individual certificates for every member of finalist teams'}</span>
      </div>
      <div class="hkc-check-list">${winnerList.map(w => {
        const uid = w.uid;
        const tName = w.teamName ? `Team ${w.teamName} (${w.role}) · ` : '';
        const existing = certOf(uid, 'winner');
        const rankVal = certRankOverrides.has(uid) ? certRankOverrides.get(uid) : w.defaultRankTitle;
        return `<div class="hkc-check-row">
          <input type="checkbox" data-cwsel="${esc(uid)}" ${certWinSel.has(uid) ? 'checked' : ''} aria-label="Select ${esc(w.name)}">
          <span class="hk-rank top${Math.min(w.rank, 3)}">#${w.rank}</span>
          <div style="flex:1;min-width:170px">
            <b>${esc(w.name)}</b>
            <div class="hk-xs hk-muted">${esc(tName)}${esc(w.college || '')}${w.prize ? ` · ${esc(w.prize)}` : ''}</div>
          </div>
          <input class="hk-input" style="max-width:240px;min-height:38px" data-cwrank="${esc(uid)}" value="${esc(rankVal)}" placeholder="Rank / Title on Certificate">
          ${existing && existing.status !== 'revoked' ? '<span class="hk-chip hkc-green"><i data-lucide="check-circle-2"></i>Issued</span>' : '<span class="hk-chip neutral">Ready</span>'}
        </div>`;
      }).join('')}</div>
      <div style="display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap">
        <button type="button" class="hk-btn gold lg" id="genWinCertsBtn" ${hasSig && certWinSel.size ? '' : 'disabled'}><i data-lucide="award"></i>Generate Winner Certificates (${certWinSel.size})</button>
      </div>
    </div>` : empty('trophy', 'No Winners or Finalists Selected Yet', 'Announce winners in the Winners & Results tab (or mark Finalists) so their ranks auto-load here.', '<button type="button" class="hk-btn primary sm" data-tab="winners">Open Winners &amp; Results</button>');

    const partGenHtml = partOnlyMembers.length ? `<div class="hk-stack" style="gap:10px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
        <div class="hk-chseg" role="group" aria-label="Participant certificate audience">
          <button type="button" class="${certPartScope === 'all' ? 'on' : ''}" data-cpscope="all"><i data-lucide="users"></i>All Members (${partOnlyMembers.length})</button>
          <button type="button" class="${certPartScope === 'specific' ? 'on' : ''}" data-cpscope="specific"><i data-lucide="user-check"></i>Specific Members (${certPartSel.size})</button>
        </div>
        <span class="hk-xs hk-muted">${winnerList.length ? `Excludes winning teams (awarded Winner Certificates) · ` : ''}Generates an individual <b>Certificate of Participation</b> for each team member.</span>
      </div>
      ${certPartScope === 'specific' ? `<div class="hk-stack" style="gap:8px">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <div class="hk-search" style="flex:1;min-width:200px"><i data-lucide="search"></i><input class="hk-input" id="cpSearch" value="${esc(certPartQ)}" placeholder="Search member name, team, email or college…"></div>
          <label class="hk-check" style="margin:0;font-weight:700"><input type="checkbox" id="cpSelAll" ${filteredParts.length && filteredParts.every(m => certPartSel.has(m.uid)) ? 'checked' : ''}><span>Select Matching (${filteredParts.length})</span></label>
        </div>
        <div class="hkc-check-list">${filteredParts.map(m => {
          const ex = certOf(m.uid, 'participant');
          return `<label class="hkc-check-row" style="cursor:pointer">
            <input type="checkbox" data-cpsel="${esc(m.uid)}" ${certPartSel.has(m.uid) ? 'checked' : ''}>
            <div style="flex:1;min-width:170px">
              <b>${esc(m.name)}</b>${m.teamName ? ` <span class="hk-chip neutral">${esc(m.teamName)} · ${esc(m.role)}</span>` : ''}
              <div class="hk-xs hk-muted">${esc(m.email || '')}${m.college ? ` · ${esc(m.college)}` : ''}</div>
            </div>
            ${ex && ex.status !== 'revoked' ? '<span class="hk-chip hkc-green"><i data-lucide="check-circle-2"></i>Issued</span>' : '<span class="hk-chip neutral">Not issued</span>'}
          </label>`;
        }).join('')}</div>
      </div>` : ''}
      <div style="display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap">
        <button type="button" class="hk-btn primary lg" id="genPartCertsBtn" ${hasSig && (certPartScope === 'all' ? partOnlyMembers.length : certPartSel.size) ? '' : 'disabled'}><i data-lucide="award"></i>Generate Participation Certificates (${certPartScope === 'all' ? partOnlyMembers.length : certPartSel.size})</button>
      </div>
    </div>` : empty('users', winnerList.length ? 'All Active Teams Are Winners' : 'No Active Participants Yet', winnerList.length ? 'Winners receive official Winner Certificates in the For Winners section — they are automatically excluded from Participation Certificates.' : 'Registered teams will appear here once registrations come in.');

    // Symmetrical Issued Dashboard Filtering
    const cq = certSearch.trim().toLowerCase();
    const visibleCerts = certs.filter(c => {
      if(certFilter === 'revoked' ? c.status !== 'revoked' : c.status === 'revoked') return false;
      if(certFilter === 'winner' && c.category !== 'winner') return false;
      if(certFilter === 'participant' && c.category !== 'participant') return false;
      if(certFilter === 'engaged' && !c.certDownloadAtMs && !c.certShareAtMs && !c.certLinkedInAtMs) return false;
      if(!cq) return true;
      const reg = regOf(c.rootUid || c.uid);
      return [c.name, c.teamName, c.rankTitle, HC.certCode(c.id), c.recipientEmail || '', reg?.email || '', reg?.college || ''].join(' ').toLowerCase().includes(cq);
    });

    const activeIssued = certs.filter(c => c.status !== 'revoked');
    const winCount = activeIssued.filter(c => c.category === 'winner').length;
    const partCount = activeIssued.filter(c => c.category === 'participant').length;
    const dlCount = activeIssued.filter(c => c.certDownloadAtMs).length;
    const shCount = activeIssued.filter(c => c.certShareAtMs).length;
    const liCount = activeIssued.filter(c => c.certLinkedInAtMs).length;
    const engagedCount = activeIssued.filter(c => c.certDownloadAtMs || c.certShareAtMs || c.certLinkedInAtMs).length;
    const revCount = certs.filter(c => c.status === 'revoked').length;

    return `<div class="hk-stack">
      ${sigBanner}

      <section class="hk-card-s hk-stack">
        <div class="hk-sub-head">
          <div class="dh" style="margin-bottom:0">
            <i data-lucide="award"></i>
            <div>
              <h3>Generate Official Hackathon Certificates</h3>
              <div class="hk-xs hk-muted">Crisp white Canva-editorial design · Campus Connect One + ${esc(h.brandName || h.college || 'Organiser')} branding &middot; Scannable QR verify</div>
            </div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <button type="button" class="hk-btn sm primary" id="openBulkGenBtn" ${partOnlyMembers.length || winnerList.length ? '' : 'disabled'}><i data-lucide="layers"></i>Bulk Generate</button>
            <div class="hk-chseg" role="group" aria-label="Certificate generation category">
              <button type="button" class="${certMode === 'winners' ? 'on' : ''}" data-cmode="winners"><i data-lucide="trophy"></i>For Winners (${winnerList.length})</button>
              <button type="button" class="${certMode === 'participants' ? 'on' : ''}" data-cmode="participants"><i data-lucide="users"></i>For Participants (${partOnlyMembers.length})</button>
            </div>
          </div>
        </div>

        <div class="hk-grid2" style="align-items:end;padding:12px 14px;border-radius:14px;background:var(--hk-surface2);border:1px solid var(--hk-line)">
          <div class="hk-field" style="margin:0">
            <label for="certDateIn">Official Hackathon Date <small>pre-filled from event dates · editable</small></label>
            <input class="hk-input" id="certDateIn" value="${esc(certDateLabel)}" maxlength="64" placeholder="e.g. 18 – 20 Nov 2026">
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <button type="button" class="hk-btn sm" id="certResetDateBtn"><i data-lucide="rotate-ccw"></i>Use Event Date (${esc(HC.defaultEventDateLabel(h))})</button>
            ${!hasSig ? `<span class="hk-xs" style="color:var(--hk-warn);font-weight:700">Save your Digital Signature above first to enable generation.</span>` : ''}
          </div>
        </div>

        ${certMode === 'winners' ? winnerGenHtml : partGenHtml}
      </section>

      <section class="hk-card-s hk-stack">
        <div class="hk-sub-head">
          <div class="dh" style="margin-bottom:0">
            <i data-lucide="shield-check"></i>
            <div>
              <h3>Issued Certificates &amp; Live Activity Tracker</h3>
              <div class="hk-xs hk-muted">Green indicators light up live whenever recipients download, share, or add to LinkedIn.</div>
            </div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <span class="hk-chip gold">${winCount} Winner</span>
            <span class="hk-chip">${partCount} Participant</span>
            <span class="hk-chip ${dlCount ? 'hkc-green' : 'neutral'}"><span class="hkc-dot ${dlCount ? 'on' : ''}"></span>${dlCount} Downloaded</span>
            <span class="hk-chip ${shCount ? 'hkc-green' : 'neutral'}"><span class="hkc-dot ${shCount ? 'on' : ''}"></span>${shCount} Shared</span>
            <span class="hk-chip ${liCount ? 'hkc-green' : 'neutral'}"><span class="hkc-dot ${liCount ? 'on' : ''}"></span>${liCount} LinkedIn</span>
          </div>
        </div>

        <div class="hk-toolbar">
          <div class="hk-search"><i data-lucide="search"></i><input class="hk-input" id="certSearchIn" value="${esc(certSearch)}" placeholder="Search recipient, team, email, rank or certificate ID…"></div>
          <div class="hk-chips" style="margin:0">
            <button type="button" class="hk-chip btn ${certFilter === 'all' ? 'on' : ''}" data-cfilt="all">All (${activeIssued.length})</button>
            <button type="button" class="hk-chip btn ${certFilter === 'winner' ? 'on' : ''}" data-cfilt="winner">Winners (${winCount})</button>
            <button type="button" class="hk-chip btn ${certFilter === 'participant' ? 'on' : ''}" data-cfilt="participant">Participants (${partCount})</button>
            <button type="button" class="hk-chip btn ${certFilter === 'engaged' ? 'on' : ''}" data-cfilt="engaged">Engaged (${engagedCount})</button>
            ${revCount ? `<button type="button" class="hk-chip btn ${certFilter === 'revoked' ? 'on' : ''}" data-cfilt="revoked">Revoked (${revCount})</button>` : ''}
          </div>
        </div>

        ${visibleCerts.length ? `<div class="hkc-host-grid">${visibleCerts.map(c => {
          const isWin = c.category === 'winner';
          const isRev = c.status === 'revoked';
          const reg = regOf(c.uid);
          const verify = HC.certVerifyUrl(c.id);
          const code = HC.certCode(c.id);
          const dlOn = !!c.certDownloadAtMs;
          const shOn = !!c.certShareAtMs;
          const liOn = !!c.certLinkedInAtMs;
          const doneCount = (dlOn ? 1 : 0) + (shOn ? 1 : 0) + (liOn ? 1 : 0);
          return `<article class="hkc-host-card ${isWin ? 'is-win' : ''} ${isRev ? 'is-revoked' : ''} ${doneCount > 0 ? 'has-activity' : ''} ${doneCount === 3 ? 'all-engaged' : ''}">
            <div class="hkc-hc-top">
              <span class="hk-chip ${isWin ? 'gold' : ''}"><i data-lucide="${isWin ? 'trophy' : 'award'}"></i>${esc(isWin ? c.rankTitle : 'Participant')}</span>
              <div style="display:flex;align-items:center;gap:6px">
                <span class="hk-chip ${doneCount > 0 ? 'hkc-green' : 'neutral'}" style="font-size:.68rem;padding:2px 8px" title="${doneCount} of 3 actions completed (Downloaded, Shared, LinkedIn)">
                  <span class="hkc-dot ${doneCount > 0 ? 'on' : ''}"></span>
                  ${doneCount === 3 ? '3/3 Active ✓' : doneCount > 0 ? `${doneCount}/3 Active` : 'Issued'}
                </span>
                <span class="hkc-hc-id">${esc(code)}</span>
              </div>
            </div>
            <div class="hkc-hc-meta">
              <b>${esc(c.name)}</b>
              <div class="hk-xs hk-muted">${c.teamName ? `Team ${esc(c.teamName)} · ` : ''}${esc(reg?.email || c.college || 'Verified Recipient')}</div>
              <div class="hk-xs hk-muted">Date: <b>${esc(c.eventDateLabel)}</b> · Signed by ${esc(c.signatoryName)}</div>
            </div>
            <div class="hkc-seg-bar" aria-label="Certificate activity progress">
              <span class="${dlOn ? 'on' : ''}" title="${dlOn ? 'Downloaded ' + C.ago(c.certDownloadAtMs) : 'Pending download'}"></span>
              <span class="${shOn ? 'on' : ''}" title="${shOn ? 'Shared ' + C.ago(c.certShareAtMs) : 'Pending share'}"></span>
              <span class="${liOn ? 'on' : ''}" title="${liOn ? 'Added to LinkedIn ' + C.ago(c.certLinkedInAtMs) : 'Pending LinkedIn'}"></span>
            </div>
            <div class="hkc-hc-track">${HC.certStatusChipsHtml(c, { compact: true })}</div>
            <div class="hkc-hc-url">
              <i data-lucide="qr-code" style="width:14px;height:14px;flex:none"></i>
              <span>${esc(verify)}</span>
              <button type="button" class="hk-btn sm ghost" data-certcopy="${esc(c.id)}" title="Copy verify link" style="padding:2px 6px;min-height:24px"><i data-lucide="copy"></i></button>
            </div>
            <div class="hkc-hc-acts">
              <button type="button" class="hk-btn sm primary" data-certprev="${esc(c.id)}"><i data-lucide="eye"></i>Preview</button>
              <a class="hk-btn sm" href="${esc(verify)}" target="_blank" rel="noopener noreferrer"><i data-lucide="external-link"></i>Verify</a>
              ${isRev
                ? `<button type="button" class="hk-btn sm" data-certreissue="${esc(c.id)}"><i data-lucide="rotate-ccw"></i>Restore</button>`
                : `<button type="button" class="hk-btn sm danger" data-certrevoke="${esc(c.id)}"><i data-lucide="ban"></i>Revoke</button>`}
            </div>
          </article>`;
        }).join('')}</div>` : empty('award', certs.length ? 'No matching certificates' : 'No certificates generated yet', certs.length ? 'Try changing your filter or search query.' : 'Save your Digital Signature and click Generate above — generated certificates appear here symmetrically with live participant download/share/LinkedIn status.')}
      </section>
    </div>`;
  }

  function qaTab(){
    return `<div class="hk-stack">
      <div class="hk-banner"><i data-lucide="help-circle" style="color:var(--hk-p)"></i><div class="grow"><b>Event Questions &amp; Answers (${questionsList.length})</b><div class="hk-sm hk-muted">Reply publicly on the event page and pin important clarifications to the top.</div></div></div>
      ${questionsList.length ? `<div class="hk-qa-list">${questionsList.map(item => {
        const replying = qaReplyOpenId === item.id;
        return `<article class="hk-qa-card">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;flex-wrap:wrap">
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
              ${item.pinned ? '<span class="hk-chip gold"><i data-lucide="pin"></i>Pinned</span>' : ''}
              ${item.answer ? '<span class="hk-chip"><i data-lucide="check"></i>Answered</span>' : '<span class="hk-chip warn">Needs reply</span>'}
              <b class="hk-sm">${esc(item.authorName || 'Participant')}</b>
              ${item.authorCollege ? `<span class="hk-xs hk-muted">· ${esc(item.authorCollege)}</span>` : ''}
              <span class="hk-xs hk-muted">· ${C.ago(item.createdAtMs)}</span>
            </div>
            <div style="display:flex;gap:6px;align-items:center">
              <button type="button" class="hk-btn sm ${item.answer ? '' : 'primary'}" data-hqopen="${esc(item.id)}"><i data-lucide="message-square"></i>${item.answer ? 'Edit Answer' : 'Reply'}</button>
              <button type="button" class="hk-btn sm danger" data-hqdel="${esc(item.id)}" aria-label="Delete question"><i data-lucide="trash-2"></i></button>
            </div>
          </div>
          <p class="hk-sm" style="margin:8px 0 0;font-weight:600;line-height:1.5">${esc(item.question)}</p>
          ${item.answer && !replying ? `<div class="hk-qa-ans"><div class="hk-xs" style="color:var(--hk-p);font-weight:700;margin-bottom:4px">${esc(item.answeredBy || 'Organiser')}</div><p class="hk-sm" style="margin:0;white-space:pre-wrap;line-height:1.5">${esc(item.answer)}</p></div>` : ''}
          ${replying ? `<div class="hk-form" data-hqbox="${esc(item.id)}" style="margin-top:10px">
            <textarea class="hk-textarea" data-hqans style="min-height:80px" maxlength="1200" placeholder="Write official organiser answer…">${esc(item.answer || '')}</textarea>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <label class="hk-check"><input type="checkbox" data-hqpin ${item.pinned ? 'checked' : ''}><span>Pin to top of Q&amp;A</span></label>
              <div style="display:flex;gap:6px">
                <button type="button" class="hk-btn sm ghost" data-hqcancel>Cancel</button>
                <button type="button" class="hk-btn sm primary" data-hqsave="${esc(item.id)}"><i data-lucide="check"></i>Save Answer</button>
              </div>
            </div>
          </div>` : ''}
        </article>`;
      }).join('')}</div>` : empty('help-circle', 'No participant questions yet', 'Questions asked on your hackathon page will appear here for you to answer.')}
    </div>`;
  }

  function judgesTab(){
    const totalWeight = rubricDraft.reduce((s, c) => s + (Number(c.weight) || 0), 0);
    const judgesList = C.activeJudgesList(h);
    const bySub = new Map();
    judgeScores.forEach(js => {
      if(!bySub.has(js.subId)) bySub.set(js.subId, []);
      bySub.get(js.subId).push(js);
    });
    const invUrl = h.judgeToken ? C.judgeInviteUrl(h.id, h.judgeToken) : '';
    const judgingClosed = !!h.judgesPortalClosed;
    const winAnnounced = C.isWinnersAnnounced(h);
    return `<div class="hk-stack">
      <div class="hk-card-s hk-stack" id="judgeCfgBox">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
          <div>
            <b>Invite Judges &amp; Share Portal Link</b>
            <div class="hk-xs hk-muted">Add each Judge's Name and Gmail. Share the generated invite link — judges sign in directly via Google and can only edit their own score.</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <span class="hk-chip ${judgingClosed || winAnnounced ? 'bad' : ''}"><i data-lucide="${judgingClosed || winAnnounced ? 'lock' : 'radio'}"></i>${judgingClosed ? 'Judges Round Closed' : winAnnounced ? 'Winners Announced (Locked)' : 'Judging Round Open'}</span>
            <button type="button" class="hk-btn sm ${judgingClosed ? 'primary' : 'danger'}" id="toggleJudgesClosedBtn" ${winAnnounced ? 'disabled title="Winners already announced"' : ''}>
              <i data-lucide="${judgingClosed ? 'unlock' : 'lock'}"></i>${judgingClosed ? 'Reopen Judges Round' : 'Close Judges Round'}
            </button>
          </div>
        </div>

        <form id="addJudgeForm" style="display:grid;grid-template-columns:1fr 1.3fr auto;gap:8px;align-items:end">
          <div class="hk-field" style="margin:0">
            <label for="addJudgeName">Judge Name</label>
            <input class="hk-input" id="addJudgeName" value="${esc(judgeNameDraft)}" placeholder="e.g. Dr. Ananya Verma" maxlength="80" required>
          </div>
          <div class="hk-field" style="margin:0">
            <label for="addJudgeEmail">Judge Gmail / Email</label>
            <input class="hk-input" id="addJudgeEmail" type="email" value="${esc(judgeEmailDraft)}" placeholder="judge@gmail.com" required>
          </div>
          <button type="submit" class="hk-btn primary" id="addJudgeBtn"><i data-lucide="user-plus"></i>Add Judge</button>
        </form>

        <div class="hk-person-list">
          ${judgesList.length
            ? judgesList.map(j => {
                const cnt = judgeScores.filter(s => (j.uid && s.judgeUid === j.uid) || (s.judgeEmail || '').toLowerCase() === j.email).length;
                const ini = (j.name || j.email || 'J').trim().slice(0, 2).toUpperCase();
                return `<div class="hk-person-row">
                  <div class="hk-person-meta">
                    <div class="hk-person-av">${esc(ini)}</div>
                    <div>
                      <b>${esc(j.name)}</b>
                      <div class="hk-xs hk-muted">${esc(j.email)} · ${j.uid ? '<span style="color:var(--hk-p);font-weight:700">Verified ✓</span>' : 'Awaiting Google sign-in'} · ${cnt} scored</div>
                    </div>
                  </div>
                  <button type="button" class="hk-btn sm ghost" style="color:var(--hk-bad)" data-rmjudge="${esc(j.email)}"><i data-lucide="trash-2"></i>Remove</button>
                </div>`;
              }).join('')
            : `<div class="hk-xs hk-muted" style="padding:10px;border-radius:12px;border:1px dashed var(--hk-line);text-align:center">No judges added yet. Add a Judge Name and Gmail above to generate the share link.</div>`}
        </div>

        <div class="hk-card-s" style="background:color-mix(in srgb,var(--hk-gold2) 9%,var(--hk-surface2));padding:14px;display:grid;gap:10px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <b style="font-size:.9rem"><i data-lucide="share-2" style="width:15px;height:15px;vertical-align:-2px;color:var(--hk-gold)"></i> Judges Portal Share Link</b>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" class="hk-btn sm primary" id="copyJudgeInviteBtn"><i data-lucide="copy"></i>${invUrl ? 'Copy Link' : 'Generate & Copy Link'}</button>
              <button type="button" class="hk-btn sm" id="shareJudgeInviteBtn"><i data-lucide="send"></i>Share Link</button>
              ${invUrl ? `<button type="button" class="hk-btn sm ghost" id="regenJudgeTokBtn" title="Revokes previous link"><i data-lucide="refresh-cw"></i>Regenerate</button>` : ''}
              <a class="hk-btn sm gold" id="openJudgePortalBtn" href="${esc(invUrl || C.judgeInviteUrl(h.id))}" target="_blank" rel="noopener noreferrer"><i data-lucide="external-link"></i>Open Judge View</a>
            </div>
          </div>
          ${invUrl ? `<code class="hk-xs" style="word-break:break-all;padding:8px 10px;border-radius:10px;background:var(--hk-surface);border:1px solid var(--hk-line)">${esc(invUrl)}</code>` : `<span class="hk-xs hk-muted">Click "Generate & Copy Link" or add your first judge to generate the private Judges Portal link.</span>`}
        </div>

        <div class="hk-field" style="margin-top:4px">
          <label>Scoring Rubric Criteria <small>total weight: ${totalWeight}%</small></label>
          <p class="hk-xs hk-muted" style="margin:0 0 8px"><b>Column 1 (Weight Share %):</b> how much this criterion contributes to the 100-point final score. <b>Column 2 (Max Score):</b> highest rating a judge can enter (e.g. 0–10 or 0–30).</p>
          <div class="hk-rubric-hdr"><span>Criterion Name</span><span>Weight (%)</span><span>Max Score</span><span></span></div>
          <div class="hk-stack" style="gap:8px">
            ${rubricDraft.map((c, idx) => `<div class="hk-rubric-row" data-rcidx="${idx}">
              <input class="hk-input" data-rcfield="label" value="${esc(c.label)}" maxlength="60" placeholder="Criterion name">
              <input class="hk-input" data-rcfield="weight" type="number" min="1" max="100" value="${esc(c.weight)}" title="Weight share (% of 100)" placeholder="Weight %">
              <input class="hk-input" data-rcfield="maxScore" type="number" min="1" max="100" value="${esc(c.maxScore)}" title="Max points a judge awards" placeholder="Max">
              <button type="button" class="hk-btn icon sm ghost" data-rmcrit="${idx}" aria-label="Remove criterion" ${rubricDraft.length <= 1 ? 'disabled' : ''}><i data-lucide="trash-2"></i></button>
            </div>`).join('')}
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
            <button type="button" class="hk-btn sm" id="addCritBtn"><i data-lucide="plus"></i>Add Criterion</button>
            <button type="button" class="hk-btn sm primary" id="saveJudgesBtn"><i data-lucide="check"></i>Save Rubric</button>
          </div>
        </div>
      </div>

      <div class="hk-card-s hk-stack">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
          <div>
            <b>Judge Scoreboard (${subs.length} projects · ${judgeScores.length} evaluations)</b>
            <div class="hk-xs hk-muted">Shows every judge who evaluated a project. Apply judge weighted averages directly to project scores.</div>
          </div>
          ${judgeScores.length ? `<button type="button" class="hk-btn sm gold" id="applyJudgeAvgBtn"><i data-lucide="sparkles"></i>Apply Judge Averages to Project Scores</button>` : ''}
        </div>
        ${subs.length ? `<div class="hk-tablewrap"><table class="hk-table"><thead><tr><th>Project &amp; Team</th><th>Judges Who Scored</th><th>Average Weighted Score</th><th>Current Project Score</th></tr></thead><tbody>
          ${subs.map(s => {
            const arr = [...(bySub.get(s.id) || [])].sort((a, b) => (a.updatedAtMs || 0) - (b.updatedAtMs || 0));
            const avg = arr.length ? Math.round(arr.reduce((sum, x) => sum + Number(x.weightedScore || 0), 0) / arr.length) : null;
            return `<tr>
              <td><b>${esc(s.title)}</b><div class="hk-xs hk-muted">${esc(s.teamName || s.leaderName || 'Team')}</div></td>
              <td>${arr.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap">${arr.map(x => `<span class="hk-judge-pill" title="${esc(x.comment || '')}"><b>${esc(x.judgeName || 'Judge')}</b><span class="jp-sc">${x.weightedScore}/100</span></span>`).join('')}</div>` : '<span class="hk-xs hk-muted">No judge scores yet</span>'}</td>
              <td>${avg != null ? `<span class="hk-chip gold">${avg}/100 (${arr.length})</span>` : '—'}</td>
              <td>${s.score != null ? `<span class="hk-chip">${s.score}/100</span>` : '<span class="hk-xs hk-muted">Unscored</span>'}</td>
            </tr>`;
          }).join('')}
        </tbody></table></div>` : empty('scale', 'No submitted projects yet', 'Projects will appear here once participants submit.')}
      </div>
    </div>`;
  }

  function volunteersTab(){
    const volsList = C.activeVolunteersList(h);
    const volClosed = !!h.volunteersPortalClosed;
    const invUrl = h.volunteerToken ? C.volunteerInviteUrl(h.id, h.volunteerToken) : '';
    const vq = volSearch.trim().toLowerCase();
    const filteredVols = volsList.filter(v => !vq || v.name.toLowerCase().includes(vq) || v.email.toLowerCase().includes(vq));
    const logsForVol = v => attendanceLogs.filter(l => (l.volunteerEmail || '').toLowerCase() === v.email || (v.uid && l.volunteerUid === v.uid));

    return `<div class="hk-stack">
      <div class="hk-card-s hk-stack">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
          <div>
            <b>Assign Attendance Volunteers</b>
            <div class="hk-xs hk-muted">Volunteers open their private QR Check-In Portal via the generated share link and sign in with their assigned Google Gmail.</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <span class="hk-chip ${volClosed ? 'bad' : ''}"><i data-lucide="${volClosed ? 'lock' : 'radio'}"></i>${volClosed ? 'Portal Closed' : 'Check-In Active'}</span>
            <button type="button" class="hk-btn sm ${volClosed ? 'primary' : 'danger'}" id="toggleVolsClosedBtn">
              <i data-lucide="${volClosed ? 'unlock' : 'lock'}"></i>${volClosed ? 'Reopen Volunteer Portal' : 'Close Volunteer Portal'}
            </button>
          </div>
        </div>

        <form id="addVolForm" style="display:grid;grid-template-columns:1fr 1.3fr auto;gap:8px;align-items:end">
          <div class="hk-field" style="margin:0">
            <label for="addVolName">Volunteer Name</label>
            <input class="hk-input" id="addVolName" value="${esc(volNameDraft)}" placeholder="e.g. Rohan Sharma" maxlength="80" required>
          </div>
          <div class="hk-field" style="margin:0">
            <label for="addVolEmail">Volunteer Gmail / Email</label>
            <input class="hk-input" id="addVolEmail" type="email" value="${esc(volEmailDraft)}" placeholder="volunteer@gmail.com" required>
          </div>
          <button type="submit" class="hk-btn primary" id="addVolBtn"><i data-lucide="user-plus"></i>Add Volunteer</button>
        </form>

        <div class="hk-card-s" style="background:color-mix(in srgb,var(--hk-p) 7%,var(--hk-surface2));padding:14px;display:grid;gap:10px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <b style="font-size:.9rem"><i data-lucide="share-2" style="width:15px;height:15px;vertical-align:-2px;color:var(--hk-p)"></i> Volunteer Portal Share Link</b>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" class="hk-btn sm primary" id="copyVolInviteBtn"><i data-lucide="copy"></i>${invUrl ? 'Copy Link' : 'Generate & Copy Link'}</button>
              <button type="button" class="hk-btn sm" id="shareVolInviteBtn"><i data-lucide="send"></i>Share Link</button>
              ${invUrl ? `<button type="button" class="hk-btn sm ghost" id="regenVolTokBtn" title="Revokes old link"><i data-lucide="refresh-cw"></i>Regenerate</button>` : ''}
              <a class="hk-btn sm" id="openVolPortalBtn" href="${esc(invUrl || C.volunteerInviteUrl(h.id))}" target="_blank" rel="noopener noreferrer"><i data-lucide="external-link"></i>Open Volunteer Desk</a>
            </div>
          </div>
          ${invUrl ? `<code class="hk-xs" style="word-break:break-all;padding:8px 10px;border-radius:10px;background:var(--hk-surface);border:1px solid var(--hk-line)">${esc(invUrl)}</code>` : `<span class="hk-xs hk-muted">Add a volunteer or click "Generate & Copy Link" to share the live check-in link.</span>`}
        </div>
      </div>

      <div class="hk-card-s hk-stack">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
          <div>
            <b>Assigned Volunteers (${volsList.length}) · Total Verified Scans (${attendanceLogs.length})</b>
            <div class="hk-xs hk-muted">Search volunteer by name or Gmail and click Check Work to audit every scanned participant with seconds precision. Removing a volunteer preserves past scan logs cleanly.</div>
          </div>
          <div class="hk-search" style="min-width:220px"><i data-lucide="search"></i><input class="hk-input" id="volSearchIn" value="${esc(volSearch)}" placeholder="Search volunteer name or Gmail…"></div>
        </div>

        <div class="hk-person-list">
          ${filteredVols.length
            ? filteredVols.map(v => {
                const vLogs = logsForVol(v);
                const ini = (v.name || v.email || 'V').trim().slice(0, 2).toUpperCase();
                return `<div class="hk-person-row">
                  <div class="hk-person-meta">
                    <div class="hk-person-av">${esc(ini)}</div>
                    <div>
                      <b>${esc(v.name)}</b>
                      <div class="hk-xs hk-muted">${esc(v.email)} · ${v.uid ? '<span style="color:var(--hk-p);font-weight:700">Verified ✓</span>' : 'Awaiting Google sign-in'} · <b>${vLogs.length}</b> scanned</div>
                    </div>
                  </div>
                  <div style="display:flex;gap:8px;flex-wrap:wrap">
                    <button type="button" class="hk-btn sm primary" data-checkvolwork="${esc(v.email)}"><i data-lucide="clipboard-list"></i>Check Work (${vLogs.length})</button>
                    <button type="button" class="hk-btn sm ghost" style="color:var(--hk-bad)" data-rmvol="${esc(v.email)}"><i data-lucide="trash-2"></i>Remove</button>
                  </div>
                </div>`;
              }).join('')
            : `<div class="hk-xs hk-muted" style="padding:14px;text-align:center">${volsList.length ? 'No volunteer matches your search.' : 'No volunteers assigned yet.'}</div>`}
        </div>
      </div>
    </div>`;
  }

  function openVolunteerWorkModal(volEmail){
    const vol = C.activeVolunteersList(h).find(v => v.email === volEmail) || { name: volEmail, email: volEmail, uid: '' };
    const vLogs = attendanceLogs.filter(l => (l.volunteerEmail || '').toLowerCase() === vol.email || (vol.uid && l.volunteerUid === vol.uid));
    modal(`Volunteer Work Log · ${vol.name}`, `<div class="hk-stack">
      <div class="hk-msg ok">
        <i data-lucide="user-check"></i>
        <span><b>${esc(vol.name)}</b> (${esc(vol.email)}) — Verified <b>${vLogs.length}</b> attendance check-in${vLogs.length === 1 ? '' : 's'}.</span>
      </div>
      ${vLogs.length ? `<div class="hk-person-list" style="max-height:55vh;overflow:auto">
        ${vLogs.map(l => `<div class="hk-person-row">
          <div class="hk-person-meta">
            <span class="hk-scan-tick"><i data-lucide="check"></i></span>
            <div>
              <b>${esc(l.memberName || 'Member')} · <span class="hk-muted">${esc(l.teamName || 'Team')}</span></b>
              <div class="hk-xs hk-muted">${esc((l.method || 'qr').toUpperCase())}${l.memberEmail ? ' · ' + esc(l.memberEmail) : ''}</div>
            </div>
          </div>
          <span class="hk-scan-time">${esc(C.fmtSec(l.verifiedAtMs))}</span>
        </div>`).join('')}
      </div>` : `<div class="hk-sm hk-muted" style="text-align:center;padding:18px">This volunteer has not scanned any participant QR pass yet.</div>`}
    </div>`, { wide: true });
  }

  function openQrScannerModal(){
    let scanner = null;
    const stopCam = () => {
      if(scanner){ try { scanner.stop(); } catch {} scanner = null; }
    };
    const processToken = async (raw, resEl) => {
      try {
        const res = await C.verifyAndCheckInPass(h, regs, S.hk || S.user, raw);
        const rIdx = regs.findIndex(x => x.id === res.reg.id);
        if(rIdx >= 0) regs[rIdx] = res.reg;
        const names = res.entries.map(x => x.name).join(', ');
        const teamLabel = res.reg.teamMode === 'solo' ? res.reg.name : (res.reg.teamName || res.reg.name);
        if(resEl) resEl.innerHTML = `<div class="hk-msg ok"><i data-lucide="badge-check"></i><span>Verified ✓ <b>${esc(teamLabel)}</b> (${esc(names)}) at ${esc(C.fmtSec(res.verifiedAtMs))}</span></div>`;
        icons(resEl);
        try {
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate([80, 40, 80]);
          }
        } catch {}
        toast(`Checked in ${teamLabel}`);
        paint();
      } catch(err){
        if(resEl) resEl.innerHTML = `<div class="hk-msg err"><i data-lucide="circle-alert"></i><span>${esc(err?.message || 'Check-in failed.')}</span></div>`;
        icons(resEl);
      }
    };

    modal('QR Venue Check-In', `<div class="hk-stack">
      <div class="hk-scan-frame" id="qrScanFrame">
        <video id="qrVideo" autoplay playsinline muted></video>
        <div class="hk-scan-reticle" aria-hidden="true"></div>
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <div id="qrCamStat" class="hk-xs hk-muted">Camera permission required to scan QR passes.</div>
        <button type="button" class="hk-btn sm primary" id="qrCamAllowBtn"><i data-lucide="camera"></i>Allow Camera</button>
      </div>
      <form id="qrManualForm" style="display:flex;gap:8px;flex-wrap:wrap">
        <input class="hk-input" id="qrManualIn" maxlength="64" placeholder="Enter 8-character QR Pass Code (e.g. 7K4M9P2X)…" style="flex:1;min-width:200px;text-transform:uppercase;letter-spacing:.08em">
        <button type="submit" class="hk-btn primary sm"><i data-lucide="check"></i>Verify Code</button>
      </form>
      <div id="qrLastRes"></div>
    </div>`, {
      onMount(b){
        const frame = $('#qrScanFrame', b), vid = $('#qrVideo', b), stat = $('#qrCamStat', b), resEl = $('#qrLastRes', b), allowBtn = $('#qrCamAllowBtn', b);
        const modalWrap = b.closest('.hk-modal-b');
        $$('[data-x]', modalWrap || document).forEach(btn => btn.addEventListener('click', stopCam));
        modalWrap?.addEventListener('mousedown', ev => { if(ev.target === modalWrap) stopCam(); });
        $('#qrManualForm', b).onsubmit = async ev => {
          ev.preventDefault();
          const val = ($('#qrManualIn', b)?.value || '').trim();
          if(!val) return;
          await processToken(val, resEl);
          $('#qrManualIn', b).value = '';
        };
        const renderPrompt = (show, title = 'Allow camera access for QR check-in', opts = {}) => {
          if(!frame) return;
          frame.querySelector('.hk-cam-prompt')?.remove();
          if(!show) return;
          const isDenied = !!opts.denied;
          const sub = opts.sub || (isDenied
            ? 'Enable Camera in browser site settings (lock icon → Camera → Allow) and tap Retry.'
            : 'Tap Allow Camera below to grant permission and scan attendee QR passes.');
          const ov = document.createElement('div');
          ov.className = 'hk-cam-prompt';
          ov.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center;padding:16px;text-align:center;background:rgba(10,12,18,0.84);backdrop-filter:blur(4px);z-index:4';
          ov.innerHTML = `<div style="display:grid;gap:8px;justify-items:center;max-width:300px">
            <i data-lucide="${isDenied ? 'shield-alert' : 'camera'}" style="width:32px;height:32px;color:${isDenied ? 'var(--hk-gold)' : 'var(--hk-p)'}"></i>
            <b style="color:#fff;font-size:.95rem">${esc(title)}</b>
            <span style="color:rgba(255,255,255,.78);font-size:.78rem;line-height:1.35">${esc(sub)}</span>
            <button type="button" class="hk-btn sm primary" id="qrCamPromptBtn"><i data-lucide="shield-check"></i>${isDenied ? 'Retry Camera' : 'Allow Camera'}</button>
          </div>`;
          frame.appendChild(ov);
          icons(ov);
          $('#qrCamPromptBtn', ov).onclick = requestAndLaunch;
        };
        const launchCam = (preStream = null) => {
          stopCam();
          renderPrompt(false);
          HC.createQrScanner(vid, {
            stream: preStream,
            onStatus: txt => {
              if(stat) stat.textContent = txt;
              if(allowBtn && /Camera ready/i.test(txt)) allowBtn.style.display = 'none';
            },
            onError: (txt, err) => {
              const msg = typeof txt === 'string' ? txt : (txt?.message || 'Camera permission needed.');
              if(stat) stat.textContent = msg;
              if(allowBtn) allowBtn.style.display = '';
              renderPrompt(true, err?.permissionDenied ? 'Camera permission blocked' : 'Camera unavailable', {
                denied: !!err?.permissionDenied,
                sub: msg
              });
            },
            onScan: val => processToken(val, resEl)
          }).then(sc => {
            scanner = sc;
            if(allowBtn && sc?.isRunning?.()){
              allowBtn.style.display = 'none';
              renderPrompt(false);
            }
          });
        };
        function requestAndLaunch(){
          if(stat) stat.textContent = 'Requesting camera permission — tap Allow when prompted…';
          C.requestCameraPermission({ facingMode: 'environment' })
            .then(stream => launchCam(stream))
            .catch(err => {
              const msg = err?.message || 'Camera permission needed — tap Allow Camera.';
              if(stat) stat.textContent = msg;
              if(allowBtn) allowBtn.style.display = '';
              renderPrompt(true, err?.permissionDenied ? 'Camera permission blocked' : 'Camera unavailable', {
                denied: !!err?.permissionDenied,
                sub: msg
              });
              toast(msg, 'error');
            });
        }
        if(allowBtn) allowBtn.onclick = requestAndLaunch;
        renderPrompt(true);
        C.queryPermissionState('camera').then(state => {
          if(!vid?.isConnected) return;
          if(state === 'granted'){
            launchCam();
          } else if(state === 'denied' || state === 'policy-blocked'){
            const msg = state === 'policy-blocked'
              ? 'Camera is blocked in this embedded view. Open in Chrome or Safari to scan.'
              : 'Camera permission is blocked. Enable Camera in browser site settings and tap Retry.';
            if(stat) stat.textContent = msg;
            renderPrompt(true, 'Camera permission blocked', { denied: true, sub: msg });
          } else if(state === 'insecure'){
            const msg = 'Camera requires HTTPS on this device.';
            if(stat) stat.textContent = msg;
            renderPrompt(true, 'HTTPS required for camera', { denied: true, sub: msg });
          }
        }).catch(() => {});
      }
    });
  }

  let mtQrSeq = 0, lastMtQrPass = null;
  const updateMailerPreviewDom = () => {
    const { regObj, mail: prev } = getMailerPreviewContext();
    const sEl = $('#mtPrevSubj'), bEl = $('#mtPrevBody'), qrBox = $('#mtPrevQrBox');
    if(sEl) sEl.textContent = prev.subject;
    if(bEl) bEl.textContent = mailer.previewMode === 'whatsapp' ? prev.whatsappText : prev.body;
    if(qrBox){
      const isVp = mailer.kind === 'venue_pass';
      qrBox.classList.toggle('hk-hidden', !isVp);
      qrBox.style.display = isVp ? 'flex' : 'none';
      if(isVp){
        const seq = ++mtQrSeq;
        buildVenuePassAsset(regObj, { roundVal: mailer.roundName, meetLink: mailer.meetLink }).then(asset => {
          if(seq !== mtQrSeq) return;
          lastMtQrPass = asset;
          const img = $('#mtPrevQrImg'), mEl = $('#mtPrevQrMeta'), cEl = $('#mtPrevQrCode');
          if(img) img.src = asset.rawQr;
          if(mEl) mEl.textContent = `${regObj?.name || 'Participant'}${regObj?.teamMode !== 'solo' && regObj?.teamName ? ` · Team ${regObj.teamName}` : ''}${asset.isReal ? '' : ' (Sample preview)'}`;
          if(cEl) cEl.textContent = asset.token;
        }).catch(() => {});
      }
    }
  };

  function paintManageSidebar(){
    const sideEl = document.getElementById('side');
    const bottomEl = document.getElementById('bottom');
    const stagePlan = C.getHackathonStagePlan(h, meta, subs);
    const issuedCount = certs.filter(c => c.status !== 'revoked').length;
    const volCnt = C.activeVolunteersList(h).length;
    const jgCnt = C.activeJudgesList(h).length;
    const qaCnt = questionsList.length;
    const testDoneCnt = atts.filter(a => a.submittedAtMs).length;
    const shortCnt = regs.filter(r => ['shortlisted', 'selected'].includes(r.status)).length;
    const protoCnt = protoCountOf();
    const winCnt = C.isWinnersAnnounced(h) ? (h.submission?.winnerReveal?.winners?.length || 0) : 0;

    const roundMetaMap = {
      subs: ['lightbulb', 'Project Review', subs.length],
      test: ['clipboard-check', 'Screening Test', testDoneCnt],
      proto: ['rocket', 'Prototype Dev', protoCnt]
    };
    const roundItems = stagePlan.roundKeys.map(k => [k, ...(roundMetaMap[k] || ['layers', k, 0])]);
    if(!stagePlan.roundKeys.includes('proto') && tab === 'proto'){
      roundItems.push(['proto', 'rocket', 'Prototype Dev', protoCnt]);
    }
    const preShortRounds = roundItems.filter(([k]) => k !== 'proto');
    const postShortRounds = roundItems.filter(([k]) => k === 'proto');

    const navItem = (k, ic, label, badgeCount = 0, alwaysShowZero = false) =>
      `<button type="button" class="hk-nav-i ${tab === k ? 'on' : ''}" data-mtab="${esc(k)}" title="${esc(label)}"><i data-lucide="${ic}"></i><span class="t">${esc(label)}</span>${(badgeCount > 0 || alwaysShowZero) ? `<span class="badge">${badgeCount}</span>` : ''}</button>`;

    if(sideEl){
      sideEl.innerHTML = `<a class="hk-nav-i hk-side-back" href="${esc(cx.backHash || '#/host')}" title="Back to Host Dashboard"><i data-lucide="arrow-left"></i><span class="t">Back to Dashboard</span></a>
        <div class="hk-side-meta">
          <b>${esc(h.title)}</b>
          <span class="hk-chip sm ${ph.tone}">${esc(ph.label)}</span>
        </div>
        <div class="lbl">Manage Rounds</div>
        ${navItem('overview', 'layout-dashboard', 'Overview')}
        ${navItem('regs', 'users', 'Registrations', regs.length)}
        ${preShortRounds.map(([k, ic, lbl, cnt]) => navItem(k, ic, lbl, cnt)).join('')}
        ${navItem('shortlist', 'sparkles', 'Shortlist', shortCnt)}
        ${postShortRounds.map(([k, ic, lbl, cnt]) => navItem(k, ic, lbl, cnt)).join('')}
        ${navItem('winners', 'trophy', 'Winners & Results', winCnt)}
        <div class="sp"></div>
        <div class="lbl">Operations</div>
        ${navItem('mail', 'mail', 'Mailer & Outreach')}
        ${navItem('volunteers', 'user-check', 'Volunteers', volCnt)}
        ${navItem('judges', 'scale', 'Judges', jgCnt)}
        ${navItem('certs', 'award', 'Certificates', issuedCount)}
        ${navItem('qa', 'help-circle', 'Q&A', qaCnt)}`;
      $$('[data-mtab]', sideEl).forEach(btn => {
        btn.onclick = () => {
          document.getElementById('app')?.classList.remove('open');
          setTab(btn.dataset.mtab);
        };
      });
      icons(sideEl);
    }

    if(bottomEl){
      const firstRound = stagePlan.roundKeys[0] || 'subs';
      const botBtn = (k, ic, lbl, badge = 0) =>
        `<button type="button" data-mtab="${esc(k)}" class="${tab === k ? 'on' : ''}" aria-label="${esc(lbl)}" style="background:none;border:0"><i data-lucide="${ic}"></i><span>${esc(lbl)}</span>${badge > 0 ? `<span class="badge">${badge}</span>` : ''}</button>`;
      bottomEl.innerHTML = botBtn('overview', 'layout-dashboard', 'Overview')
        + botBtn('regs', 'users', 'Regs', regs.length)
        + botBtn(firstRound, roundMetaMap[firstRound]?.[0] || 'rocket', 'Rounds')
        + botBtn('shortlist', 'sparkles', 'Shortlist', shortCnt)
        + `<button type="button" id="manageMoreDrawerBtn" aria-label="All sections" style="background:none;border:0"><i data-lucide="menu"></i><span>Sections</span>${qaCnt ? `<span class="badge">${qaCnt}</span>` : ''}</button>`;
      $$('[data-mtab]', bottomEl).forEach(btn => {
        btn.onclick = () => setTab(btn.dataset.mtab);
      });
      const moreBtn = $('#manageMoreDrawerBtn', bottomEl);
      if(moreBtn) moreBtn.onclick = () => {
        const appEl = document.getElementById('app');
        if(appEl) appEl.classList.toggle('open');
      };
      icons(bottomEl);
    }
  }

  function startWinRevealTicker(){
    clearInterval(winCountdownTimer);
    winCountdownTimer = null;
    const cdEl = $('#winRevealCd', view);
    if(!cdEl) return;
    const targetMs = +cdEl.dataset.winCd || 0;
    if(!targetMs) return;
    winCountdownTimer = setInterval(() => {
      if(cx.stale()){ clearInterval(winCountdownTimer); winCountdownTimer = null; return; }
      const diff = targetMs - Date.now();
      if(diff <= 0){
        clearInterval(winCountdownTimer);
        winCountdownTimer = null;
        paint();
        return;
      }
      cdEl.textContent = C.countdownText(targetMs, Date.now());
    }, 1000);
  }

  const renderActiveTab = () => {
    try {
      return tab === 'overview' ? overviewTab()
        : tab === 'regs' ? regsTab()
        : tab === 'mail' ? mailTab()
        : tab === 'subs' ? subsTab()
        : tab === 'shortlist' ? shortlistTab()
        : tab === 'proto' ? protoTab()
        : tab === 'winners' ? winnersTab()
        : tab === 'certs' ? certsTab()
        : tab === 'qa' ? qaTab()
        : tab === 'judges' ? judgesTab()
        : tab === 'volunteers' ? volunteersTab()
        : testTab();
    } catch(err){
      console.error('[HK Manage] Tab render error:', tab, err);
      return `<div class="hk-card-s" style="border-color:color-mix(in srgb,var(--hk-bad) 40%,var(--hk-line))">
        <b>Could not render this section</b>
        <p class="hk-sm hk-muted" style="margin:6px 0 12px">${esc(err?.message || 'Unexpected rendering error')}</p>
        <button type="button" class="hk-btn sm primary" data-tab="overview">Return to Overview</button>
      </div>`;
    }
  };

  const setTab = t => {
    if(!t) return;
    tab = t === 'next' ? 'proto' : t;
    if(!cx.backHash && location.hash.startsWith('#/host/manage/')){
      try { history.replaceState(null, '', `#/host/manage/${h.id}/${tab}`); } catch {}
    }
    paint();
    scrollTo({ top: 0 });
  };
  const paint = () => {
    clearInterval(winCountdownTimer);
    winCountdownTimer = null;
    paintManageSidebar();
    view.innerHTML = `<div class="hk-view"><div id="tabBody">${renderActiveTab()}</div></div>`;
    icons();
    if(tab === 'mail') updateMailerPreviewDom();
    if(tab === 'winners') startWinRevealTicker();
    try { bindNextTabForms(); } catch(err){ console.error('[HK Manage] Form bind error:', err); }
    try { bindCertTabForms(); } catch(err){ console.error('[HK Manage] Cert bind error:', err); }
  };
  const redrawRows = () => {
    paintManageSidebar();
    const b = $('#tabBody');
    if(!b) return;
    if(VALID_TABS.includes(tab)){
      const k = document.activeElement?.id, pos = document.activeElement?.selectionStart;
      b.innerHTML = renderActiveTab();
      icons();
      if(tab === 'mail') updateMailerPreviewDom();
      if(tab === 'winners') startWinRevealTicker();
      try { bindNextTabForms(); } catch(err){ console.error('[HK Manage] Form bind error:', err); }
      try { bindCertTabForms(); } catch(err){ console.error('[HK Manage] Cert bind error:', err); }
      if(k){ const el = $('#' + k); el?.focus(); try { el.setSelectionRange(pos, pos); } catch {} }
    }
  };

  /* ---------- Smart Email Composer Modal (row / profile / bulk) ---------- */
  function compose(targets, presetKind = ''){
    const one = targets.length === 1 ? targets[0] : null;
    const def = presetKind || (one
      ? M.autoSuggestMailKind(one, { hasTest: !!meta, att: attOf(one.uid), sub: subOf(one.uid), hackathon: h })
      : 'shortlisted');
    const curRound = one ? (rounds[one.stage || 0]?.name || rounds[0]?.name || '') : (rounds[0]?.name || '');

    modal(one ? `Email Team · ${one.teamName || one.name}` : `Email ${targets.length} Team Leaders`, `<form class="hk-form" id="mf">
      <div class="hk-to">
        <div class="av">${esc((one?.name || `${targets.length}`).slice(0, 2).toUpperCase())}</div>
        <div style="min-width:0;flex:1">
          <b>${one ? esc(one.name) + (one.teamName ? ` · Team ${esc(one.teamName)}` : '') : `${targets.length} selected team leaders`}</b>
          <div class="hk-xs hk-muted" style="overflow-wrap:anywhere">${one ? `${esc(one.email)}${one.phone ? ' · ' + esc(one.phone) : ''}` : targets.slice(0, 4).map(x => esc(x.name)).join(', ') + (targets.length > 4 ? ` +${targets.length - 4} more` : '')}</div>
        </div>
        ${one ? `<span class="hk-chip ${one.status === 'selected' ? 'gold' : one.status === 'rejected' ? 'bad' : ''}">${esc(one.status)}</span>` : ''}
      </div>

      <div class="hk-field">
        <label>Template <small id="tplSentBadge"></small></label>
        <div class="hk-tplgrid" id="cmTpls">
          ${M.MAIL_TPLS.map(t => `<button type="button" class="hk-tpl ${t.key === def ? 'on' : ''}" data-ckind="${t.key}">
            <i data-lucide="${t.icon}"></i>
            <span class="hk-tpl-meta"><b>${esc(t.label)}</b><small>${esc(t.short)}</small></span>
          </button>`).join('')}
        </div>
        <input type="hidden" name="kind" id="mk" value="${esc(def)}">
      </div>

      <div class="hk-grid2">
        <div class="hk-field ${M.TPL_BY_KEY[def]?.supportsRound ? '' : 'hk-hidden'}" id="rdWrap">
          <label>Round / Stage</label>
          ${rounds.length
            ? `<select class="hk-select" name="roundName" id="mRd">${rounds.map(x => `<option value="${esc(x.name)}" ${x.name === curRound ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`
            : `<input class="hk-input" name="roundName" id="mRd" value="${esc(curRound)}" placeholder="e.g. Round 2 / Finals">`}
        </div>
        <div class="hk-field ${M.TPL_BY_KEY[def]?.supportsSchedule ? '' : 'hk-hidden'}" id="scWrap">
          <label>Schedule / Timing <small>optional</small></label>
          <input class="hk-input" name="scheduleText" id="mSc" value="${esc(defaultScheduleForKind(def, curRound))}" placeholder="e.g. 21 Nov, 10:00 AM IST">
        </div>
      </div>

      <div class="hk-grid2">
        <div class="hk-field">
          <label>Venue / Google Meet Link <small>optional</small></label>
          <input class="hk-input" name="meetLink" id="mMeet" value="${esc(M.hackathonVenueText(h))}" placeholder="https://meet.google.com/... or Hall A">
        </div>
        <div class="hk-field">
          <label>Subject Override <small>leave blank to auto-generate</small></label>
          <input class="hk-input" name="customSubject" id="mSubj" maxlength="140" placeholder="Auto-generated from template &amp; hackathon">
        </div>
      </div>

      <div class="hk-field">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <label style="margin:0">Note / Instructions for Team <small id="noteHint">optional</small></label>
          <div class="hk-sniprow">${M.QUICK_NOTE_SNIPPETS.slice(0, 3).map((s, i) => `<button type="button" class="hk-snip" data-csnip="${i}">+ ${esc(s.slice(0, 22))}…</button>`).join('')}</div>
        </div>
        <textarea class="hk-textarea" name="note" id="mNote" maxlength="1200" style="min-height:92px" placeholder="e.g. Great prototype! Please arrive 15 mins early or attach your demo video link before judging."></textarea>
      </div>

      <div class="hk-mailprev">
        <div class="mh" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <div>
            <small style="opacity:.82;letter-spacing:.1em;text-transform:uppercase;display:block;font-size:.66rem">Live Auto-Generated Preview</small>
            <span id="pSubj">—</span>
          </div>
          <div style="display:flex;gap:6px">
            <button type="button" class="hk-btn sm" style="background:rgba(255,255,255,.16);border-color:rgba(255,255,255,.35);color:#fff" id="pToggleMode">WhatsApp View</button>
            <button type="button" class="hk-btn sm" style="background:rgba(255,255,255,.16);border-color:rgba(255,255,255,.35);color:#fff" id="pCopy"><i data-lucide="copy"></i>Copy</button>
          </div>
        </div>
        <pre class="mb hk-mailpre" id="pBody"></pre>
        <div id="pQrBox" class="hk-hidden" style="margin:0 14px 12px;padding:12px;border-radius:12px;background:#f4fbf7;border:1.5px dashed #178a54;display:none;align-items:center;gap:14px;flex-wrap:wrap">
          <img id="pQrImg" alt="Venue QR Pass" style="width:104px;height:104px;border-radius:8px;background:#fff;padding:6px;border:1px solid #d1fae5;object-fit:contain">
          <div style="flex:1;min-width:190px">
            <div class="hk-xs" style="color:#0c5535;font-weight:700;text-transform:uppercase;letter-spacing:.08em">Attached Venue QR Pass Image</div>
            <div id="pQrMeta" class="hk-sm" style="margin:2px 0 4px;font-weight:600;color:#0f172a">Preparing pass…</div>
            <code id="pQrCode" class="hk-xs" style="display:inline-block;padding:2px 7px;border-radius:6px;background:#e6f6ee;color:#0c5535;word-break:break-all"></code>
            <div class="hk-xs hk-muted" style="margin:4px 0 8px">Auto Email sends this QR inline &amp; as PNG attachment. Gmail/WhatsApp also downloads &amp; copies the pass image.</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" class="hk-btn sm primary" id="pQrDl"><i data-lucide="download"></i>Download QR Pass</button>
              <button type="button" class="hk-btn sm" id="pQrCopy"><i data-lucide="copy"></i>Copy QR Image</button>
            </div>
          </div>
        </div>
        <div class="ms hk-xs">From <b>team@campusconnectone.online</b> · Reply-to <b>${esc(org.email || 'host email')}</b> · Auto-logged to team dashboard.</div>
      </div>

      <div id="mErr" class="hk-msg err hk-hidden"></div>

      <div class="hk-comp-acts">
        <button class="hk-btn hk-sendbtn" type="submit" id="mSend"><i data-lucide="send"></i><span>Send Auto Email + Alert</span></button>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${one ? `<button type="button" class="hk-btn sm hk-mailbtn ${M.isMailSent(one, def, localMail) ? 'sent' : ''}" id="mGmail" style="flex:1;min-height:42px"><i data-lucide="mail"></i><span>Open in Gmail / Mail</span></button>` : ''}
          ${one && one.phone ? `<button type="button" class="hk-btn sm hk-mailbtn" id="mWa" style="flex:1;min-height:42px"><i data-lucide="message-circle"></i><span>WhatsApp Message</span></button>` : ''}
        </div>
      </div>
    </form>`, { wide: true, onMount(b, close){
      const k = $('#mk', b), rd = $('#mRd', b), sc = $('#mSc', b), mt = $('#mMeet', b), sb = $('#mSubj', b), n = $('#mNote', b);
      const btn = $('#mSend', b), gmailBtn = $('#mGmail', b), waBtn = $('#mWa', b);
      let waMode = false, pQrSeq = 0, lastModalQr = null;

      const err = (m, showGmailFallback = false) => {
        const e = $('#mErr', b);
        e.classList.toggle('hk-hidden', !m);
        if(!m){ e.innerHTML = ''; return; }
        e.innerHTML = `<i data-lucide="circle-alert"></i><div style="flex:1"><span>${esc(m)}</span>${showGmailFallback && one ? ` <button type="button" class="hk-btn sm primary" id="fbGmail" style="margin-left:8px">Send via Gmail / Mail App instead</button>` : ''}</div>`;
        icons();
        const fb = $('#fbGmail', e);
        if(fb) fb.onclick = () => gmailBtn?.click();
      };

      const curPreview = (targetReg = one || targets[0]) => M.buildHackathonEmail(k.value || 'custom', {
        hackathon: h, hackathonId: h.id, reg: targetReg, round: rd?.value || '',
        note: n.value, scheduleText: sc?.value || '', meetLink: mt?.value || '', customSubject: sb?.value || '',
        org, testMeta: meta, att: targetReg?.uid ? attOf(targetReg.uid) : null, sub: targetReg?.uid ? subOf(targetReg.uid) : null
      });

      const refresh = () => {
        const kv = k.value || 'custom';
        const tm = M.TPL_BY_KEY[kv] || M.MAIL_TPLS[0];
        $('#rdWrap', b)?.classList.toggle('hk-hidden', !tm.supportsRound);
        $('#scWrap', b)?.classList.toggle('hk-hidden', !tm.supportsSchedule);
        $('#noteHint', b).textContent = kv === 'custom' ? 'required (3+ chars)' : 'optional · highlights in email';
        const ok = !!kv && (kv !== 'custom' || n.value.trim().length >= 3);
        const alreadySent = one && M.isMailSent(one, kv, localMail);
        const sentAt = one && M.lastMailTimestamp(one, kv, localMail);
        $('#tplSentBadge', b).innerHTML = alreadySent ? `<span class="hk-chip" style="margin-left:6px">Sent ✓ ${sentAt ? C.ago(sentAt) : ''}</span>` : '';

        btn.disabled = !ok;
        btn.classList.toggle('ready', ok && !alreadySent);
        btn.classList.toggle('sent', !!alreadySent);
        btn.querySelector('span').textContent = !ok
          ? 'Write your custom message above'
          : (alreadySent
            ? 'Already Sent ✓ · Send Again'
            : (targets.length > 1 ? `Send Auto Email to ${targets.length} Teams` : 'Send Auto Email + Alert'));

        if(gmailBtn) gmailBtn.classList.toggle('sent', !!alreadySent);
        const pr = curPreview();
        if(sb) sb.placeholder = pr.subject;
        $('#pSubj', b).textContent = pr.subject;
        $('#pBody', b).textContent = waMode ? pr.whatsappText : pr.body;

        const qrBox = $('#pQrBox', b);
        if(qrBox){
          const isVp = kv === 'venue_pass';
          qrBox.classList.toggle('hk-hidden', !isVp);
          qrBox.style.display = isVp ? 'flex' : 'none';
          if(isVp){
            const targetReg = one || targets[0];
            const seq = ++pQrSeq;
            buildVenuePassAsset(targetReg, { roundVal: rd?.value || '', meetLink: mt?.value || '' }).then(asset => {
              if(seq !== pQrSeq) return;
              lastModalQr = asset;
              const img = $('#pQrImg', b), mEl = $('#pQrMeta', b), cEl = $('#pQrCode', b);
              if(img) img.src = asset.rawQr;
              if(mEl) mEl.textContent = `${targetReg?.name || 'Participant'}${targetReg?.teamMode !== 'solo' && targetReg?.teamName ? ` · Team ${targetReg.teamName}` : ''}`;
              if(cEl) cEl.textContent = asset.token;
            }).catch(() => {});
          }
        }
      };

      $('#cmTpls', b).onclick = ev => {
        const tb = ev.target.closest('[data-ckind]'); if(!tb) return;
        $$('.hk-tpl', b).forEach(x => x.classList.toggle('on', x === tb));
        k.value = tb.dataset.ckind;
        if(sc && !sc.value.trim()) sc.value = defaultScheduleForKind(k.value, rd?.value || '');
        refresh();
      };
      b.addEventListener('click', ev => {
        const sn = ev.target.closest('[data-csnip]');
        if(sn){
          const txt = M.QUICK_NOTE_SNIPPETS[+sn.dataset.csnip];
          if(txt){ n.value = (n.value.trim() ? n.value.trim() + '\n' : '') + txt; refresh(); }
        }
      });
      $('#pToggleMode', b).onclick = () => {
        waMode = !waMode;
        $('#pToggleMode', b).textContent = waMode ? 'Email View' : 'WhatsApp View';
        refresh();
      };
      $('#pCopy', b).onclick = async () => {
        const pr = curPreview();
        try { await navigator.clipboard.writeText(`Subject: ${pr.subject}\n\n${pr.body}`); toast('Email copied to clipboard'); }
        catch { toast('Could not copy', 'error'); }
      };
      const pQrDl = $('#pQrDl', b), pQrCopy = $('#pQrCopy', b);
      if(pQrDl) pQrDl.onclick = async () => {
        const targetReg = one || targets[0];
        const asset = lastModalQr || await buildVenuePassAsset(targetReg, { roundVal: rd?.value || '', meetLink: mt?.value || '' });
        if(M.downloadDataUrlPng(asset.cardPng, asset.filename)) toast('Venue QR Pass image downloaded');
        else toast('Could not download QR Pass image', 'error');
      };
      if(pQrCopy) pQrCopy.onclick = async () => {
        const targetReg = one || targets[0];
        const asset = lastModalQr || await buildVenuePassAsset(targetReg, { roundVal: rd?.value || '', meetLink: mt?.value || '' });
        const copied = await M.copyPngDataUrlToClipboard(asset.cardPng);
        toast(copied ? 'Venue QR Pass image copied — paste into Gmail or WhatsApp!' : 'Clipboard image copy unsupported here; use Download QR Pass instead.', copied ? 'success' : 'info');
      };
      [rd, sc, mt, sb, n].forEach(el => { if(el) el.oninput = el.onchange = refresh; });
      refresh();

      if(gmailBtn){
        gmailBtn.onclick = async () => {
          err('');
          if(k.value === 'custom' && n.value.trim().length < 3) return err('Write your message for a custom email first.');
          try {
            const res = await sendOne(one, { kind: k.value, note: n.value.trim(), roundVal: rd?.value || '', scheduleText: sc?.value.trim() || '', meetLink: mt?.value.trim() || '', customSubject: sb?.value.trim() || '', channel: 'gmail' });
            refresh();
            gmailBtn.classList.add('sent');
            gmailBtn.querySelector('span').textContent = 'Gmail Opened · Sent ✓';
            toast(res?.qrAttached ? `Opened Gmail for ${one.name} — QR Pass PNG downloaded${res.qrCopied ? ' & copied' : ''} to attach!` : `Opened email & marked sent for ${one.name}`);
            redrawRows(); paint();
          } catch(e){ err(e.message); }
        };
      }
      if(waBtn){
        waBtn.onclick = async () => {
          err('');
          if(k.value === 'custom' && n.value.trim().length < 3) return err('Write your message for a custom email first.');
          try {
            const res = await sendOne(one, { kind: k.value, note: n.value.trim(), roundVal: rd?.value || '', scheduleText: sc?.value.trim() || '', meetLink: mt?.value.trim() || '', customSubject: sb?.value.trim() || '', channel: 'whatsapp' });
            refresh();
            waBtn.classList.add('sent');
            waBtn.querySelector('span').textContent = 'WhatsApp Sent ✓';
            toast(res?.qrAttached ? `Opened WhatsApp for ${one.name} — QR Pass PNG downloaded${res.qrCopied ? ' & copied' : ''} to attach!` : `Opened WhatsApp for ${one.name}`);
            redrawRows(); paint();
          } catch(e){ err(e.message); }
        };
      }

      $('#mf', b).onsubmit = async ev => {
        ev.preventDefault(); err(''); btn.disabled = true;
        const kindVal = k.value, noteVal = n.value.trim(), roundVal = rd?.value || '';
        const extra = { scheduleText: sc?.value.trim() || '', meetLink: mt?.value.trim() || '', customSubject: sb?.value.trim() || '' };
        let ok = 0, bad = 0, last = '';
        for(let i = 0; i < targets.length; i++){
          btn.innerHTML = `<span class="hk-spin"></span> Sending ${i + 1}/${targets.length}…`;
          try { await sendOne(targets[i], { kind: kindVal, note: noteVal, roundVal, ...extra, channel: 'platform' }); ok++; }
          catch(e){ bad++; last = e.message; }
        }
        if(!bad){ close(); toast(`Auto email sent to ${ok} team${ok === 1 ? '' : 's'}`); redrawRows(); paint(); }
        else {
          const isUnavail = /not deployed|unavailable|SMTP|Backend is not available/i.test(last);
          err(`${ok} sent, ${bad} failed. ${last}`, isUnavail);
          btn.disabled = false; btn.innerHTML = '<i data-lucide="send"></i><span>Retry Auto Email</span>'; icons(); redrawRows();
        }
      };
    } });
  }

  /* ---------- full applicant profile modal ---------- */
  async function viewApplicantModal(r){
    const sub = subOf(r.uid), att = attOf(r.uid);
    modal(`Applicant Profile · ${r.name}`, `<div class="hk-stack"><div class="hk-sm hk-muted"><span class="hk-spin"></span> Loading full profile…</div></div>`, {
      wide: true,
      async onMount(b, close){
        const live = await C.fetchParticipantProfile(r.uid);
        const p = {
          ...r, ...(live || {}),
          name: r.name || live?.displayName || 'Participant',
          email: r.email || live?.email || '',
          phone: r.phone || live?.phone || '',
          college: r.college || live?.college || '',
          year: r.year || [live?.course, live?.year].filter(Boolean).join(' · '),
          course: live?.course || r.course || '',
          branch: live?.branch || r.branch || '',
          city: live?.city || r.city || '',
          skills: live?.skills || r.skills || '',
          level: live?.level || r.level || '',
          gender: live?.gender || r.gender || '',
          github: live?.github || r.github || '',
          linkedin: live?.linkedin || r.linkedin || '',
          portfolio: live?.portfolio || r.portfolio || '',
          bio: live?.bio || r.bio || '',
          photoURL: live?.photoURL || r.photoURL || ''
        };
        const extLink = (u, ic, label) => C.safeUrl(u)
          ? `<a class="hk-chip btn" href="${esc(C.safeUrl(u))}" target="_blank" rel="noopener noreferrer"><i data-lucide="${ic}"></i>${label}</a>`
          : `<span class="hk-chip neutral"><i data-lucide="${ic}"></i>${label}: Not added</span>`;
        const kv = (k, v) => v ? `<div class="hk-kv-item"><small>${k}</small><b>${esc(v)}</b></div>` : '';
        const body = $('[data-body]', b);
        body.innerHTML = `<div class="hk-stack">
          <div class="hk-prof-head">
            <img class="hk-avatar" style="width:64px;height:64px" src="${esc(C.safeUrl(p.photoURL) || 'icon.png')}" alt="" onerror="this.src='icon.png'">
            <div class="grow">
              <h3 style="font-size:1.2rem;margin-bottom:2px">${esc(p.name)}</h3>
              <div class="hk-sm hk-muted">${esc(p.email)}${p.phone ? ' · ' + esc(p.phone) : ''}</div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
                <span class="hk-chip ${r.status === 'selected' ? 'gold' : r.status === 'rejected' ? 'bad' : r.status === 'waitlisted' ? 'warn' : ''}">${esc(r.status)}</span>
                <span class="hk-chip neutral">${esc(roundName(r.stage || 0))}</span>
                <span class="hk-chip neutral">${r.teamMode === 'solo' ? 'Solo' : 'Team: ' + esc(r.teamName || '')}</span>
              </div>
            </div>
            <button type="button" class="hk-btn sm primary" id="appMailBtn"><i data-lucide="mail"></i>Send email</button>
          </div>

          <div class="hk-kv-grid">
            ${kv('College / Institute', p.college)}
            ${kv('City', p.city)}
            ${kv('Course / Year', p.year || p.course)}
            ${kv('Branch / Stream', p.branch)}
            ${kv('Experience level', p.level)}
            ${kv('Gender', p.gender)}
            ${kv('Registered', C.fmtDT(r.createdAtMs))}
            ${kv('Skills', p.skills)}
          </div>

          ${p.bio ? `<div class="hk-card-s" style="padding:12px 14px"><small class="hk-eyebrow" style="display:block;margin-bottom:4px">Bio</small><p class="hk-sm hk-prose" style="margin:0">${esc(p.bio)}</p></div>` : ''}

          <div>
            <small class="hk-eyebrow" style="display:block;margin-bottom:8px">Social &amp; developer links</small>
            <div class="hk-prof-links">
              ${extLink(p.github, 'github', 'GitHub')}
              ${extLink(p.linkedin, 'linkedin', 'LinkedIn')}
              ${extLink(p.portfolio, 'globe', 'Portfolio / Website')}
            </div>
          </div>

          ${(r.customAnswers || []).filter(a => a && a.value).length ? `<div class="hk-card-s" style="padding:12px 14px"><small class="hk-eyebrow" style="display:block;margin-bottom:6px">Organiser questions</small>
            <div class="hk-kv-grid">${r.customAnswers.filter(a => a && a.value).map(a => `<div class="hk-kv-item"><small>${esc(a.label)}</small><b>${C.isUrl(a.value) ? `<a href="${esc(C.safeUrl(a.value))}" target="_blank" rel="noopener noreferrer" style="text-decoration:underline;color:var(--hk-p)">${esc(a.value)}</a>` : esc(a.value)}</b></div>`).join('')}</div>
          </div>` : ''}

          ${(r.members || []).length ? `<div class="hk-card-s" style="padding:12px 14px"><small class="hk-eyebrow" style="display:block;margin-bottom:6px">Team members (${r.members.length + 1} total)</small>
            ${r.members.map(m => `<div class="hk-sm" style="padding:6px 0;border-bottom:1px dashed var(--hk-line)"><b>${esc(m.name)}</b>${m.email ? ' · ' + esc(m.email) : ''}${m.phone ? ' · ' + esc(m.phone) : ''}${(m.college || m.course || m.year) ? `<div class="hk-xs hk-muted">${esc([m.college, m.course, m.year].filter(Boolean).join(' · '))}</div>` : ''}</div>`).join('')}
          </div>` : ''}

          ${(sub || att?.submittedAtMs) ? `<div class="hk-card-s" style="padding:12px 14px">
            <small class="hk-eyebrow" style="display:block;margin-bottom:6px">Evaluation</small>
            ${att?.submittedAtMs ? `<div class="hk-sm" style="margin-bottom:6px"><b>Test score:</b> ${att.score} / ${att.total} (${C.ago(att.submittedAtMs)})</div>` : ''}
            ${sub ? `<div class="hk-sm"><b>Project:</b> ${esc(sub.title)}${sub.score != null ? ` · Score <b>${esc(sub.score)}</b>` : ''}</div>
              <div class="hk-prof-links" style="margin-top:8px">${link(sub.pptUrl, 'PPT')}${link(sub.repoUrl, 'Repo')}${link(sub.demoUrl, 'Demo')}${link(sub.videoUrl, 'Prototype Video')}${link(sub.introVideoUrl, 'Intro Video')}${link(sub.extraUrl, 'Other')}${subCustomHtml(sub)}</div>` : ''}
          </div>` : ''}

          <form id="hostNoteForm" class="hk-card-s hk-form" style="padding:12px 14px;gap:8px">
            <label for="hnIn" style="font-size:.82rem;font-weight:700">Note visible to applicant <small class="hk-muted">updates live on their dashboard</small></label>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <input class="hk-input" id="hnIn" name="hostNote" maxlength="300" placeholder="e.g. Great prototype! Report at Room 204 by 10 AM." value="${esc(r.hostNote || '')}" style="flex:1;min-width:200px">
              <button type="submit" class="hk-btn sm primary">Save note</button>
            </div>
          </form>
        </div>`;
        icons();
        $('#appMailBtn', b).onclick = () => { close(); compose([r]); };
        $('#hostNoteForm', b).onsubmit = async ev => {
          ev.preventDefault();
          const note = $('#hnIn', b).value.trim();
          const bt = $('button[type=submit]', ev.target);
          bt.disabled = true; bt.textContent = 'Saving…';
          try {
            await C.updateRegistration(r.id, { hostNote: note });
            r.hostNote = note;
            if(note){
              C.notify({ toUid: r.uid, fromUid: S.user.uid, hackathonId: h.id, type: 'status', title: `Note from ${h.title}`, body: note }).catch(() => {});
            }
            toast('Note saved');
          } catch(e){ toast(e.message, 'error'); }
          bt.disabled = false; bt.textContent = 'Save note';
        };
      }
    });
  }

  /* ---------- Review Submission Modal (Project Round vs Prototype Round Isolated) ---------- */
  function openReviewModal(s, { isProto = false } = {}){
    const r = regOf(s.uid), em = evalMetrics(s.uid);
    const proto = em.proto;
    const teamTitle = r ? (r.teamMode === 'solo' ? r.name : (r.teamName || r.name)) : (s.teamName || s.leaderName);
    const winCfg = h.submission?.winnerReveal;
    const winEntry = winCfg?.announced && Array.isArray(winCfg.winners)
      ? winCfg.winners.find(w => (r?.uid && w.uid === r.uid) || (r?.id && w.regId === r.id) || (s?.uid && w.uid === s.uid))
      : null;
    const reviewStepper = applicationStepperHtml({
      reg: r || { status: 'registered' },
      sub: s,
      hasSubmission: true,
      att: em.att,
      isWinner: !!winEntry,
      winPlace: winEntry?.place || '',
      compact: true
    });
    const currentScore = isProto ? (s.protoScore ?? '') : (s.score ?? '');
    const currentFb = isProto ? (s.protoFeedback ?? s.feedback ?? '') : (s.feedback ?? '');

    modal(`${isProto ? 'Score Prototype' : 'Review Submission'} · ${isProto && proto ? proto.title : s.title}`, `<form id="revModForm" class="hk-form">
      <div class="hk-to">
        <div class="av">${esc((teamTitle || 'T').slice(0, 2).toUpperCase())}</div>
        <div style="min-width:0;flex:1">
          <b>${esc(teamTitle)}</b>
          <div class="hk-xs hk-muted">${r ? `${esc(r.name)} · ${esc(r.college || r.email)}` : esc(s.leaderName)} · Updated ${C.ago(s.updatedAtMs)}</div>
        </div>
        ${em.testPct != null ? `<span class="hk-chip sky">Test ${em.testScore}/${em.testTotal} (${em.testPct}%)</span>` : ''}
        ${r ? statusChipHtml(r.status) : ''}
      </div>

      ${reviewStepper}

      <div class="hk-card-s" style="padding:12px 14px">
        <small class="hk-eyebrow" style="display:block;margin-bottom:4px">${isProto ? 'Prototype Build & Links' : 'Project Idea & Approach'}</small>
        <p class="hk-sm" style="margin:0;white-space:pre-wrap;line-height:1.5">${esc(isProto && proto ? (proto.details || s.idea) : s.idea)}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">${isProto && proto
          ? `${link(proto.repoUrl, 'GitHub Repo')}${link(proto.demoUrl, 'Live Prototype')}${link(proto.videoUrl, 'Demo Video')}${link(proto.extraUrl, 'Extra Link')}`
          : `${link(s.pptUrl, 'PPT')}${link(s.repoUrl, 'Repo')}${link(s.demoUrl, 'Demo')}${link(s.videoUrl, 'Prototype Video')}${link(s.introVideoUrl, 'Intro Video')}${link(s.extraUrl, 'Other')}${subCustomHtml(s)}`}</div>
      </div>

      <div class="hk-grid2" style="grid-template-columns:160px 1fr">
        <div class="hk-field"><label for="rmScore">${isProto ? 'Prototype Score (0–100)' : 'Review Score (0–100)'}</label><input class="hk-input" id="rmScore" name="score" type="number" min="0" max="100" placeholder="e.g. 88" value="${currentScore}"></div>
        <div class="hk-field"><label for="rmFb">${isProto ? 'Prototype Notes' : 'Feedback'} <small>visible to team</small></label><input class="hk-input" id="rmFb" name="feedback" maxlength="500" placeholder="Share strengths, criteria notes, or suggestions…" value="${esc(currentFb)}"></div>
      </div>

      ${!isProto ? `<div class="hk-field">
        <label>Review Status <small>Finalized disables student editing &amp; shows "Marked as Reviewed"</small></label>
        <div class="hk-chseg" id="rmRevMode" role="group" aria-label="Review status mode">
          <button type="button" class="${s.reviewStatus !== 'reviewed' ? 'on' : ''}" data-rmst="reviewing"><i data-lucide="hourglass"></i>Reviewing (Keep Editable)</button>
          <button type="button" class="${s.reviewStatus === 'reviewed' ? 'on' : ''}" data-rmst="reviewed"><i data-lucide="lock"></i>Finalized (Marked as Reviewed)</button>
        </div>
        <input type="hidden" id="rmRevVal" value="${s.reviewStatus === 'reviewed' ? 'reviewed' : 'reviewing'}">
      </div>` : ''}

      <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end">
        <button type="submit" class="hk-btn primary"><i data-lucide="check"></i>${isProto ? 'Save Prototype Score' : 'Save Review Status'}</button>
      </div>
    </form>`, { wide: true, onMount(b, close){
      $$('[data-rmst]', b).forEach(btn => {
        btn.onclick = () => {
          const val = btn.dataset.rmst;
          $('#rmRevVal', b).value = val;
          $$('[data-rmst]', b).forEach(x => x.classList.toggle('on', x.dataset.rmst === val));
        };
      });
      $('#revModForm', b).onsubmit = async ev => {
        ev.preventDefault();
        const scVal = $('#rmScore', b).value;
        const fbVal = $('#rmFb', b).value.trim();
        const parsedScore = scVal === '' ? null : Math.max(0, Math.min(100, +scVal));
        try {
          if(isProto){
            const patch = { protoScore: parsedScore, protoFeedback: fbVal };
            await C.reviewSubmission(s.id, patch);
            Object.assign(s, patch);
            toast('Prototype score saved (Round 1 Project marks unchanged)');
          } else {
            const revSt = $('#rmRevVal', b).value || 'reviewed';
            const patch = { score: parsedScore, feedback: fbVal, reviewStatus: revSt };
            await C.reviewSubmission(s.id, patch);
            Object.assign(s, patch);
            if(revSt === 'reviewed'){
              C.notify({ toUid: s.uid, fromUid: S.user.uid, hackathonId: h.id, type: 'submission_review', title: `Marked as Reviewed · ${h.title}`, body: `Your submission "${s.title}" was finalized & marked as reviewed${patch.score != null ? ` (Score: ${patch.score}/100)` : ''}. Editing is now locked.` }).catch(() => {});
            }
            toast(revSt === 'reviewed' ? 'Marked as Reviewed (Finalized) — student editing locked' : 'Saved as Reviewing — student can still edit');
          }
          close();
          paint();
        } catch(err){ toast(err.message, 'error'); }
      };
    } });
  }

  /* ---------- exports ---------- */
  const flat = r => [r.name, r.email, r.phone, r.college, r.year || '', r.teamMode === 'solo' ? 'Solo' : 'Team', r.teamName || '', (r.members || []).map(m => `${m.name}${m.email ? ' <' + m.email + '>' : ''}${m.college ? ' [' + [m.college, m.course, m.year].filter(Boolean).join(', ') + ']' : ''}`).join('; '), roundName(r.stage || 0), r.status, subOf(r.uid)?.title || '', subOf(r.uid)?.score ?? '', attOf(r.uid)?.submittedAtMs ? ((attOf(r.uid).score != null && !attOf(r.uid).pendingGrade) ? `${attOf(r.uid).score}/${attOf(r.uid).total}` : 'Pending grade') : '', C.fmtDT(r.createdAtMs)];
  const HEAD = ['Leader', 'Email', 'Phone', 'College', 'Year', 'Mode', 'Team', 'Members', 'Round', 'Status', 'Project', 'Score', 'Test', 'Registered'];
  function pdf(){
    const w = window.open('', '_blank'); if(!w) return toast('Allow pop-ups to export the PDF.', 'error');
    const rows = filtered();
    w.document.write(`<!doctype html><meta charset="utf-8"><title>${esc(h.title)} · registrations</title><style>body{font:12px Inter,Arial,sans-serif;color:#10231a;margin:24px}h1{font-size:20px;margin:0}p{color:#52665b;margin:4px 0 14px}table{border-collapse:collapse;width:100%}th{background:#e6f4ec;text-align:left}th,td{border:1px solid #cfe3d7;padding:5px 6px;vertical-align:top}tr{page-break-inside:avoid}@page{size:A4 landscape;margin:12mm}</style>
      <h1>${esc(h.title)}</h1><p>${esc(org.name)}${org.org ? ' · ' + esc(org.org) : ''} · ${rows.length} registrations · exported ${esc(C.fmtDT(Date.now()))}</p>
      <table><thead><tr><th>#</th>${HEAD.map(x => `<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.map((r, i) => `<tr><td>${i + 1}</td>${flat(r).map(v => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table><script>onload=()=>setTimeout(()=>print(),300)<\/script>`);
    w.document.close();
  }

  /* ---------- test builder (Manual + CSV Bulk Import + Multi-Type) ---------- */
  async function testBuilder(){
    const liveKeys = await C.getTestKeys(id).catch(() => null);
    if(liveKeys) keys = liveKeys;
    const blankQ = () => ({ type: 'mcq', text: '', options: ['', '', '', ''], correct: 0, marks: 1 });
    const qs = keys?.questions?.length
      ? keys.questions.map(x => C.normalizeTestQuestion({ ...x, correct: keys.answers?.[x.id] }))
      : [blankQ()];
    const m = meta || { title: 'Screening test', durationMin: 30, startMs: 0, endMs: 0, resultRevealMs: 0 };

    const qRow = (q, i) => {
      const qType = C.normalizeTestType(q.type) || 'mcq';
      const opts = (q.options && q.options.length ? q.options : ['', '', '', '']);
      let bodyHtml = '';
      if(qType === 'integer'){
        bodyHtml = `<div class="hk-field" style="margin:6px 0 0">
          <label class="hk-xs">Exact Integer / Numeric Answer</label>
          <input class="hk-input" data-f="intAns" type="text" inputmode="decimal" placeholder="e.g. 42, -5, or 3.14" value="${esc(q.correct ?? '')}">
        </div>`;
      } else if(qType === 'short'){
        bodyHtml = `<div class="hk-field" style="margin:6px 0 0">
          <label class="hk-xs">Expected Answer <small>case-insensitive · separate variants with | (e.g. FIFO|First In First Out)</small></label>
          <input class="hk-input" data-f="shortAns" type="text" placeholder="e.g. Application Programming Interface" value="${esc(q.correct ?? '')}">
        </div>`;
      } else if(qType === 'true_false'){
        const tfVal = +q.correct === 1 ? 1 : 0;
        bodyHtml = `<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:6px">
          <label class="hk-opt"><input type="radio" name="tf${i}" data-f="tfAns" value="0" ${tfVal === 0 ? 'checked' : ''}><span><b>True</b></span></label>
          <label class="hk-opt"><input type="radio" name="tf${i}" data-f="tfAns" value="1" ${tfVal === 1 ? 'checked' : ''}><span><b>False</b></span></label>
        </div>`;
      } else if(qType === 'msq'){
        const corrSet = new Set((Array.isArray(q.correct) ? q.correct : [q.correct]).map(Number));
        bodyHtml = `<div style="margin-top:4px">
          <div class="hk-xs hk-muted" style="margin-bottom:4px">Tick all correct options (Multiple Select):</div>
          ${opts.map((o, k) => `<div class="hk-optrow" style="grid-template-columns:auto 1fr auto">
            <input type="checkbox" data-f="corrects" value="${k}" ${corrSet.has(k) ? 'checked' : ''} aria-label="Correct option ${String.fromCharCode(65 + k)}">
            <input class="hk-input" data-f="opt" data-k="${k}" placeholder="Option ${String.fromCharCode(65 + k)}" value="${esc(o)}">
            ${opts.length > 2 ? `<button type="button" class="hk-btn icon sm ghost" data-optdel="${i}:${k}" aria-label="Remove option"><i data-lucide="x"></i></button>` : '<span></span>'}
          </div>`).join('')}
          ${opts.length < 6 ? `<button type="button" class="hk-btn sm ghost" data-optadd="${i}" style="margin-top:4px"><i data-lucide="plus"></i>Add option</button>` : ''}
        </div>`;
      } else {
        bodyHtml = `<div style="margin-top:4px">
          ${opts.map((o, k) => `<div class="hk-optrow" style="grid-template-columns:auto 1fr auto">
            <input type="radio" name="c${i}" data-f="correct" value="${k}" ${+q.correct === k ? 'checked' : ''} aria-label="Correct option ${String.fromCharCode(65 + k)}">
            <input class="hk-input" data-f="opt" data-k="${k}" placeholder="Option ${String.fromCharCode(65 + k)}" value="${esc(o)}">
            ${opts.length > 2 ? `<button type="button" class="hk-btn icon sm ghost" data-optdel="${i}:${k}" aria-label="Remove option"><i data-lucide="x"></i></button>` : '<span></span>'}
          </div>`).join('')}
          ${opts.length < 6 ? `<button type="button" class="hk-btn sm ghost" data-optadd="${i}" style="margin-top:4px"><i data-lucide="plus"></i>Add option</button>` : ''}
        </div>`;
      }

      return `<div class="hk-card-s" data-q="${i}" data-qid="${esc(q.id || '')}" data-qtype="${esc(qType)}">
        <div class="hk-q-head">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <b>Question ${i + 1}</b>
            <select class="hk-select sm" data-f="type" style="width:auto;min-height:34px" aria-label="Question type">
              ${C.TEST_Q_TYPES.map(t => `<option value="${t.key}" ${qType === t.key ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}
            </select>
          </div>
          <div style="display:flex;align-items:center;gap:8px">
            <label class="hk-xs" style="display:inline-flex;align-items:center;gap:6px">Marks <input class="hk-input" type="number" min="1" data-f="marks" value="${q.marks || 1}" style="width:68px;min-height:34px;padding:4px 8px"></label>
            <button type="button" class="hk-btn icon sm ghost" data-qdel="${i}" aria-label="Remove question"><i data-lucide="trash-2"></i></button>
          </div>
        </div>
        <textarea class="hk-textarea" data-f="text" rows="2" placeholder="Enter question prompt…" style="margin:8px 0;min-height:60px">${esc(q.text)}</textarea>
        ${bodyHtml}
      </div>`;
    };

    const csvGuideHtml = `<div class="hk-csv-guide hk-hidden" id="csvGuide">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
        <b style="font-size:.86rem">CSV Format Specification</b>
        <button type="button" class="hk-btn sm" id="csvCopyBtn"><i data-lucide="copy"></i>Copy Sample CSV</button>
      </div>
      <p class="hk-xs hk-muted" style="margin:0 0 8px">Header columns: <code>type,question,option_a,option_b,option_c,option_d,answer,marks</code> (optional: <code>option_e</code>, <code>option_f</code>)</p>
      <div class="hk-tablewrap"><table class="hk-table hk-csv-table">
        <thead><tr><th>Type</th><th>Value in <code>type</code></th><th>Options Needed</th><th>How to write <code>answer</code></th></tr></thead>
        <tbody>
          <tr><td><b>Single Choice</b></td><td><code>mcq</code></td><td><code>option_a</code> – <code>option_d</code> (2–6)</td><td><code>B</code>, <code>2</code>, or exact option text</td></tr>
          <tr><td><b>Multiple Select</b></td><td><code>msq</code></td><td><code>option_a</code> – <code>option_d</code> (2–6)</td><td>Quoted list e.g. <code>"A,C,D"</code> or <code>"1,3"</code></td></tr>
          <tr><td><b>Integer / Numeric</b></td><td><code>integer</code></td><td>Leave options blank</td><td>Exact number e.g. <code>42</code>, <code>-5</code>, <code>3.14</code></td></tr>
          <tr><td><b>True / False</b></td><td><code>true_false</code></td><td>Leave options blank</td><td><code>True</code> / <code>False</code> (or <code>T</code>/<code>F</code>)</td></tr>
          <tr><td><b>Short Answer</b></td><td><code>short</code></td><td>Leave options blank</td><td>Exact text (multiple valid: <code>"FIFO|Queue"</code>)</td></tr>
        </tbody>
      </table></div>
      <pre class="hk-csv-pre">${esc(C.TEST_CSV_SAMPLE)}</pre>
    </div>`;

    modal(meta ? 'Edit screening test' : 'Create screening test', `<form class="hk-form" id="tf">
      <div class="hk-grid2"><div class="hk-field"><label>Title</label><input class="hk-input" name="title" value="${esc(m.title)}" maxlength="80"></div><div class="hk-field"><label>Result Reveal Time <small>blank = instant points</small></label><input class="hk-input" type="datetime-local" name="rev" value="${C.toLocalInput(m.resultRevealMs)}"></div></div>
      <div class="hk-grid3"><div class="hk-field"><label>Duration (min)</label><input class="hk-input" type="number" min="5" name="dur" value="${m.durationMin}"></div><div class="hk-field"><label>Opens</label><input class="hk-input" type="datetime-local" name="st" value="${C.toLocalInput(m.startMs)}"></div><div class="hk-field"><label>Closes</label><input class="hk-input" type="datetime-local" name="en" value="${C.toLocalInput(m.endMs)}"></div></div>

      <section class="hk-csv-box">
        <div class="hk-csv-top">
          <div>
            <b><i data-lucide="file-spreadsheet" style="width:16px;height:16px;vertical-align:-3px;color:var(--hk-p)"></i> Bulk Upload Questions via CSV</b>
            <div class="hk-xs hk-muted">Upload a <code>.csv</code> with MCQ, Multiple Select, Integer, True/False &amp; Short Answer questions — auto-builds your test below.</div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <select class="hk-select sm" id="csvMode" style="width:auto;min-height:36px" aria-label="CSV import mode">
              <option value="replace">Replace current questions</option>
              <option value="append">Append to existing</option>
            </select>
            <input type="file" id="csvTestIn" accept=".csv,text/csv" hidden>
            <button type="button" class="hk-btn sm primary" id="csvUpBtn"><i data-lucide="upload"></i>Upload CSV</button>
            <button type="button" class="hk-btn sm" id="csvTplBtn"><i data-lucide="download"></i>Sample CSV</button>
            <button type="button" class="hk-btn sm ghost" id="csvFmtBtn"><i data-lucide="info"></i>Format</button>
          </div>
        </div>
        ${csvGuideHtml}
        <div id="csvStat" class="hk-hidden" style="margin-top:8px"></div>
      </section>

      <div id="qSummaryBar" class="hk-xs hk-muted" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px"></div>
      <div id="qs" class="hk-stack">${qs.map(qRow).join('')}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <button type="button" class="hk-btn sm" id="addQ"><i data-lucide="plus"></i>Add MCQ</button>
        <button type="button" class="hk-btn sm" data-add-type="msq"><i data-lucide="check-square"></i>+ Multi Select</button>
        <button type="button" class="hk-btn sm" data-add-type="integer"><i data-lucide="hash"></i>+ Integer</button>
        <button type="button" class="hk-btn sm" data-add-type="true_false"><i data-lucide="toggle-left"></i>+ True/False</button>
        <button type="button" class="hk-btn sm" data-add-type="short"><i data-lucide="type"></i>+ Short Answer</button>
      </div>
      <div id="tErr" class="hk-msg err hk-hidden"></div><button class="hk-btn gold lg block" type="submit">Save test</button></form>`, { wide: true, onMount(b, close){
      const read = () => $$('[data-q]', b).map(el => {
        const type = el.dataset.qtype || $('[data-f=type]', el)?.value || 'mcq';
        const qid = el.dataset.qid || '';
        const text = $('[data-f=text]', el)?.value || '';
        const marks = +($('[data-f=marks]', el)?.value || 1) || 1;
        if(type === 'integer'){
          const raw = $('[data-f=intAns]', el)?.value ?? '';
          return { ...(qid ? { id: qid } : {}), type, text, options: [], correct: raw.trim(), marks };
        }
        if(type === 'short'){
          const raw = $('[data-f=shortAns]', el)?.value ?? '';
          return { ...(qid ? { id: qid } : {}), type, text, options: [], correct: raw, marks };
        }
        if(type === 'true_false'){
          const val = +($('[data-f=tfAns]:checked', el)?.value ?? 0);
          return { ...(qid ? { id: qid } : {}), type, text, options: ['True', 'False'], correct: val === 1 ? 1 : 0, marks };
        }
        const options = $$('[data-f=opt]', el).map(x => x.value);
        if(type === 'msq'){
          const correct = $$('[data-f=corrects]:checked', el).map(x => +x.value).sort((a, b) => a - b);
          return { ...(qid ? { id: qid } : {}), type, text, options, correct, marks };
        }
        const correct = +($('[data-f=correct]:checked', el)?.value ?? 0);
        return { ...(qid ? { id: qid } : {}), type: 'mcq', text, options, correct, marks };
      });

      const updateSummary = l => {
        const el = $('#qSummaryBar', b); if(!el) return;
        const pts = l.reduce((s, q) => s + (+q.marks || 1), 0);
        const byType = l.reduce((acc, q) => { const t = q.type || 'mcq'; acc[t] = (acc[t] || 0) + 1; return acc; }, {});
        const pills = Object.entries(byType).map(([k, v]) => `<span class="hk-chip sm neutral">${v} ${esc(C.testQTypeLabel(k))}</span>`).join(' ');
        el.innerHTML = `<span><b>${l.length}</b> Question${l.length === 1 ? '' : 's'} &middot; <b>${pts}</b> Total Marks</span><div style="display:flex;gap:6px;flex-wrap:wrap">${pills}</div>`;
      };

      const draw = l => { $('#qs', b).innerHTML = l.map(qRow).join(''); updateSummary(l); icons(); };
      updateSummary(qs);

      const newQOfType = type => {
        if(type === 'integer') return { type: 'integer', text: '', options: [], correct: '', marks: 1 };
        if(type === 'short') return { type: 'short', text: '', options: [], correct: '', marks: 1 };
        if(type === 'true_false') return { type: 'true_false', text: '', options: ['True', 'False'], correct: 0, marks: 1 };
        if(type === 'msq') return { type: 'msq', text: '', options: ['', '', '', ''], correct: [0], marks: 1 };
        return blankQ();
      };

      $('#addQ', b).onclick = () => { const l = read(); l.push(blankQ()); draw(l); };
      $$('[data-add-type]', b).forEach(btn => {
        btn.onclick = () => { const l = read(); l.push(newQOfType(btn.dataset.addType)); draw(l); };
      });

      $('#qs', b).onchange = e => {
        const sel = e.target.closest('[data-f="type"]');
        if(!sel) return;
        const card = sel.closest('[data-q]');
        const idx = +card.dataset.q;
        const nextType = sel.value;
        const l = read();
        const prev = l[idx] || {};
        const converted = newQOfType(nextType);
        converted.id = prev.id;
        converted.text = prev.text || '';
        converted.marks = prev.marks || 1;
        if((nextType === 'mcq' || nextType === 'msq') && Array.isArray(prev.options) && prev.options.length >= 2){
          converted.options = [...prev.options];
          if(nextType === 'msq') converted.correct = Number.isInteger(+prev.correct) ? [+prev.correct] : [0];
          if(nextType === 'mcq') converted.correct = Array.isArray(prev.correct) ? (+prev.correct[0] || 0) : (+prev.correct || 0);
        }
        l[idx] = converted;
        draw(l);
      };

      $('#qs', b).onclick = e => {
        const d = e.target.closest('[data-qdel]');
        if(d){ const l = read(); l.splice(+d.dataset.qdel, 1); draw(l.length ? l : [blankQ()]); return; }
        const oa = e.target.closest('[data-optadd]');
        if(oa){ const l = read(), q = l[+oa.dataset.optadd]; if(q && q.options.length < 6){ q.options.push(''); draw(l); } return; }
        const od = e.target.closest('[data-optdel]');
        if(od){
          const [qi, oi] = od.dataset.optdel.split(':').map(Number);
          const l = read(), q = l[qi];
          if(q && q.options.length > 2){
            q.options.splice(oi, 1);
            if(q.type === 'msq'){
              q.correct = (Array.isArray(q.correct) ? q.correct : []).filter(x => x !== oi).map(x => x > oi ? x - 1 : x);
            } else {
              if(q.correct === oi) q.correct = 0;
              else if(q.correct > oi) q.correct--;
            }
            draw(l);
          }
        }
      };

      /* --- CSV upload, template download & format guide --- */
      $('#csvFmtBtn', b).onclick = () => { $('#csvGuide', b)?.classList.toggle('hk-hidden'); };
      $('#csvTplBtn', b).onclick = () => { C.downloadTestCsvSample(); toast('Sample CSV format downloaded!'); };
      $('#csvCopyBtn', b).onclick = async () => {
        try { await navigator.clipboard.writeText(C.TEST_CSV_SAMPLE); toast('Sample CSV copied to clipboard'); }
        catch { toast('Could not copy automatically', 'error'); }
      };
      const csvIn = $('#csvTestIn', b);
      $('#csvUpBtn', b).onclick = () => csvIn?.click();
      csvIn.onchange = async () => {
        const file = csvIn.files?.[0];
        if(!file) return;
        const statEl = $('#csvStat', b);
        try {
          const text = await file.text();
          const res = C.parseTestCsv(text);
          if(!res.questions.length){
            statEl.className = 'hk-msg err';
            statEl.innerHTML = `<i data-lucide="circle-alert"></i><span><b>Could not import CSV:</b> ${esc(res.errors[0] || 'No valid questions found.')}</span>`;
            icons();
            csvIn.value = '';
            return;
          }
          const mode = $('#csvMode', b)?.value || 'replace';
          const current = read();
          const hasMeaningful = current.some(q => (q.text || '').trim().length > 0);
          const nextList = (mode === 'append' && hasMeaningful) ? [...current, ...res.questions] : res.questions;
          draw(nextList);

          const parts = ['mcq', 'msq', 'integer', 'true_false', 'short']
            .filter(k => res.summary[k] > 0)
            .map(k => `${res.summary[k]} ${C.testQTypeLabel(k)}`);
          statEl.className = res.errors.length ? 'hk-msg warn' : 'hk-msg ok';
          statEl.innerHTML = `<i data-lucide="${res.errors.length ? 'triangle-alert' : 'circle-check'}"></i><div><b>Imported ${res.questions.length} question${res.questions.length === 1 ? '' : 's'}</b> (${esc(parts.join(' · '))}). Review below and click <b>Save test</b>.${res.errors.length ? `<div class="hk-xs" style="margin-top:4px">${res.errors.slice(0, 4).map(esc).join('<br>')}${res.errors.length > 4 ? `<br>+ ${res.errors.length - 4} more skipped rows` : ''}</div>` : ''}</div>`;
          icons();
          toast(`Imported ${res.questions.length} questions from CSV!`);
        } catch(err){
          statEl.className = 'hk-msg err';
          statEl.innerHTML = `<i data-lucide="circle-alert"></i><span>${esc(err?.message || 'Failed to read CSV file.')}</span>`;
          icons();
        }
        csvIn.value = '';
      };

      $('#tf', b).onsubmit = async ev => {
        ev.preventDefault(); const f = new FormData(ev.target), l = read(), er = $('#tErr', b), fail = x => { er.classList.remove('hk-hidden'); er.innerHTML = `<i data-lucide="circle-alert"></i><span>${esc(x)}</span>`; icons(); };
        const qErr = C.validateTestQuestions(l);
        if(qErr) return fail(qErr);
        const stM = C.fromLocalInput(f.get('st')), enM = C.fromLocalInput(f.get('en')), revM = C.fromLocalInput(f.get('rev'));
        if(stM && enM && enM <= stM) return fail('Closing time must be after opening time.');
        try {
          const hadMeta = !!meta;
          await C.saveTest(h, S.user, { title: f.get('title').trim() || 'Screening test', durationMin: +f.get('dur') || 30, startMs: stM, endMs: enM, resultRevealMs: revM }, l);
          [meta, keys] = await Promise.all([C.getTestMeta(id), C.getTestKeys(id).catch(() => null)]);
          if(!hadMeta && regs.length){
            for(let i = 0; i < regs.length; i += 400){
              const wb = FS.writeBatch(C.db);
              regs.slice(i, i + 400).forEach(r => wb.set(FS.doc(FS.collection(C.db, 'hkNotifications')), { toUid: r.uid, fromUid: S.user.uid, hackathonId: h.id, type: 'test', title: `Screening test · ${h.title}`, body: `${meta.title} (${meta.durationMin} min) is published. Open your dashboard to view timings.`, read: false, createdAtMs: Date.now(), createdAt: FS.serverTimestamp() }));
              await wb.commit();
            }
          }
          close(); toast('Test saved'); paint();
        }
        catch(e){ fail(e.message); }
      };
    } });
  }

  /* ---------- Next Step & Winners Tab Form Bindings ---------- */
  function bindNextTabForms(){
    if(tab !== 'proto' && tab !== 'winners') return;
    const pForm = $('#protoCfgForm');
    if(pForm){
      pForm.onsubmit = async ev => {
        ev.preventDefault();
        const fd = new FormData(pForm);
        const curSub = C.normalizeSubmissionConfig(h.submission);
        const protoStart = C.fromLocalInput(fd.get('start'));
        const protoDl = C.fromLocalInput(fd.get('deadline'));
        const protoRev = C.fromLocalInput(fd.get('resultRevealAt'));
        if(protoStart && protoDl && protoDl <= protoStart){
          return toast('Prototype deadline must be after the start time.', 'error');
        }
        const protoCfg = {
          open: fd.get('open') === '1',
          audience: fd.get('audience') === 'all' ? 'all' : 'shortlisted',
          title: String(fd.get('title') || 'Prototype Development Round').trim(),
          startMs: protoStart,
          deadlineMs: protoDl,
          resultRevealMs: protoRev,
          instructions: String(fd.get('instructions') || '').trim(),
          askRepo: !!fd.get('askRepo') || !!fd.get('reqRepo'),
          reqRepo: !!fd.get('reqRepo'),
          askDemo: !!fd.get('askDemo') || !!fd.get('reqDemo'),
          reqDemo: !!fd.get('reqDemo'),
          askVideo: !!fd.get('askVideo') || !!fd.get('reqVideo'),
          reqVideo: !!fd.get('reqVideo'),
          askExtra: !!fd.get('askExtra') || !!fd.get('reqExtra'),
          reqExtra: !!fd.get('reqExtra')
        };
        const ideaDl = +(curSub.ideaDeadlineMs || curSub.deadlineMs || 0);
        const nextDeadlineMs = (protoCfg.open && protoDl > (curSub.deadlineMs || 0)) ? protoDl : (curSub.deadlineMs || 0);
        const nextSub = {
          ...curSub,
          open: true,
          ideaDeadlineMs: ideaDl,
          deadlineMs: nextDeadlineMs,
          prototype: protoCfg
        };
        const btn = $('button[type=submit]', pForm);
        btn.disabled = true; btn.innerHTML = '<span class="hk-spin"></span> Saving…';
        try {
          await FS.updateDoc(FS.doc(C.db, 'hkHackathons', h.id), { submission: nextSub, updatedAtMs: Date.now(), updatedAt: FS.serverTimestamp() });
          h.submission = nextSub;
          toast('Prototype settings saved & synced!');
          paint();
        } catch(err){ toast(err.message, 'error'); btn.disabled = false; btn.innerHTML = '<i data-lucide="save"></i>Save &amp; Push Prototype Settings'; icons(); }
      };
    }

    const lForm = $('#logiForm');
    if(lForm){
      lForm.onsubmit = async ev => {
        ev.preventDefault();
        const fd = new FormData(lForm);
        const curSub = C.normalizeSubmissionConfig(h.submission);
        const logistics = {
          mode: String(fd.get('mode') || 'offline'),
          visibleTo: String(fd.get('visibleTo') || 'selected'),
          reportingTime: C.fromLocalInput(fd.get('reportingTime')),
          venueName: String(fd.get('venueName') || '').trim(),
          address: String(fd.get('address') || '').trim(),
          meetLink: String(fd.get('meetLink') || '').trim(),
          mapUrl: String(fd.get('mapUrl') || '').trim(),
          deskContact: String(fd.get('deskContact') || '').trim(),
          instructions: String(fd.get('instructions') || '').trim()
        };
        const nextSub = { ...curSub, logistics };
        const btn = $('button[type=submit]', lForm);
        btn.disabled = true; btn.innerHTML = '<span class="hk-spin"></span> Saving…';
        try {
          await FS.updateDoc(FS.doc(C.db, 'hkHackathons', h.id), { submission: nextSub, updatedAtMs: Date.now(), updatedAt: FS.serverTimestamp() });
          h.submission = nextSub;
          toast('Offline / hybrid reporting details saved!');
          paint();
        } catch(err){ toast(err.message, 'error'); btn.disabled = false; btn.innerHTML = '<i data-lucide="check"></i>Save Offline / Hybrid Details'; icons(); }
      };
    }

    const rmLogiBtn = $('#removeLogiBtn');
    if(rmLogiBtn){
      rmLogiBtn.onclick = async () => {
        if(!(await C.confirmModal('Remove Reporting Details?', 'Remove all saved offline/hybrid reporting details from participant dashboards?', { confirmText: 'Remove Details', tone: 'danger', icon: 'trash-2' }))) return;
        const curSub = C.normalizeSubmissionConfig(h.submission);
        const nextSub = { ...curSub, logistics: null };
        rmLogiBtn.disabled = true;
        try {
          await FS.updateDoc(FS.doc(C.db, 'hkHackathons', h.id), { submission: nextSub, updatedAtMs: Date.now(), updatedAt: FS.serverTimestamp() });
          h.submission = nextSub;
          toast('Offline reporting details removed.', 'info');
          paint();
        } catch(err){ toast(err.message, 'error'); rmLogiBtn.disabled = false; }
      };
    }

    const wForm = $('#autoWinForm');
    if(wForm){
      wForm.onsubmit = async ev => {
        ev.preventDefault();
        const fd = new FormData(wForm);
        const crit = String(fd.get('criteria') || winCriteria || 'combined');
        const poolMode = String(fd.get('pool') || 'qualified');
        const count = Math.max(1, Math.min(20, +fd.get('topN') || 3));
        const revMs = C.fromLocalInput(fd.get('revealAt'));
        const qualPool = regs.filter(r => ['shortlisted', 'selected'].includes(r.status));
        const basePool = poolMode === 'qualified' && qualPool.length ? qualPool : regs.filter(r => r.status !== 'rejected');
        const candidates = [...basePool].map(r => {
          const em = evalMetrics(r.uid);
          const pts = crit === 'proto' ? (em.protoScore ?? -1) : crit === 'project' ? (em.subScore ?? -1) : crit === 'test' ? (em.testPct ?? -1) : em.combined;
          const hasProto = !!em.proto;
          return { r, em, pts, hasProto };
        }).sort((a, b) => (b.r.status === 'selected' ? 1 : 0) - (a.r.status === 'selected' ? 1 : 0) || (b.hasProto ? 1 : 0) - (a.hasProto ? 1 : 0) || b.pts - a.pts || (b.em.protoScore ?? -1) - (a.em.protoScore ?? -1) || (b.em.subScore ?? -1) - (a.em.subScore ?? -1) || (b.em.testPct ?? -1) - (a.em.testPct ?? -1));

        const chosen = candidates.slice(0, count);
        if(!chosen.length) return toast('No teams available to select.', 'error');
        if(!(await C.confirmModal('Publish Official Winners?', `Publish top ${chosen.length} team(s) as Official Winners and ${revMs && revMs > Date.now() ? 'schedule reveal countdown for ' + C.fmtDT(revMs) : 'reveal immediately'}?`, { confirmText: 'Publish Winners', tone: 'gold', icon: 'trophy' }))) return;

        const btn = $('button[type=submit]', wForm);
        btn.disabled = true; btn.innerHTML = '<span class="hk-spin"></span> Publishing winners…';
        try {
          const winnersList = [];
          for(let idx = 0; idx < chosen.length; idx++){
            const { r, em, pts } = chosen[idx];
            if(r.status !== 'selected') await patchReg(r, { status: 'selected' });
            const place = $(`[data-wplace="${r.uid}"]`, wForm)?.value?.trim() || `${idx + 1} Prize`;
            const prize = $(`[data-wprize="${r.uid}"]`, wForm)?.value?.trim() || '';
            winnersList.push({
              uid: r.uid,
              regId: r.id,
              teamName: r.teamMode === 'solo' ? r.name : (r.teamName || r.name),
              leaderName: r.name || '',
              college: r.college || '',
              projectTitle: em.sub?.title || '',
              place,
              prize,
              scoreLabel: pts >= 0 ? `${pts}%` : ''
            });
          }
          const curSub = C.normalizeSubmissionConfig(h.submission);
          const nextSub = {
            ...curSub,
            winnerReveal: {
              announced: true,
              revealAtMs: revMs || 0,
              announcedAtMs: Date.now(),
              winners: winnersList
            }
          };
          await FS.updateDoc(FS.doc(C.db, 'hkHackathons', h.id), { submission: nextSub, updatedAtMs: Date.now(), updatedAt: FS.serverTimestamp() });
          h.submission = nextSub;
          toast(`🏆 ${winnersList.length} Winner(s) selected & podium published!`);
          paint();
        } catch(err){
          toast(err.message, 'error');
          btn.disabled = false; btn.innerHTML = '<i data-lucide="trophy"></i>Decide Winners &amp; Publish Official Podium'; icons();
        }
      };
    }
  }

  /* ---------- Certificates Tab Form & Action Bindings ---------- */
  function bindCertTabForms(){
    if(tab !== 'certs') return;
    const sigForm = $('#sigSetupForm');
    if(sigForm){
      const nameIn = $('#sigNameIn', sigForm);
      const titleIn = $('#sigTitleIn', sigForm);
      const stampEl = $('#sigLiveStamp', sigForm);
      const updateStamp = () => {
        if(stampEl) stampEl.innerHTML = HC.signatureStampPreviewHtml(nameIn?.value, titleIn?.value);
      };
      nameIn?.addEventListener('input', updateStamp);
      titleIn?.addEventListener('input', updateStamp);

      sigForm.onsubmit = async ev => {
        ev.preventDefault();
        const fd = new FormData(sigForm);
        const sName = String(fd.get('sigName') || '').trim();
        const sTitle = String(fd.get('sigTitle') || '').trim();
        const alsoSync = !!$('#sigSyncExistingCb', sigForm)?.checked;
        if(sName.length < 2) return toast('Enter your full name for the digital signature.', 'error');
        const btn = $('button[type=submit]', sigForm);
        btn.disabled = true; btn.innerHTML = '<span class="hk-spin"></span> Saving signature…';
        try {
          const isStaffUser = C.isStaff(S.site);
          const effectiveSigUid = (hostUid === S.user.uid || isStaffUser) ? hostUid : S.user.uid;
          const saved = await HC.saveHostSignature({
            uid: effectiveSigUid,
            hk: S.hk,
            targetProfile: ownerProfile,
            signatoryName: sName,
            signatoryTitle: sTitle,
            hackathon: h,
            canPatchHackathon: isStaffUser
          });
          if(alsoSync){
            const activeCerts = certs.filter(c => c.status !== 'revoked');
            if(activeCerts.length){
              const stamped = activeCerts.map(c => ({
                ...c,
                signatoryName: saved.name,
                signatoryTitle: saved.title
              }));
              await HC.issueHackathonCerts(stamped);
              certs = await HC.fetchHackathonCerts(id).catch(() => certs);
            }
          }
          editingSig = false;
          toast(alsoSync ? 'Signature saved & re-stamped onto active certificates!' : 'Digital signature saved! All future certificates will use it automatically.');
          redrawRows();
        } catch(err){
          toast(err.message || 'Could not save signature.', 'error');
          btn.disabled = false; btn.innerHTML = '<i data-lucide="badge-check"></i>Save Digital Signature Permanently'; icons();
        }
      };
    }

    const genWinBtn = $('#genWinCertsBtn');
    if(genWinBtn){
      genWinBtn.onclick = async () => {
        const sig = getSavedSignatory();
        if(!sig.name) return toast('Save your Digital Signature first.', 'error');
        const winners = getWinnerCandidates().filter(w => certWinSel.has(w.uid));
        if(!winners.length) return toast('Select at least one winner.', 'error');
        genWinBtn.disabled = true; genWinBtn.innerHTML = `<span class="hk-spin"></span> Generating ${winners.length}…`;
        try {
          const cleanDate = ($('#certDateIn')?.value || certDateLabel || '').trim() || HC.defaultEventDateLabel(h);
          certDateLabel = cleanDate;
          const recs = winners.map(w => {
            const rankTitle = (certRankOverrides.get(w.uid) ?? $(`[data-cwrank="${w.uid}"]`)?.value ?? w.defaultRankTitle).trim() || w.defaultRankTitle;
            return HC.buildCertificateRecord({
              h,
              reg: w.reg,
              recipientUid: w.uid,
              recipientName: w.name,
              recipientEmail: w.email,
              category: 'winner',
              rankTitle,
              prize: w.prize,
              projectTitle: w.projectTitle,
              eventDateLabel: cleanDate,
              signatoryName: sig.name,
              signatoryTitle: sig.title,
              hostUid
            });
          });
          await HC.issueHackathonCerts(recs, S.user.uid);
          certs = await HC.fetchHackathonCerts(id).catch(() => certs);
          toast(`Generated ${recs.length} official Winner Certificate${recs.length === 1 ? '' : 's'}!`);
          paint();
        } catch(err){
          toast(err.message || 'Could not generate certificates.', 'error');
          genWinBtn.disabled = false; genWinBtn.innerHTML = `<i data-lucide="award"></i>Generate Winner Certificates (${winners.length})`; icons();
        }
      };
    }

    const genPartBtn = $('#genPartCertsBtn');
    if(genPartBtn){
      genPartBtn.onclick = async () => {
        const sig = getSavedSignatory();
        if(!sig.name) return toast('Save your Digital Signature first.', 'error');
        const partMembers = getParticipantOnlyMembers();
        const targets = certPartScope === 'all' ? partMembers : partMembers.filter(m => certPartSel.has(m.uid));
        if(!targets.length) return toast('Select at least one non-winner participant.', 'error');
        if(certPartScope === 'all' && targets.length > 25 && !(await C.confirmModal('Generate Participation Certificates?', `Generate Participation Certificates for all ${targets.length} non-winner members?`, { confirmText: 'Generate All', tone: 'primary', icon: 'award' }))) return;
        genPartBtn.disabled = true; genPartBtn.innerHTML = `<span class="hk-spin"></span> Generating ${targets.length}…`;
        try {
          const cleanDate = ($('#certDateIn')?.value || certDateLabel || '').trim() || HC.defaultEventDateLabel(h);
          certDateLabel = cleanDate;
          const recs = targets.map(m => HC.buildCertificateRecord({
            h,
            reg: m.reg,
            recipientUid: m.uid,
            recipientName: m.name,
            recipientEmail: m.email,
            category: 'participant',
            rankTitle: 'Participant',
            eventDateLabel: cleanDate,
            signatoryName: sig.name,
            signatoryTitle: sig.title,
            hostUid
          }));
          await HC.issueHackathonCerts(recs, S.user.uid);
          certs = await HC.fetchHackathonCerts(id).catch(() => certs);
          toast(`Generated ${recs.length} Participation Certificate${recs.length === 1 ? '' : 's'}!`);
          paint();
        } catch(err){
          toast(err.message || 'Could not generate certificates.', 'error');
          genPartBtn.disabled = false; genPartBtn.innerHTML = `<i data-lucide="award"></i>Generate Participation Certificates (${targets.length})`; icons();
        }
      };
    }
  }

  /* ---------- status / round changes ---------- */
  async function patchReg(r, patch){
    await C.updateRegistration(r.id, patch); Object.assign(r, patch);
    const label = patch.status ? `Registration ${patch.status}` : 'Moved to next round';
    C.notify({ toUid: r.uid, fromUid: S.user.uid, hackathonId: h.id, type: 'status', title: label, body: patch.status ? `Your status for ${h.title} is now ${patch.status}.` : `Your team is now in ${roundName(patch.stage)}.` }).catch(() => {});
  }

  async function applyBulkRegUpdate(list, patch, actionLabel){
    if(!list.length) return toast('No matching registrations found.', 'info');
    if(!(await C.confirmModal('Confirm Bulk Update', `${actionLabel} for ${list.length} team${list.length === 1 ? '' : 's'}?${h.autoEmail === false ? '' : ' Teams will be emailed automatically.'}`, { confirmText: 'Confirm', tone: 'primary', icon: 'users' }))) return false;
    try {
      for(const r of list) await patchReg(r, typeof patch === 'function' ? patch(r) : patch);
      toast(`Updated ${list.length} team${list.length === 1 ? '' : 's'}`);
      return true;
    } catch(err){
      toast(err.message, 'error');
      return false;
    }
  }

  paint();
  view.oninput = e => {
    const t = e.target;
    if(t.id === 'rq'){ q = t.value.trim().toLowerCase(); redrawRows(); }
    if(t.id === 'sq'){ subQ = t.value; redrawRows(); }
    if(t.id === 'tq'){ testQ = t.value; redrawRows(); }
    if(t.id === 'shortSearch'){ shortQ = t.value; redrawRows(); }
    if(t.id === 'shortTopNIn'){ shortTopN = Math.max(1, +t.value || 1); redrawRows(); }
    if(t.id === 'protoSearch'){ protoQ = t.value; redrawRows(); }
    if(t.id === 'mtRound'){ mailer.roundName = t.value; updateMailerPreviewDom(); }
    if(t.id === 'mtSched'){ mailer.scheduleText = t.value; updateMailerPreviewDom(); }
    if(t.id === 'mtMeet'){ mailer.meetLink = t.value; updateMailerPreviewDom(); }
    if(t.id === 'mtSubj'){ mailer.customSubject = t.value; updateMailerPreviewDom(); }
    if(t.id === 'mtNote'){ mailer.note = t.value; updateMailerPreviewDom(); }
    if(t.id === 'mqSearch'){ mailer.quickQ = t.value.trim().toLowerCase(); redrawRows(); }
    if(t.id === 'recSearch'){ mailer.recSearch = t.value.trim(); redrawRows(); }
    if(t.id === 'certDateIn'){ certDateLabel = t.value; }
    if(t.id === 'certSearchIn'){ certSearch = t.value; redrawRows(); }
    if(t.id === 'cpSearch'){ certPartQ = t.value; redrawRows(); }
    if(t.dataset.cwrank){ certRankOverrides.set(t.dataset.cwrank, t.value); }
    if(t.id === 'addJudgeName'){ judgeNameDraft = t.value; }
    if(t.id === 'addJudgeEmail'){ judgeEmailDraft = t.value; }
    if(t.id === 'addVolName'){ volNameDraft = t.value; }
    if(t.id === 'addVolEmail'){ volEmailDraft = t.value; }
    if(t.id === 'volSearchIn'){ volSearch = t.value; redrawRows(); }
    if(t.dataset.rcfield){
      const rowEl = t.closest('[data-rcidx]');
      const idx = rowEl ? +rowEl.dataset.rcidx : -1;
      if(idx >= 0 && rubricDraft[idx]){
        const f = t.dataset.rcfield;
        rubricDraft[idx][f] = f === 'label' ? t.value : (Number(t.value) || 0);
      }
    }
  };
  view.onsubmit = async e => {
    if(e.target.id === 'addJudgeForm'){
      e.preventDefault();
      const name = ($('#addJudgeName', view)?.value || '').trim();
      const email = ($('#addJudgeEmail', view)?.value || '').trim().toLowerCase();
      if(name.length < 2) return toast('Enter judge full name.', 'error');
      if(!/^\S+@\S+\.\S+$/.test(email)) return toast('Enter a valid Judge Gmail / email.', 'error');
      const curList = C.activeJudgesList(h);
      if(curList.some(j => j.email === email)) return toast('This judge is already added.', 'info');
      const btn = $('#addJudgeBtn', view);
      if(btn) btn.disabled = true;
      try {
        const nextJudges = [...curList, { name, email, uid: '', addedAtMs: Date.now() }];
        const tok = h.judgeToken || C.randomInviteToken('jg');
        const patch = await C.updateHackJudges(h.id, { judges: nextJudges, judgeToken: tok });
        Object.assign(h, patch);
        judgeNameDraft = '';
        judgeEmailDraft = '';
        toast(`Added judge ${name}`);
        paint();
      } catch(err){ toast(err?.message || 'Could not add judge.', 'error'); if(btn) btn.disabled = false; }
      return;
    }
    if(e.target.id === 'addVolForm'){
      e.preventDefault();
      const name = ($('#addVolName', view)?.value || '').trim();
      const email = ($('#addVolEmail', view)?.value || '').trim().toLowerCase();
      if(name.length < 2) return toast('Enter volunteer full name.', 'error');
      if(!/^\S+@\S+\.\S+$/.test(email)) return toast('Enter a valid Volunteer Gmail / email.', 'error');
      const curList = C.activeVolunteersList(h);
      if(curList.some(v => v.email === email)) return toast('This volunteer is already added.', 'info');
      const btn = $('#addVolBtn', view);
      if(btn) btn.disabled = true;
      try {
        const nextVols = [...curList, { name, email, uid: '', addedAtMs: Date.now() }];
        const tok = h.volunteerToken || C.randomInviteToken('vl');
        const patch = await C.updateHackVolunteers(h.id, { volunteers: nextVols, volunteerToken: tok });
        Object.assign(h, patch);
        volNameDraft = '';
        volEmailDraft = '';
        toast(`Added volunteer ${name}`);
        paint();
      } catch(err){ toast(err?.message || 'Could not add volunteer.', 'error'); if(btn) btn.disabled = false; }
    }
  };
  view.onchange = async e => {
    const t = e.target;
    if(t.id === 'certWinAll'){
      getWinnerCandidates().forEach(w => t.checked ? certWinSel.add(w.uid) : certWinSel.delete(w.uid));
      return redrawRows();
    }
    if(t.dataset.cwsel){
      t.checked ? certWinSel.add(t.dataset.cwsel) : certWinSel.delete(t.dataset.cwsel);
      return redrawRows();
    }
    if(t.id === 'cpSelAll'){
      const pq = certPartQ.trim().toLowerCase();
      getParticipantOnlyMembers().filter(m => !pq || [m.name, m.teamName, m.email, m.college].join(' ').toLowerCase().includes(pq))
        .forEach(m => t.checked ? certPartSel.add(m.uid) : certPartSel.delete(m.uid));
      return redrawRows();
    }
    if(t.dataset.cpsel){
      t.checked ? certPartSel.add(t.dataset.cpsel) : certPartSel.delete(t.dataset.cpsel);
      return redrawRows();
    }
    if(t.id === 'fs'){ fs = t.value; return redrawRows(); }
    if(t.id === 'fr'){ fr = t.value; return redrawRows(); }
    if(t.id === 'fa'){ fa = t.value; return redrawRows(); }
    if(t.id === 'rs'){ regSort = t.value; return redrawRows(); }
    if(t.id === 'subRankBy'){ subRankBy = t.value; return redrawRows(); }
    if(t.id === 'subWeight'){ subWeight = t.value; return redrawRows(); }
    if(t.id === 'shortFilt'){ shortFilter = t.value; return redrawRows(); }
    if(t.id === 'shortCritSel'){ shortCrit = t.value; return redrawRows(); }
    if(t.id === 'tf'){ testFilter = t.value; return redrawRows(); }
    if(t.id === 'ts'){ testSort = t.value; return redrawRows(); }
    if(t.id === 'protoFilter'){ protoFilt = t.value; return redrawRows(); }
    if(t.id === 'winPoolSel'){ winPool = t.value; return redrawRows(); }
    if(t.id === 'winCritSel'){ winCriteria = t.value; return redrawRows(); }
    if(t.id === 'winTopNIn'){ winTopN = Math.max(1, +t.value || 1); return redrawRows(); }
    if(t.id === 'recKind'){ mailer.recKind = t.value; return redrawRows(); }
    if(t.id === 'recChan'){ mailer.recChannel = t.value; return redrawRows(); }
    if(t.id === 'mtRound'){ mailer.roundName = t.value; return updateMailerPreviewDom(); }
    if(t.dataset.qch){
      const it = mailer.queue.find(x => x.qid === t.dataset.qch);
      if(it){ it.channel = t.value; redrawRows(); }
      return;
    }
    if(t.id === 'mqCsv' && t.files?.length){
      try {
        const txt = await t.files[0].text();
        const parsed = M.parseRecipientText(txt, regs);
        const n = queueAddRegs(parsed);
        toast(n ? `Added ${n} recipient${n === 1 ? '' : 's'} from file` : 'No new recipients found in file', n ? 'success' : 'info');
        t.value = '';
        redrawRows();
      } catch(err){ toast('Could not read file', 'error'); }
      return;
    }
    if(t.id === 'selAll'){ filtered().forEach(r => t.checked ? sel.add(r.id) : sel.delete(r.id)); return redrawRows(); }
    if(t.dataset.sel){ t.checked ? sel.add(t.dataset.sel) : sel.delete(t.dataset.sel); return redrawRows(); }
    if(t.id === 'subSelAll'){ getLeaderboardTeams().forEach(x => t.checked ? subSel.add(x.r.id) : subSel.delete(x.r.id)); return redrawRows(); }
    if(t.dataset.subsel){ t.checked ? subSel.add(t.dataset.subsel) : subSel.delete(t.dataset.subsel); return redrawRows(); }
    if(t.dataset.shortsel){ t.checked ? shortSel.add(t.dataset.shortsel) : shortSel.delete(t.dataset.shortsel); return redrawRows(); }
    if(t.id === 'testSelAll'){
      getFilteredTestRows().forEach(x => { if(x.r) t.checked ? testSel.add(x.r.id) : testSel.delete(x.r.id); });
      return redrawRows();
    }
    if(t.dataset.testsel){ t.checked ? testSel.add(t.dataset.testsel) : testSel.delete(t.dataset.testsel); return redrawRows(); }

    const handleBulkSel = async (setRef, isStatus) => {
      const v = t.value; if(v === '') return;
      const list = regs.filter(r => setRef.has(r.id));
      if(!list.length){ t.value = ''; return; }
      const ok = await applyBulkRegUpdate(list, isStatus ? { status: v } : { stage: +v }, isStatus ? `Set status to "${v}"` : `Move to "${roundName(+v)}"`);
      if(ok) paint(); else t.value = '';
    };
    if(t.id === 'bSt' || t.id === 'bRd') return handleBulkSel(sel, t.id === 'bSt');
    if(t.id === 'bSubSt' || t.id === 'bSubRd') return handleBulkSel(subSel, t.id === 'bSubSt');
    if(t.id === 'bTestSt' || t.id === 'bTestRd') return handleBulkSel(testSel, t.id === 'bTestSt');

    const stS = t.closest('[data-st]'), stG = t.closest('[data-stage]');
    const r = regs.find(x => x.id === (stS?.dataset.st || stG?.dataset.stage)); if(!r) return;
    const prev = stS ? r.status : (r.stage || 0);
    try { await patchReg(r, stS ? { status: t.value } : { stage: +t.value }); toast(h.autoEmail === false ? 'Updated' : 'Updated. Team will be emailed.'); paint(); }
    catch(err){ toast(err.message, 'error'); t.value = prev; }
  };
  view.onclick = async e => {
    try {
      const t = e.target;
      if(!t || typeof t.closest !== 'function') return;
      const pb = t.closest('[data-prof]'); if(pb){ const r = regs.find(x => x.id === pb.dataset.prof); if(r) viewApplicantModal(r); return; }
      const tb = t.closest('[data-tab]'); if(tb) return setTab(tb.dataset.tab);
      const rvBtn = t.closest('[data-regview]'); if(rvBtn){ regView = rvBtn.dataset.regview; return redrawRows(); }
      if(t.closest('#openBulkGenBtn')){
        HC.openBulkGenerateModal({
          h, regs, subs, atts, certs, S, ownerProfile,
          initialFilter: certMode === 'winners' && getWinnerCandidates().length ? 'winners' : (certMode === 'participants' && getParticipantOnlyMembers().length ? 'participants' : 'all'),
          onGenerated: fresh => { certs = fresh; paint(); }
        });
        return;
      }
      if(t.closest('#editSigBtn')){ editingSig = true; return redrawRows(); }
      if(t.closest('#cancelSigBtn')){ editingSig = false; return redrawRows(); }
      if(t.closest('#certResetDateBtn')){ certDateLabel = HC.defaultEventDateLabel(h); return redrawRows(); }
      const cm = t.closest('[data-cmode]'); if(cm){ certMode = cm.dataset.cmode; return redrawRows(); }
      const cps = t.closest('[data-cpscope]'); if(cps){ certPartScope = cps.dataset.cpscope; return redrawRows(); }
      const cf = t.closest('[data-cfilt]'); if(cf){ certFilter = cf.dataset.cfilt; return redrawRows(); }
      const cp = t.closest('[data-certcopy]'); if(cp){
        const u = HC.certVerifyUrl(cp.dataset.certcopy);
        try { await navigator.clipboard.writeText(u); toast('Verification URL copied!'); } catch { toast(u, 'info'); }
        return;
      }
      const cprev = t.closest('[data-certprev]'); if(cprev){
        const cert = certs.find(x => x.id === cprev.dataset.certprev);
        if(cert) HC.openCertViewerModal(cert, { isOwner: false });
        return;
      }
      const crev = t.closest('[data-certrevoke]'); if(crev){
        const cert = certs.find(x => x.id === crev.dataset.certrevoke);
        if(!cert || !(await C.confirmModal('Revoke Certificate?', `Revoke certificate for ${cert.name}? Public QR verification will show it as Revoked.`, { confirmText: 'Revoke', tone: 'danger', icon: 'shield-alert' }))) return;
        try { await HC.setCertStatus(cert.id, 'revoked'); cert.status = 'revoked'; toast('Certificate revoked.', 'info'); paint(); }
        catch(err){ toast(err.message, 'error'); }
        return;
      }
      const crei = t.closest('[data-certreissue]'); if(crei){
        const cert = certs.find(x => x.id === crei.dataset.certreissue);
        if(!cert) return;
        try { await HC.setCertStatus(cert.id, 'issued'); cert.status = 'issued'; toast('Certificate restored to valid!', 'success'); paint(); }
        catch(err){ toast(err.message, 'error'); }
        return;
      }
    const mb = t.closest('[data-mail]'); if(mb){ const r = regs.find(x => x.id === mb.dataset.mail); if(r) compose([r]); return; }
    const sv = t.closest('[data-subview]'); if(sv){ subsView = sv.dataset.subview; return redrawRows(); }
    const sfBtn = t.closest('[data-subf]'); if(sfBtn){ subFilter = sfBtn.dataset.subf; return redrawRows(); }
    const orv = t.closest('[data-openreview]'); if(orv){ const s = subs.find(x => x.id === orv.dataset.openreview); if(s) openReviewModal(s, { isProto: false }); return; }
    const oprv = t.closest('[data-openproto]'); if(oprv){ const s = subs.find(x => x.id === oprv.dataset.openproto); if(s) openReviewModal(s, { isProto: true }); return; }
    if(t.closest('#openTeamScoringLogicBtn')){ openTeamScoringLogicModal(); return; }
    if(t.closest('#saveSubRevealBtn')){
      const btn = t.closest('#saveSubRevealBtn');
      const revMs = C.fromLocalInput($('#subRevAt')?.value || '');
      const revMode = $('#subRevMode')?.value === 'ranks_only' ? 'ranks_only' : 'ranks_and_marks';
      const curSub = C.normalizeSubmissionConfig(h.submission);
      const rankedSubs = [...subs].filter(s => s.score != null).sort((a, b) => Number(b.score) - Number(a.score));
      const reviewRanks = {};
      rankedSubs.forEach((s, idx) => {
        reviewRanks[s.uid] = { rank: idx + 1, totalTeams: rankedSubs.length, score: Number(s.score) };
      });
      const nextSub = { ...curSub, reviewRevealMs: revMs, reviewRevealMode: revMode, reviewRanks };
      btn.disabled = true;
      try {
        await FS.updateDoc(FS.doc(C.db, 'hkHackathons', h.id), { submission: nextSub, updatedAtMs: Date.now(), updatedAt: FS.serverTimestamp() });
        h.submission = nextSub;
        toast(`Saved Project Review settings (${revMode === 'ranks_only' ? 'Ranks Only' : 'Ranks + Marks'})!`);
        paint();
      } catch(err){ toast(err.message, 'error'); btn.disabled = false; }
      return;
    }
    if(t.closest('#saveTestRevealBtn')){
      if(!meta) return;
      const btn = t.closest('#saveTestRevealBtn');
      const revMs = C.fromLocalInput($('#testRevAt')?.value || '');
      const revMode = $('#testRevMode')?.value === 'ranks_only' ? 'ranks_only' : 'ranks_and_marks';
      btn.disabled = true;
      try {
        const res = await C.publishTestSettings(id, meta, regs, atts, { resultRevealMs: revMs, revealMode: revMode });
        if(res) Object.assign(meta, res);
        toast(`Published Test Ranks (${revMode === 'ranks_only' ? 'Ranks Only' : 'Ranks + Equalized Marks'})!`);
        paint();
      } catch(err){ toast(err.message, 'error'); btn.disabled = false; }
      return;
    }
    if(t.closest('#applyShortlistBtn')){
      const eligible = regs.filter(r => r.status !== 'selected').map(r => {
        const em = evalMetrics(r.uid);
        const pts = shortCrit === 'project' ? (em.subScore ?? -1) : shortCrit === 'test' ? (em.testPct ?? -1) : em.combined;
        return { r, em, pts };
      }).sort((a, b) => b.pts - a.pts || (b.em.subScore ?? -1) - (a.em.subScore ?? -1) || (b.em.testPct ?? -1) - (a.em.testPct ?? -1));
      if(!eligible.length) return toast('No eligible teams to shortlist.', 'info');
      const topCount = Math.max(1, Math.min(eligible.length, shortTopN));
      const winnersPool = eligible.slice(0, topCount);
      const restPool = eligible.slice(topCount);
      if(!(await C.confirmModal('Apply Shortlist?', `Shortlist Top ${winnersPool.length} teams (green) and mark remaining ${restPool.length} teams Not Selected (red)?`, { confirmText: 'Apply Shortlist', tone: 'primary', icon: 'sparkles' }))) return;
      const btn = t.closest('#applyShortlistBtn');
      btn.disabled = true;
      try {
        for(const x of winnersPool){
          await patchReg(x.r, { status: 'shortlisted', ...(rounds.length > 1 && (x.r.stage || 0) === 0 ? { stage: 1 } : {}) });
        }
        for(const x of restPool){
          await patchReg(x.r, { status: 'rejected' });
        }
        toast(`Shortlisted Top ${winnersPool.length} teams (${restPool.length} marked Not Selected)!`);
        paint();
      } catch(err){ toast(err.message, 'error'); btn.disabled = false; }
      return;
    }
    if(t.closest('#mailShortlistedBtn')){
      const list = regs.filter(r => ['shortlisted', 'selected'].includes(r.status));
      if(!list.length) return toast('No shortlisted teams yet.', 'info');
      return compose(list, isOfflineHack() ? 'venue_pass' : 'shortlisted');
    }
    const rjBtn = t.closest('[data-rejectteam]');
    if(rjBtn){
      const r = regs.find(x => x.id === rjBtn.dataset.rejectteam); if(!r) return;
      rjBtn.disabled = true;
      try {
        await patchReg(r, { status: 'rejected' });
        toast(`${r.teamName || r.name} marked Not Selected`);
        paint();
      } catch(err){ toast(err.message, 'error'); rjBtn.disabled = false; }
      return;
    }

    if(t.closest('[data-mailwinners]')){
      const winCfg = h.submission?.winnerReveal;
      const winList = winCfg?.announced && Array.isArray(winCfg.winners) ? winCfg.winners : [];
      const w = winList.length
        ? regs.filter(r => winList.some(x => (r.uid && x.uid === r.uid) || x.regId === r.id))
        : regs.filter(r => r.status === 'selected');
      return w.length ? compose(w, 'selected') : toast('Announce official winners or mark Finalists first.', 'info');
    }

    const shBtn = t.closest('[data-shortlist]');
    if(shBtn){
      const r = regs.find(x => x.id === shBtn.dataset.shortlist); if(!r) return;
      shBtn.disabled = true;
      try {
        await patchReg(r, { status: 'shortlisted', ...(rounds.length > 1 && (r.stage || 0) === 0 ? { stage: 1 } : {}) });
        toast(`${r.teamName || r.name} shortlisted for Next Round! ✨${h.autoEmail === false ? '' : ' · Team notified'}`);
        paint();
      } catch(err){ toast(err.message, 'error'); shBtn.disabled = false; }
      return;
    }

    const unshBtn = t.closest('[data-unshortlist]');
    if(unshBtn){
      const r = regs.find(x => x.id === unshBtn.dataset.unshortlist); if(!r) return;
      if(!(await C.confirmModal('Remove from Shortlisted?', `Remove "${r.teamName || r.name}" from Shortlisted?`, { confirmText: 'Remove', tone: 'danger', icon: 'user-minus' }))) return;
      unshBtn.disabled = true;
      try {
        await patchReg(r, { status: 'registered', ...(rounds.length > 1 && (r.stage || 0) === 1 ? { stage: 0 } : {}) });
        toast(`${r.teamName || r.name} moved back to Registered`);
        paint();
      } catch(err){ toast(err.message, 'error'); unshBtn.disabled = false; }
      return;
    }

    const finBtn = t.closest('[data-finalist], [data-winselect]');
    if(finBtn){
      const rid = finBtn.dataset.finalist || finBtn.dataset.winselect;
      const r = regs.find(x => x.id === rid); if(!r) return;
      finBtn.disabled = true;
      try {
        await patchReg(r, { status: 'selected', ...(rounds.length > 1 && (r.stage || 0) === 0 ? { stage: 1 } : {}) });
        toast(`${r.teamName || r.name} marked as Round 2 Finalist!${h.autoEmail === false ? '' : ' · Team notified'}`);
        paint();
      } catch(err){ toast(err.message, 'error'); finBtn.disabled = false; }
      return;
    }

    const unfinBtn = t.closest('[data-unfinalist], [data-winunselect]');
    if(unfinBtn){
      const rid = unfinBtn.dataset.unfinalist || unfinBtn.dataset.winunselect;
      const r = regs.find(x => x.id === rid); if(!r) return;
      if(!(await C.confirmModal('Remove from Finalists?', `Remove "${r.teamName || r.name}" from Round 2 Finalists (moves back to Shortlisted)?`, { confirmText: 'Remove', tone: 'danger', icon: 'user-minus' }))) return;
      unfinBtn.disabled = true;
      try {
        await patchReg(r, { status: 'shortlisted' });
        toast(`${r.teamName || r.name} moved back to Shortlisted`);
        paint();
      } catch(err){ toast(err.message, 'error'); unfinBtn.disabled = false; }
      return;
    }

    const qstBtn = t.closest('[data-quickst]');
    if(qstBtn){
      const [rid, nextSt] = qstBtn.dataset.quickst.split(':');
      const r = regs.find(x => x.id === rid);
      if(!r || r.status === nextSt) return;
      qstBtn.disabled = true;
      try {
        const regPatch = { status: nextSt };
        if(nextSt === 'shortlisted' && rounds.length > 1 && (r.stage || 0) === 0) regPatch.stage = 1;
        await patchReg(r, regPatch);
        const stLbl = nextSt === 'selected' ? 'Finalist' : (nextSt === 'rejected' ? 'not selected' : nextSt);
        toast(`Marked ${r.teamName || r.name} as ${stLbl}${h.autoEmail === false ? '' : ' · Team notified'}`);
        paint();
      } catch(err){ toast(err.message, 'error'); qstBtn.disabled = false; }
      return;
    }

    if(t.closest('[data-qload-pendingtest]')){
      const pend = regs.filter(r => r.status !== 'rejected' && meta && !attOf(r.uid)?.submittedAtMs);
      const added = queueAddRegs(pend);
      mailer.kind = 'test_reminder';
      mailer.scheduleText = defaultScheduleForKind('test_reminder', mailer.roundName);
      toast(`${added} pending-test team${added === 1 ? '' : 's'} loaded into Mailer`);
      return setTab('mail');
    }

    const bm = t.closest('[data-bulkmail]');
    if(bm){
      const src = bm.dataset.bulkmail === 'subs' ? subSel : (bm.dataset.bulkmail === 'test' ? testSel : sel);
      const l = regs.filter(r => src.has(r.id));
      return l.length ? compose(l) : toast('Select teams first.', 'error');
    }
    const bq = t.closest('[data-bulkqueue]');
    if(bq){
      const src = bq.dataset.bulkqueue === 'subs' ? subSel : (bq.dataset.bulkqueue === 'test' ? testSel : sel);
      const l = regs.filter(r => src.has(r.id));
      if(!l.length) return toast('Select teams first.', 'error');
      const added = queueAddRegs(l);
      toast(`${added} team${added === 1 ? '' : 's'} loaded into Mailer queue`);
      return setTab('mail');
    }
    const bc = t.closest('[data-bulkcerts]');
    if(bc){
      const src = bc.dataset.bulkcerts === 'subs' ? subSel : (bc.dataset.bulkcerts === 'test' ? testSel : sel);
      const uids = regs.filter(r => src.has(r.id) && r.status !== 'rejected').map(r => r.uid).filter(Boolean);
      if(!uids.length) return toast('Select at least one eligible participant or winner first.', 'error');
      HC.openBulkGenerateModal({
        h, regs, subs, atts, certs, S, ownerProfile,
        preselectedUids: uids,
        onGenerated: fresh => { certs = fresh; tab = 'certs'; paint(); }
      });
      return;
    }

    // Mailer Tab events
    const mch = t.closest('[data-mch]');
    if(mch){ mailer.channel = mch.dataset.mch; mailer.previewMode = mailer.channel === 'whatsapp' ? 'whatsapp' : 'email'; return paint(); }
    const mtpl = t.closest('[data-mtpl]');
    if(mtpl){
      mailer.kind = mtpl.dataset.mtpl;
      if(!mailer.scheduleText) mailer.scheduleText = defaultScheduleForKind(mailer.kind, mailer.roundName);
      return paint();
    }
    const snip = t.closest('[data-snip]');
    if(snip){
      const s = M.QUICK_NOTE_SNIPPETS[+snip.dataset.snip];
      if(s){ mailer.note = (mailer.note.trim() ? mailer.note.trim() + '\n' : '') + s; return paint(); }
    }
    const ql = t.closest('[data-qload]');
    if(ql){
      const k = ql.dataset.qload;
      const sets = {
        pend_test: regs.filter(r => r.status !== 'rejected' && meta && !attOf(r.uid)?.submittedAtMs),
        pend_sub: regs.filter(r => r.status !== 'rejected' && h.submission?.open !== false && !subOf(r.uid)),
        shortlisted: regs.filter(r => r.status === 'shortlisted'),
        selected: regs.filter(r => r.status === 'selected'),
        unmailed: regs.filter(r => !M.isMailSent(r, null, localMail)),
        all: regs
      };
      const n = queueAddRegs(sets[k] || []);
      toast(n ? `Added ${n} team${n === 1 ? '' : 's'} to queue` : 'All matching teams are already in the queue', n ? 'success' : 'info');
      return paint();
    }
    const qa = t.closest('[data-qadd]');
    if(qa){
      const r = regs.find(x => x.id === qa.dataset.qadd);
      if(r){ const n = queueAddRegs([r]); toast(n ? `Added ${r.name} to queue` : `${r.name} is already in the queue`, n ? 'success' : 'info'); paint(); }
      return;
    }
    if(t.closest('[data-togglepaste]')){ mailer.showPaste = !mailer.showPaste; return paint(); }
    if(t.closest('[data-analyze]')){
      const raw = $('#mqPasteTxt')?.value || '';
      const parsed = M.parseRecipientText(raw, regs);
      if(!parsed.length) return toast('No valid emails or 10-digit phone numbers found.', 'error');
      const n = queueAddRegs(parsed);
      mailer.showPaste = false;
      toast(`Added ${n} recipient${n === 1 ? '' : 's'} to queue`);
      return paint();
    }
    const qac = t.closest('[data-qallch]');
    if(qac){
      const ch = qac.dataset.qallch;
      mailer.queue.forEach(item => { item.channel = (ch === 'platform' && !item.regId) ? (item.email ? 'gmail' : 'whatsapp') : ch; });
      return paint();
    }
    const qrm = t.closest('[data-qrm]');
    if(qrm){ mailer.queue = mailer.queue.filter(x => x.qid !== qrm.dataset.qrm); return paint(); }
    if(t.closest('[data-qclearsent]')){ mailer.queue = mailer.queue.filter(x => !x.sent); return paint(); }
    if(t.closest('[data-qclearall]')){ mailer.queue = []; return paint(); }
    const qsend = t.closest('[data-qsend]');
    if(qsend){
      const item = mailer.queue.find(x => x.qid === qsend.dataset.qsend); if(!item) return;
      if(mailer.kind === 'custom' && mailer.note.trim().length < 3) return toast('Write a custom note (3+ chars) first.', 'error');
      qsend.disabled = true;
      try {
        const res = await sendOne(item, { kind: mailer.kind, note: mailer.note.trim(), roundVal: mailer.roundName, scheduleText: mailer.scheduleText.trim(), meetLink: mailer.meetLink.trim(), customSubject: mailer.customSubject.trim(), channel: item.channel });
        item.sent = true; item.sentCount = (item.sentCount || 0) + 1;
        toast(res?.qrAttached && item.channel !== 'platform'
          ? `Sent to ${item.name} — QR Pass PNG downloaded${res.qrCopied ? ' & copied' : ''} to attach!`
          : `Sent to ${item.name}`);
        paint();
      } catch(err){ toast(err.message, 'error'); qsend.disabled = false; }
      return;
    }
    if(t.closest('[data-qsendnext]')){
      const next = mailer.queue.find(x => !x.sent);
      if(!next) return toast('All queued recipients are already marked sent!', 'info');
      if(mailer.kind === 'custom' && mailer.note.trim().length < 3) return toast('Write a custom note (3+ chars) first.', 'error');
      try {
        const res = await sendOne(next, { kind: mailer.kind, note: mailer.note.trim(), roundVal: mailer.roundName, scheduleText: mailer.scheduleText.trim(), meetLink: mailer.meetLink.trim(), customSubject: mailer.customSubject.trim(), channel: next.channel });
        next.sent = true; next.sentCount = (next.sentCount || 0) + 1;
        toast(res?.qrAttached && next.channel !== 'platform'
          ? `Sent to ${next.name} — QR Pass PNG downloaded${res.qrCopied ? ' & copied' : ''} to attach!`
          : `Sent to ${next.name}`);
        paint();
      } catch(err){ toast(err.message, 'error'); }
      return;
    }
    if(t.closest('[data-qsendall]')){
      const pending = mailer.queue.filter(x => !x.sent);
      if(!pending.length) return toast('Nothing pending in the queue!', 'info');
      if(mailer.kind === 'custom' && mailer.note.trim().length < 3) return toast('Write a custom note (3+ chars) first.', 'error');
      if(!(await C.confirmModal('Send Pending Messages?', `Send ${pending.length} pending message(s) now?`, { confirmText: 'Send All', tone: 'gold', icon: 'send' }))) return;
      let ok = 0, bad = 0, lastErr = '';
      for(const item of pending){
        try {
          await sendOne(item, { kind: mailer.kind, note: mailer.note.trim(), roundVal: mailer.roundName, scheduleText: mailer.scheduleText.trim(), meetLink: mailer.meetLink.trim(), customSubject: mailer.customSubject.trim(), channel: item.channel });
          item.sent = true; ok++;
        } catch(err){ bad++; lastErr = err.message; }
      }
      paint();
      return toast(bad ? `${ok} sent, ${bad} failed (${lastErr})` : `Sent to all ${ok} team(s)`, bad ? 'error' : 'success');
    }
    const mp = t.closest('[data-mprev]');
    if(mp){ mailer.previewMode = mp.dataset.mprev; return paint(); }
    if(t.closest('[data-mcopy]')){
      const pr = getMailerPreviewData();
      try { await navigator.clipboard.writeText(`Subject: ${pr.subject}\n\n${pr.body}`); toast('Copied email preview'); } catch { toast('Copy failed', 'error'); }
      return;
    }
    if(t.closest('[data-mqr-dl]')){
      const { regObj } = getMailerPreviewContext();
      const asset = lastMtQrPass || await buildVenuePassAsset(regObj, { roundVal: mailer.roundName, meetLink: mailer.meetLink });
      if(M.downloadDataUrlPng(asset.cardPng, asset.filename)) toast('Venue QR Pass image downloaded');
      else toast('Could not download QR Pass image', 'error');
      return;
    }
    if(t.closest('[data-mqr-copy]')){
      const { regObj } = getMailerPreviewContext();
      const asset = lastMtQrPass || await buildVenuePassAsset(regObj, { roundVal: mailer.roundName, meetLink: mailer.meetLink });
      const copied = await M.copyPngDataUrlToClipboard(asset.cardPng);
      toast(copied ? 'Venue QR Pass image copied — paste into Gmail or WhatsApp!' : 'Clipboard image copy unsupported here; use Download QR Pass instead.', copied ? 'success' : 'info');
      return;
    }
    const rs = t.closest('[data-resend]');
    if(rs){
      const l = getLogs().find(x => x.id === rs.dataset.resend); if(!l) return;
      const reg = l.registrationId ? regs.find(r => r.id === l.registrationId) : null;
      if(reg) return compose([reg], l.kind);
      const pr = { subject: l.subject || `${h.title} Update`, body: l.body || l.note || '' };
      if(l.channel === 'whatsapp' && l.phone){
        M.openWhatsAppClient(l.phone, `*${pr.subject}*\n\n${pr.body}`);
        M.recordLocalMailSent(h.id, { ...l, id: undefined, createdAtMs: Date.now(), resendCount: (l.resendCount || 1) + 1 });
        localMail = M.loadLocalMailState(h.id);
        toast(`Opened WhatsApp for ${l.phone}`);
        paint();
      } else if(l.to){
        M.openMailClient(l.to, pr.subject, pr.body);
        M.recordLocalMailSent(h.id, { ...l, id: undefined, createdAtMs: Date.now(), resendCount: (l.resendCount || 1) + 1 });
        localMail = M.loadLocalMailState(h.id);
        toast(`Opened mail for ${l.to}`);
        paint();
      }
      return;
    }

    if(t.closest('[data-csv]')) return C.csv(`${slug}-registrations.csv`, [HEAD, ...filtered().map(flat)]);
    if(t.closest('[data-attcsv]')){
      const attHead = ['Leader', 'Email', 'Team', 'Mode', 'College', 'Attendance Status', 'Checked In At', 'Checked In By'];
      const attRows = filtered().map(r => [
        r.name, r.email, r.teamName || 'Solo', r.teamMode || 'solo', r.college || '',
        r.attendanceStatus === 'checked_in' ? 'Checked In' : 'Not Checked In',
        r.checkedInAtMs ? C.fmtDT(r.checkedInAtMs) : '—',
        r.checkedInByName || '—'
      ]);
      return C.csv(`${slug}-attendance.csv`, [attHead, ...attRows]);
    }
    if(t.closest('[data-qrscan]')) return openQrScannerModal();
    const chkBtn = t.closest('[data-checkin]');
    if(chkBtn){
      const r = regs.find(x => x.id === chkBtn.dataset.checkin);
      if(!r) return;
      chkBtn.disabled = true;
      try {
        const nextChecked = r.attendanceStatus !== 'checked_in';
        const patch = await C.toggleCheckIn(r, S.hk || S.user, nextChecked, h);
        Object.assign(r, patch);
        toast(nextChecked ? `Checked in ${r.teamName || r.name}` : `Removed check-in for ${r.teamName || r.name}`, nextChecked ? 'success' : 'info');
        paint();
      } catch(err){ toast(err.message, 'error'); chkBtn.disabled = false; }
      return;
    }
    const hqOpen = t.closest('[data-hqopen]');
    if(hqOpen){ qaReplyOpenId = qaReplyOpenId === hqOpen.dataset.hqopen ? '' : hqOpen.dataset.hqopen; return redrawRows(); }
    if(t.closest('[data-hqcancel]')){ qaReplyOpenId = ''; return redrawRows(); }
    const hqSave = t.closest('[data-hqsave]');
    if(hqSave){
      const qid = hqSave.dataset.hqsave;
      const box = hqSave.closest('[data-hqbox]');
      const ans = ($('[data-hqans]', box)?.value || '').trim();
      const pinned = !!$('[data-hqpin]', box)?.checked;
      if(!ans) return toast('Enter a reply before saving.', 'error');
      hqSave.disabled = true;
      try {
        await C.answerQuestion(qid, S.user, S.hk, ans, pinned);
        questionsList = await C.fetchQuestions(id);
        qaReplyOpenId = '';
        toast('Answer saved to public Q&A!');
        paint();
      } catch(err){ toast(err?.message || 'Could not save answer.', 'error'); hqSave.disabled = false; }
      return;
    }
    const hqDel = t.closest('[data-hqdel]');
    if(hqDel){
      const qid = hqDel.dataset.hqdel;
      if(!(await C.confirmModal('Delete question?', 'Remove this question from the Q&A board?', { confirmText: 'Delete', tone: 'danger', icon: 'trash-2' }))) return;
      try {
        await C.deleteQuestion(qid);
        questionsList = questionsList.filter(x => x.id !== qid);
        toast('Question removed', 'info');
        paint();
      } catch(err){ toast(err?.message || 'Could not delete question.', 'error'); }
      return;
    }

    // Judges Management Actions
    const rmJudge = t.closest('[data-rmjudge]');
    if(rmJudge){
      const em = rmJudge.dataset.rmjudge;
      if(!(await C.confirmModal('Remove Judge?', `Revoke judging access for ${em}? Previously submitted judge scores stay preserved in logs.`, { confirmText: 'Remove Judge', tone: 'danger', icon: 'user-minus' }))) return;
      try {
        const nextJudges = C.activeJudgesList(h).filter(j => j.email !== em);
        const patch = await C.updateHackJudges(h.id, { judges: nextJudges });
        Object.assign(h, patch);
        toast(`Removed judge ${em}`, 'info');
        paint();
      } catch(err){ toast(err?.message || 'Could not remove judge.', 'error'); }
      return;
    }
    if(t.closest('#copyJudgeInviteBtn') || t.closest('#shareJudgeInviteBtn')){
      const isShareBtn = !!t.closest('#shareJudgeInviteBtn');
      try {
        if(!h.judgeToken){
          const patch = await C.updateHackJudges(h.id, { judgeToken: C.randomInviteToken('jg') });
          Object.assign(h, patch);
          redrawRows();
        }
        const url = C.judgeInviteUrl(h.id, h.judgeToken);
        if(isShareBtn && navigator.share){
          try {
            await navigator.share({ title: `${h.title} — Judges Portal`, text: `You're invited as a Judge for ${h.title}. Open your official scoring portal:`, url });
            return;
          } catch {}
        }
        if(isShareBtn){
          const msg = `Judges Portal Invite — ${h.title}\nSign in with your invited Gmail to evaluate submissions:\n${url}`;
          M.openWhatsAppClient('', msg) || (await HC.copyTextSafe(url), toast('Judges Portal link copied for sharing!'));
          return;
        }
        const copied = await HC.copyTextSafe(url);
        toast(copied ? 'Judges Portal invite link copied!' : url, copied ? 'success' : 'info');
      } catch(err){ toast(err?.message || 'Could not generate link.', 'error'); }
      return;
    }
    if(t.closest('#regenJudgeTokBtn')){
      if(!(await C.confirmModal('Regenerate Judge Portal Link?', 'The old Judge Portal link will stop working immediately. Only the new link will grant access.', { confirmText: 'Regenerate', tone: 'danger', icon: 'refresh-cw' }))) return;
      try {
        const patch = await C.updateHackJudges(h.id, { judgeToken: C.randomInviteToken('jg') });
        Object.assign(h, patch);
        toast('New Judges Portal link generated!');
        redrawRows();
      } catch(err){ toast(err?.message || 'Could not regenerate link.', 'error'); }
      return;
    }
    if(t.closest('#toggleJudgesClosedBtn')){
      const nextClosed = !h.judgesPortalClosed;
      if(nextClosed && !(await C.confirmModal('Close Judges Round?', 'Judges will still see their submitted scores read-only, while Submit & Edit Score buttons will be disabled.', { confirmText: 'Close Judges Round', tone: 'danger', icon: 'lock' }))) return;
      try {
        const patch = await C.updateHackJudges(h.id, { judgesPortalClosed: nextClosed });
        Object.assign(h, patch);
        toast(nextClosed ? 'Judges round closed (read-only mode enabled).' : 'Judges round reopened!', nextClosed ? 'info' : 'success');
        paint();
      } catch(err){ toast(err?.message || 'Could not toggle judging status.', 'error'); }
      return;
    }
    if(t.closest('#addCritBtn')){
      if(rubricDraft.length >= 8) return toast('Maximum 8 rubric criteria allowed.', 'error');
      rubricDraft.push({ id: `crit_${Date.now().toString(36)}`, label: '', weight: 20, maxScore: 10 });
      return redrawRows();
    }
    const rmCrit = t.closest('[data-rmcrit]');
    if(rmCrit){
      const idx = +rmCrit.dataset.rmcrit;
      if(rubricDraft.length > 1){ rubricDraft.splice(idx, 1); redrawRows(); }
      return;
    }
    if(t.closest('#saveJudgesBtn')){
      const btn = t.closest('#saveJudgesBtn');
      const cleanedRubric = rubricDraft.map((c, idx) => ({
        id: c.id || `crit_${idx + 1}`,
        label: String(c.label || '').trim(),
        weight: Number(c.weight) || 0,
        maxScore: Number(c.maxScore) || 10
      })).filter(c => c.label);
      if(!cleanedRubric.length) return toast('Keep at least one named rubric criterion.', 'error');
      btn.disabled = true;
      try {
        const patch = await C.updateHackJudges(h.id, { rubric: cleanedRubric });
        h.rubric = patch.rubric;
        rubricDraft = C.normalizeRubric(h.rubric).map(x => ({ ...x }));
        toast('Scoring rubric saved!');
        redrawRows();
      } catch(err){ toast(err?.message || 'Could not save rubric.', 'error'); btn.disabled = false; }
      return;
    }

    // Volunteer Management Actions
    const rmVol = t.closest('[data-rmvol]');
    if(rmVol){
      const em = rmVol.dataset.rmvol;
      if(!(await C.confirmModal('Remove Volunteer?', `Remove portal access for ${em}? Their past QR check-in history remains safely stored and returns if re-added.`, { confirmText: 'Remove Volunteer', tone: 'danger', icon: 'user-minus' }))) return;
      try {
        const nextVols = C.activeVolunteersList(h).filter(v => v.email !== em);
        const patch = await C.updateHackVolunteers(h.id, { volunteers: nextVols });
        Object.assign(h, patch);
        toast(`Removed volunteer ${em}`, 'info');
        paint();
      } catch(err){ toast(err?.message || 'Could not remove volunteer.', 'error'); }
      return;
    }
    const cw = t.closest('[data-checkvolwork]');
    if(cw){
      openVolunteerWorkModal(cw.dataset.checkvolwork);
      return;
    }
    if(t.closest('#copyVolInviteBtn') || t.closest('#shareVolInviteBtn')){
      const isShareBtn = !!t.closest('#shareVolInviteBtn');
      try {
        if(!h.volunteerToken){
          const patch = await C.updateHackVolunteers(h.id, { volunteerToken: C.randomInviteToken('vl') });
          Object.assign(h, patch);
          redrawRows();
        }
        const url = C.volunteerInviteUrl(h.id, h.volunteerToken);
        if(isShareBtn && navigator.share){
          try {
            await navigator.share({ title: `${h.title} — Volunteer Portal`, text: `Volunteer Check-In Desk for ${h.title}. Sign in with your assigned Gmail:`, url });
            return;
          } catch {}
        }
        if(isShareBtn){
          const msg = `Volunteer Attendance Desk — ${h.title}\nSign in with your assigned Gmail to verify participant QR passes:\n${url}`;
          M.openWhatsAppClient('', msg) || (await HC.copyTextSafe(url), toast('Volunteer Portal link copied for sharing!'));
          return;
        }
        const copied = await HC.copyTextSafe(url);
        toast(copied ? 'Volunteer Portal invite link copied!' : url, copied ? 'success' : 'info');
      } catch(err){ toast(err?.message || 'Could not generate link.', 'error'); }
      return;
    }
    if(t.closest('#regenVolTokBtn')){
      if(!(await C.confirmModal('Regenerate Volunteer Portal Link?', 'The previous Volunteer Portal link will expire immediately.', { confirmText: 'Regenerate', tone: 'danger', icon: 'refresh-cw' }))) return;
      try {
        const patch = await C.updateHackVolunteers(h.id, { volunteerToken: C.randomInviteToken('vl') });
        Object.assign(h, patch);
        toast('New Volunteer Portal link generated!');
        redrawRows();
      } catch(err){ toast(err?.message || 'Could not regenerate link.', 'error'); }
      return;
    }
    if(t.closest('#toggleVolsClosedBtn')){
      const nextClosed = !h.volunteersPortalClosed;
      try {
        const patch = await C.updateHackVolunteers(h.id, { volunteersPortalClosed: nextClosed });
        Object.assign(h, patch);
        toast(nextClosed ? 'Volunteer portal closed.' : 'Volunteer portal reopened!', nextClosed ? 'info' : 'success');
        paint();
      } catch(err){ toast(err?.message || 'Could not update volunteer portal.', 'error'); }
      return;
    }
    if(t.closest('#applyJudgeAvgBtn, [data-applyjudge]')){
      const bySub = new Map();
      judgeScores.forEach(js => {
        if(!bySub.has(js.subId)) bySub.set(js.subId, []);
        bySub.get(js.subId).push(js);
      });
      const updates = subs.filter(s => (bySub.get(s.id) || []).length > 0);
      if(!updates.length) return toast('No judge reviews available to apply.', 'info');
      const btn = t.closest('#applyJudgeAvgBtn, [data-applyjudge]');
      btn.disabled = true;
      const isProtoContext = tab === 'proto' || stagePlanInit.hasProto;
      try {
        let count = 0;
        for(const s of updates){
          const arr = bySub.get(s.id);
          const avg = Math.round(arr.reduce((sum, x) => sum + Number(x.weightedScore || 0), 0) / arr.length);
          const writeToProto = isProtoContext || !!extractProto(s);
          const patch = writeToProto ? { protoScore: avg } : { score: avg };
          await C.reviewSubmission(s.id, patch);
          Object.assign(s, patch);
          count++;
        }
        toast(`Applied judge averages to ${count} ${isProtoContext ? 'prototype' : 'project'}${count === 1 ? '' : 's'}!`);
        paint();
      } catch(err){ toast(err?.message || 'Could not apply scores.', 'error'); btn.disabled = false; }
      return;
    }
    if(t.closest('[data-pdf]')) return pdf();
    if(t.closest('[data-share]')){ try { await navigator.clipboard.writeText(C.publicShareUrl(h.id)); toast('Public link copied'); } catch { toast('Copy failed', 'error'); } return; }
    if(t.closest('[data-test]')) return testBuilder();
    if(t.closest('[data-rmtest]')){ if(await C.confirmModal('Remove Screening Test?', 'Remove the test and all questions? This cannot be undone.', { confirmText: 'Remove Test', tone: 'danger', icon: 'trash-2' })){ try { await C.removeTest(id); meta = null; keys = null; paint(); toast('Test removed', 'info'); } catch(err){ toast(err.message, 'error'); } } return; }
    if(t.closest('[data-revealtest]')){
      try {
        const res = await C.publishTestSettings(id, meta, regs, atts, { resultRevealMs: Date.now(), revealMode: meta?.revealMode || 'ranks_and_marks' });
        if(meta && res) Object.assign(meta, res);
        toast('Test results revealed to all participants!');
        paint();
      } catch(err){ toast(err.message, 'error'); }
      return;
    }
    const va = t.closest('[data-viewatt]');
    if(va){
      const a = atts.find(x => x.uid === va.dataset.viewatt);
      if(a) viewAttemptModal(a, regOf(a.uid));
      return;
    }
    const wch = t.closest('[data-winchan]');
    if(wch){
      const [rid, ch] = wch.dataset.winchan.split(':');
      const r = regs.find(x => x.id === rid);
      if(!r) return;
      wch.disabled = true;
      try {
        await sendOne(r, { kind: 'selected', note: '', roundVal: rounds[rounds.length - 1]?.name || 'Grand Finale', scheduleText: h.submission?.logistics?.reportingTime ? C.fmtDT(h.submission.logistics.reportingTime) : '', meetLink: h.submission?.logistics?.meetLink || M.hackathonVenueText(h), customSubject: '', channel: ch });
        toast(`Winner update sent via ${ch} to ${r.name}!`);
        paint();
      } catch(err){ toast(err.message, 'error'); wch.disabled = false; }
      return;
    }
    if(t.closest('[data-wprevtoggle]')){ winMailMode = winMailMode === 'whatsapp' ? 'email' : 'whatsapp'; return redrawRows(); }
    if(t.closest('[data-revealwinnow]')){
      try {
        const curSub = C.normalizeSubmissionConfig(h.submission);
        const nextSub = { ...curSub, winnerReveal: { ...(curSub.winnerReveal || {}), announced: true, revealAtMs: 0 } };
        await FS.updateDoc(FS.doc(C.db, 'hkHackathons', h.id), { submission: nextSub, updatedAtMs: Date.now(), updatedAt: FS.serverTimestamp() });
        h.submission = nextSub;
        toast('Winners podium revealed publicly now!');
        paint();
      } catch(err){ toast(err.message, 'error'); }
      return;
    }
    if(t.closest('[data-unannouncewin]')){
      if(!(await C.confirmModal('Hide Winner Podium?', 'Hide the public Winner Podium? Team statuses remain untouched.', { confirmText: 'Hide Podium', tone: 'danger', icon: 'eye-off' }))) return;
      try {
        const curSub = C.normalizeSubmissionConfig(h.submission);
        const nextSub = { ...curSub, winnerReveal: { ...(curSub.winnerReveal || {}), announced: false } };
        await FS.updateDoc(FS.doc(C.db, 'hkHackathons', h.id), { submission: nextSub, updatedAtMs: Date.now(), updatedAt: FS.serverTimestamp() });
        h.submission = nextSub;
        toast('Winner podium hidden.', 'info');
        paint();
      } catch(err){ toast(err.message, 'error'); }
      return;
    }
    const rvs = t.closest('[data-revstate]');
    if(rvs){
      const [sid, nextState] = rvs.dataset.revstate.split(':');
      const s = subs.find(x => x.id === sid);
      if(!s || (s.reviewStatus === nextState)) return;
      const card = rvs.closest('[data-sub]');
      const patch = { reviewStatus: nextState };
      if(card){
        const scIn = $('[data-score]', card), fbIn = $('[data-fb]', card);
        if(scIn && scIn.value !== '') patch.score = Math.max(0, Math.min(100, +scIn.value));
        if(fbIn) patch.feedback = fbIn.value.trim();
      }
      rvs.disabled = true;
      try {
        await C.reviewSubmission(s.id, patch);
        Object.assign(s, patch);
        if(nextState === 'reviewed'){
          C.notify({ toUid: s.uid, fromUid: S.user.uid, hackathonId: h.id, type: 'submission_review', title: `Marked as Reviewed · ${h.title}`, body: `Your project "${s.title}" was finalized and marked as reviewed${patch.score != null ? ` (Score: ${patch.score}/100)` : ''}. Editing is now locked.` }).catch(() => {});
          toast(`"${s.title}" marked as Finalized (Reviewed) — student editing disabled`, 'success');
        } else {
          toast(`"${s.title}" set to Reviewing — student can edit`, 'info');
        }
        paint();
      } catch(err){ toast(err.message, 'error'); rvs.disabled = false; }
      return;
    }
    const rv = t.closest('[data-review]');
    if(rv){
      const card = rv.closest('[data-sub]'), s = subs.find(x => x.id === rv.dataset.review), sc = $('[data-score]', card).value, fb = $('[data-fb]', card).value.trim();
      try {
        const patch = { score: sc === '' ? null : Math.max(0, Math.min(100, +sc)), feedback: fb, reviewStatus: 'reviewed' };
        await C.reviewSubmission(s.id, patch); Object.assign(s, patch);
        C.notify({ toUid: s.uid, fromUid: S.user.uid, hackathonId: h.id, type: 'submission_review', title: `Marked as Reviewed · ${h.title}`, body: `Your submission "${s.title}" was finalized & marked as reviewed${patch.score != null ? ` (Score: ${patch.score}/100)` : ''}${fb ? ': ' + fb : '.'}` }).catch(() => {});
        toast('Marked as Finalized (Reviewed) — student editing locked'); paint();
      } catch(err){ toast(err.message, 'error'); }
      return;
    }
    if(t.closest('[data-toggle]')){
      try { await FS.updateDoc(FS.doc(C.db, 'hkHackathons', h.id), { registrationClosed: !h.registrationClosed, updatedAtMs: Date.now(), updatedAt: FS.serverTimestamp() }); h.registrationClosed = !h.registrationClosed; cx.S.all = null; toast(h.registrationClosed ? 'Registration ended' : 'Registration reopened', 'info'); paint(); }
      catch(err){ toast(err.message, 'error'); }
      return;
    }
    if(t.closest('[data-announce]')){
      modal('Send an update', `<form class="hk-form" id="an"><p class="hk-sm hk-muted">Shown on the hackathon page and sent as an in-app notification to all ${regs.length} registrant${regs.length === 1 ? '' : 's'}. For email, use the Mailer tab or mail button on each row.</p><div class="hk-field"><textarea class="hk-textarea" name="msg" maxlength="500" required style="min-height:110px" placeholder="e.g. Round 1 results are out."></textarea></div><button class="hk-btn gold block" type="submit">Send update</button></form>`, { onMount(b, close){
        $('#an', b).onsubmit = async ev => {
          ev.preventDefault(); const msg = new FormData(ev.target).get('msg').trim(); if(!msg) return;
          const bt = $('button', b); bt.disabled = true; bt.innerHTML = '<span class="hk-spin"></span> Sending…';
          try {
            await FS.updateDoc(FS.doc(C.db, 'hkHackathons', h.id), { announcement: msg, announcementAtMs: Date.now(), updatedAtMs: Date.now(), updatedAt: FS.serverTimestamp() });
            h.announcement = msg;
            for(let i = 0; i < regs.length; i += 400){
              const wb = FS.writeBatch(C.db);
              regs.slice(i, i + 400).forEach(r => wb.set(FS.doc(FS.collection(C.db, 'hkNotifications')), { toUid: r.uid, fromUid: S.user.uid, hackathonId: h.id, type: 'announcement', title: `Update: ${h.title}`, body: msg, read: false, createdAtMs: Date.now(), createdAt: FS.serverTimestamp() }));
              await wb.commit();
            }
            cx.S.all = null; close(); toast(`Update sent to ${regs.length} registrant${regs.length === 1 ? '' : 's'}`);
          } catch(err){ toast(err.message, 'error'); bt.disabled = false; bt.innerHTML = 'Send update'; }
        };
      } });
      }
    } catch(err){
      console.error('[HK Manage] Click error:', err);
      toast(err?.message || 'Could not complete action', 'error');
    }
  };
  const certTrackKey = list => JSON.stringify((list || []).map(c => [c.id, c.status, c.updatedAtMs, c.certDownloadAtMs, c.certShareAtMs, c.certLinkedInAtMs]));
  const unsubRegs = C.watchHackathonRegistrations(id, hostUid, list => {
    if(cx.stale()) return;
    regs = list;
    if(!['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) && ['overview', 'regs', 'shortlist', 'volunteers', 'proto'].includes(tab)){
      redrawRows();
    }
  });
  const unsubLogs = C.watchAttendanceLogs(id, logs => {
    if(cx.stale()) return;
    attendanceLogs = logs;
    if(!['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName) && tab === 'volunteers'){
      redrawRows();
    }
  });
  const unsubScores = C.watchHackathonJudgeScores(id, scores => {
    if(cx.stale()) return;
    judgeScores = scores;
    if(!['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName) && ['judges', 'shortlist', 'proto', 'winners'].includes(tab)){
      redrawRows();
    }
  });
  const unsubCerts = FS.onSnapshot(FS.query(FS.collection(C.db, 'hkCertificates'), FS.where('hackathonId', '==', id)), snap => {
    if(cx.stale()) return;
    const nextCerts = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.category === 'winner' ? -1 : 1) - (b.category === 'winner' ? -1 : 1) || (b.issuedAtMs || 0) - (a.issuedAtMs || 0));
    if(certTrackKey(nextCerts) !== certTrackKey(certs)){
      certs = nextCerts;
      const activeTag = document.activeElement?.tagName;
      if(!['INPUT', 'TEXTAREA'].includes(activeTag)){
        if(tab === 'certs') redrawRows();
        else paintManageSidebar();
      }
    }
  }, () => {});
  cx.S.cleanup = () => {
    clearInterval(winCountdownTimer);
    winCountdownTimer = null;
    unsubCerts?.();
    unsubRegs?.();
    unsubLogs?.();
    unsubScores?.();
    view.oninput = view.onchange = view.onsubmit = view.onclick = null;
  };
}
