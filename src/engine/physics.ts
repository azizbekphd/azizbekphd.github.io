import {
  CELL_BOOST,
  CELL_BUMPER,
  CELL_CRYO,
  CELL_FRAGILE,
  CELL_LASER,
  CELL_PORTAL,
  CELL_RELAY,
  CELL_TELEPORT,
  CELL_TRAP,
  CELL_VOID,
  CELL_WALL,
  type CompiledMaze,
  type CompiledPortal,
} from '../maze/compiledMaze';
import {
  BALL_RADIUS,
  BLACK_HOLE_WALL_CLEARANCE,
  BOOST_ACCEL,
  BOOST_LANE_CENTER_ACCEL,
  BOOST_MAX_SPEED,
  BUMPER_MAX_BOUNCE_SPEED,
  BUMPER_MIN_BOUNCE_SPEED,
  BUMPER_RADIUS,
  BUMPER_RESTITUTION,
  CRYO_GRIP_SCALE,
  CRYO_LINEAR_DAMPING,
  DROP_DISTANCE,
  FIXED_DT,
  FRAGILE_HOLE_RADIUS,
  GRAVITY_LERP_IDLE_DESKTOP_60,
  GRAVITY_LERP_IDLE_MOBILE_60,
  GRAVITY_LERP_TRANSITION_60,
  GRAVITY_Y,
  LASER_BEAM_HALF_WIDTH,
  MAX_FRAME_DT,
  PORTAL_HOLE_RADIUS,
  PORTAL_TRIGGER_RADIUS,
  PORTAL_TRIGGER_Y,
  RELAY_TRIGGER_RADIUS,
  TELEPORT_EXIT_MAX_SPEED,
  TELEPORT_TRIGGER_RADIUS,
  TRANSITION_FALL_GRAVITY_Y,
  TRAP_HOLE_RADIUS,
  TRAP_TRIGGER_Y,
  WALL_HEIGHT,
  expLerpFactor,
} from './constants';
import type { TransitionPhase } from './transition';

export interface PhysicsTriggerEvent {
  kind: 'portal' | 'trap' | 'laser';
  destination?: string;
  x: number;
  y: number;
  z: number;
}

export interface PhysicsStepParams {
  maze: CompiledMaze;
  phase: TransitionPhase;
  controlsEnabled: boolean;
  isMobile: boolean;
  targetGravityX: number;
  targetGravityY: number;
  targetGravityZ: number;
  trapProgress: number;
  trapPhysicsOpen: boolean;
  trapProgressByIndex?: Float32Array;
  trapOpenByIndex?: Uint8Array;
  portalUnlocked?: boolean;
  fragileCollapsedByIndex?: Uint8Array;
  relayCollectedByIndex?: Uint8Array;
  laserActiveByIndex?: Uint8Array;
  teleportCooldownActive?: boolean;
  teleportBlockedIndex?: number;
  transitionTargetX: number;
  transitionTargetZ: number;
  blackHoleX?: number;
  blackHoleZ?: number;
  blackHoleRadius?: number;
  blackHoleDir?: number;
}

export interface PhysicsStepResult {
  trigger: PhysicsTriggerEvent | null;
  enteredFall: boolean;
  enteredHandoff: boolean;
  landed: boolean;
  substeps: number;
}

const WALL_RESTITUTION = 0.12;
const RIM_RESTITUTION = 0.05;
const SUCTION_RADIUS = 1.0;
const PORTAL_SUCTION_HORIZ = 18.0;
const PORTAL_SUCTION_VERT = -2.5;
const TRAP_SUCTION_HORIZ = 30.0;
const TRAP_SUCTION_VERT = -6.0;
const BLACK_HOLE_SUCTION_HORIZ = 68.0;
const BLACK_HOLE_SUCTION_VERT = -105.0;
const BLACK_HOLE_SWIRL_ACCEL = 18.0;
const HANDOFF_ENTER_HEIGHT = 2.5;
const TRAP_ANTI_ELEVATION_Y = -0.15;
const FRAGILE_SUCTION_RADIUS = 0.65;

function isPortalLocked(portal: CompiledPortal, params: PhysicsStepParams): boolean {
  return portal.locked && params.portalUnlocked !== true;
}

function isTrapOpenAt(trapIdx: number, params: PhysicsStepParams): boolean {
  if (params.trapOpenByIndex && trapIdx >= 0 && trapIdx < params.trapOpenByIndex.length) {
    return params.trapOpenByIndex[trapIdx] !== 0;
  }
  return params.trapPhysicsOpen;
}

function getTrapProgressAt(trapIdx: number, params: PhysicsStepParams): number {
  if (params.trapProgressByIndex && trapIdx >= 0 && trapIdx < params.trapProgressByIndex.length) {
    return params.trapProgressByIndex[trapIdx];
  }
  return params.trapProgress;
}

function isFragileCollapsedAt(fragIdx: number, params: PhysicsStepParams): boolean {
  return (
    params.fragileCollapsedByIndex !== undefined &&
    fragIdx >= 0 &&
    fragIdx < params.fragileCollapsedByIndex.length &&
    params.fragileCollapsedByIndex[fragIdx] !== 0
  );
}

function isLaserActiveAt(laserIdx: number, params: PhysicsStepParams): boolean {
  return (
    params.laserActiveByIndex !== undefined &&
    laserIdx >= 0 &&
    laserIdx < params.laserActiveByIndex.length &&
    params.laserActiveByIndex[laserIdx] !== 0
  );
}

