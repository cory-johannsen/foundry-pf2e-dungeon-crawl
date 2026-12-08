import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  collectProximityReactionOptions,
  executeSaveConditionReaction,
  glanceBlocked,
  resolveProximityTurnReactions,
  runProximityTurnReactions,
  strideByPosture,
} from "../scripts/dungeon-combat.mjs";

// #1344: proximity reactions -- the collector (which AI reactors a proximity
// trigger offers a counter-Strike to) and the emitters (approach during an AI
// Stride, end/start of turn from the updateCombat handler and the Stride seam).

const GRID = 100;
const FT = 5;

function installStubs() {
  globalThis.foundry = { utils: { randomID: () => "rid" }, audio: { AudioHelper: { play: async () => {} } } };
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
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: {
      contents: [],
      get(id) {
        return this.contents.find((m) => m.id === id) ?? null;
      },
    },
    combats: {
      contents: [],
      get(id) {
        return this.contents.find((c) => c.id === id) ?? null;
      },
    },
    settings: { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : "") },
    pf2e: { Modifier: class { constructor(d) { Object.assign(this, d); } } },
  };
}

const TELEKINETIC_DEFENSE =
  "<p><strong>Trigger</strong> A creature approaches within 10 feet of the poltergeist</p>\n<hr />\n<p><strong>Effect</strong> The poltergeist makes a telekinetic object Strike against the triggering creature.</p>";
const BITING_SNAKES =
  "<p><strong>Trigger</strong> A creature ends its turn adjacent to the medusa.</p>\n<hr />\n<p><strong>Effect</strong> The medusa makes a snake fangs Strike against the creature.</p>";
const PETRIFY_START =
  "<p><strong>Trigger</strong> A creature within 30 feet that the medusa can see starts its turn.</p>\n<hr />\n<p><strong>Effect</strong> The medusa makes a snake fangs Strike against the creature.</p>";
const TAIL_LASH =
  "<p><strong>Trigger</strong> A creature within reach of the dragon's tail takes an action to Strike or attempt a skill check</p><hr /><p><strong>Effect</strong> The dragon Strikes with its tail at the triggering creature at a -2 penalty.</p>";

let itemId = 0;
let combatSeq = 0;
function reactionItem(name, html) {
  return { id: `it${++itemId}`, type: "action", name, system: { actionType: { value: "reaction" }, rules: [], description: { value: html } } };
}

function strike(slug, reachFt, { outcome = "success" } = {}) {
  const rollCalls = [];
  return {
    type: "strike",
    ready: true,
    slug,
    label: slug.replace(/-/g, " "),
    traits: reachFt ? [{ name: `reach-${reachFt}` }] : [],
    item: { slug, isRanged: false, system: { attackEffects: { value: [] } } },
    rollCalls,
    variants: [
      {
        roll: async (args) => {
          rollCalls.push(args);
          game.messages.contents.push({
            id: `atk${game.messages.contents.length}`,
            flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome, dc: { value: 20 }, options: ["melee"] } } },
            rolls: [{ total: 25, dice: [{ faces: 20, results: [{ result: 10, active: true }] }] }],
          });
        },
      },
    ],
    damage: async () => ({ total: 6 }),
  };
}

/** Positions are in squares. `reactions` overrides `html`/`name` with several
 * `[name, html]` reaction items. */
function creature(id, gx, gy, { disposition = 1, html = null, name = "Reaction", reactions = null, limb = null, reachFt = null, agent = true, defeated = false } = {}) {
  const flags = { agentControlled: agent };
  const items = (reactions ?? (html ? [[name, html]] : [])).map(([n, h]) => reactionItem(n, h));
  return {
    id,
    name: id,
    isDefeated: defeated,
    tokenId: `${id}-t`,
    token: { id: `${id}-t`, x: gx * GRID, y: gy * GRID, width: 1, height: 1, disposition, move: async function (c) { Object.assign(this, c); } },
    getFlag: (_m, key) => flags[key],
    actor: {
      id: `${id}-a`,
      uuid: `Actor.${id}`,
      type: "npc",
      items,
      attributes: { shield: null },
      system: { actions: limb ? [strike(limb, reachFt)] : [], attributes: { hp: { value: 30 } }, movement: { speeds: { land: { value: 30 } } } },
      applyDamage: async () => {},
    },
  };
}

