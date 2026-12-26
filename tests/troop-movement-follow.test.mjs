import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { followTroop, registerTroopMovementHooks, clearFollowState } from "../scripts/troop-movement.mjs";
import { isContiguous } from "../scripts/troop-movement.mjs";
import { clearArrivals } from "../scripts/token-destination.mjs";
import { walkTokenThroughSteps } from "../scripts/token-walk.mjs";

// #3512: the follow hook, against the LIVE shapes: a token's `flags.pf2e.troop` is an OBJECT { id, linked }, the troop combatant is TOKEN-LESS
// (`flags.pf2e.troop` the id STRING, no tokenId; `token` = first segment, `tokens` = every segment once), pixel x/y, width/height in grid units
// (a segment is 2x2), and v14 fires updateToken at move START: the token DOCUMENT still holds the OLD position while `changes` carries the new
// one (`{ x, _movementHistory: [...], _id }`, the #2586 capture). Plain Arrays are exercised beside the Collection-like shape.
const MOD = "pf2e-dungeon-crawl";
const G = 100;
const FOLLOW = { pf2edcScripted: true, fromTroopFollow: true };
const collection = (arr) => Object.assign(new Map(arr.map((x) => [x.id, x])), { find: (f) => arr.find(f), filter: (f) => arr.filter(f), some: (f) => arr.some(f), contents: arr, [Symbol.iterator]: () => arr[Symbol.iterator]() });
const troopActor = () => ({ id: "oprak", name: "Oprak", type: "npc", system: { traits: { value: ["troop"] } }, items: [], statuses: new Set() });

/** The 2x2 block of 2x2 segments, offset (5,5): seg1 (5,5) seg2 (7,5) seg3 (5,7) seg4 (7,7). */
const BLOCK = { seg1: [5, 5], seg2: [7, 5], seg3: [5, 7], seg4: [7, 7] };

function world({ squares = BLOCK, extra = {}, anchored = false, plain = false, started = true, walls = [] } = {}) {
  const docs = [];
  const scene = { id: "sc", grid: { size: G }, width: 3000, height: 3000, walls: { contents: walls }, tokens: null };
  const mk = (id, [gx, gy], over = {}) => {
    const t = {
      id, name: id, parent: scene, x: gx * G, y: gy * G, width: 2, height: 2,
      actor: troopActor(), flags: { pf2e: { troop: { id: "oprak-1", linked: false } } },
      update: vi.fn(async function (data) { Object.assign(this, data); }),
      ...over,
    };
    docs.push(t);
    return t;
  };
  const segs = Object.entries(squares).map(([id, sq]) => mk(id, sq));
  for (const [id, sq] of Object.entries(extra)) mk(id, sq, { width: 1, height: 1, actor: { id: `a-${id}`, type: "npc", system: { traits: { value: [] } } }, flags: { pf2e: {} } });
  scene.tokens = plain ? docs : collection(docs);
  const combatant = anchored
    ? { id: "c1", sceneId: "sc", tokenId: "seg1", flags: { pf2e: { troop: "oprak-1" } }, get tokens() { return [segs[0], ...segs]; }, get token() { return segs[0]; }, get actor() { return segs[0].actor; } }
    : { id: "c1", sceneId: "sc", tokenId: undefined, flags: { pf2e: { troop: "oprak-1" } }, get tokens() { return segs.filter((s) => !s.deleted); }, get token() { return segs.find((s) => !s.deleted) ?? null; }, get actor() { return this.token?.actor ?? null; } };
  const flagStore = {};
  const combat = {
    id: "cb", scene, started, combatants: plain ? [combatant] : collection([combatant]), flags: {},
    getFlag: (m, k) => flagStore[`${m}.${k}`],
    setFlag: vi.fn(async (m, k, v) => { flagStore[`${m}.${k}`] = v; return combat; }),
    unsetFlag: vi.fn(async (m, k) => { delete flagStore[`${m}.${k}`]; return combat; }),
  };
  const whisper = vi.fn();
  const deps = { isActiveGm: () => true, isModuleCombat: () => true, getCombat: () => combat, whisperGm: whisper, log: { error: vi.fn(), warn: vi.fn() } };
  return { scene, combat, combatant, segs, docs, whisper, deps, byId: (id) => docs.find((d) => d.id === id) };
}
const payload = (x, y) => ({ ...(x != null ? { x } : {}), ...(y != null ? { y } : {}), _movementHistory: [{ x, y, action: "walk", movementId: "m1" }], _id: "seg1" });
const cellOf = (t) => ({ gx: Math.round(t.x / G), gy: Math.round(t.y / G), gw: t.width, gh: t.height });

