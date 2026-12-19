import { describe, it, expect, vi, afterEach } from "vitest";
import { runAuraEntry, runAuraTurnStart, runAuraTurnEnd, releaseHeld, clearPullMarkers, pullLine } from "../scripts/npc-aura-enter.mjs";
import { MODULE, FAMILY, row, makeWarden, makeCreature, makeCombat, makeDeps, moveTo } from "./helpers/aura-enter-fixture.mjs";

// #2545 Task 4: the critical-failure hold. A held creature gets the pull marker at its turn start while inside, rolls a new save at the end
// of its turn, and is released (only the aura's own Dazzled removed) on a success, on leaving, when the warden goes and at combat end.
afterEach(() => vi.restoreAllMocks());

const KEY = "bioluminescent-maelstrom|warden-oceans-rivers";
const hold = (creatureId, bearerId = "w") => ({ creatureId, bearerId, entryKey: KEY });
const dazzle = (family, by) => ({ slug: "dazzled", id: `d-${family}-${by}`, flags: { [MODULE]: { sourceFamily: family, sourceActorId: by } } });
const held = (combat) => combat.getFlag(MODULE, "auraEnterHeld") ?? [];
const pulls = (combat) => combat.getFlag(MODULE, "auraEnterPull") ?? {};

/** A warden, a held hero inside (column 3) carrying the aura's Dazzled and another source's Dazzled, a combat with the hold recorded. */
async function scene({ gx = 3, immuneUntil = null, extra = [] } = {}) {
  const warden = makeWarden();
  const hero = makeCreature({ gx, immuneUntil });
  hero.actor.conditions = [dazzle(FAMILY, "a-w"), dazzle("someone-else", "a-x")];
  const combat = makeCombat([warden, hero, ...extra], { round: 3, turn: 1, previous: { combatantId: "hero", round: 2, turn: 1 } });
  await combat.setFlag(MODULE, "auraEnterHeld", [hold("hero")]);
  await combat.setFlag(MODULE, "auraEnterInside", ["w:hero"]);
  await combat.setFlag(MODULE, "auraEnterPull", { hero: { bearerId: "w", name: "Warden of Oceans and Rivers", round: 2, turn: 1, kind: "eachTurn" } });
  return { warden, hero, combat };
}
/** removeCondition that behaves like the live one: only the named family (and source actor) goes. */
const honestRemove = (creature) => vi.fn(async (c, slug, opts) => {
  const before = c.actor.conditions.length;
  c.actor.conditions = c.actor.conditions.filter((i) => !(i.slug === slug && i.flags[MODULE].sourceFamily === opts.sourceFamily && (opts.sourceActorId === undefined || i.flags[MODULE].sourceActorId === opts.sourceActorId)));
  return c.actor.conditions.length < before;
});
const depsFor = (s, over = {}) => makeDeps({ removeCondition: honestRemove(s.hero), ...over });
const slugsLeft = (s) => s.hero.actor.conditions.map((c) => c.flags[MODULE].sourceFamily);

describe("turn start (a, b, g)", () => {
  it("a held creature still inside gets the eachTurn marker and a card line, no save, and keeps the hold", async () => {
    const s = await scene();
    const deps = depsFor(s);
    await runAuraTurnStart(s.combat, s.hero, deps);
    expect(deps.rollNpcAbilitySave).not.toHaveBeenCalled();
    expect(pulls(s.combat).hero).toMatchObject({ bearerId: "w", kind: "eachTurn", round: 3, turn: 1 });
    expect(deps.chatLine).toHaveBeenCalledTimes(1);
    expect(deps.chatLine.mock.calls[0][0].html).toContain(pullLine("hero", "Warden of Oceans and Rivers", "eachTurn"));
    expect(held(s.combat)).toEqual([hold("hero")]);
    expect(deps.removeCondition).not.toHaveBeenCalled();
  });
  it("a held, immune creature gets nothing at turn start", async () => {
    const s = await scene({ immuneUntil: 99999 });
    const deps = depsFor(s);
    await runAuraTurnStart(s.combat, s.hero, deps);
    expect(deps.chatLine).not.toHaveBeenCalled();
    expect(held(s.combat)).toEqual([hold("hero")]);
  });
  it("a held creature found outside the radius at turn start is released", async () => {
    const s = await scene({ gx: 12 });
    const deps = depsFor(s);
    await runAuraTurnStart(s.combat, s.hero, deps);
    expect(held(s.combat)).toEqual([]);
    expect(slugsLeft(s)).toEqual(["someone-else"]);
    expect(deps.chatLine).not.toHaveBeenCalled();
  });
  it("a creature that is not held gets nothing", async () => {
    const s = await scene();
    const other = makeCreature({ id: "other", gx: 3 });
    s.combat.combatants.set("other", other);
    const deps = depsFor(s);
    await runAuraTurnStart(s.combat, other, deps);
    expect(deps.chatLine).not.toHaveBeenCalled();
  });
  it("a defeated or missing warden releases the hold at turn start", async () => {
    const s = await scene();
    s.warden.isDefeated = true;
    const deps = depsFor(s);
    await runAuraTurnStart(s.combat, s.hero, deps);
    expect(held(s.combat)).toEqual([]);
    expect(slugsLeft(s)).toEqual(["someone-else"]);
  });
});

