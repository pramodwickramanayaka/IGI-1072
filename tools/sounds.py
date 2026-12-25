# Makes the twelve sounds from scratch. Nothing here is a recording, a real person's voice, or taken from a film or song.
#   python3 sounds.py        writes ../ui/sounds/*.ogg (needs numpy, scipy and ffmpeg)
import numpy as np, subprocess, pathlib
from scipy.signal import butter, sosfilt, fftconvolve, lfilter
SR = 48000
rng = np.random.default_rng(1072)
OUT = pathlib.Path(__file__).resolve().parent.parent / 'ui' / 'sounds'
t_ = lambda s: np.arange(int(s * SR)) / SR
noise = lambda n: rng.standard_normal(n)
def bp(x, lo, hi, o=2): return sosfilt(butter(o, [lo, min(hi, 23000)], 'band', fs=SR, output='sos'), x)
def lp(x, f, o=2): return sosfilt(butter(o, f, 'low', fs=SR, output='sos'), x)
def hp(x, f, o=2): return sosfilt(butter(o, f, 'high', fs=SR, output='sos'), x)
def env(n, a, r, hold=1.0):
    e = np.ones(n) * hold; A, R = int(a * SR), int(r * SR); e[:A] *= np.sin(np.linspace(0, np.pi / 2, A)) ** 2; e[-R:] *= np.cos(np.linspace(0, np.pi / 2, R)) ** 2; return e
def saw(f):  # band-limited enough for our use: sums harmonics under 16 kHz
    ph = 2 * np.pi * np.cumsum(f) / SR; top = int(16000 / np.max(f)); return sum(np.sin(k * ph) / k for k in range(1, max(2, min(top, 40)))) * 0.6
def room(x, sec=1.4, wet=0.3, dark=4500):
    n = int(sec * SR); ir = lp(noise(n), dark) * np.exp(-np.linspace(0, 7, n)); ir /= np.sqrt(np.sum(ir ** 2)); y = fftconvolve(np.concatenate([x, np.zeros(n)]), ir)[:len(x) + n]
    return np.concatenate([x, np.zeros(n)]) * (1 - wet) + y * wet
def put(buf, x, at):
    i = int(at * SR); n = min(len(x), len(buf) - i); buf[i:i + n] += x[:n]; return buf
def res(x, f, bw):  # a resonance whose frequency may move
    r = np.exp(-np.pi * bw / SR); y = np.zeros(len(x)); a = b = 0.0; c = 2 * r * np.cos(2 * np.pi * f / SR); g = (1 - r) * np.sqrt(1 - 2 * r * np.cos(4 * np.pi * f / SR) + r * r)
    for i in range(len(x)): v = g[i] * x[i] + c[i] * a - r * r * b; y[i] = v; b = a; a = v
    return y

def shouter(length, base, small):  # one person in the crowd shouting "suuuu"
    n = int(length * SR); t = np.arange(n) / SR; k = t / length
    f0 = base * (1 + 0.28 * np.exp(-((k - 0.22) / 0.13) ** 2) - 0.22 * np.clip((k - 0.55) / 0.45, 0, 1) ** 1.4) * (1 + 0.012 * np.sin(2 * np.pi * rng.uniform(4.5, 6.5) * t + rng.uniform(0, 6))) * (1 + 0.006 * np.cumsum(noise(n)) / np.sqrt(np.arange(1, n + 1)))
    ph = np.cumsum(f0) / SR; g = np.diff(np.maximum(0, np.sin(2 * np.pi * ph)) ** 2 * (1 + 0.5 * np.sin(4 * np.pi * ph)), prepend=0) * 22 + hp(noise(n), 1500) * 0.035
    glide = np.clip((k - 0.05) / 0.2, 0, 1)
    F = [330 + 60 * glide, 2150 - 1250 * glide, 2900 - 500 * glide, np.full(n, 3500.0)]
    y = sum(res(g, f * small, bw) * a for f, bw, a in zip(F, (80, 110, 160, 220), (1.0, 0.75 + 1.3 * (1 - glide), 0.35, 0.2)))
    y = np.tanh(y * 9) * env(n, 0.05, length * 0.35)
    s = hp(noise(int(0.17 * SR)), 5200) * env(int(0.17 * SR), 0.05, 0.05) * 0.34
    out = np.zeros(n + int(0.12 * SR)); put(out, s, 0); put(out, y, 0.12); return out

