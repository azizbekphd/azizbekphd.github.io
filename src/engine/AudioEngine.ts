export const AUDIO_STORAGE_KEY = 'maze.audio.v1';

const MASTER_GAIN_NOMINAL = 0.55;
const NOISE_DURATION_S = 2.0;
const D_LYDIAN_HZ = [587.3, 740.0, 880.0, 1174.7] as const;
const FINAL_KEY_ARP_HZ = [587.3, 880.0, 1174.7, 1480.0] as const;
const PORTAL_UNLOCK_CHORD_HZ = [293.7, 587.3, 880.0] as const;

export interface AudioStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ContinuousAudioState {
  speed: number;
  grounded: boolean;
  onCryo: boolean;
  onBoost: boolean;
  fallIntensity: number;
  active: boolean;
}

export interface AudioParamLike {
  value: number;
  setValueAtTime(value: number, startTime: number): AudioParamLike | void;
  linearRampToValueAtTime(value: number, endTime: number): AudioParamLike | void;
  exponentialRampToValueAtTime(value: number, endTime: number): AudioParamLike | void;
  setTargetAtTime(target: number, startTime: number, timeConstant: number): AudioParamLike | void;
}

export interface AudioNodeLike {
  connect(destination: AudioNodeLike): AudioNodeLike | void;
  disconnect(): void;
}

export interface GainNodeLike extends AudioNodeLike {
  readonly gain: AudioParamLike;
}

export interface BiquadFilterNodeLike extends AudioNodeLike {
  type: BiquadFilterType;
  readonly frequency: AudioParamLike;
  readonly Q: AudioParamLike;
}

export interface OscillatorNodeLike extends AudioNodeLike {
  type: OscillatorType;
  readonly frequency: AudioParamLike;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  getChannelData(channel: number): Float32Array;
}

export interface AudioBufferSourceNodeLike extends AudioNodeLike {
  buffer: AudioBufferLike | null;
  loop: boolean;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface DynamicsCompressorNodeLike extends AudioNodeLike {
  readonly threshold: AudioParamLike;
  readonly knee: AudioParamLike;
  readonly ratio: AudioParamLike;
  readonly attack: AudioParamLike;
  readonly release: AudioParamLike;
}

export interface AudioContextLike {
  readonly state: AudioContextState;
  readonly currentTime: number;
  readonly sampleRate: number;
  readonly destination: AudioNodeLike;
  createGain(): GainNodeLike;
  createBiquadFilter(): BiquadFilterNodeLike;
  createOscillator(): OscillatorNodeLike;
  createBufferSource(): AudioBufferSourceNodeLike;
  createDynamicsCompressor(): DynamicsCompressorNodeLike;
  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBufferLike;
  resume(): Promise<void> | void;
  close(): Promise<void> | void;
}

export interface AudioEngineOptions {
  storage?: AudioStorageLike | null;
  createContext?: () => AudioContextLike | null;
  now?: () => number;
  isDocumentVisible?: () => boolean;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function getDefaultStorage(): AudioStorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function getDefaultCreateContext(): (() => AudioContextLike | null) {
  return () => {
    if (typeof window === 'undefined') return null;
    const win = window as unknown as {
      AudioContext?: new () => AudioContextLike;
      webkitAudioContext?: new () => AudioContextLike;
    };
    const Ctor = win.AudioContext ?? win.webkitAudioContext;
    if (!Ctor) return null;
    try {
      return new Ctor();
    } catch {
      return null;
    }
  };
}

function getDefaultNow(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function getDefaultDocumentVisible(): boolean {
  if (typeof document === 'undefined') return true;
  return document.visibilityState !== 'hidden';
}

function readMutedFlag(storage: AudioStorageLike | null): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem(AUDIO_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed === 'object' && parsed !== null && 'muted' in parsed) {
      return (parsed as { muted?: unknown }).muted === true;
    }
    return false;
  } catch {
    return false;
  }
}

function writeMutedFlag(storage: AudioStorageLike | null, muted: boolean): void {
  if (!storage) return;
  try {
    storage.setItem(AUDIO_STORAGE_KEY, JSON.stringify({ muted }));
  } catch {
    // Ignore storage quota/privacy failures
  }
}

function fillNoiseBuffers(
  whiteData: Float32Array,
  pinkData: Float32Array,
): void {
  let seed = 0x51a7c3d9;
  const nextRand = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x80000000 - 1;
  };

  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;

