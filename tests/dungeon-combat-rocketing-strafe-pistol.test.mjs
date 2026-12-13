// tests/dungeon-combat-rocketing-strafe-pistol.test.mjs
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { npcMoveStrikeActions, isAbilityRecharged } from "../scripts/combat-leaves-2.mjs";
import { computeNpcMoveEntries, npcMoveDescriptorFor, planNpcMove } from "../scripts/combat-leaves-4.mjs";
import { featGatingTraits, moverSpeedsOf, chebyshevSquares } from "../scripts/combat-leaves.mjs";
import { actorActionItems, actionItemSlug } from "../scripts/combat-primitives.mjs";
import { npcMoveBudget } from "../scripts/npc-move-parse.mjs";
import { loadedRounds } from "../scripts/firearm-state.mjs";
import { pistolWeaponOf, pistolReady, pistolMoveEntries } from "../scripts/rocketing-strafe-pistol.mjs";
import { G, installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState } from "./helpers/feat-execution-fixture.mjs";

// #2317: after #2660 computeNpcMoveEntries lives in combat-leaves-4.mjs and the pistol entries are added at its one call site
// in dungeon-combat.mjs (buildPendingAgentTurn); `moveEntriesWithPistol` repeats that composition with the same real
// collaborators the core's PISTOL_CORE holds; the call site itself is exercised by the getPendingAgentTurn describe at the
// end of this file (the real buildPendingAgentTurn, no re-composition).
// #2317: Rocketing Strafe's second option, one slide pistol Strike. Texts and items are the unedited pf2e 8.7.2
// data: the Rocketing Strafe item from the #1898 fixture, the Rocketeer's weapon and melee "Slide Pistol" from the pack.
// Shapes: the pack weapon has `system.ammo.capacity` 1 (source) and no subitems, so it is never loaded; the live
// shape is the prepared weapon (`capacity-5` trait -> capacity 5; rounds are `subitems` with a `quantity`,
// `consumeAmmo()` is pf2e's). An NPC Strike is the `melee` item's action (slug and label from the item, range
// `{ increment, max }`); a weapon item's own Strike has the weapon as `.item` and the system's roll spends the round.

const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/npc-move-multi-strike-8.7.2.json", import.meta.url), "utf8"));
const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
const ROCKETEER = JSON.parse(readFileSync(`${PACKS}/pathfinder-npc-core/engineer/rocketeer.json`, "utf8"));
const packItem = (type, name) => JSON.parse(JSON.stringify(ROCKETEER.items.find((i) => i.type === type && i.name === name)));

const strafe = () => {
  const entry = FIXTURE.entries.find((e) => e.actor === "Rocketeer" && e.name === "Rocketing Strafe");
  return Object.assign(JSON.parse(JSON.stringify(entry.item)), { id: "ab1", slug: null, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) });
};

/** The live-prepared slide pistol: capacity 5 from the trait, `rounds` loaded as one ammo subitem stack. */
function liveWeapon(rounds, { jammed = false } = {}) {
  const source = packItem("weapon", "Slide Pistol");
  const ammo = { type: "ammo", quantity: rounds, system: {} };
  const weapon = {
    ...source, id: "w1", slug: "slide-pistol", name: "Slide Pistol",
    system: { ...source.system, ammo: { baseType: "rounds-slide-pistol", builtIn: false, capacity: 5 } },
    subitems: rounds > 0 ? [ammo] : [],
    flags: { "pf2e-dungeon-crawl": jammed ? { jammed: true } : {} },
    consumeAmmo: vi.fn(async () => { ammo.quantity = Math.max(0, ammo.quantity - 1); weapon.subitems = ammo.quantity > 0 ? [ammo] : []; }),
  };
  return weapon;
}

/** A Strike action by the `melee` item "Slide Pistol" (the NPC shape), or by the weapon itself. */
function pistolStrike(outcome = "success", { weapon = null } = {}) {
  const item = weapon ?? { ...packItem("melee", "Slide Pistol"), id: "m1", slug: "slide-pistol", type: "melee" };
  const strike = makeStrike(item);
  strike.slug = "slide-pistol";
  strike.label = "Slide Pistol";
  for (const variant of strike.variants) {
    variant.roll = vi.fn(async () => {
      // the system's own roll spends the round when the Strike is the weapon's (consumeAmmo in pf2e's check path)
      if (weapon) await weapon.consumeAmmo();
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] });
    });
  }
  return strike;
}
const fistStrike = () => {
  const strike = makeStrike(makeWeapon({ id: "fist-w", slug: "fist" }));
  strike.label = "Fist";
  strike.item.system.damageRolls = { a: { damage: "1d8", damageType: "bludgeoning" } };
  for (const variant of strike.variants) variant.roll = vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "success" } } }, rolls: [] }); });
  return strike;
};
const rolls = (strike) => strike.variants.map((v) => v.roll.mock.calls.length);

