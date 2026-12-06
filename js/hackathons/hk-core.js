// Core helpers shared by every Hackathons page: auth, geo, ranking, Firestore data layer.
import { auth, db, storage, functions } from '../firebase.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-functions.js';
import { onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js';
import * as FS from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';
import { ref as sRef, uploadBytes, getDownloadURL } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-storage.js';
import { ensureProfile } from '../auth.js';
import { isSameInstitution } from '../utils.js';

export { auth, db, FS, isSameInstitution };

export const COURSES = ['B.Tech / B.E.', 'BCA', 'B.Sc', 'B.Com', 'BBA', 'B.A.', 'M.Tech / M.E.', 'MCA', 'M.Sc', 'MBA', 'Diploma', 'Class 11-12', 'Other'];
export const YEARS = ['1st year', '2nd year', '3rd year', '4th year', '5th year', 'Final year', 'Passed out'];

export async function checkBannedEmail(email){
  const em = String(email || '').trim().toLowerCase();
  if(!em) return null;
  try {
    const s = await FS.getDoc(FS.doc(db, 'hkBannedEmails', em));
    if(s.exists() && s.data()?.banned) return { email: em, ...s.data() };
  } catch {}
  return null;
}

/* ---------------- tiny DOM / format helpers ---------------- */
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (v = '') => String(v ?? '').replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
export const icons = () => window.lucide?.createIcons?.();
export function safeUrl(u = ''){
  const s = String(u || '').trim();
  return /^(https?:\/\/|data:image\/(png|jpe?g|webp|gif);base64,)/i.test(s) ? s : '';
}
export const money = n => '₹' + Number(n || 0).toLocaleString('en-IN');
export function toMs(v){
  if(!v) return 0;
  if(typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : 0;
  if(typeof v === 'object'){
    if(typeof v.toMillis === 'function'){
      const n = v.toMillis();
      return Number.isFinite(n) && n > 0 ? n : 0;
    }
    if(typeof v.seconds === 'number'){
      const n = v.seconds * 1000 + Math.round((v.nanoseconds || 0) / 1e6);
      return Number.isFinite(n) && n > 0 ? n : 0;
    }
    if(v instanceof Date){
      const n = v.getTime();
      return Number.isFinite(n) && n > 0 ? n : 0;
    }
  }
  if(typeof v === 'string'){
    const num = Number(v);
    if(Number.isFinite(num) && num > 0) return num;
    const p = Date.parse(v);
    return Number.isFinite(p) && p > 0 ? p : 0;
  }
  return 0;
}
export const fmtDate = ms => { const n = toMs(ms); if(!n) return '—'; try { return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(n)); } catch { return '—'; } };
export const fmtDT = ms => { const n = toMs(ms); if(!n) return '—'; try { return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(n)); } catch { return '—'; } };
export const fmtSec = ms => { const n = toMs(ms); if(!n) return '—'; try { return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(n)); } catch { return '—'; } };
export function dateRange(a, b){
  const ma = toMs(a), mb = toMs(b);
  if(!ma) return 'Dates TBA';
  try {
    const f = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' });
    const sa = f.format(new Date(ma));
    if(!mb) return sa;
    const sb = f.format(new Date(mb));
    return sa === sb ? sa : `${sa} – ${sb}`;
  } catch { return 'Dates TBA'; }
}
export function ago(ms){
  const n = toMs(ms);
  if(!n) return 'just now';
  const s = Math.floor((Date.now() - n) / 1000);
  if(!Number.isFinite(s) || s < 0) return 'just now';
  if(s < 60) return 'just now'; if(s < 3600) return `${Math.floor(s / 60)}m ago`;
  if(s < 86400) return `${Math.floor(s / 3600)}h ago`; if(s < 604800) return `${Math.floor(s / 86400)}d ago`;
  return fmtDate(n);
}
export const toLocalInput = ms => { const n = toMs(ms); if(!n) return ''; const d = new Date(n); if(Number.isNaN(d.getTime())) return ''; const p = x => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
export const fromLocalInput = v => { if(!v) return 0; const ms = new Date(v).getTime(); return Number.isFinite(ms) && ms > 0 ? Math.round(ms) : 0; };
export function normalizeSubmissionConfig(sub){
  if(!sub || typeof sub !== 'object') return { open: true, deadlineMs: 0, instructions: '', customFields: [] };
  const rawDl = Number(sub.deadlineMs);
  return {
    ...sub,
    open: sub.open !== false,
    deadlineMs: Number.isFinite(rawDl) && rawDl > 0 ? Math.round(rawDl) : 0,
    instructions: String(sub.instructions || '').trim(),
    customFields: Array.isArray(sub.customFields) ? sub.customFields.filter(Boolean) : []
  };
}
export const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

export function toast(msg, type = 'success'){
  let wrap = $('.hk-toasts');
  if(!wrap){ wrap = document.createElement('div'); wrap.className = 'hk-toasts'; wrap.setAttribute('aria-live', 'polite'); document.body.appendChild(wrap); }
  const el = document.createElement('div');
  el.className = `hk-toast ${type}`;
  el.innerHTML = `<i data-lucide="${type === 'error' ? 'circle-alert' : type === 'info' ? 'info' : 'circle-check'}"></i><span>${esc(msg)}</span>`;
  wrap.appendChild(el); icons();
  const kill = () => { el.classList.add('out'); setTimeout(() => el.remove(), 300); };
  el.onclick = kill; setTimeout(kill, 4200);
}

export function modal(title, html, { wide = false, onMount } = {}){
  const b = document.createElement('div');
  b.className = 'hk-modal-b';
  b.innerHTML = `<div class="hk-modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="hk-modal-h"><h3>${esc(title)}</h3><button class="hk-btn icon ghost" data-x aria-label="Close"><i data-lucide="x"></i></button></div><div data-body>${html}</div></div>`;
  const close = () => { b.remove(); document.body.style.overflow = document.querySelector('.hk-modal-b') ? 'hidden' : ''; document.removeEventListener('keydown', esc_); };
  const esc_ = e => {
    const all = document.querySelectorAll('.hk-modal-b');
    if(e.key === 'Escape' && all[all.length - 1] === b) close();
  };
  b.addEventListener('mousedown', e => { if(e.target === b) close(); });
  b.querySelector('[data-x]').onclick = close;
  document.addEventListener('keydown', esc_);
  document.body.appendChild(b); document.body.style.overflow = 'hidden'; icons();
  onMount?.(b, close);
  return { el: b, close };
}

export function confirmModal(title, message, { confirmText = 'Confirm', cancelText = 'Cancel', tone = 'primary', icon = 'triangle-alert' } = {}){
  return new Promise(resolve => {
    let settled = false;
    const finish = val => {
      if(settled) return;
      settled = true;
      resolve(val);
    };
    const icColor = tone === 'danger' ? 'var(--hk-bad)' : tone === 'gold' ? 'var(--hk-gold)' : 'var(--hk-p)';
    const b = document.createElement('div');
    b.className = 'hk-modal-b';
    b.innerHTML = `<div class="hk-modal" role="alertdialog" aria-modal="true" aria-label="${esc(title)}" style="max-width:460px">
      <div class="hk-modal-h">
        <h3 style="display:flex;align-items:center;gap:10px"><i data-lucide="${esc(icon)}" style="color:${icColor};flex:none"></i><span>${esc(title)}</span></h3>
        <button type="button" class="hk-btn icon ghost" data-x aria-label="Close"><i data-lucide="x"></i></button>
      </div>
      <div data-body class="hk-stack" style="gap:16px">
        <p class="hk-sm" style="margin:0;line-height:1.6;color:var(--hk-muted)">${esc(message)}</p>
        <div style="display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap">
          <button type="button" class="hk-btn ghost" data-cancel>${esc(cancelText)}</button>
          <button type="button" class="hk-btn ${esc(tone)}" data-ok>${esc(confirmText)}</button>
        </div>
      </div>
    </div>`;
    const close = val => {
      b.remove();
      document.body.style.overflow = document.querySelector('.hk-modal-b') ? 'hidden' : '';
      document.removeEventListener('keydown', onKey);
      finish(val);
    };
    const onKey = e => {
      const all = document.querySelectorAll('.hk-modal-b');
      if(e.key === 'Escape' && all[all.length - 1] === b) close(false);
    };
    b.addEventListener('mousedown', e => { if(e.target === b) close(false); });
    b.querySelector('[data-x]').onclick = () => close(false);
    b.querySelector('[data-cancel]').onclick = () => close(false);
    b.querySelector('[data-ok]').onclick = () => close(true);
    document.addEventListener('keydown', onKey);
    document.body.appendChild(b);
    document.body.style.overflow = 'hidden';
    icons();
    b.querySelector('[data-ok]')?.focus?.();
  });
}

export function csv(filename, rows){
  const q = v => {
    if(typeof v === 'number') return `"${Number.isFinite(v) ? v : ''}"`;
    let s = String(v ?? '');
    if(/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const blob = new Blob(['\uFEFF' + rows.map(r => r.map(q).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

/* ---------------- theme (shares the main site's key) ---------------- */
export function initTheme(){
  const apply = () => {
    const v = localStorage.getItem('cc-theme') || 'system';
    const t = v === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : v;
    document.documentElement.dataset.theme = t;
    const mc = document.querySelector('meta[name="theme-color"]');
    if(mc) mc.setAttribute('content', t === 'dark' ? '#070a09' : '#f6f8f5');
  };
  apply(); matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', apply);
  return () => {
    const cur = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('cc-theme', cur); apply();
  };
}

/* ---------------- auth + profiles ---------------- */
export const isStaff = site => ['platformAdmin', 'moderator'].includes(site?.role);
export const isAdminUser = site => site?.role === 'platformAdmin';

async function safeGetDoc(ref){
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    try { return await FS.getDocFromCache(ref); } catch {}
  }
  try { return await FS.getDoc(ref); }
  catch (e) {
    try { return await FS.getDocFromCache(ref); } catch {}
    throw e;
  }
}
async function safeGetDocs(q){
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    try { return await FS.getDocsFromCache(q); } catch {}
  }
  try { return await FS.getDocs(q); }
  catch (e) {
    try { return await FS.getDocsFromCache(q); } catch {}
    throw e;
  }
}
async function freshGetDoc(ref){
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    try { return await FS.getDocFromCache(ref); } catch {}
  }
  try {
    if (typeof FS.getDocFromServer === 'function') return await FS.getDocFromServer(ref);
    return await FS.getDoc(ref);
  } catch {
    return safeGetDoc(ref);
  }
}
async function freshGetDocs(q){
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    try { return await FS.getDocsFromCache(q); } catch {}
  }
  try {
    if (typeof FS.getDocsFromServer === 'function') return await FS.getDocsFromServer(q);
    return await FS.getDocs(q);
  } catch {
    return safeGetDocs(q);
  }
}

/* ---------------- Hashed Gmail Directory (no raw email/phone exposed) ---------------- */
export async function hashEmail(email = ''){
  const clean = String(email || '').trim().toLowerCase();
  if(!clean || !clean.includes('@')) return '';
  try {
    if(globalThis.crypto?.subtle){
      const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(clean));
      return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {}
  let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
  for(let i = 0; i < clean.length; i++){
    const c = clean.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ (c + i), 2654435761);
  }
  return `fb_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export async function syncEmailDirectoryEntry(user, profile = {}){
  const email = String(user?.email || profile?.email || '').trim().toLowerCase();
  if(!user?.uid || !email || !email.includes('@')) return;
  try {
    const emailHash = await hashEmail(email);
    if(!emailHash) return;
    const payload = { emailHash, uid: user.uid, updatedAtMs: Date.now() };
    const dn = String(profile?.displayName || user?.displayName || '').trim();
    if(dn) payload.displayName = dn.slice(0, 80);
    if(profile?.college != null && String(profile.college).trim()) payload.college = String(profile.college).trim().slice(0, 120);
    if(profile?.course != null && String(profile.course).trim()) payload.course = String(profile.course).trim().slice(0, 60);
    if(profile?.year != null && String(profile.year).trim()) payload.year = String(profile.year).trim().slice(0, 40);
    if(profile?.city != null && String(profile.city).trim()) payload.city = String(profile.city).trim().slice(0, 60);
    await FS.setDoc(FS.doc(db, 'hkEmailDirectory', emailHash), payload, { merge: true });
  } catch {}
}

export async function lookupProfileByEmail(email){
  const clean = String(email || '').trim().toLowerCase();
  if(!/^\S+@\S+\.\S+$/.test(clean)) return null;
  try {
    const emailHash = await hashEmail(clean);
    if(!emailHash) return null;
    const snap = await FS.getDoc(FS.doc(db, 'hkEmailDirectory', emailHash));
    return snap.exists() ? { id: snap.id, ...snap.data() } : null;
  } catch { return null; }
}

// cb(user|null, { site, hk })  — site = main-site users/{uid} doc, hk = hkProfiles/{uid} doc
export function watchUser(cb){
  return onAuthStateChanged(auth, async user => {
    if(!user) return cb(null, {});
    let site = null, hk = null;
    try { site = await ensureProfile(user); } catch(e){ console.warn('site profile', e); }
    try { const s = await safeGetDoc(FS.doc(db, 'hkProfiles', user.uid)); hk = s.exists() ? { uid: user.uid, ...s.data() } : null; } catch(e){ console.warn('hk profile', e); }
    if(user && (hk || site)) syncEmailDirectoryEntry(user, { ...(site || {}), ...(hk || {}) });
    cb(user, { site, hk });
  });
}

export async function refreshHkProfile(uid){
  if(!uid) return null;
  try {
    const s = await freshGetDoc(FS.doc(db, 'hkProfiles', uid));
    return s.exists() ? { uid: s.id, ...s.data() } : null;
  } catch { return null; }
}

export function isTrustedHost(hk = {}){
  if(!hk || hk.hostBlocked || hk.banned) return false;
  if(hk.hostAutoApprove === true) return true;
  if(hk.hostAutoApprove === false) return false;
  return !!hk.hostVerified;
}

export function resolvePublishStatus(h = {}, hk = {}, isStaffUser = false){
  const blocked = !!(hk?.hostBlocked || hk?.banned) && !isStaffUser;
  if(blocked) return { status: 'pending', direct: false, isLiveEdit: false, blocked: true };
  if(['rejected', 'changes_requested'].includes(h.status)){
    return { status: 'pending', direct: false, isLiveEdit: false, blocked: false };
  }
  if(h.status === 'approved'){
    return { status: 'approved', direct: true, isLiveEdit: true, blocked: false };
  }
  const trusted = isStaffUser || isTrustedHost(hk);
  return { status: trusted ? 'approved' : 'pending', direct: trusted, isLiveEdit: false, blocked: false };
}

export async function ensureHkProfile(user, site, role, extra = {}){
  const rf = FS.doc(db, 'hkProfiles', user.uid);
  const snap = await safeGetDoc(rf);
  if(!snap.exists()){
    const data = {
      uid: user.uid, displayName: extra.displayName || user.displayName || site?.displayName || '', email: user.email || '',
      photoURL: user.photoURL || site?.photoURL || '', college: extra.college || site?.college || '', city: extra.city || '',
      course: site?.course || '', branch: site?.branch || '', year: site?.year || '', bio: site?.bio || '',
      github: site?.githubURL || '', linkedin: site?.linkedinURL || '', portfolio: site?.websiteURL || '',
      phone: '', org: '', roles: [role], activeRole: role, hostVerified: false, hostAutoApprove: false, hostBlocked: false, onboarded: false, hostOnboarded: false,
      createdAtMs: Date.now(), createdAt: FS.serverTimestamp(), updatedAt: FS.serverTimestamp()
    };
    await FS.setDoc(rf, data);
    syncEmailDirectoryEntry(user, data);
    return data;
  }
  const cur = snap.data();
  const roles = [...new Set([...(cur.roles || []), role])];
  await FS.updateDoc(rf, { roles, activeRole: role, updatedAt: FS.serverTimestamp() });
  const merged = { uid: user.uid, ...cur, roles, activeRole: role };
  syncEmailDirectoryEntry(user, merged);
  return merged;
}
export async function updateHkProfile(uid, patch){
  await FS.updateDoc(FS.doc(db, 'hkProfiles', uid), { ...patch, updatedAt: FS.serverTimestamp() });
  if(auth.currentUser?.uid === uid) syncEmailDirectoryEntry(auth.currentUser, patch);
}
export async function fetchParticipantProfile(uid){
  if(!uid) return null;
  try {
    const s = await safeGetDoc(FS.doc(db, 'hkProfiles', uid));
    return s.exists() ? { uid: s.id, ...s.data() } : null;
  } catch { return null; }
}

/* ---------------- geo ---------------- */
export const CITIES = {
  'Delhi':[28.6139,77.2090,'Delhi'],'Noida':[28.5355,77.3910,'Uttar Pradesh'],'Gurugram':[28.4595,77.0266,'Haryana'],'Ghaziabad':[28.6692,77.4538,'Uttar Pradesh'],
  'Mumbai':[19.0760,72.8777,'Maharashtra'],'Pune':[18.5204,73.8567,'Maharashtra'],'Nagpur':[21.1458,79.0882,'Maharashtra'],'Nashik':[19.9975,73.7898,'Maharashtra'],
  'Bengaluru':[12.9716,77.5946,'Karnataka'],'Mysuru':[12.2958,76.6394,'Karnataka'],'Hyderabad':[17.3850,78.4867,'Telangana'],'Warangal':[17.9689,79.5941,'Telangana'],
  'Chennai':[13.0827,80.2707,'Tamil Nadu'],'Coimbatore':[11.0168,76.9558,'Tamil Nadu'],'Madurai':[9.9252,78.1198,'Tamil Nadu'],'Kochi':[9.9312,76.2673,'Kerala'],'Thiruvananthapuram':[8.5241,76.9366,'Kerala'],
  'Kolkata':[22.5726,88.3639,'West Bengal'],'Durgapur':[23.5204,87.3119,'West Bengal'],'Bhubaneswar':[20.2961,85.8245,'Odisha'],'Guwahati':[26.1445,91.7362,'Assam'],
  'Patna':[25.5941,85.1376,'Bihar'],'Ranchi':[23.3441,85.3096,'Jharkhand'],'Lucknow':[26.8467,80.9462,'Uttar Pradesh'],'Kanpur':[26.4499,80.3319,'Uttar Pradesh'],
  'Prayagraj':[25.4358,81.8463,'Uttar Pradesh'],'Varanasi':[25.3176,82.9739,'Uttar Pradesh'],'Agra':[27.1767,78.0081,'Uttar Pradesh'],'Meerut':[28.9845,77.7064,'Uttar Pradesh'],'Gorakhpur':[26.7606,83.3732,'Uttar Pradesh'],
  'Jaipur':[26.9124,75.7873,'Rajasthan'],'Kota':[25.2138,75.8648,'Rajasthan'],'Jodhpur':[26.2389,73.0243,'Rajasthan'],'Udaipur':[24.5854,73.7125,'Rajasthan'],
  'Ahmedabad':[23.0225,72.5714,'Gujarat'],'Surat':[21.1702,72.8311,'Gujarat'],'Vadodara':[22.3072,73.1812,'Gujarat'],'Indore':[22.7196,75.8577,'Madhya Pradesh'],'Bhopal':[23.2599,77.4126,'Madhya Pradesh'],
  'Chandigarh':[30.7333,76.7794,'Chandigarh'],'Ludhiana':[30.9010,75.8573,'Punjab'],'Amritsar':[31.6340,74.8723,'Punjab'],'Dehradun':[30.3165,78.0322,'Uttarakhand'],'Roorkee':[29.8543,77.8880,'Uttarakhand'],
  'Raipur':[21.2514,81.6296,'Chhattisgarh'],'Visakhapatnam':[17.6868,83.2185,'Andhra Pradesh'],'Vijayawada':[16.5062,80.6480,'Andhra Pradesh'],'Goa':[15.4909,73.8278,'Goa'],'Srinagar':[34.0837,74.7973,'Jammu & Kashmir'],'Jammu':[32.7266,74.8570,'Jammu & Kashmir']
};
export function findCity(name = ''){
  const n = String(name).trim().toLowerCase(); if(!n) return null;
  const k = Object.keys(CITIES).find(c => c.toLowerCase() === n)
    || (n.length >= 4 ? Object.keys(CITIES).find(c => n.includes(c.toLowerCase()) || c.toLowerCase().includes(n)) : undefined);
  return k ? { city: k, lat: CITIES[k][0], lng: CITIES[k][1], state: CITIES[k][2] } : null;
}
export function haversine(a, b){
  if(!a || !b || a.lat == null || b.lat == null || a.lng == null || b.lng == null) return null;
  const R = 6371, rad = x => x * Math.PI / 180, dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
export const fmtKm = d => d == null ? '' : d < 1 ? '<1 km' : d < 100 ? `${d.toFixed(d < 10 ? 1 : 0)} km` : `${Math.round(d)} km`;
function nearestKnownCity(p){
  let best = null, bd = 1e9;
  for(const [c, v] of Object.entries(CITIES)){ const d = haversine(p, { lat: v[0], lng: v[1] }); if(d < bd){ bd = d; best = c; } }
  return bd < 90 ? { city: best, state: CITIES[best][2] } : null;
}
async function reverseGeocode(p){
  const ac = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ac ? setTimeout(() => ac.abort(), 4000) : 0;
  try {
    const r = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${p.lat}&longitude=${p.lng}&localityLanguage=en`, { signal: ac?.signal });
    if(r.ok){ const j = await r.json(); const city = j.city || j.locality || ''; if(city) return { city, state: j.principalSubdivision || '' }; }
  } catch {} finally { if(timer) clearTimeout(timer); }
  return nearestKnownCity(p) || { city: 'Your area', state: '' };
}
export async function forwardGeocode(q){
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=in&q=${encodeURIComponent(q)}`, { headers: { Accept: 'application/json' } });
    if(r.ok){ const j = await r.json(); if(j[0]) return { lat: +j[0].lat, lng: +j[0].lon, label: j[0].display_name }; }
  } catch {}
  return null;
}
const GEO_KEY = 'hk-geo';
export function cachedLocation(){
  try { const g = JSON.parse(localStorage.getItem(GEO_KEY) || 'null'); return g && g.lat != null ? g : null; } catch { return null; }
}
export function saveLocation(g){ try { localStorage.setItem(GEO_KEY, JSON.stringify({ ...g, ts: Date.now() })); } catch {} return g; }

/* ---------------- Navigator API permission handlers (camera & geolocation) ---------------- */
export function isInEmbeddedFrame(){
  try { return window.self !== window.top; } catch { return true; }
}
export function isFeaturePolicyAllowed(feature){
  try {
    const pol = document.permissionsPolicy || document.featurePolicy;
    if(pol && typeof pol.allowsFeature === 'function'){
      return pol.allowsFeature(feature) !== false;
    }
  } catch {}
  return true;
}
export async function queryPermissionState(name){
  if(typeof window !== 'undefined' && window.isSecureContext === false) return 'insecure';
  if(!isFeaturePolicyAllowed(name)) return 'policy-blocked';
  if(typeof navigator === 'undefined' || !navigator.permissions?.query) return 'unsupported';
  try {
    const status = await navigator.permissions.query({ name });
    return status?.state || 'unsupported';
  } catch {
    return 'unsupported';
  }
}
export function watchPermissionState(name, onChange){
  let active = true;
  let permStatus = null;
  if(typeof window !== 'undefined' && window.isSecureContext === false){
    onChange?.('insecure');
    return () => { active = false; };
  }
  if(!isFeaturePolicyAllowed(name)){
    onChange?.('policy-blocked');
    return () => { active = false; };
  }
  if(typeof navigator !== 'undefined' && navigator.permissions?.query){
    navigator.permissions.query({ name }).then(status => {
      if(!active) return;
      permStatus = status;
      onChange?.(status.state, status);
      status.onchange = () => { if(active) onChange?.(status.state, status); };
    }).catch(() => { if(active) onChange?.('unsupported'); });
  } else {
    onChange?.('unsupported');
  }
  return () => {
    active = false;
    if(permStatus) try { permStatus.onchange = null; } catch {}
  };
}
function makePermError(message, extra = {}){
  const err = new Error(message);
  Object.assign(err, extra);
  return err;
}
export function requestCameraPermission({ facingMode = 'environment' } = {}){
  if(typeof window !== 'undefined' && window.isSecureContext === false){
    return Promise.reject(makePermError('Camera requires HTTPS on this device.', { permissionDenied: true, insecure: true }));
  }
  if(!isFeaturePolicyAllowed('camera')){
    return Promise.reject(makePermError('Camera is blocked by the embedded view policy. Open this page directly in your mobile browser (Chrome or Safari).', { permissionDenied: true, policyBlocked: true, inIframe: isInEmbeddedFrame() }));
  }
  if(typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia){
    return Promise.reject(makePermError('Camera API is unavailable on this browser — enter pass token manually below.', { unsupported: true }));
  }
  // Synchronous getUserMedia call preserves user gesture activation on iOS Safari & Android Chrome
  return navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: facingMode }, width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false
  }).catch(firstErr => {
    const name = String(firstErr?.name || '');
    const isPerm = ['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(name) || /denied|permission|policy/i.test(firstErr?.message || '');
    if(isPerm){
      const inIframe = isInEmbeddedFrame();
      const msg = inIframe
        ? 'Camera access was blocked inside this embedded preview. Open the Volunteer/Host page directly in Chrome or Safari to allow Camera.'
        : 'Camera permission denied. Tap the lock/settings icon in your browser address bar, set Camera to Allow, then tap Retry.';
      throw makePermError(msg, { permissionDenied: true, inIframe, cause: firstErr });
    }
    return navigator.mediaDevices.getUserMedia({ video: true, audio: false }).catch(err2 => {
      const name2 = String(err2?.name || '');
      const isPerm2 = ['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(name2) || /denied|permission/i.test(err2?.message || '');
      if(isPerm2){
        throw makePermError('Camera permission denied. Allow Camera in browser site settings and tap Retry.', { permissionDenied: true, inIframe: isInEmbeddedFrame(), cause: err2 });
      }
      throw makePermError('No camera available on this device — enter pass token manually below.', { permissionDenied: false, cause: err2 });
    });
  });
}
export function requestLocationPermission({ highAccuracy = false, timeout = 12000, maximumAge = 60000 } = {}){
  if(typeof window !== 'undefined' && window.isSecureContext === false){
    return Promise.reject(makePermError('Location requires HTTPS on this device.', { permissionDenied: true, insecure: true }));
  }
  if(!isFeaturePolicyAllowed('geolocation')){
    return Promise.reject(makePermError('Location is blocked by the embedded view policy. Open this page directly in Chrome or Safari on your phone, or pick your city below.', { permissionDenied: true, policyBlocked: true, inIframe: isInEmbeddedFrame() }));
  }
  if(typeof navigator === 'undefined' || !navigator.geolocation){
    return Promise.reject(makePermError('Location is not supported on this device.', { unsupported: true }));
  }
  return new Promise((res, rej) => {
    const rejectPerm = async cause => {
      const state = await queryPermissionState('geolocation').catch(() => 'unsupported');
      const inIframe = isInEmbeddedFrame();
      const policyBlocked = state === 'policy-blocked' || (inIframe && state !== 'granted');
      const msg = policyBlocked
        ? 'Phone location popup cannot open inside an embedded preview. Open this page in your phone browser (Chrome/Safari) to allow location, or pick your city below.'
        : 'Location permission is blocked. Turn on phone Location/GPS and allow Location in your browser site settings (lock/tune icon next to the URL), or pick your city below.';
      rej(makePermError(msg, { permissionDenied: true, permissionState: state, policyBlocked, inIframe, cause }));
    };
    const onErr = err => {
      if(err?.code === 1){
        rejectPerm(err);
        return;
      }
      if(highAccuracy){
        navigator.geolocation.getCurrentPosition(
          res,
          err2 => {
            if(err2?.code === 1){
              rejectPerm(err2);
            } else {
              rej(makePermError('Could not detect GPS location. Make sure your phone Location/GPS is turned on and retry, or select your city below.', { permissionDenied: false, cause: err2 }));
            }
          },
          { enableHighAccuracy: false, timeout: 15000, maximumAge: 300000 }
        );
        return;
      }
      rej(makePermError('Could not detect your location. Turn on phone Location/GPS and tap Retry, or select your city below.', { permissionDenied: false, cause: err }));
    };
    // Synchronous call preserves mobile browser user-gesture token so OS prompt appears immediately
    navigator.geolocation.getCurrentPosition(res, onErr, {
      enableHighAccuracy: !!highAccuracy,
      timeout,
      maximumAge: highAccuracy ? 15000 : maximumAge
    });
  });
}
export function locateGps(opts = {}){
  return requestLocationPermission(opts).then(async pos => {
    const p = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy };
    const place = await reverseGeocode(p);
    return saveLocation({ ...p, ...place, source: 'gps' });
  });
}
export const locateCity = name => { const c = findCity(name); return c ? saveLocation({ lat: c.lat, lng: c.lng, city: c.city, state: c.state, source: 'manual' }) : null; };

/* ---------------- hackathon logic ---------------- */
export function phase(h, now = Date.now()){
  if(h.status === 'closed') return { key: 'closed', label: 'Closed', tone: 'bad' };
  if(h.endMs && now > h.endMs) return { key: 'ended', label: 'Ended', tone: 'neutral' };
  if(h.startMs && now >= h.startMs) return { key: 'live', label: 'Live now', tone: 'gold' };
  if(h.registrationClosed || (h.regDeadlineMs && now > h.regDeadlineMs)) return { key: 'regclosed', label: 'Registration closed', tone: 'warn' };
  if(h.maxParticipants && (h.regCount || 0) >= h.maxParticipants) return { key: 'full', label: 'Full', tone: 'warn' };
  if(h.regDeadlineMs && h.regDeadlineMs - now < 3 * 864e5) return { key: 'closing', label: 'Closing soon', tone: 'warn' };
  return { key: 'open', label: 'Registration open', tone: '' };
}
export const canRegister = h => ['open', 'closing'].includes(phase(h).key) && h.status === 'approved';
export const sameCampus = (h, college) => !!college && !!h.college && isSameInstitution(college, h.college);
export function trendScore(h, ctx = {}){
  const now = Date.now(), reg = h.regCount || 0;
  let s = reg * 2 + (h.featured ? 40 : 0);
  if(h.startMs){ const d = (h.startMs - now) / 864e5; if(d >= 0 && d <= 45) s += (45 - d) * 1.4; if(d < 0 && h.endMs > now) s += 30; if(h.endMs && now > h.endMs) s -= 200; }
  if(h.createdAtMs && now - h.createdAtMs < 7 * 864e5) s += 12;
  if(ctx.college && sameCampus(h, ctx.college)) s += 15;
  if(h.maxParticipants) s += Math.min(20, (reg / h.maxParticipants) * 20);
  return s;
}
export function enrich(list, { loc, college } = {}){
  return list.map(h => ({
    ...h, _dist: loc ? haversine(loc, { lat: h.lat, lng: h.lng }) : null,
    _campus: sameCampus(h, college), _phase: phase(h), _trend: trendScore(h, { college })
  }));
}

/* ---------------- images ---------------- */
function loadImg(file){
  return new Promise((res, rej) => { const u = URL.createObjectURL(file); const i = new Image(); i.onload = () => { res(i); URL.revokeObjectURL(u); }; i.onerror = () => rej(new Error('That file is not a valid image.')); i.src = u; });
}
async function shrink(file, maxW, q, ratio){
  const img = await loadImg(file);
  let sw = img.width, sh = img.height, sx = 0, sy = 0;
  if(ratio){ const r = sw / sh; if(r > ratio){ const nw = sh * ratio; sx = (sw - nw) / 2; sw = nw; } else { const nh = sw / ratio; sy = (sh - nh) / 2; sh = nh; } }
  const scale = Math.min(1, maxW / sw), cw = Math.round(sw * scale), ch = Math.round(sh * scale);
  const c = document.createElement('canvas'); c.width = cw; c.height = ch;
  c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', q));
  return { blob, dataUrl: c.toDataURL('image/jpeg', Math.max(.5, q - .15)) };
}
const CLOUDINARY_CLOUD_NAME = 'bqwj7eos';
const CLOUDINARY_UPLOAD_PRESET = 'campus_connect_unsigned';

// Uploads to Cloudinary (same secure profile photo upload logic), with progress reporting, Firebase Storage, and inline fallbacks.
export async function uploadImage(file, pathOrOpts, onProgress){
  if(!file || !/^image\//.test(file.type)) throw new Error('Please choose an image file (JPG, PNG or WebP).');
  if(file.size > 8 * 1024 * 1024) throw new Error('Image is larger than 8 MB.');

  let kind = 'thumb';
  if(typeof pathOrOpts === 'object' && pathOrOpts !== null){
    kind = pathOrOpts.kind || 'thumb';
  } else if(typeof pathOrOpts === 'string' && pathOrOpts.includes('banner')) {
    kind = 'banner';
  }

  const cfg = kind === 'banner' ? { w: 1600, q: .82, ratio: 16 / 6 } : { w: 720, q: .8, ratio: 4 / 3 };
  const { blob } = await shrink(file, cfg.w, cfg.q, cfg.ratio);
  onProgress?.(15);

  try {
    const body = new FormData();
    body.append('file', blob);
    body.append('upload_preset', CLOUDINARY_UPLOAD_PRESET);
    body.append('folder', 'campus-connect');
    onProgress?.(45);
    const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`, { method: 'POST', body });
    const data = await res.json();
    if(res.ok && (data.secure_url || data.url)) {
      onProgress?.(100);
      return data.secure_url || data.url;
    }
  } catch(clErr) {
    console.warn('Cloudinary upload fallback:', clErr);
  }

  onProgress?.(70);
  try {
    const pathStr = typeof pathOrOpts === 'string' ? pathOrOpts : `hackathons/${pathOrOpts?.uid || 'demo'}/${pathOrOpts?.hid || 'hack'}/${kind}-${Date.now()}.jpg`;
    const r = sRef(storage, pathStr);
    await uploadBytes(r, blob, { contentType: 'image/jpeg' });
    onProgress?.(100);
    return await getDownloadURL(r);
  } catch(e){
    console.warn('Storage upload failed, using inline fallback', e);
    const small = await shrink(file, kind === 'banner' ? 1100 : 520, .62, cfg.ratio);
    if(small.dataUrl.length > 330000) throw new Error('Image could not be uploaded. Try a smaller image.');
    onProgress?.(100);
    return small.dataUrl;
  }
}

