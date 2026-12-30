// Star Legacy - zero-dependency multiplayer server.
// Serves the game at "/" and a WebSocket at "/ws". Run: node server.js
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || '';          // set this to become the host/owner
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PER_ROOM = 40, MAX_ROOMS_PER_CLIENT = 4, MAX_MSG = 8192;
const ROOM_RE = /^[a-z0-9][a-z0-9_.-]{0,47}$/;

const loc = f => { const a = path.join(__dirname, 'public', f); return fs.existsSync(a) ? a : path.join(__dirname, f); };
const page = () => fs.readFileSync(loc('index.html'));
const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
  const send = (file, type, cache) => { try { const b = fs.readFileSync(loc(file)); res.writeHead(200, { 'Content-Type': type, 'Cache-Control': cache || 'no-cache' }); res.end(b); } catch (e) { res.writeHead(404); res.end('Not found'); } };
  if (url === '/') return send('site.html', 'text/html; charset=utf-8');
  if (url === '/chat') return send('chat.html', 'text/html; charset=utf-8');
  if (url === '/api/chat') return chatApi(req, res);
  if (url === '/api/account') return accountApi(req, res);
  if (url === '/play' || url === '/index.html') return send('index.html', 'text/html; charset=utf-8');
  if (url === '/manifest.webmanifest') return send('manifest.webmanifest', 'application/manifest+json');
  if (url === '/sw.js') return send('sw.js', 'application/javascript');
  if (url === '/icon-192.png' || url === '/icon-512.png') return send(url.slice(1), 'image/png', 'public, max-age=86400');
  res.writeHead(404); res.end('Not found');
});

