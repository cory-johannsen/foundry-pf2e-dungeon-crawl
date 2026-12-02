import { describe, it, expect, beforeEach, vi } from "vitest";
import { reactionDefById } from "../scripts/npc-reactions.mjs";
import { strideByPosture, executeEscapeMove, executeCrumble } from "../scripts/dungeon-combat.mjs";

// #1027 Task 2: Slink's escape move and Crumble's burrow, through the real
// movement pipeline. The harness mirrors dungeon-combat-npc-proximity-reactions.

const GRID = 100;
const FT = 5;

const crumbleHtml = (who, feet) =>
  `<p><strong>Trigger</strong> The ${who} takes damage from a hostile source while atop rock or earth</p>\n<hr />\n<p><strong>Effect</strong> The ${who} crumbles into the ground, Burrowing down ${feet} feet. This Burrowing does not trigger reactions.</p>\n<p>The ${who} can't Crumble again for [[/gmr 1d4 #Recharge Crumble]]{1d4 rounds}.</p>`;
const CRUMBLE_ASH_SKELETON =
  "<p><strong>Trigger</strong> The ash skeleton is critically hit</p>\n<hr />\n<p><strong>Effect</strong> The ash skeleton crumbles to ash, and the attack deals only normal damage</p>";

function installStubs() {
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => String(s) }, audio: { AudioHelper: { play: async () => {} } } };
  globalThis.CONST = {
    WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
    WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
    WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 },
  };
  globalThis.ChatMessage = {
    calls: [],
    create: async (data) => {
      ChatMessage.calls.push(data);
      return { id: `msg${ChatMessage.calls.length}`, ...data };
    },
    getWhisperRecipients: () => [{ id: "gm1" }],
  };
  globalThis.Roll = class {
    constructor(f) {
      this.f = f;
    }
    async evaluate() {
      this.total = 3;
      return this;
    }
  };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get(id) { return this.contents.find((m) => m.id === id) ?? null; } },
    combats: { contents: [], get: () => null },
    settings: { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : "") },
    pf2e: { Modifier: class { constructor(d) { Object.assign(this, d); } } },
  };
}

let itemId = 0;
const reaction = (name, html) => ({ id: `it${++itemId}`, type: "action", name, system: { actionType: { value: "reaction" }, rules: [], description: { value: html } } });

/** A ready melee tail Strike with 15 ft reach that records its rolls. */
function tailStrike() {
  const rollCalls = [];
  return {
    type: "strike",
    ready: true,
    slug: "tail",
    label: "tail",
    traits: [{ name: "reach-15" }],
    item: { slug: "tail", isRanged: false, system: { attackEffects: { value: [] } } },
    rollCalls,
    variants: [
      {
        roll: async (args) => {
          rollCalls.push(args);
          game.messages.contents.push({
            id: `atk${game.messages.contents.length}`,
            flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome: "failure", dc: { value: 20 }, options: ["melee"] } } },
            rolls: [{ total: 5, dice: [{ faces: 20, results: [{ result: 5, active: true }] }] }],
          });
        },
      },
    ],
    damage: async () => ({ total: 6 }),
  };
}

const FLAG_PREFIX ="flags.pf2e-dungeon-crawl.";
let combatSeq = 0;
function creature(id, gx, gy, { disposition = 1, speeds = { land: { value: 30 } }, reactions = [], agent = true } = {}) {
  const flags = { agentControlled: agent };
  const tokenFlags = {};
  const token = {
    id: `${id}-t`, x: gx * GRID, y: gy * GRID, width: 1, height: 1, disposition, elevation: 0, hidden: false,
    tokenFlags,
    move: async function (c) { Object.assign(this, c); },
    update: async function (c) {
      for (const [k, v] of Object.entries(c)) {
        if (k.startsWith(FLAG_PREFIX)) tokenFlags[k.slice(FLAG_PREFIX.length)] = v;
        else this[k] = v;
      }
    },
  };
  return {
    id, name: id, isDefeated: false, tokenId: `${id}-t`, token,
    getFlag: (_m, key) => flags[key],
    actor: {
      id: `${id}-a`, uuid: `Actor.${id}`, type: "npc",
      items: reactions.map(([n, h]) => reaction(n, h)),
      attributes: { shield: null },
      system: { actions: [], attributes: { hp: { value: 30 } }, movement: { speeds } },
      applyDamage: async () => {},
    },
  };
}

function makeCombat(combatants, { round = 2 } = {}) {
  const flags = { detection: null, dungeonSlot: 1 };
  return {
    id: `combat${++combatSeq}`,
    round,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    turns: combatants,
    scene: { id: "scene1", grid: { size: GRID, distance: FT }, tokens: [], walls: { contents: [] } },
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => { flags[key] = value; },
    flags,
  };
}

const cellOf = (c) => ({ gx: c.token.x / GRID, gy: c.token.y / GRID });
const cheb = (a, b) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy));
const slinkDef = reactionDefById("slink");
/** A block of hostile bodies that leaves no square east of the viper that is
 * more than 5 ft from a foe. */
