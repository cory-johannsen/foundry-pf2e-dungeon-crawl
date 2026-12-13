// #2251: shared fixtures for Trick Shot. The feat is the REAL pf2e 8.7.2 item (tests/fixtures/trick-shot-real.json, copied from
// packs/pf2e feats/class/gunslinger/level-10/trick-shot.json); the pistol and the cover-item actor come from the real
// buildCoverItemActorData("barrel") / the firearm slice (real compendium weapons).
//
// Two shapes where the code branches (checked against the module's readers and the live world; see the report):
//   cover token: a TokenDocument -- `flags["pf2e-dungeon-crawl"].coverItem` is the TYPE ID STRING ("barrel"), set on the TOKEN by
//     foundry-api.mjs spawnCoverItems (the actor carries its own copy, which a token does not inherit), read with `getFlag`;
//     `dungeonSlot` is the room tag coverItemTokensForCombat scopes by; the actor is a hazard with `system.attributes.hp.value`.
//   Region: a RegionDocument in `scene.regions` -- a Collection (`.contents`, live) or a plain Array; `behaviors` likewise; each
//     behavior `{ type: "pf2e-dungeon-crawl.sceneMarker", disabled, system: { slug } }`; `bounds` is a getter returning a rectangle.
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { makeCombatant } from "./feat-execution-fixture.mjs";
import { ammoItem, gunslingerSetup, liveWeapon, turnState } from "./firearm-fixture.mjs";
import { attackRoll } from "./paired-shots-fixture.mjs";
import { buildCoverItemActorData } from "../../scripts/cover-items.mjs";

export const REAL = JSON.parse(readFileSync(new URL("../fixtures/trick-shot-real.json", import.meta.url), "utf8"));
export { liveWeapon, turnState };
export const MODULE_ID = "pf2e-dungeon-crawl";
export const G = 100;

/** The Trick Shot feat item with its real compendium text. */
export function featItem() {
  return { id: "feat-trick-shot", slug: "trick-shot", name: REAL.feat.name, type: REAL.feat.type, system: structuredClone(REAL.feat.system) };
}

/** A DamageRoll stand-in that records the formulas it was built with and reports how each victim's share was scaled. */
export const formulas = [];
export class FakeDamageRoll {
  constructor(formula) { this.formula = formula; formulas.push(formula); }
  async evaluate() { this.total = 20; return this; }
  async alter(multiplier) { return { formula: this.formula, total: this.total * multiplier, scaled: multiplier }; }
  async toMessage() {}
}
Object.defineProperty(FakeDamageRoll, "name", { value: "DamageRoll" });

/** A cover-item token as the live world holds it. `type` is the cover type id; `actorOnly` leaves the flag off the token (the
 * actor-data shape buildCoverItemActorData makes, which a spawned token does NOT inherit). */
export function coverToken({ id, type = "barrel", gx, gy = 0, hp = 20, actorOnly = false, flags = {}, actorFlags = {}, slot = "slot-1", name = null } = {}) {
  const actorData = buildCoverItemActorData(type);
  const tokenFlags = { ...(actorOnly ? {} : { coverItem: type }), dungeonSlot: slot, ...flags };
  const actorFlagStore = { ...actorData.flags[MODULE_ID], ...actorFlags };
  const token = {
    id, name: name ?? actorData.name, x: gx * G, y: gy * G, width: 1, height: 1, disposition: 0, uuid: `Scene.s.Token.${id}`,
    flags: { [MODULE_ID]: tokenFlags },
    getFlag(_m, key) { return this.flags[MODULE_ID]?.[key]; },
    actor: {
      type: actorData.type, name: actorData.name, system: { attributes: { hp: { value: hp, max: actorData.system.attributes.hp.max }, ac: { value: actorData.system.attributes.ac.value } } },
      flags: { [MODULE_ID]: actorFlagStore },
      getFlag(_m, key) { return this.flags[MODULE_ID]?.[key]; },
    },
  };
  token.delete = vi.fn(async function () { token.deleted = true; });
  return token;
}

/** A Foundry-style Collection stand-in: iterable with filter/map and a `contents` Array (the live shape; a plain Array lacks `contents`). */
const collection = (items) => Object.assign([...items], { contents: items });

/** A Region labelled with scene-marker slugs. `live` makes `regions`/`behaviors` Collection-shaped; the bounds are a getter. */
export function regionDoc({ id, name = "Alchemy Stores", gx, gy = 0, w = 1, h = 1, slugs = ["explosive"], disabled = false, flags = {}, live = true } = {}) {
  const behaviors = slugs.map((slug, i) => ({ id: `${id}-b${i}`, type: "pf2e-dungeon-crawl.sceneMarker", disabled, system: { slug }, update: vi.fn(async function (changes) { Object.assign(this, changes); }) }));
  const region = {
    id, name, flags: { [MODULE_ID]: flags },
    getFlag(_m, key) { return this.flags[MODULE_ID]?.[key]; },
    behaviors: live ? collection(behaviors) : behaviors,
    shapes: [{ type: "rectangle", x: gx * G, y: gy * G, width: w * G, height: h * G }],
    testPoint: () => false,
  };
  Object.defineProperty(region, "bounds", { get: () => ({ x: gx * G, y: gy * G, width: w * G, height: h * G }) });
  return region;
}

