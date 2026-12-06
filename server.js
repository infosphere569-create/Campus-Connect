import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import net from 'net';
import dns from 'dns/promises';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;
const HOST = '0.0.0.0';

app.use(express.json({ limit: '10mb' }));
app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self)');
  next();
});

// Allowlisted same-origin proxy for hackathon test Cloud Functions (avoids browser CORS failures)
const HK_CF_BASE = 'https://us-central1-campus-connect-2985d.cloudfunctions.net';
const HK_CF_ALLOWLIST = new Set(['hkStartTest', 'hkSubmitTest']);

function isSameOriginProxyReq(req) {
  const origin = req.get('origin');
  if (!origin) return true;
  const host = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim().toLowerCase();
  try {
    const parsed = new URL(origin);
    if (host && parsed.host.toLowerCase() === host) return true;
    return /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(parsed.host) || /^(www\.)?campusconnectone\.online$/i.test(parsed.hostname);
  } catch {
    return false;
  }
}

app.options(['/api/hkStartTest', '/api/hkSubmitTest'], (req, res) => {
  const origin = req.get('origin');
  if (origin && isSameOriginProxyReq(req)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }
  return res.status(204).end();
});

app.post('/api/:fnName(hkStartTest|hkSubmitTest)', async (req, res) => {
  const fnName = String(req.params.fnName || '');
  if (!HK_CF_ALLOWLIST.has(fnName)) {
    return res.status(404).json({ error: { status: 'NOT_FOUND', message: 'Unknown endpoint.' } });
  }
  const origin = req.get('origin');
  if (origin) {
    if (!isSameOriginProxyReq(req)) {
      return res.status(403).json({ error: { status: 'PERMISSION_DENIED', message: 'Cross-origin request denied.' } });
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }

  const authHeader = String(req.get('authorization') || '').trim();
  if (!/^Bearer\s+[A-Za-z0-9\-_.=]{20,}$/i.test(authHeader)) {
    return res.status(401).json({ error: { status: 'UNAUTHENTICATED', message: 'Sign in required.' } });
  }

  const rawBody = req.body;
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return res.status(400).json({ error: { status: 'INVALID_ARGUMENT', message: 'Invalid JSON payload.' } });
  }
  const callableBody = ('data' in rawBody && rawBody.data && typeof rawBody.data === 'object' && !Array.isArray(rawBody.data))
    ? { data: rawBody.data }
    : { data: rawBody };

  const ac = new AbortController();
  const timeout = setTimeout(() => ac.abort(), 12000);
  try {
    const upstream = await fetch(`${HK_CF_BASE}/${fnName}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': authHeader
      },
      body: JSON.stringify(callableBody),
      signal: ac.signal
    });
    const text = await upstream.text();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
    if (!parsed || typeof parsed !== 'object') {
      return res.status(502).json({
        error: { status: 'UNAVAILABLE', message: 'Test cloud service returned an unavailable response.' }
      });
    }
    return res.status(upstream.status).json(parsed);
  } catch (err) {
    return res.status(502).json({
      error: { status: 'UNAVAILABLE', message: err?.name === 'AbortError' ? 'Test cloud service timed out.' : 'Test cloud service unreachable.' }
    });
  } finally {
    clearTimeout(timeout);
  }
});

// Real-time SSRF-safe Project & GitHub Link Verification Endpoint
function isPrivateOrBlockedIp(ip) {
  const s = String(ip || '').toLowerCase().trim();
  if (!s) return true;
  if (s.startsWith('::ffff:')) return isPrivateOrBlockedIp(s.slice(7));
  const fam = net.isIP(s);
  if (fam === 4) {
    const parts = s.split('.').map(Number);
    if (parts.length !== 4 || parts.some(n => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (fam === 6) {
    if (s === '::' || s === '::1') return true;
    if (/^(fe[89ab]|fc|fd|ff)/.test(s)) return true;
    return false;
  }
  return true;
}

async function assertSafeExternalUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('Enter a valid URL starting with https:// or http://');
  }
  if (!['https:', 'http:'].includes(parsed.protocol)) {
    throw new Error('Only http:// or https:// URLs are supported.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not allowed.');
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || !host.includes('.') || /^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.home\.arpa)$/i.test(host)) {
    throw new Error('Enter a public internet URL (private/local hosts are blocked).');
  }
  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) throw new Error('Private or loopback IP addresses are not allowed.');
    return parsed;
  }
  let addrs = [];
  try {
    addrs = await dns.lookup(host, { all: true });
  } catch {
    throw new Error(`Domain "${host}" could not be resolved (DNS lookup failed).`);
  }
  if (!addrs.length || addrs.some(a => isPrivateOrBlockedIp(a.address))) {
    throw new Error('This hostname resolves to a restricted or non-public network address.');
  }
  return parsed;
}

async function fetchWithSafeRedirects(startUrl, opts = {}, maxHops = 3) {
  let cur = startUrl;
  for (let hop = 0; hop <= maxHops; hop++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 5000);
    try {
      const res = await fetch(cur, {
        ...opts,
        redirect: 'manual',
        signal: ac.signal
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) return { res, finalUrl: cur };
        const nextUrl = new URL(loc, cur).href;
        await assertSafeExternalUrl(nextUrl);
        cur = nextUrl;
        continue;
      }
      return { res, finalUrl: cur };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('Too many redirects while checking this link.');
}

app.post('/api/verify-link', async (req, res) => {
  try {
    const rawUrl = String(req.body?.url || '').trim();
    const kind = String(req.body?.kind || 'web').trim().toLowerCase();
    const parsed = await assertSafeExternalUrl(rawUrl);
    const host = parsed.hostname.toLowerCase();

    if (host === 'github.com' || host === 'www.github.com') {
      const segs = parsed.pathname.split('/').filter(Boolean);
      if (segs.length < 2) {
        return res.json({
          ok: true,
          valid: false,
          reachable: false,
          kind: 'github',
          message: 'Enter a full repository URL like https://github.com/username/repo-name.'
        });
      }
      const owner = segs[0];
      const repo = segs[1].replace(/\.git$/i, '');
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 5000);
      try {
        const ghRes = await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, {
          headers: {
            'Accept': 'application/vnd.github+json',
            'User-Agent': 'CampusConnectOne-LinkVerifier/1.0'
          },
          signal: ac.signal
        });
        if (ghRes.ok) {
          const repoData = await ghRes.json();
          const detail = [repoData.full_name, repoData.language, repoData.stargazers_count > 0 ? `${repoData.stargazers_count}★` : '']
            .filter(Boolean).join(' · ');
          return res.json({
            ok: true,
            valid: true,
            reachable: true,
            kind: 'github',
            status: 200,
            finalUrl: repoData.html_url || parsed.href,
            meta: { fullName: repoData.full_name, language: repoData.language || '', stars: repoData.stargazers_count || 0 },
            message: `Verified Public GitHub Repo: ${detail}`
          });
        }
        if (ghRes.status === 404) {
          return res.json({
            ok: true,
            valid: false,
            reachable: false,
            kind: 'github',
            status: 404,
            message: `GitHub repository "${owner}/${repo}" was not found or is Private. Make it public or check spelling.`
          });
        }
        if (ghRes.status === 403 || ghRes.status === 429) {
          const { res: webRes, finalUrl } = await fetchWithSafeRedirects(parsed.href, {
            method: 'HEAD',
            headers: { 'User-Agent': 'Mozilla/5.0 CampusConnectOne-LinkVerifier/1.0' }
          });
          const good = webRes.status >= 200 && webRes.status < 400;
          return res.json({
            ok: true,
            valid: good,
            reachable: good,
            kind: 'github',
            status: webRes.status,
            finalUrl,
            message: good ? `GitHub repository reachable (HTTP ${webRes.status}).` : `GitHub link returned HTTP ${webRes.status}.`
          });
        }
      } finally {
        clearTimeout(timer);
      }
    } else if (kind === 'repo') {
      const { res: rRes, finalUrl } = await fetchWithSafeRedirects(parsed.href, {
        method: 'HEAD',
        headers: { 'User-Agent': 'Mozilla/5.0 CampusConnectOne-LinkVerifier/1.0' }
      });
      const okStatus = rRes.status >= 200 && rRes.status < 400;
      return res.json({
        ok: true,
        valid: okStatus,
        reachable: okStatus,
        kind: 'repo',
        status: rRes.status,
        finalUrl,
        message: okStatus ? `Repository link verified (HTTP ${rRes.status}).` : `Repository URL returned HTTP ${rRes.status}. Check permissions or URL.`
      });
    }

    let probe = await fetchWithSafeRedirects(parsed.href, {
      method: 'HEAD',
      headers: { 'User-Agent': 'Mozilla/5.0 CampusConnectOne-LinkVerifier/1.0' }
    });
    if ([405, 501, 403].includes(probe.res.status)) {
      probe = await fetchWithSafeRedirects(parsed.href, {
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 CampusConnectOne-LinkVerifier/1.0',
          'Range': 'bytes=0-1024'
        }
      });
    }
    const status = probe.res.status;
    const isOk = (status >= 200 && status < 400);
    return res.json({
      ok: true,
      valid: isOk,
      reachable: isOk,
      kind,
      status,
      finalUrl: probe.finalUrl,
      message: isOk
        ? `Live link verified (${host} · HTTP ${status}).`
        : `Link returned HTTP ${status} from ${host}. Ensure it is publicly accessible.`
    });
  } catch (err) {
    const msg = err?.name === 'AbortError'
      ? 'Link verification timed out — server did not respond within 5 seconds.'
      : (err?.message || 'Could not verify link.');
    return res.status(400).json({ ok: false, valid: false, reachable: false, message: msg });
  }
});

// Google Wallet Event Ticket Pass builder & optional RS256 JWT signer
function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

app.post('/api/wallet-pass', (req, res) => {
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const hackathonId = String(b.hackathonId || '').trim().slice(0, 80);
  const title = String(b.title || 'Hackathon Event').trim().slice(0, 120);
  const holderName = String(b.holderName || 'Participant').trim().slice(0, 100);
  const teamLabel = String(b.teamLabel || 'Entry').trim().slice(0, 100);
  const venueLabel = String(b.venueLabel || 'Campus Venue').trim().slice(0, 160);
  const token = String(b.token || '').trim().slice(0, 240);
  const passKey = String(b.passKey || 'pass').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60);
  const startMs = Number(b.startMs) || 0;
  const used = Boolean(b.used);

  if (!hackathonId || !token) {
    return res.status(400).json({ error: 'Missing hackathonId or pass token.' });
  }

  const issuerId = String(process.env.GOOGLE_WALLET_ISSUER_ID || '').trim();
  const clientEmail = String(process.env.GOOGLE_WALLET_CLIENT_EMAIL || '').trim();
  const privateKey = String(process.env.GOOGLE_WALLET_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();
  const safeIssuer = issuerId || '3388000000000000000';
  const classId = `${safeIssuer}.cco_hk_${hackathonId.replace(/[^a-zA-Z0-9_.-]/g, '_')}`;
  const objectId = `${safeIssuer}.cco_pass_${hackathonId.replace(/[^a-zA-Z0-9_.-]/g, '_')}_${passKey}`;

  const eventTicketClass = {
    id: classId,
    issuerName: 'Campus Connect One',
    eventName: { defaultValue: { language: 'en-US', value: title } },
    venue: {
      name: { defaultValue: { language: 'en-US', value: venueLabel } },
      address: { defaultValue: { language: 'en-US', value: venueLabel } }
    },
    ...(startMs > 0 ? { dateTime: { start: new Date(startMs).toISOString() } } : {}),
    reviewStatus: 'UNDER_REVIEW'
  };

  const eventTicketObject = {
    id: objectId,
    classId,
    state: used ? 'COMPLETED' : 'ACTIVE',
    ticketHolderName: holderName,
    ticketNumber: token,
    seatInfo: {
      section: { defaultValue: { language: 'en-US', value: teamLabel } }
    },
    barcode: {
      type: 'QR_CODE',
      value: token,
      alternateText: token
    }
  };

  if (issuerId && clientEmail && privateKey.includes('BEGIN')) {
    try {
      const origin = String(req.get('origin') || '').trim();
      const claims = {
        iss: clientEmail,
        aud: 'google',
        typ: 'savetowallet',
        iat: Math.floor(Date.now() / 1000),
        ...(origin ? { origins: [origin] } : {}),
        payload: {
          eventTicketClasses: [eventTicketClass],
          eventTicketObjects: [eventTicketObject]
        }
      };
      const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
      const payloadB64 = base64UrlEncode(JSON.stringify(claims));
      const signingInput = `${headerB64}.${payloadB64}`;
      const signer = crypto.createSign('RSA-SHA256');
      signer.update(signingInput);
      const sigB64 = signer.sign(privateKey, 'base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '');
      const saveUrl = `https://pay.google.com/gp/v/save/${signingInput}.${sigB64}`;
      return res.json({ configured: true, saveUrl, passObject: eventTicketObject });
    } catch (err) {
      console.error('[Google Wallet JWT Error]:', err?.message || err);
    }
  }

  return res.json({ configured: false, saveUrl: null, passObject: eventTicketObject });
});

