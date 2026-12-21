import {
  SLOT_MAX_BOOSTS,
  SLOT_MAX_BUMPERS,
  SLOT_MAX_FRAGILE,
  SLOT_MAX_RELAYS,
  SLOT_MAX_TRAPS,
} from '../engine/constants';
import type { LevelMap, Tile } from './types';
import {
  createBoostTile,
  createPortalTile,
  createTrapTile,
  TILE_BUMPER as BUMPER,
  TILE_FLOOR as FLOOR,
  TILE_FRAGILE as FRAGILE,
  TILE_RELAY as RELAY,
  TILE_START as START,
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

interface GeneratorScratch {
  cellCount: number;
  grid: Uint8Array;
  stackX: Int32Array;
  stackZ: Int32Array;
  hubMask: Uint8Array;
  loopBreakMask: Uint8Array;
  distFromStart: Int32Array;
  parentFromStart: Int32Array;
  queue: Int32Array;
  onMainPath: Uint8Array;
  onKeyRoute: Uint8Array;
  relayMask: Uint8Array;
  relayCandIdx: Int32Array;
  relayCandX: Int16Array;
  relayCandZ: Int16Array;
  relayCandAnchor: Int16Array;
  relayCandScore: Float32Array;
  reserved: Uint8Array;
  bumperMask: Uint8Array;
  visitedScratch: Uint8Array;
  boostMask: Uint8Array;
  boostDirX: Int8Array;
  boostDirZ: Int8Array;
  boostLandingMask: Uint8Array;
  boostFollowMask: Uint8Array;
  boostCandDX: Int8Array;
  boostCandDZ: Int8Array;
  trapMask: Uint8Array;
  trapPhase: Float32Array;
  fragileMask: Uint8Array;
  poolA: Int32Array;
  poolB: Int32Array;
}

const candNX = new Int32Array(4);
const candNZ = new Int32Array(4);
const candDX = new Int32Array(4);
const candDZ = new Int32Array(4);
const hubOriginsX = new Int32Array(4);
const hubOriginsZ = new Int32Array(4);
const hubLocal = new Int32Array(4);
const relayCells = new Int32Array(SLOT_MAX_RELAYS);
const relayXs = new Int32Array(SLOT_MAX_RELAYS);
const relayZs = new Int32Array(SLOT_MAX_RELAYS);
const targets = new Int32Array(SLOT_MAX_RELAYS + 1);
const placedBoosts = new Int32Array(SLOT_MAX_BOOSTS);

let cachedScratch: GeneratorScratch | null = null;

function getScratch(cellCount: number): GeneratorScratch {
  if (!cachedScratch || cachedScratch.cellCount < cellCount) {
    cachedScratch = {
      cellCount,
      grid: new Uint8Array(cellCount),
      stackX: new Int32Array(cellCount),
      stackZ: new Int32Array(cellCount),
      hubMask: new Uint8Array(cellCount),
      loopBreakMask: new Uint8Array(cellCount),
      distFromStart: new Int32Array(cellCount),
      parentFromStart: new Int32Array(cellCount),
      queue: new Int32Array(cellCount),
      onMainPath: new Uint8Array(cellCount),
      onKeyRoute: new Uint8Array(cellCount),
      relayMask: new Uint8Array(cellCount),
      relayCandIdx: new Int32Array(cellCount),
      relayCandX: new Int16Array(cellCount),
      relayCandZ: new Int16Array(cellCount),
      relayCandAnchor: new Int16Array(cellCount),
      relayCandScore: new Float32Array(cellCount),
      reserved: new Uint8Array(cellCount),
      bumperMask: new Uint8Array(cellCount),
      visitedScratch: new Uint8Array(cellCount),
      boostMask: new Uint8Array(cellCount),
      boostDirX: new Int8Array(cellCount),
      boostDirZ: new Int8Array(cellCount),
      boostLandingMask: new Uint8Array(cellCount),
      boostFollowMask: new Uint8Array(cellCount),
      boostCandDX: new Int8Array(cellCount),
      boostCandDZ: new Int8Array(cellCount),
      trapMask: new Uint8Array(cellCount),
      trapPhase: new Float32Array(cellCount),
      fragileMask: new Uint8Array(cellCount),
      poolA: new Int32Array(cellCount),
      poolB: new Int32Array(cellCount),
    };
  }
  return cachedScratch;
}

function pickRandomSwap(arr: Int32Array, i: number, len: number, rng: SquirrelRandom): number {
  const j = i + Math.floor(rng.next() * (len - i));
  const value = arr[j];
  arr[j] = arr[i];
  arr[i] = value;
  return value;
}

function countCardinalMask(mask: Uint8Array, size: number, x: number, z: number): number {
  let count = 0;
  if (z > 0 && mask[(z - 1) * size + x] !== 0) count++;
  if (z < size - 1 && mask[(z + 1) * size + x] !== 0) count++;
  if (x > 0 && mask[z * size + (x - 1)] !== 0) count++;
  if (x < size - 1 && mask[z * size + (x + 1)] !== 0) count++;
  return count;
}

function countOpenNeighbors(grid: Uint8Array, size: number, x: number, z: number): number {
  let count = 0;
  if (z > 0 && grid[(z - 1) * size + x] !== WALL) count++;
  if (z < size - 1 && grid[(z + 1) * size + x] !== WALL) count++;
  if (x > 0 && grid[z * size + (x - 1)] !== WALL) count++;
  if (x < size - 1 && grid[z * size + (x + 1)] !== WALL) count++;
  return count;
}

function canReachAllTargets(
  size: number,
  cellCount: number,
  grid: Uint8Array,
  bumperMask: Uint8Array,
  startIdx: number,
  targetCount: number,
  visited: Uint8Array,
  queue: Int32Array,
): boolean {
  if (targetCount === 0) return true;
  visited.fill(0, 0, cellCount);
  let head = 0;
  let tail = 0;
  queue[tail++] = startIdx;
  visited[startIdx] = 1;

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % size;
    const z = (idx / size) | 0;
    for (let d = 0; d < 4; d++) {
      const nx = x + BFS_DIRS_X[d];
      const nz = z + BFS_DIRS_Z[d];
      if (nx < 0 || nx >= size || nz < 0 || nz >= size) continue;
      const nextIdx = nz * size + nx;
      if (visited[nextIdx] !== 0 || grid[nextIdx] === WALL || bumperMask[nextIdx] !== 0) continue;
      visited[nextIdx] = 1;
      queue[tail++] = nextIdx;
    }
  }

  for (let i = 0; i < targetCount; i++) {
    if (visited[targets[i]] === 0) return false;
  }
  return true;
}

