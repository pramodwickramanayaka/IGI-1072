// The squad card: a picture of the evening, drawn on this PC. Nothing is uploaded.
import { spell } from './play.js';

const W = 1080, H = 1350, M = 64, IN = W - M * 2;
const TEXT = '#E8EFEC', DIM = '#A9B8B3', LIVE = '#3DF5B0', BG = '#0B0D0E';
const COUNT = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

async function picture(src) {
  if (!src) return null;
  const i = new Image();
  i.src = src;
  try { await i.decode(); return i; } catch { return null; }
}
function fit(c, text, width) {
  if (c.measureText(text).width <= width) return text;
  const a = [...text];
  while (a.length > 1 && c.measureText(`${a.join('')}…`).width > width) a.pop();
  return `${a.join('').trimEnd()}…`;
}
const box = (c, x, y, w, h, r) => { c.beginPath(); c.roundRect(x, y, w, h, r); };

/** people: [{ name, src, secs, talk }]. Returns a PNG. */
export async function drawCard({ when, together, people }) {
  await Promise.all(['500 34px Saira', '600 34px Saira', '700 250px Saira', '400 26px Plex'].map((f) => document.fonts.load(f)));
  const list = [...people].sort((a, b) => b.secs - a.secs).slice(0, 10), many = list.length > 5;
  const [scene, ...faces] = await Promise.all([picture('img/base.webp'), ...list.map((p) => picture(p.src))]);
  const cv = Object.assign(document.createElement('canvas'), { width: W, height: H }), c = cv.getContext('2d');
  c.fillStyle = BG; c.fillRect(0, 0, W, H);
  if (scene) c.drawImage(scene, 0, 0, W, 830);
  const shade = c.createLinearGradient(0, 0, 0, 830);
  for (const [at, a] of [[0, 0.62], [0.25, 0.18], [0.56, 0.42], [1, 1]]) shade.addColorStop(at, `rgb(11 13 14/${a})`);
  c.fillStyle = shade; c.fillRect(0, 0, W, 831);
  c.textBaseline = 'alphabetic';

  c.font = '500 34px Saira'; c.fillStyle = TEXT; c.fillText('IGI ', M, 94);
  const at = M + c.measureText('IGI ').width;
  c.font = '700 34px Saira'; c.fillStyle = LIVE; c.fillText('1072', at, 94);
  c.font = '500 34px Saira'; c.fillStyle = TEXT; c.textAlign = 'right';
  c.fillText(when.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }), W - M, 94); c.textAlign = 'left';

  const size = many ? 190 : 250, big = many ? 360 : 524;
  c.font = `700 ${size}px Saira`; c.letterSpacing = `${-0.025 * size}px`;
  c.fillText(spell(Math.max(together, 60)), M - size * 0.03, big); c.letterSpacing = '0px';
  c.font = '500 38px Saira';
  c.fillText(`Played together, ${COUNT[list.length]} in the squad`, M, big + (many ? 58 : 78));

  const cols = many ? 5 : Math.max(4, list.length), gap = many ? 20 : 26, w = (IN - gap * (cols - 1)) / cols, top = many ? 470 : 665;
  const nameSize = cols === 5 ? 28 : 34, step = w + (many ? 88 : 0);
  list.forEach((p, i) => {
    const x = M + (i % cols) * (w + gap), y = top + Math.floor(i / cols) * step;
    c.save(); box(c, x, y, w, w, w * 0.155); c.clip();
    if (faces[i]) c.drawImage(faces[i], x, y, w, w);
    else {
      c.fillStyle = '#1B2123'; c.fillRect(x, y, w, w);
      c.fillStyle = '#8FA09A'; c.font = `600 ${w * 0.46}px Saira`; c.textAlign = 'center';
      c.fillText([...p.name.trim()][0]?.toUpperCase() || '', x + w / 2, y + w * 0.66); c.textAlign = 'left';
    }
    c.restore();
    c.font = `600 ${nameSize}px Saira`; c.fillStyle = TEXT; c.fillText(fit(c, p.name, w), x, y + w + nameSize + 8);
    c.font = `400 ${nameSize - 8}px Plex`; c.fillStyle = DIM; c.fillText(spell(p.secs), x, y + w + nameSize * 2 + 8);
  });

  const all = list.reduce((a, p) => a + p.talk, 0);
  if (all >= 5) {
    const best = [...list].sort((a, b) => b.talk - a.talk).filter((p) => p.talk / all >= 0.005).slice(0, many ? 4 : 5), y = many ? 1062 : 1036 + (list.length === 5 ? -40 : 0);
    c.font = '500 28px Saira'; c.fillStyle = DIM; c.fillText('Who talked the most', M, y);
    const x = M + 170, wide = W - M - 90 - x;
    best.forEach((p, i) => {
      const row = y + 48 + i * 40;
      c.font = '600 28px Saira'; c.fillStyle = TEXT; c.fillText(fit(c, p.name, 150), M, row);
      c.textAlign = 'right'; c.fillText(`${Math.round(p.talk / all * 100)}%`, W - M, row); c.textAlign = 'left';
      c.fillStyle = i ? '#5F6E69' : LIVE; box(c, x, row - 18, Math.max(16, wide * p.talk / best[0].talk), 16, [0, 8, 8, 0]); c.fill();
    });
  }
  c.font = '500 26px Saira'; c.fillStyle = DIM; c.fillText('Talk. Play. Survive.', M, H - 46);
  c.textAlign = 'right'; c.fillText('VYROX Team', W - M, H - 46);
  return new Promise((ok, no) => cv.toBlob((b) => (b ? ok(b) : no(new Error('The picture could not be made.'))), 'image/png'));
}
