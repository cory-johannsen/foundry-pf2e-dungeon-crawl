import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  rollAndApplyStrike,
  castSpellAndApplySave,
  applyBasicSaveDamage,
  applyDefeatIfReducedToZero,
  collectOtherDeathReactionOptions,
  setOwnEventDeps,
} from "../scripts/dungeon-combat.mjs";
import { setTriggerTable, validateTriggerTable, noteDamageSource, takeDamageSource, clearDamageSources } from "../scripts/npc-trigger-abilities.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #1699 Task 4: the own-event emitters (ownStrikeHit, ownDamageDealt, ownSpellCast) and the damage-source
// note the died collector reads. The new module is imported dynamically so a missing module fails only
// the tests that need it.
const own = await import("../scripts/npc-own-event.mjs").catch(() => null);

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-trigger-slice.json");
const tableEntries = validateTriggerTable(load("data/npc-trigger-abilities.json")).entries;
const freeItem = (name) => structuredClone(slice.entries.find((e) => e.name === name).item);

/** A combatant from the shared fixture, with HP that really drops on applyDamage. */
function creature({ id, gx, gy, disposition, items = [], hp = 40, level = 10, conditions = [], traits = [] }) {
  const c = makeCombatant({ id, gx, gy, disposition });
  const a = c.actor;
  a.items = items;
  a.conditions = conditions.map((slug) => ({ slug }));
  a.system.attributes.hp = { value: hp, max: 100, temp: 0 };
  a.system.details = { level: { value: level } };
  a.system.traits.value = traits;
  a.applyDamage = vi.fn(async ({ damage }) => {
    a.system.attributes.hp.value = Math.max(0, a.system.attributes.hp.value - (damage.total ?? 0));
  });
  c.toggleDefeated = vi.fn(async () => {
    c.isDefeated = !c.isDefeated;
  });
  return c;
}

/** A damage roll with typed instances, as PF2e's DamageRoll has. */
function damageRoll(total, types = ["slashing"]) {
  const roll = { total, instances: types.map((type) => ({ type })), alter: async (m) => damageRoll(total * m, types) };
  return roll;
}

/** A Strike whose roll posts an attack message with `outcome`, and whose damage is `roll`. */
function strike(outcome, roll) {
  const s = makeStrike(makeWeapon({ id: "w1", slug: "claw" }));
  for (const v of s.variants) {
    v.roll = vi.fn(async () => {
      game.messages.contents.push({
        flags: { pf2e: { context: { outcome } } },
        rolls: [{ total: 25, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }],
      });
    });
  }
  s.damage = vi.fn(async () => roll);
  s.critical = vi.fn(async () => roll);
  return s;
}

let emitted;
beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class {} };
  globalThis.foundry.utils.escapeHTML = (s) => s;
  setTriggerTable(tableEntries);
  clearDamageSources();
  emitted = [];
  // The executors for the new kinds are Task 5's; here every chosen option is recorded.
  setOwnEventDeps?.({
    execute: async (_combat, chosen) => {
      emitted.push({ trigger: chosen.ctx?.trigger, id: chosen.def.id, ctx: chosen.ctx });
      return {};
    },
  });
});
afterEach(() => {
  setTriggerTable(null);
  clearDamageSources();
  setOwnEventDeps?.(null);
});

function arena(attacker, target) {
  const combat = makeCombat(attacker, [target], { picks: {} });
  for (const c of [attacker, target]) c.parent = c.combat = combat;
  return combat;
}

