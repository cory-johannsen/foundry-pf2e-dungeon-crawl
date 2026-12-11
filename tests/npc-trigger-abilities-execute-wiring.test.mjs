import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  rollAndApplyStrike,
  castSpellAndApplySave,
  applyDefeatIfReducedToZero,
  getReactionUsed,
} from "../scripts/dungeon-combat.mjs";
import { setTriggerTable, validateTriggerTable, noteDamageSource, clearDamageSources } from "../scripts/npc-trigger-abilities.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #1699 Task 5: the dungeon-combat dispatch of the free kinds -- the real executors, deps and death/own-event seams.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-trigger-slice.json");
const tableEntries = validateTriggerTable(load("data/npc-trigger-abilities.json")).entries;

function itemOf(name, frequencyValue) {
  const raw = structuredClone(slice.entries.find((e) => e.name === name).item);
  const item = { ...raw, id: `item-${name}`, uuid: `Item.${name}`, toMessage: vi.fn(async () => {}) };
  if (item.system.frequency && frequencyValue !== undefined) item.system.frequency = { ...item.system.frequency, value: frequencyValue };
  item.update = vi.fn(async (c) => { if ("system.frequency.value" in c) item.system.frequency.value = c["system.frequency.value"]; });
  return item;
}

let created;
function creature({ id, gx, gy, disposition, items = [], hp = 40, level = 10, conditions = [] }) {
  const c = makeCombatant({ id, gx, gy, disposition });
  const a = c.actor;
  a.uuid = `Actor.${id}`;
  a.items = items;
  a.conditions = conditions.map((slug) => ({ slug }));
  a.system.attributes.hp = { value: hp, max: 100, temp: 0 };
  a.system.details = { level: { value: level } };
  a.applyDamage = vi.fn(async ({ damage, damage: d }) => {
    if (typeof damage === "number") a.system.attributes.hp.value = Math.min(100, a.system.attributes.hp.value - damage);
    else a.system.attributes.hp.value = Math.max(0, a.system.attributes.hp.value - (d.total ?? 0));
  });
  a.createEmbeddedDocuments = vi.fn(async (_t, docs) => { created.push({ id, source: docs[0] }); return docs; });
  c.toggleDefeated = vi.fn(async () => { c.isDefeated = !c.isDefeated; });
  c.parent = null;
  return c;
}
const roll = (total, types) => ({ total, instances: types.map((type) => ({ type })), alter: async (m) => roll(total * m, types) });
function strike(outcome, r) {
  const s = makeStrike(makeWeapon({ id: "w1", slug: "claw" }));
  for (const v of s.variants) v.roll = vi.fn(async () => { game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [{ total: 25, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] }); });
  s.damage = vi.fn(async () => r);
  s.critical = vi.fn(async () => r);
  return s;
}
const arena = (a, t) => { const combat = makeCombat(a, [t], { picks: {} }); for (const c of [a, t]) c.parent = c.combat = combat; return combat; };

beforeEach(() => {
  installGlobals();
  created = [];
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class {} };
  globalThis.foundry.utils.escapeHTML = (s) => s;
  globalThis.fromUuid = vi.fn(async (uuid) => {
    const d = slice.linkedEffects[uuid];
    return d ? { name: d.name, toObject: () => structuredClone({ name: d.name, type: "effect", system: { duration: d.duration, rules: d.rules }, flags: {} }) } : null;
  });
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = 55; return this; } async toMessage() {} };
  setTriggerTable(tableEntries);
  clearDamageSources();
});
afterEach(() => { setTriggerTable(null); clearDamageSources(); });

describe("#1699 free abilities through the real seams spend no reaction", () => {
  it("Lifedrinker: the balor's own kill of a level 15 creature heals it and the reaction stays unspent", async () => {
    const balorItem = itemOf("Lifedrinker");
    const balor = creature({ id: "balor", gx: 1, gy: 1, disposition: -1, items: [balorItem], level: 15, hp: 20 });
    const victim = creature({ id: "victim", gx: 2, gy: 1, disposition: 1, level: 15, hp: 0 });
    const combat = arena(balor, victim);
    noteDamageSource(victim.actor.id, { attackerCombatantId: "balor", damageTypes: ["slashing"], kind: "strike" });
    await applyDefeatIfReducedToZero(victim);
    expect(balor.actor.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ damage: -55 }));
    expect(balorItem.toMessage).toHaveBeenCalledTimes(1);
    expect(getReactionUsed(combat, "balor", combat.round)).toBeFalsy();
  });

  it("Numbing Strike: a hit on an Off-Guard target gives it the effect, anchored to Lograsi, and spends no reaction", async () => {
    const item = itemOf("Numbing Strike");
    const lograsi = creature({ id: "lograsi", gx: 1, gy: 1, disposition: -1, items: [item] });
    const foe = creature({ id: "foe", gx: 2, gy: 1, disposition: 1, conditions: ["off-guard"] });
    const combat = arena(lograsi, foe);
    lograsi.actor.system.actions = [strike("success", roll(7, ["cold"]))];
    await rollAndApplyStrike(combat, lograsi, foe);
    expect(created.map((c) => [c.id, c.source.name])).toEqual([["foe", "Effect: Numbing Strike"]]);
    expect(created[0].source.system.context.origin.actor).toBe("Actor.lograsi");
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    expect(getReactionUsed(combat, "lograsi", combat.round)).toBeFalsy();
  });

  it("Pallid Curse: void spell damage within 30 ft rolls the save and applies the failure effect; the GM is told about the undead rise", async () => {
    const item = itemOf("Pallid Curse", 1);
    const guardian = creature({ id: "guardian", gx: 1, gy: 1, disposition: -1, items: [item] });
    const victim = creature({ id: "victim", gx: 3, gy: 1, disposition: 1 });
    victim.actor.saves = { fortitude: { roll: async () => game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } } }) } };
    const spell = { id: "spell1", system: { damage: {} }, rollDamage: async () => roll(10, ["void"]) };
    guardian.actor.spellcasting = { contents: [{ id: "entry1", statistic: { dc: { value: 30 } }, cast: async () => {}, spells: { contents: [spell] } }] };
    const combat = arena(guardian, victim);
    await castSpellAndApplySave(guardian, victim, "spell1", "entry1", "fortitude");
    expect(created.map((c) => c.source.name)).toContain("Effect: Pallid Curse (Failure)");
    const eff = created.find((c) => c.source.name === "Effect: Pallid Curse (Failure)").source;
    expect(eff.system.rules.find((r) => r.flag === "pallidCurse").selection).toBe(5);
    expect(item.system.frequency.value).toBe(0);
    expect(ChatMessage.create.mock.calls.some(([m]) => /rises as an undead/.test(m.content) && Array.isArray(m.whisper))).toBe(true);
    expect(getReactionUsed(combat, "guardian", combat.round)).toBeFalsy();
  });
});
