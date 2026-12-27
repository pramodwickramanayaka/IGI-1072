// Voice: one encrypted WebRTC link to every other player. Nothing here records or stores sound.
import { song, live, pack } from './song.js';
export const LEVELS = [
  { name: 'Good', bitrate: 24000, ptime: 20 },
  { name: 'Fair', bitrate: 16000, ptime: 60 },
  { name: 'Weak', bitrate: 12000, ptime: 60 },
];

const now = () => performance.now();

/** Asks the other side for low-bitrate mono Opus, silence skipping and a given packet length. */
export function tuneSdp(sdp, ptime) {
  const pt = /a=rtpmap:(\d+) opus\/48000/i.exec(sdp)?.[1];
  if (!pt) return sdp;
  const cap = ptime === 20 ? 24000 : 16000;
  const fmtp = `a=fmtp:${pt} minptime=10;useinbandfec=1;usedtx=1;stereo=0;sprop-stereo=0;maxaveragebitrate=${cap}`;
  // The app does its own quality control, so video-style bandwidth probing would only waste data.
  const drop = /^a=(ptime|maxptime):|^a=rtcp-fb:\d+ transport-cc|^a=extmap:.*(transport-wide-cc|abs-send-time)/;
  const lines = sdp.split('\r\n').filter((l) => !drop.test(l) && !l.startsWith(`a=fmtp:${pt} `));
  const at = lines.findIndex((l) => l.startsWith(`a=rtpmap:${pt} `));
  lines.splice(at + 1, 0, fmtp, `a=ptime:${ptime}`);
  return lines.join('\r\n');
}

const ptimeOf = (sdp) => +(/a=ptime:(\d+)/.exec(sdp)?.[1] || 20);
const grade = (rtt, loss) => (loss > 0.08 || rtt > 400 ? 2 : loss > 0.02 || rtt > 150 ? 1 : 0);

class Peer {
  volume = 1;
  want = 0;
  theirWant = 0;
  level = -1;
  muted = false;
  deafened = false;
  game = undefined; // when their game started, null when not playing, undefined when they don't share it
  rank = -1;
  song = null;
  stats = { rtt: null, loss: 0, jitter: null, up: 0, down: 0, path: '', proto: '' };
  heard = 0;
  gen = 0;
  tries = 0;
  born = now();
  ever = false;
  bad = 0;
  good = 0;

  constructor(mesh, uid, sid) {
    this.mesh = mesh; this.uid = uid; this.sid = sid;
    this.first = mesh.me < uid; // exactly one side of each pair makes the offers
    this.chain = Promise.resolve();
    this.downSince = now();
    this.build();
    if (this.first) this.offer({ fresh: true });
  }

  build() {
    this.close();
    const { mesh } = this;
    const pc = this.pc = new RTCPeerConnection({
      iceServers: mesh.ice,
      iceTransportPolicy: mesh.relayOnly ? 'relay' : 'all',
      bundlePolicy: 'max-bundle',
    });
    this.last = null; this.level = -1; this.ptimeSent = 0; this.ptimeGot = 0; this.again = null; this.answerBy = 0;
    this.ctl = pc.createDataChannel('ctl', { negotiated: true, id: 0 });
    this.ctl.onopen = () => { this.tell(); this.apply(); };
    this.ctl.onmessage = (e) => { try { this.hear(JSON.parse(e.data)); } catch { /* skip */ } };
    this.sender = pc.addTrack(mesh.track, mesh.stream);
    const opus = RTCRtpReceiver.getCapabilities('audio').codecs.filter((c) => c.mimeType === 'audio/opus');
    try { pc.getTransceivers()[0].setCodecPreferences(opus); } catch { /* default order also starts with Opus */ }
    pc.ontrack = (e) => this.play(e.track, e.receiver);
    let pool = [], timer = 0;
    pc.onicecandidate = (e) => {
      if (pc !== this.pc || !e.candidate) return;
      pool.push(e.candidate.toJSON());
      // Grouping addresses for a moment saves many small Firebase writes.
      clearTimeout(timer);
      timer = setTimeout(() => { this.signal({ k: 'ice', c: pool }); pool = []; }, pool.length > 5 ? 0 : 120);
    };
    pc.onconnectionstatechange = () => { if (pc === this.pc) this.changed(); };
  }

