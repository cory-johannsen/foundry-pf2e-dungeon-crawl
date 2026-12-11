import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  rollAndApplyStrike,
  applyBasicSaveDamage,
  collectOtherDeathReactionOptions,
  endProseTogglesAtCombatEnd,
  setOwnEventDeps,
} from "../scripts/dungeon-combat.mjs";
import { setTriggerTable, validateTriggerTable, noteDamageSource, takeDamageSource, clearDamageSources } from "../scripts/npc-trigger-abilities.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #1699 review fix: the damage-source note must not outlive a damage or defeat step that threw.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-trigger-slice.json");
const tableEntries = validateTriggerTable(load("data/npc-trigger-abilities.json")).entries;
const freeItem = (name) => structuredClone(slice.entries.find((e) => e.name === name).item);

function creature({ id, gx, gy, disposition, items = [], hp = 40, level = 15 }) {
  const c = makeCombatant({ id, gx, gy, disposition });
  const a = c.actor;
  a.items = items;
  a.conditions = [];
  a.system.attributes.hp = { value: hp, max: 100, temp: 0 };
  a.system.details = { level: { value: level } };
  a.applyDamage = vi.fn(async ({ damage }) => {
    a.system.attributes.hp.value = Math.max(0, a.system.attributes.hp.value - (damage.total ?? 0));
  });
  c.toggleDefeated = vi.fn(async () => {
    c.isDefeated = !c.isDefeated;
  });
  return c;
}
const damageRoll = (total, types = ["slashing"]) => ({ total, instances: types.map((type) => ({ type })), alter: async (m) => damageRoll(total * m, types) });
function strike(roll) {
  const s = makeStrike(makeWeapon({ id: "w1", slug: "claw" }));
  for (const v of s.variants) {
    v.roll = vi.fn(async () => {
      game.messages.contents.push({ flags: { pf2e: { context: { outcome: "success" } } }, rolls: [{ total: 25, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] });
    });
  }
  s.damage = vi.fn(async () => roll);
  s.critical = vi.fn(async () => roll);
  return s;
}
function arena(attacker, target) {
  const combat = makeCombat(attacker, [target], { picks: {} });
  for (const c of [attacker, target]) c.parent = c.combat = combat;
  return combat;
}
const balor = () => creature({ id: "balor", gx: 1, gy: 1, disposition: -1, items: [freeItem("Lifedrinker")], hp: 90 });

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class {} };
  globalThis.foundry.utils.escapeHTML = (s) => s;
  setTriggerTable(tableEntries);
  clearDamageSources();
  setOwnEventDeps({ execute: async () => ({}) });
});
afterEach(() => {
  setTriggerTable(null);
  clearDamageSources();
  setOwnEventDeps(null);
});

describe("#1699 a throw between begin and finish leaves no damage-source note", () => {
  it("a throwing damage call leaves no note, so a later hazard kill does not offer Lifedrinker", async () => {
    const a = balor();
    const t = creature({ id: "victim", gx: 2, gy: 1, disposition: 1, hp: 10 });
    const combat = arena(a, t);
    t.actor.applyDamage = vi.fn(async () => {
      throw new Error("boom");
    });
    a.actor.system.actions = [strike(damageRoll(8))];
    await rollAndApplyStrike(combat, a, t).catch(() => {});
    expect(takeDamageSource(t.actor.id)).toBeNull();
    t.actor.system.attributes.hp.value = 0; // a hazard / persistent damage kill, no executor, no note
    expect(collectOtherDeathReactionOptions(combat, t, "died")).toEqual([]);
  });
  it("a throw in applyDefeatIfReducedToZero also leaves none", async () => {
    const a = balor();
    const t = creature({ id: "victim", gx: 2, gy: 1, disposition: 1, hp: 5 });
    const combat = arena(a, t);
    t.toggleDefeated = vi.fn(async () => {
      throw new Error("defeat boom");
    });
    a.actor.system.actions = [strike(damageRoll(8))];
    await rollAndApplyStrike(combat, a, t).catch(() => {});
    expect(takeDamageSource(t.actor.id)).toBeNull();
  });
  it("applyBasicSaveDamage with an attacker cleans up when the damage call throws", async () => {
    const a = balor();
    const t = creature({ id: "victim", gx: 2, gy: 1, disposition: 1, hp: 50 });
    arena(a, t);
    t.actor.applyDamage = vi.fn(async () => {
      throw new Error("boom");
    });
    await expect(applyBasicSaveDamage(damageRoll(4), "failure", t, a)).rejects.toThrow("boom");
    expect(takeDamageSource(t.actor.id)).toBeNull();
  });
  it("a DIFFERENT attacker's note is preserved when this call throws", async () => {
    const a = balor();
    const t = creature({ id: "victim", gx: 2, gy: 1, disposition: 1, hp: 50 });
    arena(a, t);
    t.actor.applyDamage = vi.fn(async () => {
      noteDamageSource(t.actor.id, { attackerCombatantId: "other", damageTypes: ["fire"], kind: "save" });
      throw new Error("boom");
    });
    await expect(applyBasicSaveDamage(damageRoll(4), "failure", t, a)).rejects.toThrow("boom");
    expect(takeDamageSource(t.actor.id)).toMatchObject({ attackerCombatantId: "other" });
  });
  it("the happy path still clears a surviving target's note", async () => {
    const a = balor();
    const t = creature({ id: "victim", gx: 2, gy: 1, disposition: 1, hp: 50 });
    const combat = arena(a, t);
    a.actor.system.actions = [strike(damageRoll(5))];
    await rollAndApplyStrike(combat, a, t);
    expect(takeDamageSource(t.actor.id)).toBeNull();
  });
});

describe("#1699 combat end clears the damage-source notes", () => {
  it("endProseTogglesAtCombatEnd empties the map", async () => {
    const a = balor();
    const t = creature({ id: "victim", gx: 2, gy: 1, disposition: 1 });
    const combat = arena(a, t);
    noteDamageSource(t.actor.id, { attackerCombatantId: "balor", damageTypes: [], kind: "strike" });
    await endProseTogglesAtCombatEnd(combat).catch(() => {});
    expect(takeDamageSource(t.actor.id)).toBeNull();
  });
});
