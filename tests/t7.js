// A full room: ten players, all talking, on one test PC.
const S = require('./sim');
(async () => {
  let bad = 0; const is = (n, g, w) => { const ok = w(g); if (!ok) bad++; console.log(ok ? '✓' : '✗', n, typeof g === 'object' ? JSON.stringify(g) : g); };
  await S.api('_set', { p: 'config', v: { seats: 10 } });
  const b = await S.launch(), ps = [], N = 10;
  for (let i = 0; i < N; i++) ps.push(await S.player(b, `Player ${i + 1}`, { xmas: false, noise: 'off', saver: false }));
  const code = await S.create(ps[0]);
  for (let i = 1; i < N; i++) { await S.join(ps[i], code); if (i === 4) { await S.live(ps.slice(0, 5), 4, 30000); await S.sleep(4500); const p = (await S.peek(ps[0]))[0]; is('five players use the full quality', `level ${p.lvl}, ${p.sent} ms packets`, (x) => x.startsWith('level 0')); } }
  is('all ten connected after', await S.live(ps, N - 1, 60000), () => true);
  await S.sleep(9000);
  const all = await Promise.all(ps.map(S.peek));
  is('everybody uses the lighter stream', all.flat().filter((x) => x.lvl !== 1 || x.sent !== 60).length, (n) => n === 0);
  const sum = (k) => all.map((l) => l.reduce((a, x) => a + x[k], 0));
  is('upload per player, kbps', sum('up'), (l) => Math.max(...l) < 260); is('download per player, kbps', sum('down'), (l) => Math.max(...l) < 260);
  is('voices heard', await ps[3].evaluate(async () => { const s = new Set(); for (let i = 0; i < 40; i++) { igi.mesh.peers.forEach((p, u) => { if (p.loudness() > 0.01) s.add(u); }); await new Promise((r) => setTimeout(r, 60)); } return s.size; }), (n) => n === 9);
  is('ten places drawn', await ps[0].evaluate(() => [...document.querySelectorAll('.tile:not(.empty)')].filter((x) => x.offsetHeight).length), (n) => n === 10);
  is('nothing runs off the window', await ps[0].evaluate(() => { const r = document.getElementById('room'); return r.scrollHeight - r.clientHeight; }), (n) => n <= 0);
  await ps[0].screenshot({ path: '/tmp/ten.png', omitBackground: true });
  const more = await S.player(b, 'Eleventh', { xmas: false }); await more.fill('#code', code); await more.click('#join'); await S.sleep(3000); is('the eleventh is told', await more.textContent('#startMsg'), (t) => t.includes('It holds 10 players'));
  await ps[2].evaluate(() => igi.fun.say('Everyone here?')); await S.sleep(600);
  is('a message reaches all nine', (await Promise.all(ps.map((p) => p.evaluate(() => document.querySelector('#msgs p')?.textContent)))).filter((t) => t === 'Everyone here?').length, (n) => n === 10);
  await ps[0].setViewportSize({ width: 340, height: 56 }); await ps[0].evaluate(() => igi.setMini(true)); await S.sleep(500); await ps[0].screenshot({ path: '/tmp/tenmini.png', omitBackground: true });
  for (const p of ps.slice(5)) await p.click('#leave'); for (let i = 0; i < 14; i++) { await S.sleep(3000); if ((await S.peek(ps[1])).every((x) => x.lvl === 0)) break; }
  is('back to full quality with five', (await S.peek(ps[1])).map((x) => x.lvl), (l) => l.length === 4 && l.every((x) => x === 0));
  is('refused writes', (await S.api('_state')).log.denied.filter((d) => !/seats/.test(d.p)).length, (n) => n === 0);
  for (const p of ps) if (p.errs.length) is(`${p.nm} errors`, [...new Set(p.errs)].slice(0, 3), () => false);
  console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); await b.close();
})().catch((e) => { console.log('ERR', e.message.slice(0, 900)); process.exit(1); });