/* ---------------- data layer & co-host collaboration ---------------- */
const mapDocs = s => s.docs.map(d => ({ id: d.id, ...d.data() }));
export function isHackHost(h, user){
  if(!h || !user) return false;
  if(h.hostUid === user.uid) return true;
  const emails = Array.isArray(h.coHostEmails) ? h.coHostEmails.map(x => String(x).trim().toLowerCase()).filter(Boolean) : [];
  const em = (user.email || '').trim().toLowerCase();
  if(em) return emails.includes(em);
  return Array.isArray(h.coHostUids) && h.coHostUids.includes(user.uid);
}
export const coHostInviteUrl = id => `${location.origin}/login-hackthons.html?role=host&invite=${encodeURIComponent(id)}`;
export async function resolveAllowedCoHostUids(currentUids = [], nextEmails = []){
  const allowed = new Set((nextEmails || []).map(x => String(x).trim().toLowerCase()).filter(Boolean));
  const uids = [...new Set((currentUids || []).filter(Boolean))];
  if(!allowed.size || !uids.length) return [];
  const keep = [];
  await Promise.all(uids.map(async uid => {
    let em = '';
    try {
      const hkSnap = await safeGetDoc(FS.doc(db, 'hkProfiles', uid));
      if(hkSnap.exists()){
        const d = hkSnap.data() || {};
        em = String(d.email || d.orgEmail || '').trim().toLowerCase();
      }
    } catch {}
    if(!em){
      try {
        const uSnap = await safeGetDoc(FS.doc(db, 'users', uid));
        if(uSnap.exists()) em = String(uSnap.data()?.email || '').trim().toLowerCase();
      } catch {}
    }
    if(em && allowed.has(em)) keep.push(uid);
  }));
  return keep;
}
export async function updateCoHosts(hid, { coHostEmails, coHostUids }){
  const patch = { updatedAtMs: Date.now(), updatedAt: FS.serverTimestamp() };
  if(Array.isArray(coHostEmails)) patch.coHostEmails = [...new Set(coHostEmails.map(x => String(x).trim().toLowerCase()).filter(Boolean))].slice(0, 20);
  if(Array.isArray(coHostUids)) patch.coHostUids = [...new Set(coHostUids.filter(Boolean))];
  await FS.updateDoc(FS.doc(db, 'hkHackathons', hid), patch);
  return patch;
}
export async function syncCoHostAccess(h, nextEmails){
  const cleanEmails = [...new Set((nextEmails || []).map(x => String(x).trim().toLowerCase()).filter(Boolean))].slice(0, 20);
  const latest = await fetchOne(h.id, { fresh: true }).catch(() => null);
  const baseUids = latest?.coHostUids || h.coHostUids || [];
  const nextUids = await resolveAllowedCoHostUids(baseUids, cleanEmails);
  await updateCoHosts(h.id, { coHostEmails: cleanEmails, coHostUids: nextUids });
  return { coHostEmails: cleanEmails, coHostUids: nextUids };
}
export async function claimCoHost(hid, user){
  if(!hid || !user?.uid) return { ok: false, reason: 'invalid' };
  const h = await fetchOne(hid, { fresh: true });
  if(!h) return { ok: false, reason: 'not-found' };
  if(h.hostUid === user.uid) return { ok: true, alreadyOwner: true, h };
  const em = (user.email || '').trim().toLowerCase();
  const emails = Array.isArray(h.coHostEmails) ? h.coHostEmails.map(x => String(x).trim().toLowerCase()).filter(Boolean) : [];
  const uids = Array.isArray(h.coHostUids) ? h.coHostUids : [];
  const allowed = em ? emails.includes(em) : uids.includes(user.uid);
  if(!allowed) return { ok: false, reason: 'not-invited', h };
  if(!uids.includes(user.uid)){
    await FS.updateDoc(FS.doc(db, 'hkHackathons', hid), {
      coHostUids: FS.arrayUnion(user.uid),
      updatedAtMs: Date.now(),
      updatedAt: FS.serverTimestamp()
    });
  }
  return { ok: true, h };
}
export async function fetchApproved(){ return mapDocs(await safeGetDocs(FS.query(FS.collection(db, 'hkHackathons'), FS.where('status', '==', 'approved'), FS.limit(300)))); }
export async function fetchMine(uid, email = ''){
  const em = String(email || '').trim().toLowerCase();
  const jobs = [
    freshGetDocs(FS.query(FS.collection(db, 'hkHackathons'), FS.where('hostUid', '==', uid), FS.limit(200))).then(mapDocs).catch(() => [])
  ];
  if(em){
    jobs.push(freshGetDocs(FS.query(FS.collection(db, 'hkHackathons'), FS.where('coHostEmails', 'array-contains', em), FS.limit(100))).then(mapDocs).catch(() => []));
  } else {
    jobs.push(freshGetDocs(FS.query(FS.collection(db, 'hkHackathons'), FS.where('coHostUids', 'array-contains', uid), FS.limit(100))).then(mapDocs).catch(() => []));
  }
  const lists = await Promise.all(jobs);
  const byId = new Map();
  lists.flat().forEach(h => {
    if(h.hostUid !== uid && !isHackHost(h, { uid, email: em })) return;
    if(!byId.has(h.id)) byId.set(h.id, { ...h, _shared: h.hostUid !== uid });
  });
  return [...byId.values()].sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
}
export async function fetchAll(){ return mapDocs(await safeGetDocs(FS.query(FS.collection(db, 'hkHackathons'), FS.limit(500)))); }
export async function fetchOne(id, { fresh = false } = {}){
  const rf = FS.doc(db, 'hkHackathons', id);
  const s = await (fresh ? freshGetDoc(rf) : safeGetDoc(rf));
  return s.exists() ? { id: s.id, ...s.data() } : null;
}
export const newId = () => FS.doc(FS.collection(db, 'hkHackathons')).id;

export async function saveHackathon(h, user, hk){
  const { id, _shared, _dist, _campus, _phase, _trend, ...rest } = h;
  const rf = FS.doc(db, 'hkHackathons', id);
  const ex = await safeGetDoc(rf);
  const hostPhoto = hk?.photoURL || user?.photoURL || '';
  const hostDisplay = hk?.organiserName || hk?.displayName || user.displayName || '';
  const hostMail = hk?.orgEmail || user.email || '';
  const bannerImg = (rest.bannerURL || rest.thumbURL || '').trim();
  const thumbImg = (rest.thumbURL || rest.bannerURL || '').trim();
  const normalizedRest = { ...rest, submission: normalizeSubmissionConfig(rest.submission) };
  if(!ex.exists()){
    const data = {
      ...normalizedRest,
      bannerURL: bannerImg,
      thumbURL: thumbImg,
      hostUid: user.uid,
      hostName: hk?.org || hostDisplay || 'Host',
      hostDisplayName: hostDisplay,
      hostEmail: hostMail,
      hostPhotoURL: hostPhoto,
      hostVerified: !!hk?.hostVerified,
      coHostEmails: Array.isArray(rest.coHostEmails) ? rest.coHostEmails : [],
      coHostUids: [],
      organiser: {
        name: hostDisplay,
        designation: hk?.designation || '',
        org: hk?.org || '',
        type: hk?.orgType || '',
        email: hostMail,
        phone: hk?.orgPhone || hk?.phone || '',
        photoURL: hostPhoto,
        signatoryName: hk?.digitalSignatoryName || '',
        signatoryTitle: hk?.digitalSignatoryTitle || ''
      },
      regCount: 0,
      featured: false,
      autoEmail: rest.autoEmail !== false,
      createdAtMs: Date.now(),
      createdAt: FS.serverTimestamp(),
      updatedAtMs: Date.now(),
      updatedAt: FS.serverTimestamp()
    };
    await FS.setDoc(rf, data);
  } else {
    const existing = ex.data();
    const isOwner = existing.hostUid === user.uid;
    const baseOrg = existing.organiser || { name: hostDisplay, designation: hk?.designation || '', org: hk?.org || '', type: hk?.orgType || '', email: hostMail, phone: hk?.orgPhone || hk?.phone || '', photoURL: hostPhoto };
    const mergedOrg = isOwner ? {
      ...baseOrg,
      signatoryName: baseOrg.signatoryName || hk?.digitalSignatoryName || '',
      signatoryTitle: baseOrg.signatoryTitle || hk?.digitalSignatoryTitle || ''
    } : baseOrg;
    const data = {
      ...normalizedRest,
      bannerURL: bannerImg,
      thumbURL: thumbImg,
      hostUid: existing.hostUid,
      hostName: existing.hostName || hk?.org || hostDisplay || 'Host',
      hostDisplayName: existing.hostDisplayName || (isOwner ? hostDisplay : '') || existing.organiser?.name || '',
      hostEmail: existing.hostEmail || (isOwner ? hostMail : '') || existing.organiser?.email || '',
      hostPhotoURL: (isOwner && hostPhoto ? hostPhoto : existing.hostPhotoURL) || existing.organiser?.photoURL || '',
      hostVerified: !!existing.hostVerified,
      organiser: mergedOrg,
      updatedAtMs: Date.now(),
      updatedAt: FS.serverTimestamp()
    };
    delete data.featured;
    delete data.regCount;
    delete data.createdAtMs;
    delete data.coHostEmails;
    delete data.coHostUids;
    await FS.updateDoc(rf, data);
  }
  return id;
}
export const deleteHackathon = id => FS.deleteDoc(FS.doc(db, 'hkHackathons', id));

