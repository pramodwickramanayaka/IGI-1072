// IGI 1072 server helper. Settings needed: TURN_KEY_ID and TURN_KEY_SECRET.
//   POST /        relay keys for a voice room (any signed-in player)
//   POST /box     locks the signed-in player's own email, ready to be stored next to the username
//   POST /signin  { user, password }  gives the email back only when the password is right
//   POST /reset   { user }            asks Firebase to email a new-password link
const PROJECT = 'igi-1072';
const API_KEY = 'AIzaSyDGF0eS5sCs57Zcf2YdvYjN4SJKLaNwLic'; // public: it only names the Firebase project
const DB = 'https://igi-1072-default-rtdb.asia-southeast1.firebasedatabase.app';
const KEYS = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const AUTH = 'https://identitytoolkit.googleapis.com/v1/accounts:';
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' };

const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const text64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b)));
const read = (s) => JSON.parse(new TextDecoder().decode(bytes(s)));
const utf8 = (s) => new TextEncoder().encode(s);

// Accepts only a current sign-in from the IGI 1072 Firebase project.
async function checkToken(token, now = Date.now() / 1000) {
  const [h, p, s] = String(token).split('.');
  if (!h || !p || !s) return null;
  const head = read(h), claims = read(p);
  if (head.alg !== 'RS256' || claims.aud !== PROJECT || claims.iss !== 'https://securetoken.google.com/' + PROJECT) return null;
  if (!claims.sub || claims.exp < now || claims.iat > now + 60) return null;
  const { keys } = await (await fetch(KEYS, { cf: { cacheTtl: 3600, cacheEverything: true } })).json();
  const jwk = keys.find((k) => k.kid === head.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const good = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, bytes(s), utf8(h + '.' + p));
  return good ? claims : null;
}

// ---- emails, locked with a key made from this Worker's own secret and tied to one player ------
async function mailKey(env) {
  const base = await crypto.subtle.importKey('raw', utf8(env.MAIL_KEY || env.TURN_KEY_SECRET), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: utf8('igi-1072'), info: utf8('email box v1') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function lock(env, uid, email) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(uid) }, await mailKey(env), utf8(email));
  return text64(iv) + '.' + text64(body);
}
async function unlock(env, uid, box) {
  const [iv, body] = String(box).split('.');
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(iv), additionalData: utf8(uid) }, await mailKey(env), bytes(body)));
}
async function emailOf(env, user) {
  const name = String(user || '').trim().toLowerCase();
  if (!/^[a-z0-9_]{3,16}$/.test(name)) return null;
  const r = await fetch(DB + '/usernames/' + name + '.json');
  const row = r.ok ? await r.json() : null;
  return row?.uid && row.box ? unlock(env, row.uid, row.box) : null;
}

const google = (what, body) => fetch(AUTH + what + '?key=' + API_KEY, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const WRONG = () => reply({ error: 'wrong' }, 403);

async function signIn(env, { user, password }) {
  if (typeof password !== 'string' || !password || password.length > 200) return WRONG();
  const email = await emailOf(env, user);
  if (!email) return WRONG();
  const r = await google('signInWithPassword', { email, password, returnSecureToken: true });
  if (r.ok) return reply({ email });
  const why = (await r.json().catch(() => ({})))?.error?.message || '';
  return why.startsWith('TOO_MANY') ? reply({ error: 'busy' }, 429) : WRONG();
}

async function reset(env, { user }) {
  const email = await emailOf(env, user);
  if (email) await google('sendOobCode', { requestType: 'PASSWORD_RESET', email });
  return reply({ ok: true }); // the same answer either way
}

// ---- relay ------------------------------------------------------------------------------------
const askForKeys = (env) => fetch('https://rtc.live.cloudflare.com/v1/turn/keys/' + env.TURN_KEY_ID + '/credentials/generate-ice-servers', {
  method: 'POST',
  headers: { Authorization: 'Bearer ' + env.TURN_KEY_SECRET, 'Content-Type': 'application/json' },
  body: JSON.stringify({ ttl: 43200 }),
});

// What you see when you open the Worker's address in a browser. It never shows a key.
async function selfCheck(env) {
  if (!env.TURN_KEY_ID) return 'NOT READY: TURN_KEY_ID is missing';
  if (!env.TURN_KEY_SECRET) return 'NOT READY: TURN_KEY_SECRET is missing';
  const r = await askForKeys(env).catch(() => null);
  if (!r?.ok) return 'NOT READY: Cloudflare refused the TURN key (' + (r?.status ?? 'no answer') + '). Check TURN_KEY_ID and TURN_KEY_SECRET';
  const box = await lock(env, 'check', 'a@b.c').then((b) => unlock(env, 'check', b)).catch(() => '');
  const names = await fetch(DB + '/usernames/igi_check.json').then((x) => x.ok).catch(() => false);
  return 'READY\nIGI 1072 accounts: ' + (box !== 'a@b.c' ? 'NOT READY: emails cannot be locked' : names ? 'READY' : 'NOT READY: publish the new database rules');
}

async function handle(request, env) {
  if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (request.method === 'GET') return new Response('IGI 1072 relay: ' + await selfCheck(env), { headers: { 'Cache-Control': 'no-store' } });
  if (request.method !== 'POST') return reply({ error: 'Not supported' }, 405);
  const path = new URL(request.url).pathname;
  if (path === '/signin' || path === '/reset') {
    const raw = await request.text();
    if (raw.length > 1000) return reply({ error: 'Too long' }, 413);
    let body; try { body = JSON.parse(raw) || {}; } catch { return reply({ error: 'Not readable' }, 400); }
    return path === '/signin' ? signIn(env, body) : reset(env, body);
  }
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer /, '');
  const claims = await checkToken(token).catch(() => null);
  if (!claims) return reply({ error: 'Not signed in' }, 401);
  if (path === '/box') return claims.email ? reply({ box: await lock(env, claims.sub, claims.email) }) : reply({ error: 'No email' }, 403);
  const r = await askForKeys(env);
  if (!r.ok) return reply({ error: 'The TURN key was refused' }, 502);
  const { iceServers } = await r.json();
  return reply({ iceServers: Array.isArray(iceServers) ? iceServers : [iceServers] });
}

export default {
  fetch: (request, env) => handle(request, env).catch(() => reply({ error: 'Something went wrong' }, 500)),
};
