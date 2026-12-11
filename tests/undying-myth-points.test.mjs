import { describe, it, expect } from "vitest";
import { npcMythicPoints, canSpendAllNpcMythic, spendAllNpcMythic, resetNpcMythicSpent } from "../scripts/undying-myth.mjs";

// #1675: NPC Mythic Point helpers. The character-only helpers in mythic-points.mjs stay untouched.
const PATH = "system.resources.mythicPoints.value";
const FLAG = "flags.pf2e-dungeon-crawl.mythicSpent";

function setPath(obj, path, value) {
  const keys = path.split(".");
  let o = obj;
  for (const k of keys.slice(0, -1)) o = o[k] ??= {};
  o[keys.at(-1)] = value;
}

/**
 * A fake actor. `persistsSystemWrite: false` models a derived value that snaps back
 * to `derived` on every prepare, so a write to the system field is dropped.
 */
function fakeActor({ type = "npc", value = 3, max = 3, persistsSystemWrite = true, derived = 3, flags = {} } = {}) {
  const actor = {
    type,
    system: { resources: { mythicPoints: { value, max } } },
    flags,
    updates: [],
    async update(patch) {
      actor.updates.push(patch);
      for (const [path, v] of Object.entries(patch)) {
        if (path === PATH && !persistsSystemWrite) continue; // dropped on the next prepare
        if (path.startsWith("flags.pf2e-dungeon-crawl.-=")) {
          delete (actor.flags["pf2e-dungeon-crawl"] ?? {})[path.slice("flags.pf2e-dungeon-crawl.-=".length)];
          continue;
        }
        setPath(actor, path, v);
      }
      if (!persistsSystemWrite) actor.system.resources.mythicPoints.value = derived;
    },
  };
  return actor;
}

describe("npcMythicPoints", () => {
  it("reads value and max for an NPC with a pool", () => {
    expect(npcMythicPoints(fakeActor({ value: 3, max: 3 }))).toEqual({ value: 3, max: 3 });
    expect(npcMythicPoints(fakeActor({ value: 1, max: 3 }))).toEqual({ value: 1, max: 3 });
  });
  it("is null for a non-mythic NPC (max 0), a character, and a non-actor", () => {
    expect(npcMythicPoints(fakeActor({ value: 3, max: 0 }))).toBeNull();
    expect(npcMythicPoints(fakeActor({ type: "character" }))).toBeNull();
    expect(npcMythicPoints(null)).toBeNull();
  });
  it("clamps the value into 0..max", () => {
    expect(npcMythicPoints(fakeActor({ value: 9, max: 3 }))).toEqual({ value: 3, max: 3 });
    expect(npcMythicPoints(fakeActor({ value: -2, max: 3 }))).toEqual({ value: 0, max: 3 });
  });
  it("subtracts the module's mythicSpent flag from the derived value", () => {
    const a = fakeActor({ value: 3, flags: { "pf2e-dungeon-crawl": { mythicSpent: 2 } } });
    expect(npcMythicPoints(a)).toEqual({ value: 1, max: 3 });
    const b = fakeActor({ value: 3, flags: { "pf2e-dungeon-crawl": { mythicSpent: 5 } } });
    expect(npcMythicPoints(b)).toEqual({ value: 0, max: 3 });
  });
});

describe("canSpendAllNpcMythic", () => {
  it("needs at least 1 point", () => {
    expect(canSpendAllNpcMythic(fakeActor({ value: 1 }))).toBe(true);
    expect(canSpendAllNpcMythic(fakeActor({ value: 0 }))).toBe(false);
    expect(canSpendAllNpcMythic(fakeActor({ value: 3, max: 0 }))).toBe(false);
    expect(canSpendAllNpcMythic(fakeActor({ type: "character" }))).toBe(false);
  });
});

describe("spendAllNpcMythic: the field write persists", () => {
  it("writes 0 to the system field, returns before/after, and writes no flag", async () => {
    const a = fakeActor({ value: 3 });
    expect(await spendAllNpcMythic(a)).toEqual({ before: 3, after: 0 });
    expect(a.updates).toEqual([{ [PATH]: 0 }]);
    expect(npcMythicPoints(a)).toEqual({ value: 0, max: 3 });
  });
  it("spends all of a partial pool, not one point", async () => {
    const a = fakeActor({ value: 2 });
    expect(await spendAllNpcMythic(a)).toEqual({ before: 2, after: 0 });
  });
  it("a second spend returns null and writes nothing", async () => {
    const a = fakeActor({ value: 3 });
    await spendAllNpcMythic(a);
    a.updates.length = 0;
    expect(await spendAllNpcMythic(a)).toBeNull();
    expect(a.updates).toEqual([]);
  });
  it("returns null with no write for a character, a non-mythic NPC and an empty pool", async () => {
    for (const a of [fakeActor({ type: "character" }), fakeActor({ max: 0 }), fakeActor({ value: 0 })]) {
      expect(await spendAllNpcMythic(a)).toBeNull();
      expect(a.updates).toEqual([]);
    }
  });
  it("a rejected write rejects and spends nothing", async () => {
    const a = fakeActor({ value: 3 });
    a.update = async () => { throw new Error("denied"); };
    await expect(spendAllNpcMythic(a)).rejects.toThrow("denied");
    expect(npcMythicPoints(a)).toEqual({ value: 3, max: 3 });
  });
});

describe("spendAllNpcMythic: the field write is dropped (derived value snaps back)", () => {
  it("falls back to the mythicSpent flag and reads 0 afterwards", async () => {
    const a = fakeActor({ value: 3, persistsSystemWrite: false, derived: 3 });
    expect(await spendAllNpcMythic(a)).toEqual({ before: 3, after: 0 });
    expect(a.updates.some((u) => FLAG in u)).toBe(true);
    expect(a.flags["pf2e-dungeon-crawl"].mythicSpent).toBe(3);
    expect(npcMythicPoints(a)).toEqual({ value: 0, max: 3 });
    expect(canSpendAllNpcMythic(a)).toBe(false);
  });
  it("a second spend returns null", async () => {
    const a = fakeActor({ value: 3, persistsSystemWrite: false });
    await spendAllNpcMythic(a);
    a.updates.length = 0;
    expect(await spendAllNpcMythic(a)).toBeNull();
    expect(a.updates).toEqual([]);
  });
  it("resetNpcMythicSpent clears the flag for every combatant and the points come back", async () => {
    const a = fakeActor({ value: 3, persistsSystemWrite: false });
    const b = fakeActor({ value: 3 });
    await spendAllNpcMythic(a);
    await resetNpcMythicSpent({ combatants: [{ actor: a }, { actor: b }, { actor: null }] });
    expect(a.flags["pf2e-dungeon-crawl"].mythicSpent).toBeUndefined();
    expect(npcMythicPoints(a)).toEqual({ value: 3, max: 3 });
    expect(b.updates).toEqual([]);
  });
  it("resetNpcMythicSpent tolerates a missing combat and a failing update", async () => {
    await expect(resetNpcMythicSpent(null)).resolves.toBeUndefined();
    const a = fakeActor({ value: 3, flags: { "pf2e-dungeon-crawl": { mythicSpent: 3 } } });
    a.update = async () => { throw new Error("x"); };
    await expect(resetNpcMythicSpent({ combatants: [{ actor: a }] })).resolves.toBeUndefined();
  });
});
