import { CONFIG } from './config.js';
import { Rooms, SEATS, cleanCode, showCode, validCode } from './room.js';
import { Mesh, LEVELS } from './voice.js';
import { $, icon, T, call, quiet, listen, S, save, toast, face, dialog } from './ui.js';
import { net } from './net.js';
import { account, photoOf } from './account.js';
import { Play, spell, badge as rankBadge } from './play.js';
import { Mic } from './mic.js';
import { stage } from './stage.js';
import { drawCard } from './card.js';
import * as people from './people.js';
import * as fun from './fun.js';
import { song, line, card } from './song.js';

// ---- state -------------------------------------------------------------------------------------
let mesh = null, mic = null, muted = false, deafened = false, pttDown = false, pttTimer = 0;
let mini = false, visible = true, busy = false, relayReady = false, about = { version: CONFIG.version, engine: '', installed: false };
const players = new Map(); // uid -> { n, name, sid, gone }
const goodbye = new Map(); // uid -> sid of players who said they were leaving
const strips = [];

const rooms = new Rooms({
  seats: onSeats,
  message: (from, sid, m) => { if (mesh && goodbye.get(from) !== sid) mesh.message(from, sid, m); },
  online: () => paint(),
  // Losing the seat does not matter while voice links are still up, so a live call is never ended here.
  lost: (e) => {
    if (e.code === 'moved') { leaveRoom(true).then(() => say(e.message, true)); return; }
    if (mesh && ![...mesh.peers.values()].some((p) => p.up)) leaveRoom().then(() => say(e.message, true));
  },
});

// ---- time on playigi.com ------------------------------------------------------------------------
const play = new Play({
  counted: (day, sec) => { if (account.me?.show) account.addPlay(day, sec); },
  changed: (on) => { shareGame(); if (!on) account.flush(); if (mesh) paint(); people.drawPlaytime(); },
});
/** Whether this player wants others to see their play time. */
const sharing = () => (account.me ? account.me.show : S.play === true);
function shareGame() {
  const now = sharing() ? (play.playing() ? play.elapsed() : null) : undefined;
  mesh?.setGame(now);
  mesh?.setRank(sharing() && account.me ? people.myRank() : -1);
  account.setGame(now ?? null);
}

// ---- the song this player is listening to ---------------------------------------------------------
let singing = null, hearing = null;
function watchSong() {
  const on = S.song === true && !!(account.me || mesh);
  if (on !== hearing) { hearing = on; quiet('song_watch', { on }); }
  if (!on) setSong(null);
}
function setSong(s) {
  if (!s && !singing) return;
  singing = s;
  mesh?.setSong(s); account.setSong(s);
  if (mesh) paint();
  people.drawMySong();
}
/** Asked once, on the first screen after the update. Nothing is read before the answer is yes. */
let asking = false;
async function askSong() {
  if (S.song !== null || asking || !S.consent || $('start').hidden || document.querySelector('dialog[open]')) return;
  asking = true;
  S.song = await dialog($('askSong')) === 'yes'; save(); asking = false; $('song').checked = S.song;
  watchSong();
}

let watched = null, nearby = null;
/** The Windows shell looks at the front window only while this is on. */
function watchGame() {
  const on = sharing() && !!(account.me || mesh);
  if (on !== watched) { watched = on; quiet('play_watch', { on }); if (!on) play.stop(); }
  // In a room, the game being in front also brings up the overlay, lowers its sound and turns the keys on.
  const near = !!mesh;
  if (near !== nearby) { nearby = near; quiet('front_watch', { on: near }); if (!near) stage.setFront(false); }
  shareGame(); watchSong();
}
const myName = () => account.me?.name || S.name;
const myself = () => ({ name: myName(), pv: account.me?.pv || 0 });

// ---- microphone --------------------------------------------------------------------------------
async function openMic() {
  const next = await Mic.open(), old = mic;
  mic = next;
  mic.onended(() => { if (mesh) reopenMic('Your microphone was unplugged. Using the Windows default.'); });
  gate();
  mesh?.setTrack(mic.track, mic.stream);
  meter.attach();
  old?.close();
  if (mic.failed) toast('AI noise cancel could not start on this PC. Using the standard one.');
  listDevices();
}

async function reopenMic(note) {
  if (!mesh) return;
  try { await openMic(); if (note) toast(note); } catch (e) { toast(micError(e)); }
}

function closeMic() {
  meter.detach();
  mic?.close();
  mic = null;
}

/** After a change to noise cancel or the voice effect. */
function retuneMic() { if (mic && !mic.update()) reopenMic(); if (test) { stopTest(); startTest(); } if (mesh) paint(); }

function micError(e) {
  if (e.name === 'NotAllowedError') { $('micHelp').hidden = !T; return 'Windows is blocking the microphone. Allow microphone access for desktop apps, then try again.'; }
  if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') return 'No microphone found. Plug one in and try again.';
  if (e.name === 'NotReadableError') return 'Another program is holding the microphone. Close it and try again.';
  return `The microphone could not start: ${e.message}`;
}

const talking = () => !muted && !deafened && (!S.ptt || pttDown);
function gate() { mic?.enable(talking()); }

/** Your own level. Runs only while the window can be seen. */
const meter = {
  attach() {
    if (!mic) return;
    this.ctx ??= new AudioContext({ latencyHint: 'playback' });
    this.src?.disconnect();
    this.src = this.ctx.createMediaStreamSource(mic.stream);
    this.node ??= Object.assign(this.ctx.createAnalyser(), { fftSize: 512 });
    this.buf ??= new Float32Array(512);
    this.src.connect(this.node);
    this.sync();
  },
  sync() { if (this.ctx) (visible && mic ? this.ctx.resume() : this.ctx.suspend()).catch(() => {}); },
  read() {
    if (!this.src || !talking()) return 0;
    this.node.getFloatTimeDomainData(this.buf);
    let sum = 0;
    for (const v of this.buf) sum += v * v;
    return Math.sqrt(sum / this.buf.length);
  },
  detach() { this.src?.disconnect(); this.src = null; this.sync(); },
};

async function listDevices() {
  const all = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  for (const [id, kind, saved] of [['mic', 'audioinput', S.mic], ['spk', 'audiooutput', S.spk]]) {
    const list = all.filter((d) => d.kind === kind && d.deviceId && !['default', 'communications'].includes(d.deviceId));
    $(id).replaceChildren(new Option('Windows default', ''), ...list.map((d, i) => new Option(d.label || `Device ${i + 1}`, d.deviceId)));
    $(id).value = list.some((d) => d.deviceId === saved) ? saved : '';
  }
}

// ---- entering and leaving ----------------------------------------------------------------------
function ask() {
  if (S.consent) return Promise.resolve(true);
  return new Promise((done) => {
    const d = $('ask');
    d.returnValue = '';
    d.onclose = () => { const yes = d.returnValue === 'yes'; if (yes) { S.consent = true; save(); } done(yes); };
    $('askYes').onclick = () => d.close('yes');
    $('askNo').onclick = () => d.close('no');
    d.showModal();
  });
}

