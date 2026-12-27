// The song a player listens to: in the room, for friends, on profiles; the question; and an older database without a place for it.
//   node t8.js [oldrules]
const S = require('./sim'); const old = process.argv.includes('oldrules');
let bad = 0; const is = (n, g, w) => { const ok = typeof w === 'function' ? w(g) : g === w; if (!ok) bad++; console.log(ok ? '✓' : '✗', n, ok ? '' : `→ ${JSON.stringify(g)}`); };
const until = async (f, ms = 6000) => { const t = Date.now(); for (;;) { const v = await f().catch(() => null); if (v) return v; if (Date.now() - t > ms) return v; await S.sleep(80); } };
const txt = (p, q) => p.evaluate((x) => { const e = document.querySelector(x); return e && !e.hidden && e.offsetHeight ? e.innerText.replace(/\s+/g, ' ').trim() : ''; }, q);
const shot = (p, n) => p.screenshot({ path: `/tmp/s_${n}.png`, omitBackground: true });
(async () => {
  const b = await S.launch(), L = 'පියා සරන්න (Piya Saranna)';
  const A = await S.member(b, 'pramod', { noise: 'off', song: null }), B = await S.member(b, 'kasun', { noise: 'off', song: true }), O = await S.player(b, 'Old', { old: true, noise: 'off', xmas: false });
  for (const [p, n, i] of [[A, 'Pramod', 1], [B, 'Kasun', 2]]) { await p.fill('#myName', n); await p.click(`#picks button:nth-child(${i})`); await p.click('#saveProfile'); await p.waitForSelector('#start:not([hidden])'); }
  is('asks once on the first screen', await until(() => A.evaluate(() => document.getElementById('askSong').open)), true); await shot(A, 'ask');
  is('someone who already chose is not asked', await B.evaluate(() => document.getElementById('askSong').open), false);
  await A.click('#askSong button[value=yes]'); await S.sleep(200); is('the answer is kept', await A.evaluate(() => JSON.parse(localStorage.igi1072).song), true);
  const st = await S.api('_state'), id = Object.fromEntries(Object.entries(st.data.usernames).map(([k, v]) => [k, v.uid]));
  await S.api('_set', { p: 'friends', v: { [id.pramod]: { [id.kasun]: Date.now() }, [id.kasun]: { [id.pramod]: Date.now() } } }); await S.sleep(500);
  if (!old) await B.reload(), await B.waitForSelector('#start:not([hidden])');

  // friends, outside a room
  await A.evaluate((t) => igi.sing(t, 'Sanuka', 83, 245), L); await A.bringToFront(); await A.click('#openProfile');
  is('my own profile shows it', await until(() => txt(A, '#mySong')), (t) => t.includes(L) && t.includes('Sanuka') && /1:2\d/.test(t) && t.includes('4:05')); await S.sleep(300); await shot(A, 'mine'); await A.click('#back');
  await B.bringToFront(); await B.click('#openFriends'); await S.sleep(2500);
  if (old) { is('an older database keeps songs out of the friends list', await txt(B, '#friendList .sgl'), ''); is('and the friend still shows as online', await txt(B, '#friendList'), (t) => t.includes('Pramod') && !t.includes('Offline')); }
  else {
    const one = await until(() => txt(B, '#friendList .sgl')); is('the friends list shows it', one, (t) => t.startsWith(L) && /1:\d\d$/.test(t)); await shot(B, 'friends');
    await S.sleep(2100); is('and the seconds move', await txt(B, '#friendList .sgl'), (t) => t !== one && /1:\d\d$/.test(t));
    await B.click('#friendList .fp'); is('the friend’s profile shows it', await until(() => txt(B, '#fSong')), (t) => t.includes('Listening to') && t.includes(L) && t.includes('4:05')); await S.sleep(1200); await shot(B, 'profile');
    is('the bar is in the right place', await B.evaluate(() => parseFloat(document.querySelector('#fSong .sgt i').style.width)), (w) => w > 33 && w < 42);
    await A.evaluate(() => igi.sing('Second song', 'Someone', 0, 3)); is('a new song replaces it', await until(() => txt(B, '#fSong').then((t) => t.includes('Second song') && t)), (t) => !!t);
    is('a song that ended without a word goes away', await until(() => txt(B, '#fSong').then((t) => (t === '' ? 'gone' : '')), 18000), 'gone');
    await B.keyboard.press('Escape'); await A.evaluate(() => igi.sing(null)); await S.sleep(1600); is('nothing stays in the database', (await S.api('_state')).data.songs, (v) => v == null);
  }
  await B.click('#back');

  // in a room
  const code = await S.create(A); await S.join(B, code); await S.join(O, code); await S.live([A, B, O], 2);
  await A.evaluate((t) => { igi.sing(t, 'Sanuka', 100, 245); igi.play.report(true); }, L); await B.bringToFront();
  is('the room shows it under the name', await until(() => txt(B, '.tile.other .sgl:not([hidden])')), (t) => t.startsWith(L) && /1:4\d$/.test(t));
  is('an older version is not disturbed', (await S.peek(O)).length === 2 && !O.errs.length, true);
  await A.bringToFront(); is('and on my own tile', await until(() => txt(A, '.tile:not(.other):not(.empty) .sgl')), (t) => t.startsWith(L)); await S.sleep(1200); await shot(A, 'room');
  await B.bringToFront(); await B.evaluate(() => { [...document.querySelectorAll('.tile.other')].find((t) => t.textContent.includes('Pramod')).querySelector('.more').click(); }); is('and on the player’s card', await until(() => txt(B, '#pSong')), (t) => t.includes(L)); await S.sleep(1100); await shot(B, 'player'); await B.click('#playerBox .btn');
  await A.evaluate(() => { igi.mesh.peers.forEach((p) => p.ctl.send(JSON.stringify({ t: 'state', w: 0, m: false, d: false, s: ['<img src=x onerror=alert(1)>', { a: 1 }, 5, 60] }))); }); await S.sleep(1300);
  is('markup is only text', await B.evaluate(() => document.querySelectorAll('.sgl img').length), 0);
  for (const s of [[], ['x'], [1, 2, 3, 4], ['x', 'y', 'z', 9], ['x', 'y', 1, 1e9], 'x', { length: 4 }]) await A.evaluate((s) => igi.mesh.peers.forEach((p) => p.ctl.send(JSON.stringify({ t: 'state', w: 0, m: false, d: false, s }))), s);
  await S.sleep(1300); is('nonsense shows nothing', await txt(B, '.tile.other .sgl:not([hidden])'), '');
  await A.evaluate((t) => igi.sing(t, 'Sanuka', 100, 245), L); await until(() => txt(B, '.tile.other .sgl:not([hidden])'));
  await A.click('#openSettings'); await A.click('#goIngame'); await A.click('#song'); await S.sleep(1300); is('switched off, it is gone for everyone', await txt(B, '.tile.other .sgl:not([hidden])'), '');
  await A.click('#back'); await A.click('#back'); await A.click('#leave'); await A.click('#openProfile'); await A.click('#delAcct').catch(() => {});
  await A.evaluate(() => { const d = document.getElementById('delBox'); if (!d.open) d.showModal(); }); await A.fill('#delPw', 'password-1'); await A.click('#delGo');
  is('the account can still be deleted', await until(() => A.evaluate(() => !document.getElementById('sign').hidden), 9000), true);
  for (const p of [A, B, O]) is(`${p.nm} has no errors`, [...new Set(p.errs)].filter((e) => !(old && /permission_denied/i.test(e))).join(' | '), '');
  console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); await b.close(); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('ERR', e.message.slice(0, 900)); process.exit(1); });
