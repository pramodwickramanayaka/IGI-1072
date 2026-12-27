// Stand-in for Firebase and Cloudflare, so the whole app can be tested on one PC without touching the live project.
// It serves the interface, speaks the Realtime Database protocol with the real rules, and runs the real Worker.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { WebSocketServer } = require('ws');
const targaryen = require('targaryen');
const ROOT = path.join(__dirname, '..'), UI = path.join(ROOT, 'ui');
const PORT = +process.argv[2] || 9333;
const rules = JSON.parse(fs.readFileSync(process.env.RULES || path.join(ROOT, 'database.rules.json')));
let db = targaryen.database(rules, {}, Date.now());
const conns = new Set(), log = { denied: [], writes: 0, bytes: 0 };
let block = false, shift = 0; // an outage, and a clock change
const now = () => Date.now() + shift;

// ---- sign-in, with tokens signed the way Google signs them ------------------------------------
const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...pair.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const users = new Map(), mails = [];
let count = 0;
function token(uid) {
  const u = users.get(uid), t = Math.floor(Date.now() / 1000), kind = u.email ? 'password' : 'anonymous';
  const body = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({ iss: 'https://securetoken.google.com/igi-1072', aud: 'igi-1072', user_id: uid, sub: uid, ...(u.email ? { email: u.email, email_verified: false } : { provider_id: 'anonymous' }), iat: t, exp: t + 3600, auth_time: t, firebase: { sign_in_provider: kind, identities: {} } })}`;
  return `${body}.${crypto.sign('sha256', Buffer.from(body), pair.privateKey).toString('base64url')}`;
}
const uidOf = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url')).user_id;
const add = (u) => { const uid = `u${String(++count).padStart(3, '0')}${Math.random().toString(36).slice(2, 10)}`; users.set(uid, u); return uid; };
const signed = (uid) => ({ kind: 'x', idToken: token(uid), refreshToken: `${uid}~${users.get(uid).pw || ''}`, expiresIn: '3600', localId: uid, ...(users.get(uid).email && { email: users.get(uid).email }) });
const fail = (message) => ({ error: { code: 400, message, errors: [{ message }] } });
function identity(what, b) {
  const known = [...users].find(([, u]) => u.email && u.email === String(b.email || '').toLowerCase());
  if (what === 'signUp') {
    if (!b.email) return signed(add({}));
    if (known) return fail('EMAIL_EXISTS');
    if (b.password.length < 6) return fail('WEAK_PASSWORD : Password should be at least 6 characters');
    return signed(add({ email: b.email.toLowerCase(), pw: b.password }));
  }
  if (what === 'signInWithPassword') return known && known[1].pw === b.password ? { ...signed(known[0]), registered: true } : fail('INVALID_LOGIN_CREDENTIALS');
  if (what === 'sendOobCode') { if (known) mails.push(b.email); return { email: b.email }; }
  const uid = b.idToken && uidOf(b.idToken);
  if (!users.has(uid)) return fail('USER_NOT_FOUND');
  if (what === 'lookup') return { users: [{ localId: uid, email: users.get(uid).email, providerUserInfo: users.get(uid).email ? [{ providerId: 'password', email: users.get(uid).email }] : [], createdAt: '1', lastLoginAt: '1' }] };
  if (what === 'delete') { users.delete(uid); return { kind: 'x' }; }
  return fail('OPERATION_NOT_ALLOWED');
}

// ---- the Worker, with its calls to Google, Firebase and Cloudflare answered here --------------
const realFetch = globalThis.fetch;
const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
globalThis.fetch = async (url, o = {}) => {
  url = String(url);
  if (url.includes('service_accounts/v1/jwk')) return json({ keys: [jwk] });
  if (url.includes('identitytoolkit')) { const r = identity(/accounts:(\w+)/.exec(url)[1], JSON.parse(o.body)); return json(r, r.error ? 400 : 200); }
  if (url.includes('firebasedatabase.app/')) { const p = new URL(url).pathname.replace(/\.json$/, ''); return db.with({ auth: null, now: now() }).read(p).allowed ? json(at(p)) : json({ error: 'Permission denied' }, 401); }
  if (url.includes('rtc.live.cloudflare.com')) return json({ iceServers: [{ urls: ['turn:127.0.0.1:3478?transport=udp'], username: 'u', credential: 'p' }] }, 201);
  return realFetch(url, o);
};
const env = { TURN_KEY_ID: 'test', TURN_KEY_SECRET: 'only-for-tests' };
let worker = null;
import(`data:text/javascript;base64,${fs.readFileSync(path.join(ROOT, 'relay/worker.js')).toString('base64')}`).then((m) => { worker = m.default; });

const mime = { html: 'text/html', js: 'text/javascript', css: 'text/css', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml', webp: 'image/webp', ogg: 'audio/ogg', wasm: 'application/wasm' };
const CSP = JSON.parse(fs.readFileSync(path.join(ROOT, 'src-tauri/tauri.conf.json'))).app.security.csp.replace('connect-src ', 'connect-src http://127.0.0.1:* ws://127.0.0.1:* ');
const srv = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  r.setHeader('Access-Control-Allow-Origin', '*'); r.setHeader('Access-Control-Allow-Headers', '*');
  if (q.method === 'OPTIONS') return r.end();
  let body = ''; q.on('data', (d) => { body += d; }); q.on('end', async () => {
    const send = (o, c = 200) => { r.writeHead(c, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
    if (u.pathname.startsWith('/worker')) {
      const a = await worker.fetch(new Request(`https://w.test${u.pathname.slice(7) || '/'}`, { method: q.method, headers: { authorization: q.headers.authorization || '' }, body: q.method === 'POST' ? body : undefined }), env);
      r.writeHead(a.status, { 'content-type': a.headers.get('content-type') }); return r.end(await a.text());
    }
    if (u.pathname.includes('/accounts:')) { const o = identity(/accounts:(\w+)/.exec(u.pathname)[1], JSON.parse(body)); return send(o, o.error ? 400 : 200); }
    if (u.pathname.includes('/v1/token')) {
      const [uid, pw] = new URLSearchParams(body).get('refresh_token').split('~');
      if (!users.has(uid) || (users.get(uid).pw || '') !== pw) return send(fail('TOKEN_EXPIRED'), 400);
      return send({ access_token: token(uid), id_token: token(uid), refresh_token: `${uid}~${pw}`, expires_in: '3600', user_id: uid, token_type: 'Bearer', project_id: 'x' });
    }
    if (u.pathname === '/_state') return send({ data: db.root.$value() ?? null, log, conns: conns.size, users: [...users].map(([uid, x]) => ({ uid, email: x.email })), mails });
    if (u.pathname === '/_block') { block = u.searchParams.get('on') === '1'; if (block) conns.forEach((c) => c.ws.terminate()); return send({ block }); }
    if (u.pathname === '/_set') { const { p, v } = JSON.parse(body); force(p, v); return send({ ok: 1 }); }
    if (u.pathname === '/_now') { shift = +u.searchParams.get('ms'); return send({ shift }); }
    const old = u.pathname.startsWith('/old/') && process.env.OLD_UI, file = old ? u.pathname.slice(4) : u.pathname, dir = old || UI;
    const f = path.join(dir, file === '/' ? 'index.html' : file);
    if (!f.startsWith(dir) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
    let data = fs.readFileSync(f);
    if (file === '/js/config.js' && !process.env.LIVE) {
      data = String(data).replace('emulator: null', `emulator: { auth: 'http://127.0.0.1:${PORT}', host: '127.0.0.1', port: ${PORT} }`)
        .replace(/stun: \[.*\]/, "stun: ['stun:127.0.0.1:3479']").replace(/server: '.*'/, `server: 'http://127.0.0.1:${PORT}/worker'`);
    }
    r.writeHead(200, { 'content-type': mime[f.split('.').pop()] || 'text/plain', 'Content-Security-Policy': CSP, 'cache-control': 'no-store' }); r.end(data);
  });
});

