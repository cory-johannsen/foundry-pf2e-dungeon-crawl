/**
 * #3614: a rank-5 Marvelous Mount "must end its turn on a surface or fall". The mount is its owner's minion (#983), so the check runs when the
 * OWNER's turn ends. Live shapes: an unlinked summoned-mount actor with the minion flag and the actor flag `flyEndsOnSurface` (written by
 * applyDerivedStats, rank 5 only), token elevation a number of feet on the token, the owner's combatant; `core` is the flyer-fall collaborators.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { groundMountsAtEndOfTurn, FLY_ENDS_ON_SURFACE_FLAG } from "../scripts/mount-fall.mjs";
import { FLEW_FLAG } from "../scripts/flyer-fall.mjs";
import { speedsForRank, deriveMountStats } from "../scripts/summon-derive.mjs";
import { resetCatFallDriftWarning } from "../scripts/cat-fall.mjs";
import { readScriptText } from "./helpers/combat-source.mjs";

const MOD = "pf2e-dungeon-crawl";
const G = 100;

function mountOf({ rank = 5, elevation = 10, id = "m1", owner = "owner1", flags, defeated = false, cell = { gx: 4, gy: 4 }, flew = false } = {}) {
  const derived = deriveMountStats({ summoner: { level: rank * 2, hp: { max: 90 }, ac: 20, fortitude: 10, reflex: 10, will: 10 } });
  const store = { ...(flags ?? { walkOnWater: true, ...(derived.flyEndsOnSurface ? { [FLY_ENDS_ON_SURFACE_FLAG]: true } : {}) }), ...(flew ? { [FLEW_FLAG]: { round: 3, turn: 1 } } : {}) };
  const actor = {
    id: `${id}-actor`, name: "Marvelous Mount", isToken: true, type: "npc", traits: new Set(["summoned", "minion"]),
    system: { attributes: { hp: { value: 40 } }, traits: { value: ["summoned", "minion"] } }, items: [], itemTypes: { effect: [], action: [] },
    getFlag: (scope, key) => (scope === MOD ? store[key] : undefined),
    setFlag: vi.fn(async (scope, key, v) => { store[key] = v; }),
    unsetFlag: vi.fn(async (scope, key) => { delete store[key]; }),
    skills: { acrobatics: { rank: 0 } },
  };
  const token = {
    id: `t-${id}`, x: cell.gx * G, y: cell.gy * G, width: 2, height: 2, elevation, actor,
    update: vi.fn(async function (change) { Object.assign(this, change); }),
  };
  return { id, name: "Marvelous Mount", isDefeated: defeated, actor, token, getFlag: (scope, key) => (scope === MOD && key === "minionOf" ? owner : undefined) };
}
const world = (mounts, extra = []) => {
  const ownerC = { id: "owner1", name: "Owner", getFlag: () => undefined };
  const combat = { id: "c1", round: 3, turn: 1, scene: { id: "s1", grid: { size: G, distance: 5 } }, combatants: [ownerC, ...mounts, ...extra] };
  const core = { applyFallToCombatant: vi.fn(async () => {}), postNote: vi.fn(async () => {}), rollSave: vi.fn(async () => "failure") };
  return { ownerC, combat, core };
};
beforeEach(() => {
  resetCatFallDriftWarning();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("the clause is recorded for rank 5 only", () => {
  it("speedsForRank / deriveMountStats carry it for rank 5, and the flag name is the one the summon writes", () => {
    expect(FLY_ENDS_ON_SURFACE_FLAG).toBe("flyEndsOnSurface");
    expect([2, 3, 4, 5, 6].map((r) => speedsForRank(r).endsOnSurface === true)).toEqual([false, false, false, true, false]);
  });
});

describe("groundMountsAtEndOfTurn", () => {
  it("an airborne rank-5 mount falls when its owner's turn ends: elevation 0, 5 bludgeoning, Prone, one card", async () => {
    const mount = mountOf();
    const { ownerC, combat, core } = world([mount]);
    expect(await groundMountsAtEndOfTurn(combat, ownerC, core)).toBe(1);
    expect(mount.token.update).toHaveBeenCalledWith({ elevation: 0 }, { pf2edcScripted: true });
    expect(core.applyFallToCombatant).toHaveBeenCalledWith(combat, mount, { formula: "5", damage: 5, damageType: "bludgeoning", prone: true });
    expect(core.postNote).toHaveBeenCalledTimes(1);
    expect(core.postNote.mock.calls[0][0]).toMatch(/^Marvelous Mount did not end its owner's turn on a surface and falls 10 ft.*5 bludgeoning damage and lands Prone/);
  });
  it("even when it flew this turn (the rule is stricter than the Fly action's), and it keeps its fly Speed", async () => {
    const mount = mountOf({ flew: true });
    const { ownerC, combat, core } = world([mount]);
    expect(await groundMountsAtEndOfTurn(combat, ownerC, core)).toBe(1);
    expect(mount.token.elevation).toBe(0);
    expect(mount.actor.getFlag(MOD, FLY_ENDS_ON_SURFACE_FLAG)).toBe(true);
    expect(mount.actor.unsetFlag).not.toHaveBeenCalled();
  });
  it("a mount on the ground, a rank-4 or rank-6 airborne mount, and a mount without the flag are untouched", async () => {
    const mounts = [mountOf({ elevation: 0, id: "g" }), mountOf({ rank: 4, id: "r4" }), mountOf({ rank: 6, id: "r6" }), mountOf({ id: "nf", flags: { walkOnWater: true } })];
    const { ownerC, combat, core } = world(mounts);
    expect(await groundMountsAtEndOfTurn(combat, ownerC, core)).toBe(0);
    for (const m of mounts) expect(m.token.update).not.toHaveBeenCalled();
    expect(core.postNote).not.toHaveBeenCalled();
  });
  it("a mount that is not this owner's minion, and a defeated mount, are untouched", async () => {
    const other = mountOf({ id: "o", owner: "someone-else" });
    const dead = mountOf({ id: "d", defeated: true });
    const { ownerC, combat, core } = world([other, dead]);
    expect(await groundMountsAtEndOfTurn(combat, ownerC, core)).toBe(0);
    expect(other.token.update).not.toHaveBeenCalled();
    expect(dead.token.update).not.toHaveBeenCalled();
  });
  it("a second call in the same turn does nothing (it already fell)", async () => {
    const mount = mountOf();
    const { ownerC, combat, core } = world([mount]);
    await groundMountsAtEndOfTurn(combat, ownerC, core);
    expect(await groundMountsAtEndOfTurn(combat, ownerC, core)).toBe(0);
    expect(core.postNote).toHaveBeenCalledTimes(1);
  });
  it("a creature standing below is landed on through the DC 15 Reflex save", async () => {
    const mount = mountOf();
    const below = { id: "below", name: "Below", isDefeated: false, actor: { id: "b" }, token: { id: "tb", x: 4 * G, y: 4 * G, width: 1, height: 1, elevation: 0 } };
    const { ownerC, combat, core } = world([mount], [below]);
    await groundMountsAtEndOfTurn(combat, ownerC, core);
    expect(core.rollSave).toHaveBeenCalledWith(combat, mount, below, "reflex", 15);
  });
  it("a failing fall for one mount does not stop the others", async () => {
    const a = mountOf({ id: "a" });
    const b = mountOf({ id: "b", cell: { gx: 8, gy: 8 } });
    const { ownerC, combat, core } = world([a, b]);
    a.token.update = vi.fn(async () => { throw new Error("locked"); }); // dropFlyer notes it by hand and carries on
    core.applyFallToCombatant = vi.fn(async (_c, who) => { if (who.id === "a") throw new Error("boom"); });
    expect(await groundMountsAtEndOfTurn(combat, ownerC, core)).toBe(2);
    expect(core.postNote).toHaveBeenCalledTimes(2);
    expect(b.token.elevation).toBe(0);
  });
  it("never throws on a missing combat, owner or core", async () => {
    expect(await groundMountsAtEndOfTurn(null, null, null)).toBe(0);
    const mount = mountOf();
    const { ownerC, combat } = world([mount]);
    expect(await groundMountsAtEndOfTurn(combat, ownerC, null)).toBe(0);
  });
});

describe("wiring", () => {
  const src = (f) => readScriptText(new URL(`../scripts/${f}`, import.meta.url), "utf8");
  it("module.mjs runs it on the owner's endTurn beside the mount sink, and dungeon-combat.mjs passes FLYER_CORE", () => {
    const mod = src("module.mjs");
    expect(mod).toMatch(/sinkMountsAtEndOfTurn\(encounter \?\? combatant\?\.combat, combatant\);[^\n]*\n[^\n]*\n\s*runMountFallAtEndOfTurn\(combatant, encounter \?\? combatant\?\.combat\);/);
    expect(src("dungeon-combat.mjs")).toMatch(/export const runMountFallAtEndOfTurn = \(combatant, combat = combatant\?\.combat\) => groundMountsAtEndOfTurn\(combat, combatant, FLYER_CORE\);/);
  });
});
