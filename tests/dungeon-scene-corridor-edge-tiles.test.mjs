import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { corridorEdgeTiles, cellInRects, corridorTileAt, corridorCellKeyOfTile, skipClaimedCorridorTiles, buildTransitCellIfNeeded } from '../scripts/dungeon-scene.mjs';

const piece = (tile) => `${tile.texture.src.split('/').pop().replace('.webp', '')}@${tile.rotation}`;
const at = (tiles, gx, gy) =>
  tiles.find((t) => t.x === gx * 100 + 50 && t.y === gy * 100 + 50);

describe('corridorEdgeTiles (#823)', () => {
  it('a straight horizontal corridor is end, mid..., end with the walls at the ends', () => {
    const { main } = corridorEdgeTiles({
      corridorSegments: [{ gx: 0, gy: 5, gw: 4, gh: 1 }],
      transitCells: [],
    });
    expect(main.map(piece)).toEqual(['corridor-end@270', 'corridor-mid@90', 'corridor-mid@90', 'corridor-end@90']);
  });

  it('an L-shaped corridor (two segments sharing the corner cell) gets ONE corner tile there, no stack', () => {
    // horizontal leg (0..3, 5) then vertical leg (3, 5..8): corner cell (3,5)
    const { main } = corridorEdgeTiles({
      corridorSegments: [
        { gx: 0, gy: 5, gw: 4, gh: 1 },
        { gx: 3, gy: 5, gw: 1, gh: 4 },
      ],
      transitCells: [],
    });
    const keys = main.map((t) => `${t.x},${t.y}`);
    expect(new Set(keys).size).toBe(keys.length); // no stacked tiles
    expect(piece(at(main, 3, 5))).toBe('corridor-corner@90'); // open W (from 2,5) and S (to 3,6)
    expect(piece(at(main, 0, 5))).toBe('corridor-end@270');
    expect(piece(at(main, 3, 8))).toBe('corridor-end@180'); // wall at S end
  });

  it('two side-adjacent cells that belong to different owners join with mid pieces (the live sealed-looking pair)', () => {
    // main corridor (0..1, 5) continues into a transit crossing covering (2..3, 5)
    const { main, transit } = corridorEdgeTiles({
      corridorSegments: [{ gx: 0, gy: 5, gw: 2, gh: 1 }],
      transitCells: [{ corridorSegments: [{ gx: 2, gy: 5, gw: 2, gh: 1 }] }],
    });
    expect(piece(at(main, 1, 5))).toBe('corridor-mid@90'); // was an end cap facing the transit cell
    expect(piece(at(transit[0], 2, 5))).toBe('corridor-mid@90');
    expect(piece(at(transit[0], 3, 5))).toBe('corridor-end@90');
  });

  it('a cell shared by main and transit is owned by the transit crossing (so its marker tile survives)', () => {
    const { main, transit } = corridorEdgeTiles({
      corridorSegments: [{ gx: 0, gy: 5, gw: 3, gh: 1 }],
      transitCells: [{ corridorSegments: [{ gx: 2, gy: 5, gw: 2, gh: 1 }] }],
    });
    expect(at(main, 2, 5)).toBeUndefined();
    expect(at(transit[0], 2, 5)).toBeDefined();
    const all = [...main, ...transit.flat()].map((t) => `${t.x},${t.y}`);
    expect(new Set(all).size).toBe(all.length);
  });

  it('a one-cell corridor stays single', () => {
    const { main } = corridorEdgeTiles({
      corridorSegments: [{ gx: 4, gy: 4, gw: 1, gh: 1 }],
      transitCells: [],
    });
    expect(main.map(piece)).toEqual(['corridor@0']);
  });

  it('a wide corridor (2x2 block) keeps today\'s pieces untouched (legacy)', () => {
    // fullWidth (layout v3) tiles a segment across its whole width: 2x2 cells.
    const r = corridorEdgeTiles({
      corridorSegments: [{ gx: 0, gy: 0, gw: 2, gh: 2 }],
      transitCells: [],
    }, { fullWidth: true });
    expect(r.legacy).toBe(true);
  });

  it('mainCells is the UNFILTERED cell list (#779 trap placement reads it)', () => {
    const r = corridorEdgeTiles({
      corridorSegments: [
        { gx: 0, gy: 5, gw: 4, gh: 1 },
        { gx: 3, gy: 5, gw: 1, gh: 4 },
      ],
      transitCells: [],
    });
    expect(r.mainCells.length).toBeGreaterThan(r.main.length); // the shared corner appears twice in mainCells
  });

  it('every transit crossing keeps at least one tile (marker safety)', () => {
    const { transit } = corridorEdgeTiles({
      corridorSegments: [{ gx: 0, gy: 5, gw: 2, gh: 1 }],
      transitCells: [
        { corridorSegments: [{ gx: 2, gy: 5, gw: 2, gh: 1 }] },
        { corridorSegments: [{ gx: 2, gy: 5, gw: 2, gh: 1 }] }, // an identical crossing
      ],
    });
    expect(transit[0].length).toBeGreaterThan(0);
    expect(transit[1].length).toBeGreaterThan(0);
  });
});


