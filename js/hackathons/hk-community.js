// Community & Evaluation Panels: Q&A, Public Project Gallery, Find Teammates Board, and Judge Rubric Workspace.
import * as C from './hk-core.js';
import { empty, isWinnerRevealOpen } from './hk-ui.js';

const { $, $$, esc, icons, toast, modal } = C;

/* ---------------- Feature 5: Questions & Answers Panel ---------------- */
export async function mountQaPanel(panelEl, { h, user = null, hk = null, isHost = false } = {}){
  if(!panelEl || !h?.id) return;
  panelEl.innerHTML = `<div class="hk-card-s"><div class="hk-sm hk-muted"><span class="hk-spin"></span> Loading Q&amp;A…</div></div>`;
  let list = await C.fetchQuestions(h.id);
  let replyOpenId = '';

  const paint = () => {
    const askBox = user
      ? `<form class="hk-card-s hk-form" id="qaAskForm">
          <div class="hk-field" style="margin:0">
            <label for="qaInput">Ask the organiser a question</label>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <input class="hk-input" id="qaInput" name="question" minlength="5" maxlength="600" required placeholder="e.g. Are pre-trained open-source models allowed for Round 1?" style="flex:1;min-width:220px">
              <button class="hk-btn primary" type="submit"><i data-lucide="send"></i>Post Question</button>
            </div>
          </div>
        </form>`
      : `<div class="hk-banner"><i data-lucide="help-circle" style="color:var(--hk-p)"></i><div class="grow"><b>Have a question about rules, tracks, or submissions?</b><div class="hk-sm hk-muted">Sign in to ask the organiser directly here.</div></div><a class="hk-btn primary sm" href="login-hackthons.html?role=participant&next=${encodeURIComponent('#/h/' + h.id)}">Log in to ask</a></div>`;

    const cardsHtml = list.length
      ? `<div class="hk-qa-list">${list.map(q => {
          const canDel = (isHost || (user?.uid && q.authorUid === user.uid && !q.answer));
          const replying = isHost && replyOpenId === q.id;
          return `<article class="hk-qa-card" data-qid="${esc(q.id)}">
            <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;flex-wrap:wrap">
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                ${q.pinned ? '<span class="hk-chip gold"><i data-lucide="pin"></i>Pinned</span>' : ''}
                ${q.answer ? '<span class="hk-chip"><i data-lucide="check"></i>Answered</span>' : '<span class="hk-chip neutral">Awaiting reply</span>'}
                <b class="hk-sm">${esc(q.authorName || 'Participant')}</b>
                ${q.authorCollege ? `<span class="hk-xs hk-muted">· ${esc(q.authorCollege)}</span>` : ''}
                <span class="hk-xs hk-muted">· ${C.ago(q.createdAtMs)}</span>
              </div>
              <div style="display:flex;gap:6px;align-items:center">
                ${isHost ? `<button type="button" class="hk-btn sm" data-qa-reply="${esc(q.id)}"><i data-lucide="message-square"></i>${q.answer ? 'Edit Reply' : 'Answer'}</button>` : ''}
                ${canDel ? `<button type="button" class="hk-btn icon sm ghost" data-qa-del="${esc(q.id)}" aria-label="Delete question"><i data-lucide="trash-2"></i></button>` : ''}
              </div>
            </div>
            <p class="hk-sm" style="margin:8px 0 0;font-weight:600;line-height:1.5">${esc(q.question)}</p>
            ${q.answer ? `<div class="hk-qa-ans">
              <div class="hk-xs" style="color:var(--hk-p);font-weight:700;margin-bottom:4px"><i data-lucide="badge-check" style="width:13px;height:13px;vertical-align:-2px"></i> ${esc(q.answeredBy || 'Organiser')}${q.answeredAtMs ? ` · ${C.ago(q.answeredAtMs)}` : ''}</div>
              <p class="hk-sm" style="margin:0;white-space:pre-wrap;line-height:1.5">${esc(q.answer)}</p>
            </div>` : ''}
            ${replying ? `<form class="hk-form" data-qa-rform="${esc(q.id)}" style="margin-top:10px">
              <textarea class="hk-textarea" name="answer" maxlength="1200" required style="min-height:78px" placeholder="Write the official organiser reply…">${esc(q.answer || '')}</textarea>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                <label class="hk-check"><input type="checkbox" name="pinned" ${q.pinned ? 'checked' : ''}><span>Pin answer to top</span></label>
                <div style="display:flex;gap:6px">
                  <button type="button" class="hk-btn sm ghost" data-qa-rcancel>Cancel</button>
                  <button type="submit" class="hk-btn sm primary"><i data-lucide="check"></i>Save Answer</button>
                </div>
              </div>
            </form>` : ''}
          </article>`;
        }).join('')}</div>`
      : empty('help-circle', 'No questions yet', 'Ask the first question about tracks, eligibility, or schedule.');

    panelEl.innerHTML = `<div class="hk-stack">${askBox}${cardsHtml}</div>`;
    icons(panelEl);

    const askForm = $('#qaAskForm', panelEl);
    if(askForm){
      askForm.onsubmit = async ev => {
        ev.preventDefault();
        const input = $('#qaInput', askForm);
        const btn = $('button[type=submit]', askForm);
        const txt = (input?.value || '').trim();
        if(txt.length < 5) return toast('Write at least 5 characters.', 'error');
        btn.disabled = true; btn.innerHTML = '<span class="hk-spin"></span> Posting…';
        try {
          await C.askQuestion(h, user, hk, txt);
          toast('Question posted!');
          list = await C.fetchQuestions(h.id);
          paint();
        } catch(err){
          toast(err?.message || 'Could not post question.', 'error');
          btn.disabled = false; btn.innerHTML = '<i data-lucide="send"></i>Post Question'; icons(btn);
        }
      };
    }

    $$('[data-qa-rform]', panelEl).forEach(rf => {
      rf.onsubmit = async ev => {
        ev.preventDefault();
        const qid = rf.dataset.qaRform;
        const fd = new FormData(rf);
        const ans = String(fd.get('answer') || '').trim();
        const pinned = !!fd.get('pinned');
        if(!ans) return toast('Enter a reply before saving.', 'error');
        const btn = $('button[type=submit]', rf);
        btn.disabled = true; btn.innerHTML = '<span class="hk-spin"></span> Saving…';
        try {
          await C.answerQuestion(qid, user, hk, ans, pinned);
          replyOpenId = '';
          toast('Answer published!');
          list = await C.fetchQuestions(h.id);
          paint();
        } catch(err){
          toast(err?.message || 'Could not save reply.', 'error');
          btn.disabled = false; btn.innerHTML = '<i data-lucide="check"></i>Save Answer'; icons(btn);
        }
      };
    });
  };

  panelEl.onclick = async e => {
    const rb = e.target.closest('[data-qa-reply]');
    if(rb){ replyOpenId = replyOpenId === rb.dataset.qaReply ? '' : rb.dataset.qaReply; paint(); return; }
    if(e.target.closest('[data-qa-rcancel]')){ replyOpenId = ''; paint(); return; }
    const dbBtn = e.target.closest('[data-qa-del]');
    if(dbBtn){
      const qid = dbBtn.dataset.qaDel;
      if(!(await C.confirmModal('Delete question?', 'Remove this question from the Q&A board?', { confirmText: 'Delete', tone: 'danger', icon: 'trash-2' }))) return;
      try {
        await C.deleteQuestion(qid);
        list = list.filter(x => x.id !== qid);
        toast('Question removed', 'info');
        paint();
      } catch(err){ toast(err?.message || 'Could not delete question.', 'error'); }
    }
  };

  paint();
}