function setup({ opponents, strikes, weapon = null, mapIncrement = 0, targetId, slug = "rocketing-strafe:pistol", width = 24 }) {
  const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: [strafe()], actions: strikes });
  mover.actor.system.movement.speeds = { fly: { value: 30 } };
  mover.actor.itemTypes.weapon = weapon ? [weapon] : [];
  const combat = makeCombat(mover, opponents, { picks: [{ type: "npcMove", slug, targetId }], actionsRemaining: 3, mapIncrement, width });
  combat.turns = [mover, ...opponents];
  return { mover, combat };
}
const foe = (id, gx, gy = 1) => { const c = makeCombatant({ id, gx, gy, disposition: 1 }); c.token.elevation = 0; return c; };
const PISTOL_CORE = { actorActionItems, npcMoveDescriptorFor, actionItemSlug, isAbilityRecharged, featGatingTraits, moverSpeedsOf, npcMoveBudget, planNpcMove, npcMoveStrikeActions, chebyshevSquares };
const moveEntriesWithPistol = (combat, mover, foes, actions) => { const base = computeNpcMoveEntries(combat, mover, foes, actions); return [...base, ...pistolMoveEntries(combat, mover, foes, actions, base, PISTOL_CORE)]; };
const names = (combat, mover, foes) => moveEntriesWithPistol(combat, mover, foes, 3).map((e) => e.slug);
const lastText = (combat) => combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1).result.text;

class DamageRoll {
  constructor(formula) { this.formula = formula; DamageRoll.log.push(formula); }
  async evaluate() { this.total = 7; return this; }
  async alter(mult) { DamageRoll.log.push(`x${mult}`); return { total: 14 }; }
}
DamageRoll.log = [];

beforeEach(() => {
  installGlobals();
  DamageRoll.log = [];
  globalThis.CONFIG.Dice.rolls = [DamageRoll];
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } };
});

describe("the slide pistol's state (#2317)", () => {
  it("the compendium weapon (capacity 1, no subitems) is never loaded; the live prepared one with rounds is", () => {
    const packWeapon = packItem("weapon", "Slide Pistol");
    expect(loadedRounds(packWeapon)).toBe(0);
    expect(loadedRounds(liveWeapon(3))).toBe(3);
    expect(loadedRounds(liveWeapon(0))).toBe(0);
  });
  it("pistolReady: a loaded, working slide pistol only; pistolWeaponOf finds it by slug", () => {
    const actor = (w) => ({ itemTypes: { weapon: w ? [w] : [] }, items: w ? [w] : [] });
    expect(pistolWeaponOf(actor(liveWeapon(2)))?.id).toBe("w1");
    expect(pistolReady(actor(liveWeapon(2)))).toBe(true);
    expect(pistolReady(actor(liveWeapon(0)))).toBe(false);
    expect(pistolReady(actor(packItem("weapon", "Slide Pistol")))).toBe(false);
    expect(pistolReady(actor(liveWeapon(2, { jammed: true })))).toBe(false);
    expect(pistolReady(actor(null))).toBe(false);
  });
});

describe("npcMoveStrikeActions ranged branch (#2317)", () => {
  const actor = (...strikes) => ({ system: { actions: strikes } });
  it("ranged: the slide pistol's reach is its first range increment in squares; melee actions are left alone", () => {
    const a = actor(pistolStrike(), fistStrike());
    expect(npcMoveStrikeActions(a, ["slide pistol"], 5, { ranged: true })).toEqual([{ slug: "slide-pistol", label: "Slide Pistol", reachSquares: 6 }]);
    expect(npcMoveStrikeActions(a, ["fist"], 5, { ranged: true })).toEqual([]);
  });
  it("without the option the melee behaviour is unchanged: the pistol is not a melee Strike", () => {
    const a = actor(pistolStrike(), fistStrike());
    expect(npcMoveStrikeActions(a, [], 5).map((x) => x.slug)).toEqual(["fist"]);
    expect(npcMoveStrikeActions(a, ["slide pistol"], 5)).toEqual([]);
  });
});

