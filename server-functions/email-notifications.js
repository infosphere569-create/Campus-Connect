"use strict";
// Automated Event-Driven Email Notification Engine for Campus Connect One.
// Pure module (no I/O or Firebase SDK dependency) so it is 100% unit-testable.
// Detects canonical event types from explicit type hints, Firestore collection/action metadata,
// or raw payload inspection, extracts structured {{placeholder}} variables, and generates
// responsive, XSS-safe HTML + plain-text emails.

const FROM_ADDRESS = "team@campusconnectone.online";
const FROM_NAME = "Campus Connect One";
const SUPPORT_EMAIL = "support@campusconnectone.online";
const BASE_URL = "https://campusconnectone.online";

const esc = (v = "") =>
  String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));

const nl2br = (v = "") => esc(v).replace(/\r?\n/g, "<br>");

function safeUrl(raw, fallback = BASE_URL) {
  const s = String(raw || "").trim();
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith("/")) return `${BASE_URL}${s}`;
  return fallback;
}

function toMs(val) {
  if (!val) return 0;
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (val instanceof Date) return val.getTime();
  if (typeof val.toMillis === "function") return val.toMillis();
  if (typeof val.toDate === "function") return val.toDate().getTime();
  if (typeof val === "object" && typeof val.seconds === "number") return val.seconds * 1000;
  const parsed = Date.parse(String(val));
  return Number.isFinite(parsed) ? parsed : 0;
}

function fmtDate(val, fallback = "To be announced") {
  if (!val) return fallback;
  const ms = toMs(val);
  if (!ms) return String(val);
  try {
    return (
      new Intl.DateTimeFormat("en-IN", {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZone: "Asia/Kolkata"
      }).format(new Date(ms)) + " IST"
    );
  } catch {
    return new Date(ms).toUTCString();
  }
}

