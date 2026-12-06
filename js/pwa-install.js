// PWA Install Prompt Banner, Detection & Reactive State
// Note: Service Worker registration happens solely in js/pwa.js to avoid duplicate registrations.

const SHOW_LIMIT = 3;
const COUNT_KEY = 'cc-install-shown-count';
const COOLDOWN_KEY = 'cc-install-cooldown-until';
const INSTALLED_KEY = 'cc-install-done';
const COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

let deferredPrompt = null;

async function checkIsInstalled() {
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches ||
                       window.navigator.standalone === true ||
                       sessionStorage.getItem('cc-is-pwa') === '1';
  if (isStandalone) {
    localStorage.setItem(INSTALLED_KEY, '1');
    return true;
  }
  if ('getInstalledRelatedApps' in navigator) {
    try {
      const apps = await navigator.getInstalledRelatedApps();
      if (Array.isArray(apps) && apps.length > 0) {
        localStorage.setItem(INSTALLED_KEY, '1');
        return true;
      }
    } catch {}
  }
  return localStorage.getItem(INSTALLED_KEY) === '1';
}

function alreadyInstalled() {
  return localStorage.getItem(INSTALLED_KEY) === '1' ||
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
}

window.alreadyInstalled = alreadyInstalled;
window.checkIsInstalled = checkIsInstalled;

function shownCount() {
  return Number(localStorage.getItem(COUNT_KEY) || 0);
}

function inCooldown() {
  const until = Number(localStorage.getItem(COOLDOWN_KEY) || 0);
  return until > Date.now();
}

async function syncInstallUI() {
  const isInstalled = await checkIsInstalled();
  const heroBtn = document.getElementById('heroInstallBtn');
  if (heroBtn) {
    if (isInstalled) {
      heroBtn.classList.add('is-installed');
      heroBtn.setAttribute('data-installed', 'true');
      heroBtn.innerHTML = `
        <span class="pwa-btn-content">
          <span class="pwa-installed-dot" aria-hidden="true"></span>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="20 6 9 17 4 12"></polyline>
          </svg>
          <span class="pwa-btn-text">App Installed</span>
          <span class="pwa-tag">Active</span>
        </span>
      `;
      heroBtn.setAttribute('title', 'Campus Connect One is installed on your device');
    } else {
      heroBtn.classList.remove('is-installed');
      heroBtn.removeAttribute('data-installed');
      heroBtn.innerHTML = `
        <span class="pwa-btn-content">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
            <polyline points="7 10 12 15 17 10"></polyline>
            <line x1="12" y1="15" x2="12" y2="3"></line>
          </svg>
          <span class="pwa-btn-text">Install App</span>
          <span class="pwa-tag">PWA</span>
        </span>
      `;
      heroBtn.setAttribute('title', 'Install Campus Connect One as a standalone fast app');
    }
  }
}
window.syncInstallUI = syncInstallUI;

async function triggerPWAInstall() {
  const isInstalled = await checkIsInstalled();
  if (isInstalled) {
    showInstalledNotice();
    return;
  }

  if (deferredPrompt) {
    deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice.catch(() => null);
    if (choice && choice.outcome === 'accepted') {
      localStorage.setItem(INSTALLED_KEY, '1');
      syncInstallUI();
    }
    deferredPrompt = null;
    return;
  }

  const isIOS = /iphone|ipad|ipod/.test(navigator.userAgent.toLowerCase());
  if (isIOS) {
    showIOSInstallGuide();
    return;
  }

  showInstallInstructionsModal();
}
window.triggerPWAInstall = triggerPWAInstall;

function showInstalledNotice() {
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.innerHTML = `
    <section class="modal" role="dialog" style="max-width:400px;text-align:center;padding:24px 20px">
      <div style="width:54px;height:54px;border-radius:18px;background:color-mix(in srgb, var(--success) 16%, transparent);color:var(--success);display:grid;place-items:center;margin:0 auto 14px">
        <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="20 6 9 17 4 12"></polyline>
        </svg>
      </div>
      <h3 style="margin:0 0 8px;font-size:1.2rem">Campus Connect One is Installed</h3>
      <p style="margin:0 0 18px;font-size:.9rem;color:var(--muted)">Launch it directly from your desktop or home screen.</p>
      <div style="display:flex;gap:8px;justify-content:center">
        <button class="btn ghost sm" data-close-installed>Close</button>
        <a class="btn primary sm" href="home.html">Open Dashboard</a>
      </div>
    </section>
  `;
  document.body.appendChild(modal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal || e.target.closest('[data-close-installed]')) modal.remove();
  });
}

