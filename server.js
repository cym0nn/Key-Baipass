const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const KEY = process.env.KEYBYPASS_API_KEY;
const API = 'https://keybypass.net/api/v1/bypass';
const LIMIT = 10; // requests per minute per visitor

const hits = new Map();
setInterval(() => hits.clear(), 60000).unref();

const files = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/icon.png': ['icon.png', 'image/png'],
};

function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

async function bypass(req, res) {
  // Render's proxy appends the real client address last
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',').pop().trim();
  const n = (hits.get(ip) || 0) + 1;
  hits.set(ip, n);
  if (n > LIMIT) return send(res, 429, { error: 'Too many requests. Wait a minute.' });
  if (!KEY) return send(res, 500, { error: 'KEYBYPASS_API_KEY is not set on the server.' });

  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 4096) return send(res, 413, { error: 'Link is too long.' });
  }
  let url;
  try {
    url = new URL(JSON.parse(body).url);
    if (!/^https?:$/.test(url.protocol)) throw new Error();
  } catch {
    return send(res, 400, { error: 'Enter a full link starting with http:// or https://' });
  }
  try {
    const r = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': KEY },
      body: JSON.stringify({ url: url.href }),
      signal: AbortSignal.timeout(60000),
    });
    const text = await r.text();
    console.log('KeyBypass replied', r.status, text.slice(0, 500));
    let data = {};
    try { data = JSON.parse(text); } catch {}
    const direct = data.success ? String(data.direct || '') : '';
    if (direct) return send(res, 200, { direct });
    send(res, 502, { error: data.error || data.message || `KeyBypass replied ${r.status}: ${text.slice(0, 200)}` });
  } catch {
    send(res, 502, { error: 'Could not reach KeyBypass. Try again.' });
  }
}

http.createServer((req, res) => {
  const route = req.url.split('?')[0];
  if (req.method === 'POST' && route === '/api/bypass') return bypass(req, res).catch(() => res.destroy());
  const file = files[route];
  if (req.method !== 'GET' || !file) return send(res, 404, { error: 'Not found' });
  res.writeHead(200, { 'Content-Type': file[1] });
  fs.createReadStream(path.join(__dirname, 'public', file[0])).pipe(res);
}).listen(PORT, () => console.log('Listening on ' + PORT));
