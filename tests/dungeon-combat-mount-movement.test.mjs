import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  stepToward, reportMoveOverlap, executeCommandMinionCandidate, computeNpcSummonEntries,
  __test__otherCombatantFootprints as otherCombatantFootprints,
  __test__movementBlockedEdges as movementBlockedEdges,
} from "../scripts/dungeon-combat.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const GRID = 100;

function installStubs() {
  globalThis.foundry = { utils: {} };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [] };
  globalThis.game = {
    user: { isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    i18n: { format: (k) => k }, messages: { contents: [] }, combats: { contents: [] },
    time: { worldTime: 1000 }, modules: { get: () => null },
    settings: { get: () => 0 }, // no pacing delay between hops
  };
}

function token({ x, y, width = 1, height = 1, disposition = -1 }) {
  const t = { x, y, width, height, disposition, movementAction: "travel" };
  t.update = vi.fn(async function (c) { Object.assign(this, c); });
  t.move = vi.fn(async function ({ x, y }) { Object.assign(this, { x, y }); });
  return t;
}

function combatant({ id, gx, gy, width = 1, height = 1, disposition = -1, speed = 30, flags = {}, actorFlags = {} }) {
  return {
    id, name: id, isDefeated: false,
    token: token({ x: gx * GRID, y: gy * GRID, width, height, disposition }),
    actor: {
      system: { movement: { speeds: { land: { value: speed } } }, attributes: { hp: { value: 20 } } },
      getFlag: (_ns, k) => actorFlags[k],
    },
    getFlag: (_ns, k) => flags[k],
  };
}

function combatOf(combatants) {
  return {
    round: 1, combatants,
    scene: { id: "s1", width: 3000, height: 3000, grid: { size: GRID, distance: 5 }, tokens: [], walls: { contents: [] } },
    getFlag: () => undefined, setFlag: async () => {},
  };
}

beforeEach(installStubs);

describe("mounted rider movement (#1069)", () => {
  const mountedWorld = ({ blocker = null, targetGx = 14 } = {}) => {
    const state = { riderCombatantId: "rider", mountCombatantId: "steed", mountTokenId: "mt" };
    const rider = combatant({ id: "rider", gx: 5, gy: 5, width: 2, height: 2, speed: 60, actorFlags: { mount: state } });
    const steed = combatant({ id: "steed", gx: 5, gy: 5, width: 2, height: 2, speed: 60, disposition: -1, flags: { mountOf: "rider", minionOf: "rider" } });
    const target = combatant({ id: "target", gx: targetGx, gy: 5, disposition: 1 });
    const extra = blocker ? [blocker] : [];
    return { rider, steed, target, combat: combatOf([rider, steed, target, ...extra]) };
  };

  it("is not blocked by its own mount's square, and strides at the mount's Speed", async () => {
    // A one-square close-in lands the 2x2 rider still overlapping its own mount's square.
    const w = mountedWorld({ targetGx: 8 });
    const out = await stepToward(w.combat, w.rider, w.target, 2);
    expect(out).toBe("moved");
    // and a long approach uses the mount's 60 ft (12 squares) Speed
    const far = mountedWorld({ targetGx: 28 });
    await stepToward(far.combat, far.rider, far.target, 22);
    expect(Math.round(far.rider.token.x / GRID)).toBe(5 + 12);
  });

  it("is still blocked from landing on another creature", async () => {
    const other = combatant({ id: "other", gx: 6, gy: 5, disposition: -1 });
    const w = mountedWorld({ blocker: other, targetGx: 8 });
    await stepToward(w.combat, w.rider, w.target, 2);
    const fp = (t) => ({ gx: Math.round(t.x / GRID), gy: Math.round(t.y / GRID), gw: t.width, gh: t.height });
    const r = fp(w.rider.token);
    const o = fp(other.token);
    const overlap = r.gx < o.gx + o.gw && r.gx + r.gw > o.gx && r.gy < o.gy + o.gh && r.gy + r.gh > o.gy;
    expect(overlap).toBe(false);
  });

  it("the post-move overlap diagnostic ignores the rider's own mount but not other creatures", async () => {
    const w = mountedWorld();
    const args = (c, rest = {}) => ({ combat: w.combat, combatant: c, kind: "stride", startCell: { gx: 5, gy: 5 }, goalCell: { gx: 5, gy: 5 }, steps: [], path: [], speedSquares: 12, gridSize: GRID, ...rest });
    expect(await reportMoveOverlap(args(w.rider))).toBe(false);
    // The mount's own view of its rider is also ignored.
    expect(await reportMoveOverlap(args(w.steed))).toBe(false);
    const stranger = combatant({ id: "stranger", gx: 5, gy: 5 });
    w.combat.combatants.push(stranger);
    expect(await reportMoveOverlap(args(w.rider))).toBe(true);
  });
});