function isCryoAtBall(maze: CompiledMaze, x: number, z: number): boolean {
  if (maze.cryos.length === 0) return false;
  const gx = Math.floor(x + maze.halfWidth);
  const gz = Math.floor(z + maze.halfHeight);
  if (gx < 0 || gx >= maze.width || gz < 0 || gz >= maze.height) return false;
  return maze.cells[gz * maze.width + gx] === CELL_CRYO;
}

function isWallCell(maze: CompiledMaze, gx: number, gz: number): boolean {
  if (gx < 0 || gx >= maze.width || gz < 0 || gz >= maze.height) return true;
  const cell = maze.cells[gz * maze.width + gx];
  return cell === CELL_WALL || cell === CELL_VOID;
}

export function computeBlackHoleCenter(
  maze: CompiledMaze,
  x: number,
  z: number,
  clearance = BLACK_HOLE_WALL_CLEARANCE,
): [number, number] {
  let cx = x;
  let cz = z;
  const rSq = clearance * clearance;

  const resolvePass = (facesOnly: boolean): void => {
    const baseGX = Math.floor(cx + maze.halfWidth);
    const baseGZ = Math.floor(cz + maze.halfHeight);
    for (let dz = -1; dz <= 1; dz++) {
      const gz = baseGZ + dz;
      for (let dx = -1; dx <= 1; dx++) {
        const gx = baseGX + dx;
        if (!isWallCell(maze, gx, gz)) continue;

        const minX = gx - maze.halfWidth;
        const maxX = minX + 1.0;
        const minZ = gz - maze.halfHeight;
        const maxZ = minZ + 1.0;

        const closestX = cx < minX ? minX : cx > maxX ? maxX : cx;
        const closestZ = cz < minZ ? minZ : cz > maxZ ? maxZ : cz;
        const diffX = cx - closestX;
        const diffZ = cz - closestZ;
        if (facesOnly && Math.abs(diffX) >= 1e-7 && Math.abs(diffZ) >= 1e-7) continue;

        const distSq = diffX * diffX + diffZ * diffZ;
        if (distSq >= rSq) continue;

        if (distSq < 1e-12) {
          const penLeft = cx - minX;
          const penRight = maxX - cx;
          const penTop = cz - minZ;
          const penBottom = maxZ - cz;
          const minPen = Math.min(penLeft, penRight, penTop, penBottom);
          if (minPen === penLeft) cx -= minPen + clearance;
          else if (minPen === penRight) cx += minPen + clearance;
          else if (minPen === penTop) cz -= minPen + clearance;
          else cz += minPen + clearance;
        } else {
          const dist = Math.sqrt(distSq);
          const pen = clearance - dist;
          cx += (diffX / dist) * pen;
          cz += (diffZ / dist) * pen;
        }
      }
    }
  };

  resolvePass(true);
  resolvePass(false);
  return [cx, cz];
}

export class MazePhysics {
  x = 0;
  y = 0.5;
  z = 0;
  prevX = 0;
  prevY = 0.5;
  prevZ = 0;

  vx = 0;
  vy = 0;
  vz = 0;

  qx = 0;
  qy = 0;
  qz = 0;
  qw = 1;
  prevQx = 0;
  prevQy = 0;
  prevQz = 0;
  prevQw = 1;

  gx = 0;
  gy = GRAVITY_Y;
  gz = 0;

  accumulator = 0;
  triggered = false;
  lastImpactSpeed = 0;
  lastImpactX = 0;
  lastImpactZ = 0;
  lastBumperHitIndex = -1;
  lastBumperHitSpeed = 0;
  lastBumperHitX = 0;
  lastBumperHitZ = 0;
  lastRelayActivatedIndex = -1;
  lastFragileTouchedIndex = -1;
  lastTeleporterEnteredIndex = -1;
  onBoost = false;
  onCryo = false;

  resetAt(x: number, y: number, z: number): void {
    this.x = x;
    this.y = y;
    this.z = z;
    this.prevX = x;
    this.prevY = y;
    this.prevZ = z;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.qx = 0;
    this.qy = 0;
    this.qz = 0;
    this.qw = 1;
    this.prevQx = 0;
    this.prevQy = 0;
    this.prevQz = 0;
    this.prevQw = 1;
    this.gx = 0;
    this.gy = GRAVITY_Y;
    this.gz = 0;
    this.accumulator = 0;
    this.triggered = false;
    this.lastImpactSpeed = 0;
    this.lastImpactX = 0;
    this.lastImpactZ = 0;
    this.lastBumperHitIndex = -1;
    this.lastBumperHitSpeed = 0;
    this.lastBumperHitX = 0;
    this.lastBumperHitZ = 0;
    this.lastRelayActivatedIndex = -1;
    this.lastFragileTouchedIndex = -1;
    this.lastTeleporterEnteredIndex = -1;
    this.onBoost = false;
    this.onCryo = false;
  }

  /**
   * Shifts both current and previous ball transforms identically so interpolation
   * stays seamless when swapping active and next maze slots.
   */
  shiftPosition(dx: number, dy: number, dz: number): void {
    this.x += dx;
    this.y += dy;
    this.z += dz;
    this.prevX += dx;
    this.prevY += dy;
    this.prevZ += dz;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.prevQx = this.qx;
    this.prevQy = this.qy;
    this.prevQz = this.qz;
    this.prevQw = this.qw;
    this.triggered = false;
    this.lastImpactSpeed = 0;
    this.lastBumperHitIndex = -1;
    this.lastBumperHitSpeed = 0;
    this.lastRelayActivatedIndex = -1;
    this.lastFragileTouchedIndex = -1;
    this.lastTeleporterEnteredIndex = -1;
    this.onBoost = false;
    this.onCryo = false;
  }

