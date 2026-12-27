// Screens around the player: sign in, profile, friends and play time.
import { $, S, icon, save, toast, face, during, dialog } from './ui.js';
import { account, PRESETS, shrinkPhoto, userProblem, cleanUser } from './account.js';
import { net } from './net.js';
import { dayKey, week, spell, RANKS, rankOf, badge } from './play.js';
import { live, line, card } from './song.js';

let app;      // what app.js offers: show(id), home(), join(code), inviteCode(), play, open()
const isOpen = (id) => !$(id).hidden;
const el = (tag, cls = '', text = '') => Object.assign(document.createElement(tag), { className: cls, textContent: text });
const label = (id, text, bad = false) => { $(id).textContent = text; $(id).classList.toggle('bad', bad); };

// ---- sign in -----------------------------------------------------------------------------------
let mode = 'in'; // in, up, or name (finish a sign-up that was cut off)
function setMode(m) {
  mode = m;
  const up = m === 'up', name = m === 'name';
  $('signTabs').hidden = name; $('emailRow').hidden = !up; $('pwRow').hidden = $('keepRow').hidden = name;
  $('signHero').classList.toggle('tight', up);
  $('tabIn').setAttribute('aria-selected', m === 'in'); $('tabUp').setAttribute('aria-selected', up);
  $('userLabel').textContent = m === 'in' ? 'Username or email' : 'Username, in English letters';
  $('user').maxLength = m === 'in' ? 120 : 16;
  $('pw').autocomplete = up ? 'new-password' : 'current-password';
  $('signGo').textContent = m === 'in' ? 'Sign in' : up ? 'Create account' : 'Save username';
  $('asGuest').textContent = name ? 'Sign out' : 'Continue as guest';
  $('forgot').hidden = m !== 'in';
  label('signMsg', name ? 'One last step: choose a username for your new account.' : '');
}

export function showSign(m = account.needsName ? 'name' : 'in') { setMode(m); app.show('sign'); $('user').focus(); }

async function submitSign() {
  const user = $('user').value, password = $('pw').value, email = $('email').value.trim(), keep = $('keep').checked;
  const typed = user.trim();
  if (!typed) { label('signMsg', mode === 'in' ? 'Enter your username.' : 'Choose a username.', true); return $('user').focus(); }
  if (mode !== 'in' && userProblem(cleanUser(user))) { label('signMsg', userProblem(cleanUser(user)), true); return $('user').focus(); }
  if (mode === 'up' && !/^\S+@\S+\.\S+$/.test(email)) { label('signMsg', 'Enter your email address. It’s only used to reset a lost password.', true); return $('email').focus(); }
  if (mode === 'up' && password.length < 8) { label('signMsg', 'Choose a password with at least 8 characters.', true); return $('pw').focus(); }
  if (mode === 'in' && !password) { label('signMsg', 'Enter your password.', true); return $('pw').focus(); }
  const was = mode;
  label('signMsg', was === 'in' ? 'Signing in…' : 'Creating your account…');
  $('tabIn').disabled = $('tabUp').disabled = $('asGuest').disabled = true;
  try {
    S.keep = keep; save();
    if (was === 'in') await account.signIn({ user, password, keep });
    else if (was === 'up') await account.signUp({ user, email, password, keep });
    else await account.chooseName(user);
    if (account.needsName) return setMode('name');
    $('pw').value = ''; S.guest = false; save();
    if (was === 'in') { app.home(); await refreshMine(); app.saved(); } else openProfile();
  } catch (e) {
    if (account.needsName) setMode('name');
    label('signMsg', e.message, true);
  } finally { $('tabIn').disabled = $('tabUp').disabled = $('asGuest').disabled = false; }
}

async function forgot() {
  const user = $('user').value.trim();
  if (!user) { label('signMsg', 'Enter your username or email first, then press “Forgot password?” again.', true); return $('user').focus(); }
  label('signMsg', 'Sending…');
  try { await account.reset(user); label('signMsg', 'If that account exists, a link to choose a new password is on its way. Check the spam folder too.'); } catch (e) { label('signMsg', e.message, true); }
}

