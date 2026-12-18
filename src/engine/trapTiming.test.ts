import { describe, expect, it } from 'vitest';
import {
  computeTrapDoorProgress,
  computeTrapRingAngle,
  computeTrapRingPulse,
  computeTrapWarning,
  updateTrapPhysicsOpen,
} from './trapTiming';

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

  it('pulses trap ring smoothly and phase-locked across the open window', () => {
    expect(computeTrapRingPulse(1.5)).toBe(1);
    expect(computeTrapRingPulse(4.0)).toBeCloseTo(1, 5);
    expect(computeTrapRingPulse(4.2)).toBeLessThan(1);
    expect(computeTrapRingPulse(7.9999)).toBeCloseTo(1, 3);
  });

  it('ramps warning 0->1 before open and holds 1 across the 0.25s door opening slide', () => {
    expect(computeTrapWarning(0)).toBe(0);
    expect(computeTrapWarning(3.1)).toBe(0);
    expect(computeTrapWarning(3.2)).toBeCloseTo(0, 5);
    expect(computeTrapWarning(3.6)).toBeCloseTo(0.5, 5);
    expect(computeTrapWarning(3.99)).toBeCloseTo(0.9875, 4);
    expect(computeTrapWarning(4.0)).toBe(1);
    expect(computeTrapWarning(4.125)).toBe(1);
    expect(computeTrapWarning(4.25)).toBe(0);
    expect(computeTrapWarning(5.5)).toBe(0);
  });

  it('keeps ring angular velocity smooth, forward-only, and bounded even at high elapsedTime', () => {
    const dt = 0.01;
    const TWO_PI = Math.PI * 2;
    let prev = computeTrapRingAngle(119.5);
    for (let t = 119.5 + dt; t <= 129.0; t += dt) {
      const next = computeTrapRingAngle(t);
      let delta = next - prev;
      if (delta < -Math.PI) delta += TWO_PI;
      if (delta > Math.PI) delta -= TWO_PI;
      const omega = delta / dt;
      expect(omega).toBeGreaterThanOrEqual(0.34);
      expect(omega).toBeLessThanOrEqual(1.66);
      prev = next;
    }
  });
});
