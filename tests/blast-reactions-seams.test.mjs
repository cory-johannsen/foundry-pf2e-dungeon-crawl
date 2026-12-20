// #2919 Task 2: one reaction, one seam. The live read (read-only, v0.134.358) shows the pre-roll check context of a blast reaches
// acBonusIntercept (type attack-roll, dc slug "ac", target token, action "elemental-blast", options holding `ranged` and the damage type),
// so BOTH seams can see one blast. The reaction is marked used before the roll; the post-roll collector skips a spent reactor.
// UNVERIFIED LIVE: the real blast with a reactor on the table (the verifier's scratch scene).
import { describe, it, expect, beforeEach, vi } from "vitest";
import { acBonusIntercept } from "../scripts/check-roll-intercept.mjs";
import { collectDefensiveReactionOptions, markReactionUsed } from "../scripts/dungeon-combat.mjs";
import { applyBlastReactions } from "../scripts/blast-reactions.mjs";
import { installStubs, mk, combatOf, blastMessage, reactionItem } from "./helpers/blast-reaction-fixture.mjs";

const preRoll = ({ damageType = "bludgeoning", melee = false, asSet = true, action = "elemental-blast", dcValue = 15 } = {}) => {
  const f = melee ? "melee" : "ranged";
  const opts = [f, `item:${f}`, `action:${action}`, damageType, "attack"];
  return {
    type: "attack-roll", action, identifier: action === "elemental-blast" ? `earth.${damageType}.${f}.1` : "claw",
    dc: { slug: "ac", value: dcValue }, options: asSet ? new Set(opts) : opts,
    token: { id: "kin-token" }, target: { token: { id: "giant-token" } }, // the pre-roll context holds TokenDocument objects (the stored message holds uuid strings)
  };
};

function world(reactions = ["Swat Projectile"]) {
  const giant = mk({ id: "giant", x: 1000, y: 1000, disposition: 1, items: reactions.map(reactionItem) });
  const kin = mk({ id: "kin", x: 1000, y: 1500, disposition: -1, type: "character" });
  const combat = combatOf([kin, giant]);
  const commit = vi.fn(async (c, chosen) => { await markReactionUsed(c, chosen.reactor.id, c.round); });
  const seen = [];
  const intercept = acBonusIntercept({
    getCombat: () => combat,
    collectOptions: (c, target, attacker, ctxBase) => { seen.push(ctxBase); return collectDefensiveReactionOptions(c, target, attacker, "targetedByAttack", ctxBase); },
    commit,
  });
  return { giant, kin, combat, commit, intercept, seen };
}

describe("the pre-roll seam applies the same physical-damage rule", () => {
  beforeEach(installStubs);
  it.each([[true], [false]])("a ranged FIRE blast does not offer Swat Projectile (options Set: %s)", async (asSet) => {
    const w = world();
    expect(await w.intercept({}, preRoll({ damageType: "fire", asSet }))).toBeNull();
    expect(w.seen[0]).toMatchObject({ isPhysicalRanged: false, isStrike: false });
    expect(w.commit).not.toHaveBeenCalled();
  });
  it.each([[true], [false]])("a ranged BLUDGEONING blast does (options Set: %s): +4 on the DC, reaction spent", async (asSet) => {
    const w = world();
    const r = await w.intercept({}, preRoll({ asSet }));
    expect(r.dc.value).toBe(19);
    expect(w.seen[0]).toMatchObject({ isPhysicalRanged: true, isStrike: false });
    expect(w.combat.flags.reactionUsed).toEqual({ giant: 1 });
  });
  it("a melee bludgeoning blast does not", async () => {
    const w = world();
    expect(await w.intercept({}, preRoll({ melee: true }))).toBeNull();
    expect(w.seen[0].isPhysicalRanged).toBe(false);
  });
  it("a ranged Strike is unchanged: ranged means physical ranged there", async () => {
    const w = world();
    const r = await w.intercept({}, { ...preRoll({ damageType: "fire", action: "strike" }), action: "strike" });
    expect(w.seen[0]).toMatchObject({ isPhysicalRanged: true, isStrike: true });
    expect(r.dc.value).toBe(19);
  });
  it("a blast whose damage type cannot be read is not physical (fail closed)", async () => {
    const w = world();
    const ctx = preRoll();
    delete ctx.identifier;
    expect(await w.intercept({}, ctx)).toBeNull();
    expect(w.seen[0].isPhysicalRanged).toBe(false);
  });
});

describe("one reaction is never spent twice when both seams see the blast", () => {
  beforeEach(installStubs);
  it("pre-roll fires, then the post-roll seam finds the reactor spent: committed once, one marker, outcome untouched", async () => {
    const w = world();
    await w.intercept({}, preRoll());
    expect(w.commit).toHaveBeenCalledTimes(1);
    const r = await applyBlastReactions({ combat: w.combat, combatant: w.kin, target: w.giant, attackMessage: blastMessage({ total: 16, dc: 15 }), outcome: "success", melee: false, damageType: "bludgeoning" });
    expect(r).toEqual({ outcome: "success", turnedBy: null }); // the roll already carried the +4; nothing fires again
    expect(w.commit).toHaveBeenCalledTimes(1);
    expect(ChatMessage.calls).toHaveLength(0);
    expect(w.combat.flags.reactionUsed).toEqual({ giant: 1 });
  });
  it("post-roll first, then a later pre-roll for the same round finds nothing", async () => {
    const w = world();
    const r = await applyBlastReactions({ combat: w.combat, combatant: w.kin, target: w.giant, attackMessage: blastMessage({ total: 16, dc: 15 }), outcome: "success", melee: false, damageType: "bludgeoning" });
    expect(r.outcome).toBe("failure");
    expect(await w.intercept({}, preRoll())).toBeNull();
    expect(w.commit).not.toHaveBeenCalled();
  });
});