describe('skipClaimedCorridorTiles (#823 cross-edge guard)', () => {
  const t = (gx, gy) => corridorTileAt(gx, gy, 'mid', 0);

  it('keeps tiles on free cells and claims them', () => {
    const claimed = new Set();
    const kept = skipClaimedCorridorTiles([t(1, 1), t(1, 2)], claimed);
    expect(kept).toHaveLength(2);
    expect(claimed).toEqual(new Set(['1,1', '1,2']));
  });

  it('drops a tile whose cell an earlier corridor already claimed (first wins)', () => {
    const claimed = new Set(['1,2']);
    const kept = skipClaimedCorridorTiles([t(1, 1), t(1, 2)], claimed);
    expect(kept.map(corridorCellKeyOfTile)).toEqual(['1,1']);
  });

  it('keepOne keeps the first tile when every tile would be dropped (transit marker safety)', () => {
    const claimed = new Set(['1,1', '1,2']);
    const kept = skipClaimedCorridorTiles([t(1, 1), t(1, 2)], claimed, { keepOne: true });
    expect(kept).toHaveLength(1);
  });

  it('corridorCellKeyOfTile is null for non-corridor art', () => {
    expect(corridorCellKeyOfTile({ texture: { src: 'modules/x/assets/dungeon-rooms/beast-0.webp' }, x: 250, y: 250 })).toBeNull();
  });
});

describe('buildTransitCellIfNeeded claim ordering (#862)', () => {
  const cell = {
    rank: 1, col: 0, entrySide: 'west', exitSide: 'east', edgeId: 'e1',
    entryPoint: { x: 0, y: 0 }, exitPoint: { x: 0, y: 0 }, plainWalls: [],
  };
  const marker = `${cell.rank},${cell.col}:${cell.entrySide}-${cell.exitSide}:${cell.edgeId}`;
  const fakeScene = (builtTiles = []) => {
    const created = { Tile: [], Wall: [] };
    return {
      created,
      tiles: builtTiles,
      walls: [],
      createEmbeddedDocuments: async (type, docs) => { created[type].push(...docs); return docs; },
      deleteEmbeddedDocuments: async () => [],
    };
  };
  beforeAll(() => {
    globalThis.CONST = {
      WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 },
      WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 },
      WALL_SENSE_TYPES: { NORMAL: 1 },
      WALL_MOVEMENT_TYPES: { NORMAL: 1 },
    };
  });
  afterAll(() => { delete globalThis.CONST; });
  const tilesFor = () => [corridorTileAt(3, 3, 'mid', 0), corridorTileAt(4, 3, 'mid', 0)];

  it('a first crossing builds every tile and claims its cells (common case unchanged)', async () => {
    const scene = fakeScene();
    const claimed = new Set();
    await buildTransitCellIfNeeded(scene, cell, tilesFor(), claimed);
    expect(scene.created.Tile).toHaveLength(2);
    expect(Object.values(scene.created.Tile[0].flags)[0])
      .toMatchObject({ dungeonTransitCellCrossing: marker, dungeonCorridorEdge: 'e1' });
    expect(claimed).toEqual(new Set(['3,3', '4,3']));
  });

  it('an already-built crossing returns early WITHOUT claiming or building anything', async () => {
    const scene = fakeScene([{ getFlag: () => marker }]);
    const claimed = new Set();
    await buildTransitCellIfNeeded(scene, cell, tilesFor(), claimed);
    expect(claimed.size).toBe(0);
    expect(scene.created.Tile).toHaveLength(0);
    expect(scene.created.Wall).toHaveLength(0);
  });

  it('a redundant already-built call leaves its cells free for a different edge to claim afterwards', async () => {
    const scene = fakeScene([{ getFlag: () => marker }]);
    const claimed = new Set();
    await buildTransitCellIfNeeded(scene, cell, tilesFor(), claimed);
    expect(skipClaimedCorridorTiles(tilesFor(), claimed)).toHaveLength(2);
  });
});

