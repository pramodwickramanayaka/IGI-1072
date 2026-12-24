// The small card in the corner of the screen: a friend started playing, or sent an invite.
const T = window.__TAURI__, $ = (id) => document.getElementById(id);
const reply = (yes) => T?.core.invoke('notice_reply', { yes });
let timer = 0;
function draw(d) {
  if (!d?.title) return reply(false);
  $('title').textContent = d.title; $('text').textContent = d.text; $('yes').textContent = d.yes;
  if (d.src) $('pic').replaceChildren(Object.assign(new Image(), { src: d.src, alt: '' })); else $('pic').textContent = [...String(d.name).trim()][0]?.toUpperCase() || '';
  clearTimeout(timer); timer = setTimeout(() => reply(false), 14e3);
}
$('yes').onclick = () => reply(true);
$('no').onclick = () => reply(false);
T?.event.listen('notice-data', (e) => draw(e.payload)).then(async () => { draw(await T.core.invoke('notice_last')); T.core.invoke('notice_ready'); });
window.draw = draw;