/* ---------------- Feature 8: Public Project Gallery Panel ---------------- */
export async function mountGalleryPanel(panelEl, { h } = {}){
  if(!panelEl || !h?.id) return;
  if(!isWinnerRevealOpen(h)){
    panelEl.innerHTML = empty('images', 'Project Gallery opens after results', 'Teams that opt in will be showcased here once the organiser publishes final results.');
    icons(panelEl);
    return;
  }
  panelEl.innerHTML = `<div class="hk-card-s"><div class="hk-sm hk-muted"><span class="hk-spin"></span> Loading project gallery…</div></div>`;
  const projects = await C.fetchPublicGallery(h.id);
  if(!projects.length){
    panelEl.innerHTML = empty('images', 'No public projects shared yet', 'Teams can opt in from their dashboard to showcase their submitted project here.');
    icons(panelEl);
    return;
  }

  const winArr = Array.isArray(h.submission?.winnerReveal?.winners) ? h.submission.winnerReveal.winners : [];
  const winByUid = new Map(winArr.map(w => [w.uid, w]));

  panelEl.innerHTML = `<div class="hk-stack">
    <div class="hk-banner"><i data-lucide="images" style="color:var(--hk-p)"></i><div class="grow"><b>Public Project Showcase (${projects.length})</b><div class="hk-sm hk-muted">Projects shared publicly with team consent after result announcement.</div></div></div>
    <div class="hk-gallery-grid">${projects.map(s => {
      const win = winByUid.get(s.uid);
      const proto = typeof C.getPrototypeSubmission === 'function' ? C.getPrototypeSubmission(s) : null;
      const links = [
        { url: proto?.demoUrl || s.demoUrl, label: 'Live Demo', ic: 'globe' },
        { url: proto?.repoUrl || s.repoUrl, label: 'GitHub', ic: 'git-branch' },
        { url: proto?.videoUrl || s.videoUrl, label: 'Video', ic: 'video' },
        { url: s.pptUrl, label: 'Slides', ic: 'presentation' }
      ].map(x => ({ ...x, href: C.safeUrl(x.url) })).filter(x => x.href);

      return `<article class="hk-card-s hk-gal-card">
        <div class="gc-head">
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
            ${win ? `<span class="hk-chip gold"><i data-lucide="trophy"></i>${esc(win.place || 'Winner')}</span>` : ''}
            ${proto ? '<span class="hk-chip sky">Prototype</span>' : ''}
            ${s.score != null && s.reviewStatus === 'reviewed' ? `<span class="hk-chip">${esc(s.score)}/100</span>` : ''}
          </div>
          <span class="hk-xs hk-muted">${esc(s.teamName || s.leaderName || 'Team')}</span>
        </div>
        <h4>${esc(s.title)}</h4>
        <p class="hk-sm hk-muted hk-clamp2" style="margin:0;line-height:1.5">${esc(proto?.details || s.idea || '')}</p>
        ${links.length ? `<div class="gc-links">${links.map(l => `<a class="hk-chip btn" href="${esc(l.href)}" target="_blank" rel="noopener noreferrer"><i data-lucide="${l.ic}"></i>${esc(l.label)}</a>`).join('')}</div>` : ''}
      </article>`;
    }).join('')}</div>
  </div>`;
  icons(panelEl);
}

