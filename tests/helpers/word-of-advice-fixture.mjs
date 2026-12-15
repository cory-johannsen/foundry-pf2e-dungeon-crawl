// #2831: shared fixtures for Word of Advice. The four tiers' items come from the REAL pf2e 8.7.2 Vizier dragon actors (Lost Omens Draconic Codex),
// read through tools/lib/pf2e-data-dir.mjs (a missing or wrong-version checkout fails loudly). The ally and foe actors are hand-built stand-ins.
//
// Live shapes (checked against pf2e 8.7.2 and the module's own readers):
//   - an action item's `slug` is null in the pack and `item.slug` is set on a prepared item; `system.frequency` is { max, per } in the pack and
//     gains `value` (the use counter, = max when unspent) on the live item; `item.traits` is a Set, `system.traits.value` an Array.
//   - `combat.combatants` is a Foundry Collection (a Map keyed by id: iterates its values, has filter/find/some) live, an Array in the older fixtures.
//   - `actor.conditions` is a collection of condition items that carry a `slug` (iterated by actorHasCondition).
//   - a combatant's `actor` may be null (a token whose actor was deleted); `getFlag(scope, "agentControlled")` is truthy only for module-controlled ones.
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { checkPf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, turnState, MODULE_ID, G } from "./feat-execution-fixture.mjs";
import { attackRoll, damageRoll } from "./paired-shots-fixture.mjs";
import { combatantAllies, actorHasCondition, actionItemSlug } from "../../scripts/combat-primitives.mjs";
import { featGatingTraits, pf2eDistanceFeet, setAbilityRecharge } from "../../scripts/combat-leaves.mjs";
import { isAbilityRecharged, inStrikeReach } from "../../scripts/combat-leaves-2.mjs";
import { detectableOpponents, npcStrikeActions } from "../../scripts/combat-leaves-3.mjs";
import { bestMoveMode } from "../../scripts/hear-and-understand.mjs";
import { applyMoveBonusDamage } from "../../scripts/npc-move-trailing.mjs";

export { turnState, MODULE_ID, G };

const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);
const readActor = (file) => JSON.parse(readFileSync(`${check.packsDir}/lost-omens-bestiary/draconic-codex/vizier/${file}.json`, "utf8"));

/** The four distinct texts: the actors that carry each (plain and Spellcaster share the text), the pinned hash and the extra dice. */
export const TIERS = {
  archdragon: { files: ["vizier-archdragon", "vizier-archdragon-spellcaster"], hash: "047021b2f66beb", dice: "6d6" },
  ancient: { files: ["vizier-dragon-ancient", "vizier-dragon-ancient-spellcaster"], hash: "0ceef517c5ff1d", dice: "4d6" },
  adult: { files: ["vizier-dragon-adult", "vizier-dragon-adult-spellcaster"], hash: "1c97353629c571", dice: "3d6" },
  young: { files: ["vizier-dragon-young", "vizier-dragon-young-spellcaster"], hash: "0e742f54030472", dice: "2d6" },
};
export const VIZIER = Object.fromEntries(Object.entries(TIERS).map(([tier, t]) => [tier, t.files.map(readActor)]));

/** The real Word of Advice item of `actor` (pack source shape). */
export const packWordItem = (actor) => structuredClone(actor.items.find((i) => i.name === "Word of Advice"));

/** The item as the module reads it: the pack shape with an id, or the live shape (slug, use counter, traits Set). `frequencyValue` sets the live counter. */
export function wordItem(tier, { live = false, id = "woa1", frequencyValue = null, actor = VIZIER[tier][0] } = {}) {
  const src = packWordItem(actor);
  const item = { ...src, id, uuid: `Actor.dragon.Item.${id}`, slug: null };
  if (live) {
    item.slug = "word-of-advice";
    item.system.frequency.value = frequencyValue ?? item.system.frequency.max;
    item.traits = new Set(item.system.traits.value);
  }
  return item;
}

/** A Foundry Collection stand-in: a Map of id -> document that iterates its values. */
export class Collection extends Map {
  constructor(docs = []) {
    super(docs.map((d) => [d.id, d]));
  }
  [Symbol.iterator]() {
    return this.values();
  }
  get contents() {
    return [...this.values()];
  }
  filter(fn) {
    return this.contents.filter(fn);
  }
  find(fn) {
    return this.contents.find(fn);
  }
  some(fn) {
    return this.contents.some(fn);
  }
  map(fn) {
    return this.contents.map(fn);
  }
}