function makeCombat(combatants, { detection = null, walls = [], round = 2 } = {}) {
  const flags = { detection, dungeonSlot: 1 };
  return {
    // Unique per combat: the end-of-turn dedupe map is module-level state.
    id: `combat${++combatSeq}`,
    round,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    turns: combatants,
    scene: { id: "scene1", grid: { size: GRID, distance: FT }, tokens: [], walls: { contents: walls } },
    getFlag: (_m, key) => (key === "reactionUsed" ? flags.reactionUsed : flags[key]),
    setFlag: async (_m, key, value) => {
      flags[key] = value;
    },
    flags,
  };
}

const sq = (gx, gy) => ({ x: gx * GRID, y: gy * GRID, width: 1, height: 1 });
const collect = (combat, subject, event) => collectProximityReactionOptions(combat, subject, event, GRID, FT);

// A vertical wall on the x=300 line spanning rows 0..2.
const WALL = [{ c: [300, 0, 300, 300], door: 0, ds: 0, move: 20 }];

describe("collectProximityReactionOptions: approach", () => {
  beforeEach(installStubs);
  const poltergeist = () => creature("poltergeist", 0, 0, { html: TELEKINETIC_DEFENSE, name: "Telekinetic Defense", limb: "telekinetic-object", reachFt: 10 });

  it("fires at the first in-range square of a path that starts beyond range", () => {
    const pc = creature("pc", 5, 0, { disposition: -1 });
    const combat = makeCombat([poltergeist(), pc]);
    const opts = collect(combat, pc, { trigger: "proximityApproach", path: [sq(5, 0), sq(4, 0), sq(3, 0), sq(2, 0), sq(1, 0)] });
    expect(opts).toHaveLength(1);
    expect(opts[0].reactor.id).toBe("poltergeist");
    expect(opts[0].ctx.triggerIndex).toBe(3);
    expect(opts[0].ctx.point).toEqual(sq(2, 0));
    expect(opts[0].ctx.actionSlug).toBe("telekinetic-object");
  });

  it("does not fire when the path starts within range", () => {
    const pc = creature("pc", 2, 0, { disposition: -1 });
    const combat = makeCombat([poltergeist(), pc]);
    expect(collect(combat, pc, { trigger: "proximityApproach", path: [sq(2, 0), sq(1, 0)] })).toEqual([]);
  });

  it("fires once at the first crossing when the path leaves and re-enters range", () => {
    const pc = creature("pc", 3, 0, { disposition: -1 });
    const combat = makeCombat([poltergeist(), pc]);
    const opts = collect(combat, pc, { trigger: "proximityApproach", path: [sq(3, 0), sq(2, 0), sq(3, 0), sq(2, 0)] });
    expect(opts).toHaveLength(1);
    expect(opts[0].ctx.triggerIndex).toBe(1);
  });

  it("does not fire when the entering square has no line of sight", () => {
    const pc = creature("pc", 5, 0, { disposition: -1 });
    const combat = makeCombat([poltergeist(), pc], { walls: WALL });
    // x=300 wall sits between columns 2 and 3; the reactor at column 0 cannot see column 3+.
    expect(collect(combat, pc, { trigger: "proximityApproach", path: [sq(5, 0), sq(4, 0), sq(3, 0)] })).toEqual([]);
  });
});

describe("collectProximityReactionOptions: end of turn", () => {
  beforeEach(installStubs);
  const medusa = (x = 0, y = 0) => creature("medusa", x, y, { html: BITING_SNAKES, name: "Biting Snakes", limb: "snake-fangs" });

  it("fires for an orthogonally adjacent subject", () => {
    const pc = creature("pc", 1, 0, { disposition: -1 });
    const opts = collect(makeCombat([medusa(), pc]), pc, { trigger: "proximityEndTurn" });
    expect(opts).toHaveLength(1);
    expect(opts[0].ctx.triggerIndex).toBeNull();
    expect(opts[0].ctx.point).toBe(pc.token);
  });

  it("fires for a diagonally adjacent subject", () => {
    const pc = creature("pc", 1, 1, { disposition: -1 });
    expect(collect(makeCombat([medusa(), pc]), pc, { trigger: "proximityEndTurn" })).toHaveLength(1);
  });

  it("does not fire two squares away", () => {
    const pc = creature("pc", 2, 0, { disposition: -1 });
    expect(collect(makeCombat([medusa(), pc]), pc, { trigger: "proximityEndTurn" })).toEqual([]);
  });
});