function normalizeStatusKey(status) {
  return String(status || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

// Canonical event type registry with metadata, theme accent, placeholders, and templates
const EVENT_TYPES = {
  event_registration: {
    key: "event_registration",
    label: "Event Registration Confirmation",
    category: "Campus Events",
    accent: "#4f46e5",
    accentSoft: "#eef2ff",
    badgeText: "EVENT PASS",
    defaultSubject: "Confirmed: {{eventTitle}} on {{eventDate}}",
    defaultHeadline: "You're registered for {{eventTitle}}",
    defaultGreeting: "Hi {{recipientName}},",
    defaultIntro:
      "Your spot for <strong>{{eventTitle}}</strong> has been confirmed. Keep this confirmation handy for quick check-in at the venue.",
    defaultNoteLabel: "Organizer Note",
    defaultNoteKey: "organiserNote",
    defaultCtaLabel: "View Event Details",
    defaultClosing:
      "Plans changed? You can manage your RSVP anytime directly from the Campus Events calendar.",
    details: [
      { label: "Event", value: "{{eventTitle}}" },
      { label: "Organizer", value: "{{eventOrganizer}}" },
      { label: "Date & Time", value: "{{eventDate}}" },
      { label: "Venue", value: "{{eventVenue}}" },
      { label: "Registration ID", value: "{{registrationId}}" }
    ],
    placeholders: [
      { key: "recipientName", label: "Recipient Name", required: true, example: "Student Name" },
      { key: "recipientEmail", label: "Recipient Email", required: true, example: "student@campus.edu" },
      { key: "eventTitle", label: "Event Title", required: true, example: "Annual Tech Workshop" },
      { key: "eventOrganizer", label: "Organizer / Club", required: false, example: "Campus Organizing Team" },
      { key: "eventDate", label: "Event Date & Time", required: false, example: "Fri, 20 Nov 2026, 10:00 AM IST" },
      { key: "eventVenue", label: "Event Venue", required: false, example: "Main Seminar Hall" },
      { key: "registrationId", label: "Registration Reference", required: false, example: "EVT-00001" },
      { key: "organiserNote", label: "Organizer Note", required: false, example: "Please bring your student ID card." },
      { key: "actionUrl", label: "Dashboard / Event URL", required: false, example: "https://campusconnectone.online/events.html" }
    ]
  },

  event_approved: {
    key: "event_approved",
    label: "Event Proposal Approved",
    category: "Campus Events",
    accent: "#0d9488",
    accentSoft: "#f0fdfa",
    badgeText: "PUBLISHED",
    defaultSubject: "Approved & Live: {{eventTitle}} is now on Campus Calendar",
    defaultHeadline: "Your event {{eventTitle}} is live",
    defaultGreeting: "Hi {{recipientName}},",
    defaultIntro:
      "Great news! Your submitted event <strong>{{eventTitle}}</strong> has been reviewed and approved by the campus team. Students can now discover it and RSVP.",
    defaultNoteLabel: "Moderation Note",
    defaultNoteKey: "organiserNote",
    defaultCtaLabel: "Open Events Calendar",
    defaultClosing:
      "Share your event link across campus communities to drive early registrations.",
    details: [
      { label: "Event", value: "{{eventTitle}}" },
      { label: "Hosted By", value: "{{eventOrganizer}}" },
      { label: "Scheduled For", value: "{{eventDate}}" },
      { label: "Venue", value: "{{eventVenue}}" },
      { label: "Status", value: "{{eventStatus}}" }
    ],
    placeholders: [
      { key: "recipientName", label: "Organizer Name", required: true, example: "Organizer Name" },
      { key: "recipientEmail", label: "Organizer Email", required: true, example: "organizer@campus.edu" },
      { key: "eventTitle", label: "Event Title", required: true, example: "AI Systems Workshop" },
      { key: "eventOrganizer", label: "Club / Organizer", required: false, example: "IEEE Student Branch" },
      { key: "eventDate", label: "Event Date & Time", required: false, example: "Sat, 28 Nov 2026, 2:00 PM IST" },
      { key: "eventVenue", label: "Venue", required: false, example: "Seminar Hall 2" },
      { key: "eventStatus", label: "Approval Status", required: false, example: "Approved" },
      { key: "organiserNote", label: "Reviewer Note", required: false, example: "Added to featured campus events." },
      { key: "actionUrl", label: "Events URL", required: false, example: "https://campusconnectone.online/events.html" }
    ]
  },

  issue_created: {
    key: "issue_created",
    label: "New Campus Issue Reported",
    category: "Campus Support",
    accent: "#d97706",
    accentSoft: "#fffbeb",
    badgeText: "NEW ISSUE",
    defaultSubject: "[{{issueSeverity}}] New Campus Issue: {{issueTitle}}",
    defaultHeadline: "New campus issue requires review",
    defaultGreeting: "Hello {{recipientName}},",
    defaultIntro:
      "An anonymous campus issue has been logged in <strong>{{issueCategory}}</strong> at <strong>{{issueLocation}}</strong> and is queued for staff review.",
    defaultNoteLabel: "Reported Description",
    defaultNoteKey: "issueDescription",
    defaultCtaLabel: "Review in Admin Console",
    defaultClosing:
      "Reporter identity remains strictly protected while status updates automatically notify the reporter.",
    details: [
      { label: "Issue Title", value: "{{issueTitle}}" },
      { label: "Category", value: "{{issueCategory}}" },
      { label: "Severity", value: "{{issueSeverity}}" },
      { label: "Location", value: "{{issueLocation}}" },
      { label: "Current Status", value: "{{issueStatus}}" }
    ],
    placeholders: [
      { key: "recipientName", label: "Staff / Admin Name", required: true, example: "Campus Operations Team" },
      { key: "recipientEmail", label: "Staff Email", required: true, example: "admin@campusconnectone.online" },
      { key: "issueTitle", label: "Issue Title", required: true, example: "Water cooler broken in Block C" },
      { key: "issueCategory", label: "Category", required: false, example: "Infrastructure" },
      { key: "issueSeverity", label: "Severity", required: false, example: "High" },
      { key: "issueLocation", label: "Location", required: false, example: "Block C, 2nd Floor" },
      { key: "issueStatus", label: "Status", required: false, example: "Open" },
      { key: "issueDescription", label: "Description", required: false, example: "Leaking since morning and cooling unit stopped." },
      { key: "actionUrl", label: "Admin Console URL", required: false, example: "https://campusconnectone.online/admin.html" }
    ]
  },

  issue_update: {
    key: "issue_update",
    label: "Campus Issue Status Update",
    category: "Campus Support",
    accent: "#0284c7",
    accentSoft: "#f0f9ff",
    badgeText: "STATUS UPDATE",
    defaultSubject: "Issue Update [{{issueStatus}}]: {{issueTitle}}",
    defaultHeadline: "Your campus issue moved to {{issueStatus}}",
    defaultGreeting: "Hi {{recipientName}},",
    defaultIntro:
      "An administrator has updated the campus issue <strong>{{issueTitle}}</strong>. Your public identity remains completely anonymous on the campus board.",
    defaultNoteLabel: "Official Admin Response",
    defaultNoteKey: "adminResponse",
    defaultCtaLabel: "Track Issue Progress",
    defaultClosing:
      "You will continue receiving automatic email updates whenever the maintenance or admin team updates this ticket.",
    details: [
      { label: "Issue", value: "{{issueTitle}}" },
      { label: "Previous Status", value: "{{previousStatus}}" },
      { label: "Current Status", value: "{{issueStatus}}" },
      { label: "Category", value: "{{issueCategory}}" },
      { label: "Location", value: "{{issueLocation}}" }
    ],
    placeholders: [
      { key: "recipientName", label: "Reporter Name (Private)", required: true, example: "Student" },
      { key: "recipientEmail", label: "Reporter Email (Private)", required: true, example: "student@campus.edu" },
      { key: "issueTitle", label: "Issue Title", required: true, example: "Library Wi-Fi speed drops after 5 PM" },
      { key: "previousStatus", label: "Previous Status", required: false, example: "Open" },
      { key: "issueStatus", label: "New Status", required: true, example: "In Progress" },
      { key: "issueCategory", label: "Category", required: false, example: "IT Services" },
      { key: "issueLocation", label: "Location", required: false, example: "Central Library" },
      { key: "adminResponse", label: "Admin Official Response", required: false, example: "IT team replaced the floor router and is monitoring load tonight." },
      { key: "actionUrl", label: "Issues Board URL", required: false, example: "https://campusconnectone.online/issues.html" }
    ]
  },

  issue_resolved: {
    key: "issue_resolved",
    label: "Campus Issue Resolved",
    category: "Campus Support",
    accent: "#16a34a",
    accentSoft: "#f0fdf4",
    badgeText: "RESOLVED",
    defaultSubject: "Resolved: {{issueTitle}}",
    defaultHeadline: "Campus issue marked as Resolved",
    defaultGreeting: "Hi {{recipientName}},",
    defaultIntro:
      "Good news — the campus issue <strong>{{issueTitle}}</strong> has been marked <strong>Resolved</strong>. Thank you for helping improve campus facilities.",
    defaultNoteLabel: "Resolution Summary",
    defaultNoteKey: "adminResponse",
    defaultCtaLabel: "View Issues Board",
    defaultClosing:
      "If the issue reoccurs at this location, feel free to submit a follow-up ticket anytime.",
    details: [
      { label: "Issue", value: "{{issueTitle}}" },
      { label: "Final Status", value: "{{issueStatus}}" },
      { label: "Category", value: "{{issueCategory}}" },
      { label: "Location", value: "{{issueLocation}}" },
      { label: "Updated At", value: "{{updatedAt}}" }
    ],
    placeholders: [
      { key: "recipientName", label: "Reporter Name (Private)", required: true, example: "Student" },
      { key: "recipientEmail", label: "Reporter Email (Private)", required: true, example: "student@campus.edu" },
      { key: "issueTitle", label: "Issue Title", required: true, example: "Water cooler broken in Block C" },
      { key: "issueStatus", label: "Status", required: false, example: "Resolved" },
      { key: "issueCategory", label: "Category", required: false, example: "Infrastructure" },
      { key: "issueLocation", label: "Location", required: false, example: "Block C, 2nd Floor" },
      { key: "adminResponse", label: "Resolution Summary", required: false, example: "Compressor replaced and unit sanitized." },
      { key: "updatedAt", label: "Resolved Timestamp", required: false, example: "Sun, 15 Nov 2026, 4:30 PM IST" },
      { key: "actionUrl", label: "Issues Board URL", required: false, example: "https://campusconnectone.online/issues.html" }
    ]
  },

  community_join_request: {
    key: "community_join_request",
    label: "New Community Join Request",
    category: "Communities",
    accent: "#7c3aed",
    accentSoft: "#f5f3ff",
    badgeText: "JOIN REQUEST",
    defaultSubject: "Join Request for {{communityName}}: {{requesterName}}",
    defaultHeadline: "{{requesterName}} wants to join {{communityName}}",
    defaultGreeting: "Hi {{recipientName}},",
    defaultIntro:
      "<strong>{{requesterName}}</strong>{{requesterMeta}} has requested to join your community <strong>{{communityName}}</strong>. Review and approve or decline their request in one click.",
    defaultNoteLabel: "Applicant Message / Details",
    defaultNoteKey: "requestNote",
    defaultCtaLabel: "Review Join Request",
    defaultClosing:
      "Approving this request will immediately grant {{requesterName}} member access and notify them by email.",
    details: [
      { label: "Community", value: "{{communityName}}" },
      { label: "Category", value: "{{communityCategory}}" },
      { label: "Applicant", value: "{{requesterName}}" },
      { label: "Request Status", value: "{{requestStatus}}" },
      { label: "Submitted", value: "{{requestedAt}}" }
    ],
    placeholders: [
      { key: "recipientName", label: "Community Leader Name", required: true, example: "Community Lead" },
      { key: "recipientEmail", label: "Leader Email", required: true, example: "lead@campus.edu" },
      { key: "communityName", label: "Community Name", required: true, example: "Campus Community" },
      { key: "communityCategory", label: "Community Category", required: false, example: "Coding" },
      { key: "requesterName", label: "Requester Name", required: true, example: "Applicant Name" },
      { key: "requesterMeta", label: "Requester Branch/Year", required: false, example: " (CSE · 2nd Year)" },
      { key: "requestStatus", label: "Request Status", required: false, example: "Pending Review" },
      { key: "requestedAt", label: "Submitted At", required: false, example: "Sun, 15 Nov 2026, 6:15 PM IST" },
      { key: "requestNote", label: "Applicant Note", required: false, example: "Interested in open-source projects and weekly DSA contests." },
      { key: "actionUrl", label: "Community Requests URL", required: false, example: "https://campusconnectone.online/admin.html" }
    ]
  },

  community_join_approved: {
    key: "community_join_approved",
    label: "Community Join Request Approved",
    category: "Communities",
    accent: "#16a34a",
    accentSoft: "#f0fdf4",
    badgeText: "WELCOME MEMBER",
    defaultSubject: "Welcome to {{communityName}}! Membership Approved",
    defaultHeadline: "You're now a member of {{communityName}}",
    defaultGreeting: "Hi {{recipientName}},",
    defaultIntro:
      "Congratulations! Your request to join <strong>{{communityName}}</strong> has been approved{{reviewedByPhrase}}. You now have full access to discussions, announcements, and community channels.",
    defaultNoteLabel: "Welcome Note",
    defaultNoteKey: "requestNote",
    defaultCtaLabel: "Open Community Hub",
    defaultClosing:
      "Jump in, introduce yourself to fellow members, and check pinned announcements.",
    details: [
      { label: "Community", value: "{{communityName}}" },
      { label: "Category", value: "{{communityCategory}}" },
      { label: "Status", value: "{{requestStatus}}" },
      { label: "Approved By", value: "{{reviewerName}}" }
    ],
    placeholders: [
      { key: "recipientName", label: "Member Name", required: true, example: "Applicant Name" },
      { key: "recipientEmail", label: "Member Email", required: true, example: "applicant@campus.edu" },
      { key: "communityName", label: "Community Name", required: true, example: "Campus Community" },
      { key: "communityCategory", label: "Category", required: false, example: "Coding" },
      { key: "requestStatus", label: "Membership Status", required: false, example: "Approved" },
      { key: "reviewerName", label: "Reviewed By", required: false, example: "Community Lead" },
      { key: "reviewedByPhrase", label: "Reviewer Phrase", required: false, example: " by Community Lead" },
      { key: "requestNote", label: "Welcome Note", required: false, example: "Welcome aboard! Weekly meetups happen every Thursday at 5 PM." },
      { key: "actionUrl", label: "Community URL", required: false, example: "https://campusconnectone.online/grouplist.html" }
    ]
  },

  community_join_rejected: {
    key: "community_join_rejected",
    label: "Community Join Request Update",
    category: "Communities",
    accent: "#dc2626",
    accentSoft: "#fef2f2",
    badgeText: "REQUEST UPDATE",
    defaultSubject: "Membership Request Update: {{communityName}}",
    defaultHeadline: "Update on your {{communityName}} request",
    defaultGreeting: "Hi {{recipientName}},",
    defaultIntro:
      "Thank you for your interest in joining <strong>{{communityName}}</strong>. At this time, the community moderators were unable to approve your membership request.",
    defaultNoteLabel: "Moderator Feedback",
    defaultNoteKey: "rejectionReason",
    defaultCtaLabel: "Explore Other Communities",
    defaultClosing:
      "There are dozens of active clubs and student groups across campus — explore communities aligned with your interests.",
    details: [
      { label: "Community", value: "{{communityName}}" },
      { label: "Category", value: "{{communityCategory}}" },
      { label: "Decision", value: "{{requestStatus}}" }
    ],
    placeholders: [
      { key: "recipientName", label: "Applicant Name", required: true, example: "Applicant Name" },
      { key: "recipientEmail", label: "Applicant Email", required: true, example: "applicant@campus.edu" },
      { key: "communityName", label: "Community Name", required: true, example: "Campus Community" },
      { key: "communityCategory", label: "Category", required: false, example: "Robotics" },
      { key: "requestStatus", label: "Decision", required: false, example: "Not Approved" },
      { key: "rejectionReason", label: "Reason / Note", required: false, example: "Cohort intake is currently full for this semester." },
      { key: "actionUrl", label: "Communities Directory URL", required: false, example: "https://campusconnectone.online/grouplist.html" }
    ]
  },

  hackathon_registration: {
    key: "hackathon_registration",
    label: "Hackathon Registration Confirmed",
    category: "Hackathons",
    accent: "#178a54",
    accentSoft: "#f1f8f4",
    badgeText: "HACKATHON PASS",
    defaultSubject: "Registered: {{hackathonTitle}} — {{teamName}}",
    defaultHeadline: "Your registration for {{hackathonTitle}} is confirmed",
    defaultGreeting: "Hi {{recipientName}},",
    defaultIntro:
      "Your entry for <strong>{{hackathonTitle}}</strong> has been registered. Keep an eye on your participant portal for screening tests, round shortlists, and submission deadlines.",
    defaultNoteLabel: "Host Instructions",
    defaultNoteKey: "organiserNote",
    defaultCtaLabel: "Open Participant Portal",
    defaultClosing:
      "Good luck building! Reach out to the organizing team if you need team roster updates.",
    details: [
      { label: "Hackathon", value: "{{hackathonTitle}}" },
      { label: "Team", value: "{{teamName}}" },
      { label: "Schedule", value: "{{eventDate}}" },
      { label: "Venue / Mode", value: "{{eventVenue}}" }
    ],
    placeholders: [
      { key: "recipientName", label: "Participant Name", required: true, example: "Participant Name" },
      { key: "recipientEmail", label: "Participant Email", required: true, example: "participant@campus.edu" },
      { key: "hackathonTitle", label: "Hackathon Title", required: true, example: "Campus Hackathon" },
      { key: "teamName", label: "Team Name", required: false, example: "Team Quantum" },
      { key: "eventDate", label: "Hackathon Schedule", required: false, example: "20 Nov – 21 Nov 2026 IST" },
      { key: "eventVenue", label: "Venue / Mode", required: false, example: "Campus Connect One Online" },
      { key: "organiserNote", label: "Host Instructions", required: false, example: "Complete your team verification 24 hours before kickoff." },
      { key: "actionUrl", label: "Portal URL", required: false, example: "https://campusconnectone.online/hackthons-portal.html" }
    ]
  },

  moderation_report: {
    key: "moderation_report",
    label: "Moderation Report Notification",
    category: "Trust & Safety",
    accent: "#b91c1c",
    accentSoft: "#fef2f2",
    badgeText: "MODERATION",
    defaultSubject: "Moderation {{reportStatus}}: {{reportType}} report",
    defaultHeadline: "Moderation update: {{reportType}}",
    defaultGreeting: "Hello {{recipientName}},",
    defaultIntro:
      "A content moderation report regarding <strong>{{reportType}}</strong> currently has status <strong>{{reportStatus}}</strong>.",
    defaultNoteLabel: "Moderator Note",
    defaultNoteKey: "moderatorNote",
    defaultCtaLabel: "Open Moderation Queue",
    defaultClosing:
      "All moderation actions are recorded in the platform audit log for accountability.",
    details: [
      { label: "Report Type", value: "{{reportType}}" },
      { label: "Reason", value: "{{reportReason}}" },
      { label: "Status", value: "{{reportStatus}}" },
      { label: "Target ID", value: "{{targetId}}" }
    ],
    placeholders: [
      { key: "recipientName", label: "Recipient Name", required: true, example: "Moderation Team" },
      { key: "recipientEmail", label: "Recipient Email", required: true, example: "trust@campusconnectone.online" },
      { key: "reportType", label: "Target Type", required: true, example: "Post" },
      { key: "reportReason", label: "Reason", required: false, example: "Spam / Unverified Promotion" },
      { key: "reportStatus", label: "Status", required: false, example: "Pending" },
      { key: "targetId", label: "Target Reference", required: false, example: "post_4910" },
      { key: "moderatorNote", label: "Moderator Note", required: false, example: "Flagged for manual content check." },
      { key: "actionUrl", label: "Admin Console URL", required: false, example: "https://campusconnectone.online/admin.html" }
    ]
  },

  announcement: {
    key: "announcement",
    label: "Campus Announcement",
    category: "Announcements",
    accent: "#5b5cf0",
    accentSoft: "#eef2ff",
    badgeText: "ANNOUNCEMENT",
    supportsUnsubscribe: true,
    defaultSubject: "{{announcementTitle}} — Campus Connect One",
    defaultHeadline: "{{announcementTitle}}",
    defaultGreeting: "Hi {{recipientName}},",
    defaultIntro: "{{announcementBody}}",
    defaultNoteLabel: "Important Notice",
    defaultNoteKey: "customNote",
    defaultCtaLabel: "Open Campus Connect One",
    defaultClosing: "Stay connected with your campus community on Campus Connect One.",
    details: [
      { label: "Audience", value: "{{audienceLabel}}" },
      { label: "Posted By", value: "{{senderName}}" }
    ],
    placeholders: [
      { key: "recipientName", label: "Recipient Name", required: true, example: "Student" },
      { key: "recipientEmail", label: "Recipient Email", required: true, example: "student@campus.edu" },
      { key: "announcementTitle", label: "Headline", required: true, example: "Semester Fest Schedule Released" },
      { key: "announcementBody", label: "Message", required: true, example: "Check the events calendar for venue timings and registrations." },
      { key: "audienceLabel", label: "Audience", required: false, example: "All Students" },
      { key: "senderName", label: "Sender Name", required: false, example: "Campus Administration" },
      { key: "customNote", label: "Additional Note", required: false, example: "" },
      { key: "actionUrl", label: "Action URL", required: false, example: "https://campusconnectone.online/home.html" }
    ]
  },

  welcome: {
    key: "welcome",
    label: "Welcome Email",
    category: "Onboarding",
    accent: "#5b5cf0",
    accentSoft: "#eef2ff",
    badgeText: "WELCOME",
    defaultSubject: "Welcome to Campus Connect One, {{recipientName}}",
    defaultHeadline: "Welcome to Campus Connect One",
    defaultGreeting: "Hi {{recipientName}},",
    defaultIntro: "Your student profile is ready. Discover campus communities, join upcoming events, and stay in sync with peers across your college.",
    defaultNoteLabel: "Getting Started",
    defaultNoteKey: "customNote",
    defaultCtaLabel: "Open Your Home Feed",
    defaultClosing: "Questions or feedback? Reply to support anytime.",
    details: [
      { label: "Campus", value: "{{collegeName}}" },
      { label: "Account", value: "{{recipientEmail}}" }
    ],
    placeholders: [
      { key: "recipientName", label: "Student Name", required: true, example: "Student" },
      { key: "recipientEmail", label: "Student Email", required: true, example: "student@campus.edu" },
      { key: "collegeName", label: "College / University", required: false, example: "Your Campus" },
      { key: "customNote", label: "Personal Welcome Note", required: false, example: "Complete your profile and join your department group to get started." },
      { key: "actionUrl", label: "App URL", required: false, example: "https://campusconnectone.online/home.html" }
    ]
  },

  newsletter: {
    key: "newsletter",
    label: "Campus Newsletter",
    category: "Newsletter",
    accent: "#4f46e5",
    accentSoft: "#eef2ff",
    badgeText: "NEWSLETTER",
    supportsUnsubscribe: true,
    defaultSubject: "{{newsletterSubject}}",
    defaultHeadline: "{{newsletterSubject}}",
    defaultGreeting: "Hi {{recipientName}},",
    defaultIntro: "{{newsletterBody}}",
    defaultNoteLabel: "Highlights",
    defaultNoteKey: "customNote",
    defaultCtaLabel: "Explore Campus Connect One",
    defaultClosing: "You are receiving this because you subscribed to Campus Connect One updates.",
    details: [
      { label: "Edition", value: "{{editionLabel}}" },
      { label: "Sent By", value: "{{senderName}}" }
    ],
    placeholders: [
      { key: "recipientName", label: "Subscriber Name", required: false, example: "Subscriber" },
      { key: "recipientEmail", label: "Subscriber Email", required: true, example: "subscriber@campus.edu" },
      { key: "newsletterSubject", label: "Subject / Headline", required: true, example: "Weekly Campus Digest" },
      { key: "newsletterBody", label: "Newsletter Body", required: true, example: "Here is what happened on campus this week." },
      { key: "editionLabel", label: "Edition", required: false, example: "Weekly Digest" },
      { key: "senderName", label: "Sender Name", required: false, example: "Campus Connect One Editorial" },
      { key: "customNote", label: "Featured Highlight", required: false, example: "" },
      { key: "actionUrl", label: "Action URL", required: false, example: "https://campusconnectone.online/home.html" }
    ]
  },

  plain_message: {
    key: "plain_message",
    label: "Plain Message",
    category: "Direct Communication",
    accent: "#5b5cf0",
    accentSoft: "#f8fafc",
    badgeText: "MESSAGE",
    defaultSubject: "{{messageSubject}}",
    defaultHeadline: "{{messageSubject}}",
    defaultGreeting: "Hi {{recipientName}},",
    defaultIntro: "{{messageBody}}",
    defaultNoteLabel: "Note",
    defaultNoteKey: "customNote",
    defaultCtaLabel: "Visit Campus Connect One",
    defaultClosing: "Regards,\n{{senderName}}",
    details: [],
    placeholders: [
      { key: "recipientName", label: "Recipient Name", required: true, example: "Student" },
      { key: "recipientEmail", label: "Recipient Email", required: true, example: "student@campus.edu" },
      { key: "messageSubject", label: "Subject", required: true, example: "Regarding your Campus Connect One request" },
      { key: "messageBody", label: "Message", required: true, example: "Thank you for reaching out to our team." },
      { key: "senderName", label: "Sender Name", required: false, example: "Campus Connect One Team" },
      { key: "customNote", label: "Follow-up Note", required: false, example: "" },
      { key: "actionUrl", label: "Link URL", required: false, example: "https://campusconnectone.online/home.html" }
    ]
  }
};

// Alias normalization map for explicit eventType strings
const TYPE_ALIASES = {
  event_registration: "event_registration",
  eventregistration: "event_registration",
  event_interest: "event_registration",
  eventinterest: "event_registration",
  event_rsvp: "event_registration",
  event_approved: "event_approved",
  event_published: "event_approved",
  issue_created: "issue_created",
  issue_new: "issue_created",
  new_issue: "issue_created",
  issue_update: "issue_update",
  issueupdate: "issue_update",
  issue_status_update: "issue_update",
  issue_updated: "issue_update",
  issue_resolved: "issue_resolved",
  issueresolved: "issue_resolved",
  community_join_request: "community_join_request",
  communityjoinrequest: "community_join_request",
  group_join_request: "community_join_request",
  group_request: "community_join_request",
  group_request_created: "community_join_request",
  community_join_approved: "community_join_approved",
  group_request_approved: "community_join_approved",
  join_approved: "community_join_approved",
  community_join_rejected: "community_join_rejected",
  group_request_rejected: "community_join_rejected",
  join_rejected: "community_join_rejected",
  hackathon_registration: "hackathon_registration",
  hk_registration: "hackathon_registration",
  moderation_report: "moderation_report",
  report_created: "moderation_report",
  report_reviewed: "moderation_report",
  announcement: "announcement",
  campus_announcement: "announcement",
  welcome: "welcome",
  user_welcome: "welcome",
  newsletter: "newsletter",
  digest: "newsletter",
  plain_message: "plain_message",
  plain: "plain_message",
  direct_message: "plain_message"
};

/**
 * Automatically detects the canonical event type from explicit type fields,
 * Firestore collection/action context, or inspecting payload keys/status.
 */
function detectEventType(input = {}, context = {}) {
  const payload = input && typeof input === "object" ? input : {};
  const ctx = context && typeof context === "object" ? context : {};

  const explicitRaw =
    payload.eventType ||
    payload.type ||
    payload.triggerType ||
    payload.event ||
    ctx.eventType ||
    "";

  const normalizedExplicit = String(explicitRaw)
    .trim()
    .toLowerCase()
    .replace(/[\s.-]+/g, "_");

  if (normalizedExplicit && TYPE_ALIASES[normalizedExplicit]) {
    const resolved = TYPE_ALIASES[normalizedExplicit];
    // Promote issue_update -> issue_resolved if status explicitly says Resolved
    if (resolved === "issue_update" && normalizeStatusKey(payload.status || payload.issueStatus) === "resolved") {
      return {
        eventType: "issue_resolved",
        confidence: "high",
        reason: `Explicit type "${explicitRaw}" promoted to issue_resolved because status is Resolved`,
        definition: EVENT_TYPES.issue_resolved
      };
    }
    return {
      eventType: resolved,
      confidence: "high",
      reason: `Matched explicit eventType "${explicitRaw}"`,
      definition: EVENT_TYPES[resolved]
    };
  }

  // 2. Collection + action metadata detection (used by Firestore triggers & webhooks)
  const col = String(payload.collection || ctx.collection || "").trim();
  const action = String(payload.action || ctx.action || "").trim().toLowerCase();
  const after = payload.after && typeof payload.after === "object" ? payload.after : payload;
  const before = payload.before && typeof payload.before === "object" ? payload.before : null;
  const effectiveStatus = normalizeStatusKey(
    after.status || after.issueStatus || after.requestStatus || after.decision || payload.decision
  );

  if (col === "eventInterest") {
    return {
      eventType: "event_registration",
      confidence: "high",
      reason: "Detected from Firestore collection eventInterest",
      definition: EVENT_TYPES.event_registration
    };
  }
  if (col === "events" && effectiveStatus === "approved") {
    return {
      eventType: "event_approved",
      confidence: "high",
      reason: "Detected approved event in events collection",
      definition: EVENT_TYPES.event_approved
    };
  }
  if (col === "issues") {
    if (effectiveStatus === "resolved") {
      return {
        eventType: "issue_resolved",
        confidence: "high",
        reason: "Detected Resolved status in issues collection",
        definition: EVENT_TYPES.issue_resolved
      };
    }
    if (action === "update" || before || after.adminResponse || (effectiveStatus && effectiveStatus !== "open")) {
      return {
        eventType: "issue_update",
        confidence: "high",
        reason: "Detected issue update in issues collection",
        definition: EVENT_TYPES.issue_update
      };
    }
    return {
      eventType: "issue_created",
      confidence: "high",
      reason: "Detected new document in issues collection",
      definition: EVENT_TYPES.issue_created
    };
  }
  if (col === "groupRequests" || col === "communityRequests") {
    if (effectiveStatus === "approved") {
      return {
        eventType: "community_join_approved",
        confidence: "high",
        reason: "Detected approved status in groupRequests collection",
        definition: EVENT_TYPES.community_join_approved
      };
    }
    if (effectiveStatus === "rejected" || effectiveStatus === "declined") {
      return {
        eventType: "community_join_rejected",
        confidence: "high",
        reason: "Detected rejected status in groupRequests collection",
        definition: EVENT_TYPES.community_join_rejected
      };
    }
    return {
      eventType: "community_join_request",
      confidence: "high",
      reason: "Detected pending request in groupRequests collection",
      definition: EVENT_TYPES.community_join_request
    };
  }
  if (col === "hkRegistrations") {
    return {
      eventType: "hackathon_registration",
      confidence: "high",
      reason: "Detected from hkRegistrations collection",
      definition: EVENT_TYPES.hackathon_registration
    };
  }
  if (col === "reports") {
    return {
      eventType: "moderation_report",
      confidence: "high",
      reason: "Detected from reports collection",
      definition: EVENT_TYPES.moderation_report
    };
  }

  // 3. Heuristic payload inspection when raw JSON without explicit type/collection is provided
  const keys = Object.keys(after);
  const hasAny = (...names) => names.some((n) => after[n] !== undefined && after[n] !== null && after[n] !== "");

  if (hasAny("hackathonId", "hackathonTitle") || (hasAny("teamName") && hasAny("teamMode", "leaderUid"))) {
    return {
      eventType: "hackathon_registration",
      confidence: "medium",
      reason: "Inferred from hackathon fields (hackathonId/hackathonTitle/teamName)",
      definition: EVENT_TYPES.hackathon_registration
    };
  }

  if (hasAny("groupId", "groupName", "communityId", "communityName", "requesterName", "requestStatus", "rejectionReason")) {
    if (effectiveStatus === "approved") {
      return {
        eventType: "community_join_approved",
        confidence: "medium",
        reason: "Inferred community approval from group fields + approved status",
        definition: EVENT_TYPES.community_join_approved
      };
    }
    if (effectiveStatus === "rejected" || effectiveStatus === "declined" || hasAny("rejectionReason")) {
      return {
        eventType: "community_join_rejected",
        confidence: "medium",
        reason: "Inferred community rejection from group fields + rejected status",
        definition: EVENT_TYPES.community_join_rejected
      };
    }
    return {
      eventType: "community_join_request",
      confidence: "medium",
      reason: "Inferred from community/group request payload fields",
      definition: EVENT_TYPES.community_join_request
    };
  }

  if (hasAny("issueId", "issueTitle", "adminResponse", "previousStatus", "severity", "issueSeverity", "issueCategory", "supportCount")) {
    if (effectiveStatus === "resolved") {
      return {
        eventType: "issue_resolved",
        confidence: "medium",
        reason: "Inferred issue_resolved from issue fields + Resolved status",
        definition: EVENT_TYPES.issue_resolved
      };
    }
    if (hasAny("adminResponse", "previousStatus") || (effectiveStatus && effectiveStatus !== "open") || action === "update") {
      return {
        eventType: "issue_update",
        confidence: "medium",
        reason: "Inferred issue_update from issue status/adminResponse fields",
        definition: EVENT_TYPES.issue_update
      };
    }
    return {
      eventType: "issue_created",
      confidence: "medium",
      reason: "Inferred issue_created from issue payload fields",
      definition: EVENT_TYPES.issue_created
    };
  }

  if (hasAny("eventId", "eventTitle", "venue", "eventVenue", "registrationId", "eventDate")) {
    if (effectiveStatus === "approved" && !hasAny("registrationId", "attendeeUid", "uid") && !keys.includes("eventId")) {
      return {
        eventType: "event_approved",
        confidence: "medium",
        reason: "Inferred event_approved from event title + approved status",
        definition: EVENT_TYPES.event_approved
      };
    }
    return {
      eventType: "event_registration",
      confidence: "medium",
      reason: "Inferred event_registration from eventId/eventTitle/venue fields",
      definition: EVENT_TYPES.event_registration
    };
  }

  if (hasAny("reportId", "reportType", "reportReason", "moderatorNote", "targetId")) {
    return {
      eventType: "moderation_report",
      confidence: "medium",
      reason: "Inferred from moderation report fields",
      definition: EVENT_TYPES.moderation_report
    };
  }

  // Fallback by text cues if title/status exist
  const combinedText = `${after.title || ""} ${after.status || ""} ${after.reason || ""}`.toLowerCase();
  if (combinedText.includes("join") || combinedText.includes("community") || combinedText.includes("group")) {
    return {
      eventType: "community_join_request",
      confidence: "low",
      reason: "Inferred from text cues mentioning community/group join",
      definition: EVENT_TYPES.community_join_request
    };
  }
  if (combinedText.includes("issue") || combinedText.includes("resolved") || combinedText.includes("in progress")) {
    return {
      eventType: combinedText.includes("resolved") ? "issue_resolved" : "issue_update",
      confidence: "low",
      reason: "Inferred from text cues mentioning issue status",
      definition: combinedText.includes("resolved") ? EVENT_TYPES.issue_resolved : EVENT_TYPES.issue_update
    };
  }

  return {
    eventType: "event_registration",
    confidence: "low",
    reason: "Defaulted to event_registration (no specific collection or entity keys matched)",
    definition: EVENT_TYPES.event_registration
  };
}

/**
 * Extracts and normalizes user, entity, and contextual data into a flat placeholder dictionary.
 */
function extractPlaceholders(eventType, rawInput = {}) {
  const src = rawInput && typeof rawInput === "object" ? rawInput : {};
  const data = src.after && typeof src.after === "object" ? { ...src, ...src.after } : src;
  const user = data.user || data.recipient || data.requester || {};
  const ev = data.event && typeof data.event === "object" ? data.event : {};
  const iss = data.issue && typeof data.issue === "object" ? data.issue : {};
  const grp = data.group || data.community || {};
  const before = src.before && typeof src.before === "object" ? src.before : {};

  const recipientName =
    data.recipientName ||
    user.displayName ||
    user.name ||
    data.displayName ||
    data.name ||
    (eventType === "issue_update" || eventType === "issue_resolved" ? "Campus Student" : "There");

  const recipientEmail = data.recipientEmail || user.email || data.email || "";

  const branchParts = [user.course || data.course, user.branch || data.branch, user.year || data.year].filter(Boolean);
  const recipientBranch = data.recipientBranch || branchParts.join(" · ");

  // Event fields
  const eventTitle = data.eventTitle || ev.title || data.title || "Campus Event";
  const eventOrganizer = data.eventOrganizer || ev.organizer || data.organizer || "Campus Organizing Team";
  const eventDate = data.eventDateStr || (data.eventDate || ev.date || data.date ? fmtDate(data.eventDate || ev.date || data.date) : "To be announced");
  const eventVenue = data.eventVenue || ev.venue || data.venue || "Main Campus";
  const registrationId = data.registrationId || data.id || (data.eventId && data.uid ? `${data.eventId.slice(0, 6)}-${data.uid.slice(0, 5)}`.toUpperCase() : "CC-PASS");

  // Issue fields
  const issueTitle = data.issueTitle || iss.title || data.title || "Campus Facility Issue";
  const issueStatus = data.issueStatus || iss.status || data.status || (eventType === "issue_resolved" ? "Resolved" : "Open");
  const previousStatus = data.previousStatus || before.status || "Open";
  const issueCategory = data.issueCategory || iss.category || data.category || "General";
  const issueSeverity = data.issueSeverity || iss.severity || data.severity || "Medium";
  const issueLocation = data.issueLocation || iss.location || data.location || "Campus";
  const issueDescription = data.issueDescription || iss.description || data.description || "";
  const adminResponse = data.adminResponse || iss.adminResponse || data.response || "";
  const updatedAt = data.updatedAt ? fmtDate(data.updatedAt) : fmtDate(Date.now());

  // Community fields
  const communityName = data.communityName || grp.name || data.groupName || "Campus Community";
  const communityCategory = data.communityCategory || grp.category || data.category || "Student Community";
  const requesterName = data.requesterName || data.displayName || user.displayName || "A student";
  const requesterMeta = data.requesterMeta || (branchParts.length ? ` (${branchParts.join(" · ")})` : "");
  const requestStatusRaw =
    data.requestStatus ||
    data.decision ||
    data.status ||
    (eventType === "community_join_approved" ? "Approved" : eventType === "community_join_rejected" ? "Not Approved" : "Pending Review");
  const requestStatus =
    String(requestStatusRaw).charAt(0).toUpperCase() + String(requestStatusRaw).slice(1);
  const reviewerName = data.reviewerName || "Community Moderator";
  const reviewedByPhrase = reviewerName ? ` by ${reviewerName}` : "";
  const requestedAt = data.requestedAt || data.createdAt ? fmtDate(data.requestedAt || data.createdAt) : fmtDate(Date.now());

  // Hackathon fields
  const hackathonTitle = data.hackathonTitle || (data.hackathon && data.hackathon.title) || data.title || "Campus Hackathon";
  const teamName = data.teamName || "Individual Entry";

  // Moderation fields
  const reportType = data.reportType || data.type || "Content";
  const reportReason = data.reportReason || data.reason || "Policy review requested";
  const reportStatus = data.reportStatus || data.status || "Pending";
  const targetId = data.targetId || data.reportId || data.id || "—";
  const moderatorNote = data.moderatorNote || data.note || "";

  let defaultUrl = BASE_URL;
  if (eventType === "event_registration" || eventType === "event_approved") {
    defaultUrl = data.eventId ? `${BASE_URL}/events.html?event=${encodeURIComponent(data.eventId)}` : `${BASE_URL}/events.html`;
  } else if (eventType === "issue_update" || eventType === "issue_resolved") {
    defaultUrl = `${BASE_URL}/issues.html`;
  } else if (eventType === "issue_created" || eventType === "moderation_report") {
    defaultUrl = `${BASE_URL}/admin.html`;
  } else if (eventType === "community_join_request") {
    defaultUrl = data.groupId ? `${BASE_URL}/group.html?id=${encodeURIComponent(data.groupId)}` : `${BASE_URL}/admin.html`;
  } else if (eventType === "community_join_approved" || eventType === "community_join_rejected") {
    defaultUrl = data.groupId ? `${BASE_URL}/group.html?id=${encodeURIComponent(data.groupId)}` : `${BASE_URL}/grouplist.html`;
  } else if (eventType === "hackathon_registration") {
    defaultUrl = `${BASE_URL}/hackthons-portal.html`;
  }

  const vars = {
    platformName: FROM_NAME,
    supportEmail: SUPPORT_EMAIL,
    year: String(new Date().getFullYear()),
    recipientName: String(recipientName),
    recipientEmail: String(recipientEmail),
    recipientBranch: String(recipientBranch),
    eventTitle: String(eventTitle),
    eventOrganizer: String(eventOrganizer),
    eventDate: String(eventDate),
    eventVenue: String(eventVenue),
    eventStatus: String(data.eventStatus || data.status || "Approved"),
    registrationId: String(registrationId),
    organiserNote: String(data.organiserNote || data.note || ""),
    issueTitle: String(issueTitle),
    issueStatus: String(issueStatus),
    previousStatus: String(previousStatus),
    issueCategory: String(issueCategory),
    issueSeverity: String(issueSeverity),
    issueLocation: String(issueLocation),
    issueDescription: String(issueDescription),
    adminResponse: String(adminResponse),
    updatedAt: String(updatedAt),
    communityName: String(communityName),
    communityCategory: String(communityCategory),
    requesterName: String(requesterName),
    requesterMeta: String(requesterMeta),
    requestStatus: String(requestStatus),
    requestNote: String(data.requestNote || data.note || ""),
    reviewerName: String(reviewerName),
    reviewedByPhrase: String(reviewedByPhrase),
    requestedAt: String(requestedAt),
    rejectionReason: String(data.rejectionReason || data.reason || ""),
    hackathonTitle: String(hackathonTitle),
    teamName: String(teamName),
    reportType: String(reportType),
    reportReason: String(reportReason),
    reportStatus: String(reportStatus),
    targetId: String(targetId),
    moderatorNote: String(moderatorNote),
    announcementTitle: String(data.announcementTitle || data.title || "Campus Update"),
    announcementBody: String(data.announcementBody || data.body || data.message || ""),
    audienceLabel: String(data.audienceLabel || "Campus Community"),
    senderName: String(data.senderName || "Campus Connect One Team"),
    collegeName: String(data.collegeName || data.college || user.college || "Your Campus"),
    newsletterSubject: String(data.newsletterSubject || data.subject || "Campus Connect One Newsletter"),
    newsletterBody: String(data.newsletterBody || data.message || data.body || ""),
    editionLabel: String(data.editionLabel || "Campus Digest"),
    messageSubject: String(data.messageSubject || data.subject || "Message from Campus Connect One"),
    messageBody: String(data.messageBody || data.message || data.body || ""),
    customNote: String(data.customNote || ""),
    unsubscribeUrl: data.unsubscribeUrl ? safeUrl(data.unsubscribeUrl, "") : "",
    actionUrl: safeUrl(data.actionUrl || data.url, defaultUrl)
  };

  return vars;
}

/**
 * Replaces {{placeholder}} tokens in a template string.
 * - keepPlaceholders: leaves literal `{{key}}` tokens intact (useful for exporting raw templates)
 * - escapeHtml: escapes substituted values for safe HTML interpolation
 * - rawHtml: when true, treats matched keys listed in `trustedHtmlKeys` without double-escaping
 */
function interpolatePlaceholders(template, vars = {}, options = {}) {
  const { keepPlaceholders = false, escapeHtml = false, allowEmpty = true } = options;
  const used = new Set();
  const missing = new Set();

  const rendered = String(template || "").replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
    used.add(key);
    const val = vars[key];
    const hasVal = val !== undefined && val !== null && String(val) !== "";
    if (!hasVal) missing.add(key);
    if (keepPlaceholders) return `{{${key}}}`;
    const out = hasVal ? String(val) : (allowEmpty ? "" : `{{${key}}}`);
    return escapeHtml ? esc(out) : out;
  });

  return {
    text: rendered,
    placeholdersUsed: Array.from(used),
    missingPlaceholders: Array.from(missing)
  };
}

