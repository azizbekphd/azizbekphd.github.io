import type * as THREE from 'three';

export const TRAIL_POINT_COUNT = 10;
export const TRAIL_LIFETIME = 0.42;

const TRAIL_PADDING = 0.28;
const INVALID_MIN = 1e6;
const INVALID_MAX = -1e6;

/**
 * Zero-allocation trajectory ribbon buffer writing directly into shader uniforms:
 * - points[i]: (x, z, ageSeconds, speedStrength)
 * - bounds:    (minX, minZ, maxX, maxZ) padded by TRAIL_PADDING for fast AABB rejection
 */
export class TrailBuffer {
  private readonly points: THREE.Vector4[];
  private readonly bounds: THREE.Vector4;
  private count = 0;

  constructor(points: THREE.Vector4[], bounds: THREE.Vector4) {
    this.points = points;
    this.bounds = bounds;
    this.clear();
  }

  get activeCount(): number {
    return this.count;
  }

  clear(): void {
    this.count = 0;
    for (let i = 0; i < this.points.length; i++) {
      this.points[i].set(0, 0, TRAIL_LIFETIME, 0);
    }
    this.bounds.set(INVALID_MIN, INVALID_MIN, INVALID_MAX, INVALID_MAX);
  }

  seedWarmup(): void {
    this.clear();
    if (this.points.length < 2) return;
    this.points[0].set(0, 0, 0, 0.6);
    this.points[1].set(-0.3, 0, 0.1, 0.6);
    this.count = 2;
    this.bounds.set(-0.3 - TRAIL_PADDING, -TRAIL_PADDING, TRAIL_PADDING, TRAIL_PADDING);
  }

  update(
    dt: number,
    x: number,
    z: number,
    speed: number,
    heightFade: number,
    forceCommitCorner = false,
  ): void {
    for (let i = 0; i < this.count; i++) {
      this.points[i].z = Math.min(TRAIL_LIFETIME, this.points[i].z + dt);
    }

    while (
      this.count > 0 &&
      (this.points[this.count - 1].z >= TRAIL_LIFETIME || this.points[this.count - 1].w <= 0.001)
    ) {
      this.count--;
      this.points[this.count].set(0, 0, TRAIL_LIFETIME, 0);
    }

    const speedNorm = Math.max(0, Math.min(1, (speed - 0.65) / 6.5)) * heightFade;

    if (speedNorm > 0.015) {
      if (this.count < 2) {
        this.points[0].set(x, z, 0, speedNorm);
        this.points[1].set(x, z, 0, speedNorm);
        this.count = 2;
      } else {
        const jumpDx = x - this.points[0].x;
        const jumpDz = z - this.points[0].y;
        if (jumpDx * jumpDx + jumpDz * jumpDz > 2.25) {
          this.clear();
          this.points[0].set(x, z, 0, speedNorm);
          this.points[1].set(x, z, 0, speedNorm);
          this.count = 2;
        } else if (this.points[0].z > 0.025) {
          const nextCount = Math.min(this.count + 1, TRAIL_POINT_COUNT);
          for (let k = nextCount - 1; k >= 1; k--) {
            this.points[k].copy(this.points[k - 1]);
          }
          this.count = nextCount;
          this.points[0].set(x, z, 0, speedNorm);
        } else {
          this.points[0].set(x, z, 0, speedNorm);
          const dx = x - this.points[1].x;
          const dz = z - this.points[1].y;
          const distSq = dx * dx + dz * dz;
          const shouldCommit =
            (forceCommitCorner && distSq > 0.0004) ||
            distSq >= 0.18 * 0.18 ||
            (this.points[1].z >= 0.045 && distSq >= 0.04 * 0.04);
          if (shouldCommit) {
            const nextCount = Math.min(this.count + 1, TRAIL_POINT_COUNT);
            for (let k = nextCount - 1; k >= 2; k--) {
              this.points[k].copy(this.points[k - 1]);
            }
            this.count = nextCount;
            this.points[1].set(x, z, 0, speedNorm);
          }
        }
      }
    }

    if (this.count < 2) {
      if (this.count === 1) {
        this.points[0].set(0, 0, TRAIL_LIFETIME, 0);
        this.count = 0;
      }
      this.bounds.set(INVALID_MIN, INVALID_MIN, INVALID_MAX, INVALID_MAX);
      return;
    }

    let minX = INVALID_MIN;
    let minZ = INVALID_MIN;
    let maxX = INVALID_MAX;
    let maxZ = INVALID_MAX;
    let validCount = 0;

    for (let i = 0; i < this.count; i++) {
      const p = this.points[i];
      if (p.z < TRAIL_LIFETIME && p.w > 0.001) {
        if (p.x < minX) minX = p.x;
        if (p.y < minZ) minZ = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxZ) maxZ = p.y;
        validCount++;
      }
    }

    if (validCount < 2) {
      this.clear();
      return;
    }

    this.bounds.set(
      minX - TRAIL_PADDING,
      minZ - TRAIL_PADDING,
      maxX + TRAIL_PADDING,
      maxZ + TRAIL_PADDING,
    );
  }
}
