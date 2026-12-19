import { describe, it, expect } from "vitest";
import { applyLastStrikeFollowup } from "../scripts/last-strike-followups.mjs";
import { entryNamed, item, user, victim, deps } from "./helpers/last-strike-deps.mjs";

// #2792: Giant Tsetse Fly, Blood Draw: "it sucks its target's blood. The target takes 1d4 bleed damage (or 1d6 bleed damage if the target is an animal)".
const entry = entryNamed("Blood Draw");
const draw = (target, d) => applyLastStrikeFollowup({ combatant: user(), item: item("Blood Draw"), entry, target }, d);

describe("Blood Draw damage", () => {
  it.each([["live", ["animal"]], ["compendium", ["animal"]]])("an animal (%s shape) takes 1d6 bleed through the damage pipeline, full (no save)", async (shape, traits) => {
    const d = deps();
    const r = await draw(victim(shape, traits), d);
    expect(d.log).toEqual([["roll", "1d6", "bleed"], ["damage", "1d6", "bleed", "pc", 1]]);
    expect(r).toMatchObject({ performed: true, tone: "success", target: { id: "pc", name: "Hero" } });
    expect(r.text).toMatch(/Hero takes 1d6 bleed \(an animal\) damage/);
    expect(d.rollSaveFor).not.toHaveBeenCalled();
  });
  it.each([["live", ["human", "humanoid"]], ["compendium", ["human", "humanoid"]], ["live", []]])("a non-animal (%s shape, %j) takes 1d4 bleed", async (shape, traits) => {
    const d = deps();
    await draw(victim(shape, traits), d);
    expect(d.log[0]).toEqual(["roll", "1d4", "bleed"]);
  });
  it("a creature whose traits cannot be read (a null actor) takes 1d4", async () => {
    const d = deps();
    await draw(victim("null"), d);
    expect(d.log[0]).toEqual(["roll", "1d4", "bleed"]);
  });
  it("a bleed-immune target (the system took none) is told so, the action is still spent", async () => {
    const d = deps({ applyDamage: async () => ({ dealt: 0 }) });
    const r = await draw(victim("live", ["construct"]), d);
    expect(r).toMatchObject({ performed: true, tone: "failure" });
    expect(r.text).toMatch(/takes no bleed damage \(immune\)/);
  });
  it("a damage step that throws is a GM note and never an exception", async () => {
    const d = deps({ rollDamage: async () => { throw new Error("no dice"); } });
    const r = await draw(victim("live", ["animal"]), d);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/could not be applied.*no dice.*apply 1d6 bleed/);
  });
  it("an unreadable damage amount is neither a failure nor a note", async () => {
    const d = deps({ applyDamage: async () => ({}) });
    const r = await draw(victim("live", []), d);
    expect(r).toMatchObject({ performed: true, tone: "success" });
    expect(r.gmNote).toBeUndefined();
  });
});
