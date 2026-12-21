import { describe, expect, it } from 'vitest';
import { HapticsController, type HapticPattern } from './haptics';

function createHarness(options?: { enabled?: boolean; visible?: boolean; throws?: boolean }) {
  let nowMs = 0;
  let visible = options?.visible ?? true;
  const calls: HapticPattern[] = [];

  const controller = new HapticsController({
    enabled: options?.enabled ?? true,
    now: () => nowMs,
    isDocumentVisible: () => visible,
    vibrate: (pattern) => {
      calls.push(pattern);
      if (options?.throws) {
        throw new Error('vibration blocked');
      }
      return true;
    },
  });

  return {
    controller,
    calls,
    advance: (ms: number) => {
      nowMs += ms;
    },
    setVisible: (next: boolean) => {
      visible = next;
    },
  };
}

describe('HapticsController', () => {
  it('suppresses vibration when disabled, unsupported, or document is hidden', () => {
    const disabled = createHarness({ enabled: false });
    expect(disabled.controller.isSupported()).toBe(false);
    expect(disabled.controller.enter()).toBe(false);
    expect(disabled.calls).toEqual([]);

    const unsupported = new HapticsController({ enabled: true, vibrate: null });
    expect(unsupported.isSupported()).toBe(false);
    expect(unsupported.enter()).toBe(false);

    const hidden = createHarness({ visible: false });
    expect(hidden.controller.isSupported()).toBe(true);
    expect(hidden.controller.keyCollect(true)).toBe(false);
    expect(hidden.calls).toEqual([]);
    hidden.setVisible(true);
    expect(hidden.controller.enter()).toBe(true);
    expect(hidden.calls).toEqual([15]);
  });

  it('thresholds, scales, and throttles wall impacts', () => {
    const { controller, calls, advance } = createHarness();

    expect(controller.wallImpact(2.4)).toBe(false);
    expect(calls).toEqual([]);

    expect(controller.wallImpact(2.41)).toBe(true);
    expect(calls).toEqual([8]);

    advance(60);
    expect(controller.wallImpact(9.4)).toBe(false);
    expect(calls).toHaveLength(1);

    advance(55);
    expect(controller.wallImpact(9.4)).toBe(true);
    expect(calls[1]).toBe(20);

    advance(120);
    expect(controller.wallImpact(20)).toBe(true);
    expect(calls[2]).toBe(20);
  });

  it('enforces priority gating so low priority cannot interrupt high priority', () => {
    const { controller, calls, advance } = createHarness();

    // High priority key collect total duration = 18 + 36 + 28 = 82ms
    expect(controller.keyCollect(false)).toBe(true);
    advance(40);
    expect(controller.wallImpact(8.0)).toBe(false);
    expect(controller.bumperHit()).toBe(false);
    expect(calls).toHaveLength(1);

    // After high priority completes, lower priority fires normally
    advance(50);
    expect(controller.wallImpact(8.0)).toBe(true);
    expect(calls).toHaveLength(2);

    // High priority overrides active low priority immediately
    expect(controller.fail('trap')).toBe(true);
    expect(calls).toHaveLength(3);
  });

  it('emits expected semantic patterns and cancels safely', () => {
    const { controller, calls, advance } = createHarness();

    controller.enter();
    advance(50);
    controller.calibrate();
    advance(150);
    controller.fragileTouch();
    advance(200);
    controller.bumperHit();
    advance(120);
    controller.teleport();
    advance(250);
    controller.keyCollect(false);
    advance(120);
    controller.keyCollect(true);
    advance(200);
    controller.portalEnter();
    advance(100);
    controller.blackHole();
    advance(100);
    controller.land();
    advance(50);
    controller.fail('trap');
    advance(150);
    controller.fail('laser');
    controller.cancel();

    expect(calls).toEqual([
      15,
      [12, 24, 12],
      [10, 28, 12],
      [24, 22, 12],
      [14, 30, 22],
      [18, 36, 28],
      [20, 32, 24, 32, 42],
      [20, 24, 14],
      [16, 26, 32],
      18,
      [35, 40, 50],
      [28, 22, 28, 22, 42],
      0,
    ]);
  });

  it('handles vibrate errors gracefully without throwing', () => {
    const { controller } = createHarness({ throws: true });
    expect(controller.enter()).toBe(false);
    expect(() => controller.cancel()).not.toThrow();
  });
});
