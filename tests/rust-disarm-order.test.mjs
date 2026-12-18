import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import { packWeapon } from "./helpers-pack-weapon.mjs";

// #2896: a Rust Monster's antenna Disarm. RAW (pf2e 8.7.2 Rust Monster): "On a success, the item is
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

function setup({ outcome, weapon }) {
  const attacker = makeCombatant({ id: "atk", gx: 0, disposition: -1, actions: rustMonsterActor() });
  const opponent = makeCombatant({ id: "opp", gx: 1, disposition: 1, items: weapon ? [weapon] : [] });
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

describe.skipIf(!available)("Rust Monster antenna Disarm (#2896)", () => {
  it("critical success: the held longsword is rusted (2d6 doubled, ignoring Hardness) AND then dropped", async () => {
    const sword = packWeapon("longsword");
    const { combat } = setup({ outcome: "criticalSuccess", weapon: sword });
    await applyAgentDecision(combat, "atk", "maneuver:disarm:opp");
    expect(text()).not.toContain("no metal item");
    expect(sword.system.hp.value).toBe(6); // 20 - 2*7
    expect(sword.system.equipped.carryType).toBe("dropped");
    expect(sword.system.equipped.handsHeld).toBe(0);
  });

  it("success: rusted 20 -> 13, weakened-grip effect applied, still held", async () => {
    const sword = packWeapon("longsword");
    const { opponent, combat } = setup({ outcome: "success", weapon: sword });
    await applyAgentDecision(combat, "atk", "maneuver:disarm:opp");
    expect(sword.system.hp.value).toBe(13);
    expect(sword.system.equipped.carryType).toBe("held");
    expect(opponent.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });

  it.each(["failure", "criticalFailure"])("%s: nothing is rusted or dropped", async (outcome) => {
    const sword = packWeapon("longsword");
    const { combat } = setup({ outcome, weapon: sword });
    await applyAgentDecision(combat, "atk", "maneuver:disarm:opp");
    expect(sword.update).not.toHaveBeenCalled();
    expect(sword.system.equipped.carryType).toBe("held");
  });

  it("critical success on worn armor + held weapon: the held weapon (the Disarm target) is rusted and dropped, armor untouched (#2903)", async () => {
    const sword = packWeapon("longsword");
    const armor = packWeapon("longsword", { carryType: "worn", handsHeld: 0, name: "Plate" });
    const { opponent, combat } = setup({ outcome: "criticalSuccess", weapon: sword });
    opponent.actor.items.push(armor);
    opponent.actor.wornArmor = armor;
    await applyAgentDecision(combat, "atk", "maneuver:disarm:opp");
    expect(sword.system.hp.value).toBe(6);
    expect(armor.system.hp.max).toBe(0); // never back-filled: not the rusted item
    expect(sword.system.equipped.carryType).toBe("dropped");
  });

  it("critical success that rusts the item to destruction: no throw, item still dropped", async () => {
    const sword = packWeapon("longsword");
    sword.system.hp.value = 3; // pack stats are back-filled at first hit; 3 stays under the 14 rust
    sword.system.hp.max = 20;
    sword.system.hardness = 5;
    const { combat } = setup({ outcome: "criticalSuccess", weapon: sword });
    await expect(applyAgentDecision(combat, "atk", "maneuver:disarm:opp")).resolves.not.toThrow();
    expect(sword.system.hp.value).toBe(0);
    expect(sword.system.equipped.carryType).toBe("dropped");
  });
});
