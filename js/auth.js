import { auth, db, isFirebaseConfigured } from './firebase.js';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  signInWithPopup,
  sendPasswordResetEmail,
  sendEmailVerification,
  signOut,
  updateProfile
} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js';
import { doc, getDoc, getDocFromCache, setDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';
import { toast, renderServiceUnavailable, normalizeCollegeKey } from './utils.js';
import { removePushTokenOnLogout } from './push.js';

export let currentUser = null;
export let currentProfile = null;

let cachedUid = null;
let cachedProfilePromise = null;
let authInitialResolved = false;
const suspendedShownFor = new Set();

export function invalidateProfileCache(uid = null) {
  if (!uid || uid === cachedUid) {
    cachedUid = null;
    cachedProfilePromise = null;
  }
}

async function loadOrCreateProfile(user, extra = {}) {
  if (!user || !db) return null;
  const ref = doc(db, 'users', user.uid);
  let snap = null;
  let offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (offline) {
    try { snap = await getDocFromCache(ref); } catch {}
  } else {
    try {
      snap = await getDoc(ref);
    } catch {
      offline = true;
      try { snap = await getDocFromCache(ref); } catch {}
    }
  }
  if (snap && snap.exists()) {
    const data = snap.data() || {};
    // Gracefully normalize legacy collegeKey on memory copy
    if (data.college && !data.collegeKey) {
      data.collegeKey = normalizeCollegeKey(data.college);
    }
    currentProfile = { uid: user.uid, ...data };
    return currentProfile;
  }
  const college = extra.college || '';
  currentProfile = {
    uid: user.uid,
    displayName: user.displayName || extra.displayName || '',
    email: user.email || '',
    photoURL: user.photoURL || '',
    role: 'student',
    isActive: true,
    suspended: false,
    ...(college ? { college, collegeKey: normalizeCollegeKey(college) } : {}),
    ...extra,
    ...(offline ? { _offlineFallback: true } : {})
  };
  if (!offline) {
    const searchName = String(currentProfile.displayName || '').trim().toLowerCase();
    try {
      await setDoc(ref, {
        ...currentProfile,
        searchName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    } catch (e) {
      console.warn('[Auth] Profile write deferred:', e?.message || e);
    }
  }
  return currentProfile;
}

export async function ensureProfile(user, extra = {}, { force = false } = {}) {
  if (!user || !db) return null;
  if (!force && !Object.keys(extra).length && cachedUid === user.uid && cachedProfilePromise) {
    return cachedProfilePromise;
  }
  cachedUid = user.uid;
  cachedProfilePromise = loadOrCreateProfile(user, extra).catch((err) => {
    cachedProfilePromise = null;
    throw err;
  });
  return cachedProfilePromise;
}

export function profileNeedsOnboarding(profile) {
  return Boolean(profile && (!profile.course || !profile.branch || !profile.year || !profile.college));
}

export function isEmailVerified() {
  if (!currentUser) return false;
  const viaGoogle = (currentUser.providerData || []).some((p) => p?.providerId === 'google.com');
  return Boolean(currentUser.emailVerified || viaGoogle);
}

async function handleSuspendedUser(user, profile) {
  const isSuspended = profile?.suspended === true || profile?.isActive === false;
  if (!isSuspended) return false;
  if (user && !suspendedShownFor.has(user.uid)) {
    suspendedShownFor.add(user.uid);
    toast(profile?.suspended ? 'Your account is suspended.' : 'Your account is currently inactive.', 'error');
  }
  try {
    await removePushTokenOnLogout('cc', user?.uid);
  } catch {}
  if (auth) {
    await signOut(auth).catch(() => {});
  }
  invalidateProfileCache(user?.uid);
  currentUser = null;
  currentProfile = null;
  const page = document.body?.dataset?.page || '';
  if (page !== 'login' && page !== 'landing') {
    setTimeout(() => { location.href = 'login.html'; }, 400);
  }
  return true;
}

export function subscribeAuth(cb) {
  if (!isFirebaseConfigured || !auth) {
    currentUser = null;
    currentProfile = null;
    document.documentElement.dataset.firebaseReady = 'false';
    const page = document.body.dataset.page;
    const isLanding = page === 'landing' || location.pathname.endsWith('index.html') || location.pathname === '/';
    if (!isLanding) {
      renderServiceUnavailable();
    }
    queueMicrotask(() => cb(null, null));
    return () => {};
  }

  document.documentElement.dataset.firebaseReady = 'true';
  return onAuthStateChanged(auth, async (user) => {
    authInitialResolved = true;
    currentUser = user;
    if (!user) {
      invalidateProfileCache();
      currentProfile = null;
    } else {
      try {
        currentProfile = await ensureProfile(user);
      } catch (e) {
        console.warn('[Auth] ensureProfile error:', e?.message || e);
        currentProfile = {
          uid: user.uid,
          displayName: user.displayName || '',
          photoURL: user.photoURL || '',
          role: 'student',
          isActive: true,
          _offlineFallback: true
        };
      }
      if (await handleSuspendedUser(user, currentProfile)) {
        cb(null, null);
        return;
      }
    }

    const page = document.body.dataset.page;
    if (!currentUser && page && page !== 'login' && page !== 'landing' && !location.pathname.endsWith('index.html') && location.pathname !== '/') {
      location.href = 'login.html';
      return;
    }

    if (currentUser && !currentProfile?._offlineFallback && profileNeedsOnboarding(currentProfile) && page !== 'onboarding') {
      location.href = 'onboarding.html';
      return;
    }

    cb(currentUser, currentProfile);
  });
}

export async function login(email, password) {
  if (!auth) throw new Error('Service unavailable. Please try again later.');
  const cred = await signInWithEmailAndPassword(auth, email, password);
  const p = await ensureProfile(cred.user, {}, { force: true }).catch(() => null);
  if (p && (p.suspended === true || p.isActive === false)) {
    await signOut(auth).catch(() => {});
    invalidateProfileCache(cred.user.uid);
    throw new Error('Your account is suspended. Contact support@campusconnectone.online for assistance.');
  }
  return cred;
}

export async function register({ email, password, displayName, profile = {} }) {
  if (!auth) throw new Error('Service unavailable. Please try again later.');
  sessionStorage.setItem('cc-just-registered', '1');
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  await updateProfile(cred.user, { displayName });
  await ensureProfile(cred.user, { displayName, ...profile }, { force: true });
  try {
    await sendEmailVerification(cred.user);
  } catch (e) {
    console.warn('[Auth] sendEmailVerification skipped:', e?.message || e);
  }
  return cred.user;
}

export async function resendVerificationEmail() {
  if (!auth?.currentUser) throw new Error('Sign in required.');
  await sendEmailVerification(auth.currentUser);
  return true;
}

export async function googleLogin() {
  if (!auth) throw new Error('Service unavailable. Please try again later.');
  const cred = await signInWithPopup(auth, new GoogleAuthProvider());
  const p = await ensureProfile(cred.user, {}, { force: true }).catch(() => null);
  if (p && (p.suspended === true || p.isActive === false)) {
    await signOut(auth).catch(() => {});
    invalidateProfileCache(cred.user.uid);
    throw new Error('Your account is suspended. Contact support@campusconnectone.online for assistance.');
  }
  return cred.user;
}

export async function resetPassword(email) {
  if (!auth) throw new Error('Service unavailable. Please try again later.');
  return sendPasswordResetEmail(auth, email);
}

export async function logout() {
  const uid = currentUser?.uid || auth?.currentUser?.uid || '';
  await removePushTokenOnLogout('cc', uid);
  invalidateProfileCache(uid);
  if (auth) await signOut(auth);
  sessionStorage.removeItem('cc-pwa-splash-shown');
  location.href = 'login.html';
}

export function requireAuth() {
  if (!isFirebaseConfigured || !auth) {
    renderServiceUnavailable();
    return false;
  }
  if (!authInitialResolved && !currentUser) return false;
  if (!currentUser) {
    location.href = 'login.html';
    return false;
  }
  if (currentProfile?.suspended === true) {
    toast('Your account is suspended.', 'error');
    logout();
    return false;
  }
  if (currentProfile?.isActive === false) {
    toast('Your account is currently inactive.', 'error');
    logout();
    return false;
  }
  return true;
}

export function hasRole(...roles) {
  return Boolean(currentProfile?.role && roles.includes(currentProfile.role));
}

document.addEventListener('click', (e) => {
  if (e.target.closest('[data-logout]')) logout();
});