export function validateForSubmit(h){
  const e = [], need = (ok, step, msg) => { if(!ok) e.push({ step, msg }); };
  need((h.title || '').trim().length >= 6, 1, 'Add a clear title (6+ characters)');
  need((h.tagline || '').trim().length >= 10, 1, 'Add a one-line tagline (10+ characters)');
  need(!!(h.bannerURL || h.thumbURL), 1, 'Upload a banner or thumbnail image');
  need(!!(h.brandName || '').trim(), 1, 'Add the organising brand / club name');
  need((h.description || '').trim().length >= 80, 2, 'Describe the hackathon (80+ characters)');
  need((h.rules || '').trim().length >= 20, 2, 'Add rules & eligibility');
  need(+h.teamMin >= 1 && +h.teamMax >= +h.teamMin, 2, 'Team size: max must be ≥ min (min 1)');
  need(!!(h.college || '').trim(), 3, 'Add the host college / institute');
  need(!!(h.city || '').trim(), 3, 'Add the city');
  need(h.lat != null && h.lng != null, 3, 'Locate the venue so nearby students can find it');
  need(h.startMs && h.endMs && h.endMs > h.startMs, 3, 'Set valid start and end dates');
  need(h.regDeadlineMs && h.startMs && h.regDeadlineMs <= h.startMs, 3, 'Registration deadline must be on/before the start');
  need(h.status === 'approved' || h.startMs > Date.now(), 3, 'Start date must be in the future');
  need(/^\S+@\S+\.\S+$/.test(h.contactEmail || h.hostEmail || h.organiser?.email || ''), 5, 'Add a valid contact email');
  need((h.rounds || []).every(r => !r.name || (r.startMs ? r.endMs > r.startMs : true)), 4, 'Each round must end after it starts');
  need(!(h.submission?.open) || (h.submission?.deadlineMs > 0), 4, 'Set a project submission deadline (or switch submissions off)');
  need(!!h.agree, 6, 'Confirm the host declaration');
  return e;
}

export async function submitForApproval(h, user, hk, opts = {}){
  const errs = validateForSubmit(h);
  if(errs.length) throw Object.assign(new Error('Complete the highlighted items first.'), { errs });
  const plan = resolvePublishStatus(h, hk, !!opts.isStaff);
  if(plan.blocked) throw new Error('Hosting is paused by admin. You cannot publish or submit hackathons.');
  const now = Date.now();
  const next = {
    ...h,
    status: plan.status,
    updatedAtMs: now
  };
  if(plan.status === 'approved'){
    next.approvedAtMs = h.approvedAtMs || now;
    next.reviewedAtMs = h.reviewedAtMs || now;
    if(!plan.isLiveEdit) next.submittedAtMs = h.submittedAtMs || now;
  } else {
    next.adminNote = '';
    next.submittedAtMs = now;
  }
  await saveHackathon(next, user, hk);
  return { status: plan.status, direct: plan.direct, isLiveEdit: plan.isLiveEdit, approvedAtMs: next.approvedAtMs || 0 };
}

export async function myRegistrations(uid){
  if(!uid) return [];
  const [ownSnap, memSnap] = await Promise.all([
    FS.getDocs(FS.query(FS.collection(db, 'hkRegistrations'), FS.where('uid', '==', uid), FS.limit(200))).catch(() => ({ docs: [] })),
    FS.getDocs(FS.query(FS.collection(db, 'hkRegistrations'), FS.where('memberUids', 'array-contains', uid), FS.limit(200))).catch(() => ({ docs: [] }))
  ]);
  const byId = new Map();
  [...mapDocs(ownSnap), ...mapDocs(memSnap)].forEach(r => { if(!byId.has(r.id)) byId.set(r.id, r); });
  return [...byId.values()].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
}
export function watchMyRegistrations(uid, cb){
  if(!uid){ cb([]); return () => {}; }
  let own = [], mem = [];
  const emit = () => {
    const byId = new Map();
    [...own, ...mem].forEach(r => { if(!byId.has(r.id)) byId.set(r.id, r); });
    cb([...byId.values()].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)));
  };
  const u1 = FS.onSnapshot(FS.query(FS.collection(db, 'hkRegistrations'), FS.where('uid', '==', uid), FS.limit(200)),
    s => { own = mapDocs(s); emit(); }, e => { console.warn('myRegistrations', e); own = []; emit(); });
  const u2 = FS.onSnapshot(FS.query(FS.collection(db, 'hkRegistrations'), FS.where('memberUids', 'array-contains', uid), FS.limit(200)),
    s => { mem = mapDocs(s); emit(); }, () => { mem = []; emit(); });
  return () => { u1?.(); u2?.(); };
}
export async function hackathonRegistrations(hid, hostUid){ return mapDocs(await FS.getDocs(FS.query(FS.collection(db, 'hkRegistrations'), FS.where('hackathonId', '==', hid), FS.where('hostUid', '==', hostUid), FS.limit(1000)))).sort((a, b) => b.createdAtMs - a.createdAtMs); }
export async function allRegistrations(){ return mapDocs(await FS.getDocs(FS.query(FS.collection(db, 'hkRegistrations'), FS.limit(1500)))); }
export async function allSubmissions(){ return mapDocs(await FS.getDocs(FS.query(FS.collection(db, 'hkSubmissions'), FS.limit(1500)))); }
export async function allAttempts(){ return mapDocs(await FS.getDocs(FS.query(FS.collection(db, 'hkAttempts'), FS.limit(1500)))); }

export const regRootUid = (reg, fallback = '') => (reg && reg.uid) || fallback || '';
export const regLeaderUid = (reg, fallback = '') => (reg && (reg.leaderUid || reg.uid)) || fallback || '';
export const isRegLeader = (reg, uid) => !!(reg && uid && regLeaderUid(reg) === uid);

export async function transferTeamLeader(reg, h, targetUid){
  if(!reg?.id || !targetUid) throw new Error('Select a valid team member.');
  if(reg.teamMode !== 'team') throw new Error('Leadership transfer is only for teams.');
  const allowed = targetUid === reg.uid || (Array.isArray(reg.memberUids) && reg.memberUids.includes(targetUid));
  if(!allowed) throw new Error('Leadership can only be transferred to a verified joined teammate.');
  if(regLeaderUid(reg) === targetUid) return reg;
  const now = Date.now();
  await FS.updateDoc(FS.doc(db, 'hkRegistrations', reg.id), { leaderUid: targetUid, updatedAtMs: now });
  if(reg.teamCode){
    FS.updateDoc(FS.doc(db, 'hkTeamCodes', reg.teamCode), { leaderUid: targetUid, updatedAtMs: now }).catch(() => {});
  }
  const next = { ...reg, leaderUid: targetUid, updatedAtMs: now };
  if(targetUid !== reg.uid){
    notify({
      toUid: targetUid,
      fromUid: regLeaderUid(reg),
      hackathonId: reg.hackathonId || h?.id || '',
      type: 'status',
      title: 'You are now Team Leader',
      body: `Team leadership for "${reg.teamName || 'your team'}" (${h?.title || reg.hackathonTitle || 'Hackathon'}) was transferred to you.`
    }).catch(() => {});
  }
  return next;
}

export async function registerFor(h, user, d){
  const rid = `${h.id}_${user.uid}`, rr = FS.doc(db, 'hkRegistrations', rid), hr = FS.doc(db, 'hkHackathons', h.id);
  try {
    const existing = await FS.getDoc(rr);
    if(existing.exists()) throw new Error('You are already registered for this hackathon.');
  } catch(e){
    if(e?.message === 'You are already registered for this hackathon.') throw e;
    if(!/permission|insufficient/i.test(e?.message || '') && e?.code !== 'permission-denied') throw e;
  }
  const emailsToCheck = [user?.email, ...((Array.isArray(d?.members) ? d.members : []).map(m => m?.email))]
    .map(e => String(e || '').trim().toLowerCase()).filter(Boolean);
  if(emailsToCheck.length){
    const bannedHits = await Promise.all([...new Set(emailsToCheck)].map(em => checkBannedEmail(em)));
    if(bannedHits.some(Boolean)) throw new Error('One or more email addresses are restricted from registering.');
  }
  const membersArr = d?.teamMode === 'team' && Array.isArray(d.members) ? d.members : [];
  const teamSize = d?.teamMode === 'team' ? Math.max(1, Number(d.teamSize) || (membersArr.length + 1)) : 1;
  let createdReg = null;
  await FS.runTransaction(db, async tx => {
    const hs = await tx.get(hr);
    const cur = hs.data();
    if(!cur || cur.status !== 'approved') throw new Error('This hackathon is not open.');
    if(!canRegister({ ...cur, id: h.id })) throw new Error('Registration is closed for this hackathon.');
    createdReg = {
      ...d,
      members: membersArr,
      memberUids: [],
      teamSize,
      hackathonId: h.id,
      hackathonTitle: cur.title,
      hostUid: cur.hostUid,
      uid: user.uid,
      leaderUid: user.uid,
      status: 'registered',
      stage: 0,
      createdAtMs: Date.now(),
      createdAt: FS.serverTimestamp()
    };
    tx.set(rr, createdReg);
    tx.update(hr, { regCount: (cur.regCount || 0) + 1 });
  });
  syncEmailDirectoryEntry(user, { displayName: d.name, college: d.college, course: d.course, year: d.year, city: d.city });
  if(d?.teamMode === 'team'){
    await ensureTeamInviteCode({ id: rid, ...createdReg }, h, false, true).catch(() => {});
  }
  notify({ toUid: h.hostUid, fromUid: user.uid, hackathonId: h.id, type: 'registration', title: 'New registration', body: `${d.name} registered for ${h.title}.` }).catch(() => {});
  return { id: rid, ...createdReg };
}
export async function cancelRegistration(h, user){
  const rr = FS.doc(db, 'hkRegistrations', `${h.id}_${user.uid}`), hr = FS.doc(db, 'hkHackathons', h.id);
  let oldCode = '';
  await FS.runTransaction(db, async tx => {
    const [rs, hs] = await Promise.all([tx.get(rr), tx.get(hr)]);
    if(!rs.exists()) return;
    oldCode = rs.data()?.teamCode || '';
    tx.delete(rr);
    const c = hs.exists() ? (hs.data().regCount || 0) : 0;
    if(hs.exists() && c > 0) tx.update(hr, { regCount: c - 1 });
  });
  if(oldCode) FS.deleteDoc(FS.doc(db, 'hkTeamCodes', oldCode)).catch(() => {});
}

export async function notify({ toUid, fromUid, hackathonId = '', type = 'info', title, body }){
  return FS.addDoc(FS.collection(db, 'hkNotifications'), { toUid, fromUid, hackathonId, type, title, body, read: false, createdAtMs: Date.now(), createdAt: FS.serverTimestamp() });
}
export function watchNotifications(uid, cb){
  return FS.onSnapshot(FS.query(FS.collection(db, 'hkNotifications'), FS.where('toUid', '==', uid), FS.limit(80)),
    s => cb(mapDocs(s).sort((a, b) => b.createdAtMs - a.createdAtMs)), e => { console.warn('notifications', e); cb([]); });
}
export const markRead = id => FS.updateDoc(FS.doc(db, 'hkNotifications', id), { read: true });

export async function audit(by, action, target, extra = {}){
  try {
    const u = auth.currentUser;
    await FS.addDoc(FS.collection(db, 'auditLogs'), {
      scope: 'hackathons',
      action,
      target,
      by,
      byEmail: extra.byEmail || u?.email || '',
      byName: extra.byName || u?.displayName || '',
      ...extra,
      createdAtMs: Date.now(),
      createdAt: FS.serverTimestamp()
    });
  } catch(e){ console.warn('audit', e); }
}

/* ---------------- Sub-admin delegation ---------------- */
export const SUBADMIN_PERMS = [
  { key: 'approve', label: 'Approve & Decisions', desc: 'Approve, reject, or request changes on pending hackathons', icon: 'badge-check' },
  { key: 'view_delete', label: 'Inspection & Delete', desc: 'Inspect registrations, tests, host view workspace, and delete hackathons', icon: 'trash-2' },
  { key: 'edit_hackathon', label: 'Edit Hackathons', desc: 'Modify hackathon wizard, details, schedule, rounds, and submission rules', icon: 'pencil' },
  { key: 'ban_unban', label: 'Ban & Unban Users', desc: 'Ban or unban hosts and participants, restrict platform registration', icon: 'shield-alert' },
  { key: 'edit_profile', label: 'Edit Profiles', desc: 'Modify host or participant profile and contact details', icon: 'user' }
];

export async function fetchSubAdmins(){
  return mapDocs(await safeGetDocs(FS.query(FS.collection(db, 'hkSubAdmins'), FS.limit(200)))).sort((a, b) => (b.grantedAtMs || 0) - (a.grantedAtMs || 0));
}

export async function fetchSubAdmin(uid){
  if(!uid) return null;
  try {
    const s = await safeGetDoc(FS.doc(db, 'hkSubAdmins', uid));
    return s.exists() ? { uid: s.id, ...s.data() } : null;
  } catch { return null; }
}

export async function saveSubAdmin(uid, data){
  const rf = FS.doc(db, 'hkSubAdmins', uid);
  await FS.setDoc(rf, {
    ...data,
    uid,
    updatedAtMs: Date.now(),
    updatedAt: FS.serverTimestamp()
  }, { merge: true });
}

export async function deleteSubAdmin(uid){
  await FS.deleteDoc(FS.doc(db, 'hkSubAdmins', uid));
}

export async function searchPlatformUsers(term, cachedProfiles = []){
  const q = String(term || '').trim().toLowerCase();
  if(!q) return [];
  const map = new Map();
  (cachedProfiles || []).forEach(p => {
    const email = (p.email || p.orgEmail || '').toLowerCase();
    const name = (p.displayName || p.organiserName || '').toLowerCase();
    if(email.includes(q) || name.includes(q)){
      map.set(p.uid || p.id, {
        uid: p.uid || p.id,
        displayName: p.displayName || p.organiserName || 'User',
        email: p.email || p.orgEmail || '',
        photoURL: p.photoURL || '',
        college: p.college || '',
        role: Array.isArray(p.roles) ? p.roles.join(', ') : (p.role || 'User')
      });
    }
  });
  try {
    const snap = await safeGetDocs(FS.query(FS.collection(db, 'users'), FS.limit(100)));
    snap.docs.forEach(d => {
      const u = d.data();
      const email = (u.email || '').toLowerCase();
      const name = (u.displayName || '').toLowerCase();
      if(email.includes(q) || name.includes(q)){
        const uid = d.id;
        const ex = map.get(uid);
        map.set(uid, {
          uid,
          displayName: u.displayName || ex?.displayName || 'User',
          email: u.email || ex?.email || '',
          photoURL: u.photoURL || ex?.photoURL || '',
          college: u.college || ex?.college || '',
          role: u.role || ex?.role || 'student'
        });
      }
    });
  } catch(e) { console.warn('search users error', e); }
  return [...map.values()].slice(0, 20);
}


/* ---------------- profile completeness (forms shown right after login) ---------------- */
export const participantComplete = p => !!(p && p.onboarded && (p.displayName || '').trim() && /^[6-9]\d{9}$/.test(String(p.phone || '').replace(/\D/g, '').slice(-10)) && p.college && p.course && p.year && p.city);
export const hostComplete = p => !!(p && p.hostOnboarded && (p.organiserName || '').trim() && (p.org || '').trim() && p.orgType && /^\S+@\S+\.\S+$/.test(p.orgEmail || '') && String(p.orgPhone || '').replace(/\D/g, '').length >= 10);

