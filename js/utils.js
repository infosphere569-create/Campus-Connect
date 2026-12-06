export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export function escapeHtml(v = '') {
  return String(v).replace(/[&<>'"]/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;'
  }[c]));
}

const URL_RE = /(https?:\/\/[^\s<>"']+)/gi;
const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|avif)(\?[^\s<>"']*)?$/i;

export function linkifyHtml(text = '') {
  const escaped = escapeHtml(text);
  return escaped.replace(URL_RE, (url) => {
    if (IMAGE_EXT_RE.test(url)) {
      return `<a href="${url}" target="_blank" rel="noopener noreferrer"><img src="${url}" alt="Shared image" style="max-width:100%;max-height:220px;object-fit:cover;border-radius:12px;margin-top:6px;display:block"></a>`;
    }
    return `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`;
  });
}

export function formatDate(value) {
  const d = value?.toDate ? value.toDate() : new Date(value);
  return Number.isNaN(d.getTime())
    ? 'Just now'
    : new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(d);
}

export function formatDateTime(value) {
  const d = value?.toDate ? value.toDate() : new Date(value);
  return Number.isNaN(d.getTime())
    ? 'Just now'
    : new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
}

export function timeAgo(value) {
  const d = value?.toDate ? value.toDate() : new Date(value);
  const s = Math.floor((Date.now() - d.getTime()) / 1000);
  if (!Number.isFinite(s) || s < 0) return 'Just now';
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`;
  return formatDate(d);
}

export function initials(name = 'Campus Connect One') {
  return String(name || 'CC').trim().split(/\s+/).slice(0, 2).map((x) => x[0]?.toUpperCase()).join('') || 'CC';
}

export function slugify(value = '') {
  return String(value).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '').slice(0, 80);
}

export const COLLEGE_CATALOG = [
  { id: 'iit-delhi', name: 'Indian Institute of Technology Delhi', short: 'IIT Delhi' },
  { id: 'dtu-delhi', name: 'Delhi Technological University', short: 'DTU' },
  { id: 'nsut-delhi', name: 'Netaji Subhas University of Technology', short: 'NSUT' },
  { id: 'du-delhi', name: 'University of Delhi', short: 'Delhi University' },
  { id: 'iiit-delhi', name: 'Indraprastha Institute of Information Technology Delhi', short: 'IIIT Delhi' },
  { id: 'igdtuw-delhi', name: 'Indira Gandhi Delhi Technical University for Women', short: 'IGDTUW' },
  { id: 'jmi-delhi', name: 'Jamia Millia Islamia', short: 'JMI' },
  { id: 'aktu-nitra', name: 'Nitra Technical Campus, Ghaziabad', short: 'NTC' },
  { id: 'kiet-ghaziabad', name: 'KIET Group of Institutions', short: 'KIET' },
  { id: 'akgec-ghaziabad', name: 'Ajay Kumar Garg Engineering College', short: 'AKGEC' },
  { id: 'abes-ghaziabad', name: 'ABES Engineering College', short: 'ABES' },
  { id: 'jss-noida', name: 'JSS Academy of Technical Education, Noida', short: 'JSS Noida' },
  { id: 'jiit-noida', name: 'Jaypee Institute of Information Technology', short: 'JIIT Noida' },
  { id: 'amity-noida', name: 'Amity University Noida', short: 'Amity Noida' },
  { id: 'galgotias-gn', name: 'Galgotias University', short: 'Galgotias' },
  { id: 'bennett-gn', name: 'Bennett University', short: 'Bennett' },
  { id: 'sharda-gn', name: 'Sharda University', short: 'Sharda' },
  { id: 'iit-bombay', name: 'Indian Institute of Technology Bombay', short: 'IIT Bombay' },
  { id: 'vjti-mumbai', name: 'Veermata Jijabai Technological Institute', short: 'VJTI' },
  { id: 'coep-pune', name: 'COEP Technological University', short: 'COEP Pune' },
  { id: 'rvce-bengaluru', name: 'RV College of Engineering', short: 'RVCE' },
  { id: 'pes-bengaluru', name: 'PES University', short: 'PESU' },
  { id: 'bmsce-bengaluru', name: 'BMS College of Engineering', short: 'BMSCE' },
  { id: 'vit-vellore', name: 'Vellore Institute of Technology', short: 'VIT' },
  { id: 'srm-chennai', name: 'SRM Institute of Science and Technology', short: 'SRM' },
  { id: 'bits-pilani', name: 'Birla Institute of Technology and Science, Pilani', short: 'BITS Pilani' },
  { id: 'nit-trichy', name: 'National Institute of Technology Tiruchirappalli', short: 'NIT Trichy' },
  { id: 'nit-surathkal', name: 'National Institute of Technology Karnataka', short: 'NITK' },
  { id: 'thapar-patiala', name: 'Thapar Institute of Engineering and Technology', short: 'Thapar' },
  { id: 'manipal-mit', name: 'Manipal Institute of Technology', short: 'MIT Manipal' },
  { id: 'lpu-punjab', name: 'Lovely Professional University', short: 'LPU' },
  { id: 'chandigarh-univ', name: 'Chandigarh University', short: 'CU' }
];

export function normalizeInstitutionKey(name = '') {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeCollegeKey(name = '') {
  const clean = normalizeInstitutionKey(name);
  if (!clean) return '';
  const match = COLLEGE_CATALOG.find(
    (c) =>
      c.id === clean ||
      normalizeInstitutionKey(c.name) === clean ||
      normalizeInstitutionKey(c.short) === clean
  );
  return match ? match.id : slugify(clean);
}

export function resolveCanonicalCollege(input = '') {
  const clean = normalizeInstitutionKey(input);
  if (!clean) return { college: '', collegeKey: '', collegeId: '' };
  const match = COLLEGE_CATALOG.find(
    (c) =>
      c.id === clean ||
      normalizeInstitutionKey(c.name) === clean ||
      normalizeInstitutionKey(c.short) === clean
  );
  if (match) {
    return { college: match.name, collegeKey: match.id, collegeId: match.id };
  }
  const key = slugify(clean);
  return { college: String(input).trim(), collegeKey: key, collegeId: key };
}

export function isSameInstitution(collegeA, collegeB) {
  if (!collegeA || !collegeB) return false;
  const keyA = normalizeCollegeKey(collegeA);
  const keyB = normalizeCollegeKey(collegeB);
  return Boolean(keyA && keyB && keyA === keyB);
}

export function animatedCheckSvg(size = 26) {
  return `<svg class="cc-check-svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10" class="cc-check-circle"/><polyline points="8.5 12.5 11 15 16 9.5" class="cc-check-mark"/></svg>`;
}

export function toast(message, type = 'success', options = {}) {
  let wrap = $('.toast-wrap');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.className = 'toast-wrap';
    document.body.appendChild(wrap);
  }
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  const icon = type === 'error' ? 'circle-x' : type === 'warning' ? 'triangle-alert' : type === 'info' ? 'info' : 'check-circle-2';
  const duration = Math.max(2200, Number(options.duration || 4000));
  const actionHtml = options.actionLabel
    ? `<button type="button" class="btn sm ghost toast-act">${escapeHtml(options.actionLabel)}</button>`
    : '';
  el.innerHTML = `<i data-lucide="${icon}"></i><span class="toast-msg">${escapeHtml(message)}</span>${actionHtml}<span class="toast-progress" style="animation-duration:${duration}ms"></span>`;
  wrap.appendChild(el);
  window.lucide?.createIcons({ root: el });

  const remove = () => {
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 260);
  };

  if (options.actionLabel && typeof options.onAction === 'function') {
    el.querySelector('.toast-act')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      options.onAction();
      remove();
    });
  }

  el.addEventListener('click', remove);
  setTimeout(remove, duration);
  return el;
}

export function showModal(title, content, options = {}) {
  const back = document.createElement('div');
  back.className = 'modal-backdrop';
  back.innerHTML = `<section class="modal ${options.wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-drag-handle" aria-hidden="true"></div><div class="modal-head"><div><h3 id="modal-title">${escapeHtml(title)}</h3>${options.subtitle ? `<div class="small muted">${escapeHtml(options.subtitle)}</div>` : ''}</div><button class="btn icon ghost" data-close aria-label="Close"><i data-lucide="x"></i></button></div><div>${content}</div></section>`;
  document.body.appendChild(back);
  window.lucide?.createIcons({ root: back });
  const close = () => back.remove();
  back.addEventListener('click', (e) => {
    if (e.target === back || e.target.closest('[data-close]')) close();
  });
  const onKey = (e) => {
    if (e.key === 'Escape' && document.body.contains(back)) {
      close();
      document.removeEventListener('keydown', onKey);
    }
  };
  document.addEventListener('keydown', onKey);
  return back;
}

export function getQuery(name) {
  return new URLSearchParams(location.search).get(name);
}

export function setPageMeta(title, description = 'Campus Connect One — Your Campus. Your Community.') {
  document.title = title;
  const m = document.querySelector('meta[name="description"]');
  if (m) m.content = description;
}

export function renderServiceUnavailable(title = 'Service unavailable', message = 'The platform service is temporarily unavailable. Please try again shortly.') {
  if (typeof document === 'undefined') return;
  const target = document.querySelector('[data-app-main]') || document.querySelector('main') || document.body;
  if (!target) return;
  target.innerHTML = `<section class="container" style="min-height:70vh;display:grid;place-items:center;padding:32px 16px">
    <div class="card empty" style="max-width:440px;width:100%;text-align:center">
      <i data-lucide="wifi-off"></i>
      <h1 style="font-size:1.35rem;margin:8px 0 6px">${escapeHtml(title)}</h1>
      <p class="muted" style="margin-bottom:16px">${escapeHtml(message)}</p>
      <button type="button" class="btn primary sm" onclick="location.reload()"><i data-lucide="refresh-cw"></i>Retry</button>
    </div>
  </section>`;
  window.lucide?.createIcons({ root: target });
}

export function showGlobalProgress(pct) {
  let bar = document.getElementById('globalProgressBar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'globalProgressBar';
    document.body.prepend(bar);
  }
  bar.style.width = pct + '%';
  bar.style.opacity = '1';
  if (pct >= 100) {
    setTimeout(() => {
      bar.style.opacity = '0';
      setTimeout(() => { bar.style.width = '0%'; }, 300);
    }, 400);
  }
}

document.addEventListener('click', async (e) => {
  const copyBtn = e.target.closest('[data-copy]');
  if (copyBtn) {
    const text = copyBtn.dataset.copy;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied to clipboard', 'success');
      const icon = copyBtn.querySelector('i');
      if (icon) {
        const orig = icon.getAttribute('data-lucide');
        icon.setAttribute('data-lucide', 'check');
        window.lucide?.createIcons({ root: copyBtn });
        setTimeout(() => {
          icon.setAttribute('data-lucide', orig);
          window.lucide?.createIcons({ root: copyBtn });
        }, 2000);
      }
    } catch {
      toast('Failed to copy', 'error');
    }
  }
});

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => showGlobalProgress(100));
} else {
  showGlobalProgress(100);
}