// ---- community chat (the /chat page) ----
// Kept in memory only: it empties when the server restarts, redeploys or goes to sleep.
const CHANNELS = ['play', 'general', 'bugs'], CHAT_KEEP = 200, REPORTS_TO_HIDE = 3;
let chatMsgs = [], chatId = 1, chatRev = 1;            // chatRev changes whenever the list changes
const chatBoot = crypto.randomBytes(4).toString('hex'), chatRate = new Map(), chatSeen = new Map();
let chatAll = 60;
const LINKY = /(https?:|www\.|\b[a-z0-9-]+\.(com|net|org|io|gg|co|nz|me|xyz|link|app|dev|tv|ru|info)\b|discord|[^\s@]+@[^\s@]+)/i;
const PHONE = /(?:\+?\d[\s().-]*){8,}/;
const BAD = /\b(f+u+c+k\w*|motherf\w*|sh[i1]+t\w*|c+u+n+t\w*|b[i1]tch\w*|n[i1]gg\w*|f[a4]gg?\w*|wh[o0]re\w*|slut\w*|r[a4]pe\w*|p[o0]rn\w*|kys|retard\w*)\b/gi;
const accountApi = require('./accounts.js')({ link: process.env.DATABASE_URL || '', badWord: n => { BAD.lastIndex = 0; const hit = BAD.test(n.replace(/[_-]/g, ' ')); BAD.lastIndex = 0; return hit || /fuck|shit|cunt|n[i1]gg|f[a4]gg|porn|rapist/i.test(n); } });
const isHost = req => { const k = String(req.headers['x-host-key'] || ''); const a = Buffer.from(k), b = Buffer.from(ADMIN_KEY); return !!ADMIN_KEY && a.length === b.length && crypto.timingSafeEqual(a, b); };
function chatApi(req, res) {
  const out = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim().slice(0, 60);
  if (req.method === 'GET') {
    chatSeen.set(ip, Date.now());
    const v = chatBoot + '.' + chatRev, have = (req.url.split('v=')[1] || '').split('&')[0];
    if (have === v) return out(200, { v, same: true, online: chatSeen.size });
    return out(200, { v, online: chatSeen.size, host: isHost(req), msgs: chatMsgs.filter(m => m.reports.size < REPORTS_TO_HIDE).map(m => ({ id: m.id, c: m.c, n: m.n, t: m.t, s: m.s, h: m.h, at: m.at })) });
  }
  if (req.method !== 'POST') return out(405, { error: 'Not allowed' });
  if (!/^application\/json/.test(req.headers['content-type'] || '')) return out(415, { error: 'Bad request' });
  let body = '', big = false;
  req.on('data', d => { body += d; if (body.length > 3000) { big = true; req.destroy(); } });
  req.on('end', () => {
    if (big) return; let m; try { m = JSON.parse(body); } catch (e) { return out(400, { error: 'Bad request' }); }
    if (!m || typeof m !== 'object') return out(400, { error: 'Bad request' });
    const host = isHost(req), r = chatRate.get(ip) || { n: 5 }; chatRate.set(ip, r);
    if (!host && (r.n < 1 || chatAll < 1)) return out(429, { error: 'Slow down a little, then try again.' });
    if (!host) { r.n--; chatAll--; }
    if (m.a === 'report' || m.a === 'delete') {
      const x = chatMsgs.find(q => q.id === m.id); if (!x) return out(200, { ok: true });
      if (m.a === 'delete') { if (!host) return out(403, { error: 'Only the host can delete.' }); chatMsgs = chatMsgs.filter(q => q !== x); }
      else if (!x.h) x.reports.add(ip);
      chatRev++; return out(200, { ok: true });
    }
    const c = CHANNELS.includes(m.c) ? m.c : 'general', t = str(m.t, 300).trim(), s = str(m.s, 12).toLowerCase().replace(/[^a-z0-9_-]/g, '');
    let n = str(m.n, 16).trim() || 'Player';
    if (!t) return out(400, { error: 'Type a message first.' });
    if (!host && /^(admin|host|owner|mod|moderator|developer|star legacy)$/i.test(n)) return out(400, { error: 'That name is reserved. Pick another one.' });
    if (!host && (LINKY.test(t) || LINKY.test(n))) return out(400, { error: 'Links, emails and Discord names are not allowed here.' });
    if (!host && (PHONE.test(t) || PHONE.test(n))) return out(400, { error: 'Please don\'t share phone numbers.' });
    const mask = v => v.replace(BAD, w => '*'.repeat(w.length));
    chatMsgs.push({ id: chatId++, c, n: mask(n), t: mask(t), s: s.length >= 3 ? s : '', h: host ? 1 : 0, at: Date.now(), reports: new Set() });
    const same = chatMsgs.filter(q => q.c === c); if (same.length > CHAT_KEEP) chatMsgs.splice(chatMsgs.indexOf(same[0]), 1);
    chatRev++; out(200, { ok: true });
  });
}
setInterval(() => { chatAll = Math.min(60, chatAll + 5); for (const [k, r] of chatRate) { r.n += 1; if (r.n >= 5) chatRate.delete(k); } const old = Date.now() - 20000; for (const [k, t] of chatSeen) if (t < old) chatSeen.delete(k); }, 5000).unref();

// ---- minimal WebSocket (RFC 6455) ----
function encode(str) {
  const p = Buffer.from(str), n = p.length; let h;
  if (n < 126) h = Buffer.from([0x81, n]);
  else if (n < 65536) { h = Buffer.alloc(4); h[0] = 0x81; h[1] = 126; h.writeUInt16BE(n, 2); }
  else { h = Buffer.alloc(10); h[0] = 0x81; h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); }
  return Buffer.concat([h, p]);
}
const rooms = new Map();   // name -> Set<client>
const dirty = new Set();
let nextId = 1;