const foeWall = () => [4, 5, 6].flatMap((y) => [6, 7].map((x) => creature(`w${x}${y}`, x, y, { disposition: -1 })));

describe("strideByPosture options (#1027)", () => {
  beforeEach(installStubs);

  it("maxSquares caps the move below the actor's own full Speed", async () => {
    const viper = creature("viper", 5, 5, { speeds: { land: { value: 100 } } });
    const foe = creature("foe", 4, 5, { disposition: -1 });
    const result = await strideByPosture(makeCombat([viper, foe]), viper, "retreat", foe, { maxSquares: 2 });
    expect(result).toBe("moved");
    expect(cheb({ gx: 5, gy: 5 }, cellOf(viper))).toBe(2);
  });

  it("maxSquares never exceeds the actor's own Speed (\"or its Speed, if less\")", async () => {
    const viper = creature("viper", 5, 5, { speeds: { land: { value: 5 } } });
    const foe = creature("foe", 4, 5, { disposition: -1 });
    await strideByPosture(makeCombat([viper, foe]), viper, "retreat", foe, { maxSquares: 2 });
    expect(cheb({ gx: 5, gy: 5 }, cellOf(viper))).toBe(1);
  });

  it("omitting the options leaves full-Speed behavior unchanged", async () => {
    const viper = creature("viper", 5, 5, { speeds: { land: { value: 30 } } });
    const foe = creature("foe", 4, 5, { disposition: -1 });
    await strideByPosture(makeCombat([viper, foe]), viper, "retreat", foe);
    expect(cheb({ gx: 5, gy: 5 }, cellOf(viper))).toBe(6);
  });

  it("uses the named mode's Speed (Swim) when asked", async () => {
    const viper = creature("viper", 5, 5, { speeds: { land: { value: null }, swim: { value: 15 } } });
    const foe = creature("foe", 4, 5, { disposition: -1 });
    await strideByPosture(makeCombat([viper, foe]), viper, "retreat", foe, { mode: "swim" });
    expect(cheb({ gx: 5, gy: 5 }, cellOf(viper))).toBe(3);
  });

  it("suppressReactions: the move triggers no reactions and spends none (control: it does without)", async () => {
    // A dragon whose Twisting Tail fires on a creature moving within its reach.
    const setup = () => {
      const dragon = creature("dragon", 5, 6, { reactions: [["Twisting Tail", "<p>x</p>"]] });
      dragon.actor.system.actions = [tailStrike()];
      const viper = creature("viper", 5, 5, { disposition: -1 });
      const foe = creature("foe", 4, 5, { disposition: 1 });
      return { dragon, viper, foe, combat: makeCombat([viper, dragon, foe]) };
    };
    const control = setup();
    await strideByPosture(control.combat, control.viper, "retreat", control.foe, { maxSquares: 2 });
    expect(control.combat.flags.reactionUsed).toEqual({ dragon: 2 });

    const { viper, foe, combat, dragon } = setup();
    const result = await strideByPosture(combat, viper, "retreat", foe, { maxSquares: 2, suppressReactions: true });
    expect(result).toBe("moved");
    expect(combat.flags.reactionUsed).toBeUndefined();
    expect(dragon.actor.system.actions[0].rollCalls).toHaveLength(0);
  });

  it("endFoeFreeSquares stops on a square more than that far from every foe", async () => {
    const viper = creature("viper", 5, 5);
    const trigger = creature("trigger", 4, 5, { disposition: -1 });
    // A second foe that makes the full 2-square retreat end adjacent to it.
    const lurker = creature("lurker", 8, 5, { disposition: -1 });
    const combat = makeCombat([viper, trigger, lurker]);
    const result = await strideByPosture(combat, viper, "retreat", trigger, { maxSquares: 2, endFoeFreeSquares: 1 });
    expect(result).toBe("moved");
    const end = cellOf(viper);
    for (const foe of [trigger, lurker]) expect(cheb(end, cellOf(foe))).toBeGreaterThan(1);
  });

  it("endFoeFreeSquares: no legal square -> no move, reported", async () => {
    const viper = creature("viper", 5, 5);
    const trigger = creature("trigger", 4, 5, { disposition: -1 });
    const combat = makeCombat([viper, trigger, ...foeWall()]);
    const result = await strideByPosture(combat, viper, "retreat", trigger, { maxSquares: 2, endFoeFreeSquares: 1 });
    expect(result).toBe("no-clear-square");
    expect(cellOf(viper)).toEqual({ gx: 5, gy: 5 });
  });
});

