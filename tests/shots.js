// Pictures of the screens that the other tests do not open.
const S = require('./sim');
(async () => {
  const b = await S.launch(), L = [];
  const shot = async (p, n) => { await p.screenshot({ path: `/tmp/s_${n}.png`, omitBackground: true }); L.push(n); };
  const N = await S.player(b, 'x', { guest: false }); await S.sleep(300);
  await N.fill('#user', 'pramod'); await N.fill('#pw', 'x'); await N.click('#signGo'); await S.sleep(900); await shot(N, 'signerr');
  const A = await S.player(b, 'Pramod', { consent: false, play: null, last: '7KQ4MX2P' }); await shot(A, 'guest');
  await A.click('#create'); await S.sleep(300); await shot(A, 'ask'); await A.click('#askYes'); await S.sleep(300); await shot(A, 'askplay'); await A.click('#askPlay .main'); await A.waitForSelector('#room:not([hidden])'); await S.sleep(500); await shot(A, 'alone');
  const code = await A.textContent('#roomCode'), B = await S.member(b, 'kasun', { light: true }); await S.sleep(200); await shot(B, 'lightprofile'); await B.click('#picks button:nth-child(4)'); await B.click('#saveProfile'); await S.sleep(300);
  const C = await S.player(b, 'WWWWWWWWWWWWWWWW', {});
  await S.join(B, code); await S.join(C, code); await S.live([A, B, C], 2); await A.evaluate(() => { igi.play.report(true); igi.play.seconds = 700; igi.account.on.changed(); }); await S.sleep(5200); await A.click('#mute'); await S.sleep(1200); await shot(A, 'muted'); await shot(B, 'light');
  await B.click('.strip.call .add'); await S.sleep(200); await shot(B, 'nofriends'); await B.click('#addFriend'); await S.sleep(150); await shot(B, 'addbox'); await B.keyboard.press('Escape');
  await B.click('#back'); await B.click('#openSettings'); await B.evaluate(() => { document.getElementById('settings').scrollTop = 9999; }); await S.sleep(200); await shot(B, 'set2');
  await A.click('#openSettings'); await S.sleep(200); await shot(A, 'setguest');
  await A.click('#back'); await A.setViewportSize({ width: 340, height: 56 }); await A.evaluate(() => igi.setMini(true)); await S.sleep(3200); await shot(A, 'mini');
  console.log(L.join(' ')); await b.close();
})().catch((e) => { console.log('ERR', e.message); process.exit(1); });