// ---- the database ------------------------------------------------------------------------------
const norm = (p) => '/' + p.split('/').filter(Boolean).join('/');
const at = (p) => { let v = db.root.$value() ?? null; for (const k of p.split('/').filter(Boolean)) v = v?.[k] ?? null; return v; };
function real(v, t, p) { // server values: the time, and adding to a number
  if (!v || typeof v !== 'object') return v;
  if (v['.sv'] === 'timestamp') return t;
  if (v['.sv']?.increment != null) return (+at(p) || 0) + v['.sv'].increment;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, real(x, t, `${p}/${k}`)]));
}
const settle = (r, t) => { db = targaryen.database(rules, r.newDatabase.root.$value() ?? null, t); };
function force(p, v) {
  const t = now();
  settle(targaryen.database({ rules: { '.read': true, '.write': true } }, db.root.$value() ?? null, t).as({ uid: 'admin' }).write(norm(p), v, undefined, t), t);
  fan(norm(p));
}
function write(auth, p, raw, dry) {
  const t = now(), r = db.with({ auth, now: t, debug: true }).write(norm(p), real(raw, t, p), undefined, t);
  if (!r.allowed) return r.info || 'denied';
  if (!dry) { settle(r, t); log.writes++; fan(norm(p)); }
  return null;
}
function patch(auth, p, changes) {
  const t = now(), v = Object.fromEntries(Object.entries(changes).map(([k, x]) => [k, real(x, t, `${p}/${k}`)]));
  const r = db.with({ auth, now: t, debug: true }).update(p, v, t);
  if (!r.allowed) return r.info || 'denied';
  settle(r, t); log.writes++;
  for (const k of Object.keys(v)) fan(norm(`${p}/${k}`));
  return null;
}
function fan(p) { for (const c of conns) for (const l of c.listens) if (p === l || p.startsWith(l === '/' ? l : `${l}/`) || l.startsWith(`${p}/`)) c.data(l.length > p.length ? l : p); }

