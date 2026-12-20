// #2919 Task 3: the REAL executeElementalBlast with the REAL applyBlastReactions and applyTargetedByAttackReactions over live-shaped
// combatants; only the system's blast class (attack/damage rolls), the target and dialog seams and the damage application are stubs.
// Must FAIL while the executor's call or the `ctxOverrides` argument is absent.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import "../scripts/dungeon-combat.mjs";
import { executeElementalBlast } from "../scripts/elemental-blast.mjs";
import { applyTargetedByAttackReactions } from "../scripts/combat-leaves-4.mjs";
import { kineticist, liveConfig, blastItem } from "./helpers/elemental-blast-fixture.mjs";
import { installStubs, mk, combatOf, blastMessage, reactionItem } from "./helpers/blast-reaction-fixture.mjs";

const cand = (o = {}) => ({ kind: "elementalBlast", itemId: "eb1", targetId: "giant", element: "earth", damageType: "bludgeoning", melee: false, cost: 1, ...o });

function setup({ reactions = ["Swat Projectile"], msg = {} } = {}) {
  installStubs();
  const giant = mk({ id: "giant", x: 1000, y: 1000, disposition: 1, items: reactions.map(reactionItem) });
  const kin = { ...mk({ id: "kin", x: 1000, y: 1500, disposition: -1, type: "character" }), actor: kineticist({ aura: true }) };
  const combat = combatOf([kin, giant]);
  const damageCalls = [];
  const blast = {
    item: blastItem(),
    configs: [liveConfig({ element: "earth", damageTypes: [{ value: "bludgeoning" }, { value: "fire" }] })],
    attack: vi.fn(async () => { game.messages.contents.push(blastMessage({ ...msg, total: 16, dc: 15 })); return { degreeOfSuccess: 2 }; }),
    damage: vi.fn(async () => { damageCalls.push(1); return { total: 9 }; }),
  };
  const deps = {
    makeBlast: () => blast,
    mapIncrement: () => 0,
    setUserTarget: async () => async () => {},
    suppressDialogs: async (run) => run(),
    distanceFeet: () => 30,
    applyDamage: vi.fn(async () => {}),
  };
  return { combat, kin, giant, deps, blast, damageCalls };
}

describe("executeElementalBlast + applyBlastReactions + applyTargetedByAttackReactions, unmocked between", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));

  it("Swat Projectile turns a ranged bludgeoning blast hit into a miss: no damage, the card says so, the reaction is spent once", async () => {
    const s = setup();
    const r = await executeElementalBlast(s.combat, s.kin, cand(), s.deps);
    expect(s.blast.damage).not.toHaveBeenCalled();
    expect(s.deps.applyDamage).not.toHaveBeenCalled();
    expect(r).toMatchObject({ performed: true, attacks: 1, tone: "failure" });
    expect(r.text).toMatch(/a miss \(turned by Swat Projectile\)/);
    expect(s.combat.flags.reactionUsed).toEqual({ giant: 1 });
  });
  it("the same hit with a ranged fire blast stands and deals damage exactly as before", async () => {
    const s = setup({ msg: { element: "earth", damageType: "fire" } });
    const r = await executeElementalBlast(s.combat, s.kin, cand({ damageType: "fire" }), s.deps);
    expect(s.blast.damage).toHaveBeenCalledTimes(1);
    expect(s.deps.applyDamage).toHaveBeenCalledTimes(1);
    expect(r.text).toMatch(/a hit, 9 fire damage/);
    expect(r.text).not.toMatch(/turned by/);
    expect(s.combat.flags.reactionUsed).toBeUndefined();
  });
  it("a Wing Deflection that does not turn the hit changes nothing", async () => {
    const s = setup({ reactions: ["Wing Deflection"] });
    s.blast.attack.mockImplementation(async () => { game.messages.contents.push(blastMessage({ total: 40, dc: 15 })); return { degreeOfSuccess: 2 }; });
    const r = await executeElementalBlast(s.combat, s.kin, cand(), s.deps);
    expect(s.deps.applyDamage).toHaveBeenCalledTimes(1);
    expect(r.text).not.toMatch(/turned by/);
  });
  it("the ctxOverrides argument is merged over the message-derived context (Strike callers pass none)", async () => {
    const s = setup({ reactions: ["Swat Projectile"] });
    const msg = blastMessage({ element: "fire", damageType: "fire", total: 16, dc: 15 }); // message says ranged => derived isPhysicalRanged true
    expect(await applyTargetedByAttackReactions(s.combat, s.kin, s.giant, msg, "success")).toBe("failure"); // no override: Strike behaviour unchanged
    const t = setup({ reactions: ["Swat Projectile"] });
    expect(await applyTargetedByAttackReactions(t.combat, t.kin, t.giant, msg, "success", { isPhysicalRanged: false, isStrike: false })).toBe("success");
  });
});