function showInstallInstructionsModal() {
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.innerHTML = `
    <section class="modal" role="dialog" style="max-width:420px;padding:24px">
      <div class="modal-head" style="margin-bottom:14px">
        <h3 style="margin:0">Install Campus Connect One</h3>
        <button class="btn icon ghost" data-close-guide aria-label="Close">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
        </button>
      </div>
      <div style="display:grid;gap:12px;font-size:.9rem;color:var(--muted)">
        <div style="display:flex;align-items:flex-start;gap:12px;background:var(--surface-2);padding:12px;border-radius:14px">
          <div style="width:24px;height:24px;border-radius:50%;background:var(--primary);color:#fff;display:grid;place-items:center;font-weight:700;font-size:.78rem;flex:0 0 auto">1</div>
          <div>Check your browser's address bar for the <strong>Install</strong> icon.</div>
        </div>
        <div style="display:flex;align-items:flex-start;gap:12px;background:var(--surface-2);padding:12px;border-radius:14px">
          <div style="width:24px;height:24px;border-radius:50%;background:var(--primary);color:#fff;display:grid;place-items:center;font-weight:700;font-size:.78rem;flex:0 0 auto">2</div>
          <div>Or open the browser menu and select <strong>Install Campus Connect One</strong>.</div>
        </div>
      </div>
      <div style="text-align:right;margin-top:18px">
        <button class="btn primary sm" data-close-guide>Understood</button>
      </div>
    </section>
  `;
  document.body.appendChild(modal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal || e.target.closest('[data-close-guide]')) modal.remove();
  });
}

function showIOSInstallGuide() {
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.innerHTML = `
    <section class="modal" role="dialog" style="max-width:380px;padding:24px">
      <div class="modal-head" style="margin-bottom:14px">
        <h3 style="margin:0">Install on iPhone / iPad</h3>
        <button class="btn icon ghost" data-close-ios aria-label="Close">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
        </button>
      </div>
      <div style="display:grid;gap:12px;font-size:.9rem;color:var(--muted)">
        <div style="display:flex;align-items:center;gap:10px;background:var(--surface-2);padding:10px;border-radius:12px">
          <strong>1.</strong> Tap the <strong>Share</strong> button in the Safari toolbar.
        </div>
        <div style="display:flex;align-items:center;gap:10px;background:var(--surface-2);padding:10px;border-radius:12px">
          <strong>2.</strong> Scroll and tap <strong>Add to Home Screen</strong>.
        </div>
      </div>
      <div style="text-align:right;margin-top:16px">
        <button class="btn primary sm" data-close-ios>Got it</button>
      </div>
    </section>
  `;
  document.body.appendChild(modal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal || e.target.closest('[data-close-ios]')) modal.remove();
  });
}

function buildBanner() {
  if (document.querySelector('[data-pwa-install-banner]') || alreadyInstalled()) return;
  const bar = document.createElement('div');
  bar.setAttribute('data-pwa-install-banner', '');
  bar.className = 'cc-install-banner';
  bar.innerHTML = `
    <img src="icon.png" alt="" class="cc-install-banner-icon">
    <div style="flex:1;min-width:0">
      <strong style="display:block;font-size:.9rem;color:var(--text)">Install Campus Connect One</strong>
      <span style="font-size:.78rem;color:var(--muted)">Add to home screen for instant alerts.</span>
    </div>
    <button type="button" class="btn ghost sm" data-pwa-dismiss>Later</button>
    <button type="button" class="btn primary sm" data-pwa-install>Install</button>
  `;
  document.body.appendChild(bar);

  bar.querySelector('[data-pwa-dismiss]')?.addEventListener('click', () => {
    localStorage.setItem(COOLDOWN_KEY, String(Date.now() + COOLDOWN_MS));
    bar.remove();
  });
  bar.querySelector('[data-pwa-install]')?.addEventListener('click', async () => {
    bar.remove();
    await triggerPWAInstall();
  });
}

document.addEventListener('click', (e) => {
  const btn = e.target.closest('#heroInstallBtn');
  if (btn) triggerPWAInstall();
});

window.addEventListener('beforeinstallprompt', (e) => {
  const hasInstallTrigger = Boolean(document.getElementById('heroInstallBtn'));
  const canShowBanner = !alreadyInstalled() && shownCount() < SHOW_LIMIT && !inCooldown() && !document.querySelector('[data-pwa-install-banner]');

  if (!hasInstallTrigger && !canShowBanner) return;

  e.preventDefault();
  deferredPrompt = e;
  syncInstallUI();

  if (canShowBanner) {
    localStorage.setItem(COUNT_KEY, String(shownCount() + 1));
    buildBanner();
  }
});

window.addEventListener('appinstalled', () => {
  localStorage.setItem(INSTALLED_KEY, '1');
  syncInstallUI();
  document.querySelector('[data-pwa-install-banner]')?.remove();
});

window.addEventListener('DOMContentLoaded', syncInstallUI);
window.addEventListener('load', syncInstallUI);
window.addEventListener('focus', syncInstallUI);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) syncInstallUI();
});
if (window.matchMedia) {
  window.matchMedia('(display-mode: standalone)').addEventListener('change', syncInstallUI);
}
