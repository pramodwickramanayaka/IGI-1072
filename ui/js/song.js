// The song a player is listening to: what is sent, and how it is drawn with its running time.
import { icon } from './ui.js';

const text = (v, n) => (typeof v === 'string' ? [...v.slice(0, 400).replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim()].slice(0, n).join('') : '');
/** Anything from another player or from Windows goes through here. start is in the clock of performance.now(). */
export function song(title, artist, at, length) {
  title = text(title, 100); artist = text(artist, 60);
  if (!title || !Number.isFinite(at) || !Number.isFinite(length) || length < 0 || length > 86400) return null;
  length = Math.round(length);
  return { title, artist, start: performance.now() - Math.min(Math.max(at, 0), length || 864e2) * 1000, length };
}
const at = (s) => (performance.now() - s.start) / 1000;
/** A song that should be over by now is not shown, in case its player went away without a word. */
export const live = (s) => (s && (!s.length || at(s) < s.length + 10) ? s : null);
export const pack = (s) => [s.title, s.artist, Math.round(at(s)), s.length];

export function clock(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
const now = (s) => Math.min(at(s), s.length || Infinity);
export const times = (s) => (s.length ? `${clock(now(s))} / ${clock(s.length)}` : 'Live');

const el = (tag, cls = '', t = '') => Object.assign(document.createElement(tag), { className: cls, textContent: t });
const put = (node, t) => { if (node.textContent !== t) node.textContent = t; };

/** One line: a note, the title, and the time. Redrawn every second, but only what changed is touched. */
export function line(box, s) {
  s = live(s);
  box.hidden = !s;
  if (!s) return;
  if (!box.firstChild) { box.innerHTML = icon('note'); box.append(el('span'), el('em')); }
  const [, title, time] = box.children;
  put(title, s.title); if (box.title !== `${s.title}, ${s.artist}`) box.title = s.artist ? `${s.title}, ${s.artist}` : s.title;
  put(time, s.length ? clock(now(s)) : '');
}

/** The large one, for profiles: title, channel, a moving bar, and both times. */
export function card(box, s) {
  s = live(s);
  box.hidden = !s;
  if (!s) return;
  if (!box.firstChild) {
    const eq = el('span', 'eqz'), mid = el('div'), foot = el('div', 'sgt'), bar = el('span', 'bar1');
    eq.append(el('i'), el('i'), el('i'), el('i')); bar.append(el('i'));
    mid.append(el('small', '', 'Listening to'), el('b'), el('span')); foot.append(el('em'), bar, el('em'));
    box.append(eq, mid, foot);
  }
  const [, title, artist] = box.children[1].children, [from, bar, to] = box.children[2].children;
  put(title, s.title); title.title = s.title; put(artist, s.artist);
  put(from, clock(now(s))); put(to, s.length ? clock(s.length) : 'Live');
  bar.firstChild.style.width = `${s.length ? Math.min(100, now(s) / s.length * 100) : 100}%`;
}
