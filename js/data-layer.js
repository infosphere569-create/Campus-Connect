import { db, auth } from "./firebase.js";
import { collection, doc, getDoc, getDocs, query, where, orderBy, limit } from "https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js";

const uid = () => auth?.currentUser?.uid;

export async function getMyProfile() {
  const u = uid();
  if (!u || !db) return null;
  const s = await getDoc(doc(db, "users", u));
  return s.exists() ? s.data() : null;
}

export async function getSavedPosts(max = 30) {
  const u = uid();
  if (!u || !db) return [];
  const snap = await getDocs(query(collection(db, "savedPosts", u, "items"), orderBy("createdAt", "desc"), limit(max)));
  return Promise.all(
    snap.docs.map(async (d) => {
      try {
        const p = d.data();
        const ps = await getDoc(doc(db, "posts", p.postId || d.id));
        return ps.exists() ? { id: ps.id, ...ps.data() } : null;
      } catch {
        return null;
      }
    })
  ).then((a) => a.filter(Boolean));
}

export async function getMyGroups(max = 30) {
  const u = uid();
  if (!u || !db) return [];
  const snap = await getDocs(query(collection(db, "groupMembers"), where("uid", "==", u), limit(max)));
  return Promise.all(
    snap.docs.map(async (d) => {
      try {
        const x = d.data();
        const g = await getDoc(doc(db, "groups", x.groupId));
        return g.exists() ? { id: g.id, _memberRole: x.role || "member", ...g.data() } : null;
      } catch {
        return null;
      }
    })
  ).then((a) => a.filter(Boolean));
}

export async function getMyEventInterest(max = 30) {
  const u = uid();
  if (!u || !db) return [];
  const snap = await getDocs(query(collection(db, "eventInterest"), where("uid", "==", u), limit(max)));
  return Promise.all(
    snap.docs.map(async (d) => {
      try {
        const x = d.data();
        const e = await getDoc(doc(db, "events", x.eventId));
        return e.exists() ? { id: e.id, ...e.data() } : null;
      } catch {
        return null;
      }
    })
  ).then((a) => a.filter(Boolean));
}

export async function isEventInterested(eventId) {
  const u = uid();
  if (!u || !db) return false;
  return (await getDoc(doc(db, "eventInterest", `${eventId}_${u}`))).exists();
}

export async function isGroupMember(groupId) {
  const u = uid();
  if (!u || !db) return false;
  return (await getDoc(doc(db, "groupMembers", `${groupId}_${u}`))).exists();
}

export async function getGroupMemberDoc(groupId) {
  const u = uid();
  if (!u || !db) return null;
  const s = await getDoc(doc(db, "groupMembers", `${groupId}_${u}`));
  return s.exists() ? { id: s.id, ...s.data() } : null;
}

export async function hasGroupRequest(groupId) {
  const u = uid();
  if (!u || !db) return false;
  const s = await getDoc(doc(db, "groupRequests", `${groupId}_${u}`));
  return s.exists() && s.data()?.status === "pending";
}

export async function getGroupRequestDoc(groupId) {
  const u = uid();
  if (!u || !db) return null;
  const s = await getDoc(doc(db, "groupRequests", `${groupId}_${u}`));
  return s.exists() ? { id: s.id, ...s.data() } : null;
}

export async function createDirectNotification() {
  console.warn("[Notifications] Client direct notification writes are disabled; handled by Cloud Functions.");
}