describe("occupancy helpers exclude only the rider/mount pair (#1069)", () => {
  const fp = (c) => ({ gx: Math.round(c.token.x / GRID), gy: Math.round(c.token.y / GRID), gw: c.token.width, gh: c.token.height });
  const pairWorld = () => {
    const state = { riderCombatantId: "rider", mountCombatantId: "steed", mountTokenId: "mt" };
    const rider = combatant({ id: "rider", gx: 5, gy: 5, width: 2, height: 2, actorFlags: { mount: state } });
    const steed = combatant({ id: "steed", gx: 5, gy: 5, width: 2, height: 2, flags: { mountOf: "rider", minionOf: "rider" } });
    const stranger = combatant({ id: "stranger", gx: 9, gy: 9 });
    const foe = combatant({ id: "foe", gx: 12, gy: 5, disposition: 1 });
    return { rider, steed, stranger, foe, combat: combatOf([rider, steed, stranger, foe]) };
  };

  it("otherCombatantFootprints for the rider omits its mount but keeps other allies and foes", () => {
    const w = pairWorld();
    const out = otherCombatantFootprints(w.combat, w.rider, GRID);
    expect(out).toHaveLength(2);
    expect(out).toContainEqual(fp(w.stranger));
    expect(out).toContainEqual(fp(w.foe));
  });

  it("otherCombatantFootprints for the mount omits its rider", () => {
    const w = pairWorld();
    const out = otherCombatantFootprints(w.combat, w.steed, GRID);
    expect(out).not.toContainEqual(fp(w.rider));
    expect(out).toContainEqual(fp(w.stranger));
  });

  it("for a third creature the rider and mount both still block", () => {
    const w = pairWorld();
    const out = otherCombatantFootprints(w.combat, w.stranger, GRID);
    expect(out.filter((f) => f.gx === 5 && f.gy === 5)).toHaveLength(2);
  });

  it("movementBlockedEdges (hostile occupancy) never blocks the rider on its own mount, even when the mount is on the opposing side", () => {
    const w = pairWorld();
    w.steed.token.disposition = 1; // e.g. a mismatched disposition on the minion token
    const blocked = movementBlockedEdges(w.combat, w.rider);
    expect(blocked({ gx: 4, gy: 5 }, { gx: 5, gy: 5 })).toBe(false);
    expect(blocked({ gx: 11, gy: 5 }, { gx: 12, gy: 5 })).toBe(true); // a real foe still blocks
  });
});

describe("unmounted movement is exactly as before (#1069 regression)", () => {
  it("otherCombatantFootprints with no mount flags lists every other combatant", () => {
    const a = combatant({ id: "a", gx: 1, gy: 1 });
    const b = combatant({ id: "b", gx: 3, gy: 3 });
    const c = combatant({ id: "c", gx: 6, gy: 6, disposition: 1 });
    const out = otherCombatantFootprints(combatOf([a, b, c]), a, GRID);
    expect(out).toHaveLength(2);
  });

  it("an ally standing at the goal's neighbour still blocks the landing square", async () => {
    const mover = combatant({ id: "mover", gx: 5, gy: 5, speed: 30 });
    const ally = combatant({ id: "ally", gx: 6, gy: 5, disposition: -1 });
    const target = combatant({ id: "target", gx: 12, gy: 5, disposition: 1 });
    const combat = combatOf([mover, ally, target]);
    await stepToward(combat, mover, target, 7);
    expect(mover.token.x).not.toBe(6 * GRID);
    expect(Math.round(mover.token.x / GRID)).toBeGreaterThan(5);
  });

  it("an overlap with a same-square stranger is still reported", async () => {
    const mover = combatant({ id: "mover", gx: 5, gy: 5 });
    const stranger = combatant({ id: "stranger", gx: 5, gy: 5 });
    const combat = combatOf([mover, stranger]);
    expect(await reportMoveOverlap({ combat, combatant: mover, kind: "stride", startCell: { gx: 5, gy: 5 }, goalCell: { gx: 5, gy: 5 }, steps: [], path: [], speedSquares: 6, gridSize: GRID })).toBe(true);
  });

  it("a mount-flagged combatant that is NOT this combatant's partner is still an obstacle", async () => {
    const rider = combatant({ id: "rider", gx: 5, gy: 5, width: 2, height: 2, actorFlags: { mount: { riderCombatantId: "rider", mountCombatantId: "steed" } } });
    const foreignSteed = combatant({ id: "foreign", gx: 5, gy: 5, width: 2, height: 2, flags: { mountOf: "someoneElse" } });
    const combat = combatOf([rider, foreignSteed]);
    expect(await reportMoveOverlap({ combat, combatant: rider, kind: "stride", startCell: { gx: 5, gy: 5 }, goalCell: { gx: 5, gy: 5 }, steps: [], path: [], speedSquares: 6, gridSize: GRID })).toBe(true);
  });
});

describe("a mount never takes commands (#1069)", () => {
  it("computeNpcSummonEntries offers no commandMinion for the mount combatant", async () => {
    const steed = {
      id: "steed", name: "Steed", isDefeated: false,
      actor: { name: "Steed", system: { attributes: { hp: { value: 20 } } } },
      token: { getFlag: (_ns, k) => (k === "summon" ? { itemId: "pm1", summonerCombatantId: "cb1", kind: "mount" } : undefined) },
      getFlag: (_ns, k) => ({ minionOf: "cb1", mountOf: "cb1", agentControlled: true })[k],
    };
    const summoner = { id: "cb1", name: "S", token: {}, isDefeated: false, getFlag: () => undefined, actor: { type: "npc", items: [], itemTypes: { action: [] }, getFlag: () => undefined, system: { attributes: { hp: { value: 5, max: 5 } } } } };
    const combat = { round: 1, scene: {}, combatants: [summoner, steed], getFlag: () => undefined };
    const entries = await computeNpcSummonEntries(combat, summoner, 3);
    expect(entries.filter((e) => e.type === "commandMinion")).toEqual([]);
  });

  it("executeCommandMinionCandidate refuses a mount combatant", async () => {
    const steed = {
      id: "steed", name: "Steed", isDefeated: false, token: {},
      actor: { system: { attributes: { hp: { value: 20 } } } },
      getFlag: (_ns, k) => ({ minionOf: "cb1", mountOf: "cb1" })[k],
    };
    const summoner = { id: "cb1", name: "S", getFlag: () => undefined };
    const combat = { round: 1, combatants: [summoner, steed], getFlag: () => undefined };
    const result = await executeCommandMinionCandidate(combat, summoner, { minionIds: ["steed"] });
    expect(result).toEqual({ performed: false });
  });
});
