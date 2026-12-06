import './theme.js';
import { getTheme } from './theme.js';
import { $, escapeHtml, formatDateTime, toast } from './utils.js';
import { onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js';
import { subscribeNewsletter } from './services.js';
import { initChatbot } from './chatbot.js';
import { auth, db, functions, isFirebaseConfigured } from './firebase.js';
import { doc, getDoc, getDocFromCache, getDocs, collection, query, where, limit, getCountFromServer } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-functions.js';
import { initQuickRsvp, hydrateQuickRsvpButtons, fetchUpcomingEventPreviews } from './quick-rsvp.js';
import './pwa.js';

initChatbot();
initQuickRsvp();
hydrateQuickRsvpButtons(document);

async function loadLandingEventPreview() {
  const card = document.getElementById('landingPreviewEventCard');
  if (!card) return;
  try {
    const items = await fetchUpcomingEventPreviews(1);
    const ev = items[0];
    if (!ev) {
      card.hidden = true;
      return;
    }
    const baseCount = Math.max(0, Number(ev.interestedCount ?? ev.rsvpCount ?? 0) || 0);
    const title = ev.title || 'Upcoming event';
    const meta = [formatDateTime(ev.date), ev.venue].filter(Boolean).join(' · ');
    card.dataset.previewEventId = ev.id;
    card.innerHTML = `<div class="preview-event-meta small muted">${escapeHtml(meta)}</div><h3>${escapeHtml(title)}</h3><div class="preview-event-footer"><span class="small muted">${escapeHtml(ev.organizer || 'Campus event')}</span><button type="button" class="quick-rsvp-badge sm" data-quick-rsvp="${escapeHtml(ev.id)}" data-rsvp-title="${escapeHtml(title)}" data-base-count="${baseCount}" aria-pressed="false" title="Register / RSVP in one click"><i data-lucide="calendar-plus"></i><span class="rsvp-label">Quick RSVP</span><span class="rsvp-count">${baseCount}</span></button></div>`;
    card.hidden = false;
    window.lucide?.createIcons({ root: card });
    hydrateQuickRsvpButtons(card);
  } catch {
    card.hidden = true;
  }
}

const root = $('[data-landing]');
if (root) {
  root.querySelector('[data-theme-label]')?.setAttribute('title', `Theme: ${getTheme()}`);
}

// Live platform statistics from Firestore / Cloud Functions (no fake hardcoded numbers)
// Features scroll-triggered viewport detection that animates numbers from zero to final values.
const liveStatsState = {
  data: {},
  inView: false,
  settled: false,
  animatedKeys: {},
};

function formatMilestonePlus(n) {
  const num = Math.max(0, Math.round(Number(n) || 0));
  if (num <= 0) return { target: 0, suffix: '' };
  if (num < 7) return { target: num, suffix: '+' };
  if (num < 15) return { target: 10, suffix: '+' };
  if (num < 85) return { target: Math.round(num / 10) * 10, suffix: '+' };
  if (num < 125) return { target: 100, suffix: '+' };
  if (num < 950) return { target: Math.round(num / 50) * 50, suffix: '+' };
  if (num < 10000) return { target: Math.round(num / 100) * 100, suffix: '+' };
  return { target: Math.round(num / 1000) * 1000, suffix: '+' };
}

function setStatsLoading(loading) {
  document.querySelectorAll('[data-live-stat]').forEach((el) => {
    if (loading) {
      el.classList.add('is-loading');
      el.setAttribute('aria-busy', 'true');
    } else {
      el.classList.remove('is-loading');
      el.removeAttribute('aria-busy');
      el.removeAttribute('aria-label');
    }
  });
}

function clearStatLoading(el) {
  if (!el) return;
  el.classList.remove('is-loading');
  el.removeAttribute('aria-busy');
  el.removeAttribute('aria-label');
}

function animateCounter(el, target, duration = 1200, suffix = '') {
  if (!el || typeof target !== 'number' || !Number.isFinite(target)) return;
  clearStatLoading(el);

  // Respect user preference for reduced motion
  if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    el.textContent = target.toLocaleString('en-IN') + (target > 0 ? suffix : '');
    return;
  }

  // Ensure starting value is visibly zero
  el.textContent = '0';
  if (target === 0) return;

  const start = performance.now();
  // Smooth quartic ease-out for a snappy start and a gentle resting stop
  const easeOutQuart = (t) => 1 - Math.pow(1 - t, 4);

  const tick = (now) => {
    const elapsed = now - start;
    const progress = Math.min(1, Math.max(0, elapsed / duration));
    const val = Math.round(easeOutQuart(progress) * target);
    el.textContent = val.toLocaleString('en-IN') + (progress >= 1 ? suffix : '');

    if (progress < 1) {
      requestAnimationFrame(tick);
    } else {
      el.textContent = target.toLocaleString('en-IN') + suffix;
    }
  };

  requestAnimationFrame(tick);
}