/** The system's DamageRoll as the module's extra-damage call builds it: parses `(NdM)[type]`, rolls N x 4 per die average stand-in, and `alter(m, a)` doubles. */
export class FakeDiceRoll {
  constructor(formula) {
    this.formula = formula;
    this.instances = [];
    this.total = 0;
    this.altered = 1;
  }
  async evaluate() {
    const m = /^\((\d+)d(\d+)\)\[(\w+)\]$/.exec(this.formula);
    if (!m) throw new Error(`FakeDiceRoll cannot parse ${this.formula}`);
    this.total = Number(m[1]) * 4;
    this.dice = Number(m[1]);
    this.instances = [{ type: m[3], total: this.total }];
    return this;
  }
  async alter(multiplier, addend) {
    const next = new FakeDiceRoll(this.formula);
    next.dice = this.dice;
    next.altered = multiplier;
    next.total = this.total * multiplier + addend;
    next.instances = [{ type: this.instances[0].type, total: next.total }];
    return next;
  }
}
Object.defineProperty(FakeDiceRoll, "name", { value: "DamageRoll" });

/** A ready melee Strike action (three MAP variants) with the shape the module's Strike readers use. */
export function meleeStrike(slug = "longsword", { reach = null, ready = true } = {}) {
  const item = { id: `item-${slug}`, slug, type: "weapon", isMelee: true, system: { traits: { value: [] }, damageRolls: { a: { damageType: "slashing" } } } };
  const strike = makeStrike(item, { reach });
  strike.ready = ready;
  strike.label = slug;
  strike.totalModifier = 10;
  return strike;
}

/**
 * The board: the Vizier dragon `dragon` (agent, acting) at gx 0, allies and foes at the given columns, row `gy` 1.
 *   allies: { id, gx, gy?, agent = true, strikes = [slug...], speed = 30, conditions = [], defeated = false, force?, noActor = false, rangedOnly = false }
 *   foes:   { id, gx, gy?, hp = 100 }
 * `outcomes`: the ally Strike's outcome by Strike order. `live`: the live shapes (Collection combatants and conditions, prepared item).
 */
export function wordSetup({
  tier = "young", live = false, actions = 3, picks = [], allies = [{ id: "ally", gx: 3 }], foes = [{ id: "foe", gx: 4 }], outcomes = ["success"],
  mapIncrement = 0, actor = VIZIER[tier][0],
} = {}) {
  installGlobals();
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.userId = "u1";
  globalThis.CONFIG.Dice.rolls = [FakeDiceRoll];
  globalThis.fromUuid = vi.fn(async () => null);
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = Number(String(this.formula).replace(/\D/g, "")) || 1; return this; } };

  const item = wordItem(tier, { live, actor });
  const dragon = makeCombatant({ id: "dragon", gx: 0, gy: 1, disposition: -1, action: [item] });
  dragon.name = actor.name;
  dragon.initiative = 20;
  dragon.actor.name = actor.name;
  dragon.actor.items = [item];
  dragon.actor.system.details = { level: { value: actor.system.details.level.value } };

  const rolled = [];
  const strikesBySlug = [];
  const mkAlly = (a) => {
    const strikes = (a.strikes ?? ["longsword"]).map((slug) => {
      const st = meleeStrike(slug);
      if (a.rangedOnly) st.item.system.range = { increment: 30 };
      st.variants.forEach((variant, v) => {
        variant.roll = vi.fn(async (args) => {
          const n = rolled.length;
          rolled.push({ allyId: a.id, slug, variant: v, args });
          globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: outcomes[Math.min(n, outcomes.length - 1)] } } }, rolls: [attackRoll()] });
        });
      });
      st.damage = vi.fn(async () => damageRoll([{ type: "slashing", total: 8 }], { live: true }));
      st.critical = vi.fn(async () => damageRoll([{ type: "slashing", total: 16 }], { live: true }));
      strikesBySlug.push(st);
      return st;
    });
    const c = makeCombatant({ id: a.id, gx: a.gx, gy: a.gy ?? 1, disposition: -1, actions: strikes, speed: a.speed ?? 30 });
    c.name = a.id;
    c.initiative = 10;
    c.actor.name = a.id;
    c.actor.system.attributes.hp = { value: 30, max: 30, temp: 0 };
    const flags = { agentControlled: a.agent !== false };
    c.getFlag = (_m, key) => flags[key];
    c.isDefeated = !!a.defeated;
    const conditions = (a.conditions ?? []).map((slug) => ({ slug }));
    c.actor.conditions = live ? new Collection(conditions.map((x, i) => ({ ...x, id: `cond${i}` }))) : conditions;
    if (a.speed === 0) c.actor.system.movement.speeds = {};
    if (a.noActor) c.actor = null;
    return c;
  };
  const allyCombatants = allies.map(mkAlly);

  const foeCombatants = foes.map((f) => {
    const c = makeCombatant({ id: f.id, gx: f.gx, gy: f.gy ?? 1, disposition: 1, type: "character" });
    c.initiative = 5;
    c.name = f.id;
    c.actor.name = f.id;
    c.actor.system.attributes.hp = { value: f.hp ?? 100, max: f.hp ?? 100, temp: 0 };
    c.actor.attributes = { hp: { value: f.hp ?? 100, temp: 0 }, resistances: [], immunities: [] };
    c.actor.applied = [];
    c.toggleDefeated = vi.fn(async function () { this.isDefeated = true; });
    c.actor.applyDamage = vi.fn(async (args) => {
      const instances = (args.damage.instances ?? []).map((i) => ({ type: i.type, total: i.total }));
      c.actor.applied.push({ instances, formula: args.damage.formula ?? null, outcome: args.outcome ?? null, altered: args.damage.altered ?? 1 });
      c.actor.system.attributes.hp.value -= instances.reduce((s, i) => s + i.total, 0);
    });
    return c;
  });

  const combat = makeCombat(dragon, [...allyCombatants, ...foeCombatants], { picks, actionsRemaining: actions, mapIncrement, width: 30 });
  const flagWrites = [];
  const realSetFlag = combat.setFlag;
  combat.setFlag = async (m, key, value) => {
    flagWrites.push(key);
    return realSetFlag(m, key, value);
  };
  const everyone = [dragon, ...allyCombatants, ...foeCombatants];
  combat.turns = everyone;
  combat.combatants = live ? new Collection(everyone) : everyone;
  return { combat, dragon, item, allies: allyCombatants, foes: foeCombatants, rolled, flagWrites, strikes: strikesBySlug };
}

