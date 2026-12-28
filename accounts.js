// Player accounts for Star Legacy. No npm packages: includes a small Postgres client.
// Switched on by the DATABASE_URL environment variable (a Postgres connection link, e.g. from neon.com).
const net = require('net'), tls = require('tls'), crypto = require('crypto');

// ---------- small Postgres client: one connection, one query at a time, closes when idle so a free database can sleep ----------
class Pg {
  constructor(link) {
    const u = new URL(link); this.host = u.hostname; this.port = +u.port || 5432; this.user = decodeURIComponent(u.username); this.pass = decodeURIComponent(u.password); this.db = decodeURIComponent(u.pathname.slice(1)) || this.user;
    const m = u.searchParams.get('sslmode'); this.ssl = m ? m !== 'disable' : (/\./.test(this.host) && !/^127\./.test(this.host));
    this.s = null; this.chain = Promise.resolve(); this.idle = null; this.waiting = 0;
  }
  query(sql, args) { if (this.waiting > 200) return Promise.reject(new Error('busy')); this.waiting++; const p = this.chain.then(() => this._run(sql, args || [])).finally(() => { this.waiting--; }); this.chain = p.catch(() => {}); return p; }
  async _run(sql, args) {
    clearTimeout(this.idle);
    if (!this.s) await this._connect();
    const cs = t => Buffer.concat([Buffer.from(t, 'utf8'), Buffer.from([0])]), i16 = n => { const b = Buffer.alloc(2); b.writeInt16BE(n); return b; }, i32 = n => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
    const vals = args.map(a => { if (a === null || a === undefined) return i32(-1); const b = Buffer.from(String(a), 'utf8'); return Buffer.concat([i32(b.length), b]); });
    const out = Buffer.concat([this._m('P', cs(''), cs(sql), i16(0)), this._m('B', cs(''), cs(''), i16(0), i16(args.length), ...vals, i16(0)), this._m('D', Buffer.from('P'), cs('')), this._m('E', cs(''), i32(0)), this._m('S')]);
    let cols = [], rows = [], err = null, count = 0;
    try {
      await this._talk(out, (t, b) => {
        if (t === 'T') { cols = []; let o = 2; for (let n = b.readInt16BE(0); n > 0; n--) { const e = b.indexOf(0, o); cols.push(b.toString('utf8', o, e)); o = e + 19; } }
        else if (t === 'D') { const r = {}; let o = 2; for (let i = 0, n = b.readInt16BE(0); i < n; i++) { const l = b.readInt32BE(o); o += 4; if (l < 0) r[cols[i]] = null; else { r[cols[i]] = b.toString('utf8', o, o + l); o += l; } } rows.push(r); }
        else if (t === 'C') count = parseInt(b.toString('utf8', 0, b.length - 1).split(' ').pop()) || 0;
        else if (t === 'E') err = this._err(b);
        else if (t === 'Z') return true;
      });
    } finally { this.idle = setTimeout(() => this._drop(), 30000); if (this.idle.unref) this.idle.unref(); }
    if (err) throw err; rows.count = count; return rows;
  }
  _m(t, ...p) { const b = Buffer.concat(p), h = Buffer.alloc(5); h.write(t, 0); h.writeInt32BE(b.length + 4, 1); return Buffer.concat([h, b]); }
  _err(b) { const f = {}; let o = 0; while (b[o]) { const k = String.fromCharCode(b[o]), e = b.indexOf(0, o + 1); f[k] = b.toString('utf8', o + 1, e); o = e + 1; } const e = new Error('db: ' + (f.M || 'error')); e.code = f.C; return e; }
  _drop() { clearTimeout(this.idle); const s = this.s; this.s = null; if (s) { try { s.end(this._m('X')); s.destroySoon && s.destroySoon(); } catch (e) {} } }
  // send bytes, feed every reply to fn until it returns true
  _talk(bytes, fn) {
    return new Promise((ok, no) => {
      const s = this.s; let done = false;
      const end = e => { if (done) return; done = true; clearTimeout(tm); s.removeListener('data', data); s.removeListener('close', gone); if (e) { this.s = null; s.destroy(); no(e); } else ok(); };
      const tm = setTimeout(() => end(new Error('db timeout')), 15000), gone = () => end(new Error('db connection lost'));
      const data = d => { s.buf = s.buf.length ? Buffer.concat([s.buf, d]) : d; try { while (!done && s.buf.length >= 5) { const l = s.buf.readInt32BE(1); if (s.buf.length < l + 1) break; const t = String.fromCharCode(s.buf[0]), b = s.buf.subarray(5, l + 1); s.buf = s.buf.subarray(l + 1); if (fn(t, b)) end(); } } catch (e) { end(e); } };
      s.on('data', data); s.on('close', gone); if (bytes) s.write(bytes);
    });
  }
  async _connect() {
    const raw = await new Promise((ok, no) => { const s = net.connect(this.port, this.host); const t = setTimeout(() => { s.destroy(); no(new Error('db connect timeout')); }, 12000); s.once('connect', () => { clearTimeout(t); ok(s); }); s.once('error', e => { clearTimeout(t); no(e); }); });
    raw.on('error', () => {}); let s = raw;
    if (this.ssl) {
      const yes = await new Promise((ok, no) => { raw.once('data', d => ok(d[0] === 83)); raw.once('close', () => no(new Error('db closed'))); const b = Buffer.alloc(8); b.writeInt32BE(8, 0); b.writeInt32BE(80877103, 4); raw.write(b); });
      if (!yes) { raw.destroy(); throw new Error('db refused encryption'); }
      s = await new Promise((ok, no) => { const t = tls.connect({ socket: raw, servername: this.host }, () => ok(t)); t.once('error', no); }); s.on('error', () => {});
    }
    s.buf = Buffer.alloc(0); s.setKeepAlive && s.setKeepAlive(true); this.s = s; s.on('close', () => { if (this.s === s) this.s = null; });
    const kv = Buffer.from(['user', this.user, 'database', this.db, 'client_encoding', 'UTF8', '', ''].join('\0'), 'utf8'), h = Buffer.alloc(8); h.writeInt32BE(kv.length + 8, 0); h.writeInt32BE(196608, 4);
    const nonce = crypto.randomBytes(18).toString('base64'); let first = 'n=,r=' + nonce, sig = '', fail = null;
    await this._talk(Buffer.concat([h, kv]), (t, b) => {
      if (t === 'E') throw this._err(b); if (t === 'Z') return true; if (t !== 'R') return;
      const k = b.readInt32BE(0);
      if (k === 0) return;
      if (k === 10) { if (!b.toString('utf8', 4).split('\0').includes('SCRAM-SHA-256')) throw new Error('db sign-in type not supported'); const c = Buffer.from('n,,' + first), l = Buffer.alloc(4); l.writeInt32BE(c.length); s.write(this._m('p', Buffer.from('SCRAM-SHA-256\0'), l, c)); return; }
      if (k === 11) {
        const sf = b.toString('utf8', 4), a = Object.fromEntries(sf.split(',').map(x => [x[0], x.slice(2)])); if (!a.r.startsWith(nonce)) throw new Error('db sign-in failed');
        const hm = (key, v) => crypto.createHmac('sha256', key).update(v).digest(), salted = crypto.pbkdf2Sync(this.pass, Buffer.from(a.s, 'base64'), +a.i, 32, 'sha256'), ck = hm(salted, 'Client Key'), sk = crypto.createHash('sha256').update(ck).digest();
        const fin = 'c=biws,r=' + a.r, auth = first + ',' + sf + ',' + fin, cs = hm(sk, auth), proof = Buffer.from(ck.map((x, i) => x ^ cs[i])).toString('base64'); sig = hm(hm(salted, 'Server Key'), auth).toString('base64');
        s.write(this._m('p', Buffer.from(fin + ',p=' + proof))); return;
      }
      if (k === 12) { if (b.toString('utf8', 4) !== 'v=' + sig) throw new Error('db could not prove itself'); return; }
      throw new Error('db sign-in type not supported');
    });
  }
}

