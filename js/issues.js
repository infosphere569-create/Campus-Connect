import './theme.js';
import { db, functions } from './firebase.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-functions.js';
import { subscribeAuth, requireAuth, currentUser } from './auth.js';
import { collection, getDocs, query, where, orderBy, limit } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';
import { $, $$, escapeHtml, formatDate, toast, showModal } from './utils.js';
import { supportIssue } from './services.js';

let all = [];
let mySupportedIds = new Set();
let loadedForUid = null;
let delegationBound = false;

function issueCard(i) {
  const supported = mySupportedIds.has(i.id);
  const count = Math.max(0, Number(i.supportCount || 0));
  return `<article class="card issue-card" data-issue data-status="${escapeHtml(i.status)}" data-category="${escapeHtml(i.category)}">
    <div class="issue-status">
      <span class="badge primary"><i data-lucide="shield-check"></i> Anonymous Student</span>
      <span class="badge ${i.status === 'Resolved' ? 'success' : i.status === 'In Progress' ? 'warning' : 'primary'}">${escapeHtml(i.status)}</span>
    </div>
    <h3>${escapeHtml(i.title)}</h3>
    <p class="muted">${escapeHtml(i.description)}</p>
    ${i.publicResponse ? `<div class="notice small" style="margin:8px 0"><strong>Official response:</strong> ${escapeHtml(i.publicResponse)}</div>` : ''}
    <div class="toolbar small">
      <span class="badge">${escapeHtml(i.category)}</span>
      <span class="badge">${escapeHtml(i.severity)} severity</span>
      <span class="muted"><i data-lucide="map-pin" class="icon"></i>${escapeHtml(i.location || 'Campus')}</span>
    </div>
    <div class="split" style="margin-top:12px">
      <span class="small muted"><span data-support-count>${count}</span> students support this · ${formatDate(i.createdAt)}</span>
      <button type="button" class="btn sm ${supported ? 'primary active' : ''}" data-support="${escapeHtml(i.id)}"><i data-lucide="thumbs-up"></i><span>${supported ? 'Supported' : 'Support'}</span></button>
    </div>
  </article>`;
}

export async function load({ force = false } = {}) {
  if (document.body.dataset.page && document.body.dataset.page !== 'issues') return;
  const uid = currentUser?.uid || 'anon';
  if (!force && loadedForUid === uid && all.length) {
    apply();
    return;
  }
  loadedForUid = uid;
  all = [];
  if (db) {
    try {
      const promises = [getDocs(query(collection(db, 'issues'), orderBy('createdAt', 'desc'), limit(50)))];
      if (currentUser?.uid) {
        promises.push(getDocs(query(collection(db, 'issueVotes'), where('uid', '==', currentUser.uid), limit(100))).catch(() => ({ docs: [] })));
      }
      const [snap, voteSnap] = await Promise.all(promises);
      all = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      mySupportedIds = new Set(voteSnap ? voteSnap.docs.map((d) => d.data()?.issueId).filter(Boolean) : []);
    } catch (e) {
      console.warn('Issues fetch error:', e);
      all = [];
    }
  }
  apply();
}

function render(items) {
  const box = $('[data-issues]');
  if (!box) return;
  box.innerHTML = items.length
    ? items.map(issueCard).join('')
    : `<div class="card empty"><i data-lucide="circle-alert"></i><h3>No issues found</h3><p class="muted">Try a different filter or raise the first issue.</p></div>`;
  window.lucide?.createIcons({ root: box });
}

function apply() {
  const status = $('.issue-filter.active')?.dataset.status || 'All';
  const category = $('#issueCategory')?.value || 'All';
  const term = ($('#issueSearch')?.value || '').toLowerCase().trim();
  render(
    all.filter(
      (i) =>
        (status === 'All' || i.status === status) &&
        (category === 'All' || i.category === category) &&
        (!term || (i.title || '').toLowerCase().includes(term) || (i.description || '').toLowerCase().includes(term))
    )
  );
}

