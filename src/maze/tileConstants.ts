import type {
  BoostTile,
  BumperTile,
  CryoTile,
  FragileTile,
  LaserTile,
  PortalTile,
  RelayTile,
  TeleportTile,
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
export const TILE_CRYO = 11;

export const TELEPORT_PAIR_COLORS = ['#b45cff', '#ff4f9a', '#38d9ff', '#ff9b3d'] as const;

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

export function createTeleportTile(pairId: number, color?: string): TeleportTile {
  return {
    type: 'teleport',
    pairId,
    color: color ?? TELEPORT_PAIR_COLORS[Math.abs(pairId) % TELEPORT_PAIR_COLORS.length],
  };
}

export function createLaserTile(axis: 0 | 1, phase = 0): LaserTile {
  return {
    type: 'laser',
    axis,
    phase,
  };
}

export function createCryoTile(): CryoTile {
  return {
    type: 'cryo',
  };
}
