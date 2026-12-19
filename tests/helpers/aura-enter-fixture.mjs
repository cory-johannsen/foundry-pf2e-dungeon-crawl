// #2545: shared fixtures for the Bioluminescent Maelstrom aura tests.
//
// Live shapes (checked against the module's own readers and pf2e 8.7.2, /srv/foundry/data/Data/systems/pf2e/pf2e.mjs; the pf2e source was
// read, a live warden was not available to this run, so the starred rows are "unverified live"):
//   - combat.combatants is an EmbeddedCollection (a Map whose iterator yields the documents; `.get`); a combatant carries `tokenId`, `token`
//     (the TokenDocument, x/y in pixels, width/height in squares, `uuid`), `actor`, `isDefeated`, `name`.
//   - actor.traits is a Set; `system.traits.value` is the source Array (creatureAllowed reads both).
//   - actor.conditions (*) is a collection of condition items with `slug`, `id`, `flags[MODULE].sourceFamily / sourceActorId`, `delete()`.
//   - actor.flags.system.<key> (*) and actor.flags.pf2e.<key> carry the rule-written flags; `getFlag(scope, key)` reads the module's flags.
//   - combat.getFlag / setFlag carry the module's records; setFlag(scope, key, value) replaces the value.
import { vi } from "vitest";
import { pf2eDistanceFeet } from "../../scripts/combat-leaves.mjs";

export const MODULE = "pf2e-dungeon-crawl";
export const NAME = "Bioluminescent Maelstrom";
export const REAL_HASH = "17db4207ea02c2";
export const REAL_HTML = "<p>30 feet. @Check[will|dc:45|options:area-effect,inflicts:dazzled]</p>\n<hr />\n<p>The warden's wrath conjures a dazzling storm around them that makes the area difficult terrain. Creatures that enter the storm must attempt a Will save. A creature that succeeds at this save is temporarily immune to the luring visuals for 24 hours.</p>\n<hr />\n<p><strong>Success</strong> The creature is unaffected.</p>\n<p><strong>Failure</strong> The creature is @UUID[Compendium.pf2e.conditionitems.Item.TkIyaNPgTZFBCCuh]{Dazzled} for 1 round, and for the first action on its next turn, the creature must use a single action to move as close to the warden as possible.</p>\n<p><strong>Critical Failure</strong> The creature is dazzled for as long as it remains in the aura. Whenever the creature begins its turn within the aura, the creature must use the first action of its turn to move as close to the warden as possible. It can attempt a new save at the end of its turn, ending this effect on a success.</p>";
export const G = 100;
export const FAMILY = "bioluminescent-maelstrom";

export const row = () => ({
  key: "bioluminescent-maelstrom|warden-oceans-rivers", name: NAME, descriptionHash: REAL_HASH, radiusFeet: 30, radiusFlag: "bioluminescentMaelstrom.radius",
  save: { stat: "will", dc: 45 }, creatureFilter: null, immunitySeconds: 86400,
  degrees: {
    failure: { conditions: [{ slug: "dazzled", value: null, until: "endOfNextTurn", sourceFamily: FAMILY }], pull: "nextTurnFirstAction" },
    criticalFailure: { conditions: [{ slug: "dazzled", value: null, whileInAura: true, sourceFamily: FAMILY }], pull: "eachTurnStartInAura", resave: "endOfTurn" },
  },
  difficultTerrainNote: true, reviewer: "test reviewer", approvedBy: "test owner", fixture: { name: NAME, descriptionHash: REAL_HASH },
});

/** An EmbeddedCollection of combatants: a Map whose iterator yields the documents. */
export class Combatants extends Map {
  constructor(list) { super(list.map((c) => [c.id, c])); }
  [Symbol.iterator]() { return this.values(); }
}

/** A flag store with Foundry's getFlag/setFlag(scope, key[, value]) over one object. */
export function flagStore(initial = {}) {
  const flags = { ...initial };
  return { flags, getFlag: (_s, k) => flags[k], setFlag: vi.fn(async (_s, k, v) => { flags[k] = v; return v; }) };
}

