"use strict";

const crypto = require("crypto");
const { onCall, onRequest, HttpsError } = require("firebase-functions/v2/https");
const {
  onDocumentCreated,
  onDocumentUpdated,
  onDocumentDeleted,
  onDocumentWritten
} = require("firebase-functions/v2/firestore");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { defineSecret, defineString } = require("firebase-functions/params");
const admin = require("firebase-admin");

admin.initializeApp();
const db = admin.firestore();

/* =====================================================================
   SHARED CONFIGURATION, SECRETS & TRANSPORT (declared above all exports)
   ===================================================================== */
const BASE_URL = "https://campusconnectone.online";
const CF_BASE_URL = "https://us-central1-campus-connect-2985d.cloudfunctions.net";
const hk = require("./hk-logic");
const { FROM_ADDRESS, FROM_NAME } = require("./hk-templates");
const emailTriggers = require("./email-triggers");
const {
  EVENT_TYPES,
  generateNotificationEmail,
  renderMailBlocksEmail,
  esc
} = require("./email-notifications");

const SMTP_PASS = defineSecret("SMTP_PASS");
const SMTP_HOST = defineString("SMTP_HOST", {
  description: "SMTP server for team@campusconnectone.online, e.g. smtp.zoho.com"
});
const SMTP_PORT = defineString("SMTP_PORT", { default: "465" });
const SMTP_USER = defineString("SMTP_USER", { default: FROM_ADDRESS });

let transporter = null;
function getTransport() {
  if (transporter) return transporter;
  const nodemailer = require("nodemailer");
  const port = parseInt(SMTP_PORT.value(), 10) || 465;
  transporter = nodemailer.createTransport({
    host: SMTP_HOST.value(),
    port,
    secure: port === 465,
    auth: { user: SMTP_USER.value(), pass: SMTP_PASS.value() }
  });
  return transporter;
}

const send = async ({ to, subject, html, text, replyTo, attachments }) => {
  await getTransport().sendMail({
    from: `"${FROM_NAME}" <${FROM_ADDRESS}>`,
    to,
    subject,
    html,
    text,
    replyTo,
    ...(Array.isArray(attachments) && attachments.length ? { attachments } : {})
  });
};

// Wraps a callable handler so unexpected errors return readable HttpsError messages
function safe(handler) {
  return async (request) => {
    try {
      return await handler(request);
    } catch (err) {
      if (err instanceof HttpsError) throw err;
      console.error("Unhandled error in callable function:", err?.message || err);
      throw new HttpsError(
        "internal",
        err && err.message ? err.message : "Something went wrong. Please try again."
      );
    }
  };
}

// Hackathon error wrapper (preserves hk.HkError mapping)
const wrap = (fn) => async (request) => {
  try {
    return await fn(request);
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    if (e instanceof hk.HkError) throw new HttpsError(e.code, e.message);
    console.error("hackathons function error:", e);
    throw new HttpsError("internal", e && e.message ? e.message : "Something went wrong. Please try again.");
  }
};

async function getUserDoc(uid) {
  if (!uid) return null;
  const snap = await db.collection("users").doc(String(uid)).get();
  return snap.exists ? { id: snap.id, ...snap.data() } : null;
}

async function actorRole(uid) {
  const u = await getUserDoc(uid);
  return u ? u.role || "student" : "student";
}

async function requireActiveAuth(request) {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in required.");
  const u = await getUserDoc(request.auth.uid);
  if (u && (u.suspended === true || u.isActive === false)) {
    throw new HttpsError("permission-denied", "Your account is suspended.");
  }
  return { uid: request.auth.uid, user: u };
}

async function requireStaff(request) {
  const { uid, user } = await requireActiveAuth(request);
  const role = user?.role || "student";
  if (!["moderator", "platformAdmin"].includes(role)) {
    throw new HttpsError("permission-denied", "Staff access required.");
  }
  return { uid, role, user };
}

async function isGroupManager(groupId, uid, roleHint = null) {
  if (!groupId || !uid) return false;
  const role = roleHint || (await actorRole(uid));
  if (["moderator", "platformAdmin"].includes(role)) return true;
  const [groupSnap, memberSnap] = await Promise.all([
    db.collection("groups").doc(groupId).get(),
    db.collection("groupMembers").doc(`${groupId}_${uid}`).get()
  ]);
  if (!groupSnap.exists) return false;
  if (groupSnap.data()?.createdBy === uid) return true;
  if (memberSnap.exists && ["admin", "moderator"].includes(memberSnap.data()?.role)) return true;
  return false;
}

async function writeAuditLog({ action, actorUid, targetId = "", targetType = "", summary = "", groupId = "", extra = {} }) {
  try {
    const actor = await getUserDoc(actorUid);
    await db.collection("auditLogs").add({
      action: String(action || ""),
      actorUid: String(actorUid || "system"),
      actorName: actor?.displayName || "Admin",
      targetId: String(targetId || ""),
      targetType: String(targetType || ""),
      summary: String(summary || "").slice(0, 300),
      ...(groupId ? { groupId: String(groupId) } : {}),
      ...extra,
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    });
  } catch (err) {
    console.warn("Audit log write skipped:", err?.message || err);
  }
}

async function enforceRateLimit(key, maxHits, windowMs) {
  const id = crypto.createHash("sha256").update(String(key)).digest("hex").slice(0, 40);
  const ref = db.collection("rateLimits").doc(id);
  const now = Date.now();
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists ? snap.data() : {};
    const resetAt = Number(data.resetAt || 0);
    const hits = resetAt > now ? Number(data.hits || 0) : 0;
    if (hits >= maxHits) {
      throw new HttpsError("resource-exhausted", "Too many requests. Please wait a few minutes and try again.");
    }
    tx.set(ref, {
      hits: hits + 1,
      resetAt: resetAt > now ? resetAt : now + windowMs,
      updatedAtMs: now
    });
  });
}

function getClientIp(request) {
  const raw = request.rawRequest?.headers?.["x-forwarded-for"] || request.rawRequest?.ip || "unknown";
  return String(raw).split(",")[0].trim().slice(0, 64);
}

async function notifyUser(uid, { type = "system", title = "Campus Connect One", body = "", url = "notifications.html", targetId = "", category = "" } = {}) {
  if (!uid) return null;
  const docRef = await db.collection("notifications").add({
    uid: String(uid),
    type: String(type || "system"),
    title: String(title || "Campus Connect One").slice(0, 140),
    body: String(body || "").slice(0, 400),
    url: String(url || "notifications.html").slice(0, 240),
    targetId: String(targetId || ""),
    category: String(category || type || "system"),
    read: false,
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });
  return docRef.id;
}

async function batchWriteNotifications(uidList, payloadBuilder) {
  const uniqueUids = Array.from(new Set(uidList.filter(Boolean)));
  const CHUNK = 400;
  for (let i = 0; i < uniqueUids.length; i += CHUNK) {
    const slice = uniqueUids.slice(i, i + CHUNK);
    const batch = db.batch();
    const now = admin.firestore.FieldValue.serverTimestamp();
    slice.forEach((uid) => {
      const p = typeof payloadBuilder === "function" ? payloadBuilder(uid) : payloadBuilder;
      const ref = db.collection("notifications").doc();
      batch.set(ref, {
        uid: String(uid),
        type: String(p.type || "system"),
        title: String(p.title || "Campus Connect One").slice(0, 140),
        body: String(p.body || "").slice(0, 400),
        url: String(p.url || "notifications.html").slice(0, 240),
        targetId: String(p.targetId || ""),
        category: String(p.category || p.type || "system"),
        read: false,
        createdAt: now
      });
    });
    await batch.commit();
  }
}

function signEmailToken(email, purpose = "unsub") {
  let secret = "";
  try { secret = SMTP_PASS.value(); } catch {}
  const hmacKey = crypto.createHash("sha256").update(`cc:${purpose}:${secret || "campusconnectone"}`).digest();
  return crypto.createHmac("sha256", hmacKey).update(String(email).trim().toLowerCase()).digest("hex").slice(0, 32);
}

function verifyEmailToken(email, sig, purpose = "unsub") {
  const expected = signEmailToken(email, purpose);
  const a = Buffer.from(String(sig || ""), "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function buildUnsubscribeUrl(email) {
  const clean = String(email || "").trim().toLowerCase();
  if (!clean) return "";
  return `${CF_BASE_URL}/unsubscribeNewsletter?email=${encodeURIComponent(clean)}&sig=${encodeURIComponent(signEmailToken(clean, "unsub"))}`;
}

/* =====================================================================
   HEALTH CHECK & CLAUDE / CLOUDINARY HELPERS
   ===================================================================== */
exports.healthCheck = onCall({ cors: true, invoker: "public" }, () => {
  let smtpConfigured = false;
  try {
    smtpConfigured = Boolean(SMTP_HOST.value());
  } catch {}
  return {
    ok: true,
    service: "Campus Connect One",
    smtpConfigured
  };
});

exports.getCloudinaryUploadSignature = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  await requireActiveAuth(request);
  const apiKey = String(process.env.CLOUDINARY_API_KEY || "").trim();
  const apiSecret = String(process.env.CLOUDINARY_API_SECRET || "").trim();
  const cloudName = String(process.env.CLOUDINARY_CLOUD_NAME || "bqwj7eos").trim();
  if (!apiKey || !apiSecret) {
    return { signed: false, cloudName };
  }
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = "campus-connect";
  const paramsToSign = `folder=${folder}&timestamp=${timestamp}${apiSecret}`;
  const signature = crypto.createHash("sha1").update(paramsToSign).digest("hex");
  return { signed: true, signature, timestamp, apiKey, cloudName, folder };
}));

/* =====================================================================
   ANONYMOUS ISSUES
   ===================================================================== */
exports.submitAnonymousIssue = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  const { uid } = await requireActiveAuth(request);
  await enforceRateLimit(`issue:${uid}`, 5, 60 * 60 * 1000);
  const d = request.data || {};
  const clean = (v, max) => String(v ?? "").trim().slice(0, max);
  const title = clean(d.title, 140);
  const description = clean(d.description, 3000);
  if (!title || !description) throw new HttpsError("invalid-argument", "Title and description are required.");
  const issueRef = db.collection("issues").doc();
  const privateRef = db.collection("issuePrivate").doc(issueRef.id);
  const now = admin.firestore.FieldValue.serverTimestamp();
  const publicIssue = {
    title,
    description,
    category: clean(d.category, 60) || "Other",
    location: clean(d.location, 120),
    severity: clean(d.severity, 30) || "Medium",
    status: "Open",
    supportCount: 0,
    createdAt: now,
    updatedAt: now,
    displayName: "Anonymous Student",
    isAnonymous: true
  };
  const privateData = {
    issueId: issueRef.id,
    authorUid: uid,
    createdAt: now
  };
  const batch = db.batch();
  batch.set(issueRef, publicIssue);
  batch.set(privateRef, privateData);
  await batch.commit();
  return { id: issueRef.id };
}));

exports.onIssueCreated = onDocumentCreated("issues/{issueId}", async (event) => {
  const data = event.data?.data();
  if (!data) return;
  const admins = await db.collection("users").where("role", "in", ["moderator", "platformAdmin"]).get();
  if (admins.empty) return;
  await batchWriteNotifications(
    admins.docs.map((u) => u.id),
    {
      type: "issue",
      title: "New campus issue",
      body: data.title || "An anonymous campus issue needs review.",
      url: "admin.html#issues",
      targetId: event.params.issueId
    }
  );
});

