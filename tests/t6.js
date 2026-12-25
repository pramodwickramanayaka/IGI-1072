// 1.2.0: chat, calls, sounds, limits, voice effects, overlay data and keys. An older version sits in the same room.
const S = require('./sim');
let bad = 0;
const is = (name, got, want) => { const ok = typeof want === 'function' ? want(got) : got === want; if (!ok) bad++; console.log(ok ? '✓' : '✗', name, ok ? '' : `→ ${JSON.stringify(got)}`); };
const until = async (f, ms = 5000) => { const t = Date.now(); for (;;) { const v = await f(); if (v) return v; if (Date.now() - t > ms) return v; await S.sleep(60); } };
const msgs = (p) => p.evaluate(() => [...document.querySelectorAll('#msgs li:not(.ev) p')].map((x) => x.textContent));
const events = (p) => p.evaluate(() => [...document.querySelectorAll('#msgs .ev')].map((x) => x.textContent));
const raw = (p, m) => p.evaluate((x) => igi.mesh.broadcast(x), m); // what a changed app could send
(async () => {
  const b = await S.launch();
  const A = await S.player(b, 'Pramod', { xmas: false }), B = await S.player(b, 'Kasun', { xmas: false }), O = await S.player(b, 'Old', { old: true, ns: true });
  const code = await S.create(A); await S.join(B, code); await S.join(O, code); await S.live([A, B, O], 2);
  is('old version shows no rank and keeps working', (await S.peek(O)).length, 2);

  await A.click('#openChat'); await A.fill('#chatText', '  Machan   <b>gate</b> eka 🎄  '); await A.keyboard.press('Enter');
  is('chat arrives as plain text', await until(() => msgs(B).then((m) => m[0])), 'Machan <b>gate</b> eka 🎄');
  is('no markup is created', await B.evaluate(() => document.querySelectorAll('#msgs p b').length), 0);
  is('unread number', await B.evaluate(() => document.getElementById('openChat').dataset.n), '1');
  await B.click('#openChat'); is('opening the chat clears it', await B.evaluate(() => document.getElementById('openChat').dataset.n), '');
  await A.fill('#chatText', 'සිංහල 👨‍👩‍👧 message'); await A.keyboard.press('Enter'); is('Sinhala and joined emoji', await until(() => msgs(B).then((m) => m[1])), 'සිංහල 👨‍👩‍👧 message');

  for (let i = 0; i < 30; i++) await raw(A, { t: 'chat', x: `spam ${i}` });
  await S.sleep(400); is('a flood is cut to six in five seconds', (await msgs(B)).length, (n) => n <= 6);
  await S.sleep(5100);
  await raw(A, { t: 'chat', x: 'x'.repeat(5000) }); await S.sleep(200); is('long text is cut', (await msgs(B)).at(-1).length, 300);
  for (const m of [{ t: 'chat', x: '\u202e\u0000  ' }, { t: 'chat' }, { t: 'call', x: 'Hi', c: '"><img>' }, { t: 'snd', s: '../../etc' }, { t: 're', e: 99 }, { t: 'nothing' }, { t: 'chat', x: { a: 1 } }]) await raw(A, m);
  await S.sleep(200); is('nonsense is ignored', (await events(B)).filter((x) => /called|played/.test(x)).length, 0);

  await A.evaluate(() => igi.fun.call(0)); is('a call arrives', await until(() => events(B).then((e) => e.find((x) => x.includes('called')))), 'Pramod called Enemy!');
  is('a second call straight away is refused', await A.evaluate(() => igi.fun.call(1)), false);
  await A.evaluate(() => igi.fun.sound('horn')); is('a sound arrives', await until(() => events(B).then((e) => e.find((x) => x.includes('played')))), 'Pramod played Air horn');
  is('one sound in three seconds', await A.evaluate(() => igi.fun.sound('suuu')), false);

  // your own words
  await A.click('#back'); await A.click('#openSounds'); await A.click('#openCalls'); await A.click('#callList li:nth-child(2) .ib'); await A.keyboard.type('Machan duwanna'); await A.keyboard.press('Enter');
  is('own words are kept', await A.textContent('#callList li:nth-child(2) .hit'), 'Machan duwanna'); await S.sleep(2000); await A.click('#callList li:nth-child(2) .hit');
  is('own words arrive', await until(() => events(B).then((e) => e.find((x) => x.includes('duwanna')))), 'Pramod called Machan duwanna');
  // keys: one key does one thing
  await A.click('#callList li:nth-child(3) .keyc'); await A.keyboard.press('Control+Shift+KeyG'); is('a key with Ctrl and Shift', await A.textContent('#callList li:nth-child(3) .keyc'), 'Ctrl Shift G');
  await A.click('#callList li:nth-child(4) .keyc'); await A.keyboard.press('Numpad1'); is('a taken key moves', [await A.textContent('#callList li:nth-child(4) .keyc'), await A.textContent('#callList li:nth-child(1) .keyc')].join(), 'Num 1,No key');
  await A.click('#callList li:nth-child(5) .keyc'); await A.keyboard.press('Escape'); is('Escape clears a key', await A.textContent('#callList li:nth-child(5) .keyc'), 'No key');

  // quiet one player
  await B.click('#back'); await B.click('.tile.other .more'); await B.click('#pFun'); await B.click('#playerBox .btn'); const n = (await events(B)).length; await S.sleep(3000);
  await A.evaluate(() => igi.fun.sound('boom')); await S.sleep(400); is('a silenced player makes no sound here', (await events(B)).length, n);
  await S.sleep(400); await raw(A, { t: 'chat', x: 'still here' }); await S.sleep(200); is('their messages still arrive', (await msgs(B)).at(-1), 'still here');

  // voice: straight, AI, effects
  const loud = async () => { let m = 0; for (let i = 0; i < 30; i++) { m = Math.max(m, ...(await S.peek(B)).filter((x) => x.name === 'Pramod').map((x) => x.loud)); await S.sleep(70); } return m; };
  is('AI noise cancel is on', await A.evaluate(() => igi.mic?.node ? 1 : igi.mic === undefined ? -1 : 0), (v) => v !== 0);
  is('voice with AI is heard', await loud(), (v) => v > 0.01);
  await A.click('#back'); for (const v of ['radio', 'deep', 'robot', 'chipmunk']) { await A.click(`#voices [data-v=${v}]`); await S.sleep(500); is(`${v} voice is heard`, await loud(), (x) => x > 0.01); }
  await A.click('#back'); is('the room says so', await A.evaluate(() => [...document.querySelectorAll('.tile small')].some((x) => x.textContent === 'Chipmunk voice')), true);
  await A.click('#openSettings'); await A.click('#goIngame'); await A.click('#noise [data-v=std]'); await S.sleep(900); is('standard noise cancel is heard', await loud(), (x) => x > 0.01);
  await A.click('#noise [data-v=off]'); await A.click('#back'); await A.click('#back'); await A.click('#openSounds'); await A.click('#voices [data-v=normal]'); await S.sleep(900); is('plain microphone is heard', await loud(), (x) => x > 0.01);
  await A.click('#back'); await A.click('#mute'); await S.sleep(700); is('mute is silence', await loud(), (x) => x < 0.004); await A.click('#mute');

  // the overlay
  const last = () => B.evaluate(() => igi.stage.last);
  is('nothing is shown away from the game', (await last())?.talk.length || 0, 0);
  await B.evaluate(() => igi.stage.setFront(true)); is('the overlay names who talks', await until(() => last().then((x) => x?.talk.length && x.talk.map((t) => t.name).sort().join())), (x) => /Pramod|Old/.test(x));
  await S.sleep(2000); await O.click('#mute'); await A.click('#mute'); is('and clears in silence', await until(() => last().then((x) => x.talk.length === 0)), true);
  await B.evaluate(() => { document.querySelectorAll('.tile.other .more')[0].click(); document.getElementById('pFun').click(); document.querySelector('#playerBox .btn').click(); }); await S.sleep(1500);
  await A.evaluate(() => igi.fun.call(0)); is('calls reach the overlay', await until(() => last().then((x) => x.cards.find((c) => c.kind === 'call')?.text)), 'Enemy!');

  // the squad card
  await B.evaluate(() => { igi.minTrip = 3; }); await B.click('#leave'); is('a squad card is offered', await until(() => B.evaluate(() => !document.getElementById('toast').hidden && document.getElementById('toast').textContent)), (t) => t.includes('squad card'));
  await B.click('#toast .hot'); is('and drawn', await until(() => B.evaluate(() => document.getElementById('cardPic').naturalWidth)), 1080);
  await B.click('#cardCopy'); is('and copied', await until(() => B.evaluate(async () => (await navigator.clipboard.read())[0].types.join())), 'image/png');
  is('leaving empties the chat', await A.click('#leave').then(() => S.sleep(300)).then(() => msgs(A)).then((m) => m.length), 0);
  for (const p of [A, B, O]) is(`${p.nm} has no errors`, [...new Set(p.errs)].join(' | '), '');
  console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); await b.close(); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('ERR', e.message.slice(0, 1200)); process.exit(1); });
