// Pictures of the overlay and the invite card on top of a game-like scene.
const S = require('./sim');
(async () => {
  const b = await S.launch(), c = await b.newContext({ viewport: { width: 1366, height: 340 } }), p = await c.newPage(), errs = [];
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto('http://127.0.0.1:9333/overlay.html'); const a = (n) => `avatars/${n}.svg`;
  await p.evaluate(() => { document.documentElement.style.background = '#33464d url(img/base.webp) center/cover'; });
  const talk = [{ uid: 'a', name: 'Kasun', src: a(2) }, { uid: 'b', name: 'Nimal', src: a(3) }];
  const cards = [{ id: '1', kind: 'chat', name: 'Sahan', text: 'Gate eke 2k innawa, parissamin' }, { id: '2', kind: 'call', name: 'Kasun', src: a(2), text: 'Enemy!', tone: 'bad' }, { id: '3', kind: 'sound', name: 'Nimal', src: a(3), text: 'Air horn' }, { id: '4', kind: 'react', text: '😂' }, { id: '5', kind: 'react', text: '🔥' }];
  await p.evaluate((d) => draw(d), { talk, cards, corner: 'tl' }); await S.sleep(500); await p.screenshot({ path: '/tmp/o1.png' });
  await p.evaluate((d) => draw(d), { talk: talk.slice(0, 1), cards: cards.slice(0, 2), corner: 'br' }); await S.sleep(500); await p.screenshot({ path: '/tmp/o2.png' });
  await p.evaluate(() => draw({ talk: [], cards: [], corner: 'tl' })); await S.sleep(2600); console.log('left over:', await p.evaluate(() => document.querySelectorAll('li,.call,#floats span').length));
  await p.setViewportSize({ width: 366, height: 122 }); await p.goto('http://127.0.0.1:9333/notice.html'); await p.evaluate((d) => draw(d), { title: 'Sahan started playing', text: 'In room 7KQ4-MX2P', yes: 'Join', src: a(4), name: 'Sahan' }); await S.sleep(300); await p.screenshot({ path: '/tmp/o3.png', omitBackground: true });
  console.log('errors', errs); await b.close();
})();