/* ---------------- backend callables ---------------- */
export function isFnUnavailableErr(e){
  const code = String(e?.code || '');
  const msg = String(e?.message || '');
  // Domain HkError codes from hk-logic.js must NOT trigger fallback
  if(/permission-denied|unauthenticated|invalid-argument|already-exists|deadline-exceeded|failed-precondition|resource-exhausted/i.test(code)) return false;
  if(/No test is set up|not started yet|window is over|Start the test first|already submitted/i.test(msg)) return false;
  return /internal|unavailable|not-found/i.test(code) || /CORS|Failed to fetch|NetworkError|ERR_FAILED|NOT_FOUND|404|403|not deployed|unavailable/i.test(code + ' ' + msg);
}
export async function callFn(name, data){
  if(!functions) throw new Error('Backend is not available.');
  try { return (await httpsCallable(functions, name)(data || {})).data; }
  catch(e){
    const m = String(e?.message || '');
    if(isFnUnavailableErr(e)){
      const err = new Error('The email / test service is not deployed or reachable right now.');
      err.code = e?.code || 'unavailable';
      err.isBackendUnavailable = true;
      throw err;
    }
    const cleanErr = new Error(m.replace(/^.*?:\s*/, '') || 'Request failed.');
    cleanErr.code = e?.code || '';
    throw cleanErr;
  }
}
const TEST_PROXY_ALLOWLIST = new Set(['hkStartTest', 'hkSubmitTest']);
export async function callTestProxy(fnName, data){
  if(!TEST_PROXY_ALLOWLIST.has(fnName)){
    throw new Error('Unsupported test endpoint.');
  }
  const token = await auth?.currentUser?.getIdToken?.().catch(() => '');
  if(!token){
    const err = new Error('Sign in required.');
    err.code = 'unauthenticated';
    throw err;
  }
  let res;
  try {
    res = await fetch(`/api/${fnName}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ data: data || {} })
    });
  } catch {
    const err = new Error('Test proxy network error.');
    err.code = 'unavailable';
    err.isBackendUnavailable = true;
    throw err;
  }

  let parsed = null;
  try {
    const txt = await res.text();
    parsed = txt ? JSON.parse(txt) : null;
  } catch { parsed = null; }

  if(res.ok && parsed && 'result' in parsed){
    return parsed.result;
  }

  const cfErr = parsed?.error || {};
  const status = String(cfErr.status || '').toUpperCase();
  const code = status.toLowerCase().replace(/_/g, '-');
  const message = String(cfErr.message || '').trim();
  const isDomain = /^(permission-denied|unauthenticated|invalid-argument|already-exists|deadline-exceeded|failed-precondition|resource-exhausted)$/.test(code) ||
    (code === 'not-found' && /No test is set up|Hackathon not found|Registration not found/i.test(message));

  if(isDomain){
    const err = new Error(message || 'Request failed.');
    err.code = code;
    throw err;
  }

  const err = new Error(message || 'The test service is unavailable right now.');
  err.code = code || 'unavailable';
  err.isBackendUnavailable = true;
  throw err;
}
export const MAIL_KINDS = {
  registration_confirmation: 'Registration confirmed', shortlisted: 'Shortlisted / moved to next round', selected: 'Selected (finalist / winner)', waitlisted: 'Waitlisted',
  rejected: 'Not selected', venue_pass: 'Venue QR Pass & Next Round Invite', submission_reminder: 'Reminder: submit your project', test_reminder: 'Reminder: take the test', custom: 'Custom message'
};
export const notifyTeam = (registrationId, kind, note, roundName, extra = {}) =>
  callFn('hkNotifyTeam', { registrationId, kind, note, roundName, ...(extra || {}) });
export async function hackathonMailLogs(hid, hostUid){
  return mapDocs(await safeGetDocs(FS.query(FS.collection(db, 'hkMailLog'), FS.where('hackathonId', '==', hid), FS.where('hostUid', '==', hostUid), FS.limit(400))))
    .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
}
export const publicStats = () => callFn('hkPublicStats');

/* ---------------- project submissions ---------------- */
export async function getSubmission(hid, rootUid, { fresh = false } = {}){
  const rf = FS.doc(db, 'hkSubmissions', `${hid}_${rootUid}`);
  const s = await (fresh ? freshGetDoc(rf) : safeGetDoc(rf));
  return s.exists() ? { id: s.id, ...s.data() } : null;
}
export async function saveSubmission(h, user, reg, d){
  const hid = h?.id || reg?.hackathonId;
  if(!hid || !user?.uid) throw new Error('Missing hackathon or user session.');
  const [freshH, freshReg] = await Promise.all([
    fetchOne(hid, { fresh: true }).catch(() => h),
    getRegistration(hid, user.uid, { fresh: true }).catch(() => reg)
  ]);
  const activeH = freshH || h;
  const activeReg = freshReg || reg;
  if(!activeReg) throw new Error('No active registration found for this hackathon. Please register first.');
  if(!isRegLeader(activeReg, user.uid)) throw new Error('Only the current Team Leader can submit or edit the team project.');
  if(activeReg.status === 'rejected') throw new Error('Submissions are not available because your registration was not selected.');
  const rootUid = regRootUid(activeReg, user.uid);
  const id = `${hid}_${rootUid}`, rf = FS.doc(db, 'hkSubmissions', id);
  const ex = await freshGetDoc(rf);
  const subCfg = normalizeSubmissionConfig(activeH?.submission);
  if(subCfg.open === false) throw new Error('The organiser has turned off project submissions for this hackathon.');
  if(subCfg.deadlineMs > 0 && Date.now() > subCfg.deadlineMs){
    throw new Error(`The submission deadline (${fmtDT(subCfg.deadlineMs)}) has already passed.`);
  }

  const cleanTitle = String(d.title || '').trim().slice(0, 140);
  const cleanIdea = String(d.idea || '').trim().slice(0, 4000);
  const customArr = Array.isArray(d.customAnswers) ? d.customAnswers : [];
  const exData = ex.exists() ? (ex.data() || {}) : null;

  try {
    if(ex.exists()){
      if(exData?.reviewStatus === 'reviewed'){
        throw new Error('This submission has been Marked as Reviewed by the organiser and editing is disabled.');
      }
      const updatePatch = {
        title: cleanTitle,
        idea: cleanIdea,
        updatedAtMs: Date.now()
      };
      for(const k of ['repoUrl', 'demoUrl', 'pptUrl', 'videoUrl', 'introVideoUrl', 'extraUrl']){
        const val = String(d[k] || '').trim();
        if(val || (k in exData && exData[k] !== val)) updatePatch[k] = val;
      }
      const prevProto = Array.isArray(exData.customAnswers) ? exData.customAnswers.filter(x => x && x.id === '__proto_meta') : [];
      const mergedCustom = [...customArr, ...prevProto];
      if(mergedCustom.length || ('customAnswers' in exData && Array.isArray(exData.customAnswers) && exData.customAnswers.length)){
        updatePatch.customAnswers = mergedCustom;
      }
      await FS.updateDoc(rf, updatePatch);
    } else {
      const createDoc = {
        title: cleanTitle,
        idea: cleanIdea,
        repoUrl: String(d.repoUrl || '').trim(),
        demoUrl: String(d.demoUrl || '').trim(),
        pptUrl: String(d.pptUrl || '').trim(),
        videoUrl: String(d.videoUrl || '').trim(),
        introVideoUrl: String(d.introVideoUrl || '').trim(),
        extraUrl: String(d.extraUrl || '').trim(),
        customAnswers: customArr,
        hackathonId: hid,
        hackathonTitle: activeH?.title || activeReg.hackathonTitle || '',
        hostUid: activeH?.hostUid || activeReg.hostUid || '',
        uid: rootUid,
        teamName: activeReg.teamName || '',
        leaderName: (activeReg.members || []).find(m => m?.uid === user.uid)?.name || activeReg.name || '',
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
        score: null,
        feedback: '',
        reviewStatus: 'submitted'
      };
      await FS.setDoc(rf, createDoc);
      notify({
        toUid: createDoc.hostUid,
        fromUid: user.uid,
        hackathonId: hid,
        type: 'submission',
        title: 'New project submission',
        body: `${activeReg.teamName || activeReg.name || 'A participant'} submitted “${cleanTitle}”.`
      }).catch(() => {});
    }
  } catch(err){
    const msg = String(err?.message || '');
    if(err?.code === 'permission-denied' || /permission|insufficient/i.test(msg)){
      if(subCfg.deadlineMs > 0 && Date.now() >= subCfg.deadlineMs - 300000){
        throw new Error(`Submission blocked: the deadline (${fmtDT(subCfg.deadlineMs)}) may have passed on server time. Check your device clock.`);
      }
      throw new Error('Could not submit due to Firestore security rules. Check your device date/time or ask the organiser/admin to deploy the latest firestore.rules.');
    }
    throw err;
  }
}

export function getPrototypeSubmission(sub){
  if(!sub || !Array.isArray(sub.customAnswers)) return null;
  const hit = sub.customAnswers.find(a => a && a.id === '__proto_meta');
  if(!hit) return null;
  try {
    const data = typeof hit.value === 'string' ? JSON.parse(hit.value) : (hit.data || hit);
    return data && data.title ? data : null;
  } catch {
    return null;
  }
}

export async function savePrototypeSubmission(h, user, reg, d){
  const hid = h?.id || reg?.hackathonId;
  if(!hid || !user?.uid) throw new Error('Missing hackathon or user session.');
  const [freshH, freshReg] = await Promise.all([
    fetchOne(hid, { fresh: true }).catch(() => h),
    getRegistration(hid, user.uid, { fresh: true }).catch(() => reg)
  ]);
  const activeH = freshH || h;
  const activeReg = freshReg || reg;
  if(!activeReg) throw new Error('No active registration found for this hackathon.');
  if(!isRegLeader(activeReg, user.uid)) throw new Error('Only the current Team Leader can submit or edit the team prototype.');
  if(activeReg.status === 'rejected') throw new Error('Prototype submission is unavailable for this registration.');
  const rootUid = regRootUid(activeReg, user.uid);
  const id = `${hid}_${rootUid}`, rf = FS.doc(db, 'hkSubmissions', id);
  const ex = await freshGetDoc(rf);
  const protoCfg = activeH?.submission?.prototype || {};
  if(!protoCfg.open) throw new Error('Prototype submissions are not open right now.');
  if(protoCfg.startMs > 0 && Date.now() < protoCfg.startMs){
    throw new Error(`Prototype submissions open on ${fmtDT(protoCfg.startMs)}.`);
  }
  if(protoCfg.deadlineMs > 0 && Date.now() > protoCfg.deadlineMs){
    throw new Error(`The prototype submission deadline (${fmtDT(protoCfg.deadlineMs)}) has passed.`);
  }
  const cleanTitle = String(d.title || '').trim().slice(0, 140);
  const cleanDetails = String(d.details || '').trim().slice(0, 3500);
  const payload = {
    title: cleanTitle,
    details: cleanDetails,
    repoUrl: String(d.repoUrl || '').trim(),
    demoUrl: String(d.demoUrl || '').trim(),
    videoUrl: String(d.videoUrl || '').trim(),
    extraUrl: String(d.extraUrl || '').trim(),
    customAnswers: Array.isArray(d.customAnswers) ? d.customAnswers : [],
    submittedAtMs: Date.now()
  };
  const protoEntry = { id: '__proto_meta', label: 'Prototype Submission', type: 'proto', value: JSON.stringify(payload) };
  try {
    if(ex.exists()){
      const exData = ex.data() || {};
      const otherCustom = Array.isArray(exData.customAnswers) ? exData.customAnswers.filter(x => x && x.id !== '__proto_meta') : [];
      await FS.updateDoc(rf, {
        customAnswers: [...otherCustom, protoEntry],
        updatedAtMs: Date.now()
      });
    } else {
      await FS.setDoc(rf, {
        title: cleanTitle,
        idea: cleanDetails,
        repoUrl: payload.repoUrl,
        demoUrl: payload.demoUrl,
        pptUrl: '',
        videoUrl: payload.videoUrl,
        introVideoUrl: '',
        extraUrl: payload.extraUrl,
        customAnswers: [protoEntry],
        hackathonId: hid,
        hackathonTitle: activeH?.title || activeReg.hackathonTitle || '',
        hostUid: activeH?.hostUid || activeReg.hostUid || '',
        uid: rootUid,
        teamName: activeReg.teamName || '',
        leaderName: (activeReg.members || []).find(m => m?.uid === user.uid)?.name || activeReg.name || '',
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
        score: null,
        feedback: '',
        reviewStatus: 'submitted'
      });
    }
    notify({
      toUid: activeH?.hostUid || activeReg.hostUid || '',
      fromUid: user.uid,
      hackathonId: hid,
      type: 'submission',
      title: 'Prototype submitted',
      body: `${activeReg.teamName || activeReg.name || 'A team'} submitted prototype “${cleanTitle}”.`
    }).catch(() => {});
  } catch(err){
    const msg = String(err?.message || '');
    if(err?.code === 'permission-denied' || /permission|insufficient/i.test(msg)){
      throw new Error('Could not save prototype right now. Ask the organiser to deploy the updated firestore.rules or check window deadlines.');
    }
    throw err;
  }
}

export async function hackathonSubmissions(hid, hostUid){ return mapDocs(await FS.getDocs(FS.query(FS.collection(db, 'hkSubmissions'), FS.where('hackathonId', '==', hid), FS.where('hostUid', '==', hostUid), FS.limit(1000)))).sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0)); }
export const reviewSubmission = (id, patch) => FS.updateDoc(FS.doc(db, 'hkSubmissions', id), { ...patch, reviewedAtMs: Date.now() });
export const isUrl = v => /^https?:\/\/[^\s]+\.[^\s]+$/i.test(String(v || '').trim());

/* ---------------- screening test ---------------- */
export const TEST_Q_TYPES = [
  { key: 'mcq', label: 'MCQ (Single Choice)', short: 'Single Choice' },
  { key: 'msq', label: 'Multiple Select (Many Answers)', short: 'Multiple Select' },
  { key: 'integer', label: 'Integer / Numeric', short: 'Integer / Numeric' },
  { key: 'true_false', label: 'True / False', short: 'True / False' },
  { key: 'short', label: 'Short Answer / Fill-in-Blank', short: 'Short Answer' }
];
export const testQTypeLabel = t => (TEST_Q_TYPES.find(x => x.key === (t || 'mcq')) || TEST_Q_TYPES[0]).short;

export const TEST_CSV_SAMPLE = [
  'type,question,option_a,option_b,option_c,option_d,answer,marks',
  'mcq,"Which data structure uses LIFO (Last In First Out)?",Queue,Stack,Linked List,Heap,B,2',
  'msq,"Which of the following are JavaScript primitive types? (Multiple correct)",String,Array,Boolean,Number,"A,C,D",3',
  'integer,"What is the output of (2 ** 5) - 4?",,,,,28,2',
  'true_false,"HTTP status code 404 indicates Resource Not Found.",,,,,True,1',
  'short,"What does API stand for?",,,,,"Application Programming Interface",2'
].join('\n');

export function downloadTestCsvSample(filename = 'hackathon-test-format.csv'){
  const blob = new Blob(['\uFEFF' + TEST_CSV_SAMPLE + '\n'], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

export function normalizeTestType(raw){
  const t = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if(!t || ['mcq', 'scq', 'single', 'single_choice', 'choice', 'radio'].includes(t)) return 'mcq';
  if(['msq', 'multi', 'multiple', 'many', 'multi_select', 'multiple_select', 'multiple_choice', 'multiple_correct', 'checkbox'].includes(t)) return 'msq';
  if(['integer', 'int', 'numeric', 'number', 'num', 'numerical'].includes(t)) return 'integer';
  if(['true_false', 'true/false', 'tf', 'boolean', 'bool', 'yes_no'].includes(t)) return 'true_false';
  if(['short', 'short_answer', 'text', 'fill', 'fib', 'one_word', 'fill_in_blank', 'fill_blank'].includes(t)) return 'short';
  return '';
}

export function normalizeTestQuestion(q = {}){
  const type = normalizeTestType(q.type) || 'mcq';
  const text = String(q.text || '').trim();
  const marks = Math.max(1, Math.round(Number(q.marks) || 1));
  if(type === 'true_false'){
    const rawC = String(q.correct ?? '').trim().toLowerCase();
    const correct = (q.correct === 1 || rawC === '1' || rawC === 'b' || rawC === 'false' || rawC === 'f' || rawC === 'no') ? 1 : 0;
    return { ...(q.id ? { id: q.id } : {}), type, text, options: ['True', 'False'], correct, marks };
  }
  if(type === 'integer'){
    const raw = String(q.correct ?? '').trim();
    const num = Number(raw);
    return { ...(q.id ? { id: q.id } : {}), type, text, options: [], correct: raw !== '' && Number.isFinite(num) ? num : raw, marks };
  }
  if(type === 'short'){
    return { ...(q.id ? { id: q.id } : {}), type, text, options: [], correct: String(q.correct ?? '').trim(), marks };
  }
  let opts = (Array.isArray(q.options) ? q.options : []).map(o => String(o ?? '').trim());
  while(opts.length > 2 && !opts[opts.length - 1]) opts.pop();
  if(type === 'msq'){
    const arr = Array.isArray(q.correct) ? q.correct : [q.correct];
    const correct = [...new Set(arr.filter(v => v !== '' && v !== null && v !== undefined && Number.isInteger(Number(v))).map(Number))]
      .filter(i => i >= 0 && i < opts.length).sort((a, b) => a - b);
    return { ...(q.id ? { id: q.id } : {}), type, text, options: opts, correct, marks };
  }
  const idx = Number.isInteger(Number(q.correct)) ? Number(q.correct) : 0;
  return { ...(q.id ? { id: q.id } : {}), type: 'mcq', text, options: opts, correct: idx >= 0 && idx < opts.length ? idx : 0, marks };
}

export function validateTestQuestions(questions = []){
  if(!Array.isArray(questions) || !questions.length) return 'Add at least 1 question.';
  for(let i = 0; i < questions.length; i++){
    const q = normalizeTestQuestion(questions[i]);
    const label = `Question ${i + 1}`;
    if(q.text.length < 3) return `${label}: Enter question text (3+ characters).`;
    if(q.type === 'integer'){
      if(q.correct === '' || !Number.isFinite(Number(q.correct))) return `${label} (Integer): Enter a valid numeric answer.`;
    } else if(q.type === 'short'){
      if(!String(q.correct || '').trim()) return `${label} (Short Answer): Enter the expected answer.`;
    } else if(q.type === 'true_false'){
      if(q.correct !== 0 && q.correct !== 1) return `${label} (True/False): Select True or False.`;
    } else if(q.type === 'msq'){
      if(q.options.length < 2 || q.options.some(o => !o)) return `${label} (Multiple Select): Fill at least 2 options with no blank gaps.`;
      if(!Array.isArray(q.correct) || !q.correct.length) return `${label} (Multiple Select): Tick at least 1 correct option.`;
    } else {
      if(q.options.length < 2 || q.options.some(o => !o)) return `${label} (MCQ): Fill at least 2 options with no blank gaps.`;
      if(!Number.isInteger(q.correct) || q.correct < 0 || q.correct >= q.options.length) return `${label} (MCQ): Choose the correct option.`;
    }
  }
  return null;
}

export function parseCsvRows(text = ''){
  const clean = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rows = [];
  let row = [], cell = '', inQuotes = false;
  for(let i = 0; i < clean.length; i++){
    const ch = clean[i];
    if(inQuotes){
      if(ch === '"'){
        if(clean[i + 1] === '"'){ cell += '"'; i++; }
        else inQuotes = false;
      } else cell += ch;
    } else {
      if(ch === '"') inQuotes = true;
      else if(ch === ','){ row.push(cell); cell = ''; }
      else if(ch === '\n'){ row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
  }
  if(cell.length || row.length){ row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => String(c || '').trim() !== ''));
}

export function parseTestCsv(csvText = ''){
  const rows = parseCsvRows(csvText);
  if(rows.length < 2) return { questions: [], errors: ['CSV needs a header row and at least 1 question row.'], summary: {} };
  const normHead = h => String(h || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const hdrs = rows[0].map(normHead);
  const findCol = aliases => hdrs.findIndex(h => aliases.includes(h));
  const cType = findCol(['type', 'question_type', 'qtype', 'kind', 'format']);
  const cText = findCol(['question', 'question_text', 'text', 'prompt', 'q']);
  const cOpts = [
    findCol(['option_a', 'optiona', 'option_1', 'option1', 'opt_a', 'a']),
    findCol(['option_b', 'optionb', 'option_2', 'option2', 'opt_b', 'b']),
    findCol(['option_c', 'optionc', 'option_3', 'option3', 'opt_c', 'c']),
    findCol(['option_d', 'optiond', 'option_4', 'option4', 'opt_d', 'd']),
    findCol(['option_e', 'optione', 'option_5', 'option5', 'opt_e', 'e']),
    findCol(['option_f', 'optionf', 'option_6', 'option6', 'opt_f', 'f'])
  ];
  const cAns = findCol(['answer', 'correct', 'correct_answer', 'correct_answers', 'ans', 'key']);
  const cMarks = findCol(['marks', 'mark', 'points', 'point', 'score']);

  if(cText < 0 || cAns < 0){
    return {
      questions: [],
      errors: ['Missing required columns. Expected at least "question" and "answer" columns (recommended: type,question,option_a,option_b,option_c,option_d,answer,marks).'],
      summary: {}
    };
  }

  const resolveOptionIndex = (token, opts) => {
    const raw = String(token || '').trim();
    if(!raw) return -1;
    const upper = raw.toUpperCase();
    if(/^[A-F]$/.test(upper)){
      const idx = upper.charCodeAt(0) - 65;
      if(idx >= 0 && idx < opts.length) return idx;
    }
    const textIdx = opts.findIndex(o => o.toLowerCase() === raw.toLowerCase());
    if(textIdx >= 0) return textIdx;
    if(/^[1-6]$/.test(raw)){
      const idx = Number(raw) - 1;
      if(idx >= 0 && idx < opts.length) return idx;
    }
    return -1;
  };

  const questions = [], errors = [];
  const summary = { total: 0, mcq: 0, msq: 0, integer: 0, true_false: 0, short: 0 };

  for(let r = 1; r < rows.length; r++){
    const row = rows[r];
    const rowNum = r + 1;
    const get = idx => idx >= 0 && idx < row.length ? String(row[idx] ?? '').trim() : '';
    const text = get(cText);
    const ansRaw = get(cAns);
    const rawOpts = cOpts.map(get);
    let opts = [...rawOpts];
    while(opts.length > 0 && !opts[opts.length - 1]) opts.pop();
    const nonEmptyOpts = opts.filter(Boolean);
    const marksRaw = get(cMarks);
    const marks = Math.max(1, Math.round(Number(marksRaw) || 1));

    if(!text){ errors.push(`Row ${rowNum}: Question text is empty.`); continue; }
    if(text.length < 3){ errors.push(`Row ${rowNum}: Question text must be at least 3 characters.`); continue; }
    if(!ansRaw){ errors.push(`Row ${rowNum}: Answer is empty.`); continue; }

    let rawType = get(cType);
    let type = rawType ? normalizeTestType(rawType) : '';
    if(rawType && !type){
      errors.push(`Row ${rowNum}: Unsupported type "${rawType}". Use mcq, msq, integer, true_false, or short.`);
      continue;
    }
    if(!type){
      if(!nonEmptyOpts.length){
        const low = ansRaw.toLowerCase();
        if(['true', 'false', 't', 'f', 'yes', 'no'].includes(low)) type = 'true_false';
        else if(Number.isFinite(Number(ansRaw))) type = 'integer';
        else type = 'short';
      } else {
        const exactSingle = opts.some(o => o.toLowerCase() === ansRaw.toLowerCase());
        type = (!exactSingle && /[,;|]/.test(ansRaw)) ? 'msq' : 'mcq';
      }
    }

    if(type === 'integer'){
      const num = Number(ansRaw);
      if(!Number.isFinite(num)){ errors.push(`Row ${rowNum}: "${ansRaw}" is not a valid integer/numeric answer.`); continue; }
      questions.push({ type: 'integer', text, options: [], correct: num, marks });
    } else if(type === 'short'){
      questions.push({ type: 'short', text, options: [], correct: ansRaw, marks });
    } else if(type === 'true_false'){
      const low = ansRaw.toLowerCase();
      let idx = -1;
      if(['true', 't', '1', 'a', 'yes'].includes(low)) idx = 0;
      else if(['false', 'f', '0', '2', 'b', 'no'].includes(low)) idx = 1;
      if(idx < 0){ errors.push(`Row ${rowNum}: Invalid True/False answer "${ansRaw}". Use True or False.`); continue; }
      questions.push({ type: 'true_false', text, options: ['True', 'False'], correct: idx, marks });
    } else if(type === 'msq'){
      if(opts.length < 2 || opts.some(o => !o)){ errors.push(`Row ${rowNum} (msq): Fill at least 2 options with no blank gaps.`); continue; }
      const tokens = ansRaw.split(/[,;|]+/).map(x => x.trim()).filter(Boolean);
      const idxs = [...new Set(tokens.map(tok => resolveOptionIndex(tok, opts)).filter(idx => idx >= 0))].sort((a, b) => a - b);
      if(!idxs.length || idxs.length !== tokens.length){
        errors.push(`Row ${rowNum} (msq): Could not match answer "${ansRaw}" to provided options.`);
        continue;
      }
      questions.push({ type: 'msq', text, options: opts, correct: idxs, marks });
    } else {
      if(opts.length < 2 || opts.some(o => !o)){ errors.push(`Row ${rowNum} (mcq): Fill at least 2 options with no blank gaps.`); continue; }
      const idx = resolveOptionIndex(ansRaw, opts);
      if(idx < 0){ errors.push(`Row ${rowNum} (mcq): Could not match answer "${ansRaw}" to options A–${String.fromCharCode(64 + opts.length)}.`); continue; }
      questions.push({ type: 'mcq', text, options: opts, correct: idx, marks });
    }
    summary.total++;
    summary[type]++;
  }
  return { questions, errors, summary };
}

export function evalTestAttemptAnswer(q, userAns, keyAns){
  const type = (q && q.type) || 'mcq';
  if(type === 'msq'){
    if(!Array.isArray(userAns) || !userAns.length) return { answered: false, correct: false };
    const norm = arr => [...new Set((Array.isArray(arr) ? arr : [arr])
      .filter(v => v !== '' && v !== null && v !== undefined && Number.isInteger(Number(v)))
      .map(Number))].sort((a, b) => a - b);
    const u = norm(userAns);
    if(!u.length) return { answered: false, correct: false };
    const k = norm(keyAns);
    return { answered: true, correct: k.length > 0 && u.length === k.length && u.every((v, i) => v === k[i]) };
  }
  if(type === 'integer'){
    if(userAns === undefined || userAns === null || typeof userAns === 'object' || typeof userAns === 'boolean') return { answered: false, correct: false };
    const rawU = String(userAns).trim();
    if(!rawU) return { answered: false, correct: false };
    const uNum = Number(rawU), kNum = Number(String(keyAns ?? '').trim());
    return { answered: true, correct: Number.isFinite(uNum) && Number.isFinite(kNum) && Math.abs(uNum - kNum) < 1e-9 };
  }
  if(type === 'short'){
    if(userAns === undefined || userAns === null || typeof userAns === 'object' || typeof userAns === 'boolean') return { answered: false, correct: false };
    const normStr = s => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
    const uStr = normStr(userAns);
    if(!uStr) return { answered: false, correct: false };
    const accepted = String(keyAns ?? '').split('|').map(normStr).filter(Boolean);
    return { answered: true, correct: accepted.includes(uStr) };
  }
  if(userAns === undefined || userAns === null || userAns === '' || !Number.isInteger(Number(userAns))) return { answered: false, correct: false };
  return { answered: true, correct: Number(userAns) === Number(keyAns) };
}

export async function getTestMeta(hid){ try { const s = await freshGetDoc(FS.doc(db, 'hkTests', hid)); return s.exists() ? { id: s.id, ...s.data() } : null; } catch { return null; } }
export async function getTestPaper(hid){ try { const s = await freshGetDoc(FS.doc(db, 'hkTests', hid, 'paper', 'main')); return s.exists() ? { id: s.id, ...s.data() } : null; } catch { return null; } }
export async function getTestKeys(hid){ try { const s = await freshGetDoc(FS.doc(db, 'hkTestKeys', hid)); return s.exists() ? s.data() : null; } catch { return null; } }
export async function saveTest(h, user, meta, questions){
  const ownerUid = h.hostUid || user.uid;
  const reservedIds = new Set(questions.map(q => String(q?.id || '').trim()).filter(Boolean));
  const usedIds = new Set();
  let seq = 1;
  const answers = {}, qs = questions.map(rawQ => {
    const q = normalizeTestQuestion(rawQ);
    let id = String(q.id || '').trim();
    if(!id || usedIds.has(id)){
      while(usedIds.has('q' + seq) || reservedIds.has('q' + seq)) seq++;
      id = 'q' + seq;
    }
    usedIds.add(id);
    answers[id] = q.correct;
    return { id, type: q.type, text: q.text, options: q.options, marks: q.marks };
  });
  const total = qs.reduce((s, q) => s + q.marks, 0);
  const now = Date.now();
  const prevMeta = await getTestMeta(h.id).catch(() => null);
  const revealMode = (meta.revealMode || prevMeta?.revealMode) === 'ranks_only' ? 'ranks_only' : 'ranks_and_marks';
  await FS.setDoc(FS.doc(db, 'hkTestKeys', h.id), { hostUid: ownerUid, questions: qs, answers });
  await FS.setDoc(FS.doc(db, 'hkTests', h.id), {
    hostUid: ownerUid,
    hackathonId: h.id,
    title: meta.title,
    durationMin: +meta.durationMin || 30,
    startMs: meta.startMs || 0,
    endMs: meta.endMs || 0,
    resultRevealMs: +meta.resultRevealMs || 0,
    revealMode,
    ...(prevMeta?.revealedRanks ? { revealedRanks: prevMeta.revealedRanks } : {}),
    count: qs.length,
    total,
    updatedAtMs: now
  });
  await FS.setDoc(FS.doc(db, 'hkTests', h.id, 'paper', 'main'), {
    hostUid: ownerUid,
    hackathonId: h.id,
    questions: qs,
    updatedAtMs: now
  });
}

export function computeTeamTestMetrics(reg, atts = [], meta = null){
  const uidSet = new Set([reg?.uid, ...(Array.isArray(reg?.memberUids) ? reg.memberUids : [])].filter(Boolean));
  const latestByUid = new Map();
  (atts || []).forEach(a => {
    if(!a || !uidSet.has(a.uid) || !a.submittedAtMs) return;
    const prev = latestByUid.get(a.uid);
    if(!prev || (a.submittedAtMs || 0) > (prev.submittedAtMs || 0)) latestByUid.set(a.uid, a);
  });
  const memberAtts = [...latestByUid.values()];
  const declaredMembers = 1 + (Array.isArray(reg?.members) ? reg.members.length : 0);
  const teamSize = Math.max(1, Number(reg?.teamSize) || declaredMembers, memberAtts.length);
  const perMemberMax = Math.max(1, Number(meta?.total) || Number(memberAtts[0]?.total) || 100);
  const poolMax = teamSize * perMemberMax;
  const gradedAtts = memberAtts.filter(a => a.score != null && !a.pendingGrade);
  const earned = gradedAtts.reduce((s, a) => s + Number(a.score || 0), 0);
  const pendingCount = memberAtts.length - gradedAtts.length;
  const hasAnyScore = gradedAtts.length > 0;
  const equalizedPct = hasAnyScore ? Math.round((earned / poolMax) * 100) : null;
  const latestSubmittedAtMs = memberAtts.reduce((mx, a) => Math.max(mx, a.submittedAtMs || 0), 0);
  return {
    teamSize,
    perMemberMax,
    poolMax,
    earned,
    attemptedCount: memberAtts.length,
    gradedCount: gradedAtts.length,
    pendingCount,
    memberAtts,
    equalizedPct,
    latestSubmittedAtMs
  };
}

export async function publishTestSettings(hid, meta, regs = [], atts = [], opts = {}){
  if(!hid || !meta) return null;
  const activeRegs = (regs || []).filter(r => r && r.status !== 'rejected');
  const ranked = activeRegs.map(r => {
    const m = computeTeamTestMetrics(r, atts, meta);
    return { uid: r.uid, attemptedCount: m.attemptedCount, equalizedPct: m.equalizedPct, earned: m.earned, poolMax: m.poolMax, teamSize: m.teamSize };
  }).filter(x => x.equalizedPct != null)
    .sort((a, b) => (b.equalizedPct - a.equalizedPct) || (b.earned - a.earned));
  const totalTeams = ranked.length;
  const revealedRanks = {};
  ranked.forEach((x, idx) => {
    revealedRanks[x.uid] = { rank: idx + 1, totalTeams, equalizedPct: x.equalizedPct, earned: x.earned, poolMax: x.poolMax, teamSize: x.teamSize };
  });
  const revealMode = (opts.revealMode || meta.revealMode) === 'ranks_only' ? 'ranks_only' : 'ranks_and_marks';
  const resultRevealMs = opts.resultRevealMs !== undefined ? (+opts.resultRevealMs || 0) : (+meta.resultRevealMs || 0);
  await FS.updateDoc(FS.doc(db, 'hkTests', hid), {
    hostUid: meta.hostUid,
    revealMode,
    resultRevealMs,
    revealedRanks,
    updatedAtMs: Date.now()
  });
  return { revealMode, resultRevealMs, revealedRanks };
}
export async function syncTestPublicQuestions(hid, questions){
  if(!hid || !Array.isArray(questions) || !questions.length) return;
  try {
    const cleanQs = questions.map(q => ({ id: q.id, type: q.type || 'mcq', text: q.text, options: Array.isArray(q.options) ? q.options : [], marks: +q.marks || 1 }));
    await FS.setDoc(FS.doc(db, 'hkTests', hid, 'paper', 'main'), { hackathonId: hid, questions: cleanQs, updatedAtMs: Date.now() }, { merge: true });
  } catch {}
}
export async function startTestSession(hid, user){
  try {
    return await callTestProxy('hkStartTest', { hackathonId: hid });
  } catch(e){
    if(!e?.isBackendUnavailable && !isFnUnavailableErr(e)) throw e;
    if(!user?.uid) throw new Error('Sign in required.');
    const aid = `${hid}_${user.uid}`;
    const [reg, meta, attSnap] = await Promise.all([
      getRegistration(hid, user.uid, { fresh: true }),
      getTestMeta(hid),
      freshGetDoc(FS.doc(db, 'hkAttempts', aid))
    ]);
    if(!reg || reg.status === 'rejected') throw new Error('Only registered participants can take this test.');
    if(!meta) throw new Error('No test is set up for this hackathon.');
    const now = Date.now();
    const startMs = toMs(meta.startMs);
    const endMs = toMs(meta.endMs);
    if(startMs && now < startMs) throw new Error('The test has not started yet.');
    if(endMs && now > endMs) throw new Error('The test window is over.');
    const att0 = attSnap.exists() ? attSnap.data() : null;
    if(att0 && att0.submittedAtMs) throw new Error('You have already submitted this test.');

    const paper = await getTestPaper(hid);
    const paperQs = Array.isArray(paper?.questions) && paper.questions.length
      ? paper.questions
      : (Array.isArray(meta.questions) ? meta.questions : []);
    if(!paperQs.length){
      throw new Error('Test service could not be reached. Please ask the host to click Edit test → Save test once.');
    }

    let att = att0;
    if(!att){
      att = {
        hackathonId: hid,
        hostUid: meta.hostUid,
        uid: user.uid,
        startedAtMs: now,
        submittedAtMs: 0,
        score: null,
        total: meta.total || paperQs.reduce((s, q) => s + (+q.marks || 1), 0)
      };
      await FS.setDoc(FS.doc(db, 'hkAttempts', aid), att);
    }
    const limit = (+meta.durationMin || 30) * 60 * 1000;
    const startedAtMs = toMs(att.startedAtMs) || now;
    const rawDeadline = startedAtMs + limit;
    const deadlineMs = endMs > 0 ? Math.min(rawDeadline, endMs) : rawDeadline;
    return {
      questions: paperQs.map(q => ({ id: q.id, type: q.type || 'mcq', text: q.text, options: Array.isArray(q.options) ? q.options : [], marks: +q.marks || 1 })),
      startedAtMs,
      deadlineMs,
      endMs,
      title: meta.title || 'Screening test',
      resultRevealMs: toMs(meta.resultRevealMs),
      fallback: true
    };
  }
}
export async function submitTestSession(payload, user){
  try {
    return await callTestProxy('hkSubmitTest', payload);
  } catch(e){
    if(!e?.isBackendUnavailable && !isFnUnavailableErr(e)) throw e;
    const hid = String(payload?.hackathonId || '');
    if(!hid || !user?.uid) throw new Error('Sign in required.');
    const aid = `${hid}_${user.uid}`;
    const [meta, attSnap] = await Promise.all([
      getTestMeta(hid),
      freshGetDoc(FS.doc(db, 'hkAttempts', aid))
    ]);
    if(!meta) throw new Error('No test is set up for this hackathon.');
    const att = attSnap.exists() ? attSnap.data() : null;
    if(!att) throw new Error('Start the test first.');
    if(att.submittedAtMs) throw new Error('You have already submitted this test.');
    const now = Date.now();
    const limit = (+meta.durationMin || 30) * 60 * 1000;
    const startedAtMs = toMs(att.startedAtMs) || now;
    const endMs = toMs(meta.endMs);
    const effectiveDeadline = endMs > 0 ? Math.min(startedAtMs + limit, endMs) : (startedAtMs + limit);
    if(now > effectiveDeadline + 2 * 60 * 1000) throw new Error('Time is up. Your attempt was not accepted.');
    const ans = (payload?.answers && typeof payload.answers === 'object') ? payload.answers : {};
    const total = meta.total || att.total || (Array.isArray(meta.questions) ? meta.questions.reduce((s, q) => s + (+q.marks || 1), 0) : 0);
    const tabSwitches = Math.max(0, Math.min(99, Number(payload?.tabSwitches) || 0));
    const submitReason = String(payload?.submitReason || 'manual').slice(0, 30);
    await FS.updateDoc(FS.doc(db, 'hkAttempts', aid), {
      answers: ans,
      total,
      score: null,
      pendingGrade: true,
      tabSwitches,
      submitReason,
      submittedAtMs: now
    });
    return { score: null, total, pendingGrade: true };
  }
}
export function submitTestKeepalive(payload, idToken = ''){
  try {
    if(!idToken || typeof fetch !== 'function') return;
    fetch('/api/hkSubmitTest', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${idToken}`
      },
      body: JSON.stringify({ data: payload }),
      keepalive: true
    }).catch(() => {});
  } catch {}
}
export async function gradePendingAttempts(keys, atts = []){
  if(!keys?.questions?.length || !Array.isArray(atts) || !atts.length) return false;
  const pending = atts.filter(a => a && a.submittedAtMs && (a.pendingGrade || a.score == null));
  if(!pending.length) return false;
  let updated = false;
  await Promise.all(pending.map(async a => {
    try {
      const aid = a.id || `${a.hackathonId}_${a.uid}`;
      const ans = a.answers || {};
      let score = 0, total = 0, correctCount = 0, wrongCount = 0, skippedCount = 0;
      for(const q of keys.questions){
        const m = +q.marks || 1;
        total += m;
        const ev = evalTestAttemptAnswer(q, ans[q.id], keys.answers?.[q.id]);
        if(!ev.answered){ skippedCount++; continue; }
        if(ev.correct){ score += m; correctCount++; }
        else wrongCount++;
      }
      await FS.updateDoc(FS.doc(db, 'hkAttempts', aid), {
        score, total, correctCount, wrongCount, skippedCount, pendingGrade: false, gradedAtMs: Date.now()
      });
      Object.assign(a, { score, total, correctCount, wrongCount, skippedCount, pendingGrade: false });
      updated = true;
    } catch {}
  }));
  return updated;
}
export async function shareCoHostInvite(h){
  if(!h?.id) return false;
  const url = coHostInviteUrl(h.id);
  const title = `Co-host Invite · ${h.title || 'Hackathon'}`;
  const text = `You've been invited as a co-host for "${h.title || 'our hackathon'}" on Campus Connect One Hackathons.\nSign in as a Host with your invited Gmail to manage, edit, and review participants:`;
  try {
    if(navigator.share){
      await navigator.share({ title, text, url });
      return true;
    }
    await navigator.clipboard.writeText(`${text}\n${url}`);
    toast('Host invite link copied to clipboard');
    return true;
  } catch(e){
    if(e?.name === 'AbortError') return false;
    try { await navigator.clipboard.writeText(`${text}\n${url}`); toast('Host invite link copied'); return true; } catch { return false; }
  }
}
export async function removeTest(hid){
  await FS.deleteDoc(FS.doc(db, 'hkTests', hid, 'paper', 'main')).catch(() => {});
  await FS.deleteDoc(FS.doc(db, 'hkTests', hid));
  await FS.deleteDoc(FS.doc(db, 'hkTestKeys', hid));
}
export async function myAttempt(hid, uid){ try { const s = await freshGetDoc(FS.doc(db, 'hkAttempts', `${hid}_${uid}`)); return s.exists() ? s.data() : null; } catch { return null; } }
export async function hackathonAttempts(hid, hostUid){ return mapDocs(await freshGetDocs(FS.query(FS.collection(db, 'hkAttempts'), FS.where('hackathonId', '==', hid), FS.where('hostUid', '==', hostUid), FS.limit(1000)))); }

