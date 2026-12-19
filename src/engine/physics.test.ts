import { describe, expect, it } from 'vitest';
import { compileMaze } from '../maze/compiledMaze';
import { generateMaze } from '../maze/generator';
import { levelRetry } from '../maze/levels';
import { resolvePortalDestination } from '../maze/routing';
import { TILE_VOID } from '../maze/tileConstants';
import {
  BALL_RADIUS,
  BLACK_HOLE_WALL_CLEARANCE,
  DROP_DISTANCE,
  GRAVITY_Y,
} from './constants';
import { computeBlackHoleCenter, MazePhysics } from './physics';
import { computeBlackHoleRadius } from './transition';

function stepDuration(
  physics: MazePhysics,
  seconds: number,
  params: Parameters<MazePhysics['step']>[1],
) {
  const frames = Math.round(seconds * 60);
  let lastTrigger = null;
  let everLanded = false;
  let everHandoff = false;
  for (let i = 0; i < frames; i++) {
    const res = physics.step(1 / 60, params);
    if (res.trigger && !lastTrigger) lastTrigger = res.trigger;
    if (res.landed) everLanded = true;
    if (res.enteredHandoff) everHandoff = true;
  }
  return { lastTrigger, everLanded, everHandoff };
}

describe('MazePhysics', () => {
  it('blocks ball at walls and avoids tunneling even under strong gravity', () => {
    const maze = compileMaze([
      [1, 1, 1, 1],
      [1, 9, 0, 1],
      [1, 1, 1, 1],
    ]);
    const physics = new MazePhysics();
    physics.resetAt(maze.startX, BALL_RADIUS, maze.startZ);

    stepDuration(physics, 1.5, {
      maze,
      phase: 'idle',
      controlsEnabled: true,
      isMobile: false,
      targetGravityX: 80,
      targetGravityY: GRAVITY_Y,
      targetGravityZ: 0,
      trapProgress: 0,
      trapPhysicsOpen: false,
      transitionTargetX: 0,
      transitionTargetZ: 0,
    });

    // Right wall starts at x = 1.0, so ball center must remain <= 1.0 - BALL_RADIUS
    expect(physics.x).toBeLessThanOrEqual(1.0 - BALL_RADIUS + 1e-4);
    expect(physics.x).toBeGreaterThan(0);
    expect(physics.y).toBeCloseTo(BALL_RADIUS, 4);
  });

  it('slides cleanly along multi-cell walls with zero seam snagging', () => {
    const maze = compileMaze([
      [1, 1, 1, 1, 1, 1, 1, 1],
      [1, 9, 0, 0, 0, 0, 0, 1],
      [1, 1, 1, 1, 1, 1, 1, 1],
    ]);
    const physics = new MazePhysics();
    physics.resetAt(maze.startX, BALL_RADIUS, maze.startZ);

    // Push diagonally into top wall while rolling right across multiple wall seams
    stepDuration(physics, 0.55, {
      maze,
      phase: 'idle',
      controlsEnabled: true,
      isMobile: false,
      targetGravityX: 23,
      targetGravityY: GRAVITY_Y,
      targetGravityZ: -15,
      trapProgress: 0,
      trapPhysicsOpen: false,
      transitionTargetX: 0,
      transitionTargetZ: 0,
    });

    expect(physics.x).toBeGreaterThan(maze.startX + 1.8);
    expect(physics.vx).toBeGreaterThan(4.0);
  });

  it('drops into portal and triggers portal event', () => {
    const maze = compileMaze([
      [1, 1, 1, 1],
      [1, 9, { type: 'portal', destination: 'projects', label: 'PROJECTS' }, 1],
      [1, 1, 1, 1],
    ]);
    const physics = new MazePhysics();
    physics.resetAt(maze.startX, BALL_RADIUS, maze.startZ);

    const { lastTrigger } = stepDuration(physics, 1.2, {
      maze,
      phase: 'idle',
      controlsEnabled: true,
      isMobile: false,
      targetGravityX: 18,
      targetGravityY: GRAVITY_Y,
      targetGravityZ: 0,
      trapProgress: 0,
      trapPhysicsOpen: false,
      transitionTargetX: 0,
      transitionTargetZ: 0,
    });

    expect(lastTrigger).not.toBeNull();
    expect(lastTrigger?.kind).toBe('portal');
    expect(lastTrigger?.destination).toBe('projects');
  });

  it('pulls ball into nearby portal via suction even with zero tilt', () => {
    const maze = compileMaze([
      [1, 1, 1, 1, 1],
      [1, 0, { type: 'portal', destination: 'home' }, 0, 1],
      [1, 1, 1, 1, 1],
    ]);
    const physics = new MazePhysics();
    // Portal is at (0, 0); place ball 0.6 units to the right
    physics.resetAt(0.6, BALL_RADIUS, 0);

    stepDuration(physics, 0.25, {
      maze,
      phase: 'idle',
      controlsEnabled: true,
      isMobile: false,
      targetGravityX: 0,
      targetGravityY: GRAVITY_Y,
      targetGravityZ: 0,
      trapProgress: 0,
      trapPhysicsOpen: false,
      transitionTargetX: 0,
      transitionTargetZ: 0,
    });

    expect(physics.x).toBeLessThan(0.55);
    expect(physics.vx).toBeLessThan(0);
  });

  it('supports ball on closed trap and triggers fail when trap is open', () => {
    const maze = compileMaze([
      [1, 1, 1],
      [1, 6, 1],
      [1, 1, 1],
    ]);
    const physics = new MazePhysics();
    physics.resetAt(0, BALL_RADIUS, 0);

    const closedRes = stepDuration(physics, 0.5, {
      maze,
      phase: 'idle',
      controlsEnabled: true,
      isMobile: false,
      targetGravityX: 0,
      targetGravityY: GRAVITY_Y,
      targetGravityZ: 0,
      trapProgress: 0,
      trapPhysicsOpen: false,
      transitionTargetX: 0,
      transitionTargetZ: 0,
    });

    expect(closedRes.lastTrigger).toBeNull();
    expect(physics.y).toBeCloseTo(BALL_RADIUS, 4);

    const openRes = stepDuration(physics, 0.6, {
      maze,
      phase: 'idle',
      controlsEnabled: true,
      isMobile: false,
      targetGravityX: 0,
      targetGravityY: GRAVITY_Y,
      targetGravityZ: 0,
      trapProgress: 1,
      trapPhysicsOpen: true,
      transitionTargetX: 0,
      transitionTargetZ: 0,
    });

    expect(openRes.lastTrigger).not.toBeNull();
    expect(openRes.lastTrigger?.kind).toBe('trap');
  });

  it('never pops a falling ball upward if a trap closes mid-fall', () => {
    const maze = compileMaze([
      [1, 1, 1],
      [1, 6, 1],
      [1, 1, 1],
    ]);
    const physics = new MazePhysics();
    physics.resetAt(0, -0.25, 0);
    physics.vy = -2.0;

    const res = stepDuration(physics, 0.25, {
      maze,
      phase: 'idle',
      controlsEnabled: true,
      isMobile: false,
      targetGravityX: 0,
      targetGravityY: GRAVITY_Y,
      targetGravityZ: 0,
      trapProgress: 0,
      trapPhysicsOpen: false,
      transitionTargetX: 0,
      transitionTargetZ: 0,
    });

    expect(physics.y).toBeLessThan(-0.25);
    expect(res.lastTrigger?.kind).toBe('trap');
  });

  it('completes vertical transition drop cleanly and shifts coordinates seamlessly', () => {
    const maze = compileMaze(generateMaze('drop-bench'));
    const physics = new MazePhysics();
    physics.resetAt(3.5, -0.45, -2.5);

    const res = stepDuration(physics, 1.5, {
      maze,
      phase: 'falling',
      controlsEnabled: false,
      isMobile: false,
      targetGravityX: 0,
      targetGravityY: GRAVITY_Y,
      targetGravityZ: 0,
      trapProgress: 0,
      trapPhysicsOpen: false,
      transitionTargetX: 3.5,
      transitionTargetZ: -2.5,
    });

    expect(res.everHandoff).toBe(true);
    expect(res.everLanded).toBe(true);
    expect(physics.y).toBeCloseTo(-DROP_DISTANCE + BALL_RADIUS, 4);

    // Shift coordinate frame into new maze's start cell
    const offsetX = 3.5 - maze.startX;
    const offsetZ = -2.5 - maze.startZ;
    physics.shiftPosition(-offsetX, DROP_DISTANCE, -offsetZ);
    expect(physics.x).toBeCloseTo(maze.startX, 4);
    expect(physics.y).toBeCloseTo(BALL_RADIUS, 4);
    expect(physics.z).toBeCloseTo(maze.startZ, 4);
  });

  it('benchmarks 100 endless maze generations + compilations + transitions well under 50ms', () => {
    const physics = new MazePhysics();
    const start = performance.now();

    for (let i = 0; i < 100; i++) {
      const map = generateMaze(`bench-seed-${i}`);
      const compiled = compileMaze(map);
      physics.resetAt(compiled.startX, BALL_RADIUS, compiled.startZ);
      physics.shiftPosition(1, DROP_DISTANCE, -1);
    }

    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(50);
  });

  it('records strongest wall impact speed and contact coordinates, then clears on subsequent clear step', () => {
    const maze = compileMaze([
      [1, 1, 1],
      [1, 0, 1],
      [1, 1, 1],
    ]);
    const physics = new MazePhysics();
    physics.resetAt(0.15, BALL_RADIUS, 0);
    // Drive rightward into the East wall (wall face is at x = +0.5; contact at x = +0.2 within 1 frame)
    physics.vx = 5.0;

    const hitStep = physics.step(1 / 60, {
      maze,
      phase: 'idle',
      controlsEnabled: true,
      isMobile: false,
      targetGravityX: 20,
      targetGravityY: GRAVITY_Y,
      targetGravityZ: 0,
      trapProgress: 0,
      trapPhysicsOpen: false,
      transitionTargetX: 0,
      transitionTargetZ: 0,
    });

    expect(hitStep.substeps).toBeGreaterThan(0);
    expect(physics.lastImpactSpeed).toBeGreaterThan(4.5);
    expect(physics.lastImpactX).toBeCloseTo(0.5, 4);
    expect(physics.lastImpactZ).toBeCloseTo(0, 4);

    // Move away cleanly from the wall with leftward gravity; next step should report 0 impact speed
    physics.resetAt(0, BALL_RADIUS, 0);
    physics.vx = -1.0;
    physics.step(1 / 60, {
      maze,
      phase: 'idle',
      controlsEnabled: true,
      isMobile: false,
      targetGravityX: -10,
      targetGravityY: GRAVITY_Y,
      targetGravityZ: 0,
      trapProgress: 0,
      trapPhysicsOpen: false,
      transitionTargetX: 0,
      transitionTargetZ: 0,
    });
    expect(physics.lastImpactSpeed).toBe(0);
  });

  it('treats CELL_VOID cells as impassable boundaries', () => {
    const maze = compileMaze([
      [1, 1, 1],
      [1, 9, TILE_VOID],
      [1, 1, 1],
    ]);
    const physics = new MazePhysics();
    physics.resetAt(maze.startX, BALL_RADIUS, maze.startZ);

    stepDuration(physics, 0.8, {
      maze,
      phase: 'idle',
      controlsEnabled: true,
      isMobile: false,
      targetGravityX: 60,
      targetGravityY: GRAVITY_Y,
      targetGravityZ: 0,
      trapProgress: 0,
      trapPhysicsOpen: false,
      transitionTargetX: 0,
      transitionTargetZ: 0,
    });

    // Void cell starts at x = 0.5, so ball center must remain <= 0.5 - BALL_RADIUS
    expect(physics.x).toBeLessThanOrEqual(0.5 - BALL_RADIUS + 1e-4);
    expect(physics.x).toBeGreaterThan(-0.5);
  });

  it('nudges black hole center away from walls/corners while keeping open centers exact', () => {
    const maze = compileMaze([
      [1, 1, 1, 1, 1],
      [1, 0, 0, 0, 1],
      [1, 0, 9, 0, 1],
      [1, 0, 0, 0, 1],
      [1, 1, 1, 1, 1],
    ]);

    // Open center stays untouched
    const [openX, openZ] = computeBlackHoleCenter(maze, 0, 0);
    expect(openX).toBeCloseTo(0, 5);
    expect(openZ).toBeCloseTo(0, 5);

    // Near top-right corner walls (inner edges at x = +1.5, z = -1.5)
    const [cornerX, cornerZ] = computeBlackHoleCenter(maze, 1.35, -1.35);
    expect(cornerX).toBeLessThanOrEqual(1.5 - BLACK_HOLE_WALL_CLEARANCE + 1e-4);
    expect(cornerZ).toBeGreaterThanOrEqual(-1.5 + BLACK_HOLE_WALL_CLEARANCE - 1e-4);
  });

  it('captures an offset wall-adjacent ball into the expanding black hole and drops into fall phase', () => {
    const maze = compileMaze([
      [1, 1, 1],
      [1, 9, 1],
      [1, 1, 1],
    ]);
    const physics = new MazePhysics();
    // Place ball pressed near right wall inside 1-wide corridor (wall at x = +0.5)
    physics.resetAt(0.2, BALL_RADIUS, 0);
    physics.vx = 2.0;

    const [bhX, bhZ] = computeBlackHoleCenter(maze, physics.x, physics.z);
    let elapsed = 0;
    let enteredFall = false;
    const dt = 1 / 60;

    for (let i = 0; i < 40; i++) {
      elapsed += dt;
      const bhRadius = computeBlackHoleRadius(elapsed);
      const res = physics.step(dt, {
        maze,
        phase: 'blackhole',
        controlsEnabled: false,
        isMobile: false,
        targetGravityX: 80, // Player tilt ignored during inevitable capture
        targetGravityY: GRAVITY_Y,
        targetGravityZ: 0,
        trapProgress: 0,
        trapPhysicsOpen: false,
        transitionTargetX: bhX,
        transitionTargetZ: bhZ,
        blackHoleX: bhX,
        blackHoleZ: bhZ,
        blackHoleRadius: bhRadius,
      });
      expect(Number.isFinite(physics.x)).toBe(true);
      expect(Number.isFinite(physics.y)).toBe(true);
      expect(Number.isFinite(physics.z)).toBe(true);
      if (res.enteredFall) {
        enteredFall = true;
        break;
      }
    }

    expect(enteredFall).toBe(true);
    expect(physics.y).toBeLessThanOrEqual(-0.42);
    expect(Math.hypot(physics.x - bhX, physics.z - bhZ)).toBeLessThan(0.25);
  });

  it('rolls from START in levelRetry into RETRY portal and resolves back to the same endless seed', () => {
    const maze = compileMaze(levelRetry);
    const physics = new MazePhysics();
    physics.resetAt(maze.startX, BALL_RADIUS, maze.startZ);

    const { lastTrigger } = stepDuration(physics, 1.0, {
      maze,
      phase: 'idle',
      controlsEnabled: true,
      isMobile: false,
      targetGravityX: 0,
      targetGravityY: GRAVITY_Y,
      targetGravityZ: -25,
      trapProgress: 0,
      trapPhysicsOpen: false,
      transitionTargetX: 0,
      transitionTargetZ: 0,
    });

    expect(lastTrigger?.kind).toBe('portal');
    expect(lastTrigger?.destination).toBe('endless/retry');
    const target = resolvePortalDestination(lastTrigger!.destination!, '/endless/abc/retry');
    expect(target.path).toBe('/endless/abc');
  });
});
