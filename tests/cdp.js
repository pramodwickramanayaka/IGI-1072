// A very small client for the browser's debugging port: enough to run code in one page and notice its errors.
const WebSocket = require('ws');
exports.attach = async (port, wanted) => {
  const list = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(4000) })).json();
  const t = list.find((x) => x.type === 'page' && x.url.includes(wanted));
  if (!t) throw new Error(`no page for ${wanted} among ${JSON.stringify(list.map((x) => `${x.type} ${x.url}`))}`);
  const ws = new WebSocket(t.webSocketDebuggerUrl, { perMessageDeflate: false });
  await new Promise((ok, no) => { ws.once('open', ok); ws.once('error', no); setTimeout(() => no(new Error('the page did not answer')), 5000); });
  const waiting = new Map(), errors = []; let n = 0;
  ws.on('message', (m) => {
    const d = JSON.parse(m);
    if (d.id) { waiting.get(d.id)?.(d); waiting.delete(d.id); }
    if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') errors.push(`${d.params.entry.text} ${d.params.entry.url || ''}`);
  });
  ws.on('error', () => {});
  const ask = (method, params = {}, ms = 30000) => new Promise((ok, no) => {
    const id = ++n, timer = setTimeout(() => { waiting.delete(id); no(new Error(`${method} took too long`)); }, ms);
    waiting.set(id, (d) => { clearTimeout(timer); d.error ? no(new Error(d.error.message)) : ok(d.result); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  await ask('Runtime.enable'); await ask('Log.enable');
  const evaluate = async (fn, arg, ms) => {
    const r = await ask('Runtime.evaluate', { expression: `(${fn})(${JSON.stringify(arg)})`, awaitPromise: true, returnByValue: true, userGesture: true }, ms);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const shown = async (id, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await evaluate((x) => !!document.getElementById(x) && !document.getElementById(x).hidden, id)) return true; await new Promise((r) => setTimeout(r, 200)); } throw new Error(`#${id} never appeared`); };
  return { evaluate, shown, errors, url: t.url, close: () => ws.terminate(), picture: async () => (await ask('Page.captureScreenshot', { format: 'jpeg', quality: 60 })).data };
};