/* ---------------- registrations (host side) ---------------- */
export const updateRegistration = (id, patch) => FS.updateDoc(FS.doc(db, 'hkRegistrations', id), { ...patch, updatedAtMs: Date.now() });
export const getRegistration = async (hid, uid, { fresh = false } = {}) => {
  if(!hid || !uid) return null;
  try {
    const rf = FS.doc(db, 'hkRegistrations', `${hid}_${uid}`);
    const s = await (fresh ? freshGetDoc(rf) : safeGetDoc(rf));
    if(s.exists()) return { id: s.id, ...s.data() };
  } catch {}
  try {
    const q = FS.query(FS.collection(db, 'hkRegistrations'), FS.where('hackathonId', '==', hid), FS.where('memberUids', 'array-contains', uid), FS.limit(1));
    const snap = await (fresh ? freshGetDocs(q) : safeGetDocs(q));
    if(!snap.empty){
      const d = snap.docs[0];
      return { id: d.id, ...d.data() };
    }
  } catch {}
  return null;
};
export const roundsOf = h => (h.rounds || []).filter(r => r.name);
export const REG_STATUS = ['registered', 'shortlisted', 'selected', 'waitlisted', 'rejected'];

/* ---------------- public URLs & live countdown ---------------- */
export const publicShareUrl = id => `${location.origin}/hackathon.html?id=${encodeURIComponent(id)}`;
export function countdownText(targetMs, now = Date.now()){
  const diff = Math.max(0, Math.floor((targetMs - now) / 1000));
  if(!diff) return '0s';
  const d = Math.floor(diff / 86400), h = Math.floor((diff % 86400) / 3600), m = Math.floor((diff % 3600) / 60), s = diff % 60;
  const p = n => String(n).padStart(2, '0');
  return d > 0 ? `${d}d ${p(h)}h ${p(m)}m ${p(s)}s` : `${p(h)}h ${p(m)}m ${p(s)}s`;
}
export function nextMilestone(h, reg = null, now = Date.now()){
  if(!h) return null;
  const rounds = roundsOf(h);
  const curRound = reg && rounds[reg.stage || 0];
  if(curRound?.endMs && curRound.endMs > now && (!curRound.startMs || now >= curRound.startMs)){
    return { label: `${curRound.name} ends in`, targetMs: curRound.endMs };
  }
  if(curRound?.startMs && curRound.startMs > now){
    return { label: `${curRound.name} starts in`, targetMs: curRound.startMs };
  }
  if(h.submission?.open !== false && h.submission?.deadlineMs && h.submission.deadlineMs > now && (!reg || reg.status !== 'rejected')){
    return { label: 'Submission closes in', targetMs: h.submission.deadlineMs };
  }
  if(!reg && h.regDeadlineMs && h.regDeadlineMs > now && !h.registrationClosed){
    return { label: 'Registration closes in', targetMs: h.regDeadlineMs };
  }
  if(h.startMs && h.startMs > now){
    return { label: 'Starts in', targetMs: h.startMs };
  }
  if(h.endMs && h.endMs > now){
    return { label: 'Ends in', targetMs: h.endMs };
  }
  return null;
}

async function imageToShareFile(imgUrl, slug){
  try {
    if(!imgUrl || imgUrl.startsWith('data:image/')) {
      // If it's already a data URL or missing, handle directly
      if(imgUrl && imgUrl.startsWith('data:image/')) {
        const res = await fetch(imgUrl);
        const blob = await res.blob();
        return new File([blob], `${slug}.jpg`, { type: 'image/jpeg' });
      }
      return null;
    }
    const res = await fetch(imgUrl, { mode: 'cors' });
    if(!res.ok) return null;
    const blob = await res.blob();
    if(['image/jpeg', 'image/png'].includes(blob.type)){
      const ext = blob.type === 'image/png' ? 'png' : 'jpg';
      return new File([blob], `${slug}.${ext}`, { type: blob.type });
    }
    const objUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = objUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width || 1200;
      canvas.height = img.naturalHeight || img.height || 630;
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      const jpgBlob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.9));
      if(jpgBlob) return new File([jpgBlob], `${slug}.jpg`, { type: 'image/jpeg' });
    } finally {
      URL.revokeObjectURL(objUrl);
    }
    return new File([blob], `${slug}.jpg`, { type: blob.type || 'image/jpeg' });
  } catch {
    return null;
  }
}

function createDefaultHackathonBannerDataUrl(title, subtitle){
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 630;
    const ctx = canvas.getContext('2d');

    const grad = ctx.createLinearGradient(0, 0, 1200, 630);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(0.5, '#1e1b4b');
    grad.addColorStop(1, '#312e81');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1200, 630);

    ctx.fillStyle = 'rgba(99, 102, 241, 0.15)';
    ctx.beginPath();
    ctx.arc(1050, 100, 250, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(14, 165, 233, 0.1)';
    ctx.beginPath();
    ctx.arc(150, 530, 300, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(99, 102, 241, 0.25)';
    ctx.strokeStyle = 'rgba(129, 140, 248, 0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(80, 80, 360, 48, 24);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#818cf8';
    ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
    ctx.fillText('⚡ CAMPUS CONNECT ONE HACKATHON', 110, 112);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 52px system-ui, -apple-system, sans-serif';
    let words = (title || 'Hackathon Event').split(' ');
    let line = '';
    let y = 220;
    let lines = [];
    for(let i = 0; i < words.length; i++) {
      let testLine = line + words[i] + ' ';
      let metrics = ctx.measureText(testLine);
      if(metrics.width > 1040 && i > 0) {
        lines.push(line);
        line = words[i] + ' ';
      } else {
        line = testLine;
      }
    }
    lines.push(line);
    lines.slice(0, 3).forEach((l, idx) => {
      ctx.fillText(l.trim(), 80, y + (idx * 68));
    });

    ctx.fillStyle = '#94a3b8';
    ctx.font = '24px system-ui, -apple-system, sans-serif';
    ctx.fillText(subtitle || 'Official Hackathon Portal', 80, 470);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.fillRect(80, 520, 1040, 2);

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
    ctx.fillText('🚀 Register Now · Build, Innovate & Win Exciting Prizes', 80, 565);

    return canvas.toDataURL('image/jpeg', 0.92);
  } catch {
    return '';
  }
}

/* ---------------- sharing (3 roles: host / applicant / public) ---------------- */
export async function shareHackathon(h, role = 'public'){
  if(!h || !h.id) return false;
  // purane callers 'participant' bhejte the, use public maano
  if(!['host', 'applicant', 'public'].includes(role)) role = 'public';

  const url = publicShareUrl(h.id);
  const title = h.title || 'Hackathon on Campus Connect One';
  const slug = title.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'hackathon';

  const when = dateRange(h.startMs, h.endMs);
  const venue = h.mode === 'online'
    ? 'Online'
    : [h.venue, h.college, h.city].filter(Boolean).join(', ') || 'Campus Venue';
  const modeLabel = h.mode === 'hybrid' ? ' (Hybrid)' : '';
  const organizer = h.brandName || h.hostName || h.college || 'Campus Connect One';
  const prize = h.prizePool ? `${money(h.prizePool)} prize pool` : 'Prizes, perks & swag';
  const fee = h.fee ? `₹${Number(h.fee).toLocaleString('en-IN')}` : 'Free';

  const COPY = {
    host: {
      intro: `🚀 We're hosting ${title} on Campus Connect One!`,
      cta: '📌 Explore tracks, schedule, submissions & register your team here:'
    },
    applicant: {
      intro: `🙌 I've registered for ${title} on Campus Connect One. Join me!`,
      cta: '📌 Check the details and register your team here:'
    },
    public: {
      intro: `🚀 You're invited to ${title} on Campus Connect One.`,
      cta: '📌 View full details, tracks & schedule, and register here:'
    }
  };
  const { intro, cta } = COPY[role];

  // textBody me link NAHI hai
  const lines = [
    intro,
    h.tagline ? `✨ "${h.tagline}"` : '',
    '',
    `🏢 Organized by: ${organizer}`,
    `📅 Date: ${when}`,
    `📍 Venue: ${venue}${modeLabel}`,
    `🏆 ${prize}`,
    `🎟️ Entry: ${fee}`,
    '',
    cta
  ];
  // dobara khali line na aaye
  const textBody = lines
    .filter((l, i, a) => !(l === '' && (i === 0 || a[i - 1] === '')))
    .join('\n');

  // fullText me link ek baar, end me
  const fullText = `${textBody}\n${url}`;

  let imgUrl = safeUrl(h.bannerURL || h.thumbURL);
  if(!imgUrl){
    imgUrl = createDefaultHackathonBannerDataUrl(title, h.college || h.hostName || 'Campus Connect One');
  }

  try {
    if(navigator.share){
      // 1) Image ke saath: link fullText me, `url` field NAHI
      const file = await imageToShareFile(imgUrl, slug);
      if(file && navigator.canShare){
        const withFile = { title, text: fullText, files: [file] };
        if(navigator.canShare(withFile)){
          await navigator.share(withFile);
          return true;
        }
      }
      // 2) Bina image: text me link NAHI, `url` field me link
      await navigator.share({ title, text: textBody, url });
      return true;
    }
    // 3) Desktop fallback
    await navigator.clipboard.writeText(fullText);
    toast('Event details & link copied to clipboard');
    return true;
  } catch(e){
    if(e?.name === 'AbortError') return false;
    try {
      await navigator.clipboard.writeText(fullText);
      toast('Event details & link copied');
      return true;
    } catch { return false; }
  }
}