def suuu():
    b = np.zeros(int(2.7 * SR))
    for i in range(26):
        w = rng.random() < 0.25; put(b, shouter(rng.uniform(1.35, 1.95), rng.uniform(265, 330) if w else rng.uniform(150, 235), 1.13 if w else rng.uniform(0.95, 1.05)) * rng.uniform(0.35, 1), abs(rng.normal(0.03, 0.045)))
    c = lp(bp(noise(len(b)), 350, 2600), 2200) * np.interp(np.arange(len(b)) / SR, [0, 0.5, 1.3, 2.7], [0, 0.3, 0.9, 0]) * 0.5
    return room(b * 0.5 + c, 1.0, 0.33)
def crowd():
    n = int(3.6 * SR); t = np.arange(n) / SR; x = np.zeros(n)
    for _ in range(9): lo = rng.uniform(280, 900); x += bp(noise(n), lo, lo * 2.1) * (0.7 + 0.3 * np.interp(t, np.arange(0, 4.2, 0.2), rng.random(21)))
    x += bp(noise(n), 900, 3200) * 0.45
    for _ in range(16):
        m = int(rng.uniform(0.5, 1.2) * SR); k = np.linspace(0, 1, m); put(x, res(saw(rng.uniform(190, 420) * (1 + 0.25 * np.sin(np.pi * k))), np.full(m, rng.uniform(620, 900)), 130) * env(m, 0.1, 0.3) * 0.75, rng.uniform(0.1, 2.3))
    return room(x * np.interp(t, [0, 0.35, 0.8, 2.2, 3.6], [0, 1, 0.85, 0.6, 0]), 1.0, 0.25)
def horn():
    def blast(d): n = int(d * SR); t = np.arange(n) / SR; b = 1 - 0.09 * np.exp(-t * 28); return np.tanh(sum(saw(np.full(n, f) * b * (1 + 0.002 * np.sin(2 * np.pi * 31 * t))) for f in (466, 587, 701)) * 1.3) * env(n, 0.008, 0.05)
    b = np.zeros(int(1.9 * SR)); [put(b, blast(d), a) for a, d in ((0, 0.16), (0.2, 0.16), (0.4, 0.16), (0.62, 1.15))]; return room(bp(b, 300, 9000), 0.7, 0.18)
def claps():
    n = int(3.0 * SR); b = np.zeros(n)
    for _ in range(420):
        at = rng.beta(1.4, 2.0) * 2.75; m = int(0.03 * SR); c = bp(noise(m), rng.uniform(700, 1300), rng.uniform(2200, 5200)) * np.exp(-np.linspace(0, rng.uniform(6, 11), m)); put(b, c * rng.uniform(0.2, 1), at)
    return room(b, 0.8, 0.3)
def trombone():
    b = np.zeros(int(3.0 * SR))
    for at, d, f in ((0, 0.34, 233.1), (0.4, 0.34, 220.0), (0.8, 0.34, 207.7), (1.2, 1.5, 196.0)):
        n = int(d * SR); t = np.arange(n) / SR; vib = (1 + 0.022 * np.sin(2 * np.pi * 5.6 * t) * np.clip(t * 2 - 0.2, 0, 1)) * (1 - 0.05 * (np.clip(t - 0.9, 0, 1)))
        wah = 420 + 900 * np.sin(np.pi * np.clip(t / min(d, 0.34), 0, 1)) ** 2 + (260 * (0.5 + 0.5 * np.sin(2 * np.pi * 5.6 * t - 1.5)) if d > 1 else 0)
        put(b, np.tanh((res(saw(f * vib), wah, 260) * 2.2 + saw(f * vib) * 0.12) * 1.3) * env(n, 0.03, 0.12 if d < 1 else 0.5), at)
    return room(b, 0.8, 0.2)
def buzzer():
    def b1(d): n = int(d * SR); return np.tanh((np.sign(np.sin(2 * np.pi * 118 * np.arange(n) / SR)) + np.sign(np.sin(2 * np.pi * 125.3 * np.arange(n) / SR))) * 0.8) * env(n, 0.006, 0.03)
    b = np.zeros(int(1.15 * SR)); put(b, b1(0.22), 0); put(b, b1(0.75), 0.3); return lp(b, 3800)
def crickets():
    b = np.zeros(int(3.4 * SR))
    for f, off, gap, g in ((4300, 0.15, 0.78, 1), (4650, 0.5, 0.92, 0.5), (3950, 0.3, 1.13, 0.35)):
        at = off
        while at < 3.0:
            for k in range(4): n = int(0.032 * SR); put(b, np.sin(2 * np.pi * f * np.arange(n) / SR) * env(n, 0.008, 0.014) * g * (0.6 + 0.13 * k), at + k * 0.055)
            at += gap
    return b + lp(noise(len(b)), 500) * 0.006
