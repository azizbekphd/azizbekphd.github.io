import { describe, expect, it } from 'vitest';
import { SLOT_MAX_FLOORS, SLOT_MAX_WALLS } from '../engine/constants';
import { CELL_BUMPER, CELL_WALL, compileMaze } from './compiledMaze';
import { generateMaze, getSizeForTier, parseEndlessSeedTier } from './generator';
import { getTileType, type PortalTile, type TrapTile } from './types';

function isPortalTile(value: unknown): value is PortalTile {
  return typeof value === 'object' && value !== null && (value as { type?: string }).type === 'portal';
}

function isTrapTile(value: unknown): value is TrapTile {
  return typeof value === 'object' && value !== null && (value as { type?: string }).type === 'trap';
}

function bfsReachable(maze: ReturnType<typeof generateMaze>, startX: number, startZ: number): Uint8Array {
  const compiled = compileMaze(maze);
  const w = compiled.width;
  const h = compiled.height;
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  const startIdx = startZ * w + startX;
  queue[tail++] = startIdx;
  visited[startIdx] = 1;
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const;

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const z = (idx / w) | 0;
    for (const [dx, dz] of dirs) {
      const nx = x + dx;
      const nz = z + dz;
      if (nx < 0 || nx >= w || nz < 0 || nz >= h) continue;
      const nIdx = nz * w + nx;
      if (visited[nIdx] !== 0) continue;
      const cell = compiled.cells[nIdx];
      if (cell === CELL_WALL || cell === CELL_BUMPER) continue;
      visited[nIdx] = 1;
      queue[tail++] = nIdx;
    }
  }

  return visited;
}

