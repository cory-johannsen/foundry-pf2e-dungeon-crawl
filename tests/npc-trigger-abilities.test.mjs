import { describe, it, expect, beforeEach } from "vitest";
import {
  chooseWardType, neverFallAvailable, markNeverFall, NEVER_FALL_SECONDS,
  noteDamageSource, takeDamageSource, clearDamageSources,
  validateTriggerTable, matchTriggerEntry, getTriggerTable, setTriggerTable, TRIGGERS,
} from "../scripts/npc-trigger-abilities.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

// #1699: the pure helpers of the trigger-ability module.
describe("chooseWardType", () => {
  it("picks the type most opponents can deal with a Strike", () => {
    expect(chooseWardType([["cold"], ["cold", "fire"], ["fire"], ["cold"]])).toBe("cold");
  });
  it("falls back to fire with no data or no matching type", () => {
    expect(chooseWardType([])).toBe("fire");
    expect(chooseWardType([["slashing"], ["bludgeoning"], []])).toBe("fire");
    expect(chooseWardType(undefined)).toBe("fire");
  });
  it("breaks a tie toward the earlier of acid, cold, electricity, fire", () => {
    expect(chooseWardType([["fire"], ["electricity"]])).toBe("electricity");
    expect(chooseWardType([["fire"], ["acid"], ["cold"]])).toBe("acid");
    expect(chooseWardType([["fire"], ["cold"]])).toBe("cold");
  });
  it("counts an opponent once per type even with several Strikes of it", () => {
    expect(chooseWardType([["fire", "fire"], ["cold"], ["cold"]])).toBe("cold");
  });
});

describe("neverFallAvailable / markNeverFall", () => {
  const actorWith = (usedAt) => {
    const flags = usedAt === undefined ? {} : { neverFall: { usedAt } };
    return {
      flags,
      getFlag: (scope, key) => (scope === "pf2e-dungeon-crawl" && key === "neverFall.usedAt" ? flags.neverFall?.usedAt : undefined),
      setFlag: async (scope, key, v) => { expect(scope).toBe("pf2e-dungeon-crawl"); expect(key).toBe("neverFall.usedAt"); flags.neverFall = { usedAt: v }; },
    };
  };
  it("is available when never used", () => {
    expect(neverFallAvailable(actorWith(undefined), 5000)).toBe(true);
  });
  it("is unavailable 0 s and 86399 s after use, available at 86400 s", () => {
    const a = actorWith(1000);
    expect(neverFallAvailable(a, 1000)).toBe(false);
    expect(neverFallAvailable(a, 1000 + 86399)).toBe(false);
    expect(neverFallAvailable(a, 1000 + 86400)).toBe(true);
    expect(NEVER_FALL_SECONDS).toBe(86400);
  });
  it("markNeverFall records the world time", async () => {
    const a = actorWith(undefined);
    await markNeverFall(a, 777);
    expect(a.flags.neverFall.usedAt).toBe(777);
    expect(neverFallAvailable(a, 778)).toBe(false);
  });
});

describe("the damage-source note", () => {
  beforeEach(() => clearDamageSources());
  it("takes the note once and clears it", () => {
    noteDamageSource("t1", { attackerCombatantId: "c9", damageTypes: ["void"], kind: "strike" });
    expect(takeDamageSource("t1")).toEqual({ attackerCombatantId: "c9", damageTypes: ["void"], kind: "strike" });
    expect(takeDamageSource("t1")).toBeNull();
  });
  it("is null for an unnoted target; a later note replaces an earlier one", () => {
    expect(takeDamageSource("nobody")).toBeNull();
    noteDamageSource("t1", { attackerCombatantId: "a", damageTypes: [], kind: "strike" });
    noteDamageSource("t1", { attackerCombatantId: "b", damageTypes: [], kind: "spell" });
    expect(takeDamageSource("t1").attackerCombatantId).toBe("b");
  });
  it("clearDamageSources empties the map", () => {
    noteDamageSource("t1", { attackerCombatantId: "a", damageTypes: [], kind: "strike" });
    noteDamageSource("t2", { attackerCombatantId: "a", damageTypes: [], kind: "strike" });
    clearDamageSources();
    expect(takeDamageSource("t1")).toBeNull();
    expect(takeDamageSource("t2")).toBeNull();
  });
});

