// Every way the database should and should not be usable, checked against the real rules.
const fs = require('fs'), path = require('path'), targaryen = require('targaryen');
const rules = JSON.parse(fs.readFileSync(path.join(__dirname, '../database.rules.json')));
const T = 1.8e12, H = 3600e3, R = 'ABCD2345';
const seat = (uid, o = {}) => ({ uid, name: 'Ann', created: T - H, seen: T - 1000, sid: 'x1', ...o });
const base = (seats, sig) => ({ rooms: { [R]: { seats, ...(sig && { sig }) } } });
let bad = 0, n = 0;
function check(name, want, data, uid, path, value, read) {
  // A name in capitals is a player with an account. Everyone else is a guest.
  const token = uid && uid === uid.toUpperCase() ? { email: `${uid}@x.lk` } : {};
  const db = targaryen.database(rules, data, T).with({ auth: uid ? { uid, token } : null, now: T, debug: true });
  const r = read ? db.read(path) : read === false ? db.update('/', value, T) : db.write(path, value, undefined, T);
  n++; if (r.allowed !== want) { bad++; console.log('FAIL', name, 'allowed=', r.allowed, '\n', String(r.info).slice(0, 900)); }
}
const S = `/rooms/${R}/seats`, G = `/rooms/${R}/sig`, fresh = (uid, o) => seat(uid, { seen: T, ...o });
const two = base({ 1: seat('a'), 2: seat('b') }), full = base({ 1: seat('a'), 2: seat('b'), 3: seat('c'), 4: seat('d'), 5: seat('e') });
// should work
check('create a room', true, null, 'a', `${S}/1`, fresh('a', { created: T }));
check('join a room', true, two, 'c', `${S}/3`, fresh('c'));
check('refresh own seat', true, two, 'a', `${S}/1/seen`, T);
check('re-take own seat', true, two, 'a', `${S}/1`, fresh('a', { sid: 'x2' }));
check('leave', true, two, 'a', `${S}/1`, null);
check('arm leave before sitting', true, two, 'c', `${S}/3`, null);
check('take a stale seat', true, base({ 1: seat('a'), 2: seat('b', { seen: T - 700e3 }) }), 'c', `${S}/2`, fresh('c'));
check('read seats with the code', true, two, 'z', S, 0, true);
check('message a player', true, two, 'a', `${G}/b/m1`, { f: 'a', s: 'x', t: 'y', d: '{}' });
check('read own inbox', true, two, 'b', `${G}/b`, 0, true);
check('clear own inbox', true, base({ 1: seat('a'), 2: seat('b') }, { b: { m1: { f: 'a', s: 'x', t: 'y', d: '{}' } } }), 'b', `${G}/b/m1`, null);
const inbox2 = base({ 1: seat('a'), 2: seat('b') }, { b: { m1: { f: 'a', s: 'x', t: 'y', d: '{}' }, m2: { f: 'a', s: 'x', t: 'y', d: '{}' } } });
check('clear one of two messages', true, inbox2, 'b', `${G}/b/m1`, null);
check('clear whole inbox', true, inbox2, 'b', `${G}/b`, null);
check('delete a message sent to another', false, inbox2, 'a', `${G}/b/m1`, null);
check('delete another inbox', false, inbox2, 'a', `${G}/b`, null);
check('read config', true, { config: { relayUrl: 'x' } }, 'a', '/config', 0, true);
check('refresh after 12 hours', true, base({ 1: seat('a', { created: T - 13 * H }) }), 'a', `${S}/1/seen`, T);
// attacks
check('signed out read', false, two, null, S, 0, true);
check('signed out create', false, null, null, `${S}/1`, fresh('a', { created: T }));
check('list all rooms', false, two, 'a', '/rooms', 0, true);
check('read everything', false, two, 'a', '/', 0, true);
check('read whole room', false, two, 'a', `/rooms/${R}`, 0, true);
check('steal a live seat', false, two, 'z', `${S}/1`, fresh('z'));
check('kick a player', false, two, 'z', `${S}/1`, null);
check('kick from inside', false, two, 'b', `${S}/1`, null);
check('sixth seat', true, full, 'z', `${S}/6`, fresh('z'));
const ten = base(Object.fromEntries([...'abcdefghij'].map((u, i) => [i + 1, seat(u)])));
check('tenth seat', true, base(Object.fromEntries([...'abcdefghi'].map((u, i) => [i + 1, seat(u)]))), 'z', `${S}/10`, fresh('z'));
check('eleventh seat', false, ten, 'z', `${S}/11`, fresh('z'));
check('seat zero', false, ten, 'z', `${S}/0`, fresh('z'));
check('steal seat ten', false, ten, 'z', `${S}/10`, fresh('z'));
check('hold seats two and nine', false, two, 'b', `${S}/9`, fresh('b'));
check('player in seat ten can send', true, ten, 'j', `${G}/a/m1`, { f: 'j', s: 'x', t: 'y', d: '{}' });
check('player in seat ten can leave', true, ten, 'j', `${S}/10`, null);
check('join a full room of ten', false, ten, 'z', `${S}/3`, fresh('z'));
check('join a full room', false, full, 'z', `${S}/5`, fresh('z'));
check('hold two seats', false, two, 'a', `${S}/3`, fresh('a'));
check('pretend to be someone', false, two, 'z', `${S}/3`, fresh('q'));
check('join after 12 hours', false, base({ 1: seat('a', { created: T - 13 * H }) }), 'z', `${S}/2`, fresh('z', { created: T - 13 * H }));
check('fake creation time', false, two, 'z', `${S}/3`, fresh('z', { created: T }));
check('fake time in new room', false, null, 'z', `${S}/1`, fresh('z', { created: T + H }));
check('extend own creation time', false, two, 'a', `${S}/1/created`, T);
check('fake last-seen', false, two, 'a', `${S}/1/seen`, T + 9 * H);
check('huge name', false, two, 'z', `${S}/3`, fresh('z', { name: 'x'.repeat(17) }));
check('empty name', false, two, 'z', `${S}/3`, fresh('z', { name: '' }));
check('extra data in seat', false, two, 'z', `${S}/3`, fresh('z', { junk: 'x' }));
check('short code', false, null, 'a', '/rooms/ABC/seats/1', fresh('a', { created: T }));
check('bad code letters', false, null, 'a', '/rooms/abcd1230/seats/1', fresh('a', { created: T }));
check('wipe room', false, two, 'a', `/rooms/${R}`, null);
check('wipe seats', false, two, 'a', S, null);
check('wipe all', false, two, 'a', '/', null);
check('outsider message', false, two, 'z', `${G}/b/m1`, { f: 'z', s: 'x', t: 'y', d: '{}' });
check('message an outsider', false, two, 'a', `${G}/z/m1`, { f: 'a', s: 'x', t: 'y', d: '{}' });
check('forged sender', false, two, 'a', `${G}/b/m1`, { f: 'q', s: 'x', t: 'y', d: '{}' });
check('read another inbox', false, two, 'a', `${G}/b`, 0, true);
check('oversized message', false, two, 'a', `${G}/b/m1`, { f: 'a', s: 'x', t: 'y', d: 'x'.repeat(9001) });
check('change a sent message', false, base({ 1: seat('a'), 2: seat('b') }, { b: { m1: { f: 'a', s: 'x', t: 'y', d: '{}' } } }), 'a', `${G}/b/m1`, { f: 'a', s: 'x', t: 'y', d: 'zz' });
check('plant a message at inbox root', false, two, 'b', `${G}/b`, { m1: { f: 'a', s: 'x', t: 'y', d: '{}' } });
check('write config', false, null, 'a', '/config/relayUrl', 'https://evil');
check('store files elsewhere', false, null, 'a', '/files/1', 'x');
check('junk in room', false, two, 'a', `/rooms/${R}/junk`, 'x');