// ---- profile -----------------------------------------------------------------------------------
let draft; // undefined: unchanged, '': removed, otherwise the new photo
function drawPhoto() {
  const { me } = account;
  const src = draft === undefined ? undefined : draft.startsWith('preset:') ? `avatars/${draft.slice(7)}.svg` : draft;
  face($('myFace'), { ...me, name: $('myName').value || me.name, src }, drawPhoto);
  const now = $('myFace').querySelector('img')?.getAttribute('src') || '';
  $('noPhoto').disabled = !now;
  [...$('picks').children].forEach((b, i) => b.setAttribute('aria-pressed', now === `avatars/${i + 1}.svg`));
}
export function openProfile() {
  if (!account.me) return showSign();
  draft = undefined;
  $('myName').value = account.me.name; $('showPlay').checked = account.me.show;
  $('showSong').checked = S.song === true;
  label('profileMsg', '');
  drawPhoto();
  app.show('profile'); drawMySong();
}
async function pickFile() {
  const f = $('file').files[0];
  $('file').value = '';
  if (!f) return;
  try { draft = await shrinkPhoto(f); drawPhoto(); label('profileMsg', ''); } catch (e) { label('profileMsg', e.message, true); }
}
async function saveProfile() {
  const name = $('myName').value.replace(/\s+/g, ' ').trim();
  if (!name) { label('profileMsg', 'Enter a name.', true); return $('myName').focus(); }
  label('profileMsg', '');
  try { await account.saveProfile({ name, show: $('showPlay').checked, photo: draft }); app.saved(); app.home(); } catch (e) { label('profileMsg', e.message, true); }
}

// ---- friends -----------------------------------------------------------------------------------
const inGame = (f) => Math.max(0, (net.now() - f.game) / 1000);
const lastSeen = new Map(); // uid -> text for friends who are offline
const invited = new Map();  // uid -> time of the last invite

async function findLast(f) {
  if (lastSeen.has(f.uid)) return;
  lastSeen.set(f.uid, 'Offline');
  const days = await account.playtime(f.uid).catch(() => null);
  const day = Object.keys(days || {}).filter((d) => days[d] >= 60).sort().pop();
  if (!day) return;
  const list = week(), i = list.findIndex((d) => dayKey(d) === day);
  const when = i === 6 ? 'today' : i === 5 ? 'yesterday' : i >= 0 ? list[i].toLocaleDateString('en', { weekday: 'long' }) : new Date(+day.slice(0, 4), day.slice(4, 6) - 1, +day.slice(6)).toLocaleDateString('en', { day: 'numeric', month: 'short' });
  lastSeen.set(f.uid, `Last played ${when}, ${spell(days[day])}`);
  drawFriends();
}

/** One row. Rows are kept and updated in place, so a click never lands on something that just moved. */
const rows = new Map();
function row(id, build) {
  let r = rows.get(id);
  if (!r) {
    r = { li: el('li', 'fr'), pic: el('button', 'fp'), face: el('span', 'face'), name: el('b'), info: el('small'), song: el('span', 'sgl'), act: el('span', 'acts') };
    r.pic.append(r.face, el('u'));
    const text = el('div'); text.append(r.name, r.info, r.song); r.song.hidden = true;
    r.li.append(r.pic, text, r.act);
    rows.set(id, r);
  }
  build(r);
  return r.li;
}
function setInfo(node, text, game) {
  const key = `${game ? 'g' : ''}${text}`;
  if (node.dataset.key === key) return;
  node.dataset.key = key;
  node.className = game ? 'g' : '';
  node.innerHTML = game ? icon('aim') : '';
  node.append(text);
}
function setAct(r, key, ...buttons) {
  if (r.act.dataset.key === key) return;
  r.act.dataset.key = key;
  r.act.replaceChildren(...buttons.map(([text, cls, run]) => { const b = el('button', `btn sm ${cls}`, text); b.onclick = () => during(b, async () => { try { await run(); } catch (e) { toast(e.message); } }); return b; }));
}

