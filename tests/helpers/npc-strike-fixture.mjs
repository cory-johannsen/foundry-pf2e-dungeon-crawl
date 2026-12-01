// #978: shared stubs for the strike-plus-shape execution tests (copied from
// dungeon-combat-npc-strike-execution.test.mjs's local helpers).
import { vi } from "vitest";
import { makeCombatant, makeCombat, makeStrike, makeWeapon, installGlobals } from "./feat-execution-fixture.mjs";

export const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

export function ability({ id = "ab1", name, description, cost = 1, frequency = null, traits = [] }) {
  return {
    id,
    name,
    slug: null,
    uuid: `Actor.npc.Item.${id}`,
    type: "action",
    system: { actionType: { value: "action" }, actions: { value: cost }, traits: { value: traits }, frequency, description: { value: description } },
    update: vi.fn(async function (changes) {
      if ("system.frequency.value" in changes) this.system.frequency.value = changes["system.frequency.value"];
    }),
    toMessage: vi.fn(async () => {}),
  };
}

/** A ready Strike; `damageTypes` populate the item's own static weapon data. */
export function strike(slug, { outcomes = ["success"], total = 25, natural = 12, reach = null, damageTypes = ["piercing"], label = null } = {}) {
  const weapon = makeWeapon({ id: `w-${slug}`, slug });
  weapon.system.damage = { damageType: damageTypes[0], ...(damageTypes[1] ? { damageType2: damageTypes[1] } : {}) };
  const s = makeStrike(weapon, { reach });
  if (label) s.label = label;
  let call = 0;
  for (const variant of s.variants) {
    variant.roll = vi.fn(async () => {
      const outcome = outcomes[Math.min(call, outcomes.length - 1)];
      call += 1;
      game.messages.contents.push({
        flags: { pf2e: { context: { outcome } } },
        rolls: [{ total, dice: [{ faces: 20, results: [{ result: natural, active: true }] }] }],
      });
    });
  }
  s.damage = vi.fn(async () => ({ total: 7, alter: async () => ({ total: 14 }) }));
  s.critical = vi.fn(async () => ({ total: 14, alter: async () => ({ total: 28 }) }));
  return s;
}

export function withConditions(c, slugs) {
  c.actor.conditions = slugs.map((slug) => ({ slug }));
  c.actor.getCondition = (slug) => c.actor.conditions.find((x) => x.slug === slug) ?? null;
  c.actor.increaseCondition = vi.fn(async (slug) => {
    if (!c.actor.conditions.some((x) => x.slug === slug)) c.actor.conditions.push({ slug });
  });
  c.actor.decreaseCondition = vi.fn(async (slug) => {
    c.actor.conditions = c.actor.conditions.filter((x) => x.slug !== slug);
  });
  return c;
}

export function setup({ item, strikes = [], opponents, picks, actionsRemaining = 3, mapIncrement = 0, npcItems = [], allies = [], npcGx = 1, npcGy = 1 }) {
  const npc = makeCombatant({ id: "npc", gx: npcGx, gy: npcGy, disposition: -1, action: [item], actions: strikes });
  npc.actor.items = [item, ...npcItems];
  const combat = makeCombat(npc, [...opponents, ...allies], { picks, actionsRemaining, mapIncrement, width: 12 });
  combat.turns = [npc, ...opponents, ...allies];
  for (const c of [npc, ...opponents, ...allies]) c.parent = combat;
  return { npc, combat };
}

export function opponent(id, gx, gy, { conditions = [], ac = 18, size = "med", saveOutcome = "failure", disposition = 1, hp = 20 } = {}) {
  const c = withConditions(makeCombatant({ id, gx, gy, disposition }), conditions);
  c.actor.armorClass = { value: ac };
  c.actor.size = size;
  c.actor.system.attributes.hp = { value: hp, max: hp };
  c.toggleDefeated = vi.fn(async () => {});
  const save = { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(saveOutcome) })) };
  c.actor.saves = { fortitude: save, reflex: save, will: save };
  return c;
}

export function installStrikeGlobals() {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = {
    Modifier: class {
      constructor(data) {
        Object.assign(this, data);
      }
    },
  };
  class DamageRoll {
    constructor(formula) {
      this.formula = formula;
    }
    async evaluate() {
      this.total = 6;
      return this;
    }
    async alter(m) {
      return { formula: this.formula, total: this.total * m };
    }
  }
  globalThis.CONFIG.Dice.rolls = [DamageRoll];
  globalThis.game.packs = { get: () => null };
}