// ---- accounts: A and B are friends, C has asked A, D is a stranger, G is a guest ---------------
const box = 'x'.repeat(40), P = (user, o = {}) => ({ name: user, user, show: true, pv: 0, ...o });
const world = {
  usernames: { ann: { uid: 'A', box }, ben: { uid: 'B', box }, cat: { uid: 'C', box }, dan: { uid: 'D', box } },
  profiles: { A: P('ann'), B: P('ben'), C: P('cat'), D: P('dan') },
  photos: { A: 'preset:1' }, friends: { A: { B: 1 }, B: { A: 1 } }, requests: { A: { C: 1 } },
  presence: { A: { seen: 1, game: 2, room: R }, B: { seen: 1 } }, playtime: { A: { 20261224: 600 }, B: { 20261224: 60 } },
  invites: { A: { B: { code: R, at: 1 } } },
};
const hidden = { ...world, profiles: { ...world.profiles, A: P('ann', { show: false }) } };
const get = (name, want, uid, p, d = world) => check(name, want, d, uid, p, 0, true);
const put = (name, want, uid, p, v, d = world) => check(name, want, d, uid, p, v);
const many = (name, want, uid, v, d = world) => check(name, want, d, uid, '/', v, false);
const newbie = (user, uid = 'E', o) => ({ [`/usernames/${user}`]: { uid, box }, [`/profiles/${uid}`]: P(user, o) });

