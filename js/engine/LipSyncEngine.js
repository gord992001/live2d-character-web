/**
 * LipSyncEngine.js
 * Supports both real-time Web Audio API Microphone Lip Sync (vowel estimation
 * from low/mid/high frequency energy) and a built-in synthetic voice demo loop
 * so anyone can test responsive lip-sync without needing a microphone.
 */

export class LipSyncEngine {
  constructor() {
    this.mode = 'off'; // 'off' | 'mic' | 'demo'
    this.active = false;
    this.openY = 0;
    this.vowel = 'smile';
    this.level = 0;

    this.audioCtx = null;
    this.analyser = null;
    this.stream = null;
    this.freqData = null;

    this.demoTime = 0;
  }

  async toggleMic() {
    if (this.mode === 'mic') {
      this.stop();
      return { active: false, mode: 'off' };
    }
    this.stop();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('瀏覽器不支援麥克風 API，可改用「語音對嘴展示」測試。');
    }

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const audioCtx = new AudioCtx();
    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.6;
    source.connect(analyser);

    this.stream = stream;
    this.audioCtx = audioCtx;
    this.analyser = analyser;
    this.freqData = new Uint8Array(analyser.frequencyBinCount);
    this.mode = 'mic';
    this.active = true;
    return { active: true, mode: 'mic' };
  }

  toggleDemo() {
    if (this.mode === 'demo') {
      this.stop();
      return { active: false, mode: 'off' };
    }
    this.stop();
    this.mode = 'demo';
    this.active = true;
    this.demoTime = 0;
    return { active: true, mode: 'demo' };
  }

  stop() {
    if (this.stream) {
      for (const t of this.stream.getTracks()) t.stop();
      this.stream = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.analyser = null;
    this.freqData = null;
    this.mode = 'off';
    this.active = false;
    this.openY = 0;
    this.level = 0;
    this.vowel = 'smile';
  }

  update(dt) {
    if (!this.active) {
      this.openY = 0;
      this.level = 0;
      return;
    }

    if (this.mode === 'demo') {
      this.demoTime += dt;
      // Natural syllable cadence with pauses
      const phrasePos = this.demoTime % 3.6;
      if (phrasePos > 2.85) {
        // Brief pause between phrases
        this.level = 0;
        this.openY += (0 - this.openY) * Math.min(1, dt * 16);
        this.vowel = 'smile';
        return;
      }

      const syllable = Math.abs(Math.sin(this.demoTime * 8.4)) * (0.55 + 0.45 * Math.sin(this.demoTime * 3.1 + 0.6));
      const target = syllable > 0.14 ? Math.min(1, syllable * 1.15) : 0;
      this.openY += (target - this.openY) * Math.min(1, dt * 20);
      this.level = this.openY;

      const idx = Math.floor(this.demoTime * 4.8) % 5;
      if (this.openY < 0.1) {
        this.vowel = 'smile';
      } else {
        const vowels = ['a', 'e', 'o', 'u', 'a'];
        this.vowel = vowels[idx];
      }
      return;
    }

    if (this.mode === 'mic' && this.analyser && this.freqData) {
      this.analyser.getByteFrequencyData(this.freqData);
      const bins = this.freqData;

      // Split spectrum into low (formant 1), mid (formant 2), high
      let low = 0, mid = 0, high = 0;
      for (let i = 2; i < 12; i++) low += bins[i];
      for (let i = 12; i < 36; i++) mid += bins[i];
      for (let i = 36; i < 72; i++) high += bins[i];
      low /= 10 * 255;
      mid /= 24 * 255;
      high /= 36 * 255;

      const energy = low * 0.55 + mid * 0.35 + high * 0.10;
      const gated = Math.max(0, (energy - 0.05) * 3.2);
      const target = Math.min(1, gated);
      this.openY += (target - this.openY) * Math.min(1, dt * 22);
      this.level = this.openY;

      if (this.openY < 0.08) {
        this.vowel = 'smile';
      } else if (this.openY > 0.62 && mid > low * 0.65) {
        this.vowel = 'laugh';
      } else if (mid > low * 0.85) {
        this.vowel = 'e';
      } else if (low > mid * 1.45 && this.openY < 0.42) {
        this.vowel = 'u';
      } else if (low > mid * 1.25) {
        this.vowel = 'o';
      } else {
        this.vowel = 'a';
      }
    }
  }
}