function friendRow(f) {
  return row(f.uid, (r) => {
    face(r.face, f, drawFriends);
    r.name.textContent = f.name;
    r.pic.setAttribute('aria-label', `About ${f.name}`);
    r.pic.onclick = r.name.onclick = () => friendBox(f);
    r.li.className = `fr ${f.game ? 'play' : f.on ? 'onl' : 'off'}`;
    r.friend = f; line(r.song, f.on ? f.song : null);
    const code = app.inviteCode();
    if (!f.on) findLast(f);
    setInfo(r.info, f.game ? `In game ${spell(inGame(f))}` : f.on ? (f.room ? 'In a room, not playing' : 'App open, not playing') : lastSeen.get(f.uid) || 'Offline', !!f.game);
    if (f.on && f.room && f.room === code) setAct(r, 'here', ['In your room', 'flat', () => app.home()]);
    else if (f.on && f.room) setAct(r, `join${f.room}`, ['Join', 'hot', () => app.join(f.room)]);
    else if (f.on && Date.now() - (invited.get(f.uid) || 0) < 30e3) setAct(r, 'sent', ['Invited', 'flat', () => {}]);
    else if (f.on) setAct(r, 'invite', ['Invite', '', () => invite(f)]);
    else setAct(r, '');
  });
}
async function invite(f) {
  const code = await app.open(); // opens a room first when there is none
  if (!code) return;
  await account.invite(f.uid, code);
  invited.set(f.uid, Date.now());
  setTimeout(drawFriends, 30.5e3);
  toast(`Invite sent to ${f.name}.`);
  drawFriends();
}
function requestRow(q) {
  return row(`q${q.uid}`, (r) => {
    face(r.face, q, drawFriends);
    r.name.textContent = q.name; setInfo(r.info, `${q.user} wants to be friends`);
    r.li.className = 'fr ask'; r.pic.disabled = true;
    setAct(r, 'ask', ['Accept', 'hot', () => account.accept(q.uid)], ['No', '', () => account.decline(q.uid)]);
  });
}

export function drawFriends() {
  if (!isOpen('friends')) return;
  const all = [...account.friends.values()].filter((f) => f.name).sort((a, b) => a.name.localeCompare(b.name));
  const groups = [
    ['Requests', [...account.requests.values()], requestRow],
    ['Playing now', all.filter((f) => f.on && f.game).sort((a, b) => a.game - b.game), friendRow],
    ['Online', all.filter((f) => f.on && !f.game), friendRow],
    ['Offline', all.filter((f) => !f.on), friendRow],
  ].filter(([, l]) => l.length);
  const out = groups.flatMap(([title, list, make]) => {
    const h = el('h2', 'gh', `${title} `); h.append(el('span', '', list.length));
    const ul = el('ul', 'frs'); ul.append(...list.map(make));
    return [h, ul];
  });
  if (!groups.length) {
    const e = el('div', 'none');
    e.append(el('b', '', 'No friends here yet'), el('p', '', 'Press Add and type a friend’s username. Or give them yours: they can add you.'));
    out.push(e);
  }
  const at = $('friendList').scrollTop;
  $('friendList').replaceChildren(...out);
  $('friendList').scrollTop = at;
}
export function openFriends() {
  if (!account.me) return showSign();
  $('myUser').textContent = account.me.user;
  lastSeen.clear();
  app.show('friends');
  drawFriends();
}

function addBox() {
  $('addName').value = '';
  label('addMsg', 'They get a request and can accept it.');
  dialog($('addBox'));
}
async function sendRequest() {
  const user = $('addName').value.trim();
  if (!user) return label('addMsg', 'Type a username first.', true);
  try {
    const r = await account.addFriend(user);
    $('addBox').close('');
    toast(r === 'accepted' ? `You and ${user} are now friends.` : `Request sent to ${user}.`);
  } catch (e) { label('addMsg', e.message, true); }
}

