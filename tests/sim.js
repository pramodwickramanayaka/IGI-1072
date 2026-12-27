const { chromium } = require('playwright-core');
const PORT = 9333, URL_ = `http://127.0.0.1:${PORT}/`;
exports.launch = async (opts = {}) => chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox', ...(opts.args || [])] });
exports.player = async (b, name, set = {}, size = { width: 380, height: 660 }) => {
  const ctx = await b.newContext({ viewport: size, permissions: ['microphone', 'clipboard-read', 'clipboard-write'], deviceScaleFactor: 2 });
  await ctx.addInitScript((s) => { if (!localStorage.getItem('igi1072')) localStorage.setItem('igi1072', JSON.stringify({ consent: true, tones: false, guest: true, play: false, song: false, ...s })); }, set);
  const p = await ctx.newPage(); p.errs = [];
  p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) p.errs.push(m.text()); });
  p.on('pageerror', (e) => p.errs.push('PAGEERR ' + e.message + (e.stack || '').split('\n').slice(1, 4).join(' ')));
  await p.goto(URL_ + (set.old ? 'old/' : '')); p.nm = name;
  if (set.guest !== false) await p.fill('#name', name);
  return p;
};
/** A player with a new account. */
exports.member = async (b, user, set = {}, size) => {
  const p = await exports.player(b, user, { guest: false, ...set }, size);
  await p.click('#tabUp'); await p.fill('#user', user); await p.fill('#email', `${user}@mail.lk`); await p.fill('#pw', 'password-1');
  await p.click('#signGo'); await p.waitForSelector('#profile:not([hidden])', { timeout: 15000 });
  return p;
};
exports.create = async (p) => { await p.click('#create'); await p.waitForSelector('#room:not([hidden])', { timeout: 15000 }); return p.textContent('#roomCode'); };
exports.join = async (p, code) => { await p.fill('#code', code); await p.click('#join'); await p.waitForSelector('#room:not([hidden])', { timeout: 15000 }); };
exports.peek = (p) => p.evaluate(() => { const m = igi.mesh; return m ? [...m.peers.values()].map((x) => ({ name: igi.players.get(x.uid)?.name, state: x.state, lvl: x.level, sent: x.ptimeSent, got: x.ptimeGot, pps: +(x.stats.pps || 0).toFixed(1), up: Math.round(x.stats.up / 1000), down: Math.round(x.stats.down / 1000), rtt: x.stats.rtt, loud: +x.loudness().toFixed(3), muted: x.muted, br: x.sender?.getParameters().encodings[0]?.maxBitrate })) : null; });
exports.live = async (ps, n, ms = 15000) => { const t = Date.now(); for (;;) { const s = await Promise.all(ps.map(exports.peek)); if (s.every((x) => x && x.length === n && x.every((y) => y.state === 'live'))) return Date.now() - t; if (Date.now() - t > ms) throw new Error('not live: ' + JSON.stringify(s)); await new Promise((r) => setTimeout(r, 200)); } };
exports.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
exports.api = async (path, body) => (await fetch(URL_ + path, body ? { method: 'POST', body: JSON.stringify(body) } : {})).json();
