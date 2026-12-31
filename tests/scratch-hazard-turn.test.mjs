// #3458: module.api.runHazardTurn. Live shapes: scene.getFlag reads the module flags, `combat.combatants` is a Collection-like with
// `.contents`, a hazard combatant carries the module flag `hazardCombatant` with a `type: "hazard"` actor, `game.messages` a Collection-like.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { runHazardTurn, assertScratchHazardTurn, isScratchHallScene } from "../scripts/scratch-hazard-turn.mjs";
import { setRoutineTable } from "../scripts/hazard-turn.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

const MODULE = "pf2e-dungeon-crawl";
const ROUTINE = "<p>The trap lashes out at every creature in the room.</p>";
const HASH = descriptionHash(ROUTINE);
const ROW = { name: "Test Trap", descriptionHash: HASH, reviewer: "t", fixture: { name: "Test Trap", descriptionHash: HASH }, steps: [{ action: "trigger", targets: "allCreatures" }, { action: "trigger", targets: "allCreatures" }] };

const flagged = (flags) => ({ id: "sc1", name: "Scratch", getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), tiles: [], tokens: [] });
const hazard = (over = {}) => ({ id: "h1", name: "Test Trap", token: { id: "th", x: 0, y: 0 }, getFlag: (m, k) => (m === MODULE && k === "hazardCombatant" ? true : undefined), actor: { name: "Test Trap", type: "hazard", system: { attributes: { hp: { value: 15 } }, details: { routine: ROUTINE } } }, ...over });
const creature = (id) => ({ id, name: `C-${id}`, token: { id: `t${id}`, x: 100, y: 0 }, isDefeated: false, getFlag: () => undefined, actor: { name: `C-${id}`, type: "npc" } });

function world({ flags = { holdAi: true }, current = hazard(), extra = [] } = {}) {
  const combatants = { contents: [current, ...extra] };
  const combat = { id: "cb1", round: 2, turn: 0, scene: { ...flagged(flags), grid: { size: 100 } }, combatants, combatant: current };
  const messages = { contents: [{ id: "m0" }] };
  globalThis.game = { combats: { get: (id) => (id === "cb1" ? combat : undefined) }, messages, settings: { get: () => ({}) } };
  const play = vi.fn(async () => {
    messages.contents.push({ id: "m1" }, { id: "m2" });
    combat.turn = 1;
    return { ran: true };
  });
  return { combat, play, messages, deps: { isGm: () => true, play } };
}

beforeEach(() => setRoutineTable([ROW]));

describe("runHazardTurn: a held scratch combat", () => {
  it("runs the production turn with (combat, combatant) and returns the plain-JSON result", async () => {
    const w = world({ extra: [creature("a"), creature("b")] });
    const r = await runHazardTurn("cb1", {}, w.deps);
    expect(w.play).toHaveBeenCalledTimes(1);
    expect(w.play.mock.calls[0]).toEqual([w.combat, w.combat.combatant]);
    expect(r).toEqual({
      ok: true, ran: true, reason: null,
      row: { name: "Test Trap", descriptionHash: HASH }, steps: 2,
      hazard: { name: "Test Trap", hp: 15, id: "h1" },
      targets: [{ name: "C-a", id: "a" }, { name: "C-b", id: "b" }],
      messages: ["m1", "m2"], round: 2, turn: 1,
    });
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
  });
  it("a troop in the room is named once per SEGMENT, with the segment token id (#4393: the readout used to name none for a troop-only room)", async () => {
    const { troopCombatant } = await import("./helpers/troop-fixture.mjs");
    const t = troopCombatant("tr", [[1, 0], [2, 0]], { size: 1 });
    const w = world({ extra: [t.combatant] });
    const r = await runHazardTurn("cb1", {}, w.deps);
    expect(r.targets.map((x) => [x.id, x.segmentTokenId])).toEqual([["tr", t.tokens[0].id], ["tr", t.tokens[1].id]]);
  });
  it("a hazard with no reviewed row: ran false, reason from the turn, row null", async () => {
    setRoutineTable([]);
    const w = world();
    w.play.mockImplementation(async () => ({ ran: false, reason: "gmCard" }));
    const r = await runHazardTurn("cb1", {}, w.deps);
    expect(r).toMatchObject({ ok: true, ran: false, reason: "gmCard", row: null, steps: 0, targets: [] });
  });
  it("opts.combatantId selects another hazard; a missing id throws before anything runs", async () => {
    const other = hazard({ id: "h2", name: "Second Trap" });
    const w = world({ extra: [other] });
    const r = await runHazardTurn("cb1", { combatantId: "h2" }, w.deps);
    expect(w.play.mock.calls[0][1]).toBe(other);
    expect(r.hazard.id).toBe("h2");
    const w2 = world();
    await expect(runHazardTurn("cb1", { combatantId: "nope" }, w2.deps)).rejects.toThrow(/refusing/);
    expect(w2.play).not.toHaveBeenCalled();
  });
});

