// #2270: the shared fixture for the Commanding Shout / Raise Defenses tests. Every ability and effect is the REAL pf2e item read from the
// pinned pack checkout through tools/lib/pf2e-data-dir.mjs (requirePf2eDataDir); actors carry the LIVE shape verified read-only against the
// live world on 2026-12-13: `slug` and `system.slug` are null/absent, `_stats.compendiumSource` is an id-form uuid
// (`Compendium.pf2e.<pack>.Actor.<16-char id>`), `conditions` is an ActorConditions collection (iterable with `.has`, `.map`), items have a null `slug`,
// effect `rules` is an Array of prepared rule objects carrying `predicate`/`ignored`, and a rule's `selector` is a string OR an Array.
import { readFileSync } from "node:fs";
import path from "node:path";
import { vi } from "vitest";
import { requirePf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";
import { makeCombatant } from "./feat-execution-fixture.mjs";

const { packsDir } = requirePf2eDataDir();
const readPack = (rel) => JSON.parse(readFileSync(path.join(packsDir, rel), "utf8"));

export const VOFNIR = readPack("prey-for-death-bestiary/vofnir.json");
export const GORUMITE = readPack("prey-for-death-bestiary/gorumite-infantry.json");
export const CLOCKWORK = readPack("battlecry-bestiary/clockwork-infantry.json");
export const SHOUT_EFFECT = readPack("bestiary-effects/effect-commanding-shout.json");
export const DEFENSES_EFFECT = readPack("bestiary-effects/effect-raise-defenses.json");
export const SHOUT_UUID = `Compendium.pf2e.bestiary-effects.Item.${SHOUT_EFFECT._id}`;
export const DEFENSES_UUID = `Compendium.pf2e.bestiary-effects.Item.${DEFENSES_EFFECT._id}`;
export const GORUMITE_SOURCE = `Compendium.pf2e.prey-for-death-bestiary.Actor.${GORUMITE._id}`;
export const CLOCKWORK_SOURCE = `Compendium.pf2e.battlecry-bestiary.Actor.${CLOCKWORK._id}`;

const slugOf = (n) => String(n).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

/** A pack action item with the runtime fields a live Item has (id, null slug, uuid, update, toMessage, getOriginData). */
export function liveItem(actor, name, id = "ab1", ownerId = "npc") {
  const src = actor.items.find((i) => i.name === name);
  if (!src) throw new Error(`no ${name} on ${actor.name}`);
  return {
    ...structuredClone(src), id, slug: null, uuid: `Actor.${ownerId}.Item.${id}`,
    getOriginData: () => ({ rollOptions: [] }), update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
  };
}

/** The effect documents `fromUuid` resolves (compendium shape: rules as in the pack). */
export function effectDocs() {
  const doc = (e, uuid) => ({
    uuid, slug: slugOf(e.name), name: e.name, system: { rules: e.system.rules, duration: e.system.duration },
    toObject() {
      return { _id: "orig", name: this.name, type: "effect", img: "x", system: { rules: structuredClone(e.system.rules), duration: { ...e.system.duration }, slug: this.slug }, flags: { core: { sourceId: uuid } } };
    },
  });
  return { [SHOUT_UUID]: doc(SHOUT_EFFECT, SHOUT_UUID), [DEFENSES_UUID]: doc(DEFENSES_EFFECT, DEFENSES_UUID) };
}

/** A live-shaped ActorConditions stand-in: iterable of condition items with `slug`, `.has(slug)`, `.map`. */
export class ConditionsLike {
  constructor(slugs = []) { this.items = slugs.map((slug) => ({ slug, type: "condition" })); }
  [Symbol.iterator]() { return this.items[Symbol.iterator](); }
  has(slug) { return this.items.some((c) => c.slug === slug); }
  map(fn) { return this.items.map(fn); }
}

/** The prepared (live) form of an effect rule: the pack rule plus the fields the system adds. */
export const liveRule = (rule) => ({ predicate: [], ignored: false, slug: null, priority: 100, ...structuredClone(rule) });

/** Makes `actor.createEmbeddedDocuments` really store effects (live-shaped) so later reads (inline DC bonus, already-has) see them. */
export function storeCreatedEffects(actor) {
  actor.createEmbeddedDocuments = vi.fn(async (_type, docs) => docs.map((d, i) => {
    const eff = {
      id: `eff${actor.itemTypes.effect.length + i}`, type: "effect", name: d.name, slug: d.system?.slug ?? slugOf(d.name), flags: d.flags ?? {},
      sourceId: d.flags?.core?.sourceId ?? null, _stats: { compendiumSource: d.flags?.core?.sourceId ?? null },
      system: { ...d.system, rules: (d.system?.rules ?? []).map(liveRule) },
    };
    actor.itemTypes.effect.push(eff);
    return eff;
  }));
  actor.deleteEmbeddedDocuments = vi.fn(async (_type, ids) => {
    actor.itemTypes.effect = actor.itemTypes.effect.filter((e) => !ids.includes(e.id));
    return ids;
  });
}

/** A combatant with the live actor shape. `source` is its `_stats.compendiumSource`; `name` may be a renamed one. */
export function member(id, gx, gy, { name = id, source = null, disposition = -1, traits = ["humanoid"], items = [], conditions = [], size = "med", level = 1 } = {}) {
  const c = makeCombatant({ id, gx, gy, disposition, action: items });
  const a = c.actor;
  c.name = name;
  c.token.id = id; // a live TokenDocument has an id
  c.token.actor = a;
  a.name = name;
  a.slug = null;
  a._stats = { compendiumSource: source };
  a.items = items;
  a.items.get = (itemId) => items.find((i) => i.id === itemId);
  a.system.traits = { value: traits, size: { value: size } };
  a.system.details = { level: { value: level }, languages: { value: ["common"] } };
  a.conditions = new ConditionsLike(conditions);
  a.flags = {};
  a.setFlag = vi.fn(async () => {});
  storeCreatedEffects(a);
  return c;
}

/** Puts the combatants' token documents on `combat.scene.tokens` (live: an EmbeddedCollection with `.get`, iterable) and points each token at the scene. */
export function putTokensOnScene(combat) {
  const docs = Array.from(combat.combatants).map((c) => c.token);
  const tokens = [...docs];
  tokens.get = (id) => tokens.find((t) => t.id === id);
  combat.scene.tokens = tokens;
  for (const t of docs) t.parent = combat.scene;
  return tokens;
}
