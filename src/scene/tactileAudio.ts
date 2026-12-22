/**
 * Procedural Web Audio Tactile Mechanical Keycap Synthesizer
 * Produces ultra-subtle, calm ceramic/wooden mechanical "thock" & soft release clicks
 * on pointer press/release with zero external audio files.
 */

export class TactileAudio {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (!this.noiseBuffer && this.ctx) {
      const sampleRate = this.ctx.sampleRate;
      const length = Math.floor(sampleRate * 0.045);
      const buffer = this.ctx.createBuffer(1, length, sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        const env = Math.exp(-i / (sampleRate * 0.008));
        data[i] = (Math.random() * 2 - 1) * env;
      }
      this.noiseBuffer = buffer;
    }
    return this.ctx;
  }

  /** Soft mechanical bottom-out thock on pointerdown */
  playPress(row: number, col: number): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const pitchOffset = (row * 5 + col) * 0.014;

    // 1. Muted ceramic body resonance (low woody thock)
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'sine';
    const baseFreq = 190 + pitchOffset * 120;
    osc.frequency.setValueAtTime(baseFreq * 1.45, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.62, now + 0.048);

    oscGain.gain.setValueAtTime(0.0001, now);
    oscGain.gain.linearRampToValueAtTime(0.065, now + 0.003);
    oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.062);

    osc.connect(oscGain);
    oscGain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.07);

    // 2. Soft filtered tactile transient
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1150 + pitchOffset * 380, now);
      filter.Q.setValueAtTime(1.6, now);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.032, now);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);

      src.connect(filter);
      filter.connect(nGain);
      nGain.connect(ctx.destination);
      src.start(now);
    }
  }

  /** Crisp, calm harmonic upstroke chime on release */
  playRelease(row: number, col: number, revealed: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    // Gentle pentatonic ceramic marimba harmonics (C5, D5, E5, G5, A5)
    const pentatonic = [523.25, 587.33, 659.25, 783.99, 880.0];
    const idx = (row + col) % pentatonic.length;
    const freq = pentatonic[idx] * (revealed ? 1.0 : 0.75);

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.992, now + 0.14);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(revealed ? 0.036 : 0.022, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + (revealed ? 0.16 : 0.09));

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(revealed ? 2100 : 1300, now);

    osc.connect(lp);
    lp.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  dispose(): void {
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.noiseBuffer = null;
  }
}