async function raise() {
  const modal = showModal('Raise an anonymous issue', `<form class="form" id="issueForm">
    <div class="notice">
      <strong>Your public identity stays private.</strong>
      <div class="small muted">Your profile name, photo, email and student UID are strictly excluded from the public campus issue feed.</div>
    </div>
    <div class="field">
      <label>Title</label>
      <input name="title" maxlength="140" required placeholder="What campus issue needs attention?">
    </div>
    <div class="field">
      <label>Description</label>
      <textarea name="description" maxlength="2500" required placeholder="Explain what is happening and how it affects students..."></textarea>
    </div>
    <div class="grid grid-2">
      <div class="field">
        <label>Category</label>
        <select name="category">
          <option>Wi-Fi</option>
          <option>Infrastructure</option>
          <option>Classroom</option>
          <option>Library</option>
          <option>Hostel</option>
          <option>Canteen</option>
          <option>Safety</option>
          <option>Transport</option>
          <option>Academic</option>
          <option>Faculty</option>
          <option>Other</option>
        </select>
      </div>
      <div class="field">
        <label>Severity</label>
        <select name="severity">
          <option>Low</option>
          <option selected>Medium</option>
          <option>High</option>
          <option>Critical</option>
        </select>
      </div>
    </div>
    <div class="field">
      <label>Location</label>
      <input name="location" maxlength="120" placeholder="Block, floor, lab or campus area">
    </div>
    <label class="check-row">
      <input type="checkbox" required>
      <span>I understand this issue will be publicly visible to the campus community while my identity remains anonymous.</span>
    </label>
    <div id="issueFormError" class="small" style="color:var(--danger)"></div>
    <div style="text-align:right">
      <button type="submit" class="btn primary"><i data-lucide="shield-plus"></i>Submit anonymously</button>
    </div>
  </form>`);

  modal.querySelector('#issueForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const submit = e.currentTarget.querySelector('button[type="submit"]');
    const errEl = modal.querySelector('#issueFormError');
    if (errEl) errEl.textContent = '';
    submit.disabled = true;
    submit.textContent = 'Submitting…';

    const title = String(fd.get('title')).trim();
    const description = String(fd.get('description')).trim();
    const category = String(fd.get('category'));
    const severity = String(fd.get('severity'));
    const location = String(fd.get('location') || 'Campus').trim();

    try {
      if (!functions || !currentUser?.uid) throw new Error('Service unavailable.');
      const call = httpsCallable(functions, 'submitAnonymousIssue');
      await call({ title, description, category, severity, location });
      modal.remove();
      toast('Issue submitted anonymously!');
      load({ force: true });
    } catch (err) {
      submit.disabled = false;
      submit.innerHTML = '<i data-lucide="shield-plus"></i>Submit anonymously';
      window.lucide?.createIcons({ root: submit });
      const msg = err?.message || 'Issue could not be submitted. Please try again.';
      if (errEl) errEl.textContent = msg;
      toast(msg, 'error');
    }
  });
}

function bindEvents() {
  if (delegationBound) return;
  delegationBound = true;

  document.addEventListener('input', (e) => {
    if (e.target.matches('#issueSearch') && document.body.dataset.page === 'issues') apply();
  });
  document.addEventListener('change', (e) => {
    if (e.target.matches('#issueCategory') && document.body.dataset.page === 'issues') apply();
  });
  document.addEventListener('click', async (e) => {
    if (document.body.dataset.page && document.body.dataset.page !== 'issues') return;
    if (e.target.closest('[data-raise-issue]')) {
      raise();
      return;
    }
    const filter = e.target.closest('.issue-filter');
    if (filter) {
      $$('.issue-filter').forEach((x) => x.classList.remove('active'));
      filter.classList.add('active');
      apply();
      return;
    }
    const btn = e.target.closest('[data-support]');
    if (btn) {
      const id = btn.dataset.support;
      if (!id || !db || !currentUser?.uid) {
        toast('Please sign in to support issues.', 'error');
        return;
      }
      const cardEl = btn.closest('.issue-card');
      const countEl = cardEl?.querySelector('[data-support-count]');
      const labelEl = btn.querySelector('span');
      const wasActive = btn.classList.contains('active');
      const nextActive = !wasActive;
      const prevVal = countEl ? Number(countEl.textContent || 0) : 0;

      btn.classList.toggle('active', nextActive);
      btn.classList.toggle('primary', nextActive);
      if (labelEl) labelEl.textContent = nextActive ? 'Supported' : 'Support';
      if (countEl) countEl.textContent = String(Math.max(0, prevVal + (nextActive ? 1 : -1)));
      if (nextActive) mySupportedIds.add(id);
      else mySupportedIds.delete(id);

      supportIssue(id, currentUser.uid)
        .then(() => toast(nextActive ? 'Support recorded.' : 'Support removed.'))
        .catch((err) => {
          btn.classList.toggle('active', wasActive);
          btn.classList.toggle('primary', wasActive);
          if (labelEl) labelEl.textContent = wasActive ? 'Supported' : 'Support';
          if (countEl) countEl.textContent = String(prevVal);
          if (wasActive) mySupportedIds.add(id);
          else mySupportedIds.delete(id);
          toast(err?.message || 'Could not save support.', 'error');
        });
    }
  });
}

export function unmount() {
  loadedForUid = null;
}

bindEvents();

subscribeAuth(() => {
  if (document.body.dataset.page && document.body.dataset.page !== 'issues') return;
  if (!requireAuth()) return;
  load();
});
