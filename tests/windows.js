// Runs on a real Windows machine: installs the app, starts it, and checks the shell, WebView2 and playigi.com detection.
const { execFileSync, spawn } = require('child_process');
const fs = require('fs'), path = require('path'), http = require('http');
const { attach } = require('./cdp');
const version = process.argv[2], OUT = path.join(__dirname, '../dist'), PICS = path.join(__dirname, 'pictures');
const DIR = path.join(process.env.LOCALAPPDATA, 'Programs', 'IGI 1072'), EXE = path.join(DIR, 'IGI-1072.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
setInterval(() => {}, 1000); // never ends quietly
const t0 = Date.now();
let bad = 0;
const is = (name, got, want) => { const ok = typeof want === 'function' ? !!want(got) : got === want; if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', `${Math.round((Date.now() - t0) / 1000)}s`, name, ok ? '' : `-> ${JSON.stringify(got)}`); };
const ps = (s) => execFileSync('powershell', ['-NoProfile', '-Command', s], { encoding: 'utf8' }).trim();
const until = async (f, ms = 20000) => { const t = Date.now(); for (;;) { const v = await Promise.resolve().then(f).catch(() => null); if (v) return v; if (Date.now() - t > ms) return v; await sleep(250); } };
const reg = (key, name) => ps(`(Get-ItemProperty -Path 'HKCU:\\${key}' -ErrorAction SilentlyContinue).'${name}'`);
const UN = 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\IGI1072';
const running = () => +ps("(Get-Process -Name 'IGI-1072' -ErrorAction SilentlyContinue | Measure-Object).Count");
const picture = (name) => { try { ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.SystemInformation]::VirtualScreen; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.X,$b.Y,0,0,$i.Size); $i.Save('${path.join(PICS, name)}.png'); $c=[System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'; $q=New-Object System.Drawing.Imaging.EncoderParameters 1; $q.Param[0]=[System.Drawing.Imaging.EncoderParameter]::new([System.Drawing.Imaging.Encoder]::Quality,[long]45); $i.Save('${path.join(PICS, name)}.jpg',$c,$q)`);
} catch (e) { console.log('no picture:', e.message.slice(0, 200)); } };

/** Leaves only after everything has been printed. */
const end = (code) => {
  // Very long lines make GitHub drop the rest of the log, so pictures go last and in short pieces.
  if (process.env.SHOW) for (const f of fs.readdirSync(PICS).filter((x) => x.endsWith('.jpg'))) for (const part of fs.readFileSync(path.join(PICS, f)).toString('base64').match(/.{1,2000}/g)) console.log(`PICTURE ${f} ${part}`);
  return new Promise(() => process.stdout.write('\n', () => setTimeout(() => process.exit(code), 1500)));
};
let why = '';

async function open(args = []) {
  spawn(EXE, args, { detached: true, stdio: 'ignore' }).unref();
  return until(() => attach(9222, 'tauri').catch((e) => { why = e.message; }), 45000);
}

(async () => {
  fs.mkdirSync(PICS, { recursive: true });
  execFileSync(path.join(OUT, `IGI-1072-Setup-${version}.exe`), ['/S']);
  await until(() => fs.existsSync(EXE));
  is('installs without questions', fs.existsSync(EXE), true);
  is('is listed in Windows with its version', reg(UN, 'DisplayVersion'), version);

  // Lets this test look inside the app. An administrator has to allow it on the PC, so it is never possible by accident.
  ps("$k='HKLM:\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments'; New-Item -Path $k -Force | Out-Null; Set-ItemProperty -Path $k -Name 'IGI-1072.exe' -Value '--remote-debugging-port=9222 --use-fake-device-for-media-stream'");
  let page = await open();
  if (!page) {
    console.log('FAIL the app window did not open. Running:', running(), why.slice(0, 600));
    console.log(ps("Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | ForEach-Object { $_.CommandLine.Substring(0,[math]::Min(900,$_.CommandLine.Length)) } | Select-Object -First 1"));
    picture('failed'); return end(1);
  }
  await page.shown('sign');
  is('opens on the sign-in screen', await page.evaluate(() => document.getElementById('signGo').textContent), 'Sign in');
  await sleep(1500); picture('1-first-start');
  const about = await page.evaluate(() => window.__TAURI__.core.invoke('about'));
  is('knows its version and that it is installed', `${about.version} ${about.installed}`, `${version} true`); console.log('     WebView2', about.engine);
  is('refuses links to other places', await page.evaluate(() => window.__TAURI__.core.invoke('open_release', { url: 'https://example.com' }).then(() => 'opened', (e) => e)), 'This link is not allowed');
  is('refuses a made-up update', await page.evaluate(() => window.__TAURI__.core.invoke('update_get', { version: '../../x' }).then(() => 'ok', (e) => e)), 'it is not a newer version');
  is('an update that is not on GitHub stops cleanly', await page.evaluate(() => window.__TAURI__.core.invoke('update_get', { version: '99.0.0' }).then(() => 'ok', (e) => e)), (e) => /did not finish|safety check/.test(e));
  is('start with Windows on', await page.evaluate(() => window.__TAURI__.core.invoke('autostart_set', { on: true })), true);
  is('start with Windows is in the registry', reg('Software\\Microsoft\\Windows\\CurrentVersion\\Run', 'IGI 1072'), (v) => v.includes('IGI-1072.exe') && v.includes('--hidden'));
  is('start with Windows off', await page.evaluate(() => window.__TAURI__.core.invoke('autostart_set', { on: false })), false);
  is('microphone opens', await page.evaluate(() => navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => { const n = s.getAudioTracks().length; s.getTracks().forEach((t) => t.stop()); return n; }, (e) => e.name)), 1);
  is('camera stays closed', await page.evaluate(() => navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'open', (e) => e.name)), (v) => v !== 'open');

  // ---- playigi.com detection with real browsers and pages that carry the same titles ----
  const typed = [];
  const srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); if (q.url.startsWith('/key')) { typed.push(q.url.slice(5)); return r.end(); } r.end(`<title>${decodeURIComponent(q.url.slice(1))}</title><body style="background:#456;color:#fff"><h1>test page</h1><script>onkeydown=(e)=>fetch('/key?'+e.key);onclick=()=>fetch('/key?click');const c=new AudioContext(),o=c.createOscillator();o.connect(c.destination);o.start()</script>`); }).listen(9444);
  await page.evaluate(() => { window.seen = []; window.__TAURI__.event.listen('play', (e) => window.seen.push(e.payload)); return window.__TAURI__.core.invoke('play_watch', { on: true }); });
  const last = () => page.evaluate(() => window.seen.at(-1) ?? null);
  const front = () => ps("Add-Type 'using System;using System.Text;using System.Runtime.InteropServices;public class F{[DllImport(\"user32.dll\")]public static extern IntPtr GetForegroundWindow();[DllImport(\"user32.dll\",CharSet=CharSet.Unicode)]public static extern int GetWindowText(IntPtr h,StringBuilder s,int n);public static string T(){var s=new StringBuilder(300);GetWindowText(GetForegroundWindow(),s,300);return s.ToString();}}';[F]::T()");
  // Only Chrome: the game does not run in Edge.
  const browsers = [['Chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe']].filter(([, p]) => fs.existsSync(p));
  for (const [name, exe] of browsers) {
    const show = async (title) => {
      await page.evaluate(() => window.__TAURI__.core.invoke('win_hide')); await sleep(300);
      const c = spawn(exe, [`--user-data-dir=${path.join(process.env.TEMP, `b-${name}`)}`, '--no-first-run', '--no-default-browser-check', '--disable-sync', '--autoplay-policy=no-user-gesture-required', '--new-window', `http://127.0.0.1:9444/${encodeURIComponent(title)}`], { detached: true, stdio: 'ignore' }); c.unref();
      const there = await until(() => front().includes(title.slice(0, 12)), 25000); await sleep(4500);
      console.log(`     in front: ${front()}`);
      return there;
    };
    if (!await show('Project IGI')) { console.log(`SKIP ${name}: its window never came to the front on this machine, so nothing was checked`); ps(`Get-Process ${path.basename(exe, '.exe')} -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '${exe}' } | Stop-Process -Force`); continue; }
    is(`${name}: the game in front counts`, await until(async () => (await last()) === true, 9000), true);
    if (name === 'Chrome') picture('2-game-in-front');
    await show('Project IGI gameplay - YouTube');
    is(`${name}: a video about the game does not`, await until(async () => (await last()) === false, 9000), true);
    await show('Play IGI 1 Online in Your Browser (PC and Mobile) | playigi.com');
    is(`${name}: the play page counts`, await until(async () => (await last()) === true, 9000), true);
    ps(`Get-Process ${path.basename(exe, '.exe')} -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '${exe}' } | Stop-Process -Force`);
    is(`${name}: closing the browser ends it`, await until(async () => (await last()) === false, 12000), true);
  }

  // ---- the song that is playing, from a page that tells Windows about it the way YouTube does ----
  const LEN = 200, wav = Buffer.alloc(44 + 8000 * LEN, 128); wav.write('RIFF', 0); wav.writeUInt32LE(36 + 8000 * LEN, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(8000 * LEN, 40);
  for (let i = 44; i < wav.length; i++) wav[i] = 128 + Math.round(30 * Math.sin(i * 0.35));
  let order = '';
  const tunes = http.createServer((q, r) => {
    if (q.url === '/tone.wav') { const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || ''), a = m ? +m[1] : 0, b = m && m[2] ? +m[2] : wav.length - 1; r.writeHead(m ? 206 : 200, { 'content-type': 'audio/wav', 'accept-ranges': 'bytes', 'content-length': b - a + 1, ...(m && { 'content-range': `bytes ${a}-${b}/${wav.length}` }) }); return r.end(wav.subarray(a, b + 1)); }
    if (q.url === '/order') { r.end(order); order = ''; return; }
    r.setHeader('content-type', 'text/html; charset=utf-8');
    r.end(`<title>a page</title><audio id=a src=/tone.wav autoplay loop></audio><script>const a=document.getElementById('a');setInterval(async()=>{const o=await(await fetch('/order')).text();if(o)eval(o)},300)</script>`);
  }).listen(9446);
  const chrome = browsers[0]?.[1];
  if (chrome) {
    await page.evaluate(() => { window.songs = []; window.__TAURI__.event.listen('song', (e) => window.songs.push({ got: Date.now(), song: e.payload })); });
    const song = () => page.evaluate(() => window.songs.at(-1)?.song ?? null), told = () => page.evaluate(() => window.songs.length);
    spawn(chrome, [`--user-data-dir=${path.join(process.env.TEMP, 'tunes')}`, '--no-first-run', '--no-default-browser-check', '--disable-sync', '--autoplay-policy=no-user-gesture-required', '--new-window', 'http://127.0.0.1:9446/'], { detached: true, stdio: 'ignore' }).unref(); await sleep(7000);
    is('nothing is read while the switch is off', await told(), 0);
    await page.evaluate(() => window.__TAURI__.core.invoke('song_watch', { on: true })); await sleep(4500);
    console.log('     a page without a title for its sound:', JSON.stringify(await song())); is('a page that does not name its sound stays private', await song(), null);
    order = "navigator.mediaSession.metadata=new MediaMetadata({title:'පියා සරන්න - Piya Saranna',artist:'Sanuka - Topic'})";
    const one = await until(song, 9000); console.log('     song:', JSON.stringify(one));
    is('a named song is read, in Sinhala too', one && `${one.title}|${one.artist}`, 'පියා සරන්න - Piya Saranna|Sanuka');
    is('with its length', one && Math.round(one.length), LEN);
    const real = () => new Promise((ok) => { const s = http.createServer((q, r) => { r.setHeader('access-control-allow-origin', '*'); r.end(); s.close(); ok(+q.url.slice(1)); }).listen(9447); order = "fetch('http://127.0.0.1:9447/'+a.currentTime,{mode:'no-cors'})"; });
    const where = await real(), shown = await page.evaluate(() => { const x = window.songs.at(-1); return x.song.at + (Date.now() - x.got) / 1000; }); console.log(`     the page is at ${where.toFixed(1)} s, the app says ${shown.toFixed(1)} s`);
    is('and the right time, within three seconds', Math.abs(where - shown) < 3, true);
    const n = await told(); await sleep(6000); is('it is told once, not every second', await told(), n);
    order = 'a.currentTime=120'; is('a jump is noticed', await until(async () => { const s = await song(); return s && s.at > 115 && s.at < 135; }, 9000), true);
    order = "navigator.mediaSession.metadata=new MediaMetadata({title:'Next song',artist:'Someone else'});a.currentTime=0"; is('the next song too', await until(async () => (await song())?.title === 'Next song', 9000), true);
    order = 'a.pause()'; is('a pause takes it away', await until(async () => (await song()) === null, 9000), true);
    order = 'a.play()'; is('and play brings it back', await until(async () => (await song())?.title === 'Next song', 9000), true);
    await page.evaluate(() => window.__TAURI__.core.invoke('song_watch', { on: false })); is('switched off, it is gone', await until(async () => (await song()) === null, 6000), true);
    ps(`Get-Process chrome -ErrorAction SilentlyContinue | Stop-Process -Force`); await sleep(800);
  }
  tunes.close();
  await page.evaluate(() => window.__TAURI__.core.invoke('play_watch', { on: false }));

  // ---- on top of the game: overlay, invite card, keys and volume ----
  const inv = (cmd, args) => page.evaluate(({ cmd, args }) => window.__TAURI__.core.invoke(cmd, args), { cmd, args });
  const NATIVE = `Add-Type 'using System;using System.Text;using System.Collections.Generic;using System.Runtime.InteropServices;
public class W{public delegate bool E(IntPtr h,IntPtr l);public struct R{public int l,t,r,b;}public struct P{public int x,y;}
[DllImport("user32.dll")]static extern bool EnumWindows(E e,IntPtr l);[DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);[DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")]static extern int GetWindowLong(IntPtr h,int i);[DllImport("user32.dll")]static extern bool GetWindowRect(IntPtr h,out R r);[DllImport("user32.dll")]static extern IntPtr WindowFromPoint(P p);
[DllImport("user32.dll")]static extern bool SetCursorPos(int x,int y);[DllImport("user32.dll")]static extern void mouse_event(uint f,uint x,uint y,uint d,UIntPtr e);[DllImport("user32.dll")]static extern void keybd_event(byte v,byte s,uint f,UIntPtr e);[DllImport("user32.dll")]static extern bool SetProcessDPIAware();
public static string List(uint pid){SetProcessDPIAware();var s=new StringBuilder();EnumWindows((h,l)=>{uint p;GetWindowThreadProcessId(h,out p);if(p==pid&&IsWindowVisible(h)){R r;GetWindowRect(h,out r);int x=GetWindowLong(h,-20);if(r.r-r.l>50)s.Append((r.r-r.l)+"x"+(r.b-r.t)+"@"+r.l+","+r.t+" top="+((x&8)!=0)+" through="+((x&0x20)!=0)+" nofocus="+((x&0x8000000)!=0)+"; ");}return true;},IntPtr.Zero);return s.ToString();}
public static uint At(int x,int y){SetProcessDPIAware();uint p;GetWindowThreadProcessId(WindowFromPoint(new P{x=x,y=y}),out p);return p;}
public static void Click(int x,int y){SetProcessDPIAware();SetCursorPos(x,y);mouse_event(2,0,0,0,UIntPtr.Zero);mouse_event(4,0,0,0,UIntPtr.Zero);}
public static void Key(byte v,byte m){if(m!=0)keybd_event(m,0,0,UIntPtr.Zero);keybd_event(v,0,0,UIntPtr.Zero);System.Threading.Thread.Sleep(60);keybd_event(v,0,2,UIntPtr.Zero);if(m!=0)keybd_event(m,0,2,UIntPtr.Zero);}}';`;
  const win = (code) => execFileSync('powershell', ['-NoProfile', '-Command', '-'], { input: `${NATIVE}\n\n${code}\n`, encoding: 'utf8' }).trim();
  const mine = () => win("[W]::List((Get-Process 'IGI-1072').Id)");
  const memory = () => +ps("[math]::Round((Get-Process msedgewebview2 -ErrorAction SilentlyContinue | Measure-Object PrivateMemorySize64 -Sum).Sum/1MB)");
  await page.evaluate(() => { window.ev = []; for (const n of ['front', 'hot', 'notice']) window.__TAURI__.event.listen(n, (e) => window.ev.push([n, e.payload])); });
  const ev = (n) => page.evaluate((x) => window.ev.filter((e) => e[0] === x).map((e) => e[1]), n);
  const [cname, cexe] = browsers[0] || [];
  if (cname) {
    // Windows does not let a program started by another one push itself in front of the window in use, so the app steps back first.
    const go = async (title) => { await inv('win_hide'); await sleep(400); spawn(cexe, [`--user-data-dir=${path.join(process.env.TEMP, `c-${cname}`)}`, '--no-first-run', '--no-default-browser-check', '--disable-sync', '--autoplay-policy=no-user-gesture-required', '--start-maximized', '--new-window', `http://127.0.0.1:9444/${encodeURIComponent(title)}`], { detached: true, stdio: 'ignore' }).unref(); await until(() => front().includes(title.slice(0, 11)), 25000); await sleep(1500); };
    await inv('set_hotkeys', { list: [{ id: 'call0', vk: 0x61, mods: 0 }, { id: 'snd-suuu', vk: 0x31, mods: 1 }] });
    await inv('front_watch', { on: true }); await go('Project IGI');
    is('the room notices the game', await until(async () => (await ev('front')).at(-1) === true, 6000), true);
    const before = memory(); await inv('overlay_open', { on: true }); await sleep(2500);
    is('an empty overlay stays hidden', mine(), (t) => !t.includes('through=True'));
    const talk = [{ uid: 'a', name: 'Kasun', src: 'avatars/2.svg' }, { uid: 'b', name: 'Nimal', src: 'avatars/3.svg' }], cards = [{ id: '1', kind: 'chat', name: 'Sahan', text: 'Gate eke 2k innawa' }, { id: '2', kind: 'call', name: 'Kasun', src: 'avatars/2.svg', text: 'Enemy!', tone: 'bad' }];
    await inv('overlay_send', { data: { talk, cards, corner: 'tl' }, show: true }); await sleep(1500); picture('3-overlay');
    const list = mine(); console.log('     windows:', list);
    is('the overlay is on top, takes no clicks and no focus', list, (t) => /\d+x\d+@0,0 top=True through=True nofocus=True/.test(t));
    is('the game keeps the keyboard', front(), (t) => t.startsWith('Project IGI'));
    is('a click on the overlay reaches the game', win("$p=[W]::At(700,330); (Get-Process -Id $p).ProcessName; [W]::Click(700,330)"), 'chrome'); await sleep(600);
    is('and the page gets it', typed.includes('click'), true);
    const over = await attach(9222, 'overlay').catch(() => null); is('the overlay shows two names and a call', over && await over.evaluate(() => `${document.querySelectorAll('#talk li').length} ${document.querySelector('.call strong')?.textContent}`), '2 Enemy!'); over?.close();
    console.log(`     web engine memory: ${before} MB, with the overlay ${memory()} MB`);
    await inv('overlay_send', { data: { talk: talk.slice(0, 1), cards: [], corner: 'br' }, show: true }); await inv('overlay_place', { bottom: true }); await sleep(700); is('moves to the bottom', mine(), (t) => !/@0,0 top=True through=True/.test(t) && /through=True/.test(t));
    await inv('overlay_send', { data: { talk: [], cards: [], corner: 'tl' }, show: false }); await sleep(400); is('and hides again', mine(), (t) => !t.includes('through=True'));

    typed.length = 0; win('[W]::Key(0x61,0); Start-Sleep -m 200; [W]::Key(0x31,0x12); Start-Sleep -m 200; [W]::Key(0x57,0)'); await sleep(700);
    is('both keys work', (await ev('hot')).join(), 'call0,snd-suuu');
    is('the game gets only the other keys', typed.filter((k) => k !== 'Alt').join(), 'w');

    const check = path.join(OUT, 'mixcheck.exe'), volume = () => execFileSync(check, ['show'], { encoding: 'utf8' }).trim();
    if (fs.existsSync(check) && !volume().includes('no browser')) {
      const v = () => volume().split(' ').slice(1).map(Number); const own = v(); console.log('     browser volume', own.join(' '));
      await inv('duck', { level: 0.4 }); await sleep(700); is('the game steps back while a friend talks', v().every((x, i) => Math.abs(x - own[i] * 0.4) < 0.02), true);
      await inv('duck', { level: 1 }); await sleep(700); is('and comes back', v().join(), own.join());
      await inv('duck', { level: 0.4 }); await sleep(700); ps("Stop-Process -Name 'IGI-1072' -Force"); await sleep(1500); console.log('     after a forced stop', volume());
      page.close(); page = await open(); await page.shown('sign'); await sleep(1500); is('a forced stop is repaired on the next start', v().join(), own.join());
      await page.evaluate(() => { window.ev = []; for (const n of ['front', 'hot', 'notice']) window.__TAURI__.event.listen(n, (e) => window.ev.push([n, e.payload])); }); await inv('front_watch', { on: true });
    } else console.log('SKIP game volume: this machine has no sound output', fs.existsSync(check) ? volume() : 'and no checker');

    await go('Project IGI'); await inv('notice_show', { data: { title: 'Sahan started playing', text: 'In room 7KQ4-MX2P', yes: 'Join', src: 'avatars/4.svg', name: 'Sahan' } });
    const card = await until(() => attach(9222, 'notice').catch(() => null), 9000); await sleep(1200); picture('4-card');
    is('the card appears without taking the keyboard', `${front().startsWith('Project IGI')} ${/366x122@/.test(mine())}`, 'true true');
    if (card) { await card.evaluate(() => { document.getElementById('yes').click(); }).catch(() => {}); card.close(); } await sleep(900);
    is('Join is passed on and the card closes', `${await ev('notice')} ${/366x122@/.test(mine())}`, 'true false');
    ps(`Get-Process chrome -ErrorAction SilentlyContinue | Stop-Process -Force`); await sleep(900);
    typed.length = 0; await page.evaluate(() => { window.ev = []; }); win('[W]::Key(0x61,0)'); await sleep(500); is('away from the game the keys are free', (await ev('hot')).length, 0);
    await inv('overlay_open', { on: false }); await inv('front_watch', { on: false }); await inv('win_show'); await sleep(600);
  }
  is('the squad card is saved', await inv('save_card', { png: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' }), (f) => /IGI 1072\\Squad card 1\.png$/.test(f) && fs.existsSync(f));
  is('anything but a picture is refused', await page.evaluate(() => window.__TAURI__.core.invoke('save_card', { png: 'TVqQ' }).then(() => 'saved', (e) => e)), 'The picture could not be read');
  srv.close();

  // ---- window ----
  await page.evaluate(() => window.__TAURI__.core.invoke('win_mini', { on: true })); await sleep(700);
  is('mini bar size', await page.evaluate(() => `${innerWidth}x${innerHeight}`), '340x56'); picture('5-mini');
  await page.evaluate(() => window.__TAURI__.core.invoke('win_mini', { on: false })); await sleep(700);
  is('full size again', await page.evaluate(() => `${innerWidth}x${innerHeight}`), '380x660');
  spawn(EXE, [], { stdio: 'ignore' }); await sleep(3000); is('only one copy runs', running(), 1);
  const engine = async (what) => { const t = () => ps("(Get-Process msedgewebview2 -ErrorAction SilentlyContinue | Measure-Object CPU -Sum).Sum"); const a = +t(), at = Date.now(); await sleep(8000); console.log(`     web engine, ${what}: ${((+t() - a) / (Date.now() - at) * 1e5).toFixed(1)}% of one processor core`); };
  await page.evaluate(() => window.__TAURI__.core.invoke('win_show')); await sleep(800); await engine('snow falling in the window in use');
  spawn('notepad.exe', [], { detached: true, stdio: 'ignore' }).unref(); await sleep(2500); await engine('another window in use'); ps('Stop-Process -Name notepad -Force -ErrorAction SilentlyContinue');
  is('no errors in the page', page.errors.filter((e) => !/api.github.com|404|403/.test(e)).join(' | '), '');
  const [cpu, mem] = ps("$p=Get-Process 'IGI-1072'; $a=$p.CPU; Start-Sleep 10; $p.Refresh(); \"$([math]::Round(($p.CPU-$a)*10,2)) $([math]::Round($p.WorkingSet64/1MB))\"").split(' ');
  console.log(`     idle: ${cpu}% of one processor core, ${mem} MB for the app itself`);

  if (process.env.UPDATES_TO) {
    // This copy pretends to be older than the newest release, so it should replace itself while it sits in the tray.
    console.log('     waiting for the update…');
    await page.evaluate(() => document.getElementById('close').click());
    const now = await until(() => { const v = reg(UN, 'DisplayVersion'); return v !== version && v; }, 90000);
    is('updates itself while in the tray', now, (v) => !!v); console.log('     now', now);
    is('and starts again', await until(() => running() === 1, 20000), true);
    await sleep(4000);
  } else {
    // The same silent install that an update uses.
    execFileSync(path.join(OUT, `IGI-1072-Setup-${version}.exe`), ['/S', '/UPDATE', '/HIDDEN']);
    is('an update opens the app again', await until(() => running() === 1, 20000), true); await sleep(3000);
  }
  page.close();
  const cmd = ps("(Get-CimInstance Win32_Process -Filter \"Name='IGI-1072.exe'\").CommandLine"); is('and keeps it in the tray', cmd, (c) => c.includes('--hidden'));

  execFileSync(path.join(DIR, 'Uninstall.exe'), ['/S']);
  is('uninstalls completely', await until(() => !fs.existsSync(EXE) && running() === 0 && !reg(UN, 'DisplayVersion'), 20000), true);
  console.log(bad ? `${bad} FAILED` : 'all passed'); return end(bad ? 1 : 0);
})().catch((e) => { console.log('ERROR', e.message); picture('failed'); return end(1); });
