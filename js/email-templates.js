// Client-side Automated Event-Driven Email Engine, Block Renderer & Mail Studio Helpers
// Mirrors server-functions/email-notifications.js cleanly as a zero-dependency ES module.

import { db, auth, functions } from './firebase.js';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  updateDoc
} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-functions.js';

export const FROM_ADDRESS = 'team@campusconnectone.online';
export const FROM_NAME = 'Campus Connect One';
export const SUPPORT_EMAIL = 'support@campusconnectone.online';
export const BASE_URL = 'https://campusconnectone.online';

export const esc = (v = '') =>
  String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));

const nl2br = (v = '') => esc(v).replace(/\r?\n/g, '<br>');

export function safeUrl(raw, fallback = BASE_URL) {
  const s = String(raw || '').trim();
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith('/')) return `${BASE_URL}${s}`;
  return fallback;
}

function toMs(val) {
  if (!val) return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (val instanceof Date) return val.getTime();
  if (typeof val.toMillis === 'function') return val.toMillis();
  if (typeof val.toDate === 'function') return val.toDate().getTime();
  if (typeof val === 'object' && typeof val.seconds === 'number') return val.seconds * 1000;
  const parsed = Date.parse(String(val));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function fmtDate(val, fallback = 'To be announced') {
  if (!val) return fallback;
  const ms = toMs(val);
  if (!ms) return String(val);
  try {
    return (
      new Intl.DateTimeFormat('en-IN', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZone: 'Asia/Kolkata'
      }).format(new Date(ms)) + ' IST'
    );
  } catch {
    return new Date(ms).toUTCString();
  }
}

