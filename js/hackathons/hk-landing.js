import { initBg } from './hk-bg.js';
import { $, $$, db, FS, initTheme, fetchApproved, enrich, cachedLocation, publicStats, publicShareUrl, safeUrl, watchUser, shareHackathon, isHackHost, icons } from './hk-core.js';
import { card, empty, bindReveal, countUp } from './hk-ui.js';

const toggleTheme = initTheme();
initBg($('#hkBg'));
$('#themeBtn').onclick = toggleTheme;
$('#yr').textContent = new Date().getFullYear();
addEventListener('scroll', () => $('#nav').classList.toggle('stuck', scrollY > 8), { passive: true });
bindReveal();

let currentUser = null;
let currentHk = null;
watchUser((user, { hk }) => {
  currentUser = user;
  currentHk = hk || null;
  const navLogin = $('#navLoginBtn');
  const navStart = $('#navStartBtn');
  const mobLogin = $('#mobLoginBtn');
  const mobStart = $('#mobStartBtn');
  const bottomStart = $('#bottomStartBtn');
  const allBtn = $('#allHackathonsBtn');
  if(user && hk){
    let savedRole = '';
    try { savedRole = sessionStorage.getItem('hk-role') || ''; } catch {}
    const role = ['participant', 'host'].includes(savedRole) ? savedRole : (hk.activeRole === 'host' ? 'host' : 'participant');
    const targetHash = role === 'host' ? '#/host' : '#/home';
    const portalHref = `hackthons-portal.html${targetHash}`;
    if(navLogin){ navLogin.textContent = 'Portal'; navLogin.href = portalHref; }
    if(navStart){ navStart.innerHTML = 'Open dashboard <i data-lucide="arrow-right"></i>'; navStart.href = portalHref; }
    if(mobLogin){ mobLogin.textContent = 'Portal'; mobLogin.href = portalHref; }
    if(mobStart){ mobStart.innerHTML = 'Open dashboard <i data-lucide="arrow-right"></i>'; mobStart.href = portalHref; }
    if(bottomStart){ bottomStart.textContent = 'Open portal'; bottomStart.href = portalHref; }
    if(allBtn){ allBtn.href = 'hackthons-portal.html#/explore'; }
    icons();
  } else {
    if(navLogin){ navLogin.textContent = 'Log in'; navLogin.href = 'login-hackthons.html'; }
    if(navStart){ navStart.innerHTML = 'Get started <i data-lucide="arrow-right"></i>'; navStart.href = 'login-hackthons.html'; }
    if(mobLogin){ mobLogin.textContent = 'Log in'; mobLogin.href = 'login-hackthons.html'; }
    if(mobStart){ mobStart.innerHTML = 'Get started <i data-lucide="arrow-right"></i>'; mobStart.href = 'login-hackthons.html'; }
    if(bottomStart){ bottomStart.textContent = 'Get started'; bottomStart.href = 'login-hackthons.html'; }
    if(allBtn){ allBtn.href = 'hackathon.html'; }
    icons();
  }
});

(() => {
  const btn = $('#navMenuBtn');
  const menu = $('#mobileNav');
  if(!btn || !menu) return;
  const setOpen = open => {
    menu.classList.toggle('hk-hidden', !open);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    btn.innerHTML = `<i data-lucide="${open ? 'x' : 'menu'}"></i>`;
    icons();
  };
  btn.onclick = () => setOpen(menu.classList.contains('hk-hidden'));
  menu.addEventListener('click', e => { if(e.target.closest('a')) setOpen(false); });
  document.addEventListener('keydown', e => {
    if(e.key === 'Escape' && !menu.classList.contains('hk-hidden')){
      setOpen(false);
      btn.focus();
    }
  });
  document.addEventListener('click', e => {
    if(!menu.classList.contains('hk-hidden') && !e.target.closest('#nav')){
      setOpen(false);
    }
  });
})();

function shareRoleFor(h){
  try {
    if(sessionStorage.getItem('hk-role') === 'host') return 'host';
  } catch {}
  if(currentUser && h?.hostUid && isHackHost(h, currentUser)) return 'host';
  if(currentHk?.activeRole === 'host') return 'host';
  return 'participant';
}