describe("turn end (b, c)", () => {
  it.each(["success", "criticalSuccess"])("a %s releases the hold: the aura's Dazzled and the record go and the 24 hour window is written", async (outcome) => {
    const s = await scene();
    const deps = depsFor(s, { outcomes: [outcome] });
    await runAuraTurnEnd(s.combat, s.hero, deps);
    expect(deps.rollNpcAbilitySave).toHaveBeenCalledTimes(1);
    expect(deps.rollNpcAbilitySave).toHaveBeenCalledWith(s.warden, s.hero, s.warden.item, { save: "will", dc: 45, traits: ["aura", "primal", "visual", "water"], rollOptions: [] });
    expect(held(s.combat)).toEqual([]);
    expect(slugsLeft(s)).toEqual(["someone-else"]);
    expect(deps.writeImmunity).toHaveBeenCalledWith(s.hero, s.warden, 86400, s.warden.item);
    expect(pulls(s.combat).hero).toBeUndefined();
  });
  it.each(["failure", "criticalFailure"])("a %s keeps the hold, the Dazzled and the marker", async (outcome) => {
    const s = await scene();
    const deps = depsFor(s, { outcomes: [outcome] });
    await runAuraTurnEnd(s.combat, s.hero, deps);
    expect(held(s.combat)).toEqual([hold("hero")]);
    expect(slugsLeft(s)).toEqual([FAMILY, "someone-else"]);
    expect(deps.writeImmunity).not.toHaveBeenCalled();
    expect(pulls(s.combat).hero.kind).toBe("eachTurn");
  });
  it("a held, immune creature is released at turn end without a roll", async () => {
    const s = await scene({ immuneUntil: 99999 });
    const deps = depsFor(s);
    await runAuraTurnEnd(s.combat, s.hero, deps);
    expect(deps.rollNpcAbilitySave).not.toHaveBeenCalled();
    expect(held(s.combat)).toEqual([]);
    expect(slugsLeft(s)).toEqual(["someone-else"]);
  });
  it("a held creature found outside at turn end is released without a roll", async () => {
    const s = await scene({ gx: 12 });
    const deps = depsFor(s);
    await runAuraTurnEnd(s.combat, s.hero, deps);
    expect(deps.rollNpcAbilitySave).not.toHaveBeenCalled();
    expect(held(s.combat)).toEqual([]);
  });
  it("a save that cannot be rolled whispers the GM and keeps the hold", async () => {
    const s = await scene();
    const deps = depsFor(s, { rollNpcAbilitySave: vi.fn(async () => null) });
    await runAuraTurnEnd(s.combat, s.hero, deps);
    expect(deps.whisperGm).toHaveBeenCalledTimes(1);
    expect(held(s.combat)).toEqual([hold("hero")]);
  });
  it("a bearer whose item no longer matches the row releases the hold (nothing is verified, nothing stays held)", async () => {
    const s = await scene();
    s.warden.item.system.description.value += "<p>x</p>";
    const deps = depsFor(s);
    await runAuraTurnEnd(s.combat, s.hero, deps);
    expect(deps.rollNpcAbilitySave).not.toHaveBeenCalled();
    expect(held(s.combat)).toEqual([]);
  });
});