function triggerStatsAnimation() {
  if (!liveStatsState.inView) return;
  const els = [...document.querySelectorAll('[data-live-stat]')];
  els.forEach((el, index) => {
    const key = el.getAttribute('data-live-stat');
    const raw = liveStatsState.data[key];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      if (liveStatsState.settled) {
        clearStatLoading(el);
        el.textContent = '0';
      }
      return;
    }
    if (raw === 0 && !liveStatsState.settled) return;
    let target = raw;
    let suffix = '';
    if (key === 'students' || (key === 'clubs' && raw >= 7) || (key === 'resolvedIssues' && raw >= 7)) {
      const m = formatMilestonePlus(raw);
      target = m.target;
      suffix = m.suffix;
    }
    const sig = `${target}${suffix}`;
    if (liveStatsState.animatedKeys[key] === sig) {
      clearStatLoading(el);
      return;
    }
    liveStatsState.animatedKeys[key] = sig;
    // Staggered roll-in across the cards for visual polish
    setTimeout(() => {
      animateCounter(el, target, 1200, suffix);
    }, index * 90);
  });
}

function initLiveStatsScrollTrigger() {
  const statsSection = document.getElementById('live-stats') || document.querySelector('.live-stats-section') || document.querySelector('[data-live-stat]')?.closest('section');

  if (!statsSection) {
    liveStatsState.inView = true;
    triggerStatsAnimation();
    return;
  }

  if (typeof IntersectionObserver === 'undefined') {
    liveStatsState.inView = true;
    triggerStatsAnimation();
    return;
  }

  const observer = new IntersectionObserver(
    (entries, obs) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          liveStatsState.inView = true;
          triggerStatsAnimation();
          obs.disconnect(); // Trigger once when entering viewport
        }
      });
    },
    {
      root: null,
      threshold: 0.15,
      rootMargin: '0px 0px -20px 0px',
    }
  );

  observer.observe(statsSection);
}

let statsStarted = false;
async function loadLandingStats() {
  if (statsStarted) return;
  statsStarted = true;
  const els = [...document.querySelectorAll('[data-live-stat]')];
  if (!els.length) return;
  setStatsLoading(true);
  const stats = {};
  const online = typeof navigator === 'undefined' || navigator.onLine !== false;

  try {
    if (db) {
      try {
        const ref = doc(db, 'publicStats', 'summary');
        const snap = online ? await getDoc(ref) : await getDocFromCache(ref);
        if (snap.exists()) Object.assign(stats, snap.data());
      } catch {}
      if (online) {
        try {
          const hkSnap = await getDocs(query(collection(db, 'hkHackathons'), where('status', '==', 'approved'), limit(300)));
          const hackCount = hkSnap.size;
          let regTotal = 0;
          const clubSet = new Set();
          hkSnap.forEach((d) => {
            const data = d.data() || {};
            regTotal += Math.max(0, Number(data.regCount) || 0);
            const clubName = String(data.organiser?.org || data.hostName || data.brandName || data.college || '').trim().toLowerCase();
            if (clubName) clubSet.add(clubName);
          });
          stats.hackathons = Math.max(Number(stats.hackathons) || 0, hackCount);
          stats.students = Math.max(Number(stats.students) || 0, regTotal);
          stats.clubs = Math.max(Number(stats.clubs) || 0, clubSet.size);
        } catch {
          try {
            const hkCount = (await getCountFromServer(query(collection(db, 'hkHackathons'), where('status', '==', 'approved')))).data().count;
            if (typeof hkCount === 'number') stats.hackathons = Math.max(Number(stats.hackathons) || 0, hkCount);
          } catch {}
        }
      }
    }

    if (online && functions && (!stats.students || !stats.clubs || stats.resolvedIssues == null)) {
      try {
        const res = (await httpsCallable(functions, 'hkPublicStats')())?.data;
        if (res && typeof res === 'object') {
          Object.keys(res).forEach((k) => {
            if (typeof res[k] === 'number') stats[k] = typeof stats[k] === 'number' ? Math.max(stats[k], res[k]) : res[k];
          });
        }
      } catch {}
    }
  } finally {
    liveStatsState.settled = true;
    Object.assign(liveStatsState.data, stats);
    triggerStatsAnimation();
  }
}

