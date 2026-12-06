import { db, auth } from './firebase.js';
import { doc, getDoc, setDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';

export const DEFAULT_PRIVACY = {
  profileVisibility: 'campus',
  showEmail: false
};

export const DEFAULT_NOTIFICATIONS = {
  likes: true,
  comments: true,
  groups: true,
  events: true,
  system: true,
  sound: false,
  quietHoursEnabled: false,
  quietStart: '22:00',
  quietEnd: '07:00',
  tzOffsetMin: new Date().getTimezoneOffset()
};

export async function getSettings() {
  const u = auth.currentUser?.uid;
  if (!u || !db) return null;
  const s = await getDoc(doc(db, 'users', u));
  const d = s.exists() ? s.data() : {};
  return {
    privacy: { ...DEFAULT_PRIVACY, ...(d.privacy || {}) },
    notifications: { ...DEFAULT_NOTIFICATIONS, ...(d.notifications || {}) }
  };
}

export async function saveSettings(settings) {
  const u = auth.currentUser?.uid;
  if (!u || !db) throw new Error('Please sign in.');
  const clean = {
    privacy: {
      profileVisibility: settings?.privacy?.profileVisibility === 'private' ? 'private' : 'campus',
      showEmail: Boolean(settings?.privacy?.showEmail)
    },
    notifications: {
      likes: settings?.notifications?.likes !== false,
      comments: settings?.notifications?.comments !== false,
      groups: settings?.notifications?.groups !== false,
      events: settings?.notifications?.events !== false,
      system: settings?.notifications?.system !== false,
      sound: Boolean(settings?.notifications?.sound),
      quietHoursEnabled: Boolean(settings?.notifications?.quietHoursEnabled),
      quietStart: String(settings?.notifications?.quietStart || '22:00'),
      quietEnd: String(settings?.notifications?.quietEnd || '07:00'),
      tzOffsetMin: Number.isFinite(Number(settings?.notifications?.tzOffsetMin))
        ? Number(settings.notifications.tzOffsetMin)
        : new Date().getTimezoneOffset()
    }
  };
  await setDoc(doc(db, 'users', u), { ...clean, updatedAt: serverTimestamp() }, { merge: true });
}