describe("the failure marker (next)", () => {
  const withNext = async (round, turn) => {
    const s = await scene();
    await s.combat.setFlag(MODULE, "auraEnterHeld", []);
    await s.combat.setFlag(MODULE, "auraEnterPull", { hero: { bearerId: "w", name: "Warden", round, turn, kind: "next" } });
    return s;
  };
  it("is cleared when the creature's next turn ends", async () => {
    const s = await withNext(2, 0); // posted on another creature's turn, the hero's turn (slot 1) then ends
    await runAuraTurnEnd(s.combat, s.hero, depsFor(s), { round: 2, turn: 1 });
    expect(pulls(s.combat).hero).toBeUndefined();
  });
  it("survives the end of the very turn it was posted on (that is not its next turn)", async () => {
    const s = await withNext(2, 1); // posted during the hero's own turn
    await runAuraTurnEnd(s.combat, s.hero, depsFor(s), { round: 2, turn: 1 });
    expect(pulls(s.combat).hero).toMatchObject({ kind: "next" });
    await runAuraTurnEnd(s.combat, s.hero, depsFor(s), { round: 3, turn: 1 });
    expect(pulls(s.combat).hero).toBeUndefined();
  });
  it("another creature's marker is not cleared", async () => {
    const s = await withNext(2, 0);
    const other = makeCreature({ id: "other", gx: 12 });
    s.combat.combatants.set("other", other);
    await runAuraTurnEnd(s.combat, other, depsFor(s), { round: 2, turn: 2 });
    expect(pulls(s.combat).hero).toBeDefined();
  });
});

describe("a second critical failure for a pair already held", () => {
  it("keeps one hold record, not two", async () => {
    const s = await scene({ gx: 12 });
    await s.combat.setFlag(MODULE, "auraEnterInside", []);
    const deps = depsFor(s, { outcomes: ["criticalFailure"] });
    const before = moveTo(s.hero, 5);
    await runAuraEntry(s.combat, s.hero.token, before, deps);
    expect(held(s.combat)).toEqual([hold("hero")]);
  });
});

describe("releaseHeld (d, e, f)", () => {
  it("removes the module's dazzled only: another source's Dazzled stays", async () => {
    const s = await scene();
    const deps = depsFor(s);
    await releaseHeld(s.combat, { creatureId: "hero" }, deps);
    expect(deps.removeCondition).toHaveBeenCalledWith(s.hero, "dazzled", { sourceFamily: FAMILY, sourceActorId: "a-w" });
    expect(slugsLeft(s)).toEqual(["someone-else"]);
  });
  it("{ bearerId } lifts every hold on a defeated warden and leaves holds of another bearer", async () => {
    const warden = makeWarden();
    const w2 = makeWarden({ id: "w2" });
    const a = makeCreature({ id: "a", gx: 3 });
    const b = makeCreature({ id: "b", gx: 3 });
    const c = makeCreature({ id: "c", gx: 3 });
    for (const x of [a, b, c]) x.actor.conditions = [dazzle(FAMILY, x === c ? "a-w2" : "a-w")];
    const combat = makeCombat([warden, w2, a, b, c]);
    await combat.setFlag(MODULE, "auraEnterHeld", [hold("a"), hold("b"), hold("c", "w2")]);
    await combat.setFlag(MODULE, "auraEnterPull", { a: { bearerId: "w", kind: "eachTurn" }, b: { bearerId: "w", kind: "eachTurn" }, c: { bearerId: "w2", kind: "eachTurn" } });
    const deps = makeDeps({ removeCondition: vi.fn(async (cr, slug, opts) => { cr.actor.conditions = cr.actor.conditions.filter((i) => i.flags[MODULE].sourceActorId !== opts.sourceActorId); }) });
    await releaseHeld(combat, { bearerId: "w" }, deps);
    expect(held(combat)).toEqual([hold("c", "w2")]);
    expect(Object.keys(pulls(combat))).toEqual(["c"]);
    expect(a.actor.conditions).toEqual([]);
    expect(c.actor.conditions).toHaveLength(1);
  });
  it("{ all: true } at combat end lifts everything, and a failing flag write is swallowed", async () => {
    const s = await scene();
    s.combat.setFlag = vi.fn(async () => { throw new Error("combat is being deleted"); });
    const deps = depsFor(s);
    await expect(releaseHeld(s.combat, { all: true }, deps)).resolves.toBeUndefined();
    expect(slugsLeft(s)).toEqual(["someone-else"]);
    expect(deps.removeCondition).toHaveBeenCalledTimes(1);
  });
  it("an empty filter releases nothing; unreadable records (a string, null) run nothing and never throw", async () => {
    const s = await scene();
    const deps = depsFor(s);
    await releaseHeld(s.combat, {}, deps);
    expect(held(s.combat)).toHaveLength(1);
    for (const bad of ["garbage", null, 7, { not: "an array" }]) {
      s.combat.flags.auraEnterHeld = bad;
      await expect(releaseHeld(s.combat, { all: true }, deps)).resolves.toBeUndefined();
      await expect(runAuraTurnStart(s.combat, s.hero, deps)).resolves.toBeUndefined();
      await expect(runAuraTurnEnd(s.combat, s.hero, deps)).resolves.toBeUndefined();
    }
    expect(deps.rollNpcAbilitySave).not.toHaveBeenCalled();
  });
  it("clearPullMarkers removes by creature, by bearer or all", async () => {
    const s = await scene();
    await s.combat.setFlag(MODULE, "auraEnterPull", { a: { bearerId: "w" }, b: { bearerId: "x" } });
    await clearPullMarkers(s.combat, { creatureId: "a" });
    expect(Object.keys(pulls(s.combat))).toEqual(["b"]);
    await s.combat.setFlag(MODULE, "auraEnterPull", { a: { bearerId: "w" }, b: { bearerId: "x" } });
    await clearPullMarkers(s.combat, { bearerId: "w" });
    expect(Object.keys(pulls(s.combat))).toEqual(["b"]);
    await clearPullMarkers(s.combat, { all: true });
    expect(pulls(s.combat)).toEqual({});
  });
});

