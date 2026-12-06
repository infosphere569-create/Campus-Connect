import { auth } from './firebase.js';
import { subscribeAuth, requireAuth, currentUser, invalidateProfileCache } from './auth.js';
import { getSettings, saveSettings } from './settings.js';
import {
  enablePush,
  disablePush,
  getPushStatus,
  sendTestPushNotification
} from './push.js';
import { toast } from './utils.js';

let loadedForUid = null;
let statusListenerBound = false;

async function refreshPushCard(uid) {
  const badge = document.getElementById('pushStatusBadge');
  const helpEl = document.getElementById('pushStatusHelp');
  const enableBtn = document.getElementById('enablePushBtn');
  const disableBtn = document.getElementById('disablePushBtn');
  const testBtn = document.getElementById('testPushBtn');
  if (!badge) return;

  const st = await getPushStatus({ app: 'cc', uid });
  if (st.iosInstallRequired) {
    badge.className = 'badge warning';
    badge.textContent = 'Install app first';
    if (helpEl) helpEl.textContent = 'On iPhone/iPad Safari, tap Share -> Add to Home Screen, then open Campus Connect One from your Home Screen to enable push alerts.';
    if (enableBtn) enableBtn.hidden = true;
    if (disableBtn) disableBtn.hidden = true;
    if (testBtn) testBtn.disabled = true;
    return;
  }
  if (!st.supported) {
    badge.className = 'badge';
    badge.textContent = 'Unsupported';
    if (helpEl) helpEl.textContent = 'This browser does not support Web Push notifications.';
    if (enableBtn) enableBtn.hidden = true;
    if (disableBtn) disableBtn.hidden = true;
    if (testBtn) testBtn.disabled = true;
    return;
  }
  if (!st.vapidConfigured) {
    badge.className = 'badge warning';
    badge.textContent = 'Pending setup';
    if (helpEl) helpEl.textContent = 'Web Push VAPID key is not configured yet.';
    if (enableBtn) enableBtn.hidden = true;
    if (disableBtn) disableBtn.hidden = true;
    if (testBtn) testBtn.disabled = true;
    return;
  }
  if (st.permission === 'denied') {
    badge.className = 'badge danger';
    badge.textContent = 'Blocked';
    if (helpEl) helpEl.textContent = 'Notifications are blocked for this site. Open your browser site settings, change Notifications to Allow, and reload.';
    if (enableBtn) enableBtn.hidden = true;
    if (disableBtn) disableBtn.hidden = true;
    if (testBtn) testBtn.disabled = true;
    return;
  }
  if (st.permission === 'granted' && st.hasToken) {
    badge.className = 'badge success';
    badge.textContent = 'Enabled';
    if (helpEl) helpEl.textContent = 'Instant alerts are active on this device.';
    if (enableBtn) enableBtn.hidden = true;
    if (disableBtn) disableBtn.hidden = false;
    if (testBtn) testBtn.disabled = false;
    return;
  }
  badge.className = 'badge';
  badge.textContent = 'Not set up';
  if (helpEl) helpEl.textContent = 'Enable notifications to receive replies, group approvals, and event reminders even when the app is closed.';
  if (enableBtn) enableBtn.hidden = false;
  if (disableBtn) disableBtn.hidden = true;
  if (testBtn) testBtn.disabled = true;
}

function toggleQuietInputs() {
  const checked = Boolean(document.getElementById('quietHoursEnabled')?.checked);
  const wrap = document.getElementById('quietHoursFields');
  if (wrap) wrap.hidden = !checked;
}

export function unmount() {
  loadedForUid = null;
}