def gameover():
    b = np.zeros(int(2.5 * SR))
    for at, d, f in ((0, 0.16, 392), (0.18, 0.16, 330), (0.36, 0.16, 294), (0.54, 0.3, 247), (0.9, 0.16, 262), (1.08, 0.16, 208), (1.26, 0.95, 165)):
        n = int(d * SR); t = np.arange(n) / SR; ph = (f * t * (1 - (0.02 * t if d > 0.5 else 0))) % 1; put(b, (np.where(ph < 0.25, 1.0, -1.0) * 0.6 + np.where((ph * 0.5 % 1) < 0.5, 1, -1) * 0.25) * env(n, 0.004, 0.05 if d < 0.5 else 0.6), at)
    return lp(b, 6500)
def siren():
    t = t_(3.0); f = 620 + 480 * (0.5 - 0.5 * np.cos(2 * np.pi * t / 1.5)); return room(np.tanh(bp(saw(f), 400, 5200) * 1.6) * env(len(t), 0.05, 0.4), 0.9, 0.25)
def boom():
    n = int(2.8 * SR); t = np.arange(n) / SR; x = noise(n); low = np.sin(2 * np.pi * np.cumsum(34 + 62 * np.exp(-t * 7)) / SR) * np.exp(-t * 2.6) * 1.5
    body = sum(bp(x, a, b) * np.exp(-t * k) * g for a, b, k, g in ((60, 300, 2.4, 3.4), (300, 1400, 4.2, 2.0), (1400, 7000, 11, 1.0))); crack = hp(noise(n), 1500) * np.exp(-t * 60) * 1.2
    return room(np.tanh((low + body + crack) * 1.4) * env(n, 0.001, 0.7), 1.3, 0.3, 2200)
def drums():
    b = np.zeros(int(3.1 * SR)); at = 0
    def hit(g): n = int(0.11 * SR); t = np.arange(n) / SR; return (bp(noise(n), 1500, 8500) * np.exp(-t * 42) * 0.75 + np.sin(2 * np.pi * (185 + 60 * np.exp(-t * 60)) * t) * np.exp(-t * 34)) * g
    while at < 1.75: put(b, hit((0.25 + 0.6 * at / 1.75) * rng.uniform(0.85, 1.1)), at); at += 0.041 * rng.uniform(0.94, 1.06)
    n = int(1.15 * SR); t = np.arange(n) / SR; cym = sum(np.sin(2 * np.pi * f * t + rng.uniform(0, 6)) for f in rng.uniform(3000, 11000, 40)) / 18 + hp(noise(n), 4500) * 0.55
    put(b, cym * np.exp(-t * 3.2) * 0.9 + np.sin(2 * np.pi * (52 + 70 * np.exp(-t * 28)) * t) * np.exp(-t * 9) * 1.3, 1.85); return room(b, 0.6, 0.15)
def heart():
    b = np.zeros(int(3.3 * SR))
    def th(f, g): n = int(0.2 * SR); t = np.arange(n) / SR; w = 2 * np.pi * (f + 45 * np.exp(-t * 45)) * t; return (np.sin(w) + 0.55 * np.sin(2 * w) + 0.3 * np.sin(3 * w)) * np.exp(-t * 17) * g
    for k in range(4): put(b, th(66, 1), 0.05 + k * 0.82); put(b, th(78, 0.7), 0.33 + k * 0.82)
    return np.tanh(b * 1.8)

OUT.mkdir(exist_ok=True)
for f in (suuu, crowd, horn, claps, trombone, buzzer, crickets, gameover, siren, boom, drums, heart):
    x = f(); x = x[:np.max(np.nonzero(np.abs(x) > np.max(np.abs(x)) * 0.004)) + 1] if f is not crickets else x
    x = x - np.mean(x); loud = np.sqrt(np.mean(np.sort(x ** 2)[-len(x) // 3:])); x = np.tanh(x / loud * (0.13 if f in (crickets, heart) else 0.2) * 1.15) * 0.92
    x[-600:] *= np.linspace(1, 0, 600)
    p = subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-c:a', 'libopus', '-b:a', '48k', '-map_metadata', '-1', str(OUT / f'{f.__name__}.ogg')], input=x.astype('<f4').tobytes())
    print(f'{f.__name__:10} {len(x) / SR:.2f} s  peak {np.max(np.abs(x)):.2f}  {(OUT / (f.__name__ + ".ogg")).stat().st_size / 1024:.0f} KB')
