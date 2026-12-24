import { CONFIG } from './config.js';
import { Rooms, cleanCode, showCode, validCode } from './room.js';
import { Mesh, LEVELS } from './voice.js';
import { $, icon, T, call, quiet, listen, S, save, toast, face, dialog } from './ui.js';
import { net } from './net.js';
import { account } from './account.js';
import { Play, spell } from './play.js';
import * as people from './people.js';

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
  account.setGame(now ?? null);
}
let watched = null;
/** The Windows shell looks at the front window only while this is on. */
function watchGame() {
  const on = sharing() && !!(account.me || mesh);
  if (on !== watched) { watched = on; quiet('play_watch', { on }); if (!on) play.stop(); }
  shareGame();
}
const myName = () => account.me?.name || S.name;
const myself = () => ({ name: myName(), pv: account.me?.pv || 0 });

// ---- microphone --------------------------------------------------------------------------------
async function openMic() {
  const want = {
    channelCount: 1, echoCancellation: S.ec, noiseSuppression: S.ns, autoGainControl: S.agc,
    ...(S.mic && { deviceId: { exact: S.mic } }),
  };
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: want }); } catch (e) {
    if (!S.mic || !['OverconstrainedError', 'NotFoundError'].includes(e.name)) throw e;
    delete want.deviceId; // the saved microphone is unplugged, so use the Windows default
    stream = await navigator.mediaDevices.getUserMedia({ audio: want });
  }
  const old = mic;
  mic = { stream, track: stream.getAudioTracks()[0] };
  mic.track.onended = () => { if (mesh) reopenMic('Your microphone was unplugged. Using the Windows default.'); };
  gate();
  mesh?.setTrack(mic.track, stream);
  meter.attach();
  old?.stream.getTracks().forEach((t) => { t.onended = null; t.stop(); });
  listDevices();
}

async function reopenMic(note) {
  if (!mesh) return;
  try { await openMic(); if (note) toast(note); } catch (e) { toast(micError(e)); }
}

function closeMic() {
  meter.detach();
  mic?.stream.getTracks().forEach((t) => { t.onended = null; t.stop(); });
  mic = null;
}

function micError(e) {
  if (e.name === 'NotAllowedError') { $('micHelp').hidden = !T; return 'Windows is blocking the microphone. Allow microphone access for desktop apps, then try again.'; }
  if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') return 'No microphone found. Plug one in and try again.';
  if (e.name === 'NotReadableError') return 'Another program is holding the microphone. Close it and try again.';
  return `The microphone could not start: ${e.message}`;
}

const talking = () => !muted && !deafened && (!S.ptt || pttDown);
function gate() { if (mic) mic.track.enabled = talking(); }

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
      on: { change: paint, bye: onBye },
    });
    Object.assign(mesh, { ice, saver: S.saver, relayOnly: S.relay && relayReady, speaker: S.spk });
    mesh.setTrack(mic.track, mic.stream);
    S.last = await (kind === 'join' ? rooms.join(code, myself()) : rooms.create(myself()));
    save(); say('');
    keys(true);
    watchGame(); shareRoom();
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
  const m = mesh;
  mesh = null;
  keys(false);
  m.close();
  closeMic(); // releases the microphone straight away
  players.clear();
  if (mini) setMini(false);
  show('start');
  say('');
  paint();
  account.setRoom(null); watchGame();
  await rooms.leave(moved);
  installWhenQuiet();
}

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
    if (!known) { peer.setVolume(S.volumes[s.uid] ?? 1); tone(true); }
    players.set(s.uid, { n: s.n, name: String(s.name).slice(0, 16), sid: s.sid, pv: s.pv || 0, gone: 0 });
  }
  for (const [uid, p] of players) if (!seen.has(uid) && !p.gone) p.gone = performance.now();
  paint();
}

function onBye(uid) {
  const p = players.get(uid);
  if (p) goodbye.set(uid, p.sid);
  drop(uid);
}

