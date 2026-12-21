// #2381: shared fixtures for the ongoing-effect abilities. Every item comes from the REAL pf2e 8.7.2 creature files, read through
// tools/lib/pf2e-data-dir.mjs (a missing or wrong-version checkout fails loudly). Targets, combats and effects are hand-built stand-ins.
//
// Live shapes (checked against pf2e 8.7.2 and the module's own readers):
//   - an action item's `slug` is null in the pack and set on a prepared item; `item.traits` is a Set live, `system.traits.value` an Array.
//   - `actor.itemTypes.effect` / `.condition` are Arrays; an effect's module flags are an object at `flags["pf2e-dungeon-crawl"]`,
//     its `system.duration` is `{ value, unit, expiry }` and its `system.rules` an Array; a condition's badge is `system.value.value`
//     (a number, or null for a valueless condition) and `actor.getCondition(slug)?.value` reads it.
//   - `game.time.worldTime` is a number of seconds.
//   - `combat.combatants` is a Foundry Collection live, an Array in older fixtures.
import { readFileSync } from "node:fs";
import { checkPf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";
const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);

/** [creature file under the packs dir, ability name, descriptionHash] for every shipped row, keyed by the row's key suffix. */
export const SOURCES = {
  braincloud: ["pathfinder-bestiary-2/shoggti.json", "Braincloud", "09dc9624cd5159"],
  dancers: ["pathfinder-monster-core/caligni-dancer.json", "Dancer's Curse", "1755d218b9515c"],
  "prediction-hag": ["pathfinder-monster-core-2/moon-hag.json", "Dreadful Prediction", "1b09a92eaee765"],
  "prediction-sister": ["revenge-of-the-runelords-bestiary/book-2-crypt-of-runes/bittersweet-sister.json", "Dreadful Prediction", "1808787cab890d"],
  vanth: ["pathfinder-monster-core/vanth.json", "Vanth's Curse", "0d1ee9dbcd9a5d"],
  "vanth-warrior": ["blood-lords-bestiary/book-6-ghost-kings-rage/vanth-warrior.json", "Vanth's Curse", "0cc8cf8fffd126"],
  isolating: ["pathfinder-monster-core/seraptis.json", "Isolating Words", "00e76be8106dfc"],
  critique: ["pathfinder-monster-core-2/aphorite-sharpshooter.json", "Hurtful Critique", "069a3ebddd5439"],
  wrath: ["pathfinder-monster-core-2/theletos.json", "Wrath of Fate", "028070aaca8ee8"],
  lamia: ["pathfinder-monster-core/lamia.json", "Lamia's Caress", "1900008b1c9558"],
  ishti: ["age-of-ashes-bestiary/book-5-against-the-scarlet-triad/ishti.json", "Matriarch's Caress", "1356ea22499936"],
  matriarch: ["pathfinder-monster-core/lamia-matriarch.json", "Matriarch's Caress", "19cad9362fd0c9"],
  "beckoning-27": ["curtain-call-bestiary/book-2-singer-stalker-skinsaw-man/rusalka.json", "Beckoning Call", "00393470154c30"],
  "beckoning-29": ["pathfinder-monster-core-2/rusalka.json", "Beckoning Call", "028273f1c965e6"],
  trill: ["pathfinder-bestiary-2/frost-worm.json", "Worm Trill", "0ad042f0011163"],
  fiddle: ["pathfinder-bestiary/grig.json", "Fiddle", "1762ca119d2fe7"],
  "fiddle-elite": ["pfs-season-5-bestiary/quests/elite-grig-pfs-q18.json", "Fiddle", "1c5e908334db63"],
  "creeper-spray": ["pathfinder-bestiary-2/yellow-musk-creeper.json", "Spray Pollen", "13f7f18b004054"], // #2764
  ravener: ["pathfinder-monster-core-2/ravener.json", "All Becomes Flame", "10edc07c406c0d"],
  "compel-catrina": ["pathfinder-monster-core-2/catrina.json", "Compel Condemned", "120c8d48220a4d"], // #2765
  "compel-yianyin": ["malevolence-bestiary/yianyin.json", "Compel Condemned", "1a31bf9ec8fc4d"], // #2765
  "false-foe": ["pathfinder-bestiary-3/japalisura.json", "False Foe", "1fe4c1b7c151ab"], // #2765
};

