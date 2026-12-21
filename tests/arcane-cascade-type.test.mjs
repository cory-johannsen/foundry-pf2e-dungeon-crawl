import { describe, it, expect, vi } from "vitest";
import { stampSpellCast, recordStanceType, clearStanceType, registerArcaneCascadeTypeHooks, isArcaneCascadeEffect, freshSpellTypes } from "../scripts/arcane-cascade-type.mjs";
import { readMeteoricType } from "../scripts/meteoric-spellstrike.mjs";
import { spellDoc } from "./helpers/magus-fixture.mjs";

// #2225: the record of the damage type Arcane Cascade carries, kept so Meteoric Spellstrike can read it. Fixtures only: no Magus in the
// live world to enter the stance (the effect's slug `stance-arcane-cascade` is confirmed live; its `system.slug` is absent).

const MODULE = "pf2e-dungeon-crawl";
function actorFixture(flags = {}) {
  const store = { ...flags };
  const actor = {
    id: "mag",
    getFlag: vi.fn((_m, k) => store[k]),
    setFlag: vi.fn(async (_m, k, v) => { store[k] = v; }),
    unsetFlag: vi.fn(async (_m, k) => { delete store[k]; }),
    itemTypes: { effect: [] },
    store,
  };
  return actor;
}
const stance = (actor, over = {}) => ({ type: "effect", slug: "stance-arcane-cascade", name: "Stance: Arcane Cascade", parent: actor, ...over });
const castMessage = (spell, over = {}) => ({ flags: { pf2e: { origin: { type: "spell" } } }, speaker: { actor: "mag" }, item: spell, ...over });
const fireSpell = () => { const s = spellDoc("ray-of-frost", { rank: 2 }); s.system.damage = { d0: { formula: "2d6", type: "fire", kinds: new Set(["damage"]) } }; return s; };
const combat = (round = 2, turn = 1) => ({ round, turn });

describe("the stance effect is recognised in both shapes", () => {
  it("by its derived slug (live: no system.slug) and by its name when the slug is missing", () => {
    expect(isArcaneCascadeEffect({ type: "effect", slug: "stance-arcane-cascade" })).toBe(true);
    expect(isArcaneCascadeEffect({ type: "effect", slug: null, name: "Stance: Arcane Cascade" })).toBe(true);
    expect(isArcaneCascadeEffect({ type: "effect", slug: "stance-mountain-stance", name: "Stance: Mountain Stance" })).toBe(false);
    expect(isArcaneCascadeEffect({ type: "feat", slug: "stance-arcane-cascade" })).toBe(false);
  });
});

describe("stampSpellCast", () => {
  it("stamps the caster with the spell's first damage type, round and turn", async () => {
    const actor = actorFixture();
    await stampSpellCast(castMessage(fireSpell()), { combat: combat(), actorOf: () => actor });
    expect(actor.store.lastSpellCast).toEqual({ round: 2, turn: 1, type: "fire", types: ["fire"] });
  });
  it("ignores a message that is not a spell cast, a spell with no damage type, and a missing combat or actor", async () => {
    const actor = actorFixture();
    await stampSpellCast(castMessage(fireSpell(), { flags: { pf2e: { origin: { type: "weapon" } } } }), { combat: combat(), actorOf: () => actor });
    const noDamage = spellDoc("ray-of-frost", { rank: 2 });
    noDamage.system.damage = {};
    await stampSpellCast(castMessage(noDamage), { combat: combat(), actorOf: () => actor });
    await stampSpellCast(castMessage(fireSpell()), { combat: null, actorOf: () => actor });
    await stampSpellCast(castMessage(fireSpell()), { combat: combat(), actorOf: () => null });
    expect(actor.setFlag).not.toHaveBeenCalled();
  });
  it("never throws", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(stampSpellCast(castMessage(fireSpell()), { combat: combat(), actorOf: () => { throw new Error("x"); } })).resolves.toBeUndefined();
  });
});

