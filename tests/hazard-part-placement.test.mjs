import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { placeHazardParts, missingPartCount, roomRectOf } from "../scripts/hazard-part-placement.mjs";
import { bindParts } from "../scripts/hazard-parts.mjs";
import { mannequins, partToken, roomTile, MODULE } from "./helpers/hazard-parts-fixture.mjs";
import { FakeCollection } from "./helpers/hazard-pack.mjs";

// #3688: the module places a parts hazard's tokens from its one world actor. Live shapes (UNVERIFIED-LIVE until the Task 1 read is on the ticket):
// an UNLINKED token whose synthetic `token.actor` shares the world actor's id; the module room is a Tile in pixels.
const ROW = { parts: { count: 3, name: "Mannequin" } };
const STATEFUL = { parts: { count: 3, name: "Cloud", lostWhen: "disabled" }, steps: [{ action: "perPart", steps: [{ action: "rebuild" }] }] };

/** A scene whose createEmbeddedDocuments makes live-shaped part tokens of `base` (ids n1, n2...), records what it was given. */
function world(opts = {}) {
  const { base, scene, tokens, anchor } = mannequins(opts);
  const given = [];
  let n = 0;
  scene.createEmbeddedDocuments = vi.fn(async (_type, data) => {
    given.push(...data);
    return data.map((d) => {
      const t = partToken(base, `n${++n}`, d.x, d.y, { flags: d.flags?.[MODULE] ?? {} });
      t.name = d.name; t.width = d.width; t.height = d.height; t.disposition = d.disposition; t.hidden = d.hidden;
      scene.tokens = { contents: [...scene.tokens.contents, t] };
      return t;
    });
  });
  const deps = { baseActorOf: () => ({ getTokenDocument: async ({ x, y }) => ({ toObject: () => ({ x, y, name: "Base", width: 1, height: 1, actorLink: false, texture: { src: "art.webp" }, flags: {} }) }) }) };
  return { base, scene, tokens, anchor, given, deps };
}
beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe("placeHazardParts (#3688)", () => {
  it("a room with one token gets two more that share its actor id, and bindParts then binds three; a second run places nothing", async () => {
    const { scene, anchor, given, deps } = world({ n: 1 });
    anchor.disposition = 0; anchor.hidden = true;
    const r = await placeHazardParts(scene, anchor, ROW, { deps });
    expect(r).toEqual({ created: ["n1", "n2"], total: 3 });
    expect(given).toHaveLength(2);
    expect(bindParts(scene, anchor, { count: 3 })).toHaveLength(3);
    expect(await placeHazardParts(scene, anchor, ROW, { deps })).toEqual({ created: [], total: 3 });
    expect(scene.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
  it("a short set of two gets one; a set of four (too many) gets none and stays a GM card; no module room places nothing", async () => {
    const two = world({ n: 2 });
    expect((await placeHazardParts(two.scene, two.anchor, ROW, { deps: two.deps })).created).toHaveLength(1);
    const four = world({ n: 4 });
    expect(await placeHazardParts(four.scene, four.anchor, ROW, { deps: four.deps })).toEqual({ created: [], total: 4 });
    expect(missingPartCount(four.scene, four.anchor, ROW)).toBe(0);
    const none = world({ n: 1, tiles: [] });
    expect(await placeHazardParts(none.scene, none.anchor, ROW, { deps: none.deps })).toBeNull();
    expect(none.scene.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("copies the anchor's size, disposition, hidden flag and slot/trap flags, and takes the row's name; never lands on an occupied cell or off the room", async () => {
    const { scene, anchor, given, deps } = world({ n: 1, flags: [{ dungeonSlot: "s1", trapHazard: true }] });
    anchor.width = 1; anchor.height = 1; anchor.disposition = 0; anchor.hidden = true;
    await placeHazardParts(scene, anchor, ROW, { deps });
    for (const d of given) {
      expect(d).toMatchObject({ name: "Mannequin", width: 1, height: 1, disposition: 0, hidden: true });
      expect(d.flags[MODULE]).toMatchObject({ dungeonSlot: "s1", trapHazard: true });
      expect(d.x % 100).toBe(0);
      expect(d.x >= 0 && d.x < 1000 && d.y >= 0 && d.y < 1000).toBe(true);
      expect(d.x === anchor.x && d.y === anchor.y).toBe(false);
    }
    expect(new Set(given.map((d) => `${d.x},${d.y}`)).size).toBe(given.length);
  });
  it("is deterministic: the same room places the same cells twice", async () => {
    const a = world({ n: 1 });
    const b = world({ n: 1 });
    await placeHazardParts(a.scene, a.anchor, ROW, { deps: a.deps });
    await placeHazardParts(b.scene, b.anchor, ROW, { deps: b.deps });
    expect(a.given.map((d) => [d.x, d.y])).toEqual(b.given.map((d) => [d.x, d.y]));
  });
  it("a wall through a cell's interior blocks it; a wall along its edge does not", async () => {
    const a = world({ n: 1, tiles: [roomTile("r1", 0, 0, 300, 100)] }); // a 3x1 room: the anchor at x=100, cells 0 and 2 free
    a.anchor.y = 0;
    a.scene.walls = { contents: [{ c: [250, 0, 250, 100] }] }; // through the interior of cell 2, the ring search's first choice
    const r = await placeHazardParts(a.scene, a.anchor, { parts: { count: 2, name: "M" } }, { deps: a.deps });
    expect(a.given.map((d) => d.x)).toEqual([0]);
    expect(r.total).toBe(2);
    const b = world({ n: 1, tiles: [roomTile("r1", 0, 0, 300, 100)] });
    b.anchor.y = 0;
    b.scene.walls = { contents: [{ c: [200, 0, 200, 100] }] }; // along cell 1/2's shared edge
    await placeHazardParts(b.scene, b.anchor, { parts: { count: 2, name: "M" } }, { deps: b.deps });
    expect(b.given.map((d) => d.x)).toEqual([200]);
  });
  it("no free cell creates nothing and returns null", async () => {
    const { scene, anchor, deps } = world({ n: 1, tiles: [roomTile("r1", 0, 0, 200, 100)] }); anchor.y = 0; // 2 cells: the anchor and one free; 2 are missing
    expect(await placeHazardParts(scene, anchor, ROW, { deps })).toBeNull();
    expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(console.warn.mock.calls[0][0]).toMatch(/no free cell for part 3 of 3 of Mannequin; none were placed/);
  });
  it("a throwing create returns null without throwing", async () => {
    const { scene, anchor, deps } = world({ n: 1 });
    scene.createEmbeddedDocuments = vi.fn(async () => { throw new Error("boom"); });
    expect(await placeHazardParts(scene, anchor, ROW, { deps })).toBeNull();
  });
  it("no world actor to copy: null, nothing created", async () => {
    const { scene, anchor } = world({ n: 1 });
    expect(await placeHazardParts(scene, anchor, ROW, { deps: { baseActorOf: () => null } })).toBeNull();
  });
  it("a stateful row's new token is born with hazardPartState.home at its cell", async () => {
    const { scene, anchor, given, deps } = world({ n: 1 });
    await placeHazardParts(scene, anchor, STATEFUL, { deps });
    for (const d of given) expect(d.flags[MODULE].hazardPartState).toEqual({ extraDice: 0, targetId: null, home: { x: d.x, y: d.y } });
    const plain = world({ n: 1 });
    await placeHazardParts(plain.scene, plain.anchor, ROW, { deps: plain.deps });
    expect(plain.given[0].flags[MODULE].hazardPartState).toBeUndefined();
  });
  it("roomRectOf turns the room tile's pixels into grid cells", () => {
    const { scene, anchor } = mannequins({ tiles: [roomTile("r1", 0, 0, 1000, 1000)] });
    expect(roomRectOf(scene, anchor)).toEqual({ gx: 0, gy: 0, gw: 10, gh: 10 });
    expect(roomRectOf(mannequins({ tiles: [] }).scene, anchor)).toBeNull();
  });
});
