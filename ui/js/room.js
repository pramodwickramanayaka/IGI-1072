// Rooms: up to ten seats per room, presence, and passing connection messages.
import { fb, net, within, denied, explain, AppError } from './net.js';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 characters, none that look alike
const HOURS_12 = 12 * 3600e3;
const STALE = 10 * 60e3;
export const SEATS = 10;

export const cleanCode = (s) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
export const showCode = (c) => (c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4)}` : c);
export const validCode = (c) => c.length === 8 && [...c].every((x) => ALPHABET.includes(x));

export function randomText(n, set = ALPHABET) {
  // 256 divides evenly by 32, so every character is equally likely.
  return Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => set[b % set.length]).join('');
}

export class Rooms {
  code = null;
  seat = 0;
  seats = [];
  online = false;
  size = 5;
  #subs = [];
  #unwatch = null;
  #busy = false;

  /** handlers: seats(list), message(from, sid, data), online(bool), lost(error) */
  constructor(handlers) { this.on = handlers; net.watch((up) => this.#connection(up)); }

  /** Uses the player's account when signed in. Everyone else plays as a guest. */
  async #start() {
    net.hold('room');
    await within(net.auth.authStateReady());
    if (!net.uid) await within(fb.signInAnonymously(net.auth), 20000);
    this.uid = net.uid;
    this.online = net.online;
  }

  #path(p) { return net.at(`rooms/${this.code}/${p}`); }

  async config() {
    let c = {};
    try { c = (await net.get('config', 6000)) || {}; } catch { /* use what is built in */ }
    // The database says how many seats its rules allow. Without an answer it is the five that every version knows.
    this.size = Math.min(SEATS, Math.max(5, c.seats | 0));
    return c;
  }

  async #readSeats() {
    const v = (await within(fb.get(this.#path('seats')))).val() || {};
    return Object.entries(v).filter(([, s]) => s).map(([n, s]) => ({ n: +n, ...s }));
  }

  /** Changes the shown name or photo while in a room. */
  update(who) {
    this.who = who;
    if (this.#subs.length && this.online) fb.set(this.#path(`seats/${this.seat}`), this.#record(this.seats.find((s) => s.uid === this.uid)?.created)).catch(() => {});
  }

  /** Signs in ahead of time, so the player's ID is known before the voice links are prepared. */
  async prepare() {
    try { await this.#start(); } catch (e) { throw explain(e); }
  }

  /** who: { name, pv }. pv is the number of the player's current photo, for account holders. */
  async create(who) { return this.#enter(who, null); }
  async join(code, who) { return this.#enter(who, code); }

  async #enter(who, code) {
    try {
      await this.#start();
      this.who = who;
      this.sid = randomText(10);
      this.seat = 0;
      if (code) {
        this.code = code;
        const seats = await this.#readSeats();
        if (!seats.length) throw new AppError('missing', `Room ${showCode(code)} isn’t open. Check the code, or create a new room.`);
        if (seats[0].created < net.now() - HOURS_12 && !seats.some((s) => s.uid === this.uid)) {
          throw new AppError('expired', 'This room is more than 12 hours old and has closed to new players. Create a new one.');
        }
        await this.#claim(seats);
      } else {
        this.code = randomText(8);
        await this.#claim([]);
      }
      this.#listen();
      return this.code;
    } catch (e) {
      this.#stop();
      throw explain(e);
    }
  }

  #record(created) {
    return { uid: this.uid, name: this.who.name, created, seen: fb.serverTimestamp(), sid: this.sid, ...(this.who.pv && { pv: this.who.pv }) };
  }

  /** Takes a free seat. Firebase refuses a seat that is already taken, so two players can never share one. */
  async #claim(seats) {
    await within(fb.remove(this.#path(`sig/${this.uid}`)));
    await within(fb.onDisconnect(this.#path(`sig/${this.uid}`)).remove());
    const created = seats.length ? seats[0].created : fb.serverTimestamp();
    const mine = seats.find((s) => s.uid === this.uid);
    const taken = new Map(seats.map((s) => [s.n, s]));
    const cutoff = net.now() - STALE;
    const order = mine ? [mine.n] : [...new Set([this.seat || 1, ...Array.from({ length: this.size }, (_, i) => i + 1)])].filter((n) => !taken.has(n)).concat(seats.filter((s) => s.seen < cutoff).map((s) => s.n));
    let refused = null;
    for (const n of order) {
      const seat = this.#path(`seats/${n}`);
      const leaving = fb.onDisconnect(seat);
      let armed = true;
      // Ask Firebase to clear the seat on disconnect before taking it.
      try { await within(leaving.remove()); } catch (e) { if (!denied(e)) throw e; armed = false; }
      try {
        await within(fb.set(seat, this.#record(mine ? mine.created : created)));
        if (!armed) await within(leaving.remove());
        this.seat = n;
        return;
      } catch (e) {
        if (!denied(e)) throw e;
        refused = e;
        await leaving.cancel().catch(() => {});
      }
    }
    if (refused && !seats.length) throw refused;
    throw new AppError('full', `This room is full. It holds ${this.size} players.`);
  }

  #watchSeats() {
    this.#unwatch?.();
    this.#unwatch = fb.onValue(this.#path('seats'), (snap) => {
      const v = snap.val() || {};
      this.seats = Object.entries(v).filter(([, s]) => s).map(([n, s]) => ({ n: +n, ...s }));
      const mine = this.seats.find((s) => s.uid === this.uid);
      if (mine && mine.sid !== this.sid) { this.on.lost(new AppError('moved', 'You joined this room from another PC.')); return; }
      if (mine) this.seat = mine.n;
      this.on.seats(this.seats);
      // An old connection can time out late and clear a seat that is still in use. Take it back.
      if (!mine && this.online) this.#reclaim();
    }, () => {});
  }

  #listen() {
    this.#watchSeats();
    const read = new Set();
    const inbox = fb.onChildAdded(this.#path(`sig/${this.uid}`), (snap) => {
      if (read.has(snap.key)) return;
      read.add(snap.key);
      const m = snap.val();
      fb.remove(snap.ref).catch(() => {});
      if (m && m.t === this.sid) {
        try { this.on.message(m.f, m.s, JSON.parse(m.d)); } catch { /* a damaged message is skipped */ }
      }
    }, () => {});
    const beat = setInterval(() => {
      if (this.online && this.seat) fb.update(this.#path(`seats/${this.seat}`), { seen: fb.serverTimestamp() }).catch(() => {});
    }, 120e3);
    this.#subs = [() => { this.#unwatch?.(); this.#unwatch = null; }, inbox, () => clearInterval(beat)];
  }

  #connection(up) {
    const back = up && !this.online && this.#subs.length;
    this.online = up;
    if (this.#subs.length) this.on.online(up);
    if (back) this.#reclaim();
  }

  /** Takes the seat back after a lost connection. Voice keeps running while this happens. */
  async #reclaim() {
    if (this.#busy || !this.#subs.length) return;
    this.#busy = true;
    // While a listener is active the library answers reads from its own old copy. Pause it to get the truth.
    this.#unwatch?.(); this.#unwatch = null;
    let done = false, why = null;
    for (let i = 0; i < 6 && !done && this.#subs.length && this.online; i++) {
      try { await this.#claim(await this.#readSeats()); done = true; } catch (e) {
        why = e;
        await new Promise((r) => setTimeout(r, 500 * (i + 1) + Math.random() * 400));
      }
    }
    this.#busy = false;
    if (!this.#subs.length) return;
    this.#watchSeats();
    if (!done && this.online && why?.code === 'full') this.on.lost(why);
  }

  /** Sends one connection message to one player. Quietly fails if they have left. */
  async send(to, sid, data) {
    if (!this.#subs.length || !this.seats.some((s) => s.uid === to)) return false;
    const d = JSON.stringify(data);
    try { await fb.push(this.#path(`sig/${to}`), { f: this.uid, s: this.sid, t: sid, d }); return true; } catch { return false; }
  }

  #stop() {
    this.#subs.forEach((f) => f());
    this.#subs = [];
    this.seats = [];
    this.code = null;
    this.seat = 0;
    net.release('room');
  }

  /** keepSeat: the same account now sits here from another PC, so only this PC's own claims are dropped. */
  async leave(keepSeat = false) {
    if (!this.code) return;
    const seat = this.#path(`seats/${this.seat}`), inbox = this.#path(`sig/${this.uid}`);
    this.#subs.forEach((f) => f());
    this.#subs = [];
    if (this.online) {
      const work = Promise.allSettled([...(keepSeat ? [] : [fb.remove(seat), fb.remove(inbox)]), fb.onDisconnect(seat).cancel(), fb.onDisconnect(inbox).cancel()]);
      await Promise.race([work, new Promise((r) => setTimeout(r, 1200))]);
    }
    this.#stop();
  }
}
