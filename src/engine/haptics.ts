export type HapticPattern = number | number[];
export type HapticPriority = 1 | 2 | 3;

export interface HapticsOptions {
  enabled: boolean;
  vibrate?: ((pattern: HapticPattern) => boolean | void) | null;
  now?: () => number;
  isDocumentVisible?: () => boolean;
}

function getDefaultVibrate(): ((pattern: HapticPattern) => boolean) | null {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
    return null;
  }
  return (pattern: HapticPattern): boolean => {
    try {
      return navigator.vibrate(pattern);
    } catch {
      return false;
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

function sumPatternMs(pattern: HapticPattern): number {
  if (typeof pattern === 'number') {
    return pattern > 0 ? pattern : 0;
  }
  let total = 0;
  for (let i = 0; i < pattern.length; i++) {
    const seg = pattern[i];
    if (seg > 0) total += seg;
  }
  return total;
}

export class HapticsController {
  private readonly enabled: boolean;
  private readonly vibrateFn: ((pattern: HapticPattern) => boolean | void) | null;
  private readonly nowFn: () => number;
  private readonly isVisibleFn: () => boolean;
  private readonly lastByKey = new Map<string, number>();
  private activePriority = 0;
  private activeUntilMs = 0;

  constructor(options: HapticsOptions) {
    this.enabled = options.enabled;
    this.vibrateFn = options.vibrate !== undefined ? options.vibrate : getDefaultVibrate();
    this.nowFn = options.now ?? getDefaultNow;
    this.isVisibleFn = options.isDocumentVisible ?? getDefaultDocumentVisible;
  }

  private trigger(
    pattern: HapticPattern,
    priority: HapticPriority,
    cooldownMs = 0,
    cooldownKey?: string,
  ): boolean {
    if (!this.enabled || !this.vibrateFn || !this.isVisibleFn()) {
      return false;
    }

    const now = this.nowFn();
    if (priority < this.activePriority && now < this.activeUntilMs) {
      return false;
    }

    if (cooldownKey !== undefined && cooldownMs > 0) {
      const prev = this.lastByKey.get(cooldownKey);
      if (prev !== undefined && now - prev < cooldownMs) {
        return false;
      }
    }

    this.activePriority = priority;
    this.activeUntilMs = now + sumPatternMs(pattern);
    if (cooldownKey !== undefined) {
      this.lastByKey.set(cooldownKey, now);
    }

    try {
      const res = this.vibrateFn(pattern);
      return res !== false;
    } catch {
      return false;
    }
  }

  enter(): boolean {
    return this.trigger(15, 2);
  }

  calibrate(): boolean {
    return this.trigger([12, 24, 12], 2, 120, 'calibrate');
  }

  wallImpact(impactSpeed: number): boolean {
    if (impactSpeed <= 2.4) return false;
    const duration = Math.round(8 + Math.min(1, (impactSpeed - 2.4) / 7.0) * 12);
    return this.trigger(duration, 1, 110, 'wall');
  }

  fragileTouch(): boolean {
    return this.trigger([10, 28, 12], 1, 180, 'fragile');
  }

  bumperHit(): boolean {
    return this.trigger([24, 22, 12], 2, 90, 'bumper');
  }

  teleport(): boolean {
    return this.trigger([14, 30, 22], 2, 200, 'teleport');
  }

  keyCollect(isFinal: boolean): boolean {
    return this.trigger(isFinal ? [20, 32, 24, 32, 42] : [18, 36, 28], 3);
  }

  portalEnter(): boolean {
    return this.trigger([20, 24, 14], 3);
  }

  blackHole(): boolean {
    return this.trigger([16, 26, 32], 3);
  }

  land(): boolean {
    return this.trigger(18, 2);
  }

  fail(kind: 'trap' | 'laser'): boolean {
    return this.trigger(kind === 'laser' ? [28, 22, 28, 22, 42] : [35, 40, 50], 3);
  }

  cancel(): void {
    this.activePriority = 0;
    this.activeUntilMs = 0;
    if (!this.enabled || !this.vibrateFn) return;
    try {
      this.vibrateFn(0);
    } catch {
      // Ignore vibration cancellation failures
    }
  }

  isSupported(): boolean {
    return this.enabled && this.vibrateFn !== null;
  }
}