function carveMazeDfs(
  s: GeneratorScratch,
  size: number,
  startX: number,
  startZ: number,
  rng: SquirrelRandom,
): void {
  const cellCount = size * size;
  const grid = s.grid;
  grid.fill(WALL, 0, cellCount);

  const stackX = s.stackX;
  const stackZ = s.stackZ;
  let stackTop = 0;

  grid[startZ * size + startX] = FLOOR;
  stackX[stackTop] = startX;
  stackZ[stackTop] = startZ;
  stackTop++;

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
}

function carveHubs(
  s: GeneratorScratch,
  size: number,
  archetype: number,
  startX: number,
  startZ: number,
  rng: SquirrelRandom,
): number {
  const cellCount = size * size;
  const grid = s.grid;
  const hubMask = s.hubMask;
  hubMask.fill(0, 0, cellCount);
  if (size < 11) return 0;

  const targetHubs = archetype === 0 ? 2 : 3;
  const minCoord = 3;
  const maxCoord = size - 5;
  if (maxCoord < minCoord) return 0;

  const hubCands = s.poolA;
  let hubCandLen = 0;
  for (let hz = minCoord; hz <= maxCoord; hz++) {
    for (let hx = minCoord; hx <= maxCoord; hx++) {
      if (Math.abs(hx - startX) + Math.abs(hz - startZ) < 5) continue;
      hubCands[hubCandLen++] = hz * size + hx;
    }
  }

  let hubCount = 0;
  for (let i = 0; i < hubCandLen && hubCount < targetHubs; i++) {
    const cIdx = pickRandomSwap(hubCands, i, hubCandLen, rng);
    const hx = cIdx % size;
    const hz = (cIdx / size) | 0;
    let tooClose = false;
    for (let h = 0; h < hubCount; h++) {
      if (Math.abs(hx - hubOriginsX[h]) + Math.abs(hz - hubOriginsZ[h]) < 5) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;
    hubOriginsX[hubCount] = hx;
    hubOriginsZ[hubCount] = hz;
    hubCount++;
    const r0 = hz * size + hx;
    const r1 = (hz + 1) * size + hx;
    grid[r0] = FLOOR;
    grid[r0 + 1] = FLOOR;
    grid[r1] = FLOOR;
    grid[r1 + 1] = FLOOR;
    hubMask[r0] = 1;
    hubMask[r0 + 1] = 1;
    hubMask[r1] = 1;
    hubMask[r1 + 1] = 1;
  }
  return hubCount;
}

function braidLoops(s: GeneratorScratch, size: number, rng: SquirrelRandom): void {
  const cellCount = size * size;
  const grid = s.grid;
  const loopBreakMask = s.loopBreakMask;
  loopBreakMask.fill(0, 0, cellCount);
  if (size < 9) return;

  const wallCands = s.poolA;
  let wallCandLen = 0;
  for (let z = 1; z < size - 1; z++) {
    const row = z * size;
    for (let x = 1; x < size - 1; x++) {
      if (x + z <= 3) continue;
      const idx = row + x;
      if (grid[idx] !== WALL) continue;
      const nOpen = grid[idx - size] !== WALL;
      const sOpen = grid[idx + size] !== WALL;
      const wOpen = grid[idx - 1] !== WALL;
      const eOpen = grid[idx + 1] !== WALL;
      if ((nOpen && sOpen && !wOpen && !eOpen) || (wOpen && eOpen && !nOpen && !sOpen)) {
        wallCands[wallCandLen++] = idx;
      }
    }
  }

  const targetBreaks = Math.max(1, Math.round(wallCandLen * 0.1));
  let broken = 0;
  for (let i = 0; i < wallCandLen && broken < targetBreaks; i++) {
    const idx = pickRandomSwap(wallCands, i, wallCandLen, rng);
    const nOpen = grid[idx - size] !== WALL;
    const sOpen = grid[idx + size] !== WALL;
    const wOpen = grid[idx - 1] !== WALL;
    const eOpen = grid[idx + 1] !== WALL;
    if ((nOpen && sOpen && !wOpen && !eOpen) || (wOpen && eOpen && !nOpen && !sOpen)) {
      grid[idx] = FLOOR;
      loopBreakMask[idx] = 1;
      broken++;
    }
  }
}

function computeDistanceField(s: GeneratorScratch, size: number, startIdx: number): number {
  const cellCount = size * size;
  const grid = s.grid;
  const distFromStart = s.distFromStart;
  const parentFromStart = s.parentFromStart;
  const queue = s.queue;
  distFromStart.fill(-1, 0, cellCount);
  parentFromStart.fill(-1, 0, cellCount);

  let head = 0;
  let tail = 0;
  queue[tail++] = startIdx;
  distFromStart[startIdx] = 0;
  let maxDist = 0;

  while (head < tail) {
    const idx = queue[head++];
    const dCurr = distFromStart[idx];
    if (dCurr > maxDist) maxDist = dCurr;
    const x = idx % size;
    const z = (idx / size) | 0;
    for (let d = 0; d < 4; d++) {
      const nx = x + BFS_DIRS_X[d];
      const nz = z + BFS_DIRS_Z[d];
      if (nx < 0 || nx >= size || nz < 0 || nz >= size) continue;
      const nextIdx = nz * size + nx;
      if (grid[nextIdx] === WALL || distFromStart[nextIdx] !== -1) continue;
      distFromStart[nextIdx] = dCurr + 1;
      parentFromStart[nextIdx] = idx;
      queue[tail++] = nextIdx;
    }
  }

  return maxDist;
}

function pickNextExit(
  s: GeneratorScratch,
  size: number,
  startIdx: number,
  maxDist: number,
  rng: SquirrelRandom,
): number {
  if (maxDist <= 0) return -1;
  const cellCount = size * size;
  const grid = s.grid;
  const hubMask = s.hubMask;
  const distFromStart = s.distFromStart;
  const minExitDist = Math.floor(maxDist * 0.85);
  const farNonHub = s.poolA;
  const farAny = s.poolB;
  let farNonHubLen = 0;
  let farAnyLen = 0;

  for (let i = 0; i < cellCount; i++) {
    if (i === startIdx || grid[i] !== FLOOR) continue;
    if (distFromStart[i] >= minExitDist) {
      farAny[farAnyLen++] = i;
      if (hubMask[i] === 0) farNonHub[farNonHubLen++] = i;
    }
  }
  if (farNonHubLen > 0) return farNonHub[Math.floor(rng.next() * farNonHubLen)];
  if (farAnyLen > 0) return farAny[Math.floor(rng.next() * farAnyLen)];
  return -1;
}

function placeRelays(
  s: GeneratorScratch,
  size: number,
  startIdx: number,
  startX: number,
  startZ: number,
  nextIdx: number,
  nextX: number,
  nextZ: number,
  maxDist: number,
  rng: SquirrelRandom,
): number {
  const cellCount = size * size;
  const grid = s.grid;
  const onMainPath = s.onMainPath;
  const onKeyRoute = s.onKeyRoute;
  const relayMask = s.relayMask;
  const distFromStart = s.distFromStart;
  const parentFromStart = s.parentFromStart;

  onMainPath.fill(0, 0, cellCount);
  onKeyRoute.fill(0, 0, cellCount);
  relayMask.fill(0, 0, cellCount);

  if (nextIdx !== -1) {
    let curr = nextIdx;
    while (curr !== -1) {
      onMainPath[curr] = 1;
      onKeyRoute[curr] = 1;
      curr = parentFromStart[curr];
    }
  }

  const targetRelays = Math.min(SLOT_MAX_RELAYS, size >= 15 ? 3 : size >= 9 ? 2 : 0);
  if (targetRelays <= 0 || nextIdx === -1) return 0;

  const minRelayDistFromStart = Math.max(5, Math.floor(maxDist * 0.28));
  const candIdxArr = s.relayCandIdx;
  const candXArr = s.relayCandX;
  const candZArr = s.relayCandZ;
  const candAnchorArr = s.relayCandAnchor;
  const candScoreArr = s.relayCandScore;
  let candLen = 0;

  for (let i = 0; i < cellCount; i++) {
    if (grid[i] !== FLOOR || i === startIdx || i === nextIdx) continue;
    const distStart = distFromStart[i];
    if (distStart < minRelayDistFromStart) continue;
    const rx = i % size;
    const rz = (i / size) | 0;
    const dStartMan = Math.abs(rx - startX) + Math.abs(rz - startZ);
    const dNextMan = Math.abs(rx - nextX) + Math.abs(rz - nextZ);
    const dAnchor = dStartMan < dNextMan ? dStartMan : dNextMan;
    if (dAnchor < 3) continue;

    candIdxArr[candLen] = i;
    candXArr[candLen] = rx;
    candZArr[candLen] = rz;
    candAnchorArr[candLen] = dAnchor;
    const offPathBonus = onMainPath[i] === 0 ? 8 : 0;
    const deadEndBonus = countOpenNeighbors(grid, size, rx, rz) === 1 ? 6 : 0;
    candScoreArr[candLen] = distStart * 0.15 + offPathBonus + deadEndBonus + rng.next() * 1.5;
    candLen++;
  }

  let relayCount = 0;
  for (let spPass = 0; spPass < 2 && relayCount < targetRelays; spPass++) {
    const minSpacing = spPass === 0 ? 5 : 3;
    while (relayCount < targetRelays) {
      let bestC = -1;
      let bestScore = -1e9;
      for (let c = 0; c < candLen; c++) {
        const dAnchor = candAnchorArr[c];
        if (dAnchor < minSpacing) continue;
        const rx = candXArr[c];
        const rz = candZArr[c];
        let minOther = dAnchor;
        let tooClose = false;
        for (let r = 0; r < relayCount; r++) {
          const dMan = Math.abs(rx - relayXs[r]) + Math.abs(rz - relayZs[r]);
          if (dMan < minSpacing) {
            tooClose = true;
            break;
          }
          if (dMan < minOther) minOther = dMan;
        }
        if (tooClose) continue;
        const score = minOther + candScoreArr[c];
        if (score > bestScore) {
          bestScore = score;
          bestC = c;
        }
      }
      if (bestC === -1) break;
      const chosenIdx = candIdxArr[bestC];
      relayCells[relayCount] = chosenIdx;
      relayXs[relayCount] = candXArr[bestC];
      relayZs[relayCount] = candZArr[bestC];
      relayCount++;
      candAnchorArr[bestC] = -1;
      relayMask[chosenIdx] = 1;
      let curr = chosenIdx;
      while (curr !== -1) {
        onKeyRoute[curr] = 1;
        curr = parentFromStart[curr];
      }
    }
  }

  return relayCount;
}

function placeBumpers(
  s: GeneratorScratch,
  size: number,
  hubCount: number,
  startIdx: number,
  nextIdx: number,
  relayCount: number,
  rng: SquirrelRandom,
): void {
  const cellCount = size * size;
  const grid = s.grid;
  const reserved = s.reserved;
  const bumperMask = s.bumperMask;
  bumperMask.fill(0, 0, cellCount);

  let targetCount = 0;
  if (nextIdx !== -1) targets[targetCount++] = nextIdx;
  for (let r = 0; r < relayCount; r++) {
    targets[targetCount++] = relayCells[r];
  }

  let bumperCount = 0;
  for (let h = 0; h < hubCount && bumperCount < SLOT_MAX_BUMPERS; h++) {
    const hx = hubOriginsX[h];
    const hz = hubOriginsZ[h];
    hubLocal[0] = hz * size + hx;
    hubLocal[1] = hz * size + (hx + 1);
    hubLocal[2] = (hz + 1) * size + hx;
    hubLocal[3] = (hz + 1) * size + (hx + 1);

    // Fast path: a 2x2 hub cell with only 2 open neighbors (its two adjacent hub cells)
    // is mathematically guaranteed not to disconnect any route, skipping BFS completely.
    let placed = false;
    for (let k = 0; k < 4; k++) {
      const idx = pickRandomSwap(hubLocal, k, 4, rng);
      if (grid[idx] !== FLOOR || reserved[idx] !== 0 || bumperMask[idx] !== 0) continue;
      const x = idx % size;
      const z = (idx / size) | 0;
      if (countOpenNeighbors(grid, size, x, z) === 2) {
        bumperMask[idx] = 1;
        reserved[idx] = 1;
        bumperCount++;
        placed = true;
        break;
      }
    }
    if (placed) continue;

    for (let k = 0; k < 4; k++) {
      const idx = hubLocal[k];
      if (grid[idx] !== FLOOR || reserved[idx] !== 0 || bumperMask[idx] !== 0) continue;
      bumperMask[idx] = 1;
      if (
        canReachAllTargets(
          size,
          cellCount,
          grid,
          bumperMask,
          startIdx,
          targetCount,
          s.visitedScratch,
          s.queue,
        )
      ) {
        reserved[idx] = 1;
        bumperCount++;
        break;
      }
      bumperMask[idx] = 0;
    }
  }
}

function placeBoosts(
  s: GeneratorScratch,
  size: number,
  archetype: number,
  rng: SquirrelRandom,
): void {
  const cellCount = size * size;
  const grid = s.grid;
  const reserved = s.reserved;
  const bumperMask = s.bumperMask;
  const distFromStart = s.distFromStart;
  const boostMask = s.boostMask;
  const boostDirX = s.boostDirX;
  const boostDirZ = s.boostDirZ;
  const boostLandingMask = s.boostLandingMask;
  const boostFollowMask = s.boostFollowMask;

  boostMask.fill(0, 0, cellCount);
  boostLandingMask.fill(0, 0, cellCount);
  boostFollowMask.fill(0, 0, cellCount);
  if (size < 11) return;

  const targetBoosts = Math.min(SLOT_MAX_BOOSTS, archetype === 0 ? 7 : archetype === 1 ? 4 : 6);
  const boostCands = s.poolA;
  const boostCandDX = s.boostCandDX;
  const boostCandDZ = s.boostCandDZ;
  let boostCandLen = 0;

  for (let z = 1; z < size - 1; z++) {
    const row = z * size;
    for (let x = 1; x < size - 1; x++) {
      const idx = row + x;
      if (grid[idx] !== FLOOR || reserved[idx] !== 0 || distFromStart[idx] < 3) continue;
      const nWall = grid[idx - size] === WALL;
      const sWall = grid[idx + size] === WALL;
      const wWall = grid[idx - 1] === WALL;
      const eWall = grid[idx + 1] === WALL;

      let axisDX = 0;
      let axisDZ = 0;
      if (nWall && sWall && !wWall && !eWall) {
        axisDX = 1;
      } else if (wWall && eWall && !nWall && !sWall) {
        axisDZ = 1;
      } else {
        continue;
      }

      const pos2X = x + axisDX * 2;
      const pos2Z = z + axisDZ * 2;
      const neg2X = x - axisDX * 2;
      const neg2Z = z - axisDZ * 2;
      const step = axisDZ * size + axisDX;

      const posOpen =
        pos2X >= 0 &&
        pos2X < size &&
        pos2Z >= 0 &&
        pos2Z < size &&
        grid[idx + step] === FLOOR &&
        bumperMask[idx + step] === 0 &&
        grid[idx + step * 2] === FLOOR &&
        bumperMask[idx + step * 2] === 0;
      const negOpen =
        neg2X >= 0 &&
        neg2X < size &&
        neg2Z >= 0 &&
        neg2Z < size &&
        grid[idx - step] === FLOOR &&
        bumperMask[idx - step] === 0 &&
        grid[idx - step * 2] === FLOOR &&
        bumperMask[idx - step * 2] === 0;

      if (!posOpen && !negOpen) continue;

      let sign = 1;
      if (posOpen && negOpen) {
        const dPos = distFromStart[idx + step];
        const dNeg = distFromStart[idx - step];
        sign = dPos > dNeg ? 1 : dNeg > dPos ? -1 : rng.next() < 0.5 ? 1 : -1;
      } else if (!posOpen) {
        sign = -1;
      }

      boostCands[boostCandLen++] = idx;
      boostCandDX[idx] = axisDX * sign;
      boostCandDZ[idx] = axisDZ * sign;
    }
  }

  let boostCount = 0;
  for (let i = 0; i < boostCandLen && boostCount < targetBoosts; i++) {
    const idx = pickRandomSwap(boostCands, i, boostCandLen, rng);
    if (boostMask[idx] !== 0 || boostLandingMask[idx] !== 0) continue;
    const bx = idx % size;
    const bz = (idx / size) | 0;
    const dx = boostCandDX[idx];
    const dz = boostCandDZ[idx];
    const step = dz * size + dx;
    const ahead1 = idx + step;
    const ahead2 = idx + step * 2;
    if (boostMask[ahead1] !== 0 || boostMask[ahead2] !== 0) continue;

    let tooClose = false;
    for (let b = 0; b < boostCount; b++) {
      const ox = placedBoosts[b] % size;
      const oz = (placedBoosts[b] / size) | 0;
      if (Math.abs(bx - ox) + Math.abs(bz - oz) < 3) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    boostMask[idx] = 1;
    boostDirX[idx] = dx;
    boostDirZ[idx] = dz;
    boostLandingMask[ahead1] = 1;
    boostFollowMask[ahead2] = 1;
    placedBoosts[boostCount++] = idx;
  }
}

function placeTraps(
  s: GeneratorScratch,
  size: number,
  archetype: number,
  rng: SquirrelRandom,
): void {
  const cellCount = size * size;
  const grid = s.grid;
  const distFromStart = s.distFromStart;
  const reserved = s.reserved;
  const boostMask = s.boostMask;
  const boostLandingMask = s.boostLandingMask;
  const bumperMask = s.bumperMask;
  const onKeyRoute = s.onKeyRoute;
  const loopBreakMask = s.loopBreakMask;
  const trapMask = s.trapMask;
  const trapPhase = s.trapPhase;

  trapMask.fill(0, 0, cellCount);
  const baseTraps = archetype === 0 ? 22 : archetype === 1 ? 16 : 20;
  const targetTraps = Math.min(SLOT_MAX_TRAPS, Math.max(1, Math.round(baseTraps * (size / 21))));

  const poolA = s.poolA;
  const poolB = s.poolB;
  let poolALen = 0;
  let poolBLen = 0;

  for (let i = 0; i < cellCount; i++) {
    if (
      grid[i] !== FLOOR ||
      distFromStart[i] < 3 ||
      reserved[i] !== 0 ||
      boostMask[i] !== 0 ||
      boostLandingMask[i] !== 0 ||
      bumperMask[i] !== 0
    ) {
      continue;
    }
    if (onKeyRoute[i] !== 0 || loopBreakMask[i] !== 0) {
      poolA[poolALen++] = i;
    } else {
      poolB[poolBLen++] = i;
    }
  }

  let trapCount = 0;
  const isAlternating = archetype === 1;
  for (let i = 0; i < poolALen && trapCount < targetTraps; i++) {
    const idx = pickRandomSwap(poolA, i, poolALen, rng);
    const tx = idx % size;
    const tz = (idx / size) | 0;
    if (countCardinalMask(trapMask, size, tx, tz) > 1) continue;
    trapMask[idx] = 1;
    const dist = distFromStart[idx];
    trapPhase[idx] = isAlternating
      ? (dist % 2) * 0.5
      : Math.round(((((dist * 0.16) % 1) + 1) % 1) * 100) / 100;
    trapCount++;
  }
  for (let i = 0; i < poolBLen && trapCount < targetTraps; i++) {
    const idx = pickRandomSwap(poolB, i, poolBLen, rng);
    const tx = idx % size;
    const tz = (idx / size) | 0;
    if (countCardinalMask(trapMask, size, tx, tz) > 1) continue;
    trapMask[idx] = 1;
    const dist = distFromStart[idx];
    trapPhase[idx] = isAlternating
      ? (dist % 2) * 0.5
      : Math.round(((((dist * 0.16) % 1) + 1) % 1) * 100) / 100;
    trapCount++;
  }
}

function placeFragiles(
  s: GeneratorScratch,
  size: number,
  archetype: number,
  rng: SquirrelRandom,
): void {
  const cellCount = size * size;
  const grid = s.grid;
  const distFromStart = s.distFromStart;
  const reserved = s.reserved;
  const trapMask = s.trapMask;
  const boostMask = s.boostMask;
  const boostLandingMask = s.boostLandingMask;
  const bumperMask = s.bumperMask;
  const onKeyRoute = s.onKeyRoute;
  const loopBreakMask = s.loopBreakMask;
  const hubMask = s.hubMask;
  const boostFollowMask = s.boostFollowMask;
  const fragileMask = s.fragileMask;

  fragileMask.fill(0, 0, cellCount);
  const baseFragile = archetype === 0 ? 9 : archetype === 1 ? 16 : 12;
  const targetFragile = Math.min(SLOT_MAX_FRAGILE, Math.round(baseFragile * (size / 21)));

  const poolA = s.poolA;
  const poolB = s.poolB;
  let poolALen = 0;
  let poolBLen = 0;

  for (let i = 0; i < cellCount; i++) {
    if (
      grid[i] !== FLOOR ||
      distFromStart[i] < 3 ||
      reserved[i] !== 0 ||
      trapMask[i] !== 0 ||
      boostMask[i] !== 0 ||
      boostLandingMask[i] !== 0 ||
      bumperMask[i] !== 0
    ) {
      continue;
    }
    if (
      onKeyRoute[i] !== 0 ||
      loopBreakMask[i] !== 0 ||
      hubMask[i] !== 0 ||
      boostFollowMask[i] !== 0
    ) {
      poolA[poolALen++] = i;
    } else {
      poolB[poolBLen++] = i;
    }
  }

  let fragileCount = 0;
  for (let i = 0; i < poolALen && fragileCount < targetFragile; i++) {
    const idx = pickRandomSwap(poolA, i, poolALen, rng);
    const fx = idx % size;
    const fz = (idx / size) | 0;
    if (countCardinalMask(fragileMask, size, fx, fz) > 1) continue;
    fragileMask[idx] = 1;
    fragileCount++;
  }
  for (let i = 0; i < poolBLen && fragileCount < targetFragile; i++) {
    const idx = pickRandomSwap(poolB, i, poolBLen, rng);
    const fx = idx % size;
    const fz = (idx / size) | 0;
    if (countCardinalMask(fragileMask, size, fx, fz) > 1) continue;
    fragileMask[idx] = 1;
    fragileCount++;
  }
}

function buildLevelMap(
  s: GeneratorScratch,
  size: number,
  startIdx: number,
  nextIdx: number,
  relayCount: number,
): LevelMap {
  const grid = s.grid;
  const relayMask = s.relayMask;
  const bumperMask = s.bumperMask;
  const boostMask = s.boostMask;
  const boostDirX = s.boostDirX;
  const boostDirZ = s.boostDirZ;
  const trapMask = s.trapMask;
  const trapPhase = s.trapPhase;
  const fragileMask = s.fragileMask;
  const lockNext = relayCount > 0;

  const maze: LevelMap = new Array<Tile[]>(size);
  for (let z = 0; z < size; z++) {
    const row = new Array<Tile>(size);
    const rowOffset = z * size;
    for (let x = 0; x < size; x++) {
      const idx = rowOffset + x;
      if (idx === startIdx) {
        row[x] = START;
      } else if (idx === nextIdx) {
        row[x] = createPortalTile('endless', 'NEXT', '#00ff88', lockNext);
      } else if (relayMask[idx] !== 0) {
        row[x] = RELAY;
      } else if (bumperMask[idx] !== 0) {
        row[x] = BUMPER;
      } else if (boostMask[idx] !== 0) {
        row[x] = createBoostTile(boostDirX[idx], boostDirZ[idx]);
      } else if (trapMask[idx] !== 0) {
        row[x] = createTrapTile(trapPhase[idx]);
      } else if (fragileMask[idx] !== 0) {
        row[x] = FRAGILE;
      } else {
        row[x] = grid[idx];
      }
    }
    maze[z] = row;
  }
  return maze;
}

/**
 * Generates a deterministic strict-difficulty maze using typed-array DFS carving,
 * compact 2x2 hubs, braided loops, energy relays gating NEXT, phased traps,
 * crumble tiles, boost strips, and solvability-verified pinball bumpers.
 */
export function generateMaze(seedStr: string, size = 21): LevelMap {
  let seedNum = 0;
  for (let i = 0; i < seedStr.length; i++) {
    seedNum = (seedNum << 5) - seedNum + seedStr.charCodeAt(i);
    seedNum |= 0;
  }
  const absSeed = Math.abs(seedNum);
  const rng = new SquirrelRandom(absSeed || 1);
  const archetype = absSeed % 3;

  const cellCount = size * size;
  const s = getScratch(cellCount);
  const startX = 1;
  const startZ = 1;
  const startIdx = startZ * size + startX;

  carveMazeDfs(s, size, startX, startZ, rng);
  const hubCount = carveHubs(s, size, archetype, startX, startZ, rng);
  braidLoops(s, size, rng);

  const maxDist = computeDistanceField(s, size, startIdx);
  const nextIdx = pickNextExit(s, size, startIdx, maxDist, rng);
  const nextX = nextIdx !== -1 ? nextIdx % size : -1;
  const nextZ = nextIdx !== -1 ? (nextIdx / size) | 0 : -1;

  const relayCount = placeRelays(
    s,
    size,
    startIdx,
    startX,
    startZ,
    nextIdx,
    nextX,
    nextZ,
    maxDist,
    rng,
  );

  const reserved = s.reserved;
  reserved.fill(0, 0, cellCount);
  reserved[startIdx] = 1;
  if (nextIdx !== -1) reserved[nextIdx] = 1;
  for (let d = 0; d < 4; d++) {
    const nx = startX + BFS_DIRS_X[d];
    const nz = startZ + BFS_DIRS_Z[d];
    if (nx >= 0 && nx < size && nz >= 0 && nz < size) {
      reserved[nz * size + nx] = 1;
    }
  }
  for (let r = 0; r < relayCount; r++) {
    reserved[relayCells[r]] = 1;
  }

  placeBumpers(s, size, hubCount, startIdx, nextIdx, relayCount, rng);
  placeBoosts(s, size, archetype, rng);
  placeTraps(s, size, archetype, rng);
  placeFragiles(s, size, archetype, rng);

  return buildLevelMap(s, size, startIdx, nextIdx, relayCount);
}
