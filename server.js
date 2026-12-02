import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;
const HOST = '0.0.0.0';

app.use(express.json({ limit: '10mb' }));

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

// Gemini Chat API Proxy
app.post('/api/chat', async (req, res) => {
  const { messages, history } = req.body;
  
  if (!messages || !messages.length) {
    return res.status(400).json({ error: "No messages provided" });
  }

  const lastMessage = messages[messages.length - 1].content;
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey || apiKey === 'YOUR_API_KEY') {
    console.error('[Gemini API Error]: GEMINI_API_KEY is missing or using placeholder.');
    return res.status(500).json({ error: "AI assistant is not configured. Please select your Gemini API key in the **Settings > Secrets** panel to enable the Campus Assistant." });
  }

  try {
    const ai = new GoogleGenAI({
      apiKey: apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });

    const chat = ai.chats.create({
      model: "gemini-3.8-flash",
      config: {
        systemInstruction: "You are the Campus Connect One Assistant. Your role is to help university students discover clubs, events, and campus life on our platform. Be helpful, enthusiastic, and concise. If asked about technical issues, suggest contacting support@campusconnectone.online. You can also provide small suggestions for student activities, study tips, or how to get involved in the campus community.",
      },
      history: history || []
    });

    const result = await chat.sendMessage({
      message: lastMessage
    });

    res.json({ 
      content: result.text,
      history: await chat.getHistory()
    });
  } catch (err) {
    console.error('[Gemini API Error Detail]:', err);
    let errorMessage = "Failed to connect to AI assistant. Please try again later.";
    
    const errStr = String(err).toLowerCase();
    if (errStr.includes('api_key_invalid') || errStr.includes('400') || errStr.includes('invalid api key')) {
      errorMessage = "The AI Assistant's API key is invalid or not set. Please go to the **Settings > Secrets** panel in AI Studio and select a valid Gemini API key to enable this feature.";
    } else if (errStr.includes('403') || errStr.includes('permission_denied')) {
      errorMessage = "AI assistant permission denied. Please verify your API key selection in the **Settings > Secrets** panel.";
    } else if (errStr.includes('429') || errStr.includes('resource_exhausted')) {
      errorMessage = "AI assistant is busy (rate limit reached). Please wait a moment and try again.";
    }
    
    res.status(500).json({ error: errorMessage });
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

// Serve static files with html extension support
app.use(express.static(__dirname, {
  extensions: ['html'],
  index: 'index.html'
}));

// Clean public URLs for shared hackathons
app.get(['/h/:id', '/hackathon/:id'], (req, res) => {
  res.sendFile(path.join(__dirname, 'hackathon.html'));
});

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