/** The injected collaborators with the REAL leaf functions; the Stride and Strike series are scripted fakes unless overridden. */
export function realCore(setup, overrides = {}) {
  const calls = { strides: [], series: [], afterDamage: [], order: [] };
  const core = {
    combatantAllies, actorHasCondition, actionItemSlug, featGatingTraits, pf2eDistanceFeet, setAbilityRecharge, isAbilityRecharged, inStrikeReach,
    detectableOpponents, npcStrikeActions, bestMoveMode, applyMoveBonusDamage,
    DamageRoll: FakeDiceRoll,
    afterDamage: vi.fn(async (t) => { calls.afterDamage.push(t.id); }),
    // the Stride: the mover steps `squares` columns toward the foe (never onto it) and the status is "moved"
    strideByPosture: vi.fn(async (_combat, mover, posture, foe, opts) => {
      calls.strides.push({ moverId: mover.id, posture, foeId: foe.id, mode: opts?.mode });
      calls.order.push("stride");
      if (overrides.strideStatus) { if (overrides.strideStatus === "throw") throw new Error("stride blew up"); if (overrides.strideStatus !== "moved") return overrides.strideStatus; }
      const target = foe.token.x - G;
      const next = Math.min(mover.token.x + 6 * G, target);
      if (next <= mover.token.x) return "no-speed";
      mover.token.x = next;
      return "moved";
    }),
    // the Strike series: records its arguments and returns the scripted outcomes
    npcStrikeSeries: vi.fn(async (_combat, mover, foe, slug, variants) => {
      calls.series.push({ moverId: mover.id, foeId: foe.id, slug, variants: [...variants] });
      calls.order.push("strike");
      const outcome = overrides.outcome ?? "success";
      return variants.map(() => outcome);
    }),
    ...overrides.core,
  };
  void setup;
  return { core, calls };
}

/** Persists `pick` as the turn's pick and returns the pending turn (the way the model's choice reaches the real builder). */
export async function pending(api, s, pick) {
  if (pick) turnState(s.combat).maneuverPicks = [pick];
  return api.getPendingAgentTurn(s.combat);
}

/** The `dungeon-combat.mjs` entry as the wiring tests drive it. */
export const wordPick = (targetId = "ally") => ({ type: "npcSelf", slug: "word-of-advice", targetId, rationale: "word" });

export { pf2eDistanceFeet };
