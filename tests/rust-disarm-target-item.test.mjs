import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import { disarmTargetItem, dropHeldItem } from "../scripts/combat-primitives.mjs";
import { packWeapon } from "./helpers-pack-weapon.mjs";

// #2903: which item a Rust Monster Disarm rusts. RAW: the item the Disarm targets (a HELD item) is the
// one subject to rust; the module picks it once (disarmTargetItem = first held item, as the drop does).
// (#2896 text) a Rust Monster's antenna Disarm. RAW (pf2e 8.7.2 Rust Monster): "On a success, the item is
// subject to the rust monster's rust ability in addition to the effects of the Disarm, and if the check
// to Disarm is a critical success, the rust monster drops the item on the ground in its own space."
// Driven through the real Disarm executor (applyAgentDecision -> executeManeuverCandidate ->
// applyManeuverOutcome) with the real Rust text and a real pack longsword (#2829 stats 5 / HP 20 / BT 10).
const data = checkPf2eDataDir();
const available = data.ok === true;
const G = 100;

function rustMonsterActor() {
  const json = JSON.parse(readFileSync(join(data.packsDir, "pathfinder-bestiary/rust-monster.json"), "utf8"));
  const rust = json.items.find((i) => i.name === "Rust");
  return [{ name: "Rust", type: "action", system: { description: { value: rust.system.description.value } } }];
}

function makeToken(x, y, disposition) {
  const token = { x, y, disposition, width: 1, height: 1 };
  token.update = vi.fn(async function (c) { Object.assign(this, c); });
  return token;
}

function makeCombatant({ id, gx, disposition, items = [], actions = [] }) {
  const flags = { agentControlled: true };
  return {
    id,
    name: id,
    isDefeated: false,
    token: makeToken(gx * G, 0, disposition),
    getFlag: (_m, key) => flags[key],
    actor: {
      type: "npc",
      name: id,
      conditions: [],
      items,
      // live shape: itemTypes.weapon is an Array of the actor's weapon items
      itemTypes: { weapon: items.filter((i) => i.type === "weapon"), action: actions },
      wornArmor: null,
      heldShield: null,
      skills: { athletics: {}, intimidation: {} },
      attributes: { immunities: [] },
      increaseCondition: vi.fn(async () => {}),
      applyDamage: vi.fn(async () => {}),
      createEmbeddedDocuments: vi.fn(async () => {}),
      system: { actions: [], traits: { size: { value: "med" } }, attributes: { hp: { value: 20, max: 20 } }, movement: { speeds: { land: { value: 30 } } } },
    },
  };
}

function setup({ outcome, held = [], worn = [] }) {
  const attacker = makeCombatant({ id: "atk", gx: 0, disposition: -1, actions: rustMonsterActor() });
  const opponent = makeCombatant({ id: "opp", gx: 1, disposition: 1, items: [...held, ...worn] });
  // live shape: itemTypes.weapon / itemTypes.armor are Arrays; wornArmor is the worn armor item
  opponent.actor.itemTypes.armor = worn.filter((i) => i.type === "armor");
  opponent.actor.itemTypes.weapon = [...held, ...worn].filter((i) => i.type === "weapon");
  opponent.actor.wornArmor = opponent.actor.itemTypes.armor[0] ?? null;
  const flags = {
    dungeonSlot: "slot-1",
    agentTurnState: { combatantId: "atk", round: 1, turn: 0, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: [{ type: "maneuver", slug: "disarm", targetId: "opp", rationale: "r" }], counter: 1 },
  };
  const combat = {
    id: "combat-1", round: 1, turn: 0, combatant: attacker, combatants: [attacker, opponent],
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => { flags[key] = value; },
    scene: { grid: { size: G, distance: 5 }, width: 8 * G, height: G, walls: { contents: [] }, regions: [] },
  };
  game.pf2e = { actions: { disarm: vi.fn(({ callback }) => callback({ outcome })) } };
  return { attacker, opponent, combat };
}

