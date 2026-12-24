// The Christmas look: snow, a string of lights and a night outside. Loaded only until 1 January 2027.
const FLAKES = 120, NEAR = 18;
let shell = null, parts = null, timer = 0, flakes = null, sprite = null, last = 0, resting = false;

const BULBS = ['#FFC66B', '#FF6B62', '#3DF5B0', '#9FE3FF'];
function lights() {
  let bulbs = '';
  for (let i = 0; i < 12; i++) {
    const x = 16 + i * 31.6, span = 380 / 6 + 1.3, ph = ((x + 4) % span) / span, y = 3 + 33.3 * ph * (1 - ph), c = BULBS[i % 4];
    bulbs += `<circle class="hal h${i % 3}" cx="${x.toFixed(1)}" cy="${(y + 7).toFixed(1)}" r="19" fill="url(#hal${i % 4})"/><path d="M${(x - 1.6).toFixed(1)} ${(y - 0.5).toFixed(1)}h3.2v3h-3.2z" fill="#0A1518"/><path d="M${x.toFixed(1)} ${(y + 12).toFixed(1)}c-3.4-2-4.2-5-3-7.5a3.4 3.4 0 0 1 6 0c1.2 2.5.4 5.5-3 7.5z" fill="${c}"/><circle cx="${(x - 1).toFixed(1)}" cy="${(y + 6).toFixed(1)}" r="1.1" fill="#fff" opacity=".9"/>`;
  }
  const wire = `M-4 3${Array.from({ length: 6 }, () => 'q32.3 17 64.6 0').join('')}`;
  const defs = BULBS.map((c, i) => `<radialGradient id="hal${i}"><stop offset="0" stop-color="${c}" stop-opacity=".62"/><stop offset=".45" stop-color="${c}" stop-opacity=".26"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`).join('');
  return `<svg class="string" viewBox="0 0 380 34" aria-hidden="true"><defs>${defs}</defs><path d="${wire}" fill="none" stroke="#0A1518" stroke-width="1.6"/>${bulbs}</svg>`;
}

function flakeSprite() {
  const c = Object.assign(document.createElement('canvas'), { width: 32, height: 32 }), g = c.getContext('2d'), r = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  r.addColorStop(0, 'rgb(246 252 253/1)'); r.addColorStop(0.45, 'rgb(246 252 253/.8)'); r.addColorStop(1, 'rgb(246 252 253/0)');
  g.fillStyle = r; g.fillRect(0, 0, 32, 32);
  return c;
}
const make = (near) => { const d = near ? 0.62 + 0.38 * Math.random() : Math.random(); return { near, x: Math.random(), y: Math.random(), p: Math.random() * 6.28, r: near ? 2 + 4.2 * d * d : 0.7 + 1.5 * d, v: near ? 0.075 + 0.05 * Math.random() : 0.03 + 0.05 * d, a: near ? 0.16 + 0.2 * Math.random() : 0.3 + 0.5 * Math.random(), s: 4 + 13 * d }; };

function draw(cv, near, dt, t) {
  const g = cv.getContext('2d'), w = cv.width, h = cv.height, k = w / 380;
  g.clearRect(0, 0, w, h);
  for (const f of flakes) {
    if (f.near !== near) continue;
    f.y += f.v * dt; if (f.y > 1.03) { f.y = -0.03; f.x = Math.random(); }
    const r = f.r * k * 1.4;
    g.globalAlpha = f.a;
    g.drawImage(sprite, f.x * w + Math.sin(t * 0.9 + f.p) * f.s * k - r, f.y * h - r, r * 2, r * 2);
  }
}
/** 25 pictures a second is enough for snow. It stands still when nobody is looking at this window. */
function frame() {
  const now = performance.now() / 1000, dt = Math.min(0.08, now - last);
  last = now;
  if (resting || document.hidden || !document.hasFocus() || shell.classList.contains('is-mini')) return;
  draw(parts.far, false, dt, now); draw(parts.near, true, dt, now);
}
function pace() {
  const on = !resting && !document.hidden && document.hasFocus();
  document.documentElement.classList.toggle('still', !on);
  clearInterval(timer); timer = on ? setInterval(frame, 40) : 0;
}

export function start(el) {
  if (parts) return;
  shell = el;
  const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: 'xmas/xmas.css' });
  document.head.append(css);
  const div = (cls) => Object.assign(document.createElement('div'), { className: cls });
  const canvas = (cls) => Object.assign(document.createElement('canvas'), { className: `snow ${cls}`, width: 570, height: 990 });
  const night = div('night'), far = canvas('far'), near = canvas('near'), t = document.createElement('template');
  t.innerHTML = lights();
  const string = t.content.firstChild;
  parts = { css, night, far, near, string };
  shell.prepend(night, far); shell.querySelector('.bar').after(string); shell.append(near);
  flakes = Array.from({ length: FLAKES + NEAR }, (_, i) => make(i >= FLAKES)); sprite = flakeSprite();
  document.documentElement.dataset.xmas = '';
  css.onload = () => { last = performance.now() / 1000; draw(far, false, 0, last); draw(near, true, 0, last); pace(); };
  for (const e of ['focus', 'blur']) addEventListener(e, pace);
  document.addEventListener('visibilitychange', pace);
}
export function stop() {
  if (!parts) return;
  clearInterval(timer);
  for (const e of ['focus', 'blur']) removeEventListener(e, pace);
  document.removeEventListener('visibilitychange', pace);
  Object.values(parts).forEach((p) => p.remove());
  delete document.documentElement.dataset.xmas; document.documentElement.classList.remove('still');
  parts = flakes = sprite = null;
}
/** The game is in front: everything stands still. */
export function rest(on) { resting = on; if (parts) pace(); }