describe("recordStanceType", () => {
  it("entering the stance after a cast the same turn records the spell's type, which the trail then reads", async () => {
    const actor = actorFixture({ lastSpellCast: { round: 2, turn: 1, type: "fire" } });
    await recordStanceType(stance(actor), { combat: combat() });
    expect(actor.store.arcaneCascadeType).toBe("fire");
    actor.itemTypes.effect = [stance(actor)];
    expect(readMeteoricType(actor)).toEqual({ type: "fire", note: null });
  });
  it("entering it before any cast records nothing and clears a stale record", async () => {
    const actor = actorFixture({ arcaneCascadeType: "cold" });
    await recordStanceType(stance(actor), { combat: combat() });
    expect(actor.store.arcaneCascadeType).toBeUndefined();
  });
  it("a cast on an earlier turn or round is not inherited", async () => {
    for (const stamp of [{ round: 2, turn: 0, type: "fire" }, { round: 1, turn: 1, type: "fire" }]) {
      const actor = actorFixture({ lastSpellCast: stamp });
      await recordStanceType(stance(actor), { combat: combat() });
      expect(actor.store.arcaneCascadeType).toBeUndefined();
    }
  });
  it("ignores other effects and an unreadable combat or stamp", async () => {
    const actor = actorFixture({ lastSpellCast: { round: 2, turn: 1, type: "fire" } });
    await recordStanceType(stance(actor, { slug: "stance-mountain-stance", name: "Stance: Mountain Stance" }), { combat: combat() });
    await recordStanceType(stance(actor), { combat: null });
    const bad = actorFixture({ lastSpellCast: { round: 2, turn: 1, type: 7 } });
    await recordStanceType(stance(bad), { combat: combat() });
    expect(actor.setFlag).not.toHaveBeenCalled();
    expect(bad.setFlag).not.toHaveBeenCalled();
  });
  it("never throws", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const actor = actorFixture();
    actor.getFlag = () => { throw new Error("x"); };
    await expect(recordStanceType(stance(actor), { combat: combat() })).resolves.toBeUndefined();
  });
});

describe("clearStanceType and the registered hooks", () => {
  it("leaving the stance clears the record; another effect's deletion does not", async () => {
    const actor = actorFixture({ arcaneCascadeType: "fire" });
    await clearStanceType(stance(actor, { slug: "other", name: "Other" }));
    expect(actor.store.arcaneCascadeType).toBe("fire");
    await clearStanceType(stance(actor));
    expect(actor.store.arcaneCascadeType).toBeUndefined();
  });
  it("the hooks run on the active GM only", async () => {
    const handlers = {};
    const Hooks = { on: (name, fn) => { handlers[name] = fn; } };
    const actor = actorFixture({ lastSpellCast: { round: 2, turn: 1, type: "fire" }, arcaneCascadeType: "cold" });
    let gm = false;
    registerArcaneCascadeTypeHooks(Hooks, { isActiveGM: () => gm, activeCombat: () => combat(), actorOf: () => actor });
    expect(Object.keys(handlers).sort()).toEqual(["createChatMessage", "createItem", "deleteItem"]);
    await handlers.createItem(stance(actor));
    await handlers.deleteItem(stance(actor));
    await handlers.createChatMessage(castMessage(fireSpell()));
    expect(actor.setFlag).not.toHaveBeenCalled();
    expect(actor.unsetFlag).not.toHaveBeenCalled();
    gm = true;
    await handlers.createItem(stance(actor));
    expect(actor.store.arcaneCascadeType).toBe("fire");
    await handlers.deleteItem(stance(actor));
    expect(actor.store.arcaneCascadeType).toBeUndefined();
    await handlers.createChatMessage(castMessage(fireSpell()));
    expect(actor.store.lastSpellCast.type).toBe("fire");
  });
});

describe("registration", () => {
  it("module.mjs registers the hooks through safeRegister", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/import \{ registerArcaneCascadeTypeHooks \} from "\.\/arcane-cascade-type\.mjs"/);
    expect(src).toMatch(/safeRegister\("registerArcaneCascadeTypeHooks", \(\) => registerArcaneCascadeTypeHooks\(Hooks, \{[^}]*activeCombat: \(\) => game\.combat/);
  });
});

// #3146: every damage type of the cast spell is kept, and the trail follows the type the stance carries.
const fireAndCold = (kinds = () => new Set(["damage"])) => {
  const s = spellDoc("ray-of-frost", { rank: 3 });
  s.system.damage = { d0: { formula: "2d6", type: "fire", kinds: kinds() }, d1: { formula: "2d6", type: "cold", kinds: kinds() }, d2: { formula: "1d6", type: "fire", kinds: kinds() } };
  return s;
};
// the stance as a live effect carries the ChoiceSet pick in flags.pf2e.rulesSelections.stanceArcaneCascade (the system's own record)
const picked = (actor, value) => stance(actor, { flags: { pf2e: { rulesSelections: { stanceArcaneCascade: value } } } });

