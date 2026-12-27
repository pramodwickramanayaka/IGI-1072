const S = require('./sim');
(async () => {
  const b = await S.launch({ args: ['--use-file-for-fake-audio-capture=/tmp/voice.wav'] });
  await S.api('_set', { p: '/config/relayUrl', v: 'https://igi-relay.test.workers.dev' });
  const relayed = async (p) => { p.hits = []; await p.context().route('https://igi-relay.test.workers.dev/**', (r) => { p.hits.push(r.request().headers().authorization?.slice(0, 12)); r.fulfill({ headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, json: { iceServers: [{ urls: ['turn:127.0.0.1:3478?transport=udp'], username: 'u', credential: 'p' }] } }); }); return p; };
  const A = await relayed(await S.player(b, 'Ann', { relay: true, ptt: true, pttKey: { vk: 86, name: 'V' }, muteKey: { vk: 77, name: 'M' } })), B = await relayed(await S.player(b, 'Ben', {}));
  const code = await S.create(A); await S.join(B, code); await S.live([A, B], 1); await S.sleep(3000);
  if (!A.hits.length) throw new Error('the relay was never asked');
  console.log('relay keys requested:', A.hits, '| Ann path', await A.evaluate(() => [...igi.mesh.peers.values()][0].stats.path + ' ' + [...igi.mesh.peers.values()][0].stats.proto), '| state', JSON.stringify(await S.peek(A)));
  const hear = () => B.evaluate(async () => { let m = 0; for (let i = 0; i < 100; i++) { m = Math.max(m, [...igi.mesh.peers.values()][0].loudness()); await new Promise((r) => setTimeout(r, 100)); } return +m.toFixed(3); });
  console.log('push to talk, key up, Ben hears', await hear(), '| button:', (await A.textContent('#mute')).trim());
  await A.evaluate(() => igi.setTalk(true)); console.log('key down, Ben hears', await hear(), '| button:', (await A.textContent('#mute')).trim()); await A.evaluate(() => igi.setTalk(false));
  await A.click('#openSettings'); await A.click('#openDiag'); await S.sleep(500); await A.screenshot({ path: '/tmp/diag.png' }); console.log(await A.evaluate(() => igi.report()));
  await b.close();
})().catch((e) => { console.log('ERR', e.message); process.exit(1); });