async function getRelay(config) {
  const stun = [{ urls: CONFIG.stun }];
  relayReady = false;
  if (!/^https:\/\/[\w.-]+\.workers\.dev(\/|$)/.test(config.relayUrl || '')) return stun;
  try {
    const r = await fetch(config.relayUrl, { method: 'POST', headers: { Authorization: `Bearer ${await net.token()}` }, signal: AbortSignal.timeout(6000) });
    const { iceServers } = await r.json();
    if (!r.ok || !Array.isArray(iceServers)) return stun;
    relayReady = true;
    return [...stun, ...iceServers];
  } catch { return stun; }
}

async function enter(kind) {
  if (busy) return;
  const name = account.me?.name || $('name').value.replace(/\s+/g, ' ').trim();
  const code = cleanCode($('code').value);
  if (!name) { say('Enter your name first.', true); $('name').focus(); return; }
  if (kind === 'join' && !validCode(code)) { say('Room codes have 8 letters and numbers, like 7KQ4-MX2P.', true); $('code').focus(); return; }
  if (!await ask()) { say('The microphone has to be on to join a room.'); return; }
  if (!account.me) S.name = name;
  if (!account.me && S.play == null) S.play = await dialog($('askPlay')) === 'yes';
  save();
  lock(true); $('micHelp').hidden = true; stopTest();
  try {
    muted = deafened = pttDown = false;
    say('Turning on your microphone…');
    await openMic();
    say(kind === 'join' ? 'Joining the room…' : 'Creating your room…');
    await rooms.prepare();
    const ice = await getRelay(await rooms.config());
    players.clear(); goodbye.clear();
    mesh = new Mesh({
      me: rooms.uid,
      send: (to, sid, m) => rooms.send(to, sid, m),
      on: { change: paint, bye: onBye, extra: fun.heard },
    });
    Object.assign(mesh, { ice, saver: S.saver, relayOnly: S.relay && relayReady, speaker: S.spk });
    mesh.setTrack(mic.track, mic.stream);
    S.last = await (kind === 'join' ? rooms.join(code, myself()) : rooms.create(myself()));
    save(); say('');
    keys(true); fun.reset(); trip = new Trip();
    watchGame(); shareRoom(); stage.setRoom(true);
    show('room');
    paint();
    return rooms.code;
  } catch (e) {
    mesh?.close(); mesh = null;
    closeMic();
    say(e instanceof DOMException ? micError(e) : e.message, true);
  } finally { lock(false); }
}

async function leaveRoom(moved = false) {
  if (!mesh) return;
  const m = mesh, was = trip;
  mesh = null; trip = null;
  keys(false);
  m.close(); stage.setRoom(false); fun.reset();
  closeMic(); // releases the microphone straight away
  players.clear();
  if (mini) setMini(false);
  show('start');
  say('');
  paint();
  account.setRoom(null); watchGame();
  if (was?.worth) { lastTrip = was; toast('Your squad card is ready.', { label: 'View', run: viewCard }); }
  await rooms.leave(moved);
  installWhenQuiet();
}

// ---- the squad card: who was there, for how long, and who talked ------------------------------------
class Trip {
  start = Date.now(); together = 0; people = new Map();
  one(uid, who) { let p = this.people.get(uid); if (!p) this.people.set(uid, p = { uid, secs: 0, talk: 0 }); p.name = who.name || p.name; p.pv = who.pv || 0; return p; }
  tick(sec) {
    const me = this.one(rooms.uid, myself());
    me.secs += sec;
    if (talking() && mesh.own > 0.012) me.talk += sec;
    let others = 0;
    for (const [uid, p] of players) if (mesh.peers.get(uid)?.up) { this.one(uid, p).secs += sec; others++; }
    if (others) this.together += sec;
  }
  get worth() { return this.together >= (window.igi?.minTrip ?? 600); }
}
let trip = null, lastTrip = null;
async function viewCard() {
  if (!lastTrip) return;
  show('card');
  const list = [...lastTrip.people.values()].filter((p) => p.secs >= 20).map((p) => ({ ...p, src: photoOf(p.uid, p.pv) }));
  $('cardPic').src = URL.createObjectURL(cardFile = await drawCard({ when: new Date(lastTrip.start), together: lastTrip.together, people: list }));
}
let cardFile = null;

/** Friends get a Join button only when the player allows it. */
function shareRoom() { account.setRoom(mesh && rooms.code && S.open ? rooms.code : null); }

async function joinFriend(code) {
  if (mesh && rooms.code === code) return show('room');
  if (mesh) await leaveRoom(); else show('start');
  $('code').value = showCode(code);
  await enter('join');
}

function lock(on) {
  busy = on;
  for (const id of ['create', 'join', 'rejoin', 'name', 'code']) $(id).disabled = on;
}

function onSeats(list) {
  if (!mesh) return;
  const seen = new Set();
  for (const s of list) {
    if (s.uid === rooms.uid) continue;
    if (goodbye.get(s.uid) === s.sid) continue;
    seen.add(s.uid);
    const known = players.get(s.uid);
    const peer = mesh.add(s.uid, s.sid);
    if (!known) { peer.setVolume(S.volumes[s.uid] ?? 1); tone(true); fun.note(`${String(s.name).slice(0, 16)} joined`); }
    players.set(s.uid, { n: s.n, name: String(s.name).slice(0, 16), sid: s.sid, pv: s.pv || 0, gone: 0 });
  }
  for (const [uid, p] of players) if (!seen.has(uid) && !p.gone) p.gone = performance.now();
  paint();
}

/** sid names the sign-in that said goodbye. The same player may already be back from another PC. */
function onBye(uid, sid) {
  goodbye.set(uid, sid);
  if (players.get(uid)?.sid === sid) drop(uid);
}

function drop(uid) {
  const p = players.get(uid);
  if (!p) return;
  players.delete(uid); stage.gone(uid); fun.note(`${p.name} left`);
  mesh?.remove(uid);
  tone(false);
  paint();
}

// ---- mute, deafen, push to talk ----------------------------------------------------------------
function setMute(on) {
  if (!mesh) return;
  if (deafened && !on) deafened = false;
  muted = on;
  sync();
}
function setDeafen(on) { if (!mesh) return; deafened = on; sync(); }
function sync() { gate(); mesh?.setState({ muted: muted || deafened, deafened }); paint(); }

function setTalk(down) {
  clearTimeout(pttTimer);
  if (down) { pttDown = true; gate(); paint(); } else pttTimer = setTimeout(() => { pttDown = false; gate(); paint(); }, 180); // keeps the last word whole
}

function keys(on) {
  if (!on) { clearTimeout(pttTimer); pttDown = false; }
  quiet('set_keys', { ptt: on && S.ptt ? S.pttKey?.vk || 0 : 0, mute: on ? S.muteKey?.vk || 0 : 0 });
  const list = on ? Object.keys(fun.KEYS).concat(Object.keys(S.keys).filter((k) => !(k in fun.KEYS))).map((id) => ({ id, key: fun.keyFor(id) })).filter((x) => x.key).map(({ id, key }) => ({ id, vk: key.vk, mods: key.mods || 0 })) : [];
  quiet('set_hotkeys', { list });
}