// Gemini Chat API Proxy
const CHAT_SYSTEM_INSTRUCTION =
  "You are the Campus Connect One Assistant. Your role is to help university students discover clubs, events, and campus life on our platform. Be helpful, enthusiastic, and concise. If asked about technical issues, suggest contacting support@campusconnectone.online. You can also provide small suggestions for student activities, study tips, or how to get involved in the campus community.";

function isInvalidApiKeyError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('invalid api key')
  );
}

function isRetryableGeminiError(err) {
  const status = Number(err?.status || err?.code || 0);
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    status === 503 ||
    status === 500 ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('temporarily') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout')
  );
}

async function sendChatWithRetry(ai, lastMessage, history) {
  const models = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
  let lastErr;
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const chat = ai.chats.create({
          model,
          config: { systemInstruction: CHAT_SYSTEM_INSTRUCTION },
          history
        });
        const result = await chat.sendMessage({ message: lastMessage });
        return {
          content: result.text || "I couldn't generate a response right now. Please try again.",
          history: await chat.getHistory()
        };
      } catch (err) {
        lastErr = err;
        if (!isRetryableGeminiError(err)) {
          throw err;
        }
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 400));
        }
      }
    }
  }
  throw lastErr;
}

const FIREBASE_CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const FIREBASE_PROJECT_ID = 'campus-connect-2985d';
let fbCertCache = { certs: {}, expiresAt: 0 };
const chatRateLimitMap = new Map();

