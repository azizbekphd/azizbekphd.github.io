import { describe, expect, it } from 'vitest';
import {
  LASER_ACTIVE_START_S,
  LASER_CYCLE_S,
  LASER_RAMP_S,
  LASER_WARN_START_S,
  computeLaserActive,
  computeLaserPulse,
  computeLaserWarning,
  isLaserPhysicsActive,
} from './laserTiming';

describe('laserTiming', () => {
  it('stays off before warning and ramps warning up to active', () => {
    expect(computeLaserActive(0)).toBe(0);
    expect(computeLaserWarning(0)).toBe(0);
    expect(computeLaserWarning(LASER_WARN_START_S)).toBeCloseTo(0, 5);
    expect(computeLaserWarning((LASER_WARN_START_S + LASER_ACTIVE_START_S) / 2)).toBeCloseTo(0.5, 5);
    expect(computeLaserWarning(LASER_ACTIVE_START_S)).toBe(1);
    expect(computeLaserWarning(LASER_ACTIVE_START_S + LASER_RAMP_S + 0.01)).toBe(0);
  });

  it('ramps active up, holds 1, and ramps down cleanly', () => {
    expect(computeLaserActive(LASER_ACTIVE_START_S - 0.01)).toBe(0);
    expect(computeLaserActive(LASER_ACTIVE_START_S + LASER_RAMP_S * 0.5)).toBeCloseTo(0.5, 5);
    expect(computeLaserActive(LASER_ACTIVE_START_S + 0.5)).toBe(1);
    expect(computeLaserActive(LASER_CYCLE_S - LASER_RAMP_S * 0.5)).toBeCloseTo(0.5, 5);
    expect(computeLaserActive(LASER_CYCLE_S)).toBe(0);
  });

  it('wraps negative and multi-cycle timestamps and evaluates physics threshold', () => {
    expect(computeLaserActive(-0.5)).toBe(computeLaserActive(LASER_CYCLE_S - 0.5));
    expect(computeLaserWarning(LASER_CYCLE_S * 3 + 2.6)).toBeCloseTo(
      computeLaserWarning(2.6),
      5,
    );
    expect(isLaserPhysicsActive(0.4)).toBe(false);
    expect(isLaserPhysicsActive(0.46)).toBe(true);
    expect(computeLaserPulse(0)).toBeCloseTo(0.75, 5);
    expect(computeLaserPulse(Math.PI / 56)).toBeCloseTo(1, 5);
  });
});
