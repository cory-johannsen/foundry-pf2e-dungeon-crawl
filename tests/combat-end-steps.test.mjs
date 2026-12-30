// #4271: the deleteCombat hook calls endProseTogglesAtCombatEnd with the DELETED combat document (no longer in game.combats). Its flag clears used to update that gone
// document ("Combat id does not exist") and, being awaited in sequence, one throw could skip the steps after it. Live shape: the hook's combat is a document whose
// unsetFlag rejects, and game.combats no longer lists it.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { endProseTogglesAtCombatEnd } from "../scripts/dungeon-combat.mjs";
import { noteDamageSource, takeDamageSource } from "../scripts/npc-trigger-abilities.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
let err;
beforeEach(() => {
  installGlobals();
  err = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

function deletedCombat({ listed = false } = {}) {
  const flags = { [`${MODULE_ID}.abilityMemory`]: { c1: { a: 1 } }, [`${MODULE_ID}.creatureEvents`]: { c1: [] } };
  const combat = {
    id: "cmb-gone",
    combatants: [],
    getFlag: vi.fn((scope, key) => flags[`${scope}.${key}`]),
    unsetFlag: vi.fn(async () => {
      throw new Error("Combat id does not exist");
    }),
  };
  game.combats = { contents: listed ? [combat] : [], has: (id) => listed && id === combat.id, get: (id) => (listed && id === combat.id ? combat : undefined) };
  return combat;
}

describe("endProseTogglesAtCombatEnd on a deleted combat (#4271)", () => {
  it("completes without an error and never updates the gone document", async () => {
    const combat = deletedCombat();
    await expect(endProseTogglesAtCombatEnd(combat)).resolves.toBeUndefined();
    expect(combat.unsetFlag).not.toHaveBeenCalled();
    expect(err.mock.calls.map((c) => c.join(" ")).join("\n")).not.toMatch(/does not exist|#4271/); // the fixture's own unrelated prose-table fetch note is not this error
  });
  it("still clears the damage-source notes", async () => {
    const combat = deletedCombat();
    noteDamageSource("actor-x", { attackerCombatantId: "a", damageTypes: [], kind: "strike" });
    await endProseTogglesAtCombatEnd(combat);
    expect(takeDamageSource("actor-x")).toBeNull();
  });
  it("a combat that is still in game.combats still has both flag memories cleared", async () => {
    const combat = deletedCombat({ listed: true });
    combat.unsetFlag = vi.fn(async () => {});
    await endProseTogglesAtCombatEnd(combat);
    expect(combat.unsetFlag).toHaveBeenCalledTimes(2);
  });
});
