// #2832: shared fixtures for Consume Soul. The item comes from the REAL pf2e 8.7.2 Obcisidaemon actor (Monster Core 2), read through
// tools/lib/pf2e-data-dir.mjs (a missing or wrong-version checkout fails loudly). The foes and the effect documents are hand-built stand-ins.
//
// Live shapes (checked against pf2e 8.7.2 and the module's own readers):
//   - an action item's `slug` is null in the pack and `item.slug` is set on a prepared item; `system.frequency` is null for Consume Soul in both;
//     `item.traits` is a Set live, `system.traits.value` an Array.
//   - `actor.system.attributes.weaknesses` / `resistances` / `immunities` are derived Arrays of objects ({ type, value, exceptions } / { type, exceptions });
//     live adds `exceptions`, and `actor.traits` is a Set of strings next to `system.traits.value` (an Array).
//   - `actor.itemTypes.effect` / `.weapon` / `.spellcastingEntry` are Arrays; an effect's marker is `flags[module].consumeSoul`.
//   - `combat.combatants` is a Foundry Collection (a Map iterating its values) live, an Array in the older fixtures.
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { checkPf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, turnState, MODULE_ID, G } from "./feat-execution-fixture.mjs";
import { actionItemSlug } from "../../scripts/combat-primitives.mjs";
import { featGatingTraits, pf2eDistanceFeet, setAbilityRecharge } from "../../scripts/combat-leaves.mjs";
import { isAbilityRecharged } from "../../scripts/combat-leaves-2.mjs";
import { detectableOpponents, npcStrikeActions } from "../../scripts/combat-leaves-3.mjs";

export { turnState, MODULE_ID, G };

const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);
export const OBCISIDAEMON = JSON.parse(readFileSync(`${check.packsDir}/pathfinder-monster-core-2/obcisidaemon.json`, "utf8"));
export const SOUL_HASH = "04a9d9251624fc";

/** The real Consume Soul item (pack source shape). */
export const packSoulItem = () => structuredClone(OBCISIDAEMON.items.find((i) => i.name === "Consume Soul"));