describe("validateTriggerTable", () => {
  const good = {
    key: "lifedrinker|balor", name: "Lifedrinker", descriptionHash: "186b16f2c37cda", trigger: "died",
    subject: { relation: "any", killedByReactor: true, wasLiving: true, levelAtLeast: 15 },
    healFormula: "10d8+80", reviewer: "checked against the real text",
    fixture: { name: "Lifedrinker", cost: 0, descriptionHash: "186b16f2c37cda" },
  };
  const run = (...es) => validateTriggerTable({ version: 1, entries: es });
  it("accepts a good entry and exposes the closed trigger list", () => {
    expect(run(good).problems).toEqual([]);
    expect(run(good).entries).toHaveLength(1);
    expect([...TRIGGERS]).toEqual(["reducedToZero", "died", "ownStrikeHit", "ownSpellCast", "ownDamageDealt", "nearbyPersistentBleed", "turnStart"]); // #2088, #2166
  });
  it("rejects an unknown trigger, a missing hash and a non-numeric DC", () => {
    for (const bad of [
      { ...good, trigger: "ownTurnStart" },
      { ...good, trigger: undefined },
      { ...good, descriptionHash: undefined },
      { ...good, descriptionHash: "xyz" },
      { ...good, save: { stat: "will", dc: "18" } },
      { ...good, save: { stat: "will", dc: NaN } },
      { ...good, save: { stat: "luck", dc: 18 } },
      { ...good, subject: { relation: "friend" } },
      { ...good, subject: { levelAtLeast: "15" } },
      { ...good, healFormula: "lots" },
      { ...good, effects: [{ uuid: "nope", to: "target" }] },
      { ...good, effects: [{ uuid: "Compendium.pf2e.bestiary-effects.Item.abc", to: "everyone" }] },
      { ...good, frequencyKind: "weekly" },
      { ...good, reviewer: "" },
      { ...good, fixture: { ...good.fixture, descriptionHash: "0".repeat(14) } },
      { ...good, surprise: 1 },
    ]) {
      const r = run(bad);
      expect(r.entries, JSON.stringify(bad)).toHaveLength(0);
      expect(r.problems.length, JSON.stringify(bad)).toBeGreaterThan(0);
    }
  });
  it("drops a duplicate key, keeping the rest; reports a non-table", () => {
    const r = run(good, good);
    expect(r.entries).toHaveLength(1);
    expect(r.problems).toHaveLength(1);
    expect(validateTriggerTable(null).problems).toHaveLength(1);
    expect(validateTriggerTable({}).entries).toEqual([]);
  });
});

describe("matchTriggerEntry and the table seam", () => {
  const text = "<p>The balor kills a living creature.</p>";
  const entry = { name: "Lifedrinker", descriptionHash: descriptionHash(text) };
  const item = (name, t) => ({ name, system: { description: { value: t } } });
  it("matches by name and description hash only", () => {
    expect(matchTriggerEntry([entry], item("Lifedrinker", text))).toBe(entry);
    expect(matchTriggerEntry([entry], item("Lifedrinker", text.replace("kills", "slays")))).toBeNull();
    expect(matchTriggerEntry([entry], item("Other", text))).toBeNull();
    expect(matchTriggerEntry([], item("Lifedrinker", text))).toBeNull();
    expect(matchTriggerEntry([entry], null)).toBeNull();
  });
  it("stores and clears the cached table", () => {
    setTriggerTable([entry]);
    expect(getTriggerTable()).toEqual([entry]);
    setTriggerTable(null);
    expect(getTriggerTable()).toEqual([]);
  });
});