  teleportTo(x: number, z: number, maxExitSpeed = TELEPORT_EXIT_MAX_SPEED): void {
    this.x = x;
    this.prevX = x;
    this.z = z;
    this.prevZ = z;
    this.y = BALL_RADIUS;
    this.prevY = BALL_RADIUS;
    this.vy = 0;
    this.prevQx = this.qx;
    this.prevQy = this.qy;
    this.prevQz = this.qz;
    this.prevQw = this.qw;
    const hSpeed = Math.hypot(this.vx, this.vz);
    if (hSpeed > maxExitSpeed) {
      const scale = maxExitSpeed / hSpeed;
      this.vx *= scale;
      this.vz *= scale;
    }
    this.lastImpactSpeed = 0;
    this.lastBumperHitIndex = -1;
    this.lastBumperHitSpeed = 0;
    this.lastFragileTouchedIndex = -1;
    this.lastTeleporterEnteredIndex = -1;
    this.onBoost = false;
    this.onCryo = false;
  }

  getInterpolationAlpha(): number {
    return this.accumulator / FIXED_DT;
  }

  getInterpolatedPosition(out: { x: number; y: number; z: number }): void {
    const a = this.accumulator / FIXED_DT;
    out.x = this.prevX + (this.x - this.prevX) * a;
    out.y = this.prevY + (this.y - this.prevY) * a;
    out.z = this.prevZ + (this.z - this.prevZ) * a;
  }

  getInterpolatedQuaternion(out: { x: number; y: number; z: number; w: number }): void {
    const a = this.accumulator / FIXED_DT;
    let bx = this.qx;
    let by = this.qy;
    let bz = this.qz;
    let bw = this.qw;

    const dot = this.prevQx * bx + this.prevQy * by + this.prevQz * bz + this.prevQw * bw;
    if (dot < 0) {
      bx = -bx;
      by = -by;
      bz = -bz;
      bw = -bw;
    }

    const x = this.prevQx + (bx - this.prevQx) * a;
    const y = this.prevQy + (by - this.prevQy) * a;
    const z = this.prevQz + (bz - this.prevQz) * a;
    const w = this.prevQw + (bw - this.prevQw) * a;
    const invLen = 1 / (Math.hypot(x, y, z, w) || 1);
    out.x = x * invLen;
    out.y = y * invLen;
    out.z = z * invLen;
    out.w = w * invLen;
  }

  step(frameDt: number, params: PhysicsStepParams): PhysicsStepResult {
    const clampedDt = frameDt > MAX_FRAME_DT ? MAX_FRAME_DT : frameDt < 0 ? 0 : frameDt;
    this.accumulator += clampedDt;

    let trigger: PhysicsTriggerEvent | null = null;
    let enteredFall = false;
    let enteredHandoff = false;
    let landed = false;
    let substeps = 0;
    this.lastImpactSpeed = 0;
    this.lastBumperHitIndex = -1;
    this.lastBumperHitSpeed = 0;
    this.lastRelayActivatedIndex = -1;
    this.lastFragileTouchedIndex = -1;
    this.lastTeleporterEnteredIndex = -1;
    this.onBoost = false;
    this.onCryo = false;

    let currentPhase = params.phase;

    while (this.accumulator >= FIXED_DT) {
      this.accumulator -= FIXED_DT;
      substeps++;

      this.prevX = this.x;
      this.prevY = this.y;
      this.prevZ = this.z;
      this.prevQx = this.qx;
      this.prevQy = this.qy;
      this.prevQz = this.qz;
      this.prevQw = this.qw;

      if (currentPhase === 'idle') {
        const event = this.stepIdleSubstep(FIXED_DT, params);
        if (event && !trigger) {
          trigger = event;
        }
      } else if (currentPhase === 'blackhole') {
        const res = this.stepBlackHoleSubstep(FIXED_DT, params);
        if (res.enteredFall) {
          enteredFall = true;
          break;
        }
      } else {
        const res = this.stepTransitionSubstep(FIXED_DT, currentPhase, params);
        if (res.enteredHandoff) {
          enteredHandoff = true;
          currentPhase = 'handoff';
        }
        if (res.landed) {
          landed = true;
          break;
        }
      }
    }

    return { trigger, enteredFall, enteredHandoff, landed, substeps };
  }