describe("collectProximityReactionOptions: start of turn", () => {
  beforeEach(installStubs);
  const watcher = () => creature("watcher", 0, 0, { html: PETRIFY_START, name: "Petrify", limb: "snake-fangs", reachFt: 30 });

  it("fires for a seen subject in range", () => {
    const pc = creature("pc", 4, 0, { disposition: -1 });
    const opts = collect(makeCombat([watcher(), pc]), pc, { trigger: "proximityStartTurn" });
    expect(opts).toHaveLength(1);
  });

  it("does not fire when line of sight is blocked", () => {
    const pc = creature("pc", 4, 0, { disposition: -1 });
    expect(collect(makeCombat([watcher(), pc], { walls: WALL }), pc, { trigger: "proximityStartTurn" })).toEqual([]);
  });

  it("does not fire out of range", () => {
    const pc = creature("pc", 7, 0, { disposition: -1 });
    expect(collect(makeCombat([watcher(), pc]), pc, { trigger: "proximityStartTurn" })).toEqual([]);
  });
});

describe("collectProximityReactionOptions: shared gates", () => {
  beforeEach(installStubs);
  const medusa = (id, x, y, over = {}) => creature(id, x, y, { html: BITING_SNAKES, name: "Biting Snakes", limb: "snake-fangs", ...over });
  const event = { trigger: "proximityEndTurn" };

  it("skips a reactor whose reaction is used this round", () => {
    const pc = creature("pc", 1, 0, { disposition: -1 });
    const combat = makeCombat([medusa("m", 0, 0), pc]);
    combat.flags.reactionUsed = { m: 2 };
    expect(collect(combat, pc, event)).toEqual([]);
  });

  it("skips a defeated reactor", () => {
    const pc = creature("pc", 1, 0, { disposition: -1 });
    expect(collect(makeCombat([medusa("m", 0, 0, { defeated: true }), pc]), pc, event)).toEqual([]);
  });

  it("skips a non-agent reactor", () => {
    const pc = creature("pc", 1, 0, { disposition: -1 });
    expect(collect(makeCombat([medusa("m", 0, 0, { agent: false }), pc]), pc, event)).toEqual([]);
  });

  it("skips a reactor that has not observed the subject", () => {
    const pc = creature("pc", 1, 0, { disposition: -1 });
    const combat = makeCombat([medusa("m", 0, 0), pc], { detection: { pc: { m: "undetected" } } });
    expect(collect(combat, pc, event)).toEqual([]);
  });

  it("skips a reactor whose limb Strike does not reach the point", () => {
    const pc = creature("pc", 1, 0, { disposition: -1 });
    const noLimb = creature("m", 0, 0, { html: BITING_SNAKES, name: "Biting Snakes", limb: "claw" });
    expect(collect(makeCombat([noLimb, pc]), pc, event)).toEqual([]);
  });

  it("never offers a def with a different trigger kind", () => {
    const pc = creature("pc", 1, 0, { disposition: -1 });
    const dragon = creature("d", 0, 0, { html: TAIL_LASH, name: "Tail Lash", limb: "tail", reachFt: 15 });
    expect(collect(makeCombat([dragon, pc]), pc, event)).toEqual([]);
  });

  it("honors skipReactorIds", () => {
    const pc = creature("pc", 1, 0, { disposition: -1 });
    const combat = makeCombat([medusa("m", 0, 0), pc]);
    expect(collect(combat, pc, { ...event, skipReactorIds: new Set(["m"]) })).toEqual([]);
  });

  it("returns every qualifying reactor", () => {
    const pc = creature("pc", 1, 0, { disposition: -1 });
    const combat = makeCombat([medusa("m1", 0, 0), medusa("m2", 2, 0), pc]);
    expect(collect(combat, pc, event).map((o) => o.reactor.id).sort()).toEqual(["m1", "m2"]);
  });
});

// ---------------------------------------------------------------------------
// Emitters
// ---------------------------------------------------------------------------

const rolls = (c) => c.actor.system.actions[0].rollCalls;