exports.updateIssueStatus = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  const { uid: actor } = await requireStaff(request);
  const d = request.data || {};
  const issueId = String(d.issueId || "").trim();
  const status = String(d.status || "").trim();
  const adminResponse = String(d.adminResponse || d.response || "").trim().slice(0, 1500);
  if (!issueId || !["Open", "Under Review", "In Progress", "Resolved", "Closed"].includes(status)) {
    throw new HttpsError("invalid-argument", "Valid issue ID and status are required.");
  }
  const ref = db.collection("issues").doc(issueId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Issue not found.");
  await ref.set(
    {
      status,
      adminResponse,
      updatedBy: actor,
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    },
    { merge: true }
  );
  await writeAuditLog({
    action: "update_issue_status",
    actorUid: actor,
    targetId: issueId,
    targetType: "issue",
    summary: `Updated issue "${snap.data()?.title || issueId}" to ${status}`
  });
  return { ok: true, status };
}));

/* =====================================================================
   MODERATION, USERS & CONTENT ADMIN CALLABLES (PROMPT D & H)
   ===================================================================== */
exports.setUserSuspension = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  const { uid: actor, role: actorRoleName } = await requireStaff(request);
  const d = request.data || {};
  const target = String(d.uid || "").trim();
  if (!target) throw new HttpsError("invalid-argument", "User ID is required.");
  if (target === actor) throw new HttpsError("failed-precondition", "You cannot suspend yourself.");
  const targetUser = await getUserDoc(target);
  if (targetUser?.role === "platformAdmin" && actorRoleName !== "platformAdmin") {
    throw new HttpsError("permission-denied", "Only a platform admin can suspend another platform admin.");
  }
  const suspended = Boolean(d.suspended);
  const reason = String(d.reason || "").trim().slice(0, 300);

  await db.collection("users").doc(target).set(
    {
      suspended,
      suspendedReason: suspended ? reason : "",
      moderationUpdatedAt: admin.firestore.FieldValue.serverTimestamp()
    },
    { merge: true }
  );

  try {
    await admin.auth().updateUser(target, { disabled: suspended });
    if (suspended) await admin.auth().revokeRefreshTokens(target);
  } catch (authErr) {
    console.warn("Firebase Auth user disable/revoke warning:", authErr?.message || authErr);
  }

  await writeAuditLog({
    action: suspended ? "suspend_user" : "reactivate_user",
    actorUid: actor,
    targetId: target,
    targetType: "user",
    summary: `${suspended ? "Suspended" : "Reactivated"} user ${targetUser?.displayName || target}`
  });
  return { ok: true, suspended };
}));

exports.setUserRole = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  const { uid: actor, role: actorRoleName } = await requireStaff(request);
  if (actorRoleName !== "platformAdmin") {
    throw new HttpsError("permission-denied", "Platform admin access is required to change roles.");
  }
  const d = request.data || {};
  const target = String(d.uid || "").trim();
  const role = String(d.role || "student").trim();
  if (!target || !["student", "moderator", "platformAdmin"].includes(role)) {
    throw new HttpsError("invalid-argument", "Invalid user or role.");
  }
  if (target === actor && role !== "platformAdmin") {
    throw new HttpsError("failed-precondition", "You cannot demote your own platform admin role.");
  }
  const targetUser = await getUserDoc(target);
  await db.collection("users").doc(target).set(
    { role, roleUpdatedAt: admin.firestore.FieldValue.serverTimestamp() },
    { merge: true }
  );
  await writeAuditLog({
    action: "set_user_role",
    actorUid: actor,
    targetId: target,
    targetType: "user",
    summary: `Changed role for ${targetUser?.displayName || target} to ${role}`
  });
  await notifyUser(target, {
    type: "system",
    title: "Account role updated",
    body: `Your Campus Connect One role was updated to ${role}.`,
    url: "settings.html",
    targetId: target
  });
  return { ok: true, role };
}));

exports.approveGroup = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  const { uid: actor } = await requireStaff(request);
  const d = request.data || {};
  const id = String(d.groupId || "").trim();
  const note = String(d.note || "").trim().slice(0, 500);
  if (!id) throw new HttpsError("invalid-argument", "Group ID is required.");
  const ref = db.collection("groups").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Group not found.");
  await ref.set(
    {
      status: "approved",
      moderationNote: note,
      approvedBy: actor,
      moderatedBy: actor,
      approvedAt: admin.firestore.FieldValue.serverTimestamp(),
      moderatedAt: admin.firestore.FieldValue.serverTimestamp()
    },
    { merge: true }
  );
  // Ensure creator has admin membership doc
  const createdBy = snap.data()?.createdBy;
  if (createdBy) {
    const creator = await getUserDoc(createdBy);
    const mRef = db.collection("groupMembers").doc(`${id}_${createdBy}`);
    const mSnap = await mRef.get();
    if (!mSnap.exists) {
      await mRef.set({
        groupId: id,
        uid: createdBy,
        role: "admin",
        displayName: creator?.displayName || "Group Leader",
        photoURL: creator?.photoURL || "",
        joinedAt: admin.firestore.FieldValue.serverTimestamp()
      });
    }
  }
  await writeAuditLog({
    action: "approve_group",
    actorUid: actor,
    targetId: id,
    targetType: "group",
    groupId: id,
    summary: `Approved community "${snap.data()?.name || id}"`
  });
  return { ok: true };
}));

exports.rejectGroup = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  const { uid: actor } = await requireStaff(request);
  const d = request.data || {};
  const id = String(d.groupId || "").trim();
  const reason = String(d.reason || "").trim().slice(0, 500);
  if (!id || !reason) throw new HttpsError("invalid-argument", "Group ID and rejection reason are required.");
  const ref = db.collection("groups").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Group not found.");
  await ref.set(
    {
      status: "rejected",
      rejectionReason: reason,
      reviewedBy: actor,
      reviewedAt: admin.firestore.FieldValue.serverTimestamp()
    },
    { merge: true }
  );
  await writeAuditLog({
    action: "reject_group",
    actorUid: actor,
    targetId: id,
    targetType: "group",
    groupId: id,
    summary: `Rejected community "${snap.data()?.name || id}": ${reason.slice(0, 100)}`
  });
  return { ok: true };
}));

exports.banGroup = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  const { uid: actor } = await requireStaff(request);
  const d = request.data || {};
  const id = String(d.groupId || "").trim();
  const banned = d.banned !== false;
  const reason = String(d.reason || "").trim().slice(0, 400);
  if (!id) throw new HttpsError("invalid-argument", "Group ID is required.");
  const ref = db.collection("groups").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Group not found.");
  await ref.set(
    banned
      ? { status: "banned", banReason: reason, bannedBy: actor, bannedAt: admin.firestore.FieldValue.serverTimestamp() }
      : { status: "approved", banReason: "", bannedBy: null, bannedAt: null },
    { merge: true }
  );
  await writeAuditLog({
    action: banned ? "ban_group" : "unban_group",
    actorUid: actor,
    targetId: id,
    targetType: "group",
    groupId: id,
    summary: `${banned ? "Banned" : "Unbanned"} community "${snap.data()?.name || id}"`
  });
  return { ok: true, status: banned ? "banned" : "approved" };
}));

exports.approveEvent = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  const { uid: actor } = await requireStaff(request);
  const d = request.data || {};
  const id = String(d.eventId || "").trim();
  if (!id) throw new HttpsError("invalid-argument", "Event ID is required.");
  const ref = db.collection("events").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Event not found.");
  await ref.set(
    {
      status: "approved",
      approvedBy: actor,
      approvedAt: admin.firestore.FieldValue.serverTimestamp()
    },
    { merge: true }
  );
  await writeAuditLog({
    action: "approve_event",
    actorUid: actor,
    targetId: id,
    targetType: "event",
    summary: `Approved event "${snap.data()?.title || id}"`
  });
  return { ok: true };
}));

exports.rejectEvent = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  const { uid: actor } = await requireStaff(request);
  const d = request.data || {};
  const id = String(d.eventId || "").trim();
  const reason = String(d.reason || "").trim().slice(0, 400);
  if (!id) throw new HttpsError("invalid-argument", "Event ID is required.");
  const ref = db.collection("events").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Event not found.");
  await ref.set(
    {
      status: "rejected",
      rejectionReason: reason,
      reviewedBy: actor,
      reviewedAt: admin.firestore.FieldValue.serverTimestamp()
    },
    { merge: true }
  );
  await writeAuditLog({
    action: "reject_event",
    actorUid: actor,
    targetId: id,
    targetType: "event",
    summary: `Rejected event "${snap.data()?.title || id}"`
  });
  return { ok: true };
}));

exports.removeEventAdmin = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  const { uid: actor } = await requireStaff(request);
  const d = request.data || {};
  const id = String(d.eventId || "").trim();
  if (!id) throw new HttpsError("invalid-argument", "Event ID is required.");
  const ref = db.collection("events").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Event not found.");
  const title = snap.data()?.title || id;
  await ref.delete();
  await writeAuditLog({
    action: "remove_event",
    actorUid: actor,
    targetId: id,
    targetType: "event",
    summary: `Removed event "${title}"`
  });
  return { ok: true };
}));

exports.removePostAdmin = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  const { uid: actor } = await requireStaff(request);
  const d = request.data || {};
  const id = String(d.postId || "").trim();
  const reason = String(d.reason || "").trim().slice(0, 400);
  if (!id) throw new HttpsError("invalid-argument", "Post ID is required.");
  const ref = db.collection("posts").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Post not found.");
  const postData = snap.data() || {};
  await ref.delete();
  await db.collection("postPreviews").doc(id).delete().catch(() => {});
  if (postData.authorId && postData.authorId !== actor) {
    await notifyUser(postData.authorId, {
      type: "system",
      title: "Post removed by moderation",
      body: reason ? `Your post was removed: ${reason}` : "Your post was removed for violating community guidelines.",
      url: "feed.html",
      targetId: id
    });
  }
  await writeAuditLog({
    action: "remove_post",
    actorUid: actor,
    targetId: id,
    targetType: "post",
    summary: `Removed post by ${postData.authorName || postData.authorId || "user"}`
  });
  return { ok: true };
}));

exports.reviewReport = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  const { uid: actor, role: actorRoleName } = await requireStaff(request);
  const d = request.data || {};
  const id = String(d.reportId || "").trim();
  const status = String(d.status || "").trim();
  const note = String(d.note || "").trim().slice(0, 500);
  const action = String(d.action || "none").trim(); // none | remove_content | warn_user | suspend_user
  if (!id || !["reviewed", "resolved", "dismissed"].includes(status)) {
    throw new HttpsError("invalid-argument", "Invalid report review status.");
  }
  const repRef = db.collection("reports").doc(id);
  const repSnap = await repRef.get();
  if (!repSnap.exists) throw new HttpsError("not-found", "Report not found.");
  const rep = repSnap.data() || {};

  await repRef.set(
    {
      status,
      moderatorNote: note,
      moderationAction: action,
      reviewedBy: actor,
      reviewedAt: admin.firestore.FieldValue.serverTimestamp()
    },
    { merge: true }
  );

  // Execute optional enforcement action
  if (action === "remove_content" && rep.targetId) {
    if (rep.type === "post") {
      await db.collection("posts").doc(rep.targetId).delete().catch(() => {});
      await db.collection("postPreviews").doc(rep.targetId).delete().catch(() => {});
    } else if (rep.type === "group") {
      await db.collection("groups").doc(rep.targetId).set(
        { status: "banned", bannedBy: actor, bannedAt: admin.firestore.FieldValue.serverTimestamp() },
        { merge: true }
      );
    } else if (rep.type === "event") {
      await db.collection("events").doc(rep.targetId).delete().catch(() => {});
    }
  } else if ((action === "warn_user" || action === "suspend_user") && rep.targetId) {
    let targetUid = rep.targetId;
    if (rep.type === "post") {
      const pSnap = await db.collection("posts").doc(rep.targetId).get();
      if (pSnap.exists) targetUid = pSnap.data()?.authorId || pSnap.data()?.authorUid || "";
    } else if (rep.type === "group") {
      const gSnap = await db.collection("groups").doc(rep.targetId).get();
      if (gSnap.exists) targetUid = gSnap.data()?.createdBy || "";
    }
    if (targetUid && targetUid !== actor) {
      if (action === "suspend_user") {
        const tu = await getUserDoc(targetUid);
        if (!(tu?.role === "platformAdmin" && actorRoleName !== "platformAdmin")) {
          await db.collection("users").doc(targetUid).set({ suspended: true, moderationUpdatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
          await admin.auth().updateUser(targetUid, { disabled: true }).catch(() => {});
          await admin.auth().revokeRefreshTokens(targetUid).catch(() => {});
        }
      } else {
        await notifyUser(targetUid, {
          type: "system",
          title: "Community guidelines warning",
          body: note || "A moderator issued a warning regarding reported content on your account.",
          url: "safety.html",
          targetId: rep.targetId
        });
      }
    }
  }

  await writeAuditLog({
    action: "review_report",
    actorUid: actor,
    targetId: id,
    targetType: rep.type || "report",
    summary: `Marked ${rep.type || "content"} report as ${status}${action !== "none" ? ` (${action})` : ""}`
  });
  return { ok: true };
}));

