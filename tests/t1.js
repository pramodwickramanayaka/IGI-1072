const S = require('./sim');
(async () => {
  const b = await S.launch(); const ps = [];
  const names = ['Pramod', 'Kasun', 'Nimal', 'Sahan', 'Ruwan'];
  try {
    for (const n of names) ps.push(await S.player(b, n, { saver: false }));
    const code = await S.create(ps[0]); console.log('code', code);
    for (let i = 1; i < 5; i++) { await S.join(ps[i], code); }
    console.log('all five connected after', await S.live(ps, 4), 'ms');
    await S.sleep(7000);
    for (const p of ps.slice(0, 2)) console.log(p.nm, JSON.stringify(await S.peek(p)));
    const six = await S.player(b, 'Sixth'); await six.fill('#code', code); await six.click('#join'); await S.sleep(2500); console.log('sixth:', await six.textContent('#startMsg'));
    await six.fill('#code', 'ZZZZ2222'); await six.click('#join'); await S.sleep(1500); console.log('wrong code:', await six.textContent('#startMsg'));
    console.log(JSON.stringify((await S.api('_state')).data).slice(0, 600));
    await ps[0].screenshot({ path: '/tmp/room5.png' });
    await ps[4].click('#leave'); await S.sleep(800);
    console.log('after leave, seats', (await S.peek(ps[0])).length + 1);
    for (const p of ps.slice(0, 4)) await p.click('#leave');
    await S.sleep(1800); const st = await S.api('_state'); console.log('database after all leave:', JSON.stringify(st.data), 'open connections', st.conns, 'denied', JSON.stringify(st.log.denied.map((d) => [d.op, d.p])).slice(0, 500), 'fb bytes', st.log.bytes);
  } catch (e) { console.log('ERR', e.message.slice(0, 1500)); }
  for (const p of ps) if (p.errs.length) console.log(p.nm, [...new Set(p.errs)].slice(0, 6));
  await b.close();
})();
