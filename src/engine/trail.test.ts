import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { TRAIL_LIFETIME, TRAIL_POINT_COUNT, TrailBuffer } from './trail';

function createBuffer(): {
  points: THREE.Vector4[];
  bounds: THREE.Vector4;
  trail: TrailBuffer;
} {
  const points = Array.from(
    { length: TRAIL_POINT_COUNT },
    () => new THREE.Vector4(0, 0, TRAIL_LIFETIME, 0),
  );
  const bounds = new THREE.Vector4(1e6, 1e6, -1e6, -1e6);
  return { points, bounds, trail: new TrailBuffer(points, bounds) };
}

describe('TrailBuffer', () => {
  it('records curved trajectory points and padded AABB bounds across turns', () => {
    const { points, bounds, trail } = createBuffer();
    const dt = 1 / 60;

    // Move along +X for 0.15s at speed 4.0 (0.30s total < TRAIL_LIFETIME)
    for (let i = 0; i < 9; i++) {
      const x = (i + 1) * dt * 4.0;
      trail.update(dt, x, 0, 4.0, 1.0, false);
    }
    const turnX = 9 * dt * 4.0; // 0.6

    // Turn 90 degrees along +Z for 0.15s
    for (let i = 0; i < 9; i++) {
      const z = (i + 1) * dt * 4.0;
      trail.update(dt, turnX, z, 4.0, 1.0, false);
    }

    expect(trail.activeCount).toBeGreaterThanOrEqual(4);
    expect(points[0].x).toBeCloseTo(turnX, 4);
    expect(points[0].y).toBeCloseTo(0.6, 4);
    expect(points[trail.activeCount - 1].y).toBeCloseTo(0, 4);

    expect(bounds.x).toBeLessThan(0);
    expect(bounds.z).toBeGreaterThan(turnX);
    expect(bounds.y).toBeLessThan(0);
    expect(bounds.w).toBeGreaterThan(0.6);
  });

  it('keeps existing trajectory visible while smoothly aging out after stopping at a wall', () => {
    const { points, bounds, trail } = createBuffer();
    const dt = 1 / 60;

    for (let i = 0; i < 12; i++) {
      trail.update(dt, (i + 1) * 0.05, 0, 4.5, 1.0, false);
    }
    const countBeforeStop = trail.activeCount;
    expect(countBeforeStop).toBeGreaterThanOrEqual(3);

    // Hit wall and stop cleanly (speed = 0); step 0.15s forward
    for (let i = 0; i < 9; i++) {
      trail.update(dt, 0.6, 0, 0, 1.0, false);
    }
    expect(trail.activeCount).toBeGreaterThanOrEqual(2);
    expect(points[0].x).toBeCloseTo(0.6, 4);
    expect(points[0].z).toBeGreaterThan(0.14);
    expect(points[0].w).toBeGreaterThan(0);
    expect(bounds.x).toBeLessThan(bounds.z);

    // Advance past TRAIL_LIFETIME -> points expire and bounds invalidate cleanly
    trail.update(TRAIL_LIFETIME, 0.6, 0, 0, 1.0, false);
    expect(trail.activeCount).toBe(0);
    expect(bounds.x).toBeGreaterThan(bounds.z);
  });

  it('pins a corner anchor immediately when forceCommitCorner is set on wall bounce', () => {
    const { points, trail } = createBuffer();
    trail.update(1 / 60, 0, 0, 5.0, 1.0, false);
    trail.update(1 / 60, 0.05, 0, 5.0, 1.0, false);
    expect(trail.activeCount).toBe(2);

    // Bounce corner happens after tiny displacement (< 0.18) with forceCommitCorner=true
    trail.update(1 / 60, 0.09, 0.03, 4.0, 1.0, true);
    expect(trail.activeCount).toBe(3);
    expect(points[1].x).toBeCloseTo(0.09, 4);
    expect(points[1].y).toBeCloseTo(0.03, 4);
  });

  it('resets state and invalidates bounds on clear()', () => {
    const { points, bounds, trail } = createBuffer();
    trail.seedWarmup();
    expect(trail.activeCount).toBe(2);
    expect(bounds.x).toBeLessThan(bounds.z);

    trail.clear();
    expect(trail.activeCount).toBe(0);
    expect(points[0].w).toBe(0);
    expect(points[0].z).toBe(TRAIL_LIFETIME);
    expect(bounds.x).toBeGreaterThan(bounds.z);
  });
});
