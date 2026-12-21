import {
  SLOT_MAX_BOOSTS,
  SLOT_MAX_BUMPERS,
  SLOT_MAX_CRYOS,
  SLOT_MAX_FRAGILE,
  SLOT_MAX_LASERS,
  SLOT_MAX_RELAYS,
  SLOT_MAX_TELEPORTERS,
  SLOT_MAX_TRAPS,
} from '../engine/constants';
import type { LevelMap, Tile } from './types';
import {
  createBoostTile,
  createLaserTile,
  createPortalTile,
  createTeleportTile,
  createTrapTile,
  TILE_BUMPER,
  TILE_CRYO,
  TILE_FLOOR,
  TILE_FRAGILE,
  TILE_RELAY,
  TILE_START,
  TILE_WALL,
} from './tileConstants';

// Local snapshots avoid Vite SSR live-binding getter lookups in hot generation loops
const WALL = TILE_WALL;
const FLOOR = TILE_FLOOR;
const START = TILE_START;
const RELAY = TILE_RELAY;
const FRAGILE = TILE_FRAGILE;
const BUMPER = TILE_BUMPER;
const CRYO = TILE_CRYO;
const MAX_BOOSTS = SLOT_MAX_BOOSTS;
const MAX_BUMPERS = SLOT_MAX_BUMPERS;
const MAX_CRYOS = SLOT_MAX_CRYOS;
const MAX_FRAGILE = SLOT_MAX_FRAGILE;
const MAX_LASERS = SLOT_MAX_LASERS;
const MAX_RELAYS = SLOT_MAX_RELAYS;
const MAX_TELEPORTERS = SLOT_MAX_TELEPORTERS;
const MAX_TRAPS = SLOT_MAX_TRAPS;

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

const KIND_NONE = 0;
const KIND_GUARD = 1;
const KIND_START = 2;
const KIND_NEXT = 3;
const KIND_RELAY = 4;
const KIND_TELEPORT = 5;
const KIND_BUMPER = 6;
const KIND_BOOST = 7;
const KIND_LASER = 8;
const KIND_TRAP = 9;
const KIND_FRAGILE = 10;
const KIND_CRYO = 11;

