import { getTileType, isWall } from './types';
import type { BoostTile, LevelMap, PortalTile, RelayTile, Tile, TrapTile } from './types';
import { withPerfMeasure } from '../utils/perf';

export const CELL_FLOOR = 0;
export const CELL_WALL = 1;
export const CELL_PORTAL = 2;
export const CELL_TRAP = 3;
export const CELL_START = 4;
export const CELL_VOID = 5;
export const CELL_RELAY = 6;
export const CELL_FRAGILE = 7;
export const CELL_BOOST = 8;
export const CELL_BUMPER = 9;

export const WALL_MASK_N = 1 << 0;
export const WALL_MASK_S = 1 << 1;
export const WALL_MASK_W = 1 << 2;
export const WALL_MASK_E = 1 << 3;
export const WALL_MASK_NW = 1 << 4;
export const WALL_MASK_NE = 1 << 5;
export const WALL_MASK_SW = 1 << 6;
export const WALL_MASK_SE = 1 << 7;

export interface CompiledPortal {
  x: number;
  z: number;
  destination: string;
  label?: string;
  color?: string;
  locked: boolean;
}

export interface CompiledTrap {
  x: number;
  z: number;
  slideDirX: number;
  slideDirZ: number;
  phase: number;
}

export interface CompiledRelay {
  x: number;
  z: number;
  color: string;
}

export interface CompiledFragile {
  x: number;
  z: number;
}

export interface CompiledBoost {
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
}

export interface CompiledBumper {
  x: number;
  z: number;
}

export interface CompiledMaze {
  width: number;
  height: number;
  halfWidth: number;
  halfHeight: number;
  cells: Uint8Array;
  portalIndexByCell: Int16Array;
  trapIndexByCell: Int16Array;
  relayIndexByCell: Int16Array;
  fragileIndexByCell: Int16Array;
  boostIndexByCell: Int16Array;
  bumperIndexByCell: Int16Array;
  wallPositions: Float32Array;
  wallCount: number;
  wallWallMasks: Uint8Array;
  floorPositions: Float32Array;
  floorCount: number;
  floorWallMasks: Uint8Array;
  portalWallMasks: Uint8Array;
  trapWallMasks: Uint8Array;
  fragileWallMasks: Uint8Array;
  portals: CompiledPortal[];
  traps: CompiledTrap[];
  relays: CompiledRelay[];
  fragiles: CompiledFragile[];
  boosts: CompiledBoost[];
  bumpers: CompiledBumper[];
  startX: number;
  startZ: number;
}

const compiledCache = new WeakMap<LevelMap, CompiledMaze>();

export function toWorldXZ(gx: number, gz: number, width: number, height: number): [number, number] {
  return [gx - width * 0.5 + 0.5, gz - height * 0.5 + 0.5];
}

function getTrapSlideDirection(map: LevelMap, x: number, z: number): [number, number] {
  const dirs: readonly [number, number][] = [
    [0, -1],
    [0, 1],
    [1, 0],
    [-1, 0],
  ];
  const height = map.length;
  const width = map[0].length;
  for (let i = 0; i < dirs.length; i++) {
    const dx = dirs[i][0];
    const dz = dirs[i][1];
    const nx = x + dx;
    const nz = z + dz;
    if (nz < 0 || nz >= height || nx < 0 || nx >= width) continue;
    if (isWall(map[nz][nx])) return [dx, dz];
  }
  return [0, -1];
}

function computeCellWallMask(
  cells: Uint8Array,
  x: number,
  z: number,
  width: number,
  height: number,
): number {
  let mask = 0;
  const row = z * width;
  const hasN = z > 0;
  const hasS = z < height - 1;
  const hasW = x > 0;
  const hasE = x < width - 1;
  if (hasN && cells[row - width + x] === CELL_WALL) mask |= WALL_MASK_N;
  if (hasS && cells[row + width + x] === CELL_WALL) mask |= WALL_MASK_S;
  if (hasW && cells[row + x - 1] === CELL_WALL) mask |= WALL_MASK_W;
  if (hasE && cells[row + x + 1] === CELL_WALL) mask |= WALL_MASK_E;
  if (hasN && hasW && cells[row - width + x - 1] === CELL_WALL) mask |= WALL_MASK_NW;
  if (hasN && hasE && cells[row - width + x + 1] === CELL_WALL) mask |= WALL_MASK_NE;
  if (hasS && hasW && cells[row + width + x - 1] === CELL_WALL) mask |= WALL_MASK_SW;
  if (hasS && hasE && cells[row + width + x + 1] === CELL_WALL) mask |= WALL_MASK_SE;
  return mask;
}

