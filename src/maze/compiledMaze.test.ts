import { describe, expect, it } from 'vitest';
import {
  CELL_FLOOR,
  CELL_PORTAL,
  CELL_START,
  CELL_TRAP,
  CELL_WALL,
  compileMaze,
  toWorldXZ,
} from './compiledMaze';

describe('compiledMaze', () => {
  it('computes world XZ coordinates centered on the grid', () => {
    expect(toWorldXZ(1, 1, 3, 3)).toEqual([0, 0]);
    expect(toWorldXZ(0, 0, 2, 2)).toEqual([-0.5, -0.5]);
  });

  it('compiles walls, floors, start, traps, and portals into flat typed arrays', () => {
    const map = [
      [1, 1, 1],
      [1, 9, { type: 'portal', destination: 'home', label: 'HOME', color: '#ffffff' }],
      [1, 6, 1],
    ];
    const compiled = compileMaze(map);

    expect(compiled.width).toBe(3);
    expect(compiled.height).toBe(3);
    expect(compiled.wallCount).toBe(6);
    expect(compiled.floorCount).toBe(1); // start cell only
    expect(compiled.startX).toBe(0);
    expect(compiled.startZ).toBe(0);

    expect(compiled.cells[1 * 3 + 1]).toBe(CELL_START);
    expect(compiled.cells[1 * 3 + 2]).toBe(CELL_PORTAL);
    expect(compiled.cells[2 * 3 + 1]).toBe(CELL_TRAP);
    expect(compiled.cells[0]).toBe(CELL_WALL);

    expect(compiled.portals).toHaveLength(1);
    expect(compiled.portals[0]).toEqual({
      x: 1,
      z: 0,
      destination: 'home',
      label: 'HOME',
      color: '#ffffff',
    });
    expect(compiled.portalIndexByCell[1 * 3 + 2]).toBe(0);

    expect(compiled.traps).toHaveLength(1);
    expect(compiled.traps[0]).toEqual({
      x: 0,
      z: 1,
      slideDirX: 1,
      slideDirZ: 0,
    });
    expect(compiled.trapIndexByCell[2 * 3 + 1]).toBe(0);
  });

  it('caches compilation by LevelMap reference', () => {
    const map = [
      [1, 1, 1],
      [1, 0, 1],
      [1, 1, 1],
    ];
    const first = compileMaze(map);
    const second = compileMaze(map);
    expect(second).toBe(first);
    expect(first.cells[4]).toBe(CELL_FLOOR);
  });
});