/** The two All Becomes Flame texts that are NOT rows: the existing #915 parser models them as an automatic damageTypeCurse (#2381 ruling). */
export const HELD = {
  archdragon: ["lost-omens-bestiary/draconic-codex/cinder/cinder-archdragon.json", "All Becomes Flame", "146615f1ebc86e"],
  ancient: ["pathfinder-monster-core-2/cinder-dragon-ancient.json", "All Becomes Flame", "19842814db9124"],
};


const files = new Map();
export const heldItem = (id) => structuredClone(JSON.parse(readFileSync(`${check.packsDir}/${HELD[id][0]}`, "utf8")).items.find((i) => i.name === HELD[id][1] && i.type === "action"));
const fileOf = (rel) => {
  if (!files.has(rel)) files.set(rel, JSON.parse(readFileSync(`${check.packsDir}/${rel}`, "utf8")));
  return files.get(rel);
};

/** The real creature file (pack source shape) for a SOURCES key. */
export const creatureOf = (id) => structuredClone(fileOf(SOURCES[id][0]));

/** The real item (pack source shape). */
export const packItem = (id) => structuredClone(fileOf(SOURCES[id][0]).items.find((i) => i.name === SOURCES[id][1] && i.type === "action"));

/** The item as the module reads it: the pack shape with an id, or the live shape (slug set, traits a Set). */
export function ongoingItem(id, { live = false, itemId = `og-${id}` } = {}) {
  const item = { ...packItem(id), id: itemId, uuid: `Actor.src.Item.${itemId}`, slug: null };
  if (live) {
    item.slug = item.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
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

/** A live-shaped condition item: the badge is `system.value.value`. */
export const conditionItem = (slug, value = null, id = `cond-${slug}`) => ({ id, slug, type: "condition", value, system: { slug, value: { value, isValued: value != null } } });

/** A live-shaped module effect item carrying an ongoing record. */
export const recordEffect = (record, { id = "eff1", unit = "unlimited", value = -1 } = {}) => ({
  id, type: "effect", name: `${record.sourceAbility} (effect)`,
  flags: { [MODULE_ID]: { ongoing: structuredClone(record) } },
  system: { duration: { value, unit, expiry: "turn-start", sustained: false }, rules: [] },
});

/** A plain record with the plan's fields. */
export const baseRecord = (over = {}) => ({
  key: "ongoing|lamia-s-caress|lamia-1900", sourceAbility: "Lamia's Caress", sourceCombatantId: "src", sourceActorId: "actor-src",
  save: { stat: "will", dc: 23 }, grants: [{ slug: "stupefied", value: 1 }], expiresAt: null, nextSaveAt: null,
  decay: { everySeconds: 86400, nextAt: 1000 + 86400 }, maxValue: 4, extendRounds: 0, immuneUntil: null, ...over,
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The board for the executor tests. The REAL leaf functions (detectableOpponents, pf2eDistanceFeet, the recharge store, the immunity
// reader) with scripted saves and recording stand-ins for the Foundry writes (conditions, effects, the curse card).
// ---------------------------------------------------------------------------------------------------------------------------------
import { vi } from "vitest";
import { installGlobals, makeCombatant, makeCombat } from "./feat-execution-fixture.mjs";
import { actionItemSlug, combatantAllies } from "../../scripts/combat-primitives.mjs";
import { featGatingTraits, pf2eDistanceFeet, setAbilityRecharge, getNpcAbilityImmunityUntil } from "../../scripts/combat-leaves.mjs";
import { isAbilityRecharged } from "../../scripts/combat-leaves-2.mjs";
import { detectableOpponents } from "../../scripts/combat-leaves-3.mjs";

/** A target creature. `live` gives the live condition shape (badge at `system.value.value`) and a Set of traits. */
function makeTarget({ id, gx, gy = 1, type = "character", traits = [], live = false, disposition = 1, name = id }) {
  const c = makeCombatant({ id, gx, gy, disposition, type });
  c.name = name;
  c.initiative = 5;
  const actor = c.actor;
  actor.name = name;
  const conditions = new Map();
  const mk = (slug, value) => (live ? conditionItem(slug, value, `cond-${id}-${slug}`) : { id: `cond-${id}-${slug}`, slug, value, type: "condition" });
  actor.getCondition = (slug) => conditions.get(slug) ?? null;
  actor.increaseCondition = vi.fn(async (slug, { value = 1 } = {}) => {
    const cur = conditions.get(slug);
    const made = mk(slug, (cur?.value ?? 0) + value);
    conditions.set(slug, made);
    actor.itemTypes.condition = [...conditions.values()];
    return made;
  });
  actor.decreaseCondition = vi.fn(async (slug) => {
    const cur = conditions.get(slug);
    if (!cur) return;
    if ((cur.value ?? 1) <= 1) conditions.delete(slug);
    else conditions.set(slug, mk(slug, cur.value - 1));
    actor.itemTypes.condition = [...conditions.values()];
  });
  actor.itemTypes.condition = [];
  actor.itemTypes.effect = [];
  actor.system.traits = { ...actor.system.traits, value: [...traits] };
  if (live) actor.traits = new Set(traits);
  // #3479: live shape: an effect pf2e created is on the actor afterwards (the linked-effect funnel reads it back to tell a create from a drop)
  actor.createEmbeddedDocuments = vi.fn(async (_t, sources) => {
    const made = sources.map((s, i) => ({ ...s, id: `granted-${id}-${i}` }));
    actor.itemTypes.effect = [...actor.itemTypes.effect, ...made.filter((m) => m.type === "effect")];
    return made;
  });
  // a deleted id leaves the effect list and the condition store (a condition item and an effect item are both embedded items)
  actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => {
    actor.itemTypes.effect = actor.itemTypes.effect.filter((e) => !ids.includes(e.id));
    for (const [slug, cond] of [...conditions]) if (ids.includes(cond.id)) conditions.delete(slug);
    actor.itemTypes.condition = [...conditions.values()];
    return ids;
  });
  return c;
}

/**
 * ability: a SOURCES key. targets: [{ id, gx, ...}]. degrees: { [targetId]: "failure" | ... } the scripted Will save result.
 * Returns { combat, src, item, core, calls, targets, effectsOn(id), setDegree(id, d), now }.
 */
export function board({ ability, live = false, targets = [{ id: "t1", gx: 1 }], actions = 3, degrees = {}, now = 1000, freqValue = null, makeItem = null, extraItems = [] } = {}) {
  installGlobals();
  globalThis.game.time.worldTime = now;
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = /^\d+$/.test(this.f) ? Number(this.f) : 2; return this; } };
  const item = makeItem ? makeItem({ live }) : ongoingItem(ability, { live }); // #2765: makeItem builds an item that is not an ongoing-table row (Sound Mimicry, False Foe)
  if (freqValue != null) item.system.frequency = { ...(item.system.frequency ?? {}), value: freqValue };
  item.update = vi.fn(async (changes) => { if ("system.frequency.value" in changes) item.system.frequency.value = changes["system.frequency.value"]; });
  item.toMessage = vi.fn(async () => {});
  for (const extra of extraItems) extra.toMessage = vi.fn(async () => {});
  const src = makeCombatant({ id: "src", gx: 0, gy: 1, disposition: -1, action: [item, ...extraItems] });
  src.name = "Source";
  src.initiative = 20;
  src.actor.name = "Source";
  src.actor.level = 9;
  src.actor.system.details = { level: { value: 9 } };
  src.actor.items = [item, ...extraItems];
  const foes = targets.map((t) => makeTarget({ ...t, live }));
  const combat = makeCombat(src, foes, { picks: [], actionsRemaining: actions, width: 40 });
  const everyone = [src, ...foes];
  combat.turns = everyone;
  combat.combatants = live ? new Collection(everyone) : everyone;
  const outcome = { ...degrees };
  const calls = { saves: [], applied: [], effects: [], curse: [], recharge: [] };
  const byId = (id) => foes.find((f) => f.id === id);
  const core = {
    detectableOpponents, pf2eDistanceFeet, actionItemSlug, featGatingTraits, isAbilityRecharged,
    setAbilityRecharge: vi.fn(async (...args) => { calls.recharge.push(args.slice(2)); return setAbilityRecharge(...args); }),
    getNpcAbilityImmunityUntil,
    isImmuneToAbility: () => false,
    rollSave: vi.fn(async (_c, target, _item, d) => { calls.saves.push({ target: target.id, ...d }); return outcome[target.id] ?? "failure"; }),
    applyDegree: vi.fn(async (_combat, _c, _item, target, degree, opts) => {
      calls.applied.push({ target: target.id, degree: structuredClone(degree), opts });
      const out = [];
      for (const cd of degree.none ? [] : degree.conditions) {
        const cur = target.actor.getCondition(cd.slug);
        if (!cur || (cd.value ?? 1) > (cur.value ?? 0)) { await target.actor.increaseCondition(cd.slug, { value: cd.value == null ? 1 : cd.value - (cur?.value ?? 0) }); out.push(`${cd.slug}${cd.value ? ` ${cd.value}` : ""}`); }
      }
      for (const p of degree.none ? [] : degree.penalties ?? []) out.push(`${p.value} ${p.type} ${p.selectors.join("/")}`);
      if (degree.immuneSeconds) {
        const cur = combat.getFlag(MODULE_ID, "npcAbilityImmunity") ?? {};
        await combat.setFlag(MODULE_ID, "npcAbilityImmunity", { ...cur, [_item.id]: { ...(cur[_item.id] ?? {}), [target.id]: globalThis.game.time.worldTime + degree.immuneSeconds } });
        out.push("temporarily immune");
      }
      return out.join(", ") || "no effect";
    }),
    createEffect: vi.fn(async (_c, _item, target, rules, seconds, opts) => {
      const effect = recordEffectFrom({ name: opts.name, flags: opts.flags, seconds, rules, id: `eff-${target.id}-${calls.effects.length}` });
      effect.parent = target.actor; // an embedded item's `parent` is its actor (and `actor` the same getter)
      effect.actor = target.actor;
      calls.effects.push({ target: target.id, rules, seconds, opts, effect });
      target.actor.itemTypes.effect = [...target.actor.itemTypes.effect, effect];
      return effect;
    }),
    curseApplied: vi.fn(async (effect, target) => { calls.curse.push({ effect: effect.id, target: target.id }); }),
    computeConePlacements: vi.fn(async (_combat, _token, opponents) => opponents.map((o) => ({ centerType: "opponent", centerId: o.id, affected: opponents, affectedAllies: [] }))),
    combatantAllies,
    fromUuid: vi.fn(async (uuid) => ({ toObject: () => ({ _id: "x", name: "Effect: Wrath of Fate", type: "effect", system: { rules: [{ key: "RollOption", option: "wrath-of-fate" }], duration: { unit: "unlimited", value: -1 } }, uuid }) })),
    worldTime: () => globalThis.game.time.worldTime,
  };
  return {
    combat, src, item, core, calls, targets: foes, byId, now,
    setDegree: (id, d) => { outcome[id] = d; },
    advance: (seconds) => { globalThis.game.time.worldTime += seconds; },
    effectsOn: (id) => byId(id).actor.itemTypes.effect,
  };
}

/** An effect document stand-in with live flags: `flags[MODULE_ID]` an object, `setFlag` writing it back, the duration the system's shape. */
function recordEffectFrom({ name, flags, seconds, rules, id }) {
  const effect = {
    id, type: "effect", name, flags: structuredClone(flags ?? {}), system: { rules, duration: { value: seconds == null ? -1 : seconds, unit: seconds == null ? "unlimited" : "seconds", expiry: "turn-start", sustained: false } },
  };
  effect.setFlag = vi.fn(async (scope, key, value) => { effect.flags[scope] = { ...(effect.flags[scope] ?? {}), [key]: value }; return effect; });
  effect.delete = vi.fn(async () => {});
  // a dotted-path update ("system.duration.value": 12), as the live document applies it
  effect.update = vi.fn(async (changes) => {
    for (const [path, value] of Object.entries(changes)) {
      const keys = path.split(".");
      const last = keys.pop();
      let at = effect;
      for (const k of keys) at = at[k] ??= {};
      at[last] = value;
    }
    return effect;
  });
  return effect;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The wired board: the real item on a real-shaped NPC, foes whose Will save rolls a scripted degree and whose conditions and effects are
// recorded, run through dungeon-combat.mjs's own entries (getPendingAgentTurn, applyAgentDecision).
// ---------------------------------------------------------------------------------------------------------------------------------
const DEGREE_INDEX = { criticalFailure: 0, failure: 1, success: 2, criticalSuccess: 3 };

/**
 * ability: a SOURCES key; foes: [{ id, gx, gy, traits, type }]; degrees: { [foeId]: degree name }; `actions` the NPC's actions left.
 * `live` switches to the live shapes (Collection combatants, slug + Set traits on the item, Set traits on actors, live condition shape).
 */
export function wiredBoard({ ability, live = false, foes = [{ id: "foe", gx: 1 }], degrees = {}, actions = 3, now = 1000, freqValue = null, picks = [], itemOver = null, makeItem = null, extraItems = [] } = {}) {
  installGlobals();
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.userId = "u1";
  globalThis.game.time.worldTime = now;
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = /^\d+$/.test(this.f) ? Number(this.f) : 2; return this; } async toMessage() {} };
  const item = makeItem ? makeItem({ live }) : ongoingItem(ability, { live }); // #2765: an item that is not an ongoing-table row (Sound Mimicry)
  if (freqValue != null) item.system.frequency = { ...(item.system.frequency ?? {}), value: freqValue };
  item.update = vi.fn(async (changes) => { if ("system.frequency.value" in changes) item.system.frequency.value = changes["system.frequency.value"]; });
  item.toMessage = vi.fn(async () => {});
  for (const extra of extraItems) { extra.toMessage = vi.fn(async () => {}); extra.update = vi.fn(async () => {}); }
  if (itemOver) itemOver(item);
  const src = makeCombatant({ id: "src", gx: 0, gy: 1, disposition: -1, action: [item, ...extraItems] });
  src.name = "Source";
  src.initiative = 20;
  src.actor.name = "Source";
  src.actor.items = [item, ...extraItems];
  src.actor.system.details = { level: { value: 9 } };
  src.actor.level = 9;
  const outcomes = { ...degrees };
  const created = [];
  const targets = foes.map((f) => {
    const c = makeTarget({ ...f, live });
    const actor = c.actor;
    actor.saves = { will: { dc: { value: 20 }, roll: vi.fn(async () => {
      const d = outcomes[c.id] ?? "failure";
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: d } } } });
      return { total: 20, dice: [{ total: 10 }], degreeOfSuccess: DEGREE_INDEX[d] };
    }) } };
    actor.createEmbeddedDocuments = vi.fn(async (_t, sources) => sources.map((s) => {
      const doc = recordEffectFrom({ name: s.name, flags: s.flags, seconds: null, rules: s.system?.rules ?? [], id: `new-${c.id}-${created.length}` });
      doc.system = { ...s.system, duration: s.system?.duration ?? doc.system.duration };
      doc.parent = actor;
      doc.actor = actor;
      created.push({ target: c.id, source: s, doc });
      actor.itemTypes.effect = [...actor.itemTypes.effect, doc];
      return doc;
    }));
    actor.update = vi.fn(async () => {});
    actor.getRollData = () => ({});
    return c;
  });
  const combat = makeCombat(src, targets, { picks, actionsRemaining: actions, width: 40 });
  const everyone = [src, ...targets];
  combat.turns = everyone;
  combat.combatants = live ? new Collection(everyone) : everyone;
  installTemplates(combat);
  return { combat, src, actor: src.actor, item, targets, created, setDegree: (id, d) => { outcomes[id] = d; }, byId: (id) => targets.find((t) => t.id === id) };
}

/** A scene whose created cone templates are real shapes (90 degrees, `distance` feet, aimed by `direction`), as the area-save wiring tests use. */
function installTemplates(combat) {
  const CELL = 100;
  const templates = new Map();
  combat.scene.createEmbeddedDocuments = vi.fn(async (_type, data) => data.map((d, i) => {
    const id = `t${templates.size + i}`;
    templates.set(id, d);
    return { id };
  }));
  combat.scene.deleteEmbeddedDocuments = vi.fn(async () => {});
  globalThis.game.scenes = { viewed: { id: combat.scene.id } };
  globalThis.canvas = {
    templates: {
      get: (id) => {
        const d = templates.get(id);
        if (!d) return undefined;
        const reach = (d.distance / 5) * CELL;
        return { shape: { contains: (dx, dy) => {
          const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
          const delta = Math.abs(((angle - d.direction + 540) % 360) - 180);
          return Math.hypot(dx, dy) <= reach && delta <= d.angle / 2;
        } } };
      },
    },
  };
}