/* =====================================================================
   PROMPT B: GROUPS, REQUESTS, INVITES, BROADCASTS
   ===================================================================== */
exports.reviewGroupRequest = onCall({ cors: true, invoker: "public", secrets: [SMTP_PASS] }, safe(async (request) => {
  const { uid: actor } = await requireActiveAuth(request);
  const d = request.data || {};
  const id = String(d.requestId || "").trim();
  const decision = String(d.decision || "").trim();
  const reason = String(d.reason || d.note || "").trim().slice(0, 400);
  if (!id || !["approved", "rejected"].includes(decision)) {
    throw new HttpsError("invalid-argument", "Invalid membership decision.");
  }

  const reqRef = db.collection("groupRequests").doc(id);
  const initialSnap = await reqRef.get();
  if (!initialSnap.exists) throw new HttpsError("not-found", "Join request not found.");
  const reqData = initialSnap.data() || {};
  const groupId = reqData.groupId;

  const allowed = await isGroupManager(groupId, actor);
  if (!allowed) {
    throw new HttpsError("permission-denied", "Only group leaders, group admins/moderators, or platform staff can review requests.");
  }

  const txResult = await db.runTransaction(async (tx) => {
    const freshReqSnap = await tx.get(reqRef);
    if (!freshReqSnap.exists) throw new HttpsError("not-found", "Join request not found.");
    const r = freshReqSnap.data() || {};
    if (r.status !== "pending") {
      return { alreadyHandled: true, r };
    }

    const groupRef = db.collection("groups").doc(r.groupId);
    const groupSnap = await tx.get(groupRef);
    if (!groupSnap.exists) throw new HttpsError("not-found", "Group no longer exists.");
    const gData = groupSnap.data() || {};

    let targetUser = null;
    if (decision === "approved") {
      const userSnap = await tx.get(db.collection("users").doc(r.uid));
      targetUser = userSnap.exists ? userSnap.data() : {};
    }

    tx.set(
      reqRef,
      {
        status: decision,
        reviewedBy: actor,
        rejectionReason: decision === "rejected" ? reason : "",
        emailNotifiedDecision: decision,
        reviewedAt: admin.firestore.FieldValue.serverTimestamp()
      },
      { merge: true }
    );

    let addedMember = false;
    if (decision === "approved") {
      const memberRef = db.collection("groupMembers").doc(`${r.groupId}_${r.uid}`);
      const memberSnap = await tx.get(memberRef);
      if (!memberSnap.exists) {
        tx.set(memberRef, {
          groupId: r.groupId,
          uid: r.uid,
          role: "member",
          displayName: targetUser?.displayName || r.displayName || "Student",
          photoURL: targetUser?.photoURL || r.photoURL || "",
          college: targetUser?.college || "",
          branch: targetUser?.branch || "",
          year: targetUser?.year || "",
          joinedAt: admin.firestore.FieldValue.serverTimestamp()
        });
        tx.update(groupRef, { memberCount: admin.firestore.FieldValue.increment(1) });
        addedMember = true;
      }
    }

    return { alreadyHandled: false, r, gData, addedMember };
  });

  if (txResult.alreadyHandled) {
    return { ok: true, decision: txResult.r.status, idempotent: true };
  }

  const r = txResult.r;
  const gName = txResult.gData?.name || r.groupName || "the community";
  await writeAuditLog({
    action: `group_request_${decision}`,
    actorUid: actor,
    targetId: r.uid,
    targetType: "groupRequest",
    groupId: r.groupId,
    summary: `${decision === "approved" ? "Approved" : "Rejected"} ${r.displayName || r.uid} for ${gName}`
  });

  await notifyUser(r.uid, {
    type: decision === "approved" ? "group_approved" : "group_rejected",
    title: decision === "approved" ? `Welcome to ${gName}` : `Request update for ${gName}`,
    body:
      decision === "approved"
        ? `Your request to join ${gName} was approved.`
        : reason
          ? `Your request to join ${gName} was declined: ${reason}`
          : `Your request to join ${gName} was not approved.`,
    url: decision === "approved" ? `group.html?id=${encodeURIComponent(r.groupId)}` : "grouplist.html",
    targetId: r.groupId
  });

  try {
    const reviewer = await getUserDoc(actor);
    await emailTriggers.processAutomatedEmail({
      db,
      send,
      payload: {
        collection: "groupRequests",
        action: "update",
        requestId: id,
        groupId: r.groupId,
        communityName: gName,
        uid: r.uid,
        status: decision,
        decision,
        reviewerName: reviewer?.displayName || "Community Leader",
        rejectionReason: reason
      },
      sendNow: true,
      actorUid: actor,
      source: "reviewGroupRequest"
    });
  } catch (mailErr) {
    console.warn("reviewGroupRequest email skipped:", mailErr?.message || mailErr);
  }

  return { ok: true, decision };
}));

exports.onGroupRequestCreated = onDocumentCreated({ document: "groupRequests/{requestId}", secrets: [SMTP_PASS] }, async (event) => {
  const data = event.data && event.data.data();
  if (!data || !data.groupId) return;

  const groupSnap = await db.collection("groups").doc(data.groupId).get();
  if (!groupSnap.exists) return;
  const group = groupSnap.data() || {};

  // Find group creator + admin/moderator members
  const managerUids = new Set();
  if (group.createdBy && group.createdBy !== data.uid) managerUids.add(group.createdBy);

  const mgrMembersSnap = await db
    .collection("groupMembers")
    .where("groupId", "==", data.groupId)
    .where("role", "in", ["admin", "moderator"])
    .get();
  mgrMembersSnap.forEach((d) => {
    const mUid = d.data()?.uid;
    if (mUid && mUid !== data.uid) managerUids.add(mUid);
  });

  // Fallback to platform staff ONLY if the group has no leader/managers
  if (managerUids.size === 0) {
    const staffSnap = await db.collection("users").where("role", "in", ["moderator", "platformAdmin"]).get();
    staffSnap.forEach((d) => {
      if (d.id !== data.uid) managerUids.add(d.id);
    });
  }

  const requester = await getUserDoc(data.uid);
  const requesterName = data.displayName || requester?.displayName || "A student";
  const groupName = data.groupName || group.name || "your community";

  // In-app + Push notifications to all group managers
  await batchWriteNotifications(Array.from(managerUids), {
    type: "group_join_request",
    title: "New join request",
    body: `${requesterName} wants to join ${groupName}`,
    url: `group.html?id=${encodeURIComponent(data.groupId)}&tab=members`,
    targetId: data.groupId
  });

  // Email each group manager individually
  const managers = await Promise.all(Array.from(managerUids).map((u) => getUserDoc(u)));
  for (const mgr of managers) {
    if (!mgr || !mgr.email) continue;
    try {
      await emailTriggers.processAutomatedEmail({
        db,
        send,
        payload: {
          collection: "groupRequests",
          action: "create",
          requestId: event.params.requestId,
          groupId: data.groupId,
          communityName: groupName,
          communityCategory: group.category || "",
          requesterName,
          recipientName: mgr.displayName || "Community Leader",
          recipientEmail: mgr.email,
          course: requester?.course || "",
          branch: requester?.branch || "",
          year: requester?.year || "",
          actionUrl: `${BASE_URL}/group.html?id=${encodeURIComponent(data.groupId)}&tab=members`
        },
        sendNow: true,
        source: "trigger:groupRequestCreated"
      });
    } catch (e) {
      console.warn("onGroupRequestCreated email failed for manager:", e?.message || e);
    }
  }
});

exports.onGroupRequestUpdated = onDocumentUpdated({ document: "groupRequests/{requestId}", secrets: [SMTP_PASS] }, async (event) => {
  const before = event.data?.before?.data() || {};
  const after = event.data?.after?.data() || {};
  if (before.status === after.status) return;
  if (!["approved", "rejected"].includes(after.status)) return;
  if (after.emailNotifiedDecision === after.status) return;
  try {
    await emailTriggers.processAutomatedEmail({
      db,
      send,
      payload: { collection: "groupRequests", action: "update", requestId: event.params.requestId, before, after, ...after },
      sendNow: true,
      source: "trigger:groupRequestUpdated"
    });
  } catch (e) {
    console.error("onGroupRequestUpdated email failed:", e);
  }
});

exports.joinPublicGroup = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  const { uid, user } = await requireActiveAuth(request);
  const d = request.data || {};
  const groupId = String(d.groupId || "").trim();
  const inviteCode = String(d.inviteCode || "").trim();
  if (!groupId && !inviteCode) throw new HttpsError("invalid-argument", "Group ID or invite code required.");

  const result = await db.runTransaction(async (tx) => {
    let targetGroupId = groupId;
    let invRef = null;
    let invSnap = null;
    let invData = null;

    if (inviteCode) {
      invRef = db.collection("groupInvites").doc(inviteCode);
      invSnap = await tx.get(invRef);
      if (!invSnap.exists) throw new HttpsError("not-found", "Invalid invite link.");
      invData = invSnap.data() || {};
      if (invData.revoked) throw new HttpsError("failed-precondition", "This invite link has been revoked.");
      const expMs = invData.expiresAt?.toMillis ? invData.expiresAt.toMillis() : Number(invData.expiresAtMs || 0);
      if (expMs && Date.now() > expMs) throw new HttpsError("failed-precondition", "This invite link has expired.");
      if (invData.maxUses && Number(invData.uses || 0) >= Number(invData.maxUses)) {
        throw new HttpsError("failed-precondition", "This invite link has reached its maximum uses.");
      }
      targetGroupId = invData.groupId;
    }

    const groupRef = db.collection("groups").doc(targetGroupId);
    const groupSnap = await tx.get(groupRef);
    if (!groupSnap.exists) throw new HttpsError("not-found", "Community not found.");
    const group = groupSnap.data() || {};

    if (group.status === "banned" || group.status === "rejected") {
      throw new HttpsError("failed-precondition", "This community is unavailable.");
    }
    if (group.status !== "approved" && group.createdBy !== uid) {
      throw new HttpsError("failed-precondition", "This community is awaiting admin approval.");
    }
    if (group.privacy === "private" && !inviteCode) {
      throw new HttpsError("permission-denied", "Private communities require a join request or valid invite link.");
    }

    const memberRef = db.collection("groupMembers").doc(`${targetGroupId}_${uid}`);
    const memberSnap = await tx.get(memberRef);
    if (memberSnap.exists) {
      return { alreadyMember: true, groupId: targetGroupId, groupName: group.name };
    }

    tx.set(memberRef, {
      groupId: targetGroupId,
      uid,
      role: "member",
      displayName: user?.displayName || "Student",
      photoURL: user?.photoURL || "",
      college: user?.college || "",
      branch: user?.branch || "",
      year: user?.year || "",
      joinedAt: admin.firestore.FieldValue.serverTimestamp()
    });
    tx.update(groupRef, { memberCount: admin.firestore.FieldValue.increment(1) });
    if (invRef && invData) {
      tx.update(invRef, { uses: admin.firestore.FieldValue.increment(1) });
    }
    return { alreadyMember: false, groupId: targetGroupId, groupName: group.name, createdBy: group.createdBy };
  });

  if (!result.alreadyMember && result.createdBy && result.createdBy !== uid) {
    await notifyUser(result.createdBy, {
      type: "group",
      title: "New group member",
      body: `${user?.displayName || "A student"} joined ${result.groupName || "your group"}.`,
      url: `group.html?id=${encodeURIComponent(result.groupId)}&tab=members`,
      targetId: result.groupId
    });
  }

  return { ok: true, groupId: result.groupId, alreadyMember: result.alreadyMember };
}));