describe("runHazardTurn: each guard refuses on its own and writes nothing", () => {
  it("a scene without holdAi", async () => {
    const w = world({ flags: {} });
    await expect(runHazardTurn("cb1", {}, w.deps)).rejects.toThrow(/holdAi: .*not flagged holdAi; refusing/);
    expect(w.play).not.toHaveBeenCalled();
  });
  it("a real-play scene, even with the flag set (encounter scene flag, dungeon run setting, built-room tile)", async () => {
    let w = world({ flags: { holdAi: true, encounterScene: { x: 1 } } });
    await expect(runHazardTurn("cb1", {}, w.deps)).rejects.toThrow(/real-play scene/);
    w = world();
    globalThis.game.settings.get = () => ({ sc1: { run: true } });
    await expect(runHazardTurn("cb1", {}, w.deps)).rejects.toThrow(/real-play scene/);
    w = world();
    w.combat.scene.tiles = [{ getFlag: (m, k) => (k === "dungeonRoomBuilt" ? true : undefined) }];
    await expect(runHazardTurn("cb1", {}, w.deps)).rejects.toThrow(/real-play scene/);
    expect(w.play).not.toHaveBeenCalled();
  });
  it("a current combatant that is not a hazard combatant", async () => {
    const w = world({ current: creature("x") });
    await expect(runHazardTurn("cb1", {}, w.deps)).rejects.toThrow(/not a hazard combatant/);
    expect(w.play).not.toHaveBeenCalled();
  });
  it("a non-GM client", async () => {
    const w = world();
    await expect(runHazardTurn("cb1", {}, { ...w.deps, isGm: () => false })).rejects.toThrow(/GM only/);
    expect(w.play).not.toHaveBeenCalled();
  });
  it("no such combat", async () => {
    const w = world();
    await expect(runHazardTurn("ghost", {}, w.deps)).rejects.toThrow(/no combat/);
  });
  it("a second call while the first is pending; the guard clears after success and after a throw", async () => {
    const w = world();
    let release;
    w.play.mockImplementation(() => new Promise((res) => (release = () => res({ ran: true }))));
    const first = runHazardTurn("cb1", {}, w.deps);
    await new Promise((r) => setTimeout(r, 0));
    await expect(runHazardTurn("cb1", {}, w.deps)).rejects.toThrow(/already running/);
    expect(w.play).toHaveBeenCalledTimes(1);
    release();
    await first;
    w.play.mockImplementation(async () => ({ ran: true }));
    await expect(runHazardTurn("cb1", {}, w.deps)).resolves.toMatchObject({ ok: true });
    w.play.mockImplementation(async () => {
      throw new Error("boom");
    });
    await expect(runHazardTurn("cb1", {}, w.deps)).rejects.toThrow("boom");
    w.play.mockImplementation(async () => ({ ran: true }));
    await expect(runHazardTurn("cb1", {}, w.deps)).resolves.toMatchObject({ ok: true });
  });
});

