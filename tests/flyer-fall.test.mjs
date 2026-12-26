// #3256 Task 1: an airborne flyer that did not use a Fly action this round falls at the end of its turn (pf2e 8.7.2
// actions/basic/fly: "If you're airborne at the end of your turn and didn't use a Fly action this round, you fall").
// The module's one fly height is 10 ft, so the fall is 5 bludgeoning and Prone. Live shapes: the flag store is the
// actor's plain-object getFlag/setFlag/unsetFlag (as for Glide), the token elevation is a number of feet on the token.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { FLEW_FLAG, markFlew, flyerFallAtEndOfTurn, dropFlyer } from "../scripts/flyer-fall.mjs";
import { validateGlideTable, setGlideTable } from "../scripts/npc-glide.mjs";
import { resetCatFallDriftWarning } from "../scripts/cat-fall.mjs";
import { installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-glide-slice.json");
const GLIDE_TABLE = validateGlideTable(load("data/npc-glide-abilities.json")).entries;
const PACKS = requirePf2eDataDir().packsDir; // #1909: the pinned pf2e version, or a clear failure
const CAT_FALL = JSON.parse(readFileSync(`${PACKS}/feats/skill/level-1/cat-fall.json`, "utf8"));
const MODULE = "pf2e-dungeon-crawl";
class FakeCollection extends Map { [Symbol.iterator]() { return this.values(); } }

function flyer({ elevation = 10, flag, live = false, items = [], id = "wy", type = "npc", gx = 0, gy = 1 } = {}) {
  const mover = makeCombatant({ id, gx, gy, disposition: -1, type });
  const store = flag === undefined ? {} : { [`${MODULE}.${FLEW_FLAG}`]: flag };
  mover.actor.items = live ? new FakeCollection(items.map((i, k) => [`i${k}`, i])) : items;
  mover.actor.itemTypes.action = items.filter((i) => i.type === "action");
  mover.actor.skills = { acrobatics: { rank: 0 } };
  mover.actor.getFlag = (m, k) => store[`${m}.${k}`];
  mover.actor.setFlag = vi.fn(async (m, k, v) => { store[`${m}.${k}`] = v; });
  mover.actor.unsetFlag = vi.fn(async (m, k) => { delete store[`${m}.${k}`]; });
  mover.token.elevation = elevation;
  mover.name = "Wyvern";
  return { mover, store };
}
function harness(opts = {}) {
  const { mover, store } = flyer(opts);
  const others = opts.others ?? [];
  const combat = makeCombat(mover, others, { picks: [], actionsRemaining: 3, mapIncrement: 0 });
  combat.round = opts.round ?? 3;
  combat.turn = 1;
  combat.scene = { grid: { size: 100, distance: 5 } };
  const core = {
    applyFallToCombatant: vi.fn(async () => {}), postNote: vi.fn(async () => {}),
    rollSave: vi.fn(async () => "failure"), isPlayerControlled: vi.fn(() => opts.player === true),
  };
  return { mover, combat, core, store };
}
beforeEach(() => { installGlobals(); resetCatFallDriftWarning(); setGlideTable(GLIDE_TABLE); });
afterEach(() => setGlideTable(null));

describe("markFlew", () => {
  it("records this round and turn on the actor flag", async () => {
    const h = harness({});
    await markFlew(h.mover.actor, h.combat);
    expect(h.mover.actor.setFlag).toHaveBeenCalledWith(MODULE, FLEW_FLAG, { round: 3, turn: 1 });
  });
  it("never throws on a failing flag write or a missing actor", async () => {
    const h = harness({});
    h.mover.actor.setFlag = vi.fn(async () => { throw new Error("no"); });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(markFlew(h.mover.actor, h.combat)).resolves.toBeUndefined();
    await expect(markFlew(null, h.combat)).resolves.toBeUndefined();
    await expect(markFlew({}, h.combat)).resolves.toBeUndefined();
  });
});

describe("dropFlyer (#3614: the fall block, extracted)", () => {
  it("drops the creature, applies the fall and posts one card whose reason is the caller's `why`", async () => {
    const h = harness();
    await dropFlyer(h.combat, h.mover, h.core, { why: "did not end its owner's turn on a surface" });
    expect(h.mover.token.update).toHaveBeenCalledWith({ elevation: 0 }, { pf2edcScripted: true });
    expect(h.core.applyFallToCombatant).toHaveBeenCalledWith(h.combat, h.mover, { formula: "5", damage: 5, damageType: "bludgeoning", prone: true });
    expect(h.core.postNote).toHaveBeenCalledTimes(1);
    expect(h.core.postNote.mock.calls[0][0]).toMatch(/^Wyvern did not end its owner's turn on a surface and falls 10 ft.*5 bludgeoning damage and lands Prone/);
  });
  it("flyerFallAtEndOfTurn keeps its own phrase byte for byte", async () => {
    const h = harness();
    await flyerFallAtEndOfTurn(h.mover, h.combat, h.core);
    expect(h.core.postNote.mock.calls[0][0]).toMatch(/^Wyvern did not use a Fly action this round and falls 10 ft/);
  });
});

describe("flyerFallAtEndOfTurn", () => {
  it.each([[false], [true]])("airborne at 10 ft with no Fly this round: falls once, 5 bludgeoning and Prone (live shape %s)", async (live) => {
    const h = harness({ live });
    await flyerFallAtEndOfTurn(h.mover, h.combat, h.core);
    expect(h.mover.token.update).toHaveBeenCalledWith({ elevation: 0 }, { pf2edcScripted: true });
    expect(h.mover.token.elevation).toBe(0);
    expect(h.core.applyFallToCombatant).toHaveBeenCalledTimes(1);
    expect(h.core.applyFallToCombatant).toHaveBeenCalledWith(h.combat, h.mover, { formula: "5", damage: 5, damageType: "bludgeoning", prone: true });
    expect(h.core.postNote.mock.calls[0][0]).toMatch(/falls 10 ft.*5 bludgeoning damage and lands Prone/);
  });
  it("a flyer that used a Fly action this turn does not fall, and the record is consumed", async () => {
    const h = harness({ flag: { round: 3, turn: 1 } });
    await flyerFallAtEndOfTurn(h.mover, h.combat, h.core);
    expect(h.mover.token.elevation).toBe(10);
    expect(h.core.applyFallToCombatant).not.toHaveBeenCalled();
    expect(h.mover.actor.unsetFlag).toHaveBeenCalledWith(MODULE, FLEW_FLAG);
  });
  it("the hook may see the advanced round: a record from the round that just ended still counts", async () => {
    const h = harness({ flag: { round: 3, turn: 1 }, round: 4 });
    await flyerFallAtEndOfTurn(h.mover, h.combat, h.core);
    expect(h.mover.token.elevation).toBe(10);
  });
  it("a stale record from earlier rounds protects nothing, and is still consumed", async () => {
    const h = harness({ flag: { round: 1, turn: 1 }, round: 3 });
    await flyerFallAtEndOfTurn(h.mover, h.combat, h.core);
    expect(h.mover.token.elevation).toBe(0);
    expect(h.mover.actor.unsetFlag).toHaveBeenCalled();
  });
  it("a creature on the ground is untouched", async () => {
    const h = harness({ elevation: 0 });
    await flyerFallAtEndOfTurn(h.mover, h.combat, h.core);
    expect(h.mover.token.update).not.toHaveBeenCalled();
    expect(h.core.applyFallToCombatant).not.toHaveBeenCalled();
    expect(h.core.postNote).not.toHaveBeenCalled();
  });
  it("a Glide creature is skipped (combat-glide owns its fall: no double fall)", async () => {
    const glide = { ...structuredClone(slice.desmohund.glide), id: "g1", slug: "glide" };
    const h = harness({ items: [glide], live: true });
    await flyerFallAtEndOfTurn(h.mover, h.combat, h.core);
    expect(h.mover.token.elevation).toBe(10);
    expect(h.core.applyFallToCombatant).not.toHaveBeenCalled();
  });
  it("Cat Fall reduces the fall as it does for Glide: a 10 ft fall from the module's fly height lands on its feet", async () => {
    const cat = { ...structuredClone(CAT_FALL), slug: "cat-fall", system: { ...structuredClone(CAT_FALL.system), slug: null } };
    const h = harness({ items: [cat], live: true });
    h.mover.actor.skills = { acrobatics: { rank: 4 } };
    await flyerFallAtEndOfTurn(h.mover, h.combat, h.core);
    expect(h.mover.token.elevation).toBe(0);
    expect(h.core.applyFallToCombatant).not.toHaveBeenCalled();
    expect(h.core.postNote.mock.calls[0][0]).toMatch(/Cat Fall/);
  });
  it("a creature standing below is landed on through carry-landing's DC 15 Reflex save and by-degree damage", async () => {
    const occupant = makeCombatant({ id: "below", gx: 0, gy: 1, disposition: 1 });
    occupant.token.elevation = 0;
    const h = harness({ others: [occupant] });
    await flyerFallAtEndOfTurn(h.mover, h.combat, h.core);
    expect(h.core.rollSave).toHaveBeenCalledWith(h.combat, h.mover, occupant, "reflex", 15);
    // the occupant failed: half of 5 = 2, applied through the same fall applier (no Prone for it)
    const calls = h.core.applyFallToCombatant.mock.calls.map((c) => [c[1].id, c[2].damage]);
    expect(calls).toContainEqual(["wy", 5]);
    expect(calls).toContainEqual(["below", 2]);
  });
  it("a player-controlled flyer is only whispered about (once), never damaged or moved, and the record is cleared", async () => {
    const h = harness({ player: true, type: "character", flag: undefined });
    await flyerFallAtEndOfTurn(h.mover, h.combat, h.core);
    expect(h.core.applyFallToCombatant).not.toHaveBeenCalled();
    expect(h.mover.token.update).not.toHaveBeenCalled();
    expect(h.core.postNote).toHaveBeenCalledTimes(1);
    expect(h.core.postNote.mock.calls[0][0]).toMatch(/airborne at the end of its turn.*Fly action.*falls/i);
  });
  it("a player-controlled flyer that flew gets no whisper", async () => {
    const h = harness({ player: true, type: "character", flag: { round: 3, turn: 1 } });
    await flyerFallAtEndOfTurn(h.mover, h.combat, h.core);
    expect(h.core.postNote).not.toHaveBeenCalled();
  });
  it("never throws, even when every dependency does", async () => {
    const h = harness({});
    h.core.applyFallToCombatant = vi.fn(async () => { throw new Error("x"); });
    h.core.postNote = vi.fn(async () => { throw new Error("y"); });
    h.mover.token.update = vi.fn(async () => { throw new Error("z"); });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(flyerFallAtEndOfTurn(h.mover, h.combat, h.core)).resolves.toBeUndefined();
    await expect(flyerFallAtEndOfTurn(null, h.combat, h.core)).resolves.toBeUndefined();
  });
});
