// #2919: AC-bonus reactions for the AI Elemental Blast. Real collectors and executors over live-shaped combatants
// (tests/helpers/blast-reaction-fixture.mjs); only the chat and the combat flags are stubs.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { collectDefensiveReactionOptions, attackReactionContext } from "../scripts/dungeon-combat.mjs";
import { PHYSICAL_DAMAGE_TYPES, blastReactionContext, isPhysicalRangedAttack, blastDamageTypeOf, applyBlastReactions } from "../scripts/blast-reactions.mjs";
import { installStubs, mk, combatOf, blastMessage, reactionItem } from "./helpers/blast-reaction-fixture.mjs";
import { liveWeapon } from "./helpers/firearm-fixture.mjs";

const SLICE = JSON.parse(readFileSync(new URL("./fixtures/gunslinger-triggered-feats-slice.json", import.meta.url), "utf8"));

const world = ({ reactions = ["Swat Projectile"], agent = true } = {}) => {
  const giant = mk({ id: "giant", x: 1000, y: 1000, disposition: 1, items: reactions.map(reactionItem), agent });
  const kin = mk({ id: "kin", x: 1000, y: 1500, disposition: -1, type: "character", agent: true });
  return { giant, kin, combat: combatOf([kin, giant]) };
};
const apply = (w, msg, extra = {}) => applyBlastReactions({ combat: w.combat, combatant: w.kin, target: w.giant, attackMessage: msg, outcome: msg.flags.pf2e.context.outcome, melee: false, damageType: "bludgeoning", ...extra });

describe("the physical-damage rule (RAW: Swat Projectile answers a physical ranged attack)", () => {
  it("physical is bludgeoning, piercing and slashing only", () => {
    expect([...PHYSICAL_DAMAGE_TYPES].sort()).toEqual(["bludgeoning", "piercing", "slashing"]);
  });
  it.each([
    ["bludgeoning", false, true], ["piercing", false, true], ["slashing", false, true],
    ["fire", false, false], ["electricity", false, false], ["force", false, false],
    ["bludgeoning", true, false], ["fire", true, false],
  ])("blastReactionContext(%s, melee %s) -> isPhysicalRanged %s, never a Strike", (damageType, melee, physical) => {
    expect(blastReactionContext({ melee, damageType })).toEqual({ isStrike: false, isMelee: melee, isPhysicalRanged: physical });
  });
  it("isPhysicalRangedAttack reads Array and Set options and the damage type", () => {
    for (const make of [(a) => a, (a) => new Set(a)]) {
      expect(isPhysicalRangedAttack(make(["ranged"]), "bludgeoning")).toBe(true);
      expect(isPhysicalRangedAttack(make(["ranged"]), "fire")).toBe(false);
      expect(isPhysicalRangedAttack(make(["melee"]), "bludgeoning")).toBe(false);
      expect(isPhysicalRangedAttack(make(["item:ranged"]), "slashing")).toBe(true);
    }
    expect(isPhysicalRangedAttack(["ranged"], undefined)).toBe(false); // unknown damage type: fail closed
  });
  it("blastDamageTypeOf reads the live identifier of a blast, nothing for a Strike", () => {
    expect(blastDamageTypeOf(blastMessage({ element: "air", damageType: "electricity" }).flags.pf2e.context)).toBe("electricity");
    expect(blastDamageTypeOf({ action: "strike", identifier: "x.y.z" })).toBeNull();
    expect(blastDamageTypeOf({ action: "elemental-blast" })).toBeNull();
  });
});