describe("assertScratchHazardTurn and the wiring", () => {
  it("throws for a null combatant and passes a held hazard", () => {
    const w = world();
    expect(() => assertScratchHazardTurn(w.combat, null)).toThrow(/not a hazard combatant/);
    expect(() => assertScratchHazardTurn(w.combat, w.combat.combatant)).not.toThrow();
  });
  it("module.mjs exposes one api entry beside startCombat", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toContain("runHazardTurn: (combatId, opts) => runHazardTurn(combatId, opts),");
    expect(src).toContain('import { runHazardTurn } from "./scratch-hazard-turn.mjs";');
  });
  it("the module calls the production playHazardTurn and no other path", () => {
    const src = readFileSync(new URL("../scripts/scratch-hazard-turn.mjs", import.meta.url), "utf8");
    expect(src).toContain('import { playHazardTurn } from "./hazard-turn-runtime.mjs";');
    expect(src).not.toMatch(/hazardTurn\(|runRoutine\(|nextTurn\(/);
  });
});

// #3458 follow-up: an area hazard needs the room tile; a zz-named holdAi scene may carry it. Live shapes: tiles/tokens are Collections
// (`.contents`, iterable) of documents with getFlag; scene flags read by getFlag or plain `flags[MODULE]`; dungeonRuns is a world setting keyed by scene id.
const tileColl = (...docs) => ({ contents: docs, [Symbol.iterator]: () => docs[Symbol.iterator]() });
const roomTile = { getFlag: (m, k) => (m === MODULE && k === "dungeonRoomBuilt" ? { room: 1 } : undefined) };
const slotToken = { getFlag: (m, k) => (m === MODULE && k === "dungeonSlot" ? 2 : undefined) };
const plainHazard = (over = {}) => hazard({ getFlag: () => undefined, flags: {}, setFlag: vi.fn(async () => {}), ...over });

function hallWorld({ name = "zzHall", flags = { holdAi: true }, plain = false, tiles = [roomTile], tokens = [], current = plainHazard() } = {}) {
  const w = world({ flags, current });
  const scene = { id: "sc1", name, tiles: tileColl(...tiles), tokens: tileColl(...tokens), grid: { size: 100 } };
  if (plain) scene.flags = { [MODULE]: flags };
  else scene.getFlag = (m, k) => (m === MODULE ? flags[k] : undefined);
  w.combat.scene = scene;
  return w;
}

describe("a zz-named holdAi scratch scene may carry the hall's room tile (#3458)", () => {
  it("runs on a zz scene with a dungeonRoomBuilt tile (getFlag shape), setting the missing hazard flag first", async () => {
    const w = hallWorld();
    const order = [];
    const setHazardFlag = vi.fn(async () => order.push("flag"));
    w.play.mockImplementation(async () => { order.push("play"); return { ran: true }; });
    await expect(runHazardTurn("cb1", {}, { ...w.deps, setHazardFlag })).resolves.toMatchObject({ ok: true, ran: true });
    expect(setHazardFlag).toHaveBeenCalledWith(w.combat.combatant);
    expect(order).toEqual(["flag", "play"]);
  });
  it("accepts the plain scene.flags shape, ZZ in any case, and a bare 'zz' name", () => {
    for (const name of ["zzHall", "ZZ hall", "Zz-x", "zz"]) {
      const w = hallWorld({ name, plain: true });
      expect(() => assertScratchHazardTurn(w.combat, w.combat.combatant), name).not.toThrow();
    }
  });
  it("still refuses a tile on a non-zz scene, a name that only contains zz, and a zz scene without holdAi", async () => {
    for (const name of ["Hall", "azz", " zz", "Zoo zz", null]) {
      const w = hallWorld({ name }); // one world per name: each hallWorld replaces globalThis.game
      await expect(runHazardTurn("cb1", {}, w.deps)).rejects.toThrow(/real-play scene/);
      expect(w.play).not.toHaveBeenCalled();
    }
    const w = hallWorld({ flags: {} });
    await expect(runHazardTurn("cb1", {}, w.deps)).rejects.toThrow(/not flagged holdAi/);
    const w2 = hallWorld({ flags: { holdAi: false } });
    await expect(runHazardTurn("cb1", {}, w2.deps)).rejects.toThrow(/holdAi/);
    expect(w2.play).not.toHaveBeenCalled();
  });
  it("still refuses a zz holdAi scene that is also an encounter scene, a dungeon run, or holds a dungeonSlot token", async () => {
    let w = hallWorld({ flags: { holdAi: true, encounterScene: { x: 1 } } });
    await expect(runHazardTurn("cb1", {}, w.deps)).rejects.toThrow(/real-play scene/);
    w = hallWorld();
    globalThis.game.settings.get = () => ({ sc1: { run: true } });
    await expect(runHazardTurn("cb1", {}, w.deps)).rejects.toThrow(/real-play scene/);
    w = hallWorld({ tokens: [slotToken] });
    await expect(runHazardTurn("cb1", {}, w.deps)).rejects.toThrow(/real-play scene/);
    expect(w.play).not.toHaveBeenCalled();
  });
  it("the refusal names the zz rule", async () => {
    const w = hallWorld({ name: "Hall" });
    await expect(runHazardTurn("cb1", {}, w.deps)).rejects.toThrow(/zz/);
  });
});

describe("isScratchHallScene (#3458)", () => {
  it("needs holdAi true, a zz-prefixed name and no other real-play marker", () => {
    const mk = (over) => hallWorld(over).combat.scene;
    expect(isScratchHallScene(mk({}))).toBe(true);
    expect(isScratchHallScene(mk({ flags: {} }))).toBe(false);
    expect(isScratchHallScene(mk({ flags: { holdAi: false } }))).toBe(false);
    expect(isScratchHallScene(mk({ name: "Hall" }))).toBe(false);
    expect(isScratchHallScene(mk({ tokens: [slotToken] }))).toBe(false);
    expect(isScratchHallScene(null)).toBe(false);
  });
});

describe("a hazard actor without the join flag (#3458)", () => {
  it("is accepted on a held scratch combat and flagged before the turn; a flagged hazard is not re-flagged", async () => {
    const w = world({ current: plainHazard() });
    const setHazardFlag = vi.fn(async () => {});
    await runHazardTurn("cb1", {}, { ...w.deps, setHazardFlag });
    expect(setHazardFlag).toHaveBeenCalledTimes(1);
    const w2 = world();
    const spy = vi.fn(async () => {});
    await runHazardTurn("cb1", {}, { ...w2.deps, setHazardFlag: spy });
    expect(spy).not.toHaveBeenCalled();
  });
  it("the default seam sets the module flag with combatant.setFlag", async () => {
    const c = plainHazard();
    const w = world({ current: c });
    await runHazardTurn("cb1", {}, w.deps);
    expect(c.setFlag).toHaveBeenCalledWith(MODULE, "hazardCombatant", true);
  });
  it("a non-hazard actor without the flag still refuses and sets nothing; so does a hazard on a scene that is not held", async () => {
    const setHazardFlag = vi.fn(async () => {});
    const w = world({ current: creature("x") });
    await expect(runHazardTurn("cb1", {}, { ...w.deps, setHazardFlag })).rejects.toThrow(/not a hazard combatant/);
    const w2 = world({ flags: {}, current: plainHazard() });
    await expect(runHazardTurn("cb1", {}, { ...w2.deps, setHazardFlag })).rejects.toThrow(/not flagged holdAi/);
    const w3 = hallWorld({ name: "Hall", current: plainHazard() });
    await expect(runHazardTurn("cb1", {}, { ...w3.deps, setHazardFlag })).rejects.toThrow(/real-play/);
    expect(setHazardFlag).not.toHaveBeenCalled();
    expect(w.play).not.toHaveBeenCalled();
  });
  it("assertScratchHazardTurn alone writes nothing", () => {
    const c = plainHazard();
    const w = world({ current: c });
    expect(() => assertScratchHazardTurn(w.combat, c)).not.toThrow();
    expect(c.setFlag).not.toHaveBeenCalled();
  });
});
