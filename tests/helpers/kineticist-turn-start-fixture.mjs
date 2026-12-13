// #2166: fixtures for the turn-start feats (Imperious Aura, Effortless Impulse). The feats are the REAL pf2e 8.7.2 pack items
// read from the pinned local data directory (tools/lib/pf2e-data-dir.mjs); the actor, effect and combat shapes are the LIVE
// ones (checked read-only against the live world and pf2e.mjs, see the #2166 report): `actor.items` an EmbeddedCollection
// (a Map that iterates its values), `itemTypes.<type>` Arrays, `item.slug` a derived getter (absent in the pack JSON),
// `item.uuid` `Actor.<id>.Item.<id>`, an effect's compendium source in `_stats.compendiumSource`.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { vi } from "vitest";

export const MODULE_ID = "pf2e-dungeon-crawl";

export const sluggify = (name) =>
  String(name).toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** Foundry's Collection: a Map whose iterator yields the values. */
export class FakeCollection extends Map {
  constructor(docs = []) {
    super(docs.map((d) => [d.id, d]));
  }
  [Symbol.iterator]() {
    return this.values();
  }
  get contents() {
    return [...this.values()];
  }
}

/** The pack JSON of the kineticist feat with this slug (its file name), or null. */
export function packKineticFeat(packsDir, slug) {
  const root = path.join(packsDir, "feats", "class", "kineticist");
  for (const level of readdirSync(root)) {
    const file = path.join(root, level, `${slug}.json`);
    if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  }
  return null;
}

/** The pack JSON of a feat-effects item by file slug. */
export function packFeatEffect(packsDir, slug) {
  return JSON.parse(readFileSync(path.join(packsDir, "feat-effects", `${slug}.json`), "utf8"));
}

/** A live-shaped embedded feat item built from pack JSON (`slug` derived from the name, as ItemPF2e does). */
export function liveFeat(json, actorId = "kin") {
  return { id: json._id, type: "feat", name: json.name, slug: sluggify(json.name), uuid: `Actor.${actorId}.Item.${json._id}`, system: structuredClone(json.system), flags: {} };
}

/** A live-shaped embedded effect item. `fromItem` makes it the effect of that feat (origin item + compendium source). */
export function liveEffect({ id, name, slug = sluggify(name), traits = [], originItem = null, compendiumSource = null }) {
  return { id, type: "effect", name, slug, uuid: `Actor.kin.Item.${id}`, system: { traits: { value: traits }, context: originItem ? { origin: { item: originItem } } : null }, _stats: { compendiumSource }, flags: {} };
}

const gateItem = (slug) => ({ id: `item-${slug}`, type: "feature", name: slug, slug, system: {}, flags: {} });

/**
 * A kineticist character combatant in a module combat. `feats`/`effects` are live-shaped items; `aura` adds the
 * `effect-kinetic-aura` effect item; `flags` seeds the actor's module flags (`sustaining`).
 */
export function makeKineticist({ id = "kin", feats = [], effects = [], aura = true, actorFlags = {}, agent = true, items = [] } = {}) {
  const auraEffect = aura ? [liveEffect({ id: "aura1", name: "Effect: Kinetic Aura", slug: "effect-kinetic-aura" })] : [];
  const allEffects = [...auraEffect, ...effects];
  const all = [gateItem("kinetic-gate"), gateItem("air-gate"), ...feats, ...allEffects, ...items];
  const actorStore = { [MODULE_ID]: { ...actorFlags } };
  const actor = {
    id,
    uuid: `Actor.${id}`,
    type: "character",
    name: "Kineticist",
    conditions: [],
    items: new FakeCollection(all),
    itemTypes: { feat: feats, effect: allEffects, action: [], weapon: [] },
    rollOptions: { all: {} },
    system: { attributes: { hp: { value: 30, max: 30 } }, traits: { value: [], size: { value: "med" } } },
    flags: {},
    getFlag: (scope, key) => actorStore[scope]?.[key],
    setFlag: vi.fn(async (scope, key, value) => { actorStore[scope] = { ...(actorStore[scope] ?? {}), [key]: value }; }),
    // recordSustaining writes `flags.pf2e-dungeon-crawl.sustaining.<slug>` (a record) or `...sustaining.-=<slug>` (a removal)
    update: vi.fn(async (changes) => {
      const prefix = `flags.${MODULE_ID}.sustaining.`;
      for (const [key, value] of Object.entries(changes ?? {})) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        const map = { ...(actorStore[MODULE_ID].sustaining ?? {}) };
        if (rest.startsWith("-=")) delete map[rest.slice(2)];
        else map[rest] = value;
        actorStore[MODULE_ID].sustaining = map;
      }
    }),
    createEmbeddedDocuments: vi.fn(async (_type, sources) => sources.map((s, i) => ({ id: `new${i}`, ...s }))),
    deleteEmbeddedDocuments: vi.fn(async () => []),
  };
  const flags = { agentControlled: agent };
  const combatant = {
    id: `cb-${id}`,
    name: "Kineticist",
    actor,
    actorId: id,
    isDefeated: false,
    initiative: 18,
    token: { id: `tok-${id}`, uuid: `Scene.s.Token.${id}`, x: 100, y: 100, width: 1, height: 1, disposition: 1 },
    getFlag: (scope, key) => (scope === MODULE_ID ? flags[key] : undefined),
  };
  return { actor, combatant };
}

/** A module combat (dungeonSlot set) whose current combatant is `combatant`; `getFlag`/`setFlag` over a real store. */
export function makeModuleCombat(combatant, others = [], { round = 1, turn = 0 } = {}) {
  const store = { [MODULE_ID]: { dungeonSlot: "slot-1", reactionUsed: {} } };
  const combat = {
    id: "combat-1",
    round,
    turn,
    combatant,
    combatants: [combatant, ...others],
    scene: { grid: { size: 100, distance: 5 } },
    getFlag: (scope, key) => store[scope]?.[key],
    setFlag: vi.fn(async (scope, key, value) => { store[scope] = { ...(store[scope] ?? {}), [key]: value }; }),
  };
  for (const c of [combatant, ...others]) c.combat = combat;
  return combat;
}

/** A #1102 sustaining record, as stored in `flags.pf2e-dungeon-crawl.sustaining[<slug>]` (an Object map on the source actor). */
export const sustainRecord = (over = {}) => ({
  abilityName: "Soul Scream", actionName: "Sustain", itemId: "i1", abilitySlug: "soul-scream", combatId: "combat-1", sourceCombatantId: "cb-kin",
  targets: [{ id: "cb-foe", outcome: "failure" }], roundsSustained: 0, maxRounds: 6, repeatsWithoutSave: true, until: { round: 1, turn: 1 }, shape: {},
  ...over,
});

/** A hostile combatant (live-shaped enough for the Sustain deps: alive, a token, an actor with HP). */
export function makeFoe(id = "cb-foe") {
  return {
    id, name: "Foe", isDefeated: false,
    token: { id: `tok-${id}`, x: 300, y: 100, width: 1, height: 1, disposition: -1 },
    actor: { id: `a-${id}`, type: "npc", system: { attributes: { hp: { value: 20, max: 20 } } }, getCondition: () => null, items: [], itemTypes: {} },
    getFlag: () => undefined,
  };
}
