import { functions } from './firebase.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-functions.js';

function call(name) {
  if (!functions) throw new Error('Cloud Functions service is unavailable.');
  return httpsCallable(functions, name);
}

export async function setUserSuspension(uid, suspended, reason = '') {
  return (await call('setUserSuspension')({ uid, suspended: Boolean(suspended), reason })).data;
}

export async function setUserRole(uid, role) {
  return (await call('setUserRole')({ uid, role })).data;
}

export async function approveGroup(groupId, note = '') {
  return (await call('approveGroup')({ groupId, note })).data;
}

export async function rejectGroup(groupId, reason) {
  return (await call('rejectGroup')({ groupId, reason })).data;
}

export async function banGroup(groupId, banned = true, reason = '') {
  return (await call('banGroup')({ groupId, banned: Boolean(banned), reason })).data;
}

export async function approveEvent(eventId) {
  return (await call('approveEvent')({ eventId })).data;
}

export async function rejectEvent(eventId, reason = '') {
  return (await call('rejectEvent')({ eventId, reason })).data;
}

export async function removeEventAdmin(eventId) {
  return (await call('removeEventAdmin')({ eventId })).data;
}

export async function removePostAdmin(postId, reason = '') {
  return (await call('removePostAdmin')({ postId, reason })).data;
}

export async function reviewReport({ reportId, status, action = 'none', note = '' }) {
  return (await call('reviewReport')({ reportId, status, action, note })).data;
}

export async function reviewGroupRequestAdmin(requestId, decision, reason = '') {
  return (await call('reviewGroupRequest')({ requestId, decision, reason, note: reason })).data;
}

export async function updateIssueStatus({ issueId, status, adminResponse = '' }) {
  return (await call('updateIssueStatus')({ issueId, status, adminResponse })).data;
}

export async function sendAnnouncement({ title, body, audience = 'all', audienceValue = '', url = 'home.html', priority = 'normal', sendInApp = true }) {
  return (await call('sendAnnouncement')({ title, body, audience, audienceValue, url, priority, sendInApp })).data;
}

export async function sendAdminMail(payload) {
  return (await call('sendAdminMail')(payload)).data;
}

export async function refreshDailyPublicStats(days = 7) {
  return (await call('refreshDailyPublicStats')({ days })).data;
}

export async function checkPlatformHealth() {
  return (await call('healthCheck')({})).data;
}