  get up() { return this.pc?.connectionState === 'connected'; }

  changed() {
    if (this.up) {
      this.downSince = 0; this.tries = 0; this.ever = true; this.restarted = false;
    } else if (!this.downSince) this.downSince = now();
    this.mesh.on.change();
  }

  /** What the player sees: connecting, live, reconnecting or blocked. */
  get state() {
    if (this.up) return 'live';
    if (this.ever) return 'reconnecting';
    return now() - this.born > 25000 ? 'blocked' : 'connecting';
  }

  signal(msg, viaCtl = false) {
    msg.g = this.gen;
    if (viaCtl && this.ctl?.readyState === 'open') this.ctl.send(JSON.stringify({ t: 'sig', msg }));
    else this.mesh.send(this.uid, this.sid, msg);
  }

  get ptime() { return LEVELS[Math.max(this.level, 0)].ptime; }

  async offer({ fresh = false, restart = false, viaCtl = false } = {}) {
    if (fresh) { this.gen++; if (this.gen > 1) this.build(); }
    const { pc } = this;
    if (!fresh && pc.signalingState !== 'stable') { this.again = { restart, viaCtl }; return; }
    this.level = this.effective;
    try {
      await pc.setLocalDescription(await pc.createOffer({ iceRestart: restart }));
      if (pc !== this.pc) return;
      this.ptimeSent = this.ptime;
      this.answerBy = now() + 9000;
      this.signal({ k: 'offer', sdp: tuneSdp(pc.localDescription.sdp, this.ptime) }, viaCtl);
    } catch { /* the watchdog tries again */ }
  }

  /** Handles messages from this player strictly one at a time. */
  receive(msg, viaCtl = false) {
    this.chain = this.chain.then(() => this.handle(msg, viaCtl)).catch(() => {});
  }

  async handle(msg, viaCtl) {
    if (msg.k === 'offer') {
      if (this.first) return;
      if (msg.g !== this.gen) { if (this.pc.remoteDescription || this.gen) this.build(); this.gen = msg.g; }
      const { pc } = this;
      this.ptimeGot = ptimeOf(msg.sdp);
      await pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
      for (const t of pc.getTransceivers()) if (t.direction !== 'sendrecv') t.direction = 'sendrecv';
      await pc.setLocalDescription(await pc.createAnswer());
      if (this.level < 0) this.level = this.effective;
      this.ptimeSent = this.ptime;
      this.signal({ k: 'answer', sdp: tuneSdp(pc.localDescription.sdp, this.ptime) }, viaCtl);
      this.setBitrate();
    } else if (msg.g !== this.gen && msg.k !== 'restart') {
      /* left over from an earlier attempt */
    } else if (msg.k === 'answer') {
      if (this.pc.signalingState !== 'have-local-offer') return;
      this.ptimeGot = ptimeOf(msg.sdp);
      await this.pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
      this.answerBy = 0;
      this.setBitrate();
      if (this.again) { const a = this.again; this.again = null; this.offer(a); }
    } else if (msg.k === 'ice') {
      for (const c of msg.c) await this.pc.addIceCandidate(c).catch(() => {});
    } else if (msg.k === 'restart') {
      if (this.first && !this.restarted) { this.restarted = true; this.offer(this.pc.signalingState === 'stable' ? { restart: true } : { fresh: true }); }
    }
  }