server.on('upgrade', (req, socket) => {
  if (req.url.split('?')[0] !== '/ws' || !req.headers['sec-websocket-key']) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  socket.setNoDelay(true);
  const c = { id: 'p' + (nextId++).toString(36) + crypto.randomBytes(2).toString('hex'), socket, rooms: new Set(), pres: new Map(), authed: false, alive: true, tokens: 80, buf: Buffer.alloc(0), frag: null };
  const send = o => { if (!socket.destroyed) socket.write(encode(JSON.stringify(o))); };
  c.send = send;
  send({ t: 'hello', id: c.id });
  socket.on('data', d => {
    c.buf = Buffer.concat([c.buf, d]);
    if (c.buf.length > 70000) return socket.destroy();
    for (;;) {
      const b = c.buf; if (b.length < 2) return;
      const fin = !!(b[0] & 0x80), op = b[0] & 0x0f, masked = !!(b[1] & 0x80); let len = b[1] & 0x7f, off = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (b.length < 10) return; const big = b.readBigUInt64BE(2); if (big > 65536n) return socket.destroy(); len = Number(big); off = 10; }
      if (!masked) return socket.destroy();
      if (b.length < off + 4 + len) return;
      const mask = b.slice(off, off + 4), data = Buffer.from(b.slice(off + 4, off + 4 + len));
      for (let i = 0; i < len; i++) data[i] ^= mask[i & 3];
      c.buf = b.slice(off + 4 + len);
      if (op === 8) { socket.end(); return; }
      if (op === 9) { socket.write(Buffer.concat([Buffer.from([0x8a, data.length & 0x7f]), data.slice(0, 125)])); continue; }
      if (op === 10) { c.alive = true; continue; }
      if (op === 1 || op === 0) {
        c.frag = op === 1 ? data : Buffer.concat([c.frag || Buffer.alloc(0), data]);
        if (c.frag.length > MAX_MSG) return socket.destroy();
        if (fin) { const s = c.frag.toString('utf8'); c.frag = null; handle(c, s); }
      }
    }
  });
  const gone = () => { if (c.dead) return; c.dead = true; for (const r of [...c.rooms]) leave(c, r); };
  socket.on('close', gone); socket.on('error', gone);
});