beforeEach(() => {
  clearArrivals();
  clearFollowState();
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0 }, WALL_DOOR_STATES: { OPEN: 1 } };
});
afterEach(() => { delete globalThis.CONST; });

describe("followTroop (#3512)", () => {
  it("the mover (a 2x2 segment) moves 3 squares east: the other three translate, with teleport + fromTroopFollow; the mover is never written", async () => {
    const w = world();
    const r = await followTroop(w.byId("seg1"), payload(8 * G, 5 * G), {}, w.deps);
    expect(r.moved).toBe(3);
    expect(w.byId("seg1").update).not.toHaveBeenCalled();
    expect(w.byId("seg2").update).toHaveBeenCalledWith({ x: 10 * G, y: 5 * G }, FOLLOW);
    expect(w.byId("seg3").update).toHaveBeenCalledWith({ x: 8 * G, y: 7 * G }, FOLLOW);
    expect(w.byId("seg4").update).toHaveBeenCalledWith({ x: 10 * G, y: 7 * G }, FOLLOW);
  });

  it("the destination comes from changes, never from the stale document (live payload has x only; y from the document)", async () => {
    const w = world();
    const mover = w.byId("seg1");
    expect(mover.x).toBe(5 * G); // the document still holds the OLD x while the payload says 8
    await followTroop(mover, { x: 8 * G, _movementHistory: [{ x: 8 * G, y: 5 * G, action: "walk", movementId: "m" }], _id: "seg1" }, {}, w.deps);
    expect(w.byId("seg3").update).toHaveBeenCalledWith({ x: 8 * G, y: 7 * G }, FOLLOW);
  });

  it("works with plain-Array scene tokens and combatants too", async () => {
    const w = world({ plain: true });
    expect((await followTroop(w.byId("seg1"), payload(8 * G, 5 * G), {}, w.deps)).moved).toBe(3);
  });

  it("the OLD anchored combatant (tokenId = anchor, tokens listing it twice): follows, nothing throws, the anchor is not written", async () => {
    const w = world({ anchored: true });
    const r = await followTroop(w.byId("seg2"), payload(10 * G, 5 * G), {}, w.deps); // a non-anchor segment moves
    expect(r.moved).toBe(3);
    expect(w.byId("seg1").update).toHaveBeenCalledTimes(1);
    expect(w.byId("seg2").update).not.toHaveBeenCalled();
    const w2 = world({ anchored: true });
    expect((await followTroop(w2.byId("seg1"), payload(8 * G, 5 * G), {}, w2.deps)).moved).toBe(3); // the anchor moves
    expect(w2.byId("seg1").update).not.toHaveBeenCalled();
  });

  it("an update carrying fromTroopFollow does nothing (no re-entry)", async () => {
    const w = world();
    const r = await followTroop(w.byId("seg2"), { x: 12 * G, y: 5 * G }, { fromTroopFollow: true, pf2edcScripted: true }, w.deps);
    expect(r.moved).toBe(0);
    expect(w.docs.some((d) => d.update.mock.calls.length)).toBe(false);
  });

  it("elevation-only, rotation-only and zero-displacement changes do not follow", async () => {
    const w = world();
    expect((await followTroop(w.byId("seg1"), { elevation: 10 }, {}, w.deps)).moved).toBe(0);
    expect((await followTroop(w.byId("seg1"), { rotation: 90 }, {}, w.deps)).moved).toBe(0);
    expect((await followTroop(w.byId("seg1"), { x: 5 * G, y: 5 * G }, {}, w.deps)).moved).toBe(0);
    expect(w.docs.some((d) => d.update.mock.calls.length)).toBe(false);
  });

  it("only the active GM follows", async () => {
    const w = world();
    expect((await followTroop(w.byId("seg1"), payload(8 * G, 5 * G), {}, { ...w.deps, isActiveGm: () => false })).moved).toBe(0);
    expect(w.docs.some((d) => d.update.mock.calls.length)).toBe(false);
  });

  it("out of combat there is no follow: no combat, a combat not started, a combat that is not this module's", async () => {
    const w = world();
    expect((await followTroop(w.byId("seg1"), payload(8 * G, 5 * G), {}, { ...w.deps, getCombat: () => null })).moved).toBe(0);
    const early = world({ started: false });
    expect((await followTroop(early.byId("seg1"), payload(8 * G, 5 * G), {}, early.deps)).moved).toBe(0);
    expect((await followTroop(w.byId("seg1"), payload(8 * G, 5 * G), {}, { ...w.deps, isModuleCombat: () => false })).moved).toBe(0);
    expect(w.docs.some((d) => d.update.mock.calls.length)).toBe(false);
  });

  it("a non-troop token (or a troop with no combatant) moves nobody", async () => {
    const w = world({ extra: { gob: [20, 20] } });
    expect((await followTroop(w.byId("gob"), payload(21 * G, 20 * G), {}, w.deps)).moved).toBe(0);
    const empty = world();
    empty.combat.combatants = collection([]);
    expect((await followTroop(empty.byId("seg1"), payload(8 * G, 5 * G), {}, empty.deps)).moved).toBe(0);
  });

  it("a creature in a translated cell: that follower is re-seated, the layout stays contiguous, nobody lands on it", async () => {
    const w = world({ extra: { gob: [8, 7] } }); // seg3's translated footprint (8,7) holds a goblin
    const r = await followTroop(w.byId("seg1"), payload(8 * G, 5 * G), {}, w.deps);
    expect(r.moved).toBeGreaterThanOrEqual(3);
    const after = ["seg1", "seg2", "seg3", "seg4"].map((id) => cellOf({ ...w.byId(id), x: id === "seg1" ? 8 * G : w.byId(id).x }));
    expect(isContiguous(after)).toBe(true);
    const gob = cellOf(w.byId("gob"));
    for (const c of after) expect(c.gx < gob.gx + gob.gw && c.gx + c.gw > gob.gx && c.gy < gob.gy + gob.gh && c.gy + c.gh > gob.gy).toBe(false);
    expect(w.byId("seg3").x !== 8 * G || w.byId("seg3").y !== 7 * G).toBe(true);
  });

  it("another troop's segment in a translated cell is treated as blocked too", async () => {
    const w = world();
    const other = { id: "o1", parent: w.scene, x: 8 * G, y: 7 * G, width: 2, height: 2, actor: troopActor(), flags: { pf2e: { troop: { id: "other-troop", linked: false } } }, update: vi.fn() };
    w.scene.tokens = collection([...w.docs, other]);
    await followTroop(w.byId("seg1"), payload(8 * G, 5 * G), {}, w.deps);
    expect(other.update).not.toHaveBeenCalled();
    expect(w.byId("seg3").x !== 8 * G || w.byId("seg3").y !== 7 * G).toBe(true);
  });

  it("a wall across a follower's path re-seats it; walls the mover does not meet do not", async () => {
    // a vertical wall on the boundary x=7 (columns 6|7) across rows 7..8 only blocks seg3 (5,7) going east (seg1's rows are 5..6).
    const wall = { c: [7 * G, 7 * G, 7 * G, 9 * G], move: 20, door: 0, ds: 0 };
    const w = world({ walls: [wall] });
    await followTroop(w.byId("seg1"), payload(8 * G, 5 * G), {}, w.deps);
    expect(w.byId("seg3").x !== 8 * G || w.byId("seg3").y !== 7 * G).toBe(true); // re-seated, not translated through the wall
    clearFollowState();
    const open = world();
    await followTroop(open.byId("seg1"), payload(8 * G, 5 * G), {}, open.deps);
    expect(open.byId("seg3").x).toBe(8 * G);
  });

  it("a wall that blocks only one of the two routes does not stop a diagonal follower; a one-square move is judged at the footprint's leading edge", async () => {
    // seg3 (5,7) goes 3 east + 3 south: x-first crosses the wall at boundary 7 (rows 7-8), y-first goes round it, so it translates.
    const wall = { c: [7 * G, 7 * G, 7 * G, 9 * G], move: 20, door: 0, ds: 0 };
    const w = world({ walls: [wall] });
    await followTroop(w.byId("seg1"), payload(8 * G, 8 * G), {}, w.deps);
    expect(w.byId("seg3")).toMatchObject({ x: 8 * G, y: 10 * G });
    // one square east: seg3's leading edge (columns 6 -> 7) meets that wall.
    clearFollowState();
    clearArrivals();
    const one = world({ walls: [wall] });
    await followTroop(one.byId("seg1"), payload(6 * G, 5 * G), {}, one.deps);
    expect(one.byId("seg3").x !== 6 * G || one.byId("seg3").y !== 7 * G).toBe(true);
  });

  it("one square south: a horizontal wall at the follower's leading (bottom) edge stops its translation", async () => {
    const wall = { c: [5 * G, 9 * G, 7 * G, 9 * G], move: 20, door: 0, ds: 0 }; // boundary row 9 across columns 5-6; seg3 (5,7) spans rows 7-8
    const w = world({ walls: [wall] });
    await followTroop(w.byId("seg1"), payload(5 * G, 6 * G), {}, w.deps);
    expect(w.byId("seg3").x !== 5 * G || w.byId("seg3").y !== 8 * G).toBe(true);
  });

  it("a follower that would leave the map is blocked (off-map), here with no legal layout", async () => {
    const w = world({ squares: { seg1: [26, 5], seg2: [28, 5] } }); // scene is 30 squares wide
    const r = await followTroop(w.byId("seg1"), payload(27 * G, 5 * G), {}, w.deps);
    expect(r).toMatchObject({ moved: 0, reason: "noLayout" });
    expect(w.byId("seg2").update).not.toHaveBeenCalled();
  });

  it("a move older than the re-fire window is a fresh move, not a re-fire", async () => {
    const w = world();
    const mover = w.byId("seg1");
    let t = 1000;
    const deps = { ...w.deps, now: () => t };
    await followTroop(mover, payload(8 * G, 5 * G), {}, deps);
    t += 60000;
    clearArrivals();
    const again = await followTroop(mover, payload(8 * G, 5 * G), {}, deps);
    expect(again.moved).toBe(3); // the same payload long after: the followers are asked again (the stale record did not swallow it)
  });

  it("a mover that is not among the combatant's segments moves nobody and whispers nothing", async () => {
    const w = world();
    Object.defineProperty(w.combatant, "tokens", { get: () => w.segs.filter((s) => s.id !== "seg1") });
    Object.defineProperty(w.combatant, "token", { get: () => w.byId("seg2") });
    const r = await followTroop(w.byId("seg1"), payload(8 * G, 5 * G), {}, w.deps);
    expect(r.moved).toBe(0);
    expect(w.whisper).not.toHaveBeenCalled();
  });

  it("no legal layout: nothing moves, the GM gets one whisper, the mover's move stands", async () => {
    const extra = {};
    const taken = new Set();
    // every square is a goblin except the other three segments' own squares and the mover's destination (its old squares are crowded too)
    for (const [gx, gy] of [BLOCK.seg2, BLOCK.seg3, BLOCK.seg4, [8, 5]]) for (let dx = 0; dx < 2; dx++) for (let dy = 0; dy < 2; dy++) taken.add(`${gx + dx},${gy + dy}`);
    for (let x = 0; x < 20; x++) for (let y = 0; y < 20; y++) if (!taken.has(`${x},${y}`)) extra[`g${x}-${y}`] = [x, y];
    const w = world({ extra });
    const r = await followTroop(w.byId("seg1"), payload(8 * G, 5 * G), {}, w.deps);
    expect(r.moved).toBe(0);
    expect(r.reason).toBe("noLayout");
    expect(["seg1", "seg2", "seg3", "seg4"].some((id) => w.byId(id).update.mock.calls.length)).toBe(false);
    expect(w.whisper).toHaveBeenCalledTimes(1);
    expect(String(w.whisper.mock.calls[0][0])).toContain("Oprak");
  });

  it("a defeated segment is not moved and not counted", async () => {
    const w = world();
    w.byId("seg4").actor.statuses.add("dead");
    const r = await followTroop(w.byId("seg1"), payload(8 * G, 5 * G), {}, w.deps);
    expect(r.moved).toBe(2);
    expect(w.byId("seg4").update).not.toHaveBeenCalled();
  });

  it("a throwing follower update is swallowed and the remaining followers still move", async () => {
    const w = world();
    w.byId("seg2").update.mockRejectedValueOnce(new Error("boom"));
    const r = await followTroop(w.byId("seg1"), payload(8 * G, 5 * G), {}, w.deps);
    expect(r.moved).toBe(2);
    expect(w.byId("seg3").update).toHaveBeenCalled();
    expect(w.byId("seg4").update).toHaveBeenCalled();
    expect(w.deps.log.error).toHaveBeenCalled();
  });

  it("never throws on a junk token, junk combat, or a throwing dep", async () => {
    expect((await followTroop(undefined, payload(1, 1), {}, {})).moved).toBe(0);
    expect((await followTroop({ id: "x" }, payload(1, 1), undefined, { isActiveGm: () => { throw new Error("x"); } })).moved).toBe(0);
    const w = world();
    expect((await followTroop(w.byId("seg1"), payload(8 * G, 5 * G), {}, { ...w.deps, getCombat: () => { throw new Error("no"); } })).moved).toBe(0);
  });

  it("a wall-constrained re-fire of the same mover move does not double-move the others", async () => {
    const w = world();
    const mover = w.byId("seg1");
    await followTroop(mover, payload(8 * G, 5 * G), {}, w.deps); // the document still holds x=5 (move in flight)
    const again = await followTroop(mover, payload(8 * G, 5 * G), {}, w.deps);
    expect(again.moved).toBe(0);
    expect(w.byId("seg2").x).toBe(10 * G);
    // the constrained re-fire stops one square short: the followers come back by exactly the difference (1 west), not a fresh 2-square move
    const short = await followTroop(mover, payload(7 * G, 5 * G), {}, w.deps);
    expect(short.moved).toBe(3);
    expect(w.byId("seg2").x).toBe(9 * G);
  });

  it("a later move from the landed position is a fresh move", async () => {
    const w = world();
    const mover = w.byId("seg1");
    await followTroop(mover, payload(8 * G, 5 * G), {}, w.deps);
    mover.x = 8 * G; // landed
    clearArrivals();
    await followTroop(mover, payload(8 * G, 4 * G), {}, w.deps);
    expect(w.byId("seg2").y).toBe(4 * G);
    expect(w.byId("seg2").x).toBe(10 * G);
  });

  it("origin is read from _source when the movement payload carries no origin and the document is already at the destination", async () => {
    const w = world();
    const mover = w.byId("seg1");
    mover._source = { x: 5 * G, y: 5 * G };
    mover.x = 8 * G; // the document landed already
    mover.y = 5 * G;
    const r = await followTroop(mover, { x: 8 * G, y: 5 * G }, {}, w.deps);
    expect(r.moved).toBe(3);
    expect(w.byId("seg2").x).toBe(10 * G);
  });
});