const tone = (up) => { if (mesh && !deafened) chime(...(up ? [440, 659] : [587, 392])); };
function chime(from, to) {
  if (!S.tones) return;
  const ctx = new AudioContext();
  if (S.spk) ctx.setSinkId?.(S.spk).catch(() => {});
  const g = ctx.createGain(), o = ctx.createOscillator(), t = ctx.currentTime;
  o.type = 'triangle';
  o.frequency.setValueAtTime(from, t); o.frequency.setValueAtTime(to, t + 0.09);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.09, t + 0.015); g.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
  o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.28);
  o.onended = () => ctx.close();
}

// ---- drawing -----------------------------------------------------------------------------------
const SUBS = { settings: 'Settings', diag: 'Connection details', profile: 'Your profile', friends: 'Friends', playtime: 'Play time', chat: 'Room chat', sounds: 'Sounds', calls: 'Quick calls', ingame: 'In game', rank: 'Your rank', card: 'Squad card' };
let trail = []; // the screens to step back through
function show(id) {
  for (const s of ['sign', 'start', 'room', ...Object.keys(SUBS)]) $(s).hidden = s !== id;
  const sub = !!SUBS[id];
  if (!sub) trail = []; else if (trail.includes(id)) trail.length = trail.indexOf(id) + 1; else trail.push(id);
  $('shell').dataset.on = id;
  $('back').hidden = !sub;
  $('openSettings').hidden = sub;
  $('toMini').hidden = id !== 'room';
  $('openProfile').hidden = !account.me || id === 'profile';
  $('barTitle').innerHTML = sub ? `<b>${SUBS[id]}</b>` : 'IGI&nbsp;<b>1072</b>';
  if (id !== 'ingame') stopTest();
  if (id === 'start') $('rejoin').hidden = !S.last || !(($('rejoin').textContent = `Rejoin ${showCode(S.last)}`));
  if (id === 'diag') drawDiag();
  if (id === 'start') setTimeout(askSong, 700);
  if (id === 'sounds' || id === 'calls') fun.drawKeys();
  lobby();
}
function goBack() { trail.pop(); const last = trail.at(-1); if (last) show(last); else home(); }
/** The screen to return to. */
const home = () => show(mesh ? 'room' : account.me || S.guest ? 'start' : 'sign');

function lobby() {
  const { me } = account;
  if (me) face($('openProfile').firstElementChild, me, lobby);
  $('nameRow').hidden = !!me; $('tiles').hidden = !me; $('toSign').hidden = !!me;
  if (!me) { $('nowPlaying').hidden = true; return; }
  const on = [...account.friends.values()].filter((f) => f.on), playing = on.filter((f) => f.game).length, asks = account.requests.size;
  $('tileFriends').textContent = asks ? `${asks} request${asks > 1 ? 's' : ''}` : playing ? `${playing} playing` : on.length ? `${on.length} online` : account.friends.size ? 'None online' : 'Add friends';
  $('tileFriends').classList.toggle('hot', !!(asks || playing));
  $('tilePlay').textContent = me.show ? spell(people.myWeek()) : 'Off';
  // Friends in one room, so a single click joins them.
  const byRoom = Map.groupBy(on.filter((f) => f.room), (f) => f.room), [code, list] = [...byRoom].sort((a, b) => b[1].length - a[1].length)[0] || [];
  $('nowPlaying').hidden = !list || !!mesh;
  if (!list) return;
  $('nowFaces').replaceChildren(...list.slice(0, 3).map((f) => { const li = document.createElement('li'); li.className = 'face'; face(li, f, lobby); return li; }));
  $('nowWho').textContent = list.length === 1 ? `${list[0].name} is in a room` : list.length === 2 ? `${list[0].name} and ${list[1].name}` : `${list.length} friends in a room`;
  $('nowWhere').textContent = list.some((f) => f.game) ? 'Playing now' : 'Not playing yet';
  $('nowJoin').onclick = () => joinFriend(code);
}

function say(text, bad = false) { $('startMsg').textContent = text; $('startMsg').classList.toggle('bad', bad); }

function buildStrips() {
  for (let n = 1; n <= SEATS; n++) {
    const li = document.createElement('li');
    li.className = 'tile empty';
    li.innerHTML = '<span class="ph"><span class="face"></span></span><div class="who"><b></b><small></small><canvas width="156" height="28"></canvas><span class="sgl" hidden></span></div><i class="trk"></i><input class="vol" type="range" min="0" max="200" step="5" hidden><span class="pct"></span><button class="more" hidden></button><button class="add" hidden aria-label="Invite a friend"></button>';
    const q = (s) => li.querySelector(s);
    const s = { li, face: q('.face'), name: q('b'), info: q('small'), cv: q('canvas'), song: q('.sgl'), trk: q('.trk'), vol: q('.vol'), pct: q('.pct'), more: q('.more'), add: q('.add'), hist: new Float32Array(20), uid: null, flat: false, held: 0 };
    s.add.onclick = askFriend;
    s.more.onclick = () => playerBox(s.uid);
    s.vol.oninput = () => {
      const v = +s.vol.value;
      mesh?.peers.get(s.uid)?.setVolume(v / 100);
      s.pct.textContent = `${v}%`; s.trk.style.width = `${v / 2}%`;
    };
    s.vol.onpointerdown = () => li.classList.add('drag');
    s.vol.onpointerup = s.vol.onpointercancel = () => li.classList.remove('drag');
    s.vol.onchange = () => { if (s.uid) keepVolume(s.uid, +s.vol.value / 100); };
    s.vol.ondblclick = () => { s.vol.value = 100; s.vol.oninput(); s.vol.onchange(); };
    $('strips').append(li);
    strips.push(s);
    const pip = document.createElement('li');
    pip.className = 'none'; pip.innerHTML = '<span class="face"></span>';
    $('pips').append(pip);
    s.pip = pip; s.pipFace = pip.firstChild;
  }
}
function keepVolume(uid, v) { S.volumes[uid] = v; const k = Object.keys(S.volumes); if (k.length > 60) delete S.volumes[k[0]]; save(); }

/** Volume and sounds for one player. */
let boxed = null;
const hushed = new Set(); // players whose calls, sounds and reactions are off, until the app closes
function playerBox(uid) {
  const who = players.get(uid), p = mesh?.peers.get(uid);
  if (!who || !p) return;
  face($('pFace'), { uid, ...who }); $('pName').textContent = who.name;
  $('pInfo').textContent = [status(uid)[0], delayOf(p)].filter(Boolean).join(', ');
  boxed = uid; card($('pSong'), p.song);
  $('pVol').value = Math.round(p.volume * 100); $('pVolText').textContent = `${$('pVol').value}%`;
  $('pVol').oninput = () => { const v = +$('pVol').value; p.setVolume(v / 100); $('pVolText').textContent = `${v}%`; const s = strips.find((x) => x.uid === uid); if (s) { s.vol.value = v; s.vol.oninput(); } };
  $('pVol').onchange = () => keepVolume(uid, +$('pVol').value / 100);
  $('pFun').checked = !hushed.has(uid);
  $('pFun').onchange = () => { if ($('pFun').checked) hushed.delete(uid); else hushed.add(uid); };
  dialog($('playerBox'));
}

