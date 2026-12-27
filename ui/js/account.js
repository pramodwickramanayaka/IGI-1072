// Accounts: sign-in with a username, profile photo, friends, who is playing, and play time.
import { fb, net, within, denied, explain, AppError } from './net.js';
import { song, live } from './song.js';
import { CONFIG } from './config.js';
import { dayKey } from './play.js';

export const PRESETS = [1, 2, 3, 4, 5];
const PHOTO = /^(preset:[1-5]|data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+)$/;

export const cleanUser = (s) => s.trim().toLowerCase();
export function userProblem(u) {
  if (u.length < 3) return 'Usernames need at least 3 characters.';
  if (u.length > 16) return 'Usernames can have up to 16 characters.';
  if (!/^[a-z0-9_]+$/.test(u)) return 'Usernames can use English letters, numbers and _ only.';
  return '';
}

// ---- photos: small, and fetched again only when the player changes theirs ----------------------
const photos = new Map(); // uid -> { v, d }
try { for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem('igi1072-photos') || '{}'))) photos.set(k, v); } catch { /* start empty */ }
const asked = new Set();
function keepPhoto(uid, v, d) {
  photos.delete(uid);
  photos.set(uid, { v, d });
  while (photos.size > 60) photos.delete(photos.keys().next().value);
  try { localStorage.setItem('igi1072-photos', JSON.stringify(Object.fromEntries(photos))); } catch { /* not vital */ }
}
const source = (d) => (d?.startsWith('preset:') ? `avatars/${d.slice(7)}.svg` : d || '');

/** The picture to show now. If it is not here yet, it is fetched and done() runs. */
export function photoOf(uid, pv, done) {
  if (!uid || !pv) return '';
  const have = photos.get(uid);
  const key = `${uid}:${pv}`;
  if (have?.v !== pv && !asked.has(key) && net.db) {
    asked.add(key);
    net.get(`photos/${uid}`).then((d) => { if (d == null || PHOTO.test(d)) { keepPhoto(uid, pv, d || ''); done?.(); } }, () => setTimeout(() => asked.delete(key), 15e3));
  }
  return source(have?.d);
}

/** Cuts a square from the middle and shrinks it. A photo ends up around 5 KB. */
export async function shrinkPhoto(file) {
  let pic;
  try { pic = await createImageBitmap(file); } catch { throw new AppError('photo', 'That file isn’t a picture this app can read. Try a JPG or PNG.'); }
  const size = Math.min(pic.width, pic.height), out = document.createElement('canvas');
  out.width = out.height = 128;
  const c = out.getContext('2d');
  c.imageSmoothingQuality = 'high';
  // Halving first keeps large photos smooth.
  let from = pic, x = (pic.width - size) / 2, y = (pic.height - size) / 2, s = size;
  while (s > 512) {
    const half = document.createElement('canvas');
    half.width = half.height = Math.round(s / 2);
    const h = half.getContext('2d'); h.imageSmoothingQuality = 'high';
    h.drawImage(from, x, y, s, s, 0, 0, half.width, half.width);
    from = half; x = y = 0; s = half.width;
  }
  c.fillStyle = '#14181A'; c.fillRect(0, 0, 128, 128);
  c.drawImage(from, x, y, s, s, 0, 0, 128, 128);
  pic.close();
  for (const q of [0.85, 0.7, 0.5, 0.3]) {
    const d = out.toDataURL('image/webp', q);
    if (d.length <= 14000 && PHOTO.test(d)) return d;
  }
  throw new AppError('photo', 'That picture could not be made small enough. Try another one.');
}

