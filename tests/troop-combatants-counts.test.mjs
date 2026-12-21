// #3495 Task 3: a troop is ONE combatant, so every counting reader sees it once.
// Combatants are the shape createCombat now builds from groupTroopTokens (one per troop, the anchor carrying flags.pf2e.troop = id string).
import { describe, it, expect } from "vitest";
import { groupTroopTokens, troopFlagFor } from "../scripts/troop-combatants.mjs";
import { combatSideStatus, combatantOpponents } from "../scripts/combat-leaves.mjs";
import { planLootPayouts, lootPlanFor } from "../scripts/force-loot.mjs";
import { wouldBePayout } from "../scripts/scratch-rewards.mjs";
import { totalCombatXp } from "../scripts/combat-rewards.mjs";

const segTok = (n) => ({ id: `s${n}`, flags: { pf2e: { troop: { id: "oprak-1" } } }, disposition: -1 });
const tokens = [1, 2, 3, 4].map(segTok).concat([{ id: "g", flags: {}, disposition: -1 }, { id: "pc", flags: {}, disposition: 1 }]);
const collection = (arr) => ({ find: (f) => arr.find(f), filter: (f) => arr.filter(f), get: (id) => arr.find((x) => x.id === id), map: (f) => arr.map(f), some: (f) => arr.some(f), every: (f) => arr.every(f), get size() { return arr.length; }, [Symbol.iterator]: () => arr[Symbol.iterator]() });

function build({ asArray = false, defeated = [] } = {}) {
  const grouped = groupTroopTokens(tokens, "sc");
  const list = grouped.map((t) => ({
    id: `c-${t.id}`, tokenId: t.id, token: t, isDefeated: defeated.includes(t.id), flags: troopFlagFor(t),
    getFlag: () => undefined, actor: { id: `a-${t.id}`, type: t.id === "pc" ? "character" : "npc", level: t.id === "g" ? 1 : 5, toObject: () => ({ items: [{ type: "weapon", system: {} }] }) },
  }));
  const combat = { combatants: asArray ? list : collection(list), getFlag: () => undefined, scene: { id: "sc" } };
  return { combat, list };
}

describe("a troop counts once", () => {
  it("four segments plus a goblin plus a PC are THREE combatants and THREE turns per round", () => {
    const { list } = build();
    expect(list.map((c) => c.tokenId)).toEqual(["s1", "g", "pc"]);
    expect(list.filter((c) => c.flags.pf2e?.troop === "oprak-1")).toHaveLength(1);
  });
  for (const asArray of [false, true]) {
    const tag = asArray ? "Array" : "Collection";
    it(`victory needs the troop's one combatant and the goblin both defeated (${tag})`, () => {
      expect(combatSideStatus(build({ asArray }).combat).hostilesDefeated).toBe(false);
      expect(combatSideStatus(build({ asArray, defeated: ["s1"] }).combat).hostilesDefeated).toBe(false);
      expect(combatSideStatus(build({ asArray, defeated: ["g"] }).combat).hostilesDefeated).toBe(false);
      expect(combatSideStatus(build({ asArray, defeated: ["s1", "g"] }).combat)).toEqual({ hostilesDefeated: true, partyDefeated: false });
    });
    it(`defeat: the party is defeated when the PC is down, however many segments stand (${tag})`, () => {
      expect(combatSideStatus(build({ asArray, defeated: ["pc"] }).combat)).toEqual({ hostilesDefeated: false, partyDefeated: true });
    });
    it(`the PC has two hostile opponents, not five (${tag})`, () => {
      const { combat, list } = build({ asArray });
      expect(combatantOpponents(combat, list.find((c) => c.tokenId === "pc"))).toHaveLength(2);
    });
  }
  it("XP: the defeated troop contributes one level, once", () => {
    const { list } = build({ defeated: ["s1", "g"] });
    const levels = list.filter((c) => c.isDefeated && c.token.disposition === -1).map((c) => c.actor.level);
    expect(levels).toEqual([5, 1]);
    expect(totalCombatXp(levels, 5)).toBe(totalCombatXp([5], 5) + totalCombatXp([1], 5));
  });
  it("loot: the defeated troop is one gear source, paid once", () => {
    const { list, combat } = build({ defeated: ["s1", "g"] });
    const defeated = list.filter((c) => c.isDefeated);
    const plan = planLootPayouts({ globalLoot: null, forces: null, combatants: combat.combatants, defeated });
    expect(plan).toHaveLength(1);
    expect(plan[0].gear).toHaveLength(2);
    expect(wouldBePayout(plan).items).toBe(2); // one weapon per defeated combatant: troop once, goblin once
    const viaCombat = lootPlanFor({ ...combat, getFlag: () => null }, defeated);
    expect(viaCombat[0].gear).toHaveLength(2);
  });
});
