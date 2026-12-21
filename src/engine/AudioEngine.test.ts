import { describe, expect, it, vi } from 'vitest';
import {
  AUDIO_STORAGE_KEY,
  AudioEngine,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type AudioNodeLike,
  type AudioParamLike,
  type AudioStorageLike,
  type BiquadFilterNodeLike,
  type DynamicsCompressorNodeLike,
  type GainNodeLike,
  type OscillatorNodeLike,
} from './AudioEngine';

function createMemoryStorage(initial?: Record<string, string>): AudioStorageLike & {
  dump: () => Record<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

function createFakeParam(initial = 0): AudioParamLike & {
  lastTarget: number | null;
  calls: { kind: string; value: number; time: number }[];
} {
  const calls: { kind: string; value: number; time: number }[] = [];
  const param = {
    value: initial,
    lastTarget: null as number | null,
    calls,
    setValueAtTime(value: number, time: number) {
      this.value = value;
      calls.push({ kind: 'set', value, time });
      return this;
    },
    linearRampToValueAtTime(value: number, time: number) {
      this.value = value;
      calls.push({ kind: 'lin', value, time });
      return this;
    },
    exponentialRampToValueAtTime(value: number, time: number) {
      this.value = value;
      calls.push({ kind: 'exp', value, time });
      return this;
    },
    setTargetAtTime(target: number, time: number) {
      this.value = target;
      this.lastTarget = target;
      calls.push({ kind: 'target', value: target, time });
      return this;
    },
  };
  return param;
}

function createFakeAudioContext(initialState: AudioContextState = 'suspended') {
  const oscillators: (OscillatorNodeLike & { started: boolean; stopped: boolean })[] = [];
  const sources: (AudioBufferSourceNodeLike & { started: boolean; stopped: boolean })[] = [];
  const filters: BiquadFilterNodeLike[] = [];
  const gains: (GainNodeLike & { gain: ReturnType<typeof createFakeParam> })[] = [];
  const buffers: AudioBufferLike[] = [];
  const resume = vi.fn(() => {
    ctx.state = 'running';
    return Promise.resolve();
  });
  const close = vi.fn(() => Promise.resolve());

  const makeConnect = (): AudioNodeLike['connect'] => (dest) => dest;
  const noop = () => {};

  const ctx: AudioContextLike & { state: AudioContextState; currentTime: number } = {
    state: initialState,
    currentTime: 1.0,
    sampleRate: 48000,
    destination: { connect: makeConnect(), disconnect: noop },
    createGain() {
      const node = {
        gain: createFakeParam(1),
        connect: makeConnect(),
        disconnect: noop,
      };
      gains.push(node);
      return node;
    },
    createBiquadFilter() {
      const node: BiquadFilterNodeLike = {
        type: 'lowpass',
        frequency: createFakeParam(350),
        Q: createFakeParam(1),
        connect: makeConnect(),
        disconnect: noop,
      };
      filters.push(node);
      return node;
    },
    createOscillator() {
      const node = {
        type: 'sine' as OscillatorType,
        frequency: createFakeParam(440),
        started: false,
        stopped: false,
        connect: makeConnect(),
        disconnect: noop,
        start() {
          this.started = true;
        },
        stop() {
          this.stopped = true;
        },
      };
      oscillators.push(node);
      return node;
    },
    createBufferSource() {
      const node = {
        buffer: null as AudioBufferLike | null,
        loop: false,
        started: false,
        stopped: false,
        connect: makeConnect(),
        disconnect: noop,
        start() {
          this.started = true;
        },
        stop() {
          this.stopped = true;
        },
      };
      sources.push(node);
      return node;
    },
    createDynamicsCompressor(): DynamicsCompressorNodeLike {
      return {
        threshold: createFakeParam(0),
        knee: createFakeParam(0),
        ratio: createFakeParam(1),
        attack: createFakeParam(0),
        release: createFakeParam(0),
        connect: makeConnect(),
        disconnect: noop,
      };
    },
    createBuffer(_channels: number, length: number, sampleRate: number): AudioBufferLike {
      const data = new Float32Array(length);
      const buf: AudioBufferLike = {
        length,
        sampleRate,
        getChannelData: () => data,
      };
      buffers.push(buf);
      return buf;
    },
    resume,
    close,
  };

  return { ctx, oscillators, sources, filters, gains, buffers, resume, close };
}

describe('AudioEngine', () => {
  it('lazily initializes on unlock and respects persisted mute state', () => {
    const storage = createMemoryStorage({ [AUDIO_STORAGE_KEY]: JSON.stringify({ muted: true }) });
    const fake = createFakeAudioContext('suspended');
    const createContext = vi.fn(() => fake.ctx);
    const engine = new AudioEngine({ storage, createContext });

    expect(engine.isMuted()).toBe(true);
    expect(createContext).not.toHaveBeenCalled();

    // Unlock does not create AudioContext while muted
    engine.unlock();
    expect(createContext).not.toHaveBeenCalled();

    // Unmuting persists and creates/resumes the graph
    expect(engine.toggleMuted()).toBe(false);
    expect(JSON.parse(storage.dump()[AUDIO_STORAGE_KEY])).toEqual({ muted: false });
    expect(createContext).toHaveBeenCalledTimes(1);
    expect(fake.resume).toHaveBeenCalledTimes(1);
    expect(fake.buffers).toHaveLength(2);
    expect(fake.sources).toHaveLength(2);
    expect(fake.oscillators).toHaveLength(1);
    expect(fake.sources.every((s) => s.loop && s.started)).toBe(true);
    expect(fake.oscillators[0].started).toBe(true);

    // Muting persists and ramps master + continuous nodes to zero
    engine.setMuted(true);
    expect(JSON.parse(storage.dump()[AUDIO_STORAGE_KEY])).toEqual({ muted: true });
    expect(fake.gains[0].gain.lastTarget).toBe(0);
    engine.dispose();
  });

  it('modulates continuous rolling, cryo, airborne, boost, and fall audio without leaking nodes', () => {
    let nowMs = 0;
    const fake = createFakeAudioContext('running');
    const engine = new AudioEngine({
      storage: createMemoryStorage(),
      createContext: () => fake.ctx,
      now: () => nowMs,
      isDocumentVisible: () => true,
    });
    engine.unlock();

    const baseOscCount = fake.oscillators.length;
    const rollGain = fake.gains[1].gain;
    const rollFilter = fake.filters[0];
    const rushGain = fake.gains[3].gain;

    // Normal titanium rolling
    engine.updateContinuous({
      speed: 6.0,
      grounded: true,
      onCryo: false,
      onBoost: false,
      fallIntensity: 0,
      active: true,
    });
    expect(rollGain.value).toBeGreaterThan(0);
    expect(rollFilter.Q.value).toBeCloseTo(1.8, 3);
    expect(rushGain.value).toBe(0);

    // Cryo rolling raises filter Q and pitch
    const normalFreq = rollFilter.frequency.value;
    engine.updateContinuous({
      speed: 6.0,
      grounded: true,
      onCryo: true,
      onBoost: false,
      fallIntensity: 0,
      active: true,
    });
    expect(rollFilter.Q.value).toBeCloseTo(4.2, 3);
    expect(rollFilter.frequency.value).toBeGreaterThan(normalFreq);

    // Boost rising edge triggers ignition burst once
    engine.updateContinuous({
      speed: 8.0,
      grounded: true,
      onCryo: false,
      onBoost: true,
      fallIntensity: 0,
      active: true,
    });
    expect(fake.oscillators.length).toBe(baseOscCount + 1);
    expect(rushGain.value).toBeGreaterThan(0);

    // Staying on boost does not re-trigger ignition burst
    nowMs += 400;
    engine.updateContinuous({
      speed: 9.0,
      grounded: true,
      onCryo: false,
      onBoost: true,
      fallIntensity: 0,
      active: true,
    });
    expect(fake.oscillators.length).toBe(baseOscCount + 1);

    // Airborne falling silences rolling and activates wind rush
    engine.updateContinuous({
      speed: 4.0,
      grounded: false,
      onCryo: false,
      onBoost: false,
      fallIntensity: 0.75,
      active: true,
    });
    expect(rollGain.value).toBe(0);
    expect(rushGain.value).toBeGreaterThan(0);

    engine.dispose();
  });

  it('plays discrete SFX with thresholds, cooldowns, suppression, and clean stop scheduling', () => {
    let nowMs = 0;
    let visible = true;
    const fake = createFakeAudioContext('running');
    const engine = new AudioEngine({
      storage: createMemoryStorage(),
      createContext: () => fake.ctx,
      now: () => nowMs,
      isDocumentVisible: () => visible,
    });
    engine.unlock();

    // Wall impact threshold and cooldown
    expect(engine.playWallImpact(1.2)).toBe(false);
    expect(engine.playWallImpact(4.5)).toBe(true);
    expect(engine.playWallImpact(7.0)).toBe(false);
    nowMs += 60;
    expect(engine.playWallImpact(7.0)).toBe(true);

    // All semantic effects fire and schedule stops
    expect(engine.playEnter()).toBe(true);
    expect(engine.playBumperHit()).toBe(true);
    expect(engine.playKeyCollect(1, 3, false)).toBe(true);
    expect(engine.playKeyCollect(3, 3, true)).toBe(true);
    expect(engine.playPortalUnlock(false)).toBe(true);
    expect(engine.playPortalUnlock(true)).toBe(true);
    expect(engine.playFragileTouch()).toBe(true);
    expect(engine.playFragileCollapse()).toBe(true);
    expect(engine.playTeleport()).toBe(true);
    expect(engine.playPortalEnter()).toBe(true);
    expect(engine.playLand()).toBe(true);
    expect(engine.playBlackHole('back')).toBe(true);
    expect(engine.playBlackHole('forward')).toBe(true);
    expect(engine.playFail('trap')).toBe(true);
    expect(engine.playFail('laser')).toBe(true);

    // Hidden document suppresses playback
    visible = false;
    expect(engine.playEnter()).toBe(false);
    visible = true;

    // Pause silences master & suppresses one-shots until resumed
    engine.setPaused(true);
    expect(fake.gains[0].gain.lastTarget).toBe(0);
    expect(engine.playEnter()).toBe(false);
    engine.setPaused(false);
    expect(fake.gains[0].gain.lastTarget).toBeGreaterThan(0);
    expect(engine.playEnter()).toBe(true);

    // Every created one-shot source/oscillator is started & stopped
    for (let i = 1; i < fake.oscillators.length; i++) {
      expect(fake.oscillators[i].started).toBe(true);
      expect(fake.oscillators[i].stopped).toBe(true);
    }
    for (let i = 2; i < fake.sources.length; i++) {
      expect(fake.sources[i].started).toBe(true);
      expect(fake.sources[i].stopped).toBe(true);
    }

    // Dispose stops continuous nodes and closes context
    engine.dispose();
    expect(fake.sources[0].stopped).toBe(true);
    expect(fake.sources[1].stopped).toBe(true);
    expect(fake.oscillators[0].stopped).toBe(true);
    expect(fake.close).toHaveBeenCalledTimes(1);
    expect(engine.playEnter()).toBe(false);
  });
});