function decodeBase64UrlJson(seg) {
  const pad = '='.repeat((4 - (seg.length % 4)) % 4);
  const raw = Buffer.from((seg + pad).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
  return JSON.parse(raw);
}

async function getFirebaseCerts() {
  if (Object.keys(fbCertCache.certs).length && Date.now() < fbCertCache.expiresAt) {
    return fbCertCache.certs;
  }
  const resp = await fetch(FIREBASE_CERTS_URL);
  if (!resp.ok) throw new Error('Unable to load Firebase public certificates.');
  const certs = await resp.json();
  const cc = String(resp.headers.get('cache-control') || '');
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlMs = (maxAgeMatch ? Number(maxAgeMatch[1]) : 3600) * 1000;
  fbCertCache = { certs, expiresAt: Date.now() + ttlMs };
  return certs;
}

async function verifyChatIdToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('Malformed token.');
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson(headerB64);
  const payload = decodeBase64UrlJson(payloadB64);

  if (header.alg !== 'RS256' || !header.kid) throw new Error('Invalid token header.');
  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== FIREBASE_PROJECT_ID) throw new Error('Invalid token audience.');
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) throw new Error('Invalid token issuer.');
  if (!payload.sub || typeof payload.sub !== 'string') throw new Error('Missing subject.');
  if (!payload.exp || Number(payload.exp) <= nowSec) throw new Error('Session expired.');

  const certs = await getFirebaseCerts();
  const pem = certs[header.kid];
  if (!pem) throw new Error('Signing certificate not found.');

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  const pad = '='.repeat((4 - (sigB64.length % 4)) % 4);
  const sigBuf = Buffer.from((sigB64 + pad).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (!verifier.verify(pem, sigBuf)) throw new Error('Invalid signature.');
  return payload;
}