exports.leaveGroup = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  const { uid } = await requireActiveAuth(request);
  const d = request.data || {};
  const groupId = String(d.groupId || "").trim();
  if (!groupId) throw new HttpsError("invalid-argument", "Group ID is required.");

  await db.runTransaction(async (tx) => {
    const groupRef = db.collection("groups").doc(groupId);
    const groupSnap = await tx.get(groupRef);
    if (!groupSnap.exists) throw new HttpsError("not-found", "Group not found.");
    if (groupSnap.data()?.createdBy === uid) {
      throw new HttpsError("failed-precondition", "Group creators cannot leave their own community.");
    }
    const memberRef = db.collection("groupMembers").doc(`${groupId}_${uid}`);
    const memberSnap = await tx.get(memberRef);
    if (!memberSnap.exists) throw new HttpsError("not-found", "You are not a member of this group.");
    tx.delete(memberRef);
    const curCount = Number(groupSnap.data()?.memberCount || 0);
    tx.update(groupRef, { memberCount: Math.max(0, curCount - 1) });
  });

  return { ok: true };
}));

exports.removeGroupMember = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  const { uid: actor } = await requireActiveAuth(request);
  const d = request.data || {};
  const groupId = String(d.groupId || "").trim();
  const targetUid = String(d.targetUid || "").trim();
  if (!groupId || !targetUid) throw new HttpsError("invalid-argument", "Group ID and target user ID are required.");
  const allowed = await isGroupManager(groupId, actor);
  if (!allowed) throw new HttpsError("permission-denied", "Only group managers or staff can remove members.");

  const groupName = await db.runTransaction(async (tx) => {
    const groupRef = db.collection("groups").doc(groupId);
    const groupSnap = await tx.get(groupRef);
    if (!groupSnap.exists) throw new HttpsError("not-found", "Group not found.");
    if (groupSnap.data()?.createdBy === targetUid) {
      throw new HttpsError("failed-precondition", "The group creator cannot be removed.");
    }
    const memberRef = db.collection("groupMembers").doc(`${groupId}_${targetUid}`);
    const memberSnap = await tx.get(memberRef);
    if (!memberSnap.exists) throw new HttpsError("not-found", "Member not found.");
    tx.delete(memberRef);
    const curCount = Number(groupSnap.data()?.memberCount || 0);
    tx.update(groupRef, { memberCount: Math.max(0, curCount - 1) });
    return groupSnap.data()?.name || "the group";
  });

  await writeAuditLog({
    action: "remove_group_member",
    actorUid: actor,
    targetId: targetUid,
    targetType: "groupMember",
    groupId,
    summary: `Removed member from "${groupName}"`
  });
  await notifyUser(targetUid, {
    type: "group",
    title: "Removed from community",
    body: `You were removed from ${groupName}.`,
    url: "grouplist.html",
    targetId: groupId
  });
  return { ok: true };
}));

exports.updateGroupMemberRole = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  const { uid: actor } = await requireActiveAuth(request);
  const d = request.data || {};
  const groupId = String(d.groupId || "").trim();
  const targetUid = String(d.targetUid || "").trim();
  const role = String(d.role || "member").trim();
  if (!groupId || !targetUid || !["member", "moderator", "admin"].includes(role)) {
    throw new HttpsError("invalid-argument", "Invalid group, user, or role.");
  }
  const staffActor = ["moderator", "platformAdmin"].includes(await actorRole(actor));
  const groupSnap = await db.collection("groups").doc(groupId).get();
  if (!groupSnap.exists) throw new HttpsError("not-found", "Group not found.");
  const actorMember = await db.collection("groupMembers").doc(`${groupId}_${actor}`).get();
  const isLeaderOrAdmin = staffActor || groupSnap.data()?.createdBy === actor || actorMember.data()?.role === "admin";
  if (!isLeaderOrAdmin) throw new HttpsError("permission-denied", "Only group leaders or admins can change member roles.");
  if (groupSnap.data()?.createdBy === targetUid && role !== "admin") {
    throw new HttpsError("failed-precondition", "Cannot demote the community creator.");
  }
  await db.collection("groupMembers").doc(`${groupId}_${targetUid}`).set({ role }, { merge: true });
  await writeAuditLog({
    action: "update_group_member_role",
    actorUid: actor,
    targetId: targetUid,
    targetType: "groupMember",
    groupId,
    summary: `Set member role to ${role} in "${groupSnap.data()?.name || groupId}"`
  });
  return { ok: true, role };
}));

exports.revokeGroupInvite = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  const { uid: actor } = await requireActiveAuth(request);
  const code = String(request.data?.code || request.data?.inviteCode || "").trim();
  if (!code) throw new HttpsError("invalid-argument", "Invite code required.");
  const invRef = db.collection("groupInvites").doc(code);
  const invSnap = await invRef.get();
  if (!invSnap.exists) throw new HttpsError("not-found", "Invite link not found.");
  const groupId = invSnap.data()?.groupId;
  if (!(await isGroupManager(groupId, actor))) {
    throw new HttpsError("permission-denied", "Only group managers can revoke invite links.");
  }
  await invRef.set({ revoked: true, revokedBy: actor, revokedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  return { ok: true };
}));

exports.broadcastGroupMessage = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  const { uid, user } = await requireActiveAuth(request);
  const d = request.data || {};
  const groupId = String(d.groupId || "").trim();
  const text = String(d.text || "").trim().slice(0, 2000);
  if (!groupId || !text) throw new HttpsError("invalid-argument", "Group ID and message are required.");
  const groupSnap = await db.collection("groups").doc(groupId).get();
  if (!groupSnap.exists) throw new HttpsError("not-found", "Group not found.");
  if (!(await isGroupManager(groupId, uid, user?.role))) {
    throw new HttpsError("permission-denied", "Only group leaders or moderators can broadcast to all members.");
  }
  const authorName = user?.displayName || "Group leader";
  const now = admin.firestore.FieldValue.serverTimestamp();
  const msgRef = db.collection("groups").doc(groupId).collection("messages").doc();
  await msgRef.set({ text, authorId: uid, authorName, broadcast: true, pinned: false, createdAt: now });

  const members = await db.collection("groupMembers").where("groupId", "==", groupId).get();
  const recipients = members.docs.map((m) => m.data()?.uid).filter((mUid) => mUid && mUid !== uid);
  await batchWriteNotifications(recipients, {
    type: "group_broadcast",
    title: `Announcement in ${groupSnap.data()?.name || "your group"}`,
    body: text.slice(0, 140),
    url: `group.html?id=${encodeURIComponent(groupId)}`,
    targetId: groupId
  });
  return { ok: true, id: msgRef.id };
}));

/* =====================================================================
   PROMPT C: PUSH NOTIFICATIONS (BOTH PWAS) & ACTIVITY TRIGGERS
   ===================================================================== */
function prefKeyForType(type = "") {
  const t = String(type || "").toLowerCase();
  if (t.includes("like") || t.includes("reaction") || t.includes("heart") || t.includes("fire")) return "likes";
  if (t.includes("comment") || t.includes("reply") || t.includes("repost")) return "comments";
  if (t.includes("group")) return "groups";
  if (t.includes("event")) return "events";
  return "system";
}

function isWithinQuietHours(prefs = {}) {
  if (!prefs.quietHoursEnabled) return false;
  const startStr = String(prefs.quietStart || "22:00");
  const endStr = String(prefs.quietEnd || "07:00");
  const m1 = /^(\d{2}):(\d{2})$/.exec(startStr);
  const m2 = /^(\d{2}):(\d{2})$/.exec(endStr);
  if (!m1 || !m2) return false;
  const startMin = Number(m1[1]) * 60 + Number(m1[2]);
  const endMin = Number(m2[1]) * 60 + Number(m2[2]);
  const offsetMin = Number.isFinite(Number(prefs.tzOffsetMin)) ? Number(prefs.tzOffsetMin) : 330; // Default IST (+5:30)
  const localNow = new Date(Date.now() + offsetMin * 60000);
  const curMin = localNow.getUTCHours() * 60 + localNow.getUTCMinutes();
  if (startMin === endMin) return false;
  if (startMin < endMin) return curMin >= startMin && curMin < endMin;
  return curMin >= startMin || curMin < endMin;
}

async function dispatchFcmForRecipient({ uid, targetApp, title, body, url, tag, notifId, notifType, bypassPrefs = false }) {
  if (!uid) return { sent: 0, failed: 0, tokenCount: 0, skipped: null };
  const user = await getUserDoc(uid);
  const prefs = user?.notifications || {};
  if (!bypassPrefs) {
    const key = prefKeyForType(notifType);
    if (key !== "system" && prefs[key] === false) {
      return { sent: 0, failed: 0, tokenCount: 0, skipped: `pref_${key}_off` };
    }
    if (prefs.system === false && key === "system") {
      return { sent: 0, failed: 0, tokenCount: 0, skipped: "pref_system_off" };
    }
    if (isWithinQuietHours(prefs)) {
      return { sent: 0, failed: 0, tokenCount: 0, skipped: "quiet_hours" };
    }
  }

  const tokensSnap = await db.collection("users").doc(uid).collection("pushTokens").get();
  if (tokensSnap.empty) return { sent: 0, failed: 0, tokenCount: 0, skipped: "no_tokens" };

  const allTokenDocs = tokensSnap.docs.map((d) => ({ id: d.id, ref: d.ref, ...d.data() })).filter((t) => t.token);
  const appMatched = allTokenDocs.filter((t) => t.app === targetApp);
  const chosen = appMatched.length ? appMatched : allTokenDocs;
  if (!chosen.length) return { sent: 0, failed: 0, tokenCount: 0, skipped: "no_tokens" };

  let unreadCount = 1;
  try {
    const colName = targetApp === "hk" ? "hkNotifications" : "notifications";
    const fieldName = targetApp === "hk" ? "toUid" : "uid";
    const countSnap = await db.collection(colName).where(fieldName, "==", uid).where("read", "==", false).count().get();
    unreadCount = Number(countSnap.data().count || 1);
  } catch {}

  const relUrl = String(url || (targetApp === "hk" ? "/hackthons-portal.html#/alerts" : "/notifications.html"));
  const safeRelUrl = relUrl.startsWith("/") ? relUrl : `/${relUrl}`;
  const absLink = `${BASE_URL}${safeRelUrl}`;

  const tokenStrings = chosen.map((t) => t.token);
  const message = {
    tokens: tokenStrings,
    data: {
      title: String(title || "Campus Connect One").slice(0, 140),
      body: String(body || "You have a new update.").slice(0, 240),
      url: safeRelUrl,
      tag: String(tag || notifType || "cc-update").slice(0, 64),
      notifId: String(notifId || ""),
      app: targetApp,
      icon: targetApp === "hk" ? "/icon/icon-hackathons-192.png" : "/icon/icon-192.png",
      badgeCount: String(unreadCount)
    },
    webpush: {
      headers: { Urgency: "high", TTL: "86400" },
      fcmOptions: { link: absLink }
    }
  };

  const resp = await admin.messaging().sendEachForMulticast(message);
  const deletions = [];
  resp.responses.forEach((r, idx) => {
    if (!r.success) {
      const code = r.error?.code || "";
      if (
        code === "messaging/registration-token-not-registered" ||
        code === "messaging/invalid-registration-token" ||
        code === "messaging/invalid-argument"
      ) {
        deletions.push(chosen[idx].ref.delete().catch(() => {}));
      }
    }
  });
  if (deletions.length) await Promise.all(deletions);
  return { sent: resp.successCount, failed: resp.failureCount, tokenCount: chosen.length, skipped: null };
}