let whispers;
beforeEach(() => {
  whispers = [];
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async (m) => whispers.push(m)), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.Roll = class {
    constructor(f) { this.formula = f; }
    async evaluate() { this.total = 7; return this; }
  };
  globalThis.CONFIG = { Dice: { rolls: [globalThis.Roll] } };
  globalThis.fromUuid = vi.fn(async () => ({ toObject: () => ({ name: "Effect: Disarm (Success)" }) }));
  globalThis.game = { i18n: { format: (k) => k }, user: { flags: { pf2e: { settings: {} } }, update: vi.fn(async () => {}) }, combats: { has: () => false }, time: { worldTime: 1000 } };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const text = () => whispers.map((m) => m.content ?? "").join("\n");
const metalArmor = () => {
  // real pack breastplate (metal base item), worn; its pack hp is 0/0 so it takes the real steel-shield pack's 20/20 hardness 5
  const a = packWeapon("breastplate", { carryType: "worn", handsHeld: 0 });
  a.system.hp.value = 20; a.system.hp.max = 20; a.system.hp.brokenThreshold = 10; a.system.hardness = 5;
  return a;
};
const run = async (outcome, held, worn = []) => {
  const s = setup({ outcome, held, worn });
  await applyAgentDecision(s.combat, "atk", "maneuver:disarm:opp");
  return s;
};

describe.skipIf(!available)("Rust Monster Disarm rusts the disarmed item (#2903)", () => {
  it("crit, first held item non-metal (club) + later metal sword: club dropped, nothing rusted, sword untouched", async () => {
    const club = packWeapon("club");
    const sword = packWeapon("longsword");
    await run("criticalSuccess", [club, sword]);
    expect(club.system.equipped.carryType).toBe("dropped");
    expect(text()).toContain("Rust: no metal item");
    expect(sword.update).not.toHaveBeenCalled();
    expect(sword.system.hp.max).toBe(0);
    expect(sword.system.equipped.carryType).toBe("held");
  });

  it("crit, first held item is the metal sword, metal armor worn: sword rusted AND dropped, armor untouched", async () => {
    const sword = packWeapon("longsword");
    const armor = metalArmor();
    await run("criticalSuccess", [sword], [armor]);
    expect(sword.system.hp.value).toBe(6);
    expect(sword.system.equipped.carryType).toBe("dropped");
    expect(armor.update).not.toHaveBeenCalled();
    expect(armor.system.hp.value).toBe(20);
  });

  it("success: the chosen (first held) item is rusted 20 -> 13, still held; later metal item and armor untouched", async () => {
    const sword = packWeapon("longsword");
    const dagger = packWeapon("dagger");
    const armor = metalArmor();
    const { opponent } = await run("success", [sword, dagger], [armor]);
    expect(sword.system.hp.value).toBe(13);
    expect(sword.system.equipped.carryType).toBe("held");
    expect(dagger.update).not.toHaveBeenCalled();
    expect(armor.update).not.toHaveBeenCalled();
    expect(opponent.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });

  it("success, first held item non-metal: no metal item, later metal item untouched", async () => {
    const club = packWeapon("club");
    const sword = packWeapon("longsword");
    await run("success", [club, sword]);
    expect(text()).toContain("Rust: no metal item");
    expect(sword.update).not.toHaveBeenCalled();
  });

  it("two held metal items: the first is both rusted and dropped, the second is neither", async () => {
    const sword = packWeapon("longsword");
    const dagger = packWeapon("dagger");
    await run("criticalSuccess", [sword, dagger]);
    expect(sword.system.hp.value).toBe(6);
    expect(sword.system.equipped.carryType).toBe("dropped");
    expect(dagger.update).not.toHaveBeenCalled();
    expect(dagger.system.equipped.carryType).toBe("held");
  });

  it("a held metal shield first: it is the Disarm target (rusted and dropped like any first held item)", async () => {
    const shield = packWeapon("steel-shield");
    const sword = packWeapon("longsword");
    await run("criticalSuccess", [shield, sword]);
    expect(shield.system.hp.value).toBe(6);
    expect(shield.system.equipped.carryType).toBe("dropped");
    expect(sword.update).not.toHaveBeenCalled();
  });

  it("only worn metal armor, nothing held: Disarm is not even attempted (nothing to Disarm), armor never rusted", async () => {
    const armor = metalArmor();
    await run("criticalSuccess", [], [armor]);
    expect(game.pf2e.actions.disarm).not.toHaveBeenCalled();
    expect(armor.update).not.toHaveBeenCalled();
  });

  it("dropHeldItem / disarmTargetItem on a target holding nothing: null ('target holds nothing to drop')", async () => {
    const armor = metalArmor();
    const actor = { items: [armor] };
    expect(disarmTargetItem(actor)).toBeNull();
    expect(await dropHeldItem(actor)).toBeNull();
    expect(armor.update).not.toHaveBeenCalled();
  });

  it("an unattended metal item nearby is NOT rusted on a Disarm", async () => {
    const club = packWeapon("club");
    const s = setup({ outcome: "criticalSuccess", held: [club] });
    const loot = packWeapon("longsword", { carryType: "stowed", handsHeld: 0 });
    // loot actors are read from scene.tokens (within the attacker reach)
    s.combat.scene.tokens = [{ x: 0, y: 0, width: 1, height: 1, actor: { type: "loot", name: "loot", items: [loot], itemTypes: {} } }];
    await applyAgentDecision(s.combat, "atk", "maneuver:disarm:opp");
    expect(text()).toContain("Rust: no metal item");
    expect(loot.update).not.toHaveBeenCalled();
  });

  it.each(["failure", "criticalFailure"])("%s: nothing is rusted or dropped", async (outcome) => {
    const sword = packWeapon("longsword");
    await run(outcome, [sword]);
    expect(sword.update).not.toHaveBeenCalled();
    expect(sword.system.equipped.carryType).toBe("held");
  });

  it("crit that rusts the first item to destruction: that same item is still dropped", async () => {
    const sword = packWeapon("longsword");
    sword.system.hp.value = 3; sword.system.hp.max = 20; sword.system.hardness = 5;
    const dagger = packWeapon("dagger");
    await run("criticalSuccess", [sword, dagger]);
    expect(sword.system.hp.value).toBe(0);
    expect(sword.system.equipped.carryType).toBe("dropped");
    expect(dagger.update).not.toHaveBeenCalled();
  });
});
