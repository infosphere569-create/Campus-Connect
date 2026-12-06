import { isSameInstitution } from './utils.js';

function clamp(n, min = 0, max = 1) {
  return Math.max(min, Math.min(max, n));
}

function dateMs(date) {
  const d = date?.toDate ? date.toDate() : new Date(date);
  return Number.isNaN(d.getTime()) ? Date.now() : d.getTime();
}

export function recencyScore(date) {
  const ageHours = Math.max(0, (Date.now() - dateMs(date)) / 3600000);
  return Math.exp(-ageHours / 42);
}

export function engagementScore(p) {
  const likes = Number(p.likes || 0) + Number(p.hearts || 0) + Number(p.fires || 0);
  const comments = Number(p.comments || 0);
  const shares = Number(p.shares || 0);
  const saves = Number(p.saves || 0);
  return clamp((Math.log1p(likes) * 0.30 + Math.log1p(comments) * 0.35 + Math.log1p(shares) * 0.20 + Math.log1p(saves) * 0.15) / 5);
}

export function relevanceScore(p, user = {}) {
  const hay = `${p.text || ''} ${p.category || ''} ${p.branch || ''} ${p.tags || ''}`.toLowerCase();
  const interests = [...(user.interests || []), user.branch, user.course].filter(Boolean).map(String);
  if (!interests.length) return 0.25;
  const hits = interests.reduce((s, x) => s + (hay.includes(x.toLowerCase()) ? 1 : 0), 0);
  return clamp(0.15 + (hits / Math.max(1, interests.length)) * 0.7);
}

export function trendScore(p) {
  return clamp(Number(p.trendVelocity || 0) / 100);
}

export function qualityScore(p) {
  const text = String(p.text || '').trim();
  const originality = Number(p.originalityScore ?? 0.5);
  const lengthQuality = text.length >= 40 ? 1 : clamp(text.length / 40);
  return clamp(originality * 0.6 + lengthQuality * 0.4);
}

export function negativeFeedbackScore(p) {
  return clamp((Number(p.reportCount || 0) * 2 + Number(p.hideCount || 0)) * 0.03);
}

export function collegeMatchScore(p, user = {}) {
  const postCollege = String(p.college || '').trim();
  const userCollege = String(user.college || '').trim();
  if (!postCollege || !userCollege) return 0.5;
  return isSameInstitution(postCollege, userCollege) ? 1 : 0.12;
}

export function calculateFinalFeedScore(p, user = {}) {
  return (
    recencyScore(p.createdAt) * 0.27 +
    engagementScore(p) * 0.20 +
    relevanceScore(p, user) * 0.15 +
    trendScore(p) * 0.08 +
    qualityScore(p) * 0.15 +
    collegeMatchScore(p, user) * 0.25 -
    negativeFeedbackScore(p) * 0.65
  );
}

// Diversity penalty (soft penalty instead of dropping posts so Load more works cleanly on small campuses)
export function rankPosts(posts, user = {}) {
  const scored = posts
    .map((p) => ({ ...p, _score: calculateFinalFeedScore(p, user) }))
    .sort((a, b) => b._score - a._score);

  const authorUse = new Map();
  const topicUse = new Map();
  const adjusted = scored.map((p) => {
    const author = p.authorId || p.authorName || 'unknown';
    const topic = String(p.category || 'general').toLowerCase();
    const ac = authorUse.get(author) || 0;
    const tc = topicUse.get(topic) || 0;
    authorUse.set(author, ac + 1);
    topicUse.set(topic, tc + 1);
    const penalty = (ac >= 2 ? (ac - 1) * 0.14 : 0) + (tc >= 3 ? (tc - 2) * 0.07 : 0);
    return { ...p, _score: p._score - penalty };
  });

  return adjusted.sort((a, b) => b._score - a._score);
}
