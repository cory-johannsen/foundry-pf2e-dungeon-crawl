import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { validateGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { WASTING_FLAG, WASTING_TEMP_FLAG, wastingCurseEffect, wastingTempHpEffect, wastingCursesOn, applyDevourLife } from "../scripts/wasting-curse.mjs";
import { MODULE_ID, makeActor, realItem } from "./helpers/curse-fixture.mjs";

// #2763 Task 1: the Baykok's Devour Life. Fortitude DC 26: a failure and a critical failure afflict the target with the wasting curse
// ("it becomes Drained 1": the condition does not stack, so an existing Drained 2 stays 2) and, if the target was not already under the curse,
// the baykok gains 20 temporary HP for 1 hour of world time.
const entry = validateGrabSaveTable(JSON.parse(readFileSync(new URL("../data/npc-grab-save-abilities.json", import.meta.url), "utf8"))).entries.find((e) => e.ability === "devourLife");
const combatantOf = (a) => ({ id: a.id, name: a.name, actor: a, tokenId: `t-${a.id}`, token: { id: `t-${a.id}` } });

function world({ outcome = "failure", drained = null, hpTemp = 0, live = false, condition = true, rollNull = false, cursed = false } = {}) {
  const bay = makeActor({ id: "bay", name: "Baykok", traits: ["undead"], live, hp: { value: 100, max: 100, temp: hpTemp }, items: [realItem("Baykok", "Devour Life"), realItem("Baykok", "Wasting Curse")] });
  const victim = makeActor({ id: "aria", name: "Aria", type: "character", traits: ["human", "humanoid"], live, conditions: { unconscious: 1, ...(drained ? { drained } : {}) }, hasPlayerOwner: true });
  if (cursed) victim.createEmbeddedDocuments("Item", [wastingCurseEffect({ source: { actorId: "bay", tokenId: "t-bay", name: "Baykok" }, dc: 26 })]);
  const deps = {
    rollSaveFor: vi.fn(async () => (rollNull ? null : { outcome })),
    conditionValue: (a, slug) => a.getCondition(slug)?.value ?? 0,
    applyCondition: vi.fn(async (v, slug, value) => { if (condition !== true) return condition; (v.actor ?? v).conditionMap[slug] = value; return true; }),
    createEffect: vi.fn((actor, src) => actor.createEmbeddedDocuments("Item", [src])),
    grantTempHp: vi.fn(async (amount) => { bay.system.attributes.hp.temp = Math.max(bay.system.attributes.hp.temp, amount); }),
    now: () => 10_000,
  };
  const me = combatantOf(bay);
  return { bay, victim, me, deps, ctx: { combatant: me, item: { name: "Devour Life" }, entry, target: combatantOf(victim) } };
}

describe.each([[false], [true]])("applyDevourLife (live shape %s)", (live) => {
  it.each([["failure"], ["criticalFailure"]])("a %s: Drained 1, the wasting curse, and 20 temporary HP for an hour", async (outcome) => {
    const w = world({ outcome, live });
    const res = await applyDevourLife(w.ctx, w.deps);
    expect(w.deps.rollSaveFor).toHaveBeenCalledWith(w.ctx.target, 26);
    expect(w.victim.conditionMap.drained).toBe(1);
    const curses = wastingCursesOn(w.victim);
    expect(curses).toHaveLength(1);
    expect(curses[0].flags[MODULE_ID][WASTING_FLAG]).toEqual({ sourceActorId: "bay", sourceTokenId: "t-bay", dc: 26 });
    expect(w.bay.system.attributes.hp.temp).toBe(20);
    const temp = w.bay.store.find((e) => e.flags?.[MODULE_ID]?.[WASTING_TEMP_FLAG]);
    expect(temp.system.duration).toMatchObject({ value: 1, unit: "hours" });
    expect(temp.flags[MODULE_ID][WASTING_TEMP_FLAG]).toMatchObject({ amount: 20 });
    expect(temp.flags[MODULE_ID].endsWithCombat).toBeFalsy(); // a world-time duration is never combat-scoped
    expect(res).toMatchObject({ performed: true, tone: "success", target: { id: "aria", name: "Aria" } });
    expect(res.text).toMatch(/Drained 1/);
    expect(res.text).toMatch(/20 temporary/);
    expect(res.text).toMatch(/wasting curse/i);
  });
  it.each([["success"], ["criticalSuccess"]])("a %s changes nothing", async (outcome) => {
    const w = world({ outcome, live });
    const res = await applyDevourLife(w.ctx, w.deps);
    expect(res.performed).toBe(true);
    expect(w.victim.store).toEqual([]);
    expect(w.deps.applyCondition).not.toHaveBeenCalled();
    expect(w.deps.grantTempHp).not.toHaveBeenCalled();
    expect(w.bay.store.filter((e) => e.type === "effect" && e.flags?.[MODULE_ID]?.[WASTING_TEMP_FLAG])).toEqual([]);
  });
  it("a target already Drained 2 stays Drained 2 (the text says it becomes Drained 1; conditions do not stack) and is still cursed", async () => {
    const w = world({ drained: 2, live });
    await applyDevourLife(w.ctx, w.deps);
    expect(w.deps.applyCondition).not.toHaveBeenCalled();
    expect(w.victim.conditionMap.drained).toBe(2);
    expect(wastingCursesOn(w.victim)).toHaveLength(1);
  });
  it("a target already under this baykok's curse gets no second effect and the baykok no second 20 temporary HP", async () => {
    const w = world({ cursed: true, drained: 1, live });
    const res = await applyDevourLife(w.ctx, w.deps);
    expect(wastingCursesOn(w.victim)).toHaveLength(1);
    expect(w.deps.grantTempHp).not.toHaveBeenCalled();
    expect(w.bay.store.filter((e) => e.flags?.[MODULE_ID]?.[WASTING_TEMP_FLAG])).toEqual([]);
    expect(res.text).not.toMatch(/gains 20/);
  });
  it("temporary HP do not stack: a baykok already holding 25 gains nothing and gets no expiry effect; one holding 5 is raised to 20", async () => {
    const big = world({ hpTemp: 25, live });
    await applyDevourLife(big.ctx, big.deps);
    expect(big.bay.system.attributes.hp.temp).toBe(25);
    expect(big.bay.store.filter((e) => e.flags?.[MODULE_ID]?.[WASTING_TEMP_FLAG])).toEqual([]);
    const small = world({ hpTemp: 5, live });
    await applyDevourLife(small.ctx, small.deps);
    expect(small.bay.system.attributes.hp.temp).toBe(20);
    expect(small.bay.store.filter((e) => e.flags?.[MODULE_ID]?.[WASTING_TEMP_FLAG])).toHaveLength(1);
  });
  it("Drained that does not take means no curse (it would end at once), but the failed save still pays the baykok", async () => {
    for (const condition of [false, "negated"]) {
      const w = world({ condition, live });
      const res = await applyDevourLife(w.ctx, w.deps);
      expect(wastingCursesOn(w.victim), String(condition)).toHaveLength(0);
      expect(res.gmNote).toBeTruthy();
    }
  });
  it("no save rolled spends nothing; a failing write is a GM note and never throws", async () => {
    expect(await applyDevourLife(world({ rollNull: true, live }).ctx, world({ rollNull: true }).deps)).toEqual({ performed: false });
    const w = world({ live });
    w.deps.createEffect = vi.fn(async () => { throw new Error("no write"); });
    const res = await applyDevourLife(w.ctx, w.deps);
    expect(res.performed).toBe(true);
    expect(res.gmNote).toMatch(/no write|by hand/);
    w.deps.grantTempHp = vi.fn(async () => { throw new Error("hp"); });
    await expect(applyDevourLife(w.ctx, w.deps)).resolves.toBeTruthy();
  });
});

describe("the effects", () => {
  const source = { actorId: "bay", tokenId: "t-bay", name: "Baykok" };
  it("the wasting curse effect is unlimited, flagged, rule-free", () => {
    const fx = wastingCurseEffect({ source, dc: 26 });
    expect(fx.type).toBe("effect");
    expect(fx.system.duration).toMatchObject({ value: -1, unit: "unlimited" });
    expect(fx.system.rules).toEqual([]);
    expect(fx.flags[MODULE_ID][WASTING_FLAG]).toEqual({ sourceActorId: "bay", sourceTokenId: "t-bay", dc: 26 });
    expect(fx.flags[MODULE_ID].endsWithCombat).toBeFalsy();
  });
  it("the temporary-HP effect lasts 1 hour of world time and records the amount", () => {
    const fx = wastingTempHpEffect({ source, amount: 20, seconds: 3600 });
    expect(fx.system.duration).toMatchObject({ value: 1, unit: "hours", sustained: false });
    expect(fx.flags[MODULE_ID][WASTING_TEMP_FLAG]).toEqual({ amount: 20, sourceActorId: "bay" });
    expect(fx.flags[MODULE_ID].endsWithCombat).toBeFalsy();
  });
  it("wastingCursesOn filters by source", () => {
    const a = makeActor({ id: "x" });
    a.createEmbeddedDocuments("Item", [wastingCurseEffect({ source, dc: 26 }), wastingCurseEffect({ source: { actorId: "b2", tokenId: "t-b2", name: "Other" }, dc: 26 })]);
    expect(wastingCursesOn(a)).toHaveLength(2);
    expect(wastingCursesOn(a, source)).toHaveLength(1);
  });
});