function normalizeStatusKey(status) {
  return String(status || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

export const EVENT_TYPES = {
  announcement: {
    key: 'announcement',
    label: 'Campus Announcement',
    category: 'Announcements',
    accent: '#5b5cf0',
    accentSoft: '#eef2ff',
    badgeText: 'ANNOUNCEMENT',
    supportsUnsubscribe: true,
    defaultSubject: '{{announcementTitle}} — Campus Connect One',
    defaultHeadline: '{{announcementTitle}}',
    defaultGreeting: 'Hi {{recipientName}},',
    defaultIntro: '{{announcementBody}}',
    defaultNoteLabel: 'Important Notice',
    defaultNoteKey: 'customNote',
    defaultCtaLabel: 'Open Campus Connect One',
    defaultClosing: 'Stay connected with your campus community on Campus Connect One.',
    details: [
      { label: 'Audience', value: '{{audienceLabel}}' },
      { label: 'Posted By', value: '{{senderName}}' }
    ],
    placeholders: [
      { key: 'recipientName', label: 'Recipient Name', required: false, example: 'Student' },
      { key: 'recipientEmail', label: 'Recipient Email', required: false, example: 'student@campus.edu' },
      { key: 'announcementTitle', label: 'Headline', required: true, example: 'Semester Schedule Update' },
      { key: 'announcementBody', label: 'Message', required: true, example: 'Please check the campus portal for updated schedules and deadlines.' },
      { key: 'audienceLabel', label: 'Audience', required: false, example: 'All Students' },
      { key: 'senderName', label: 'Sender Name', required: false, example: 'Campus Administration' },
      { key: 'customNote', label: 'Highlight Note', required: false, example: '' },
      { key: 'actionUrl', label: 'Action URL', required: false, example: 'https://campusconnectone.online/home.html' }
    ]
  },

  newsletter: {
    key: 'newsletter',
    label: 'Campus Newsletter',
    category: 'Newsletter',
    accent: '#4f46e5',
    accentSoft: '#eef2ff',
    badgeText: 'NEWSLETTER',
    supportsUnsubscribe: true,
    defaultSubject: '{{newsletterSubject}}',
    defaultHeadline: '{{newsletterSubject}}',
    defaultGreeting: 'Hi {{recipientName}},',
    defaultIntro: '{{newsletterBody}}',
    defaultNoteLabel: 'Highlights',
    defaultNoteKey: 'customNote',
    defaultCtaLabel: 'Explore Campus Connect One',
    defaultClosing: 'You are receiving this because you subscribed to Campus Connect One updates.',
    details: [
      { label: 'Edition', value: '{{editionLabel}}' },
      { label: 'Sent By', value: '{{senderName}}' }
    ],
    placeholders: [
      { key: 'recipientName', label: 'Subscriber Name', required: false, example: 'Subscriber' },
      { key: 'recipientEmail', label: 'Subscriber Email', required: false, example: 'subscriber@campus.edu' },
      { key: 'newsletterSubject', label: 'Subject / Headline', required: true, example: 'Weekly Campus Digest' },
      { key: 'newsletterBody', label: 'Newsletter Body', required: true, example: 'Here is what happened across campus communities this week.' },
      { key: 'editionLabel', label: 'Edition', required: false, example: 'Weekly Digest' },
      { key: 'senderName', label: 'Sender Name', required: false, example: 'Campus Connect One' },
      { key: 'customNote', label: 'Featured Highlight', required: false, example: '' },
      { key: 'actionUrl', label: 'Action URL', required: false, example: 'https://campusconnectone.online/home.html' }
    ]
  },

  welcome: {
    key: 'welcome',
    label: 'Welcome Email',
    category: 'Onboarding',
    accent: '#5b5cf0',
    accentSoft: '#eef2ff',
    badgeText: 'WELCOME',
    defaultSubject: 'Welcome to Campus Connect One, {{recipientName}}',
    defaultHeadline: 'Welcome to Campus Connect One',
    defaultGreeting: 'Hi {{recipientName}},',
    defaultIntro: 'Your student profile is ready. Discover campus communities, join upcoming events, and stay in sync with peers across your college.',
    defaultNoteLabel: 'Getting Started',
    defaultNoteKey: 'customNote',
    defaultCtaLabel: 'Open Your Home Feed',
    defaultClosing: 'Questions or feedback? Reply to support anytime.',
    details: [
      { label: 'Campus', value: '{{collegeName}}' },
      { label: 'Account', value: '{{recipientEmail}}' }
    ],
    placeholders: [
      { key: 'recipientName', label: 'Student Name', required: false, example: 'Student' },
      { key: 'recipientEmail', label: 'Student Email', required: false, example: 'student@campus.edu' },
      { key: 'collegeName', label: 'College / University', required: false, example: 'Your Campus' },
      { key: 'customNote', label: 'Welcome Note', required: false, example: 'Complete your profile and join your department group to get started.' },
      { key: 'actionUrl', label: 'App URL', required: false, example: 'https://campusconnectone.online/home.html' }
    ]
  },

  plain_message: {
    key: 'plain_message',
    label: 'Plain Message',
    category: 'Direct Communication',
    accent: '#5b5cf0',
    accentSoft: '#f8fafc',
    badgeText: 'MESSAGE',
    defaultSubject: '{{messageSubject}}',
    defaultHeadline: '{{messageSubject}}',
    defaultGreeting: 'Hi {{recipientName}},',
    defaultIntro: '{{messageBody}}',
    defaultNoteLabel: 'Note',
    defaultNoteKey: 'customNote',
    defaultCtaLabel: 'Visit Campus Connect One',
    defaultClosing: 'Regards,\n{{senderName}}',
    details: [],
    placeholders: [
      { key: 'recipientName', label: 'Recipient Name', required: false, example: 'Student' },
      { key: 'recipientEmail', label: 'Recipient Email', required: false, example: 'student@campus.edu' },
      { key: 'messageSubject', label: 'Subject', required: true, example: 'Regarding your Campus Connect One inquiry' },
      { key: 'messageBody', label: 'Message', required: true, example: 'Thank you for reaching out to our team.' },
      { key: 'senderName', label: 'Sender Name', required: false, example: 'Campus Connect One Team' },
      { key: 'customNote', label: 'Follow-up Note', required: false, example: '' },
      { key: 'actionUrl', label: 'Link URL', required: false, example: 'https://campusconnectone.online/home.html' }
    ]
  },

  event_registration: {
    key: 'event_registration',
    label: 'Event Registration Confirmation',
    category: 'Campus Events',
    accent: '#4f46e5',
    accentSoft: '#eef2ff',
    badgeText: 'EVENT PASS',
    defaultSubject: 'Confirmed: {{eventTitle}} on {{eventDate}}',
    defaultHeadline: "You're registered for {{eventTitle}}",
    defaultGreeting: 'Hi {{recipientName}},',
    defaultIntro:
      'Your spot for **{{eventTitle}}** has been confirmed. Keep this confirmation handy for quick check-in at the venue.',
    defaultNoteLabel: 'Organizer Note',
    defaultNoteKey: 'organiserNote',
    defaultCtaLabel: 'View Event Details',
    defaultClosing:
      'Plans changed? You can manage your RSVP anytime directly from the Campus Events calendar.',
    details: [
      { label: 'Event', value: '{{eventTitle}}' },
      { label: 'Organizer', value: '{{eventOrganizer}}' },
      { label: 'Date & Time', value: '{{eventDate}}' },
      { label: 'Venue', value: '{{eventVenue}}' },
      { label: 'Registration ID', value: '{{registrationId}}' }
    ],
    placeholders: [
      { key: 'recipientName', label: 'Recipient Name', required: false, example: 'Student Name' },
      { key: 'recipientEmail', label: 'Recipient Email', required: false, example: 'student@campus.edu' },
      { key: 'eventTitle', label: 'Event Title', required: true, example: 'Annual Tech Workshop' },
      { key: 'eventOrganizer', label: 'Organizer / Club', required: false, example: 'Campus Organizing Team' },
      { key: 'eventDate', label: 'Event Date & Time', required: false, example: 'Fri, 20 Nov 2026, 10:00 AM IST' },
      { key: 'eventVenue', label: 'Event Venue', required: false, example: 'Main Seminar Hall' },
      { key: 'registrationId', label: 'Registration Reference', required: false, example: 'EVT-00001' },
      { key: 'organiserNote', label: 'Organizer Note', required: false, example: 'Please bring your student ID card.' },
      { key: 'actionUrl', label: 'Dashboard / Event URL', required: false, example: 'https://campusconnectone.online/events.html' }
    ]
  },

  event_approved: {
    key: 'event_approved',
    label: 'Event Proposal Approved',
    category: 'Campus Events',
    accent: '#0d9488',
    accentSoft: '#f0fdfa',
    badgeText: 'PUBLISHED',
    defaultSubject: 'Approved & Live: {{eventTitle}} is now on Campus Calendar',
    defaultHeadline: 'Your event {{eventTitle}} is live',
    defaultGreeting: 'Hi {{recipientName}},',
    defaultIntro:
      'Great news! Your submitted event **{{eventTitle}}** has been reviewed and approved by the campus team. Students can now discover it and RSVP.',
    defaultNoteLabel: 'Moderation Note',
    defaultNoteKey: 'organiserNote',
    defaultCtaLabel: 'Open Events Calendar',
    defaultClosing:
      'Share your event link across campus communities to drive early registrations.',
    details: [
      { label: 'Event', value: '{{eventTitle}}' },
      { label: 'Hosted By', value: '{{eventOrganizer}}' },
      { label: 'Scheduled For', value: '{{eventDate}}' },
      { label: 'Venue', value: '{{eventVenue}}' },
      { label: 'Status', value: '{{eventStatus}}' }
    ],
    placeholders: [
      { key: 'recipientName', label: 'Organizer Name', required: false, example: 'Organizer Name' },
      { key: 'recipientEmail', label: 'Organizer Email', required: false, example: 'organizer@campus.edu' },
      { key: 'eventTitle', label: 'Event Title', required: true, example: 'AI Systems Workshop' },
      { key: 'eventOrganizer', label: 'Club / Organizer', required: false, example: 'Student Tech Branch' },
      { key: 'eventDate', label: 'Event Date & Time', required: false, example: 'Sat, 28 Nov 2026, 2:00 PM IST' },
      { key: 'eventVenue', label: 'Venue', required: false, example: 'Seminar Hall 2' },
      { key: 'eventStatus', label: 'Approval Status', required: false, example: 'Approved' },
      { key: 'organiserNote', label: 'Reviewer Note', required: false, example: 'Added to featured campus events.' },
      { key: 'actionUrl', label: 'Events URL', required: false, example: 'https://campusconnectone.online/events.html' }
    ]
  },

  issue_created: {
    key: 'issue_created',
    label: 'New Campus Issue Reported',
    category: 'Campus Support',
    accent: '#d97706',
    accentSoft: '#fffbeb',
    badgeText: 'NEW ISSUE',
    defaultSubject: '[{{issueSeverity}}] New Campus Issue: {{issueTitle}}',
    defaultHeadline: 'New campus issue requires review',
    defaultGreeting: 'Hello {{recipientName}},',
    defaultIntro:
      'An anonymous campus issue has been logged in **{{issueCategory}}** at **{{issueLocation}}** and is queued for staff review.',
    defaultNoteLabel: 'Reported Description',
    defaultNoteKey: 'issueDescription',
    defaultCtaLabel: 'Review in Admin Console',
    defaultClosing:
      'Reporter identity remains strictly protected while status updates automatically notify the reporter.',
    details: [
      { label: 'Issue Title', value: '{{issueTitle}}' },
      { label: 'Category', value: '{{issueCategory}}' },
      { label: 'Severity', value: '{{issueSeverity}}' },
      { label: 'Location', value: '{{issueLocation}}' },
      { label: 'Current Status', value: '{{issueStatus}}' }
    ],
    placeholders: [
      { key: 'recipientName', label: 'Staff / Admin Name', required: false, example: 'Campus Operations Team' },
      { key: 'recipientEmail', label: 'Staff Email', required: false, example: 'admin@campusconnectone.online' },
      { key: 'issueTitle', label: 'Issue Title', required: true, example: 'Water cooler broken in Block C' },
      { key: 'issueCategory', label: 'Category', required: false, example: 'Infrastructure' },
      { key: 'issueSeverity', label: 'Severity', required: false, example: 'High' },
      { key: 'issueLocation', label: 'Location', required: false, example: 'Block C, 2nd Floor' },
      { key: 'issueStatus', label: 'Status', required: false, example: 'Open' },
      { key: 'issueDescription', label: 'Description', required: false, example: 'Leaking since morning and cooling unit stopped.' },
      { key: 'actionUrl', label: 'Admin Console URL', required: false, example: 'https://campusconnectone.online/admin.html#issues' }
    ]
  },

  issue_update: {
    key: 'issue_update',
    label: 'Campus Issue Status Update',
    category: 'Campus Support',
    accent: '#0284c7',
    accentSoft: '#f0f9ff',
    badgeText: 'STATUS UPDATE',
    defaultSubject: 'Issue Update [{{issueStatus}}]: {{issueTitle}}',
    defaultHeadline: 'Your campus issue moved to {{issueStatus}}',
    defaultGreeting: 'Hi {{recipientName}},',
    defaultIntro:
      'An administrator has updated the campus issue **{{issueTitle}}**. Your public identity remains completely anonymous on the campus board.',
    defaultNoteLabel: 'Official Admin Response',
    defaultNoteKey: 'adminResponse',
    defaultCtaLabel: 'Track Issue Progress',
    defaultClosing:
      'You will continue receiving automatic email updates whenever the maintenance or admin team updates this ticket.',
    details: [
      { label: 'Issue', value: '{{issueTitle}}' },
      { label: 'Previous Status', value: '{{previousStatus}}' },
      { label: 'Current Status', value: '{{issueStatus}}' },
      { label: 'Category', value: '{{issueCategory}}' },
      { label: 'Location', value: '{{issueLocation}}' }
    ],
    placeholders: [
      { key: 'recipientName', label: 'Reporter Name (Private)', required: false, example: 'Student' },
      { key: 'recipientEmail', label: 'Reporter Email (Private)', required: false, example: 'student@campus.edu' },
      { key: 'issueTitle', label: 'Issue Title', required: true, example: 'Library Wi-Fi speed drops after 5 PM' },
      { key: 'previousStatus', label: 'Previous Status', required: false, example: 'Open' },
      { key: 'issueStatus', label: 'New Status', required: true, example: 'In Progress' },
      { key: 'issueCategory', label: 'Category', required: false, example: 'IT Services' },
      { key: 'issueLocation', label: 'Location', required: false, example: 'Central Library' },
      { key: 'adminResponse', label: 'Admin Official Response', required: false, example: 'IT team replaced the floor router and is monitoring load tonight.' },
      { key: 'actionUrl', label: 'Issues Board URL', required: false, example: 'https://campusconnectone.online/issues.html' }
    ]
  },

  issue_resolved: {
    key: 'issue_resolved',
    label: 'Campus Issue Resolved',
    category: 'Campus Support',
    accent: '#16a34a',
    accentSoft: '#f0fdf4',
    badgeText: 'RESOLVED',
    defaultSubject: 'Resolved: {{issueTitle}}',
    defaultHeadline: 'Campus issue marked as Resolved',
    defaultGreeting: 'Hi {{recipientName}},',
    defaultIntro:
      'Good news — the campus issue **{{issueTitle}}** has been marked **Resolved**. Thank you for helping improve campus facilities.',
    defaultNoteLabel: 'Resolution Summary',
    defaultNoteKey: 'adminResponse',
    defaultCtaLabel: 'View Issues Board',
    defaultClosing:
      'If the issue reoccurs at this location, feel free to submit a follow-up ticket anytime.',
    details: [
      { label: 'Issue', value: '{{issueTitle}}' },
      { label: 'Final Status', value: '{{issueStatus}}' },
      { label: 'Category', value: '{{issueCategory}}' },
      { label: 'Location', value: '{{issueLocation}}' },
      { label: 'Updated At', value: '{{updatedAt}}' }
    ],
    placeholders: [
      { key: 'recipientName', label: 'Reporter Name (Private)', required: false, example: 'Student' },
      { key: 'recipientEmail', label: 'Reporter Email (Private)', required: false, example: 'student@campus.edu' },
      { key: 'issueTitle', label: 'Issue Title', required: true, example: 'Water cooler broken in Block C' },
      { key: 'issueStatus', label: 'Status', required: false, example: 'Resolved' },
      { key: 'issueCategory', label: 'Category', required: false, example: 'Infrastructure' },
      { key: 'issueLocation', label: 'Location', required: false, example: 'Block C, 2nd Floor' },
      { key: 'adminResponse', label: 'Resolution Summary', required: false, example: 'Compressor replaced and unit sanitized.' },
      { key: 'updatedAt', label: 'Resolved Timestamp', required: false, example: 'Sun, 15 Nov 2026, 4:30 PM IST' },
      { key: 'actionUrl', label: 'Issues Board URL', required: false, example: 'https://campusconnectone.online/issues.html' }
    ]
  },

  community_join_request: {
    key: 'community_join_request',
    label: 'New Community Join Request',
    category: 'Communities',
    accent: '#7c3aed',
    accentSoft: '#f5f3ff',
    badgeText: 'JOIN REQUEST',
    defaultSubject: 'Join Request for {{communityName}}: {{requesterName}}',
    defaultHeadline: '{{requesterName}} wants to join {{communityName}}',
    defaultGreeting: 'Hi {{recipientName}},',
    defaultIntro:
      '**{{requesterName}}**{{requesterMeta}} has requested to join your community **{{communityName}}**. Review and approve or decline their request in one click.',
    defaultNoteLabel: 'Applicant Message / Details',
    defaultNoteKey: 'requestNote',
    defaultCtaLabel: 'Review Join Request',
    defaultClosing:
      'Approving this request will immediately grant {{requesterName}} member access and notify them by email.',
    details: [
      { label: 'Community', value: '{{communityName}}' },
      { label: 'Category', value: '{{communityCategory}}' },
      { label: 'Applicant', value: '{{requesterName}}' },
      { label: 'Request Status', value: '{{requestStatus}}' },
      { label: 'Submitted', value: '{{requestedAt}}' }
    ],
    placeholders: [
      { key: 'recipientName', label: 'Community Leader Name', required: false, example: 'Community Lead' },
      { key: 'recipientEmail', label: 'Leader Email', required: false, example: 'lead@campus.edu' },
      { key: 'communityName', label: 'Community Name', required: true, example: 'Campus Community' },
      { key: 'communityCategory', label: 'Community Category', required: false, example: 'Coding' },
      { key: 'requesterName', label: 'Requester Name', required: true, example: 'Applicant Name' },
      { key: 'requesterMeta', label: 'Requester Branch/Year', required: false, example: ' (CSE · 2nd Year)' },
      { key: 'requestStatus', label: 'Request Status', required: false, example: 'Pending Review' },
      { key: 'requestedAt', label: 'Submitted At', required: false, example: 'Sun, 15 Nov 2026, 6:15 PM IST' },
      { key: 'requestNote', label: 'Applicant Note', required: false, example: 'Interested in contributing to community projects.' },
      { key: 'actionUrl', label: 'Community Requests URL', required: false, example: 'https://campusconnectone.online/grouplist.html' }
    ]
  },

  community_join_approved: {
    key: 'community_join_approved',
    label: 'Community Join Request Approved',
    category: 'Communities',
    accent: '#16a34a',
    accentSoft: '#f0fdf4',
    badgeText: 'WELCOME MEMBER',
    defaultSubject: 'Welcome to {{communityName}}! Membership Approved',
    defaultHeadline: "You're now a member of {{communityName}}",
    defaultGreeting: 'Hi {{recipientName}},',
    defaultIntro:
      'Congratulations! Your request to join **{{communityName}}** has been approved{{reviewedByPhrase}}. You now have full access to discussions, announcements, and community channels.',
    defaultNoteLabel: 'Welcome Note',
    defaultNoteKey: 'requestNote',
    defaultCtaLabel: 'Open Community Hub',
    defaultClosing:
      'Jump in, introduce yourself to fellow members, and check pinned announcements.',
    details: [
      { label: 'Community', value: '{{communityName}}' },
      { label: 'Category', value: '{{communityCategory}}' },
      { label: 'Status', value: '{{requestStatus}}' },
      { label: 'Approved By', value: '{{reviewerName}}' }
    ],
    placeholders: [
      { key: 'recipientName', label: 'Member Name', required: false, example: 'Applicant Name' },
      { key: 'recipientEmail', label: 'Member Email', required: false, example: 'applicant@campus.edu' },
      { key: 'communityName', label: 'Community Name', required: true, example: 'Campus Community' },
      { key: 'communityCategory', label: 'Category', required: false, example: 'Coding' },
      { key: 'requestStatus', label: 'Membership Status', required: false, example: 'Approved' },
      { key: 'reviewerName', label: 'Reviewed By', required: false, example: 'Community Lead' },
      { key: 'reviewedByPhrase', label: 'Reviewer Phrase', required: false, example: ' by Community Lead' },
      { key: 'requestNote', label: 'Welcome Note', required: false, example: 'Welcome aboard! Check pinned channels to introduce yourself.' },
      { key: 'actionUrl', label: 'Community URL', required: false, example: 'https://campusconnectone.online/grouplist.html' }
    ]
  },

  community_join_rejected: {
    key: 'community_join_rejected',
    label: 'Community Join Request Update',
    category: 'Communities',
    accent: '#dc2626',
    accentSoft: '#fef2f2',
    badgeText: 'REQUEST UPDATE',
    defaultSubject: 'Membership Request Update: {{communityName}}',
    defaultHeadline: 'Update on your {{communityName}} request',
    defaultGreeting: 'Hi {{recipientName}},',
    defaultIntro:
      'Thank you for your interest in joining **{{communityName}}**. At this time, the community moderators were unable to approve your membership request.',
    defaultNoteLabel: 'Moderator Feedback',
    defaultNoteKey: 'rejectionReason',
    defaultCtaLabel: 'Explore Other Communities',
    defaultClosing:
      'There are many active clubs and student groups across campus — explore communities aligned with your interests.',
    details: [
      { label: 'Community', value: '{{communityName}}' },
      { label: 'Category', value: '{{communityCategory}}' },
      { label: 'Decision', value: '{{requestStatus}}' }
    ],
    placeholders: [
      { key: 'recipientName', label: 'Applicant Name', required: false, example: 'Applicant Name' },
      { key: 'recipientEmail', label: 'Applicant Email', required: false, example: 'applicant@campus.edu' },
      { key: 'communityName', label: 'Community Name', required: true, example: 'Campus Community' },
      { key: 'communityCategory', label: 'Category', required: false, example: 'Clubs' },
      { key: 'requestStatus', label: 'Decision', required: false, example: 'Not Approved' },
      { key: 'rejectionReason', label: 'Reason / Note', required: false, example: 'Cohort intake is currently full for this semester.' },
      { key: 'actionUrl', label: 'Communities Directory URL', required: false, example: 'https://campusconnectone.online/grouplist.html' }
    ]
  },

  moderation_report: {
    key: 'moderation_report',
    label: 'Moderation Report Notification',
    category: 'Trust & Safety',
    accent: '#b91c1c',
    accentSoft: '#fef2f2',
    badgeText: 'MODERATION',
    defaultSubject: 'Moderation {{reportStatus}}: {{reportType}} report',
    defaultHeadline: 'Moderation update: {{reportType}}',
    defaultGreeting: 'Hello {{recipientName}},',
    defaultIntro:
      'A content moderation report regarding **{{reportType}}** currently has status **{{reportStatus}}**.',
    defaultNoteLabel: 'Moderator Note',
    defaultNoteKey: 'moderatorNote',
    defaultCtaLabel: 'Open Moderation Queue',
    defaultClosing:
      'All moderation actions are recorded in the platform audit log for accountability.',
    details: [
      { label: 'Report Type', value: '{{reportType}}' },
      { label: 'Reason', value: '{{reportReason}}' },
      { label: 'Status', value: '{{reportStatus}}' },
      { label: 'Target ID', value: '{{targetId}}' }
    ],
    placeholders: [
      { key: 'recipientName', label: 'Recipient Name', required: false, example: 'Moderation Team' },
      { key: 'recipientEmail', label: 'Recipient Email', required: false, example: 'trust@campusconnectone.online' },
      { key: 'reportType', label: 'Target Type', required: true, example: 'Post' },
      { key: 'reportReason', label: 'Reason', required: false, example: 'Policy review requested' },
      { key: 'reportStatus', label: 'Status', required: false, example: 'Pending' },
      { key: 'targetId', label: 'Target Reference', required: false, example: 'post_ref' },
      { key: 'moderatorNote', label: 'Moderator Note', required: false, example: 'Flagged for manual content check.' },
      { key: 'actionUrl', label: 'Admin Console URL', required: false, example: 'https://campusconnectone.online/admin.html#reports' }
    ]
  }
};

export const COMMON_VARIABLE_CHIPS = [
  { key: 'recipientName', label: 'Recipient Name', required: false, example: 'Student' },
  { key: 'recipientEmail', label: 'Recipient Email', required: false, example: 'student@campus.edu' },
  { key: 'collegeName', label: 'College Name', required: false, example: 'Campus University' },
  { key: 'senderName', label: 'Sender Name', required: false, example: 'Campus Connect One Team' },
  { key: 'actionUrl', label: 'Action URL', required: false, example: 'https://campusconnectone.online/home.html' },
  { key: 'platformName', label: 'Platform Name', required: false, example: 'Campus Connect One' },
  { key: 'supportEmail', label: 'Support Email', required: false, example: 'support@campusconnectone.online' },
  { key: 'year', label: 'Year', required: false, example: String(new Date().getFullYear()) }
];

export const TYPE_ALIASES = {
  event_registration: 'event_registration',
  event_approved: 'event_approved',
  issue_created: 'issue_created',
  issue_update: 'issue_update',
  issue_resolved: 'issue_resolved',
  community_join_request: 'community_join_request',
  community_join_approved: 'community_join_approved',
  community_join_rejected: 'community_join_rejected',
  moderation_report: 'moderation_report',
  announcement: 'announcement',
  welcome: 'welcome',
  newsletter: 'newsletter',
  plain_message: 'plain_message'
};

export function createDefaultBlock(type) {
  switch (type) {
    case 'header':
      return { type: 'header', brand: '{{platformName}}', category: 'Campus Update', badge: 'UPDATE', headline: 'Campus Connect One Update', accent: '#5b5cf0' };
    case 'heading':
      return { type: 'heading', text: 'Section heading' };
    case 'paragraph':
      return { type: 'paragraph', text: 'Hi {{recipientName}},\n\nWrite your message here. Supports **bold**, *italic*, and [links](https://campusconnectone.online).' };
    case 'details':
      return { type: 'details', rows: [{ label: 'Campus', value: '{{collegeName}}' }, { label: 'Sent by', value: '{{senderName}}' }] };
    case 'button':
      return { type: 'button', label: 'Open Campus Connect One', url: '{{actionUrl}}', accent: '#5b5cf0' };
    case 'note':
      return { type: 'note', title: 'Note', text: 'Important follow-up information.' };
    case 'image':
      return { type: 'image', url: 'https://campusconnectone.online/icon.png', alt: 'Campus Connect One' };
    case 'divider':
      return { type: 'divider' };
    case 'footer':
      return { type: 'footer', text: 'Sent by {{platformName}} · Questions? {{supportEmail}}' };
    default:
      return { type: 'paragraph', text: '' };
  }
}

export function eventTypeToDefaultBlocks(eventTypeKey) {
  const def = EVENT_TYPES[eventTypeKey] || EVENT_TYPES.plain_message;
  const blocks = [
    {
      type: 'header',
      brand: '{{platformName}}',
      category: def.category || 'Campus Update',
      badge: def.badgeText || 'UPDATE',
      headline: def.defaultHeadline,
      accent: def.accent || '#5b5cf0'
    },
    { type: 'paragraph', text: def.defaultGreeting },
    { type: 'paragraph', text: def.defaultIntro }
  ];
  if (Array.isArray(def.details) && def.details.length) {
    blocks.push({ type: 'details', rows: def.details.map((r) => ({ label: r.label, value: r.value })) });
  }
  if (def.defaultNoteKey) {
    blocks.push({ type: 'note', title: def.defaultNoteLabel || 'Note', text: `{{${def.defaultNoteKey}}}` });
  }
  if (def.defaultCtaLabel) {
    blocks.push({ type: 'button', label: def.defaultCtaLabel, url: '{{actionUrl}}', accent: def.accent || '#5b5cf0' });
  }
  if (def.defaultClosing) {
    blocks.push({ type: 'paragraph', text: def.defaultClosing });
  }
  blocks.push({ type: 'footer', text: 'Sent by {{platformName}} · Questions? {{supportEmail}}' });
  return blocks;
}

export function interpolatePlaceholders(template, vars = {}, options = {}) {
  const { keepPlaceholders = false, escapeHtml = false, allowEmpty = true } = options;
  const used = new Set();
  const missing = new Set();

  const rendered = String(template || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
    used.add(key);
    const val = vars[key];
    const hasVal = val !== undefined && val !== null && String(val) !== '';
    if (!hasVal) missing.add(key);
    if (keepPlaceholders) return `{{${key}}}`;
    const out = hasVal ? String(val) : (allowEmpty ? '' : `{{${key}}}`);
    return escapeHtml ? esc(out) : out;
  });

  return {
    text: rendered,
    placeholdersUsed: Array.from(used),
    missingPlaceholders: Array.from(missing)
  };
}

function formatRichParagraphHtml(rawText, vars, keepPlaceholders) {
  const step1 = interpolatePlaceholders(rawText, vars, { keepPlaceholders, escapeHtml: true }).text;
  return step1
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi, (_, label, url) => {
      const safe = safeUrl(url, '');
      return safe ? `<a href="${esc(safe)}" target="_blank" rel="noopener" style="color:#5b5cf0;text-decoration:underline">${label}</a>` : label;
    })
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/\r?\n/g, '<br>');
}

