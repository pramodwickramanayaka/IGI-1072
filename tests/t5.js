// Accounts from start to finish: sign up, photo, friends, invites, play time, sign out and delete.
const S = require('./sim');
let bad = 0;
const is = (name, got, want) => { const ok = typeof want === 'function' ? want(got) : got === want; if (!ok) bad++; console.log(ok ? '✓' : '✗', name, ok ? '' : `→ ${JSON.stringify(got)}`); };
const text = (p, q) => p.evaluate((x) => document.querySelector(x)?.textContent.trim(), q);
const until = async (f, ms = 6000) => { const t = Date.now(); for (;;) { const v = await f(); if (v) return v; if (Date.now() - t > ms) return v; await S.sleep(80); } };
const seen = (p, q) => p.waitForSelector(q, { timeout: 8000 });
(async () => {
  const b = await S.launch();
  const A = await S.player(b, 'x', { guest: false });
  await seen(A, '#sign:not([hidden])'); await A.screenshot({ path: '/tmp/a_sign.png' });
  await A.click('#signGo'); is('empty username is explained', await text(A, '#signMsg'), 'Enter your username.');
  await A.fill('#user', 'nobody'); await A.fill('#pw', 'whatever1'); await A.click('#signGo');
  is('unknown username', await until(() => text(A, '#signMsg').then((t) => t.includes('wrong') && t)), 'The username or password is wrong.');
  await A.click('#tabUp'); await A.fill('#user', 'Pramod 1'); await A.fill('#email', 'pramod@mail.lk'); await A.fill('#pw', 'short'); await A.click('#signGo');
  is('bad username is explained', await text(A, '#signMsg'), (t) => t.includes('English letters'));
  await A.fill('#user', 'Pramod1072'); await A.click('#signGo'); is('short password is explained', await text(A, '#signMsg'), (t) => t.includes('8 characters'));
  await A.fill('#pw', 'password-1'); await A.screenshot({ path: '/tmp/a_up.png' }); await A.click('#signGo'); await seen(A, '#profile:not([hidden])');
  is('sign-up opens the profile', await A.inputValue('#myName'), 'pramod1072');
  await A.fill('#myName', 'Pramod');
  await A.setInputFiles('#file', '/tmp/photo.jpg'); await until(() => A.evaluate(() => document.querySelector('#myFace img')?.src.startsWith('data:image/webp')));
  await A.screenshot({ path: '/tmp/a_profile.png' });
  await A.click('#saveProfile'); await seen(A, '#start:not([hidden])'); await S.sleep(400); await A.screenshot({ path: '/tmp/a_lobby.png' });
  let st = await S.api('_state'); const ua = st.data.usernames.pramod1072.uid;
  is('photo is saved and small', st.data.photos[ua].length, (n) => n > 500 && n < 14000); console.log('   photo', st.data.photos[ua].length, 'characters');
  is('email is not readable in the database', JSON.stringify(st.data).includes('@'), false);

  const B = await S.member(b, 'kasun'); await B.fill('#myName', 'Kasun'); await B.click('#picks button:nth-child(2)'); await B.click('#saveProfile');
  const C = await S.member(b, 'nimal'); await C.click('#saveProfile');
  const dup = await S.player(b, 'x', { guest: false }); await dup.click('#tabUp'); await dup.fill('#user', 'kasun'); await dup.fill('#email', 'other@mail.lk'); await dup.fill('#pw', 'password-1'); await dup.click('#signGo');
  is('taken username', await until(() => text(dup, '#signMsg').then((t) => t.includes('taken') && t)), (t) => !!t);
  await dup.fill('#user', 'other'); await dup.fill('#email', 'kasun@mail.lk'); await dup.click('#signGo');
  is('used email', await until(() => text(dup, '#signMsg').then((t) => t.includes('already has an account') && t)), (t) => !!t);

  // friends
  await A.click('#openFriends'); await A.click('#addFriend'); await A.fill('#addName', 'kasunn'); await A.click('#addGo');
  is('misspelt friend', await until(() => text(A, '#addMsg').then((t) => t.includes('Nobody') && t)), (t) => !!t);
  await A.screenshot({ path: '/tmp/a_add.png' });
  await A.fill('#addName', 'Kasun'); await A.click('#addGo'); is('request sent', await until(() => text(A, '#toast')), (t) => t.includes('Request sent'));
  await A.click('#addFriend'); await A.fill('#addName', 'nimal'); await A.click('#addGo'); await S.sleep(500);
  is('Kasun’s lobby shows the request', await until(() => text(B, '#tileFriends').then((t) => t === '1 request' && t)), '1 request');
  await B.click('#openFriends'); await B.screenshot({ path: '/tmp/b_req.png' }); await B.click('.ask .hot'); await C.click('#openFriends'); await C.click('.ask .hot');
  is('Pramod sees both friends online', await until(() => A.evaluate(() => document.querySelectorAll('.fr.onl').length === 2)), true);

  // play time
  await A.evaluate(() => igi.play.report(true, Date.now() - 15000)); await A.evaluate(() => { igi.play.seconds = 5000; igi.play.report(true); igi.account.on.changed(); }); await B.evaluate(() => { igi.play.report(true, Date.now() - 1000); igi.play.seconds = 3100; igi.play.report(true); igi.account.on.changed(); });
  is('Kasun sees Pramod playing', await until(() => B.evaluate(() => document.querySelector('.fr.play small')?.textContent)), (t) => t?.startsWith('In game 1h 23m'));
  await A.click('#back'); await A.click('#create'); await seen(A, '#room:not([hidden])'); const code = await text(A, '#roomCode');
  is('Kasun gets a Join button', await until(() => B.evaluate(() => document.querySelector('.fr.play .hot')?.textContent)), 'Join');
  await B.screenshot({ path: '/tmp/b_friends.png' });
  await B.click('.fr.play .hot'); await seen(B, '#room:not([hidden])'); is('Join opens the same room', await text(B, '#roomCode'), code);
  await S.live([A, B], 1);
  await A.click('.strip.call .add'); await seen(A, '#friends:not([hidden])'); await S.sleep(200); await A.screenshot({ path: '/tmp/a_friends.png' });
  await A.evaluate(() => [...document.querySelectorAll('.fr')].find((x) => x.textContent.includes('nimal')).querySelector('.acts button').click());
  is('Nimal gets the invite', await until(() => text(C, '#toast').then((t) => t?.includes('invites you') && t)), (t) => t?.includes('Pramod invites you'));
  await C.screenshot({ path: '/tmp/c_invite.png' });
  await C.click('#toast .hot'); await seen(C, '#room:not([hidden])'); await S.live([A, B, C], 2); is('the invite joins the room', await text(C, '#roomCode'), code);
  const G = await S.player(b, 'Guest', {}); await S.join(G, code); await S.live([A, B, C, G], 3);
  await A.click('#back'); await S.sleep(4500); await A.screenshot({ path: '/tmp/a_room.png' });
  is('guest sees two photos', await until(() => G.evaluate(() => document.querySelectorAll('.strip img').length)), 2);
  is('guest sees game time', await G.evaluate(() => [...document.querySelectorAll('.strip small.g')].map((x) => x.textContent).join()), (t) => t.includes('1h 23m'));
  is('no errors about refused writes', (await S.api('_state')).log.denied.filter((d) => !/seats/.test(d.p)).map((d) => `${d.op} ${d.p}`).join(), '');
  await A.setViewportSize({ width: 340, height: 56 }); await A.evaluate(() => igi.setMini(true)); await S.sleep(500); await A.screenshot({ path: '/tmp/a_mini.png', omitBackground: true }); await A.evaluate(() => igi.setMini(false)); await A.setViewportSize({ width: 380, height: 620 });
  await A.evaluate(() => { for (let i = 0; i < 3; i++) igi.account.addPlay('20261224', 0); igi.account.flush(); }); await S.sleep(500);
  st = await S.api('_state'); is('play time is saved', Object.values(st.data.playtime?.[ua] || {})[0], (n) => n >= 14);
  // a week to look at
  const day = (n) => { const d = new Date(Date.now() - n * 864e5); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; };
  const ub = st.data.usernames.kasun.uid, uc = st.data.usernames.nimal.uid;
  for (const [u, l] of [[ua, [5760, 9240, 3600, 7500, 0, 4800, 2700]], [ub, [9000, 8000, 7000, 9000, 5000, 3000, 3520]], [uc, [2000, 3000, 0, 0, 5000, 6000, 80]]]) for (let i = 0; i < 7; i++) await S.api('_set', { p: `/playtime/${u}/${day(i)}`, v: l[i] || null });
  await A.click('#leave'); await A.click('#openPlay'); await S.sleep(1200); await A.screenshot({ path: '/tmp/a_play.png' });
  is('week total', await text(A, '#weekSum'), '9h 20m');
  await C.click('#leave'); await C.context().close(); await S.sleep(1500); await A.click('#back'); await A.click('#openFriends'); await S.sleep(900); await A.screenshot({ path: '/tmp/a_offline.png' });
  is('offline friend shows when they last played', await A.evaluate(() => document.querySelector('.fr.off small')?.textContent), (t) => /Last played today, 33m/.test(t));

  // same account on a second PC
  const A2 = await S.player(b, 'x', { guest: false }); await A2.fill('#user', 'PRAMOD1072'); await A2.fill('#pw', 'password-1'); await A2.click('#signGo'); await seen(A2, '#start:not([hidden])');
  is('sign in with username on another PC', await A2.evaluate(() => igi.account.me.name), 'Pramod');
  await A.click('#back'); await A.click('#create'); await seen(A, '#room:not([hidden])'); const code2 = await text(A, '#roomCode');
  await S.join(B, code2).catch(async () => { await B.click('#leave'); await S.join(B, code2); }); await S.live([A, B], 1);
  await A2.fill('#code', code2); await A2.click('#join'); await seen(A2, '#room:not([hidden])'); await seen(A, '#start:not([hidden])');
  is('the first PC steps aside', await text(A, '#startMsg'), 'You joined this room from another PC.'); await S.sleep(1500);
  is('the second PC keeps the seat', await text(A2, '#roomSub'), '2 of 5 players'); await S.live([A2, B], 1);
  await A2.click('#leave'); await S.sleep(300);

  // settings, password reset, stay signed in, sign out
  await A.click('#openSettings'); await S.sleep(200); await A.screenshot({ path: '/tmp/a_settings.png' });
  await A.click('#newPw'); await S.sleep(500); is('new password link is emailed', (await S.api('_state')).mails.join(), 'pramod@mail.lk');
  await A.reload(); await seen(A, '#start:not([hidden])'); is('still signed in after a restart', await until(() => A.evaluate(() => igi.account.me?.user)), 'pramod1072');
  await S.api('_block?on=1'); await A.reload(); await seen(A, '#start:not([hidden])'); is('opens at once with no connection', await text(A, '#start .tile strong'), (t) => !!t); await S.api('_block?on=0'); await S.sleep(2500);
  const T = await A.context().newPage(); await T.goto('http://127.0.0.1:9333/'); await S.sleep(800); await T.close();
  await A.click('#openSettings'); await A.click('#signOut'); await seen(A, '#sign:not([hidden])'); is('sign out forgets the profile', await A.evaluate(() => localStorage.igi1072.includes('pramod@')), false);
  await A.fill('#user', 'pramod1072'); await A.click('#forgot'); await S.sleep(500); is('forgotten password by username', (await S.api('_state')).mails.length, 2);
  await A.fill('#pw', 'wrong-password'); await A.click('#signGo'); is('wrong password', await until(() => text(A, '#signMsg').then((t) => t.includes('wrong') && t)), 'The username or password is wrong.');
  await A.uncheck('#keep'); await A.fill('#user', 'pramod@mail.lk'); await A.fill('#pw', 'password-1'); await A.click('#signGo'); await seen(A, '#start:not([hidden])');
  await A.reload(); await seen(A, '#sign:not([hidden])'); is('“Stay signed in” off ends with the app', true, true);
  // delete
  await A.fill('#user', 'pramod1072'); await A.fill('#pw', 'password-1'); await A.click('#signGo'); await seen(A, '#start:not([hidden])'); await S.sleep(600);
  await A.click('#openSettings'); await A.click('#delAcct'); await A.fill('#delPw', 'nope-nope'); await A.click('#delGo'); is('delete needs the right password', await until(() => text(A, '#delMsg').then((t) => t.includes('wrong') && t)), 'The password is wrong.');
  await A.screenshot({ path: '/tmp/a_delete.png' });
  await A.fill('#delPw', 'password-1'); await A.click('#delGo'); await seen(A, '#sign:not([hidden])'); await S.sleep(800);
  st = await S.api('_state'); is('nothing of the account is left', JSON.stringify(st.data).includes(ua) || st.users.some((x) => x.uid === ua), false);
  is('the second PC is signed out too', await until(() => A2.evaluate(() => !document.getElementById('sign').hidden)), true);
  console.log('denied', JSON.stringify(st.log.denied.map((d) => [d.op, d.p])).slice(0, 700));
  for (const p of [A, B, G, A2]) if (p.errs.length) console.log(p.nm, [...new Set(p.errs)].slice(0, 6));
  await b.close();
  console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('ERR', e.message.slice(0, 1200)); process.exit(1); });