  /** Once a second: repair a link that has dropped. */
  watch() {
    if (this.up) {
      if (this.first && this.answerBy && now() > this.answerBy) { this.answerBy = 0; this.offer({ fresh: true }); }
      return;
    }
    const down = now() - this.downSince;
    const failed = this.pc.connectionState === 'failed';
    if (this.ever && !this.restarted && (down > 3000 || failed)) {
      this.restarted = true; this.nextTry = now() + 9000;
      if (this.first) this.offer({ restart: true }); else this.signal({ k: 'restart' });
      return;
    }
    if (!this.nextTry) this.nextTry = this.born + 12000;
    if (now() > this.nextTry) {
      this.tries++;
      this.nextTry = now() + Math.min(12000 + this.tries * 4000, 40000);
      if (this.first) this.offer({ fresh: true }); else { this.restarted = true; this.signal({ k: 'restart' }); }
    }
  }

  repairNow() {
    if (this.first) this.offer({ restart: true }); else this.signal({ k: 'restart' });
  }

  // ---- quality -------------------------------------------------------------------------------

  get effective() { return Math.max(this.want, this.theirWant, this.mesh.thrifty ? 1 : 0); }

  tell() {
    if (this.ctl?.readyState !== 'open') return;
    this.ctl.send(JSON.stringify({ t: 'state', w: Math.max(this.want, this.mesh.thrifty ? 1 : 0), m: this.mesh.muted, d: this.mesh.deafened, ...(this.mesh.game !== undefined && { g: this.mesh.game == null ? -1 : Math.round((now() - this.mesh.game) / 1000) }), ...(this.mesh.rank >= 0 && { r: this.mesh.rank }), ...(live(this.mesh.song) && { s: pack(this.mesh.song) }) }));
  }

  hear(m) {
    if (m.t === 'sig') this.receive(m.msg, true);
    else if (m.t === 'state') {
      this.theirWant = Math.min(2, Math.max(0, m.w | 0)); this.muted = !!m.m; this.deafened = !!m.d;
      this.game = typeof m.g !== 'number' ? undefined : m.g < 0 ? null : now() - m.g * 1000;
      this.rank = Number.isInteger(m.r) && m.r >= 0 && m.r < 6 ? m.r : -1;
      this.song = Array.isArray(m.s) ? song(...m.s.slice(0, 4)) : null;
      this.apply(); this.mesh.on.change();
    } else if (m.t === 'bye') this.mesh.on.bye(this.uid, this.sid);
    else this.mesh.on.extra(this.uid, m); // chat, calls, sounds and reactions
  }

  apply() {
    this.level = this.effective;
    this.setBitrate();
    // A new packet length has to be agreed again. That goes over the open link, not Firebase.
    if (this.first && this.up && (this.ptimeSent !== this.ptime || this.ptimeGot !== this.ptime)) this.offer({ viaCtl: true });
  }

  setBitrate() {
    const p = this.sender?.getParameters();
    if (!p?.encodings?.length) return;
    const rate = LEVELS[Math.max(this.level, 0)].bitrate;
    if (p.encodings[0].maxBitrate === rate) return;
    p.encodings[0].maxBitrate = rate;
    this.sender.setParameters(p).catch(() => {});
  }

  /** Drops quality after two bad readings in a row and raises it only after eight good ones. */
  judge(rtt, loss) {
    const g = grade(rtt ?? 0, loss);
    if (g === this.want) { this.bad = this.good = 0; return; }
    if (g > this.want) { this.good = 0; this.bad++; if (this.bad < 2) return; this.want = g; }
    else { this.bad = 0; this.good++; if (this.good < 8) return; this.want--; }
    this.bad = this.good = 0;
    this.tell(); this.apply();
  }

