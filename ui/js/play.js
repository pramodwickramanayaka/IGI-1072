// Play time: counts only while the Windows shell says the playigi.com tab is in front.
const KEEP = 90e3;       // a quick look at another window does not stop "In game"
const RESET = 10 * 60e3; // away for this long starts a new session

export const dayKey = (d = new Date()) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;

/** The last seven days, oldest first. */
export function week(today = new Date()) {
  return Array.from({ length: 7 }, (_, i) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6 + i));
}

export const spell = (sec) => {
  const m = Math.floor(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
};

// ---- ranks: hours on playigi.com in total --------------------------------------------------------
export const RANKS = [['Recruit', 0], ['Scout', 5], ['Soldier', 20], ['Sergeant', 50], ['Captain', 100], ['Commander', 200]];
export const rankOf = (sec) => RANKS.findLastIndex(([, h]) => sec >= h * 3600);
/** The badge: one to four stripes, then stars. */
export function badge(r) {
  const star = 'l2.1 4.4 4.7.6-3.5 3.3.9 4.8-4.2-2.3-4.2 2.3.9-4.8-3.5-3.3 4.7-.6z';
  const d = r < 4 ? Array.from({ length: r + 1 }, (_, i) => `M4 ${(21 - (3 - r) * 2.2 - i * 4.6).toFixed(1)}l8-5.2 8 5.2`).join('')
    : r === 4 ? 'M12 2.8l2.7 5.7 6.1.8-4.5 4.3 1.2 6.2L12 16.8l-5.5 3 1.2-6.2L3.2 9.3l6.1-.8z' : `M12 .8${star}`;
  return `<svg class="chv" viewBox="0 0 24 24" role="img" aria-label="${RANKS[r][0]}"><path${r > 3 ? ' class="st"' : ''} d="${d}"/>${r > 4 ? '<path d="M6 18h12M8 22h8"/>' : ''}</svg>`;
}

export class Play {
  front = false;
  seconds = 0; // this session
  #at = 0;
  #last = 0;
  #was = false;

  /** counted(day, seconds) receives new play time. changed() runs when "In game" turns on or off. */
  constructor({ counted, changed }) { this.counted = counted; this.changed = changed; }

  /** The shell reports every change, and repeats itself every 15 seconds while the game is in front. */
  report(front, now = Date.now()) {
    if (!this.front && front && now - this.#last > RESET) this.seconds = 0;
    if (this.front) {
      // The limit keeps sleep or a stopped shell from being counted as play.
      const add = Math.min(Math.max(now - this.#at, 0), 20e3) / 1000;
      this.seconds += add;
      this.counted(dayKey(new Date(now)), add);
    }
    this.front = front; this.#at = now;
    if (front) this.#last = now;
    this.check(now);
  }

  playing(now = Date.now()) { return this.front ? now - this.#at < 40e3 : this.#last > 0 && now - this.#last < KEEP; }
  /** Seconds in this session, moving smoothly between reports. */
  elapsed(now = Date.now()) { return this.seconds + (this.front ? Math.min(Math.max(now - this.#at, 0), 20e3) / 1000 : 0); }

  check(now = Date.now()) {
    const p = this.playing(now);
    if (p !== this.#was) { this.#was = p; this.changed(p); }
  }

  stop() {
    if (this.front) this.report(false);
    this.front = false; this.seconds = 0; this.#last = 0;
    this.check();
  }
}
