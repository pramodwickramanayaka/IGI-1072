// Room chat, quick calls, sounds and reactions. All of it goes straight between players and nothing is saved anywhere.
import { $, S, save, icon, toast, face, quiet } from './ui.js';
import { stage } from './stage.js';

export const SOUNDS = [
  ['suuu', '📣', 'Suuuu!'], ['crowd', '🏟️', 'Crowd'], ['horn', '📯', 'Air horn'], ['claps', '👏', 'Applause'],
  ['trombone', '🎺', 'Wah wah'], ['buzzer', '❌', 'Fail'], ['crickets', '🦗', 'Crickets'], ['gameover', '💀', 'Game over'],
  ['siren', '🚨', 'Siren'], ['boom', '💥', 'Explosion'], ['drums', '🥁', 'Drum roll'], ['heart', '💓', 'Heartbeat'],
];
export const REACTIONS = ['😂', '💀', '🔥', '👏', '😡'];
const CALLS = [['Enemy!', 'bad'], ['Cover me', ''], ['Go, go, go', ''], ['Wait', 'warn'], ['I’m hit', 'bad'], ['Mission done', '']];
const num = (n) => ({ vk: 0x60 + n, mods: 0, name: `Num ${n}` });
const alt = (n) => ({ vk: 0x30 + (n % 10), mods: 1, name: `Alt ${n % 10}` });
export const KEYS = Object.fromEntries([
  ...CALLS.map((_, i) => [`call${i}`, num(i + 1)]), ...[0, 1, 2].map((i) => [`re${i}`, num(i + 7)]),
  ...SOUNDS.slice(0, 10).map(([id], i) => [`snd-${id}`, alt(i + 1)]),
]);
export const keyFor = (id) => (id in S.keys ? S.keys[id] : KEYS[id] || null);
export const callText = (i) => S.calls[i] || CALLS[i][0];

let app;           // what app.js offers: send(message), who(uid), me(), blocked(uid), inRoom(), capture(id, button)
let log = [], unread = 0;

// ---- limits: the same ones for sending and for listening, so a changed app can't flood the room --------
const LIMITS = { chat: [6, 5000], call: [1, 1900], snd: [1, 2900], re: [6, 2000] };
const used = new Map();
function allowed(uid, kind) {
  const [n, ms] = LIMITS[kind], key = `${uid}/${kind}`, now = performance.now();
  const list = (used.get(key) || []).filter((t) => now - t < ms);
  if (list.length >= n) { used.set(key, list); return false; }
  list.push(now); used.set(key, list);
  return true;
}

// ---- playing ------------------------------------------------------------------------------------
let ctx = null, idle = 0;
const cache = new Map();
async function playSound(id) {
  if (!S.soundVol) return;
  try {
    ctx ??= new AudioContext();
    clearTimeout(idle); idle = setTimeout(() => { ctx?.close(); ctx = null; cache.clear(); }, 60e3);
    if (S.spk) ctx.setSinkId?.(S.spk).catch(() => {});
    if (!cache.has(id)) cache.set(id, ctx.decodeAudioData(await (await fetch(`sounds/${id}.ogg`)).arrayBuffer()));
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = await cache.get(id); g.gain.value = (S.soundVol / 100) ** 1.5;
    src.connect(g).connect(ctx.destination); src.start();
    return src;
  } catch (e) { cache.delete(id); console.warn('sound', e); }
}
/** Windows reads the call out loud. The voice is on this PC, so nothing extra is sent. */
function speak(text) {
  if (!S.callVoice || !S.soundVol || !window.speechSynthesis) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.toLowerCase());
  u.lang = 'en-US'; u.rate = 1.15; u.volume = Math.min(1, S.soundVol / 100);
  speechSynthesis.speak(u);
}

// ---- things that happen in the room ------------------------------------------------------------------
const clean = (s, n) => [...String(s).slice(0, 2000).replace(/[\p{Cc}\p{Cf}\s]+/gu, (m) => (m.includes('\u200d') ? '\u200d' : ' ')).trim()].slice(0, n).join('');
const TONES = ['', 'bad', 'warn'];