describe("#1699 ownStrikeHit: Numbing Strike's emitter", () => {
  const lograsi = () => creature({ id: "lograsi", gx: 1, gy: 1, disposition: -1, items: [freeItem("Numbing Strike")] });
  const foe = (extra = {}) => creature({ id: "foe", gx: 2, gy: 1, disposition: 1, ...extra });

  async function run({ outcome = "success", damage = 7, conditions = ["off-guard"], types = ["slashing"], absorb = false } = {}) {
    const a = lograsi();
    const t = foe({ conditions });
    if (absorb) t.actor.applyDamage = vi.fn(async () => {});
    const combat = arena(a, t);
    a.actor.system.actions = [strike(outcome, damageRoll(damage, types))];
    await rollAndApplyStrike(combat, a, t);
    return { a, t };
  }

  it("a hit that dealt damage to an Off-Guard target emits ownStrikeHit once", async () => {
    const { t } = await run();
    expect(emitted.map((e) => [e.trigger, e.id])).toEqual([["ownStrikeHit", "numbing-strike"]]);
    expect(emitted[0].ctx.target).toBe(t);
    expect(emitted[0].ctx.damaged).toBe(7);
    expect(emitted[0].ctx.offGuardBefore).toBe(true);
  });
  it("a critical hit counts as a hit", async () => {
    await run({ outcome: "criticalSuccess" });
    expect(emitted.map((e) => e.id)).toEqual(["numbing-strike"]);
  });
  it("a miss does not emit", async () => {
    await run({ outcome: "failure" });
    expect(emitted).toEqual([]);
  });
  it("a hit fully resisted (damage 0) does not emit", async () => {
    await run({ absorb: true });
    expect(emitted).toEqual([]);
  });
  it("a target that was not Off-Guard does not emit", async () => {
    await run({ conditions: [] });
    expect(emitted).toEqual([]);
  });
  it("an Off-Guard state the hit itself creates does not count (read before the hit)", async () => {
    const a = lograsi();
    const t = foe({ conditions: [] });
    const combat = arena(a, t);
    const s = strike("success", damageRoll(7));
    // The Strike's own damage step makes the target Off-Guard (a rider, a Knockdown...).
    const original = s.damage;
    s.damage = vi.fn(async (...args) => {
      t.actor.conditions.push({ slug: "off-guard" });
      return original(...args);
    });
    a.actor.system.actions = [s];
    await rollAndApplyStrike(combat, a, t);
    expect(emitted).toEqual([]);
  });
  it("a creature without the item emits nothing", async () => {
    const a = creature({ id: "plain", gx: 1, gy: 1, disposition: -1 });
    const t = foe({ conditions: ["off-guard"] });
    const combat = arena(a, t);
    a.actor.system.actions = [strike("success", damageRoll(7))];
    await rollAndApplyStrike(combat, a, t);
    expect(emitted).toEqual([]);
  });
});

describe("#1699 ownDamageDealt: Pallid Curse's emitter", () => {
  const guardian = () => creature({ id: "guardian", gx: 1, gy: 1, disposition: -1, items: [freeItem("Pallid Curse")] });
  const spell = (types) => ({ id: "spell1", system: { damage: {} }, rollDamage: async () => damageRoll(10, types) });
  const withSpell = (c, s) => {
    c.actor.spellcasting = { contents: [{ id: "entry1", statistic: { dc: { value: 30 } }, cast: async () => {}, spells: { contents: [s] } }] };
  };
  function victim(gx) {
    const t = creature({ id: "victim", gx, gy: 1, disposition: 1 });
    t.actor.saves = { fortitude: { roll: async () => game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } } }) } };
    return t;
  }
  async function cast(gx, types) {
    const a = guardian();
    const t = victim(gx);
    withSpell(a, spell(types));
    const combat = arena(a, t);
    await castSpellAndApplySave(a, t, "spell1", "entry1", "fortitude");
    return { a, t, combat };
  }

  it("void damage to a target at 30 ft emits ownDamageDealt", async () => {
    await cast(7, ["void"]); // 6 squares away = 30 ft
    expect(emitted.filter((e) => e.trigger === "ownDamageDealt").map((e) => e.id)).toEqual(["pallid-curse"]);
    expect(emitted.find((e) => e.trigger === "ownDamageDealt").ctx.distanceFeet).toBe(30);
  });
  it("void damage beyond 30 ft does not", async () => {
    await cast(8, ["void"]); // 7 squares = 35 ft
    expect(emitted.filter((e) => e.trigger === "ownDamageDealt")).toEqual([]);
  });
  it("fire damage at 30 ft does not", async () => {
    await cast(7, ["fire"]);
    expect(emitted.filter((e) => e.trigger === "ownDamageDealt")).toEqual([]);
  });
  it("the damage TYPE as dealt counts, not the item's base type", async () => {
    // a mixed roll that includes void damage emits
    await cast(7, ["slashing", "void"]);
    expect(emitted.filter((e) => e.trigger === "ownDamageDealt")).toHaveLength(1);
  });
  it("no damage dealt (a critical save) does not emit", async () => {
    const a = guardian();
    const t = victim(7);
    t.actor.saves.fortitude.roll = async () => game.messages.contents.push({ flags: { pf2e: { context: { outcome: "criticalSuccess" } } } });
    withSpell(a, spell(["void"]));
    arena(a, t);
    await castSpellAndApplySave(a, t, "spell1", "entry1", "fortitude");
    expect(emitted).toEqual([]);
  });
});