async function askFriend() {
  if (account.me) return people.openFriends();
  if (await copy(showCode(rooms.code))) toast('Room code copied. Send it to a friend.');
}

const game = (sec) => `In game ${spell(sec)}`;
const delayOf = (p) => (p.stats.rtt == null ? '' : `${p.stats.path === 'relay' ? 'relay ' : ''}${p.stats.rtt} ms`);
/** What to say about another player: [text, look]. */
function status(uid) {
  const p = mesh.peers.get(uid), who = players.get(uid);
  if (!p) return ['', ''];
  if (p.state === 'blocked') return [relayReady ? 'Can’t connect yet' : 'Needs a relay', 'bad'];
  if (p.state === 'reconnecting') return ['Reconnecting…', 'warn'];
  if (p.state === 'connecting') return ['Connecting…', ''];
  if (Math.max(p.want, 0) === 2 || who?.gone) return ['Weak connection', 'warn'];
  if (p.deafened) return ['Deafened', ''];
  if (p.game) return [spell((performance.now() - p.game) / 1000), 'g'];
  return [p.game === null ? 'Not playing' : 'In room', ''];
}
const EFFECT = { radio: 'Radio voice', deep: 'Deep voice', robot: 'Robot voice', chipmunk: 'Chipmunk voice' };
function myStatus() {
  if (deafened) return ['Deafened', ''];
  if (S.ptt && !muted) return [pttDown ? 'Talking' : `Hold ${S.pttKey?.name || 'a key'}`, ''];
  if (!muted && EFFECT[S.voice]) return [EFFECT[S.voice], 'warn'];
  if (sharing() && play.playing()) return [spell(play.elapsed()), 'g'];
  return [muted ? 'Muted' : 'You', ''];
}

function put(s, uid, who, text, cls, off, rank = -1, tune = null) {
  line(s.song, uid ? tune : null);
  const name = who?.name || '';
  if (s.uid !== uid) {
    s.uid = uid; s.hist.fill(0); s.flat = false; s.held = 0;
    const other = uid && uid !== rooms.uid;
    s.vol.hidden = s.more.hidden = !other;
    s.li.classList.toggle('empty', !uid); s.li.classList.toggle('other', !!other); s.li.classList.remove('on');
    s.pip.className = uid ? '' : 'none';
    if (other) { s.vol.value = Math.round((S.volumes[uid] ?? 1) * 100); s.vol.oninput(); } else { s.trk.style.width = 0; s.pct.textContent = ''; }
  }
  if (uid) { face(s.face, { uid, ...who }, paint); face(s.pipFace, { uid, ...who }, paint); } else if (s.face.dataset.face !== '+') { s.face.dataset.face = '+'; s.face.innerHTML = icon('plus'); }
  const key = `${name}|${text}|${cls}|${off}|${rank}`;
  if (s.key === key) return;
  s.key = key;
  s.name.replaceChildren(Object.assign(document.createElement('span'), { textContent: name, title: name }));
  if (rank >= 0) s.name.insertAdjacentHTML('beforeend', rankBadge(rank));
  if (off) s.name.insertAdjacentHTML('beforeend', icon('mic-off'));
  s.name.hidden = !name;
  s.info.innerHTML = cls === 'g' ? icon('aim') : ''; s.info.append(text); s.info.className = cls;
  if (uid) { s.vol.setAttribute('aria-label', `Volume for ${name}`); s.more.setAttribute('aria-label', `Options for ${name}`); s.more.title = `Options for ${name}`; }
  s.li.classList.toggle('away', cls === 'warn' && text.startsWith('Reconnecting'));
}

function paint() {
  quietTray();
  if (!mesh || !rooms.code) return;
  $('roomCode').textContent = showCode(rooms.code);
  const rows = new Map([[rooms.seat, rooms.uid]]);
  const late = [];
  for (const [uid, p] of players) if (!p.gone && !rows.has(p.n)) rows.set(p.n, uid); else late.push(uid);
  for (const uid of late) for (let n = 1; n <= SEATS; n++) if (!rows.has(n)) { rows.set(n, uid); break; }
  const count = players.size + 1;
  $('roomSub').textContent = !rooms.online ? 'Room server offline' : count === 1 ? 'Send this code to friends' : `${count} of ${rooms.size} players`;
  let asked = false;
  const first = Math.min(...rows.keys());
  $('strips').classList.toggle('few', rooms.size <= 6 && count <= 6); $('pips').classList.toggle('many', count > 5);
  strips.forEach((s, i) => {
    const uid = rows.get(i + 1);
    s.li.hidden = !uid && i >= rooms.size;
    s.li.classList.toggle('host', !!uid && i + 1 === first);
    if (!uid) {
      const next = !asked;
      asked = true;
      s.add.hidden = !next; s.li.classList.toggle('call', next);
      return put(s, null, null, next ? 'Invite a friend' : 'Free place', '', false);
    }
    s.add.hidden = true; s.li.classList.remove('call');
    if (uid === rooms.uid) return put(s, uid, myself(), ...myStatus(), muted || deafened, mesh.rank, singing);
    return put(s, uid, players.get(uid), ...status(uid), mesh.peers.get(uid)?.muted, mesh.peers.get(uid)?.rank, mesh.peers.get(uid)?.song);
  });
  const m = $('mute'), off = muted || deafened;
  m.setAttribute('aria-pressed', off);
  m.classList.toggle('talk', !off && S.ptt && pttDown);
  m.innerHTML = icon(off ? 'mic-off' : 'mic') + `<span>${off ? 'Unmute' : S.ptt ? (pttDown ? 'Talking' : `Hold ${S.pttKey?.name || '…'}`) : 'Mute'}</span>`;
  $('deafen').setAttribute('aria-pressed', deafened);
  $('deafen').innerHTML = icon(deafened ? 'ear-off' : 'ear') + `<span>${deafened ? 'Undeafen' : 'Deafen'}</span>`;
  $('miniMute').className = `ib mm${off ? ' off' : ''}`;
  $('miniMute').innerHTML = icon(off ? 'mic-off' : 'mic');
  $('miniMute').setAttribute('aria-label', off ? 'Unmute' : 'Mute');
}

let trayKey = '';
function quietTray() {
  const inRoom = !!mesh && !!rooms.code;
  const tip = inRoom ? `IGI 1072: ${players.size + 1} in room${deafened ? ', deafened' : muted ? ', muted' : ''}` : 'IGI 1072';
  const key = `${inRoom}${muted}${deafened}${tip}`;
  if (key === trayKey) return;
  trayKey = key;
  quiet('tray_state', { inRoom, muted, deafened, tip });
}

let colours = {};
function readColours() { const c = getComputedStyle(document.documentElement); colours = { live: c.getPropertyValue('--live'), dim: c.getPropertyValue('--dim') }; strips.forEach((s) => { s.flat = false; }); }

function wave(s) {
  const c = s.cv.getContext('2d'), { width: w, height: h } = s.cv, { hist } = s;
  c.clearRect(0, 0, w, h);
  let flat = true;
  for (let i = 0; i < hist.length; i++) {
    const v = hist[i], on = v > 0.04;
    if (on) flat = false;
    const bh = Math.max(4, v * h);
    c.fillStyle = on ? colours.live : colours.dim;
    c.globalAlpha = on ? 0.25 + 0.75 * (i / hist.length) : 0.28;
    c.beginPath(); c.roundRect(i * 8, (h - bh) / 2, 4, bh, 2); c.fill();
  }
  s.flat = flat;
}

