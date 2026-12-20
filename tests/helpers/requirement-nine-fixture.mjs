// #3041: a world for the nine requirement-predicate abilities, driven through the REAL entry points (getPendingAgentTurn / applyAgentDecision).
// Real items from the committed pf2e 8.7.2 slices; `live` swaps the plain stand-ins for the live shapes: a Collection (a Map whose iterator yields
// the values) for the scene's tokens, a Set of actor traits, embedded effects kept in `items` and `itemTypes.effect`.
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { setCorpseTable, validateCorpseTable } from "../../scripts/npc-corpse-table.mjs";
import { setGrabSaveTable, validateGrabSaveTable } from "../../scripts/npc-grab-save.mjs";
import { ability, opponent, setup, installStrikeGlobals, withConditions } from "./npc-strike-fixture.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";
const load = (rel) => JSON.parse(readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8"));
export const SELF_SLICE = load("tests/fixtures/npc-self-ability-slice.json").entries;
export const CORPSE_SLICE = load("tests/fixtures/npc-corpse-exceptions-slice.json");
export const CORPSE_TABLE = validateCorpseTable(load("data/npc-corpse-abilities.json")).entries;
export const GRAB_TABLE = validateGrabSaveTable(load("data/npc-grab-save-abilities.json")).entries;

/** The real pf2e item of `abilityName` on `actorName` (the committed self-ability slice). */
export function realItemSource(actorName, abilityName) {
  const entry = SELF_SLICE.find((e) => e.actor === actorName && e.name === abilityName);
  if (!entry) throw new Error(`the slice has no ${actorName}: ${abilityName}`);
  return entry.item;
}

/** Foundry's Collection: a Map whose iterator yields the values (the live shape of `scene.tokens`). */
class Collection extends Map {
  *[Symbol.iterator]() { yield* this.values(); }
  get contents() { return Array.from(this.values()); }
}
export const asCollection = (tokens) => new Collection(tokens.map((t) => [t.id, t]));

export function corpseToken(id, gx, gy, record) {
  let flag = record;
  return {
    id, x: gx * 100, y: gy * 100, width: 1, height: 1, uuid: `Scene.s.Token.${id}`,
    getFlag: vi.fn((m, k) => (m === MODULE_ID && k === "corpse" ? flag : undefined)),
    setFlag: vi.fn(async (_m, _k, v) => { flag = v; }),
    get flag() { return flag; },
  };
}
export const record = (diedAt, extra = {}) => ({ diedAtWorldTime: diedAt, x: 0, y: 0, name: "Goblin Warrior", size: "med", traits: ["goblin", "humanoid"], consumedBy: [], ...extra });

/** Installs the globals and tables; returns `{ docs }` to register compendium documents `fromUuid` resolves. */
export function installNine({ docs = {} } = {}) {
  installStrikeGlobals();
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ version: 1, entries: [] }) })); // the other tables load empty
  setCorpseTable(CORPSE_TABLE);
  setGrabSaveTable(GRAB_TABLE);
  globalThis.game.time.worldTime = 10_000;
  globalThis.Roll = class {
    constructor(formula, data) { this.formula = formula; this.data = data; globalThis.Roll.formulas.push(formula); }
    async evaluate() { this.total = globalThis.Roll.total; return this; }
    async toMessage() {}
  };
  globalThis.Roll.formulas = [];
  globalThis.Roll.total = 9;
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
  return { docs };
}