describe("#1699 ownSpellCast: Warded Casting's emitter", () => {
  it("a spell cast emits ownSpellCast exactly once, even with damage", async () => {
    const a = creature({ id: "emaliza", gx: 1, gy: 1, disposition: -1, items: [freeItem("Warded Casting")] });
    const t = creature({ id: "victim", gx: 3, gy: 1, disposition: 1 });
    t.actor.saves = { reflex: { roll: async () => game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } } }) } };
    const spell = { id: "spell1", system: { damage: {} }, rollDamage: async () => damageRoll(10, ["fire"]) };
    a.actor.spellcasting = { contents: [{ id: "entry1", statistic: { dc: { value: 30 } }, cast: vi.fn(async () => {}), spells: { contents: [spell] } }] };
    arena(a, t);
    await castSpellAndApplySave(a, t, "spell1", "entry1", "reflex");
    expect(emitted.map((e) => [e.trigger, e.id])).toEqual([["ownSpellCast", "warded-casting"]]);
  });
  it("a Strike is not a spell cast", async () => {
    const a = creature({ id: "emaliza", gx: 1, gy: 1, disposition: -1, items: [freeItem("Warded Casting")] });
    const t = creature({ id: "foe", gx: 2, gy: 1, disposition: 1 });
    a.actor.system.actions = [strike("success", damageRoll(5))];
    const combat = arena(a, t);
    await rollAndApplyStrike(combat, a, t);
    expect(emitted).toEqual([]);
  });
});

describe("#1699 the damage source is noted before the damage", () => {
  const balor = () => creature({ id: "balor", gx: 1, gy: 1, disposition: -1, items: [freeItem("Lifedrinker")], level: 15, hp: 90 });

  it("a Strike notes the attacker before applyDamage runs", async () => {
    const a = balor();
    const t = creature({ id: "victim", gx: 2, gy: 1, disposition: 1, level: 15, hp: 50 });
    const seen = [];
    const inner = t.actor.applyDamage;
    t.actor.applyDamage = vi.fn(async (args) => {
      const note = takeDamageSource(t.actor.id);
      seen.push(note);
      if (note) noteDamageSource(t.actor.id, note);
      return inner(args);
    });
    a.actor.system.actions = [strike("success", damageRoll(5, ["slashing"]))];
    await rollAndApplyStrike(arena(a, t), a, t);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ attackerCombatantId: "balor", kind: "strike", damageTypes: ["slashing"] });
  });
  it("a note left by a hit that did not kill is cleared, so a later hazard death has no source", async () => {
    const a = balor();
    const t = creature({ id: "victim", gx: 2, gy: 1, disposition: 1, level: 15, hp: 50 });
    const combat = arena(a, t);
    a.actor.system.actions = [strike("success", damageRoll(5))];
    await rollAndApplyStrike(combat, a, t);
    expect(takeDamageSource(t.actor.id)).toBeNull();
  });
  it("a kill by the reactor reaches the real death seam, which reads and clears the source", async () => {
    const a = balor();
    const t = creature({ id: "victim", gx: 2, gy: 1, disposition: 1, level: 15, hp: 5 });
    const combat = arena(a, t);
    const peek = [];
    const inner = t.actor.applyDamage;
    t.actor.applyDamage = vi.fn(async (args) => {
      const note = takeDamageSource(t.actor.id);
      peek.push(note?.attackerCombatantId ?? null);
      if (note) noteDamageSource(t.actor.id, note);
      return inner(args);
    });
    a.actor.system.actions = [strike("success", damageRoll(8))];
    await rollAndApplyStrike(combat, a, t);
    expect(peek).toEqual(["balor"]);
    expect(t.isDefeated).toBe(true); // the death seam ran
    expect(takeDamageSource(t.actor.id)).toBeNull(); // ... and consumed the source
  });
  it("noted source is what the died collector reads (balor kill offered, balor not offered another's kill)", () => {
    const a = balor();
    const t = creature({ id: "victim", gx: 2, gy: 1, disposition: 1, level: 15, hp: 0 });
    const combat = arena(a, t);
    noteDamageSource(t.actor.id, { attackerCombatantId: "balor", damageTypes: ["slashing"], kind: "strike" });
    expect(collectOtherDeathReactionOptions(combat, t, "died").map((o) => o.def.id)).toEqual(["lifedrinker"]);
  });
  it("a hazard-caused death has no source and Lifedrinker is not offered", async () => {
    const a = balor();
    const t = creature({ id: "victim", gx: 2, gy: 1, disposition: 1, level: 15, hp: 10 });
    const combat = arena(a, t);
    await t.actor.applyDamage({ damage: { total: 10 } }); // a hazard or persistent damage: no executor, no note
    expect(collectOtherDeathReactionOptions(combat, t, "died")).toEqual([]);
    await applyDefeatIfReducedToZero(t);
    expect(t.isDefeated).toBe(true);
  });
  it("applyBasicSaveDamage with an attacker notes it; without one it does not", async () => {
    const a = balor();
    const t = creature({ id: "victim", gx: 2, gy: 1, disposition: 1, level: 15, hp: 50 });
    arena(a, t);
    const seen = [];
    const inner = t.actor.applyDamage;
    t.actor.applyDamage = vi.fn(async (args) => {
      const note = takeDamageSource(t.actor.id);
      seen.push(note?.attackerCombatantId ?? null);
      if (note) noteDamageSource(t.actor.id, note);
      return inner(args);
    });
    await applyBasicSaveDamage(damageRoll(4), "failure", t, a);
    await applyBasicSaveDamage(damageRoll(4), "failure", t);
    expect(seen).toEqual(["balor", null]);
  });
});