/** Ten times a second while in a room, also in the tray: who is talking, for the overlay, the game sound and the squad card. */
function listenIn() {
  if (!mesh || !rooms.code) return;
  mesh.peers.forEach((p, uid) => {
    if (p.loudness() < 0.012) return;
    const who = players.get(uid);
    if (!who) return;
    stage.talking(uid, { name: who.name, src: photoOf(uid, who.pv) }, false);
    if (trip) trip.one(uid, who).talk += 0.1;
  });
  stage.tick();
}

let last = 0;
/** 20 times a second while the window is visible. Does nothing in the tray. */
function animate() {
  if (!mesh || !visible) return;
  const t = performance.now();
  if (mini && t - last < 95) return;
  last = t;
  const names = [];
  let who = null;
  for (const s of strips) {
    if (!s.uid) { if (!s.flat) { s.cv.getContext('2d').clearRect(0, 0, 156, 28); s.flat = true; } continue; }
    const me = s.uid === rooms.uid;
    const x = me ? meter.read() : mesh.peers.get(s.uid)?.loudness() || 0;
    if (x > 0.01) s.held = t;
    const on = t - s.held < 260 && s.held > 0;
    if (on !== s.on) { s.on = on; s.li.classList.toggle('on', on); s.pip.classList.toggle('on', on); }
    if (on) { names.push(me ? 'You' : players.get(s.uid)?.name); who ??= s.uid; }
    if (mini || $('room').hidden) continue;
    s.hist.copyWithin(0, 1);
    s.hist[s.hist.length - 1] = x > 0.003 ? Math.min(1, Math.max(0, (20 * Math.log10(x) + 52) / 44)) : 0;
    if (!s.flat || s.hist[s.hist.length - 1] > 0.04) wave(s);
  }
  if (mini) {
    // The second line belongs to whoever is talking, or to the player when it is quiet.
    const theirs = who && who !== rooms.uid ? mesh.peers.get(who)?.game : 0;
    const sec = theirs ? (t - theirs) / 1000 : theirs === 0 && sharing() && play.playing() ? play.elapsed() : -1;
    const text = names.length ? names.join(', ') : 'Quiet';
    if ($('miniName').firstChild.textContent !== text) $('miniName').firstChild.textContent = text;
    const sub = sec < 0 ? '' : game(sec);
    if ($('miniName').lastChild.textContent !== sub) $('miniName').lastChild.textContent = sub;
  }
}

const mb = (b) => (b / 1e6 >= 100 ? (b / 1e6).toFixed(0) : (b / 1e6).toFixed(1));
let minute = 0, minutes = 0, ticked = 0;
function everySecond() {
  play.check();
  if (visible) { people.drawSongs(); if ($('playerBox').open) card($('pSong'), mesh?.peers.get(boxed)?.song); people.drawPlaytime(); if (Date.now() - minute > 60e3) { people.drawFriends(); lobby(); } }
  if (Date.now() - minute > 60e3) { minute = Date.now(); shareGame(); if (++minutes % 5 === 0) account.flush(); }
  if (!mesh) return;
  const t = performance.now();
  trip?.tick(Math.min(5, (t - ticked) / 1000)); ticked = t;
  for (const [uid, p] of players) if (p.gone && !mesh.peers.get(uid)?.up && t - p.gone > 60e3) drop(uid);
  if (!visible || mini) return;
  let up = 0, down = 0; const pings = [];
  mesh.peers.forEach((p) => { up += p.stats.up; down += p.stats.down; if (p.up && p.stats.rtt != null) pings.push(p.stats.rtt); });
  const cell = (id, v, unit) => { $(id).innerHTML = `${v}<small>${unit}</small>`; };
  cell('mUp', Math.round(up / 1000), 'kbps'); cell('mDown', Math.round(down / 1000), 'kbps');
  cell('mUsed', mb(mesh.total.up + mesh.total.down), 'MB');
  cell('mPing', pings.length ? Math.round(pings.reduce((a, b) => a + b) / pings.length) : '–', 'ms');
  paint();
  if (!$('diag').hidden) drawDiag();
}

// ---- connection details ------------------------------------------------------------------------
const rowsOf = (p) => [
  ['Path', p.up ? `${p.stats.path === 'relay' ? 'Relay' : 'Direct'} ${p.stats.proto}` : p.state], ['Quality', p.level === 1 && p.want < 1 && p.theirWant < 2 ? 'Data Saver' : LEVELS[Math.max(p.level, 0)].name],
  ['Delay', p.stats.rtt == null ? '–' : `${p.stats.rtt} ms`], ['Lost', `${(p.stats.loss * 100).toFixed(1)}%`],
  ['Up', `${Math.round(p.stats.up / 1000)} kbps`], ['Down', `${Math.round(p.stats.down / 1000)} kbps`],
  ['Jitter', p.stats.jitter == null ? '–' : `${p.stats.jitter} ms`], ['Packets', `${LEVELS[Math.max(p.level, 0)].ptime} ms`],
];
const facts = () => [
  ['App', `${about.version} ${about.installed ? 'installed' : 'portable'}`], ['WebView2', about.engine || navigator.userAgent.match(/Edg\/([\d.]+)|Chrome\/([\d.]+)/)?.slice(1).find(Boolean) || '–'],
  ['Room server', rooms.online ? 'Connected' : mesh ? 'Offline' : 'Not in a room'], ['Relay', mesh ? (relayReady ? 'Ready' : 'Not set up') : '–'],
  ['Account', account.me ? 'Signed in' : 'Guest'], ['Data Saver', S.saver ? 'On' : 'Off'], ['Noise cancel', { ai: mic?.failed ? 'AI could not start' : 'AI', std: 'Standard', off: 'Off' }[S.noise]], ['Microphone', mic?.label || 'Off'],
  ['Used', mesh ? `${mb(mesh.total.up)} MB up, ${mb(mesh.total.down)} MB down` : '–'],
];
const dl = (el, rows, wrap) => el.replaceChildren(...rows.flatMap(([k, v]) => {
  const dt = document.createElement('dt'), dd = document.createElement('dd');
  dt.textContent = k; dd.textContent = v; dd.title = v;
  if (!wrap) return [dt, dd];
  const d = document.createElement('div'); d.append(dt, dd); return [d];
}));
function drawDiag() {
  const box = $('links');
  const list = mesh ? [...mesh.peers.values()] : [];
  if (!list.length) box.innerHTML = '<p class="hint">Join a room with a friend to see each link here.</p>';
  else box.replaceChildren(...list.map((p) => {
    const d = document.createElement('div'); d.className = 'lnk';
    const b = document.createElement('b'); b.textContent = players.get(p.uid)?.name || 'Player';
    const l = document.createElement('dl'); dl(l, rowsOf(p), true);
    d.append(b, l); return d;
  }));
  dl($('facts'), facts());
}
function report() {
  const out = [`IGI 1072 report, ${new Date().toISOString().slice(0, 16)}Z`, ...facts().filter(([k]) => k !== 'Microphone').map((r) => r.join(': '))];
  let i = 0;
  mesh?.peers.forEach((p) => out.push(`Player ${++i}: ${rowsOf(p).map((r) => r.join(' ')).join(', ')}`));
  return out.join('\n');
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const t = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(t); t.select();
    const ok = document.execCommand('copy'); t.remove(); return ok;
  }
}

