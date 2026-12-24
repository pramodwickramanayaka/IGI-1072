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
  const page = await open();
  if (!page) {
    console.log('FAIL the app window did not open. Running:', running(), why.slice(0, 600));
    console.log(ps("Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | ForEach-Object { $_.CommandLine.Substring(0,[math]::Min(900,$_.CommandLine.Length)) } | Select-Object -First 1"));
    picture('failed'); return end(1);
  }
  const { errors } = page;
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
  const srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(`<title>${decodeURIComponent(q.url.slice(1))}</title><h1>test page</h1>`); }).listen(9444);
  await page.evaluate(() => { window.seen = []; window.__TAURI__.event.listen('play', (e) => window.seen.push(e.payload)); return window.__TAURI__.core.invoke('play_watch', { on: true }); });
  const last = () => page.evaluate(() => window.seen.at(-1) ?? null);
  const front = () => ps("Add-Type 'using System;using System.Text;using System.Runtime.InteropServices;public class F{[DllImport(\"user32.dll\")]public static extern IntPtr GetForegroundWindow();[DllImport(\"user32.dll\",CharSet=CharSet.Unicode)]public static extern int GetWindowText(IntPtr h,StringBuilder s,int n);public static string T(){var s=new StringBuilder(300);GetWindowText(GetForegroundWindow(),s,300);return s.ToString();}}';[F]::T()");
  const browsers = [['Chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'], ['Edge', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe']].filter(([, p]) => fs.existsSync(p));
  for (const [name, exe] of browsers) {
    const show = async (title) => {
      const c = spawn(exe, [`--user-data-dir=${path.join(process.env.TEMP, `b-${name}`)}`, '--no-first-run', '--no-default-browser-check', '--disable-sync', '--new-window', `http://127.0.0.1:9444/${encodeURIComponent(title)}`], { detached: true, stdio: 'ignore' }); c.unref();
      const there = await until(() => front().includes(title.slice(0, 12)), 25000); await sleep(4500);
      console.log(`     in front: ${front()}`);
      return there;
    };
    if (!await show('Project IGI')) { console.log(`SKIP ${name}: its window never came to the front on this machine, so nothing was checked`); continue; }
    is(`${name}: the game in front counts`, await until(async () => (await last()) === true, 9000), true);
    if (name === 'Chrome') picture('2-game-in-front');
    await show('Project IGI gameplay - YouTube');
    is(`${name}: a video about the game does not`, await until(async () => (await last()) === false, 9000), true);
    await show('Play IGI 1 Online in Your Browser (PC and Mobile) | playigi.com');
    is(`${name}: the play page counts`, await until(async () => (await last()) === true, 9000), true);
    ps(`Get-Process ${path.basename(exe, '.exe')} -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '${exe}' } | Stop-Process -Force`);
    is(`${name}: closing the browser ends it`, await until(async () => (await last()) === false, 12000), true);
  }
  await page.evaluate(() => window.__TAURI__.core.invoke('play_watch', { on: false })); srv.close();

  // ---- window ----
  await page.evaluate(() => window.__TAURI__.core.invoke('win_mini', { on: true })); await sleep(700);
  is('mini bar size', await page.evaluate(() => `${innerWidth}x${innerHeight}`), '340x56'); picture('3-mini');
  await page.evaluate(() => window.__TAURI__.core.invoke('win_mini', { on: false })); await sleep(700);
  is('full size again', await page.evaluate(() => `${innerWidth}x${innerHeight}`), '380x620');
  spawn(EXE, [], { stdio: 'ignore' }); await sleep(3000); is('only one copy runs', running(), 1);
  is('no errors in the page', errors.filter((e) => !/api.github.com|404|403/.test(e)).join(' | '), '');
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
