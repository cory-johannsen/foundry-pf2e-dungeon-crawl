import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { validateGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { applyDrainVariant } from "../scripts/npc-drain-variants-apply.mjs";

// #2370: the pure executor of the Middenworm's Blood Drain, every Foundry step injected. Written BEFORE the implementation.
// Fixtures carry the LIVE shape of what is read: condition values through getCondition-style readers (numbers), a combatant with a live actor.
const TABLE = validateGrabSaveTable(JSON.parse(readFileSync(new URL("../data/npc-grab-save-abilities.json", import.meta.url), "utf8"))).entries;
const entry = TABLE.find((e) => e.ability === "middenwormDrain");
const item = { name: "Blood Drain" };
const mkCombatant = (id, drained = 0) => ({ id, name: id, actor: { id, name: id, drained, system: { attributes: { hp: { value: 20, max: 50, temp: 0 } } } } });

function makeDeps({ outcome = "failure", round = 2, quickenedExists = false, createFails = false, applyResult = true, existsThrows = false } = {}) {
  const calls = { saves: [], conditions: [], effects: [], kills: [] };
  return {
    calls,
    rollSaveFor: vi.fn(async (victim, dc) => { calls.saves.push([victim.id, dc]); return outcome === null ? null : { outcome }; }),
    conditionValue: (actor, slug) => (slug === "drained" ? actor.drained : 0),
    applyCondition: vi.fn(async (victim, slug, value) => {
      calls.conditions.push([victim.id, slug, value]);
      if (applyResult !== true) return applyResult;
      if (victim.actor.drained >= value) return false;
      victim.actor.drained = value;
      return true;
    }),
    kill: vi.fn(async (v) => { calls.kills.push(v.id); }),
    round: vi.fn(() => round),
    hasRestrictedQuickened: vi.fn((r) => { if (existsThrows) throw new Error("x"); return quickenedExists && r === round + 1; }),
    createEffect: vi.fn(async (actor, source) => { if (createFails) throw new Error("boom"); calls.effects.push([actor.id, source]); }),
  };
}
const go = (user, target, deps) => applyDrainVariant({ combatant: user, item, entry, target }, deps);

describe("Middenworm Blood Drain: Fortitude DC 22, not basic", () => {
  it.each([["failure"], ["criticalFailure"]])("a %s on a clean victim: Drained 1, never Drained 2 on a critical", async (o) => {
    const user = mkCombatant("worm"), v = mkCombatant("v");
    const d = makeDeps({ outcome: o });
    const r = await go(user, v, d);
    expect(r).toMatchObject({ performed: true, tone: "success" });
    expect(d.calls.saves).toEqual([["v", 22]]);
    expect(d.calls.conditions).toEqual([["v", "drained", 1]]);
    expect(r.text).toMatch(/Drained 1/);
  });
  it.each([[0, 1], [1, 2], [2, 3], [3, 4]])("a victim already at Drained %i becomes Drained %i", async (from, to) => {
    const v = mkCombatant("v", from);
    const d = makeDeps();
    await go(mkCombatant("worm"), v, d);
    expect(d.calls.conditions).toEqual([["v", "drained", to]]);
    expect(v.actor.drained).toBe(to);
  });
  it("the victim's Drained is read AFTER the save resolves (a reaction during the save may have raised it)", async () => {
    const v = mkCombatant("v", 1);
    const d = makeDeps();
    const roll = d.rollSaveFor;
    d.rollSaveFor = vi.fn(async (victim, dc) => { const r = await roll(victim, dc); victim.actor.drained = 2; return r; });
    await go(mkCombatant("worm"), v, d);
    expect(d.calls.conditions).toEqual([["v", "drained", 3]]);
  });
  it("a victim already at Drained 4 stays at 4 (never 5) and never dies", async () => {
    const v = mkCombatant("v", 4);
    const d = makeDeps();
    const r = await go(mkCombatant("worm"), v, d);
    expect(v.actor.drained).toBe(4);
    expect(d.calls.conditions.every(([, , value]) => value <= 4)).toBe(true);
    expect(d.calls.kills).toEqual([]);
    expect(r.text).toMatch(/already Drained 4/);
  });
  it.each(["success", "criticalSuccess"])("a %s leaves Drained untouched, but the Quickened is still granted", async (o) => {
    const v = mkCombatant("v", 1);
    const d = makeDeps({ outcome: o });
    const r = await go(mkCombatant("worm"), v, d);
    expect(r.performed).toBe(true);
    expect(d.calls.conditions).toEqual([]);
    expect(v.actor.drained).toBe(1);
    expect(d.calls.effects).toHaveLength(1);
  });
  it("a null save (nothing could be rolled) spends nothing and grants nothing", async () => {
    const d = makeDeps({ outcome: null });
    expect(await go(mkCombatant("worm"), mkCombatant("v"), d)).toEqual({ performed: false });
    expect(d.calls.conditions).toEqual([]);
    expect(d.calls.effects).toEqual([]);
  });
  it("a negated condition (immunity) reports it and still grants the Quickened", async () => {
    const d = makeDeps({ applyResult: "negated" });
    const r = await go(mkCombatant("worm"), mkCombatant("v"), d);
    expect(r.text).toMatch(/resists the drain/);
    expect(d.calls.effects).toHaveLength(1);
  });
});

describe("the restricted Quickened", () => {
  it("is a restricted extra action for Strike or Stride only, on the NEXT round, on the user's own actor", async () => {
    const user = mkCombatant("worm");
    const d = makeDeps({ round: 2 });
    const r = await go(user, mkCombatant("v"), d);
    expect(d.calls.effects).toHaveLength(1);
    const [actorId, source] = d.calls.effects[0];
    expect(actorId).toBe("worm");
    expect(source.flags["pf2e-dungeon-crawl"].restrictedQuickened).toEqual({ restrictTo: ["strike", "stride"], round: 3 });
    expect(source.name).toMatch(/Quickened.*Blood Drain/);
    expect(r.text).toMatch(/Quickened.*strike or stride only/i);
  });
  it("the round is read fresh at the moment of creation (after the save), not at the offer", async () => {
    const d = makeDeps({ round: 5 });
    await go(mkCombatant("worm"), mkCombatant("v"), d);
    expect(d.round.mock.invocationCallOrder[0]).toBeGreaterThan(d.rollSaveFor.mock.invocationCallOrder[0]);
    expect(d.calls.effects[0][1].flags["pf2e-dungeon-crawl"].restrictedQuickened.round).toBe(6);
  });
  it("a second use that turn does not stack a second extra action (Quickened does not stack)", async () => {
    const d = makeDeps({ round: 2, quickenedExists: true });
    const r = await go(mkCombatant("worm"), mkCombatant("v"), d);
    expect(d.calls.effects).toEqual([]);
    expect(r.text).toMatch(/already Quickened/);
  });
  it("an unreadable existing-effect check fails closed: no effect, a GM note", async () => {
    const d = makeDeps({ existsThrows: true });
    const r = await go(mkCombatant("worm"), mkCombatant("v"), d);
    expect(d.calls.effects).toEqual([]);
    expect(r.gmNote).toMatch(/Quickened.*by hand/);
  });
  it("a failing effect creation is a GM note and the Drained still stands", async () => {
    const v = mkCombatant("v");
    const d = makeDeps({ createFails: true });
    const r = await go(mkCombatant("worm"), v, d);
    expect(v.actor.drained).toBe(1);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/Quickened.*by hand/);
  });
  it("a failing condition is a GM note and the Quickened still stands", async () => {
    const d = makeDeps();
    d.applyCondition = vi.fn(async () => { throw new Error("nope"); });
    const r = await go(mkCombatant("worm"), mkCombatant("v"), d);
    expect(r.gmNote).toMatch(/Drained 1 could not be applied/);
    expect(d.calls.effects).toHaveLength(1);
  });
  it("never throws: a throwing save is a GM note", async () => {
    const d = makeDeps();
    d.rollSaveFor = vi.fn(async () => { throw new Error("dice"); });
    const r = await go(mkCombatant("worm"), mkCombatant("v"), d);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/could not be fully resolved/);
  });
});