describe("every movement driver reaches the hook as one segment token's updateToken (#3512)", () => {
  function hooked(w) {
    const handlers = {};
    registerTroopMovementHooks({ on: (name, fn) => { (handlers[name] ??= []).push(fn); } }, w.deps);
    return handlers;
  }

  it("registers one updateToken handler", () => {
    expect(hooked(world()).updateToken).toHaveLength(1);
  });

  it("AI Stride: the driver walks the combatant's token one square per hop with token.move(displace); each hop's updateToken moves the others, three hops = three squares", async () => {
    const w = world();
    const h = hooked(w);
    const mover = w.byId("seg1");
    // Foundry v14: move() fires updateToken at move START (document still old), then the document lands. Live shape of a module `displace` move
    // (#3492, v0.134.465): changes `{ x, y, _id }` with NO movement history, options `{ pf2edcScripted: true, diff: false }`.
    mover.move = vi.fn(async ({ x, y }) => {
      for (const fn of h.updateToken) await fn(mover, { x, y, _id: mover.id }, { pf2edcScripted: true, diff: false }, "gm");
      Object.assign(mover, { x, y });
    });
    await walkTokenThroughSteps(mover, [{ gx: 6, gy: 5 }, { gx: 7, gy: 5 }, { gx: 8, gy: 5 }], G, undefined, 0);
    expect(mover.move).toHaveBeenCalledTimes(3);
    expect(w.byId("seg2").x).toBe(10 * G);
    expect(w.byId("seg3").x).toBe(8 * G);
    expect(w.byId("seg4")).toMatchObject({ x: 10 * G, y: 7 * G });
    expect(isContiguous(["seg1", "seg2", "seg3", "seg4"].map((id) => cellOf(w.byId(id))))).toBe(true);
  });

  it("a player's or GM's drag (an ordinary update with the new x/y) reaches the same handler", async () => {
    const w = world();
    const h = hooked(w);
    await h.updateToken[0](w.byId("seg3"), { x: 5 * G, y: 10 * G }, { animation: {} }, "player1"); // seg3 dragged 3 south
    expect(w.byId("seg1").y).toBe(8 * G);
    expect(w.byId("seg2").y).toBe(8 * G);
    expect(w.byId("seg4").y).toBe(10 * G);
  });

  it("the follower's own updateToken (fromTroopFollow) does not re-enter", async () => {
    const w = world();
    const h = hooked(w);
    for (const d of w.docs) d.update.mockImplementation(async function (data, opts) { Object.assign(this, data); for (const fn of h.updateToken) await fn(this, data, opts, "gm"); });
    await h.updateToken[0](w.byId("seg1"), payload(8 * G, 5 * G), {}, "gm");
    expect(w.byId("seg2").update).toHaveBeenCalledTimes(1);
    expect(w.byId("seg3").update).toHaveBeenCalledTimes(1);
  });
});

