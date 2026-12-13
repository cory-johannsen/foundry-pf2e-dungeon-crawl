// #2213: the shared board for the Diabolic Impalement tests: the REAL pf2e 8.7.2 item (tests/fixtures/npc-carry-ability-slice.json,
// both Diabolic Archdragon variants share the text), the real reviewed carry table, a Foundry-style flag store (the grab record is
// written through the module's own forcesWriteValue / `-=key` path), and creatures in the shapes the live system gives.
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { G, installGlobals, makeCombatant } from "./feat-execution-fixture.mjs";
import { foundrySetFlag } from "./foundry-flag-store.mjs";
import { validateCarryTable, setCarryTable } from "../../scripts/npc-carry.mjs";
import { recordGrab } from "../../scripts/dungeon-strike-riders.mjs";

export const MODULE = "pf2e-dungeon-crawl";
const load = (rel) => JSON.parse(readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8"));
export const SLICE = load("tests/fixtures/npc-carry-ability-slice.json");
export const TABLE = validateCarryTable(load("data/npc-carry-abilities.json")).entries;
export const REAL_TEXT = SLICE.entries.find((e) => e.name === "Diabolic Impalement").item.system.description.value;

/** A pf2e Collection-like (the live `actor.conditions` shape): iterating yields the VALUES, not [key, value] pairs. */
export class Coll {
  constructor(list = []) { this.map = new Map(list.map((c, i) => [c.id ?? `c${i}`, c])); }
  [Symbol.iterator]() { return this.map.values(); }
  get contents() { return [...this.map.values()]; }
  find(fn) { return this.contents.find(fn); }
  filter(fn) { return this.contents.filter(fn); }
  add(c) { this.map.set(c.id, c); }
  removeSlug(slug) { for (const [k, v] of this.map) if (v.slug === slug) this.map.delete(k); }
}

export const state = { degree: 2, rollTotal: 35, damageRolls: [], athleticsThrows: false };

/** installGlobals() plus a DamageRoll that records its formula and every alter() multiplier. */
export function installWorld() {
  installGlobals();
  state.degree = 2;
  state.rollTotal = 35;
  state.damageRolls = [];
  state.athleticsThrows = false;
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.game.settings = { get: () => 0 };
  class DamageRoll {
    constructor(formula, mult = 1) { this.formula = formula; this.multiplier = mult; this.total = state.rollTotal * mult; state.damageRolls.push(this); }
    async evaluate() { return this; }
    async toMessage() {}
    async alter(mult) { return new DamageRoll(this.formula, this.multiplier * mult); }
  }
  globalThis.CONFIG.Dice.rolls = [DamageRoll];
  setCarryTable(TABLE);
}

export function dragonItem({ id = "di1", text = REAL_TEXT, actions = 1 } = {}) {
  return {
    id, name: "Diabolic Impalement", slug: "diabolic-impalement", type: "action", uuid: `Actor.dragon.Item.${id}`,
    system: { actionType: { value: "action" }, actions: { value: actions }, traits: { value: ["attack", "unholy"] }, frequency: null, description: { value: text } },
    toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

/** `live` conditions are a Collection of condition items; plain ones an Array of the same items. */
function wireConditions(actor, { live, conditions }) {
  const items = conditions.map((slug, i) => ({ id: `cond-${actor.id}-${i}`, slug, type: "condition", value: 1 }));
  actor.conditions = live ? new Coll(items) : items;
  actor.increaseCondition = vi.fn(async (slug) => {
    const c = { id: `cond-${actor.id}-${slug}`, slug, type: "condition", value: 1 };
    if (live) actor.conditions.add(c); else actor.conditions = [...actor.conditions, c];
  });
  actor.decreaseCondition = vi.fn(async (slug) => {
    if (live) actor.conditions.removeSlug(slug); else actor.conditions = actor.conditions.filter((c) => c.slug !== slug);
  });
}

export function makeVictim(id, { live = false, conditions = ["grabbed"], fortDc = 30, hp = 100, type = "character", gx = 2, gy = 1, saves = "derived" } = {}) {
  const c = makeCombatant({ id, gx, gy, disposition: 1, type });
  c.token.elevation = 0;
  wireConditions(c.actor, { live, conditions });
  c.actor.system.attributes.hp = { value: hp, max: 100 };
  c.actor.isDead = false;
  // live: derived `saves.fortitude.dc.value` (a Number); compendium: only the system source's `saves.fortitude.value` (a modifier).
  if (saves === "derived") c.actor.saves = { fortitude: { dc: { value: fortDc } } };
  else c.actor.system.saves = { fortitude: { value: 12 } };
  c.actor.applyDamage = vi.fn(async ({ damage }) => { c.actor.system.attributes.hp.value = Math.max(0, c.actor.system.attributes.hp.value - damage.total); });
  c.actor.itemTypes.effect = [];
  c.toggleDefeated = vi.fn(async function () { this.isDefeated = true; });
  return c;
}

/**
 * The board: one Diabolic Archdragon (`dragon`, with its real item) and victims. `victims` is a list of
 * `{ id, limb, grabbed?, ...makeVictim options }`; each is recorded as held in `limb` through the real recordGrab
 * (`recordForm: "flat"` writes the old flat record instead, which normalizeGrabRecord reads as a list of one).
 */
export async function world({ live = false, victims = [{ id: "pc", limb: "claws" }], itemOverrides = {}, athleticsDc = 44, round = 2, turn = 0, withItem = true, variant = "Diabolic Archdragon", recordForm = "list", picks = [] } = {}) {
  const item = dragonItem(itemOverrides);
  const dragon = makeCombatant({ id: "dragon", gx: 1, gy: 1, disposition: -1 });
  dragon.name = variant;
  dragon.token.elevation = 0;
  dragon.actor.items = withItem ? [item] : [];
  dragon.actor.itemTypes.action = withItem ? [item] : [];
  dragon.actor.itemTypes.melee = [];
  dragon.actor.getRollData = () => ({});
  dragon.actor.skills.athletics = {
    dc: { value: athleticsDc },
    roll: vi.fn(async () => {
      if (state.athleticsThrows) throw new Error("roll blew up");
      return { degreeOfSuccess: state.degree, total: 40 };
    }),
  };
  wireConditions(dragon.actor, { live, conditions: [] });
  const bodies = victims.map((v) => makeVictim(v.id, { live, ...v }));
  const combatants = [dragon, ...bodies];
  const flags = {
    dungeonSlot: "slot-1", reactionUsed: {},
    agentTurnState: { combatantId: "dragon", round, turn, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: picks, counter: 1 },
  };
  const combat = {
    id: "combat-1", round, turn, started: true, combatants: Object.assign(combatants, { get: (id) => combatants.find((c) => c.id === id) }), turns: combatants,
    flags, previous: null,
    scene: { id: "s", grid: { size: G, distance: 5 }, width: 16 * G, height: 3 * G, tokens: combatants.map((c) => c.token), walls: { contents: [] }, regions: [] },
    getFlag: (m, k) => (m === MODULE ? flags[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { if (m === MODULE) foundrySetFlag(flags, k, v); }),
  };
  Object.defineProperty(combat, "combatant", { get: () => combatants.find((c) => c.id === combat.turns[combat.turn]?.id) ?? dragon, configurable: true });
  for (const c of combatants) c.parent = combat;
  for (const [i, v] of victims.entries()) {
    if (v.limb === undefined || v.held === false) continue;
    const who = bodies[i];
    if (recordForm === "flat") flags.grabs = { ...(flags.grabs ?? {}), dragon: { targetId: who.id, targetActorUuid: who.actor.uuid, limb: v.limb, round: 1 } };
    else await recordGrab(combat, dragon, who, { limb: v.limb, single: false });
  }
  return { combat, dragon, item, victims: bodies, who: (id) => combatants.find((c) => c.id === id), flags };
}

export const pick = (targetId = "pc", itemId = "di1") => ({ type: "npcSelf", family: "diabolicImpalement", itemId, targetId });