function isPortalTile(cell: Tile): cell is PortalTile {
  return getTileType(cell) === 'portal';
}

function normalizePhase(raw: number): number {
  return ((raw % 1) + 1) % 1;
}

export function compileMaze(map: LevelMap): CompiledMaze {
  const cached = compiledCache.get(map);
  if (cached) return cached;

  const compiled = withPerfMeasure('maze.compileMaze', () => {
    const height = map.length;
    const width = height > 0 ? map[0].length : 0;
    const cellCount = width * height;
    const halfWidth = width * 0.5;
    const halfHeight = height * 0.5;

    const cells = new Uint8Array(cellCount);
    const portalIndexByCell = new Int16Array(cellCount);
    portalIndexByCell.fill(-1);
    const trapIndexByCell = new Int16Array(cellCount);
    trapIndexByCell.fill(-1);
    const relayIndexByCell = new Int16Array(cellCount);
    relayIndexByCell.fill(-1);
    const fragileIndexByCell = new Int16Array(cellCount);
    fragileIndexByCell.fill(-1);
    const boostIndexByCell = new Int16Array(cellCount);
    boostIndexByCell.fill(-1);
    const bumperIndexByCell = new Int16Array(cellCount);
    bumperIndexByCell.fill(-1);

    const wallPositions = new Float32Array(cellCount * 2);
    const floorPositions = new Float32Array(cellCount * 2);
    let wallCount = 0;
    let floorCount = 0;
    const portals: CompiledPortal[] = [];
    const traps: CompiledTrap[] = [];
    const relays: CompiledRelay[] = [];
    const fragiles: CompiledFragile[] = [];
    const boosts: CompiledBoost[] = [];
    const bumpers: CompiledBumper[] = [];

    let startX = 0;
    let startZ = 0;
    let foundStart = false;

    for (let z = 0; z < height; z++) {
      const row = map[z];
      const rowOffset = z * width;
      const wz = z - halfHeight + 0.5;
      for (let x = 0; x < width; x++) {
        const cell = row[x];
        const idx = rowOffset + x;
        const type = getTileType(cell);
        const wx = x - halfWidth + 0.5;

        if (type === 'wall') {
          cells[idx] = CELL_WALL;
          const base = wallCount * 2;
          wallPositions[base] = wx;
          wallPositions[base + 1] = wz;
          wallCount++;
        } else if (type === 'start') {
          cells[idx] = CELL_START;
          const base = floorCount * 2;
          floorPositions[base] = wx;
          floorPositions[base + 1] = wz;
          floorCount++;
          if (!foundStart) {
            startX = wx;
            startZ = wz;
            foundStart = true;
          }
        } else if (type === 'floor') {
          cells[idx] = CELL_FLOOR;
          const base = floorCount * 2;
          floorPositions[base] = wx;
          floorPositions[base + 1] = wz;
          floorCount++;
        } else if (type === 'trap') {
          cells[idx] = CELL_TRAP;
          const [slideDirX, slideDirZ] = getTrapSlideDirection(map, x, z);
          const rawPhase =
            typeof cell === 'object' && cell !== null && typeof (cell as TrapTile).phase === 'number'
              ? ((cell as TrapTile).phase as number)
              : 0;
          trapIndexByCell[idx] = traps.length;
          traps.push({
            x: wx,
            z: wz,
            slideDirX,
            slideDirZ,
            phase: normalizePhase(rawPhase),
          });
        } else if (type === 'relay') {
          cells[idx] = CELL_RELAY;
          const base = floorCount * 2;
          floorPositions[base] = wx;
          floorPositions[base + 1] = wz;
          floorCount++;
          const color =
            typeof cell === 'object' &&
            cell !== null &&
            typeof (cell as RelayTile).color === 'string'
              ? ((cell as RelayTile).color as string)
              : '#ffbe2e';
          relayIndexByCell[idx] = relays.length;
          relays.push({ x: wx, z: wz, color });
        } else if (type === 'fragile') {
          cells[idx] = CELL_FRAGILE;
          fragileIndexByCell[idx] = fragiles.length;
          fragiles.push({ x: wx, z: wz });
        } else if (type === 'boost') {
          cells[idx] = CELL_BOOST;
          const base = floorCount * 2;
          floorPositions[base] = wx;
          floorPositions[base + 1] = wz;
          floorCount++;
          const boostTile = typeof cell === 'object' && cell !== null ? (cell as BoostTile) : null;
          const rawDX = boostTile && typeof boostTile.dirX === 'number' ? boostTile.dirX : 1;
          const rawDZ = boostTile && typeof boostTile.dirZ === 'number' ? boostTile.dirZ : 0;
          const len = Math.hypot(rawDX, rawDZ);
          const dirX = len > 1e-6 ? rawDX / len : 1;
          const dirZ = len > 1e-6 ? rawDZ / len : 0;
          boostIndexByCell[idx] = boosts.length;
          boosts.push({ x: wx, z: wz, dirX, dirZ });
        } else if (type === 'bumper') {
          cells[idx] = CELL_BUMPER;
          const base = floorCount * 2;
          floorPositions[base] = wx;
          floorPositions[base + 1] = wz;
          floorCount++;
          bumperIndexByCell[idx] = bumpers.length;
          bumpers.push({ x: wx, z: wz });
        } else if (isPortalTile(cell)) {
          cells[idx] = CELL_PORTAL;
          portalIndexByCell[idx] = portals.length;
          portals.push({
            x: wx,
            z: wz,
            destination: cell.destination,
            label: cell.label,
            color: cell.color,
            locked: Boolean(cell.locked),
          });
        } else if (type === 'void') {
          cells[idx] = CELL_VOID;
        } else {
          cells[idx] = CELL_FLOOR;
          const base = floorCount * 2;
          floorPositions[base] = wx;
          floorPositions[base + 1] = wz;
          floorCount++;
        }
      }
    }

    // Bake 8-neighbor wall masks directly from the populated cells Uint8Array (zero getTileType calls)
    const wallWallMasks = new Uint8Array(wallCount);
    const floorWallMasks = new Uint8Array(floorCount);
    const portalWallMasks = new Uint8Array(portals.length);
    const trapWallMasks = new Uint8Array(traps.length);
    const fragileWallMasks = new Uint8Array(fragiles.length);
    let wallI = 0;
    let floorI = 0;
    let portalI = 0;
    let trapI = 0;
    let fragileI = 0;

    for (let z = 0; z < height; z++) {
      const rowOffset = z * width;
      for (let x = 0; x < width; x++) {
        const c = cells[rowOffset + x];
        if (c === CELL_VOID) continue;
        const mask = computeCellWallMask(cells, x, z, width, height);
        if (c === CELL_WALL) {
          wallWallMasks[wallI++] = mask;
        } else if (c === CELL_PORTAL) {
          portalWallMasks[portalI++] = mask;
        } else if (c === CELL_TRAP) {
          trapWallMasks[trapI++] = mask;
        } else if (c === CELL_FRAGILE) {
          fragileWallMasks[fragileI++] = mask;
        } else {
          floorWallMasks[floorI++] = mask;
        }
      }
    }

    return {
      width,
      height,
      halfWidth,
      halfHeight,
      cells,
      portalIndexByCell,
      trapIndexByCell,
      relayIndexByCell,
      fragileIndexByCell,
      boostIndexByCell,
      bumperIndexByCell,
      wallPositions: wallPositions.subarray(0, wallCount * 2),
      wallCount,
      wallWallMasks,
      floorPositions: floorPositions.subarray(0, floorCount * 2),
      floorCount,
      floorWallMasks,
      portalWallMasks,
      trapWallMasks,
      fragileWallMasks,
      portals,
      traps,
      relays,
      fragiles,
      boosts,
      bumpers,
      startX,
      startZ,
    };
  });

  compiledCache.set(map, compiled);
  return compiled;
}