/** Every second: the running times on whatever is open. */
export function drawSongs() {
  if (isOpen('friends')) rows.forEach((r) => { if (r.friend) line(r.song, r.friend.on ? r.friend.song : null); });
  if ($('friendBox').open && shown) card($('fSong'), shown.on ? shown.song : null);
  drawMySong();
}
/** The player's own profile shows what friends see. */
export function drawMySong() {
  if (!isOpen('profile')) return;
  const s = app.song();
  card($('mySong'), s || null);
  $('songHint').textContent = s === undefined || live(s) ? 'Friends see the title and the time.' : 'Nothing is playing on this PC now.';
}

let shown = null;
async function friendBox(f) {
  shown = f; card($('fSong'), f.on ? f.song : null);
  face($('fFace'), f); $('fName').textContent = f.name; $('fUser').textContent = f.user;
  $('fText').textContent = 'Checking play time…';
  const d = $('friendBox');
  const closed = dialog(d);
  account.playtime(f.uid).then((days) => {
    const sum = days && week().reduce((a, x) => a + (days[dayKey(x)] || 0), 0);
    $('fText').textContent = days ? `${spell(sum)} on playigi.com in the last 7 days.` : 'Keeps play time private.';
  }, (e) => { $('fText').textContent = e.message; });
  if (await closed !== 'remove') return;
  try { await account.unfriend(f.uid); toast(`${f.name} was removed from your friends.`); } catch (e) { toast(e.message); }
}

// ---- play time ---------------------------------------------------------------------------------
let mine = {};    // my saved days
let squad = [];   // { name, uid, pv, sum }
export async function openPlaytime() {
  if (!account.me) return showSign();
  app.show('playtime');
  drawPlaytime();
  await loadPlaytime();
}
async function loadPlaytime() {
  const { me } = account;
  try { mine = (await account.playtime(me.uid)) || {}; } catch (e) { toast(e.message); }
  drawPlaytime();
  const list = await Promise.all([...account.friends.values()].map(async (f) => ({ f, days: await account.playtime(f.uid).catch(() => null) })));
  squad = list.filter((x) => x.days).map(({ f, days }) => ({ ...f, sum: week().reduce((a, d) => a + (days[dayKey(d)] || 0), 0), all: sumOf(days) }));
  drawPlaytime(); drawRank();
}
const sumOf = (days) => Object.values(days).reduce((a, b) => a + b, 0);
const myDay = (key) => (mine[key] || 0) + (account.pending[key] || 0);
const myTotal = () => sumOf(mine) + sumOf(account.pending);
/** Seconds that just moved from this PC to the database. */
export function counted(day, sec) { mine[day] = (mine[day] || 0) + sec; }
export const myRank = () => rankOf(myTotal());
export const myWeek = () => week().reduce((a, d) => a + myDay(dayKey(d)), 0);
export async function refreshMine() { if (account.me) { mine = (await account.playtime(account.me.uid).catch(() => null)) || mine; } }
export function forget() { mine = {}; squad = []; rows.clear(); lastSeen.clear(); invited.clear(); }