export async function load() {
  if (document.body.dataset.page && document.body.dataset.page !== 'settings') return;
  const f = document.querySelector('#settingsForm');
  const s = document.querySelector('#status');
  const uid = currentUser?.uid || auth?.currentUser?.uid;
  if (!f || !uid) return;
  if (loadedForUid === uid && f.dataset.bound === '1') return;
  loadedForUid = uid;
  f.dataset.bound = '1';

  const x = await getSettings();
  if (x) {
    const visEl = document.getElementById('profileVisibility');
    const showEl = document.getElementById('showEmail');
    if (visEl) visEl.value = x.privacy.profileVisibility;
    if (showEl) showEl.checked = Boolean(x.privacy.showEmail);
    for (const k of ['likes', 'comments', 'groups', 'events', 'system']) {
      const el = document.getElementById(k);
      if (el) el.checked = x.notifications[k] !== false;
    }
    const soundEl = document.getElementById('notifSound');
    if (soundEl) soundEl.checked = Boolean(x.notifications.sound);
    const qEnabled = document.getElementById('quietHoursEnabled');
    const qStart = document.getElementById('quietStart');
    const qEnd = document.getElementById('quietEnd');
    if (qEnabled) qEnabled.checked = Boolean(x.notifications.quietHoursEnabled);
    if (qStart) qStart.value = x.notifications.quietStart || '22:00';
    if (qEnd) qEnd.value = x.notifications.quietEnd || '07:00';
    toggleQuietInputs();
  }

  refreshPushCard(uid);

  if (!statusListenerBound) {
    statusListenerBound = true;
    window.addEventListener('cc:push-status-changed', () => {
      const u = currentUser?.uid || auth?.currentUser?.uid;
      if (u && document.body.dataset.page === 'settings') refreshPushCard(u);
    });
  }

  document.getElementById('quietHoursEnabled')?.addEventListener('change', toggleQuietInputs);

  document.getElementById('enablePushBtn')?.addEventListener('click', async () => {
    const btn = document.getElementById('enablePushBtn');
    if (btn) btn.disabled = true;
    const res = await enablePush({ app: 'cc', uid });
    if (btn) btn.disabled = false;
    if (res.ok) {
      toast('Push notifications enabled');
    } else if (res.reason === 'denied') {
      toast('Permission denied in browser settings.', 'warning');
    } else if (res.reason === 'ios_install_required') {
      toast('Add Campus Connect One to your Home Screen first to enable iOS push.', 'info');
    } else {
      toast('Could not enable push notifications right now.', 'error');
    }
    refreshPushCard(uid);
  });

  document.getElementById('disablePushBtn')?.addEventListener('click', async () => {
    await disablePush({ app: 'cc', uid });
    toast('Push notifications disabled on this device');
    refreshPushCard(uid);
  });

  document.getElementById('testPushBtn')?.addEventListener('click', async () => {
    const btn = document.getElementById('testPushBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
    try {
      const res = await sendTestPushNotification('cc');
      toast(res?.sent > 0 ? 'Test notification sent!' : 'No active push token found on your account.', res?.sent > 0 ? 'success' : 'warning');
    } catch (err) {
      toast(err?.message || 'Could not send test notification.', 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Send test notification'; }
    }
  });

  document.getElementById('resetPWA')?.addEventListener('click', () => {
    localStorage.removeItem('cc-install-shown-count');
    localStorage.removeItem('cc-install-done');
    localStorage.removeItem('cc-install-next-at');
    localStorage.removeItem('cc-push-prompt-dismiss');
    sessionStorage.removeItem('cc-is-pwa');
    toast('Install and notification prompts reset.');
  });

  f.onsubmit = async (e) => {
    e.preventDefault();
    if (s) s.textContent = 'Saving…';
    try {
      await saveSettings({
        privacy: {
          profileVisibility: document.getElementById('profileVisibility')?.value || 'campus',
          showEmail: Boolean(document.getElementById('showEmail')?.checked)
        },
        notifications: {
          likes: Boolean(document.getElementById('likes')?.checked),
          comments: Boolean(document.getElementById('comments')?.checked),
          groups: Boolean(document.getElementById('groups')?.checked),
          events: Boolean(document.getElementById('events')?.checked),
          system: Boolean(document.getElementById('system')?.checked),
          sound: Boolean(document.getElementById('notifSound')?.checked),
          quietHoursEnabled: Boolean(document.getElementById('quietHoursEnabled')?.checked),
          quietStart: document.getElementById('quietStart')?.value || '22:00',
          quietEnd: document.getElementById('quietEnd')?.value || '07:00',
          tzOffsetMin: new Date().getTimezoneOffset()
        }
      });
      invalidateProfileCache(uid);
      if (s) s.textContent = 'Settings saved.';
      toast('Settings saved');
    } catch (err) {
      if (s) s.textContent = err?.message || 'Could not save settings.';
      toast(err?.message || 'Could not save settings.', 'error');
    }
  };
}

subscribeAuth(() => {
  if (document.body.dataset.page && document.body.dataset.page !== 'settings') return;
  if (!requireAuth()) return;
  load();
});