// ---------- accounts ----------
const DAY = 86400, KEEP_DAYS = 90, MAX_SAVE = 24000;
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
let hashing = 0;
const scrypt = (pw, salt) => new Promise((ok, no) => crypto.scrypt(pw, salt, 32, { N: 16384, r: 8, p: 1 }, (e, k) => e ? no(e) : ok(k)));
async function makeHash(pw) { const s = crypto.randomBytes(16); return s.toString('hex') + ':' + (await scrypt(pw, s)).toString('hex'); }
async function checkHash(pw, h) { const [s, k] = String(h || '00:' + '0'.repeat(64)).split(':'); const g = await scrypt(pw, Buffer.from(s, 'hex')); return crypto.timingSafeEqual(g, Buffer.from(k, 'hex')) && !!h; }
const recCode = () => { const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let s = ''; for (let i = 0; i < 16; i++) s += (i && i % 4 === 0 ? '-' : '') + A[crypto.randomInt(A.length)]; return s; };
const cleanRec = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 40);

module.exports = function accounts({ link, badWord }) {
  let db = null; try { if (link) db = new Pg(link); } catch (e) { console.log('Accounts are off: DATABASE_URL is not a valid link'); }
  let ready = null;
  const init = () => ready || (ready = (async () => {
    await db.query('CREATE TABLE IF NOT EXISTS sl_accounts (id bigserial PRIMARY KEY, name text NOT NULL, key text NOT NULL UNIQUE, pw text NOT NULL, rec text NOT NULL, data text NOT NULL DEFAULT \'{}\', rev int NOT NULL DEFAULT 0, created timestamptz NOT NULL DEFAULT now(), seen timestamptz NOT NULL DEFAULT now())');
    await db.query('CREATE TABLE IF NOT EXISTS sl_sessions (token text PRIMARY KEY, acct bigint NOT NULL REFERENCES sl_accounts(id) ON DELETE CASCADE, seen timestamptz NOT NULL DEFAULT now())');
    await db.query('CREATE INDEX IF NOT EXISTS sl_sessions_acct ON sl_sessions(acct)');
    await db.query("DELETE FROM sl_sessions WHERE seen < now() - interval '" + KEEP_DAYS + " days'");
  })().catch(e => { ready = null; throw e; }));
  // tries allowed per window, kept in memory
  const buckets = new Map();
  const spend = (k, max, sec) => { const n = Date.now(); let b = buckets.get(k); if (!b || b.end < n) { if (buckets.size > 5000) for (const [q, v] of buckets) if (v.end < n) buckets.delete(q); b = { n: 0, end: n + sec * 1000 }; buckets.set(k, b); } return ++b.n <= max; };
  const cookie = (v, age) => 'slsid=' + v + '; Path=/api/account; HttpOnly; Secure; SameSite=Strict; Max-Age=' + age;
  const nameErr = n => !/^[A-Za-z0-9_-]{3,16}$/.test(n) ? 'Usernames are 3 to 16 letters, numbers, - or _.' : /^(admin|host|owner|mod|moderator|developer|star-?_?legacy|player)$/i.test(n) || badWord(n) ? 'Please pick a different username.' : '';
  const passErr = (p, n) => typeof p !== 'string' || p.length < 8 ? 'Use at least 8 characters for the password.' : p.length > 100 ? 'That password is too long.' : p.toLowerCase() === String(n).toLowerCase() || /^(.)\1+$/.test(p) || /^(12345678\d*|password\d*|qwertyui.*)$/i.test(p) ? 'That password is too easy to guess.' : '';
  const saveOk = d => { if (!d || typeof d !== 'object' || Array.isArray(d)) return null; const o = {}; let n = 0; for (const k of Object.keys(d)) { if (!/^wi-[a-z0-9]{1,16}$/.test(k) || /^wi-(admin|admpw|acct|guest|srv|name|fx|chathide)$/.test(k) || typeof d[k] !== 'string') continue; if (++n > 60) return null; o[k] = d[k]; } const s = JSON.stringify(o); return s.length <= MAX_SAVE ? s : null; };

  return async function handle(req, res) {
    const out = (code, o, ck) => { const h = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }; if (ck) h['Set-Cookie'] = ck; res.writeHead(code, h); res.end(JSON.stringify(o)); };
    if (!db) return out(200, { off: true });
    if (req.method !== 'POST') return out(405, { error: 'Not allowed' });
    if (!/^application\/json/.test(req.headers['content-type'] || '')) return out(415, { error: 'Bad request' });
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim().slice(0, 60);
    let m;
    try { m = await new Promise((ok, no) => { let b = '', dead = false; req.setEncoding('utf8'); req.on('data', d => { if (dead) return; b += d; if (b.length > MAX_SAVE * 2) { dead = true; no(new Error('big')); } }); req.on('end', () => { try { ok(JSON.parse(b)); } catch (e) { no(e); } }); req.on('error', no); }); } catch (e) { return out(400, { error: 'Bad request' }); }
    if (!m || typeof m !== 'object') return out(400, { error: 'Bad request' });
    if (!spend('all:' + ip, 240, 60)) return out(429, { error: 'Too many requests. Wait a minute.' });
    const heavy = async f => { if (hashing >= 4) { const e = new Error('busy'); e.busy = 1; throw e; } hashing++; try { return await f(); } finally { hashing--; } };
    const tok = (/(?:^|;\s*)slsid=([a-f0-9]{64})/.exec(req.headers.cookie || '') || [])[1];
    const start = async id => { const t = crypto.randomBytes(32).toString('hex'); await db.query('INSERT INTO sl_sessions(token,acct) VALUES($1,$2)', [sha(t), id]); return cookie(t, KEEP_DAYS * DAY); };
    const slow = () => out(429, { error: 'Too many tries. Wait 15 minutes and try again.' });
    try {
      await init();
      const u = typeof m.u === 'string' ? m.u.trim() : '', key = u.toLowerCase(), pw = typeof m.p === 'string' ? m.p.slice(0, 200) : '';
      if (m.a === 'signup') {
        const e = nameErr(u) || passErr(m.p, u); if (e) return out(400, { error: e });
        if ((await db.query('SELECT 1 FROM sl_accounts WHERE key=$1', [key])).length) return spend('look:' + ip, 40, 900) ? out(409, { error: 'That username is taken. Try another one.' }) : slow();
        if (!spend('new:' + ip, 6, 3600)) return out(429, { error: 'Too many new accounts from here. Try again in an hour.' });
        const data = saveOk(m.data || {}); if (!data) return out(400, { error: 'Your progress could not be saved, so the account was not made.' });
        const rec = recCode(), [h, r] = await heavy(async () => [await makeHash(pw), await makeHash(cleanRec(rec))]);
        const row = (await db.query('INSERT INTO sl_accounts(name,key,pw,rec,data,rev) VALUES($1,$2,$3,$4,$5,1) ON CONFLICT (key) DO NOTHING RETURNING id', [u, key, h, r, data]))[0];
        if (!row) return out(409, { error: 'That username is taken. Try another one.' });
        return out(200, { ok: true, u, rev: 1, recovery: rec }, await start(row.id));
      }
      if (m.a === 'login') {
        if (!spend('in:' + ip, 20, 900) || !spend('acct:' + key.slice(0, 20), 10, 900)) return slow();
        const row = (await db.query('SELECT id,name,pw,data,rev FROM sl_accounts WHERE key=$1', [key.slice(0, 20)]))[0], ok = await heavy(() => checkHash(pw, row && row.pw));
        if (!ok) return out(401, { error: 'Wrong username or password.' });
        buckets.delete('acct:' + key); return out(200, { ok: true, u: row.name, rev: +row.rev, data: JSON.parse(row.data) }, await start(row.id));
      }
      if (m.a === 'recover') {
        if (!spend('in:' + ip, 20, 900) || !spend('rec:' + key.slice(0, 20), 6, 900)) return slow();
        const e = passErr(m.p, u); if (e) return out(400, { error: e });
        const row = (await db.query('SELECT id,name,rec,data,rev FROM sl_accounts WHERE key=$1', [key.slice(0, 20)]))[0], ok = await heavy(() => checkHash(cleanRec(m.r), row && row.rec));
        if (!ok) return out(401, { error: 'Wrong username or recovery code.' });
        const rec = recCode(), [h, r] = await heavy(async () => [await makeHash(pw), await makeHash(cleanRec(rec))]);
        await db.query('UPDATE sl_accounts SET pw=$2,rec=$3 WHERE id=$1', [row.id, h, r]); await db.query('DELETE FROM sl_sessions WHERE acct=$1', [row.id]);
        buckets.delete('acct:' + key); return out(200, { ok: true, u: row.name, rev: +row.rev, data: JSON.parse(row.data), recovery: rec }, await start(row.id));
      }
      // everything below needs you to be signed in
      const me = tok && (await db.query('SELECT a.id,a.name,a.pw,a.rev,s.seen < now() - interval \'1 day\' AS old FROM sl_sessions s JOIN sl_accounts a ON a.id=s.acct WHERE s.token=$1 AND s.seen > now() - interval \'' + KEEP_DAYS + ' days\'', [sha(tok)]))[0];
      if (!me) return m.a === 'logout' ? out(200, { ok: true }, cookie('', 0)) : out(401, { error: 'Please sign in again.', signedOut: true });
      if (m.a === 'me') {
        let ck; if (me.old === 't') { await db.query('UPDATE sl_sessions SET seen=now() WHERE token=$1', [sha(tok)]); await db.query('UPDATE sl_accounts SET seen=now() WHERE id=$1', [me.id]); ck = cookie(tok, KEEP_DAYS * DAY); }
        if (+m.rev === +me.rev && String(m.u || '') === me.name) return out(200, { ok: true, u: me.name, rev: +me.rev }, ck);
        return out(200, { ok: true, u: me.name, rev: +me.rev, data: JSON.parse((await db.query('SELECT data FROM sl_accounts WHERE id=$1', [me.id]))[0].data) }, ck);
      }
      if (m.a === 'save') {
        const d = saveOk(m.data); if (!d) return out(400, { error: 'That save could not be stored.' });
        const r = (await db.query('UPDATE sl_accounts SET data=$3,rev=rev+1 WHERE id=$1 AND rev=$2 RETURNING rev', [me.id, Math.max(0, parseInt(m.rev) || 0), d]))[0];
        return r ? out(200, { ok: true, rev: +r.rev }) : out(409, { error: 'This account was used on another device.', newer: true });
      }
      if (m.a === 'logout') { await db.query('DELETE FROM sl_sessions WHERE token=$1', [sha(tok)]); return out(200, { ok: true }, cookie('', 0)); }
      if (m.a === 'password' || m.a === 'delete') {
        if (!spend('own:' + me.id, 10, 900)) return slow();
        if (!await heavy(() => checkHash(pw, me.pw))) return out(401, { error: 'That password is wrong.' });
        if (m.a === 'delete') { await db.query('DELETE FROM sl_accounts WHERE id=$1', [me.id]); return out(200, { ok: true }, cookie('', 0)); }
        const e = passErr(m.n, me.name); if (e) return out(400, { error: e });
        const h = await heavy(() => makeHash(m.n)); await db.query('UPDATE sl_accounts SET pw=$2 WHERE id=$1', [me.id, h]); await db.query('DELETE FROM sl_sessions WHERE acct=$1 AND token<>$2', [me.id, sha(tok)]);
        return out(200, { ok: true });
      }
      return out(400, { error: 'Bad request' });
    } catch (e) { if (!e.busy) console.log('accounts: ' + e.message); if (!res.headersSent) out(503, { error: 'Accounts are busy right now. Try again in a moment.' }); }
  };
};