exports.onNotificationCreated = onDocumentCreated("notifications/{id}", async (event) => {
  const data = event.data?.data();
  if (!data || !data.uid) return;
  try {
    await dispatchFcmForRecipient({
      uid: data.uid,
      targetApp: "cc",
      title: data.title || "Campus Connect One",
      body: data.body || data.message || "",
      url: data.url || "/notifications.html",
      tag: data.targetId ? `${data.type || "cc"}_${data.targetId}` : data.type || "cc",
      notifId: event.params.id,
      notifType: data.type || "system"
    });
  } catch (err) {
    console.warn("FCM CC dispatch error:", err?.code || err?.message || err);
  }
});

exports.onHkNotificationCreated = onDocumentCreated("hkNotifications/{id}", async (event) => {
  const data = event.data?.data();
  if (!data || !data.toUid) return;
  const hId = data.hackathonId || "";
  const url = hId ? `/hackthons-portal.html#/alerts` : `/hackthons-portal.html`;
  try {
    await dispatchFcmForRecipient({
      uid: data.toUid,
      targetApp: "hk",
      title: data.title || "Campus Connect One Hackathons",
      body: data.body || "",
      url,
      tag: hId ? `hk_${data.type || "alert"}_${hId}` : "hk_alert",
      notifId: event.params.id,
      notifType: "event"
    });
  } catch (err) {
    console.warn("FCM HK dispatch error:", err?.code || err?.message || err);
  }
});

exports.sendTestPush = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  const { uid } = await requireActiveAuth(request);
  await enforceRateLimit(`testpush:${uid}`, 5, 10 * 60 * 1000);
  const appTarget = request.data?.app === "hk" ? "hk" : "cc";
  const result = await dispatchFcmForRecipient({
    uid,
    targetApp: appTarget,
    title: "Push notifications are active",
    body: "This is a test notification from Campus Connect One.",
    url: appTarget === "hk" ? "/hackthons-portal.html#/alerts" : "/settings.html",
    tag: `test_${uid}`,
    notifId: `test_${Date.now()}`,
    notifType: "system",
    bypassPrefs: true
  });
  return { ok: true, ...result };
}));

exports.sendAnnouncement = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  const { uid: actor, user } = await requireStaff(request);
  const d = request.data || {};
  const title = String(d.title || "").trim().slice(0, 140);
  const body = String(d.body || "").trim().slice(0, 2000);
  const audience = String(d.audience || "all").trim(); // all | college | group | role
  const audienceValue = String(d.audienceValue || "").trim();
  const rawUrl = String(d.url || "home.html").trim().replace(/^\/+/, "");
  const safeAnnUrl = /^[a-z0-9._/?=&%-]+$/i.test(rawUrl) && !rawUrl.startsWith("http") ? rawUrl : "home.html";
  const priority = ["normal", "high"].includes(String(d.priority || "")) ? String(d.priority) : "normal";
  const sendInApp = d.sendInApp !== false;
  if (!title || !body) throw new HttpsError("invalid-argument", "Announcement title and body are required.");
  if (!["all", "college", "group", "role"].includes(audience)) throw new HttpsError("invalid-argument", "Invalid audience.");

  let targetUids = [];
  if (audience === "group") {
    if (!audienceValue) throw new HttpsError("invalid-argument", "Select a target group.");
    const snap = await db.collection("groupMembers").where("groupId", "==", audienceValue).get();
    targetUids = snap.docs.map((m) => m.data()?.uid).filter(Boolean);
  } else if (audience === "role") {
    const targetRole = ["student", "moderator", "platformAdmin"].includes(audienceValue) ? audienceValue : "student";
    const snap = await db.collection("users").where("role", "==", targetRole).get();
    targetUids = snap.docs.filter((u) => u.data()?.suspended !== true).map((u) => u.id);
  } else if (audience === "college") {
    if (!audienceValue) throw new HttpsError("invalid-argument", "Enter or select a college.");
    const snap = await db.collection("users").where("collegeKey", "==", audienceValue.toLowerCase()).get();
    if (snap.empty) {
      const legacy = await db.collection("users").where("college", "==", audienceValue).get();
      targetUids = legacy.docs.map((u) => u.id);
    } else {
      targetUids = snap.docs.map((u) => u.id);
    }
  } else {
    const snap = await db.collection("users").where("suspended", "!=", true).get().catch(async () => db.collection("users").get());
    targetUids = snap.docs.filter((u) => u.data()?.suspended !== true).map((u) => u.id);
  }

  const annRef = await db.collection("announcements").add({
    title,
    body,
    audience,
    audienceValue,
    url: safeAnnUrl,
    priority,
    type: "announcement",
    recipientCount: targetUids.length,
    authorUid: actor,
    authorName: user?.displayName || "Campus Admin",
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });

  if (sendInApp && targetUids.length) {
    await batchWriteNotifications(targetUids, {
      type: "announcement",
      title,
      body: body.slice(0, 200),
      url: safeAnnUrl,
      targetId: annRef.id
    });
  }

  await writeAuditLog({
    action: "send_announcement",
    actorUid: actor,
    targetId: annRef.id,
    targetType: "announcement",
    summary: `Published announcement "${title}" to ${targetUids.length} user(s)`
  });

  return { ok: true, id: annRef.id, recipientCount: targetUids.length };
}));

/* =====================================================================
   PROMPT H & C: COUNTER TRIGGERS + ENTITY LIFECYCLE NOTIFICATIONS
   ===================================================================== */
const REACTION_FIELD_MAP = { like: "likes", heart: "hearts", fire: "fires" };
const REACTION_MILESTONES = [1, 5, 10, 25, 50];

exports.onPostReactionWritten = onDocumentWritten("postReactions/{reactionId}", async (event) => {
  const before = event.data?.before?.exists ? event.data.before.data() : null;
  const after = event.data?.after?.exists ? event.data.after.data() : null;
  const postId = after?.postId || before?.postId;
  if (!postId) return;

  const deltas = { likes: 0, hearts: 0, fires: 0 };
  if (before && REACTION_FIELD_MAP[before.type]) deltas[REACTION_FIELD_MAP[before.type]] -= 1;
  if (after && REACTION_FIELD_MAP[after.type]) deltas[REACTION_FIELD_MAP[after.type]] += 1;

  if (!deltas.likes && !deltas.hearts && !deltas.fires) return;

  const postRef = db.collection("posts").doc(postId);
  let notifyMilestone = null;
  let postAuthor = null;

  await db.runTransaction(async (tx) => {
    const pSnap = await tx.get(postRef);
    if (!pSnap.exists) return;
    const p = pSnap.data() || {};
    const nextLikes = Math.max(0, Number(p.likes || 0) + deltas.likes);
    const nextHearts = Math.max(0, Number(p.hearts || 0) + deltas.hearts);
    const nextFires = Math.max(0, Number(p.fires || 0) + deltas.fires);
    const total = nextLikes + nextHearts + nextFires;

    const updates = { likes: nextLikes, hearts: nextHearts, fires: nextFires };
    if (!before && after && p.authorId && p.authorId !== after.uid) {
      const notified = Array.isArray(p.reactionMilestonesNotified) ? p.reactionMilestonesNotified : [];
      const reached = REACTION_MILESTONES.filter((m) => total >= m && !notified.includes(m));
      if (reached.length) {
        const milestone = reached[reached.length - 1];
        updates.reactionMilestonesNotified = admin.firestore.FieldValue.arrayUnion(milestone);
        notifyMilestone = milestone;
        postAuthor = p.authorId;
      }
    }
    tx.update(postRef, updates);
  });

  if (notifyMilestone && postAuthor) {
    const actor = await getUserDoc(after.uid);
    const actorName = actor?.displayName || "Someone";
    const body =
      notifyMilestone === 1
        ? `${actorName} reacted to your post.`
        : `Your post reached ${notifyMilestone} reactions!`;
    await notifyUser(postAuthor, {
      type: "like",
      title: notifyMilestone === 1 ? "New reaction on your post" : "Post milestone",
      body,
      url: `feed.html?post=${encodeURIComponent(postId)}`,
      targetId: postId
    });
  }
});

exports.onCommentCreated = onDocumentCreated("posts/{postId}/comments/{commentId}", async (event) => {
  const c = event.data?.data();
  if (!c) return;
  const postId = event.params.postId;
  const postRef = db.collection("posts").doc(postId);
  await postRef.update({ comments: admin.firestore.FieldValue.increment(1) }).catch(() => {});

  const postSnap = await postRef.get();
  if (!postSnap.exists) return;
  const post = postSnap.data() || {};
  const commenterUid = c.authorId || c.authorUid;
  const commenterName = c.authorName || "Someone";
  const snippet = String(c.text || "").slice(0, 120);

  if (post.authorId && post.authorId !== commenterUid) {
    await notifyUser(post.authorId, {
      type: "comment",
      title: `${commenterName} commented on your post`,
      body: snippet,
      url: `feed.html?post=${encodeURIComponent(postId)}`,
      targetId: postId
    });
  }
  if (c.parentId) {
    const parentSnap = await postRef.collection("comments").doc(c.parentId).get();
    const parentAuthor = parentSnap.exists ? parentSnap.data()?.authorId || parentSnap.data()?.authorUid : "";
    if (parentAuthor && parentAuthor !== commenterUid && parentAuthor !== post.authorId) {
      await notifyUser(parentAuthor, {
        type: "reply",
        title: `${commenterName} replied to your comment`,
        body: snippet,
        url: `feed.html?post=${encodeURIComponent(postId)}`,
        targetId: postId
      });
    }
  }
});

exports.onCommentDeleted = onDocumentDeleted("posts/{postId}/comments/{commentId}", async (event) => {
  const postRef = db.collection("posts").doc(event.params.postId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(postRef);
    if (!snap.exists) return;
    tx.update(postRef, { comments: Math.max(0, Number(snap.data()?.comments || 0) - 1) });
  }).catch(() => {});
});

exports.onPostSavedCreated = onDocumentCreated("savedPosts/{uid}/items/{postId}", async (event) => {
  await db.collection("posts").doc(event.params.postId).update({ saves: admin.firestore.FieldValue.increment(1) }).catch(() => {});
});

exports.onPostSavedDeleted = onDocumentDeleted("savedPosts/{uid}/items/{postId}", async (event) => {
  const postRef = db.collection("posts").doc(event.params.postId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(postRef);
    if (!snap.exists) return;
    tx.update(postRef, { saves: Math.max(0, Number(snap.data()?.saves || 0) - 1) });
  }).catch(() => {});
});

exports.onRepostCreated = onDocumentCreated("reposts/{repostId}", async (event) => {
  const data = event.data?.data();
  if (!data?.postId) return;
  const postRef = db.collection("posts").doc(data.postId);
  let notifyAuthor = null;
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(postRef);
    if (!snap.exists) return;
    const p = snap.data() || {};
    const updates = { reposts: Number(p.reposts || 0) + 1 };
    const seen = Array.isArray(p.repostNotifiedUids) ? p.repostNotifiedUids : [];
    if (p.authorId && p.authorId !== data.uid && !seen.includes(data.uid)) {
      updates.repostNotifiedUids = admin.firestore.FieldValue.arrayUnion(data.uid);
      notifyAuthor = p.authorId;
    }
    tx.update(postRef, updates);
  });
  if (notifyAuthor) {
    await notifyUser(notifyAuthor, {
      type: "repost",
      title: `${data.authorName || "Someone"} reposted your post`,
      body: "Your post was shared with more students on campus.",
      url: `feed.html?post=${encodeURIComponent(data.postId)}`,
      targetId: data.postId
    });
  }
});