function drop(uid) {
  if (!players.delete(uid)) return;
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
const SUBS = { settings: 'Settings', diag: 'Connection details', profile: 'Your profile', friends: 'Friends', playtime: 'Play time' };
function show(id) {
  for (const s of ['sign', 'start', 'room', ...Object.keys(SUBS)]) $(s).hidden = s !== id;
  const sub = !!SUBS[id];
  $('back').hidden = !sub;
  $('openSettings').hidden = sub;
  $('toMini').hidden = id !== 'room';
  $('openProfile').hidden = !account.me || id === 'profile';
  $('barTitle').innerHTML = sub ? `<b>${SUBS[id]}</b>` : 'IGI&nbsp;<b>1072</b>';
  if (id !== 'settings') stopTest();
  if (id === 'start') $('rejoin').hidden = !S.last || !(($('rejoin').textContent = `Rejoin ${showCode(S.last)}`));
  if (id === 'diag') drawDiag();
  lobby();
}
/** The screen to return to. */
const home = () => show(mesh ? 'room' : account.me || S.guest ? 'start' : 'sign');

function lobby() {
  const { me } = account;
  if (me) face($('openProfile').firstElementChild, me, lobby);
  $('nameRow').hidden = !!me; $('tiles').hidden = !me; $('toSign').hidden = !!me;
  if (!me) return;
  const on = [...account.friends.values()].filter((f) => f.on), playing = on.filter((f) => f.game).length, asks = account.requests.size;
  $('tileFriends').textContent = asks ? `${asks} request${asks > 1 ? 's' : ''}` : playing ? `${playing} playing` : on.length ? `${on.length} online` : account.friends.size ? 'None online' : 'Add friends';
  $('tileFriends').classList.toggle('hot', !!(asks || playing));
  $('tilePlay').textContent = me.show ? spell(people.myWeek()) : 'Off';
}

function say(text, bad = false) { $('startMsg').textContent = text; $('startMsg').classList.toggle('bad', bad); }

function buildStrips() {
  for (let n = 1; n <= 5; n++) {
    const li = document.createElement('li');
    li.className = 'strip empty';
    li.innerHTML = `<span class="ph"><span class="face"></span><em>${n}</em></span><div class="who"><b></b><small></small></div><canvas width="184" height="64"></canvas><i class="ping"></i><i class="trk"></i><input class="vol" type="range" min="0" max="200" step="5" hidden><span class="pct"></span><button class="add" hidden aria-label="Invite a friend"></button>`;
    const q = (s) => li.querySelector(s);
    const s = { li, face: q('.face'), name: q('b'), info: q('small'), cv: q('canvas'), ping: q('.ping'), trk: q('.trk'), vol: q('.vol'), pct: q('.pct'), add: q('.add'), hist: new Float32Array(23), uid: null, flat: false, held: 0 };
    s.add.onclick = askFriend;
    s.vol.oninput = () => {
      const v = +s.vol.value;
      mesh?.peers.get(s.uid)?.setVolume(v / 100);
      s.pct.textContent = `${v}%`; s.trk.style.width = `${v / 2}%`;
    };
    s.vol.onpointerdown = () => li.classList.add('drag');
    s.vol.onpointerup = s.vol.onpointercancel = () => li.classList.remove('drag');
    s.vol.onchange = () => { if (!s.uid) return; S.volumes[s.uid] = +s.vol.value / 100; const k = Object.keys(S.volumes); if (k.length > 60) delete S.volumes[k[0]]; save(); };
    s.vol.ondblclick = () => { s.vol.value = 100; s.vol.oninput(); s.vol.onchange(); };
    $('strips').append(li);
    strips.push(s);
    const pip = document.createElement('li');
    pip.className = 'none'; pip.innerHTML = '<span class="face"></span>';
    $('pips').append(pip);
    s.pip = pip; s.pipFace = pip.firstChild;
  }
}

async function askFriend() {
  if (account.me) return people.openFriends();
  if (await copy(showCode(rooms.code))) toast('Room code copied. Send it to a friend.');
}

const game = (sec) => `In game ${spell(sec)}`;
/** What to say about another player: [text, look, delay]. */
function status(uid) {
  const p = mesh.peers.get(uid), who = players.get(uid);
  if (!p) return ['', '', ''];
  if (p.state === 'blocked') return [relayReady ? 'Can’t connect. Still trying…' : 'Can’t connect without a relay', 'bad', ''];
  if (p.state === 'reconnecting') return ['Reconnecting…', 'warn', ''];
  if (p.state === 'connecting') return ['Connecting…', '', ''];
  const delay = `${p.stats.path === 'relay' ? 'Relay ' : ''}${p.stats.rtt == null ? '' : `${p.stats.rtt} ms`}`;
  if (Math.max(p.want, 0) === 2 || who?.gone) return ['Weak connection', 'warn', delay];
  if (p.deafened) return ['Deafened', '', delay];
  if (p.game) return [game((performance.now() - p.game) / 1000), 'g', delay];
  return [p.game === null ? 'In room, not playing' : 'In room', '', delay];
}
function myStatus() {
  if (deafened) return ['Deafened', ''];
  if (S.ptt && !muted) return [pttDown ? 'Talking' : `Hold ${S.pttKey?.name || 'a key'} to talk`, ''];
  if (sharing() && play.playing()) return [game(play.elapsed()), 'g'];
  return [muted ? 'Muted' : 'Live', ''];
}

function put(s, uid, who, text, cls, delay, off) {
  const name = who?.name || '';
  if (s.uid !== uid) {
    s.uid = uid; s.hist.fill(0); s.flat = false; s.held = 0;
    const other = uid && uid !== rooms.uid;
    s.vol.hidden = !other;
    s.li.classList.toggle('empty', !uid); s.li.classList.toggle('other', !!other); s.li.classList.remove('on');
    s.pip.className = uid ? '' : 'none';
    if (other) { s.vol.value = Math.round((S.volumes[uid] ?? 1) * 100); s.vol.oninput(); } else { s.trk.style.width = 0; s.pct.textContent = ''; }
  }
  if (uid) { face(s.face, { uid, ...who }, paint); face(s.pipFace, { uid, ...who }, paint); } else if (s.face.dataset.face !== '+') { s.face.dataset.face = '+'; s.face.innerHTML = icon('plus'); }
  s.ping.textContent = delay;
  const key = `${name}|${text}|${cls}|${off}`;
  if (s.key === key) return;
  s.key = key;
  s.name.replaceChildren(Object.assign(document.createElement('span'), { textContent: name, title: name }));
  if (off) s.name.insertAdjacentHTML('beforeend', icon('mic-off'));
  s.name.hidden = !name;
  s.info.innerHTML = cls === 'g' ? icon('aim') : ''; s.info.append(text); s.info.className = cls;
  if (uid) s.vol.setAttribute('aria-label', `Volume for ${name}`);
  s.li.classList.toggle('away', cls === 'warn' && text.startsWith('Reconnecting'));
}

function paint() {
  quietTray();
  if (!mesh || !rooms.code) return;
  $('roomCode').textContent = showCode(rooms.code);
  const rows = new Map([[rooms.seat, rooms.uid]]);
  const late = [];
  for (const [uid, p] of players) if (!p.gone && !rows.has(p.n)) rows.set(p.n, uid); else late.push(uid);
  for (const uid of late) for (let n = 1; n <= 5; n++) if (!rows.has(n)) { rows.set(n, uid); break; }
  const count = players.size + 1;
  $('roomSub').textContent = !rooms.online ? 'Room server offline' : count === 1 ? 'Send this code to friends' : `${count} of 5 players`;
  let asked = false;
  strips.forEach((s, i) => {
    const uid = rows.get(i + 1);
    if (!uid) {
      const first = !asked;
      asked = true;
      s.add.hidden = !first; s.li.classList.toggle('call', first);
      return put(s, null, null, first ? 'Invite a friend' : 'Open channel', '', '', false);
    }
    s.add.hidden = true; s.li.classList.remove('call');
    if (uid === rooms.uid) return put(s, uid, myself(), ...myStatus(), 'You', muted || deafened);
    return put(s, uid, players.get(uid), ...status(uid), mesh.peers.get(uid)?.muted);
  });
  const m = $('mute'), off = muted || deafened;
  m.setAttribute('aria-pressed', off);
  m.classList.toggle('talk', !off && S.ptt && pttDown);
  m.innerHTML = icon(off ? 'mic-off' : 'mic') + `<span>${off ? 'Muted' : S.ptt ? (pttDown ? 'Talking' : `Hold ${S.pttKey?.name || '…'}`) : 'Mute'}</span>`;
  $('deafen').setAttribute('aria-pressed', deafened);
  $('deafen').innerHTML = icon(deafened ? 'ear-off' : 'ear') + `<span>${deafened ? 'Deafened' : 'Deafen'}</span>`;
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
    c.fillRect(i * 8, (h - bh) / 2, 4, bh);
  }
  s.flat = flat;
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
    if (!s.uid) { if (!s.flat) { s.cv.getContext('2d').clearRect(0, 0, 184, 64); s.flat = true; } continue; }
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
let minute = 0, minutes = 0;
function everySecond() {
  play.check();
  if (visible) { people.drawPlaytime(); if (Date.now() - minute > 60e3) { people.drawFriends(); lobby(); } }
  if (Date.now() - minute > 60e3) { minute = Date.now(); shareGame(); if (++minutes % 5 === 0) account.flush(); }
  if (!mesh) return;
  const t = performance.now();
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
  ['Account', account.me ? 'Signed in' : 'Guest'], ['Data Saver', S.saver ? 'On' : 'Off'], ['Microphone', mic?.track.label || 'Off'],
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
  const t = test = {};
  $('test').textContent = 'Stop'; $('testbar').hidden = false;
  try {
    t.own = !mic;
    t.stream = mic ? mic.stream.clone() : await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: S.ns, autoGainControl: S.agc, ...(S.mic && { deviceId: { ideal: S.mic } }) } });
    t.stream.getTracks().forEach((k) => { k.enabled = true; });
    if (test !== t) { t.stream.getTracks().forEach((k) => k.stop()); return; }
    t.ctx = new AudioContext();
    if (S.spk) t.ctx.setSinkId?.(S.spk).catch(() => {});
    const src = t.ctx.createMediaStreamSource(t.stream), delay = t.ctx.createDelay(2), an = t.ctx.createAnalyser();
    delay.delayTime.value = 1; an.fftSize = 512;
    src.connect(delay).connect(t.ctx.destination); src.connect(an);
    const buf = new Float32Array(512);
    t.timer = setInterval(() => {
      an.getFloatTimeDomainData(buf);
      const v = Math.sqrt(buf.reduce((a, x) => a + x * x, 0) / 512);
      $('testbar').firstChild.style.transform = `scaleX(${v > 0.001 ? Math.min(1, Math.max(0, (20 * Math.log10(v) + 55) / 50)) : 0})`;
    }, 60);
    listDevices();
  } catch (e) { stopTest(); toast(micError(e)); }
}
function stopTest() {
  if (!test) return;
  clearInterval(test.timer); test.stream?.getTracks().forEach((k) => k.stop()); test.ctx?.close();
  test = null;
  $('test').textContent = 'Test'; $('testbar').hidden = true;
}

