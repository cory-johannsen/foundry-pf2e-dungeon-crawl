// #2271: shared fixtures for the Blindheim's Spotlight (and the Theater Phantasm's). The items and the pack Effect are the REAL pf2e 8.7.2
// documents, embedded in tests/fixtures/spotlight-real-items.json (so no test reads the pack directory).
//
// Live shapes (checked against the module's own readers and pf2e 8.7.2, /srv/foundry/data/Data/systems/pf2e/pf2e.mjs):
//   - a TokenDocument's `light` is a data object ({ bright, dim, negative, alpha, angle, color, animation, ... }, bright and dim Numbers in
//     scene units); `doc.update({ "light.bright": n })` and `flags` / `getFlag(scope, key)` carry the module's records (fire-sources.mjs
//     writes the same two fields and a `restoreLight` flag; light-adapter.mjs `tokenLightSource` reads bright, dim, hidden, negative).
//   - `scene.tokens` is an EmbeddedCollection (a Map whose iterator yields the documents; `.get`, `.filter`, `.find`, `.contents`).
//   - an unlinked token's synthetic actor has the BASE actor's id, so two tokens of one creature share an `actor.id` (the immunity record is
//     keyed by the token's id for that reason).
//   - `game.time.worldTime` is a Number; an item's `system.frequency.value` is a Number once prepared; `actor.saves.fortitude.roll(...)`
//     resolves a CheckRoll with `degreeOfSuccess` 0..3 (criticalFailure..criticalSuccess).
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { installGlobals, makeCombatant, makeCombat, turnState, MODULE_ID } from "./feat-execution-fixture.mjs";
import { expandKeys, mergeInto } from "./foundry-flag-store.mjs";

export { turnState, MODULE_ID };
export const REAL = JSON.parse(readFileSync(new URL("../fixtures/spotlight-real-items.json", import.meta.url), "utf8"));
export const G = 100;

/** The real `Spotlight` item of the named actor, as the prepared action item the module reads. */
export function spotlightItem(actorName, id = "spot1", { live = false, overrides = null } = {}) {
  const found = REAL.spotlight.find((s) => s.actor === actorName);
  const base = structuredClone(found.item);
  if (live && base.system.frequency) base.system.frequency.value = base.system.frequency.max;
  const item = {
    ...base, id, uuid: `Actor.${actorName}.Item.${id}`, slug: live ? "spotlight" : null,
    update: vi.fn(async function (changes) { if ("system.frequency.value" in changes) this.system.frequency.value = changes["system.frequency.value"]; }),
    toMessage: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }),
  };
  return overrides ? overrides(item) : item;
}

/** An EmbeddedCollection of token documents (a Map whose iterator yields the documents). */
export class FakeTokens extends Map {
  [Symbol.iterator]() { return this.values(); }
  get contents() { return Array.from(this.values()); }
  filter(fn) { return this.contents.filter(fn); }
  find(fn) { return this.contents.find(fn); }
}

/** Makes `c.token` a token document: an id, a name, a light, flags with getFlag, and an `update` that expands dotted keys and merges like Foundry. */
function asTokenDocument(c, { light, flags, live, scene }) {
  const t = c.token;
  t.id = c.id;
  c.tokenId = c.id;
  t.name = c.name;
  t.hidden = false;
  t.parent = scene;
  t.actor = c.actor;
  t.elevation = 0;
  t.light = structuredClone(light ?? (live ? { bright: 0, dim: 0, negative: false, alpha: 0.5, angle: 360, color: null, luminosity: 0.5, animation: { type: null, speed: 5, intensity: 5 } } : { bright: 0, dim: 0 }));
  t.flags = structuredClone(flags ?? {});
  if (live) t.getFlag = (scope, key) => t.flags?.[scope]?.[key];
  t.update = vi.fn(async function (changes) { mergeInto(this, expandKeys(changes)); });
  t.move = vi.fn(async function ({ x, y }) { Object.assign(this, { x, y }); });
  return t;
}

/** A creature (an ally of the blindheim, a foe, or a bystander): its Fortitude roll is scripted from `degree`. */
function creatureCombatant({ id, gx, gy = 1, disposition = 1, type = "character", degree = "success", hp = 30 }, { live, scene, rolls }) {
  const c = makeCombatant({ id, gx, gy, disposition, type });
  c.name = id;
  c.initiative = 5;
  const a = c.actor;
  a.name = id;
  a.system.attributes.hp = { value: hp, max: hp, temp: 0 };
  a.attributes = { hp: { value: hp, temp: 0 }, resistances: [], immunities: [] };
  a.flags = {};
  a.getCondition = vi.fn(() => null);
  c.conditionsMade = [];
  a.increaseCondition = vi.fn(async (slug) => {
    const doc = { slug, flags: {}, setFlag: vi.fn(async (_m, key, value) => { doc.flags[key] = value; }) };
    c.conditionsMade.push(doc);
    return doc;
  });
  const index = ["criticalFailure", "failure", "success", "criticalSuccess"];
  a.saves = {
    fortitude: {
      roll: vi.fn(async (args) => {
        const outcome = (c.__degree ?? degree);
        rolls.push({ id, dc: args?.dc?.value, outcome, origin: args?.origin?.id, options: args?.extraRollOptions });
        return { degreeOfSuccess: index.indexOf(outcome), total: 10 + index.indexOf(outcome) * 5, dice: [{ faces: 20, results: [{ result: 10, active: true }] }] };
      }),
    },
  };
  c.toggleDefeated = vi.fn(async function () { this.isDefeated = true; });
  asTokenDocument(c, { live, scene });
  return c;
}

