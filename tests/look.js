// Pictures of the 1.2.0 screens in both looks: node look.js [light]
const S = require('./sim');
const plain = process.argv.includes('plain'), set = { noise: 'off', ...(plain && { xmas: false }), light: process.argv.includes('light') }, pre = plain ? 'p' : 'l';
(async () => {
  const b = await S.launch(), L = [];
  const shot = async (p, n) => { await p.screenshot({ path: `/tmp/${pre}_${n}.png`, omitBackground: true }); L.push(n); };
  const seen = (p, q) => p.waitForSelector(q, { timeout: 8000 });
  await S.api('_set', { p: 'config', v: { seats: plain ? 5 : 10 } });
  const ps = [];
  try {
    for (const [i, u] of ['pramod', 'kasun', 'nimal', 'sahan'].entries()) {
      const p = await S.member(b, u, set); await p.fill('#myName', u[0].toUpperCase() + u.slice(1)); await p.click(`#picks button:nth-child(${i + 1})`); if (!i) await shot(p, 'profile'); await p.click('#saveProfile'); await seen(p, '#start:not([hidden])'); ps.push(p);
    }
    const [A, B, C, D] = ps, st = await S.api('_state'), id = Object.fromEntries(Object.entries(st.data.usernames).map(([k, v]) => [k, v.uid]));
    const day = (n) => { const d = new Date(Date.now() - n * 864e5); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; };
    for (const [u, h] of [['pramod', 62], ['kasun', 121], ['nimal', 24], ['sahan', 7]]) { await S.api('_set', { p: `playtime/${id[u]}`, v: Object.fromEntries([1, 2, 3, 4, 5, 6, 30, 80].map((n, i) => [day(n), Math.round(h * 3600 * [0.03, 0.05, 0.02, 0.06, 0.01, 0.03, 0.4, 0.4][i])])) }); }
    const all = Object.keys(id); await S.api('_set', { p: 'friends', v: Object.fromEntries(all.map((u) => [id[u], Object.fromEntries(all.filter((v) => v !== u).map((v) => [id[v], Date.now()]))])) });
    for (const p of ps) await p.evaluate(async () => { igi.play.report(true); igi.play.seconds = 700 + Math.random() * 4000; igi.account.on.changed(); });
    await S.sleep(500); await shot(A, 'home');
    const code = await S.create(B); for (const p of [C, D]) await S.join(p, code);
    await A.bringToFront(); await S.sleep(800); await shot(A, 'home2');
    await A.click('#openPlay'); await S.sleep(500); await shot(A, 'playtime'); await A.click('#openRank'); await S.sleep(600); await shot(A, 'rank'); await A.click('#back'); await A.click('#back');
    await A.click('#nowJoin'); await seen(A, '#room:not([hidden])'); await S.live(ps, 3);
    await C.click('#mute'); await S.sleep(4500); await shot(A, 'room');
    await S.sleep(200); await B.evaluate(() => igi.fun.call(1)); await S.sleep(300); await shot(A, 'flash'); await S.sleep(2500); await A.click('#openChat'); await B.click('#openChat'); await C.click('#openChat');
    await B.fill('#chatText', 'Merry Christmas machan 🎄'); await B.keyboard.press('Enter'); await C.fill('#chatText', 'Gate eke 2k innawa, parissamin'); await C.keyboard.press('Enter'); await S.sleep(200);
    await A.fill('#chatText', 'Mn watte yanawa, cover ekak denna'); await A.keyboard.press('Enter');
    await B.evaluate(() => igi.fun.call(0)); await D.evaluate(() => igi.fun.sound('suuu')); await S.sleep(2600);
    await C.fill('#chatText', 'Mission eka iwarai 🔥🔥'); await C.keyboard.press('Enter'); await C.evaluate(() => { igi.fun.react(0); igi.fun.react(2); }); await S.sleep(700); await shot(A, 'chat');
    await A.click('#back'); await A.click('#openSounds'); await S.sleep(200); await shot(A, 'sounds'); await A.click('#openCalls'); await S.sleep(200); await shot(A, 'calls'); await A.click('#back'); await A.click('#back');
    await A.click('.tile.other .more'); await S.sleep(200); await shot(A, 'player'); await A.click('#playerBox .btn');
    await A.click('#openSettings'); await S.sleep(150); await A.evaluate(() => { document.getElementById('settings').scrollTop = 330; }); await S.sleep(100); await shot(A, 'settings'); await A.click('#goIngame'); await A.click('#noise [data-v=ai]'); await S.sleep(300); await A.click('#test'); await S.sleep(4500); await shot(A, 'ingame'); await A.click('#back'); await A.click('#back');
    await A.setViewportSize({ width: 340, height: 56 }); await A.evaluate(() => igi.setMini(true)); await S.sleep(600); await shot(A, 'mini'); await A.evaluate(() => igi.setMini(false)); await A.setViewportSize({ width: 380, height: 660 });
    await A.evaluate(() => { const t = igi.trip; t.together = 7800; for (const p of t.people.values()) { p.secs = 3000 + Math.random() * 4800; p.talk = 20 + Math.random() * 300; } });
    await A.click('#leave'); await S.sleep(500); await shot(A, 'left'); await A.click('#toast .hot'); await S.sleep(1500); await shot(A, 'card');
    require('fs').writeFileSync(`/tmp/${pre}_cardfull.png`, Buffer.from(await A.evaluate(async () => { const c = document.createElement('canvas'), i = document.getElementById('cardPic'); c.width = i.naturalWidth; c.height = i.naturalHeight; c.getContext('2d').drawImage(i, 0, 0); return c.toDataURL().split(',')[1]; }), 'base64'));
  } catch (e) { console.log('ERR', e.message.slice(0, 900)); for (const p of ps) await shot(p, `err${ps.indexOf(p)}`); }
  for (const p of ps) if (p.errs.length) console.log(p.nm, [...new Set(p.errs)].slice(0, 6));
  const st = await S.api('_state'); console.log('denied', JSON.stringify(st.log.denied.map((d) => [d.op, d.p, d.why.slice(0, 200)])).slice(0, 900));
  console.log(L.join(' ')); await b.close();
})();
