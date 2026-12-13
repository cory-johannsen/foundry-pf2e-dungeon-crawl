import { describe, it, expect } from "vitest";
import { foundrySetFlag } from "./helpers/foundry-flag-store.mjs";
import { recordMandibleFrenzyFailures, mandibleFrenzyFailures, clearMandibleFrenzyFailures, MANDIBLE_FRENZY_FLAG } from "../scripts/mandible-frenzy-record.mjs";

// #2230: the creatures that failed the army's Mandible Frenzy save, kept on the combat so #2229's Grasping Mandibles can read them.
const MODULE = "pf2e-dungeon-crawl";

/** A combat whose flag store writes like Foundry's setFlag (expanded keys, deep merge, `-=key` deletes). */
function combatAt(round, turn, initial = {}) {
  const flags = { ...initial };
  return {
    round, turn, flags,
    getFlag: (scope, key) => (scope === MODULE ? flags[key] : undefined),
    setFlag: async (scope, key, value) => { if (scope === MODULE) foundrySetFlag(flags, key, value); },
  };
}

describe("the Mandible Frenzy failures record", () => {
  it("stores under the module flag mandibleFrenzy and reads back the ids in the same round and turn", async () => {
    const combat = combatAt(2, 1);
    await recordMandibleFrenzyFailures(combat, "army", ["a", "b"]);
    expect(MANDIBLE_FRENZY_FLAG).toBe("mandibleFrenzy");
    expect(combat.flags.mandibleFrenzy).toEqual({ army: { round: 2, turn: 1, failedIds: ["a", "b"] } });
    expect(mandibleFrenzyFailures(combat, "army")).toEqual(["a", "b"]);
  });
  it("reads empty on another turn, another round and another combatant", async () => {
    const combat = combatAt(2, 1);
    await recordMandibleFrenzyFailures(combat, "army", ["a"]);
    combat.turn = 2;
    expect(mandibleFrenzyFailures(combat, "army")).toEqual([]);
    combat.turn = 1; combat.round = 3;
    expect(mandibleFrenzyFailures(combat, "army")).toEqual([]);
    combat.round = 2;
    expect(mandibleFrenzyFailures(combat, "other")).toEqual([]);
    expect(mandibleFrenzyFailures(combat, "army")).toEqual(["a"]);
  });
  it("a later use replaces the earlier ids rather than merging them, and keeps other combatants' records", async () => {
    const combat = combatAt(2, 1);
    await recordMandibleFrenzyFailures(combat, "army", ["a", "b"]);
    await recordMandibleFrenzyFailures(combat, "other", ["z"]);
    await recordMandibleFrenzyFailures(combat, "army", ["c"]);
    expect(mandibleFrenzyFailures(combat, "army")).toEqual(["c"]);
    expect(mandibleFrenzyFailures(combat, "other")).toEqual(["z"]);
  });
  it("an empty list is a recorded use with no failures", async () => {
    const combat = combatAt(2, 1);
    await recordMandibleFrenzyFailures(combat, "army", []);
    expect(combat.flags.mandibleFrenzy.army).toEqual({ round: 2, turn: 1, failedIds: [] });
    expect(mandibleFrenzyFailures(combat, "army")).toEqual([]);
  });
  it("de-duplicates the ids and drops non-string entries", async () => {
    const combat = combatAt(2, 1);
    await recordMandibleFrenzyFailures(combat, "army", ["a", "a", null, 5, "", "b"]);
    expect(mandibleFrenzyFailures(combat, "army")).toEqual(["a", "b"]);
  });
  it("ignores malformed flag data", () => {
    for (const bad of [null, "x", 5, [], { army: null }, { army: "a" }, { army: { round: 2, turn: 1 } }, { army: { round: 2, turn: 1, failedIds: "a" } }, { army: { round: "2", turn: 1, failedIds: ["a"] } }, { army: { failedIds: ["a"] } }]) {
      expect(mandibleFrenzyFailures(combatAt(2, 1, { mandibleFrenzy: bad }), "army"), JSON.stringify(bad)).toEqual([]);
    }
    expect(mandibleFrenzyFailures(null, "army")).toEqual([]);
    expect(mandibleFrenzyFailures({}, "army")).toEqual([]);
    expect(mandibleFrenzyFailures(combatAt(2, 1, { mandibleFrenzy: { army: { round: 2, turn: 1, failedIds: ["a", 7, "b"] } } }), "army")).toEqual(["a", "b"]);
  });
  it("clears one combatant's record and leaves the others", async () => {
    const combat = combatAt(2, 1);
    await recordMandibleFrenzyFailures(combat, "army", ["a"]);
    await recordMandibleFrenzyFailures(combat, "other", ["z"]);
    await clearMandibleFrenzyFailures(combat, "army");
    expect(mandibleFrenzyFailures(combat, "army")).toEqual([]);
    expect(combat.flags.mandibleFrenzy).toEqual({ other: { round: 2, turn: 1, failedIds: ["z"] } });
    const writes = [];
    const set = combat.setFlag;
    combat.setFlag = async (...a) => { writes.push(a); return set(...a); };
    await expect(clearMandibleFrenzyFailures(combat, "nobody")).resolves.toBe(true); // nothing to clear: no write, no throw
    expect(writes).toEqual([]);
  });
  it("a record or clear that cannot write never throws", async () => {
    const combat = combatAt(2, 1, { mandibleFrenzy: { army: { round: 2, turn: 1, failedIds: ["a"] } } });
    combat.setFlag = async () => { throw new Error("denied"); };
    await expect(recordMandibleFrenzyFailures(combat, "army", ["a"])).resolves.toBe(false);
    await expect(clearMandibleFrenzyFailures(combat, "army")).resolves.toBe(false);
  });
});