// ---- microphone test ---------------------------------------------------------------------------
let test = null;
async function startTest() {
  if (!await ask()) return;
  const t = test = { before: new Float32Array(79), after: new Float32Array(79) };
  $('test').textContent = 'Stop';
  try {
    t.mic = mic || await Mic.open();
    if (test !== t) { if (t.mic !== mic) t.mic.close(); return; }
    const level = (v) => (v > 0.0008 ? Math.min(1, Math.max(0, (20 * Math.log10(v) + 58) / 50)) : 0);
    const add = (a, v) => { a.copyWithin(0, 1); a[a.length - 1] = level(v); };
    if (t.mic.node) t.mic.levels((v) => { add(t.before, v.before); add(t.after, v.after); });
    else {
      t.ctx = new AudioContext();
      const an = Object.assign(t.ctx.createAnalyser(), { fftSize: 2048 }), buf = new Float32Array(2048);
      t.ctx.createMediaStreamSource(t.mic.stream).connect(an);
      t.read = setInterval(() => { an.getFloatTimeDomainData(buf); let x = 0; for (const v of buf) x += v * v; x = Math.sqrt(x / 2048); add(t.before, x); add(t.after, x); }, 50);
    }
    t.timer = setInterval(() => { trace($('lvBefore'), t.before, colours.dim); trace($('lvAfter'), t.after, colours.live); }, 60);
    listDevices();
  } catch (e) { stopTest(); toast(micError(e)); }
}
function trace(cv, a, colour) {
  const c = cv.getContext('2d'), { width: w, height: h } = cv;
  c.clearRect(0, 0, w, h); c.fillStyle = colour;
  a.forEach((v, i) => { const bh = Math.max(5, v * h); c.beginPath(); c.roundRect(i * 8, (h - bh) / 2, 5, bh, 2.5); c.fill(); });
}
function stopTest() {
  if (!test) return;
  const t = test;
  test = null;
  clearInterval(t.timer); clearInterval(t.read); t.ctx?.close(); t.mic?.levels(null);
  if (t.mic && t.mic !== mic) t.mic.close();
  $('test').textContent = 'Test';
  idleTrace();
}
const NOISE = { off: 'Nothing is removed. Uses the least CPU.', std: 'Removes steady noise such as a fan. Built into Windows WebView2.', ai: 'Also removes keyboard and mouse clicks. Uses a little more CPU.' };
function idleTrace() { const flat = new Float32Array(79); trace($('lvBefore'), flat, colours.dim); trace($('lvAfter'), flat, colours.dim); }
function drawIngame() {
  [...$('noise').children].forEach((b) => b.setAttribute('aria-selected', b.dataset.v === S.noise));
  $('noiseHint').textContent = NOISE[S.noise];
  [...$('corner').children].forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === S.corner));
  $('duckRow').hidden = !S.duck; $('duckTo').value = S.duckTo; $('duckText').textContent = `to ${S.duckTo}%`;
  if (!test) idleTrace();
}

// ---- settings ----------------------------------------------------------------------------------
const keyName = (k) => (k ? k.name : 'None');
let waiting = null, waitingFor = null;
function capture(which, button) {
  waiting = which; waitingFor = button || $(which);
  waitingFor.classList.add('wait'); waitingFor.textContent = 'Press a key';
}
function captured(k) {
  const which = waiting, button = waitingFor;
  waiting = waitingFor = null;
  button.classList.remove('wait');
  if (button.dataset.key) {
    if (k !== undefined) {
      // One key does one thing.
      if (k) for (const id of Object.keys(fun.KEYS).concat(Object.keys(S.keys))) { const o = fun.keyFor(id); if (o && o.vk === k.vk && (o.mods || 0) === (k.mods || 0)) S.keys[id] = null; }
      S.keys[which] = k;
      save();
    }
    fun.drawKeys(); if (mesh) keys(true);
    return;
  }
  if (k !== undefined) S[which] = k;
  if (which === 'pttKey' && !S.pttKey) { S.ptt = false; $('ptt').checked = false; }
  save(); button.textContent = keyName(S[which]);
  if (mesh) keys(true);
  gate(); paint();
}
const MOUSE = { 1: [4, 'Middle mouse'], 3: [5, 'Mouse 4'], 4: [6, 'Mouse 5'] };

function bindSettings() {
  for (const id of ['ec', 'agc', 'tones', 'saver', 'relay', 'light', 'ptt', 'overlay', 'duck', 'notify', 'xmas', 'song']) {
    $(id).checked = S[id];
    $(id).onchange = () => { S[id] = $(id).checked; save(); effects[id]?.(); };
  }
  for (const k of ['pttKey', 'muteKey']) { $(k).textContent = keyName(S[k]); $(k).onclick = () => (waiting === k ? captured() : capture(k)); }
  $('mic').onchange = () => { S.mic = $('mic').value; save(); reopenMic(); if (test) { stopTest(); startTest(); } };
  $('spk').onchange = () => { S.spk = $('spk').value; save(); mesh?.setSpeaker(S.spk); if (test) { stopTest(); startTest(); } };
  $('boot').onchange = async () => {
    const want = $('boot').checked;
    try { $('boot').checked = !!await call('autostart_set', { on: want }); } catch (e) { $('boot').checked = !want; toast(String(e)); }
  };
  for (const b of $('noise').children) b.onclick = () => { S.noise = b.dataset.v; save(); drawIngame(); retuneMic(); };
  for (const b of $('corner').children) b.onclick = () => { S.corner = b.dataset.v; save(); drawIngame(); stage.sync(); };
  $('duckTo').oninput = () => { S.duckTo = +$('duckTo').value; $('duckText').textContent = `to ${S.duckTo}%`; };
  $('duckTo').onchange = save;
  $('upd').onclick = () => checkUpdate(true);
  $('open').onchange = () => { S.open = $('open').checked; save(); shareRoom(); };
  $('play').onchange = () => { S.play = $('play').checked; save(); watchGame(); if (mesh) paint(); };
}
const effects = {
  song: () => watchSong(), overlay: () => { watchGame(); stage.sync(); }, duck: () => { drawIngame(); watchGame(); stage.tick(); }, xmas: () => { S.light = $('light').checked; theme(); }, ec: () => reopenMic(), agc: () => reopenMic(),
  saver: () => mesh?.setState({ saver: S.saver }),
  relay: () => { if (mesh) toast('This takes effect the next time you join a room.'); },
  light: theme,
  ptt: () => { if (S.ptt && !S.pttKey) capture('pttKey'); if (mesh) keys(true); gate(); paint(); },
};
// ---- looks --------------------------------------------------------------------------------------
/** The Christmas look ends by itself after 1 January 2027 and does not come back. */
const festive = () => S.xmas && Date.now() < +new Date(2027, 0, 2);
let xmas = null;
function theme() {
  const on = festive();
  document.documentElement.dataset.theme = S.light && !on ? 'light' : 'dark';
  $('xmasRow').hidden = Date.now() >= +new Date(2027, 0, 2);
  $('light').disabled = on;
  if (on && !xmas) import('../xmas/xmas.js').then((m) => { xmas = m; if (festive()) m.start($('shell')); greet(); setTimeout(readColours, 300); }).catch(() => {});
  else if (on) xmas.start($('shell')); else xmas?.stop();
  greet(); readColours();
}
function greet() { const n = account.me?.name; $('greet').textContent = festive() ? `${Date.now() < +new Date(2026, 11, 31) ? 'Merry Christmas' : 'Happy New Year'}${n ? `, ${n}` : ''}` : 'Talk. Play. Survive.'; }

