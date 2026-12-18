// #2284: Siegebreaker's stance effect must be removed when the combat ends. The real cleanupAgentSelfEffectsPass only sweeps
// agentSelfEffect effects that are unlimited, mark-target, endsWithCombat or removed-from-play; the stance is "1 round, turn-start".
// pf2e 8.7.2: its Immobilized is an inMemoryOnly GrantItem (never persisted, grantedBy.onDelete "cascade"), so deleting the effect ends it too.
import { describe, it, expect, vi } from "vitest";
import { cleanupAgentSelfEffectsPass } from "../scripts/combat-leaves-3.mjs";
import { siegebreakerEffectSource } from "../scripts/siegebreaker.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

const created = (id, source) => ({ ...structuredClone(source), id, flags: structuredClone(source.flags ?? {}) });
function setup(effects) {
  const deleted = [];
  const actor = {
    id: "gs", name: "Gunslinger",
    itemTypes: { effect: effects },
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { deleted.push(...ids); return []; }),
  };
  return { actor, deleted, combat: { combatants: new Set([{ id: "c1", actor }]) } };
}

describe("#2284 combat end removes the Siegebreaker stance", () => {
  it("the source is a 1 round, turn-start effect granting Immobilized in memory only", () => {
    const src = siegebreakerEffectSource({ parry: true, initiative: 18, worldTime: 100 });
    expect(src.system.duration).toMatchObject({ value: 1, unit: "rounds", expiry: "turn-start" });
    expect(src.system.rules[0]).toMatchObject({ key: "GrantItem", inMemoryOnly: true });
  });
  it("deletes the stance effect but not an unrelated bounded agent effect", async () => {
    const stance = created("stance", siegebreakerEffectSource({ initiative: 18, worldTime: 100 }));
    const other = { id: "other", name: "Other", type: "effect", system: { duration: { value: 1, unit: "rounds", expiry: "turn-start" } }, flags: { [MODULE_ID]: { agentSelfEffect: true } } };
    const { actor, deleted, combat } = setup([stance, other]);
    await cleanupAgentSelfEffectsPass(combat);
    expect(deleted).toEqual(["stance"]);
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
});