/**
 * A level-`level` Gunslinger at (0,0) holding `weapons` (default one loaded flintlock pistol), with the real Trick Shot feat, a
 * class DC of 24, and a scene holding `covers` (coverToken options), `regions` (regionDoc options), `walls`, `foes`
 * (`{ id, gx, disposition, outcome }`: a combatant with a scripted basic Reflex save). Each Strike's attack roll is scripted from
 * `outcomes` (the last repeats) and, like the system's own roll, spends a round through consumeAmmo and posts a chat message.
 */
/** Foundry's Collection keeps a cached `contents` array and REPLACES it on every change (live probe, #2251: the array read before a
 * message is created never grows). `post` appends through the same path the system's own roll uses. */
export function liveMessageCollection(initial = []) {
  let cache = [...initial];
  return { get contents() { return cache; }, get size() { return cache.length; }, add(m) { cache = [...cache, m]; } };
}
function postMessage(m) {
  const msgs = globalThis.game.messages;
  if (typeof msgs.add === "function") msgs.add(m); else msgs.contents.push(m);
}
export function tsSetup({
  weapons = [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 })], outcomes = ["success"], actions = 3, mapIncrement = 0, level = 10,
  covers = [{ id: "barrel1", gx: 4 }], regions = [], walls = [], foes = [{ id: "orc", gx: 12 }], withFeat = true, feat = featItem(), picks = [], liveRegions = true, classDc = 24, shooterSave = "failure", liveMessages = false, refuse = null, priorMessages = 0, foreignAfter = false,
} = {}) {
  if (liveMessages) globalThis.game.messages = liveMessageCollection();
  for (let n = 0; n < priorMessages; n++) postMessage({ flags: { pf2e: { context: { outcome: "success" } } } }); // earlier chat history
  const rolled = [];
  const strikes = weapons.map((w, i) => {
    const st = { type: "strike", ready: true, slug: w.slug, label: w.slug, item: w, traits: [], variants: [0, 1, 2].map(() => ({ roll: null })), damage: vi.fn(async () => null), critical: vi.fn(async () => null) };
    st.variants.forEach((variant, v) => {
      variant.roll = vi.fn(async (args) => {
        rolled.push({ index: i, weaponId: w.id, variant: v, args });
        if (refuse === "null") return null; // the system refused the roll (no ammunition, out of range): no message, no round
        if (refuse === "silent") return {}; // resolved but posted nothing
        if (refuse === "nullPosted") { postMessage({ flags: { pf2e: { context: { outcome: "success" } } } }); return null; } // posted a card, then reported a refusal
        postMessage({ flags: { pf2e: { context: { outcome: outcomes[Math.min(rolled.length - 1, outcomes.length - 1)] } } }, rolls: [attackRoll()] });
        if (foreignAfter) postMessage({ content: "another client's chat line" }); // lands after the Strike's card, carries no degree
        if (w.system.range) await w.consumeAmmo();
        return {};
      });
    });
    return st;
  });
  const foeCombatants = foes.map((f) => {
    const c = makeCombatant({ id: f.id, gx: f.gx, gy: f.gy ?? 0, disposition: f.disposition ?? 1 });
    c.initiative = 5;
    c.isDefeated = f.defeated ?? false;
    c.actor.saves = { reflex: { roll: vi.fn(async () => { postMessage({ flags: { pf2e: { context: { outcome: f.outcome ?? "failure" } } } }); }) } };
    return c;
  });
  const { gunslinger, combat, actor } = gunslingerSetup({
    weapons, stack: [ammoItem(weapons[0]?.system.ammo?.baseType ?? "rounds-flintlock-pistol", 5)], foes: foeCombatants, picks, actionsRemaining: actions,
    feats: withFeat ? [feat] : [], strikes,
  });
  actor.name = "Gunslinger";
  actor.level = level;
  actor.system.details = { level: { value: level } };
  actor.classDC = { dc: { value: classDc } };
  actor.saves = { reflex: { roll: vi.fn(async () => { postMessage({ flags: { pf2e: { context: { outcome: shooterSave } } } }); }) } };
  gunslinger.initiative = 17;
  gunslinger.token.id = "tok-gs";
  const all = [gunslinger, ...foeCombatants];
  combat.combatants = Object.assign(all, { get: (id) => all.find((c) => c.id === id) });
  const coverTokens = covers.map(coverToken);
  for (const c of all) c.token.getFlag = () => undefined; // a TokenDocument always has getFlag
  const tokens = [gunslinger.token, ...foeCombatants.map((c) => c.token), ...coverTokens];
  combat.scene.tokens = Object.assign(tokens, { contents: tokens, get: (id) => tokens.find((t) => t.id === id) });
  combat.scene.walls = { contents: walls };
  const regionDocs = regions.map((r) => regionDoc({ live: liveRegions, ...r }));
  combat.scene.regions = liveRegions ? collection(regionDocs) : regionDocs;
  globalThis.CONFIG.Dice.rolls = [FakeDamageRoll];
  formulas.length = 0;
  turnState(combat).mapIncrement = mapIncrement;
  return { gunslinger, combat, actor, weapons, strikes, rolled, foes: foeCombatants, covers: coverTokens, regions: regionDocs, feat };
}