describe("stampSpellCast keeps every damage type (#3146)", () => {
  it.each([["live (Set kinds)", () => new Set(["damage"])], ["compendium (Array kinds)", () => ["damage"]]])("a fire-and-cold spell stores both, de-duplicated, with type the first: %s", async (_n, kinds) => {
    const actor = actorFixture();
    await stampSpellCast(castMessage(fireAndCold(kinds)), { combat: combat(), actorOf: () => actor });
    expect(actor.store.lastSpellCast).toEqual({ round: 2, turn: 1, type: "fire", types: ["fire", "cold"] });
  });
  it("a spell with no damage type still stores nothing", async () => {
    const actor = actorFixture();
    const s = spellDoc("ray-of-frost", { rank: 1 });
    s.system.damage = {};
    await stampSpellCast(castMessage(s), { combat: combat(), actorOf: () => actor });
    expect(actor.setFlag).not.toHaveBeenCalled();
  });
});

describe("freshSpellTypes (#3146)", () => {
  const stamp = { round: 2, turn: 1, type: "fire", types: ["fire", "cold"] };
  it("returns the types for the same round and turn", () => {
    expect(freshSpellTypes(actorFixture({ lastSpellCast: stamp }), combat())).toEqual(["fire", "cold"]);
  });
  it.each([["another turn", combat(2, 0)], ["another round", combat(3, 1)], ["no combat", null]])("is empty for %s", (_n, c) => {
    expect(freshSpellTypes(actorFixture({ lastSpellCast: stamp }), c)).toEqual([]);
  });
  it("is empty with no stamp, and for a stamp from before `types` existed it falls back to its single type", () => {
    expect(freshSpellTypes(actorFixture(), combat())).toEqual([]);
    expect(freshSpellTypes(actorFixture({ lastSpellCast: { round: 2, turn: 1, type: "cold" } }), combat())).toEqual(["cold"]);
  });
  it("drops anything that is not a non-empty string, and never throws", () => {
    expect(freshSpellTypes(actorFixture({ lastSpellCast: { ...stamp, types: ["fire", 7, "", null] } }), combat())).toEqual(["fire"]);
    const bad = actorFixture();
    bad.getFlag = () => { throw new Error("x"); };
    expect(freshSpellTypes(bad, combat())).toEqual([]);
    expect(freshSpellTypes(null, combat())).toEqual([]);
  });
});

describe("recordStanceType follows the type the stance carries (#3146)", () => {
  const stamp = { round: 2, turn: 1, type: "fire", types: ["fire", "cold"] };
  it("a player who picked cold from a fire-and-cold spell records cold, not fire", async () => {
    const actor = actorFixture({ lastSpellCast: stamp });
    await recordStanceType(picked(actor, "cold"), { combat: combat() });
    expect(actor.store.arcaneCascadeType).toBe("cold");
    actor.itemTypes.effect = [picked(actor, "cold")];
    expect(readMeteoricType(actor)).toEqual({ type: "cold", note: null });
  });
  it("force picked after a fresh cast is recorded as force (the stance carries force)", async () => {
    const actor = actorFixture({ lastSpellCast: stamp });
    await recordStanceType(picked(actor, "force"), { combat: combat() });
    expect(actor.store.arcaneCascadeType).toBe("force");
  });
  it("no selection keeps today's behaviour: the stamp's first type", async () => {
    const actor = actorFixture({ lastSpellCast: stamp });
    await recordStanceType(stance(actor), { combat: combat() });
    expect(actor.store.arcaneCascadeType).toBe("fire");
  });
  it("a selection the spell could not deal (or weapon damage) falls back to the stamp's first type", async () => {
    for (const value of ["acid", "weapon-damage", 7, ""]) {
      const actor = actorFixture({ lastSpellCast: stamp });
      await recordStanceType(picked(actor, value), { combat: combat() });
      expect(actor.store.arcaneCascadeType).toBe("fire");
    }
  });
  it("a stale stamp clears the record whatever was picked", async () => {
    const actor = actorFixture({ lastSpellCast: { ...stamp, turn: 0 }, arcaneCascadeType: "cold" });
    await recordStanceType(picked(actor, "cold"), { combat: combat() });
    expect(actor.store.arcaneCascadeType).toBeUndefined();
  });
  it("an effect with no flags or no rulesSelections object does not throw", async () => {
    const actor = actorFixture({ lastSpellCast: stamp });
    await recordStanceType(stance(actor, { flags: undefined }), { combat: combat() });
    await recordStanceType(stance(actor, { flags: { pf2e: {} } }), { combat: combat() });
    expect(actor.store.arcaneCascadeType).toBe("fire");
  });
});
