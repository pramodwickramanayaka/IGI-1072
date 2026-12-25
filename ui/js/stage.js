// What appears on top of the game, and the game sound that steps back while a friend talks.
import { S, quiet } from './ui.js';

const HOLD = 700; // a short pause between words does not flicker the overlay or pump the game sound
let front = false, room = false, open = false, shown = false, low = false;
let talkers = new Map(); // uid -> { name, src, till }
let cards = [];          // calls, sounds, reactions and messages, newest last
let sent = '';

const visible = () => S.overlay && front && room;

function push(force) {
  const now = performance.now();
  cards = cards.filter((c) => c.till > now);
  const talk = [...talkers].filter(([, t]) => t.till > now).map(([uid, t]) => ({ uid, name: t.name, src: t.src }));
  const data = visible() ? { talk, cards: cards.map(({ till, ...c }) => c), corner: S.corner } : { talk: [], cards: [], corner: S.corner };
  const key = JSON.stringify(data);
  if (key === sent && !force) return;
  sent = key;
  const show = !!(data.talk.length || data.cards.length);
  // The window is hidden whenever there is nothing in it, so an idle room costs the game nothing.
  if (show || shown) quiet('overlay_send', { data, show });
  shown = show;
}

function duck() {
  const now = performance.now();
  const want = S.duck && front && room && [...talkers.values()].some((t) => !t.me && t.till > now);
  if (want === low) return;
  low = want;
  quiet('duck', { level: want ? S.duckTo / 100 : 1 });
}

export const stage = {
  get front() { return front; },
  /** Called when playigi.com comes to the front or goes away. */
  setFront(on) { front = on; push(); duck(); },
  setRoom(on) {
    room = on;
    if (!on) { talkers.clear(); cards = []; }
    push(); duck(); this.sync();
  },
  /** Opens or closes the overlay window to match the settings. It exists only while in a room. */
  sync() {
    const want = room && S.overlay;
    if (want !== open) { open = want; shown = false; sent = ''; quiet('overlay_open', { on: want }); }
    quiet('overlay_place', { bottom: S.corner.startsWith('b') });
    push(true);
  },
  talking(uid, who, me) { talkers.set(uid, { ...who, me, till: performance.now() + HOLD }); },
  gone(uid) { talkers.delete(uid); },
  /** card: { kind, uid, name, src, text, tone }. */
  add(card, ms = 3200) { cards.push({ ...card, id: Math.random().toString(36).slice(2, 9), till: performance.now() + ms }); if (cards.length > 14) cards.shift(); push(); },
  tick() { push(); duck(); },
  get last() { return sent ? JSON.parse(sent) : null; },
};