describe('generateMaze', () => {
  it('produces deterministic output for the same seed', () => {
    const seed = 'deterministic-seed';
    const first = generateMaze(seed, 21);
    const second = generateMaze(seed, 21);
    expect(second).toEqual(first);
  });

  it('creates a square grid with border walls', () => {
    const size = 21;
    const maze = generateMaze('shape-check', size);

    expect(maze).toHaveLength(size);
    expect(maze.every((row) => row.length === size)).toBe(true);

    for (let x = 0; x < size; x++) {
      expect(maze[0][x]).toBe(1);
      expect(maze[size - 1][x]).toBe(1);
    }
    for (let z = 0; z < size; z++) {
      expect(maze[z][0]).toBe(1);
      expect(maze[z][size - 1]).toBe(1);
    }
  });

  it('keeps exactly one start tile at the expected origin', () => {
    const maze = generateMaze('start-check');
    const starts: [number, number][] = [];

    maze.forEach((row, z) => {
      row.forEach((cell, x) => {
        if (cell === 9) {
          starts.push([x, z]);
        }
      });
    });

    expect(starts).toHaveLength(1);
    expect(starts[0]).toEqual([1, 1]);
  });

  it('places locked NEXT portal, relays, phased traps, fragiles, boosts, and bumpers without HOME', () => {
    const maze = generateMaze('portal-check');
    let nextPortal: PortalTile | null = null;
    let hasHome = false;
    let trapCount = 0;
    let relayCount = 0;
    let fragileCount = 0;
    let boostCount = 0;
    let bumperCount = 0;
    const trapPhases = new Set<number>();

    maze.forEach((row) => {
      row.forEach((cell) => {
        const type = getTileType(cell);
        if (type === 'trap') {
          trapCount++;
          if (isTrapTile(cell) && typeof cell.phase === 'number') {
            trapPhases.add(cell.phase);
          }
        } else if (type === 'relay') relayCount++;
        else if (type === 'fragile') fragileCount++;
        else if (type === 'boost') boostCount++;
        else if (type === 'bumper') bumperCount++;

        if (!isPortalTile(cell)) return;
        if (cell.destination === 'endless' && cell.label === 'NEXT') nextPortal = cell;
        if (cell.destination === 'home' && cell.label === 'HOME') hasHome = true;
      });
    });

    expect(nextPortal).not.toBeNull();
    expect(nextPortal!.locked).toBe(true);
    expect(hasHome).toBe(false);
    expect(relayCount).toBeGreaterThanOrEqual(2);
    expect(relayCount).toBeLessThanOrEqual(3);
    expect(trapCount).toBeGreaterThan(0);
    expect(trapPhases.size).toBeGreaterThan(1);
    expect(fragileCount).toBeGreaterThan(0);
    expect(boostCount).toBeGreaterThan(0);
    expect(bumperCount).toBeGreaterThan(0);
  });

  it('guarantees full BFS solvability to every relay and NEXT treating bumpers as walls across seeds', () => {
    const seeds = ['alpha', 'beta-2', 'gamma-3', 'omega-42', 'seed-101', 'maze-xyz'];
    for (const seed of seeds) {
      const maze = generateMaze(seed, 21);
      const reachable = bfsReachable(maze, 1, 1);
      const w = maze.length;
      let relaysFound = 0;
      let nextFound = false;
      let nextLocked: boolean | undefined;

      maze.forEach((row, z) => {
        row.forEach((cell, x) => {
          const type = getTileType(cell);
          if (type === 'relay') {
            relaysFound++;
            expect(reachable[z * w + x]).toBe(1);
          } else if (isPortalTile(cell) && cell.destination === 'endless') {
            nextFound = true;
            nextLocked = Boolean(cell.locked);
            expect(reachable[z * w + x]).toBe(1);
          }
        });
      });

      expect(nextFound).toBe(true);
      expect(nextLocked).toBe(relaysFound > 0);
      expect(relaysFound).toBeGreaterThanOrEqual(2);
      expect(relaysFound).toBeLessThanOrEqual(3);
    }
  });

  it('places wave 2 mechanics (teleporters, lasers, cryo) and scales across tiers within slot limits', () => {
    expect(parseEndlessSeedTier('plain')).toBe(0);
    expect(parseEndlessSeedTier('t1-abc')).toBe(1);
    expect(parseEndlessSeedTier('t2-xyz')).toBe(2);
    expect(parseEndlessSeedTier('t3-999')).toBe(3);
    expect(getSizeForTier(0)).toBe(21);
    expect(getSizeForTier(1)).toBe(23);
    expect(getSizeForTier(2)).toBe(25);
    expect(getSizeForTier(3)).toBe(25);

    const t0 = compileMaze(generateMaze('tier-seed-a'));
    expect(t0.width).toBe(21);
    expect(t0.teleporters.length).toBeGreaterThanOrEqual(2);
    expect(t0.teleporters.length % 2).toBe(0);
    expect(t0.lasers.length).toBeGreaterThan(0);
    expect(t0.cryos.length).toBeGreaterThan(0);
    expect(t0.wallCount).toBeLessThanOrEqual(SLOT_MAX_WALLS);
    expect(t0.floorCount).toBeLessThanOrEqual(SLOT_MAX_FLOORS);

    const t1 = compileMaze(generateMaze('t1-seed-b'));
    expect(t1.width).toBe(23);
    expect(t1.wallCount).toBeLessThanOrEqual(SLOT_MAX_WALLS);
    expect(t1.floorCount).toBeLessThanOrEqual(SLOT_MAX_FLOORS);

    const t3 = compileMaze(generateMaze('t3-seed-c'));
    expect(t3.width).toBe(25);
    expect(t3.relays.length).toBeGreaterThanOrEqual(3);
    expect(t3.relays.length).toBeLessThanOrEqual(4);
    expect(t3.teleporters.length).toBe(4);
    expect(t3.teleporters.every((tp) => tp.targetIndex >= 0)).toBe(true);
    expect(t3.lasers.length).toBeGreaterThan(0);
    expect(t3.cryos.length).toBeGreaterThan(0);
    expect(t3.wallCount).toBeLessThanOrEqual(SLOT_MAX_WALLS);
    expect(t3.floorCount).toBeLessThanOrEqual(SLOT_MAX_FLOORS);
  });
});
