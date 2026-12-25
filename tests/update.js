// Installs an older version, clicks "Check for updates" in it, and waits for the new one.
//   node update.js 1.1.0 1.2.0 [local | tray | boot]     local: the files come from dist/ and not yet from a GitHub release. tray, boot: nobody clicks anything
const { execFileSync, spawn } = require('child_process');
const fs = require('fs'), path = require('path');
const { attach } = require('./cdp');
const [from, to, how] = process.argv.slice(2), local = how === 'local', tray = how === 'tray', boot = how === 'boot', OUT = path.join(__dirname, '../dist'), PICS = path.join(__dirname, 'pictures');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), t0 = Date.now(); let bad = 0;
const is = (name, got, want) => { const ok = typeof want === 'function' ? !!want(got) : got === want; if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', `${Math.round((Date.now() - t0) / 1000)}s`, name, ok ? '' : `-> ${JSON.stringify(got)}`); };
const ps = (s) => { try { return execFileSync('powershell', ['-NoProfile', '-Command', s], { encoding: 'utf8' }).trim(); } catch (e) { return ''; } };
const until = async (f, ms = 20000) => { const t = Date.now(); for (;;) { const v = await Promise.resolve().then(f).catch(() => null); if (v) return v; if (Date.now() - t > ms) return v; await sleep(250); } };
const installed = () => ps("(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | Where-Object DisplayName -like 'IGI 1072*').DisplayVersion");
const picture = (name) => ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.SystemInformation]::VirtualScreen; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.X,$b.Y,0,0,$i.Size); $c=[System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'; $q=New-Object System.Drawing.Imaging.EncoderParameters 1; $q.Param[0]=[System.Drawing.Imaging.EncoderParameter]::new([System.Drawing.Imaging.Encoder]::Quality,[long]45); $i.Save('${path.join(PICS, name)}.jpg',$c,$q)`);
const end = (code) => { if (process.env.SHOW) for (const f of fs.readdirSync(PICS).filter((x) => /^update.*jpg$/.test(x))) for (const part of fs.readFileSync(path.join(PICS, f)).toString('base64').match(/.{1,2000}/g)) console.log(`PICTURE ${f} ${part}`); return new Promise(() => process.stdout.write('\n', () => setTimeout(() => process.exit(code), 1500))); };
const text = (page, id) => page.evaluate((i) => document.getElementById(i).textContent, id);
(async () => {
  fs.mkdirSync(PICS, { recursive: true });
  ps("$k='HKLM:\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments'; New-Item -Path $k -Force | Out-Null; Set-ItemProperty -Path $k -Name 'IGI-1072.exe' -Value '--remote-debugging-port=9222 --use-fake-device-for-media-stream'");
  execFileSync(path.join(OUT, `IGI-1072-Setup-${from}.exe`), ['/S']); await until(() => installed() === from);
  is('the old version is installed', installed(), from);
  const exe = ps("(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | Where-Object DisplayName -like 'IGI 1072*').DisplayIcon").replace(/,\d+$/, '').replace(/"/g, '');
  if (!ps("(Get-Process IGI-1072 -ErrorAction SilentlyContinue).Id")) spawn(exe, boot ? ['--hidden'] : [], { detached: true, stdio: 'ignore' }).unref();
  let page = await until(() => attach(9222, 'tauri'), 40000); await sleep(1500);
  await until(() => page.evaluate(() => location.host === 'tauri.localhost' && document.readyState === 'complete'));
  await page.evaluate(() => { localStorage.setItem('igi1072', JSON.stringify({ consent: true, guest: true, play: false, name: 'Pramod', ns: false, volumes: { abc: 0.5 } })); });
  if (tray || boot) {
    // The window is closed, so the app is only an icon next to the clock. It must not open the window again by itself.
    if (tray) await page.evaluate(() => window.__TAURI__.core.invoke('win_hide'));
    page.close();
    is(tray ? 'with the window closed it updates by itself' : 'started with Windows it updates by itself', await until(() => installed() === to, 90000), true);
    page = await until(() => attach(9222, 'tauri'), 40000); await sleep(4000);
    is('and is the new one', await page.evaluate(() => document.querySelector('.ver').textContent), (t) => t.includes(to));
    is('no window pops up', ps("Add-Type 'using System;using System.Runtime.InteropServices;public class V{[DllImport(\"user32.dll\",CharSet=CharSet.Unicode)]public static extern IntPtr FindWindow(string c,string t);[DllImport(\"user32.dll\")]public static extern bool IsWindowVisible(IntPtr h);}'; [V]::IsWindowVisible([V]::FindWindow([NullString]::Value,'IGI 1072'))"), 'False'); picture(`update-${how}`); console.log(bad ? `${bad} FAILED` : 'all passed'); return end(bad ? 1 : 0);
  }
  if (local) {
    const dir = path.join(process.env.LOCALAPPDATA, 'VYROX', 'IGI-1072', 'update');
    await page.evaluate(() => location.reload()).catch(() => {}); await sleep(2500);
    fs.mkdirSync(dir, { recursive: true }); for (const f of [`IGI-1072-Setup-${to}.exe`, `IGI-1072-Setup-${to}.exe.sig`]) fs.copyFileSync(path.join(OUT, f), path.join(dir, f));
    await page.evaluate((v) => { const real = window.fetch; window.fetch = (u, o) => (String(u).includes('/releases/latest') ? Promise.resolve(new Response(JSON.stringify({ tag_name: `v${v}` }))) : real(u, o)); }, to);
  } else { await page.evaluate(() => location.reload()).catch(() => {}); await sleep(2500); }
  await page.shown('start'); await page.evaluate(() => document.getElementById('openSettings').click()); await sleep(500); picture('update-1-before');
  is('the app says it is the old one', await page.evaluate(() => document.querySelector('.ver').textContent), (t) => t.includes(from));
  if (await text(page, 'upd') !== 'Restart') await page.evaluate(() => document.getElementById('upd').click());
  is('the update is found, fetched and accepted', await until(() => text(page, 'updMsg').then((t) => t.includes('is ready') && t), 60000) || await text(page, 'updMsg'), `Version ${to} is ready.`);
  await page.evaluate(() => { const s = document.getElementById('settings'); s.scrollTop = s.scrollHeight; }); await sleep(400); picture('update-2-ready');
  await page.evaluate(() => { document.getElementById('upd').click(); }).catch(() => {});
  is('one more click installs it', await until(() => installed() === to, 60000), true); page.close();
  page = await until(() => attach(9222, 'tauri'), 40000); await page.shown('start'); await sleep(2500);
  is('the app opens again as the new one', await page.evaluate(() => document.querySelector('.ver').textContent), (t) => t.includes(to));
  is('name and settings are kept', await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('igi1072')); return [document.getElementById('name').value, s.noise, s.volumes.abc, s.guest].join(); }), 'Pramod,off,0.5,true');
  is('the update files are cleared away', await until(() => !fs.existsSync(path.join(process.env.LOCALAPPDATA, 'VYROX', 'IGI-1072', 'update', `IGI-1072-Setup-${to}.exe`)), 20000), true);
  picture('update-3-after'); console.log(bad ? `${bad} FAILED` : 'all passed'); return end(bad ? 1 : 0);
})().catch((e) => { console.log('ERROR', e.message.slice(0, 900)); picture('update-failed'); return end(1); });