describe("approach emitter (AI Stride)", () => {
  beforeEach(installStubs);
  const poltergeist = (x, y) =>
    creature("poltergeist", x, y, { html: TELEKINETIC_DEFENSE, name: "Telekinetic Defense", limb: "telekinetic-object", reachFt: 10 });

  it("fires Telekinetic Defense once at the entering square and the walk then continues", async () => {
    const poltergeistC = poltergeist(0, 0);
    const goblin = creature("goblin", 6, 0, { disposition: -1 });
    const combat = makeCombat([goblin, poltergeistC]);

    const result = await strideByPosture(combat, goblin, "approach", { token: { x: 0, y: 200 } });

    expect(result).toBe("moved");
    expect(rolls(poltergeistC)).toHaveLength(1);
    expect(combat.flags.reactionUsed).toEqual({ poltergeist: 2 });
    // The walk went on past the entering square.
    expect(goblin.token.x).toBeLessThan(400);
  });

  it("fires nothing when the move starts within range", async () => {
    const poltergeistC = poltergeist(0, 0);
    const goblin = creature("goblin", 2, 0, { disposition: -1 });
    const combat = makeCombat([goblin, poltergeistC]);

    await strideByPosture(combat, goblin, "approach", { token: { x: 0, y: 400 } });

    expect(rolls(poltergeistC)).toHaveLength(0);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("a registry reaction still routes to the disruption-aware Strike executor in the same walk", async () => {
    // Twisting Tail (registry, reach covers the origin) fires at index 0 and its
    // hit disrupts the move, even with a poltergeist's approach options in the
    // same option list. (A derived counter-Strike result carries no `disrupted`.)
    const poltergeistC = poltergeist(6, 2);
    const dragon = creature("dragon", 3, 0, { reactions: [["Twisting Tail", ""]], limb: "tail", reachFt: 15 });
    const goblin = creature("goblin", 1, 0, { disposition: -1 });
    const combat = makeCombat([goblin, poltergeistC, dragon]);

    const result = await strideByPosture(combat, goblin, "approach", { token: { x: 1200, y: 0 } });

    expect(result).toBe("disrupted");
    expect(goblin.token.x).toBe(100);
    expect(rolls(dragon)).toHaveLength(1);
    expect(rolls(poltergeistC)).toHaveLength(0);
    expect(combat.flags.reactionUsed).toEqual({ dragon: 2 });
  });
});

describe("resolveProximityTurnReactions", () => {
  beforeEach(installStubs);
  const medusa = (id, x, y, over = {}) =>
    creature(id, x, y, { html: BITING_SNAKES, name: "Biting Snakes", limb: "snake-fangs", ...over });
  const endTurn = (combat, subject, extra = {}) => resolveProximityTurnReactions(combat, subject, { trigger: "proximityEndTurn", ...extra });
  const declineAll = () => async () => ({ candidateId: "decline" });
  // Two reaction items on one reactor make the hybrid decision ask the (stubbed) service.
  const twoItems = (id, x, y) =>
    creature(id, x, y, { reactions: [["Biting Snakes", BITING_SNAKES], ["More Snakes", BITING_SNAKES]], limb: "snake-fangs" });

  it("an adjacent reactor fires once", async () => {
    const m = medusa("m", 0, 0);
    const pc = creature("pc", 1, 0, { disposition: -1 });
    const combat = makeCombat([m, pc]);
    await endTurn(combat, pc);
    expect(rolls(m)).toHaveLength(1);
    expect(combat.flags.reactionUsed).toEqual({ m: 2 });
  });

  it("a second call for the same subject and turn does not re-offer the reactor, including after a decline", async () => {
    const m = twoItems("m", 0, 0);
    const pc = creature("pc", 1, 0, { disposition: -1 });
    const combat = makeCombat([m, pc]);
    await endTurn(combat, pc, { requestDecisionFor: declineAll });
    expect(rolls(m)).toHaveLength(0);
    expect(combat.flags.reactionUsed).toBeUndefined();

    // Same turn (Stride end, then turn end): the declined reactor is not re-offered.
    await endTurn(combat, pc);
    expect(rolls(m)).toHaveLength(0);
  });

  it("the dedupe set is cleared on the next turn", async () => {
    const m = twoItems("m", 0, 0);
    const pc = creature("pc", 1, 0, { disposition: -1 });
    const combat = makeCombat([m, pc]);
    combat.combatant = pc;
    await endTurn(combat, pc, { requestDecisionFor: declineAll });
    await runProximityTurnReactions(combat, { turn: 1 }); // turn change clears the set
    await endTurn(combat, pc);
    expect(rolls(m)).toHaveLength(1);
  });

  it("two adjacent reactors resolve in initiative order, one reaction each", async () => {
    const order = [];
    const m1 = medusa("m1", 0, 0);
    const m2 = medusa("m2", 2, 0);
    for (const m of [m1, m2]) {
      const action = m.actor.system.actions[0];
      const roll = action.variants[0].roll;
      action.variants[0].roll = async (args) => {
        order.push(m.id);
        return roll(args);
      };
    }
    const pc = creature("pc", 1, 0, { disposition: -1 });
    const combat = makeCombat([m2, m1, pc]); // initiative: m2 first
    await endTurn(combat, pc);
    expect(order).toEqual(["m2", "m1"]);
    expect(combat.flags.reactionUsed).toEqual({ m1: 2, m2: 2 });
  });

  it("the economy blocks a reactor that already reacted this round", async () => {
    const m = medusa("m", 0, 0);
    const pc = creature("pc", 1, 0, { disposition: -1 });
    const combat = makeCombat([m, pc]);
    combat.flags.reactionUsed = { m: 2 };
    await endTurn(combat, pc);
    expect(rolls(m)).toHaveLength(0);
  });

  it("a subject defeated by the first reactor ends the event", async () => {
    const m1 = medusa("m1", 0, 0);
    const m2 = medusa("m2", 2, 0);
    const pc = creature("pc", 1, 0, { disposition: -1 });
    const roll = m1.actor.system.actions[0].variants[0].roll;
    m1.actor.system.actions[0].variants[0].roll = async (args) => {
      await roll(args);
      pc.isDefeated = true;
    };
    const combat = makeCombat([m1, m2, pc]);
    await endTurn(combat, pc);
    expect(rolls(m1)).toHaveLength(1);
    expect(rolls(m2)).toHaveLength(0);
  });

  it("a Stride that ends adjacent fires the end-of-turn trigger from the Stride-end seam, and the turn end adds none", async () => {
    const m = medusa("m", 0, 0);
    const goblin = creature("goblin", 4, 0, { disposition: -1 });
    const combat = makeCombat([goblin, m]);

    const result = await strideByPosture(combat, goblin, "approach", m);

    expect(result).toBe("moved");
    expect(rolls(m)).toHaveLength(1);
    await endTurn(combat, goblin);
    expect(rolls(m)).toHaveLength(1);
  });

  it("start of turn: a seen subject in range fires; an unseen one does not", async () => {
    const watcher = () => creature("w", 0, 0, { html: PETRIFY_START, name: "Petrify", limb: "snake-fangs", reachFt: 30 });
    const pc = creature("pc", 4, 0, { disposition: -1 });
    const seen = watcher();
    await resolveProximityTurnReactions(makeCombat([seen, pc]), pc, { trigger: "proximityStartTurn" });
    expect(rolls(seen)).toHaveLength(1);

    const blind = watcher();
    await resolveProximityTurnReactions(makeCombat([blind, pc], { walls: WALL }), pc, { trigger: "proximityStartTurn" });
    expect(rolls(blind)).toHaveLength(0);
  });
});

describe("runProximityTurnReactions (updateCombat addition)", () => {
  beforeEach(() => {
    installStubs();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  const medusa = (id, x, y) => creature(id, x, y, { html: BITING_SNAKES, name: "Biting Snakes", limb: "snake-fangs" });
  const watcher = (id, x, y) => creature(id, x, y, { html: PETRIFY_START, name: "Petrify", limb: "snake-fangs", reachFt: 30 });

  it("derives the previous combatant from combat.previous: its end of turn fires, then the current one's start of turn", async () => {
    const m = medusa("m", 0, 0);
    const w = watcher("w", 8, 0);
    const prev = creature("prev", 1, 0, { disposition: -1 });
    const cur = creature("cur", 4, 0, { disposition: -1 });
    const combat = makeCombat([m, w, prev, cur]);
    combat.previous = { combatantId: "prev" };
    combat.combatant = cur;

    await runProximityTurnReactions(combat, { turn: 1 });

    expect(rolls(m)).toHaveLength(1); // adjacent to prev at its turn end
    expect(rolls(w)).toHaveLength(1); // cur starts its turn within 30 ft
  });

  it("falls back to the combatant it saw as current after the previous turn change when combat.previous is missing", async () => {
    const m = medusa("m", 0, 0);
    const a = creature("a", 1, 0, { disposition: -1 });
    const b = creature("b", 6, 0, { disposition: -1 });
    const combat = makeCombat([m, a, b]);
    combat.combatant = a;
    await runProximityTurnReactions(combat, { turn: 0 }); // first change: nothing known about a previous turn
    expect(rolls(m)).toHaveLength(0);

    combat.combatant = b;
    await runProximityTurnReactions(combat, { turn: 1 }); // a's turn ended adjacent to the medusa
    expect(rolls(m)).toHaveLength(1);
  });

  it("does nothing when neither turn nor round changed", async () => {
    const m = medusa("m", 0, 0);
    const prev = creature("prev", 1, 0, { disposition: -1 });
    const combat = makeCombat([m, prev]);
    combat.previous = { combatantId: "prev" };
    await runProximityTurnReactions(combat, { active: true });
    expect(rolls(m)).toHaveLength(0);
  });

  it("runs only on the active GM", async () => {
    const m = medusa("m", 0, 0);
    const prev = creature("prev", 1, 0, { disposition: -1 });
    const combat = makeCombat([m, prev]);
    combat.previous = { combatantId: "prev" };
    game.users.activeGM = { isSelf: false };
    await runProximityTurnReactions(combat, { turn: 1 });
    expect(rolls(m)).toHaveLength(0);
  });

  it("runs only for module combats", async () => {
    const m = medusa("m", 0, 0);
    const prev = creature("prev", 1, 0, { disposition: -1 });
    const combat = makeCombat([m, prev]);
    combat.previous = { combatantId: "prev" };
    delete combat.flags.dungeonSlot;
    await runProximityTurnReactions(combat, { turn: 1 });
    expect(rolls(m)).toHaveLength(0);
  });

  it("a throwing collector is logged and does not throw out of the handler", async () => {
    const m = medusa("m", 0, 0);
    const prev = creature("prev", 1, 0, { disposition: -1 });
    const combat = makeCombat([m, prev]);
    combat.previous = { combatantId: "prev" };
    const getFlag = combat.getFlag;
    combat.getFlag = (mod, key) => {
      if (key === "detection") throw new Error("boom");
      return getFlag(mod, key);
    };
    combat.combatant = prev;
    await expect(runProximityTurnReactions(combat, { turn: 1 })).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
    expect(String(console.error.mock.calls[0][0])).toContain("#1344");
  });

  it("module.mjs runs it before autoPlayCombatantTurnIfDue in the updateCombat handler", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    const run = src.indexOf("await runProximityTurnReactions(combat, changes)");
    const play = src.indexOf("autoPlayCombatantTurnIfDue(combat);");
    expect(run).toBeGreaterThan(0);
    expect(play).toBeGreaterThan(run);
  });
});

// #1646: Petrifying Glance (saveCondition) offers -- real item text from the fixture.
const GLANCE_ROWS = JSON.parse(readFileSync(new URL("./fixtures/npc-petrifying-glance-items.json", import.meta.url), "utf8"));
const glanceRow = (creatureName) => GLANCE_ROWS.find((r) => r.creature === creatureName);

/** A reactor holding the real Glance item of `creatureName` (no Strike). */
function glanceReactor(id, gx, gy, creatureName = "Basilisk", over = {}) {
  const c = creature(id, gx, gy, over);
  const row = glanceRow(creatureName);
  c.actor.items = [{ id: `glance-${id}`, type: "action", name: row.name, system: { ...row.system, rules: [] } }];
  return c;
}
/** A subject whose actor carries the given conditions `[slug, value]`. */
function withConditions(c, conditions = []) {
  c.actor.conditions = conditions.map(([slug, value]) => ({ slug, value }));
  return c;
}

describe("#1646 collectProximityReactionOptions: Petrifying Glance offers", () => {
  beforeEach(installStubs);
  const event = { trigger: "proximityStartTurn" };
  const pcAt = (gx, conditions = []) => withConditions(creature("pc", gx, 0, { disposition: -1 }), conditions);

  it("offers a saveCondition option with no Strike at 30 ft with line of sight", () => {
    const pc = pcAt(6);
    const opts = collect(makeCombat([glanceReactor("b", 0, 0), pc]), pc, event);
    expect(opts).toHaveLength(1);
    expect(opts[0].def.shape).toBe("saveCondition");
    expect(opts[0].ctx).toMatchObject({ actionSlug: null, triggerIndex: null });
    expect(opts[0].ctx.item.name).toBe("Petrifying Glance");
  });

  it("does not offer at 35 ft", () => {
    const pc = pcAt(7);
    expect(collect(makeCombat([glanceReactor("b", 0, 0), pc]), pc, event)).toEqual([]);
  });

  it("does not offer against an ally of the reactor", () => {
    const ally = withConditions(creature("ally", 3, 0, { disposition: 1 }), []);
    expect(collect(makeCombat([glanceReactor("b", 0, 0), ally]), ally, event)).toEqual([]);
  });

  it("does not offer a blinded subject against a visual Glance, but does against the BB text (no visual trait)", () => {
    const blindPc = pcAt(3, [["blinded", null]]);
    expect(collect(makeCombat([glanceReactor("b", 0, 0, "Basilisk"), blindPc]), blindPc, event)).toEqual([]);
    const blindPc2 = pcAt(3, [["blinded", null]]);
    expect(collect(makeCombat([glanceReactor("b", 0, 0, "Basilisk (BB)"), blindPc2]), blindPc2, event)).toHaveLength(1);
  });

  it("does not offer a subject already Slowed", () => {
    const pc = pcAt(3, [["slowed", 1]]);
    expect(collect(makeCombat([glanceReactor("b", 0, 0), pc]), pc, event)).toEqual([]);
  });

  it("does not offer a reactor whose reaction is used this round", () => {
    const pc = pcAt(3);
    const combat = makeCombat([glanceReactor("b", 0, 0), pc]);
    combat.flags.reactionUsed = { b: 2 };
    expect(collect(combat, pc, event)).toEqual([]);
  });

  it("a Warg-style counter-Strike option is unchanged", () => {
    const watcher = creature("watcher", 0, 0, { html: PETRIFY_START, name: "Petrify", limb: "snake-fangs", reachFt: 30 });
    const pc = withConditions(creature("pc", 4, 0, { disposition: -1 }), []);
    const opts = collect(makeCombat([watcher, pc]), pc, event);
    expect(opts).toHaveLength(1);
    expect(opts[0].def.shape).toBeUndefined();
    expect(opts[0].ctx.actionSlug).toBe("snake-fangs");
  });
});

describe("#1646 glanceBlocked", () => {
  const item = (traits) => ({ system: { traits: { value: traits } } });
  it("is false for a sighted, unslowed target", () => {
    expect(glanceBlocked({ conditions: [] }, item(["visual"]))).toBe(false);
  });
  it("blocks Blinded only for a visual item", () => {
    const blind = { conditions: [{ slug: "blinded" }] };
    expect(glanceBlocked(blind, item(["visual"]))).toBe(true);
    expect(glanceBlocked(blind, item([]))).toBe(false);
  });
  it("treats an unreadable state as blocked for a visual item", () => {
    expect(glanceBlocked({}, item(["visual"]))).toBe(true);
    expect(glanceBlocked(null, item(["visual"]))).toBe(true);
  });
  it("blocks any Slowed value >= 1 for every item", () => {
    expect(glanceBlocked({ conditions: [{ slug: "slowed", value: 2 }] }, item([]))).toBe(true);
  });
});

describe("#1646 executeSaveConditionReaction", () => {
  beforeEach(installStubs);
  const NAMES = [["Basilisk", 20], ["Freshly Bloomed Basilisk", 25], ["Eylthia's Basilisk", 23], ["Black Dracolisk", 26], ["Basilisk (BB)", 20]];

  function setup(creatureName = "Basilisk", { html = null } = {}) {
    const b = glanceReactor("b", 0, 0, creatureName);
    const pc = withConditions(creature("pc", 3, 0, { disposition: -1 }), []);
    const combat = makeCombat([b, pc]);
    const item = b.actor.items[0];
    if (html != null) item.system.description = { value: html };
    const def = { id: "derived-x", label: item.name, derived: true, shape: "saveCondition", saveCondition: {
      save: "fortitude",
      failureConditions: [{ slug: "slowed", value: 1, durationSeconds: 60, sourceFamily: "petrifyingGaze" }],
      requiresSightIfVisual: true,
    } };
    return { b, pc, combat, chosen: { reactor: b, def, ctx: { item, actionSlug: null, triggerIndex: null, point: pc.token } } };
  }
  const run = (st, outcome, extra = {}) => {
    const rollSave = vi.fn(async () => ({ outcome }));
    const applyDegree = vi.fn(async () => "slowed 1");
    return executeSaveConditionReaction(st.combat, st.chosen, st.pc, null, { rollSave, applyDegree, ...extra }).then((r) => ({ r, rollSave, applyDegree }));
  };

  it.each(["failure", "criticalFailure"])("a %s applies Slowed 1, 60 s, tagged petrifyingGaze", async (outcome) => {
    const st = setup();
    const { r, applyDegree } = await run(st, outcome);
    expect(applyDegree).toHaveBeenCalledTimes(1);
    const [, reactor, item, target, degree, opts] = applyDegree.mock.calls[0];
    expect(reactor).toBe(st.b);
    expect(item.name).toBe("Petrifying Glance");
    expect(target).toBe(st.pc);
    expect(degree).toEqual({
      none: false,
      conditions: [{ slug: "slowed", value: 1, durationSeconds: 60, sourceFamily: "petrifyingGaze" }],
      penalties: [],
      immuneSeconds: null,
    });
    expect(opts).toEqual({ dc: 20 });
    expect(r.outcome).toBe(outcome);
  });

  it.each(["success", "criticalSuccess"])("a %s applies nothing", async (outcome) => {
    const { applyDegree } = await run(setup(), outcome);
    expect(applyDegree).not.toHaveBeenCalled();
  });

  it.each(NAMES)("%s rolls against its own DC %i", async (creatureName, dc) => {
    const { rollSave } = await run(setup(creatureName), "success");
    expect(rollSave).toHaveBeenCalledTimes(1);
    const [, target, , descriptor] = rollSave.mock.calls[0];
    expect(target.id).toBe("pc");
    expect(descriptor).toMatchObject({ save: "fortitude", dc, rollOptions: [], area: false });
    expect(descriptor.traits).toEqual(glanceRow(creatureName).system.traits.value);
  });

  it("marks the reaction used and posts a chat card", async () => {
    const st = setup();
    await run(st, "failure");
    expect(st.combat.flags.reactionUsed).toEqual({ b: 2 });
    expect(ChatMessage.calls).toHaveLength(1);
  });

  it("an item with no @Check returns performed:false and does not spend the reaction", async () => {
    const st = setup("Basilisk", { html: "<p>No check here.</p>" });
    const { r, rollSave } = await run(st, "failure");
    expect(r).toEqual({ performed: false });
    expect(rollSave).not.toHaveBeenCalled();
    expect(st.combat.flags.reactionUsed).toBeUndefined();
  });

  it("a thrown roll is swallowed and logged", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const st = setup();
    const r = await executeSaveConditionReaction(st.combat, st.chosen, st.pc, null, {
      rollSave: async () => {
        throw new Error("boom");
      },
      applyDegree: async () => "",
    });
    expect(r.performed).toBe(false);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it("an unrollable save (null result) applies nothing", async () => {
    const st = setup();
    const applyDegree = vi.fn();
    const r = await executeSaveConditionReaction(st.combat, st.chosen, st.pc, null, { rollSave: async () => null, applyDegree });
    expect(applyDegree).not.toHaveBeenCalled();
    expect(r.outcome).toBeNull();
  });
});

describe("#1646 resolveProximityTurnReactions routes saveCondition", () => {
  beforeEach(installStubs);

  it("runs the Glance for a Basilisk through the real save roll, and leaves a counter-Strike reactor untouched", async () => {
    const b = glanceReactor("b", 0, 0, "Freshly Bloomed Basilisk");
    const warg = creature("w", 0, 1, { html: PETRIFY_START, name: "Petrify", limb: "snake-fangs", reachFt: 30 });
    const pc = withConditions(creature("pc", 3, 0, { disposition: -1 }), []);
    const rollSave = vi.fn(async () => ({ degreeOfSuccess: 3 }));
    pc.actor.saves = { fortitude: { roll: rollSave } };
    const combat = makeCombat([b, pc]);
    await resolveProximityTurnReactions(combat, pc, { trigger: "proximityStartTurn" });
    expect(rollSave).toHaveBeenCalledTimes(1);
    expect(rollSave.mock.calls[0][0].dc).toEqual({ value: 25 });
    expect(combat.flags.reactionUsed).toEqual({ b: 2 });

    const combat2 = makeCombat([warg, pc]);
    await resolveProximityTurnReactions(combat2, pc, { trigger: "proximityStartTurn" });
    expect(warg.actor.system.actions[0].rollCalls).toHaveLength(1);
    expect(rollSave).toHaveBeenCalledTimes(1);
  });
});