function openIngame() { drawIngame(); show('ingame'); }
function openSettings() {
  people.drawAccount();
  listDevices();
  quiet('autostart_get').then((on) => { $('boot').checked = !!on; });
  $('relay').disabled = !!mesh && !relayReady;
  $('relayHint').textContent = mesh && !relayReady ? 'Not available: the relay has not been set up yet.' : 'Hides your IP address from other players.';
  show('settings');
}

// ---- updates -----------------------------------------------------------------------------------
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
let ready = ''; // the version that has been downloaded and checked
async function checkUpdate(byHand) {
  const note = $('updMsg');
  if (ready) return install();
  if (byHand) note.textContent = 'Checking…';
  try {
    const r = await fetch(`https://api.github.com/repos/${CONFIG.repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(8000) });
    if (r.status === 404) { note.textContent = 'You have the latest version.'; return; }
    if (!r.ok) throw new Error();
    const rel = await r.json(), v = String(rel.tag_name || '').replace(/^v/i, '');
    if (!/^\d+\.\d+\.\d+$/.test(v) || !newer(v, about.version)) { note.textContent = 'You have the latest version.'; return; }
    if (about.installed) return await download(v);
    note.textContent = `Version ${v} is ready to download.`;
    $('upd').textContent = 'Get it';
    $('upd').onclick = openRelease;
    if (!byHand) toast(`Version ${v} is out.`, { label: 'Get it', run: openRelease });
  } catch { if (byHand) note.textContent = 'Could not reach GitHub. Try again later.'; }
}
const openRelease = () => call('open_release', { url: `https://github.com/${CONFIG.repo}/releases/latest` }).catch((e) => toast(String(e)));

/** The shell downloads the installer and refuses it unless it carries this project's own signature. */
async function download(v) {
  const note = $('updMsg');
  note.textContent = `Getting version ${v}…`;
  try { await call('update_get', { version: v }); } catch (e) { note.textContent = `Version ${v} could not be installed: ${e}`; return; }
  ready = v;
  note.textContent = `Version ${v} is ready.`;
  $('upd').textContent = 'Restart';
  if (visible && !mesh) toast(`Version ${v} is ready.`, { label: 'Restart', run: install });
  installWhenQuiet();
}
/** Never during a call, and never while the player is looking at the window. */
function installWhenQuiet() { if (ready && !mesh && !visible && !busy) install(); }
async function install() {
  if (!ready) return;
  if (mesh) return toast('Leave the room first, then restart to update.');
  await account.flush().catch(() => {});
  call('update_run', { version: ready, hidden: !visible }).catch((e) => toast(String(e)));
}

// ---- mini bar and window -----------------------------------------------------------------------
function setMini(on) {
  mini = on;
  $('shell').classList.toggle('is-mini', on);
  $('mini').hidden = !on;
  quiet('win_mini', { on });
  if (!on) strips.forEach((s) => { s.flat = false; });
  paint();
}

account.pending = S.pending;
Object.assign(account.on, {
  changed() {
    if (account.me) { S.me = { ...account.me }; } else S.me = null;
    save();
    watchGame(); lobby(); greet(); people.drawFriends(); people.drawPlaytime();
    if (!$('settings').hidden) people.drawAccount();
    if (mesh) paint();
  },
  pending(days) { S.pending = days; save(); },
  ended(why) { people.forget(); if (mesh) leaveRoom(); S.guest = false; save(); people.showSign('in'); toast(why); },
  invite({ uid, name, code }) {
    if (mesh && rooms.code === code) return;
    chime(660, 880);
    if (visible && document.hasFocus()) toast(`${name} invites you to ${showCode(code)}`, { label: 'Join', run: () => joinFriend(code) });
    else notice({ uid, title: `${name} invites you`, text: `Room ${showCode(code)}`, yes: 'Join', act: () => joinFriend(code) });
  },
  counted: people.counted,
  started(f) {
    if (!S.notify || (mesh && f.room === rooms.code)) return;
    if (visible && !mini && document.hasFocus()) { toast(`${f.name} started playing.`, f.room ? { label: 'Join', run: () => joinFriend(f.room) } : undefined); return; }
    notice({ uid: f.uid, title: `${f.name} started playing`, text: f.room ? `In room ${showCode(f.room)}` : 'On playigi.com', yes: f.room ? 'Join' : 'Invite', act: async () => { if (f.room) return joinFriend(f.room); const code = mesh ? rooms.code : await enter('create'); if (code) { await account.invite(f.uid, code).catch(() => {}); toast(`Invite sent to ${f.name}.`); } } });
  },
});

/** A small card in the corner of the screen, for when the app is not the window in use. */
let answer = null;
function notice({ uid, title, text, yes, act }) {
  const f = account.friends.get(uid);
  answer = act;
  quiet('notice_show', { data: { title, text, yes, src: f ? photoOf(uid, f.pv) : '', name: f?.name || title } });
}

/** Opens on the right screen: the saved account, a guest, or sign in. */
async function begin() {
  show(S.me || S.guest ? 'start' : 'sign');
  try {
    if (!await account.resume(S.me)) { if (S.me) { S.me = null; save(); } if ($('start').hidden === S.guest && !mesh) home(); }
    else if (account.needsName) people.showSign('name');
    else { await people.refreshMine(); if (!$('sign').hidden) home(); }
  } catch (e) { home(); say(e.message, true); }
  lobby();
}

function start() {
  buildStrips();
  theme();
  bindSettings();
  fun.start({
    show, inRoom: () => !!mesh && !!rooms.code, me: () => ({ uid: rooms.uid || 'me', ...myself() }), who: (uid) => (uid === rooms.uid ? myself() : players.get(uid)),
    photo: (uid) => (uid === rooms.uid ? photoOf(uid, account.me?.pv) : photoOf(uid, players.get(uid)?.pv)), blocked: (uid) => hushed.has(uid),
    send: (m) => mesh?.broadcast(m), visible: () => visible && !mini, ping: () => { if (!deafened) chime(740, 740); }, voice: retuneMic, capture: (id, b) => (waiting === id ? captured() : (waiting && captured(), capture(id, b))),
  });
  people.start({ song: () => (S.song === true ? singing : undefined), setSong: (on) => { S.song = on; save(); $('song').checked = on; watchSong(); }, show, home, play, join: joinFriend, leave: leaveRoom, inviteCode: () => (mesh ? rooms.code : ''), open: async () => (mesh ? rooms.code : enter('create')), saved: () => { rooms.update(myself()); watchGame(); } });
  $('name').value = S.name;
  document.querySelectorAll('.ver').forEach((e) => { e.textContent = `Version ${about.version}`; });
  begin();

  $('enter').onsubmit = (e) => { e.preventDefault(); enter(e.submitter?.id === 'join' || (e.submitter?.id !== 'create' && $('code').value) ? 'join' : 'create'); };
  // Enter inside the code box should join, not create.
  $('code').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); enter('join'); } };
  $('code').oninput = () => { const at = $('code'), v = showCode(cleanCode(at.value)); if (v !== at.value) at.value = v; };
  $('rejoin').onclick = () => { $('code').value = showCode(S.last); enter('join'); };
  $('micHelp').onclick = () => quiet('open_mic_privacy');
  $('copy').onclick = async () => {
    if (!await copy(showCode(rooms.code))) return;
    $('copy').classList.add('done'); $('copy').querySelector('use').setAttribute('href', '#i-ok');
    setTimeout(() => { $('copy').classList.remove('done'); $('copy').querySelector('use').setAttribute('href', '#i-copy'); }, 1600);
  };
  $('mute').onclick = $('miniMute').onclick = () => setMute(!(muted || deafened));
  $('deafen').onclick = () => setDeafen(!deafened);
  $('leave').onclick = () => leaveRoom();
  $('openSettings').onclick = openSettings;
  $('openDiag').onclick = () => show('diag');
  $('back').onclick = () => { if (waiting) captured(); goBack(); };
  $('goIngame').onclick = openIngame;
  $('test').onclick = () => (test ? stopTest() : startTest());
  $('cardCopy').onclick = async () => { try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': cardFile })]); toast('Copied. Paste it into WhatsApp.'); } catch { toast('Could not copy. Use Save instead.'); } };
  $('cardSave').onclick = async () => { const b = new Uint8Array(await cardFile.arrayBuffer()); let t = ''; for (let i = 0; i < b.length; i += 32768) t += String.fromCharCode(...b.subarray(i, i + 32768)); try { await call('save_card', { png: btoa(t) }); toast('Saved in Pictures, in the IGI 1072 folder.'); } catch (e) { toast(String(e)); } };
  $('report').onclick = async () => { if (await copy(report())) toast('Report copied.'); };
  $('toMini').onclick = () => setMini(true);
  $('toFull').onclick = () => setMini(false);
  $('minimize').onclick = () => quiet('win_minimize');
  $('close').onclick = () => { quiet('win_hide'); };

  addEventListener('keydown', (e) => {
    if (waiting) {
      e.preventDefault(); e.stopPropagation();
      if (e.repeat) return;
      const combo = !!waitingFor.dataset.key;
      if (combo && ['Alt', 'Control', 'Shift', 'Meta', 'AltGraph'].includes(e.key)) return; // wait for the key that goes with it
      const mods = combo ? (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.shiftKey ? 4 : 0) : 0, with_ = `${mods & 2 ? 'Ctrl ' : ''}${mods & 1 ? 'Alt ' : ''}${mods & 4 ? 'Shift ' : ''}`;
      // With Num Lock off, Windows reports the number pad as arrows. The key itself is what was meant.
      const pad = /^Numpad(\d)$/.exec(e.code);
      captured(e.key === 'Escape' ? null : { vk: pad ? 0x60 + +pad[1] : e.keyCode, ...(combo && { mods }), name: with_ + (e.code.startsWith('Numpad') ? e.code.replace('Numpad', 'Num ') : e.code.startsWith('Key') ? e.code.slice(3) : e.code.startsWith('Digit') ? e.code.slice(5) : e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key) });
      return;
    }
    // Reloading, printing or zooming would interrupt the call.
    if (e.key === 'F5' || e.key === 'F3' || e.key === 'F7' || ((e.ctrlKey || e.metaKey) && 'rpfgujso+-=0'.includes(e.key.toLowerCase()))) e.preventDefault();
  }, true);
  for (const type of ['mousedown', 'mouseup', 'auxclick']) addEventListener(type, (e) => {
    if (e.button === 3 || e.button === 4 || e.button === 1) e.preventDefault();
    if (type === 'mousedown' && waiting && !waitingFor.dataset.key && MOUSE[e.button]) captured({ vk: MOUSE[e.button][0], name: MOUSE[e.button][1] });
  }, true);
  addEventListener('contextmenu', (e) => { if (!e.target.closest('input')) e.preventDefault(); });
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', (e) => e.preventDefault());
  addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
  addEventListener('online', () => setTimeout(() => mesh?.peers.forEach((p) => { if (!p.up) p.repairNow(); }), 800));
  const seen = (v) => { visible = v; meter.sync(); if (v) { paint(); fun.chatSeen(); } };
  document.addEventListener('visibilitychange', () => seen(!document.hidden));
  navigator.mediaDevices?.addEventListener('devicechange', () => { if (S.consent) listDevices(); });

  listen('shown', (v) => { seen(v); if (!v) installWhenQuiet(); });
  listen('play', (on) => play.report(!!on));
  listen('song', (s) => setSong(s && S.song === true ? song(s.title, s.artist, s.at, s.length) : null));
  listen('front', (on) => { stage.setFront(!!on); xmas?.rest(!!on); });
  listen('hot', (id) => { if (!waiting) fun.hotkey(id); });
  listen('notice', (yes) => { const act = answer; answer = null; if (yes && act) { quiet('win_show'); act(); } });
  listen('ptt', (d) => { if (S.ptt) setTalk(d); });
  listen('hotkey-mute', () => setMute(!(muted || deafened)));
  listen('tray', async (id) => {
    if (id === 'mute') setMute(!(muted || deafened));
    else if (id === 'deafen') setDeafen(!deafened);
    else if (id === 'leave') leaveRoom();
    else if (id === 'quit') { await Promise.race([Promise.all([leaveRoom(), account.flush()]), new Promise((r) => setTimeout(r, 1300))]); quiet('quit'); }
  });
  quiet('about').then((a) => { if (a) { about = a; if (a.unseen) { seen(false); installWhenQuiet(); } document.querySelectorAll('.ver').forEach((e) => { e.textContent = `Version ${a.version}`; }); if (!a.installed) $('updMsg').textContent = 'The portable app only tells you about new versions.'; } });

  setInterval(animate, 50);
  setInterval(listenIn, 100);
  setInterval(everySecond, 1000);
  setInterval(theme, 3600e3); // ends the Christmas look on time
  if (T) { setTimeout(() => checkUpdate(false), 5000); setInterval(() => { if (!mesh && !ready) checkUpdate(false); }, 6 * 3600e3); }
  if (CONFIG.emulator) window.igi = { get mesh() { return mesh; }, sing: (t, a, at, d) => setSong(t ? song(t, a, at, d) : null), askSong, rooms, players, account, play, get S() { return S; }, get mic() { return mic; }, report, setTalk, setMini, checkUpdate, stage, fun, viewCard, theme, notice, get trip() { return trip; }, get lastTrip() { return lastTrip; } };
}
start();
