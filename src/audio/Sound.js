// All sound is synthesized with the Web Audio API — no audio files.
// The AudioContext is created lazily on the first user gesture.

export class Sound {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.volume = 0.7;
    this.crowdNodes = null;
  }

  _ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(this.ctx.destination);

    // Reusable white-noise buffer (2 s).
    const len = this.ctx.sampleRate * 2;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  /** Call from a click/keydown handler to unlock audio. */
  unlock() { this._ensure(); }

  // ---------- Primitive builders ----------

  _env(node, t0, attack, peak, decay) {
    node.gain.setValueAtTime(0, t0);
    node.gain.linearRampToValueAtTime(peak, t0 + attack);
    node.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
  }

  _noise(filterType, freq, q, peak, decay, when = 0) {
    this._ensure();
    const t0 = this.ctx.currentTime + when;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const gain = this.ctx.createGain();
    this._env(gain, t0, 0.004, peak, decay);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t0);
    src.stop(t0 + decay + 0.1);
    return { src, filter, gain, t0 };
  }

  _tone(type, freq, peak, decay, when = 0, slideTo = null) {
    this._ensure();
    const t0 = this.ctx.currentTime + when;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + decay);
    const gain = this.ctx.createGain();
    this._env(gain, t0, 0.005, peak, decay);
    osc.connect(gain).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + decay + 0.1);
  }

  // ---------- Game SFX ----------

  click() { this._tone('triangle', 2200, 0.12, 0.05); }

  countdownBeep(final) {
    this._tone('square', final ? 1174 : 784, 0.18, final ? 0.5 : 0.18);
  }

  pistol() {
    // Crack: broadband burst with a fast lowpass sweep + sub thump.
    const { filter } = this._noise('lowpass', 8000, 0.7, 0.9, 0.25);
    filter.frequency.exponentialRampToValueAtTime(400, filter.context.currentTime + 0.22);
    this._tone('sine', 150, 0.5, 0.18, 0, 45);
    this.cheer(0.6, 0.15);
  }

  footstep() {
    // Soft paw tap.
    this._noise('bandpass', 700 + Math.random() * 300, 1.2, 0.05, 0.05);
  }

  jump() { this._noise('bandpass', 1200, 1, 0.07, 0.1); }

  land(hardness) {
    this._noise('lowpass', 500, 0.8, 0.1 + hardness * 0.15, 0.08 + hardness * 0.08);
  }

  hurdleClatter(strength = 1) {
    // Wood/metal clatter: several detuned pings + a rattly noise burst.
    this._noise('highpass', 1800, 0.6, 0.25 * strength, 0.18);
    const base = 400 + Math.random() * 150;
    for (let i = 0; i < 4; i++) {
      this._tone('square', base * (1 + i * 0.73 + Math.random() * 0.1),
        0.09 * strength, 0.1 + Math.random() * 0.12, i * 0.035);
    }
    this._tone('sine', 110, 0.2 * strength, 0.12, 0, 60);
  }

  meteorBoom(strength = 1) {
    // Deep impact: low thump sliding down + rumbling noise + debris hiss.
    this._tone('sine', 120, 0.4 * strength, 0.5, 0, 36);
    this._noise('lowpass', 220, 0.7, 0.35 * strength, 0.5);
    this._noise('highpass', 2500, 0.5, 0.08 * strength, 0.25, 0.02);
  }

  perfect(combo) {
    const step = Math.min(combo, 8);
    this._tone('triangle', 880 * Math.pow(1.0595, step * 2), 0.14, 0.2);
    this._tone('triangle', 1108 * Math.pow(1.0595, step * 2), 0.1, 0.25, 0.05);
  }

  fail() {
    this._tone('sawtooth', 220, 0.15, 0.3, 0, 110);
    this._tone('sawtooth', 165, 0.12, 0.4, 0.12, 82);
  }

  finish() {
    for (let i = 0; i < 4; i++) {
      this._tone('triangle', [523, 659, 784, 1046][i], 0.16, 0.35, i * 0.12);
    }
    this.cheer(1, 0.1);
  }

  /** Short crowd swell (used on big moments). */
  cheer(strength = 1, delay = 0) {
    this._ensure();
    const t0 = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 900;
    filter.Q.value = 0.4;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(0.16 * strength, t0 + 0.3);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.8);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t0);
    src.stop(t0 + 2);
  }

  /** Continuous low crowd ambiance during a race. */
  startCrowd() {
    this._ensure();
    if (this.crowdNodes) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 650;
    filter.Q.value = 0.3;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    gain.gain.linearRampToValueAtTime(0.05, this.ctx.currentTime + 1.5);
    // Slow swell LFO so the crowd "breathes".
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 0.13;
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.value = 0.02;
    lfo.connect(lfoGain).connect(gain.gain);
    src.connect(filter).connect(gain).connect(this.master);
    src.start();
    lfo.start();
    this.crowdNodes = { src, lfo, gain };
  }

  stopCrowd() {
    if (!this.crowdNodes) return;
    const { src, lfo, gain } = this.crowdNodes;
    gain.gain.linearRampToValueAtTime(0, this.ctx.currentTime + 0.8);
    setTimeout(() => { try { src.stop(); lfo.stop(); } catch { /* already stopped */ } }, 900);
    this.crowdNodes = null;
  }
}