/** Shows one event, from this player or another. Returns false when it should not be passed on. */
function happen(uid, m) {
  const mine = uid === app.me().uid, who = mine ? app.me() : app.who(uid);
  if (!who || !LIMITS[m.t]) return false;
  if (m.t === 'chat') { m.x = clean(m.x, 300); if (!m.x) return false; }
  if (m.t === 'call') { m.x = clean(m.x, 18); if (!m.x || !TONES.includes(m.c)) return false; }
  if (m.t === 'snd' && !SOUNDS.some(([id]) => id === m.s)) return false;
  if (m.t === 're' && !REACTIONS[m.e]) return false;
  if (!allowed(uid, m.t)) return false;
  if (!mine && app.blocked(uid) && m.t !== 'chat') return true;
  const card = { uid, name: mine ? 'You' : who.name, from: who.name, src: app.photo(uid) };
  if (m.t === 'chat') {
    add({ uid, name: who.name, text: m.x, mine });
    if (!mine) { stage.add({ ...card, kind: 'chat', text: m.x }, 5500); if ($('chat').hidden || !app.visible()) { unread++; badge(); app.ping(); } }
  } else if (m.t === 'call') {
    add({ uid, name: who.name, event: `called ${m.x}`, tone: m.c, icon: 'aim' });
    stage.add({ ...card, kind: 'call', text: m.x, tone: m.c }, 2600); flash(who, uid, m.x, m.c); speak(m.x);
  } else if (m.t === 'snd') {
    const [id, , name] = SOUNDS.find(([x]) => x === m.s);
    add({ uid, name: who.name, event: `played ${name}`, icon: 'spk' });
    stage.add({ ...card, kind: 'sound', text: name }, 2400); playSound(id);
  } else { stage.add({ ...card, kind: 'react', text: REACTIONS[m.e] }, 2800); float(REACTIONS[m.e]); }
  return true;
}
function send(m) {
  if (!app.inRoom()) { toast('Join a room first.'); return false; }
  if (!happen(app.me().uid, m)) return false;
  app.send(m);
  return true;
}
export const say = (x) => send({ t: 'chat', x });
export const call = (i) => send({ t: 'call', x: callText(i), c: S.calls[i] ? '' : CALLS[i][1] });
export const sound = (s) => (app.inRoom() ? send({ t: 'snd', s }) : (playSound(s), true));
export const react = (e) => send({ t: 're', e });
/** A message from another player. */
export function heard(uid, m) { if (m && typeof m === 'object') happen(uid, m); }
/** A key pressed while the game is in front. */
export function hotkey(id) {
  if (id.startsWith('call')) call(+id.slice(4)); else if (id.startsWith('re')) react(+id.slice(2)); else if (id.startsWith('snd-')) sound(id.slice(4));
}
export function note(text) { add({ event: text, icon: 'friends', plain: true }); }

// ---- chat screen ----------------------------------------------------------------------------------
const el = (tag, cls = '', text = '') => Object.assign(document.createElement(tag), { className: cls, textContent: text });
function add(item) {
  const last = log.at(-1);
  item.same = !!last && !last.event && !item.event && last.uid === item.uid;
  log.push(item);
  if (log.length > 200) { log.shift(); $('msgs').firstElementChild?.remove(); }
  const box = $('msgs'), stick = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
  box.append(line(item));
  if (stick || item.mine) box.scrollTop = box.scrollHeight;
}
function line(i) {
  if (i.event) {
    const li = el('li', `ev ${i.tone || ''}`); li.innerHTML = icon(i.icon);
    const p = el('span'); if (!i.plain) p.append(el('b', '', i.name), ' '); p.append(i.event); li.append(p);
    return li;
  }
  const li = el('li', `${i.mine ? 'me' : ''}${i.same ? ' same' : ''}`);
  if (!i.mine) { const f = el('span', 'face'); if (!i.same) face(f, { ...app.who(i.uid), uid: i.uid, name: i.name }, () => face(f, { ...app.who(i.uid), uid: i.uid, name: i.name })); li.append(f); }
  const d = el('div'); if (!i.mine && !i.same) d.append(el('small', '', i.name));
  d.append(el('p', '', i.text)); li.append(d);
  return li;
}
function badge() { $('openChat').dataset.n = unread > 9 ? '9+' : unread || ''; }
export function openChat() {
  unread = 0; badge(); app.show('chat');
  $('msgs').scrollTop = $('msgs').scrollHeight; $('chatText').focus();
}
export function chatSeen() { if (!$('chat').hidden && unread) { unread = 0; badge(); } }

/** The call also flashes over the room, for players who look at the app instead of the game. */
let flashing = 0;
function flash(who, uid, text, tone) {
  const f = $('flash');
  f.className = `flash ${tone}`; f.replaceChildren(el('span', 'face'), el('b', '', text), el('small', '', uid === app.me().uid ? 'You' : who.name));
  face(f.firstChild, { ...who, uid });
  f.hidden = false;
  clearTimeout(flashing); flashing = setTimeout(() => { f.hidden = true; }, 2200);
}
function float(e) {
  if (!app.visible() || $('floats').childElementCount > 24) return;
  const s = el('span', '', e); s.style.left = `${58 + Math.random() * 30}%`; s.style.setProperty('--r', `${Math.random() * 30 - 15}deg`);
  s.onanimationend = () => s.remove();
  $('floats').append(s);
}

