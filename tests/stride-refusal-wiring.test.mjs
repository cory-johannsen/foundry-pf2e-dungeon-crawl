import { describe, it, expect, vi, beforeEach } from "vitest";

// #3710: drives the REAL applyAgentDecision / getPendingAgentTurn / strideByPosture (and the real candidate assembly + filter). Only the route planner is
// switched: `plan.status` is what strideByPosture returns bare for a route that cannot be walked.
const plannerStatus = vi.hoisted(() => ({ value: null, terrainKind: null }));
vi.mock("../scripts/combat-leaves-4.mjs", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    planPostureWalk: (...args) => (plannerStatus.value ? { status: plannerStatus.value, terrainKind: plannerStatus.terrainKind, path: null, waypoint: null, start: null } : actual.planPostureWalk(...args)),
  };
});

import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { getAgentTurnState, setAgentTurnState } from "../scripts/combat-leaves-2.mjs";

const GRID = 100;
function makeCombatant({ id, gx, gy, disposition, speedFt = 30 }) {
  const token = { x: gx * GRID, y: gy * GRID, disposition };
  token.update = vi.fn(async function (c) { Object.assign(this, c); });
  token.move = vi.fn(async function ({ x, y }) { Object.assign(this, { x, y }); });
  const flags = { agentControlled: true };
  return { id, name: id, isDefeated: false, token, getFlag: (_m, k) => flags[k], actor: { system: { actions: [], attributes: { hp: { value: 20, max: 20 } }, movement: { speeds: { land: { value: speedFt } } } } } };
}
function makeCombat(attacker, others) {
  const flags = { dungeonSlot: "slot-1" };
  return {
    id: "combat-1", round: 1, turn: 0, combatant: attacker, combatants: [attacker, ...others],
    getFlag: (_m, k) => flags[k], setFlag: async (_m, k, v) => { flags[k] = v; },
    nextTurn: vi.fn(async () => {}),
    scene: { grid: { size: GRID, distance: 5 }, walls: { contents: [] }, regions: [], width: 40 * GRID, height: 40 * GRID },
  };
}
const world = (speedFt = 30) => {
  const atk = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, speedFt });
  const opp = makeCombatant({ id: "opp", gx: 6, gy: 0, disposition: 1 });
  const opp2 = makeCombatant({ id: "opp2", gx: 0, gy: 9, disposition: 1 });
  return { atk, opp, opp2, combat: makeCombat(atk, [opp, opp2]) };
};
const whispers = () => ChatMessage.create.mock.calls.map((c) => c[0]).filter((m) => Array.isArray(m.whisper));
const ids = (turn) => turn.candidates.map((c) => c.id);

beforeEach(() => {
  plannerStatus.value = null; plannerStatus.terrainKind = null;
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.foundry = { utils: {} };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.game = { combats: { has: () => true }, i18n: { format: (key, data) => `${key}|${JSON.stringify(data)}`, localize: (k) => k } };
});

// what a plain Stride can really return through strideByPosture bare: the planner's non-ok statuses and "no-speed"
// (already-there / no-closer / carry-blocked / no-clear-square come from stepToward and the planners' optional paths and are pinned in stride-refusal.test.mjs)
const REAL_REFUSALS = [
  ["no-route", "no-route", null], ["blocked", "blocked", null], ["blocked-by-terrain", "blocked-by-terrain", "lava"], ["blocked-by-forbidden-zone", "blocked-by-terrain", "forbidden"],
];