initLiveStatsScrollTrigger();
if (!isFirebaseConfigured || !auth) {
  document.documentElement.dataset.firebaseReady = 'false';
  loadLandingStats();
  loadLandingEventPreview();
} else {
  document.documentElement.dataset.firebaseReady = 'true';
  onAuthStateChanged(auth, (user) => {
    if (user) {
      location.replace('home.html');
      return;
    }
    loadLandingStats();
    loadLandingEventPreview();
  });
}

// Working Newsletter Subscription Listener with real-time email validation and feedback
const nForm = document.getElementById('newsletterForm');
if (nForm) {
  const emailInput = document.getElementById('newsletterEmail');
  const msgDiv = document.getElementById('newsletterMsg');
  const subBtn = nForm.querySelector('button[type="submit"]');
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  if (emailInput && msgDiv) {
    emailInput.addEventListener('input', () => {
      const val = emailInput.value.trim();
      if (!val) {
        msgDiv.hidden = true;
        emailInput.style.borderColor = '';
      } else if (!emailRegex.test(val)) {
        msgDiv.hidden = false;
        msgDiv.style.color = 'var(--danger, #c44949)';
        msgDiv.textContent = 'Please enter a valid email address (e.g. name@college.edu)';
        emailInput.style.borderColor = 'var(--danger, #c44949)';
      } else {
        msgDiv.hidden = true;
        emailInput.style.borderColor = 'var(--success, #1f9d69)';
      }
    });
  }

  nForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = emailInput?.value?.trim();

    if (!email) {
      if (msgDiv) {
        msgDiv.hidden = false;
        msgDiv.style.color = 'var(--danger, #c44949)';
        msgDiv.textContent = 'Email address is required.';
      }
      return;
    }

    if (!emailRegex.test(email)) {
      if (msgDiv) {
        msgDiv.hidden = false;
        msgDiv.style.color = 'var(--danger, #c44949)';
        msgDiv.textContent = 'Please enter a valid email address before subscribing.';
      }
      toast('Please enter a valid email address', 'error');
      return;
    }

    if (subBtn) {
      subBtn.disabled = true;
      subBtn.dataset.origText = subBtn.innerHTML;
      subBtn.innerHTML = '<span class="btn-spinner"></span> Subscribing…';
    }

    if (msgDiv) {
      msgDiv.hidden = false;
      msgDiv.style.color = 'var(--text-muted, #71717a)';
      msgDiv.textContent = 'Subscribing your email…';
    }

    try {
      await subscribeNewsletter(email);
      if (msgDiv) {
        msgDiv.hidden = false;
        msgDiv.style.color = 'var(--success, #1f9d69)';
        msgDiv.textContent = '✓ Successfully subscribed to campus weekly updates!';
      }
      toast('Subscribed to campus newsletter!', 'success');
      if (emailInput) {
        emailInput.value = '';
        emailInput.style.borderColor = '';
      }
    } catch (err) {
      if (msgDiv) {
        msgDiv.hidden = false;
        msgDiv.style.color = 'var(--danger, #c44949)';
        msgDiv.textContent = err.message || 'Failed to subscribe. Please try again.';
      }
      toast(err.message || 'Subscription failed', 'error');
    } finally {
      if (subBtn) {
        subBtn.disabled = false;
        subBtn.innerHTML = subBtn.dataset.origText || 'Subscribe';
      }
    }
  });
}
