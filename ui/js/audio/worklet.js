import { Denoiser, VoiceBox } from './dsp.js';

registerProcessor('voicebox', class extends AudioWorkletProcessor {
  constructor({ processorOptions: o }) {
    super();
    this.box = new VoiceBox(); this.on = true; this.a = this.b = this.n = 0;
    this.port.onmessage = ({ data }) => this.set(data);
    this.set(o);
  }

  set(o) {
    if (o.stop) { this.on = false; return; }
    if (o.wasm) { try { this.box.clean = new Denoiser(new WebAssembly.Module(o.wasm)); } catch (e) { this.port.postMessage({ failed: String(e) }); } }
    if ('clean' in o) this.box.setClean(o.clean);
    if ('voice' in o) this.box.setVoice(o.voice);
    if ('levels' in o) this.levels = o.levels;
  }

  process([input], [output]) {
    this.box.process(input[0], output[0]);
    if (this.levels) {
      for (let i = 0; i < 128; i++) { this.a += (input[0]?.[i] || 0) ** 2; this.b += output[0][i] ** 2; }
      if ((this.n += 128) >= 2400) { this.port.postMessage({ before: Math.sqrt(this.a / this.n), after: Math.sqrt(this.b / this.n) }); this.a = this.b = this.n = 0; }
    }
    return this.on;
  }
});
