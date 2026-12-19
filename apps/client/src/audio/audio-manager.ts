import type { CombatEvent, ElementType } from '@feporag/shared';

type MusicThemeId = 'courtyard' | 'meadow';

interface ThemePattern {
  stepSec: number;
  length: number;
  harp: ReadonlyArray<number | null>;
  celesta: ReadonlyArray<number | null>;
  bass: ReadonlyArray<number | null>;
}

interface WindowWithWebkitAudio extends Window {
  webkitAudioContext?: typeof AudioContext;
}

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Theme A — "Véspera sob as Lanternas" (Pátio das Lanternas)
 * Gentle 6/8 celesta & harp waltz in D major (48 eighth-note steps = 8 bars).
 */
const COURTYARD_THEME: ThemePattern = {
  stepSec: 0.34,
  length: 48,
  // Dmaj7 | Bm7 | Gmaj7 | A6-A7 | F#m7 | Bm7 | Em7 | A7sus4-A7
  harp: [
    50, 57, 62, 66, 69, 66,
    47, 54, 59, 62, 66, 62,
    43, 50, 55, 59, 62, 59,
    45, 52, 57, 61, 64, 67,
    42, 49, 54, 57, 61, 57,
    47, 54, 59, 62, 66, 62,
    52, 59, 64, 67, 71, 67,
    45, 52, 57, 62, 61, 57,
  ],
  celesta: [
    81, null, 78, 76, null, 74,
    78, null, null, 74, 76, 78,
    79, null, 78, 74, null, 71,
    73, null, 76, 79, null, null,
    81, null, 85, 81, null, 78,
    79, null, 78, 74, null, null,
    76, null, 79, 83, null, 79,
    76, null, 74, 73, null, null,
  ],
  bass: [
    38, null, null, null, null, null,
    35, null, null, null, null, null,
    43, null, null, null, null, null,
    45, null, null, null, null, null,
    42, null, null, null, null, null,
    35, null, null, null, null, null,
    40, null, null, null, null, null,
    45, null, null, null, null, null,
  ],
};

/**
 * Theme B — "Brisa nos Prados" (Prados de Dente-de-Leão)
 * Bright, rhythmic, adventurous 4/4 in G major (64 eighth-note steps = 8 bars).
 */
const MEADOW_THEME: ThemePattern = {
  stepSec: 0.245,
  length: 64,
  // G | D/F# | Em7 | Cmaj7 | G | Bm7 | Cmaj7 | D7
  harp: [
    55, null, 59, 62, 55, 59, 67, 62,
    54, null, 57, 62, 54, 57, 66, 62,
    52, null, 55, 59, 52, 55, 64, 59,
    48, null, 52, 55, 59, 55, 60, 55,
    55, null, 59, 62, 55, 59, 67, 62,
    47, null, 54, 59, 50, 54, 62, 59,
    48, null, 55, 59, 60, 55, 64, 59,
    50, null, 57, 60, 62, 57, 66, 62,
  ],
  celesta: [
    74, 79, null, 81, 83, null, 81, 79,
    78, null, 74, 76, 78, null, null, null,
    76, 79, null, 83, 81, null, 79, 76,
    74, null, 72, 74, 76, null, null, null,
    79, 83, null, 86, 83, null, 81, 79,
    78, null, 81, 78, 74, null, 71, null,
    72, 76, null, 79, 83, null, 81, 79,
    81, null, 78, 74, 76, null, null, null,
  ],
  bass: [
    43, null, null, 43, 47, null, 50, null,
    42, null, null, 42, 45, null, 50, null,
    40, null, null, 40, 47, null, 52, null,
    36, null, null, 36, 43, null, 48, null,
    43, null, null, 43, 47, null, 50, null,
    35, null, null, 35, 42, null, 47, null,
    36, null, null, 36, 43, null, 48, null,
    38, null, null, 38, 45, null, 50, null,
  ],
};

function resolveThemeForMap(mapId: string): MusicThemeId {
  return mapId === 'patio_das_lanternas' ? 'courtyard' : 'meadow';
}