interface GeneratorScratch {
  cellCount: number;
  grid: Uint8Array;
  tileKind: Uint8Array;
  stackX: Int32Array;
  stackZ: Int32Array;
  hubMask: Uint8Array;
  loopBreakMask: Uint8Array;
  distFromStart: Int32Array;
  parentFromStart: Int32Array;
  queue: Int32Array;
  onMainPath: Uint8Array;
  onKeyRoute: Uint8Array;
  relayCandIdx: Int32Array;
  relayCandX: Int16Array;
  relayCandZ: Int16Array;
  relayCandAnchor: Int16Array;
  relayCandScore: Float32Array;
  visitedScratch: Uint8Array;
  boostDirX: Int8Array;
  boostDirZ: Int8Array;
  boostLandingMask: Uint8Array;
  boostFollowMask: Uint8Array;
  boostCandDX: Int8Array;
  boostCandDZ: Int8Array;
  teleportPairId: Int8Array;
  laserAxis: Uint8Array;
  laserPhase: Float32Array;
  trapPhase: Float32Array;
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
const relayCells = new Int32Array(MAX_RELAYS);
const relayXs = new Int32Array(MAX_RELAYS);
const relayZs = new Int32Array(MAX_RELAYS);
const targets = new Int32Array(MAX_RELAYS + 1);
const placedBoosts = new Int32Array(MAX_BOOSTS);
const placedTeleporters = new Int32Array(MAX_TELEPORTERS);
const cryoDirOrder = new Int32Array(4);

let cachedScratch: GeneratorScratch | null = null;

export function parseEndlessSeedTier(seedStr: string): number {
  const match = seedStr.match(/^t([1-3])-/);
  return match ? Number(match[1]) : 0;
}

export function getSizeForTier(tier: number): number {
  if (tier <= 0) return 21;
  if (tier === 1) return 23;
  return 25;
}

function getScratch(cellCount: number): GeneratorScratch {
  if (!cachedScratch || cachedScratch.cellCount < cellCount) {
    cachedScratch = {
      cellCount,
      grid: new Uint8Array(cellCount),
      tileKind: new Uint8Array(cellCount),
      stackX: new Int32Array(cellCount),
      stackZ: new Int32Array(cellCount),
      hubMask: new Uint8Array(cellCount),
      loopBreakMask: new Uint8Array(cellCount),
      distFromStart: new Int32Array(cellCount),
      parentFromStart: new Int32Array(cellCount),
      queue: new Int32Array(cellCount),
      onMainPath: new Uint8Array(cellCount),
      onKeyRoute: new Uint8Array(cellCount),
      relayCandIdx: new Int32Array(cellCount),
      relayCandX: new Int16Array(cellCount),
      relayCandZ: new Int16Array(cellCount),
      relayCandAnchor: new Int16Array(cellCount),
      relayCandScore: new Float32Array(cellCount),
      visitedScratch: new Uint8Array(cellCount),
      boostDirX: new Int8Array(cellCount),
      boostDirZ: new Int8Array(cellCount),
      boostLandingMask: new Uint8Array(cellCount),
      boostFollowMask: new Uint8Array(cellCount),
      boostCandDX: new Int8Array(cellCount),
      boostCandDZ: new Int8Array(cellCount),
      teleportPairId: new Int8Array(cellCount),
      laserAxis: new Uint8Array(cellCount),
      laserPhase: new Float32Array(cellCount),
      trapPhase: new Float32Array(cellCount),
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

function countCardinalKind(
  tileKind: Uint8Array,
  size: number,
  x: number,
  z: number,
  kind: number,
): number {
  let count = 0;
  const idx = z * size + x;
  if (z > 0 && tileKind[idx - size] === kind) count++;
  if (z < size - 1 && tileKind[idx + size] === kind) count++;
  if (x > 0 && tileKind[idx - 1] === kind) count++;
  if (x < size - 1 && tileKind[idx + 1] === kind) count++;
  return count;
}

function countOpenNeighbors(grid: Uint8Array, size: number, x: number, z: number): number {
  let count = 0;
  const idx = z * size + x;
  if (z > 0 && grid[idx - size] !== WALL) count++;
  if (z < size - 1 && grid[idx + size] !== WALL) count++;
  if (x > 0 && grid[idx - 1] !== WALL) count++;
  if (x < size - 1 && grid[idx + 1] !== WALL) count++;
  return count;
}

function canReachAllTargets(
  size: number,
  cellCount: number,
  grid: Uint8Array,
  tileKind: Uint8Array,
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
      if (
        visited[nextIdx] !== 0 ||
        grid[nextIdx] === WALL ||
        tileKind[nextIdx] === KIND_BUMPER
      ) {
        continue;
      }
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
  tier: number,
  startX: number,
  startZ: number,
  rng: SquirrelRandom,
): number {
  const cellCount = size * size;
  const grid = s.grid;
  const hubMask = s.hubMask;
  hubMask.fill(0, 0, cellCount);
  if (size < 11) return 0;

  const targetHubs = Math.min(4, (archetype === 0 ? 2 : 3) + (tier >= 2 ? 1 : 0));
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
  tier: number,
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
  const distFromStart = s.distFromStart;
  const parentFromStart = s.parentFromStart;

  onMainPath.fill(0, 0, cellCount);
  onKeyRoute.fill(0, 0, cellCount);

  if (nextIdx !== -1) {
    let curr = nextIdx;
    while (curr !== -1) {
      onMainPath[curr] = 1;
      onKeyRoute[curr] = 1;
      curr = parentFromStart[curr];
    }
  }

  const targetRelays = Math.min(
    4,
    MAX_RELAYS,
    size >= 25 && tier >= 3 ? 4 : size >= 15 ? 3 : size >= 9 ? 2 : 0,
  );
  if (targetRelays <= 0 || nextIdx === -1) return 0;

  const minRelayDistFromStart = Math.max(5, Math.floor(maxDist * 0.28));
  const candIdxArr = s.relayCandIdx;
  const candXArr = s.relayCandX;
  const candZArr = s.relayCandZ;
  const candAnchorArr = s.relayCandAnchor;
  const candScoreArr = s.relayCandScore;
  let candLen = 0;

  for (let z = 1; z < size - 1; z++) {
    const row = z * size;
    for (let x = 1; x < size - 1; x++) {
      const i = row + x;
      if (grid[i] !== FLOOR || i === startIdx || i === nextIdx) continue;
      const distStart = distFromStart[i];
      if (distStart < minRelayDistFromStart) continue;
      const dStartMan = Math.abs(x - startX) + Math.abs(z - startZ);
      const dNextMan = Math.abs(x - nextX) + Math.abs(z - nextZ);
      const dAnchor = dStartMan < dNextMan ? dStartMan : dNextMan;
      if (dAnchor < 3) continue;

      let openCount = 0;
      if (grid[i - size] !== WALL) openCount++;
      if (grid[i + size] !== WALL) openCount++;
      if (grid[i - 1] !== WALL) openCount++;
      if (grid[i + 1] !== WALL) openCount++;

      candIdxArr[candLen] = i;
      candXArr[candLen] = x;
      candZArr[candLen] = z;
      candAnchorArr[candLen] = dAnchor;
      const offPathBonus = onMainPath[i] === 0 ? 8 : 0;
      const deadEndBonus = openCount === 1 ? 6 : 0;
      candScoreArr[candLen] = distStart * 0.15 + offPathBonus + deadEndBonus + rng.next() * 1.5;
      candLen++;
    }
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
      let curr = chosenIdx;
      while (curr !== -1) {
        onKeyRoute[curr] = 1;
        curr = parentFromStart[curr];
      }
    }
    if (relayCount >= targetRelays) break;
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
  const tileKind = s.tileKind;

  let targetCount = 0;
  if (nextIdx !== -1) targets[targetCount++] = nextIdx;
  for (let r = 0; r < relayCount; r++) {
    targets[targetCount++] = relayCells[r];
  }

  let bumperCount = 0;
  for (let h = 0; h < hubCount && bumperCount < MAX_BUMPERS; h++) {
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
      if (grid[idx] !== FLOOR || tileKind[idx] !== KIND_NONE) continue;
      const x = idx % size;
      const z = (idx / size) | 0;
      if (countOpenNeighbors(grid, size, x, z) === 2) {
        tileKind[idx] = KIND_BUMPER;
        bumperCount++;
        placed = true;
        break;
      }
    }
    if (placed) continue;

    for (let k = 0; k < 4; k++) {
      const idx = hubLocal[k];
      if (grid[idx] !== FLOOR || tileKind[idx] !== KIND_NONE) continue;
      tileKind[idx] = KIND_BUMPER;
      if (
        canReachAllTargets(
          size,
          cellCount,
          grid,
          tileKind,
          startIdx,
          targetCount,
          s.visitedScratch,
          s.queue,
        )
      ) {
        bumperCount++;
        break;
      }
      tileKind[idx] = KIND_NONE;
    }
  }
}

function placeTeleporters(
  s: GeneratorScratch,
  size: number,
  tier: number,
  startIdx: number,
  nextIdx: number,
  rng: SquirrelRandom,
): void {
  const cellCount = size * size;
  const grid = s.grid;
  const tileKind = s.tileKind;
  const distFromStart = s.distFromStart;
  const teleportPairId = s.teleportPairId;

  const maxPairs = MAX_TELEPORTERS >> 1;
  const targetPairs = Math.min(
    maxPairs,
    size >= 23 && tier >= 2 ? 2 : size >= 15 ? 1 : 0,
  );
  if (targetPairs <= 0) return;

  const cands = s.poolA;
  let candLen = 0;
  for (let i = 0; i < cellCount; i++) {
    if (
      grid[i] !== FLOOR ||
      tileKind[i] !== KIND_NONE ||
      i === startIdx ||
      i === nextIdx ||
      distFromStart[i] < 4
    ) {
      continue;
    }
    cands[candLen++] = i;
  }

  const minPairDist = Math.floor(size * 0.55);
  let placedCount = 0;

  for (let pairId = 0; pairId < targetPairs && candLen >= 2; pairId++) {
    let chosenA = -1;
    let chosenB = -1;

    for (let attempt = 0; attempt < 24 && attempt < candLen; attempt++) {
      const idxA = pickRandomSwap(cands, attempt, candLen, rng);
      if (tileKind[idxA] !== KIND_NONE) continue;
      const ax = idxA % size;
      const az = (idxA / size) | 0;
      let tooCloseA = false;
      for (let p = 0; p < placedCount; p++) {
        const px = placedTeleporters[p] % size;
        const pz = (placedTeleporters[p] / size) | 0;
        if (Math.abs(ax - px) + Math.abs(az - pz) < 4) {
          tooCloseA = true;
          break;
        }
      }
      if (tooCloseA) continue;

      let bestB = -1;
      let bestDist = -1;
      const sampleEnd = Math.min(candLen, attempt + 1 + 32);
      for (let j = attempt + 1; j < sampleEnd; j++) {
        const idxB = pickRandomSwap(cands, j, candLen, rng);
        if (tileKind[idxB] !== KIND_NONE) continue;
        const bx = idxB % size;
        const bz = (idxB / size) | 0;
        const dPair = Math.abs(ax - bx) + Math.abs(az - bz);
        if (dPair < minPairDist) continue;
        let tooCloseB = false;
        for (let p = 0; p < placedCount; p++) {
          const px = placedTeleporters[p] % size;
          const pz = (placedTeleporters[p] / size) | 0;
          if (Math.abs(bx - px) + Math.abs(bz - pz) < 4) {
            tooCloseB = true;
            break;
          }
        }
        if (tooCloseB) continue;
        if (dPair > bestDist) {
          bestDist = dPair;
          bestB = idxB;
        }
      }

      if (bestB !== -1) {
        chosenA = idxA;
        chosenB = bestB;
        break;
      }
    }

    if (chosenA === -1 || chosenB === -1) break;
    tileKind[chosenA] = KIND_TELEPORT;
    tileKind[chosenB] = KIND_TELEPORT;
    teleportPairId[chosenA] = pairId;
    teleportPairId[chosenB] = pairId;
    placedTeleporters[placedCount++] = chosenA;
    placedTeleporters[placedCount++] = chosenB;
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
  const tileKind = s.tileKind;
  const distFromStart = s.distFromStart;
  const boostDirX = s.boostDirX;
  const boostDirZ = s.boostDirZ;
  const boostLandingMask = s.boostLandingMask;
  const boostFollowMask = s.boostFollowMask;
  const boostCandDX = s.boostCandDX;
  const boostCandDZ = s.boostCandDZ;

  boostLandingMask.fill(0, 0, cellCount);
  boostFollowMask.fill(0, 0, cellCount);
  if (size < 11) return;

  const targetBoosts = Math.min(MAX_BOOSTS, archetype === 0 ? 7 : archetype === 1 ? 4 : 6);
  const boostCands = s.poolA;
  let boostCandLen = 0;

  for (let z = 1; z < size - 1; z++) {
    const row = z * size;
    for (let x = 1; x < size - 1; x++) {
      const idx = row + x;
      if (grid[idx] !== FLOOR || tileKind[idx] !== KIND_NONE || distFromStart[idx] < 3) continue;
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
        tileKind[idx + step] !== KIND_BUMPER &&
        grid[idx + step * 2] === FLOOR &&
        tileKind[idx + step * 2] !== KIND_BUMPER;
      const negOpen =
        neg2X >= 0 &&
        neg2X < size &&
        neg2Z >= 0 &&
        neg2Z < size &&
        grid[idx - step] === FLOOR &&
        tileKind[idx - step] !== KIND_BUMPER &&
        grid[idx - step * 2] === FLOOR &&
        tileKind[idx - step * 2] !== KIND_BUMPER;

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
    if (tileKind[idx] !== KIND_NONE || boostLandingMask[idx] !== 0) continue;
    const bx = idx % size;
    const bz = (idx / size) | 0;
    const dx = boostCandDX[idx];
    const dz = boostCandDZ[idx];
    const step = dz * size + dx;
    const ahead1 = idx + step;
    const ahead2 = idx + step * 2;
    if (tileKind[ahead1] === KIND_BOOST || tileKind[ahead2] === KIND_BOOST) continue;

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

    tileKind[idx] = KIND_BOOST;
    boostDirX[idx] = dx;
    boostDirZ[idx] = dz;
    boostLandingMask[ahead1] = 1;
    boostFollowMask[ahead2] = 1;
    placedBoosts[boostCount++] = idx;
  }
}

function placeHazardsAndCryo(
  s: GeneratorScratch,
  size: number,
  archetype: number,
  tier: number,
  rng: SquirrelRandom,
): void {
  const grid = s.grid;
  const tileKind = s.tileKind;
  const distFromStart = s.distFromStart;
  const onKeyRoute = s.onKeyRoute;
  const loopBreakMask = s.loopBreakMask;
  const hubMask = s.hubMask;
  const boostLandingMask = s.boostLandingMask;
  const boostFollowMask = s.boostFollowMask;
  const laserAxis = s.laserAxis;
  const laserPhase = s.laserPhase;
  const trapPhase = s.trapPhase;

  const poolA = s.poolA;
  const poolB = s.poolB;
  let poolALen = 0;
  let poolBLen = 0;

  for (let z = 1; z < size - 1; z++) {
    const row = z * size;
    for (let x = 1; x < size - 1; x++) {
      const idx = row + x;
      if (grid[idx] !== FLOOR || tileKind[idx] !== KIND_NONE || distFromStart[idx] < 2) continue;
      if (
        onKeyRoute[idx] !== 0 ||
        loopBreakMask[idx] !== 0 ||
        hubMask[idx] !== 0 ||
        boostFollowMask[idx] !== 0
      ) {
        poolA[poolALen++] = idx;
      } else {
        poolB[poolBLen++] = idx;
      }
    }
  }

  // 1. Pulsed laser gates in clean 1-cell opposing-wall corridors
  if (size >= 11) {
    const baseLasers = archetype === 0 ? 5 : archetype === 1 ? 6 : 4;
    const targetLasers = Math.min(
      MAX_LASERS,
      Math.max(1, Math.round(baseLasers * (1 + tier * 0.35))),
    );
    let laserCount = 0;
    for (let p = 0; p < 2 && laserCount < targetLasers; p++) {
      const pool = p === 0 ? poolA : poolB;
      const len = p === 0 ? poolALen : poolBLen;
      for (let i = 0; i < len && laserCount < targetLasers; i++) {
        const idx = pickRandomSwap(pool, i, len, rng);
        if (
          tileKind[idx] !== KIND_NONE ||
          distFromStart[idx] < 3 ||
          boostLandingMask[idx] !== 0
        ) {
          continue;
        }
        const nWall = grid[idx - size] === WALL;
        const sWall = grid[idx + size] === WALL;
        const wWall = grid[idx - 1] === WALL;
        const eWall = grid[idx + 1] === WALL;
        let axis = -1;
        if (wWall && eWall && !nWall && !sWall) {
          axis = 0;
        } else if (nWall && sWall && !wWall && !eWall) {
          axis = 1;
        } else {
          continue;
        }
        const lx = idx % size;
        const lz = (idx / size) | 0;
        if (countCardinalKind(tileKind, size, lx, lz, KIND_LASER) > 0) continue;
        tileKind[idx] = KIND_LASER;
        laserAxis[idx] = axis;
        laserPhase[idx] = Math.round(((((distFromStart[idx] * 0.27) % 1) + 1) % 1) * 100) / 100;
        laserCount++;
      }
    }
  }

  // 2. Phased floor traps
  const baseTraps = archetype === 0 ? 22 : archetype === 1 ? 16 : 20;
  const targetTraps = Math.min(
    MAX_TRAPS,
    Math.max(1, Math.round(baseTraps * (size / 21) * (1 + tier * 0.16))),
  );
  const isAlternating = archetype === 1;
  let trapCount = 0;
  for (let p = 0; p < 2 && trapCount < targetTraps; p++) {
    const pool = p === 0 ? poolA : poolB;
    const len = p === 0 ? poolALen : poolBLen;
    for (let i = 0; i < len && trapCount < targetTraps; i++) {
      const idx = pickRandomSwap(pool, i, len, rng);
      if (
        tileKind[idx] !== KIND_NONE ||
        distFromStart[idx] < 3 ||
        boostLandingMask[idx] !== 0
      ) {
        continue;
      }
      const tx = idx % size;
      const tz = (idx / size) | 0;
      if (countCardinalKind(tileKind, size, tx, tz, KIND_TRAP) > 1) continue;
      tileKind[idx] = KIND_TRAP;
      const dist = distFromStart[idx];
      trapPhase[idx] = isAlternating
        ? (dist % 2) * 0.5
        : Math.round(((((dist * 0.16) % 1) + 1) % 1) * 100) / 100;
      trapCount++;
    }
  }

  // 3. Fragile crumble tiles
  const baseFragile = archetype === 0 ? 9 : archetype === 1 ? 16 : 12;
  const targetFragile = Math.min(
    MAX_FRAGILE,
    Math.round(baseFragile * (size / 21) * (1 + tier * 0.16)),
  );
  let fragileCount = 0;
  for (let p = 0; p < 2 && fragileCount < targetFragile; p++) {
    const pool = p === 0 ? poolA : poolB;
    const len = p === 0 ? poolALen : poolBLen;
    for (let i = 0; i < len && fragileCount < targetFragile; i++) {
      const idx = pickRandomSwap(pool, i, len, rng);
      if (
        tileKind[idx] !== KIND_NONE ||
        distFromStart[idx] < 3 ||
        boostLandingMask[idx] !== 0
      ) {
        continue;
      }
      const fx = idx % size;
      const fz = (idx / size) | 0;
      if (countCardinalKind(tileKind, size, fx, fz, KIND_FRAGILE) > 1) continue;
      tileKind[idx] = KIND_FRAGILE;
      fragileCount++;
    }
  }

  // 4. Contiguous cryo ice patches (2-4 cells)
  if (size >= 11) {
    const baseCryo = archetype === 2 ? 14 : 10;
    const targetCryo = Math.min(MAX_CRYOS, Math.round(baseCryo * (1 + tier * 0.25)));
    let cryoCount = 0;
    for (let p = 0; p < 2 && cryoCount < targetCryo; p++) {
      const pool = p === 0 ? poolA : poolB;
      const len = p === 0 ? poolALen : poolBLen;
      for (let i = 0; i < len && cryoCount < targetCryo; i++) {
        const seedIdx = pickRandomSwap(pool, i, len, rng);
        if (tileKind[seedIdx] !== KIND_NONE) continue;
        tileKind[seedIdx] = KIND_CRYO;
        cryoCount++;

        const patchTarget = 2 + Math.floor(rng.next() * 3);
        let curr = seedIdx;
        for (let step = 1; step < patchTarget && cryoCount < targetCryo; step++) {
          cryoDirOrder[0] = 0;
          cryoDirOrder[1] = 1;
          cryoDirOrder[2] = 2;
          cryoDirOrder[3] = 3;
          const cx = curr % size;
          const cz = (curr / size) | 0;
          let grew = false;
          for (let k = 0; k < 4; k++) {
            const d = pickRandomSwap(cryoDirOrder, k, 4, rng);
            const nx = cx + BFS_DIRS_X[d];
            const nz = cz + BFS_DIRS_Z[d];
            if (nx <= 0 || nx >= size - 1 || nz <= 0 || nz >= size - 1) continue;
            const nIdx = nz * size + nx;
            if (grid[nIdx] !== FLOOR || tileKind[nIdx] !== KIND_NONE || distFromStart[nIdx] < 2) {
              continue;
            }
            tileKind[nIdx] = KIND_CRYO;
            cryoCount++;
            curr = nIdx;
            grew = true;
            break;
          }
          if (!grew) break;
        }
      }
    }
  }
}

function buildLevelMap(s: GeneratorScratch, size: number, relayCount: number): LevelMap {
  const grid = s.grid;
  const tileKind = s.tileKind;
  const boostDirX = s.boostDirX;
  const boostDirZ = s.boostDirZ;
  const teleportPairId = s.teleportPairId;
  const laserAxis = s.laserAxis;
  const laserPhase = s.laserPhase;
  const trapPhase = s.trapPhase;
  const lockNext = relayCount > 0;

  const maze: LevelMap = new Array<Tile[]>(size);
  for (let z = 0; z < size; z++) {
    const row = new Array<Tile>(size);
    const rowOffset = z * size;
    for (let x = 0; x < size; x++) {
      const idx = rowOffset + x;
      const k = tileKind[idx];
      if (k === KIND_NONE || k === KIND_GUARD) {
        row[x] = grid[idx];
        continue;
      }
      switch (k) {
        case KIND_START:
          row[x] = START;
          break;
        case KIND_NEXT:
          row[x] = createPortalTile('endless', 'NEXT', '#00ff88', lockNext);
          break;
        case KIND_RELAY:
          row[x] = RELAY;
          break;
        case KIND_TELEPORT:
          row[x] = createTeleportTile(teleportPairId[idx]);
          break;
        case KIND_BUMPER:
          row[x] = BUMPER;
          break;
        case KIND_BOOST:
          row[x] = createBoostTile(boostDirX[idx], boostDirZ[idx]);
          break;
        case KIND_LASER:
          row[x] = createLaserTile(laserAxis[idx] === 1 ? 1 : 0, laserPhase[idx]);
          break;
        case KIND_TRAP:
          row[x] = createTrapTile(trapPhase[idx]);
          break;
        case KIND_FRAGILE:
          row[x] = FRAGILE;
          break;
        case KIND_CRYO:
          row[x] = CRYO;
          break;
        default:
          row[x] = grid[idx];
          break;
      }
    }
    maze[z] = row;
  }
  return maze;
}

/**
 * Generates a deterministic strict-difficulty maze using typed-array DFS carving,
 * compact 2x2 hubs, braided loops, energy relays gating NEXT, paired teleporters,
 * pulsed laser gates, cryo ice zones, phased traps, crumble tiles, boost strips,
 * and solvability-verified pinball bumpers.
 */
export function generateMaze(seedStr: string, size?: number, tier?: number): LevelMap {
  let seedNum = 0;
  for (let i = 0; i < seedStr.length; i++) {
    seedNum = (seedNum << 5) - seedNum + seedStr.charCodeAt(i);
    seedNum |= 0;
  }
  const absSeed = Math.abs(seedNum);
  const rng = new SquirrelRandom(absSeed || 1);
  const archetype = absSeed % 3;
  const resolvedTier = Math.max(0, Math.min(3, tier ?? parseEndlessSeedTier(seedStr)));
  const resolvedSize = size ?? getSizeForTier(resolvedTier);

  const cellCount = resolvedSize * resolvedSize;
  const s = getScratch(cellCount);
  const startX = 1;
  const startZ = 1;
  const startIdx = startZ * resolvedSize + startX;

  carveMazeDfs(s, resolvedSize, startX, startZ, rng);
  const hubCount = carveHubs(s, resolvedSize, archetype, resolvedTier, startX, startZ, rng);
  braidLoops(s, resolvedSize, rng);

  const maxDist = computeDistanceField(s, resolvedSize, startIdx);
  const nextIdx = pickNextExit(s, resolvedSize, startIdx, maxDist, rng);
  const nextX = nextIdx !== -1 ? nextIdx % resolvedSize : -1;
  const nextZ = nextIdx !== -1 ? (nextIdx / resolvedSize) | 0 : -1;

  const relayCount = placeRelays(
    s,
    resolvedSize,
    resolvedTier,
    startIdx,
    startX,
    startZ,
    nextIdx,
    nextX,
    nextZ,
    maxDist,
    rng,
  );

  const tileKind = s.tileKind;
  tileKind.fill(KIND_NONE, 0, cellCount);
  tileKind[startIdx] = KIND_START;
  if (nextIdx !== -1) tileKind[nextIdx] = KIND_NEXT;
  for (let d = 0; d < 4; d++) {
    const nx = startX + BFS_DIRS_X[d];
    const nz = startZ + BFS_DIRS_Z[d];
    if (nx >= 0 && nx < resolvedSize && nz >= 0 && nz < resolvedSize) {
      const nIdx = nz * resolvedSize + nx;
      if (tileKind[nIdx] === KIND_NONE) tileKind[nIdx] = KIND_GUARD;
    }
  }
  for (let r = 0; r < relayCount; r++) {
    tileKind[relayCells[r]] = KIND_RELAY;
  }

  placeBumpers(s, resolvedSize, hubCount, startIdx, nextIdx, relayCount, rng);
  placeTeleporters(s, resolvedSize, resolvedTier, startIdx, nextIdx, rng);
  placeBoosts(s, resolvedSize, archetype, rng);
  placeHazardsAndCryo(s, resolvedSize, archetype, resolvedTier, rng);

  return buildLevelMap(s, resolvedSize, relayCount);
}
