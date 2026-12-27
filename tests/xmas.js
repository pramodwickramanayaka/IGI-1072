// The Christmas look must end by itself after 1 January 2027, in the player's own time zone.
const S = require('./sim');
(async () => {
  let bad = 0; const is = (n, g, w) => { const ok = g === w; if (!ok) bad++; console.log(ok ? '✓' : '✗', n, ok ? '' : `→ ${JSON.stringify(g)}`); };
  const b = await S.launch();
  const at = async (when, set = {}) => {
    const c = await b.newContext({ viewport: { width: 380, height: 660 }, timezoneId: 'Asia/Colombo', deviceScaleFactor: 2 }), p = await c.newPage();
    p.errs = []; p.on('pageerror', (e) => p.errs.push(e.message));
    await p.addInitScript(({ when, set }) => { const D = Date; let off = new D(when) - D.now(); window.jump = (w) => { off = new D(w) - D.now(); }; window.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(D.now() + off); } static now() { return D.now() + off; } }; if (!localStorage.getItem('igi1072')) localStorage.setItem('igi1072', JSON.stringify({ consent: true, guest: true, play: false, song: false, name: 'Pramod', ...set })); }, { when, set });
    await p.goto('http://127.0.0.1:9333/'); await p.waitForSelector('#start:not([hidden])'); await S.sleep(500); return p;
  };
  const look = (p) => p.evaluate(() => `${'xmas' in document.documentElement.dataset} ${document.querySelectorAll('.snow,.string,.night').length} ${document.getElementById('greet').textContent} row:${!document.getElementById('xmasRow').hidden}`);
  let p = await at('2026-12-25T10:00:00'); is('25 December', await look(p), 'true 4 Merry Christmas row:true');
  p = await at('2027-01-01T23:58:00'); is('1 January, two minutes to midnight', await look(p), 'true 4 Happy New Year row:true');
  await p.evaluate(() => { jump('2027-01-02T00:00:05'); igi.theme(); }); await S.sleep(200); is('still open at midnight', await look(p), 'false 0 Talk. Play. Survive. row:false'); await p.screenshot({ path: '/tmp/jan2.png', omitBackground: true });
  p = await at('2027-01-02T09:00:00', { light: true }); is('2 January', await look(p), 'false 0 Talk. Play. Survive. row:false'); is('the light theme is back', await p.evaluate(() => document.documentElement.dataset.theme), 'light');
  is('nothing of it is even loaded', await p.evaluate(() => performance.getEntriesByType('resource').filter((r) => r.name.includes('xmas')).length), 0);
  p = await at('2027-12-25T09:00:00'); is('next December', await look(p), 'false 0 Talk. Play. Survive. row:false');
  p = await at('2026-12-26T09:00:00'); await p.click('#openSettings'); await p.click('#xmas'); is('switched off in Settings', (await look(p)).slice(0, 7), 'false 0'); await p.reload(); await S.sleep(600); is('and stays off', (await look(p)).slice(0, 7), 'false 0'); await p.click('#openSettings'); await p.click('#xmas'); await S.sleep(400); is('and on again', (await look(p)).slice(0, 6), 'true 4');
  is('no errors', p.errs.join(), ''); console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); await b.close();
})().catch((e) => { console.log('ERR', e.message.slice(0, 700)); process.exit(1); });