function join(c, name) {
  if (typeof name !== 'string' || !ROOM_RE.test(name)) return false;
  if (c.rooms.has(name)) return true;
  if (c.rooms.size >= MAX_ROOMS_PER_CLIENT) return false;
  let r = rooms.get(name); if (!r) rooms.set(name, r = new Set());
  if (r.size >= MAX_PER_ROOM) return false;
  r.add(c); c.rooms.add(name); dirty.add(name); return true;
}
function leave(c, name) {
  const r = rooms.get(name); c.rooms.delete(name); c.pres.delete(name);
  if (r) { r.delete(c); if (!r.size) rooms.delete(name); dirty.add(name); }
}
const str = (v, n) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]/g, '').slice(0, n) : '';
const num = (v, lo, hi) => typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null;
function cleanPres(p) {
  const o = {}; if (!p || typeof p !== 'object') return o;
  const x = num(p.x, -1e5, 1e5), z = num(p.z, -1e5, 1e5), y = num(p.y, -100, 500), f = num(p.f, -10, 10), l = num(p.l, 0, 1e9);
  if (x !== null) o.x = x; if (z !== null) o.z = z; if (y !== null) o.y = y; if (f !== null) o.f = f; if (l !== null) o.l = Math.floor(l);
  if (p.m === 1) o.m = 1; if (p.p === 1) o.p = 1;
  const hp = num(p.hp, 0, 100); if (hp !== null) o.hp = Math.round(hp);
  if (p.h && typeof p.h === 'object') { const n = num(p.h.n, 0, 1e9), d = num(p.h.d, 0, 100), to = str(p.h.to, 24); if (n !== null && d !== null && to) o.h = { to, n: Math.floor(n), d: Math.round(d) }; }
  if (p.dk && typeof p.dk === 'object') { const n = num(p.dk.n, 0, 1e9), by = str(p.dk.by, 24); if (n !== null && by) o.dk = { by, n: Math.floor(n) }; }
  if (p.ag && typeof p.ag === 'object') { const n = num(p.ag.n, 0, 1e15), t = num(p.ag.t, 0, 1e15), to = str(p.ag.to, 24), pr = str(p.ag.p, 24); if (n !== null && t !== null && to && pr) o.ag = { to, n: Math.floor(n), t: Math.floor(t), p: pr }; if (o.ag && p.ag.r === 1) o.ag.r = 1; }
  if (p.cm && typeof p.cm === 'object') { const n = num(p.cm.n, 0, 1e12), t = str(p.cm.t, 120); if (n !== null && t) o.cm = { t, n: Math.floor(n) }; }
  // how they look and which moves they have made, so other devices can replay them
  for (const k of ['pc', 'kc', 'jc', 'dc', 'sc']) { const n = num(p[k], 0, 1e9); if (n) o[k] = Math.floor(n); }
  for (const k of ['ph', 'jk', 'zb', 'iv', 'si', 'gr']) { const n = num(p[k], 0, 3); if (n || k === 'gr') o[k] = Math.floor(n || 0); }
  for (const k of ['g', 'fm', 'fe', 'sk']) { const t = typeof p[k] === 'string' ? p[k].slice(0, k === 'g' ? 36 : 10) : ''; if (/^[a-z0-9]+$/.test(t)) o[k] = t; }
  const a = str(p.a, 12); if (a) o.a = a; const nm = str(p.nm, 16).trim(); if (nm) o.nm = nm;
  return o;
}
function handle(c, s) {
  if ((c.tokens -= 1) < 0) { if (c.tokens < -200) c.socket.destroy(); return; }
  let m; try { m = JSON.parse(s); } catch (e) { return; }
  if (!m || typeof m !== 'object') return;
  if (m.t === 'join') { if (!join(c, m.room)) c.send({ t: 'denied', room: String(m.room).slice(0, 48) }); }
  else if (m.t === 'leave') { if (c.last) c.last.delete(m.room); if (c.rooms.has(m.room)) leave(c, m.room); }
  else if (m.t === 'pres') { if (c.rooms.has(m.room)) { const n = cleanPres(m.p), j = JSON.stringify(n), b = c.last || (c.last = new Map()); if (b.get(m.room) !== j) { b.set(m.room, j); c.pres.set(m.room, n); dirty.add(m.room); } } }
  else if (m.t === 'auth') { c.authed = !!ADMIN_KEY && typeof m.key === 'string' && m.key.length === ADMIN_KEY.length && crypto.timingSafeEqual(Buffer.from(m.key), Buffer.from(ADMIN_KEY)); c.send({ t: 'auth', ok: c.authed }); }
  else if (m.t === 'emit') {
    if (m.topic !== 'summon' || !c.authed || !c.rooms.has(m.room)) return;           // only the host may summon
    const code = str(m.data && m.data.code, 12).toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (code.length < 3) return;
    for (const o of rooms.get(m.room) || []) o.send({ t: 'msg', room: m.room, topic: 'summon', data: { code }, from: c.id });
  }
}
setInterval(() => {
  for (const name of dirty) {
    const r = rooms.get(name); if (!r) continue;
    const list = []; for (const c of r) list.push([c.id, c.pres.get(name) || {}]);
    const msg = encode(JSON.stringify({ t: 'peers', room: name, list }));
    for (const c of r) if (!c.socket.destroyed) c.socket.write(msg);
  }
  dirty.clear();
}, 66);
setInterval(() => { for (const r of rooms.values()) for (const c of r) c.tokens = Math.min(80, c.tokens + 40); }, 500);
setInterval(() => { // heartbeat
  for (const r of rooms.values()) for (const c of r) { if (!c.alive) { c.socket.destroy(); continue; } c.alive = false; c.socket.write(Buffer.from([0x89, 0])); }
}, 25000);
server.listen(PORT, () => console.log('Star Legacy running on port ' + PORT + (ADMIN_KEY ? ' (host key set)' : ' (no ADMIN_KEY: nobody is host)')));