export function validateMailVariables({ subject = '', preheader = '', blocks = [], vars = {}, eventType = 'plain_message' } = {}) {
  const def = EVENT_TYPES[eventType] || EVENT_TYPES.plain_message;
  const knownKeys = new Set([
    ...COMMON_VARIABLE_CHIPS.map((c) => c.key),
    ...(def.placeholders || []).map((p) => p.key),
    ...Object.keys(vars || {}),
    'unsubscribeUrl'
  ]);
  const requiredKeys = new Set((def.placeholders || []).filter((p) => p.required).map((p) => p.key));
  const used = new Set();

  const scan = (str) => {
    String(str || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, k) => {
      used.add(k);
      return '';
    });
  };
  scan(subject);
  scan(preheader);
  for (const b of (Array.isArray(blocks) ? blocks : [])) {
    if (!b) continue;
    scan(b.brand);
    scan(b.category);
    scan(b.badge);
    scan(b.headline);
    scan(b.text);
    scan(b.title);
    scan(b.label);
    scan(b.url);
    if (Array.isArray(b.rows)) b.rows.forEach((r) => { scan(r.label); scan(r.value); });
  }

  const usedArr = Array.from(used);
  const unknown = usedArr.filter((k) => !knownKeys.has(k));
  const missingRequired = usedArr.filter((k) => requiredKeys.has(k) && (!vars[k] || !String(vars[k]).trim()));
  const emptyOptional = usedArr.filter((k) => !requiredKeys.has(k) && (!vars[k] || !String(vars[k]).trim()));
  return { used: usedArr, unknown, missingRequired, emptyOptional };
}