/* ---------------- Feature 1: Add to Calendar (.ics + Google Calendar) ---------------- */
function icsUtcStamp(ms){
  const d = new Date(Number(ms) || Date.now());
  const p = n => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}
function icsEsc(s = ''){
  return String(s || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}
export function calendarEventLocation(h){
  if(!h) return '';
  return h.mode === 'online'
    ? 'Online (Campus Connect One)'
    : [h.venue, h.college, h.city, h.state].filter(Boolean).join(', ') || 'Campus Venue';
}
export function googleCalendarUrl(h){
  if(!h) return '#';
  const start = toMs(h.startMs) || Date.now();
  const endRaw = toMs(h.endMs);
  const end = endRaw > start ? endRaw : start + 2 * 3600 * 1000;
  const dates = `${icsUtcStamp(start)}/${icsUtcStamp(end)}`;
  const url = publicShareUrl(h.id);
  const desc = [h.tagline || '', '', `Organised by: ${h.brandName || h.hostName || h.college || 'Campus Connect One'}`, `Event link: ${url}`].filter(Boolean).join('\n');
  const qs = new URLSearchParams({
    action: 'TEMPLATE',
    text: h.title || 'Hackathon',
    dates,
    details: desc,
    location: calendarEventLocation(h)
  });
  return `https://calendar.google.com/calendar/render?${qs.toString()}`;
}
export function buildHackathonIcs(h){
  if(!h) return '';
  const start = toMs(h.startMs) || Date.now();
  const endRaw = toMs(h.endMs);
  const end = endRaw > start ? endRaw : start + 2 * 3600 * 1000;
  const url = publicShareUrl(h.id);
  const loc = calendarEventLocation(h);
  const desc = [h.tagline || '', `Organised by: ${h.brandName || h.hostName || h.college || 'Campus Connect One'}`, `Event link: ${url}`].filter(Boolean).join('\n');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Campus Connect One//Hackathons//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${icsEsc(h.id || 'hk')}@campusconnectone.online`,
    `DTSTAMP:${icsUtcStamp(Date.now())}`,
    `DTSTART:${icsUtcStamp(start)}`,
    `DTEND:${icsUtcStamp(end)}`,
    `SUMMARY:${icsEsc(h.title || 'Hackathon')}`,
    `DESCRIPTION:${icsEsc(desc)}`,
    `LOCATION:${icsEsc(loc)}`,
    `URL:${icsEsc(url)}`,
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');
}
export function downloadHackathonIcs(h){
  if(!h) return false;
  const ics = buildHackathonIcs(h);
  const slug = String(h.title || 'hackathon').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'hackathon';
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${slug}.ics`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 600);
  toast('Calendar invite (.ics) downloaded');
  return true;
}

/* ---------------- Feature 2: Save / Bookmark Hackathons ---------------- */
const bmKey = uid => `hk-bm-${uid || 'anon'}`;
function readLocalBookmarks(uid){
  try {
    const raw = localStorage.getItem(bmKey(uid));
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.filter(Boolean) : []);
  } catch { return new Set(); }
}
function writeLocalBookmarks(uid, set){
  try { localStorage.setItem(bmKey(uid), JSON.stringify([...set])); } catch {}
}
export async function getBookmarks(uid){
  if(!uid) return new Set();
  const cached = readLocalBookmarks(uid);
  try {
    const s = await safeGetDoc(FS.doc(db, 'hkBookmarks', uid));
    if(s.exists()){
      const ids = new Set(Array.isArray(s.data()?.ids) ? s.data().ids.filter(Boolean) : []);
      writeLocalBookmarks(uid, ids);
      return ids;
    }
  } catch {}
  return cached;
}
export function watchBookmarks(uid, cb){
  if(!uid){ cb(new Set()); return () => {}; }
  cb(readLocalBookmarks(uid));
  return FS.onSnapshot(FS.doc(db, 'hkBookmarks', uid), s => {
    const ids = new Set(s.exists() && Array.isArray(s.data()?.ids) ? s.data().ids.filter(Boolean) : []);
    writeLocalBookmarks(uid, ids);
    cb(ids);
  }, () => cb(readLocalBookmarks(uid)));
}
export async function toggleBookmark(uid, hid, curSet = new Set()){
  if(!uid || !hid) throw new Error('Sign in to save hackathons.');
  const next = new Set(curSet);
  let saved = false;
  if(next.has(hid)) next.delete(hid);
  else { next.add(hid); saved = true; }
  writeLocalBookmarks(uid, next);
  try {
    await FS.setDoc(FS.doc(db, 'hkBookmarks', uid), { uid, ids: [...next], updatedAtMs: Date.now() }, { merge: true });
  } catch(err){
    console.warn('bookmark sync error', err);
  }
  toast(saved ? 'Saved to bookmarks' : 'Removed from saved');
  return { ids: next, saved };
}

/* ---------------- Feature 3: Team Invite Link / Code ---------------- */
const CODE_ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function generateTeamCode(){
  let out = '';
  for(let i = 0; i < 6; i++) out += CODE_ALPHA[Math.floor(Math.random() * CODE_ALPHA.length)];
  return out;
}
export const teamInviteUrl = (hid, code) =>
  `${location.origin}/hackthons-portal.html?team=${encodeURIComponent(String(code || '').trim().toUpperCase())}#/h/${encodeURIComponent(hid)}`;

export async function ensureTeamInviteCode(reg, h, rotate = false, forceSync = false){
  if(!reg?.id || !reg?.hackathonId) throw new Error('Registration not found.');
  if(reg.teamCode && !rotate && !forceSync) return reg.teamCode;
  const oldCode = reg.teamCode || '';
  let code = (!rotate && reg.teamCode) ? reg.teamCode : '';
  if(!code){
    for(let attempt = 0; attempt < 5; attempt++){
      const cand = generateTeamCode();
      const cRef = FS.doc(db, 'hkTeamCodes', cand);
      const snap = await freshGetDoc(cRef).catch(() => null);
      if(!snap || !snap.exists()){ code = cand; break; }
    }
    if(!code) code = generateTeamCode() + String(Date.now()).slice(-2);
  }
  const preApprovedHashes = [...new Set(
    (await Promise.all((Array.isArray(reg.members) ? reg.members : [])
      .filter(m => m && !m.uid && (m.email || m.emailHash))
      .map(m => m.emailHash ? Promise.resolve(m.emailHash) : hashEmail(m.email))))
      .filter(Boolean)
  )];
  const claimedHashes = [...new Set(
    (await Promise.all((Array.isArray(reg.members) ? reg.members : [])
      .filter(m => m && m.uid && (m.email || m.emailHash))
      .map(m => m.emailHash ? Promise.resolve(m.emailHash) : hashEmail(m.email))))
      .filter(Boolean)
  )];
  const now = Date.now();
  await FS.setDoc(FS.doc(db, 'hkTeamCodes', code), {
    code,
    regId: reg.id,
    hackathonId: reg.hackathonId,
    rootUid: regRootUid(reg),
    leaderUid: regLeaderUid(reg),
    teamName: reg.teamName || reg.name || '',
    leaderName: reg.name || '',
    college: reg.college || '',
    teamMax: +h?.teamMax || Math.max(1, Number(reg.teamSize) || 4),
    teamSize: Math.max(1, Number(reg.teamSize) || ((reg.members || []).length + 1)),
    posterURL: h?.bannerURL || h?.thumbURL || '',
    preApprovedHashes,
    claimedHashes,
    updatedAtMs: now
  }, { merge: true });
  if(code !== oldCode){
    await FS.updateDoc(FS.doc(db, 'hkRegistrations', reg.id), {
      teamCode: code,
      updatedAtMs: now
    });
  }
  if(oldCode && oldCode !== code){
    FS.deleteDoc(FS.doc(db, 'hkTeamCodes', oldCode)).catch(() => {});
  }
  return code;
}

export async function lookupTeamCode(rawCode){
  const code = String(rawCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if(code.length < 4) throw new Error('Enter a valid team invite code.');
  const cs = await freshGetDoc(FS.doc(db, 'hkTeamCodes', code));
  if(!cs.exists()) throw new Error('Team code not found or expired.');
  const c = cs.data();
  const h = await fetchOne(c.hackathonId, { fresh: true }).catch(() => null);
  return { code, codeDoc: c, reg: null, h };
}

export async function joinTeamByCodeOrRequest(h, user, hk, site, rawCode, overrides = {}){
  if(!user?.uid) throw new Error('Sign in required.');
  const code = String(rawCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if(!code) throw new Error('Enter a team invite code.');
  const existingForMe = await getRegistration(h.id, user.uid, { fresh: true });
  if(existingForMe) throw new Error('You are already part of a registration for this hackathon.');

  const em = String(overrides?.email || hk?.email || user.email || '').trim().toLowerCase();
  if(em && await checkBannedEmail(em)){
    throw new Error('This account is restricted from registering.');
  }

  const cs = await freshGetDoc(FS.doc(db, 'hkTeamCodes', code));
  if(!cs.exists()) throw new Error('Invalid or expired team invite code.');
  const c = cs.data();
  if(c.hackathonId !== h.id) throw new Error('This team code belongs to a different hackathon.');
  if(c.rootUid === user.uid || c.leaderUid === user.uid){
    throw new Error('You are already the leader of this team.');
  }

  const name = String(overrides?.name || hk?.displayName || site?.displayName || user.displayName || 'Teammate').trim();
  const phone = String(overrides?.phone || hk?.phone || '').replace(/\D/g, '').slice(-10);
  const college = String(overrides?.college || hk?.college || site?.college || '').trim();
  const course = String(overrides?.course || hk?.course || site?.course || '').trim();
  const year = String(overrides?.year || hk?.year || site?.year || '').trim();
  const myHash = em ? await hashEmail(em) : '';
  const preApproved = !!(myHash && Array.isArray(c.preApprovedHashes) && c.preApprovedHashes.includes(myHash));

  if(preApproved){
    const regRef = FS.doc(db, 'hkRegistrations', c.regId);
    const tmRef = FS.doc(db, 'hkTeamMembers', `${h.id}_${user.uid}`);
    const codeRef = FS.doc(db, 'hkTeamCodes', code);
    let joinedReg = null;
    await FS.runTransaction(db, async tx => {
      const [rs, hs] = await Promise.all([tx.get(regRef), tx.get(FS.doc(db, 'hkHackathons', h.id))]);
      if(!rs.exists()) throw new Error('Team registration no longer exists.');
      const curReg = rs.data();
      const curH = hs.exists() ? hs.data() : h;
      if(curReg.status === 'rejected') throw new Error('This team registration is no longer active.');
      if((curReg.teamMode || 'solo') !== 'team') throw new Error('This registration is solo-only.');
      if(curReg.uid === user.uid) throw new Error('You are already part of this team.');
      const prevMems = Array.isArray(curReg.members) ? curReg.members : [];
      const prevUids = Array.isArray(curReg.memberUids) ? curReg.memberUids : [];
      if(prevUids.includes(user.uid)) throw new Error('You have already joined this team.');
      const maxSize = +curH.teamMax || 1;
      const curSize = +curReg.teamSize || (1 + prevMems.length);

      let matchedIdx = prevMems.findIndex(m => m && !m.uid && String(m.email || '').trim().toLowerCase() === em);
      let nextMems, nextSize;
      if(matchedIdx >= 0){
        nextMems = prevMems.map((m, idx) => idx === matchedIdx ? {
          ...m,
          uid: user.uid,
          verified: true,
          joinedAtMs: Date.now(),
          name: m.name || name,
          phone: m.phone || phone,
          college: m.college || college,
          course: m.course || course,
          year: m.year || year
        } : m);
        nextSize = Math.max(curSize, 1 + nextMems.length);
      } else {
        if(curSize >= maxSize) throw new Error(`This team is already full (${curSize}/${maxSize} members).`);
        nextMems = [...prevMems, { uid: user.uid, verified: true, joinedAtMs: Date.now(), name, email: em, phone, college, course, year, role: 'Member' }];
        nextSize = curSize + 1;
      }
      if(nextSize > maxSize) throw new Error(`This team is already full (${curSize}/${maxSize} members).`);

      const nextUids = [...prevUids, user.uid];
      tx.update(regRef, {
        members: nextMems,
        memberUids: nextUids,
        teamSize: nextSize,
        updatedAtMs: Date.now()
      });
      tx.set(tmRef, {
        hackathonId: h.id,
        regId: c.regId,
        leaderUid: curReg.uid,
        uid: user.uid,
        teamCode: code,
        joinedAtMs: Date.now()
      });
      const prevClaimed = Array.isArray(c.claimedHashes) ? c.claimedHashes : [];
      const nextClaimed = myHash && !prevClaimed.includes(myHash) ? [...prevClaimed, myHash] : prevClaimed;
      tx.update(codeRef, {
        teamSize: nextSize,
        claimedHashes: nextClaimed,
        updatedAtMs: Date.now()
      });
      joinedReg = { id: rs.id, ...curReg, members: nextMems, memberUids: nextUids, teamSize: nextSize };
    });
    syncEmailDirectoryEntry(user, { displayName: name, college, course, year });
    return { mode: 'joined', reg: joinedReg };
  }

  const maxSlots = +h?.teamMax || +c.teamMax || 1;
  if((+c.teamSize || 1) >= maxSlots){
    throw new Error(`This team is already full (${c.teamSize}/${maxSlots} members).`);
  }

  const reqId = `${h.id}_${user.uid}`;
  const reqDoc = {
    id: reqId,
    hackathonId: h.id,
    regId: c.regId,
    teamCode: code,
    teamName: c.teamName || '',
    leaderUid: c.leaderUid,
    rootUid: c.rootUid || c.leaderUid,
    requesterUid: user.uid,
    name,
    email: em,
    phone,
    college,
    course,
    year,
    status: 'pending',
    approvalSeenAtMs: 0,
    createdAtMs: Date.now(),
    updatedAtMs: Date.now()
  };
  await FS.setDoc(FS.doc(db, 'hkTeamRequests', reqId), reqDoc);
  syncEmailDirectoryEntry(user, { displayName: name, college, course, year });
  notify({
    toUid: c.leaderUid,
    fromUid: user.uid,
    hackathonId: h.id,
    type: 'registration',
    title: 'Team join request received',
    body: `${name} requested to join Team ${c.teamName || code} for ${h.title}.`
  }).catch(() => {});
  return { mode: 'requested', request: reqDoc };
}

export async function joinTeamByCode(h, user, hk, site, rawCode, overrides = {}){
  return joinTeamByCodeOrRequest(h, user, hk, site, rawCode, overrides);
}

export function watchLeaderTeamRequests(uid, cb){
  if(!uid){ cb([]); return () => {}; }
  let byLeader = [], byRoot = [];
  const emit = () => {
    const map = new Map();
    [...byLeader, ...byRoot].forEach(r => { if(r && r.status === 'pending' && !map.has(r.id)) map.set(r.id, r); });
    cb([...map.values()].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)));
  };
  const u1 = FS.onSnapshot(FS.query(FS.collection(db, 'hkTeamRequests'), FS.where('leaderUid', '==', uid), FS.limit(100)),
    s => { byLeader = mapDocs(s); emit(); }, () => { byLeader = []; emit(); });
  const u2 = FS.onSnapshot(FS.query(FS.collection(db, 'hkTeamRequests'), FS.where('rootUid', '==', uid), FS.limit(100)),
    s => { byRoot = mapDocs(s); emit(); }, () => { byRoot = []; emit(); });
  return () => { u1?.(); u2?.(); };
}

export function watchMyTeamRequests(uid, cb){
  if(!uid){ cb([]); return () => {}; }
  return FS.onSnapshot(FS.query(FS.collection(db, 'hkTeamRequests'), FS.where('requesterUid', '==', uid), FS.limit(100)),
    s => cb(mapDocs(s).sort((a, b) => (b.updatedAtMs || b.createdAtMs || 0) - (a.updatedAtMs || a.createdAtMs || 0))),
    () => cb([]));
}

export async function markTeamRequestApprovalSeen(reqId){
  if(!reqId) return;
  try { await FS.updateDoc(FS.doc(db, 'hkTeamRequests', reqId), { approvalSeenAtMs: Date.now(), updatedAtMs: Date.now() }); } catch {}
}

export async function approveTeamRequest(req, h){
  if(!req?.id || !req?.regId || !req?.requesterUid) throw new Error('Invalid team request.');
  const regRef = FS.doc(db, 'hkRegistrations', req.regId);
  const reqRef = FS.doc(db, 'hkTeamRequests', req.id);
  const tmRef = FS.doc(db, 'hkTeamMembers', `${req.hackathonId}_${req.requesterUid}`);
  const hackRef = FS.doc(db, 'hkHackathons', req.hackathonId);
  const now = Date.now();
  let nextReg = null;
  await FS.runTransaction(db, async tx => {
    const [rs, reqSnap, hs] = await Promise.all([tx.get(regRef), tx.get(reqRef), tx.get(hackRef)]);
    if(!rs.exists()) throw new Error('Team registration not found.');
    const curReg = rs.data();
    const curH = hs.exists() ? hs.data() : (h || {});
    if(curReg.status === 'rejected') throw new Error('Cannot add members to a rejected team.');
    const prevMems = Array.isArray(curReg.members) ? curReg.members : [];
    const prevUids = Array.isArray(curReg.memberUids) ? curReg.memberUids : [];
    if(prevUids.includes(req.requesterUid) || curReg.uid === req.requesterUid){
      tx.update(reqRef, { status: 'approved', updatedAtMs: now });
      nextReg = { id: rs.id, ...curReg };
      return;
    }
    const maxSize = +curH.teamMax || 1;
    const curSize = +curReg.teamSize || (1 + prevMems.length);
    const reqEm = String(req.email || '').trim().toLowerCase();
    const matchedIdx = prevMems.findIndex(m => m && !m.uid && String(m.email || '').trim().toLowerCase() === reqEm);
    let nextMems, nextSize;
    if(matchedIdx >= 0){
      nextMems = prevMems.map((m, i) => i === matchedIdx ? {
        ...m, uid: req.requesterUid, verified: true, joinedAtMs: now,
        name: req.name || m.name, phone: req.phone || m.phone, college: req.college || m.college,
        course: req.course || m.course, year: req.year || m.year
      } : m);
      nextSize = Math.max(curSize, 1 + nextMems.length);
    } else {
      if(curSize >= maxSize) throw new Error(`Team is already at max capacity (${curSize}/${maxSize}).`);
      nextMems = [...prevMems, {
        uid: req.requesterUid, verified: true, joinedAtMs: now,
        name: req.name || 'Teammate', email: reqEm, phone: req.phone || '',
        college: req.college || '', course: req.course || '', year: req.year || '', role: 'Member'
      }];
      nextSize = curSize + 1;
    }
    if(nextSize > maxSize) throw new Error(`Team capacity exceeded (${nextSize}/${maxSize}).`);
    const nextUids = [...prevUids, req.requesterUid];
    tx.update(regRef, { members: nextMems, memberUids: nextUids, teamSize: nextSize, updatedAtMs: now });
    if(reqSnap.exists()) tx.update(reqRef, { status: 'approved', leaderUid: regLeaderUid(curReg), updatedAtMs: now });
    tx.set(tmRef, {
      hackathonId: req.hackathonId,
      regId: req.regId,
      leaderUid: curReg.uid,
      uid: req.requesterUid,
      teamCode: req.teamCode || curReg.teamCode || '',
      joinedAtMs: now
    });
    nextReg = { id: rs.id, ...curReg, members: nextMems, memberUids: nextUids, teamSize: nextSize };
  });
  if(nextReg?.teamCode || req.teamCode){
    FS.updateDoc(FS.doc(db, 'hkTeamCodes', nextReg?.teamCode || req.teamCode), {
      teamSize: nextReg?.teamSize || 1,
      updatedAtMs: now
    }).catch(() => {});
  }
  notify({
    toUid: req.requesterUid,
    fromUid: regLeaderUid(nextReg) || req.leaderUid,
    hackathonId: req.hackathonId,
    type: 'approved',
    title: 'Team join request approved!',
    body: `You are now verified on Team ${nextReg?.teamName || req.teamName || ''} for ${h?.title || 'Hackathon'}.`
  }).catch(() => {});
  return nextReg;
}

export async function rejectTeamRequest(req){
  if(!req?.id) throw new Error('Invalid team request.');
  await FS.updateDoc(FS.doc(db, 'hkTeamRequests', req.id), { status: 'rejected', updatedAtMs: Date.now() });
}

/* ---------------- Feature 4: Find Teammates Board (No Email/Phone/Code Public) ---------------- */
export async function fetchTeammatePosts(hid){
  if(!hid) return [];
  try {
    const snap = await freshGetDocs(FS.query(FS.collection(db, 'hkTeammatePosts'), FS.where('hackathonId', '==', hid), FS.limit(120)));
    return mapDocs(snap).sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
  } catch { return []; }
}
export async function saveTeammatePost(hid, user, data){
  if(!hid || !user?.uid) throw new Error('Sign in required.');
  const pid = `${hid}_${user.uid}`;
  const cleanSkills = Array.isArray(data.skills)
    ? data.skills.map(s => String(s || '').trim()).filter(Boolean).slice(0, 8)
    : String(data.skills || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 8);
  const payload = {
    hackathonId: hid,
    uid: user.uid,
    name: String(data.name || user.displayName || 'Student').trim().slice(0, 80),
    college: String(data.college || '').trim().slice(0, 120),
    role: String(data.role || 'Developer').trim().slice(0, 60),
    skills: cleanSkills,
    lookingFor: String(data.lookingFor || '').trim().slice(0, 160),
    note: String(data.note || '').trim().slice(0, 320),
    mode: data.mode === 'has_team' ? 'has_team' : 'looking_for_team',
    teamName: data.mode === 'has_team' ? String(data.teamName || '').trim().slice(0, 80) : '',
    openSlots: data.mode === 'has_team' ? Math.max(1, Math.min(10, Number(data.openSlots) || 1)) : 1,
    updatedAtMs: Date.now()
  };
  await FS.setDoc(FS.doc(db, 'hkTeammatePosts', pid), payload);
  return { id: pid, ...payload };
}
export async function deleteTeammatePost(hid, uid){
  if(!hid || !uid) return;
  await FS.deleteDoc(FS.doc(db, 'hkTeammatePosts', `${hid}_${uid}`));
}
export async function sendTeammatePing(hid, toUid, fromUser, fromHk, message){
  if(!hid || !toUid || !fromUser?.uid) throw new Error('Sign in required.');
  if(toUid === fromUser.uid) throw new Error('You cannot ping yourself.');
  const msg = String(message || '').trim().slice(0, 400);
  if(msg.length < 4) throw new Error('Write a short message (4+ characters).');
  await FS.addDoc(FS.collection(db, 'hkTeammatePings'), {
    hackathonId: hid,
    toUid,
    fromUid: fromUser.uid,
    fromName: String(fromHk?.displayName || fromUser.displayName || 'Participant').trim().slice(0, 80),
    fromCollege: String(fromHk?.college || '').trim().slice(0, 100),
    fromGithub: String(fromHk?.github || '').trim().slice(0, 140),
    fromLinkedin: String(fromHk?.linkedin || '').trim().slice(0, 140),
    message: msg,
    createdAtMs: Date.now()
  });
}
export async function fetchMyTeammatePings(uid, hid){
  if(!uid) return [];
  try {
    const snap = await freshGetDocs(FS.query(FS.collection(db, 'hkTeammatePings'), FS.where('toUid', '==', uid), FS.limit(100)));
    return mapDocs(snap).filter(p => !hid || p.hackathonId === hid).sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  } catch { return []; }
}
export const deleteTeammatePing = id => FS.deleteDoc(FS.doc(db, 'hkTeammatePings', id));

/* ---------------- Feature 5: Event Q&A ---------------- */
export async function fetchQuestions(hid){
  if(!hid) return [];
  try {
    const snap = await freshGetDocs(FS.query(FS.collection(db, 'hkQuestions'), FS.where('hackathonId', '==', hid), FS.limit(150)));
    return mapDocs(snap).sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.createdAtMs || 0) - (a.createdAtMs || 0));
  } catch { return []; }
}
export async function askQuestion(h, user, hk, questionText){
  if(!h?.id || !user?.uid) throw new Error('Sign in to ask a question.');
  const q = String(questionText || '').trim().slice(0, 600);
  if(q.length < 5) throw new Error('Please write at least 5 characters.');
  const docRef = await FS.addDoc(FS.collection(db, 'hkQuestions'), {
    hackathonId: h.id,
    hostUid: h.hostUid || '',
    authorUid: user.uid,
    authorName: String(hk?.displayName || user.displayName || 'Participant').trim().slice(0, 80),
    authorCollege: String(hk?.college || '').trim().slice(0, 100),
    question: q,
    answer: '',
    pinned: false,
    answeredBy: '',
    answeredAtMs: 0,
    createdAtMs: Date.now()
  });
  notify({
    toUid: h.hostUid,
    fromUid: user.uid,
    hackathonId: h.id,
    type: 'qa',
    title: 'New Q&A question',
    body: `${hk?.displayName || user.displayName || 'A participant'} asked: "${q.slice(0, 120)}"`
  }).catch(() => {});
  return docRef.id;
}
export async function answerQuestion(qid, user, hk, answerText, pinned = false){
  if(!qid || !user?.uid) throw new Error('Missing question.');
  const ans = String(answerText || '').trim().slice(0, 1200);
  await FS.updateDoc(FS.doc(db, 'hkQuestions', qid), {
    answer: ans,
    pinned: !!pinned,
    answeredBy: String(hk?.organiserName || hk?.displayName || user.displayName || 'Organiser').trim().slice(0, 80),
    answeredAtMs: ans ? Date.now() : 0,
    updatedAtMs: Date.now()
  });
}
export const deleteQuestion = qid => FS.deleteDoc(FS.doc(db, 'hkQuestions', qid));

