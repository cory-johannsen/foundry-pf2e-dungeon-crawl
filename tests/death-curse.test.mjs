import { describe, it, expect, vi } from "vitest";
import { validateGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { DEATH_GRIP_FLAG, deathGripEffect, deathGripCursesOn, applyDeathGripCurse } from "../scripts/death-curse.mjs";
import { MODULE_ID, makeActor } from "./helpers/curse-fixture.mjs";
import { readFileSync } from "node:fs";

// #2763 Task 1: the Unrisen family's Death Grip executor. Fortitude; a failure and a critical failure both make the creature Doomed 1 under
// the curse (an effect flagged for the halving and the ending); a success and a critical success do nothing.
const entries = validateGrabSaveTable(JSON.parse(readFileSync(new URL("../data/npc-grab-save-abilities.json", import.meta.url), "utf8"))).entries;
const entry = (dc) => entries.find((e) => e.ability === "deathGrip" && e.dc === dc);
const source = { actorId: "unr", tokenId: "t-unr", name: "Unrisen" };
const combatantOf = (a) => ({ id: a.id, name: a.name, actor: a, tokenId: `t-${a.id}`, token: { id: `t-${a.id}` } });

function world({ outcome = "failure", doomed = null, live = false, condition = true, rollNull = false, dc = 30 } = {}) {
  const me = combatantOf(makeActor({ id: "unr", name: "Unrisen", traits: ["undead"], live }));
  const victim = makeActor({ id: "aria", name: "Aria", type: "character", traits: ["human", "humanoid"], live, conditions: doomed ? { doomed } : {}, hasPlayerOwner: true });
  const deps = {
    rollSaveFor: vi.fn(async () => (rollNull ? null : { outcome })),
    conditionValue: (a, slug) => a.getCondition(slug)?.value ?? 0,
    applyCondition: vi.fn(async (v, slug, value) => { if (condition !== true) return condition; (v.actor ?? v).conditionMap[slug] = value; return true; }),
    createEffect: vi.fn((actor, src) => actor.createEmbeddedDocuments("Item", [src])),
  };
  return { me, victim, target: combatantOf(victim), deps, ctx: { combatant: me, item: { name: "Death Grip" }, entry: entry(dc), target: combatantOf(victim) } };
}

describe.each([[false], [true]])("applyDeathGripCurse (live shape %s)", (live) => {
  it.each([["failure"], ["criticalFailure"]])("a %s makes the creature Doomed 1 and curses it", async (outcome) => {
    const w = world({ outcome, live });
    const res = await applyDeathGripCurse({ ...w.ctx, target: w.target }, w.deps);
    expect(w.deps.rollSaveFor).toHaveBeenCalledWith(w.target, 30);
    expect(w.deps.applyCondition).toHaveBeenCalledWith(w.target, "doomed", 1);
    expect(w.victim.conditionMap.doomed).toBe(1);
    const fx = deathGripCursesOn(w.victim);
    expect(fx).toHaveLength(1);
    expect(fx[0].flags[MODULE_ID][DEATH_GRIP_FLAG]).toMatchObject({ sourceActorId: "unr", sourceTokenId: "t-unr", halves: ["healing", "vitality"] });
    expect(res).toMatchObject({ performed: true, tone: "success", target: { id: "aria", name: "Aria" } });
    expect(res.text).toMatch(/Doomed 1/);
    expect(res.text).toMatch(/half/);
    expect(res.gmNote).toMatch(/unrisen/i); // "if it dies, any attempt to raise it ... returns as an unrisen": a GM note
  });
  it.each([["success"], ["criticalSuccess"]])("a %s changes nothing, and the action is still spent", async (outcome) => {
    const w = world({ outcome, live });
    const res = await applyDeathGripCurse(w.ctx, w.deps);
    expect(res.performed).toBe(true);
    expect(w.deps.applyCondition).not.toHaveBeenCalled();
    expect(w.victim.store).toEqual([]);
    expect(res.text).toMatch(/resists|unaffected|no effect/i);
  });
  it("a creature already Doomed 2 stays Doomed 2 and is still cursed (it ends when the doomed value reaches 0)", async () => {
    const w = world({ doomed: 2, live });
    await applyDeathGripCurse(w.ctx, w.deps);
    expect(w.deps.applyCondition).not.toHaveBeenCalled();
    expect(w.victim.conditionMap.doomed).toBe(2);
    expect(deathGripCursesOn(w.victim)).toHaveLength(1);
  });
  it("Doomed that does not take (immune or negated) means no curse: it would end at once", async () => {
    for (const condition of [false, "negated"]) {
      const w = world({ condition, live });
      const res = await applyDeathGripCurse(w.ctx, w.deps);
      expect(deathGripCursesOn(w.victim), String(condition)).toHaveLength(0);
      expect(res.performed).toBe(true);
      expect(res.gmNote ?? res.text).toBeTruthy();
    }
  });
  it("a second failure against the same unrisen's curse adds no second effect", async () => {
    const w = world({ live });
    await applyDeathGripCurse(w.ctx, w.deps);
    await applyDeathGripCurse(w.ctx, w.deps);
    expect(deathGripCursesOn(w.victim)).toHaveLength(1);
  });
  it("another unrisen's curse is a separate effect", async () => {
    const w = world({ live });
    await applyDeathGripCurse(w.ctx, w.deps);
    const other = { ...w.ctx, combatant: combatantOf(makeActor({ id: "unr2", name: "Mistake" })), entry: entry(32) };
    await applyDeathGripCurse(other, w.deps);
    expect(deathGripCursesOn(w.victim)).toHaveLength(2);
    expect(deathGripCursesOn(w.victim, { actorId: "unr2", tokenId: "t-unr2" })).toHaveLength(1);
  });
  it("the Slithermaw's curse halves vitality only", async () => {
    const w = world({ dc: 40, live });
    await applyDeathGripCurse(w.ctx, w.deps);
    expect(deathGripCursesOn(w.victim)[0].flags[MODULE_ID][DEATH_GRIP_FLAG].halves).toEqual(["vitality"]);
  });
  it("no save rolled (nothing to roll against) spends nothing", async () => {
    const w = world({ rollNull: true, live });
    expect(await applyDeathGripCurse(w.ctx, w.deps)).toEqual({ performed: false });
  });
  it("a failing step is a GM note and never throws", async () => {
    const w = world({ live });
    w.deps.createEffect = vi.fn(async () => { throw new Error("no write"); });
    const res = await applyDeathGripCurse(w.ctx, w.deps);
    expect(res.performed).toBe(true);
    expect(res.gmNote).toMatch(/no write|by hand/);
    w.deps.applyCondition = vi.fn(async () => { throw new Error("boom"); });
    await expect(applyDeathGripCurse(w.ctx, w.deps)).resolves.toBeTruthy();
  });
});

describe("the curse effect", () => {
  const fx = deathGripEffect({ source, halves: ["healing", "vitality"], dc: 30 });
  it("is a world-time-unlimited effect with the flag and no combat scope", () => {
    expect(fx.type).toBe("effect");
    expect(fx.system.duration).toMatchObject({ value: -1, unit: "unlimited" });
    expect(fx.flags[MODULE_ID][DEATH_GRIP_FLAG]).toEqual({ sourceActorId: "unr", sourceTokenId: "t-unr", halves: ["healing", "vitality"], dc: 30 });
    expect(fx.flags[MODULE_ID].endsWithCombat).toBeFalsy();
    expect(fx.system.rules).toEqual([]);
    expect(fx.name).toMatch(/Death Grip/);
  });
  it("deathGripCursesOn reads effects from itemTypes.effect or a Collection of items, and ignores other effects", () => {
    for (const live of [false, true]) {
      const a = makeActor({ id: "x", live });
      a.createEmbeddedDocuments("Item", [fx, { name: "Effect: Other", type: "effect", system: { slug: "other" }, flags: {} }]);
      expect(deathGripCursesOn(a)).toHaveLength(1);
      a.itemTypes = undefined; // only `items`
      expect(deathGripCursesOn(a)).toHaveLength(1);
    }
    expect(deathGripCursesOn(null)).toEqual([]);
  });
});
