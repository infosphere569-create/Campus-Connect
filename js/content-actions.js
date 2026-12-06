import { db, auth } from './firebase.js';
import {
  collection,
  addDoc,
  doc,
  setDoc,
  deleteDoc,
  getDocs,
  getDoc,
  query,
  orderBy,
  limit,
  startAfter,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';

export async function createComment(postId, text, parentId = null) {
  const uid = auth.currentUser?.uid;
  if (!uid) throw Error('Please sign in.');
  const clean = String(text || '').trim();
  if (!clean) throw Error('Comment cannot be empty.');
  return addDoc(collection(db, 'posts', postId, 'comments'), {
    authorId: uid,
    authorUid: uid,
    text: clean,
    parentId: parentId || null,
    createdAt: serverTimestamp()
  });
}

export async function deleteOwnComment(postId, commentId) {
  const uid = auth.currentUser?.uid;
  if (!uid) throw Error('Please sign in.');
  const ref = doc(db, 'posts', postId, 'comments', commentId);
  const snap = await getDoc(ref);
  if (!snap.exists() || snap.data().authorId !== uid) throw Error('You can only delete your own comment.');
  await deleteDoc(ref);
}

export async function editOwnPost(postId, text) {
  const uid = auth.currentUser?.uid;
  if (!uid) throw Error('Please sign in.');
  const ref = doc(db, 'posts', postId);
  const snap = await getDoc(ref);
  if (!snap.exists() || snap.data().authorId !== uid) throw Error('You can only edit your own post.');
  await setDoc(ref, { text: String(text || '').trim(), editedAt: serverTimestamp() }, { merge: true });
}

export async function deleteOwnPost(postId) {
  const uid = auth.currentUser?.uid;
  if (!uid) throw Error('Please sign in.');
  const ref = doc(db, 'posts', postId);
  const snap = await getDoc(ref);
  if (!snap.exists() || snap.data().authorId !== uid) throw Error('You can only delete your own post.');
  await deleteDoc(ref);
}

export async function paginatePosts(pageSize = 20, lastDoc = null) {
  if (!db) return { items: [], lastDoc: null, hasMore: false };
  const collected = [];
  let cursor = lastDoc;
  let hasMore = false;
  // Fetch up to 2 batches if group posts reduce the visible batch below pageSize
  for (let pass = 0; pass < 2; pass++) {
    const base = [collection(db, 'posts'), orderBy('createdAt', 'desc')];
    if (cursor) base.push(startAfter(cursor));
    base.push(limit(pageSize));
    const snap = await getDocs(query(...base));
    if (!snap.docs.length) {
      hasMore = false;
      break;
    }
    cursor = snap.docs[snap.docs.length - 1];
    hasMore = snap.docs.length === pageSize;
    for (const d of snap.docs) {
      const data = d.data();
      if (!data.groupId && data.visibility !== 'group') {
        collected.push({ id: d.id, ...data });
      }
    }
    if (collected.length >= pageSize || !hasMore) break;
  }
  return { items: collected, lastDoc: cursor || null, hasMore };
}
