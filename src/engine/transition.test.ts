import { describe, expect, it } from 'vitest';
import {
  BLACK_HOLE_MAX_RADIUS,
  BLACK_HOLE_OPEN_DURATION,
  DROP_DISTANCE,
  REVEAL_RADIUS_MIN,
  REVEAL_RADIUS_SPAN,
} from './constants';
import {
  computeActiveOpacity,
  computeBlackHoleRadius,
  computeNextOpacity,
  computeRevealRadius,
  getTransitionVisualIntensity,
  stepFallVisualIntensity,
} from './transition';

describe('transition helpers', () => {
  it('returns 0 when startY is null or range is non-positive', () => {
    expect(getTransitionVisualIntensity(0, -28, null)).toBe(0);
    expect(getTransitionVisualIntensity(0, 5, 5)).toBe(0);
    expect(getTransitionVisualIntensity(0, 10, 5)).toBe(0);
  });

  it('uses ease-in squared curve clamped to [0, 1]', () => {
    expect(getTransitionVisualIntensity(10, 0, 10)).toBe(0);
    expect(getTransitionVisualIntensity(5, 0, 10)).toBeCloseTo(0.25, 5);
    expect(getTransitionVisualIntensity(0, 0, 10)).toBe(1);
    expect(getTransitionVisualIntensity(-5, 0, 10)).toBe(1);
  });

  it('computes active/next opacities and reveal radius monotonically', () => {
    expect(computeActiveOpacity(0)).toBe(1);
    expect(computeActiveOpacity(-8)).toBe(0);
    expect(computeNextOpacity(0, -DROP_DISTANCE)).toBe(0);
    expect(computeNextOpacity(-DROP_DISTANCE, -DROP_DISTANCE)).toBe(1);
    expect(computeRevealRadius(0)).toBe(REVEAL_RADIUS_MIN);
    expect(computeRevealRadius(1)).toBe(REVEAL_RADIUS_MIN + REVEAL_RADIUS_SPAN);
  });

  it('damps fall visual intensity smoothly toward 0 on landing', () => {
    const decayed = stepFallVisualIntensity(0.8, -DROP_DISTANCE, 0, -DROP_DISTANCE, false, 0.25);
    expect(decayed).toBeLessThan(0.8);
  });

  it('expands black hole radius monotonically with cubic ease-out', () => {
    expect(computeBlackHoleRadius(-0.1)).toBe(0);
    expect(computeBlackHoleRadius(0)).toBe(0);
    const quarter = computeBlackHoleRadius(BLACK_HOLE_OPEN_DURATION * 0.25);
    const half = computeBlackHoleRadius(BLACK_HOLE_OPEN_DURATION * 0.5);
    expect(quarter).toBeGreaterThan(0);
    expect(half).toBeGreaterThan(quarter);
    expect(computeBlackHoleRadius(BLACK_HOLE_OPEN_DURATION)).toBeCloseTo(BLACK_HOLE_MAX_RADIUS, 5);
    expect(computeBlackHoleRadius(BLACK_HOLE_OPEN_DURATION * 2)).toBeCloseTo(
      BLACK_HOLE_MAX_RADIUS,
      5,
    );
  });
});