many('create an account', true, 'E', newbie('eve_99'));
many('take a used username', false, 'E', newbie('ann'));
many('guest makes an account', false, 'g', newbie('guest1', 'g'));
many('second username for one account', false, 'A', newbie('ann2', 'A'));
many('username for somebody else', false, 'E', { '/usernames/eve': { uid: 'D', box }, '/profiles/E': P('eve') });
many('profile with a username that is not mine', false, 'E', { '/profiles/E': P('ann') });
many('username without a profile', false, 'E', { '/usernames/eve': { uid: 'E', box } });
for (const bad of ['Eve', 'ev', 'e'.repeat(17), 'eve.x', 'eve-1']) many(`bad username ${bad}`, false, 'E', newbie(bad.replace('.', ',')));
many('name too long', false, 'E', newbie('eve', 'E', { name: 'x'.repeat(17) }));
many('extra profile data', false, 'E', newbie('eve', 'E', { email: 'e@x.lk' }));
get('look up a username without signing in', true, null, '/usernames/ann');
get('list all usernames', false, 'A', '/usernames');
get('list all profiles', false, 'A', '/profiles');
get('guest sees a profile', true, 'g', '/profiles/A');
get('guest sees a photo', true, 'g', '/photos/A');
get('signed out sees a profile', false, null, '/profiles/A');
put('change my name', true, 'A', '/profiles/A', P('ann', { name: 'Ann K' }));
put('change my username alone', false, 'A', '/profiles/A', P('ann3'));
put('change another profile', false, 'D', '/profiles/A', P('ann', { name: 'Bad' }));
put('steal a username', false, 'D', '/usernames/ann', { uid: 'D', box });
put('delete another username', false, 'D', '/usernames/ann', null);
put('set my photo', true, 'A', '/photos/A', `data:image/webp;base64,${'A'.repeat(6000)}`);
put('photo too big', false, 'A', '/photos/A', `data:image/webp;base64,${'A'.repeat(16001)}`);
put('photo that is a link', false, 'A', '/photos/A', 'https://evil.example/track.png');
put('photo that is a script', false, 'A', '/photos/A', 'data:image/svg+xml;base64,PHN2Zz4=');
put('photo for another player', false, 'D', '/photos/A', 'preset:2');
put('photo without a profile', false, 'E', '/photos/E', 'preset:2');
get('friend sees when I play', true, 'B', '/presence/A');
get('stranger sees when I play', false, 'D', '/presence/A');
get('someone I have not accepted sees when I play', false, 'C', '/presence/A');
get('guest sees when I play', false, 'g', '/presence/A');
get('list everyone online', false, 'A', '/presence');
put('say I am playing', true, 'A', '/presence/A', { seen: T, game: T - 5000, room: R });
put('game that starts in the future', false, 'A', '/presence/A', { seen: T, game: T + 9e6 });
put('fake another player online', false, 'B', '/presence/A', { seen: T });
put('go offline', true, 'A', '/presence/A', null);
get('friend sees play time', true, 'B', '/playtime/A');
get('friend sees hidden play time', false, 'B', '/playtime/A', hidden);
get('I see my own hidden play time', true, 'A', '/playtime/A', hidden);
get('stranger sees play time', false, 'D', '/playtime/A');
put('save play time', true, 'A', '/playtime/A/20261225', 300);
put('more than a day in a day', false, 'A', '/playtime/A/20261225', 90001);
put('play time on a made-up day', false, 'A', '/playtime/A/hello', 5);
put('play time for a friend', false, 'B', '/playtime/A/20261224', 0);
put('ask to be friends', true, 'D', '/requests/A/D', T);
put('ask in another name', false, 'D', '/requests/A/B', T);
put('ask myself', false, 'A', '/requests/A/A', T);
put('ask somebody who does not exist', false, 'A', '/requests/Z/A', T);
put('ask a friend again', false, 'B', '/requests/A/B', T);
put('guest asks', false, 'g', '/requests/A/g', T);
get('read my requests', true, 'A', '/requests/A');
get('read another player’s requests', false, 'D', '/requests/A');
put('decline', true, 'A', '/requests/A/C', null);
many('accept', true, 'A', { '/friends/A/C': T, '/friends/C/A': T, '/requests/A/C': null });
many('accept for the other side', false, 'C', { '/friends/A/C': T, '/friends/C/A': T });
many('become friends without asking', false, 'D', { '/friends/A/D': T, '/friends/D/A': T });
put('one-sided friendship', false, 'A', '/friends/C/A', T);
get('read a friend’s friends', false, 'B', '/friends/A');
many('remove a friend', true, 'B', { '/friends/A/B': null, '/friends/B/A': null });
many('break up two others', false, 'D', { '/friends/A/B': null, '/friends/B/A': null });
put('invite a friend', true, 'B', '/invites/A/B', { code: R, at: T });
put('invite a stranger', false, 'D', '/invites/A/D', { code: R, at: T });
put('invite with a bad code', false, 'B', '/invites/A/B', { code: 'http://x', at: T });
put('clear my invites', true, 'A', '/invites/A/B', null);
get('read another player’s invites', false, 'B', '/invites/A');
many('delete my account', true, 'A', { '/usernames/ann': null, '/profiles/A': null, '/photos/A': null, '/presence/A': null, '/playtime/A': null, '/requests/A': null, '/invites/A': null, '/friends/A/B': null, '/friends/B/A': null });
many('delete another account', false, 'D', { '/usernames/ann': null, '/profiles/A': null });
check('seat with a photo number', true, two, 'c', `${S}/3`, fresh('c', { pv: 1766600000 }));
check('seat with junk as a photo number', false, two, 'c', `${S}/3`, fresh('c', { pv: 'x' }));
console.log(`${n - bad}/${n} rule checks passed`); process.exit(bad ? 1 : 0);
