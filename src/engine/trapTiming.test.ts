import { describe, expect, it } from 'vitest';
import { computeTrapDoorProgress, computeTrapRingPulse, updateTrapPhysicsOpen } from './trapTiming';

describe('trapTiming', () => {
  it('is closed at cold start (matches legacy initial progress 0)', () => {
    expect(computeTrapDoorProgress(0)).toBe(0);
    expect(computeTrapDoorProgress(0.1)).toBe(0);
  });

  it('ramps open during the open transition window', () => {
    const dur = 0.25;
    expect(computeTrapDoorProgress(4)).toBe(0);
    expect(computeTrapDoorProgress(4 + dur / 2)).toBeCloseTo(0.5, 5);
    expect(computeTrapDoorProgress(4 + dur)).toBe(1);
  });

  it('stays open until wrap, then closes after a full cycle has elapsed', () => {
    const dur = 0.25;
    expect(computeTrapDoorProgress(5)).toBe(1);
    expect(computeTrapDoorProgress(8)).toBe(1);
    expect(computeTrapDoorProgress(8 + dur / 2)).toBeCloseTo(0.5, 5);
    expect(computeTrapDoorProgress(8 + dur)).toBe(0);
  });

  it('applies hysteresis to trap physics open state', () => {
    expect(updateTrapPhysicsOpen(0.9, false)).toBe(true);
    expect(updateTrapPhysicsOpen(0.5, true)).toBe(true);
    expect(updateTrapPhysicsOpen(0.5, false)).toBe(false);
    expect(updateTrapPhysicsOpen(0.1, true)).toBe(false);
  });

  it('pulses trap ring only during the open half of the cycle', () => {
    expect(computeTrapRingPulse(1.5)).toBe(1);
    expect(computeTrapRingPulse(4.2)).not.toBe(1);
  });
});