/* ---------------- Feature 6: Single-Use Scannable QR Passes, Member Check-In & Volunteer Attendance Logs ---------------- */
export function randomInviteToken(prefix = 'tk'){
  const alpha = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let body = '';
  try {
    const arr = new Uint8Array(18);
    crypto.getRandomValues(arr);
    for(const v of arr) body += alpha[v % alpha.length];
  } catch {
    for(let i = 0; i < 18; i++) body += alpha[Math.floor(Math.random() * alpha.length)];
  }
  return `${prefix}_${body}`;
}

export function hasOfflineMode(h){
  if(!h) return false;
  if(h.mode && h.mode !== 'online') return true;
  const logiMode = h.submission?.logistics?.mode || '';
  if(logiMode === 'offline' || logiMode === 'hybrid') return true;
  const rds = roundsOf(h);
  return rds.some(r => /offline|venue|in-?person|campus|onsite/i.test(`${r.name || ''} ${r.desc || ''}`));
}

export function memberAttendanceKey(m, idx = 0){
  const raw = String(m?.uid || m?.email || m?.name || idx).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 14) || String(idx);
  return `m_${idx}_${raw}`;
}

export function regMembersList(reg){
  if(!reg) return [];
  const activeLeader = regLeaderUid(reg);
  const memberUids = Array.isArray(reg.memberUids) ? reg.memberUids : [];
  const creatorIsLeader = activeLeader === reg.uid;
  const out = [{
    key: 'leader',
    name: String(reg.name || 'Team Leader').trim(),
    email: String(reg.email || '').trim().toLowerCase(),
    college: String(reg.college || '').trim(),
    course: String(reg.course || '').trim(),
    year: String(reg.year || '').trim(),
    role: reg.teamMode === 'solo' ? 'Solo Participant' : (creatorIsLeader ? 'Team Leader' : 'Founder · Member'),
    isLeader: creatorIsLeader,
    isCreator: true,
    verified: true,
    uid: reg.uid || ''
  }];
  const mems = Array.isArray(reg.members) ? reg.members : [];
  mems.forEach((m, idx) => {
    if(!m) return;
    const isVerified = !!(m.uid && (memberUids.includes(m.uid) || m.verified));
    const isLeaderMem = !!(m.uid && m.uid === activeLeader);
    out.push({
      key: memberAttendanceKey(m, idx),
      name: String(m.name || `Member ${idx + 2}`).trim(),
      email: String(m.email || '').trim().toLowerCase(),
      college: String(m.college || '').trim(),
      course: String(m.course || '').trim(),
      year: String(m.year || '').trim(),
      role: isLeaderMem ? 'Team Leader' : String(m.role || 'Member').trim(),
      isLeader: isLeaderMem,
      isCreator: false,
      verified: isVerified,
      uid: m.uid || ''
    });
  });
  return out;
}

const QR_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function qrPassLegacySig(hid, regId, memberKey, salt = ''){
  const input = `${hid}|${regId}|${memberKey}|${salt}|cco_att_v2`;
  let h1 = 2166136261, h2 = 3735928559;
  for(let i = 0; i < input.length; i++){
    const c = input.charCodeAt(i);
    h1 ^= c; h1 = Math.imul(h1, 16777619);
    h2 ^= (c + i * 7); h2 = Math.imul(h2, 2654435761);
  }
  return ((h1 >>> 0).toString(36) + (h2 >>> 0).toString(36)).slice(0, 8).toUpperCase();
}

function qrHolderName(reg, memberKey = 'team'){
  if(!reg) return '';
  if(memberKey === 'team'){
    return String(reg.teamMode === 'solo' ? (reg.name || '') : (reg.teamName || reg.name || '')).trim().toLowerCase();
  }
  if(memberKey === 'leader'){
    return String(reg.name || '').trim().toLowerCase();
  }
  const mems = Array.isArray(reg.members) ? reg.members : [];
  for(let i = 0; i < mems.length; i++){
    if(memberAttendanceKey(mems[i], i) === memberKey){
      return String(mems[i]?.name || `Member ${i + 2}`).trim().toLowerCase();
    }
  }
  return String(reg.name || '').trim().toLowerCase();
}

function qrPassShortCode(hid, regId, memberKey, holderName, salt = ''){
  const input = `${hid}|${regId}|${memberKey}|${holderName}|${salt}|cco_att_v3`;
  let h1 = 2166136261, h2 = 3735928559;
  for(let i = 0; i < input.length; i++){
    const c = input.charCodeAt(i);
    h1 ^= c; h1 = Math.imul(h1, 16777619);
    h2 ^= (c + i * 7); h2 = Math.imul(h2, 2654435761);
  }
  const a = h1 >>> 0, b = h2 >>> 0;
  let out = '';
  for(let i = 0; i < 4; i++) out += QR_CODE_ALPHABET[(a >>> (i * 5)) & 31];
  for(let i = 0; i < 4; i++) out += QR_CODE_ALPHABET[(b >>> (i * 5)) & 31];
  return out;
}

export function qrPassToken(h, reg, memberKey = 'team'){
  if(!h?.id || !reg?.id) return '';
  const mk = String(memberKey || 'team').replace(/[^a-zA-Z0-9_-]/g, '') || 'team';
  const holder = qrHolderName(reg, mk);
  const salt = String(reg.createdAtMs || reg.uid || '1');
  return qrPassShortCode(h.id, reg.id, mk, holder, salt);
}

export function checkInPayload(h, reg, memberKey = 'team'){
  return qrPassToken(h, reg, memberKey);
}

export function parseCheckInToken(raw){
  const s = String(raw || '').trim();
  if(!s) return { kind: 'empty', regId: '', hid: '', memberKey: '', sig: '', token: '', query: '' };
  if(s.startsWith('CCO-ATT:')){
    const parts = s.split(':');
    return {
      kind: 'att',
      hid: parts[1] || '',
      regId: parts[2] || '',
      memberKey: parts[3] || 'team',
      sig: parts[4] || '',
      token: s,
      query: s
    };
  }
  const code = s.toUpperCase();
  if(/^[A-Z0-9]{6,9}$/.test(code)){
    return { kind: 'code', hid: '', regId: '', memberKey: 'team', sig: '', token: code, query: code };
  }
  return { kind: 'invalid', hid: '', regId: '', memberKey: '', sig: '', token: '', query: s };
}

export function isMemberCheckedIn(reg, memberKey){
  if(!reg) return false;
  const map = reg.checkedInMembers && typeof reg.checkedInMembers === 'object' ? reg.checkedInMembers : {};
  return !!(map[memberKey]?.checkedInAtMs);
}

export async function recordMemberCheckIn(h, reg, actor, { memberKey = 'team', method = 'qr', token = '' } = {}){
  if(!h?.id || !reg?.id) throw new Error('Registration record not found.');
  const now = Date.now();
  const actorUid = actor?.uid || '';
  const actorName = String(actor?.displayName || actor?.name || actor?.organiserName || actor?.email || 'Organiser').trim().slice(0, 80);
  const actorEmail = String(actor?.email || '').trim().toLowerCase();
  const members = regMembersList(reg);
  const targets = memberKey === 'team'
    ? members
    : members.filter(m => m.key === memberKey);

  if(!targets.length) throw new Error('Team member record not found.');

  const regRef = FS.doc(db, 'hkRegistrations', reg.id);
  let updatedData = null;
  const newlyMarked = [];

  await FS.runTransaction(db, async tx => {
    const snap = await tx.get(regRef);
    if(!snap.exists()) throw new Error('Registration record no longer exists.');
    const cur = snap.data();
    const used = Array.isArray(cur.usedQrTokens) ? [...cur.usedQrTokens] : [];
    const curMembersMap = (cur.checkedInMembers && typeof cur.checkedInMembers === 'object') ? { ...cur.checkedInMembers } : {};

    if(token && used.includes(token)){
      const prevAt = curMembersMap[memberKey === 'team' ? 'leader' : memberKey]?.checkedInAtMs || cur.checkedInAtMs || 0;
      const err = new Error(`QR pass already scanned & expired${prevAt ? ' (' + fmtSec(prevAt) + ')' : ''}.`);
      err.code = 'ALREADY_SCANNED';
      err.atMs = prevAt;
      throw err;
    }

    if(memberKey !== 'team' && curMembersMap[memberKey]?.checkedInAtMs){
      const err = new Error(`${curMembersMap[memberKey].name || 'Member'} already checked in at ${fmtSec(curMembersMap[memberKey].checkedInAtMs)}.`);
      err.code = 'ALREADY_SCANNED';
      err.atMs = curMembersMap[memberKey].checkedInAtMs;
      throw err;
    }

    const toMark = memberKey === 'team'
      ? targets.filter(m => !curMembersMap[m.key]?.checkedInAtMs)
      : targets;

    if(memberKey === 'team' && !toMark.length){
      const prevAt = cur.checkedInAtMs || curMembersMap.leader?.checkedInAtMs || 0;
      const err = new Error(`All members of ${cur.teamName || cur.name} are already checked in${prevAt ? ' (' + fmtSec(prevAt) + ')' : ''}.`);
      err.code = 'ALREADY_SCANNED';
      err.atMs = prevAt;
      throw err;
    }

    toMark.forEach(m => {
      const rec = {
        name: m.name,
        email: m.email,
        role: m.role,
        checkedInAtMs: now,
        checkedInByUid: actorUid,
        checkedInByName: actorName,
        checkedInByEmail: actorEmail,
        method,
        token: token || qrPassToken(h, { id: reg.id, ...cur }, m.key)
      };
      curMembersMap[m.key] = rec;
      newlyMarked.push({ key: m.key, ...rec });
    });

    if(token && !used.includes(token)) used.push(token);
    // Also mark individual tokens of members checked in by team pass as consumed so old single QR passes can't be reused misleadingly
    newlyMarked.forEach(m => {
      if(m.token && !used.includes(m.token)) used.push(m.token);
    });

    const patch = {
      attendanceStatus: 'checked_in',
      checkedInAtMs: cur.checkedInAtMs || now,
      checkedInByUid: cur.checkedInByUid || actorUid,
      checkedInByName: cur.checkedInByName || actorName,
      checkedInByEmail: cur.checkedInByEmail || actorEmail,
      checkedInMembers: curMembersMap,
      usedQrTokens: used.slice(-80),
      updatedAtMs: now
    };
    tx.update(regRef, patch);
    updatedData = { ...cur, ...patch, id: reg.id };
  });

  // Persist immutable per-member logs in hkAttendanceLogs (kept intact even if volunteer is removed & re-added)
  await Promise.all(newlyMarked.map(entry => FS.addDoc(FS.collection(db, 'hkAttendanceLogs'), {
    hackathonId: h.id,
    hostUid: h.hostUid || '',
    regId: reg.id,
    teamName: reg.teamMode === 'solo' ? reg.name : (reg.teamName || reg.name || 'Team'),
    leaderName: reg.name || '',
    memberKey: entry.key,
    memberName: entry.name,
    memberEmail: entry.email || '',
    volunteerUid: actorUid,
    volunteerName: actorName,
    volunteerEmail: actorEmail,
    method,
    qrToken: entry.token || token || '',
    verifiedAtMs: now
  }).catch(() => null)));

  return { ok: true, reg: updatedData, entries: newlyMarked, verifiedAtMs: now };
}

export async function verifyAndCheckInPass(h, regs, actor, rawInput, { targetMemberKey = '' } = {}){
  const parsed = parseCheckInToken(rawInput);
  if(parsed.kind === 'empty') throw new Error('Scan a QR pass or enter the exact 8-character QR Pass code.');
  if(parsed.hid && parsed.hid !== h?.id){
    const err = new Error('Wrong hackathon QR pass — this QR belongs to a different event.');
    err.code = 'WRONG_HACKATHON';
    throw err;
  }

  let match = null;
  let matchedKey = '';
  let matchedToken = '';

  if(parsed.kind === 'att'){
    const candidate = regs.find(r => r.id === parsed.regId);
    if(!candidate){
      const err = new Error('This QR pass does not match any active registration for this hackathon.');
      err.code = 'NOT_FOUND';
      throw err;
    }
    const mk = String(parsed.memberKey || 'team').replace(/[^a-zA-Z0-9_-]/g, '') || 'team';
    const expectedSig = qrPassLegacySig(h.id, candidate.id, mk, String(candidate.createdAtMs || candidate.uid || '1'));
    if(!parsed.sig || parsed.sig.toUpperCase() !== expectedSig){
      const err = new Error('Invalid or forged QR pass for this hackathon.');
      err.code = 'INVALID_PASS';
      throw err;
    }
    match = candidate;
    matchedKey = mk;
    matchedToken = parsed.token;
  } else if(parsed.kind === 'code'){
    for(const r of regs){
      if(!r || !r.id) continue;
      const scopes = ['team', ...regMembersList(r).map(m => m.key)];
      for(const sk of scopes){
        if(qrPassToken(h, r, sk) === parsed.token){
          match = r;
          matchedKey = sk;
          matchedToken = parsed.token;
          break;
        }
      }
      if(match) break;
    }
  }

  if(!match){
    const err = new Error('Invalid QR Pass code for this hackathon. Enter the exact 8-character pass code or scan an official QR pass.');
    err.code = 'INVALID_PASS';
    throw err;
  }
  if(match.status === 'rejected'){
    const err = new Error('This registration is not active for venue check-in.');
    err.code = 'NOT_ACTIVE';
    throw err;
  }

  const finalMemberKey = matchedKey || targetMemberKey || 'team';
  return recordMemberCheckIn(h, match, actor, {
    memberKey: finalMemberKey,
    method: 'qr',
    token: matchedToken
  });
}

export async function toggleCheckIn(reg, actor, checkedIn = true, h = null){
  if(!reg?.id) throw new Error('Registration not found.');
  if(checkedIn){
    if(h?.id){
      const res = await recordMemberCheckIn(h, reg, actor, { memberKey: 'team', method: 'manual' });
      return res.reg;
    }
    const now = Date.now();
    const membersMap = { ...(reg.checkedInMembers || {}) };
    regMembersList(reg).forEach(m => {
      if(!membersMap[m.key]?.checkedInAtMs){
        membersMap[m.key] = { name: m.name, email: m.email, role: m.role, checkedInAtMs: now, checkedInByUid: actor?.uid || '', checkedInByName: String(actor?.displayName || actor?.organiserName || 'Organiser').slice(0, 80), method: 'manual' };
      }
    });
    const patch = {
      attendanceStatus: 'checked_in',
      checkedInAtMs: now,
      checkedInByUid: actor?.uid || '',
      checkedInByName: String(actor?.displayName || actor?.organiserName || 'Organiser').slice(0, 80),
      checkedInMembers: membersMap,
      updatedAtMs: now
    };
    await updateRegistration(reg.id, patch);
    return patch;
  }
  const patch = {
    attendanceStatus: 'absent',
    checkedInAtMs: 0,
    checkedInByUid: '',
    checkedInByName: '',
    checkedInByEmail: '',
    checkedInMembers: {},
    usedQrTokens: [],
    updatedAtMs: Date.now()
  };
  await updateRegistration(reg.id, patch);
  return patch;
}

export async function fetchAttendanceLogs(hid){
  if(!hid) return [];
  try {
    const snap = await freshGetDocs(FS.query(FS.collection(db, 'hkAttendanceLogs'), FS.where('hackathonId', '==', hid), FS.limit(1000)));
    return mapDocs(snap).sort((a, b) => (b.verifiedAtMs || 0) - (a.verifiedAtMs || 0));
  } catch { return []; }
}

export function watchAttendanceLogs(hid, cb){
  if(!hid) return () => {};
  return FS.onSnapshot(FS.query(FS.collection(db, 'hkAttendanceLogs'), FS.where('hackathonId', '==', hid), FS.limit(1000)), snap => {
    const list = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.verifiedAtMs || 0) - (a.verifiedAtMs || 0));
    cb(list);
  }, () => {});
}

export function watchHackathonDoc(hid, cb){
  if(!hid) return () => {};
  return FS.onSnapshot(FS.doc(db, 'hkHackathons', hid), snap => {
    if(snap.exists()) cb({ id: snap.id, ...snap.data() });
  }, () => {});
}

export function watchHackathonRegistrations(hid, hostUid, cb){
  if(!hid) return () => {};
  const q = hostUid
    ? FS.query(FS.collection(db, 'hkRegistrations'), FS.where('hackathonId', '==', hid), FS.where('hostUid', '==', hostUid))
    : FS.query(FS.collection(db, 'hkRegistrations'), FS.where('hackathonId', '==', hid));
  return FS.onSnapshot(q, snap => {
    const list = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
    cb(list);
  }, () => {});
}

export function watchHackathonJudgeScores(hid, cb){
  if(!hid) return () => {};
  return FS.onSnapshot(FS.query(FS.collection(db, 'hkJudgeScores'), FS.where('hackathonId', '==', hid), FS.limit(1000)), snap => {
    cb(snap.docs.map(d => ({ id: d.id, ...d.data() })));
  }, () => {});
}