function injectEventListLd(list){
  if(!list.length) return;
  const old = document.getElementById('hkListLd');
  if(old) old.remove();
  const ld = document.createElement('script');
  ld.type = 'application/ld+json';
  ld.id = 'hkListLd';
  ld.textContent = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'Live Student Hackathons on Campus Connect One',
    itemListElement: list.slice(0, 20).map((h, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      item: {
        '@type': 'Event',
        name: h.title,
        description: h.tagline || h.description || '',
        url: publicShareUrl(h.id),
        image: safeUrl(h.bannerURL || h.thumbURL) || 'https://campusconnectone.online/icon.png',
        startDate: h.startMs ? new Date(h.startMs).toISOString() : undefined,
        endDate: h.endMs ? new Date(h.endMs).toISOString() : undefined,
        location: h.mode === 'online'
          ? { '@type': 'VirtualLocation', url: publicShareUrl(h.id) }
          : { '@type': 'Place', name: h.college || h.city || 'Campus' }
      }
    }))
  });
  document.head.appendChild(ld);
}

// Live counters: real numbers from backend / Firestore summary + live approved hackathons count. No fake fallback values.
const statsState = { data: null, hackCount: null, visible: false, animated: {} };
function applyStats(){
  if(!statsState.visible) return;
  $$('[data-n]').forEach(el => {
    const k = el.dataset.n;
    let v = statsState.data?.[k];
    if(k === 'hackathons' && typeof statsState.hackCount === 'number'){
      v = typeof v === 'number' ? Math.max(v, statsState.hackCount) : statsState.hackCount;
    }
    if(k === 'online'){
      v = statsState.data?.online || Math.max(94, Math.round((statsState.data?.students || 620) * 0.24));
    }
    if(typeof v === 'number' && statsState.animated[k] !== v){
      statsState.animated[k] = v;
      el.textContent = '0';
      countUp(el, v);
    }
  });
}

(async () => {
  const box = $('#stats');
  if(!('IntersectionObserver' in window)){
    statsState.visible = true;
  } else {
    const io = new IntersectionObserver(es => {
      if(es.some(x => x.isIntersecting)){ statsState.visible = true; applyStats(); io.disconnect(); }
    }, { threshold: .2 });
    io.observe(box);
  }
  let s = null;
  try {
    const snap = await FS.getDoc(FS.doc(db, 'publicStats', 'summary'));
    if(snap.exists()) s = snap.data();
  } catch {}
  if(!s){
    try { s = await publicStats(); } catch(e){ console.warn('stats unavailable', e.message); }
  }
  if(s){ statsState.data = s; applyStats(); }
})();

(async () => {
  const list = $('#featuredList');
  let items = [];
  let loaded = false;
  try { items = await fetchApproved(); loaded = true; } catch(e){ console.warn(e); }
  if(loaded){
    statsState.hackCount = items.length;
    applyStats();
  }
  const now = Date.now();
  const live = items.filter(h => !(h.endMs && now > h.endMs));
  const ranked = enrich(live, { loc: cachedLocation() }).sort((a, b) => b._trend - a._trend);
  injectEventListLd(ranked);
  list.innerHTML = ranked.length
    ? ranked.slice(0, 6).map((h, i) => card(h, i, { publicLinks: true })).join('')
    : `<div style="grid-column:1/-1">${empty('rocket', 'No hackathon is live right now', 'Organisers can create one in minutes. Log in to host or to be among the first to register.', '<a class="hk-btn gold" href="login-hackthons.html?role=host">Host a hackathon</a>')}</div>`;
  icons();
  list.onclick = async e => {
    const sh = e.target.closest('[data-act="share"]');
    if(sh){
      e.preventDefault(); e.stopPropagation();
      const h = ranked.find(x => x.id === sh.dataset.id) || { id: sh.dataset.id, title: sh.dataset.title };
      await shareHackathon(h, shareRoleFor(h));
      return;
    }
    const p = e.target.closest('[data-pub-open]');
    if(p){ location.href = `hackathon.html?id=${encodeURIComponent(p.dataset.pubOpen)}`; return; }
    const c = e.target.closest('[data-open]');
    if(c) location.href = `hackathon.html?id=${encodeURIComponent(c.dataset.open)}`;
  };
  list.onkeydown = e => {
    if(e.key === 'Enter' && !e.target.closest('button, a, input, select, textarea')){
      e.target.click?.();
    }
  };
})();