describe('corridorEdgeTiles dropRects (#859)', () => {
  const room = { gx: 3, gy: 4, gw: 5, gh: 3 }; // the destination room: its west column is gx 3
  const straight = (n, opts) => corridorEdgeTiles({ corridorSegments: [{ gx: 0, gy: 5, gw: n, gh: 1 }], transitCells: [] }, opts);

  it('a corridor whose last cell is inside a room rect draws no tile there and the last real cell is the same end cap a shorter corridor ends with', () => {
    const dropped = straight(4, { dropRects: [room] }); // cells 0..3, cell 3 is inside the room
    const shorter = straight(3); // cells 0..2, no overshoot
    expect(at(dropped.main, 3, 5)).toBeUndefined();
    expect(dropped.main).toHaveLength(3);
    expect(dropped.main.map(piece)).toEqual(shorter.main.map(piece)); // end, mid, END CAP (not a mid open toward the room)
  });
  it('mainCells stays the unfiltered list (the #779 trap placement reads it)', () => {
    expect(straight(4, { dropRects: [room] }).mainCells).toHaveLength(4);
    expect(straight(4).mainCells).toHaveLength(4);
  });
  it('the source rect is dropped too (the overshoot can be at either end)', () => {
    const src = { gx: -3, gy: 4, gw: 4, gh: 3 }; // covers gx -3..0
    const { main } = straight(4, { dropRects: [src, room] }); // cells 0..3: cell 0 in src, cell 3 in room
    expect(main.map((t) => (t.x - 50) / 100)).toEqual([1, 2]);
    expect(main.map(piece)).toEqual(straight(2).main.map(piece)); // a clean two-cell corridor: end, end
  });
  it('a corridor with every cell inside a rect yields no tiles and does not throw, mainCells intact', () => {
    const r = straight(2, { dropRects: [{ gx: 0, gy: 4, gw: 4, gh: 3 }] });
    expect(r.main).toEqual([]);
    expect(r.mainCells).toHaveLength(2);
  });
  it('the wide (2x2) legacy path drops the same cells', () => {
    const segs = [{ gx: 0, gy: 5, gw: 4, gh: 2 }]; // a 2-wide block: hasBlock2x2 -> legacy
    const plain = corridorEdgeTiles({ corridorSegments: segs, transitCells: [] }, { fullWidth: true });
    expect(plain.legacy).toBe(true);
    const dropped = corridorEdgeTiles({ corridorSegments: segs, transitCells: [] }, { fullWidth: true, dropRects: [room] });
    expect(dropped.legacy).toBe(true);
    expect(dropped.main.length).toBeLessThan(plain.main.length);
    expect(dropped.main.some((t) => t.x === 3 * 100 + 50)).toBe(false);
    expect(dropped.mainCells).toEqual(plain.mainCells);
  });
  it('without dropRects, or with [], the output is exactly today\'s', () => {
    const a = straight(4); const b = straight(4, { dropRects: [] }); const c = straight(4, { dropRects: undefined });
    expect(b).toEqual(a); expect(c).toEqual(a);
  });
  it('a transit crossing cell inside a rect is NOT dropped', () => {
    const { transit } = corridorEdgeTiles({ corridorSegments: [{ gx: 0, gy: 5, gw: 2, gh: 1 }], transitCells: [{ corridorSegments: [{ gx: 2, gy: 5, gw: 2, gh: 1 }] }] }, { dropRects: [room] });
    expect(at(transit[0], 3, 5)).toBeDefined();
  });
  it('cellInRects is the shared rect test', () => {
    expect(cellInRects({ gx: 3, gy: 4 }, [room])).toBe(true);
    expect(cellInRects({ gx: 2, gy: 4 }, [room])).toBe(false);
    expect(cellInRects({ gx: 3, gy: 7 }, [room])).toBe(false);
    expect(cellInRects({ gx: 3, gy: 4 }, [])).toBe(false);
  });
});