/* ---------------- Feature 4: Find Teammates Board (No Public Phone / Email) ---------------- */
export async function mountTeammatesPanel(panelEl, { h, user = null, hk = null, reg = null, onJoined } = {}){
  if(!panelEl || !h?.id) return;
  if(!user){
    panelEl.innerHTML = `<div class="hk-banner"><i data-lucide="users" style="color:var(--hk-p)"></i><div class="grow"><b>Find Teammates Board</b><div class="hk-sm hk-muted">Sign in to browse participants looking for a team or post your own skills safely without sharing phone or email publicly.</div></div><a class="hk-btn primary sm" href="login-hackthons.html?role=participant&next=${encodeURIComponent('#/h/' + h.id)}">Log in</a></div>`;
    icons(panelEl);
    return;
  }

  panelEl.innerHTML = `<div class="hk-card-s"><div class="hk-sm hk-muted"><span class="hk-spin"></span> Loading teammate board…</div></div>`;
  let [posts, pings] = await Promise.all([
    C.fetchTeammatePosts(h.id),
    C.fetchMyTeammatePings(user.uid, h.id)
  ]);
  let modeFilter = 'all';
  let searchQ = '';

  const paint = () => {
    const myPost = posts.find(p => p.uid === user.uid) || null;
    const isTeamLeader = !!(reg && reg.uid === user.uid && reg.teamMode === 'team');
    const qLower = searchQ.trim().toLowerCase();
    const visible = posts.filter(p => {
      if(modeFilter !== 'all' && p.mode !== modeFilter) return false;
      if(qLower){
        const hay = [p.name, p.college, p.role, ...(p.skills || []), p.lookingFor, p.note, p.teamName].join(' ').toLowerCase();
        if(!hay.includes(qLower)) return false;
      }
      return true;
    });

    const pingsHtml = pings.length ? `<section class="hk-card-s hk-stack" style="gap:10px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <b class="hk-sm"><i data-lucide="inbox" style="width:15px;height:15px;vertical-align:-2px;color:var(--hk-p)"></i> Incoming Teammate Requests (${pings.length})</b>
        <span class="hk-xs hk-muted">Private to you</span>
      </div>
      ${pings.map(pg => {
        const gh = C.safeUrl(pg.fromGithub);
        const li = C.safeUrl(pg.fromLinkedin);
        return `<div class="hk-lrow" style="align-items:flex-start">
          <div class="info">
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
              <b>${esc(pg.fromName)}</b>
              ${pg.fromCollege ? `<span class="hk-xs hk-muted">· ${esc(pg.fromCollege)}</span>` : ''}
              <span class="hk-xs hk-muted">· ${C.ago(pg.createdAtMs)}</span>
            </div>
            <p class="hk-sm" style="margin:4px 0 0">${esc(pg.message)}</p>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
              ${gh ? `<a class="hk-chip btn" href="${esc(gh)}" target="_blank" rel="noopener noreferrer"><i data-lucide="github"></i>GitHub</a>` : ''}
              ${li ? `<a class="hk-chip btn" href="${esc(li)}" target="_blank" rel="noopener noreferrer"><i data-lucide="linkedin"></i>LinkedIn</a>` : ''}
              ${pg.teamCode && !reg ? `<button type="button" class="hk-btn sm primary" data-tm-join="${esc(pg.teamCode)}"><i data-lucide="user-plus"></i>Join Team (${esc(pg.teamCode)})</button>` : ''}
            </div>
          </div>
          <button type="button" class="hk-btn icon sm ghost" data-tm-ping-del="${esc(pg.id)}" aria-label="Dismiss request"><i data-lucide="x"></i></button>
        </div>`;
      }).join('')}
    </section>` : '';

    const defaultMode = myPost?.mode || (isTeamLeader ? 'has_team' : 'looking_for_team');
    const editorHtml = `<form class="hk-card-s hk-form" id="tmPostForm">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <div>
          <b>${myPost ? 'Your Teammate Board Card (Live)' : 'Post Yourself on the Teammates Board'}</b>
          <div class="hk-xs hk-muted">Opt-in only. Phone numbers and emails are never shown publicly.</div>
        </div>
        ${myPost ? `<button type="button" class="hk-btn sm danger" id="tmRemoveBtn"><i data-lucide="trash-2"></i>Remove Card</button>` : ''}
      </div>
      <div class="hk-grid3">
        <div class="hk-field"><label>Status</label>
          <select class="hk-select" name="mode" id="tmModeSel">
            <option value="looking_for_team" ${defaultMode === 'looking_for_team' ? 'selected' : ''}>Looking for a Team</option>
            <option value="has_team" ${defaultMode === 'has_team' ? 'selected' : ''}>Have a Team · Need Members</option>
          </select>
        </div>
        <div class="hk-field"><label>Your Primary Role</label>
          <input class="hk-input" name="role" maxlength="60" value="${esc(myPost?.role || 'Full-Stack Developer')}" placeholder="e.g. ML Engineer / UI Designer">
        </div>
        <div class="hk-field"><label>Top Skills <small>comma separated</small></label>
          <input class="hk-input" name="skills" maxlength="140" value="${esc((myPost?.skills || []).join(', ') || hk?.skills || '')}" placeholder="React, Python, Figma">
        </div>
      </div>
      <div class="hk-grid2 ${defaultMode === 'has_team' ? '' : 'hk-hidden'}" id="tmTeamFields">
        <div class="hk-field"><label>Team Name</label>
          <input class="hk-input" name="teamName" maxlength="80" value="${esc(myPost?.teamName || reg?.teamName || '')}" placeholder="e.g. Null Pointers">
        </div>
        <div class="hk-field"><label>Open Slots Needed</label>
          <input class="hk-input" name="openSlots" type="number" min="1" max="8" value="${esc(myPost?.openSlots || Math.max(1, (+h.teamMax || 4) - (reg?.teamSize || 1)))}">
        </div>
      </div>
      <div class="hk-grid2">
        <div class="hk-field"><label>Looking For <small>skills or role</small></label>
          <input class="hk-input" name="lookingFor" maxlength="160" value="${esc(myPost?.lookingFor || '')}" placeholder="e.g. Backend developer or pitch designer">
        </div>
        <div class="hk-field"><label>Short Pitch <small>no phone/email</small></label>
          <input class="hk-input" name="note" maxlength="320" value="${esc(myPost?.note || '')}" placeholder="e.g. Built 2 AI projects, keen on FinTech track">
        </div>
      </div>
      <div style="display:flex;justify-content:flex-end">
        <button type="submit" class="hk-btn primary sm"><i data-lucide="check"></i>${myPost ? 'Update Board Card' : 'Publish to Teammates Board'}</button>
      </div>
    </form>`;

    const boardHtml = visible.length
      ? `<div class="hk-tm-grid">${visible.map(p => {
          const isMe = p.uid === user.uid;
          return `<article class="hk-card-s hk-tm-card">
            <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;flex-wrap:wrap">
              <div>
                <b>${esc(p.name)}</b>${isMe ? ' <span class="hk-chip">You</span>' : ''}
                <div class="hk-xs hk-muted">${esc(p.role || 'Builder')}${p.college ? ` · ${esc(p.college)}` : ''}</div>
              </div>
              <span class="hk-chip ${p.mode === 'has_team' ? 'gold' : 'sky'}">${p.mode === 'has_team' ? `Need ${p.openSlots || 1}` : 'Solo Looking'}</span>
            </div>
            ${p.mode === 'has_team' && p.teamName ? `<div class="hk-xs"><b>Team:</b> ${esc(p.teamName)}</div>` : ''}
            ${(p.skills || []).length ? `<div class="hk-tm-skills">${p.skills.map(sk => `<span class="hk-chip neutral">${esc(sk)}</span>`).join('')}</div>` : ''}
            ${p.lookingFor ? `<div class="hk-xs"><b>Looking for:</b> ${esc(p.lookingFor)}</div>` : ''}
            ${p.note ? `<p class="hk-xs hk-muted" style="margin:0;line-height:1.45">${esc(p.note)}</p>` : ''}
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:auto;padding-top:4px">
              <span class="hk-xs hk-muted">${C.ago(p.updatedAtMs)}</span>
              ${!isMe ? `<button type="button" class="hk-btn sm primary" data-tm-ping="${esc(p.uid)}" data-tm-name="${esc(p.name)}"><i data-lucide="send"></i>Connect</button>` : ''}
            </div>
          </article>`;
        }).join('')}</div>`
      : empty('users', posts.length ? 'No matching teammates' : 'No teammate posts yet', posts.length ? 'Try clearing the search or filter.' : 'Publish your card above to find teammates for this hackathon.');

    panelEl.innerHTML = `<div class="hk-stack">
      ${pingsHtml}
      ${editorHtml}
      <div class="hk-toolbar">
        <div class="hk-search"><i data-lucide="search"></i><input class="hk-input" id="tmSearch" value="${esc(searchQ)}" placeholder="Search by skill, role, college, team…"></div>
        <select class="hk-select" id="tmModeFilter" style="width:auto;min-height:44px">
          <option value="all" ${modeFilter === 'all' ? 'selected' : ''}>All Posts (${posts.length})</option>
          <option value="looking_for_team" ${modeFilter === 'looking_for_team' ? 'selected' : ''}>Looking for Team</option>
          <option value="has_team" ${modeFilter === 'has_team' ? 'selected' : ''}>Teams Seeking Members</option>
        </select>
      </div>
      ${boardHtml}
    </div>`;
    icons(panelEl);

    $('#tmModeSel', panelEl)?.addEventListener('change', e => {
      $('#tmTeamFields', panelEl)?.classList.toggle('hk-hidden', e.target.value !== 'has_team');
    });
    $('#tmSearch', panelEl)?.addEventListener('input', e => { searchQ = e.target.value; paint(); $('#tmSearch', panelEl)?.focus(); });
    $('#tmModeFilter', panelEl)?.addEventListener('change', e => { modeFilter = e.target.value; paint(); });

    const form = $('#tmPostForm', panelEl);
    if(form){
      form.onsubmit = async ev => {
        ev.preventDefault();
        const fd = new FormData(form);
        const mode = String(fd.get('mode') || 'looking_for_team');
        const note = String(fd.get('note') || '').trim();
        if(/(@\S+\.\S+|\b\d{10}\b)/.test(note)){
          return toast('For privacy, remove email addresses and phone numbers from public teammate cards.', 'error');
        }
        const btn = $('button[type=submit]', form);
        btn.disabled = true; btn.innerHTML = '<span class="hk-spin"></span> Saving…';
        try {
          await C.saveTeammatePost(h.id, user, {
            name: hk?.displayName || user.displayName || 'Participant',
            college: hk?.college || '',
            mode,
            role: fd.get('role'),
            skills: fd.get('skills'),
            lookingFor: fd.get('lookingFor'),
            note,
            teamName: fd.get('teamName'),
            openSlots: fd.get('openSlots')
          });
          toast('Teammate board card saved!');
          posts = await C.fetchTeammatePosts(h.id);
          paint();
        } catch(err){
          toast(err?.message || 'Could not save teammate post.', 'error');
          btn.disabled = false; btn.innerHTML = '<i data-lucide="check"></i>Save Card'; icons(btn);
        }
      };
    }

    $('#tmRemoveBtn', panelEl)?.addEventListener('click', async () => {
      try {
        await C.deleteTeammatePost(h.id, user.uid);
        posts = posts.filter(p => p.uid !== user.uid);
        toast('Removed from Teammates Board', 'info');
        paint();
      } catch(err){ toast(err?.message || 'Could not remove card.', 'error'); }
    });
  };

  panelEl.onclick = async e => {
    const pb = e.target.closest('[data-tm-ping]');
    if(pb){
      const toUid = pb.dataset.tmPing;
      const toName = pb.dataset.tmName || 'Teammate';
      const canShareCode = !!(reg && reg.uid === user.uid && reg.teamMode === 'team' && reg.teamCode);
      modal(`Connect with ${toName}`, `<form class="hk-form" id="tmPingForm">
        <p class="hk-sm hk-muted">Introduce yourself and share what you'd like to build together. Your GitHub &amp; LinkedIn profile links are included if configured.</p>
        <div class="hk-field"><label>Message</label><textarea class="hk-textarea" name="msg" required minlength="4" maxlength="400" style="min-height:92px" placeholder="Hey! I build React + Node apps and would love to team up for this hackathon."></textarea></div>
        ${canShareCode ? `<label class="hk-check"><input type="checkbox" name="includeCode"><span>Include my team invite code (<b>${esc(reg.teamCode)}</b>) so they can join directly</span></label>` : ''}
        <button type="submit" class="hk-btn primary block"><i data-lucide="send"></i>Send Connection Request</button>
      </form>`, {
        onMount(b, close){
          $('#tmPingForm', b).onsubmit = async ev => {
            ev.preventDefault();
            const fd = new FormData(ev.target);
            const msg = String(fd.get('msg') || '').trim();
            const code = fd.get('includeCode') ? reg.teamCode : '';
            const btn = $('button[type=submit]', b);
            btn.disabled = true; btn.innerHTML = '<span class="hk-spin"></span> Sending…';
            try {
              await C.sendTeammatePing(h.id, toUid, user, hk, msg, code);
              close();
              toast(`Connection request sent to ${toName}!`);
            } catch(err){
              toast(err?.message || 'Could not send request.', 'error');
              btn.disabled = false; btn.innerHTML = '<i data-lucide="send"></i>Send Connection Request'; icons(btn);
            }
          };
        }
      });
      return;
    }

    const delPing = e.target.closest('[data-tm-ping-del]');
    if(delPing){
      const pid = delPing.dataset.tmPingDel;
      try {
        await C.deleteTeammatePing(pid);
        pings = pings.filter(p => p.id !== pid);
        paint();
      } catch(err){ toast(err?.message || 'Could not remove request.', 'error'); }
      return;
    }

    const joinBtn = e.target.closest('[data-tm-join]');
    if(joinBtn && typeof onJoined === 'function'){
      onJoined(joinBtn.dataset.tmJoin);
    }
  };

  paint();
}