describe("#1699 collectOwnEventOptions gates (pure)", () => {
  const reactorWith = (name) => creature({ id: "r", gx: 1, gy: 1, disposition: -1, items: [freeItem(name)] });
  const target = () => creature({ id: "t", gx: 2, gy: 1, disposition: 1 });
  const ids = (combat, reactor, trigger, ctx) => own.collectOwnEventOptions(combat, reactor, trigger, ctx).map((o) => o.def.id);

  it("ownStrikeHit: needs a hit, damage above 0 and Off-Guard before the hit", () => {
    const r = reactorWith("Numbing Strike");
    const combat = arena(r, target());
    const ctx = { target: target(), damageTypes: ["slashing"], offGuardBefore: true, damaged: 3, outcome: "success", distanceFeet: 5 };
    expect(ids(combat, r, "ownStrikeHit", ctx)).toEqual(["numbing-strike"]);
    expect(ids(combat, r, "ownStrikeHit", { ...ctx, damaged: 0 })).toEqual([]);
    expect(ids(combat, r, "ownStrikeHit", { ...ctx, outcome: "failure" })).toEqual([]);
    expect(ids(combat, r, "ownStrikeHit", { ...ctx, offGuardBefore: false })).toEqual([]);
    expect(ids(combat, r, "ownDamageDealt", ctx)).toEqual([]);
  });
  it("ownDamageDealt: void within 30 ft; 31 ft, fire and zero damage excluded", () => {
    const r = reactorWith("Pallid Curse");
    const combat = arena(r, target());
    const ctx = { target: target(), damageTypes: ["void"], offGuardBefore: false, damaged: 4, outcome: "failure", distanceFeet: 30 };
    expect(ids(combat, r, "ownDamageDealt", ctx)).toEqual(["pallid-curse"]);
    expect(ids(combat, r, "ownDamageDealt", { ...ctx, distanceFeet: 31 })).toEqual([]);
    expect(ids(combat, r, "ownDamageDealt", { ...ctx, damageTypes: ["fire"] })).toEqual([]);
    expect(ids(combat, r, "ownDamageDealt", { ...ctx, damaged: 0 })).toEqual([]);
  });
  it("ownSpellCast has no gate; a changed description disables the entry", () => {
    const r = reactorWith("Warded Casting");
    const combat = arena(r, target());
    expect(ids(combat, r, "ownSpellCast", {})).toEqual(["warded-casting"]);
    r.actor.items[0].system.description.value += " changed";
    expect(ids(combat, r, "ownSpellCast", {})).toEqual([]);
  });
});
