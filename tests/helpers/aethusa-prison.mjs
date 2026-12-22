// #3452: Aethusa's Prison as the pack carries it and as the live world carries it. Every number a test needs is READ from the real pack
// item (revenge-of-the-runelords-bestiary, via hazard-pack.mjs) and every hash is computed with descriptionHash, never typed.
//
// Live shape (checked against the pf2e 8.7.2 source, read-only): `system.attributes.hp.value/max` and `system.attributes.hardness` are plain numbers
// (HazardPF2e#hardness = Math.abs(system.attributes.hardness)); `items` is a Foundry Collection (iterates its values); an embedded effect keeps the
// module flag under `flags` and behind `getFlag`; `args.damage` handed to applyDamage is a DamageRoll whose `instances` is an ARRAY of DamageInstance
// (each a Roll with `.type` a string and `.total` a number; `.persistent` a boolean).
import { vi } from "vitest";
import { descriptionHash } from "../../scripts/npc-prose-table.mjs";
import { FakeCollection, liveHazard, packHazard } from "./hazard-pack.mjs";
import { tokenDoc, MODULE_ID } from "./hazard-runtime-env.mjs";

export const PACK = packHazard("aethusas-prison");
export const itemOf = (name) => PACK.items.find((i) => i.name === name);
export const textOf = (name) => itemOf(name).system.description.value;
export const ROUTINE_TEXT = PACK.system.details.routine;
export const hashOf = (text) => descriptionHash(text);
export const MAX_HP = PACK.system.attributes.hp.max;
export const HARDNESS = PACK.system.attributes.hardness;

/** A live-shaped prison actor: HP, an items Collection that grows and shrinks with createEmbeddedDocuments / deleteEmbeddedDocuments, a healing-aware applyDamage. */
export function prisonActor({ hp = MAX_HP, extraEffects = [], toggle = "works" } = {}) {
  const actor = liveHazard("aethusas-prison", { extra: { id: "act-prison", isComplex: true } });
  // Live shape (pf2e 8.7.2): an embedded item's `update` writes `system.rules` (source rules; a toggled RollOption rule keeps its state in `value`);
  // `actor.toggleRollOption(domain, option, value)` finds the rule and updates ITS item (RollOption.toggle), resolving to the value or null.
  // toggle: "works" | "noop" (the update returns without changing anything) | "throws".
  for (const item of actor.items.values()) {
    item.system = structuredClone(item.system);
    item.update = vi.fn(async (diff) => {
      if (toggle === "throws") throw new Error("update failed");
      if (toggle === "noop") return item;
      item.system.rules = structuredClone(diff["system.rules"]);
      return item;
    });
  }
  actor.toggleRollOption = vi.fn(async (domain, option, value) => {
    for (const item of actor.items.values()) {
      const rules = structuredClone(item.system.rules ?? []);
      const rule = rules.find((r) => r.key === "RollOption" && (r.domain ?? "all") === domain && r.option === option);
      if (!rule) continue;
      rule.value = value;
      return (await item.update({ "system.rules": rules })) ? value : null;
    }
    return null;
  });
  actor.system.attributes.hp.value = hp;
  let n = 0;
  const addItem = (d) => {
    const id = d._id ?? `eff${(n += 1)}`;
    const item = {
      id, ...structuredClone(d), parent: actor,
      getFlag: (m, k) => item.flags?.[m]?.[k],
      delete: vi.fn(async () => { actor.items.delete(id); }),
    };
    actor.items.set(id, item);
    return item;
  };
  // pf2e (ItemPF2e.createDocuments): an effect the actor is immune to is spliced out of the batch with only a notification; the call resolves to [] and never
  // throws. The prison's own Energy Immunity (custom Immunity, exception acid/cold/electricity/fire) is immune to every effect (#3700), so effects are dropped here.
  actor.createEmbeddedDocuments = vi.fn(async (_t, data) => data.filter((d) => d.type !== "effect").map(addItem));
  actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { for (const id of ids) actor.items.delete(id); return ids; });
  // pf2e: a negative `damage` is healing, capped at max; damage is reduced by hardness first (a heal never is).
  actor.applyDamage = vi.fn(async (args) => {
    const hp0 = actor.system.attributes.hp;
    const total = typeof args.damage === "number" ? args.damage : args.damage.total;
    const delta = total > 0 ? Math.max(0, total - HARDNESS) : total;
    hp0.value = Math.min(hp0.max, Math.max(0, hp0.value - delta));
  });
  for (const e of extraEffects) addItem(e); // seeded directly (pre-existing items are not subject to the creation check)
  return actor;
}

/** The hazard's token: 2x2 (size lg), `actor.token` set as a synthetic actor's is. */
export function prisonToken(actor, { gx = 10, gy = 10 } = {}) {
  const t = tokenDoc(actor, gx, gy, { id: "tok-prison", flags: { trapHazard: true } });
  t.width = 2;
  t.height = 2;
  actor.token = t;
  return t;
}

/** A hazard combatant for `token` (a module combatant carries the hazardCombatant flag); `delete` removes it from the combat's list. */
export function hazardCombatant(combat, token, { id = "c-prison" } = {}) {
  const flags = { [MODULE_ID]: { hazardCombatant: true } };
  const c = {
    id, name: token.actor.name, tokenId: token.id, actor: token.actor, token, isDefeated: false, flags,
    getFlag: (m, k) => flags[m]?.[k],
    delete: vi.fn(async () => { combat.combatants.splice(combat.combatants.indexOf(c), 1); }),
  };
  combat.combatants.push(c);
  return c;
}

export { FakeCollection };
