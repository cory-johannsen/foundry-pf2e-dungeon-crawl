// #2272: shared fixtures for Irabel of Eiseth (Asp Stance, Flurry of Blows). The items, the Fist strike and the stance effect are the
// REAL pf2e 8.7.2 pack documents, read through tools/lib/pf2e-data-dir.mjs (a missing or wrong-version checkout fails loudly).
//
// Live shapes (checked against pf2e 8.7.2, /srv/foundry/data/Data/systems/pf2e/pf2e.mjs, and the pack):
//   - an NPC `melee` item has NO `system.category` (MeleePF2e defines isMelee/isRanged/traits getters only); `system.traits.value`
//     is an Array in system data and `item.traits` a Set; `item.slug` is `system.slug`, null in the pack (`slug: null`).
//   - the Strike's damage domains are `getAttackDamageDomains(item)` (pf2e.mjs ~20262): see strikeDamageDomains below, a copy.
//   - an effect's rules are applied by `DamageAlteration` through `synthetics.damageAlterations[selector]` for every selector of the
//     alteration, extracted for the strike's domains in `applyBaseDamageAlterations` (pf2e.mjs ~989, via processBaseDamage).
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { requirePf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";
import { installGlobals, makeCombatant, makeCombat, turnState, MODULE_ID } from "./feat-execution-fixture.mjs";
import { attackRoll, damageRoll, FakeDamageRoll } from "./paired-shots-fixture.mjs";

export { turnState, MODULE_ID };

const { packsDir } = requirePf2eDataDir();
const read = (rel) => JSON.parse(readFileSync(`${packsDir}/${rel}`, "utf8"));
export const IRABEL = read("the-dead-gods-hand-bestiary/adventuring-companions/irabel-of-eiseth.json");
export const ASP_EFFECT = read("bestiary-effects/effect-asp-stance-irabel.json");
export const ASP_EFFECT_UUID = `Compendium.pf2e.bestiary-effects.Item.${ASP_EFFECT._id}`;
/** The Monk feat of the same name: different wording and a character item; neither table may match it. */
export const MONK_ASP_STANCE = read("feats/class/monk/level-6/asp-stance.json");
/** The Monk class feature Flurry of Blows (a character feat; its own text and a different hash). */
export const MONK_FLURRY = read("class-features/flurry-of-blows.json");

const packItem = (name) => IRABEL.items.find((i) => i.name === name);
const sluggify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

/** pf2e 8.7.2 getAttackDamageDomains (pf2e.mjs ~20262) for a melee NPC attack, without weapon group, base type and proficiency rank. */
export function strikeDamageDomains(item) {
  const action = item.system.action ?? "strike";
  const kind = item.isMelee ? "melee" : "ranged";
  const slug = item.slug ?? sluggify(item.name);
  const category = (item.system.traits?.value ?? []).includes("unarmed") ? "unarmed" : "weapon";
  return [`${item.id}-damage`, `${item.id}-${kind}-damage`, `${slug}-damage`, `${kind}-${action}-damage`, `${kind}-damage`, `${category}-damage`, "attack-damage", `${action}-damage`, "damage"];
}

/** The damage type the system builds for `item` while `effects` (the actor's live effects) are on the actor: the base roll's type, or an overriding DamageAlteration whose selector is one of the Strike's real domains. */
export function alteredDamageType(item, effects) {
  const domains = new Set(strikeDamageDomains(item));
  let type = Object.values(item.system.damageRolls)[0].damageType;
  for (const effect of effects) {
    for (const rule of effect.system?.rules ?? []) {
      if (rule.key !== "DamageAlteration" || rule.mode !== "override" || rule.property !== "damage-type") continue;
      if ((rule.selectors ?? []).some((s) => domains.has(s))) type = rule.value;
    }
  }
  return type;
}

/** The pack effect as the `fromUuid` document the module reads: `toObject()` gives the pack source. */
export function effectDoc() {
  return { slug: "effect-asp-stance-irabel", name: ASP_EFFECT.name, toObject: () => structuredClone(ASP_EFFECT) };
}

const itemFor = (name, id, { live = false } = {}) => {
  const base = structuredClone(packItem(name));
  // live: a prepared item has `frequency.value` (the use counter, = max); the compendium source has only max/per.
  if (live && base.system.frequency) base.system.frequency.value = base.system.frequency.max;
  return {
    ...base, id, uuid: `Actor.irabel.Item.${id}`, slug: live ? sluggify(name) : null,
    update: vi.fn(async function (changes) { if ("system.frequency.value" in changes) this.system.frequency.value = changes["system.frequency.value"]; }),
    toMessage: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }),
  };
};

/**
 * Irabel at (0,1) with her real Asp Stance, Flurry of Blows and Fist, and foes at `foes[].gx`. Each Fist Strike roll is scripted from
 * `outcomes[n]` (n = the Strike's order); its damage is one held roll whose type is the system's real altered type for the effects
 * on Irabel when the damage is rolled (`alteredDamageType`), total `damage` (`critical` on a critical hit).
 */
