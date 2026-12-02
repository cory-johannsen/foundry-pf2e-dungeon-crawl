import { describe, it, expect, beforeEach } from "vitest";
import { collectProximityReactionOptions } from "../scripts/dungeon-combat.mjs";

// #1344: collectProximityReactionOptions -- which AI reactors a proximity
// trigger (approach / end of turn / start of turn) offers a counter-Strike to.

const MODULE = "pf2e-dungeon-crawl";
const GRID = 100;
const FT = 5;

function installStubs() {
  globalThis.foundry = { utils: { randomID: () => "rid" } };
  globalThis.CONST = {
    WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
    WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
    WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 },
  };
  globalThis.ChatMessage = { create: async () => {}, getWhisperRecipients: () => [] };
  globalThis.game = {
    user: { isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (k) => k, localize: (k) => k },
    messages: { contents: [] },
    combats: { contents: [] },
    settings: { get: () => "" },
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
function reactionItem(name, html) {
  return { id: `it${++itemId}`, type: "action", name, system: { actionType: { value: "reaction" }, rules: [], description: { value: html } } };
}

function strike(slug, reachFt) {
  return {
    type: "strike",
    ready: true,
    slug,
    label: slug.replace(/-/g, " "),
    traits: reachFt ? [{ name: `reach-${reachFt}` }] : [],
    item: { slug, isRanged: false, system: { attackEffects: { value: [] } } },
  };
}

/** Positions are in squares. */
function creature(id, gx, gy, { disposition = 1, html = null, name = "Reaction", limb = null, reachFt = null, agent = true, defeated = false } = {}) {
  const flags = { agentControlled: agent };
  return {
    id,
    name: id,
    isDefeated: defeated,
    token: { id: `${id}-t`, x: gx * GRID, y: gy * GRID, width: 1, height: 1, disposition },
    getFlag: (_m, key) => flags[key],
    actor: {
      id: `${id}-a`,
      type: "npc",
      items: html ? [reactionItem(name, html)] : [],
      system: { actions: limb ? [strike(limb, reachFt)] : [] },
    },
  };
}

function makeCombat(combatants, { detection = null, walls = [], round = 2 } = {}) {
  const flags = { detection };
  return {
    id: "combat1",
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
