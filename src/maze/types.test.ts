import { describe, expect, it } from 'vitest';
import { TILE_BUMPER, TILE_CRYO, TILE_FRAGILE, TILE_RELAY, TILE_VOID } from './tileConstants';
import { getTileType, isFloor, isStart, isWall } from './types';

describe('tile helpers', () => {
  it('resolves numeric tile types', () => {
    expect(getTileType(0)).toBe('floor');
    expect(getTileType(1)).toBe('wall');
    expect(getTileType(6)).toBe('trap');
    expect(getTileType(TILE_RELAY)).toBe('relay');
    expect(getTileType(TILE_FRAGILE)).toBe('fragile');
    expect(getTileType(9)).toBe('start');
    expect(getTileType(TILE_BUMPER)).toBe('bumper');
    expect(getTileType(TILE_CRYO)).toBe('cryo');
    expect(getTileType(TILE_VOID)).toBe('void');
    expect(getTileType(123)).toBe('unknown');
  });

  it('resolves object tile types', () => {
    expect(getTileType({ type: 'portal', destination: 'home' })).toBe('portal');
    expect(getTileType({ type: 'trap' })).toBe('trap');
    expect(getTileType({ type: 'relay' })).toBe('relay');
    expect(getTileType({ type: 'fragile' })).toBe('fragile');
    expect(getTileType({ type: 'boost', dirX: 1, dirZ: 0 })).toBe('boost');
    expect(getTileType({ type: 'bumper' })).toBe('bumper');
    expect(getTileType({ type: 'teleport', pairId: 0 })).toBe('teleport');
    expect(getTileType({ type: 'laser', axis: 0 })).toBe('laser');
    expect(getTileType({ type: 'cryo' })).toBe('cryo');
  });

  it('identifies wall, floor-like and start tiles', () => {
    expect(isWall(1)).toBe(true);
    expect(isWall(0)).toBe(false);
    expect(isWall(TILE_VOID)).toBe(false);

    expect(isFloor(0)).toBe(true);
    expect(isFloor(9)).toBe(true);
    expect(isFloor(TILE_RELAY)).toBe(true);
    expect(isFloor(TILE_FRAGILE)).toBe(true);
    expect(isFloor(TILE_BUMPER)).toBe(true);
    expect(isFloor(TILE_CRYO)).toBe(true);
    expect(isFloor({ type: 'portal', destination: 'home' })).toBe(true);
    expect(isFloor({ type: 'trap' })).toBe(true);
    expect(isFloor({ type: 'relay' })).toBe(true);
    expect(isFloor({ type: 'fragile' })).toBe(true);
    expect(isFloor({ type: 'boost', dirX: 1, dirZ: 0 })).toBe(true);
    expect(isFloor({ type: 'bumper' })).toBe(true);
    expect(isFloor({ type: 'teleport', pairId: 1 })).toBe(true);
    expect(isFloor({ type: 'laser', axis: 1 })).toBe(true);
    expect(isFloor({ type: 'cryo' })).toBe(true);
    expect(isFloor(1)).toBe(false);
    expect(isFloor(TILE_VOID)).toBe(false);

    expect(isStart(9)).toBe(true);
    expect(isStart({ type: 'start' })).toBe(true);
    expect(isStart(0)).toBe(false);
    expect(isStart(TILE_VOID)).toBe(false);
  });
});