/** The item as the module reads it: the pack shape with an id, or the live shape (slug, traits Set). */
export function soulItem({ live = false, id = "cs1" } = {}) {
  const item = { ...packSoulItem(), id, uuid: `Actor.daemon.Item.${id}`, slug: null };
  if (live) {
    item.slug = "consume-soul";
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

/** The Roll the self-heal builds: `new Roll(formula, data).evaluate()` with a fixed total; records every formula. */
export function installRoll(total = 100) {
  const formulas = [];
  globalThis.Roll = class {
    constructor(formula) {
      this.formula = formula;
      formulas.push(formula);
    }
    async evaluate() {
      this.total = total;
      return this;
    }
    async toMessage() {}
  };
  return formulas;
}

/**
 * The board: the Obcisidaemon `daemon` (agent, acting) at gx 0 and foes at the given columns, row `gy` 1.
 *   hp: { value, max } (default 425/425); weapon: true gives the real Halberd item and a ready melee Halberd Strike; spell: true a spellcasting entry;
 *   markers: [{ mode: "spell" } | { mode: "weapon", rune, weaponId? }] the Consume Soul effects already on the creature;
 *   foes: [{ id, gx, weaknesses = [], resistances = [], immunities = [], traits = [], hp = 100 }].
 * `live` switches to the live shapes (Collection combatants, slug and traits Set on the item, weakness rows with `exceptions`, actor.traits Set).
 */
export function soulSetup({
  live = false, actions = 3, picks = [], hp = { value: 425, max: 425 }, weapon = true, spell = true, markers = [], foes = [{ id: "foe", gx: 2 }],
  healTotal = 100, initiative = 20,
} = {}) {
  installGlobals();
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.userId = "u1";
  const formulas = installRoll(healTotal);
  globalThis.fromUuid = vi.fn(async () => null);

  const item = soulItem({ live });
  const halberd = { id: "halberd1", slug: "halberd", name: "Halberd", type: "weapon", isMelee: true, system: { slug: "halberd", category: "martial", traits: { value: [] }, damageRolls: { a: { damageType: "slashing" } } } };
  const strike = makeStrike(halberd);
  strike.label = "Halberd";
  const daemon = makeCombatant({ id: "daemon", gx: 0, gy: 1, disposition: -1, action: [item], actions: weapon ? [strike] : [] });
  daemon.name = "Obcisidaemon";
  daemon.initiative = initiative;
  const actor = daemon.actor;
  actor.name = "Obcisidaemon";
  actor.items = [item];
  actor.itemTypes.weapon = weapon ? [halberd] : [];
  actor.itemTypes.spellcastingEntry = spell ? [{ id: "sp1", type: "spellcastingEntry" }] : [];
  actor.system.attributes.hp = { value: hp.value, max: hp.max, temp: 0 };
  actor.system.details = { level: { value: 19 } };
  const mkEffect = (m, i) => ({
    id: `fx${i}`, type: "effect", name: `Effect: Consume Soul (${m.mode})`,
    flags: { [MODULE_ID]: { consumeSoul: { mode: m.mode, ...(m.rune ? { rune: m.rune } : {}), ...(m.mode === "weapon" ? { weaponId: m.weaponId ?? "halberd1" } : {}), settled: m.settled ?? false } } },
  });
  actor.itemTypes.effect = markers.map(mkEffect);
  const created = [];
  actor.createEmbeddedDocuments = vi.fn(async (_type, sources) => {
    created.push(...sources);
    return sources.map((s, i) => ({ ...s, id: `new${created.length + i}` }));
  });
  actor.applyDamage = vi.fn(async ({ damage }) => {
    actor.system.attributes.hp.value = Math.min(actor.system.attributes.hp.max, actor.system.attributes.hp.value - damage);
  });
  actor.itemUpdates = [];
  item.update = vi.fn(async () => {});
  item.toMessage = vi.fn(async () => {});

  const foeCombatants = foes.map((f) => {
    const c = makeCombatant({ id: f.id, gx: f.gx, gy: f.gy ?? 1, disposition: 1, type: f.type ?? "character" });
    c.initiative = 5;
    c.name = f.id;
    c.actor.name = f.id;
    const rows = (list) => list.map((r) => (live ? { exceptions: [], ...r } : { ...r }));
    c.actor.system.attributes = {
      hp: { value: f.hp ?? 100, max: f.hp ?? 100, temp: 0 },
      weaknesses: rows(f.weaknesses ?? []),
      resistances: rows(f.resistances ?? []),
      immunities: rows(f.immunities ?? []).map(({ value: _v, ...r }) => r),
    };
    c.actor.system.traits = { ...c.actor.system.traits, value: [...(f.traits ?? [])] };
    if (live) c.actor.traits = new Set(f.traits ?? []);
    return c;
  });

  const combat = makeCombat(daemon, foeCombatants, { picks, actionsRemaining: actions, width: 30 });
  const everyone = [daemon, ...foeCombatants];
  combat.turns = everyone;
  combat.combatants = live ? new Collection(everyone) : everyone;
  return { combat, daemon, actor, item, halberd, foes: foeCombatants, created, formulas };
}

/** The injected collaborators with the REAL leaf functions; the heal and the usage card are scripted unless overridden. */
export function realSoulCore(overrides = {}) {
  const calls = { heal: [], usage: [] };
  const core = {
    detectableOpponents, pf2eDistanceFeet, npcStrikeActions, isAbilityRecharged, setAbilityRecharge, actionItemSlug, featGatingTraits,
    applyNpcSelfHeal: vi.fn(async (combatant, item, descriptor) => {
      calls.heal.push({ formula: descriptor.params.formula, item: item.name });
      return { performed: true, healed: 100, text: "heals 100 HP", tone: "success", target: combatant };
    }),
    postNpcSelfUsage: vi.fn(async (item) => { calls.usage.push(item.name); }),
    worldTime: () => 1000,
    ...overrides,
  };
  return { core, calls };
}

/** Persists `pick` as the turn's pick and returns the pending turn (the way the model's choice reaches the real builder). */
export async function pending(api, s, pick) {
  if (pick) turnState(s.combat).maneuverPicks = [pick];
  return api.getPendingAgentTurn(s.combat);
}

export const soulPick = () => ({ type: "npcSelf", slug: "consume-soul", targetId: null, rationale: "soul" });