  for (let i = 0; i < whiteData.length; i++) {
    const white = nextRand();
    whiteData[i] = white * 0.7;

    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.14;
    b6 = white * 0.115926;
    pinkData[i] = clamp(pink, -1, 1);
  }
}

export class AudioEngine {
  private readonly storage: AudioStorageLike | null;
  private readonly createContext: () => AudioContextLike | null;
  private readonly nowFn: () => number;
  private readonly isVisibleFn: () => boolean;
  private readonly lastByKey = new Map<string, number>();

  private ctx: AudioContextLike | null = null;
  private masterGain: GainNodeLike | null = null;
  private compressor: DynamicsCompressorNodeLike | null = null;
  private whiteNoiseBuffer: AudioBufferLike | null = null;
  private pinkNoiseBuffer: AudioBufferLike | null = null;

  private rollSource: AudioBufferSourceNodeLike | null = null;
  private rollFilter: BiquadFilterNodeLike | null = null;
  private rollGain: GainNodeLike | null = null;

  private rollToneOsc: OscillatorNodeLike | null = null;
  private rollToneGain: GainNodeLike | null = null;

  private rushSource: AudioBufferSourceNodeLike | null = null;
  private rushFilter: BiquadFilterNodeLike | null = null;
  private rushGain: GainNodeLike | null = null;

  private initialized = false;
  private muted: boolean;
  private paused = false;
  private disposed = false;
  private wasOnBoost = false;

  constructor(options: AudioEngineOptions = {}) {
    this.storage = options.storage !== undefined ? options.storage : getDefaultStorage();
    this.createContext = options.createContext ?? getDefaultCreateContext();
    this.nowFn = options.now ?? getDefaultNow;
    this.isVisibleFn = options.isDocumentVisible ?? getDefaultDocumentVisible;
    this.muted = readMutedFlag(this.storage);
  }

  private canPlay(): boolean {
    return (
      this.initialized &&
      this.ctx !== null &&
      this.masterGain !== null &&
      !this.muted &&
      !this.paused &&
      !this.disposed &&
      this.isVisibleFn()
    );
  }

  private checkCooldown(key: string, cooldownMs: number): boolean {
    const now = this.nowFn();
    const prev = this.lastByKey.get(key);
    if (prev !== undefined && now - prev < cooldownMs) {
      return false;
    }
    this.lastByKey.set(key, now);
    return true;
  }

