import {
  BLACK_HOLE_MAX_RADIUS,
  BLACK_HOLE_OPEN_DURATION,
  DROP_DISTANCE,
  FALL_VISUAL_DAMP_DOWN,
  FALL_VISUAL_DAMP_UP,
  REVEAL_RADIUS_MIN,
  REVEAL_RADIUS_SPAN,
  TRANSITION_LANDING_SOFT_RANGE,
} from './constants';

export type TransitionPhase = 'idle' | 'blackhole' | 'falling' | 'handoff';

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smootherstep01(x: number): number {
  const t = clamp01(x);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * Normalized 0-1 progress through a vertical drop for transition visuals.
 * Uses ease-in so intensity ramps up as the ball falls deeper.
 */
export function getTransitionVisualIntensity(
  currentY: number,
  targetY: number,
  startY: number | null,
): number {
  if (startY === null) return 0;
  const range = startY - targetY;
  if (range <= 1e-6) return 0;
  const clamped = clamp01((startY - currentY) / range);
  return clamped * clamped;
}

export function computeActiveOpacity(ballY: number): number {
  return clamp01(1 + ballY / 8);
}

export function computeNextOpacity(ballY: number, targetY: number): number {
  const revealDepth = DROP_DISTANCE * 0.78;
  const distToTarget = Math.abs(ballY - targetY);
  const raw = clamp01(1 - distToTarget / revealDepth);
  return raw * raw * (3 - 2 * raw);
}

export function computeRevealRadius(nextOpacity: number): number {
  return REVEAL_RADIUS_MIN + nextOpacity * REVEAL_RADIUS_SPAN;
}

export function computeBlackHoleRadius(elapsedSeconds: number): number {
  const t = clamp01(elapsedSeconds / BLACK_HOLE_OPEN_DURATION);
  const inv = 1 - t;
  return BLACK_HOLE_MAX_RADIUS * (1 - inv * inv * inv);
}

export function stepFallVisualIntensity(
  prevSmooth: number,
  targetY: number,
  startY: number | null,
  ballY: number,
  isTransitionActive: boolean,
  dt: number,
): number {
  let targetIntensity = 0;
  if (isTransitionActive) {
    targetIntensity = getTransitionVisualIntensity(ballY, targetY, startY);
    const dy = ballY - targetY;
    if (dy < TRANSITION_LANDING_SOFT_RANGE) {
      targetIntensity *= smootherstep01(dy / TRANSITION_LANDING_SOFT_RANGE);
    }
  }

  const damp = targetIntensity >= prevSmooth ? FALL_VISUAL_DAMP_UP : FALL_VISUAL_DAMP_DOWN;
  let nextSmooth = prevSmooth + (targetIntensity - prevSmooth) * Math.min(1, damp * dt);
  if (targetIntensity === 0 && Math.abs(nextSmooth) < 0.004) {
    nextSmooth = 0;
  }
  return nextSmooth;
}