// #3512 live failure: an AI move reaches updateToken as `{ x, y, _id }` + `{ pf2edcScripted: true, diff: false }`, NO movement history, NO origin, and the
// document ALREADY at the destination. The only trace of the origin is the preUpdateToken stash. Dispatch in the real order: pre, apply, post.
describe("an AI / teleport move: the origin comes from the preUpdateToken stash (#3512 live)", () => {
  const AI_OPTS = () => ({ pf2edcScripted: true, diff: false });
  function hooked(w) {
    const handlers = {};
    registerTroopMovementHooks({ on: (name, fn) => { (handlers[name] ??= []).push(fn); } }, w.deps);
    return handlers;
  }
  /** Applies one live-shaped write to `doc`: pre hooks (doc old), the doc lands, post hooks (doc new). */
  async function liveWrite(h, doc, changes, options) {
    for (const fn of h.preUpdateToken ?? []) await fn(doc, changes, options, "gm");
    Object.assign(doc, { x: changes.x ?? doc.x, y: changes.y ?? doc.y });
    for (const fn of h.updateToken ?? []) await fn(doc, changes, options, "gm");
  }
  const displaced = (w) => ["seg1", "seg2", "seg3", "seg4"].map((id) => ({ id, ...cellOf(w.byId(id)) }));
  const SQ = { seg1: [5, 5], seg2: [7, 5], seg3: [5, 7], seg4: [7, 7] };
  const equallyDisplaced = (w, dx, dy) => Object.entries(SQ).every(([id, [gx, gy]]) => { const c = cellOf(w.byId(id)); return c.gx === gx + dx && c.gy === gy + dy; });

  it("registers a preUpdateToken handler beside updateToken", () => {
    const h = hooked(world());
    expect(h.preUpdateToken).toHaveLength(1);
    expect(h.updateToken).toHaveLength(1);
  });

  it("a stride-style teleport update (5,5 -> 10,3): all four segments end contiguous and equally displaced; the stash is cleared", async () => {
    const w = world();
    const h = hooked(w);
    await liveWrite(h, w.byId("seg1"), { x: 10 * G, y: 3 * G, _id: "seg1" }, AI_OPTS());
    expect(equallyDisplaced(w, 5, -2)).toBe(true);
    expect(isContiguous(displaced(w))).toBe(true);
    expect(w.byId("seg1").update).not.toHaveBeenCalled();
    // the stash was consumed: the same destination again (doc already there, no stash) has no origin and moves nobody
    const before = w.docs.map((d) => d.update.mock.calls.length);
    await h.updateToken[0](w.byId("seg1"), { x: 10 * G, y: 3 * G, _id: "seg1" }, AI_OPTS(), "gm");
    expect(w.docs.map((d) => d.update.mock.calls.length)).toEqual(before);
  });

  it("walkTokenThroughSteps (token.move displace, 3 hops): each hop's pre/post pair drags the others; end state contiguous and equally displaced", async () => {
    const w = world();
    const h = hooked(w);
    const mover = w.byId("seg1");
    mover.move = vi.fn(async ({ x, y }) => liveWrite(h, mover, { x, y, _id: mover.id }, AI_OPTS()));
    await walkTokenThroughSteps(mover, [{ gx: 6, gy: 5 }, { gx: 7, gy: 5 }, { gx: 7, gy: 4 }], G, undefined, 0);
    expect(mover.move).toHaveBeenCalledTimes(3);
    expect(equallyDisplaced(w, 2, -1)).toBe(true);
    expect(isContiguous(displaced(w))).toBe(true);
  });

  it("a teleport move with no stash and no origin skips cleanly: nothing moves, nothing throws, one log", async () => {
    const w = world();
    const mover = w.byId("seg1");
    Object.assign(mover, { x: 10 * G, y: 3 * G }); // already landed, nobody saw the old square
    const r = await followTroop(mover, { x: 10 * G, y: 3 * G, _id: "seg1" }, AI_OPTS(), w.deps);
    expect(r).toMatchObject({ moved: 0, reason: "noMove" });
    expect(w.docs.some((d) => d.update.mock.calls.length)).toBe(false);
    expect(w.deps.log.warn).toHaveBeenCalledTimes(1);
  });

  it("followers (fromTroopFollow) neither stash nor re-follow", async () => {
    const w = world();
    const h = hooked(w);
    for (const d of w.docs) d.update.mockImplementation(async function (data, opts) { await liveWrite(h, this, data, opts); });
    await liveWrite(h, w.byId("seg1"), { x: 8 * G, y: 5 * G, _id: "seg1" }, AI_OPTS());
    for (const id of ["seg2", "seg3", "seg4"]) expect(w.byId(id).update).toHaveBeenCalledTimes(1);
    expect(equallyDisplaced(w, 3, 0)).toBe(true);
    // a follower write alone leaves no stash: replaying its landed position as a plain teleport (no fromTroopFollow) finds no origin
    const seg2 = w.byId("seg2");
    h.preUpdateToken[0](seg2, { x: 11 * G }, { pf2edcScripted: true, fromTroopFollow: true }, "gm"); // doc still at 10
    Object.assign(seg2, { x: 11 * G });
    const r = await followTroop(seg2, { x: 11 * G }, { pf2edcScripted: true }, w.deps);
    expect(r.moved).toBe(0);
    expect(w.byId("seg1").x).toBe(8 * G);
  });

  it("the stash is consumed by the follow: a later teleport with no pre-update (no origin) does not reuse it", async () => {
    const w = world();
    const h = hooked(w);
    await liveWrite(h, w.byId("seg1"), { x: 10 * G, y: 3 * G, _id: "seg1" }, AI_OPTS());
    const before = w.docs.map((d) => d.update.mock.calls.length);
    Object.assign(w.byId("seg1"), { x: 12 * G, y: 3 * G }); // landed, no preUpdateToken seen
    await h.updateToken[0](w.byId("seg1"), { x: 12 * G, y: 3 * G, _id: "seg1" }, AI_OPTS(), "gm");
    expect(w.docs.map((d) => d.update.mock.calls.length)).toEqual(before);
  });

  it("the stash is keyed by scene as well as token id: another scene's token with the same id never inherits it", async () => {
    const w = world();
    const h = hooked(w);
    const mover = w.byId("seg1");
    await h.preUpdateToken[0](mover, { x: 10 * G }, AI_OPTS(), "gm");
    const twin = { ...mover, parent: { id: "other-scene", grid: { size: G } }, x: 10 * G };
    await h.updateToken[0](twin, { x: 10 * G }, AI_OPTS(), "gm");
    expect(w.docs.some((d) => d.update.mock.calls.length)).toBe(false);
  });

  it("the stash is ignored when stale (older than the TTL) and replaced by the next stash for the same token", async () => {
    const w = world();
    const h = hooked(w);
    let t = 1000;
    w.deps.now = () => t;
    const mover = w.byId("seg1");
    await h.preUpdateToken[0](mover, { x: 9 * G }, AI_OPTS(), "gm"); // stashes 5,5 at t=1000
    t += 60000;
    Object.assign(mover, { x: 9 * G });
    expect((await followTroop(mover, { x: 9 * G, _id: "seg1" }, AI_OPTS(), w.deps)).moved).toBe(0);
    // replaced: two pre's in a row, the later one wins (the mover was hand-placed at 5,2 in between)
    Object.assign(mover, { x: 5 * G, y: 5 * G });
    await h.preUpdateToken[0](mover, { y: 2 * G }, AI_OPTS(), "gm"); // stashes 5,5
    Object.assign(mover, { x: 5 * G, y: 2 * G });
    await h.preUpdateToken[0](mover, { y: 1 * G }, AI_OPTS(), "gm"); // stashes 5,2
    Object.assign(mover, { y: 1 * G });
    expect((await followTroop(mover, { y: 1 * G, _id: "seg1" }, AI_OPTS(), w.deps)).moved).toBe(3);
    expect(w.byId("seg3").y).toBe(6 * G); // one square north (origin 5,2), not four (origin 5,5)
  });

  it("the stash is only taken on the GM client, for troop segments in a module combat that move x/y", async () => {
    const w = world();
    const h = hooked(w);
    const mover = w.byId("seg1");
    const go = async (deps, changes) => {
      w.deps.isActiveGm = deps.isActiveGm ?? (() => true);
      w.deps.getCombat = deps.getCombat ?? (() => w.combat);
      await h.preUpdateToken[0](mover, changes, AI_OPTS(), "x");
      w.deps.isActiveGm = () => true;
      w.deps.getCombat = () => w.combat;
      Object.assign(mover, { x: 10 * G, y: 5 * G });
      const r = await followTroop(mover, { x: 10 * G, y: 5 * G }, AI_OPTS(), w.deps);
      Object.assign(mover, { x: 5 * G, y: 5 * G });
      return r.moved;
    };
    expect(await go({ isActiveGm: () => false }, { x: 10 * G })).toBe(0); // player client: no stash
    expect(await go({ getCombat: () => null }, { x: 10 * G })).toBe(0); // no combat
    expect(await go({}, { elevation: 5 })).toBe(0); // not an x/y move
    expect(await go({}, { x: 10 * G })).toBe(3); // GM, module combat, x move
  });

  it("the stash handler never throws (junk token, throwing deps)", () => {
    const w = world();
    const h = hooked(w);
    expect(() => h.preUpdateToken[0](null, null, null)).not.toThrow();
    w.deps.getCombat = () => { throw new Error("boom"); };
    expect(() => h.preUpdateToken[0](w.byId("seg1"), { x: 1 }, {})).not.toThrow();
  });

  it("a plain GM move (document still old, movement history, no stash on a player's client) still follows", async () => {
    const w = world();
    const r = await followTroop(w.byId("seg1"), payload(8 * G, 5 * G), {}, w.deps);
    expect(r.moved).toBe(3);
  });
});
