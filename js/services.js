import { db, functions } from './firebase.js';
import {
  collection,
  addDoc,
  setDoc,
  getDoc,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  doc,
  updateDoc,
  deleteDoc,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-functions.js';
import { normalizeCollegeKey } from './utils.js';

const CLOUDINARY_CLOUD_NAME = 'bqwj7eos';
const CLOUDINARY_UPLOAD_PRESET = 'campus_connect_unsigned';

export async function uploadImage(file, path, onProgress) {
  if (!file || !file.type?.startsWith('image/')) throw new Error('Please choose an image file.');
  if (file.size > 8 * 1024 * 1024) throw new Error('Image must be smaller than 8 MB.');
  onProgress?.(5);

  const body = new FormData();
  body.append('file', file);
  let targetCloud = CLOUDINARY_CLOUD_NAME;
  let signedMode = false;

  if (functions) {
    try {
      const sigRes = await httpsCallable(functions, 'getCloudinaryUploadSignature')({ folder: 'campus-connect' });
      const d = sigRes?.data;
      if (d?.signed && d.signature && d.apiKey && d.timestamp) {
        signedMode = true;
        targetCloud = d.cloudName || CLOUDINARY_CLOUD_NAME;
        body.append('api_key', d.apiKey);
        body.append('timestamp', String(d.timestamp));
        body.append('signature', d.signature);
        body.append('folder', d.folder || 'campus-connect');
      }
    } catch {}
  }

  if (!signedMode) {
    body.append('upload_preset', CLOUDINARY_UPLOAD_PRESET);
    body.append('folder', 'campus-connect');
  }

  try {
    const res = await fetch(`https://api.cloudinary.com/v1_1/${targetCloud}/image/upload`, {
      method: 'POST',
      body
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || 'Image upload failed.');
    onProgress?.(100);
    return data.secure_url || data.url;
  } catch (err) {
    throw new Error(err?.message || 'Could not upload image.');
  }
}

export async function getLatestPosts(n = 25) {
  if (!db) return [];
  const snap = await getDocs(query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(n + 10)));
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((p) => !p.groupId && p.visibility !== 'group')
    .slice(0, n);
}

export async function createPost(data) {
  if (!db) throw new Error('Firebase is not configured.');
  const authorId = data.authorId || data.authorUid;
  const searchText = String(data.text || '').trim().toLowerCase();
  const groupId = data.groupId || null;
  const college = String(data.college || '').trim();
  const ref = await addDoc(collection(db, 'posts'), {
    ...data,
    authorId,
    authorUid: authorId,
    groupId,
    visibility: groupId ? 'group' : 'public',
    college,
    collegeKey: data.collegeKey || normalizeCollegeKey(college),
    searchText,
    likes: 0,
    hearts: 0,
    fires: 0,
    comments: 0,
    shares: 0,
    saves: 0,
    reposts: 0,
    reportCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
  return ref.id;
}

export async function togglePostLike(postId, userId) {
  if (!db) throw new Error('Firebase is not configured.');
  const vote = doc(db, 'postLikes', postId, 'users', userId);
  const snap = await getDoc(vote);
  if (snap.exists()) {
    await deleteDoc(vote);
    return false;
  }
  await setDoc(vote, { uid: userId, postId, createdAt: serverTimestamp() });
  return true;
}

const REACTION_FIELD_MAP = { like: 'likes', heart: 'hearts', fire: 'fires' };
export const FEED_REACTIONS = [
  { type: 'like', emoji: '👍', label: 'Like' },
  { type: 'heart', emoji: '❤️', label: 'Heart' },
  { type: 'fire', emoji: '🔥', label: 'Fire' }
];

export async function getUserPostReactions(userId) {
  const byPost = new Map();
  if (!db || !userId) return byPost;
  try {
    const snap = await getDocs(query(collection(db, 'postReactions'), where('uid', '==', userId), limit(250)));
    for (const d of snap.docs) {
      const data = d.data() || {};
      if (!data.postId || !REACTION_FIELD_MAP[data.type]) continue;
      if (!byPost.has(data.postId)) byPost.set(data.postId, new Set());
      byPost.get(data.postId).add(data.type);
    }
  } catch (err) {
    console.warn('Could not load user reactions:', err?.message || err);
  }
  return byPost;
}

// Child doc only — Cloud Function trigger maintains likes/hearts/fires on posts
export async function togglePostReaction(postId, userId, type = 'like') {
  const field = REACTION_FIELD_MAP[type];
  if (!field) throw new Error('Unsupported reaction type.');
  if (!db) throw new Error('Firebase is not configured.');
  if (!userId) throw new Error('Please sign in to react.');
  const reactionRef = doc(db, 'postReactions', `${postId}_${userId}_${type}`);
  const snap = await getDoc(reactionRef);
  if (snap.exists()) {
    await deleteDoc(reactionRef);
    return false;
  }
  await setDoc(reactionRef, { postId, uid: userId, type, createdAt: serverTimestamp() });
  return true;
}

export async function getPostComments(postId, n = 20) {
  if (!db) return [];
  const snap = await getDocs(query(collection(db, 'posts', postId, 'comments'), orderBy('createdAt', 'asc'), limit(n)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function addComment(postId, data) {
  if (!db) throw new Error('Firebase is not configured.');
  const authorId = data.authorId || data.authorUid;
  const docRef = await addDoc(collection(db, 'posts', postId, 'comments'), {
    ...data,
    authorId,
    authorUid: authorId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
  return docRef.id;
}

export async function editComment(postId, commentId, text) {
  if (!db) throw new Error('Firebase is not configured.');
  await updateDoc(doc(db, 'posts', postId, 'comments', commentId), {
    text,
    edited: true,
    updatedAt: serverTimestamp()
  });
}

export async function deleteComment(postId, commentId) {
  if (!db) throw new Error('Firebase is not configured.');
  await deleteDoc(doc(db, 'posts', postId, 'comments', commentId));
}

export async function toggleSave(postId, userId) {
  if (!db) throw new Error('Firebase is not configured.');
  const ref = doc(db, 'savedPosts', userId, 'items', postId);
  const snap = await getDoc(ref);
  if (snap.exists()) {
    await deleteDoc(ref);
    return false;
  }
  await setDoc(ref, { postId, createdAt: serverTimestamp() });
  return true;
}

export async function toggleRepost(postId, userId, authorName) {
  if (!db) throw new Error('Firebase is not configured.');
  const ref = doc(db, 'reposts', `${postId}_${userId}`);
  const snap = await getDoc(ref);
  if (snap.exists()) {
    await deleteDoc(ref);
    return false;
  }
  await setDoc(ref, { postId, uid: userId, authorName: authorName || '', createdAt: serverTimestamp() });
  return true;
}

export async function getMyReposts(userId, max = 30) {
  if (!db) return [];
  const snap = await getDocs(query(collection(db, 'reposts'), where('uid', '==', userId), orderBy('createdAt', 'desc'), limit(max)));
  const postIds = snap.docs.map((d) => d.data().postId);
  const posts = await Promise.all(postIds.map(async (id) => {
    try {
      const p = await getDoc(doc(db, 'posts', id));
      return p.exists() ? { id: p.id, ...p.data(), _reposted: true } : null;
    } catch {
      return null;
    }
  }));
  return posts.filter(Boolean);
}

export async function isReposted(postId, userId) {
  if (!db || !userId) return false;
  const s = await getDoc(doc(db, 'reposts', `${postId}_${userId}`));
  return s.exists();
}

export async function requestMembership(groupId, userId, meta = {}) {
  if (!db) throw new Error('Firebase is not configured.');
  if (!groupId || !userId) throw new Error('Missing group or user.');
  const ref = doc(db, 'groupRequests', `${groupId}_${userId}`);
  const existing = await getDoc(ref);
  if (existing.exists()) {
    const cur = existing.data() || {};
    if (cur.status === 'pending') return ref.id;
    if (cur.status === 'rejected') {
      const revMs = cur.reviewedAt?.toMillis?.() || cur.createdAt?.toMillis?.() || 0;
      const waitDays = 7 * 86400 * 1000;
      if (revMs && (Date.now() - revMs) < waitDays) {
        const daysLeft = Math.ceil((waitDays - (Date.now() - revMs)) / 86400000);
        throw new Error(`Your previous request was declined. You can request again in ${daysLeft} day(s).`);
      }
      await updateDoc(ref, {
        status: 'pending',
        displayName: meta.displayName || cur.displayName || '',
        photoURL: meta.photoURL || cur.photoURL || '',
        createdAt: serverTimestamp()
      });
      return ref.id;
    }
  }
  await setDoc(ref, {
    groupId,
    groupName: String(meta.groupName || ''),
    uid: userId,
    displayName: String(meta.displayName || ''),
    photoURL: String(meta.photoURL || ''),
    branch: String(meta.branch || ''),
    year: String(meta.year || ''),
    status: 'pending',
    createdAt: serverTimestamp()
  });
  return ref.id;
}

export async function joinPublicGroup(groupId, inviteCode = '') {
  if (!functions) throw new Error('Firebase Functions unavailable.');
  const res = await httpsCallable(functions, 'joinPublicGroup')({ groupId, inviteCode });
  return res.data;
}

export async function leaveGroup(groupId) {
  if (!functions) throw new Error('Firebase Functions unavailable.');
  const res = await httpsCallable(functions, 'leaveGroup')({ groupId });
  return res.data;
}

export async function reviewGroupRequest(requestId, decision, note = '') {
  if (!functions) throw new Error('Firebase Functions unavailable.');
  const res = await httpsCallable(functions, 'reviewGroupRequest')({ requestId, decision, reason: note, note });
  return res.data;
}

export async function removeGroupMember(groupId, targetUid) {
  if (!functions) throw new Error('Firebase Functions unavailable.');
  const res = await httpsCallable(functions, 'removeGroupMember')({ groupId, targetUid });
  return res.data;
}

export async function updateGroupMemberRole(groupId, targetUid, role) {
  if (!functions) throw new Error('Firebase Functions unavailable.');
  const res = await httpsCallable(functions, 'updateGroupMemberRole')({ groupId, targetUid, role });
  return res.data;
}

export async function revokeGroupInvite(inviteCode) {
  if (!functions) throw new Error('Firebase Functions unavailable.');
  const res = await httpsCallable(functions, 'revokeGroupInvite')({ code: inviteCode, inviteCode });
  return res.data;
}

export async function getPublicProfile(uid) {
  if (!functions) throw new Error('Firebase Functions unavailable.');
  const res = await httpsCallable(functions, 'getPublicProfile')({ uid });
  return res.data;
}

export async function supportIssue(issueId, userId) {
  if (!db) throw new Error('Firebase is not configured.');
  const vote = doc(db, 'issueVotes', `${issueId}_${userId}`);
  const snap = await getDoc(vote);
  if (snap.exists()) {
    await deleteDoc(vote);
    return false;
  }
  await setDoc(vote, { issueId, uid: userId, createdAt: serverTimestamp() });
  return true;
}

// Notifications are written strictly by Cloud Functions; keep signature for compatibility
export async function createNotification() {
  console.warn('[Notifications] Client direct notification creation is disabled; use Cloud Functions triggers/callables.');
}

export async function getNotifications(uid, n = 30) {
  if (!db || !uid) return [];
  const snap = await getDocs(query(collection(db, 'notifications'), where('uid', '==', uid), orderBy('createdAt', 'desc'), limit(n)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function markNotificationRead(uid, id) {
  if (!db) return;
  await updateDoc(doc(db, 'notifications', id), { read: true });
}

export async function getCounts(names) {
  const out = {};
  for (const name of names) {
    try {
      out[name] = (await getDocs(query(collection(db, name), limit(1)))).size ? '1' : '0';
    } catch {
      out[name] = '—';
    }
  }
  return out;
}

export async function subscribeNewsletter(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Please enter a valid email address.');
  }
  if (!functions) throw new Error('Service unavailable.');
  const res = await httpsCallable(functions, 'subscribeNewsletter')({
    email: cleanEmail,
    source: 'web_footer'
  });
  return res.data;
}

export async function getNewsletterSubscribers() {
  if (!db) return [];
  const snap = await getDocs(query(collection(db, 'newsletterSubscribers'), orderBy('createdAt', 'desc'), limit(200)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function broadcastNewsletter({ subject, message, sendEmail = true, sendInApp = false, audience = 'all' }) {
  if (!subject || !message) {
    throw new Error('Subject and message content are required.');
  }
  if (!functions) throw new Error('Service unavailable.');
  const results = {};
  if (sendEmail) {
    const res = await httpsCallable(functions, 'sendAdminMail')({
      eventType: 'newsletter',
      templateName: 'Newsletter Broadcast',
      subject,
      preheader: message.slice(0, 140),
      recipientMode: 'segment',
      segment: 'newsletter_active',
      blocks: [
        { type: 'header', category: 'Newsletter', badge: 'NEWSLETTER', headline: subject, accent: '#5b5cf0' },
        { type: 'paragraph', text: message }
      ]
    });
    results.email = res.data;
  }
  if (sendInApp) {
    const res = await httpsCallable(functions, 'sendAnnouncement')({
      title: subject,
      body: message,
      audience
    });
    results.announcement = res.data;
  }
  return results;
}

export async function getLatestIssues(n = 3) {
  if (!db) return [];
  const snap = await getDocs(query(collection(db, 'issues'), orderBy('createdAt', 'desc'), limit(n)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}