// ---- sounds and quick-call screens ------------------------------------------------------------------
const VOICES = [['normal', 'Normal'], ['radio', 'Radio'], ['deep', 'Deep'], ['robot', 'Robot'], ['chipmunk', 'Chipmunk']];
const keyText = (id) => keyFor(id)?.name || 'No key';
export function drawKeys() {
  document.querySelectorAll('[data-key]').forEach((b) => { b.textContent = keyText(b.dataset.key); b.classList.toggle('nokey', !keyFor(b.dataset.key)); });
  document.querySelectorAll('[data-call]').forEach((b) => { b.textContent = callText(+b.dataset.call); });
}
export function drawVoice() { [...$('voices').children].forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === S.voice)); }

export function reset() { log = []; unread = 0; used.clear(); $('msgs').replaceChildren(); $('floats').replaceChildren(); $('flash').hidden = true; badge(); speechSynthesis?.cancel?.(); }

export function start(offer) {
  app = offer;
  $('chatForm').onsubmit = (e) => { e.preventDefault(); const t = $('chatText'); if (!t.value.trim()) return; if (say(t.value)) t.value = ''; else toast('Slow down a little.'); };
  $('openChat').onclick = openChat;
  $('openSounds').onclick = () => app.show('sounds');
  $('openCalls').onclick = $('goCalls').onclick = () => app.show('calls');

  $('voices').append(...VOICES.map(([v, name]) => { const b = el('button', '', name); b.dataset.v = v; b.onclick = () => { S.voice = v; save(); drawVoice(); app.voice(); }; return b; }));
  $('pads').append(...SOUNDS.map(([id, e, name]) => {
    const li = el('li', 'pad'), b = el('button', 'hit'); b.append(el('span', '', e), el('b', '', name));
    b.onclick = () => { if (!sound(id)) toast('One sound every 3 seconds.'); };
    const k = el('button', 'kb'); k.dataset.key = `snd-${id}`; k.title = 'Change the key'; k.onclick = () => app.capture(k.dataset.key, k);
    li.append(b, k); return li;
  }));
  for (const [box, keys] of [['reacts', true], ['quick', false]]) $(box).append(...REACTIONS.map((e, i) => {
    const d = el('span', 'rx'), b = el('button', 'hit', e); b.setAttribute('aria-label', `Send ${e}`); b.onclick = () => react(i); d.append(b);
    if (keys) { const k = el('button', 'kb'); k.dataset.key = `re${i}`; k.title = 'Change the key'; k.onclick = () => app.capture(k.dataset.key, k); d.append(k); }
    return d;
  }));
  $('callList').append(...CALLS.map(([text, tone], i) => {
    const li = el('li', `q ${tone}`), b = el('button', 'hit'); b.dataset.call = i;
    b.onclick = () => { if (app.inRoom()) { if (!call(i)) toast('One call every 2 seconds.'); } else speak(callText(i)); };
    const edit = el('button', 'ib'); edit.innerHTML = icon('pen'); edit.setAttribute('aria-label', `Change the words of ${text}`);
    edit.onclick = () => {
      const box = Object.assign(el('input'), { value: callText(i), maxLength: 18, spellcheck: false });
      let over = false;
      const done = (keep) => { if (over) return; over = true; const v = clean(box.value, 18); if (keep) { if (v && v !== text) S.calls[i] = v; else delete S.calls[i]; save(); } box.replaceWith(b); li.className = `q ${S.calls[i] ? '' : tone}`; drawKeys(); };
      box.onblur = () => done(true); box.onkeydown = (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); };
      b.replaceWith(box); box.focus(); box.select();
    };
    if (S.calls[i]) li.className = 'q';
    const k = el('button', 'keyc'); k.dataset.key = `call${i}`; k.title = 'Change the key'; k.onclick = () => app.capture(k.dataset.key, k);
    li.append(b, edit, k); return li;
  }));
  $('soundVol').value = S.soundVol; $('soundVolText').textContent = `${S.soundVol}%`;
  $('soundVol').oninput = () => { S.soundVol = +$('soundVol').value; $('soundVolText').textContent = `${S.soundVol}%`; };
  $('soundVol').onchange = save;
  $('callVoice').checked = S.callVoice; $('callVoice').onchange = () => { S.callVoice = $('callVoice').checked; save(); };
  drawKeys(); drawVoice(); badge();
}