  private resumeContext(): void {
    if (!this.ctx || this.ctx.state !== 'suspended') return;
    try {
      const p = this.ctx.resume();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {});
      }
    } catch {
      // Ignore autoplay rejection until next user gesture
    }
  }

  unlock(): void {
    if (this.disposed || this.muted) return;

    if (!this.initialized) {
      const ctx = this.createContext();
      if (!ctx) return;

      this.ctx = ctx;
      const master = ctx.createGain();
      const compressor = ctx.createDynamicsCompressor();
      const now = ctx.currentTime;

      compressor.threshold.setValueAtTime(-12, now);
      compressor.knee.setValueAtTime(12, now);
      compressor.ratio.setValueAtTime(6, now);
      compressor.attack.setValueAtTime(0.003, now);
      compressor.release.setValueAtTime(0.12, now);

      master.gain.setValueAtTime(this.paused ? 0 : MASTER_GAIN_NOMINAL, now);
      master.connect(compressor);
      compressor.connect(ctx.destination);

      const length = Math.max(256, Math.floor(ctx.sampleRate * NOISE_DURATION_S));
      const whiteBuf = ctx.createBuffer(1, length, ctx.sampleRate);
      const pinkBuf = ctx.createBuffer(1, length, ctx.sampleRate);
      fillNoiseBuffers(whiteBuf.getChannelData(0), pinkBuf.getChannelData(0));

      const rollSource = ctx.createBufferSource();
      rollSource.buffer = pinkBuf;
      rollSource.loop = true;
      const rollFilter = ctx.createBiquadFilter();
      rollFilter.type = 'bandpass';
      rollFilter.frequency.setValueAtTime(180, now);
      rollFilter.Q.setValueAtTime(1.8, now);
      const rollGain = ctx.createGain();
      rollGain.gain.setValueAtTime(0, now);
      rollSource.connect(rollFilter);
      rollFilter.connect(rollGain);
      rollGain.connect(master);
      rollSource.start(now);

      const rollToneOsc = ctx.createOscillator();
      rollToneOsc.type = 'sine';
      rollToneOsc.frequency.setValueAtTime(95, now);
      const rollToneGain = ctx.createGain();
      rollToneGain.gain.setValueAtTime(0, now);
      rollToneOsc.connect(rollToneGain);
      rollToneGain.connect(master);
      rollToneOsc.start(now);

      const rushSource = ctx.createBufferSource();
      rushSource.buffer = whiteBuf;
      rushSource.loop = true;
      const rushFilter = ctx.createBiquadFilter();
      rushFilter.type = 'bandpass';
      rushFilter.frequency.setValueAtTime(380, now);
      rushFilter.Q.setValueAtTime(1.4, now);
      const rushGain = ctx.createGain();
      rushGain.gain.setValueAtTime(0, now);
      rushSource.connect(rushFilter);
      rushFilter.connect(rushGain);
      rushGain.connect(master);
      rushSource.start(now);

      this.masterGain = master;
      this.compressor = compressor;
      this.whiteNoiseBuffer = whiteBuf;
      this.pinkNoiseBuffer = pinkBuf;
      this.rollSource = rollSource;
      this.rollFilter = rollFilter;
      this.rollGain = rollGain;
      this.rollToneOsc = rollToneOsc;
      this.rollToneGain = rollToneGain;
      this.rushSource = rushSource;
      this.rushFilter = rushFilter;
      this.rushGain = rushGain;
      this.initialized = true;
    }

    this.resumeContext();
    if (this.ctx && this.masterGain && !this.paused && !this.muted) {
      this.masterGain.gain.setTargetAtTime(MASTER_GAIN_NOMINAL, this.ctx.currentTime, 0.03);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    writeMutedFlag(this.storage, muted);
    if (!muted) {
      this.unlock();
      return;
    }
    this.wasOnBoost = false;
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.setTargetAtTime(0, now, 0.02);
      this.silenceContinuous(now, 0.02);
    }
  }

  toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    if (paused) {
      this.wasOnBoost = false;
      this.masterGain.gain.setTargetAtTime(0, now, 0.02);
      this.silenceContinuous(now, 0.02);
    } else if (!this.muted) {
      this.resumeContext();
      this.masterGain.gain.setTargetAtTime(MASTER_GAIN_NOMINAL, now, 0.04);
    }
  }

  private silenceContinuous(now: number, tau: number): void {
    this.rollGain?.gain.setTargetAtTime(0, now, tau);
    this.rollToneGain?.gain.setTargetAtTime(0, now, tau);
    this.rushGain?.gain.setTargetAtTime(0, now, tau);
  }

  updateContinuous(state: Readonly<ContinuousAudioState>): void {
    if (
      !this.canPlay() ||
      !this.ctx ||
      !this.rollFilter ||
      !this.rollGain ||
      !this.rollToneOsc ||
      !this.rollToneGain ||
      !this.rushFilter ||
      !this.rushGain
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    if (!state.active) {
      this.silenceContinuous(now, 0.04);
      this.wasOnBoost = false;
      return;
    }

    const speedNorm = clamp((state.speed - 0.15) / 8.5, 0, 1);
    if (state.grounded && speedNorm > 0) {
      if (state.onCryo) {
        this.rollFilter.frequency.setTargetAtTime(520 + speedNorm * 1850, now, 0.04);
        this.rollFilter.Q.setTargetAtTime(4.2, now, 0.04);
        this.rollGain.gain.setTargetAtTime(speedNorm * 0.12, now, 0.04);
        this.rollToneOsc.frequency.setTargetAtTime(260 + speedNorm * 320, now, 0.04);
        this.rollToneGain.gain.setTargetAtTime(speedNorm * 0.015, now, 0.04);
      } else {
        this.rollFilter.frequency.setTargetAtTime(170 + speedNorm * 720, now, 0.04);
        this.rollFilter.Q.setTargetAtTime(1.8, now, 0.04);
        this.rollGain.gain.setTargetAtTime(speedNorm * 0.15, now, 0.04);
        this.rollToneOsc.frequency.setTargetAtTime(88 + speedNorm * 140, now, 0.04);
        this.rollToneGain.gain.setTargetAtTime(speedNorm * 0.022, now, 0.04);
      }
    } else {
      this.rollGain.gain.setTargetAtTime(0, now, 0.05);
      this.rollToneGain.gain.setTargetAtTime(0, now, 0.05);
    }

    const groundedBoost = state.grounded && state.onBoost;
    if (groundedBoost && !this.wasOnBoost) {
      this.playBoostStart();
    }
    this.wasOnBoost = groundedBoost;

    const fallRush = clamp(state.fallIntensity, 0, 1);
    if (groundedBoost) {
      this.rushFilter.frequency.setTargetAtTime(460 + speedNorm * 950, now, 0.05);
      this.rushGain.gain.setTargetAtTime(0.13, now, 0.05);
    } else if (fallRush > 0.02) {
      this.rushFilter.frequency.setTargetAtTime(240 + fallRush * 680, now, 0.06);
      this.rushGain.gain.setTargetAtTime(fallRush * 0.16, now, 0.06);
    } else {
      this.rushGain.gain.setTargetAtTime(0, now, 0.06);
    }
  }

  private playTone(
    type: OscillatorType,
    startFreq: number,
    endFreq: number,
    startTime: number,
    durationS: number,
    peakGain: number,
    filter?: { type: BiquadFilterType; startFreq: number; endFreq?: number; q?: number },
  ): void {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master) return;

    const osc = ctx.createOscillator();
    osc.type = type;
    const safeStart = Math.max(20, startFreq);
    const safeEnd = Math.max(20, endFreq);
    osc.frequency.setValueAtTime(safeStart, startTime);
    if (safeEnd !== safeStart) {
      osc.frequency.exponentialRampToValueAtTime(safeEnd, startTime + durationS);
    }

    const gain = ctx.createGain();
    const attackS = Math.min(0.012, durationS * 0.25);
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, peakGain), startTime + attackS);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationS);

    if (filter) {
      const f = ctx.createBiquadFilter();
      f.type = filter.type;
      f.frequency.setValueAtTime(Math.max(40, filter.startFreq), startTime);
      if (filter.endFreq !== undefined) {
        f.frequency.exponentialRampToValueAtTime(Math.max(40, filter.endFreq), startTime + durationS);
      }
      f.Q.setValueAtTime(filter.q ?? 1.0, startTime);
      osc.connect(f);
      f.connect(gain);
    } else {
      osc.connect(gain);
    }
    gain.connect(master);
    osc.start(startTime);
    osc.stop(startTime + durationS + 0.02);
  }

  private playNoiseBurst(
    buffer: AudioBufferLike | null,
    filterType: BiquadFilterType,
    startFreq: number,
    endFreq: number,
    q: number,
    startTime: number,
    durationS: number,
    peakGain: number,
  ): void {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master || !buffer) return;

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = false;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(Math.max(40, startFreq), startTime);
    if (endFreq !== startFreq) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), startTime + durationS);
    }
    filter.Q.setValueAtTime(q, startTime);

    const gain = ctx.createGain();
    const attackS = Math.min(0.008, durationS * 0.25);
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, peakGain), startTime + attackS);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationS);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    src.start(startTime);
    src.stop(startTime + durationS + 0.02);
  }

  playEnter(): boolean {
    if (!this.canPlay() || !this.ctx) return false;
    const now = this.ctx.currentTime;
    this.playTone('sine', 293.7, 293.7, now, 0.14, 0.14);
    this.playTone('triangle', 440.0, 440.0, now + 0.055, 0.18, 0.11);
    return true;
  }

  playWallImpact(speed: number): boolean {
    if (!this.canPlay() || !this.ctx || speed <= 1.2) return false;
    if (!this.checkCooldown('wall', 55)) return false;

    const now = this.ctx.currentTime;
    const k = clamp((speed - 1.2) / 9.5, 0, 1);
    const bodyGain = 0.06 + k * 0.22;
    const ringDur = 0.045 + k * 0.04;

    this.playTone('sine', 175, 62, now, 0.075, bodyGain);
    this.playTone('sine', 980, 960, now, ringDur, 0.03 + k * 0.055);
    this.playTone('sine', 1620, 1580, now, ringDur * 0.85, 0.018 + k * 0.035);
    this.playNoiseBurst(
      this.whiteNoiseBuffer,
      'bandpass',
      1800,
      900,
      2.2,
      now,
      0.018,
      0.04 + k * 0.09,
    );
    return true;
  }

  playBumperHit(): boolean {
    if (!this.canPlay() || !this.ctx) return false;
    if (!this.checkCooldown('bumper', 65)) return false;

    const now = this.ctx.currentTime;
    const bounce = this.ctx.createOscillator();
    bounce.type = 'triangle';
    bounce.frequency.setValueAtTime(220, now);
    bounce.frequency.exponentialRampToValueAtTime(580, now + 0.04);
    bounce.frequency.exponentialRampToValueAtTime(310, now + 0.14);
    const bounceGain = this.ctx.createGain();
    bounceGain.gain.setValueAtTime(0.0001, now);
    bounceGain.gain.linearRampToValueAtTime(0.24, now + 0.008);
    bounceGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    bounce.connect(bounceGain);
    if (this.masterGain) bounceGain.connect(this.masterGain);
    bounce.start(now);
    bounce.stop(now + 0.16);

    this.playTone('sine', 880, 880, now, 0.18, 0.1);
    this.playTone('sine', 1320, 1320, now, 0.16, 0.065);
    return true;
  }

  playKeyCollect(collected: number, total: number, isFinal: boolean): boolean {
    if (!this.canPlay() || !this.ctx) return false;
    const now = this.ctx.currentTime;
    const progress = total > 0 ? clamp(collected / total, 0, 1) : 1;

    if (isFinal) {
      for (let i = 0; i < FINAL_KEY_ARP_HZ.length; i++) {
        const freq = FINAL_KEY_ARP_HZ[i];
        const start = now + i * 0.036;
        this.playTone('triangle', freq, freq, start, 0.38, 0.14 + progress * 0.02);
        this.playTone('sine', freq * 2, freq * 2, start, 0.24, 0.045);
      }
      return true;
    }

    const noteIdx = clamp(Math.max(0, collected - 1), 0, D_LYDIAN_HZ.length - 1);
    const note = D_LYDIAN_HZ[noteIdx];
    this.playTone('triangle', note, note, now, 0.24, 0.17);
    this.playTone('sine', note * 1.5, note * 1.5, now + 0.015, 0.2, 0.06 + progress * 0.03);
    this.playTone('sine', note * 2, note * 2, now, 0.18, 0.05 + progress * 0.025);
    return true;
  }

  playPortalUnlock(isFinal: boolean): boolean {
    if (!this.canPlay() || !this.ctx) return false;
    const now = this.ctx.currentTime;

    if (isFinal) {
      this.playNoiseBurst(
        this.whiteNoiseBuffer,
        'highpass',
        1600,
        900,
        1.5,
        now,
        0.035,
        0.13,
      );
      for (let i = 0; i < PORTAL_UNLOCK_CHORD_HZ.length; i++) {
        const freq = PORTAL_UNLOCK_CHORD_HZ[i];
        this.playTone('triangle', freq, freq, now + 0.02, 0.32, 0.12 - i * 0.018);
      }
      return true;
    }

    this.playTone('sine', 520, 780, now, 0.095, 0.12);
    return true;
  }

  playFragileTouch(): boolean {
    if (!this.canPlay() || !this.ctx) return false;
    if (!this.checkCooldown('fragile', 120)) return false;

    const now = this.ctx.currentTime;
    this.playNoiseBurst(this.whiteNoiseBuffer, 'highpass', 2800, 2200, 2.0, now, 0.025, 0.11);
    this.playNoiseBurst(
      this.whiteNoiseBuffer,
      'highpass',
      4200,
      3200,
      2.2,
      now + 0.032,
      0.025,
      0.09,
    );
    this.playTone('triangle', 940, 620, now, 0.06, 0.09);
    return true;
  }

  playFragileCollapse(): boolean {
    if (!this.canPlay() || !this.ctx) return false;
    if (!this.checkCooldown('fragileCollapse', 90)) return false;

    const now = this.ctx.currentTime;
    this.playTone('sine', 240, 88, now, 0.11, 0.19);
    this.playNoiseBurst(this.pinkNoiseBuffer, 'bandpass', 700, 260, 1.3, now, 0.11, 0.16);
    return true;
  }

  playBoostStart(): boolean {
    if (!this.canPlay() || !this.ctx) return false;
    if (!this.checkCooldown('boost', 260)) return false;

    const now = this.ctx.currentTime;
    this.playTone('sawtooth', 260, 760, now, 0.16, 0.11, {
      type: 'lowpass',
      startFreq: 1800,
      endFreq: 2400,
      q: 1.5,
    });
    return true;
  }

  playTeleport(): boolean {
    if (!this.canPlay() || !this.ctx) return false;
    if (!this.checkCooldown('teleport', 200)) return false;

    const now = this.ctx.currentTime;
    for (const detune of [-0.015, 0.015]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(340 * (1 + detune), now);
      osc.frequency.exponentialRampToValueAtTime(1360 * (1 + detune), now + 0.09);
      osc.frequency.exponentialRampToValueAtTime(680 * (1 + detune), now + 0.21);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.11, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.21);
      osc.connect(gain);
      if (this.masterGain) gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.23);
    }
    this.playNoiseBurst(this.whiteNoiseBuffer, 'bandpass', 600, 2600, 2.5, now, 0.18, 0.11);
    return true;
  }

  playPortalEnter(): boolean {
    if (!this.canPlay() || !this.ctx) return false;
    const now = this.ctx.currentTime;
    this.playTone('triangle', 293.7, 220.0, now, 0.3, 0.16);
    this.playTone('sine', 440.0, 293.7, now + 0.02, 0.28, 0.12);
    this.playNoiseBurst(this.pinkNoiseBuffer, 'bandpass', 950, 260, 1.5, now, 0.26, 0.12);
    return true;
  }

  playLand(): boolean {
    if (!this.canPlay() || !this.ctx) return false;
    if (!this.checkCooldown('land', 120)) return false;

    const now = this.ctx.currentTime;
    this.playTone('sine', 130, 46, now, 0.14, 0.24);
    this.playTone('sine', 520, 490, now, 0.11, 0.07);
    this.playNoiseBurst(this.pinkNoiseBuffer, 'lowpass', 600, 180, 0.9, now, 0.06, 0.09);
    return true;
  }

  playBlackHole(direction: 'back' | 'forward'): boolean {
    if (!this.canPlay() || !this.ctx) return false;
    const now = this.ctx.currentTime;

    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    const subGain = this.ctx.createGain();
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.28, now + 0.08);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.56);

    const vortex = this.ctx.createBufferSource();
    vortex.buffer = this.pinkNoiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(2.6, now);
    const vGain = this.ctx.createGain();
    vGain.gain.setValueAtTime(0.0001, now);
    vGain.gain.linearRampToValueAtTime(0.18, now + 0.1);
    vGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.56);

    if (direction === 'back') {
      sub.frequency.setValueAtTime(92, now);
      sub.frequency.exponentialRampToValueAtTime(36, now + 0.56);
      filter.frequency.setValueAtTime(1100, now);
      filter.frequency.exponentialRampToValueAtTime(180, now + 0.56);
    } else {
      sub.frequency.setValueAtTime(48, now);
      sub.frequency.exponentialRampToValueAtTime(115, now + 0.24);
      sub.frequency.exponentialRampToValueAtTime(42, now + 0.56);
      filter.frequency.setValueAtTime(320, now);
      filter.frequency.exponentialRampToValueAtTime(1400, now + 0.24);
      filter.frequency.exponentialRampToValueAtTime(240, now + 0.56);
    }

    sub.connect(subGain);
    vortex.connect(filter);
    filter.connect(vGain);
    if (this.masterGain) {
      subGain.connect(this.masterGain);
      vGain.connect(this.masterGain);
    }
    sub.start(now);
    sub.stop(now + 0.58);
    vortex.start(now);
    vortex.stop(now + 0.58);
    return true;
  }

  playFail(kind: 'trap' | 'laser'): boolean {
    if (!this.canPlay() || !this.ctx) return false;
    const now = this.ctx.currentTime;

    if (kind === 'laser') {
      this.playTone('sawtooth', 680, 140, now, 0.24, 0.18, {
        type: 'lowpass',
        startFreq: 2600,
        endFreq: 520,
        q: 1.8,
      });
      this.playTone('square', 340, 95, now, 0.2, 0.08);
      this.playNoiseBurst(this.whiteNoiseBuffer, 'highpass', 1800, 700, 1.4, now, 0.18, 0.16);
      return true;
    }

    this.playTone('sawtooth', 280, 58, now, 0.36, 0.17, {
      type: 'lowpass',
      startFreq: 1100,
      endFreq: 160,
      q: 2.2,
    });
    this.playNoiseBurst(this.pinkNoiseBuffer, 'bandpass', 520, 120, 1.4, now, 0.3, 0.14);
    return true;
  }

  dispose(): void {
    this.disposed = true;
    const stopNode = (node: { stop: (when?: number) => void; disconnect: () => void } | null) => {
      if (!node) return;
      try {
        node.stop();
      } catch {
        // Ignore if already stopped
      }
      try {
        node.disconnect();
      } catch {
        // Ignore disconnect failures
      }
    };
    const disconnectNode = (node: AudioNodeLike | null) => {
      if (!node) return;
      try {
        node.disconnect();
      } catch {
        // Ignore disconnect failures
      }
    };

    stopNode(this.rollSource);
    stopNode(this.rollToneOsc);
    stopNode(this.rushSource);
    disconnectNode(this.rollFilter);
    disconnectNode(this.rollGain);
    disconnectNode(this.rollToneGain);
    disconnectNode(this.rushFilter);
    disconnectNode(this.rushGain);
    disconnectNode(this.masterGain);
    disconnectNode(this.compressor);

    this.rollSource = null;
    this.rollFilter = null;
    this.rollGain = null;
    this.rollToneOsc = null;
    this.rollToneGain = null;
    this.rushSource = null;
    this.rushFilter = null;
    this.rushGain = null;
    this.masterGain = null;
    this.compressor = null;
    this.whiteNoiseBuffer = null;
    this.pinkNoiseBuffer = null;

    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      try {
        const p = ctx.close();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {});
        }
      } catch {
        // Ignore close failures
      }
    }
    this.initialized = false;
  }
}