exports.onRepostDeleted = onDocumentDeleted("reposts/{repostId}", async (event) => {
  const data = event.data?.data();
  if (!data?.postId) return;
  const postRef = db.collection("posts").doc(data.postId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(postRef);
    if (!snap.exists) return;
    tx.update(postRef, { reposts: Math.max(0, Number(snap.data()?.reposts || 0) - 1) });
  }).catch(() => {});
});

exports.onIssueVoteCreated = onDocumentCreated("issueVotes/{voteId}", async (event) => {
  const data = event.data?.data();
  if (!data?.issueId) return;
  await db.collection("issues").doc(data.issueId).update({ supportCount: admin.firestore.FieldValue.increment(1) }).catch(() => {});
});

exports.onIssueVoteDeleted = onDocumentDeleted("issueVotes/{voteId}", async (event) => {
  const data = event.data?.data();
  if (!data?.issueId) return;
  const ref = db.collection("issues").doc(data.issueId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    tx.update(ref, { supportCount: Math.max(0, Number(snap.data()?.supportCount || 0) - 1) });
  }).catch(() => {});
});

exports.onGroupMemberWritten = onDocumentWritten("groupMembers/{memberId}", async (event) => {
  const after = event.data?.after?.exists ? event.data.after.data() : null;
  const before = event.data?.before?.exists ? event.data.before.data() : null;
  const groupId = after?.groupId || before?.groupId;
  if (!groupId) return;
  if (Boolean(after) === Boolean(before)) return; // role-only update doesn't change count
  try {
    const countSnap = await db.collection("groupMembers").where("groupId", "==", groupId).count().get();
    await db.collection("groups").doc(groupId).update({ memberCount: Number(countSnap.data().count || 0) });
  } catch {}
});

// Public OpenGraph mirror for feed crawlers (Prompt G #11)
exports.onPostWritten = onDocumentWritten("posts/{postId}", async (event) => {
  const postId = event.params.postId;
  const after = event.data?.after?.exists ? event.data.after.data() : null;
  const previewRef = db.collection("postPreviews").doc(postId);
  if (!after || after.groupId || after.visibility === "group") {
    await previewRef.delete().catch(() => {});
    return;
  }
  await previewRef.set({
    text: String(after.text || "").slice(0, 200),
    authorName: String(after.authorName || "A student"),
    imageURL: String(after.imageURL || ""),
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  });
});

exports.onGroupCreated = onDocumentCreated("groups/{groupId}", async (event) => {
  const data = event.data?.data();
  const groupId = event.params.groupId;
  if (!data || !data.createdBy) return;

  const creator = await getUserDoc(data.createdBy);
  const displayName = creator?.displayName || data.leaderName || "Group Leader";

  await db.collection("groupMembers").doc(`${groupId}_${data.createdBy}`).set({
    groupId,
    uid: data.createdBy,
    displayName,
    photoURL: creator?.photoURL || "",
    branch: creator?.branch || "",
    year: creator?.year || "",
    role: "admin",
    joinedAt: admin.firestore.FieldValue.serverTimestamp()
  }, { merge: true });

  await db.collection("groups").doc(groupId).set({
    leaderName: displayName,
    memberCount: Number(data.memberCount || 1)
  }, { merge: true }).catch(() => {});

  if (data.status === "pending") {
    const staffSnap = await db.collection("users").where("role", "in", ["moderator", "platformAdmin"]).get();
    if (!staffSnap.empty) {
      await batchWriteNotifications(
        staffSnap.docs.map((d) => d.id),
        {
          type: "group",
          title: "New community proposal",
          body: `${displayName} submitted "${data.name || "Community"}" for approval.`,
          url: "admin.html#groups",
          targetId: groupId
        }
      );
    }
  }
});

exports.onGroupUpdated = onDocumentUpdated("groups/{groupId}", async (event) => {
  const before = event.data?.before?.data() || {};
  const after = event.data?.after?.data() || {};
  if (before.status === after.status || !after.createdBy) return;
  if (after.status === "approved") {
    await notifyUser(after.createdBy, {
      type: "group_approved",
      title: `Community approved: ${after.name || "Your group"}`,
      body: "Your community is now live and open to students.",
      url: `group.html?id=${encodeURIComponent(event.params.groupId)}`,
      targetId: event.params.groupId
    });
  } else if (after.status === "rejected") {
    await notifyUser(after.createdBy, {
      type: "group_rejected",
      title: `Community update: ${after.name || "Your group"}`,
      body: after.rejectionReason ? `Not approved: ${after.rejectionReason}` : "Your community proposal was not approved.",
      url: "grouplist.html",
      targetId: event.params.groupId
    });
  }
});

exports.onEventCreated = onDocumentCreated("events/{eventId}", async (event) => {
  const data = event.data?.data();
  if (!data || data.status !== "pending") return;
  const staffSnap = await db.collection("users").where("role", "in", ["moderator", "platformAdmin"]).get();
  if (staffSnap.empty) return;
  await batchWriteNotifications(
    staffSnap.docs.map((d) => d.id),
    {
      type: "event",
      title: "New event proposal",
      body: `${data.title || "An event"} is awaiting approval.`,
      url: "admin.html#events",
      targetId: event.params.eventId
    }
  );
});

exports.onEventInterestCreated = onDocumentCreated({ document: "eventInterest/{interestId}", secrets: [SMTP_PASS] }, async (event) => {
  const data = event.data && event.data.data();
  if (!data || !data.eventId) return;

  await db.collection("events").doc(data.eventId).update({
    interestedCount: admin.firestore.FieldValue.increment(1)
  }).catch(() => {});

  // Prompt E: only send registration email when user explicitly opted in, deduped by ${eventId}_${uid}
  if (data.emailOptIn !== true || !data.uid) return;
  const dedupeRef = db.collection("eventInterestEmails").doc(`${data.eventId}_${data.uid}`);
  const dedupeSnap = await dedupeRef.get();
  if (dedupeSnap.exists) return;

  try {
    await dedupeRef.set({ eventId: data.eventId, uid: data.uid, sentAt: admin.firestore.FieldValue.serverTimestamp() });
    await emailTriggers.processAutomatedEmail({
      db,
      send,
      payload: { collection: "eventInterest", action: "create", id: event.params.interestId, ...data },
      sendNow: true,
      source: "trigger:eventInterest"
    });
  } catch (e) {
    console.error("onEventInterestCreated email failed:", e);
  }
});

exports.onEventInterestDeleted = onDocumentDeleted("eventInterest/{interestId}", async (event) => {
  const data = event.data?.data();
  if (!data?.eventId) return;
  const ref = db.collection("events").doc(data.eventId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    tx.update(ref, { interestedCount: Math.max(0, Number(snap.data()?.interestedCount || 0) - 1) });
  }).catch(() => {});
});

exports.onEventApproved = onDocumentUpdated({ document: "events/{eventId}", secrets: [SMTP_PASS] }, async (event) => {
  const before = event.data?.before?.data() || {};
  const after = event.data?.after?.data() || {};
  if (before.status === after.status) return;

  if (after.status === "approved") {
    if (after.createdBy) {
      await notifyUser(after.createdBy, {
        type: "event",
        title: `Event approved: ${after.title || "Your event"}`,
        body: "Your event is now published on the Campus Events calendar.",
        url: `events.html?event=${encodeURIComponent(event.params.eventId)}`,
        targetId: event.params.eventId
      });
    }
    try {
      await emailTriggers.processAutomatedEmail({
        db,
        send,
        payload: { collection: "events", action: "update", eventId: event.params.eventId, before, after, ...after },
        sendNow: true,
        source: "trigger:eventsApproved"
      });
    } catch (e) {
      console.error("onEventApproved email failed:", e);
    }
  } else if (after.status === "rejected" && after.createdBy) {
    await notifyUser(after.createdBy, {
      type: "event",
      title: `Event proposal update: ${after.title || "Your event"}`,
      body: after.rejectionReason ? `Not approved: ${after.rejectionReason}` : "Your event proposal was not approved.",
      url: "events.html",
      targetId: event.params.eventId
    });
  }
});

exports.onIssueUpdated = onDocumentUpdated({ document: "issues/{issueId}", secrets: [SMTP_PASS] }, async (event) => {
  const before = event.data?.before?.data() || {};
  const after = event.data?.after?.data() || {};
  const statusChanged = before.status !== after.status;
  const responseChanged = (before.adminResponse || "") !== (after.adminResponse || "");
  if (!statusChanged && !responseChanged) return;

  try {
    const privSnap = await db.collection("issuePrivate").doc(event.params.issueId).get();
    const reporterUid = privSnap.exists ? privSnap.data()?.authorUid : "";
    if (reporterUid && reporterUid !== "anon") {
      await notifyUser(reporterUid, {
        type: "issue",
        title: `Issue update: ${after.status || "Updated"}`,
        body: after.adminResponse
          ? `${after.title || "Your issue"}: ${String(after.adminResponse).slice(0, 140)}`
          : `Your campus issue "${after.title || ""}" moved to ${after.status}.`,
        url: "issues.html",
        targetId: event.params.issueId
      });
    }
  } catch (e) {
    console.warn("onIssueUpdated in-app notify skipped:", e?.message || e);
  }

  try {
    await emailTriggers.processAutomatedEmail({
      db,
      send,
      payload: {
        collection: "issues",
        action: "update",
        issueId: event.params.issueId,
        previousStatus: before.status || "Open",
        before,
        after,
        ...after
      },
      sendNow: true,
      source: "trigger:issuesUpdated"
    });
  } catch (e) {
    console.error("onIssueUpdated email failed:", e);
  }
});

exports.onReportCreated = onDocumentCreated("reports/{reportId}", async (event) => {
  const data = event.data?.data();
  if (!data) return;
  if (data.type === "post" && data.targetId) {
    await db.collection("posts").doc(data.targetId).update({
      reportCount: admin.firestore.FieldValue.increment(1)
    }).catch(() => {});
  } else if (data.type === "group" && data.targetId) {
    await db.collection("groups").doc(data.targetId).update({
      reportCount: admin.firestore.FieldValue.increment(1)
    }).catch(() => {});
  }
  const admins = await db.collection("users").where("role", "in", ["moderator", "platformAdmin"]).get();
  if (admins.empty) return;
  const body = [data.type ? `[${data.type}]` : "", data.reason || "A new report needs review"].filter(Boolean).join(" ");
  await batchWriteNotifications(
    admins.docs.map((u) => u.id),
    {
      type: "report",
      title: "New moderation report",
      body,
      url: "admin.html#reports",
      targetId: event.params.reportId
    }
  );
});

exports.onReportUpdated = onDocumentUpdated("reports/{reportId}", async (event) => {
  const before = event.data?.before?.data() || {};
  const after = event.data?.after?.data() || {};
  if (before.status === after.status) return;
  if (!["reviewed", "resolved", "dismissed"].includes(after.status)) return;
  if (after.reporterId) {
    await notifyUser(after.reporterId, {
      type: "report",
      title: "Report reviewed",
      body: `Thank you for helping keep Campus Connect One safe. Your report was marked ${after.status}.`,
      url: "notifications.html",
      targetId: event.params.reportId
    });
  }
});

/* =====================================================================
   PROMPT E: MAIL STUDIO, NEWSLETTER & CONTACT FORM
   ===================================================================== */
exports.previewOrSendAutoEmail = onCall({ cors: true, invoker: "public", secrets: [SMTP_PASS] }, safe(async (request) => {
  const { uid: actor } = await requireStaff(request);
  const d = request.data || {};
  let payload = d.payload && typeof d.payload === "object" ? d.payload : {};
  if (typeof d.rawJson === "string" && d.rawJson.trim()) {
    try { payload = JSON.parse(d.rawJson); }
    catch { throw new HttpsError("invalid-argument", "Provided JSON payload is invalid."); }
  }
  return await emailTriggers.processAutomatedEmail({
    db,
    send,
    payload,
    context: d.context || {},
    overrides: d.overrides || {},
    placeholders: d.placeholders || {},
    keepPlaceholders: Boolean(d.keepPlaceholders),
    sendNow: Boolean(d.sendNow),
    actorUid: actor,
    source: String(d.source || "admin_studio")
  });
}));

