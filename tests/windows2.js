// A whole evening on real Windows: the app in a room with a friend, the game in front, and a stand-in for Firebase on this PC.
// It needs a copy of the app that was built with this PC as its server (dist/room/IGI-1072.exe).
const { execFileSync, spawn } = require('child_process');
const fs = require('fs'), path = require('path'), http = require('http');
const { attach } = require('./cdp');
process.env.CHROME ||= 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const S = require('./sim');
const OUT = path.join(__dirname, '../dist'), EXE = path.join(OUT, 'room', 'IGI-1072.exe'), PICS = path.join(__dirname, 'pictures'), sleep = S.sleep;
const t0 = Date.now(); let bad = 0;
const is = (name, got, want) => { const ok = typeof want === 'function' ? !!want(got) : got === want; if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', `${Math.round((Date.now() - t0) / 1000)}s`, name, ok ? '' : `-> ${JSON.stringify(got)}`); };
const ps = (s) => execFileSync('powershell', ['-NoProfile', '-Command', s], { encoding: 'utf8' }).trim();
const until = async (f, ms = 12000) => { const t = Date.now(); for (;;) { const v = await Promise.resolve().then(f).catch(() => null); if (v) return v; if (Date.now() - t > ms) return v; await sleep(120); } };
const key = (v, m = 0) => execFileSync('powershell', ['-NoProfile', '-Command', '-'], { input: `Add-Type 'using System;using System.Runtime.InteropServices;public class K{[DllImport("user32.dll")]static extern void keybd_event(byte v,byte s,uint f,UIntPtr e);public static void P(byte v,byte m){if(m!=0)keybd_event(m,0,0,UIntPtr.Zero);keybd_event(v,0,0,UIntPtr.Zero);System.Threading.Thread.Sleep(60);keybd_event(v,0,2,UIntPtr.Zero);if(m!=0)keybd_event(m,0,2,UIntPtr.Zero);}}'\n\n[K]::P(${v},${m})\n`, encoding: 'utf8' });
const picture = (name) => { try { ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.SystemInformation]::VirtualScreen; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.X,$b.Y,0,0,$i.Size); $c=[System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'; $q=New-Object System.Drawing.Imaging.EncoderParameters 1; $q.Param[0]=[System.Drawing.Imaging.EncoderParameter]::new([System.Drawing.Imaging.Encoder]::Quality,[long]45); $i.Save('${path.join(PICS, name)}.jpg',$c,$q)`); } catch (e) { console.log('no picture', e.message.slice(0, 100)); } };
const volume = () => execFileSync(path.join(OUT, 'mixcheck.exe'), ['show'], { encoding: 'utf8' }).trim().split(' ').slice(1).map(Number).filter((x) => !Number.isNaN(x));
const end = (code) => { if (process.env.SHOW) for (const f of fs.readdirSync(PICS).filter((x) => /^room.*jpg$/.test(x))) for (const part of fs.readFileSync(path.join(PICS, f)).toString('base64').match(/.{1,2000}/g)) console.log(`PICTURE ${f} ${part}`); return new Promise(() => process.stdout.write('\n', () => setTimeout(() => process.exit(code), 1500))); };

(async () => {
  fs.mkdirSync(PICS, { recursive: true });
  const server = spawn(process.execPath, ['server.js'], { cwd: __dirname, stdio: 'ignore' }); await sleep(2500);
  ps("$k='HKLM:\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments'; New-Item -Path $k -Force | Out-Null; Set-ItemProperty -Path $k -Name 'IGI-1072.exe' -Value '--remote-debugging-port=9222 --use-fake-device-for-media-stream'");
  spawn(EXE, [], { detached: true, stdio: 'ignore' }).unref();
  const app = await until(() => attach(9222, 'tauri'), 40000); if (!app) { console.log('FAIL the app did not open'); picture('room-failed'); return end(1); }
  await app.shown('sign');
  await app.evaluate(() => { localStorage.setItem('igi1072', JSON.stringify({ consent: true, guest: true, play: true, tones: false })); location.reload(); }).catch(() => {}); await sleep(2500);
  await app.shown('start'); await app.evaluate(() => { const n = document.getElementById('name'); n.value = 'Pramod'; n.dispatchEvent(new Event('input')); });
  const b = await S.launch(), K = await S.player(b, 'Kasun', { xmas: false, noise: 'off' }), code = await S.create(K);
  await app.evaluate((c) => { document.getElementById('code').value = c; document.getElementById('join').click(); }, code); await app.shown('room');
  is('the app and a friend are connected', await until(async () => (await S.peek(K)).some((x) => x.state === 'live')), true);
  is('the friend hears the app through AI noise cancel', await until(async () => (await S.peek(K)).some((x) => x.loud > 0.01)), true);
  await sleep(1500); picture('room-1');

  // the game comes to the front
  const typed = [], srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); if (q.url.startsWith('/key')) { typed.push(q.url.slice(5)); return r.end(); } r.end("<title>Project IGI</title><body style='background:#456'><script>onkeydown=(e)=>fetch('/key?'+e.key);const c=new AudioContext(),o=c.createOscillator();o.connect(c.destination);o.start()</script>"); }).listen(9444);
  spawn(process.env.CHROME, [`--user-data-dir=${path.join(process.env.TEMP, 'game')}`, '--no-first-run', '--no-default-browser-check', '--disable-sync', '--autoplay-policy=no-user-gesture-required', '--start-fullscreen', '--new-window', 'http://127.0.0.1:9444/'], { detached: true, stdio: 'ignore' }).unref();
  const over = await until(() => attach(9222, 'overlay'), 15000); is('the overlay window is there', !!over, true); if (!over) return end(1);
  is('the overlay names the friend who talks', await until(() => over.evaluate(() => document.querySelector('#talk b')?.textContent), 20000), 'Kasun'); picture('room-2');
  const own = 1; const sound = volume().length > 0; if (!sound) console.log('SKIP game volume: no sound output here');
  else is('the game steps back while Kasun talks', await until(() => volume().some((x) => Math.abs(x - 0.4) < 0.03)), true);
  await K.click('#mute'); await sleep(2200);
  if (sound) is('and comes back in silence', volume().every((x) => Math.abs(x - own) < 0.02), true);
  is('no names in silence', await over.evaluate(() => document.querySelectorAll('#talk li').length), 0);

  key(0x61); is('Num 1 calls Enemy! in the friend’s room', await until(() => K.evaluate(() => [...document.querySelectorAll('#msgs .ev')].map((x) => x.textContent).find((x) => x.includes('called')))), 'Pramod called Enemy!');
  key(0x31, 0x12); is('Alt 1 plays Suuuu!', await until(() => K.evaluate(() => [...document.querySelectorAll('#msgs .ev')].map((x) => x.textContent).find((x) => x.includes('played')))), 'Pramod played Suuuu!');
  is('the game never saw those keys', typed.filter((k) => k !== 'Alt').join(), '');
  await K.evaluate(() => { igi.fun.call(1); igi.fun.say('Gate eke 2k innawa'); igi.fun.react(0); }); is('the friend’s call is on the game', await until(() => over.evaluate(() => [...document.querySelectorAll('.call strong')].map((x) => x.textContent).find((x) => x === 'Cover me')), 3000), 'Cover me'); picture('room-3');
  is('and the message', await over.evaluate(() => document.querySelector('#chat span')?.textContent), 'Gate eke 2k innawa');
  is('the friend sees the play time start', await until(() => K.evaluate(() => [...document.querySelectorAll('.tile small.g')].map((x) => x.textContent)[0]), 15000), (x) => /^\d+m$/.test(x));

  await K.click('#mute'); await sleep(1500);
  const cpu = () => ps("$w=(Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | ForEach-Object ProcessId); ((Get-Process -Id (@($w)+@((Get-Process IGI-1072).Id)) -ErrorAction SilentlyContinue | Measure-Object CPU -Sum).Sum)"), a = +cpu(), at = Date.now(); await sleep(12000);
  console.log(`     in a call with the game in front: ${((+cpu() - a) / (Date.now() - at) * 1e5).toFixed(1)}% of one processor core, ${ps("$w=(Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | ForEach-Object ProcessId); [math]::Round((Get-Process -Id (@($w)+@((Get-Process IGI-1072).Id)) -ErrorAction SilentlyContinue | Measure-Object PrivateMemorySize64 -Sum).Sum/1MB)")} MB`);
  await app.evaluate(() => document.getElementById('leave').click()); await sleep(2000);
  is('leaving closes the overlay', await attach(9222, 'overlay').then(() => 'open', () => 'closed'), 'closed'); if (sound) is('leaving gives the game its volume back', volume().every((x) => Math.abs(x - own) < 0.02), true);
  typed.length = 0; key(0x31); await sleep(500); is('the keys belong to the game again', typed.join(), '1');
  is('no errors', app.errors.filter((e) => !/api.github.com|404|403/.test(e)).join(' | '), '');
  await b.close(); server.kill(); srv.close();
  ps("Get-Process IGI-1072,chrome -ErrorAction SilentlyContinue | Stop-Process -Force");
  console.log(bad ? `${bad} FAILED` : 'all passed'); return end(bad ? 1 : 0);
})().catch((e) => { console.log('ERROR', e.message.slice(0, 900)); picture('room-failed'); return end(1); });
