export const TRAP_CYCLE_S = 8;
export const TRAP_OPEN_START_S = 4;
/** Matches original trap door open/close lerp duration (0.25s). */
export const TRAP_DOOR_ANIM_SPEED = 4;

/**
 * Door slide progress 0 = closed (hole blocked), 1 = open, derived from elapsed time
 * so traps match physics immediately on maze load mid-session.
 */
export function computeTrapDoorProgress(elapsedTime: number): number {
  const dur = 1 / TRAP_DOOR_ANIM_SPEED;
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

export function computeTrapRingPulse(elapsedTime: number): number {
  const isOpen = (elapsedTime % TRAP_CYCLE_S) >= TRAP_OPEN_START_S;
  return isOpen ? Math.sin(elapsedTime * 8) * 0.2 + 0.8 : 1;
}