/**
 * Generates both a personalized responsive HTML email + plain-text email,
 * plus the raw parameterized {{placeholder}} HTML blueprint.
 */
function generateNotificationEmail(input = {}, options = {}) {
  const detection = options.eventType && EVENT_TYPES[options.eventType]
    ? {
        eventType: options.eventType,
        confidence: "explicit",
        reason: "Provided via options.eventType",
        definition: EVENT_TYPES[options.eventType]
      }
    : detectEventType(input, options.context || {});

  const def = detection.definition;
  const vars = {
    ...extractPlaceholders(detection.eventType, input),
    ...(options.placeholders || {})
  };

  const overrides = options.overrides || {};
  const keepPlaceholders = Boolean(options.keepPlaceholders);

  const subjectTpl = overrides.subject && overrides.subject.trim() ? overrides.subject.trim() : def.defaultSubject;
  const headlineTpl = overrides.headline && overrides.headline.trim() ? overrides.headline.trim() : def.defaultHeadline;
  const ctaTpl = overrides.ctaLabel && overrides.ctaLabel.trim() ? overrides.ctaLabel.trim() : def.defaultCtaLabel;
  const customNote = overrides.customNote !== undefined ? String(overrides.customNote) : "";

  const subjectRes = interpolatePlaceholders(subjectTpl, vars, { keepPlaceholders, escapeHtml: false });
  const headlineRes = interpolatePlaceholders(headlineTpl, vars, { keepPlaceholders, escapeHtml: true });
  const greetingRes = interpolatePlaceholders(def.defaultGreeting, vars, { keepPlaceholders, escapeHtml: true });
  // Intro contains structural <strong> tags wrapping {{placeholder}} tokens, so substitute escaped values into it.
  const introRes = interpolatePlaceholders(def.defaultIntro, vars, { keepPlaceholders, escapeHtml: true });
  const closingRes = interpolatePlaceholders(def.defaultClosing, vars, { keepPlaceholders, escapeHtml: true });
  const ctaRes = interpolatePlaceholders(ctaTpl, vars, { keepPlaceholders, escapeHtml: true });
  const ctaUrl = keepPlaceholders ? "{{actionUrl}}" : esc(vars.actionUrl || BASE_URL);

  const noteVal = customNote.trim()
    ? customNote.trim()
    : (def.defaultNoteKey ? vars[def.defaultNoteKey] : "");

  const showNoteBox = keepPlaceholders || Boolean(noteVal && noteVal.trim());
  const noteContentHtml = keepPlaceholders
    ? `{{${def.defaultNoteKey || "customNote"}}}`
    : nl2br(noteVal);

  const allUsed = new Set([
    ...subjectRes.placeholdersUsed,
    ...headlineRes.placeholdersUsed,
    ...greetingRes.placeholdersUsed,
    ...introRes.placeholdersUsed,
    ...closingRes.placeholdersUsed,
    ...ctaRes.placeholdersUsed
  ]);
  const allMissing = new Set([
    ...subjectRes.missingPlaceholders,
    ...headlineRes.missingPlaceholders,
    ...greetingRes.missingPlaceholders,
    ...introRes.missingPlaceholders
  ]);

  const rowsHtml = def.details
    .map((d) => {
      const valRes = interpolatePlaceholders(d.value, vars, { keepPlaceholders, escapeHtml: true });
      valRes.placeholdersUsed.forEach((k) => allUsed.add(k));
      valRes.missingPlaceholders.forEach((k) => allMissing.add(k));
      if (!keepPlaceholders && !valRes.text.trim()) return "";
      return `<tr>
        <td style="padding:9px 0;border-bottom:1px solid #e2e8f0;font-size:13px;color:#64748b;font-weight:600;width:36%;vertical-align:top">${esc(d.label)}</td>
        <td style="padding:9px 0;border-bottom:1px solid #e2e8f0;font-size:13.5px;color:#0f172a;font-weight:600;vertical-align:top">${valRes.text}</td>
      </tr>`;
    })
    .filter(Boolean)
    .join("");

  const noteHtml = showNoteBox
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:20px 0;background:${def.accentSoft};border:1px solid #e2e8f0;border-radius:10px">
        <tr><td style="padding:14px 16px">
          <div style="font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${def.accent};margin-bottom:6px">${esc(def.defaultNoteLabel)}</div>
          <div style="font-size:14px;line-height:1.55;color:#1e293b">${noteContentHtml}</div>
        </td></tr>
      </table>`
    : "";

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${esc(subjectRes.text)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#0f172a;-webkit-font-smoothing:antialiased">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f1f5f9;padding:28px 12px">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden">
          <!-- Brand Header -->
          <tr>
            <td style="background-color:${def.accent};padding:24px 28px;color:#ffffff">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;opacity:.9">${esc(vars.platformName)} · ${esc(def.category)}</td>
                  <td align="right" style="font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;opacity:.92">${esc(def.badgeText)}</td>
                </tr>
              </table>
              <h1 style="margin:10px 0 0;font-size:21px;line-height:1.3;font-weight:700;color:#ffffff">${headlineRes.text}</h1>
            </td>
          </tr>
          <!-- Main Body -->
          <tr>
            <td style="padding:28px 28px 24px">
              <p style="margin:0 0 12px;font-size:15px;font-weight:600;color:#0f172a">${greetingRes.text}</p>
              <p style="margin:0 0 20px;font-size:14.5px;line-height:1.65;color:#334155">${introRes.text}</p>

              <!-- Summary Details Card -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="${rowsHtml ? 'background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:4px 16px' : 'display:none'}">
                <tr>
                  <td>
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                      ${rowsHtml}
                    </table>
                  </td>
                </tr>
              </table>

              ${noteHtml}

              <!-- Primary CTA -->
              <table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px 0 20px">
                <tr>
                  <td style="border-radius:9px;background-color:${def.accent}">
                    <a href="${ctaUrl}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 24px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:9px">${ctaRes.text}</a>
                  </td>
                </tr>
              </table>

              <p style="margin:0;font-size:13.5px;line-height:1.6;color:#64748b">${closingRes.text}</p>
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td style="padding:18px 28px;background-color:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.55;color:#64748b">
              Sent automatically by <strong style="color:#334155">${esc(vars.platformName)}</strong> · <a href="${BASE_URL}" style="color:${def.accent};text-decoration:none">${BASE_URL.replace(/^https?:\/\//, "")}</a><br>
              Need help? Contact <a href="mailto:${esc(vars.supportEmail)}" style="color:#475569;text-decoration:none">${esc(vars.supportEmail)}</a> · © ${esc(vars.year)} ${esc(vars.platformName)}
              ${def.supportsUnsubscribe && vars.unsubscribeUrl ? `<br><a href="${esc(vars.unsubscribeUrl)}" style="color:#64748b;text-decoration:underline">Unsubscribe from these updates</a>` : ""}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const plainIntro = interpolatePlaceholders(def.defaultIntro, vars, { keepPlaceholders, escapeHtml: false })
    .text.replace(/<[^>]+>/g, "");
  const plainHeadline = interpolatePlaceholders(headlineTpl, vars, { keepPlaceholders, escapeHtml: false }).text;
  const plainGreeting = interpolatePlaceholders(def.defaultGreeting, vars, { keepPlaceholders, escapeHtml: false }).text;
  const plainClosing = interpolatePlaceholders(def.defaultClosing, vars, { keepPlaceholders, escapeHtml: false }).text;
  const plainCta = interpolatePlaceholders(ctaTpl, vars, { keepPlaceholders, escapeHtml: false }).text;
  const plainDetails = def.details
    .map((d) => {
      const val = interpolatePlaceholders(d.value, vars, { keepPlaceholders, escapeHtml: false }).text;
      return val.trim() ? `- ${d.label}: ${val}` : "";
    })
    .filter(Boolean);

  const textParts = [
    `${vars.platformName} · ${def.category}`,
    plainHeadline,
    "",
    plainGreeting,
    plainIntro,
    "",
    ...plainDetails,
    showNoteBox ? `\n${def.defaultNoteLabel}:\n${keepPlaceholders ? `{{${def.defaultNoteKey || "customNote"}}}` : noteVal}` : "",
    "",
    `${plainCta}: ${keepPlaceholders ? "{{actionUrl}}" : vars.actionUrl}`,
    "",
    plainClosing,
    def.supportsUnsubscribe && vars.unsubscribeUrl ? `\nUnsubscribe: ${vars.unsubscribeUrl}` : "",
    `-- ${vars.platformName} (${vars.supportEmail})`
  ].filter((line) => line !== null && line !== undefined);

  return {
    eventType: detection.eventType,
    label: def.label,
    category: def.category,
    accent: def.accent,
    confidence: detection.confidence,
    detectedReason: detection.reason,
    subject: subjectRes.text,
    headline: interpolatePlaceholders(headlineTpl, vars, { keepPlaceholders, escapeHtml: false }).text,
    html,
    text: textParts.join("\n"),
    variables: vars,
    placeholderSchema: def.placeholders,
    placeholdersUsed: Array.from(allUsed),
    missingPlaceholders: Array.from(allMissing),
    keepPlaceholders
  };
}

function formatRichParagraphHtml(rawText, vars, keepPlaceholders) {
  const step1 = interpolatePlaceholders(rawText, vars, { keepPlaceholders, escapeHtml: true }).text;
  // Support minimal markdown-like formatting safely on already-escaped text: **bold**, *italic*, [label](https://...)
  return step1
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi, (_, label, url) => {
      const safe = safeUrl(url, "");
      return safe ? `<a href="${esc(safe)}" target="_blank" rel="noopener" style="color:#5b5cf0;text-decoration:underline">${label}</a>` : label;
    })
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/\r?\n/g, "<br>");
}

function renderMailBlocksEmail({
  subject = "Campus Connect One Update",
  preheader = "",
  blocks = [],
  vars = {},
  keepPlaceholders = false,
  supportsUnsubscribe = false
} = {}) {
  const mergedVars = {
    platformName: FROM_NAME,
    supportEmail: SUPPORT_EMAIL,
    year: String(new Date().getFullYear()),
    recipientName: "Student",
    actionUrl: BASE_URL,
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
    : "";

  const textLines = [];
  let headerHtml = "";
  let footerHtml = "";
  const bodyChunks = [];

  for (const blk of (Array.isArray(blocks) ? blocks : [])) {
    if (!blk || !blk.type) continue;
    const accent = /^#[0-9a-f]{3,6}$/i.test(String(blk.accent || "")) ? blk.accent : "#5b5cf0";
    if (blk.type === "header") {
      const brand = track(interpolatePlaceholders(blk.brand || "{{platformName}}", mergedVars, { keepPlaceholders, escapeHtml: true }));
      const cat = track(interpolatePlaceholders(blk.category || "Campus Update", mergedVars, { keepPlaceholders, escapeHtml: true }));
      const badge = track(interpolatePlaceholders(blk.badge || "", mergedVars, { keepPlaceholders, escapeHtml: true }));
      const headline = track(interpolatePlaceholders(blk.headline || "", mergedVars, { keepPlaceholders, escapeHtml: true }));
      headerHtml = `<tr><td style="background-color:${accent};padding:24px 28px;color:#ffffff">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
          <td style="font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;opacity:.9">${brand}${cat ? ` · ${cat}` : ""}</td>
          <td align="right" style="font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;opacity:.92">${badge}</td>
        </tr></table>
        ${headline ? `<h1 style="margin:10px 0 0;font-size:21px;line-height:1.3;font-weight:700;color:#ffffff">${headline}</h1>` : ""}
      </td></tr>`;
      textLines.push(`${blk.headline || ""}`);
    } else if (blk.type === "heading") {
      const h = track(interpolatePlaceholders(blk.text || "", mergedVars, { keepPlaceholders, escapeHtml: true }));
      bodyChunks.push(`<h2 style="margin:0 0 12px;font-size:18px;line-height:1.35;font-weight:700;color:#0f172a">${h}</h2>`);
      textLines.push(interpolatePlaceholders(blk.text || "", mergedVars, { keepPlaceholders, escapeHtml: false }).text);
    } else if (blk.type === "paragraph") {
      const rawRes = interpolatePlaceholders(blk.text || "", mergedVars, { keepPlaceholders, escapeHtml: false });
      track(rawRes);
      bodyChunks.push(`<p style="margin:0 0 16px;font-size:14.5px;line-height:1.65;color:#334155">${formatRichParagraphHtml(blk.text || "", mergedVars, keepPlaceholders)}</p>`);
      textLines.push(rawRes.text);
    } else if (blk.type === "details") {
      const rows = (Array.isArray(blk.rows) ? blk.rows : []).map((r) => {
        const lbl = esc(r.label || "");
        const val = track(interpolatePlaceholders(r.value || "", mergedVars, { keepPlaceholders, escapeHtml: true }));
        if (!keepPlaceholders && !val.trim()) return "";
        textLines.push(`- ${r.label || ""}: ${interpolatePlaceholders(r.value || "", mergedVars, { keepPlaceholders, escapeHtml: false }).text}`);
        return `<tr><td style="padding:9px 0;border-bottom:1px solid #e2e8f0;font-size:13px;color:#64748b;font-weight:600;width:36%;vertical-align:top">${lbl}</td><td style="padding:9px 0;border-bottom:1px solid #e2e8f0;font-size:13.5px;color:#0f172a;font-weight:600;vertical-align:top">${val}</td></tr>`;
      }).filter(Boolean).join("");
      if (rows) {
        bodyChunks.push(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:14px 0;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:4px 16px"><tr><td><table role="presentation" width="100%" cellspacing="0" cellpadding="0">${rows}</table></td></tr></table>`);
      }
    } else if (blk.type === "button") {
      const lbl = track(interpolatePlaceholders(blk.label || "Open", mergedVars, { keepPlaceholders, escapeHtml: true }));
      const rawUrl = track(interpolatePlaceholders(blk.url || "{{actionUrl}}", mergedVars, { keepPlaceholders, escapeHtml: false }));
      const href = keepPlaceholders ? esc(rawUrl) : esc(safeUrl(rawUrl, BASE_URL));
      bodyChunks.push(`<table role="presentation" cellspacing="0" cellpadding="0" style="margin:20px 0"><tr><td style="border-radius:9px;background-color:${accent}"><a href="${href}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 24px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:9px">${lbl}</a></td></tr></table>`);
      textLines.push(`${interpolatePlaceholders(blk.label || "Open", mergedVars, { keepPlaceholders, escapeHtml: false }).text}: ${rawUrl}`);
    } else if (blk.type === "note") {
      const title = track(interpolatePlaceholders(blk.title || "Note", mergedVars, { keepPlaceholders, escapeHtml: true }));
      const rawNote = track(interpolatePlaceholders(blk.text || "", mergedVars, { keepPlaceholders, escapeHtml: false }));
      if (keepPlaceholders || rawNote.trim()) {
        bodyChunks.push(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:16px 0;background:#eef2ff;border:1px solid #e2e8f0;border-radius:10px"><tr><td style="padding:14px 16px"><div style="font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#5b5cf0;margin-bottom:6px">${title}</div><div style="font-size:14px;line-height:1.55;color:#1e293b">${nl2br(rawNote)}</div></td></tr></table>`);
        textLines.push(`${blk.title || "Note"}: ${rawNote}`);
      }
    } else if (blk.type === "image") {
      const imgUrl = keepPlaceholders ? "" : safeUrl(blk.url || "", "");
      const alt = esc(blk.alt || "Campus Connect One");
      if (imgUrl) {
        bodyChunks.push(`<div style="margin:16px 0"><img src="${esc(imgUrl)}" alt="${alt}" style="max-width:100%;height:auto;border-radius:10px;display:block"></div>`);
      }
    } else if (blk.type === "divider") {
      bodyChunks.push(`<hr style="border:0;border-top:1px solid #e2e8f0;margin:20px 0">`);
      textLines.push("---");
    } else if (blk.type === "footer") {
      const ftext = track(interpolatePlaceholders(blk.text || "Sent by {{platformName}} · Need help? {{supportEmail}}", mergedVars, { keepPlaceholders, escapeHtml: true }));
      const unsub = (supportsUnsubscribe && mergedVars.unsubscribeUrl)
        ? `<br><a href="${esc(mergedVars.unsubscribeUrl)}" style="color:#64748b;text-decoration:underline">Unsubscribe</a>`
        : "";
      footerHtml = `<tr><td style="padding:18px 28px;background-color:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.55;color:#64748b">${ftext}${unsub}</td></tr>`;
      textLines.push(interpolatePlaceholders(blk.text || "", mergedVars, { keepPlaceholders, escapeHtml: false }).text);
    }
  }

  if (!footerHtml) {
    const unsub = (supportsUnsubscribe && mergedVars.unsubscribeUrl)
      ? `<br><a href="${esc(mergedVars.unsubscribeUrl)}" style="color:#64748b;text-decoration:underline">Unsubscribe from updates</a>`
      : "";
    footerHtml = `<tr><td style="padding:18px 28px;background-color:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.55;color:#64748b">Sent by <strong style="color:#334155">${esc(mergedVars.platformName)}</strong> · <a href="mailto:${esc(mergedVars.supportEmail)}" style="color:#475569;text-decoration:none">${esc(mergedVars.supportEmail)}</a>${unsub}</td></tr>`;
  }
  if (supportsUnsubscribe && mergedVars.unsubscribeUrl) {
    textLines.push(`Unsubscribe: ${mergedVars.unsubscribeUrl}`);
  }

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subjRendered)}</title></head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#0f172a">
${preRendered ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${preRendered}</div>` : ""}
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f1f5f9;padding:28px 12px">
<tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden">
${headerHtml}
<tr><td style="padding:28px 28px 24px">${bodyChunks.join("\n")}</td></tr>
${footerHtml}
</table></td></tr></table></body></html>`;

  return {
    subject: subjRendered,
    preheader: preRendered,
    html,
    text: textLines.filter(Boolean).join("\n\n"),
    placeholdersUsed: Array.from(used),
    missingPlaceholders: Array.from(missing)
  };
}

module.exports = {
  FROM_ADDRESS,
  FROM_NAME,
  SUPPORT_EMAIL,
  BASE_URL,
  EVENT_TYPES,
  TYPE_ALIASES,
  esc,
  safeUrl,
  fmtDate,
  detectEventType,
  extractPlaceholders,
  interpolatePlaceholders,
  generateNotificationEmail,
  renderMailBlocksEmail
};