const maelstromItem = () => ({ id: "aura1", name: NAME, type: "action", system: { description: { value: REAL_HTML }, traits: { value: ["aura", "primal", "visual", "water"] } } });

/** A warden combatant (live shape): a token at grid column `gx`, the Maelstrom item, an optional live radius flag (30 plain, 40 / 50 with All Are One). */
export function makeWarden({ id = "w", gx = 0, radiusFlag, defeated = false } = {}) {
  const item = maelstromItem();
  const token = { id: `t-${id}`, uuid: `Scene.s1.Token.t-${id}`, x: gx * G, y: 0, width: 1, height: 1 };
  const flags = radiusFlag === undefined ? {} : { system: { bioluminescentMaelstrom: { radius: radiusFlag } }, pf2e: { bioluminescentMaelstrom: { radius: radiusFlag } } };
  const actor = { id: `a-${id}`, uuid: `Actor.a-${id}`, name: "Warden of Oceans and Rivers", type: "npc", traits: new Set(["elemental"]), system: { traits: { value: ["elemental"] } }, flags, itemTypes: { action: [item] }, items: [item] };
  return { id, name: "Warden of Oceans and Rivers", tokenId: token.id, token, actor, isDefeated: defeated, item };
}

/** A creature combatant (live shape): a token at grid column `gx`, its own flag store (the immunity record), a conditions collection. */
export function makeCreature({ id = "hero", gx = 12, traits = ["humanoid"], defeated = false, immuneUntil = null, sourceKey = "Scene.s1.Token.t-w" } = {}) {
  const store = flagStore(immuneUntil ? { npcAbilityImmunity: { [sourceKey.replace(/\./g, "_")]: { [FAMILY]: immuneUntil } } } : {});
  const token = { id: `t-${id}`, uuid: `Scene.s1.Token.t-${id}`, x: gx * G, y: 0, width: 1, height: 1 };
  const actor = { id: `a-${id}`, uuid: `Actor.a-${id}`, name: id, type: "character", traits: new Set(traits), system: { traits: { value: traits } }, flags: {}, conditions: [], itemTypes: { action: [], effect: [] }, items: [], getFlag: store.getFlag, setFlag: store.setFlag };
  return { id, name: id, tokenId: token.id, token, actor, isDefeated: defeated, store };
}

/** A started module combat holding `list`, with a flag store. */
export function makeCombat(list, { round = 2, turn = 1, previous = null, started = true } = {}) {
  const store = flagStore();
  const combat = { id: "cmb", started, round, turn, turns: list, combatants: new Combatants(list), previous, scene: { id: "s1", grid: { size: G, distance: 5 }, tokens: [] }, getFlag: store.getFlag, setFlag: store.setFlag, flags: store.flags };
  for (const c of list) c.combat = combat;
  return combat;
}

/** Moves a combatant's token to grid column `gx` and returns the position it had (what preUpdateToken records). */
export function moveTo(c, gx) {
  const before = { x: c.token.x, y: c.token.y };
  c.token.x = gx * G;
  return before;
}

/** The deps bag the executor takes, every Foundry-bound step a spy. `over` replaces any of them. */
export function makeDeps(over = {}) {
  const outcomes = over.outcomes ?? ["failure"];
  let n = 0;
  const deps = {
    table: [row()],
    isActiveGm: () => true,
    isModuleCombat: () => true,
    auraCenterOf: (c) => c.token,
    distanceFeet: (a, b) => pf2eDistanceFeet(a, b, G, 5),
    rollNpcAbilitySave: vi.fn(async () => outcomes[Math.min(n++, outcomes.length - 1)]),
    applyCondition: vi.fn(async () => true),
    scheduleRemoval: vi.fn(async () => {}),
    removeCondition: vi.fn(async () => true),
    readImmunity: (actor, key, slug) => {
      const rec = actor?.getFlag?.(MODULE, "npcAbilityImmunity")?.[String(key).replace(/\./g, "_")];
      return rec?.[slug] ?? 0;
    },
    writeImmunity: vi.fn(async () => {}),
    now: () => 1000,
    chatLine: vi.fn(async () => {}),
    whisperGm: vi.fn(async () => {}),
    ...over,
  };
  delete deps.outcomes;
  return deps;
}
