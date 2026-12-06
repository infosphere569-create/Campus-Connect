// Cloudflare Pages Function: Authenticated & rate-limited Campus Assistant (/api/chat)
const FIREBASE_PROJECT_ID = 'campus-connect-2985d';
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const SYSTEM_INSTRUCTION =
  'You are the Campus Connect One Assistant. Your role is to help university students discover clubs, events, and campus life on our platform. Be helpful, concise, and practical. If asked about technical issues, suggest contacting support@campusconnectone.online.';

let jwksCache = { keys: [], expiresAt: 0 };
const rateMap = new Map(); // uid -> { count, resetAt }

function allowedOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin) return null;
  try {
    const reqUrl = new URL(request.url);
    const orgUrl = new URL(origin);
    if (orgUrl.host.toLowerCase() === reqUrl.host.toLowerCase()) return origin;
    if (/^(www\.)?campusconnectone\.online$/i.test(orgUrl.hostname)) return origin;
    if (/^(localhost|127\.0\.0\.1)$/i.test(orgUrl.hostname)) return origin;
  } catch {}
  return false;
}

function jsonRes(body, status, origin) {
  const headers = { 'Content-Type': 'application/json;charset=UTF-8', 'Cache-Control': 'no-store' };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function b64UrlToUint8Array(str) {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const b64 = (str + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function decodeJwtPart(str) {
  const bytes = b64UrlToUint8Array(str);
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function getGoogleJwks() {
  if (jwksCache.keys.length && Date.now() < jwksCache.expiresAt) {
    return jwksCache.keys;
  }
  const res = await fetch(GOOGLE_JWKS_URL);
  if (!res.ok) throw new Error('Could not fetch Google JWKs.');
  const data = await res.json();
  const keys = Array.isArray(data.keys) ? data.keys : [];
  jwksCache = { keys, expiresAt: Date.now() + 55 * 60 * 1000 };
  return keys;
}

async function verifyFirebaseToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('Malformed token.');
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeJwtPart(headerB64);
  const payload = decodeJwtPart(payloadB64);

  if (header.alg !== 'RS256' || !header.kid) throw new Error('Invalid token header.');
  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== FIREBASE_PROJECT_ID) throw new Error('Invalid audience.');
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) throw new Error('Invalid issuer.');
  if (!payload.sub || typeof payload.sub !== 'string') throw new Error('Missing subject.');
  if (!payload.exp || Number(payload.exp) <= nowSec) throw new Error('Token expired.');

  const jwks = await getGoogleJwks();
  const jwk = jwks.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('Unknown signing key.');

  const key = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    b64UrlToUint8Array(sigB64),
    new TextEncoder().encode(`${headerB64}.${payloadB64}`)
  );
  if (!ok) throw new Error('Invalid token signature.');
  return payload;
}

function checkRateLimit(uid) {
  const now = Date.now();
  if (rateMap.size > 500) rateMap.clear();
  const cur = rateMap.get(uid);
  if (!cur || cur.resetAt <= now) {
    rateMap.set(uid, { count: 1, resetAt: now + 60 * 1000 });
    return true;
  }
  if (cur.count >= 15) return false;
  cur.count += 1;
  return true;
}

export async function onRequest(context) {
  const { request, env } = context;
  const org = allowedOrigin(request);
  if (org === false) {
    return jsonRes({ error: 'Cross-origin request denied.' }, 403, null);
  }

  if (request.method === 'OPTIONS') {
    const headers = { 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' };
    if (org) {
      headers['Access-Control-Allow-Origin'] = org;
      headers['Vary'] = 'Origin';
    }
    return new Response(null, { status: 204, headers });
  }

  if (request.method !== 'POST') {
    return jsonRes({ error: 'Method not allowed.' }, 405, org);
  }

  const authHeader = String(request.headers.get('authorization') || '').trim();
  const match = authHeader.match(/^Bearer\s+([A-Za-z0-9\-_.=]{20,})$/i);
  if (!match) {
    return jsonRes({ error: 'Sign in required to use the Campus Assistant.' }, 401, org);
  }

  let claims;
  try {
    claims = await verifyFirebaseToken(match[1]);
  } catch {
    return jsonRes({ error: 'Invalid or expired session. Please refresh and sign in again.' }, 401, org);
  }

  if (!checkRateLimit(claims.sub)) {
    return jsonRes({ code: 'RATE_LIMITED', error: 'Too many messages sent. Please wait a minute and try again.' }, 429, org);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonRes({ error: 'Invalid JSON request.' }, 400, org);
  }

  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const history = Array.isArray(body?.history) ? body.history.slice(-16) : [];
  const lastMessage = typeof messages[messages.length - 1]?.content === 'string'
    ? messages[messages.length - 1].content.trim().slice(0, 1500)
    : '';
  if (!lastMessage) {
    return jsonRes({ error: 'Message cannot be empty.' }, 400, org);
  }

  const apiKey = String(env?.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return jsonRes({ code: 'API_KEY_MISSING', error: 'The Campus Assistant is currently unavailable.' }, 503, org);
  }

  const contents = [];
  for (const h of history) {
    if (!h || !h.role || !Array.isArray(h.parts)) continue;
    contents.push({ role: h.role === 'model' ? 'model' : 'user', parts: h.parts.slice(0, 4) });
  }
  contents.push({ role: 'user', parts: [{ text: lastMessage }] });

  const models = ['gemini-2.5-flash', 'gemini-2.0-flash'];
  for (const model of models) {
    try {
      const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
          contents
        })
      });
      if (!resp.ok) continue;
      const json = await resp.json();
      const replyText = json?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim();
      if (!replyText) continue;
      const nextHistory = [...contents, { role: 'model', parts: [{ text: replyText }] }].slice(-20);
      return jsonRes({ content: replyText, history: nextHistory }, 200, org);
    } catch {}
  }

  return jsonRes({ error: 'Unable to reach the Campus Assistant right now. Please try again.' }, 502, org);
}
