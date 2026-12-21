import type { CompiledMaze } from './compiledMaze';

export type TileType =
  | 'wall'
  | 'floor'
  | 'portal'
  | 'trap'
  | 'start'
  | 'void'
  | 'relay'
  | 'fragile'
  | 'boost'
  | 'bumper'
  | 'teleport'
  | 'laser'
  | 'cryo';

export interface PortalTile {
  type: 'portal';
  destination: string;
  label?: string;
  color?: string;
  locked?: boolean;
}

export interface TrapTile {
  type: 'trap';
  phase?: number;
  [key: string]: unknown;
}

export interface RelayTile {
  type: 'relay';
  color?: string;
}

export interface FragileTile {
  type: 'fragile';
}

export interface BoostTile {
  type: 'boost';
  dirX: number;
  dirZ: number;
}

export interface BumperTile {
  type: 'bumper';
}

export interface TeleportTile {
  type: 'teleport';
  pairId: number;
  color?: string;
}

export interface LaserTile {
  type: 'laser';
  axis: 0 | 1;
  phase?: number;
}

export interface CryoTile {
  type: 'cryo';
}

export interface StartTile {
  type: 'start';
}

export type Tile =
  | number
  | PortalTile
  | TrapTile
  | RelayTile
  | FragileTile
  | BoostTile
  | BumperTile
  | TeleportTile
  | LaserTile
  | CryoTile
  | StartTile
  | { type: string; [key: string]: unknown };

export type LevelMap = Tile[][];

export interface MazeDescriptor {
  id: string;
  path: string;
  map: LevelMap;
  compiled: CompiledMaze;
  startPosition: [number, number, number];
}

export function getTileType(tile: Tile): string {
  if (typeof tile === 'number') {
    switch (tile) {
      case -1:
        return 'void';
      case 0:
        return 'floor';
      case 1:
        return 'wall';
      case 6:
        return 'trap';
      case 7:
        return 'relay';
      case 8:
        return 'fragile';
      case 9:
        return 'start';
      case 10:
        return 'bumper';
      case 11:
        return 'cryo';
      default:
        return 'unknown';
    }
  }
  return tile.type;
}

export function isWall(tile: Tile): boolean {
  return getTileType(tile) === 'wall';
}

export function isFloor(tile: Tile): boolean {
  const type = getTileType(tile);
  return (
    type === 'floor' ||
    type === 'start' ||
    type === 'portal' ||
    type === 'trap' ||
    type === 'relay' ||
    type === 'fragile' ||
    type === 'boost' ||
    type === 'bumper' ||
    type === 'teleport' ||
    type === 'laser' ||
    type === 'cryo'
  );
}

export function isStart(tile: Tile): boolean {
  return getTileType(tile) === 'start';
}