/* ---------------- Feature 7: Judges, Volunteers & Weighted Scoring Rubric ---------------- */
export function defaultRubric(){
  return [
    { id: 'innovation', label: 'Innovation & Originality', weight: 30, maxScore: 10 },
    { id: 'execution', label: 'Technical Execution', weight: 30, maxScore: 10 },
    { id: 'impact', label: 'Real-World Impact', weight: 25, maxScore: 10 },
    { id: 'pitch', label: 'Presentation & UX', weight: 15, maxScore: 10 }
  ];
}
export function normalizeRubric(raw){
  const list = Array.isArray(raw) && raw.length ? raw : defaultRubric();
  return list.slice(0, 8).map((c, idx) => ({
    id: String(c.id || `crit_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, ''),
    label: String(c.label || `Criterion ${idx + 1}`).trim().slice(0, 60),
    weight: Math.max(1, Math.min(100, Number(c.weight) || 25)),
    maxScore: Math.max(1, Math.min(100, Number(c.maxScore) || 10))
  })).filter(c => c.label);
}
export function computeWeightedScore(rubric, criteriaScores = {}){
  const list = normalizeRubric(rubric);
  let totalW = 0, earned = 0;
  for(const c of list){
    const raw = Number(criteriaScores?.[c.id]);
    const val = Number.isFinite(raw) ? Math.max(0, Math.min(c.maxScore, raw)) : 0;
    totalW += c.weight;
    earned += (val / c.maxScore) * c.weight;
  }
  if(totalW <= 0) return 0;
  return Math.round((earned / totalW) * 100);
}

export function isWinnersAnnounced(h){
  return !!(h?.submission?.winnerReveal?.announced);
}
export function isJudgePortalClosed(h, user = null){
  if(!h) return true;
  if(user && isHackHost(h, user)) return false;
  if(h.judgesPortalClosed) return true;
  if(h.status === 'closed') return true;
  if(isWinnersAnnounced(h)) return true;
  return false;
}
export function isVolunteerPortalClosed(h, user = null){
  if(!h) return true;
  if(user && isHackHost(h, user)) return false;
  if(h.volunteersPortalClosed) return true;
  if(h.status === 'closed') return true;
  if(isWinnersAnnounced(h)) return true;
  return false;
}

export function activeJudgesList(h){
  const structured = Array.isArray(h?.judges) ? h.judges : [];
  const byEmail = new Map();
  structured.forEach(j => {
    const em = String(j?.email || '').trim().toLowerCase();
    if(!em) return;
    byEmail.set(em, {
      name: String(j.name || em.split('@')[0]).trim().slice(0, 80),
      email: em,
      uid: j.uid || '',
      addedAtMs: Number(j.addedAtMs) || 0
    });
  });
  (Array.isArray(h?.judgeEmails) ? h.judgeEmails : []).forEach(raw => {
    const em = String(raw || '').trim().toLowerCase();
    if(em && !byEmail.has(em)){
      byEmail.set(em, { name: em.split('@')[0], email: em, uid: '', addedAtMs: 0 });
    }
  });
  return [...byEmail.values()];
}

export function activeVolunteersList(h){
  const structured = Array.isArray(h?.volunteers) ? h.volunteers : [];
  const byEmail = new Map();
  structured.forEach(v => {
    const em = String(v?.email || '').trim().toLowerCase();
    if(!em) return;
    byEmail.set(em, {
      name: String(v.name || em.split('@')[0]).trim().slice(0, 80),
      email: em,
      uid: v.uid || '',
      addedAtMs: Number(v.addedAtMs) || 0
    });
  });
  (Array.isArray(h?.volunteerEmails) ? h.volunteerEmails : []).forEach(raw => {
    const em = String(raw || '').trim().toLowerCase();
    if(em && !byEmail.has(em)){
      byEmail.set(em, { name: em.split('@')[0], email: em, uid: '', addedAtMs: 0 });
    }
  });
  return [...byEmail.values()];
}

export function isHackJudge(h, user){
  if(!h || !user) return false;
  const emails = Array.isArray(h.judgeEmails) ? h.judgeEmails.map(x => String(x).trim().toLowerCase()).filter(Boolean) : [];
  const em = (user.email || '').trim().toLowerCase();
  if(em) return emails.includes(em);
  return Array.isArray(h.judgeUids) && h.judgeUids.includes(user.uid);
}

export function isHackVolunteer(h, user){
  if(!h || !user) return false;
  const emails = Array.isArray(h.volunteerEmails) ? h.volunteerEmails.map(x => String(x).trim().toLowerCase()).filter(Boolean) : [];
  const em = (user.email || '').trim().toLowerCase();
  if(em) return emails.includes(em);
  return Array.isArray(h.volunteerUids) && h.volunteerUids.includes(user.uid);
}

export const judgeInviteUrl = (id, token = '') =>
  `${location.origin}/hackathons-judge.html?h=${encodeURIComponent(id)}${token ? '&token=' + encodeURIComponent(token) : ''}`;

export const volunteerInviteUrl = (id, token = '') =>
  `${location.origin}/hackathons-volunteer.html?h=${encodeURIComponent(id)}${token ? '&token=' + encodeURIComponent(token) : ''}`;

export async function updateHackJudges(hid, { judges, judgeEmails, judgeUids, judgeToken, judgesPortalClosed, rubric } = {}){
  const patch = { updatedAtMs: Date.now(), updatedAt: FS.serverTimestamp() };
  if(Array.isArray(judges)){
    const clean = [];
    const seen = new Set();
    judges.forEach(j => {
      const em = String(j?.email || '').trim().toLowerCase();
      if(!em || seen.has(em)) return;
      seen.add(em);
      clean.push({
        name: String(j.name || em.split('@')[0]).trim().slice(0, 80),
        email: em,
        uid: String(j.uid || ''),
        addedAtMs: Number(j.addedAtMs) || Date.now()
      });
    });
    patch.judges = clean.slice(0, 50);
    patch.judgeEmails = clean.map(j => j.email).slice(0, 50);
    patch.judgeUids = [...new Set(clean.map(j => j.uid).filter(Boolean))];
  } else {
    if(Array.isArray(judgeEmails)) patch.judgeEmails = [...new Set(judgeEmails.map(x => String(x).trim().toLowerCase()).filter(Boolean))].slice(0, 50);
    if(Array.isArray(judgeUids)) patch.judgeUids = [...new Set(judgeUids.filter(Boolean))];
  }
  if(typeof judgeToken === 'string' && judgeToken.trim()) patch.judgeToken = judgeToken.trim();
  if(typeof judgesPortalClosed === 'boolean') patch.judgesPortalClosed = judgesPortalClosed;
  if(Array.isArray(rubric)) patch.rubric = normalizeRubric(rubric);
  await FS.updateDoc(FS.doc(db, 'hkHackathons', hid), patch);
  return patch;
}

export async function updateHackVolunteers(hid, { volunteers, volunteerEmails, volunteerUids, volunteerToken, volunteersPortalClosed } = {}){
  const patch = { updatedAtMs: Date.now(), updatedAt: FS.serverTimestamp() };
  if(Array.isArray(volunteers)){
    const clean = [];
    const seen = new Set();
    volunteers.forEach(v => {
      const em = String(v?.email || '').trim().toLowerCase();
      if(!em || seen.has(em)) return;
      seen.add(em);
      clean.push({
        name: String(v.name || em.split('@')[0]).trim().slice(0, 80),
        email: em,
        uid: String(v.uid || ''),
        addedAtMs: Number(v.addedAtMs) || Date.now()
      });
    });
    patch.volunteers = clean.slice(0, 100);
    patch.volunteerEmails = clean.map(v => v.email).slice(0, 100);
    patch.volunteerUids = [...new Set(clean.map(v => v.uid).filter(Boolean))];
  } else {
    if(Array.isArray(volunteerEmails)) patch.volunteerEmails = [...new Set(volunteerEmails.map(x => String(x).trim().toLowerCase()).filter(Boolean))].slice(0, 100);
    if(Array.isArray(volunteerUids)) patch.volunteerUids = [...new Set(volunteerUids.filter(Boolean))];
  }
  if(typeof volunteerToken === 'string' && volunteerToken.trim()) patch.volunteerToken = volunteerToken.trim();
  if(typeof volunteersPortalClosed === 'boolean') patch.volunteersPortalClosed = volunteersPortalClosed;
  await FS.updateDoc(FS.doc(db, 'hkHackathons', hid), patch);
  return patch;
}

export async function patchHackathon(hid, patch = {}){
  if(!hid) throw new Error('Missing hackathon ID.');
  const next = { ...patch, updatedAtMs: Date.now(), updatedAt: FS.serverTimestamp() };
  await FS.updateDoc(FS.doc(db, 'hkHackathons', hid), next);
  return next;
}

export async function claimJudgeAccess(hid, user, token = ''){
  if(!hid || !user?.uid) return { ok: false, reason: 'invalid' };
  const h = await fetchOne(hid, { fresh: true });
  if(!h) return { ok: false, reason: 'not-found' };
  const isHost = isHackHost(h, user);
  const expectedToken = String(h.judgeToken || '').trim();
  if(!isHost && expectedToken && token && token !== expectedToken){
    return { ok: false, reason: 'token-expired', h };
  }
  if(!isHost && expectedToken && !token){
    return { ok: false, reason: 'token-required', h };
  }
  if(!isHackJudge(h, user) && !isHost) return { ok: false, reason: 'not-invited', h };
  const uids = Array.isArray(h.judgeUids) ? h.judgeUids : [];
  if(isHackJudge(h, user) && !uids.includes(user.uid)){
    await FS.updateDoc(FS.doc(db, 'hkHackathons', hid), {
      judgeUids: FS.arrayUnion(user.uid),
      updatedAtMs: Date.now(),
      updatedAt: FS.serverTimestamp()
    }).catch(() => {});
  }
  const jEntry = activeJudgesList(h).find(j => j.email === (user.email || '').trim().toLowerCase());
  return { ok: true, h, isHost, judgeEntry: jEntry || null };
}

export async function claimVolunteerAccess(hid, user, token = ''){
  if(!hid || !user?.uid) return { ok: false, reason: 'invalid' };
  const h = await fetchOne(hid, { fresh: true });
  if(!h) return { ok: false, reason: 'not-found' };
  const isHost = isHackHost(h, user);
  const expectedToken = String(h.volunteerToken || '').trim();
  if(!isHost && expectedToken && token !== expectedToken){
    return { ok: false, reason: 'token-expired', h };
  }
  if(!isHackVolunteer(h, user) && !isHost) return { ok: false, reason: 'not-invited', h };
  const uids = Array.isArray(h.volunteerUids) ? h.volunteerUids : [];
  if(isHackVolunteer(h, user) && !uids.includes(user.uid)){
    await FS.updateDoc(FS.doc(db, 'hkHackathons', hid), {
      volunteerUids: FS.arrayUnion(user.uid),
      updatedAtMs: Date.now(),
      updatedAt: FS.serverTimestamp()
    }).catch(() => {});
  }
  const vEntry = activeVolunteersList(h).find(v => v.email === (user.email || '').trim().toLowerCase());
  return { ok: true, h, isHost, volunteerEntry: vEntry || null };
}

export async function fetchJudgedHackathons(uid, email = ''){
  if(!uid) return [];
  const em = String(email || '').trim().toLowerCase();
  const jobs = [
    freshGetDocs(FS.query(FS.collection(db, 'hkHackathons'), FS.where('judgeUids', 'array-contains', uid), FS.limit(50))).then(mapDocs).catch(() => [])
  ];
  if(em){
    jobs.push(freshGetDocs(FS.query(FS.collection(db, 'hkHackathons'), FS.where('judgeEmails', 'array-contains', em), FS.limit(50))).then(mapDocs).catch(() => []));
  }
  const lists = await Promise.all(jobs);
  const byId = new Map();
  lists.flat().forEach(h => { if(!byId.has(h.id)) byId.set(h.id, h); });
  return [...byId.values()].sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
}

export async function saveJudgeScore(h, sub, user, hk, criteriaScores = {}, comment = '', judgeDisplayName = ''){
  if(!h?.id || !sub?.id || !user?.uid) throw new Error('Missing scoring context.');
  const sid = `${h.id}_${sub.id}_${user.uid}`;
  const rubric = normalizeRubric(h.rubric);
  const cleanScores = {};
  rubric.forEach(c => {
    const raw = Number(criteriaScores?.[c.id]);
    cleanScores[c.id] = Number.isFinite(raw) ? Math.max(0, Math.min(c.maxScore, raw)) : 0;
  });
  const weightedScore = computeWeightedScore(rubric, cleanScores);
  const jEntry = activeJudgesList(h).find(j => j.email === (user.email || '').trim().toLowerCase());
  const resolvedName = String(judgeDisplayName || jEntry?.name || hk?.displayName || hk?.organiserName || user.displayName || 'Judge').trim().slice(0, 80);
  const docData = {
    hackathonId: h.id,
    hostUid: h.hostUid || '',
    subId: sub.id,
    regId: sub.id,
    teamName: sub.teamName || sub.leaderName || 'Team',
    projectTitle: sub.title || '',
    judgeUid: user.uid,
    judgeName: resolvedName,
    judgeEmail: String(user.email || '').trim().toLowerCase(),
    criteriaScores: cleanScores,
    weightedScore,
    comment: String(comment || '').trim().slice(0, 800),
    updatedAtMs: Date.now()
  };
  await FS.setDoc(FS.doc(db, 'hkJudgeScores', sid), docData);
  return { id: sid, ...docData };
}

export async function hackathonJudgeScores(hid, hostUid = ''){
  if(!hid) return [];
  try {
    const q = hostUid
      ? FS.query(FS.collection(db, 'hkJudgeScores'), FS.where('hackathonId', '==', hid), FS.where('hostUid', '==', hostUid), FS.limit(1000))
      : FS.query(FS.collection(db, 'hkJudgeScores'), FS.where('hackathonId', '==', hid), FS.limit(1000));
    return mapDocs(await freshGetDocs(q));
  } catch { return []; }
}

export async function myJudgeScores(hid, judgeUid){
  if(!hid || !judgeUid) return [];
  try {
    return mapDocs(await freshGetDocs(FS.query(
      FS.collection(db, 'hkJudgeScores'),
      FS.where('hackathonId', '==', hid),
      FS.where('judgeUid', '==', judgeUid),
      FS.limit(500)
    )));
  } catch { return []; }
}

/* ---------------- Feature 8: Public Project Gallery ---------------- */
export async function setGalleryConsent(hid, rootUid, consent){
  if(!hid || !rootUid) throw new Error('Missing submission.');
  await FS.updateDoc(FS.doc(db, 'hkSubmissions', `${hid}_${rootUid}`), {
    galleryConsent: !!consent,
    updatedAtMs: Date.now()
  });
}
export async function fetchPublicGallery(hid){
  if(!hid) return [];
  try {
    const snap = await safeGetDocs(FS.query(
      FS.collection(db, 'hkSubmissions'),
      FS.where('hackathonId', '==', hid),
      FS.where('galleryConsent', '==', true),
      FS.limit(200)
    ));
    return mapDocs(snap).sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0) || (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
  } catch { return []; }
}

/* ---------------- Real-Time Link Verification ---------------- */
export async function verifyProjectLink(rawUrl, kind = 'web'){
  const url = String(rawUrl || '').trim();
  if(!url) return { ok: false, valid: false, reachable: false, message: 'Enter a URL first.' };
  if(!isUrl(url)) return { ok: false, valid: false, reachable: false, message: 'URL must start with https:// or http://' };
  if(kind === 'repo' || kind === 'github'){
    try {
      const u = new URL(url);
      const host = u.hostname.toLowerCase();
      if(host === 'github.com' || host === 'www.github.com'){
        const segs = u.pathname.split('/').filter(Boolean);
        if(segs.length < 2){
          return { ok: true, valid: false, reachable: false, kind: 'github', message: 'Use a full repository URL like https://github.com/owner/repo-name.' };
        }
      }
    } catch {
      return { ok: false, valid: false, reachable: false, message: 'Invalid repository URL format.' };
    }
  }

  try {
    const res = await fetch('/api/verify-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, kind })
    });
    const data = await res.json().catch(() => null);
    if(data && typeof data === 'object' && ('valid' in data || 'message' in data)){
      return data;
    }
  } catch {}

  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if(host === 'github.com' || host === 'www.github.com'){
      const segs = u.pathname.split('/').filter(Boolean);
      if(segs.length >= 2){
        const owner = segs[0], repo = segs[1].replace(/\.git$/i, '');
        const gh = await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);
        if(gh.ok){
          const j = await gh.json();
          return { ok: true, valid: true, reachable: true, kind: 'github', message: `Verified Public GitHub Repo: ${j.full_name}` };
        }
        if(gh.status === 404){
          return { ok: true, valid: false, reachable: false, kind: 'github', message: `GitHub repository "${owner}/${repo}" was not found or is Private.` };
        }
      }
    }
  } catch {}

  return { ok: false, valid: false, reachable: false, message: 'Live reachability check unavailable right now.' };
}

/* ---------------- Round Schedule & Final-Round Resolution ---------------- */
export function getJudgeRoundTiming(h){
  const rounds = roundsOf(h);
  const subCfg = normalizeSubmissionConfig(h?.submission);
  const protoCfg = subCfg.prototype && typeof subCfg.prototype === 'object' ? subCfg.prototype : {};
  const logi = subCfg.logistics && typeof subCfg.logistics === 'object' ? subCfg.logistics : {};
  const now = Date.now();
  const isProtoRe = /proto|build|offline|final|demo|pitch|hack|develop/i;

  let targetRound = null;
  let roundIndex = -1;
  if(protoCfg.open || protoCfg.deadlineMs){
    const idx = rounds.findIndex(r => isProtoRe.test(String(r.name || '')));
    if(idx >= 0){
      roundIndex = idx;
      targetRound = rounds[idx];
    } else if(rounds.length){
      roundIndex = rounds.length - 1;
      targetRound = rounds[roundIndex];
    }
  } else {
    const revIdx = rounds.findIndex(r => /judg|eval|review|sub|pitch|final|proto/i.test(String(r.name || '')));
    if(revIdx >= 0){
      roundIndex = revIdx;
      targetRound = rounds[revIdx];
    } else if(rounds.length){
      const activeIdx = rounds.findIndex(r => (!r.startMs || now >= toMs(r.startMs)) && (!r.endMs || now <= toMs(r.endMs)));
      roundIndex = activeIdx >= 0 ? activeIdx : (rounds.length > 1 ? 1 : 0);
      targetRound = rounds[roundIndex];
    }
  }

  const startMs = toMs(protoCfg.startMs || targetRound?.startMs || logi.reportingTime || h?.startMs || 0);
  const endMs = toMs(protoCfg.deadlineMs || targetRound?.endMs || h?.endMs || 0);
  const roundName = String(
    (protoCfg.open && (protoCfg.title || targetRound?.name))
    || targetRound?.name
    || (protoCfg.open ? 'Prototype Development Round' : 'Project Evaluation')
  ).trim();

  const status = (startMs && now < startMs)
    ? 'upcoming'
    : (endMs && now > endMs)
      ? 'ended'
      : 'live';

  return { roundName, roundIndex, startMs, endMs, status, isPrototype: !!protoCfg.open };
}

export function getHackathonStagePlan(h, meta = null, subs = []){
  const rounds = roundsOf(h);
  const subCfg = normalizeSubmissionConfig(h?.submission);
  const protoCfg = subCfg.prototype && typeof subCfg.prototype === 'object' ? subCfg.prototype : {};
  const hasProtoInSubs = Array.isArray(subs) && subs.some(s => !!getPrototypeSubmission(s));
  const hasProtoInRounds = rounds.some(r => /proto|develop|offline|final\s*build|hackathon\s*round/i.test(String(r.name || '')));

  const hasSubs = subCfg.open !== false || (Array.isArray(subs) && subs.length > 0) || rounds.some(r => /sub|idea|ppt|project|review/i.test(String(r.name || '')));
  const hasTest = !!meta || rounds.some(r => /test|quiz|screen|mcq|aptitude|assessment/i.test(String(r.name || '')));
  const hasProto = !!(protoCfg.open || protoCfg.deadlineMs || protoCfg.title || hasProtoInSubs || hasProtoInRounds || rounds.length >= 3);

  const ordered = [];
  const pushUnique = key => { if(!ordered.includes(key)) ordered.push(key); };

  rounds.forEach((r, idx) => {
    const nm = String(r.name || '').toLowerCase();
    if(/test|quiz|screen|mcq|aptitude|assessment/.test(nm)) pushUnique('test');
    else if(/proto|develop|offline|demo|finale|final\s*build/.test(nm)) pushUnique('proto');
    else if(/sub|idea|ppt|project|review/.test(nm)) pushUnique('subs');
    else if(idx === 0 && hasSubs) pushUnique('subs');
    else if(idx === 1 && hasTest) pushUnique('test');
    else if(idx >= 2 && hasProto) pushUnique('proto');
  });

  if(hasSubs) pushUnique('subs');
  if(hasTest) pushUnique('test');
  if(hasProto){
    const pi = ordered.indexOf('proto');
    if(pi !== -1) ordered.splice(pi, 1);
    ordered.push('proto');
  }

  const lastRoundKey = ordered[ordered.length - 1] || (hasProto ? 'proto' : hasSubs ? 'subs' : 'test');
  const finalCriteria = (hasProto && lastRoundKey === 'proto')
    ? 'proto'
    : lastRoundKey === 'test'
      ? 'test'
      : (hasSubs && hasTest && ordered.includes('subs') && ordered.includes('test'))
        ? 'combined'
        : 'project';

  const finalRoundLabel = lastRoundKey === 'proto'
    ? (protoCfg.title || 'Prototype Development Round')
    : lastRoundKey === 'test'
      ? (meta?.title || 'Screening Test Round')
      : (hasTest && hasSubs ? 'Combined Project + Test' : 'Project Submission Round');

  return {
    roundKeys: ordered,
    hasSubs,
    hasTest,
    hasProto,
    lastRoundKey,
    finalCriteria,
    finalRoundLabel
  };
}