let barKey = '';
export function drawPlaytime() {
  if (!isOpen('playtime') || !account.me) return;
  const { me } = account, { play } = app, on = play.playing();
  face($('nowFace'), me, drawPlaytime);
  $('now').classList.toggle('on', on);
  setInfo($('nowText'), !me.show ? 'Play time is off' : on ? 'In game now' : 'Not playing now', on);
  const s = Math.floor(on ? play.elapsed() : 0), hh = Math.floor(s / 3600), mm = String(Math.floor(s / 60) % 60).padStart(2, '0');
  $('nowClock').textContent = !me.show ? 'Turn it on in your profile' : on ? `${hh ? `${hh}:` : ''}${mm}:${String(s % 60).padStart(2, '0')}` : `${spell(myDay(dayKey()))} today`;
  $('nowClock').classList.toggle('small', !on);
  const days = week().map((d) => ({ d, sec: myDay(dayKey(d)) })), total = days.reduce((a, x) => a + x.sec, 0);
  const key = days.map((x) => Math.floor(x.sec / 60)).join() + squad.map((q) => q.uid + q.sum + q.pv).join() + me.name + me.pv;
  if (key === barKey && $('weekBars').childElementCount) return;
  barKey = key;
  drawRankRow();
  $('weekSum').textContent = spell(total);
  drawBars(days);
  const list = [...squad, { ...me, name: 'You', me: true, sum: total }].sort((a, b) => b.sum - a.sum), top = Math.max(list[0].sum, 60);
  $('weekRank').replaceChildren(...list.map((q) => {
    const li = el('li'), pic = el('span', 'face'), track = el('span', 'tr'), bar = el('i', q.me ? 'y' : '');
    face(pic, q.me ? me : q, () => { barKey = ''; drawPlaytime(); });
    bar.style.width = `${Math.max(q.sum / top * 100, q.sum ? 2 : 0)}%`;
    track.append(bar);
    li.append(pic, el('b', '', q.name), track, el('em', '', spell(q.sum)));
    return li;
  }));
}
// ---- rank ----------------------------------------------------------------------------------------
const hours = (sec) => (sec < 36e3 ? spell(sec) : `${Math.floor(sec / 3600)} hours`);
function toNext(sec) {
  const next = RANKS[rankOf(sec) + 1];
  return next ? [hours(next[1] * 3600 - sec), next[0]] : null;
}
function drawRankRow() {
  const sec = myTotal(), r = rankOf(sec), next = toNext(sec);
  $('playBadge').innerHTML = badge(r); $('playRank').textContent = RANKS[r][0];
  $('playNext').textContent = next ? `${next[0]} to ${next[1]}` : 'The highest rank';
}
export function openRank() { app.show('rank'); drawRank(); loadPlaytime(); }
function drawRank() {
  if (!isOpen('rank') || !account.me) return;
  const sec = myTotal(), r = rankOf(sec), next = toNext(sec);
  $('rankBadge').innerHTML = badge(r); $('rankName').textContent = RANKS[r][0];
  $('rankHours').textContent = `${hours(sec)} on playigi.com`;
  const from = RANKS[r][1] * 3600, to = RANKS[r + 1]?.[1] * 3600;
  $('rankBar').style.width = `${next ? Math.max((sec - from) / (to - from) * 100, 1.5) : 100}%`;
  $('rankNext').replaceChildren(...(next ? [el('b', '', next[0]), ` to ${next[1]}`] : ['You reached the highest rank.']));
  $('ladder').replaceChildren(...RANKS.map(([name, h], i) => {
    const li = el('li', i === r ? 'cur' : i < r ? 'done' : 'nxt');
    li.innerHTML = badge(i); li.append(el('b', '', name), el('span', '', h ? `${h} hours` : 'Start'));
    return li;
  }));
  const list = [...squad].sort((a, b) => b.all - a.all);
  $('rankSquadTitle').hidden = !list.length;
  $('rankSquad').replaceChildren(...list.map((q) => {
    const li = el('li'), pic = el('span', 'face'), small = el('small'), k = rankOf(q.all);
    face(pic, q, drawRank); small.innerHTML = badge(k); small.append(RANKS[k][0]);
    li.append(pic, el('b', '', q.name), small);
    return li;
  }));
}

function drawBars(days) {
  const max = Math.max(...days.map((x) => x.sec), 60), NS = 'http://www.w3.org/2000/svg';
  const make = (tag, at, text) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(at)) n.setAttribute(k, v); if (text != null) n.textContent = text; return n; };
  const out = [make('path', { d: 'M0 116h332', class: 'axis' })];
  days.forEach(({ d, sec }, i) => {
    const today = i === 6, h = sec >= 60 ? Math.max(5, sec / max * 92) : 2, x = 8 + i * 48, name = d.toLocaleDateString('en', { weekday: 'short' });
    const g = make('g', { class: `day${today ? ' today' : ''}${sec === max || today ? ' tell' : ''}` });
    g.append(
      make('rect', { x: x - 12, y: 0, width: 48, height: 138, class: 'hit' }),
      make('path', { class: 'b', d: h > 4 ? `M${x} 116v-${(h - 4).toFixed(1)}a4 4 0 0 1 4-4h16a4 4 0 0 1 4 4v${(h - 4).toFixed(1)}z` : `M${x} 116v-${h}h24v${h}z` }),
      make('text', { x: x + 12, y: (116 - h - 7).toFixed(1), class: 'v' }, sec >= 60 ? spell(sec) : today ? '' : '0m'),
      make('text', { x: x + 12, y: 133, class: 'd' }, today ? 'Today' : name),
    );
    out.push(g);
  });
  $('weekBars').replaceChildren(...out);
}

