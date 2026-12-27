// Small pieces shared by every screen.
import { photoOf } from './account.js';

export const $ = (id) => document.getElementById(id);
export const icon = (n) => `<svg aria-hidden="true"><use href="#i-${n}"/></svg>`;

// ---- Windows shell -----------------------------------------------------------------------------
export const T = window.__TAURI__;
export const call = (cmd, args) => (T ? T.core.invoke(cmd, args) : Promise.resolve(null));
export const quiet = (cmd, args) => call(cmd, args).catch(() => null);
export const listen = (name, fn) => T?.event.listen(name, (e) => fn(e.payload));

// ---- saved settings, on this PC only -----------------------------------------------------------
export const S = {
  name: '', last: '', consent: false, mic: '', spk: '', noise: 'ai', voice: 'normal', ec: true, agc: true, tones: true, ptt: false,
  pttKey: null, muteKey: null, saver: true, relay: false, light: false, volumes: {},
  guest: false, me: null, keep: true, play: null, open: true, pending: {},
  overlay: true, corner: 'tl', duck: true, duckTo: 40, notify: true, keys: {}, calls: {}, callVoice: true, soundVol: 70, xmas: true, song: null,
};
try { Object.assign(S, JSON.parse(localStorage.getItem('igi1072') || '{}')); } catch { /* start fresh */ }
if (S.ns === false) S.noise = 'off'; // the old switch
delete S.ns;
S.voice = 'normal'; // an effect never comes back by surprise
export const save = () => { try { localStorage.setItem('igi1072', JSON.stringify(S)); } catch { /* not vital */ } };

// ---- short messages ----------------------------------------------------------------------------
let timer = 0;
/** act: { label, run } adds a button. Messages with a button stay longer. */
export function toast(text, act) {
  const t = $('toast');
  t.replaceChildren(Object.assign(document.createElement('span'), { textContent: text }));
  if (act) {
    const b = Object.assign(document.createElement('button'), { className: 'btn sm hot', textContent: act.label });
    const x = Object.assign(document.createElement('button'), { className: 'ib', innerHTML: icon('x') });
    x.setAttribute('aria-label', 'Dismiss');
    b.onclick = () => { hush(); act.run(); };
    x.onclick = hush;
    t.append(b, x);
  }
  t.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(hush, act ? 40e3 : 4500);
}
export function hush() { $('toast').hidden = true; }

// ---- player pictures ---------------------------------------------------------------------------
/** Shows a photo, or the first letter of the name. src skips the lookup. redraw() runs when a photo arrives. */
export function face(el, { uid, pv, name = '', src }, redraw) {
  const url = src ?? photoOf(uid, pv, redraw);
  const letter = [...name.trim()][0]?.toUpperCase() || '';
  const key = url || `:${letter}`;
  if (el.dataset.face === key) return;
  el.dataset.face = key;
  if (url) el.replaceChildren(Object.assign(new Image(), { src: url, alt: '', draggable: false }));
  else el.replaceChildren(Object.assign(document.createElement('span'), { textContent: letter }));
}

/** Runs one job at a time from a button, with the button off while it runs. */
export async function during(button, job) {
  if (button.disabled) return;
  button.disabled = true;
  try { await job(); } finally { button.disabled = false; }
}

/** Opens a dialog and resolves to the value of the button that closed it. */
export function dialog(d) {
  return new Promise((done) => {
    d.returnValue = '';
    d.onclose = () => done(d.returnValue);
    d.onclick = (e) => { const b = e.target.closest('button[value]'); if (b && !(b.form && b.type === 'submit')) d.close(b.value); };
    d.showModal();
  });
}
