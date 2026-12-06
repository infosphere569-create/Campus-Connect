import { toggleEventInterest } from './interactions.js';
import './theme.js';
import { db } from './firebase.js';
import { subscribeAuth, requireAuth, currentUser, isEmailVerified } from './auth.js';
import {
  collection,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp,
  Timestamp
} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';
import { $, $$, escapeHtml, linkifyHtml, formatDateTime, toast, showModal } from './utils.js';

let allEvents = [];
let myEvents = [];
let myInterestedIds = new Set();
let activeFilter = 'upcoming';
let loadedForUid = null;
let delegationBound = false;

function eventDateObj(d) {
  return d?.toDate ? d.toDate() : new Date(d);
}

function downloadIcs(ev) {
  const start = eventDateObj(ev.date);
  if (Number.isNaN(start.getTime())) {
    toast('Invalid event date.', 'error');
    return;
  }
  const end = new Date(start.getTime() + 2 * 3600 * 1000);
  const fmt = (dt) => dt.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const clean = (s) => String(s || '').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Campus Connect One//Campus Events//EN',
    'BEGIN:VEVENT',
    `UID:${ev.id}@campusconnectone.online`,
    `DTSTAMP:${fmt(new Date())}`,
    `DTSTART:${fmt(start)}`,
    `DTEND:${fmt(end)}`,
    `SUMMARY:${clean(ev.title || 'Campus Event')}`,
    `LOCATION:${clean(ev.venue || 'Campus')}`,
    `DESCRIPTION:${clean(ev.description || '')}`,
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');

  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${String(ev.title || 'campus-event').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function card(e) {
  const d = eventDateObj(e.date);
  const valid = !Number.isNaN(d.getTime());
  const mine = currentUser && e.createdBy === currentUser.uid;
  const interested = myInterestedIds.has(e.id);
  const count = Math.max(0, Number(e.interestedCount || 0));
  const statusBadge = e.status === 'pending'
    ? '<span class="badge warning">Pending approval</span>'
    : e.status === 'rejected'
      ? '<span class="badge danger">Declined</span>'
      : '';

  return `<article class="card event-card event-enhanced" data-event-id="${escapeHtml(e.id)}">
    <div class="event-date-large">
      <span>${valid ? d.toLocaleString(undefined, { month: 'short' }).toUpperCase() : 'SOON'}</span>
      <strong>${valid ? d.getDate() : '—'}</strong>
    </div>
    <div class="event-main">
      <div class="row" style="gap:6px;flex-wrap:wrap">
        <span class="badge primary">${escapeHtml(e.organizer || 'Campus event')}</span>
        ${statusBadge}
      </div>
      <h3>${escapeHtml(e.title)}</h3>
      <div class="muted">${linkifyHtml(e.description || '')}</div>
      <div class="small muted row" style="margin-top:6px;flex-wrap:wrap">
        <i data-lucide="clock"></i>${formatDateTime(e.date)}
        <span>·</span>
        <i data-lucide="map-pin"></i>${escapeHtml(e.venue || 'Campus')}
        <span>·</span>
        <span>${count} ${count === 1 ? 'attendee' : 'attendees'}</span>
      </div>
    </div>
    <div class="event-action">
      <div class="toolbar" style="flex-wrap:wrap;justify-content:flex-end">
        ${e.status === 'approved' ? `<button type="button" class="btn sm ${interested ? 'primary active' : ''}" data-interest>
          <span data-interest-count>${interested ? 'Interested' : 'Mark interested'} · ${count}</span>
        </button>` : ''}
        <button type="button" class="btn sm ghost" data-ics="${escapeHtml(e.id)}" title="Add to calendar (.ics)"><i data-lucide="calendar-arrow-down"></i><span>Calendar</span></button>
      </div>
      ${mine ? `<div class="toolbar" style="margin-top:6px;justify-content:flex-end">
        <button type="button" class="btn sm" data-edit-event="${escapeHtml(e.id)}">Edit</button>
        <button type="button" class="btn sm danger" data-delete-event="${escapeHtml(e.id)}">Cancel event</button>
      </div>` : ''}
    </div>
  </article>`;
}

function renderList() {
  const box = $('#eventList');
  if (!box) return;
  let items = activeFilter === 'mine' ? [...myEvents] : [...allEvents];
  if (activeFilter === 'upcoming') {
    const cutoff = Date.now() - 3600 * 1000;
    const upcomingOnly = items.filter((x) => {
      const ms = eventDateObj(x.date).getTime();
      return Number.isFinite(ms) && ms >= cutoff;
    });
    const myPending = myEvents.filter((x) => x.status === 'pending');
    const seen = new Set(upcomingOnly.map((x) => x.id));
    items = [...myPending.filter((x) => !seen.has(x.id)), ...upcomingOnly];
  } else if (activeFilter === 'past') {
    const cutoff = Date.now() - 3600 * 1000;
    items = items.filter((x) => {
      const ms = eventDateObj(x.date).getTime();
      return Number.isFinite(ms) && ms < cutoff;
    }).sort((a, b) => eventDateObj(b.date).getTime() - eventDateObj(a.date).getTime());
  }

  if (!items.length) {
    const title = activeFilter === 'past' ? 'No past events yet' : activeFilter === 'mine' ? 'You have not proposed any events' : 'No upcoming events';
    const body = activeFilter === 'upcoming' ? 'Be the first to propose a campus workshop, meetup, or competition.' : 'Switch filters or propose a new event.';
    box.innerHTML = `<div class="card empty">
      <i data-lucide="calendar-days"></i>
      <h3>${title}</h3>
      <p class="muted">${body}</p>
      <button type="button" class="btn primary sm" data-propose-event style="margin-top:12px"><i data-lucide="calendar-plus"></i>Propose an event</button>
    </div>`;
    window.lucide?.createIcons({ root: box });
    return;
  }

  box.innerHTML = items.map(card).join('');
  window.lucide?.createIcons({ root: box });
}

export async function load({ force = false } = {}) {
  if (document.body.dataset.page && document.body.dataset.page !== 'events') return;
  const box = $('#eventList');
  if (!box) return;
  const uid = currentUser?.uid || 'anon';
  if (!force && loadedForUid === uid && allEvents.length) {
    renderList();
    return;
  }
  loadedForUid = uid;

  if (!db) {
    box.innerHTML = '<div class="card empty"><i data-lucide="wifi-off"></i><h3>Service unavailable</h3></div>';
    window.lucide?.createIcons({ root: box });
    return;
  }

  try {
    const nowCutoff = Timestamp.fromDate(new Date(Date.now() - 3600 * 1000));
    const qEvents = activeFilter === 'past'
      ? query(collection(db, 'events'), where('status', '==', 'approved'), orderBy('date', 'desc'), limit(40))
      : query(collection(db, 'events'), where('status', '==', 'approved'), where('date', '>=', nowCutoff), orderBy('date', 'asc'), limit(40));

    const promises = [getDocs(qEvents)];
    if (currentUser?.uid) {
      promises.push(getDocs(query(collection(db, 'events'), where('createdBy', '==', currentUser.uid), orderBy('createdAt', 'desc'), limit(20))).catch(() => ({ docs: [] })));
      promises.push(getDocs(query(collection(db, 'eventInterest'), where('uid', '==', currentUser.uid), limit(100))).catch(() => ({ docs: [] })));
    }

    const [evSnap, mineSnap, intSnap] = await Promise.all(promises);
    allEvents = evSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    myEvents = mineSnap ? mineSnap.docs.map((d) => ({ id: d.id, ...d.data() })) : [];
    myInterestedIds = new Set(intSnap ? intSnap.docs.map((d) => d.data()?.eventId).filter(Boolean) : []);
    renderList();
  } catch (e) {
    console.warn('Events fetch error:', e);
    box.innerHTML = `<div class="card empty">
      <i data-lucide="wifi-off"></i>
      <h3>Could not load events</h3>
      <p class="muted">${escapeHtml(e.message || 'Check your connection and try again.')}</p>
      <button type="button" class="btn sm primary" id="retryEventsBtn" style="margin-top:12px"><i data-lucide="refresh-cw"></i>Retry</button>
    </div>`;
    window.lucide?.createIcons({ root: box });
    document.getElementById('retryEventsBtn')?.addEventListener('click', () => load({ force: true }));
  }
}

function toLocalInput(d) {
  const dt = eventDateObj(d);
  if (Number.isNaN(dt.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

function proposeForm(existing) {
  const isEdit = Boolean(existing);
  if (!isEdit && !isEmailVerified()) {
    toast('Please verify your email before proposing a campus event.', 'warning');
    return;
  }
  const modal = showModal(isEdit ? 'Edit event' : 'Propose an event', `<form class="form" id="eventForm">
    <div class="grid grid-2">
      <div class="field">
        <label>Title</label>
        <input name="title" required maxlength="140" value="${existing ? escapeHtml(existing.title) : ''}" placeholder="e.g. Annual Tech Workshop">
      </div>
      <div class="field">
        <label>Organizer</label>
        <input name="organizer" maxlength="100" value="${existing ? escapeHtml(existing.organizer || '') : ''}" placeholder="e.g. Coding Community">
      </div>
    </div>
    <div class="grid grid-2">
      <div class="field">
        <label>Date &amp; time</label>
        <input name="date" type="datetime-local" required value="${existing ? toLocalInput(existing.date) : ''}">
      </div>
      <div class="field">
        <label>Venue</label>
        <input name="venue" maxlength="120" value="${existing ? escapeHtml(existing.venue || '') : ''}" placeholder="e.g. Main Auditorium">
      </div>
    </div>
    <div class="field">
      <label>Description</label>
      <textarea name="description" maxlength="1000" placeholder="What is this event about?">${existing ? escapeHtml(existing.description || '') : ''}</textarea>
    </div>
    ${isEdit ? '' : '<label class="check-row"><input type="checkbox" name="emailOptIn" checked> Email me when staff approve my event</label>'}
    ${isEdit ? '' : '<div class="notice small">New events start in <strong>Pending approval</strong> until reviewed by campus moderators.</div>'}
    <div id="eventFormError" class="small" style="color:var(--danger)"></div>
    <div style="text-align:right">
      <button class="btn primary" type="submit">${isEdit ? 'Save changes' : 'Submit for approval'}</button>
    </div>
  </form>`);

  modal.querySelector('#eventForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const btn = e.currentTarget.querySelector('button[type="submit"]');
    const dateVal = fd.get('date');
    if (!dateVal) {
      modal.querySelector('#eventFormError').textContent = 'Pick a date and time.';
      return;
    }
    btn.disabled = true;

    try {
      const payload = {
        title: String(fd.get('title') || '').trim(),
        organizer: String(fd.get('organizer') || '').trim(),
        venue: String(fd.get('venue') || '').trim(),
        description: String(fd.get('description') || '').trim(),
        date: new Date(dateVal)
      };

      if (!db || !currentUser?.uid) throw new Error('Service unavailable.');
      if (isEdit) {
        await updateDoc(doc(db, 'events', existing.id), { ...payload, searchName: payload.title.toLowerCase() });
        toast('Event updated');
      } else {
        await addDoc(collection(db, 'events'), {
          ...payload,
          searchName: payload.title.toLowerCase(),
          status: 'pending',
          interestedCount: 0,
          emailOptIn: Boolean(fd.get('emailOptIn')),
          createdBy: currentUser.uid,
          createdAt: serverTimestamp()
        });
        toast('Event submitted for staff approval!');
      }
      modal.remove();
      load({ force: true });
    } catch (err) {
      modal.querySelector('#eventFormError').textContent = err.message || 'Could not save this event.';
      btn.disabled = false;
    }
  });
}

function bindEvents() {
  if (delegationBound) return;
  delegationBound = true;

  document.addEventListener('click', async (e) => {
    if (document.body.dataset.page && document.body.dataset.page !== 'events') return;

    const filterBtn = e.target.closest('[data-event-filter]');
    if (filterBtn) {
      $$('[data-event-filter]').forEach((x) => x.classList.remove('active'));
      filterBtn.classList.add('active');
      const next = filterBtn.dataset.eventFilter;
      const needReload = (next === 'past' && activeFilter !== 'past') || (next !== 'past' && activeFilter === 'past');
      activeFilter = next;
      if (needReload) load({ force: true });
      else renderList();
      return;
    }

    if (e.target.closest('#proposeEventBtn, [data-propose-event]')) {
      proposeForm(null);
      return;
    }

    const icsBtn = e.target.closest('[data-ics]');
    if (icsBtn) {
      const id = icsBtn.dataset.ics;
      const ev = allEvents.find((x) => x.id === id) || myEvents.find((x) => x.id === id);
      if (ev) downloadIcs(ev);
      return;
    }

    const b = e.target.closest('[data-interest]');
    if (b) {
      const cardEl = b.closest('[data-event-id]');
      const id = cardEl?.dataset.eventId;
      if (!id || !db || !currentUser?.uid) {
        toast('Please sign in to RSVP.', 'error');
        return;
      }

      const wasActive = b.classList.contains('active');
      const nextActive = !wasActive;
      b.classList.toggle('active', nextActive);
      b.classList.toggle('primary', nextActive);

      const span = b.querySelector('[data-interest-count]');
      const prevCount = span ? Number((span.textContent.match(/\d+/) || [0])[0]) : 0;
      const nextCount = Math.max(0, prevCount + (nextActive ? 1 : -1));
      if (span) span.textContent = `${nextActive ? 'Interested' : 'Mark interested'} · ${nextCount}`;
      if (nextActive) myInterestedIds.add(id);
      else myInterestedIds.delete(id);

      toggleEventInterest(id)
        .then(() => toast(nextActive ? 'Marked interested!' : 'Interest removed'))
        .catch((err) => {
          b.classList.toggle('active', wasActive);
          b.classList.toggle('primary', wasActive);
          if (wasActive) myInterestedIds.add(id);
          else myInterestedIds.delete(id);
          if (span) span.textContent = `${wasActive ? 'Interested' : 'Mark interested'} · ${prevCount}`;
          toast(err?.message || 'Could not update RSVP.', 'error');
        });
      return;
    }

    const editBtn = e.target.closest('[data-edit-event]');
    if (editBtn) {
      const evId = editBtn.dataset.editEvent;
      const existing = allEvents.find((x) => x.id === evId) || myEvents.find((x) => x.id === evId);
      if (existing) proposeForm(existing);
      return;
    }

    const delBtn = e.target.closest('[data-delete-event]');
    if (delBtn) {
      if (!confirm('Cancel and remove this event?')) return;
      const evId = delBtn.dataset.deleteEvent;
      try {
        await deleteDoc(doc(db, 'events', evId));
        allEvents = allEvents.filter((x) => x.id !== evId);
        myEvents = myEvents.filter((x) => x.id !== evId);
        toast('Event removed');
        renderList();
      } catch (err) {
        toast(err.message || 'Could not remove event.', 'error');
      }
    }
  });
}

export function unmount() {
  loadedForUid = null;
}

bindEvents();

subscribeAuth(() => {
  if (document.body.dataset.page && document.body.dataset.page !== 'events') return;
  if (!requireAuth()) return;
  load();
});