describe("Rocketing Strafe pistol option: candidates (#2317)", () => {
  it("a loaded pistol and one target in range: both options are offered", () => {
    const { combat, mover } = setup({ opponents: [foe("a", 8)], strikes: [fistStrike(), pistolStrike()], weapon: liveWeapon(3), targetId: "a" });
    expect(names(combat, mover, [combat.combatants[1]])).toEqual(["rocketing-strafe", "rocketing-strafe:pistol"]);
    const pistol = moveEntriesWithPistol(combat, mover, [combat.combatants[1]], 3)[1];
    expect(pistol).toMatchObject({ variant: "pistol", kind: "move", cost: 2, mode: "fly", itemId: "ab1" });
    expect(pistol.plan.strideStrikes).toMatchObject({ maxStrikes: 1, mapRule: "normal", ranged: true, bonusDamage: { dice: "2d6", precision: false, whenAbove: false } });
  });
  it("an empty pistol, the compendium weapon (no live ammo) or a jammed one: only the melee option", () => {
    for (const weapon of [liveWeapon(0), packItem("weapon", "Slide Pistol"), liveWeapon(3, { jammed: true }), null]) {
      const { combat, mover } = setup({ opponents: [foe("a", 8)], strikes: [fistStrike(), pistolStrike()], weapon, targetId: "a" });
      expect(names(combat, mover, [combat.combatants[1]])).toEqual(["rocketing-strafe"]);
    }
  });
  it("no melee Strike but a loaded pistol: only the pistol option", () => {
    const { combat, mover } = setup({ opponents: [foe("a", 8)], strikes: [pistolStrike()], weapon: liveWeapon(1), targetId: "a" });
    expect(names(combat, mover, [combat.combatants[1]])).toEqual(["rocketing-strafe:pistol"]);
  });
  it("a loaded pistol but no ready pistol Strike: the pistol option is not offered", () => {
    const { combat, mover } = setup({ opponents: [foe("a", 8)], strikes: [fistStrike()], weapon: liveWeapon(1), targetId: "a" });
    expect(names(combat, mover, [combat.combatants[1]])).toEqual(["rocketing-strafe"]);
  });
  it("two different targets reachable in melee: the AI prefers melee, the pistol option is not offered", () => {
    const { combat, mover } = setup({ opponents: [foe("a", 3, 0), foe("b", 6, 2)], strikes: [fistStrike(), pistolStrike()], weapon: liveWeapon(3), targetId: "b" });
    expect(names(combat, mover, [combat.combatants[1], combat.combatants[2]])).toEqual(["rocketing-strafe"]);
  });
  it("one target in pistol range that melee cannot reach: the pistol option is offered", () => {
    // 6 squares of flight + 1 square of reach = 7; the pistol reaches 6 + 6 = 12.
    const { combat, mover } = setup({ opponents: [foe("a", 11)], strikes: [fistStrike(), pistolStrike()], weapon: liveWeapon(3), targetId: "a" });
    // the melee entry is #1898's and unchanged (it offers the approach whatever the reach); the pistol entry is added
    expect(names(combat, mover, [combat.combatants[1]])).toEqual(["rocketing-strafe", "rocketing-strafe:pistol"]);
  });
  it("a target beyond the first range increment of the whole movement: not offered", () => {
    const { combat, mover } = setup({ opponents: [foe("a", 20)], strikes: [fistStrike(), pistolStrike()], weapon: liveWeapon(3), targetId: "a" });
    expect(names(combat, mover, [combat.combatants[1]])).toEqual(["rocketing-strafe"]);
  });
});