async function resolveSegmentRecipients({ recipientMode, recipients = [], segment = "", segmentValue = "" }) {
  const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const dedup = new Map(); // emailLower -> { email, name, college }

  const add = (email, name = "Student", college = "") => {
    const clean = String(email || "").trim().toLowerCase();
    if (!emailRe.test(clean)) return;
    if (!dedup.has(clean)) dedup.set(clean, { email: clean, name: String(name || "Student"), college: String(college || "") });
  };

  if (recipientMode === "single" || recipientMode === "list") {
    for (const r of (Array.isArray(recipients) ? recipients : [])) {
      if (typeof r === "string") add(r, "Student");
      else if (r && r.email) add(r.email, r.name || "Student", r.college || "");
    }
    return Array.from(dedup.values());
  }

  if (segment === "newsletter_active") {
    const snap = await db.collection("newsletterSubscribers").where("active", "==", true).get();
    snap.forEach((docSnap) => {
      const s = docSnap.data() || {};
      add(s.email, s.name || "Subscriber");
    });
  } else if (segment === "staff") {
    const snap = await db.collection("users").where("role", "in", ["moderator", "platformAdmin"]).get();
    snap.forEach((u) => {
      const d = u.data() || {};
      if (!d.suspended) add(d.email, d.displayName || "Team Member", d.college || "");
    });
  } else if (segment === "group") {
    if (!segmentValue) throw new HttpsError("invalid-argument", "Select a community for group recipients.");
    const mSnap = await db.collection("groupMembers").where("groupId", "==", segmentValue).get();
    const users = await Promise.all(mSnap.docs.map((m) => getUserDoc(m.data()?.uid)));
    users.forEach((u) => {
      if (u && !u.suspended) add(u.email, u.displayName || "Member", u.college || "");
    });
  } else if (segment === "college") {
    if (!segmentValue) throw new HttpsError("invalid-argument", "Enter a college name.");
    const key = segmentValue.trim().toLowerCase();
    let snap = await db.collection("users").where("collegeKey", "==", key).get();
    if (snap.empty) snap = await db.collection("users").where("college", "==", segmentValue.trim()).get();
    snap.forEach((u) => {
      const d = u.data() || {};
      if (!d.suspended) add(d.email, d.displayName || "Student", d.college || "");
    });
  } else if (segment === "all") {
    const snap = await db.collection("users").get();
    snap.forEach((u) => {
      const d = u.data() || {};
      if (!d.suspended) add(d.email, d.displayName || "Student", d.college || "");
    });
  }
  return Array.from(dedup.values());
}

exports.sendAdminMail = onCall({ cors: true, invoker: "public", secrets: [SMTP_PASS], timeoutSeconds: 300 }, safe(async (request) => {
  const { uid: actor, role, user } = await requireStaff(request);
  const d = request.data || {};
  const eventType = String(d.eventType || "plain_message");
  const subject = String(d.subject || "").trim().slice(0, 200);
  const preheader = String(d.preheader || "").trim().slice(0, 200);
  const blocks = Array.isArray(d.blocks) ? d.blocks : [];
  const baseVars = d.placeholders && typeof d.placeholders === "object" ? d.placeholders : {};
  const testToMe = Boolean(d.testToMe);
  const retryLogId = String(d.retryLogId || "").trim();

  if (!subject) throw new HttpsError("invalid-argument", "Email subject is required.");

  let targetList = [];
  if (testToMe) {
    if (!user?.email) throw new HttpsError("failed-precondition", "Your admin account has no email address.");
    targetList = [{ email: user.email, name: user.displayName || "Admin", college: user.college || "" }];
  } else if (retryLogId) {
    const failedSnap = await db.collection("emailNotificationLogs").doc(retryLogId).collection("recipients").where("status", "==", "failed").get();
    failedSnap.forEach((docSnap) => {
      const rec = docSnap.data() || {};
      if (rec.email) targetList.push({ email: rec.email, name: rec.name || "Student", college: rec.college || "" });
    });
  } else {
    targetList = await resolveSegmentRecipients({
      recipientMode: String(d.recipientMode || "single"),
      recipients: d.recipients,
      segment: String(d.segment || ""),
      segmentValue: String(d.segmentValue || "")
    });
  }

  if (!targetList.length) throw new HttpsError("invalid-argument", "No valid email recipients found.");

  // Preview mode: return count + sample before sending
  if (d.dryRun) {
    return {
      ok: true,
      dryRun: true,
      recipientCount: targetList.length,
      sample: targetList.slice(0, 5).map((r) => ({ email: r.email, name: r.name }))
    };
  }

  if (!testToMe && (targetList.length > 50 || d.segment === "all") && role !== "platformAdmin") {
    throw new HttpsError("permission-denied", "Platform admin access is required to send to more than 50 recipients.");
  }

  // Enforce per-day email cap (1000/day)
  const dayKey = new Date().toISOString().slice(0, 10);
  const dailyRef = db.collection("mailDailyStats").doc(dayKey);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(dailyRef);
    const used = Number(snap.data()?.count || 0);
    if (used + targetList.length > 1000) {
      throw new HttpsError("resource-exhausted", `Daily email limit reached (${used}/1000 used today).`);
    }
    tx.set(dailyRef, { count: used + targetList.length, updatedAtMs: Date.now() }, { merge: true });
  });

  const supportsUnsubscribe = ["newsletter", "announcement"].includes(eventType) || d.segment === "newsletter_active";
  const runRef = db.collection("emailNotificationLogs").doc();
  const audienceLabel = testToMe
    ? "Test to self"
    : retryLogId
      ? `Retry (${retryLogId})`
      : d.recipientMode === "segment"
        ? `${d.segment}${d.segmentValue ? `: ${d.segmentValue}` : ""}`
        : `${targetList.length} custom recipient(s)`;

  await runRef.set({
    eventType,
    templateName: String(d.templateName || EVENT_TYPES[eventType]?.label || "Custom Mail"),
    subject,
    audience: audienceLabel,
    recipientEmail: targetList.length === 1 ? targetList[0].email : audienceLabel,
    totalCount: targetList.length,
    sentCount: 0,
    failedCount: 0,
    status: "sending",
    source: "mail_studio",
    actorUid: actor,
    senderName: user?.displayName || "Admin",
    blocks,
    placeholders: baseVars,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    createdAtMs: Date.now()
  });

  let sentCount = 0;
  let failedCount = 0;
  const failures = [];
  const CHUNK_SIZE = 20;

  for (let i = 0; i < targetList.length; i += CHUNK_SIZE) {
    const chunk = targetList.slice(i, i + CHUNK_SIZE);
    const results = await Promise.all(
      chunk.map(async (rec, idxOffset) => {
        const idx = i + idxOffset;
        const perVars = {
          ...baseVars,
          recipientName: rec.name || baseVars.recipientName || "Student",
          recipientEmail: rec.email,
          collegeName: rec.college || baseVars.collegeName || "Your Campus",
          unsubscribeUrl: supportsUnsubscribe ? buildUnsubscribeUrl(rec.email) : ""
        };
        const rendered = blocks.length
          ? renderMailBlocksEmail({ subject, preheader, blocks, vars: perVars, supportsUnsubscribe })
          : generateNotificationEmail({ ...perVars, eventType }, { eventType, placeholders: perVars, overrides: { subject } });

        try {
          await send({
            to: rec.email,
            subject: rendered.subject,
            html: rendered.html,
            text: rendered.text
          });
          sentCount += 1;
          return { idx, email: rec.email, name: rec.name, status: "sent", error: "" };
        } catch (err) {
          failedCount += 1;
          const errMsg = String(err?.message || err || "SMTP send error").slice(0, 250);
          failures.push({ email: rec.email, error: errMsg });
          return { idx, email: rec.email, name: rec.name, status: "failed", error: errMsg };
        }
      })
    );

    const batch = db.batch();
    results.forEach((r) => {
      const recRef = runRef.collection("recipients").doc(String(r.idx));
      batch.set(recRef, { ...r, updatedAtMs: Date.now() });
    });
    await batch.commit();

    if (i + CHUNK_SIZE < targetList.length) {
      await new Promise((res) => setTimeout(res, 1000));
    }
  }

  const finalStatus = failedCount === 0 ? "sent" : sentCount === 0 ? "failed" : "partial";
  await runRef.set({ sentCount, failedCount, status: finalStatus, completedAtMs: Date.now() }, { merge: true });

  await writeAuditLog({
    action: "send_admin_mail",
    actorUid: actor,
    targetId: runRef.id,
    targetType: "emailNotificationLog",
    summary: `Sent "${subject}" (${sentCount} sent, ${failedCount} failed) to ${audienceLabel}`
  });

  return {
    ok: sentCount > 0,
    runId: runRef.id,
    sentCount,
    failedCount,
    totalCount: targetList.length,
    status: finalStatus,
    failures: failures.slice(0, 20)
  };
}));

exports.subscribeNewsletter = onCall({ cors: true, invoker: "public", secrets: [SMTP_PASS] }, safe(async (request) => {
  const data = request.data || {};
  const email = String(data.email || "").trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpsError("invalid-argument", "A valid email address is required.");
  }

  const ip = getClientIp(request);
  await enforceRateLimit(`news:${request.auth?.uid || ip}`, 6, 60 * 60 * 1000);

  const subId = email.replace(/[^a-z0-9]/gi, "_");
  const now = admin.firestore.FieldValue.serverTimestamp();
  await db.collection("newsletterSubscribers").doc(subId).set(
    {
      email,
      active: true,
      confirmed: false,
      source: String(data.source || "web_footer").slice(0, 40),
      createdAt: now,
      updatedAt: now
    },
    { merge: true }
  );

  // Send double opt-in confirmation email
  const confirmUrl = `${CF_BASE_URL}/confirmNewsletter?email=${encodeURIComponent(email)}&sig=${encodeURIComponent(signEmailToken(email, "confirm"))}`;
  const unsubUrl = buildUnsubscribeUrl(email);
  try {
    const rendered = renderMailBlocksEmail({
      subject: "Confirm your Campus Connect One newsletter subscription",
      preheader: "Click to confirm your campus digest email.",
      supportsUnsubscribe: true,
      vars: { recipientName: "Student", recipientEmail: email, unsubscribeUrl: unsubUrl, actionUrl: confirmUrl },
      blocks: [
        { type: "header", category: "Newsletter", badge: "CONFIRM", headline: "Confirm your subscription", accent: "#5b5cf0" },
        { type: "paragraph", text: "Thanks for subscribing to Campus Connect One digests. Click the button below to confirm your email address." },
        { type: "button", label: "Confirm Subscription", url: confirmUrl, accent: "#5b5cf0" },
        { type: "paragraph", text: "If you did not request this, you can safely ignore this email or unsubscribe below." }
      ]
    });
    await send({ to: email, subject: rendered.subject, html: rendered.html, text: rendered.text });
  } catch (mailErr) {
    console.warn("Newsletter opt-in email skipped:", mailErr?.message || mailErr);
  }

  return { ok: true, id: subId, email, status: "subscribed" };
}));

