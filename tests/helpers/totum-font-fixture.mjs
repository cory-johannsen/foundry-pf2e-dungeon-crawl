import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { validateFireTable } from "../../scripts/npc-fire-abilities.mjs";
import { makeCombatant, makeCombat, makeStrike, makeWeapon } from "./feat-execution-fixture.mjs";

// #1980: shared fixtures for the Totum Font attunement-family tests: the real compendium items (pf2e 8.7.2, the
// slice generated from pathfinder-monster-core-2) and a font combatant wired like the NPC move tests.
const load = (rel) => JSON.parse(readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8"));
export const SLICE = load("tests/fixtures/npc-fire-abilities-slice.json").entries;
export const TABLE = validateFireTable(load("data/npc-fire-abilities.json")).entries;
export const dataOf = (name) => SLICE.find((e) => e.name === name).item;

/** A font ability item: the real compendium data with the spy methods an executed ability needs. */
export function fontItem(name, id, { cost } = {}) {
  const data = structuredClone(dataOf(name));
  return {
    ...data,
    id,
    slug: null,
    type: "action",
    system: { ...data.system, frequency: data.system.frequency ?? null, ...(cost ? { actions: { value: cost } } : {}) },
    update: vi.fn(async () => {}),
    toMessage: vi.fn(async () => {}),
  };
}

/** A tendril Strike (reach 10) whose attack roll posts a chat message with `outcome`. */
export function tendril(outcome = "success", slug = "tendril") {
  const strike = makeStrike(makeWeapon({ id: `${slug}-w`, slug }), { reach: 10 });
  for (const variant of strike.variants) {
    variant.roll = vi.fn(async () => {
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] });
    });
  }
  return strike;
}

/** The font as a combatant: `items` are its action items; roll options as the live `getRollOptions()` Array
 * (null leaves the method off, an unreadable list). */
export function makeFont({ items, options = [], flySpeed = 60, strikes = [tendril()], gx = 0 } = {}) {
  const mover = makeCombatant({ id: "npc", gx, gy: 1, disposition: -1, action: items, actions: strikes, speed: 25 });
  if (flySpeed) mover.actor.system.movement.speeds.fly = { value: flySpeed };
  if (options !== null) mover.actor.getRollOptions = () => options;
  mover.actor.items = Object.assign([...items], { get: (id) => items.find((i) => i.id === id) });
  return mover;
}

export function setupFont({ items, foes, picks, options, flySpeed, strikes, gx, width = 24, actionsRemaining = 3 }) {
  const mover = makeFont({ items, options, flySpeed, strikes, gx });
  const combat = makeCombat(mover, foes, { picks, width, actionsRemaining, mapIncrement: 0 });
  combat.turns = [mover, ...foes];
  return { mover, combat };
}

export const foeOf = (id, gx, gy = 1) => makeCombatant({ id, gx, gy, disposition: 1 });

/** The turn's Strike log as #933 stores it on the combat (a plain flag object; `records` an Array). */
export const setStrikeLog = (combat, records, combatantId = "npc") => combat.setFlag("pf2e-dungeon-crawl", "agentStrikeLog", { combatantId, round: combat.round, records });

/** A creature that rolls `outcome` ("criticalFailure".."criticalSuccess") on every save and records the damage
 * `applyDamage` receives (formula, outcome) into `applied`. */
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];
export function saveFoe(id, gx, gy, { outcome = "failure", disposition = 1, applied = [], condition = [] } = {}) {
  const f = makeCombatant({ id, gx, gy, disposition });
  // The module reads a save's degree from the chat message the roll posts (rollSaveWithReactions).
  const roll = vi.fn(async () => {
    globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [{ total: 20, dice: [{ faces: 20, results: [{ result: 10, active: true }] }] }] });
    return { degreeOfSuccess: DEGREES.indexOf(outcome) };
  });
  f.actor.saves = { fortitude: { roll }, reflex: { roll }, will: { roll } };
  f.actor.applyDamage = vi.fn(async ({ damage, outcome: o }) => { applied.push({ id, formula: damage.formula, outcome: o }); });
  f.actor.conditions = condition;
  f.actor.getCondition = (slug) => f.actor.conditions.find((c) => c.slug === slug) ?? null;
  // increaseCondition returns the created condition item (flags plain, setFlag recording into them), as live.
  f.actor.increaseCondition = vi.fn(async (slug, { value } = {}) => {
    const item = { slug, value: value ?? null, flags: {}, setFlag: vi.fn(async (scope, key, v) => { (item.flags[scope] ??= {})[key] = v; }) };
    f.actor.conditions.push(item);
    return item;
  });
  f.actor.decreaseCondition = vi.fn(async (slug) => { f.actor.conditions = f.actor.conditions.filter((c) => c.slug !== slug); });
  return f;
}

/** A DamageRoll class that evaluates to 30 and supports alter(), as the breath-weapon path needs. */
export function installDamageRoll() {
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = 30; return this; }
    async alter(mult) { const r = new this.constructor(this.formula); r.total = Math.floor(30 * mult); r.mult = mult; return r; }
  }];
}

/** The font's self-ability world: the font combatant and foes in the standard combat fixture, `game.scenes.viewed`
 * set, the self entry computed through computeNpcSelfEntries. */
export function selfWorld({ items, foes, options, gx = 0, flySpeed = 60, remaining = 3 }) {
  const w = setupFont({ items, foes, options, gx, flySpeed, picks: [], actionsRemaining: remaining });
  w.combat.scene.height = 12 * 100;
  globalThis.game.scenes = { viewed: { id: "s" } };
  globalThis.game.users = { activeGM: { isSelf: true } };
  w.mover.actor.createEmbeddedDocuments = vi.fn(async () => []);
  return w;
}

/** Writes the turn state's `lastAction` (the plain object the combat flag stores). */
export function setLastAction(combat, lastAction) {
  combat.getFlag("pf2e-dungeon-crawl", "agentTurnState").lastAction = lastAction;
}

/** A `lastAction` for a tendril Strike at `targetId`, as recordLastAction builds it. */
export const tendrilHit = (targetId, { hit = true, degree = "success", limb = "tendril" } = {}) => ({
  type: "npcStrike",
  index: 0,
  strike: { limb, targetId, hit, degree, dealtDamage: hit, damageTypes: ["bludgeoning"], anyHit: hit, allHit: hit },
});