export function irabelSetup({
  outcomes = ["success", "success"], damage = 8, critical = 16, actions = 3, mapIncrement = 0, picks = [], live = false, effects = [],
  foes = [{ id: "foe", gx: 1 }], fistTraits = null, aspStance = null, flurry = null, withFlurry = true, withStance = true, extraItems = [],
} = {}) {
  installGlobals();
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.userId = "u1";
  globalThis.CONFIG.Dice.rolls = [FakeDamageRoll];
  const docs = { [ASP_EFFECT_UUID]: effectDoc() };
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 1; return this; } };

  const fistSource = structuredClone(packItem("Fist"));
  if (fistTraits) fistSource.system.traits.value = fistTraits;
  const fist = {
    ...fistSource, id: packItem("Fist")._id, uuid: "Actor.irabel.Item.fist", slug: live ? "fist" : null, isMelee: true, isRanged: false,
    ...(live ? { traits: new Set(fistSource.system.traits.value) } : {}),
  };
  const stanceItem = aspStance ?? itemFor("Asp Stance", "asp1", { live });
  const flurryItem = flurry ?? itemFor("Flurry of Blows", "flurry1", { live });
  const rolled = [];
  const strike = {
    type: "strike", ready: true, slug: "fist", label: "Fist", item: fist, totalModifier: 10, traits: [], variants: [0, 1, 2].map(() => ({ roll: null })),
    damage: null, critical: null,
  };
  strike.variants.forEach((variant, v) => {
    variant.roll = vi.fn(async (args) => {
      rolled.push({ variant: v, args });
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: outcomes[Math.min(rolled.length - 1, outcomes.length - 1)] } } }, rolls: [attackRoll()] });
    });
  });
  strike.damage = vi.fn(async () => damageRoll([{ type: alteredDamageType(fist, irabel.actor.itemTypes.effect), total: damage }], { live: true }));
  strike.critical = vi.fn(async () => damageRoll([{ type: alteredDamageType(fist, irabel.actor.itemTypes.effect), total: critical }], { live: true }));

  const irabel = makeCombatant({ id: "irabel", gx: 0, gy: 1, disposition: -1, action: [...(withStance ? [stanceItem] : []), ...(withFlurry ? [flurryItem] : []), ...extraItems], actions: [strike], effect: effects });
  irabel.name = "Irabel of Eiseth";
  irabel.initiative = 15;
  const actor = irabel.actor;
  actor.name = "Irabel of Eiseth";
  actor.system.details = { level: { value: 3 } };
  actor.items = [fist, stanceItem, flurryItem];
  let next = 0;
  actor.createEmbeddedDocuments = vi.fn(async (_t, sources) => sources.map((s) => {
    const doc = { ...structuredClone(s), id: `fx${next++}`, slug: s.system?.slug ?? null, delete: vi.fn(async () => { actor.itemTypes.effect.splice(actor.itemTypes.effect.indexOf(doc), 1); }) };
    actor.itemTypes.effect.push(doc);
    return doc;
  }));
  actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => {
    for (const id of ids) {
      const at = actor.itemTypes.effect.findIndex((e) => e.id === id);
      if (at >= 0) actor.itemTypes.effect.splice(at, 1);
    }
  });

  const foeCombatants = foes.map((f) => {
    const c = makeCombatant({ id: f.id, gx: f.gx, gy: f.gy ?? 1, disposition: 1, type: f.type ?? "character" });
    c.initiative = 5;
    c.name = f.id;
    c.actor.name = f.id;
    c.actor.system.attributes.hp = { value: f.hp ?? 100, max: f.hp ?? 100, temp: 0 };
    c.actor.attributes = { hp: { value: f.hp ?? 100, temp: 0 }, resistances: [], immunities: [] };
    c.actor.applied = [];
    c.toggleDefeated = vi.fn(async function () { this.isDefeated = true; });
    c.actor.applyDamage = vi.fn(async (args) => {
      const instances = (args.damage.instances ?? []).map((i) => ({ type: i.type, total: i.total }));
      c.actor.applied.push(instances);
      c.actor.system.attributes.hp.value -= instances.reduce((s, i) => s + i.total, 0);
    });
    return c;
  });
  const combat = makeCombat(irabel, foeCombatants, { picks, actionsRemaining: actions, mapIncrement, width: 12 });
  combat.turns = [irabel, ...foeCombatants];
  return { combat, irabel, actor, foes: foeCombatants, items: { stance: stanceItem, flurry: flurryItem, fist }, strike, rolled };
}

/** Persists `pick` as the turn's pick and returns the pending turn (the way the model's choice reaches the real builder). */
export async function pending(api, s, pick) {
  if (pick) turnState(s.combat).maneuverPicks = [pick];
  return api.getPendingAgentTurn(s.combat);
}

export { G } from "./feat-execution-fixture.mjs";
