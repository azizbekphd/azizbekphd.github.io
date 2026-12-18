import type { LevelMap, Tile } from './types';
import {
  createPortalTile,
  TILE_FLOOR as FLOOR,
  TILE_START as START,
  TILE_TRAP as TRAP,
  TILE_WALL as WALL,
} from './tileConstants';

class SquirrelRandom {
  private seed: number;

  constructor(seed: number) {
    this.seed = seed;
  }

  next(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return (this.seed - 1) / 2147483646;
  }
}

const CARVE_DIRS_X = [0, 0, -2, 2];
const CARVE_DIRS_Z = [-2, 2, 0, 0];
const BFS_DIRS_X = [0, 0, 1, -1];
const BFS_DIRS_Z = [1, -1, 0, 0];

/**
 * Generates a deterministic maze using typed-array DFS carving + BFS pathfinding
 * so endless transitions build with minimal allocations.
 */
export function generateMaze(seedStr: string, size = 21): LevelMap {
  let seedNum = 0;
  for (let i = 0; i < seedStr.length; i++) {
    seedNum = (seedNum << 5) - seedNum + seedStr.charCodeAt(i);
    seedNum |= 0;
  }
  const rng = new SquirrelRandom(Math.abs(seedNum) || 1);

  const cellCount = size * size;
  const grid = new Uint8Array(cellCount);
  grid.fill(WALL);

  const stackX = new Int32Array(cellCount);
  const stackZ = new Int32Array(cellCount);
  let stackTop = 0;

  const startX = 1;
  const startZ = 1;
  grid[startZ * size + startX] = FLOOR;
  stackX[stackTop] = startX;
  stackZ[stackTop] = startZ;
  stackTop++;

  const candNX = new Int32Array(4);
  const candNZ = new Int32Array(4);
  const candDX = new Int32Array(4);
  const candDZ = new Int32Array(4);

  while (stackTop > 0) {
    const currX = stackX[stackTop - 1];
    const currZ = stackZ[stackTop - 1];
    let candCount = 0;

    for (let d = 0; d < 4; d++) {
      const dx = CARVE_DIRS_X[d];
      const dz = CARVE_DIRS_Z[d];
      const nx = currX + dx;
      const nz = currZ + dz;
      if (nx > 0 && nx < size - 1 && nz > 0 && nz < size - 1 && grid[nz * size + nx] === WALL) {
        candNX[candCount] = nx;
        candNZ[candCount] = nz;
        candDX[candCount] = dx;
        candDZ[candCount] = dz;
        candCount++;
      }
    }

    if (candCount > 0) {
      const idx = Math.floor(rng.next() * candCount);
      const nx = candNX[idx];
      const nz = candNZ[idx];
      grid[nz * size + nx] = FLOOR;
      grid[(currZ + (candDZ[idx] >> 1)) * size + (currX + (candDX[idx] >> 1))] = FLOOR;
      stackX[stackTop] = nx;
      stackZ[stackTop] = nz;
      stackTop++;
    } else {
      stackTop--;
    }
  }

  grid[startZ * size + startX] = START;

  let nextX = -1;
  let nextZ = -1;
  for (let z = size - 2; z > size / 2 && nextX === -1; z--) {
    for (let x = size - 2; x > size / 2 && nextX === -1; x--) {
      if (grid[z * size + x] === FLOOR) {
        nextX = x;
        nextZ = z;
      }
    }
  }

  const pathSet = new Uint8Array(cellCount);
  const pathIndices = new Int32Array(cellCount);
  let pathLength = 0;

  if (nextX !== -1) {
    const startIdx = startZ * size + startX;
    const targetIdx = nextZ * size + nextX;
    const parent = new Int32Array(cellCount);
    parent.fill(-1);
    const visited = new Uint8Array(cellCount);
    const queue = new Int32Array(cellCount);
    let head = 0;
    let tail = 0;

    queue[tail++] = startIdx;
    visited[startIdx] = 1;

    while (head < tail) {
      const idx = queue[head++];
      if (idx === targetIdx) break;
      const x = idx % size;
      const z = (idx / size) | 0;
      for (let d = 0; d < 4; d++) {
        const nx = x + BFS_DIRS_X[d];
        const nz = z + BFS_DIRS_Z[d];
        if (nx < 0 || nx >= size || nz < 0 || nz >= size) continue;
        const nextIdx = nz * size + nx;
        if (grid[nextIdx] === WALL || visited[nextIdx] !== 0) continue;
        visited[nextIdx] = 1;
        parent[nextIdx] = idx;
        queue[tail++] = nextIdx;
      }
    }

    if (visited[targetIdx] !== 0) {
      let idx = targetIdx;
      while (idx !== -1) {
        pathIndices[pathLength++] = idx;
        pathSet[idx] = 1;
        idx = parent[idx];
      }
      // Reverse in place so index 0 is start and index pathLength - 1 is target
      for (let lo = 0, hi = pathLength - 1; lo < hi; lo++, hi--) {
        const tmp = pathIndices[lo];
        pathIndices[lo] = pathIndices[hi];
        pathIndices[hi] = tmp;
      }
    }
  }

  // Place traps along the main path with uneven seeded spacing
  if (pathLength > 30) {
    const targetTraps = 20;
    const pathLo = 2;
    const pathHi = pathLength - 2;
    const span = pathHi - pathLo;
    if (span > targetTraps) {
      const weights = new Float64Array(targetTraps + 1);
      let totalW = 0;
      for (let i = 0; i <= targetTraps; i++) {
        const w = rng.next() + 0.01;
        weights[i] = w;
        totalW += w;
      }

      let wPrefix = 0;
      let lastIndex = pathLo - 1;
      for (let i = 0; i < targetTraps; i++) {
        wPrefix += weights[i];
        let index = pathLo + Math.floor((wPrefix / totalW) * span);
        index = Math.min(pathHi - 1, index);
        if (index <= lastIndex) {
          index = Math.min(pathHi - 1, lastIndex + 1);
        }
        if (index > pathHi - 1) break;
        lastIndex = index;
        const cellIdx = pathIndices[index];
        if (grid[cellIdx] === FLOOR) {
          grid[cellIdx] = TRAP;
        }
      }
    }
  }

  // Place HOME portal off the main path
  let homeX = -1;
  let homeZ = -1;
  for (let z = 1; z < size - 1 && homeX === -1; z++) {
    for (let x = size - 2; x > 1 && homeX === -1; x--) {
      const idx = z * size + x;
      if (grid[idx] === FLOOR && pathSet[idx] === 0) {
        homeX = x;
        homeZ = z;
      }
    }
  }

  const maze: LevelMap = new Array<Tile[]>(size);
  for (let z = 0; z < size; z++) {
    const row = new Array<Tile>(size);
    const rowOffset = z * size;
    for (let x = 0; x < size; x++) {
      row[x] = grid[rowOffset + x];
    }
    maze[z] = row;
  }

  if (nextX !== -1) {
    maze[nextZ][nextX] = createPortalTile('endless', 'NEXT', '#00ff88');
  }
  if (homeX !== -1) {
    maze[homeZ][homeX] = createPortalTile('home', 'HOME', '#ffffff');
  }

  return maze;
}