describe("the entry check releases a held creature found outside after a move", () => {
  it("the creature walking out of the aura", async () => {
    const s = await scene();
    const deps = depsFor(s);
    const before = moveTo(s.hero, 12);
    await runAuraEntry(s.combat, s.hero.token, before, deps);
    expect(held(s.combat)).toEqual([]);
    expect(slugsLeft(s)).toEqual(["someone-else"]);
    expect(s.combat.getFlag(MODULE, "auraEnterInside")).toEqual([]);
  });
  it("the warden walking away", async () => {
    const s = await scene();
    const deps = depsFor(s);
    const before = moveTo(s.warden, -9);
    await runAuraEntry(s.combat, s.warden.token, before, deps);
    expect(held(s.combat)).toEqual([]);
    expect(slugsLeft(s)).toEqual(["someone-else"]);
  });
  it("a move that keeps the creature inside keeps the hold", async () => {
    const s = await scene();
    const deps = depsFor(s);
    const before = moveTo(s.hero, 2);
    await runAuraEntry(s.combat, s.hero.token, before, deps);
    expect(held(s.combat)).toEqual([hold("hero")]);
  });
});

describe("nothing runs (h)", () => {
  it.each([
    ["a non-module combat", { isModuleCombat: () => false }],
    ["a non-GM client", { isActiveGm: () => false }],
    ["an empty table", { table: [] }],
  ])("%s", async (_w, over) => {
    const s = await scene();
    const deps = depsFor(s, over);
    await runAuraTurnStart(s.combat, s.hero, deps);
    await runAuraTurnEnd(s.combat, s.hero, deps);
    await releaseHeld(s.combat, { all: true }, makeDeps({ ...over, removeCondition: deps.removeCondition }));
    expect(deps.rollNpcAbilitySave).not.toHaveBeenCalled();
    expect(deps.chatLine).not.toHaveBeenCalled();
    if (over.table === undefined) expect(held(s.combat)).toEqual([hold("hero")]);
  });
  it("a defeated creature or a combat that has not started runs nothing", async () => {
    const s = await scene();
    s.hero.isDefeated = true;
    const deps = depsFor(s);
    await runAuraTurnStart(s.combat, s.hero, deps);
    await runAuraTurnEnd(s.combat, s.hero, deps);
    s.hero.isDefeated = false;
    s.combat.started = false;
    await runAuraTurnStart(s.combat, s.hero, deps);
    await runAuraTurnEnd(s.combat, s.hero, deps);
    expect(deps.rollNpcAbilitySave).not.toHaveBeenCalled();
    expect(deps.chatLine).not.toHaveBeenCalled();
  });
});
