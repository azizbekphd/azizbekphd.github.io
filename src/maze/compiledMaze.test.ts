import { describe, expect, it } from 'vitest';
import {
  CELL_BOOST,
  CELL_BUMPER,
  CELL_CRYO,
  CELL_FLOOR,
  CELL_FRAGILE,
  CELL_LASER,
  CELL_PORTAL,
  CELL_RELAY,
  CELL_START,
  CELL_TELEPORT,
  CELL_TRAP,
  CELL_VOID,
  CELL_WALL,
  WALL_MASK_E,
  WALL_MASK_N,
  WALL_MASK_NE,
  WALL_MASK_NW,
  WALL_MASK_S,
  WALL_MASK_SE,
  WALL_MASK_SW,
  WALL_MASK_W,
  compileMaze,
  toWorldXZ,
} from './compiledMaze';
import { levelHome } from './levels';
import {
  createBoostTile,
  createBumperTile,
  createCryoTile,
  createFragileTile,
  createLaserTile,
  createPortalTile,
  createRelayTile,
  createTeleportTile,
  createTrapTile,
  TILE_VOID,
} from './tileConstants';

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
      locked: false,
    });
    expect(compiled.portalIndexByCell[1 * 3 + 2]).toBe(0);

    expect(compiled.traps).toHaveLength(1);
    expect(compiled.traps[0]).toEqual({
      x: 0,
      z: 1,
      slideDirX: 1,
      slideDirZ: 0,
      phase: 0,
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

  it('bakes 8-neighbor wall masks for floors, portals, traps, convex corners, and borders', () => {
    // Grid (5x4):
    // row 0: [0, wall, 0, portal, 0]
    // row 1: [0, 9(start), 0, 6(trap), wall]
    // row 2: [wall, 0, 0, 0, 0]
    // row 3: [0, 0, 0, 0, 0]
    //
    // At start (x=1, z=1): N is wall (1,0), SW is wall (0,2), all others open.
    //   -> WALL_MASK_N | WALL_MASK_SW (convex SW corner, flanking S & W open).
    // At (x=1, z=2): W is wall (0,2), all cardinals & diagonals checked (N=start, E=0, S=0, NW=0, NE=0, SW=0, SE=0).
    // At border floor (x=0, z=0): E is wall (1,0), out-of-bounds N/W/NW/NE/SW must be 0.
    // At portal (x=3, z=0): E is out of bounds? No, (4,0)=0, SE is (4,1)=wall! -> WALL_MASK_SE.
    // At trap (x=3, z=1): E is wall (4,1), all other neighbors 0 -> WALL_MASK_E.
    const map = [
      [0, 1, 0, { type: 'portal', destination: 'next', label: 'NEXT' }, 0],
      [0, 9, 0, 6, 1],
      [1, 0, 0, 0, 0],
      [0, 0, 0, 0, 0],
    ];
    const compiled = compileMaze(map);

    // Order of floor tiles collected in row-major order:
    // 0: (0,0), 1: (2,0), 2: (4,0),
    // 3: (0,1), 4: (1,1)=start, 5: (2,1),
    // 6: (1,2), ...
    expect(compiled.floorWallMasks[0]).toBe(WALL_MASK_E); // border (0,0): only E wall, OOB bits 0
    expect(compiled.floorWallMasks[1]).toBe(WALL_MASK_W); // (2,0): W=(1,0) wall
    expect(compiled.floorWallMasks[2]).toBe(WALL_MASK_S); // (4,0): S=(4,1) wall
    expect(compiled.floorWallMasks[3]).toBe(WALL_MASK_S | WALL_MASK_NE); // (0,1): S=(0,2), NE=(1,0)
    expect(compiled.floorWallMasks[4]).toBe(WALL_MASK_N | WALL_MASK_SW); // start (1,1)

    expect(compiled.portalWallMasks).toHaveLength(1);
    expect(compiled.portalWallMasks[0]).toBe(WALL_MASK_SE);

    expect(compiled.trapWallMasks).toHaveLength(1);
    expect(compiled.trapWallMasks[0]).toBe(WALL_MASK_E);

    // Fully surrounded cell check
    const boxed = compileMaze([
      [1, 1, 1],
      [1, 0, 1],
      [1, 1, 1],
    ]);
    expect(boxed.floorWallMasks[0]).toBe(
      WALL_MASK_N |
        WALL_MASK_S |
        WALL_MASK_W |
        WALL_MASK_E |
        WALL_MASK_NW |
        WALL_MASK_NE |
        WALL_MASK_SW |
        WALL_MASK_SE,
    );
  });

  it('bakes 8-neighbor wall masks for connected walls, L-corners, 1x1 pillars, and borders', () => {
    // 4x3 L-wall + isolated 1x1 pillar:
    // row 0: [1(0,0), 1(1,0), 1(2,0), 0]
    // row 1: [1(0,1), 0,      0,      0]
    // row 2: [1(0,2), 0,      1(2,2), 0]
    const lWall = compileMaze([
      [1, 1, 1, 0],
      [1, 0, 0, 0],
      [1, 0, 1, 0],
    ]);
    // Order of walls collected in row-major order:
    // 0: (0,0) top-left L-corner -> E=(1,0), S=(0,1), SE=(1,1) is 0 (open inner SE corner!), N/W/NW/NE/SW are OOB -> 0
    // 1: (1,0) straight horizontal segment -> W=(0,0), E=(2,0), SW=(0,1)
    // 2: (2,0) horizontal end cap -> W=(1,0)
    // 3: (0,1) straight vertical segment -> N=(0,0), S=(0,2), NE=(1,0)
    // 4: (0,2) vertical end cap -> N=(0,1)
    // 5: (2,2) isolated 1x1 pillar -> 0
    expect(lWall.wallWallMasks).toHaveLength(6);
    expect(lWall.wallWallMasks[0]).toBe(WALL_MASK_E | WALL_MASK_S); // open SE diagonal cleared!
    expect(lWall.wallWallMasks[1]).toBe(WALL_MASK_W | WALL_MASK_E | WALL_MASK_SW);
    expect(lWall.wallWallMasks[2]).toBe(WALL_MASK_W);
    expect(lWall.wallWallMasks[3]).toBe(WALL_MASK_N | WALL_MASK_S | WALL_MASK_NE);
    expect(lWall.wallWallMasks[4]).toBe(WALL_MASK_N);
    expect(lWall.wallWallMasks[5]).toBe(0); // isolated pillar

    // Pure straight horizontal bar (3x1)
    const hBar = compileMaze([[1, 1, 1]]);
    expect(hBar.wallWallMasks[0]).toBe(WALL_MASK_E);
    expect(hBar.wallWallMasks[1]).toBe(WALL_MASK_W | WALL_MASK_E);
    expect(hBar.wallWallMasks[2]).toBe(WALL_MASK_W);
  });

  it('excludes TILE_VOID cells from geometry and treats them as open space in neighbor masks', () => {
    const map = [
      [TILE_VOID, 1, 1, 1, TILE_VOID],
      [1, 1, 0, 1, 1],
      [TILE_VOID, 1, 9, 1, TILE_VOID],
    ];
    const compiled = compileMaze(map);

    expect(compiled.width).toBe(5);
    expect(compiled.height).toBe(3);
    expect(compiled.wallCount).toBe(9);
    expect(compiled.floorCount).toBe(2);
    expect(compiled.cells[0]).toBe(CELL_VOID);
    expect(compiled.cells[4]).toBe(CELL_VOID);
    expect(compiled.cells[10]).toBe(CELL_VOID);
    expect(compiled.cells[14]).toBe(CELL_VOID);

    // Protruding top cap: (1,0), (2,0), (3,0) ignore adjacent VOID tiles as walls
    expect(compiled.wallWallMasks[0]).toBe(WALL_MASK_E | WALL_MASK_S | WALL_MASK_SW);
    expect(compiled.wallWallMasks[1]).toBe(
      WALL_MASK_W | WALL_MASK_E | WALL_MASK_SW | WALL_MASK_SE,
    );
    expect(compiled.wallWallMasks[2]).toBe(WALL_MASK_W | WALL_MASK_S | WALL_MASK_SE);
  });

  it('compiles levelHome with 3-wide protruding portal caps and unchanged portal/start coordinates', () => {
    expect(levelHome).toHaveLength(13);
    expect(levelHome.every((row) => row.length === 13)).toBe(true);

    const compiled = compileMaze(levelHome);
    expect(compiled.width).toBe(13);
    expect(compiled.height).toBe(13);
    expect(compiled.startX).toBe(0);
    expect(compiled.startZ).toBe(0);
    expect(compiled.wallCount).toBe(68);
    expect(compiled.floorCount).toBe(61);

    expect(compiled.cells[0]).toBe(CELL_VOID);
    expect(compiled.cells[12]).toBe(CELL_VOID);
    expect(compiled.cells[12 * 13]).toBe(CELL_VOID);
    expect(compiled.cells[12 * 13 + 12]).toBe(CELL_VOID);

    expect(compiled.portals.map((p) => [p.destination, p.x, p.z])).toEqual([
      ['projects', 0, -5],
      ['skills', -5, 0],
      ['contact', 5, 0],
      ['endless', 0, 5],
    ]);

    expect(compiled.portalWallMasks[0]).toBe(
      WALL_MASK_N | WALL_MASK_W | WALL_MASK_E | WALL_MASK_NW | WALL_MASK_NE,
    );
    expect(compiled.portalWallMasks[1]).toBe(
      WALL_MASK_W | WALL_MASK_N | WALL_MASK_S | WALL_MASK_NW | WALL_MASK_SW,
    );
    expect(compiled.portalWallMasks[2]).toBe(
      WALL_MASK_E | WALL_MASK_N | WALL_MASK_S | WALL_MASK_NE | WALL_MASK_SE,
    );
    expect(compiled.portalWallMasks[3]).toBe(
      WALL_MASK_S | WALL_MASK_W | WALL_MASK_E | WALL_MASK_SW | WALL_MASK_SE,
    );
  });

  it('compiles locked portals, phased traps, relays, fragiles, boosts, and bumpers', () => {
    const map = [
      [1, 1, 1, 1, 1],
      [1, 9, createRelayTile('#ffbe2e'), createFragileTile(), 1],
      [1, createBoostTile(3, 4), createBumperTile(), createTrapTile(-0.25), 1],
      [1, 0, createPortalTile('endless', 'NEXT', '#00ff88', true), 0, 1],
      [1, 1, 1, 1, 1],
    ];
    const compiled = compileMaze(map);

    // start, relay, boost, bumper, and 2 floor cells emit floors; fragile does NOT
    expect(compiled.floorCount).toBe(6);

    expect(compiled.cells[1 * 5 + 2]).toBe(CELL_RELAY);
    expect(compiled.relayIndexByCell[1 * 5 + 2]).toBe(0);
    expect(compiled.relays).toEqual([{ x: 0, z: -1, color: '#ffbe2e' }]);

    expect(compiled.cells[1 * 5 + 3]).toBe(CELL_FRAGILE);
    expect(compiled.fragileIndexByCell[1 * 5 + 3]).toBe(0);
    expect(compiled.fragiles).toEqual([{ x: 1, z: -1 }]);
    expect(compiled.fragileWallMasks).toHaveLength(1);
    expect(compiled.fragileWallMasks[0]).toBe(WALL_MASK_N | WALL_MASK_E | WALL_MASK_NW | WALL_MASK_NE | WALL_MASK_SE);

    expect(compiled.cells[2 * 5 + 1]).toBe(CELL_BOOST);
    expect(compiled.boostIndexByCell[2 * 5 + 1]).toBe(0);
    expect(compiled.boosts[0].dirX).toBeCloseTo(0.6, 5);
    expect(compiled.boosts[0].dirZ).toBeCloseTo(0.8, 5);

    expect(compiled.cells[2 * 5 + 2]).toBe(CELL_BUMPER);
    expect(compiled.bumperIndexByCell[2 * 5 + 2]).toBe(0);
    expect(compiled.bumpers).toEqual([{ x: 0, z: 0 }]);

    expect(compiled.traps).toHaveLength(1);
    expect(compiled.traps[0].phase).toBeCloseTo(0.75, 5);

    expect(compiled.portals).toHaveLength(1);
    expect(compiled.portals[0].locked).toBe(true);
  });

  it('compiles paired teleporters with partner directions, pulsed lasers, and cryo tiles', () => {
    const map = [
      [1, 1, 1, 1, 1],
      [1, createTeleportTile(0, '#b45cff'), createCryoTile(), createTeleportTile(0, '#b45cff'), 1],
      [1, createLaserTile(0, 1.25), 0, createLaserTile(1, -0.25), 1],
      [1, 9, 0, 0, 1],
      [1, 1, 1, 1, 1],
    ];
    const compiled = compileMaze(map);

    expect(compiled.floorCount).toBe(9);
    expect(compiled.cells[1 * 5 + 1]).toBe(CELL_TELEPORT);
    expect(compiled.cells[1 * 5 + 3]).toBe(CELL_TELEPORT);
    expect(compiled.teleporterIndexByCell[1 * 5 + 1]).toBe(0);
    expect(compiled.teleporterIndexByCell[1 * 5 + 3]).toBe(1);
    expect(compiled.teleporters).toHaveLength(2);
    expect(compiled.teleporters[0].targetIndex).toBe(1);
    expect(compiled.teleporters[1].targetIndex).toBe(0);
    expect(compiled.teleporters[0].partnerDirX).toBeCloseTo(1, 5);
    expect(compiled.teleporters[0].partnerDirZ).toBeCloseTo(0, 5);
    expect(compiled.teleporters[1].partnerDirX).toBeCloseTo(-1, 5);
    expect(compiled.teleporters[1].partnerDirZ).toBeCloseTo(0, 5);

    expect(compiled.cells[2 * 5 + 1]).toBe(CELL_LASER);
    expect(compiled.laserIndexByCell[2 * 5 + 1]).toBe(0);
    expect(compiled.lasers[0].axis).toBe(0);
    expect(compiled.lasers[0].phase).toBeCloseTo(0.25, 5);
    expect(compiled.lasers[1].axis).toBe(1);
    expect(compiled.lasers[1].phase).toBeCloseTo(0.75, 5);

    expect(compiled.cells[1 * 5 + 2]).toBe(CELL_CRYO);
    expect(compiled.cryos).toEqual([{ x: 0, z: -1 }]);
  });
});
