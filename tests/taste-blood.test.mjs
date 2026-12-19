import { describe, it, expect, vi } from "vitest";
import { applyLastStrikeFollowup, tempHpEffectSource } from "../scripts/last-strike-followups.mjs";
import { entryNamed, item, user, victim, deps } from "./helpers/last-strike-deps.mjs";

// #2795: Nyctessa, Taste Blood: "Nyctessa drinks blood from the target, which must be a living humanoid, gaining 5 temporary Hit Points for 10 minutes.
// The target must succeed at a Fortitude save (DC 21) or become Drained 1. Regardless of the outcome, the target is temporarily immune ... for 1 day."
const MODULE = "pf2e-dungeon-crawl";
const entry = entryNamed("Taste Blood");
const taste = (combatant, target, d) => applyLastStrikeFollowup({ combatant, item: item("Taste Blood"), entry, target }, d);
const saving = (outcome) => deps({ rollSaveFor: vi.fn(async () => ({ outcome })) });

describe("Taste Blood outcomes", () => {
  it.each(["failure", "criticalFailure"])("%s: Drained 1, the 5 temporary HP and the 1-day immunity", async (outcome) => {
    const d = saving(outcome);
    const nyc = user();
    const r = await taste(nyc, victim("live", ["human", "humanoid"]), d);
    expect(d.log.filter((l) => ["condition", "temp", "immune"].includes(l[0]))).toEqual([["temp", 5], ["condition", "pc", "drained", 1], ["immune", "pc", 86400]]);
    expect(r).toMatchObject({ performed: true, tone: "success", target: { id: "pc" } });
    expect(r.text).toMatch(/gains 5 temporary Hit Points for 10 minutes.*becomes Drained 1.*immune to Taste Blood for 1 day/);
    const [fx] = nyc.actor.itemTypes.effect;
    expect(fx.system.rules).toEqual([{ key: "TempHP", value: 5 }]);
    expect(fx.system.duration).toEqual({ value: 10, unit: "minutes", expiry: null, sustained: false });
  });
  it.each(["success", "criticalSuccess"])("%s on the save: no Drained, but the temporary HP and the immunity all the same", async (outcome) => {
    const d = saving(outcome);
    const nyc = user();
    const r = await taste(nyc, victim("compendium", ["humanoid"]), d);
    expect(d.applyCondition).not.toHaveBeenCalled();
    expect(d.log.filter((l) => ["temp", "immune"].includes(l[0]))).toEqual([["temp", 5], ["immune", "pc", 86400]]);
    expect(nyc.actor.itemTypes.effect).toHaveLength(1);
    expect(r.text).toMatch(/succeeds at the Fortitude save \(DC 21\)/);
    expect(r.tone).toBe("success");
  });
  it("the save is the target's Fortitude DC 21; no save rolled means nothing is spent and nothing is applied", async () => {
    const d = deps({ rollSaveFor: async () => null });
    const nyc = user();
    expect(await taste(nyc, victim("live", ["humanoid"]), d)).toEqual({ performed: false });
    expect(d.log).toEqual([]);
    expect(nyc.actor.itemTypes.effect).toEqual([]);
    const d2 = saving("failure");
    await taste(user(), victim("live", ["humanoid"]), d2);
    expect(d2.rollSaveFor.mock.calls[0][1]).toBe(21);
  });
  it("a larger existing temporary HP amount is kept (the larger-of rule)", async () => {
    const d = saving("success");
    await taste(user({ system: { attributes: { hp: { value: 20, max: 60, temp: 12 } } } }), victim("live", ["humanoid"]), d);
    expect(d.log.find((l) => l[0] === "temp")).toEqual(["temp", 12]);
  });
  it("Drained 1 is the plain condition, raised never lowered: already Drained 2 reads as not lowered, an immune creature as resisting", async () => {
    const lower = deps({ rollSaveFor: async () => ({ outcome: "failure" }), applyCondition: async () => false });
    expect((await taste(user(), victim("live", ["humanoid"]), lower)).text).toMatch(/already Drained 1 or more \(not lowered\)/);
    const neg = deps({ rollSaveFor: async () => ({ outcome: "failure" }), applyCondition: async () => "negated" });
    expect((await taste(user(), victim("live", ["humanoid"]), neg)).text).toMatch(/resists the drain/);
  });
  it("a failing step is a GM note and the others still run (effect, condition, immunity)", async () => {
    const d = deps({
      rollSaveFor: async () => ({ outcome: "failure" }),
      createEffect: async () => { throw new Error("denied"); },
      applyCondition: async () => { throw new Error("nope"); },
      setImmunityUntil: async () => { throw new Error("flag"); },
    });
    const r = await taste(user(), victim("live", ["humanoid"]), d);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/temporary Hit Points effect could not be created/);
    expect(r.gmNote).toMatch(/Drained 1 could not be applied/);
    expect(r.gmNote).toMatch(/1-day immunity.*could not be recorded/);
    expect(d.log.find((l) => l[0] === "temp")).toEqual(["temp", 5]);
  });
  it("the temp HP effect source carries the system's TempHP rule and its own flag, 10 minutes of world time", () => {
    const s = tempHpEffectSource({ name: "Nyctessa", abilityName: "Taste Blood", amount: 5, minutes: 10 });
    expect(s.system.rules).toEqual([{ key: "TempHP", value: 5 }]);
    expect(s.system.duration).toEqual({ value: 10, unit: "minutes", expiry: null, sustained: false });
    expect(s.flags[MODULE].followupTempHp).toEqual({ amount: 5 });
  });
});