describe("applyBlastReactions: the post-roll seam", () => {
  beforeEach(installStubs);

  it("Swat Projectile turns a ranged bludgeoning blast hit into a miss, spends the reaction once and names itself", async () => {
    const w = world();
    const r = await apply(w, blastMessage({ total: 16, dc: 15 })); // 16 vs 15+4
    expect(r).toEqual({ outcome: "failure", turnedBy: "Swat Projectile" });
    expect(w.combat.flags.reactionUsed).toEqual({ giant: 1 });
  });
  it("accepts the live Array options and a Set-shaped message alike", async () => {
    for (const asSet of [false, true]) {
      installStubs();
      const w = world();
      const r = await apply(w, blastMessage({ asSet }));
      expect(r.outcome).toBe("failure");
    }
  });
  it("is not offered against a ranged FIRE blast (an energy blast is not physical): the hit stands", async () => {
    const w = world();
    const r = await apply(w, blastMessage({ element: "fire", damageType: "fire" }), { damageType: "fire" });
    expect(r).toEqual({ outcome: "success", turnedBy: null });
    expect(w.combat.flags.reactionUsed).toBeUndefined();
  });
  it("is not offered against a MELEE bludgeoning blast", async () => {
    const w = world();
    const r = await apply(w, blastMessage({ melee: true }), { melee: true });
    expect(r.outcome).toBe("success");
    expect(w.combat.flags.reactionUsed).toBeUndefined();
  });
  it("Wing Deflection (any attack) turns an energy blast hit into a miss", async () => {
    const w = world({ reactions: ["Wing Deflection"] });
    const r = await apply(w, blastMessage({ element: "fire", damageType: "fire", total: 16, dc: 15 }), { damageType: "fire" });
    expect(r).toEqual({ outcome: "failure", turnedBy: "Wing Deflection" });
  });
  it("a reaction that would not change the hit leaves the outcome and the economy alone", async () => {
    const w = world({ reactions: ["Wing Deflection"] });
    const r = await apply(w, blastMessage({ total: 30, dc: 15 }));
    expect(r).toEqual({ outcome: "success", turnedBy: null });
    expect(w.combat.flags.reactionUsed).toBeUndefined();
  });
  it("a miss is returned unchanged without looking for reactions", async () => {
    const w = world();
    expect(await apply(w, blastMessage({ outcome: "failure", total: 5 }))).toEqual({ outcome: "failure", turnedBy: null });
  });
  it("a Strike-only row (Hit the Dirt!) is never offered for a blast", () => {
    const w = world({ reactions: ["Hit the Dirt!"] });
    const blast = collectDefensiveReactionOptions(w.combat, w.giant, w.kin, "targetedByAttack", { ...attackReactionContext(blastMessage(), "success"), ...blastReactionContext({ melee: false, damageType: "bludgeoning" }) });
    expect(blast.map((o) => o.def.id)).not.toContain("hit-the-dirt");
    const strike = collectDefensiveReactionOptions(w.combat, w.giant, w.kin, "targetedByAttack", { ...attackReactionContext(blastMessage(), "success"), isStrike: true, isPhysicalRanged: true });
    expect(strike.map((o) => o.def.id)).toContain("hit-the-dirt"); // control: it is a row, a Strike does see it
  });
  it("an ally's Deflecting Shot also runs for a blast on its ally", async () => {
    const gun = mk({ id: "gun", x: 1200, disposition: 1, type: "character", items: [structuredClone(SLICE.feats["deflecting-shot"])], extraActor: { itemTypes: { weapon: [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 })] } } });
    gun.actor.items.push(...gun.actor.itemTypes.weapon);
    const ally = mk({ id: "ally", x: 1000, disposition: 1, type: "character", agent: false });
    const kin = mk({ id: "kin", x: 1000, y: 1300, disposition: -1, type: "character" });
    const combat = combatOf([kin, ally, gun]);
    const r = await applyBlastReactions({ combat, combatant: kin, target: ally, attackMessage: blastMessage({ element: "fire", damageType: "fire", total: 16, dc: 15 }), outcome: "success", melee: false, damageType: "fire" });
    expect(r.outcome).toBe("failure");
    expect(r.turnedBy).toBe("Deflecting Shot");
    expect(combat.flags.reactionUsed).toEqual({ gun: 1 });
  });
  it("never throws and never blocks the blast: a failing reaction check returns the rolled outcome", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const w = world();
    w.giant.getFlag = () => { throw new Error("boom"); };
    expect(await apply(w, blastMessage())).toEqual({ outcome: "success", turnedBy: null });
    expect(await applyBlastReactions(undefined)).toEqual({ outcome: undefined, turnedBy: null });
  });
});
