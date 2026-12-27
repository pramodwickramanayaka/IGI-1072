// Ten guests in one room on the real Firebase. They leave and delete themselves at the end.
//   LIVE=1 node server.js &   node live.js
const S = require('./sim');
(async () => {
  let bad = 0; const is = (n, g, w) => { const ok = typeof w === 'function' ? w(g) : g === w; if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', n, ok ? '' : `-> ${JSON.stringify(g)}`); };
  const b = await S.launch(), ps = [], N = 10, wide = { width: 380, height: 660 };
  const tiles = (p) => p.evaluate(() => [...document.querySelectorAll('.tile:not(.empty) small')].map((x) => x.textContent));
  const gone = async (p) => { try { return await p.evaluate(async () => { const { net } = await import('/js/net.js'), { CONFIG } = await import('/js/config.js'); const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:delete?key=${CONFIG.firebase.apiKey}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idToken: await net.token() }) }); return r.status; }); } catch (e) { return e.message.slice(0, 120); } };
  try {
    for (let i = 0; i <= N; i++) ps.push(await S.player(b, `Test ${i + 1}`, { xmas: false, noise: 'off' }, wide));
    const code = await S.create(ps[0]); is('the room says ten', await ps[0].evaluate(() => document.getElementById('room').textContent.match(/of \d+ players/)?.[0]), 'of 10 players');
    for (let i = 1; i < N; i++) await S.join(ps[i], code);
    let ok = 0; for (let t = 0; t < 30 && ok < N; t++) { await S.sleep(1000); ok = (await Promise.all(ps.slice(0, N).map(tiles))).filter((x) => x.length === N && !x.some((y) => /Connecting|Reconnecting|Can.t|Needs/.test(y))).length; }
    is('all ten see and reach each other', ok, N);
    await ps[N].fill('#code', code); await ps[N].click('#join'); await S.sleep(3500); is('the eleventh is told', await ps[N].textContent('#startMsg'), (t) => t.includes('It holds 10 players'));
  } catch (e) { is('no trouble', e.message.slice(0, 400), ''); console.log(ps.map((p) => p.errs.slice(-2)).flat().slice(0, 6)); }
  for (const p of ps.slice(0, N)) await p.click('#leave', { timeout: 3000 }).catch(() => {});
  await S.sleep(2500); const out = []; for (const p of ps) out.push(await gone(p)); is('the test guests are deleted', out.filter((x) => x === 200).length, ps.length); if (out.some((x) => x !== 200)) console.log(out);
  console.log(bad ? `${bad} FAILED` : 'all passed'); await b.close();
})();