exports.confirmNewsletter = onRequest({ cors: true, secrets: [SMTP_PASS] }, async (req, res) => {
  const email = String(req.query.email || "").trim().toLowerCase();
  const sig = String(req.query.sig || "").trim();
  if (!email || !verifyEmailToken(email, sig, "confirm")) {
    return res.status(400).send("<html><body style='font-family:sans-serif;padding:40px;text-align:center'><h2>Invalid or expired confirmation link</h2></body></html>");
  }
  const subId = email.replace(/[^a-z0-9]/gi, "_");
  await db.collection("newsletterSubscribers").doc(subId).set(
    { email, active: true, confirmed: true, confirmedAt: admin.firestore.FieldValue.serverTimestamp(), updatedAt: admin.firestore.FieldValue.serverTimestamp() },
    { merge: true }
  );
  return res.status(200).send(`<html><body style='font-family:Inter,sans-serif;padding:48px;text-align:center;background:#f8fafc;color:#0f172a'><div style='max-width:460px;margin:auto;background:#fff;padding:32px;border-radius:14px;border:1px solid #e2e8f0'><h2>Subscription confirmed</h2><p style='color:#64748b'>${esc(email)} is confirmed for Campus Connect One updates.</p><a href='${BASE_URL}' style='display:inline-block;margin-top:12px;padding:10px 18px;background:#5b5cf0;color:#fff;text-decoration:none;border-radius:8px'>Open Campus Connect One</a></div></body></html>`);
});

exports.unsubscribeNewsletter = onRequest({ cors: true, secrets: [SMTP_PASS] }, async (req, res) => {
  const email = String(req.query.email || "").trim().toLowerCase();
  const sig = String(req.query.sig || "").trim();
  if (!email || !verifyEmailToken(email, sig, "unsub")) {
    return res.status(400).send("<html><body style='font-family:sans-serif;padding:40px;text-align:center'><h2>Invalid unsubscribe link</h2></body></html>");
  }
  const subId = email.replace(/[^a-z0-9]/gi, "_");
  await db.collection("newsletterSubscribers").doc(subId).set(
    { email, active: false, unsubscribedAt: admin.firestore.FieldValue.serverTimestamp(), updatedAt: admin.firestore.FieldValue.serverTimestamp() },
    { merge: true }
  );
  return res.status(200).send(`<html><body style='font-family:Inter,sans-serif;padding:48px;text-align:center;background:#f8fafc;color:#0f172a'><div style='max-width:460px;margin:auto;background:#fff;padding:32px;border-radius:14px;border:1px solid #e2e8f0'><h2>Unsubscribed</h2><p style='color:#64748b'>${esc(email)} will no longer receive newsletter or announcement emails.</p><a href='${BASE_URL}' style='display:inline-block;margin-top:12px;padding:10px 18px;background:#5b5cf0;color:#fff;text-decoration:none;border-radius:8px'>Return to Campus Connect One</a></div></body></html>`);
});

exports.submitContactForm = onCall({ cors: true, invoker: "public", secrets: [SMTP_PASS] }, safe(async (request) => {
  const data = request.data || {};
  const name = String(data.name || "").trim().slice(0, 100);
  const email = String(data.email || "").trim().toLowerCase().slice(0, 160);
  const category = String(data.category || "General Inquiry").trim().slice(0, 60);
  const message = String(data.message || "").trim();

  if (name.length < 2) throw new HttpsError("invalid-argument", "Please enter your name.");
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpsError("invalid-argument", "A valid email address is required.");
  }
  if (message.length < 10 || message.length > 2000) {
    throw new HttpsError("invalid-argument", "Message must be between 10 and 2000 characters.");
  }

  const ip = getClientIp(request);
  await enforceRateLimit(`contact:${request.auth?.uid || ip}`, 5, 60 * 60 * 1000);

  const ticketRef = await db.collection("supportMessages").add({
    name,
    email,
    category,
    message,
    uid: request.auth?.uid || null,
    status: "open",
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });

  try {
    await send({
      to: "support@campusconnectone.online",
      replyTo: email,
      subject: `[Contact · ${category}] ${name}`,
      text: `Ticket ID: ${ticketRef.id}\nName: ${name}\nEmail: ${email}\nCategory: ${category}\n\nMessage:\n${message}`,
      html: `<div style="font-family:sans-serif;max-width:600px"><h3>New Contact Request</h3><p><strong>Ticket:</strong> ${esc(ticketRef.id)}<br><strong>Name:</strong> ${esc(name)}<br><strong>Email:</strong> ${esc(email)}<br><strong>Category:</strong> ${esc(category)}</p><div style="padding:14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;white-space:pre-wrap">${esc(message)}</div></div>`
    });
  } catch (mailErr) {
    console.warn("[submitContactForm] Email notification skipped:", mailErr?.message || mailErr);
  }

  return { ok: true, id: ticketRef.id };
}));

/* =====================================================================
   DAILY STATS & NIGHTLY COUNTER RECONCILIATION
   ===================================================================== */
function utcDateKey(dateObj = new Date()) {
  return dateObj.toISOString().slice(0, 10);
}

async function safeCount(queryRef, label) {
  try {
    const snap = await queryRef.count().get();
    return Number(snap.data().count || 0);
  } catch (err) {
    console.warn(`[dailyStats] count skipped (${label}):`, err?.message || err);
    return 0;
  }
}

async function computeDailyStatsForDate(dateKey) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    throw new Error(`Invalid dateKey: ${dateKey}`);
  }
  const start = new Date(`${dateKey}T00:00:00.000Z`);
  const end = new Date(start.getTime() + 86400000);
  const startTs = admin.firestore.Timestamp.fromDate(start);
  const endTs = admin.firestore.Timestamp.fromDate(end);

  const [posts, issues, comments, newUsers] = await Promise.all([
    safeCount(db.collection("posts").where("createdAt", ">=", startTs).where("createdAt", "<", endTs), `posts:${dateKey}`),
    safeCount(db.collection("issues").where("createdAt", ">=", startTs).where("createdAt", "<", endTs), `issues:${dateKey}`),
    safeCount(db.collectionGroup("comments").where("createdAt", ">=", startTs).where("createdAt", "<", endTs), `comments:${dateKey}`),
    safeCount(db.collection("users").where("createdAt", ">=", startTs).where("createdAt", "<", endTs), `users:${dateKey}`)
  ]);

  const docData = {
    date: dateKey,
    posts,
    issues,
    comments,
    newUsers,
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  };

  await db.collection("publicStats").doc("daily").collection("days").doc(dateKey).set(docData, { merge: true });
  return { date: dateKey, posts, issues, comments, newUsers };
}

exports.scheduledDailyPublicStats = onSchedule({ schedule: "55 23 * * *", timeZone: "UTC" }, async () => {
  return computeDailyStatsForDate(utcDateKey(new Date()));
});

exports.refreshDailyPublicStats = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  await requireStaff(request);
  const d = request.data || {};
  if (typeof d.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.date.trim())) {
    const entry = await computeDailyStatsForDate(d.date.trim());
    return { ok: true, days: [entry] };
  }
  const numDays = Math.min(14, Math.max(1, Number(d.days) || 7));
  const now = new Date();
  const keys = [];
  for (let i = numDays - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    keys.push(utcDateKey(dt));
  }
  const results = await Promise.all(keys.map((k) => computeDailyStatsForDate(k)));
  return { ok: true, days: results };
}));

async function runCounterReconciliation() {
  const [groupsSnap, eventsSnap, issuesSnap, postsSnap] = await Promise.all([
    db.collection("groups").limit(200).get(),
    db.collection("events").limit(200).get(),
    db.collection("issues").limit(200).get(),
    db.collection("posts").orderBy("createdAt", "desc").limit(150).get()
  ]);

  for (const g of groupsSnap.docs) {
    const c = await safeCount(db.collection("groupMembers").where("groupId", "==", g.id), `groupMembers:${g.id}`);
    if (Number(g.data()?.memberCount || 0) !== c) await g.ref.update({ memberCount: c }).catch(() => {});
  }
  for (const ev of eventsSnap.docs) {
    const c = await safeCount(db.collection("eventInterest").where("eventId", "==", ev.id), `eventInterest:${ev.id}`);
    if (Number(ev.data()?.interestedCount || 0) !== c) await ev.ref.update({ interestedCount: c }).catch(() => {});
  }
  for (const iss of issuesSnap.docs) {
    const c = await safeCount(db.collection("issueVotes").where("issueId", "==", iss.id), `issueVotes:${iss.id}`);
    if (Number(iss.data()?.supportCount || 0) !== c) await iss.ref.update({ supportCount: c }).catch(() => {});
  }
  for (const p of postsSnap.docs) {
    const [likes, hearts, fires, comments, reposts, reports] = await Promise.all([
      safeCount(db.collection("postReactions").where("postId", "==", p.id).where("type", "==", "like"), `likes:${p.id}`),
      safeCount(db.collection("postReactions").where("postId", "==", p.id).where("type", "==", "heart"), `hearts:${p.id}`),
      safeCount(db.collection("postReactions").where("postId", "==", p.id).where("type", "==", "fire"), `fires:${p.id}`),
      safeCount(p.ref.collection("comments"), `comments:${p.id}`),
      safeCount(db.collection("reposts").where("postId", "==", p.id), `reposts:${p.id}`),
      safeCount(db.collection("reports").where("type", "==", "post").where("targetId", "==", p.id), `reports:${p.id}`)
    ]);
    await p.ref.update({ likes, hearts, fires, comments, reposts, reportCount: reports }).catch(() => {});
  }
}

exports.scheduledReconcileCounters = onSchedule({ schedule: "15 2 * * *", timeZone: "UTC" }, async () => {
  await runCounterReconciliation();
  return { ok: true };
});

exports.getPublicProfile = onCall({ cors: true, invoker: "public" }, safe(async (request) => {
  await requireActiveAuth(request);
  const targetUid = String(request.data?.uid || "").trim();
  if (!targetUid) throw new HttpsError("invalid-argument", "uid is required.");
  const snap = await db.collection("users").doc(targetUid).get();
  if (!snap.exists) throw new HttpsError("not-found", "Student profile not found.");
  const u = snap.data() || {};
  if (u.suspended) throw new HttpsError("not-found", "Profile is unavailable.");
  const privacy = u.privacy || {};
  const showProfile = privacy.showProfile !== false;
  return {
    uid: targetUid,
    displayName: u.displayName || u.name || "Student",
    photoURL: u.photoURL || "",
    bio: showProfile ? (u.bio || "") : "",
    college: u.college || "",
    collegeKey: u.collegeKey || "",
    course: showProfile ? (u.course || "") : "",
    branch: showProfile ? (u.branch || "") : "",
    year: showProfile ? (u.year || "") : "",
    section: showProfile ? (u.section || "") : "",
    githubURL: privacy.showLinks !== false ? (u.githubURL || "") : "",
    linkedinURL: privacy.showLinks !== false ? (u.linkedinURL || "") : "",
    websiteURL: privacy.showLinks !== false ? (u.websiteURL || "") : "",
    showProfile
  };
}));

/* =====================================================================
   HACKATHONS MODULE (DO NOT ALTER BUSINESS LOGIC)
   ===================================================================== */
exports.hkNotifyTeam = onCall({ cors: true, invoker: "public", secrets: [SMTP_PASS] }, wrap((r) => hk.notifyTeamCore({ db, send, auth: r.auth, data: r.data })));
exports.hkStartTest = onCall({ cors: true, invoker: "public" }, wrap((r) => hk.startTestCore({ db, auth: r.auth, data: r.data })));
exports.hkSubmitTest = onCall({ cors: true, invoker: "public" }, wrap((r) => hk.submitTestCore({ db, auth: r.auth, data: r.data })));
exports.hkPublicStats = onCall({ cors: true, invoker: "public" }, wrap(() => hk.publicStatsCore({ db })));

exports.hkOnRegistrationCreated = onDocumentCreated({ document: "hkRegistrations/{id}", secrets: [SMTP_PASS] }, async (event) => {
  try {
    await hk.onRegistrationCreatedCore({ db, send, id: event.params.id, reg: event.data && event.data.data() });
  } catch (e) {
    console.error("registration email failed:", e);
  }
});
exports.hkOnRegistrationUpdated = onDocumentUpdated({ document: "hkRegistrations/{id}", secrets: [SMTP_PASS] }, async (event) => {
  try {
    await hk.onRegistrationUpdatedCore({ db, send, id: event.params.id, before: event.data.before.data(), after: event.data.after.data() });
  } catch (e) {
    console.error("status email failed:", e);
  }
});