/**
 * The Blindheim (`actorName`) at (0,1) with its real Spotlight item, and the creatures in `creatures` ({ id, gx, gy, disposition, degree }).
 * `light` / `flags` seed the blindheim token; `live` gives the live token-light data object, a getFlag and an EmbeddedCollection.
 * `d4` is the sequence of 1d4 results the module's Roll sees. Returns the combat, the combatants, the item and the save-roll log.
 */
export function blindSetup({
  actorName = "Blindheim", live = false, creatures = [{ id: "foe", gx: 3, disposition: 1 }], light = null, flags = null, picks = [], actions = 3,
  d4 = [], item = null, inCombat = true, extraTokens = [], worldTime = 1000,
} = {}) {
  installGlobals();
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.userId = "u1";
  globalThis.game.time.worldTime = worldTime;
  globalThis.game.users = { activeGM: { isSelf: true } };
  const rolls = [];
  const d4Queue = [...d4];
  const formulas = [];
  globalThis.Roll = class {
    constructor(f) { this.formula = f; formulas.push(f); }
    async evaluate() { this.total = /^1d4$/.test(this.formula) ? (d4Queue.shift() ?? 2) : 1; return this; }
    async toMessage() {}
  };
  const spot = item ?? spotlightItem(actorName, "spot1", { live });
  const scene = { id: "s", grid: { size: G, distance: 5 }, width: 12 * G, height: 3 * G, tokens: live ? new FakeTokens() : [], walls: { contents: [] }, regions: [] };
  // the module's hidden placement templates (computeAreaPlacements) for the OLD report-only area-save path of the same text
  scene.createEmbeddedDocuments = vi.fn(async (_t, data) => data.map((d, i) => ({ ...d, id: `tpl${i}`, delete: vi.fn(async () => {}) })));
  scene.deleteEmbeddedDocuments = vi.fn(async () => []);
  const blind = makeCombatant({ id: "blind", gx: 0, gy: 1, disposition: -1, action: [spot] });
  blind.name = actorName;
  blind.initiative = 15;
  const actor = blind.actor;
  actor.name = actorName;
  actor.system.details = { level: { value: 2 } };
  actor.items = [spot];
  asTokenDocument(blind, { light, flags, live, scene });
  const others = creatures.map((c) => creatureCombatant(c, { live, scene, rolls }));
  const combat = makeCombat(blind, others, { picks, actionsRemaining: actions, width: 12 });
  combat.turns = [blind, ...others];
  combat.scene = Object.assign(scene, { tokens: scene.tokens });
  const tokens = [blind, ...others].map((c) => c.token).concat(extraTokens);
  if (live) for (const t of tokens) scene.tokens.set(t.id, t);
  else scene.tokens = tokens;
  globalThis.game.scenes = { viewed: scene, get: () => scene };
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: () => true } }) } }; // the old area path's template shape: everything is inside
  if (!inCombat) {
    globalThis.game.combats = { contents: [], has: () => false };
    globalThis.game.combat = null;
  } else {
    globalThis.game.combats = { contents: [combat], has: () => true };
    globalThis.game.combat = combat;
    combat.started = true;
  }
  return { combat, blind, actor, item: spot, others, byId: Object.fromEntries(others.map((c) => [c.id, c])), rolls, formulas, scene, token: blind.token };
}

/** A creature standing on the scene that is not in the combat (a bystander or a party member between fights). */
export function bystander(s, opts) {
  const c = creatureCombatant({ disposition: 1, ...opts }, { live: Boolean(s.scene.tokens instanceof Map), scene: s.scene, rolls: s.rolls });
  if (s.scene.tokens instanceof Map) s.scene.tokens.set(c.token.id, c.token);
  else s.scene.tokens.push(c.token);
  return c;
}

export const flagOf = (token) => token.flags?.[MODULE_ID]?.blindheimLight;
export const pick = (slug = "spotlight") => ({ type: "npcSelf", slug, targetId: null, rationale: "spotlight" });

/** Persists the pick and returns the pending turn (the way the model's choice reaches the real builder). */
export async function pending(api, s, p) {
  if (p) turnState(s.combat).maneuverPicks = [p];
  return api.getPendingAgentTurn(s.combat);
}

export { installGlobals, makeCombatant, makeCombat };