// ---- the Worker ---------------------------------------------------------------------------------
async function worker(path, { body, token } = {}) {
  let r;
  try {
    r = await fetch(CONFIG.server + path, {
      method: 'POST', signal: AbortSignal.timeout(12000),
      headers: { ...(token && { Authorization: `Bearer ${token}` }), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
    });
  } catch { throw new AppError('offline', 'Can’t reach the sign-in server. Check your internet connection and try again.'); }
  const data = await r.json().catch(() => ({}));
  if (r.ok) return data;
  if (r.status === 403) throw new AppError('invalid-credential', 'The username or password is wrong.');
  if (r.status === 429) throw new AppError('busy', 'Too many tries. Wait a few minutes and try again.');
  throw new AppError('server', 'The sign-in server had a problem. Try again in a minute, or sign in with your email address.');
}

// ---- the signed-in player ------------------------------------------------------------------------
class Account {
  me = null;               // { uid, name, user, show, pv, email }
  friends = new Map();     // uid -> { uid, name, user, pv, on, game, room }
  requests = new Map();    // uid -> { uid, name, user, pv }
  needsName = false;       // signed in, but sign-up stopped before a username was saved
  pending = {};            // play time not saved yet: day -> seconds
  #subs = [];
  #each = new Map();
  #game = null;
  #room = null;
  #told = null; // what friends were last told
  #since = 0;
  #song = null; #sung = null; #singing = 0; #mute = false;
  #said = new Map(); // friend -> when "started playing" was last shown
  /** Filled in by the interface: changed(), invite({ uid, name, code }), started(friend), pending(days), counted(day, seconds), ended(reason). */
  on = { changed() {}, invite() {}, started() {}, pending() {}, counted() {}, ended() {} };

  constructor() { net.watch((up) => { if (up && this.me) { this.#announce(true); this.flush(); } else this.on.changed(); }); }

  async #hold(fn) {
    net.hold('signin');
    try { return await fn(); } catch (e) { throw explain(e); } finally { net.release('signin'); }
  }

  /** Continues the sign-in saved on this PC. Resolves to true when there is one. saved: the last known profile, so the app opens at once. */
  async resume(saved) {
    net.open();
    await net.auth.authStateReady();
    const u = net.auth.currentUser;
    if (!u || u.isAnonymous) return false;
    if (saved?.uid === u.uid) { this.me = { ...saved }; this.#begin(); } else await this.#hold(() => this.#load());
    return true;
  }

  async signUp({ user, email, password, name, keep }) {
    user = cleanUser(user);
    const bad = userProblem(user);
    if (bad) throw new AppError('user', bad);
    if (password.length < 8) throw new AppError('weak-password', 'Choose a longer password. It needs at least 8 characters.');
    return this.#hold(async () => {
      if (await net.get(`usernames/${user}`)) throw new AppError('user', `The username “${user}” is taken. Try another one.`);
      await fb.setPersistence(net.auth, keep ? fb.indexedDBLocalPersistence : fb.inMemoryPersistence);
      await within(fb.createUserWithEmailAndPassword(net.auth, email.trim(), password), 20000);
      await this.#claimName(user, name || user);
      await this.#load();
    });
  }

  /** Also used to finish a sign-up that was cut off. */
  async chooseName(user) {
    user = cleanUser(user);
    const bad = userProblem(user);
    if (bad) throw new AppError('user', bad);
    return this.#hold(async () => {
      if (await net.get(`usernames/${user}`)) throw new AppError('user', `The username “${user}” is taken. Try another one.`);
      await this.#claimName(user, user);
      await this.#load();
    });
  }

  async #claimName(user, name) {
    const { uid } = net;
    try {
      const { box } = await worker('/box', { token: await fb.getIdToken(net.auth.currentUser, true) });
      await net.save({
        [`usernames/${user}`]: { uid, box },
        [`profiles/${uid}`]: { name: name.slice(0, 16), user, show: true, pv: 0 },
      });
    } catch (e) {
      this.needsName = true;
      if (denied(e) && await net.get(`usernames/${user}`).catch(() => null)) throw new AppError('user', `The username “${user}” was just taken. Choose another one.`);
      throw e;
    }
  }

  async signIn({ user, password, keep }) {
    const typed = user.trim();
    return this.#hold(async () => {
      // An email address goes straight to Firebase. A username first needs its email from the Worker.
      const email = typed.includes('@') ? typed : (await worker('/signin', { body: { user: cleanUser(typed), password } })).email;
      await fb.setPersistence(net.auth, keep ? fb.indexedDBLocalPersistence : fb.inMemoryPersistence);
      await within(fb.signInWithEmailAndPassword(net.auth, email, password), 20000);
      await this.#load();
    });
  }

  async reset(typed) {
    typed = typed.trim();
    if (typed.includes('@')) { net.open(); return within(fb.sendPasswordResetEmail(net.auth, typed)).catch((e) => { throw explain(e); }); }
    return worker('/reset', { body: { user: cleanUser(typed) } });
  }

  async #load() {
    const { uid } = net, { email } = net.auth.currentUser;
    const p = await net.get(`profiles/${uid}`);
    this.needsName = !p;
    if (!p) return;
    this.me = { uid, email, name: p.name, user: p.user, show: p.show, pv: p.pv };
    this.#begin();
  }

  #begin() {
    net.hold('account');
    this.#listen();
    this.#announce(true);
    this.flush();
    this.#since = Date.now();
    this.on.changed();
  }

  #listen() {
    const { uid } = this.me;
    this.#subs = [
      // A new password ends every older sign-in.
      fb.onAuthStateChanged(net.auth, (u) => { if (!u && this.me) this.#ended('Your sign-in has ended. Sign in again.'); }),
      fb.onValue(net.at(`profiles/${uid}`), (s) => {
        const p = s.val();
        if (!this.me) return;
        if (!p) { this.signOut().then(() => this.on.ended('This account was deleted.')); return; }
        Object.assign(this.me, { name: p.name, show: p.show, pv: p.pv });
        this.on.changed();
      }, () => {}),
      fb.onValue(net.at(`friends/${uid}`), (s) => this.#friends(Object.keys(s.val() || {})), () => {}),
      fb.onValue(net.at(`requests/${uid}`), (s) => this.#requests(Object.keys(s.val() || {})), () => {}),
      fb.onValue(net.at(`invites/${uid}`), (s) => this.#invites(s.val() || {}), () => {}),
      // Another PC of the same player signing off would clear this. Put it back.
      fb.onValue(net.at(`presence/${uid}`), (s) => { if (!s.exists() && net.online && this.#told) this.#announce(true); }, () => {}),
    ];
  }

  #friends(list) {
    for (const uid of [...this.friends.keys()]) if (!list.includes(uid)) { this.#each.get(uid)?.forEach((f) => f()); this.#each.delete(uid); this.friends.delete(uid); }
    for (const uid of list) {
      if (this.friends.has(uid)) continue;
      const f = { uid, name: '', user: '', pv: 0, on: false, game: 0, room: '', song: null };
      this.friends.set(uid, f);
      this.#each.set(uid, [
        fb.onValue(net.at(`profiles/${uid}`), (s) => {
          const p = s.val();
          Object.assign(f, p ? { name: p.name, user: p.user, pv: p.pv } : { name: 'Deleted account', user: '', pv: 0 });
          this.on.changed();
        }, () => {}),
        fb.onValue(net.at(`presence/${uid}`), (s) => {
          const p = s.val(), was = f.game;
          Object.assign(f, { on: !!p, game: p?.game || 0, room: p?.room || '' });
          this.on.changed();
          if (!was && f.game) this.#started(f);
        }, () => {}),
        fb.onValue(net.at(`songs/${uid}`), (s) => {
          const p = s.val();
          f.song = p ? song(p.t, p.a, (net.now() - p.s) / 1000, p.d) : null;
          this.on.changed();
        }, () => {}),
      ]);
    }
    this.on.changed();
  }

  async #requests(list) {
    for (const uid of [...this.requests.keys()]) if (!list.includes(uid)) this.requests.delete(uid);
    for (const uid of list) {
      if (this.requests.has(uid)) continue;
      const p = await net.get(`profiles/${uid}`).catch(() => null);
      if (!this.me) return;
      if (p) this.requests.set(uid, { uid, name: p.name, user: p.user, pv: p.pv });
      else if (net.online) fb.remove(net.at(`requests/${this.me.uid}/${uid}`)).catch(() => {}); // that account is gone
    }
    this.on.changed();
  }

  #invites(all) {
    for (const [uid, i] of Object.entries(all)) {
      fb.remove(net.at(`invites/${this.me.uid}/${uid}`)).catch(() => {});
      if (net.now() - i.at < 3 * 60e3 && this.friends.has(uid)) this.on.invite({ uid, name: this.friends.get(uid).name || 'A friend', code: i.code });
    }
  }

  /** Not for friends who were already playing when this app opened, and at most once in 30 minutes each. */
  #started(f) {
    if (Date.now() - this.#since < 15e3 || net.now() - f.game > 3 * 60e3 || Date.now() - (this.#said.get(f.uid) || 0) < 30 * 60e3) return;
    this.#said.set(f.uid, Date.now());
    this.on.started(f);
  }

  // ---- what friends see ----------------------------------------------------------------------
  /** game: seconds played this session, or null. room: code, or null when it should stay private. */
  setGame(seconds) { this.#game = seconds == null ? null : Date.now() - seconds * 1000; this.#announce(); }
  setRoom(code) { this.#room = code; this.#announce(); }

  /** s: from song.js, or null. Kept apart from the rest, so an older database without a place for songs only loses the song. */
  setSong(s) { this.#song = s; clearTimeout(this.#singing); this.#singing = setTimeout(() => this.#sing(), 1200); }
  #sing(force = false) {
    if (!this.me || !net.online || this.#mute) return;
    const s = live(this.#song), at = net.at(`songs/${this.me.uid}`);
    if (!s && !this.#sung) return;
    if (s && !force && this.#sung === s) return;
    this.#sung = s;
    if (s) fb.onDisconnect(at).remove().catch(() => {});
    fb.set(at, s && { t: s.title, a: s.artist, s: Math.round(net.now() - (performance.now() - s.start)), d: s.length }).catch((e) => { if (denied(e)) this.#mute = true; });
  }

  #announce(force = false) {
    if (!this.me || !net.online) return;
    if (force) this.#sing(true);
    const game = this.me.show && this.#game ? Math.round(this.#game + (net.now() - Date.now())) : 0;
    const t = this.#told;
    // A drift of under a minute is not worth a write.
    if (!force && t && t.room === this.#room && !t.game === !game && Math.abs(t.game - game) < 60e3) return;
    this.#told = { game, room: this.#room };
    const at = net.at(`presence/${this.me.uid}`);
    if (force) fb.onDisconnect(at).remove().catch(() => {});
    fb.set(at, { seen: fb.serverTimestamp(), ...(game && { game }), ...(this.#room && { room: this.#room }) }).catch(() => {});
  }

  // ---- play time -----------------------------------------------------------------------------
  addPlay(day, seconds) { this.pending[day] = (this.pending[day] || 0) + seconds; this.on.pending(this.pending); }

  /** Adds unsaved play time to the database. Adding, not replacing, keeps two PCs from overwriting each other. */
  async flush() {
    if (!this.me || !net.online || this.flushing) return;
    this.flushing = true;
    for (const [day, sec] of Object.entries(this.pending)) {
      const whole = Math.floor(sec);
      if (!whole) continue;
      this.pending[day] -= whole;
      try { await within(fb.set(net.at(`playtime/${this.me.uid}/${day}`), fb.increment(whole))); this.on.counted(day, whole); } catch (e) { if (!denied(e)) this.pending[day] = (this.pending[day] || 0) + whole; }
      if (day !== dayKey() && this.pending[day] < 1) delete this.pending[day];
    }
    this.flushing = false;
    this.on.pending(this.pending);
  }

  /** Days and seconds. Null means this friend keeps it private. */
  async playtime(uid) {
    try { return (await net.get(`playtime/${uid}`)) || {}; } catch (e) { if (denied(e)) return null; throw explain(e); }
  }

  // ---- changes -------------------------------------------------------------------------------
  /** photo: a data URL, "preset:3", '' to remove it, or undefined to leave it alone. */
  async saveProfile({ name, show, photo }) {
    const { uid, user } = this.me;
    const pv = photo === undefined ? this.me.pv : photo ? Math.floor(Date.now() / 1000) : 0;
    try {
      // The number changes with every photo, so other players know when to fetch it again.
      const next = photo === undefined ? {} : { [`photos/${uid}`]: photo || null };
      await net.save({ [`profiles/${uid}`]: { name, user, show, pv }, ...next });
      if (photo) keepPhoto(uid, pv, photo);
      Object.assign(this.me, { name, show, pv });
      if (!show) { this.pending = {}; this.on.pending(this.pending); }
      this.#announce(true);
      this.on.changed();
    } catch (e) { throw explain(e); }
  }

  async addFriend(typed) {
    const user = cleanUser(typed);
    const bad = userProblem(user);
    if (bad) throw new AppError('user', bad);
    if (user === this.me.user) throw new AppError('user', 'That’s your own username.');
    try {
      const row = await net.get(`usernames/${user}`);
      if (!row) throw new AppError('user', `Nobody has the username “${user}”. Check the spelling.`);
      if (this.friends.has(row.uid)) throw new AppError('user', `You and ${user} are already friends.`);
      if (this.requests.has(row.uid)) { await this.accept(row.uid); return 'accepted'; }
      await within(fb.set(net.at(`requests/${row.uid}/${this.me.uid}`), fb.serverTimestamp()));
      return 'sent';
    } catch (e) { throw explain(e); }
  }

  async accept(uid) {
    const { uid: me } = this.me;
    try {
      await net.save({ [`friends/${me}/${uid}`]: fb.serverTimestamp(), [`friends/${uid}/${me}`]: fb.serverTimestamp(), [`requests/${me}/${uid}`]: null });
      fb.remove(net.at(`requests/${uid}/${me}`)).catch(() => {}); // in case both asked
    } catch (e) { throw explain(e); }
  }
  decline(uid) { return within(fb.remove(net.at(`requests/${this.me.uid}/${uid}`))).catch((e) => { throw explain(e); }); }
  unfriend(uid) { return net.save({ [`friends/${this.me.uid}/${uid}`]: null, [`friends/${uid}/${this.me.uid}`]: null }).catch((e) => { throw explain(e); }); }
  invite(uid, code) { return within(fb.set(net.at(`invites/${uid}/${this.me.uid}`), { code, at: fb.serverTimestamp() })).catch((e) => { throw explain(e); }); }

  #ended(why) {
    this.#close();
    this.me = null; this.pending = {}; this.on.pending(this.pending);
    net.release('account');
    this.on.changed(); this.on.ended(why);
  }

  #close() {
    this.#subs.forEach((f) => f()); this.#subs = [];
    this.#each.forEach((l) => l.forEach((f) => f())); this.#each.clear();
    this.friends.clear(); this.requests.clear();
    this.#told = null; this.#sung = null; this.#mute = false; clearTimeout(this.#singing);
  }

  async signOut() {
    await this.flush().catch(() => {});
    const { uid } = this.me || {};
    this.#close();
    if (uid && net.online) {
      const all = [`presence/${uid}`, `songs/${uid}`].map((p) => net.at(p));
      await within(Promise.allSettled(all.flatMap((at) => [fb.onDisconnect(at).cancel(), fb.remove(at)])), 2000).catch(() => {});
    }
    this.me = null; this.needsName = false; this.pending = {}; this.on.pending(this.pending);
    await fb.signOut(net.auth);
    net.release('account');
    this.on.changed();
  }

  /** Deletes everything this account has stored, then the account itself. */
  async remove(password) {
    const { uid, user, email } = this.me;
    try {
      await within(fb.reauthenticateWithCredential(net.auth.currentUser, fb.EmailAuthProvider.credential(email, password)));
      const gone = { [`usernames/${user}`]: null, [`profiles/${uid}`]: null, [`photos/${uid}`]: null, [`presence/${uid}`]: null, [`playtime/${uid}`]: null, [`requests/${uid}`]: null, [`invites/${uid}`]: null };
      for (const f of this.friends.keys()) { gone[`friends/${uid}/${f}`] = null; gone[`friends/${f}/${uid}`] = null; }
      this.#close();
      await within(fb.onDisconnect(net.at(`presence/${uid}`)).cancel()).catch(() => {});
      await within(fb.remove(net.at(`songs/${uid}`)), 3000).catch(() => {});
      await net.save(gone);
      this.me = null; this.needsName = true; this.pending = {}; this.on.pending(this.pending);
      await within(fb.deleteUser(net.auth.currentUser));
      this.needsName = false;
    } catch (e) {
      if (this.me && !this.#subs.length) this.#listen();
      throw e?.code === 'auth/invalid-credential' ? new AppError('wrong-password', 'The password is wrong.') : explain(e);
    }
    net.release('account');
    this.on.changed();
  }
}
export const account = new Account();