/* ---------------- Feature 7: Judge Scoring Rubric Workspace ---------------- */
export async function judgeWorkspace(cx, hid){
  const { S, view } = cx;
  const res = await C.claimJudgeAccess(hid, S.user);
  if(cx.stale()) return;
  if(!res.ok || !res.h){
    view.innerHTML = `<div class="hk-view">${empty('scale', 'Judge access required', 'You need an invite email added by the hackathon organiser to score projects here.', '<a class="hk-btn primary" href="#/home">Back to home</a>')}</div>`;
    icons(view);
    return;
  }

  const h = res.h;
  const isHost = C.isHackHost(h, S.user);
  const rubric = C.normalizeRubric(h.rubric);
  const [subs, myScores] = await Promise.all([
    C.hackathonSubmissions(hid, h.hostUid).catch(() => []),
    C.myJudgeScores(hid, S.user.uid).catch(() => [])
  ]);
  if(cx.stale()) return;

  const scoreBySub = new Map(myScores.map(x => [x.subId, x]));
  let filterMode = 'all';
  let q = '';

  const linkChip = (url, label, ic) => C.safeUrl(url)
    ? `<a class="hk-chip btn" href="${esc(C.safeUrl(url))}" target="_blank" rel="noopener noreferrer"><i data-lucide="${ic}"></i>${esc(label)}</a>`
    : '';

  const paint = () => {
    const scoredCount = subs.filter(s => scoreBySub.has(s.id)).length;
    const ql = q.trim().toLowerCase();
    const list = subs.filter(s => {
      const hasScore = scoreBySub.has(s.id);
      if(filterMode === 'ungraded' && hasScore) return false;
      if(filterMode === 'scored' && !hasScore) return false;
      if(ql){
        const hay = [s.title, s.teamName, s.leaderName, s.idea].join(' ').toLowerCase();
        if(!hay.includes(ql)) return false;
      }
      return true;
    });

    view.innerHTML = `<div class="hk-view">
      <a class="hk-btn ghost sm" href="#/my" style="margin-bottom:10px"><i data-lucide="arrow-left"></i>Back</a>
      <div class="hk-page-h">
        <div>
          <span class="hk-eyebrow" style="color:var(--hk-gold)">Judge Evaluation</span>
          <h1>${esc(h.title)}</h1>
          <p>Score projects against the organiser's weighted rubric. Weighted scores are computed automatically out of 100.</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <span class="hk-chip gold">${scoredCount} / ${subs.length} Scored</span>
          ${isHost ? `<a class="hk-btn sm" href="#/host/manage/${esc(h.id)}/judges"><i data-lucide="settings"></i>Manage Rubric</a>` : ''}
        </div>
      </div>

      <section class="hk-card-s hk-stack" style="margin-bottom:14px">
        <b class="hk-sm"><i data-lucide="scale" style="width:15px;height:15px;vertical-align:-2px;color:var(--hk-p)"></i> Weighted Scoring Rubric</b>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${rubric.map(c => `<span class="hk-chip neutral">${esc(c.label)} · <b>${c.weight}%</b> (/${c.maxScore})</span>`).join('')}
        </div>
      </section>

      <div class="hk-toolbar">
        <div class="hk-search"><i data-lucide="search"></i><input class="hk-input" id="jgSearch" value="${esc(q)}" placeholder="Search project, team, leader…"></div>
        <select class="hk-select" id="jgFilter" style="width:auto;min-height:44px">
          <option value="all" ${filterMode === 'all' ? 'selected' : ''}>All Projects (${subs.length})</option>
          <option value="ungraded" ${filterMode === 'ungraded' ? 'selected' : ''}>Needs Scoring (${subs.length - scoredCount})</option>
          <option value="scored" ${filterMode === 'scored' ? 'selected' : ''}>Scored by Me (${scoredCount})</option>
        </select>
      </div>

      ${list.length ? `<div class="hk-stack">${list.map(s => {
        const cur = scoreBySub.get(s.id);
        const proto = typeof C.getPrototypeSubmission === 'function' ? C.getPrototypeSubmission(s) : null;
        const initVals = cur?.criteriaScores || {};
        const total = cur ? cur.weightedScore : null;
        return `<form class="hk-card-s hk-stack" data-jform="${esc(s.id)}">
          <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;flex-wrap:wrap">
            <div>
              <h3 style="font-size:1.1rem;margin:0">${esc(s.title)}</h3>
              <div class="hk-xs hk-muted">${esc(s.teamName || s.leaderName || 'Team')}${proto ? ' · Prototype Submitted ✓' : ''}</div>
            </div>
            <span class="hk-chip ${total != null ? 'gold' : 'neutral'}" data-jtotal>${total != null ? `Weighted: ${total}/100` : 'Not scored'}</span>
          </div>
          <p class="hk-sm" style="margin:0;white-space:pre-wrap;line-height:1.5">${esc(proto?.details || s.idea || '')}</p>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${linkChip(proto?.demoUrl || s.demoUrl, 'Demo', 'globe')}
            ${linkChip(proto?.repoUrl || s.repoUrl, 'Repo', 'git-branch')}
            ${linkChip(proto?.videoUrl || s.videoUrl, 'Video', 'video')}
            ${linkChip(s.pptUrl, 'PPT', 'presentation')}
          </div>
          <div style="display:grid;gap:8px;padding:12px;border-radius:14px;background:var(--hk-surface2);border:1px solid var(--hk-line)">
            ${rubric.map(c => {
              const v = initVals[c.id] ?? '';
              return `<div class="hk-judge-score-row">
                <div><b>${esc(c.label)}</b><div class="hk-xs hk-muted">Weight ${c.weight}% · Max ${c.maxScore}</div></div>
                <input class="hk-input" type="number" min="0" max="${c.maxScore}" step="0.5" data-jcrit="${esc(c.id)}" value="${esc(v)}" placeholder="0–${c.maxScore}" required>
                <span class="hk-xs hk-muted">/ ${c.maxScore}</span>
              </div>`;
            }).join('')}
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <input class="hk-input" name="comment" maxlength="800" value="${esc(cur?.comment || '')}" placeholder="Judge notes / feedback (optional)" style="flex:1;min-width:220px">
            <button type="submit" class="hk-btn primary sm"><i data-lucide="check"></i>${cur ? 'Update Score' : 'Save Score'}</button>
          </div>
        </form>`;
      }).join('')}</div>` : empty('scale', 'No submissions to display', 'Projects will appear here once participating teams submit their work.')}
    </div>`;
    icons(view);

    $('#jgSearch', view)?.addEventListener('input', e => { q = e.target.value; paint(); $('#jgSearch', view)?.focus(); });
    $('#jgFilter', view)?.addEventListener('change', e => { filterMode = e.target.value; paint(); });

    $$('[data-jform]', view).forEach(form => {
      const readCriteria = () => {
        const vals = {};
        rubric.forEach(c => {
          const inp = $(`[data-jcrit="${c.id}"]`, form);
          vals[c.id] = Number(inp?.value || 0);
        });
        return vals;
      };
      form.addEventListener('input', e => {
        if(!e.target.closest('[data-jcrit]')) return;
        const badge = $('[data-jtotal]', form);
        if(badge) badge.textContent = `Weighted: ${C.computeWeightedScore(rubric, readCriteria())}/100`;
      });
      form.onsubmit = async ev => {
        ev.preventDefault();
        const subId = form.dataset.jform;
        const sub = subs.find(x => x.id === subId);
        if(!sub) return;
        const btn = $('button[type=submit]', form);
        btn.disabled = true; btn.innerHTML = '<span class="hk-spin"></span> Saving…';
        try {
          const saved = await C.saveJudgeScore(h, sub, S.user, S.hk, readCriteria(), $('input[name="comment"]', form)?.value || '');
          scoreBySub.set(subId, saved);
          toast(`Saved score (${saved.weightedScore}/100) for ${sub.title}`);
          paint();
        } catch(err){
          toast(err?.message || 'Could not save judge score.', 'error');
          btn.disabled = false; btn.innerHTML = '<i data-lucide="check"></i>Save Score'; icons(btn);
        }
      };
    });
  };

  paint();
}
