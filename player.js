// Local Web Audio piano-like synthesizer. The rate changes the musical clock,
// never oscillator frequencies, so pitch is preserved at every practice speed.
export const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
export function lowerBound(notes, value) {
  let lo = 0, hi = notes.length;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (notes[mid][0] < value) lo = mid + 1; else hi = mid; }
  return lo;
}
export function clockPosition(base, elapsed, rate, end, loopStart = null) {
  const raw = base + Math.max(0, elapsed) * rate;
  if (loopStart !== null && end > loopStart && raw >= end) return loopStart + (raw - end) % (end - loopStart);
  return Math.min(end, raw);
}
export class PianoPlayer extends EventTarget {
  constructor() {
    super(); this.notes = []; this.duration = 0; this.rate = 1; this.mode = 'off'; this.a = 0; this.b = 0;
    this.playing = false; this.base = 0; this.anchor = 0; this.voices = new Set(); this.volume = .7; this.muted = [false, false]; this.generation = 0;
  }
  signal(type) { this.dispatchEvent(new Event(type)); }
  load(data) {
    this.pause(); this.notes = data.notes; this.duration = data.duration; this.base = 0; this.a = 0; this.b = this.duration; this.mode = 'off'; this.signal('change');
  }
  get end() { return this.mode === 'ab' ? this.b : this.duration; }
  get loopStart() { return this.mode === 'ab' ? this.a : this.mode === 'all' ? 0 : null; }
  get position() { return this.playing ? clockPosition(this.base, this.ctx.currentTime - this.anchor, this.rate, this.end, this.loopStart) : this.base; }
  ensureAudio() {
    if (this.ctx) return;
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) throw new Error('このブラウザでは音声再生に対応していません。Safariの最新版でお試しください。');
    this.ctx = new AC({ latencyHint: 'interactive' });
    const compressor = this.ctx.createDynamicsCompressor(); compressor.threshold.value = -15; compressor.knee.value = 18; compressor.ratio.value = 4; compressor.attack.value = .008; compressor.release.value = .18; compressor.connect(this.ctx.destination);
    this.master = this.ctx.createGain(); this.master.gain.value = this.volume * .6; this.master.connect(compressor);
    this.hands = [this.ctx.createGain(), this.ctx.createGain()];
    this.hands.forEach((g, i) => { g.gain.value = this.muted[i] ? 0 : 1; g.connect(this.master); });
    const real = new Float32Array(20), imag = new Float32Array(20);
    for (let i = 1; i < imag.length; i++) imag[i] = (i % 2 ? 1 : .65) / Math.pow(i, 1.75);
    this.wave = this.ctx.createPeriodicWave(real, imag);
    this.ctx.addEventListener('statechange', () => {
      if (this.playing && ['suspended', 'interrupted', 'closed'].includes(this.ctx.state)) { this.pause(); this.signal('interrupted'); }
    });
  }
  async play() {
    if (this.playing || !this.notes.length) return;
    this.ensureAudio(); const gen = ++this.generation; await this.ctx.resume();
    if (gen !== this.generation) return;
    if (this.ctx.state !== 'running') throw new Error('音声を開始できませんでした。もう一度「再生」を押してください。');
    if (this.base >= this.end - .01 || (this.mode === 'ab' && this.base < this.a)) this.base = this.loopStart ?? 0;
    this.playing = true; this.anchor = this.ctx.currentTime + .04;
    this.prepareCycle(this.base, this.anchor); this.schedule();
    this.timer = setInterval(() => this.schedule(), 25);
    const frame = () => {
      if (!this.playing) return;
      if (this.loopStart === null && this.ctx.currentTime >= this.anchor + (this.duration - this.base) / this.rate) {
        this.pause(); this.base = this.duration; this.signal('ended'); this.signal('change'); return;
      }
      this.signal('tick'); this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame); this.signal('change');
  }
  prepareCycle(position, audioTime) {
    this.cyclePosition = position; this.cycleTime = audioTime; this.cursor = lowerBound(this.notes, position);
    for (let i = 0; i < this.cursor; i++) {
      const note = this.notes[i];
      if (note[0] + note[1] > position) this.sound(note, audioTime, (Math.min(note[0] + note[1], this.end) - position) / this.rate);
    }
  }
  schedule() {
    if (!this.playing || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime, horizon = now + .15;
    for (let guard = 0; guard < 2000; guard++) {
      const boundary = this.cycleTime + (this.end - this.cyclePosition) / this.rate;
      const n = this.notes[this.cursor];
      if (!n || n[0] >= this.end) {
        if (this.loopStart !== null && boundary <= horizon) { this.prepareCycle(this.loopStart, boundary); continue; }
        break;
      }
      const when = this.cycleTime + (n[0] - this.cyclePosition) / this.rate;
      if (when > horizon) break;
      const duration = (Math.min(n[0] + n[1], this.end) - n[0]) / this.rate;
      // Late events after a stalled tab are skipped instead of played as a burst.
      if (when + duration > now && when >= now - .08) this.sound(n, Math.max(now, when), Math.max(.005, duration - Math.max(0, now - when)));
      this.cursor++;
    }
  }
  sound(note, when, duration) {
    if (duration <= 0) return;
    const ctx = this.ctx, start = Math.max(ctx.currentTime, when), length = Math.max(.01, duration), end = start + length;
    const osc = ctx.createOscillator(), body = ctx.createOscillator(), gain = ctx.createGain(), bodyGain = ctx.createGain();
    const hz = 440 * Math.pow(2, (note[2] - 69) / 12), velocity = Math.pow(note[3] / 127, 1.35) * .22;
    osc.setPeriodicWave(this.wave); osc.frequency.value = hz; body.type = 'sine'; body.frequency.value = hz * 1.0004;
    osc.connect(gain); body.connect(bodyGain); gain.connect(this.hands[note[4] === 0 ? 0 : 1]); bodyGain.connect(this.hands[note[4] === 0 ? 0 : 1]);
    const decay = Math.max(.35, 2.7 - note[2] / 65), held = velocity * Math.exp(-length / decay);
    gain.gain.setValueAtTime(.0001, start); gain.gain.linearRampToValueAtTime(velocity, start + .006); gain.gain.exponentialRampToValueAtTime(Math.max(.0001, held), end); gain.gain.exponentialRampToValueAtTime(.0001, end + .10);
    bodyGain.gain.setValueAtTime(.0001, start); bodyGain.gain.linearRampToValueAtTime(velocity * .45, start + .009); bodyGain.gain.exponentialRampToValueAtTime(Math.max(.0001, held * .45), end); bodyGain.gain.exponentialRampToValueAtTime(.0001, end + .13);
    const voice = { osc, body, gain, bodyGain }; this.voices.add(voice);
    osc.onended = () => { this.voices.delete(voice); osc.disconnect(); body.disconnect(); gain.disconnect(); bodyGain.disconnect(); };
    osc.start(start); body.start(start); osc.stop(end + .14); body.stop(end + .14);
  }
  stopVoices() {
    for (const v of this.voices) {
      try { v.osc.stop(); v.body.stop(); v.gain.disconnect(); v.bodyGain.disconnect(); } catch {}
    }
    this.voices.clear();
  }
  pause() {
    if (this.playing) this.base = this.position;
    this.playing = false; this.generation++; clearInterval(this.timer); cancelAnimationFrame(this.raf); this.stopVoices(); this.signal('change');
  }
  reanchor(position) {
    this.base = clamp(position, 0, this.duration);
    if (this.playing) { this.stopVoices(); this.anchor = this.ctx.currentTime + .025; this.prepareCycle(this.base, this.anchor); this.schedule(); }
    this.signal('change');
  }
  seek(position) {
    let next = clamp(position, 0, this.duration);
    if (this.mode === 'ab' && (next < this.a || next >= this.b) && this.playing) next = this.a;
    this.reanchor(next);
  }
  setRate(rate) { const position = this.position; this.rate = clamp(rate, .5, 2); this.reanchor(position); }
  setLoop(mode, a = this.a, b = this.b) {
    const position = this.position; this.a = clamp(a, 0, Math.max(0, this.duration - .5)); this.b = clamp(b, this.a + .5, this.duration); this.mode = mode;
    this.reanchor(mode === 'ab' && this.playing && (position < this.a || position >= this.b) ? this.a : position);
  }
  setVolume(value) { this.volume = clamp(value, 0, 1); if (this.master) this.master.gain.setTargetAtTime(this.volume * .6, this.ctx.currentTime, .02); }
  mute(hand, value) { const i = hand === 'right' ? 0 : 1; this.muted[i] = value; if (this.hands) this.hands[i].gain.setTargetAtTime(value ? 0 : 1, this.ctx.currentTime, .015); }
}
