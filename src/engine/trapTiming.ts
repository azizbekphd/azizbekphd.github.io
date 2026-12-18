export const TRAP_CYCLE_S = 8;
export const TRAP_OPEN_START_S = 4;
/** Matches original trap door open/close lerp duration (0.25s). */
export const TRAP_DOOR_ANIM_SPEED = 4;
export const TRAP_WARNING_DURATION_S = 0.8;

const TRAP_DOOR_ANIM_DURATION_S = 1 / TRAP_DOOR_ANIM_SPEED;
const RING_OMEGA_CLOSED = 0.35;
const RING_OMEGA_WARN = 0.95;
const RING_OMEGA_OPEN = 1.65;
const TWO_PI = Math.PI * 2;

function integrateLinear(w0: number, w1: number, span: number, t: number): number {
  return w0 * t + (0.5 * ((w1 - w0) / span)) * t * t;
}

function integrateCycleAngle(u: number, isClosingActive: boolean): number {
  const dur = TRAP_DOOR_ANIM_DURATION_S;
  const warnStart = TRAP_OPEN_START_S - TRAP_WARNING_DURATION_S;
  const openEnd = TRAP_OPEN_START_S + dur;
  let angle = 0;

  // [0, dur]: closing deceleration on cycle >= 1, constant slow spin on cold start (cycle 0)
  const closeEnd = Math.min(u, dur);
  angle += isClosingActive
    ? integrateLinear(RING_OMEGA_OPEN, RING_OMEGA_CLOSED, dur, closeEnd)
    : RING_OMEGA_CLOSED * closeEnd;

  // [dur, warnStart]: steady idle closed rotation
  if (u > dur) {
    angle += RING_OMEGA_CLOSED * (Math.min(u, warnStart) - dur);
  }

  // [warnStart, TRAP_OPEN_START_S]: amber warning acceleration
  if (u > warnStart) {
    angle += integrateLinear(
      RING_OMEGA_CLOSED,
      RING_OMEGA_WARN,
      TRAP_WARNING_DURATION_S,
      Math.min(u, TRAP_OPEN_START_S) - warnStart,
    );
  }

  // [TRAP_OPEN_START_S, openEnd]: opening acceleration synced to door slide
  if (u > TRAP_OPEN_START_S) {
    angle += integrateLinear(
      RING_OMEGA_WARN,
      RING_OMEGA_OPEN,
      dur,
      Math.min(u, openEnd) - TRAP_OPEN_START_S,
    );
  }

  // [openEnd, TRAP_CYCLE_S]: steady open rotation
  if (u > openEnd) {
    angle += RING_OMEGA_OPEN * (Math.min(u, TRAP_CYCLE_S) - openEnd);
  }

  return angle;
}

const FIRST_CYCLE_DELTA = integrateCycleAngle(TRAP_CYCLE_S, false);
const SUBSEQUENT_CYCLE_DELTA = integrateCycleAngle(TRAP_CYCLE_S, true);

/**
 * Door slide progress 0 = closed (hole blocked), 1 = open, derived from elapsed time
 * so traps match physics immediately on maze load mid-session.
 */
export function computeTrapDoorProgress(elapsedTime: number): number {
  const dur = TRAP_DOOR_ANIM_DURATION_S;
  const u = elapsedTime % TRAP_CYCLE_S;

  if (u < TRAP_OPEN_START_S) {
    if (u < dur && elapsedTime >= TRAP_CYCLE_S) {
      return 1 - u / dur;
    }
    return 0;
  }

  const sinceOpen = u - TRAP_OPEN_START_S;
  if (sinceOpen < dur) {
    return sinceOpen / dur;
  }
  return 1;
}

export function updateTrapPhysicsOpen(progress: number, wasOpen: boolean): boolean {
  if (progress > 0.8) return true;
  if (progress < 0.2) return false;
  return wasOpen;
}

/**
 * Continuous phase-locked ring rotation angle in [0, 2*PI). Integrating angular
 * velocity avoids the d(omega*t)/dt whip artifact when omega changes across transitions.
 */
export function computeTrapRingAngle(elapsedTime: number): number {
  if (elapsedTime <= 0) return 0;
  const cycle = Math.floor(elapsedTime / TRAP_CYCLE_S);
  const u = elapsedTime - cycle * TRAP_CYCLE_S;
  const base = cycle === 0 ? 0 : FIRST_CYCLE_DELTA + (cycle - 1) * SUBSEQUENT_CYCLE_DELTA;
  const raw = base + integrateCycleAngle(u, cycle >= 1);
  return ((raw % TWO_PI) + TWO_PI) % TWO_PI;
}

export function computeTrapRingPulse(elapsedTime: number): number {
  const u = elapsedTime % TRAP_CYCLE_S;
  if (u < TRAP_OPEN_START_S) return 1;
  const openT = u - TRAP_OPEN_START_S;
  return 1 - 0.14 * (0.5 - 0.5 * Math.cos(openT * Math.PI * 3));
}

/**
 * Returns 0..1 pre-warning ramp in [3.2, 4.0) and holds 1 across the 0.25s door opening
 * transition [4.0, 4.25) so warning blends directly into open red without flashing cyan.
 */
export function computeTrapWarning(elapsedTime: number): number {
  const u = elapsedTime % TRAP_CYCLE_S;
  const warnStart = TRAP_OPEN_START_S - TRAP_WARNING_DURATION_S;
  const openEnd = TRAP_OPEN_START_S + TRAP_DOOR_ANIM_DURATION_S;
  if (u >= warnStart && u < TRAP_OPEN_START_S) {
    return (u - warnStart) / TRAP_WARNING_DURATION_S;
  }
  if (u >= TRAP_OPEN_START_S && u < openEnd) {
    return 1;
  }
  return 0;
}