describe("Rocketing Strafe pistol option: the Strike (#2317)", () => {
  const PICK = "npcMove:ab1:approach:a:pistol";
  it("flies and makes exactly one ranged Strike at the normal MAP, +2d6 on a hit, one round spent (melee-item Strike: the module spends it)", async () => {
    const pistol = pistolStrike("success");
    const weapon = liveWeapon(3);
    const { combat, mover } = setup({ opponents: [foe("a", 11)], strikes: [fistStrike(), pistol], weapon, targetId: "a" });
    await applyAgentDecision(combat, "npc", PICK, "r");
    expect(mover.token.x / G).toBeGreaterThan(0);
    expect(rolls(pistol)).toEqual([1, 0, 0]);
    expect(DamageRoll.log).toEqual(["(2d6)[piercing]"]);
    expect(weapon.consumeAmmo).toHaveBeenCalledTimes(1);
    expect(loadedRounds(weapon)).toBe(2);
    expect(turnState(combat).mapIncrement).toBe(1);
    expect(lastText(combat)).toContain("1 Strike at a");
  });
  it("starts from the turn's MAP: the second attack of the turn rolls the second variant", async () => {
    const pistol = pistolStrike("success");
    const { combat } = setup({ opponents: [foe("a", 11)], strikes: [pistol], weapon: liveWeapon(3), mapIncrement: 1, targetId: "a" });
    await applyAgentDecision(combat, "npc", PICK, "r");
    expect(rolls(pistol)).toEqual([0, 1, 0]);
  });
  it("a critical hit doubles the extra damage; a miss and a critical failure add none (the round is still spent)", async () => {
    const crit = pistolStrike("criticalSuccess");
    await applyAgentDecision(setup({ opponents: [foe("a", 11)], strikes: [crit], weapon: liveWeapon(3), targetId: "a" }).combat, "npc", PICK, "r");
    expect(DamageRoll.log).toEqual(["(2d6)[piercing]", "x2"]);
    for (const outcome of ["failure", "criticalFailure"]) {
      DamageRoll.log = [];
      const weapon = liveWeapon(3);
      const pistol = pistolStrike(outcome);
      await applyAgentDecision(setup({ opponents: [foe("a", 11)], strikes: [pistol], weapon, targetId: "a" }).combat, "npc", PICK, "r");
      expect(DamageRoll.log).toEqual([]);
      expect(weapon.consumeAmmo).toHaveBeenCalledTimes(1);
    }
  });
  it("a Strike that is the weapon's own (the system's roll spends the round): the module spends no second one", async () => {
    const weapon = liveWeapon(3);
    weapon.system.damageRolls = { a: { damage: "1d6", damageType: "piercing" } };
    const pistol = pistolStrike("success", { weapon });
    const { combat } = setup({ opponents: [foe("a", 11)], strikes: [pistol], weapon, targetId: "a" });
    await applyAgentDecision(combat, "npc", PICK, "r");
    expect(rolls(pistol)).toEqual([1, 0, 0]);
    expect(weapon.consumeAmmo).toHaveBeenCalledTimes(1);
    expect(loadedRounds(weapon)).toBe(2);
  });
  it("the card carries the round spent and the Interact note", async () => {
    const { combat } = setup({ opponents: [foe("a", 11)], strikes: [pistolStrike()], weapon: liveWeapon(3), targetId: "a" });
    await applyAgentDecision(combat, "npc", PICK, "r");
    expect(lastText(combat)).toContain("Interact");
    expect(lastText(combat)).toContain("1 round spent");
  });
  it("a pistol emptied between the offer and the execution: nothing is spent or rolled", async () => {
    const pistol = pistolStrike();
    const weapon = liveWeapon(3);
    const { combat } = setup({ opponents: [foe("a", 11)], strikes: [pistol], weapon, targetId: "a" });
    weapon.subitems = [];
    await applyAgentDecision(combat, "npc", PICK, "r");
    expect(rolls(pistol)).toEqual([0, 0, 0]);
    expect(weapon.consumeAmmo).not.toHaveBeenCalled();
  });
  it("the melee option of the same item is unchanged: two melee Strikes, no round spent", async () => {
    const fist = fistStrike();
    const weapon = liveWeapon(3);
    const { combat } = setup({ opponents: [foe("a", 3, 0), foe("b", 6, 2)], strikes: [fist, pistolStrike()], weapon, targetId: "b", slug: "rocketing-strafe" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:b", "r");
    expect(rolls(fist)).toEqual([1, 1, 0]);
    expect(weapon.consumeAmmo).not.toHaveBeenCalled();
  });
});

describe("the pistol entries reach the agent's candidate list through the real getPendingAgentTurn (#2317 wiring)", () => {
  const pending = async (weapon) => {
    const { combat, mover } = setup({ opponents: [foe("a", 8)], strikes: [fistStrike(), pistolStrike()], weapon, targetId: "a" });
    const flags = { agentControlled: true };
    mover.getFlag = (_m, key) => flags[key];
    combat.combatant = mover;
    combat.getFlag = combat.getFlag ?? (() => undefined);
    return getPendingAgentTurn(combat);
  };
  const slugs = (turn) => JSON.stringify(turn?.candidates ?? turn).match(/rocketing-strafe(:pistol)?/g) ?? [];
  // The one target is 8 squares away: out of the melee option's reach, inside the pistol's range after the Fly, so the
  // list holds the pistol entry or nothing from Rocketing Strafe at all.
  it("a world Rocketeer with loaded rounds is offered the pistol option", async () => {
    const turn = await pending(liveWeapon(3));
    expect(turn).not.toBeNull();
    expect(slugs(turn)).toContain("rocketing-strafe:pistol");
  });
  it("one without loaded rounds (empty, and the compendium weapon) is not offered it", async () => {
    for (const weapon of [liveWeapon(0), packItem("weapon", "Slide Pistol")]) {
      const turn = await pending(weapon);
      expect(turn).not.toBeNull();
      expect(slugs(turn)).not.toContain("rocketing-strafe:pistol");
    }
  });
});
