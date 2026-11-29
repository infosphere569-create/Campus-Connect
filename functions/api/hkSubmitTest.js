// Cloudflare Pages Function: same-origin proxy for Firebase hkSubmitTest callable
const UPSTREAM_URL = 'https://us-central1-campus-connect-2985d.cloudfunctions.net/hkSubmitTest';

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

export async function onRequest(context) {
  const { request } = context;
  const org = allowedOrigin(request);
  if (org === false) {
    return jsonRes({ error: { status: 'PERMISSION_DENIED', message: 'Cross-origin request denied.' } }, 403, null);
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
    return jsonRes({ error: { status: 'INVALID_ARGUMENT', message: 'Method not allowed.' } }, 405, org);
  }

  const authHeader = String(request.headers.get('authorization') || '').trim();
  if (!/^Bearer\s+[A-Za-z0-9\-_.=]{20,}$/i.test(authHeader)) {
    return jsonRes({ error: { status: 'UNAUTHENTICATED', message: 'Sign in required.' } }, 401, org);
  }

  let rawBody;
  try {
    rawBody = await request.json();
  } catch {
    return jsonRes({ error: { status: 'INVALID_ARGUMENT', message: 'Invalid JSON payload.' } }, 400, org);
  }
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return jsonRes({ error: { status: 'INVALID_ARGUMENT', message: 'Invalid JSON payload.' } }, 400, org);
  }

  const callableBody = ('data' in rawBody && rawBody.data && typeof rawBody.data === 'object' && !Array.isArray(rawBody.data))
    ? { data: rawBody.data }
    : { data: rawBody };

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 12000);
  try {
    const upstream = await fetch(UPSTREAM_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': authHeader },
      body: JSON.stringify(callableBody),
      signal: ac.signal
    });
    const text = await upstream.text();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
    if (!parsed || typeof parsed !== 'object') {
      return jsonRes({ error: { status: 'UNAVAILABLE', message: 'Test cloud service unavailable.' } }, 502, org);
    }
    return jsonRes(parsed, upstream.status, org);
  } catch {
    return jsonRes({ error: { status: 'UNAVAILABLE', message: 'Test cloud service unreachable.' } }, 502, org);
  } finally {
    clearTimeout(timer);
  }
}