export function renderBlocksEmailClient({
  subject = 'Campus Connect One Update',
  preheader = '',
  blocks = [],
  vars = {},
  keepPlaceholders = false,
  supportsUnsubscribe = false
} = {}) {
  const mergedVars = {
    platformName: FROM_NAME,
    supportEmail: SUPPORT_EMAIL,
    year: String(new Date().getFullYear()),
    recipientName: 'Student',
    actionUrl: BASE_URL,
    unsubscribeUrl: `${BASE_URL}/unsubscribe-preview`,
    ...vars
  };
  const used = new Set();
  const missing = new Set();
  const track = (res) => {
    (res.placeholdersUsed || []).forEach((k) => used.add(k));
    (res.missingPlaceholders || []).forEach((k) => missing.add(k));
    return res.text;
  };

  const subjRendered = track(interpolatePlaceholders(subject, mergedVars, { keepPlaceholders, escapeHtml: false }));
  const preRendered = preheader
    ? track(interpolatePlaceholders(preheader, mergedVars, { keepPlaceholders, escapeHtml: true }))
    : '';

  const textLines = [];
  let headerHtml = '';
  let footerHtml = '';
  const bodyChunks = [];

  for (const blk of (Array.isArray(blocks) ? blocks : [])) {
    if (!blk || !blk.type) continue;
    const accent = /^#[0-9a-f]{3,6}$/i.test(String(blk.accent || '')) ? blk.accent : '#5b5cf0';
    if (blk.type === 'header') {
      const brand = track(interpolatePlaceholders(blk.brand || '{{platformName}}', mergedVars, { keepPlaceholders, escapeHtml: true }));
      const cat = track(interpolatePlaceholders(blk.category || 'Campus Update', mergedVars, { keepPlaceholders, escapeHtml: true }));
      const badge = track(interpolatePlaceholders(blk.badge || '', mergedVars, { keepPlaceholders, escapeHtml: true }));
      const headline = track(interpolatePlaceholders(blk.headline || '', mergedVars, { keepPlaceholders, escapeHtml: true }));
      headerHtml = `<tr><td style="background-color:${accent};padding:24px 28px;color:#ffffff">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
          <td style="font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;opacity:.9">${brand}${cat ? ` · ${cat}` : ''}</td>
          <td align="right" style="font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;opacity:.92">${badge}</td>
        </tr></table>
        ${headline ? `<h1 style="margin:10px 0 0;font-size:21px;line-height:1.3;font-weight:700;color:#ffffff">${headline}</h1>` : ''}
      </td></tr>`;
      if (blk.headline) textLines.push(interpolatePlaceholders(blk.headline, mergedVars, { keepPlaceholders, escapeHtml: false }).text);
    } else if (blk.type === 'heading') {
      const h = track(interpolatePlaceholders(blk.text || '', mergedVars, { keepPlaceholders, escapeHtml: true }));
      bodyChunks.push(`<h2 style="margin:0 0 12px;font-size:18px;line-height:1.35;font-weight:700;color:#0f172a">${h}</h2>`);
      textLines.push(interpolatePlaceholders(blk.text || '', mergedVars, { keepPlaceholders, escapeHtml: false }).text);
    } else if (blk.type === 'paragraph') {
      const rawRes = interpolatePlaceholders(blk.text || '', mergedVars, { keepPlaceholders, escapeHtml: false });
      track(rawRes);
      bodyChunks.push(`<p style="margin:0 0 16px;font-size:14.5px;line-height:1.65;color:#334155">${formatRichParagraphHtml(blk.text || '', mergedVars, keepPlaceholders)}</p>`);
      textLines.push(rawRes.text);
    } else if (blk.type === 'details') {
      const rows = (Array.isArray(blk.rows) ? blk.rows : []).map((r) => {
        const lbl = esc(r.label || '');
        const val = track(interpolatePlaceholders(r.value || '', mergedVars, { keepPlaceholders, escapeHtml: true }));
        if (!keepPlaceholders && !val.trim()) return '';
        textLines.push(`- ${r.label || ''}: ${interpolatePlaceholders(r.value || '', mergedVars, { keepPlaceholders, escapeHtml: false }).text}`);
        return `<tr><td style="padding:9px 0;border-bottom:1px solid #e2e8f0;font-size:13px;color:#64748b;font-weight:600;width:36%;vertical-align:top">${lbl}</td><td style="padding:9px 0;border-bottom:1px solid #e2e8f0;font-size:13.5px;color:#0f172a;font-weight:600;vertical-align:top">${val}</td></tr>`;
      }).filter(Boolean).join('');
      if (rows) {
        bodyChunks.push(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:14px 0;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:4px 16px"><tr><td><table role="presentation" width="100%" cellspacing="0" cellpadding="0">${rows}</table></td></tr></table>`);
      }
    } else if (blk.type === 'button') {
      const lbl = track(interpolatePlaceholders(blk.label || 'Open', mergedVars, { keepPlaceholders, escapeHtml: true }));
      const rawUrl = track(interpolatePlaceholders(blk.url || '{{actionUrl}}', mergedVars, { keepPlaceholders, escapeHtml: false }));
      const href = keepPlaceholders ? esc(rawUrl) : esc(safeUrl(rawUrl, BASE_URL));
      bodyChunks.push(`<table role="presentation" cellspacing="0" cellpadding="0" style="margin:20px 0"><tr><td style="border-radius:9px;background-color:${accent}"><a href="${href}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 24px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:9px">${lbl}</a></td></tr></table>`);
      textLines.push(`${interpolatePlaceholders(blk.label || 'Open', mergedVars, { keepPlaceholders, escapeHtml: false }).text}: ${rawUrl}`);
    } else if (blk.type === 'note') {
      const title = track(interpolatePlaceholders(blk.title || 'Note', mergedVars, { keepPlaceholders, escapeHtml: true }));
      const rawNote = track(interpolatePlaceholders(blk.text || '', mergedVars, { keepPlaceholders, escapeHtml: false }));
      if (keepPlaceholders || rawNote.trim()) {
        bodyChunks.push(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:16px 0;background:#eef2ff;border:1px solid #e2e8f0;border-radius:10px"><tr><td style="padding:14px 16px"><div style="font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#5b5cf0;margin-bottom:6px">${title}</div><div style="font-size:14px;line-height:1.55;color:#1e293b">${nl2br(rawNote)}</div></td></tr></table>`);
        textLines.push(`${blk.title || 'Note'}: ${rawNote}`);
      }
    } else if (blk.type === 'image') {
      const imgUrl = keepPlaceholders ? '' : safeUrl(blk.url || '', '');
      const alt = esc(blk.alt || 'Campus Connect One');
      if (imgUrl) {
        bodyChunks.push(`<div style="margin:16px 0"><img src="${esc(imgUrl)}" alt="${alt}" style="max-width:100%;height:auto;border-radius:10px;display:block"></div>`);
      }
    } else if (blk.type === 'divider') {
      bodyChunks.push('<hr style="border:0;border-top:1px solid #e2e8f0;margin:20px 0">');
      textLines.push('---');
    } else if (blk.type === 'footer') {
      const ftext = track(interpolatePlaceholders(blk.text || 'Sent by {{platformName}} · Questions? {{supportEmail}}', mergedVars, { keepPlaceholders, escapeHtml: true }));
      const unsub = supportsUnsubscribe
        ? `<br><a href="${esc(mergedVars.unsubscribeUrl)}" style="color:#64748b;text-decoration:underline">Unsubscribe from updates</a>`
        : '';
      footerHtml = `<tr><td style="padding:18px 28px;background-color:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.55;color:#64748b">${ftext}${unsub}</td></tr>`;
      textLines.push(interpolatePlaceholders(blk.text || '', mergedVars, { keepPlaceholders, escapeHtml: false }).text);
    }
  }

  if (!footerHtml) {
    const unsub = supportsUnsubscribe
      ? `<br><a href="${esc(mergedVars.unsubscribeUrl)}" style="color:#64748b;text-decoration:underline">Unsubscribe from updates</a>`
      : '';
    footerHtml = `<tr><td style="padding:18px 28px;background-color:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.55;color:#64748b">Sent by <strong style="color:#334155">${esc(mergedVars.platformName)}</strong> · <a href="mailto:${esc(mergedVars.supportEmail)}" style="color:#475569;text-decoration:none">${esc(mergedVars.supportEmail)}</a>${unsub}</td></tr>`;
  }
  if (supportsUnsubscribe && mergedVars.unsubscribeUrl) {
    textLines.push(`Unsubscribe: ${mergedVars.unsubscribeUrl}`);
  }

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subjRendered)}</title></head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#0f172a">
${preRendered ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${preRendered}</div>` : ''}
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f1f5f9;padding:28px 12px">
<tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden">
${headerHtml}
<tr><td style="padding:28px 28px 24px">${bodyChunks.join('\n')}</td></tr>
${footerHtml}
</table></td></tr></table></body></html>`;

  return {
    subject: subjRendered,
    preheader: preRendered,
    html,
    text: textLines.filter(Boolean).join('\n\n'),
    placeholdersUsed: Array.from(used),
    missingPlaceholders: Array.from(missing)
  };
}

export function detectEventType(input = {}, context = {}) {
  const payload = input && typeof input === 'object' ? input : {};
  const ctx = context && typeof context === 'object' ? context : {};
  const explicitRaw = payload.eventType || payload.type || payload.triggerType || payload.event || ctx.eventType || '';
  const norm = String(explicitRaw).trim().toLowerCase().replace(/[\s.-]+/g, '_');
  if (norm && TYPE_ALIASES[norm]) {
    const key = TYPE_ALIASES[norm];
    return { eventType: key, confidence: 'high', reason: `Matched "${explicitRaw}"`, definition: EVENT_TYPES[key] };
  }
  return { eventType: 'announcement', confidence: 'low', reason: 'Default template', definition: EVENT_TYPES.announcement };
}

export function extractPlaceholders(eventType, rawInput = {}) {
  const def = EVENT_TYPES[eventType] || EVENT_TYPES.plain_message;
  const out = {
    platformName: FROM_NAME,
    supportEmail: SUPPORT_EMAIL,
    year: String(new Date().getFullYear()),
    actionUrl: BASE_URL + '/home.html',
    senderName: FROM_NAME
  };
  (def.placeholders || []).forEach((p) => {
    out[p.key] = rawInput?.[p.key] !== undefined ? String(rawInput[p.key]) : String(p.example || '');
  });
  return out;
}

export function generateNotificationEmail(input = {}, options = {}) {
  const key = options.eventType && EVENT_TYPES[options.eventType] ? options.eventType : 'plain_message';
  const def = EVENT_TYPES[key];
  const vars = { ...extractPlaceholders(key, input), ...(options.placeholders || {}) };
  const overrides = options.overrides || {};
  const blocks = eventTypeToDefaultBlocks(key);
  if (overrides.headline && blocks[0]?.type === 'header') blocks[0].headline = overrides.headline;
  if (overrides.ctaLabel) {
    const b = blocks.find((x) => x.type === 'button');
    if (b) b.label = overrides.ctaLabel;
  }
  if (overrides.customNote) {
    const n = blocks.find((x) => x.type === 'note');
    if (n) n.text = overrides.customNote;
  }
  const rendered = renderBlocksEmailClient({
    subject: overrides.subject || def.defaultSubject,
    blocks,
    vars,
    keepPlaceholders: Boolean(options.keepPlaceholders),
    supportsUnsubscribe: Boolean(def.supportsUnsubscribe)
  });
  return {
    eventType: key,
    label: def.label,
    category: def.category,
    accent: def.accent,
    ...rendered,
    variables: vars
  };
}

export function buildSamplePayloads() {
  const out = {};
  for (const [k, def] of Object.entries(EVENT_TYPES)) {
    const obj = {};
    (def.placeholders || []).forEach((p) => { obj[p.key] = p.example || ''; });
    out[k] = obj;
  }
  return out;
}

export async function listCustomMailTemplates() {
  if (!db) return [];
  const snap = await getDocs(query(collection(db, 'mailTemplates'), orderBy('updatedAtMs', 'desc'), limit(60)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function saveCustomMailTemplate({ id = '', name, subject, preheader = '', blocks = [], eventType = 'plain_message' }) {
  if (!db) throw new Error('Firestore is unavailable.');
  const payload = {
    name: String(name || 'Untitled template').trim().slice(0, 80),
    subject: String(subject || '').trim().slice(0, 200),
    preheader: String(preheader || '').trim().slice(0, 200),
    blocks: Array.isArray(blocks) ? blocks : [],
    eventType: String(eventType || 'plain_message'),
    updatedBy: auth?.currentUser?.uid || '',
    updatedAt: serverTimestamp(),
    updatedAtMs: Date.now()
  };
  if (id) {
    await updateDoc(doc(db, 'mailTemplates', id), payload);
    return id;
  }
  payload.createdBy = auth?.currentUser?.uid || '';
  payload.createdAt = serverTimestamp();
  const ref = await addDoc(collection(db, 'mailTemplates'), payload);
  return ref.id;
}

export async function renameCustomMailTemplate(id, name) {
  if (!db) throw new Error('Firestore is unavailable.');
  await updateDoc(doc(db, 'mailTemplates', id), {
    name: String(name || 'Untitled template').trim().slice(0, 80),
    updatedAt: serverTimestamp(),
    updatedAtMs: Date.now()
  });
}

export async function deleteCustomMailTemplate(id) {
  if (!db) throw new Error('Firestore is unavailable.');
  await deleteDoc(doc(db, 'mailTemplates', id));
}

export async function listAutoEmailLogs(max = 35) {
  if (!db) return [];
  const snap = await getDocs(query(collection(db, 'emailNotificationLogs'), orderBy('createdAtMs', 'desc'), limit(max)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function listEmailLogRecipients(logId) {
  if (!db || !logId) return [];
  const snap = await getDocs(collection(db, 'emailNotificationLogs', logId, 'recipients'));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function dispatchAutomatedEmailNotification(params = {}) {
  if (!functions) throw new Error('Cloud Functions service is unavailable.');
  const res = await httpsCallable(functions, 'previewOrSendAutoEmail')(params);
  return res.data;
}

export function buildGmailComposeUrl({ to = '', subject = '', body = '' }) {
  return `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.slice(0, 1500))}`;
}
