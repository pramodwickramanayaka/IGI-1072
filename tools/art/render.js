// Turns the drawings in this folder into the small pictures the app ships: node tools/art/render.js
const { chromium } = require('../../tests/node_modules/playwright-core');
const fs = require('fs'), path = require('path');
const at = (f) => path.join(__dirname, f), ui = (f) => path.join(__dirname, '../../ui', f);
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] }), p = await b.newPage();
  for (const [svg, out, w, h, q, look] of [
    ['night.svg', 'xmas/home.webp', 760, 1320, 0.86, ''], ['night.svg', 'xmas/room.webp', 380, 660, 0.7, 'blur(3px)'],
    ['base.svg', 'img/base.webp', 1080, 830, 0.86, ''],
  ]) {
    const data = await p.evaluate(async ({ text, w, h, q, look }) => {
      const i = new Image(); i.src = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(text)))}`; await i.decode();
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d'), k = Math.max(w / i.width, h / i.height); g.filter = look || 'none';
      const grow = look ? 1.03 : 1, dw = i.width * k * grow, dh = i.height * k * grow;
      g.drawImage(i, (w - dw) / 2, look ? (h - dh) / 2 : 0, dw, dh);
      return c.toDataURL('image/webp', q);
    }, { text: fs.readFileSync(at(svg), 'utf8'), w, h, q, look });
    fs.writeFileSync(ui(out), Buffer.from(data.split(',')[1], 'base64'));
    console.log(out, fs.statSync(ui(out)).size);
  }
  await b.close();
})();