/** An embedded-effect store on `actor` in the live shape (items and itemTypes.effect are the same list). */
export function liveEffects(actor) {
  const effects = [];
  actor.itemTypes.effect = effects;
  actor.items = [...(actor.items ?? []), ...[]];
  actor.createEmbeddedDocuments = vi.fn(async (_t, sources) => sources.map((s) => { const e = { id: `fx${effects.length}`, ...structuredClone(s), slug: s.system?.slug ?? s.slug ?? String(s.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") }; effects.push(e); return e; }));
  actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { for (const i of ids) { const k = effects.findIndex((e) => e.id === i); if (k >= 0) effects.splice(k, 1); } });
  return effects;
}

/** HP the way the system's applyDamage moves it: a negative amount heals, clamped to the maximum. */
export function hpMoves(actor, { value, max, temp = 0 }) {
  actor.system.attributes.hp = { value, max, temp };
  actor.applyDamage = vi.fn(async ({ damage }) => {
    const hp = actor.system.attributes.hp;
    const amount = typeof damage === "object" ? damage.total : damage;
    hp.value = Math.max(0, Math.min(hp.max, hp.value - amount));
  });
  return actor;
}

/** A Consume Flesh world: the NPC (hurt) at (1,1) with `actorName`'s real item and the given corpses; one far opponent so the turn builder runs. */
export function corpseWorld({ actorName, abilityName = "Consume Flesh", slug = "consume-flesh", corpses, hp = { value: 10, max: 60 }, live = false, level = 5, foes = [] }) {
  const src = realItemSource(actorName, abilityName);
  const item = ability({ name: src.name, description: src.system.description.value, cost: src.system.actions.value, traits: src.system.traits.value });
  const far = opponent("far", 10, 1, { hp: 20 });
  const picks = corpses.map((c) => ({ type: "npcSelf", slug, targetId: c.id, rationale: "eat" }));
  const w = setup({ item, strikes: [], opponents: [far, ...foes], picks, npcGx: 1, npcGy: 1 });
  hpMoves(w.npc.actor, hp);
  w.npc.actor.level = level;
  w.npc.actor.name = actorName;
  w.npc.actor.getRollData = () => ({ actor: { level } });
  w.npc.actor.update = vi.fn(async () => {});
  w.npc.actor.itemTypes.action = [item];
  w.effects = liveEffects(w.npc.actor);
  w.npc.actor.items = [item];
  if (live) w.npc.actor.traits = new Set(["undead", "ghoul"]);
  w.npc.token.uuid = "Scene.s.Token.npc";
  w.combat.scene.tokens = live ? asCollection(corpses) : corpses;
  w.item = item;
  w.corpses = corpses;
  return w;
}

/** A stand-in live pf2e `Immunity` (#3122): the predicate pf2e 8.7.2's IWR#describe builds for emotion / mental, answered through `test(rollOptionSet)`. */
export const liveImmunity = (type, exceptions = []) => {
  const clause = (t, o) => (t === "emotion" ? o.has("item:type:effect") && o.has("item:trait:emotion")
    : t === "mental" ? o.has("damage:type:mental") || (o.has("item:type:effect") && o.has("item:trait:mental")) : false);
  return { type, exceptions, test: (o) => clause(type, o) && !exceptions.some((e) => clause(e, o)) };
};
/** The immunity rows of an actor: live `Immunity` objects, or the compendium's plain { type, exceptions }. */
export const immunityRows = (specs, live) => specs.map(([type, exceptions = []]) => (live ? liveImmunity(type, exceptions) : { type, exceptions }));

/** A held-creature heal world: by default a Demom's There, There, holding the creatures `held` (each `{ id, gx, gy, hp, conds, traits }`), by the live grab store shape.
 * #3042: `actorName` / `abilityName` / `slug` pick another real item (Eseneth's Mend Soul). */
export function holdWorld({ held = [], others = [], hp = { value: 20, max: 40 }, live = false, actorName = "Demom", abilityName = "There, There", slug = "there-there", selfPick = false }) {
  const src = realItemSource(actorName, abilityName);
  const item = ability({ name: src.name, description: src.system.description.value, cost: src.system.actions.value, traits: src.system.traits.value, frequency: src.system.frequency ? structuredClone(src.system.frequency) : null });
  const make = (h) => {
    const c = opponent(h.id, h.gx, h.gy, { hp: h.hp?.max ?? 40 });
    withConditions(c, h.conds ?? ["grabbed"]);
    hpMoves(c.actor, h.hp ?? { value: 15, max: 40 });
    c.actor.uuid = `Actor.${h.id}`;
    c.actor.attributes.immunities = immunityRows(h.immunities ?? [], live); // #3122: [[type, exceptions?]]
    const traits = h.traits ?? ["human", "humanoid"];
    if (live) { c.actor.traits = new Set(traits); c.actor.system.traits = { value: traits }; } else if (h.traits) c.actor.system.traits = { ...c.actor.system.traits, value: traits };
    return c;
  };
  const heldCombatants = held.map(make);
  const otherCombatants = others.map(make);
  const picks = [...heldCombatants, ...otherCombatants, ...(selfPick ? [{ id: "npc" }] : [])].map((c) => ({ type: "npcSelf", slug, targetId: c.id, rationale: "comfort" }));
  const w = setup({ item, strikes: [], opponents: [...heldCombatants, ...otherCombatants], picks, npcGx: 1, npcGy: 1 });
  hpMoves(w.npc.actor, hp);
  w.npc.actor.update = vi.fn(async () => {});
  w.npc.actor.itemTypes.action = [item];
  w.npc.actor.items = [item];
  const base = w.combat.getFlag;
  const grabs = { npc: { targets: held.map((h) => ({ targetId: h.id, round: 1, ...(live ? { targetActorUuid: `Actor.${h.id}`, limb: null } : {}) })) } };
  for (const o of others.filter((x) => x.holder)) grabs[o.holder] = { targets: [{ targetId: o.id, round: 1 }] };
  w.combat.getFlag = (m, k) => (k === "grabs" ? grabs : base(m, k));
  w.item = item;
  w.held = heldCombatants;
  w.others = otherCombatants;
  return w;
}