  private stepIdleSubstep(dt: number, params: PhysicsStepParams): PhysicsTriggerEvent | null {
    const gFactor = expLerpFactor(
      params.isMobile ? GRAVITY_LERP_IDLE_MOBILE_60 : GRAVITY_LERP_IDLE_DESKTOP_60,
      dt,
    );
    const desiredGX = params.controlsEnabled ? params.targetGravityX : 0;
    const desiredGY = params.controlsEnabled ? params.targetGravityY : GRAVITY_Y;
    const desiredGZ = params.controlsEnabled ? params.targetGravityZ : 0;

    this.gx += (desiredGX - this.gx) * gFactor;
    this.gy += (desiredGY - this.gy) * gFactor;
    this.gz += (desiredGZ - this.gz) * gFactor;

    const onCryo =
      Math.abs(this.y - BALL_RADIUS) < 0.06 && isCryoAtBall(params.maze, this.x, this.z);
    if (onCryo) {
      this.onCryo = true;
    }
    const gripScale = onCryo ? CRYO_GRIP_SCALE : 1.0;

    this.vx += this.gx * gripScale * dt;
    this.vy += this.gy * dt;
    this.vz += this.gz * gripScale * dt;

    const linearDamping = onCryo ? CRYO_LINEAR_DAMPING : params.isMobile ? 0.1 : 0.055;
    const damp = Math.exp(-linearDamping * dt);
    this.vx *= damp;
    this.vy *= damp;
    this.vz *= damp;

    // Apply directional boost pad acceleration when grounded
    if (Math.abs(this.y - BALL_RADIUS) < 0.06) {
      this.applyBoost(dt, params.maze);
    }

    // Apply portal, open-trap, and collapsed-fragile radial suction near floor level
    if (this.y > -0.6) {
      this.applySuction(dt, params);
    }

    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.z += this.vz * dt;

    // 1. Wall AABB collisions (face contacts resolved before corner contacts)
    if (this.y - BALL_RADIUS < WALL_HEIGHT && this.y + BALL_RADIUS > -0.05) {
      this.resolveWallCollisions(params.maze);
    }

    // 2. Pinball bumper collisions (re-check walls if a bumper nudged the ball)
    if (
      params.maze.bumpers.length > 0 &&
      this.y - BALL_RADIUS < 0.45 &&
      this.y + BALL_RADIUS > -0.05
    ) {
      if (this.resolveBumperCollisions(params.maze)) {
        this.resolveWallCollisions(params.maze);
      }
    }

    // 3. Floor + circular portal/trap/fragile rim collisions
    this.resolveFloorAndOpenings(params.maze, params);

    // 4. Rolling ball orientation + grounded fragile touch and relay pickup
    if (Math.abs(this.y - BALL_RADIUS) < 0.05) {
      this.integrateRollingRotation(dt);
      this.checkGroundedContacts(params);
    }

    // 5. Portal, trap, and collapsed fragile triggers
    if (!this.triggered) {
      return this.checkTriggers(params.maze, params);
    }

    return null;
  }

  private applyBoost(dt: number, maze: CompiledMaze): void {
    if (maze.boosts.length === 0) return;
    const gx = Math.floor(this.x + maze.halfWidth);
    const gz = Math.floor(this.z + maze.halfHeight);
    if (gx < 0 || gx >= maze.width || gz < 0 || gz >= maze.height) return;
    const idx = gz * maze.width + gx;
    if (maze.cells[idx] !== CELL_BOOST) return;
    const boostIdx = maze.boostIndexByCell[idx];
    if (boostIdx < 0) return;
    this.onBoost = true;
    const boost = maze.boosts[boostIdx];

    this.vx += boost.dirX * BOOST_ACCEL * dt;
    this.vz += boost.dirZ * BOOST_ACCEL * dt;

    const perpX = -boost.dirZ;
    const perpZ = boost.dirX;
    const perpOffset = (this.x - boost.x) * perpX + (this.z - boost.z) * perpZ;
    this.vx -= perpX * perpOffset * BOOST_LANE_CENTER_ACCEL * dt;
    this.vz -= perpZ * perpOffset * BOOST_LANE_CENTER_ACCEL * dt;

    const hSpeed = Math.hypot(this.vx, this.vz);
    if (hSpeed > BOOST_MAX_SPEED) {
      const scale = BOOST_MAX_SPEED / hSpeed;
      this.vx *= scale;
      this.vz *= scale;
    }
  }

  private applySuction(dt: number, params: PhysicsStepParams): void {
    const { maze } = params;
    const baseGX = Math.floor(this.x + maze.halfWidth);
    const baseGZ = Math.floor(this.z + maze.halfHeight);
    const radiusSq = SUCTION_RADIUS * SUCTION_RADIUS;
    const fragRadiusSq = FRAGILE_SUCTION_RADIUS * FRAGILE_SUCTION_RADIUS;

    for (let dz = -1; dz <= 1; dz++) {
      const gz = baseGZ + dz;
      if (gz < 0 || gz >= maze.height) continue;
      const rowOffset = gz * maze.width;
      for (let dx = -1; dx <= 1; dx++) {
        const gx = baseGX + dx;
        if (gx < 0 || gx >= maze.width) continue;
        const idx = rowOffset + gx;
        const cellType = maze.cells[idx];

        if (cellType === CELL_PORTAL) {
          const portalIdx = maze.portalIndexByCell[idx];
          if (portalIdx >= 0) {
            const p = maze.portals[portalIdx];
            if (isPortalLocked(p, params)) continue;
            const toX = p.x - this.x;
            const toZ = p.z - this.z;
            const distSq = toX * toX + toZ * toZ;
            if (distSq < radiusSq && distSq > 1e-10) {
              const dist = Math.sqrt(distSq);
              const pull = PORTAL_SUCTION_HORIZ * (1 - dist / SUCTION_RADIUS);
              this.vx += (toX / dist) * pull * dt;
              this.vy += PORTAL_SUCTION_VERT * dt;
              this.vz += (toZ / dist) * pull * dt;
            }
          }
        } else if (cellType === CELL_TRAP) {
          const trapIdx = maze.trapIndexByCell[idx];
          if (
            trapIdx >= 0 &&
            isTrapOpenAt(trapIdx, params) &&
            getTrapProgressAt(trapIdx, params) > 0.6
          ) {
            const t = maze.traps[trapIdx];
            const toX = t.x - this.x;
            const toZ = t.z - this.z;
            const distSq = toX * toX + toZ * toZ;
            if (distSq < radiusSq && distSq > 1e-10) {
              const dist = Math.sqrt(distSq);
              const pull = TRAP_SUCTION_HORIZ * (1 - dist / SUCTION_RADIUS);
              this.vx += (toX / dist) * pull * dt;
              this.vy += TRAP_SUCTION_VERT * dt;
              this.vz += (toZ / dist) * pull * dt;
            }
          }
        } else if (cellType === CELL_FRAGILE) {
          const fragIdx = maze.fragileIndexByCell[idx];
          if (fragIdx >= 0 && isFragileCollapsedAt(fragIdx, params)) {
            const f = maze.fragiles[fragIdx];
            const toX = f.x - this.x;
            const toZ = f.z - this.z;
            const distSq = toX * toX + toZ * toZ;
            if (distSq < fragRadiusSq && distSq > 1e-10) {
              const dist = Math.sqrt(distSq);
              const pull = TRAP_SUCTION_HORIZ * (1 - dist / FRAGILE_SUCTION_RADIUS);
              this.vx += (toX / dist) * pull * dt;
              this.vy += TRAP_SUCTION_VERT * dt;
              this.vz += (toZ / dist) * pull * dt;
            }
          }
        }
      }
    }
  }

