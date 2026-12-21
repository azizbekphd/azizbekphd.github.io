export const LASER_CYCLE_S = 4.8;
export const LASER_WARN_START_S = 2.2;
export const LASER_ACTIVE_START_S = 3.0;
export const LASER_RAMP_S = 0.12;

function wrapCycle(localTime: number): number {
  return ((localTime % LASER_CYCLE_S) + LASER_CYCLE_S) % LASER_CYCLE_S;
}

/**
 * Smooth 0..1 active beam intensity across the cycle:
 * off [0, 3.0), ramp up [3.0, 3.12), hold [3.12, 4.68), ramp down [4.68, 4.8).
 */
export function computeLaserActive(localTime: number): number {
  const u = wrapCycle(localTime);
  if (u < LASER_ACTIVE_START_S) return 0;
  if (u < LASER_ACTIVE_START_S + LASER_RAMP_S) {
    return (u - LASER_ACTIVE_START_S) / LASER_RAMP_S;
  }
  const downStart = LASER_CYCLE_S - LASER_RAMP_S;
  if (u < downStart) return 1;
  return Math.max(0, (LASER_CYCLE_S - u) / LASER_RAMP_S);
}

/**
 * Warning telegraph intensity: ramps 0..1 in [2.2, 3.0) and holds 1 across ramp-up [3.0, 3.12).
 */
export function computeLaserWarning(localTime: number): number {
  const u = wrapCycle(localTime);
  if (u >= LASER_WARN_START_S && u < LASER_ACTIVE_START_S) {
    return (u - LASER_WARN_START_S) / (LASER_ACTIVE_START_S - LASER_WARN_START_S);
  }
  if (u >= LASER_ACTIVE_START_S && u < LASER_ACTIVE_START_S + LASER_RAMP_S) {
    return 1;
  }
  return 0;
}

export function isLaserPhysicsActive(activeLevel: number): boolean {
  return activeLevel > 0.45;
}

export function computeLaserPulse(localTime: number): number {
  return 0.75 + 0.25 * Math.sin(localTime * 28);
}
