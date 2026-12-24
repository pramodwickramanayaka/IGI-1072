// The one connection to Firebase, shared by rooms and accounts.
import * as fb from '../vendor/firebase.js';
import { CONFIG } from './config.js';

export { fb };

export class AppError extends Error {
  constructor(code, text) { super(text); this.code = code; }
}

export function within(promise, ms = 12000) {
  let timer;
  const late = new Promise((_, no) => {
    timer = setTimeout(() => no(new AppError('offline', 'Can’t reach the server. Check your internet connection and try again.')), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

export const denied = (e) => /permission.denied/i.test(`${e?.code} ${e?.message}`);

const AUTH_ERRORS = {
  'email-already-in-use': 'This email already has an account. Sign in instead, or use “Forgot password?”.',
  'invalid-email': 'That email address doesn’t look right. Check it and try again.',
  'weak-password': 'Choose a longer password. It needs at least 8 characters.',
  'password-does-not-meet-requirements': 'Choose a stronger password with letters and numbers.',
  'invalid-credential': 'The username or password is wrong.',
  'wrong-password': 'The password is wrong.',
  'user-not-found': 'The username or password is wrong.',
  'user-disabled': 'This account has been turned off.',
  'user-token-expired': 'Your sign-in has ended. Sign in again.',
  'too-many-requests': 'Too many tries. Wait a few minutes and try again.',
  'network-request-failed': 'No internet connection. Check your network and try again.',
  'operation-not-allowed': 'This kind of sign-in is turned off in Firebase. The app’s owner needs to turn it on.',
  'admin-restricted-operation': 'This kind of sign-in is turned off in Firebase. The app’s owner needs to turn it on.',
};

export function explain(e) {
  if (e instanceof AppError) return e;
  const code = String(e?.code || '').replace(/^auth\//, '');
  if (AUTH_ERRORS[code]) return new AppError(code, AUTH_ERRORS[code]);
  if (denied(e)) return new AppError('setup', 'The server refused this. The app’s owner needs to publish the database rules.');
  return new AppError('unknown', `Something went wrong: ${e?.message || e}`);
}

/** Opens the connection only while something needs it. The free plan shares 100 connections. */
class Net {
  online = false;
  #offset = 0;
  #holders = new Set();
  #watchers = new Set();

  open() {
    if (this.db) return;
    const app = fb.initializeApp(CONFIG.firebase);
    this.auth = fb.initializeAuth(app, { persistence: [fb.indexedDBLocalPersistence, fb.inMemoryPersistence] });
    if (CONFIG.emulator) fb.connectAuthEmulator(this.auth, CONFIG.emulator.auth, { disableWarnings: true });
    fb.forceWebSockets();
    this.db = fb.getDatabase(app);
    if (CONFIG.emulator) fb.connectDatabaseEmulator(this.db, CONFIG.emulator.host, CONFIG.emulator.port);
    fb.goOffline(this.db);
    fb.onValue(this.at('.info/serverTimeOffset'), (s) => { this.#offset = s.val() || 0; });
    fb.onValue(this.at('.info/connected'), (s) => {
      this.online = s.val() === true;
      this.#watchers.forEach((f) => f(this.online));
    });
  }

  hold(who) { this.open(); this.#holders.add(who); fb.goOnline(this.db); }
  release(who) { if (this.#holders.delete(who) && !this.#holders.size) fb.goOffline(this.db); }
  watch(fn) { this.#watchers.add(fn); }

  get uid() { return this.auth?.currentUser?.uid || null; }
  at(path) { return fb.ref(this.db, path); }
  now() { return Date.now() + this.#offset; }
  token() { return fb.getIdToken(this.auth.currentUser); }
  async get(path, ms) { return (await within(fb.get(this.at(path)), ms)).val(); }
  /** Writes several places at once: either all of it is saved or none of it. */
  save(changes) { return within(fb.update(this.at('/'), changes)); }
}
export const net = new Net();