  private resolveBumperCollisions(maze: CompiledMaze): boolean {
    const baseGX = Math.floor(this.x + maze.halfWidth);
    const baseGZ = Math.floor(this.z + maze.halfHeight);
    const minDist = BUMPER_RADIUS + BALL_RADIUS;
    const minDistSq = minDist * minDist;
    let bumped = false;

    for (let dz = -1; dz <= 1; dz++) {
      const gz = baseGZ + dz;
      if (gz < 0 || gz >= maze.height) continue;
      const rowOffset = gz * maze.width;
      for (let dx = -1; dx <= 1; dx++) {
        const gx = baseGX + dx;
        if (gx < 0 || gx >= maze.width) continue;
        const idx = rowOffset + gx;
        if (maze.cells[idx] !== CELL_BUMPER) continue;
        const bumperIdx = maze.bumperIndexByCell[idx];
        if (bumperIdx < 0) continue;

        const bmp = maze.bumpers[bumperIdx];
        const diffX = this.x - bmp.x;
        const diffZ = this.z - bmp.z;
        const distSq = diffX * diffX + diffZ * diffZ;
        if (distSq >= minDistSq) continue;

        let nx = 1;
        let nz = 0;
        let dist = 0;
        if (distSq > 1e-12) {
          dist = Math.sqrt(distSq);
          nx = diffX / dist;
          nz = diffZ / dist;
        }
        const penetration = minDist - dist;
        this.x += nx * penetration;
        this.z += nz * penetration;
        bumped = true;

        const vn = this.vx * nx + this.vz * nz;
        if (vn < 0.1) {
          const vtX = this.vx - vn * nx;
          const vtZ = this.vz - vn * nz;
          const outSpeed = Math.min(
            BUMPER_MAX_BOUNCE_SPEED,
            Math.max(BUMPER_MIN_BOUNCE_SPEED, -vn * BUMPER_RESTITUTION),
          );
          this.vx = vtX + nx * outSpeed;
          this.vz = vtZ + nz * outSpeed;

          const hSpeed = Math.hypot(this.vx, this.vz);
          if (hSpeed > BUMPER_MAX_BOUNCE_SPEED) {
            const scale = BUMPER_MAX_BOUNCE_SPEED / hSpeed;
            this.vx *= scale;
            this.vz *= scale;
          }

          if (outSpeed > this.lastBumperHitSpeed) {
            this.lastBumperHitIndex = bumperIdx;
            this.lastBumperHitSpeed = outSpeed;
            this.lastBumperHitX = bmp.x + nx * BUMPER_RADIUS;
            this.lastBumperHitZ = bmp.z + nz * BUMPER_RADIUS;
          }
        }
      }
    }

    return bumped;
  }