function checkChatRateLimit(uid) {
  const now = Date.now();
  if (chatRateLimitMap.size > 1000) chatRateLimitMap.clear();
  const entry = chatRateLimitMap.get(uid);
  if (!entry || entry.resetAt <= now) {
    chatRateLimitMap.set(uid, { count: 1, resetAt: now + 60 * 1000 });
    return true;
  }
  if (entry.count >= 15) return false;
  entry.count += 1;
  return true;
}

app.post('/api/chat', async (req, res) => {
  if (!isSameOriginProxyReq(req)) {
    return res.status(403).json({ error: 'Cross-origin request denied.' });
  }

  const authHeader = String(req.get('authorization') || '').trim();
  const tokenMatch = authHeader.match(/^Bearer\s+([A-Za-z0-9\-_.=]{20,})$/i);
  if (!tokenMatch) {
    return res.status(401).json({ error: 'Please sign in to use the Campus Assistant.' });
  }

  let claims;
  try {
    claims = await verifyChatIdToken(tokenMatch[1]);
  } catch {
    return res.status(401).json({ error: 'Session expired. Please refresh and sign in again.' });
  }

  if (!checkChatRateLimit(claims.sub)) {
    return res.status(429).json({
      code: 'RATE_LIMITED',
      error: 'Too many messages sent. Please wait a minute before trying again.'
    });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const history = Array.isArray(body.history) ? body.history.slice(-20) : [];

  if (!messages.length) {
    return res.status(400).json({ error: "Please enter a message before sending." });
  }

  const rawLast = messages[messages.length - 1]?.content;
  const lastMessage = typeof rawLast === 'string' ? rawLast.trim().slice(0, 1500) : '';
  if (!lastMessage) {
    return res.status(400).json({ error: "Message cannot be empty." });
  }

  const apiKey = String(process.env.GEMINI_API_KEY || '')
    .trim()
    .replace(/^['"]|['"]$/g, '');

  if (!apiKey || /^(your_api_key|undefined|null)$/i.test(apiKey)) {
    console.error('[Gemini API Error]: GEMINI_API_KEY is missing or unset.');
    return res.status(503).json({
      code: 'API_KEY_MISSING',
      error: "The Campus Assistant is currently unavailable. Please try again shortly."
    });
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });

    const data = await sendChatWithRetry(ai, lastMessage, history);
    return res.json(data);
  } catch (err) {
    console.error('[Gemini API Error Detail]:', err?.message || err);

    const status = Number(err?.status || 0);
    const errStr = String(err?.message || err || '').toLowerCase();

    if (isInvalidApiKeyError(err)) {
      return res.status(503).json({
        code: 'API_KEY_INVALID',
        error: "The Campus Assistant is temporarily unavailable due to a configuration issue. Please try again later."
      });
    }
    if (status === 403 || errStr.includes('permission_denied')) {
      return res.status(503).json({
        code: 'PERMISSION_DENIED',
        error: "The Campus Assistant is temporarily unavailable. Please try again later."
      });
    }
    if (status === 429 || errStr.includes('resource_exhausted')) {
      return res.status(429).json({
        code: 'RATE_LIMITED',
        error: "The Campus Assistant is receiving a lot of requests right now. Please wait a moment and try again."
      });
    }
    if (status === 503 || errStr.includes('unavailable') || errStr.includes('high demand')) {
      return res.status(503).json({
        code: 'UNAVAILABLE',
        error: "The Campus Assistant is experiencing high demand right now. Please try again in a few seconds."
      });
    }

    return res.status(500).json({
      error: "Unable to reach the Campus Assistant right now. Please try again in a moment."
    });
  }
});

// Aliases for icons directory to guarantee icons resolve whether requested as /icon/* or /icons/*
app.use('/icons', express.static(path.join(__dirname, 'icon')));
app.use('/icon', express.static(path.join(__dirname, 'icon')));
app.use('/vendor', express.static(path.join(__dirname, 'node_modules')));

// Legacy Hackathons landing page redirects -> /hackathons.html
app.get(['/hackthons', '/hackthons.html'], (req, res) => {
  const qIdx = req.originalUrl.indexOf('?');
  const qs = qIdx >= 0 ? req.originalUrl.slice(qIdx) : '';
  res.redirect(301, `/hackathons.html${qs}`);
});

// Server-rendered OpenGraph / Twitter meta tags per approved hackathon (WhatsApp / Instagram / iMessage bots)
const HK_PROJECT_ID = 'campus-connect-2985d';
const HK_OG_CACHE = new Map();
const HK_OG_TTL_MS = 60 * 1000;
let hkEventTemplateHtml = '';
try { hkEventTemplateHtml = fs.readFileSync(path.join(__dirname, 'hackathon.html'), 'utf8'); } catch {}

function escHtmlAttr(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function safePublicHttpUrl(u) {
  try {
    const p = new URL(String(u || '').trim());
    return (p.protocol === 'https:' || p.protocol === 'http:') ? p.href : '';
  } catch { return ''; }
}

function fsVal(v) {
  if (!v || typeof v !== 'object') return undefined;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('arrayValue' in v) return Array.isArray(v.arrayValue?.values) ? v.arrayValue.values.map(fsVal) : [];
  if ('mapValue' in v) {
    const out = {};
    const fields = v.mapValue?.fields || {};
    for (const k of Object.keys(fields)) out[k] = fsVal(fields[k]);
    return out;
  }
  return undefined;
}

async function fetchPublicHackathonMeta(id) {
  if (!id || !/^[\w-]{4,80}$/.test(id)) return null;
  const cached = HK_OG_CACHE.get(id);
  if (cached && (Date.now() - cached.at) < HK_OG_TTL_MS) return cached.data;

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 2500);
  try {
    const r = await fetch(`https://firestore.googleapis.com/v1/projects/${HK_PROJECT_ID}/databases/(default)/documents/hkHackathons/${encodeURIComponent(id)}`, {
      signal: ac.signal
    });
    if (!r.ok) return null;
    const raw = await r.json();
    const f = raw?.fields;
    if (!f) return null;
    const h = {};
    for (const k of ['title', 'tagline', 'status', 'college', 'city', 'bannerURL', 'thumbURL', 'prizePool']) {
      h[k] = fsVal(f[k]);
    }
    if (h.status !== 'approved') return null;
    if (HK_OG_CACHE.size >= 200) {
      const oldestKey = HK_OG_CACHE.keys().next().value;
      if (oldestKey) HK_OG_CACHE.delete(oldestKey);
    }
    HK_OG_CACHE.set(id, { at: Date.now(), data: h });
    return h;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function injectHackathonOgHtml(html, h, req, id) {
  const host = req.get('x-forwarded-host') || req.get('host') || 'campusconnectone.online';
  const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
  const origin = `${proto}://${host}`;
  const canonicalUrl = `${origin}/hackathon.html?id=${encodeURIComponent(id)}`;
  const title = `${h.title || 'Hackathon'} — Campus Connect One Hackathons`;
  const prizeStr = Number(h.prizePool) > 0 ? `Prize pool ₹${Number(h.prizePool).toLocaleString('en-IN')}` : '';
  const desc = [h.tagline, h.college, h.city, prizeStr].filter(Boolean).join(' · ').slice(0, 160)
    || 'View tracks, prizes, schedule and register solo or with your team on Campus Connect One.';
  const img = safePublicHttpUrl(h.bannerURL || h.thumbURL) || `${origin}/icon.png`;

  return html
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escHtmlAttr(title)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/i, `<meta name="description" content="${escHtmlAttr(desc)}">`)
    .replace(/<meta property="og:title" content="[^"]*">/i, `<meta property="og:title" content="${escHtmlAttr(title)}">`)
    .replace(/<meta property="og:description" content="[^"]*">/i, `<meta property="og:description" content="${escHtmlAttr(desc)}">`)
    .replace(/<meta property="og:image" content="[^"]*">/i, `<meta property="og:image" content="${escHtmlAttr(img)}">\n<meta property="og:url" content="${escHtmlAttr(canonicalUrl)}">`)
    .replace(/<meta name="twitter:title" content="[^"]*">/i, `<meta name="twitter:title" content="${escHtmlAttr(title)}">`)
    .replace(/<meta name="twitter:description" content="[^"]*">/i, `<meta name="twitter:description" content="${escHtmlAttr(desc)}">`)
    .replace(/<meta name="twitter:image" content="[^"]*">/i, `<meta name="twitter:image" content="${escHtmlAttr(img)}">`);
}

app.get(['/hackathon.html', '/hackathon', '/h/:id', '/hackathon/:id'], async (req, res) => {
  const id = String(req.params.id || req.query.id || '').trim();
  const baseHtml = hkEventTemplateHtml || fs.readFileSync(path.join(__dirname, 'hackathon.html'), 'utf8');
  if (id) {
    const h = await fetchPublicHackathonMeta(id);
    if (h) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=60');
      return res.send(injectHackathonOgHtml(baseHtml, h, req, id));
    }
  }
  return res.sendFile(path.join(__dirname, 'hackathon.html'));
});

// Serve static files with html extension support
app.use(express.static(__dirname, {
  extensions: ['html'],
  index: 'index.html'
}));

// Route fallback for extensionless navigation or unknown routes
app.get('*', (req, res) => {
  const possibleHtml = path.join(__dirname, `${req.path}.html`);
  res.sendFile(possibleHtml, (err) => {
    if (err) {
      res.sendFile(path.join(__dirname, 'index.html'));
    }
  });
});

app.listen(PORT, HOST, () => {
  console.log(`Campus Connect One running at http://${HOST}:${PORT}`);
});
