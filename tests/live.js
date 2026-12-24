// One real call over the live servers: the installed Windows app and a guest in Chrome. Both guests are removed afterwards.
const { execFileSync, spawn } = require('child_process');
const fs = require('fs'), path = require('path'), http = require('http');
const { attach } = require('./cdp');
const EXE = path.join(process.env.LOCALAPPDATA, 'Programs', 'IGI 1072', 'IGI-1072.exe'), UI = path.join(__dirname, '../ui');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
setInterval(() => {}, 1000);
let bad = 0;
const is = (n, got, ok) => { if (!ok(got)) bad++; console.log(ok(got) ? 'PASS' : 'FAIL', n, '->', JSON.stringify(got)); };
const until = async (f, ok, ms = 30000) => { const t = Date.now(); let v; for (;;) { v = await Promise.resolve().then(f).catch((e) => `error ${e.message}`); if (ok(v) || Date.now() - t > ms) return v; await sleep(300); } };
const click = (p, q) => p.evaluate((x) => document.querySelector(x).click(), q);
const strips = (p) => p.evaluate(() => [...document.querySelectorAll('#strips .strip:not(.empty)')].map((s) => `${s.querySelector('b').textContent} | ${s.querySelector('small').textContent} | ${s.querySelector('.ping').textContent}`));
const heard = (p, name) => p.evaluate(async (n) => { let c = 0; for (let i = 0; i < 80; i++) { if ([...document.querySelectorAll('#strips .strip.on b')].some((b) => b.textContent.includes(n))) c++; await new Promise((r) => setTimeout(r, 100)); } return c; }, name);
const done = (c) => process.stdout.write('\n', () => setTimeout(() => process.exit(c), 1500));
(async () => {
  execFileSync(path.join(__dirname, '../dist/IGI-1072-Setup-1.1.0.exe'), ['/S']);
  execFileSync('powershell', ['-NoProfile', '-Command', "$k='HKLM:\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments'; New-Item -Path $k -Force | Out-Null; Set-ItemProperty -Path $k -Name 'IGI-1072.exe' -Value '--remote-debugging-port=9222 --use-fake-device-for-media-stream'"]);
  spawn(EXE, [], { detached: true, stdio: 'ignore' }).unref();
  const app = await until(() => attach(9222, 'tauri'), (v) => v?.evaluate, 45000);
  const mime = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', woff2: 'font/woff2', png: 'image/png' };
  http.createServer((q, r) => { const f = path.join(UI, q.url === '/' ? 'index.html' : q.url.split('?')[0]); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.setHeader('content-type', mime[f.split('.').pop()] || 'text/plain'); r.end(fs.readFileSync(f)); }).listen(9555, '127.0.0.1');
  spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', '--remote-debugging-port=9333', `--user-data-dir=${path.join(process.env.TEMP, 'live')}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-first-run', 'http://127.0.0.1:9555/'], { stdio: 'ignore' }).unref();
  const web = await until(() => attach(9333, '9555'), (v) => v?.evaluate, 30000);
  await app.shown('sign'); await web.shown('sign');
  for (const [p, n] of [[app, 'Windows app'], [web, 'Chrome guest']]) { await click(p, '#asGuest'); await p.shown('start'); await p.evaluate((x) => { document.getElementById('name').value = x; }, n); }
  const consent = async (p) => { await until(() => p.evaluate(() => document.getElementById('ask').open), (v) => v === true, 5000); await click(p, '#askYes'); await until(() => p.evaluate(() => document.getElementById('askPlay').open), (v) => v === true, 5000); await click(p, '#askPlay .btn:not(.main)'); };
  await click(app, '#create'); await consent(app);
  is('the app opens a room on the live servers', await until(() => app.evaluate(() => (document.getElementById('room').hidden ? document.getElementById('startMsg').textContent : document.getElementById('roomCode').textContent)), (v) => /^\w{4}-\w{4}$/.test(v)), (v) => /^\w{4}-\w{4}$/.test(v));
  const code = await app.evaluate(() => document.getElementById('roomCode').textContent);
  await web.evaluate((c) => { document.getElementById('code').value = c; }, code); await click(web, '#join'); await consent(web);
  is('voice connects', await until(() => strips(app), (v) => v.length === 2 && /ms/.test(v[1])), (v) => v.length === 2 && /ms/.test(v[1]));
  is('the app hears Chrome', await heard(app, 'Chrome'), (n) => n > 3); is('Chrome hears the app', await heard(web, 'Windows'), (n) => n > 3);
  // the same through the relay
  await click(app, '#leave'); await app.shown('start'); await sleep(1500);
  await app.evaluate(() => { document.getElementById('openSettings').click(); const r = document.getElementById('relay'); if (!r.checked) r.click(); document.getElementById('back').click(); });
  await app.evaluate((c) => { document.getElementById('code').value = c; }, code); await click(app, '#join'); await app.shown('room');
  is('voice connects through the relay', await until(() => strips(app), (v) => v.some((x) => /Relay \d+ ms/.test(x)), 45000), (v) => v.some((x) => /Relay \d+ ms/.test(x)));
  is('and is heard', await heard(web, 'Windows'), (n) => n > 3);
  for (const p of [app, web]) { await click(p, '#leave'); await sleep(1500); }
  for (const [p, n] of [[app, 'app'], [web, 'Chrome']]) is(`the ${n} guest is removed from Firebase`, await p.evaluate(async () => { const { net, fb } = await import(new URL('js/net.js', location.href).href); const u = net.auth.currentUser; if (!u?.isAnonymous) return 'not a guest'; await fb.deleteUser(u); return 'removed'; }), (v) => v === 'removed');
  is('errors', [...app.errors, ...web.errors].filter((e) => !/favicon|api.github.com/.test(e)).slice(0, 5), (v) => !v.length);
  console.log(bad ? `${bad} FAILED` : 'all passed'); done(bad ? 1 : 0);
})().catch((e) => { console.log('ERROR', e.stack); done(1); });
