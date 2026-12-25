// The microphone: opened only for a room or a test. AI noise cancel and voice effects run here, on this PC.
import { S } from './ui.js';

let wasm = null;
const brain = async () => (wasm ??= await (await fetch('js/audio/rnnoise.wasm')).arrayBuffer());

const wanted = () => ({
  channelCount: 1, echoCancellation: S.ec, noiseSuppression: S.noise === 'std', autoGainControl: S.agc,
  ...(S.mic && { deviceId: { exact: S.mic } }),
});
const needsBox = () => S.noise === 'ai' || S.voice !== 'normal';

async function capture(want) {
  try { return await navigator.mediaDevices.getUserMedia({ audio: want }); } catch (e) {
    if (!want.deviceId || !['OverconstrainedError', 'NotFoundError'].includes(e.name)) throw e;
    const { deviceId, ...rest } = want; // the saved microphone is unplugged, so use the Windows default
    return navigator.mediaDevices.getUserMedia({ audio: rest });
  }
}

export class Mic {
  /** Without AI or an effect the microphone goes straight to the call, with no extra work at all. */
  static async open() {
    const m = new Mic();
    m.raw = await capture(wanted());
    m.stream = m.raw;
    m.noise = S.noise;
    if (needsBox()) {
      try { await m.#box(); } catch (e) {
        console.warn('voice box', e);
        m.failed = true;
        await m.ctx?.close().catch(() => {}); m.ctx = null; m.node = null;
        m.raw.getTracks().forEach((t) => t.stop());
        m.raw = m.stream = await capture({ ...wanted(), noiseSuppression: S.noise !== 'off' });
      }
    }
    m.track = m.stream.getAudioTracks()[0];
    return m;
  }

  async #box() {
    this.ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    await this.ctx.audioWorklet.addModule('js/audio/worklet.js');
    this.node = new AudioWorkletNode(this.ctx, 'voicebox', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit',
      processorOptions: { wasm: await brain(), clean: S.noise === 'ai', voice: S.voice, levels: false },
    });
    this.node.port.onmessage = ({ data }) => { if (data.failed) console.warn('noise cancel', data.failed); else this.onlevels?.(data); };
    const out = this.ctx.createMediaStreamDestination();
    out.channelCount = 1;
    this.ctx.createMediaStreamSource(this.raw).connect(this.node).connect(out);
    if (this.ctx.state !== 'running') await this.ctx.resume();
    this.stream = out.stream;
  }

  get label() { return this.raw.getAudioTracks()[0]?.label || ''; }
  onended(f) { this.raw.getAudioTracks()[0].onended = f; }

  /** Applies changed settings without a gap when it can. False means the microphone has to be opened again. */
  update() {
    if (!this.node || this.noise === 'std' || S.noise === 'std') return false;
    this.noise = S.noise;
    this.node.port.postMessage({ clean: S.noise === 'ai', voice: S.voice });
    return true;
  }

  /** f({ before, after }) twenty times a second, or null to stop. */
  levels(f) { this.onlevels = f; this.node?.port.postMessage({ levels: !!f }); }

  enable(on) { this.track.enabled = on; if (this.raw !== this.stream) this.raw.getAudioTracks()[0].enabled = on; }

  close() {
    this.raw.getAudioTracks()[0].onended = null;
    this.raw.getTracks().forEach((t) => t.stop());
    this.node?.port.postMessage({ stop: true });
    if (this.stream !== this.raw) this.stream.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
  }
}