// ---- settings ----------------------------------------------------------------------------------
const keyName = (k) => (k ? k.name : 'None');
let waiting = null;
function capture(which) {
  waiting = which;
  $(which).classList.add('wait'); $(which).textContent = 'Press a key';
}
function captured(k) {
  const which = waiting;
  waiting = null;
  $(which).classList.remove('wait');
  if (k !== undefined) S[which] = k;
  if (which === 'pttKey' && !S.pttKey) { S.ptt = false; $('ptt').checked = false; }
  save(); $(which).textContent = keyName(S[which]);
  if (mesh) keys(true);
  gate(); paint();
}
const MOUSE = { 1: [4, 'Middle mouse'], 3: [5, 'Mouse 4'], 4: [6, 'Mouse 5'] };

function bindSettings() {
  for (const id of ['ns', 'ec', 'agc', 'tones', 'saver', 'relay', 'light', 'ptt']) {
    $(id).checked = S[id];
    $(id).onchange = () => { S[id] = $(id).checked; save(); effects[id]?.(); };
  }
  for (const k of ['pttKey', 'muteKey']) { $(k).textContent = keyName(S[k]); $(k).onclick = () => (waiting === k ? captured() : capture(k)); }
  $('mic').onchange = () => { S.mic = $('mic').value; save(); reopenMic(); if (test) { stopTest(); startTest(); } };
  $('spk').onchange = () => { S.spk = $('spk').value; save(); mesh?.setSpeaker(S.spk); if (test) { stopTest(); startTest(); } };
  $('test').onclick = () => (test ? stopTest() : startTest());
  $('boot').onchange = async () => {
    const want = $('boot').checked;
    try { $('boot').checked = !!await call('autostart_set', { on: want }); } catch (e) { $('boot').checked = !want; toast(String(e)); }
  };
  $('upd').onclick = () => checkUpdate(true);
  $('open').onchange = () => { S.open = $('open').checked; save(); shareRoom(); };
  $('play').onchange = () => { S.play = $('play').checked; save(); watchGame(); if (mesh) paint(); };
}
const effects = {
  ns: () => reopenMic(), ec: () => reopenMic(), agc: () => reopenMic(),
  saver: () => mesh?.setState({ saver: S.saver }),
  relay: () => { if (mesh) toast('This takes effect the next time you join a room.'); },
  light: theme,
  ptt: () => { if (S.ptt && !S.pttKey) capture('pttKey'); if (mesh) keys(true); gate(); paint(); },
};
function theme() { document.documentElement.dataset.theme = S.light ? 'light' : 'dark'; readColours(); }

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
    watchGame(); lobby(); people.drawFriends(); people.drawPlaytime();
    if (!$('settings').hidden) people.drawAccount();
    if (mesh) paint();
  },
  pending(days) { S.pending = days; save(); },
  ended(why) { people.forget(); if (mesh) leaveRoom(); S.guest = false; save(); people.showSign('in'); toast(why); },
  invite({ name, code }) {
    if (mesh && rooms.code === code) return;
    chime(660, 880);
    toast(`${name} invites you to ${showCode(code)}`, { label: 'Join', run: () => joinFriend(code) });
  },
});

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
  people.start({ show, home, play, join: joinFriend, leave: leaveRoom, inviteCode: () => (mesh ? rooms.code : ''), open: async () => (mesh ? rooms.code : enter('create')), saved: () => { rooms.update(myself()); watchGame(); } });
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
  $('back').onclick = () => { if (waiting) captured(); if (!$('diag').hidden) show('settings'); else home(); };
  $('report').onclick = async () => { if (await copy(report())) toast('Report copied.'); };
  $('toMini').onclick = () => setMini(true);
  $('toFull').onclick = () => setMini(false);
  $('minimize').onclick = () => quiet('win_minimize');
  $('close').onclick = () => { quiet('win_hide'); };

  addEventListener('keydown', (e) => {
    if (waiting) {
      e.preventDefault(); e.stopPropagation();
      if (e.repeat) return;
      captured(e.key === 'Escape' ? null : { vk: e.keyCode, name: e.code.startsWith('Key') ? e.code.slice(3) : e.code.startsWith('Digit') ? e.code.slice(5) : e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key });
      return;
    }
    // Reloading, printing or zooming would interrupt the call.
    if (e.key === 'F5' || e.key === 'F3' || e.key === 'F7' || ((e.ctrlKey || e.metaKey) && 'rpfgujso+-=0'.includes(e.key.toLowerCase()))) e.preventDefault();
  }, true);
  for (const type of ['mousedown', 'mouseup', 'auxclick']) addEventListener(type, (e) => {
    if (e.button === 3 || e.button === 4 || e.button === 1) e.preventDefault();
    if (type === 'mousedown' && waiting && MOUSE[e.button]) captured({ vk: MOUSE[e.button][0], name: MOUSE[e.button][1] });
  }, true);
  addEventListener('contextmenu', (e) => { if (!e.target.closest('input')) e.preventDefault(); });
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', (e) => e.preventDefault());
  addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
  addEventListener('online', () => setTimeout(() => mesh?.peers.forEach((p) => { if (!p.up) p.repairNow(); }), 800));
  const seen = (v) => { visible = v; meter.sync(); if (v) paint(); };
  document.addEventListener('visibilitychange', () => seen(!document.hidden));
  navigator.mediaDevices?.addEventListener('devicechange', () => { if (S.consent) listDevices(); });

  listen('shown', (v) => { seen(v); if (!v) installWhenQuiet(); });
  listen('play', (front) => play.report(!!front));
  listen('ptt', (d) => { if (S.ptt) setTalk(d); });
  listen('hotkey-mute', () => setMute(!(muted || deafened)));
  listen('tray', async (id) => {
    if (id === 'mute') setMute(!(muted || deafened));
    else if (id === 'deafen') setDeafen(!deafened);
    else if (id === 'leave') leaveRoom();
    else if (id === 'quit') { await Promise.race([Promise.all([leaveRoom(), account.flush()]), new Promise((r) => setTimeout(r, 1300))]); quiet('quit'); }
  });
  quiet('about').then((a) => { if (a) { about = a; document.querySelectorAll('.ver').forEach((e) => { e.textContent = `Version ${a.version}`; }); if (!a.installed) $('updMsg').textContent = 'The portable app only tells you about new versions.'; } });

  setInterval(animate, 50);
  setInterval(everySecond, 1000);
  if (T) { setTimeout(() => checkUpdate(false), 5000); setInterval(() => { if (!mesh && !ready) checkUpdate(false); }, 6 * 3600e3); }
  if (CONFIG.emulator) window.igi = { get mesh() { return mesh; }, rooms, players, account, play, get S() { return S; }, get mic() { return mic; }, report, setTalk, setMini, checkUpdate };
}
start();
