// Draws on top of the game what the main window sends: who is talking, calls, messages and reactions.
const T = window.__TAURI__, $ = (id) => document.getElementById(id);
const el = (tag, cls = '', text = '') => Object.assign(document.createElement(tag), { className: cls, textContent: text });
function pic({ src, name, from = name }) {
  const s = el('span', 'pic');
  if (src) s.append(Object.assign(new Image(), { src, alt: '' })); else s.textContent = [...String(from).trim()][0]?.toUpperCase() || '';
  return s;
}
/** Keeps what is still there and adds only what is new, so nothing flickers. */
function keep(box, list, id, make) {
  const have = new Map([...box.children].map((x) => [x.dataset.id, x]));
  for (const i of list) { const k = id(i); if (have.has(k)) have.delete(k); else { const n = make(i); n.dataset.id = k; box.append(n); } }
  have.forEach((n) => n.remove());
}
const seen = new Set(); // reactions already shown
function draw({ talk = [], cards = [], corner = 'tl' } = {}) {
  document.body.className = `${corner[0] === 'b' ? 'b' : ''} ${corner[1] === 'r' ? 'r' : ''}`;
  keep($('talk'), talk.slice(0, 5), (t) => `${t.uid}${t.name}${(t.src || '').length}`, (t) => { const li = el('li'), eq = el('span', 'eq'); eq.append(el('i'), el('i'), el('i')); li.append(pic(t), el('b', '', t.name), eq); return li; });
  keep($('chat'), cards.filter((c) => c.kind === 'chat').slice(-3), (c) => c.id, (c) => { const li = el('li'); li.append(el('b', '', c.name), el('span', '', c.text)); return li; });
  keep($('mid'), cards.filter((c) => c.kind === 'call' || c.kind === 'sound').slice(-2), (c) => c.id, (c) => { const d = el('div', `call ${c.kind === 'sound' ? 'sound' : c.tone || ''}`), t = el('div'); t.append(el('small', '', c.name), el('strong', '', c.text)); d.append(pic(c), t); return d; });
  for (const c of cards) {
    if (c.kind !== 'react' || seen.has(c.id)) continue;
    seen.add(c.id); if (seen.size > 200) seen.delete(seen.values().next().value);
    const s = el('span', '', c.text); s.style.right = `${3 + Math.random() * 13}%`; s.style.setProperty('--r', `${Math.random() * 26 - 13}deg`);
    s.onanimationend = () => s.remove();
    $('floats').append(s);
  }
  // Messages start below the names, or above them at the bottom.
  const h = talk.length ? $('talk').offsetHeight + 34 : 22;
  $('chat').style.top = corner[0] === 'b' ? '' : `${h}px`; $('chat').style.bottom = corner[0] === 'b' ? `${h}px` : '';
}
T?.event.listen('overlay', (e) => draw(e.payload)).then(async () => draw(await T.core.invoke('overlay_last') || {}));
window.draw = draw;