describe("executeEscapeMove (Slink, #1027)", () => {
  beforeEach(installStubs);

  it("moves the reactor at most 10 ft away from the triggering creature, marks the reaction used and announces", async () => {
    const viper = creature("viper", 5, 5, { speeds: { land: { value: 40 } } });
    const trigger = creature("trigger", 4, 5, { disposition: -1 });
    const combat = makeCombat([viper, trigger]);
    const result = await executeEscapeMove(combat, viper, trigger, slinkDef);
    expect(result.moved).toBe(true);
    expect(cheb({ gx: 5, gy: 5 }, cellOf(viper))).toBe(2);
    expect(cheb(cellOf(viper), cellOf(trigger))).toBeGreaterThan(1);
    expect(combat.flags.reactionUsed).toEqual({ viper: 2 });
    expect(ChatMessage.calls.length).toBe(1);
  });

  it("caps at the viper's own Speed when that is under 10 ft", async () => {
    const viper = creature("viper", 5, 5, { speeds: { land: { value: 5 } } });
    const trigger = creature("trigger", 4, 5, { disposition: -1 });
    const result = await executeEscapeMove(makeCombat([viper, trigger]), viper, trigger, slinkDef);
    expect(result.moved).toBe(true);
    expect(cheb({ gx: 5, gy: 5 }, cellOf(viper))).toBe(1);
  });

  it("uses its Climb Speed when it has no land Speed", async () => {
    const viper = creature("viper", 5, 5, { speeds: { land: { value: null }, climb: { value: 20 } } });
    const trigger = creature("trigger", 4, 5, { disposition: -1 });
    const result = await executeEscapeMove(makeCombat([viper, trigger]), viper, trigger, slinkDef);
    expect(result.moved).toBe(true);
  });

  it("with no movement Speed it does nothing and does not spend the reaction", async () => {
    const stuck = creature("viper", 5, 5, { speeds: { land: { value: null } } });
    const trigger = creature("trigger", 4, 5, { disposition: -1 });
    const combat = makeCombat([stuck, trigger]);
    const result = await executeEscapeMove(combat, stuck, trigger, slinkDef);
    expect(result.moved).toBe(false);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("with no square more than 5 ft from every foe it does nothing and does not spend the reaction", async () => {
    const viper = creature("viper", 5, 5);
    const trigger = creature("trigger", 4, 5, { disposition: -1 });
    const combat = makeCombat([viper, trigger, ...foeWall()]);
    const result = await executeEscapeMove(combat, viper, trigger, slinkDef);
    expect(result.moved).toBe(false);
    expect(combat.flags.reactionUsed).toBeUndefined();
    expect(ChatMessage.calls.length).toBe(0);
  });

  it("passes the def's cap, mode and rules flags to the stride", async () => {
    const strideFn = vi.fn().mockResolvedValue("moved");
    const viper = creature("viper", 5, 5);
    const trigger = creature("trigger", 4, 5, { disposition: -1 });
    const combat = makeCombat([viper, trigger]);
    await executeEscapeMove(combat, viper, trigger, slinkDef, { strideByPosture: strideFn });
    expect(strideFn).toHaveBeenCalledWith(combat, viper, "retreat", trigger, {
      maxSquares: 2,
      mode: "land",
      suppressReactions: true,
      endFoeFreeSquares: 1,
    });
  });
});

describe("executeCrumble (#1027)", () => {
  beforeEach(installStubs);
  const mauler = () => creature("mauler", 3, 3, { reactions: [["Crumble", crumbleHtml("stone mauler", 15)]] });

  it("burrows down by the item's own depth: hidden and flagged, reaction used, recharge set, announced", async () => {
    const m = mauler();
    const combat = makeCombat([m]);
    const result = await executeCrumble(combat, m, m.actor.items[0]);
    expect(result).toEqual({ burrowed: true, depthFeet: 15 });
    expect(m.token.hidden).toBe(true);
    expect(m.token.tokenFlags.burrowed).toEqual({ depthFeet: 15, round: 2 });
    expect({ x: m.token.x, y: m.token.y }).toEqual({ x: 300, y: 300 }); // down, not sideways
    expect(combat.flags.reactionUsed).toEqual({ mauler: 2 });
    expect(combat.flags.abilityRecharge.mauler.crumble).toEqual({ availableAtRound: 5 });
    expect(ChatMessage.calls.length).toBe(1);
  });

  it("does not run while Crumble is recharging", async () => {
    const m = mauler();
    const combat = makeCombat([m]);
    combat.flags.abilityRecharge = { mauler: { crumble: { availableAtRound: 4 } } };
    const result = await executeCrumble(combat, m, m.actor.items[0]);
    expect(result.burrowed).toBe(false);
    expect(m.token.hidden).toBe(false);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("refuses a same-named item that is not the burrowing reaction", async () => {
    const m = creature("skel", 3, 3, { reactions: [["Crumble", CRUMBLE_ASH_SKELETON]] });
    const combat = makeCombat([m]);
    const result = await executeCrumble(combat, m, m.actor.items[0]);
    expect(result.burrowed).toBe(false);
    expect(m.token.hidden).toBe(false);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("a failed token write aborts without spending the reaction", async () => {
    const m = mauler();
    m.token.update = async () => {
      throw new Error("nope");
    };
    const combat = makeCombat([m]);
    const result = await executeCrumble(combat, m, m.actor.items[0]);
    expect(result.burrowed).toBe(false);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });
});
