import { db, auth } from "./firebase.js";
import { collection, doc, getDoc, setDoc, updateDoc, deleteDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js";
import { addComment as svcAddComment, togglePostReaction as svcToggleReaction, toggleSave as svcToggleSave, requestMembership } from "./services.js";

export async function togglePostReaction(postId, type = "like") {
  const uid = auth?.currentUser?.uid;
  if (!uid) throw Error("Please sign in.");
  return svcToggleReaction(postId, uid, type);
}

export async function toggleSave(postId) {
  const uid = auth?.currentUser?.uid;
  if (!uid) throw Error("Please sign in.");
  return svcToggleSave(postId, uid);
}

export async function addComment(postId, text, parentId = null) {
  const uid = auth?.currentUser?.uid;
  if (!uid || !text?.trim()) throw Error("Comment cannot be empty.");
  return svcAddComment(postId, {
    authorId: uid,
    authorUid: uid,
    text: text.trim(),
    parentId
  });
}

export async function toggleEventInterest(eventId, emailOptIn = false) {
  const uid = auth?.currentUser?.uid;
  if (!uid) throw Error("Please sign in.");
  const ref = doc(db, "eventInterest", `${eventId}_${uid}`);
  const snap = await getDoc(ref);
  if (snap.exists()) {
    await deleteDoc(ref);
    return false;
  }
  await setDoc(ref, { eventId, uid, emailOptIn: Boolean(emailOptIn), createdAt: serverTimestamp() });
  return true;
}

export async function markNotificationRead(id) {
  const uid = auth?.currentUser?.uid;
  if (!uid) return;
  const ref = doc(db, "notifications", id);
  const snap = await getDoc(ref);
  if (snap.exists() && snap.data().uid === uid) {
    await updateDoc(ref, { read: true });
  }
}

export async function requestGroupMembership(groupId, meta = {}) {
  const uid = auth?.currentUser?.uid;
  if (!uid) throw Error("Please sign in.");
  await requestMembership(groupId, uid, meta);
  return true;
}