// ---- account rows in Settings --------------------------------------------------------------------
export function drawAccount() {
  const { me } = account;
  $('acctIn').hidden = !me; $('acctOut').hidden = !!me;
  if (me) { $('acctName').textContent = `${me.name} (${me.user})`; $('acctMail').textContent = me.email; }
  $('open').checked = S.open; $('play').checked = S.play === true;
}

async function deleteAccount() {
  $('delPw').value = ''; label('delMsg', '');
  dialog($('delBox'));
}

export function start(offer) {
  app = offer;
  $('tabIn').onclick = () => setMode('in');
  $('tabUp').onclick = () => setMode('up');
  $('keep').checked = S.keep;
  $('signForm').onsubmit = (e) => { e.preventDefault(); during($('signGo'), submitSign); };
  // Usernames are always small letters. Show that while typing.
  $('user').oninput = () => { const u = $('user'); if (mode !== 'in' && u.value !== u.value.toLowerCase()) { const at = u.selectionStart; u.value = u.value.toLowerCase(); u.setSelectionRange(at, at); } };
  $('pwEye').onclick = () => {
    const show = $('pw').type === 'password';
    $('pw').type = show ? 'text' : 'password';
    $('pwEye').innerHTML = icon(show ? 'eye-off' : 'eye'); $('pwEye').setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  };
  $('asGuest').onclick = async () => {
    if (mode === 'name') { await account.signOut().catch(() => {}); account.needsName = false; return setMode('in'); }
    S.guest = true; save(); app.home();
  };
  $('forgot').onclick = () => during($('forgot'), forgot);
  $('toSign').onclick = $('goSign').onclick = () => showSign();

  $('picks').append(...PRESETS.map((n) => {
    const b = el('button', 'pk'); b.type = 'button'; b.setAttribute('aria-label', `Picture ${n}`);
    b.append(Object.assign(new Image(), { src: `avatars/${n}.svg`, alt: '', draggable: false }));
    b.onclick = () => { draft = `preset:${n}`; drawPhoto(); };
    return b;
  }));
  $('upload').onclick = $('cam').onclick = () => $('file').click();
  $('file').onchange = pickFile;
  $('noPhoto').onclick = () => { draft = ''; drawPhoto(); };
  $('myName').oninput = drawPhoto;
  $('myName').onkeydown = (e) => { if (e.key === 'Enter') $('saveProfile').click(); };
  $('showSong').onchange = () => { app.setSong($('showSong').checked); drawMySong(); };
  $('saveProfile').onclick = () => during($('saveProfile'), saveProfile);

  $('openProfile').onclick = $('goProfile').onclick = openProfile;
  $('openFriends').onclick = openFriends;
  $('openPlay').onclick = openPlaytime;
  $('openRank').onclick = openRank;
  $('addFriend').onclick = addBox;
  $('addForm').onsubmit = (e) => { e.preventDefault(); during($('addGo'), sendRequest); };
  $('delAcct').onclick = deleteAccount;
  $('delForm').onsubmit = (e) => {
    e.preventDefault();
    during($('delGo'), async () => {
      label('delMsg', 'Deleting…');
      try {
        await app.leave();
        await account.remove($('delPw').value);
        $('delBox').close(''); S.guest = false; save(); showSign('in');
        toast('Your account was deleted.');
      } catch (err) { label('delMsg', err.message, true); }
    });
  };
  $('newPw').onclick = () => during($('newPw'), async () => {
    try { await account.reset(account.me.email); toast(`We sent a link to ${account.me.email}. Check the spam folder too.`); } catch (e) { toast(e.message); }
  });
  $('signOut').onclick = () => during($('signOut'), async () => { await app.leave(); await account.signOut().catch((e) => toast(e.message)); S.guest = false; save(); showSign('in'); });
  setMode('in');
}