  async measure() {
    if (!this.up) { Object.assign(this.stats, { up: 0, down: 0 }); return; }
    const { pc } = this;
    const all = [...(await pc.getStats()).values()];
    if (pc !== this.pc) return;
    const find = (type, more = () => true) => all.find((r) => r.type === type && more(r));
    const tr = find('transport');
    const pair = all.find((r) => r.id === tr?.selectedCandidatePairId);
    const local = all.find((r) => r.id === pair?.localCandidateId);
    const remote = all.find((r) => r.id === pair?.remoteCandidateId);
    const inb = find('inbound-rtp'), out = find('outbound-rtp'), far = find('remote-inbound-rtp');
    // Counters cover the encrypted packets. The IP and UDP headers around each one are added here.
    const head = (local?.address || '').includes(':') ? 48 : 28;
    this.mesh.own = find('media-source')?.audioLevel ?? this.mesh.own;
    const t = { at: now(), up: (tr?.bytesSent || 0) + (tr?.packetsSent || 0) * head, down: (tr?.bytesReceived || 0) + (tr?.packetsReceived || 0) * head,
      lost: inb?.packetsLost || 0, got: inb?.packetsReceived || 0, sent: out?.packetsSent || 0 };
    const l = this.last || { at: this.connectedAt || t.at - 2000, up: 0, down: 0, lost: 0, got: 0, sent: 0 };
    const sec = Math.max(0.2, (t.at - l.at) / 1000);
    const dUp = Math.max(0, t.up - l.up), dDown = Math.max(0, t.down - l.down);
    this.mesh.total.up += dUp; this.mesh.total.down += dDown;
    const lost = Math.max(0, t.lost - l.lost), got = Math.max(0, t.got - l.got);
    const lossDown = lost + got >= 5 ? lost / (lost + got) : 0;
    const lossUp = far?.fractionLost || 0;
    const rtt = pair?.currentRoundTripTime ?? far?.roundTripTime;
    const relayed = local?.candidateType === 'relay' || remote?.candidateType === 'relay';
    this.stats = {
      rtt: rtt == null ? null : Math.round(rtt * 1000), loss: Math.max(lossUp, lossDown), jitter: inb?.jitter == null ? null : Math.round(inb.jitter * 1000),
      up: dUp * 8 / sec, down: dDown * 8 / sec, pps: (t.sent - l.sent) / sec,
      path: relayed ? 'relay' : 'direct', proto: (local?.relayProtocol || local?.protocol || '').toUpperCase(),
    };
    this.last = t;
    this.judge(this.stats.rtt, this.stats.loss);
  }

  // ---- listening -----------------------------------------------------------------------------

  play(track, receiver) {
    this.receiver = receiver;
    this.stream = new MediaStream([track]);
    this.audio ??= new Audio();
    this.audio.autoplay = true;
    this.audio.srcObject = this.stream;
    this.mesh.route(this.audio);
    this.boost?.disconnect(); this.boost = null;
    this.setVolume();
    this.audio.play().catch(() => {});
  }

  setVolume(v = this.volume) {
    this.volume = v;
    if (!this.audio) return;
    const silent = this.mesh.deafened;
    if (v > 1) {
      const ctx = this.mesh.context();
      if (!this.boost) {
        const src = ctx.createMediaStreamSource(this.stream);
        const gain = ctx.createGain();
        src.connect(gain).connect(ctx.destination);
        this.boost = { gain, disconnect() { src.disconnect(); gain.disconnect(); } };
      }
      this.boost.gain.gain.value = silent ? 0 : v;
      this.audio.muted = true;
    } else {
      this.boost?.disconnect(); this.boost = null;
      this.audio.volume = v;
      this.audio.muted = silent;
    }
  }

  /** Loudness from 0 to 1, read from packet headers so no sound has to be analysed. */
  loudness() {
    const s = this.up && this.receiver?.getSynchronizationSources()[0];
    if (!s) return 0;
    if (s.rtpTimestamp !== this.rtp) { this.rtp = s.rtpTimestamp; this.heard = now(); }
    return now() - this.heard > 250 ? 0 : s.audioLevel || 0;
  }

  close() {
    const { pc } = this;
    this.pc = null;
    if (pc) { pc.onconnectionstatechange = pc.onicecandidate = pc.ontrack = null; pc.close(); }
  }

  destroy() {
    this.close();
    this.boost?.disconnect();
    if (this.audio) { this.audio.pause(); this.audio.srcObject = null; }
  }
}

