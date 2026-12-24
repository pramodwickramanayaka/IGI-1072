// Checks the noise cancel and the voice effects with real numbers: speech kept, noise removed, no gaps, and the CPU they use.
import { readFileSync } from 'node:fs';
const { Denoiser, VoiceBox, VOICES } = await import(`data:text/javascript;base64,${readFileSync(new URL('../ui/js/audio/dsp.js', import.meta.url)).toString('base64')}`);
const wasm = new WebAssembly.Module(readFileSync(new URL('../ui/js/audio/rnnoise.wasm', import.meta.url)));
const db = (x) => 20 * Math.log10(Math.max(x, 1e-9)), rms = (a, s = 0, e = a.length) => { let t = 0; for (let i = s; i < e; i++) t += a[i] ** 2; return Math.sqrt(t / (e - s)); };
let bad = 0; const is = (n, ok, note) => { if (!ok) bad++; console.log(ok ? '✓' : '✗', n, note); };
function run(x, { clean = false, voice = 'normal' }) {
  const b = new VoiceBox(); if (clean) { b.clean = new Denoiser(wasm); b.setClean(true); } b.setVoice(voice);
  const out = new Float32Array(x.length), t = process.hrtime.bigint();
  for (let i = 0; i + 128 <= x.length; i += 128) b.process(x.subarray(i, i + 128), out.subarray(i, i + 128));
  return { out, cpu: Number(process.hrtime.bigint() - t) / 1e9 / (x.length / 48000) * 100 };
}
const N = 48000 * 10, file = process.argv[2];
const speech = new Float32Array(N); // speech.f32: 48 kHz mono, first 5 s silent
if (file) { const f = new Float32Array(readFileSync(file).buffer.slice(0)); for (let i = 0; i < Math.min(f.length, N / 2); i++) speech[N / 2 + i] = f[i]; }
const noise = Float32Array.from({ length: N }, (_, i) => (Math.random() - 0.5) * 0.05 + 0.02 * Math.sin(i * 0.0157) + (i % 9600 < 160 ? (Math.random() - 0.5) * 0.5 * (1 - (i % 9600) / 160) : 0)); // hiss, hum and key clicks
const mix = speech.map((v, i) => v + noise[i]);
const r = run(mix, { clean: true });
is('noise between words is removed', db(rms(r.out, 96000, 230000)) < db(rms(mix, 96000, 230000)) - 18, `${db(rms(mix, 96000, 230000)).toFixed(1)} dB → ${db(rms(r.out, 96000, 230000)).toFixed(1)} dB`);
if (file) { const s = run(speech, { clean: true }); is('speech keeps its loudness', Math.abs(db(rms(s.out, N / 2)) - db(rms(speech, N / 2))) < 3, `${db(rms(speech, N / 2)).toFixed(1)} dB → ${db(rms(s.out, N / 2)).toFixed(1)} dB`); is('noisy speech keeps its loudness', Math.abs(db(rms(r.out, N / 2)) - db(rms(speech, N / 2))) < 4, `${db(rms(r.out, N / 2)).toFixed(1)} dB`); }
is('CPU for noise cancel', r.cpu < 6, `${r.cpu.toFixed(2)}% of one core`);
const tone = Float32Array.from({ length: 96000 }, (_, i) => 0.3 * Math.sin(i * 2 * Math.PI * 220 / 48000));
const peak = (a) => { let best = 0, f = 0; for (let hz = 60; hz < 900; hz += 2) { let c = 0, s = 0; for (let i = 48000; i < 72000; i++) { c += a[i] * Math.cos(i * 2 * Math.PI * hz / 48000); s += a[i] * Math.sin(i * 2 * Math.PI * hz / 48000); } const m = c * c + s * s; if (m > best) { best = m; f = hz; } } return f; };
for (const v of VOICES) {
  const { out, cpu } = run(tone, { voice: v }), top = out.reduce((a, x) => Math.max(a, Math.abs(x)), 0);
  is(`voice ${v}`, out.every(Number.isFinite) && top < 1.05 && rms(out, 48000) > 0.02 && cpu < 5, `peak ${top.toFixed(2)}, loudness ${db(rms(out, 48000)).toFixed(1)} dB, 220 Hz becomes ${peak(out)} Hz, CPU ${cpu.toFixed(2)}%`);
}
const b = new VoiceBox(); b.clean = new Denoiser(wasm); b.setClean(true); const o = new Float32Array(128); b.process(undefined, o); is('an unplugged microphone gives silence', o.every((x) => x === 0), '');
process.exit(bad ? 1 : 0);