describe("an AI Stride refusal is free, remembered and whispered (#3710)", () => {
  it.each(REAL_REFUSALS)("%s: cost 0, MAP and actions untouched, recorded once, one GM whisper", async (_name, status, terrainKind) => {
    plannerStatus.value = status; plannerStatus.terrainKind = terrainKind;
    const { combat } = world();
    const before = getAgentTurnState(combat, "atk");
    await applyAgentDecision(combat, "atk", "stride:approach:opp");
    const after = getAgentTurnState(combat, "atk");
    expect(after.actionsRemaining).toBe(before.actionsRemaining);
    expect(after.mapIncrement).toBe(before.mapIncrement);
    expect(after.refusedStrides).toEqual([{ posture: "approach", targetId: "opp" }]);
    expect(whispers()).toHaveLength(1);
    expect(whispers()[0].content).toContain("PF2EDC.Dungeon.Agent.StrideRefused");
    expect(whispers()[0].content).toContain('"foe":"opp"');
  });

  it("no-speed (a real speed 0) is free too", async () => {
    const { combat } = world(0);
    await applyAgentDecision(combat, "atk", "stride:approach:opp");
    const after = getAgentTurnState(combat, "atk");
    expect(after.actionsRemaining).toBe(3);
    expect(after.refusedStrides).toEqual([{ posture: "approach", targetId: "opp" }]);
    expect(whispers()).toHaveLength(1);
  });

  it("a Stride that moved charges one action and records and whispers nothing", async () => {
    const { combat } = world();
    await applyAgentDecision(combat, "atk", "stride:approach:opp");
    const after = getAgentTurnState(combat, "atk");
    expect(after.actionsRemaining).toBe(2);
    expect(after.refusedStrides).toBeUndefined();
    expect(whispers()).toHaveLength(0);
  });

  it("after a refusal the candidates lose that (posture, target) and keep the rest", async () => {
    plannerStatus.value = "no-route";
    const { combat } = world();
    expect(ids(await getPendingAgentTurn(combat))).toEqual(expect.arrayContaining(["stride:approach:opp", "stride:approach:opp2"]));
    await applyAgentDecision(combat, "atk", "stride:approach:opp");
    const left = ids(await getPendingAgentTurn(combat));
    expect(left).not.toContain("stride:approach:opp");
    expect(left).toContain("stride:approach:opp2");
    expect(left).toContain("endTurn");
  });

  it("simulation: refusing every Stride ends in endTurn, never an infinite loop", async () => {
    plannerStatus.value = "no-route";
    const { combat } = world();
    const chosen = [];
    for (let i = 0; i < 20; i++) {
      const turn = await getPendingAgentTurn(combat);
      const pick = turn.candidates.find((c) => c.type === "stride") ?? turn.candidates.find((c) => c.type === "endTurn");
      chosen.push(pick.id);
      if (pick.type === "endTurn") break;
      await applyAgentDecision(combat, "atk", pick.id);
    }
    expect(chosen.at(-1)).toBe("endTurn");
    expect(chosen).toEqual(["stride:approach:opp", "stride:approach:opp2", "endTurn"]);
    expect(getAgentTurnState(combat, "atk").actionsRemaining).toBe(3);
  });

  it("the cap of 8 recorded refusals drops every walking Stride", async () => {
    const { combat } = world();
    const ts = getAgentTurnState(combat, "atk");
    await setAgentTurnState(combat, "atk", { ...ts, refusedStrides: Array.from({ length: 8 }, (_, i) => ({ posture: "approach", targetId: `x${i}` })) });
    expect(getAgentTurnState(combat, "atk").refusedStrides).toHaveLength(8);
    expect((await getPendingAgentTurn(combat)).candidates.some((c) => c.type === "stride")).toBe(false);
  });

  it("the mist escape's own Stride (built outside buildCandidateList) is not offered again after a refusal", async () => {
    plannerStatus.value = "no-route";
    const { atk, combat } = world();
    const record = { coffinTokenId: "coffin", phase: "active", startedWorldTime: 0, expiresAtWorldTime: 1e9 };
    atk.actor.getFlag = (_m, k) => (k === "mistEscape" ? record : undefined);
    combat.scene.tokens = { contents: [{ id: "coffin", name: "coffin", x: 9 * GRID, y: 0, width: 1, height: 1 }] };
    globalThis.game.time = { worldTime: 0 };
    expect(ids(await getPendingAgentTurn(combat))).toEqual(["stride:mistEscape", "endTurn"]);
    await applyAgentDecision(combat, "atk", "stride:mistEscape");
    expect(getAgentTurnState(combat, "atk").actionsRemaining).toBe(3);
    expect(ids(await getPendingAgentTurn(combat))).toEqual(["endTurn"]);
  });
});
