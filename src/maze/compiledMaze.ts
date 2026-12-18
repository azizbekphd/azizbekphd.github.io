import { getTileType, isWall } from './types';
import type { LevelMap, PortalTile, Tile } from './types';
import { withPerfMeasure } from '../utils/perf';

export const CELL_FLOOR = 0;
export const CELL_WALL = 1;
export const CELL_PORTAL = 2;
export const CELL_TRAP = 3;
export const CELL_START = 4;

export interface CompiledPortal {
  x: number;
  z: number;
  destination: string;
  label?: string;
  color?: string;
}

export interface CompiledTrap {
  x: number;
  z: number;
  slideDirX: number;
  slideDirZ: number;
}

export interface CompiledMaze {
  width: number;
  height: number;
  halfWidth: number;
  halfHeight: number;
  cells: Uint8Array;
  portalIndexByCell: Int16Array;
  trapIndexByCell: Int16Array;
  wallPositions: Float32Array;
  wallCount: number;
  floorPositions: Float32Array;
  floorCount: number;
  portals: CompiledPortal[];
  traps: CompiledTrap[];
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

function isPortalTile(cell: Tile): cell is PortalTile {
  return getTileType(cell) === 'portal';
}

export function compileMaze(map: LevelMap): CompiledMaze {
  const cached = compiledCache.get(map);
  if (cached) return cached;

  const compiled = withPerfMeasure('maze.compileMaze', () => {
    const height = map.length;
    const width = height > 0 ? map[0].length : 0;
    const cellCount = width * height;

    const cells = new Uint8Array(cellCount);
    const portalIndexByCell = new Int16Array(cellCount);
    portalIndexByCell.fill(-1);
    const trapIndexByCell = new Int16Array(cellCount);
    trapIndexByCell.fill(-1);

    const wallPositions = new Float32Array(cellCount * 2);
    const floorPositions = new Float32Array(cellCount * 2);
    let wallCount = 0;
    let floorCount = 0;
    const portals: CompiledPortal[] = [];
    const traps: CompiledTrap[] = [];

    let startX = 0;
    let startZ = 0;
    let foundStart = false;

    for (let z = 0; z < height; z++) {
      const row = map[z];
      const rowOffset = z * width;
      for (let x = 0; x < width; x++) {
        const cell = row[x];
        const idx = rowOffset + x;
        const type = getTileType(cell);
        const wx = x - width * 0.5 + 0.5;
        const wz = z - height * 0.5 + 0.5;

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
          trapIndexByCell[idx] = traps.length;
          traps.push({ x: wx, z: wz, slideDirX, slideDirZ });
        } else if (isPortalTile(cell)) {
          cells[idx] = CELL_PORTAL;
          portalIndexByCell[idx] = portals.length;
          portals.push({
            x: wx,
            z: wz,
            destination: cell.destination,
            label: cell.label,
            color: cell.color,
          });
        } else {
          cells[idx] = CELL_FLOOR;
        }
      }
    }

    return {
      width,
      height,
      halfWidth: width * 0.5,
      halfHeight: height * 0.5,
      cells,
      portalIndexByCell,
      trapIndexByCell,
      wallPositions: wallPositions.subarray(0, wallCount * 2),
      wallCount,
      floorPositions: floorPositions.subarray(0, floorCount * 2),
      floorCount,
      portals,
      traps,
      startX,
      startZ,
    };
  });

  compiledCache.set(map, compiled);
  return compiled;
}