  private checkGroundedContacts(params: PhysicsStepParams): void {
    const { maze } = params;
    const gx = Math.floor(this.x + maze.halfWidth);
    const gz = Math.floor(this.z + maze.halfHeight);
    if (gx < 0 || gx >= maze.width || gz < 0 || gz >= maze.height) return;

    const currIdx = gz * maze.width + gx;
    const currCell = maze.cells[currIdx];
    if (currCell === CELL_FRAGILE) {
      const fragIdx = maze.fragileIndexByCell[currIdx];
      if (fragIdx >= 0 && !isFragileCollapsedAt(fragIdx, params)) {
        this.lastFragileTouchedIndex = fragIdx;
      }
    } else if (
      currCell === CELL_TELEPORT &&
      this.lastTeleporterEnteredIndex < 0 &&
      !params.teleportCooldownActive
    ) {
      const tpIdx = maze.teleporterIndexByCell[currIdx];
      if (tpIdx >= 0 && tpIdx !== params.teleportBlockedIndex) {
        const tp = maze.teleporters[tpIdx];
        if (tp.targetIndex >= 0) {
          const diffX = this.x - tp.x;
          const diffZ = this.z - tp.z;
          if (diffX * diffX + diffZ * diffZ <= TELEPORT_TRIGGER_RADIUS * TELEPORT_TRIGGER_RADIUS) {
            this.lastTeleporterEnteredIndex = tpIdx;
          }
        }
      }
    }

    if (maze.relays.length === 0) return;
    const radiusSq = RELAY_TRIGGER_RADIUS * RELAY_TRIGGER_RADIUS;
    for (let dz = -1; dz <= 1; dz++) {
      const nz = gz + dz;
      if (nz < 0 || nz >= maze.height) continue;
      const rowOffset = nz * maze.width;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = gx + dx;
        if (nx < 0 || nx >= maze.width) continue;
        const idx = rowOffset + nx;
        if (maze.cells[idx] !== CELL_RELAY) continue;
        const relayIdx = maze.relayIndexByCell[idx];
        if (relayIdx < 0) continue;
        if (
          params.relayCollectedByIndex &&
          relayIdx < params.relayCollectedByIndex.length &&
          params.relayCollectedByIndex[relayIdx] !== 0
        ) {
          continue;
        }
        const relay = maze.relays[relayIdx];
        const diffX = this.x - relay.x;
        const diffZ = this.z - relay.z;
        if (diffX * diffX + diffZ * diffZ <= radiusSq) {
          this.lastRelayActivatedIndex = relayIdx;
        }
      }
    }
  }

  private resolveWallCollisions(maze: CompiledMaze): void {
    const baseGX = Math.floor(this.x + maze.halfWidth);
    const baseGZ = Math.floor(this.z + maze.halfHeight);
    const rSq = BALL_RADIUS * BALL_RADIUS;

    // Pass 1: Axis-aligned face contacts (eliminates corridor wall-seam snags)
    for (let dz = -1; dz <= 1; dz++) {
      const gz = baseGZ + dz;
      for (let dx = -1; dx <= 1; dx++) {
        const gx = baseGX + dx;
        if (!isWallCell(maze, gx, gz)) continue;

        const minX = gx - maze.halfWidth;
        const maxX = minX + 1.0;
        const minZ = gz - maze.halfHeight;
        const maxZ = minZ + 1.0;

        const closestX = this.x < minX ? minX : this.x > maxX ? maxX : this.x;
        const closestZ = this.z < minZ ? minZ : this.z > maxZ ? maxZ : this.z;

        const diffX = this.x - closestX;
        const diffZ = this.z - closestZ;
        const isFace = Math.abs(diffX) < 1e-7 || Math.abs(diffZ) < 1e-7;
        if (!isFace) continue;

        const distSq = diffX * diffX + diffZ * diffZ;
        if (distSq >= rSq) continue;

        this.pushOutWallContact(diffX, diffZ, distSq, minX, maxX, minZ, maxZ);
      }
    }

    // Pass 2: Corner contacts
    for (let dz = -1; dz <= 1; dz++) {
      const gz = baseGZ + dz;
      for (let dx = -1; dx <= 1; dx++) {
        const gx = baseGX + dx;
        if (!isWallCell(maze, gx, gz)) continue;

        const minX = gx - maze.halfWidth;
        const maxX = minX + 1.0;
        const minZ = gz - maze.halfHeight;
        const maxZ = minZ + 1.0;

        const closestX = this.x < minX ? minX : this.x > maxX ? maxX : this.x;
        const closestZ = this.z < minZ ? minZ : this.z > maxZ ? maxZ : this.z;

        const diffX = this.x - closestX;
        const diffZ = this.z - closestZ;
        const distSq = diffX * diffX + diffZ * diffZ;
        if (distSq >= rSq) continue;

        this.pushOutWallContact(diffX, diffZ, distSq, minX, maxX, minZ, maxZ);
      }
    }
  }

  private pushOutWallContact(
    diffX: number,
    diffZ: number,
    distSq: number,
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
  ): void {
    let nx = 0;
    let nz = 0;
    let penetration = 0;

    if (distSq < 1e-12) {
      const penLeft = this.x - minX;
      const penRight = maxX - this.x;
      const penTop = this.z - minZ;
      const penBottom = maxZ - this.z;
      const minPen = Math.min(penLeft, penRight, penTop, penBottom);
      if (minPen === penLeft) nx = -1;
      else if (minPen === penRight) nx = 1;
      else if (minPen === penTop) nz = -1;
      else nz = 1;
      penetration = minPen + BALL_RADIUS;
    } else {
      const dist = Math.sqrt(distSq);
      nx = diffX / dist;
      nz = diffZ / dist;
      penetration = BALL_RADIUS - dist;
    }

    this.x += nx * penetration;
    this.z += nz * penetration;

    const vn = this.vx * nx + this.vz * nz;
    if (vn < 0) {
      const impactSpeed = -vn;
      if (impactSpeed > this.lastImpactSpeed) {
        this.lastImpactSpeed = impactSpeed;
        this.lastImpactX = this.x - nx * BALL_RADIUS;
        this.lastImpactZ = this.z - nz * BALL_RADIUS;
      }
      const impulse = (1 + WALL_RESTITUTION) * vn;
      this.vx -= impulse * nx;
      this.vz -= impulse * nz;
    }
  }

  private resolveFloorAndOpenings(maze: CompiledMaze, params: PhysicsStepParams): void {
    const gx = Math.floor(this.x + maze.halfWidth);
    const gz = Math.floor(this.z + maze.halfHeight);

    let rHole = 0;
    let holeCX = 0;
    let holeCZ = 0;

    if (gx >= 0 && gx < maze.width && gz >= 0 && gz < maze.height) {
      const idx = gz * maze.width + gx;
      const cellType = maze.cells[idx];
      if (cellType === CELL_PORTAL) {
        const portalIdx = maze.portalIndexByCell[idx];
        if (portalIdx >= 0 && !isPortalLocked(maze.portals[portalIdx], params)) {
          rHole = PORTAL_HOLE_RADIUS;
          holeCX = gx - maze.halfWidth + 0.5;
          holeCZ = gz - maze.halfHeight + 0.5;
        }
      } else if (cellType === CELL_TRAP) {
        const trapIdx = maze.trapIndexByCell[idx];
        if (trapIdx >= 0 && (isTrapOpenAt(trapIdx, params) || this.y < TRAP_ANTI_ELEVATION_Y)) {
          rHole = TRAP_HOLE_RADIUS;
          holeCX = gx - maze.halfWidth + 0.5;
          holeCZ = gz - maze.halfHeight + 0.5;
        }
      } else if (cellType === CELL_FRAGILE) {
        const fragIdx = maze.fragileIndexByCell[idx];
        if (
          fragIdx >= 0 &&
          (isFragileCollapsedAt(fragIdx, params) || this.y < TRAP_ANTI_ELEVATION_Y)
        ) {
          rHole = FRAGILE_HOLE_RADIUS;
          holeCX = maze.fragiles[fragIdx].x;
          holeCZ = maze.fragiles[fragIdx].z;
        }
      }
    }

    this.resolveCircularOpeningAndFloor(holeCX, holeCZ, rHole);
  }

  private resolveCircularOpeningAndFloor(holeCX: number, holeCZ: number, rHole: number): void {
    if (rHole > 0) {
      const relX = this.x - holeCX;
      const relZ = this.z - holeCZ;
      const d = Math.hypot(relX, relZ);

      if (d < rHole) {
        const closestY = this.y < -1.0 ? -1.0 : this.y > 0.0 ? 0.0 : this.y;
        const radialGap = rHole - d;
        const dy = this.y - closestY;
        const distSq = radialGap * radialGap + dy * dy;

        if (distSq < BALL_RADIUS * BALL_RADIUS && distSq > 1e-10) {
          const dist = Math.sqrt(distSq);
          let nx = 0;
          let ny = 1;
          let nz = 0;
          if (d > 1e-6) {
            const rx = relX / d;
            const rz = relZ / d;
            nx = -rx * (radialGap / dist);
            ny = dy / dist;
            nz = -rz * (radialGap / dist);
          }
          const penetration = BALL_RADIUS - dist;

          this.x += nx * penetration;
          this.y += ny * penetration;
          this.z += nz * penetration;

          const vn = this.vx * nx + this.vy * ny + this.vz * nz;
          if (vn < 0) {
            const impulse = (1 + RIM_RESTITUTION) * vn;
            this.vx -= impulse * nx;
            this.vy -= impulse * ny;
            this.vz -= impulse * nz;
          }
        }
        return;
      }
    }

    // Solid floor support (guarded against elevating a ball that already entered a trap/black-hole shaft)
    if (this.y < BALL_RADIUS && this.y > TRAP_ANTI_ELEVATION_Y) {
      this.y = BALL_RADIUS;
      if (this.vy < 0) {
        this.vy = 0;
      }
    }
  }

  private integrateRollingRotation(dt: number): void {
    const wx = this.vz / BALL_RADIUS;
    const wz = -this.vx / BALL_RADIUS;
    const speedSq = wx * wx + wz * wz;
    if (speedSq < 1e-8) return;

    const halfDt = 0.5 * dt;
    const dqx = wx * halfDt;
    const dqz = wz * halfDt;

    const qx = this.qx;
    const qy = this.qy;
    const qz = this.qz;
    const qw = this.qw;

    const nextX = qx + (dqx * qw - dqz * qy);
    const nextY = qy + (dqx * qz + dqz * qx);
    const nextZ = qz + (dqz * qw - dqx * qy);
    const nextW = qw - (dqx * qx + dqz * qz);

    const invLen = 1 / (Math.hypot(nextX, nextY, nextZ, nextW) || 1);
    this.qx = nextX * invLen;
    this.qy = nextY * invLen;
    this.qz = nextZ * invLen;
    this.qw = nextW * invLen;
  }

  private checkTriggers(maze: CompiledMaze, params: PhysicsStepParams): PhysicsTriggerEvent | null {
    const gx = Math.floor(this.x + maze.halfWidth);
    const gz = Math.floor(this.z + maze.halfHeight);
    if (gx < 0 || gx >= maze.width || gz < 0 || gz >= maze.height) return null;

    const idx = gz * maze.width + gx;
    const cellType = maze.cells[idx];

    if (cellType === CELL_PORTAL) {
      const portalIdx = maze.portalIndexByCell[idx];
      if (portalIdx >= 0) {
        const portal = maze.portals[portalIdx];
        if (isPortalLocked(portal, params)) return null;
        const dist = Math.hypot(this.x - portal.x, this.z - portal.z);
        if (dist < PORTAL_TRIGGER_RADIUS && this.y <= PORTAL_TRIGGER_Y) {
          this.triggered = true;
          return {
            kind: 'portal',
            destination: portal.destination,
            x: this.x,
            y: this.y,
            z: this.z,
          };
        }
      }
    } else if (cellType === CELL_TRAP) {
      const trapIdx = maze.trapIndexByCell[idx];
      if (trapIdx >= 0 && (isTrapOpenAt(trapIdx, params) || this.y < TRAP_ANTI_ELEVATION_Y)) {
        const trap = maze.traps[trapIdx];
        const dist = Math.hypot(this.x - trap.x, this.z - trap.z);
        if (dist < TRAP_HOLE_RADIUS && this.y <= TRAP_TRIGGER_Y) {
          this.triggered = true;
          return {
            kind: 'trap',
            x: this.x,
            y: this.y,
            z: this.z,
          };
        }
      }
    } else if (cellType === CELL_FRAGILE) {
      const fragIdx = maze.fragileIndexByCell[idx];
      if (
        fragIdx >= 0 &&
        (isFragileCollapsedAt(fragIdx, params) || this.y < TRAP_ANTI_ELEVATION_Y)
      ) {
        const frag = maze.fragiles[fragIdx];
        const dist = Math.hypot(this.x - frag.x, this.z - frag.z);
        if (dist < FRAGILE_HOLE_RADIUS && this.y <= TRAP_TRIGGER_Y) {
          this.triggered = true;
          return {
            kind: 'trap',
            x: this.x,
            y: this.y,
            z: this.z,
          };
        }
      }
    } else if (cellType === CELL_LASER) {
      const laserIdx = maze.laserIndexByCell[idx];
      if (
        laserIdx >= 0 &&
        isLaserActiveAt(laserIdx, params) &&
        this.y > -0.15 &&
        this.y < 0.75
      ) {
        const laser = maze.lasers[laserIdx];
        const perpDist =
          laser.axis === 0 ? Math.abs(this.z - laser.z) : Math.abs(this.x - laser.x);
        if (perpDist <= BALL_RADIUS + LASER_BEAM_HALF_WIDTH) {
          this.triggered = true;
          this.vy = -6.0;
          return {
            kind: 'laser',
            x: this.x,
            y: this.y,
            z: this.z,
          };
        }
      }
    }

    return null;
  }

  private stepBlackHoleSubstep(
    dt: number,
    params: PhysicsStepParams,
  ): { enteredFall: boolean } {
    const gFactor = expLerpFactor(GRAVITY_LERP_TRANSITION_60, dt);
    this.gx += (0 - this.gx) * gFactor;
    this.gy += (GRAVITY_Y - this.gy) * gFactor;
    this.gz += (0 - this.gz) * gFactor;

    const bhX = params.blackHoleX ?? this.x;
    const bhZ = params.blackHoleZ ?? this.z;
    const bhRadius = params.blackHoleRadius ?? 0;
    const swirlDir = (params.blackHoleDir ?? -1) < 0 ? -1 : 1;

    const toX = bhX - this.x;
    const toZ = bhZ - this.z;
    const dist = Math.hypot(toX, toZ);
    if (dist > 1e-5) {
      const rx = toX / dist;
      const rz = toZ / dist;
      this.vx += rx * BLACK_HOLE_SUCTION_HORIZ * dt;
      this.vz += rz * BLACK_HOLE_SUCTION_HORIZ * dt;

      const swirlScale = Math.min(1, dist / 0.22) * swirlDir;
      this.vx += rz * BLACK_HOLE_SWIRL_ACCEL * swirlScale * dt;
      this.vz += -rx * BLACK_HOLE_SWIRL_ACCEL * swirlScale * dt;
    }

    this.vy += this.gy * dt;
    if (bhRadius > 0.38 && dist < bhRadius * 0.92) {
      this.vy += BLACK_HOLE_SUCTION_VERT * dt;
    }

    const horizDamp = Math.exp(-5.5 * dt);
    this.vx *= horizDamp;
    this.vz *= horizDamp;

    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.z += this.vz * dt;

    if (this.y + BALL_RADIUS > -0.05) {
      this.resolveWallCollisions(params.maze);
    }

    this.resolveCircularOpeningAndFloor(bhX, bhZ, bhRadius);

    if (Math.abs(this.y - BALL_RADIUS) < 0.03) {
      this.integrateRollingRotation(dt);
    }

    return { enteredFall: this.y <= PORTAL_TRIGGER_Y };
  }

  private stepTransitionSubstep(
    dt: number,
    phase: TransitionPhase,
    params: PhysicsStepParams,
  ): { enteredHandoff: boolean; landed: boolean } {
    const gFactor = expLerpFactor(GRAVITY_LERP_TRANSITION_60, dt);
    this.gx += (0 - this.gx) * gFactor;
    this.gy += (TRANSITION_FALL_GRAVITY_Y - this.gy) * gFactor;
    this.gz += (0 - this.gz) * gFactor;

    this.vy += this.gy * dt;
    if (this.vy > 0) this.vy = 0;

    const horizDamp = Math.exp(-6.0 * dt);
    this.vx *= horizDamp;
    this.vz *= horizDamp;

    const steerFactor = expLerpFactor(phase === 'falling' ? 0.14 : 0.28, dt);
    this.x += (params.transitionTargetX - this.x) * steerFactor;
    this.z += (params.transitionTargetZ - this.z) * steerFactor;
    this.y += this.vy * dt;

    const landingY = -DROP_DISTANCE + BALL_RADIUS;
    const enteredHandoff = phase === 'falling' && this.y <= landingY + HANDOFF_ENTER_HEIGHT;
    let landed = false;

    if (this.y <= landingY) {
      this.y = landingY;
      this.vy = 0;
      this.vx = 0;
      this.vz = 0;
      landed = true;
    }

    return { enteredHandoff, landed };
  }
}