export class Mesh {
  peers = new Map();
  total = { up: 0, down: 0 };
  ice = [];
  relayOnly = false;
  saver = false;
  muted = false;
  deafened = false;
  game = undefined; // same meaning as in Peer
  rank = -1;
  song = null;
  own = 0; // this player's own loudness, read every two seconds
  crowded = false;
  speaker = '';

  /** In a big room everyone sends the lighter stream, because the same voice goes to each player separately. */
  get thrifty() { return this.saver || this.crowded; }
  #count() {
    const was = this.crowded;
    this.crowded = this.peers.size > (was ? 4 : 5);
    if (was !== this.crowded && !this.saver) this.peers.forEach((p) => { p.tell(); p.apply(); });
  }

  /** Sends a room message to everyone who is connected. */
  broadcast(m) {
    const text = JSON.stringify(m);
    this.peers.forEach((p) => { if (p.ctl?.readyState === 'open') { try { p.ctl.send(text); } catch { /* the link is closing */ } } });
  }

  /** on: change(), bye(uid), extra(uid, message). send(to, sid, message) passes a message through Firebase. */
  constructor({ me, on, send }) {
    this.me = me; this.on = on; this.send = send;
    this.timers = [
      setInterval(() => this.peers.forEach((p) => p.watch()), 1000),
      setInterval(() => this.peers.forEach((p) => p.measure().catch(() => {})), 2000),
    ];
  }

  setTrack(track, stream) {
    this.track = track; this.stream = stream;
    this.peers.forEach((p) => p.sender?.replaceTrack(track).catch(() => {}));
  }

  add(uid, sid) {
    const p = this.peers.get(uid);
    if (p && p.sid === sid) return p;
    p?.destroy();
    const n = new Peer(this, uid, sid);
    if (p) n.volume = p.volume;
    this.peers.set(uid, n);
    this.#count();
    return n;
  }

  remove(uid) { this.peers.get(uid)?.destroy(); this.peers.delete(uid); this.#count(); }

  message(from, sid, msg) { this.add(from, sid).receive(msg); }

  setState(s) {
    Object.assign(this, s);
    this.peers.forEach((p) => { p.setVolume(); p.tell(); p.apply(); });
  }

  /** Seconds played this session, null when not playing, undefined to keep it private. */
  setGame(seconds) {
    const at = seconds == null ? seconds : now() - seconds * 1000;
    if (at === this.game || (at && this.game && Math.abs(at - this.game) < 60e3)) return;
    this.game = at;
    this.peers.forEach((p) => p.tell());
  }

  setRank(r) { if (r === this.rank) return; this.rank = r; this.peers.forEach((p) => p.tell()); }

  /** What this player is listening to, or null. */
  setSong(s) { if (!s && !this.song) return; this.song = s; this.peers.forEach((p) => p.tell()); }

  setSpeaker(id) {
    this.speaker = id;
    this.peers.forEach((p) => p.audio && this.route(p.audio));
    this.ctx?.setSinkId?.(id).catch(() => {});
  }

  route(audio) { audio.setSinkId?.(this.speaker).catch(() => {}); }

  context() {
    if (!this.ctx) { this.ctx = new AudioContext({ latencyHint: 'interactive' }); if (this.speaker) this.ctx.setSinkId?.(this.speaker).catch(() => {}); }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }

  repairAll() { this.peers.forEach((p) => p.repairNow()); }

  close() {
    this.timers.forEach(clearInterval);
    this.peers.forEach((p) => {
      if (p.ctl?.readyState === 'open') { try { p.ctl.send('{"t":"bye"}'); } catch { /* closing anyway */ } }
    });
    const list = [...this.peers.values()];
    this.peers.clear();
    // A short pause lets the goodbye leave before the links close.
    setTimeout(() => { list.forEach((p) => p.destroy()); this.ctx?.close(); }, 150);
  }
}