new WebSocketServer({ server: srv }).on('connection', (ws) => {
  if (block) return ws.terminate();
  const send = (o) => { const s = JSON.stringify(o); log.bytes += s.length; if (s.length <= 16384) return ws.send(s); const n = Math.ceil(s.length / 16384); ws.send(String(n)); for (let i = 0; i < n; i++) ws.send(s.slice(i * 16384, (i + 1) * 16384)); };
  const c = { ws, auth: null, listens: new Set(), od: new Map(), data(p) { send({ t: 'd', d: { a: 'd', b: { p: p.slice(1), d: at(p) } } }); } };
  conns.add(c);
  send({ t: 'c', d: { t: 'h', d: { ts: now(), v: '5', h: `127.0.0.1:${PORT}`, s: 'sess' } } });
  let parts = 0, buf = '';
  ws.on('message', (m) => {
    m = String(m); log.bytes += m.length;
    if (parts) { buf += m; if (--parts) return; m = buf; buf = ''; } else if (m === '0') return; else if (/^\d+$/.test(m)) { parts = +m; return; }
    const { t, d } = JSON.parse(m); if (t !== 'd') return;
    const ok = (x = '') => send({ t: 'd', d: { r: d.r, b: { s: 'ok', d: x } } });
    const no = (why, op) => { log.denied.push({ op, p: d.b.p, uid: c.auth?.uid, why: String(why).slice(0, 1500) }); send({ t: 'd', d: { r: d.r, b: { s: 'permission_denied', d: 'Permission denied' } } }); };
    const p = d.b?.p != null ? norm(d.b.p) : null;
    const canRead = () => db.with({ auth: c.auth, now: now(), debug: true }).read(p).allowed;
    const done = (e) => (e ? no(e, d.a) : ok());
    switch (d.a) {
      case 'auth': { const k = JSON.parse(Buffer.from(d.b.cred.split('.')[1], 'base64url')); c.auth = { uid: k.user_id, token: k }; return ok({ auth: c.auth }); }
      case 'unauth': c.auth = null; return ok();
      case 'q': if (!canRead()) return no('read', 'q'); c.listens.add(p); c.data(p); return ok({});
      case 'n': c.listens.delete(p); return ok();
      case 'g': if (!canRead()) return no('read', 'g'); return ok(at(p));
      case 'p': return done(write(c.auth, p, d.b.d));
      case 'm': return done(patch(c.auth, p, d.b.d));
      case 'o': { const e = write(c.auth, p, d.b.d, true); if (!e) c.od.set(p, d.b.d); return done(e); }
      case 'oc': c.od.delete(p); return ok();
      default: return ok();
    }
  });
  ws.on('close', () => { conns.delete(c); setTimeout(() => { for (const [p, v] of c.od) write(c.auth, p, v); }, 300); });
  ws.on('error', () => {});
});
srv.listen(PORT, () => console.log('test server on', PORT));
