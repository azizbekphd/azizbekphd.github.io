import type {
  BoostTile,
  BumperTile,
  FragileTile,
  PortalTile,
  RelayTile,
  TrapTile,
} from './types';

export const TILE_VOID = -1;
export const TILE_FLOOR = 0;
export const TILE_WALL = 1;
export const TILE_TRAP = 6;
export const TILE_RELAY = 7;
export const TILE_FRAGILE = 8;
export const TILE_START = 9;
export const TILE_BUMPER = 10;

export function createPortalTile(
  destination: string,
  label: string,
  color?: string,
  locked?: boolean,
): PortalTile {
  return {
    type: 'portal',
    destination,
    label,
    color,
    ...(locked ? { locked: true } : {}),
  };
}

export function createTrapTile(phase = 0): TrapTile {
  return {
    type: 'trap',
    phase,
  };
}

export function createRelayTile(color = '#ffbe2e'): RelayTile {
  return {
    type: 'relay',
    color,
  };
}

export function createFragileTile(): FragileTile {
  return {
    type: 'fragile',
  };
}

export function createBoostTile(dirX: number, dirZ: number): BoostTile {
  return {
    type: 'boost',
    dirX,
    dirZ,
  };
}

export function createBumperTile(): BumperTile {
  return {
    type: 'bumper',
  };
}