export class AudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private reverbInput: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private muted = false;
  private unlocked = false;
  private disposed = false;

  private activeMapId: string | null = null;
  private activeTheme: MusicThemeId = 'courtyard';
  private stepIndex = 0;
  private nextStepTime = 0;
  private schedulerTimer: number | null = null;

  private readonly lastSfxTimes = new Map<string, number>();

  /**
   * Unlocks Web Audio on the first user gesture and starts the active map BGM.
   */
  unlock(): void {
    if (this.disposed) return;

    const ctx = this.ensureContext();
    if (!ctx) return;

    this.unlocked = true;
    if (ctx.state === 'suspended') {
      void ctx.resume().then(() => {
        if (!this.disposed) {
          this.applyMasterGain();
          this.startScheduler();
        }
      });
    } else {
      this.applyMasterGain();
      this.startScheduler();
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.disposed) return;
    this.applyMasterGain();
    if (!muted && this.unlocked) {
      this.startScheduler();
    }
  }

  onMapChange(mapId: string): void {
    if (this.disposed) return;
    const previousMapId = this.activeMapId;
    this.activeMapId = mapId;

    const nextTheme = resolveThemeForMap(mapId);
    const themeChanged = previousMapId !== null && nextTheme !== this.activeTheme;
    this.activeTheme = nextTheme;

    if (previousMapId !== null && previousMapId !== mapId) {
      this.stepIndex = 0;
      if (this.ctx && this.musicGain && !this.muted && this.unlocked) {
        const now = this.ctx.currentTime;
        this.nextStepTime = now + 0.16;
        // Soft cross-dip when transitioning between themes
        if (themeChanged) {
          this.musicGain.gain.cancelScheduledValues(now);
          this.musicGain.gain.setTargetAtTime(0.04, now, 0.05);
          this.musicGain.gain.setTargetAtTime(0.24, now + 0.18, 0.14);
        }
        this.playMapTransitionChime(now);
      }
    }

    if (this.unlocked) {
      this.startScheduler();
    }
  }

  onCombatEvents(events: CombatEvent[]): void {
    if (this.disposed || this.muted || !this.unlocked || events.length === 0) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;

    const nowMs = performance.now();
    const t = ctx.currentTime;

    for (const ev of events) {
      switch (ev.type) {
        case 'damage': {
          if (ev.comboName) {
            if (this.canTriggerSfx('combo', nowMs, 110)) {
              this.playComboExplosion(t, ev.element);
            }
          } else if (ev.isCrit) {
            if (this.canTriggerSfx('crit', nowMs, 75)) {
              this.playElementalHit(t, ev.element, true);
            }
          } else if (this.canTriggerSfx('damage', nowMs, 60)) {
            this.playElementalHit(t, ev.element, false);
          }
          break;
        }
        case 'heal': {
          if (this.canTriggerSfx('heal', nowMs, 160)) {
            this.playHealChime(t);
          }
          break;
        }
        case 'loot_gained': {
          if (ev.isSeal) {
            if (this.canTriggerSfx('seal_drop', nowMs, 250)) {
              this.playSealDropFanfare(t);
            }
          } else if (this.canTriggerSfx('loot', nowMs, 120)) {
            this.playItemDropSparkle(t);
          }
          break;
        }
        case 'level_up': {
          if (this.canTriggerSfx('level_up', nowMs, 400)) {
            this.playLevelUpChord(t);
          }
          break;
        }
        case 'status_applied': {
          if (ev.statusId === 'shielded' || ev.statusId === 'sanctuary') {
            if (this.canTriggerSfx('buff_status', nowMs, 220)) {
              this.playShieldAuraChime(t);
            }
          }
          break;
        }
        case 'system_log':
          break;
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.schedulerTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }

    if (this.ctx) {
      const ctxToClose = this.ctx;
      this.ctx = null;
      this.masterGain = null;
      this.musicGain = null;
      this.sfxGain = null;
      this.reverbInput = null;
      this.noiseBuffer = null;
      void ctxToClose.close().catch(() => {
        // Ignore close errors if context was already closed
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Audio Graph & Scheduling Internals
  // ---------------------------------------------------------------------------

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined') return null;

    const AudioCtxCtor =
      window.AudioContext ?? (window as WindowWithWebkitAudio).webkitAudioContext;
    if (!AudioCtxCtor) return null;

    try {
      const ctx = new AudioCtxCtor();
      const masterGain = ctx.createGain();
      masterGain.gain.value = this.muted ? 0.0001 : 0.72;
      masterGain.connect(ctx.destination);

      const musicGain = ctx.createGain();
      musicGain.gain.value = 0.24;
      musicGain.connect(masterGain);

      const sfxGain = ctx.createGain();
      sfxGain.gain.value = 0.48;
      sfxGain.connect(masterGain);

      // Warm courtyard shimmer delay (lightweight procedural reverb)
      const reverbInput = ctx.createGain();
      reverbInput.gain.value = 0.34;

      const delay = ctx.createDelay(1.0);
      delay.delayTime.value = 0.27;

      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 2500;

      const feedback = ctx.createGain();
      feedback.gain.value = 0.28;

      const wetGain = ctx.createGain();
      wetGain.gain.value = 0.32;

      reverbInput.connect(delay);
      delay.connect(lowpass);
      lowpass.connect(feedback);
      feedback.connect(delay);
      lowpass.connect(wetGain);
      wetGain.connect(masterGain);

      this.ctx = ctx;
      this.masterGain = masterGain;
      this.musicGain = musicGain;
      this.sfxGain = sfxGain;
      this.reverbInput = reverbInput;
      this.noiseBuffer = this.createNoiseBuffer(ctx);
      return ctx;
    } catch {
      return null;
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * 1.2);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      channel[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private applyMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const target = this.muted ? 0.0001 : 0.72;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(target, now, 0.035);
  }

  private startScheduler(): void {
    if (this.disposed || this.schedulerTimer !== null || typeof window === 'undefined') return;
    if (!this.ctx) return;

    this.nextStepTime = Math.max(this.nextStepTime, this.ctx.currentTime + 0.06);
    this.schedulerTimer = window.setInterval(() => {
      this.scheduleMusicAhead();
    }, 95);
    this.scheduleMusicAhead();
  }

  private scheduleMusicAhead(): void {
    if (this.disposed || this.muted || !this.ctx || this.ctx.state !== 'running') return;

    const pattern = this.activeTheme === 'courtyard' ? COURTYARD_THEME : MEADOW_THEME;
    const lookaheadSec = 0.24;

    // Catch up cleanly if the browser tab was backgrounded
    if (this.nextStepTime < this.ctx.currentTime - 0.5) {
      this.nextStepTime = this.ctx.currentTime + 0.05;
    }

    while (this.nextStepTime < this.ctx.currentTime + lookaheadSec) {
      const idx = this.stepIndex % pattern.length;
      const harpNote = pattern.harp[idx];
      const celestaNote = pattern.celesta[idx];
      const bassNote = pattern.bass[idx];

      if (harpNote !== null && harpNote !== undefined) {
        this.playHarpVoice(
          this.nextStepTime,
          midiToHz(harpNote),
          this.activeTheme === 'courtyard' ? 0.14 : 0.12,
          this.activeTheme === 'courtyard' ? 1.15 : 0.65,
        );
      }

      if (celestaNote !== null && celestaNote !== undefined) {
        this.playCelestaVoice(
          this.nextStepTime,
          midiToHz(celestaNote),
          this.activeTheme === 'courtyard' ? 0.16 : 0.145,
          this.activeTheme === 'courtyard' ? 1.45 : 0.85,
        );
      }

      if (bassNote !== null && bassNote !== undefined) {
        this.playWarmBassVoice(
          this.nextStepTime,
          midiToHz(bassNote),
          this.activeTheme === 'courtyard' ? 0.12 : 0.14,
          this.activeTheme === 'courtyard' ? 1.85 : 0.45,
        );
      }

      this.nextStepTime += pattern.stepSec;
      this.stepIndex = (this.stepIndex + 1) % pattern.length;
    }
  }

  private canTriggerSfx(key: string, nowMs: number, minGapMs: number): boolean {
    const prev = this.lastSfxTimes.get(key) ?? -Infinity;
    if (nowMs - prev < minGapMs) return false;
    this.lastSfxTimes.set(key, nowMs);
    return true;
  }

  // ---------------------------------------------------------------------------
  // Musical Voices (Celesta, Harp, Warm Bass)
  // ---------------------------------------------------------------------------

  private playCelestaVoice(startTime: number, freq: number, peak: number, duration: number): void {
    const ctx = this.ctx;
    const out = this.musicGain;
    if (!ctx || !out) return;

    // Fundamental sine + crystalline 2x/3x overtone bell shimmer
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();
    const overtoneGain = ctx.createGain();

    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(freq, startTime);

    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2.002, startTime);

    overtoneGain.gain.setValueAtTime(0.18, startTime);
    overtoneGain.gain.exponentialRampToValueAtTime(0.001, startTime + duration * 0.45);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peak, startTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc1.connect(gain);
    osc2.connect(overtoneGain);
    overtoneGain.connect(gain);

    gain.connect(out);
    if (this.reverbInput) {
      gain.connect(this.reverbInput);
    }

    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + duration + 0.03);
    osc2.stop(startTime + duration + 0.03);
  }

  private playHarpVoice(startTime: number, freq: number, peak: number, duration: number): void {
    const ctx = this.ctx;
    const out = this.musicGain;
    if (!ctx || !out) return;

    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, startTime);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(4800, freq * 5), startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(320, freq * 1.4), startTime + duration);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peak, startTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    if (this.reverbInput) {
      gain.connect(this.reverbInput);
    }

    osc.start(startTime);
    osc.stop(startTime + duration + 0.03);
  }

  private playWarmBassVoice(startTime: number, freq: number, peak: number, duration: number): void {
    const ctx = this.ctx;
    const out = this.musicGain;
    if (!ctx || !out) return;

    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, startTime);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peak, startTime + 0.035);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(out);

    osc.start(startTime);
    osc.stop(startTime + duration + 0.03);
  }

  // ---------------------------------------------------------------------------
  // Synthetic Combat & Progression SFX
  // ---------------------------------------------------------------------------

  private playElementalHit(startTime: number, element: ElementType, isCrit: boolean): void {
    const ctx = this.ctx;
    const out = this.sfxGain;
    if (!ctx || !out) return;

    const gainScale = isCrit ? 1.15 : 0.85;

    switch (element) {
      case 'ice': {
        this.playSfxTone(startTime, 1380, 920, 'sine', 0.14 * gainScale, 0.14);
        this.playSfxTone(startTime + 0.015, 2240, 1780, 'triangle', 0.11 * gainScale, 0.16);
        this.playNoiseBurst(startTime, 2800, 'highpass', 0.09 * gainScale, 0.08);
        break;
      }
      case 'lightning': {
        this.playSfxTone(startTime, 1560, 290, 'sawtooth', 0.12 * gainScale, 0.13);
        this.playNoiseBurst(startTime, 2200, 'bandpass', 0.14 * gainScale, 0.09);
        break;
      }
      case 'fire': {
        this.playSfxTone(startTime, 210, 68, 'triangle', 0.2 * gainScale, 0.18);
        this.playNoiseBurst(startTime, 650, 'bandpass', 0.18 * gainScale, 0.17);
        break;
      }
      case 'earth': {
        this.playSfxTone(startTime, 145, 48, 'triangle', 0.24 * gainScale, 0.2);
        this.playNoiseBurst(startTime, 320, 'lowpass', 0.16 * gainScale, 0.14);
        break;
      }
      case 'light': {
        this.playSfxTone(startTime, 987, 1318, 'sine', 0.14 * gainScale, 0.18);
        this.playSfxTone(startTime + 0.01, 1975, 1975, 'sine', 0.08 * gainScale, 0.2);
        break;
      }
      case 'shadow': {
        this.playSfxTone(startTime, 310, 175, 'sawtooth', 0.11 * gainScale, 0.2);
        this.playSfxTone(startTime, 328, 185, 'triangle', 0.1 * gainScale, 0.2);
        break;
      }
      case 'neutral': {
        this.playSfxTone(startTime, 640, 380, 'triangle', 0.14 * gainScale, 0.12);
        break;
      }
    }

    if (isCrit) {
      // Crisp crystalline crit ping
      this.playSfxTone(startTime + 0.03, 1760, 2349, 'sine', 0.16, 0.22, true);
    }
  }

  private playComboExplosion(startTime: number, element: ElementType): void {
    this.playElementalHit(startTime, element, true);
    // Radiant harmonic resonance chord for elemental combos (Sobrecarga / Choque Térmico / etc.)
    const notes = [69, 76, 81, 88]; // A4, E5, A5, E6
    notes.forEach((midi, idx) => {
      const t = startTime + idx * 0.028;
      this.playSfxTone(t, midiToHz(midi), midiToHz(midi + 1), 'sine', 0.14, 0.34, true);
    });
  }

  private playHealChime(startTime: number): void {
    const arp = [72, 76, 79, 84]; // C5 E5 G5 C6
    arp.forEach((midi, idx) => {
      const t = startTime + idx * 0.055;
      this.playSfxTone(t, midiToHz(midi), midiToHz(midi), 'sine', 0.13, 0.42, true);
    });
  }

  private playShieldAuraChime(startTime: number): void {
    this.playSfxTone(startTime, midiToHz(64), midiToHz(71), 'sine', 0.11, 0.32, true);
    this.playSfxTone(startTime + 0.04, midiToHz(76), midiToHz(76), 'triangle', 0.08, 0.36, true);
  }

  private playItemDropSparkle(startTime: number): void {
    this.playSfxTone(startTime, midiToHz(81), midiToHz(81), 'sine', 0.12, 0.18, true);
    this.playSfxTone(startTime + 0.065, midiToHz(88), midiToHz(88), 'sine', 0.14, 0.28, true);
  }

  private playSealDropFanfare(startTime: number): void {
    // Unforgettable RO-inspired rare Seal drop sparkle glissando
    const notes = [74, 78, 81, 86, 90, 93]; // D5 F#5 A5 D6 F#6 A6
    notes.forEach((midi, idx) => {
      const t = startTime + idx * 0.055;
      this.playSfxTone(t, midiToHz(midi), midiToHz(midi), 'sine', 0.16, 0.65, true);
      this.playSfxTone(t, midiToHz(midi + 12), midiToHz(midi + 12), 'sine', 0.06, 0.45, true);
    });
  }

  private playLevelUpChord(startTime: number): void {
    // Classic bright Level Up flourish + sustained Cmaj9 angelic chime chord
    const flourish = [72, 76, 79, 83, 84, 88, 91];
    flourish.forEach((midi, idx) => {
      const t = startTime + idx * 0.055;
      this.playSfxTone(t, midiToHz(midi), midiToHz(midi), 'sine', 0.15, 0.55, true);
    });

    const chordTime = startTime + 0.36;
    const chord = [60, 67, 72, 74, 76, 79, 84]; // C4 G4 C5 D5 E5 G5 C6
    for (const midi of chord) {
      this.playSfxTone(chordTime, midiToHz(midi), midiToHz(midi), 'triangle', 0.085, 1.35, true);
      this.playSfxTone(chordTime, midiToHz(midi), midiToHz(midi), 'sine', 0.09, 1.5, true);
    }
  }

  private playMapTransitionChime(startTime: number): void {
    this.playSfxTone(startTime, midiToHz(74), midiToHz(74), 'sine', 0.1, 0.5, true);
    this.playSfxTone(startTime + 0.09, midiToHz(81), midiToHz(81), 'sine', 0.11, 0.65, true);
  }

  private playSfxTone(
    startTime: number,
    startFreq: number,
    endFreq: number,
    type: OscillatorType,
    peakGain: number,
    duration: number,
    sendReverb = false,
  ): void {
    const ctx = this.ctx;
    const out = this.sfxGain;
    if (!ctx || !out) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, startFreq), startTime);
    if (endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);
    }

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(out);
    if (sendReverb && this.reverbInput) {
      gain.connect(this.reverbInput);
    }

    osc.start(startTime);
    osc.stop(startTime + duration + 0.03);
  }

  private playNoiseBurst(
    startTime: number,
    centerFreq: number,
    filterType: BiquadFilterType,
    peakGain: number,
    duration: number,
  ): void {
    const ctx = this.ctx;
    const out = this.sfxGain;
    if (!ctx || !out || !this.noiseBuffer) return;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(centerFreq, startTime);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(out);

    src.start(startTime);
    src.stop(startTime + duration + 0.02);
  }
}
