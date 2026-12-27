import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { controlledTurnMode, announceControlledTurn, thrallCandidateFilter } from "../scripts/controlled-creature.mjs";
import { withThrallOrders, thrallOrdersDeps, heuristicThrallOrders, heuristicTurnRefused, endRefusedThrallTurn } from "../scripts/controlled-creature-turn.mjs";
import { getPendingAgentTurn, autoPlayCombatantTurnIfDue } from "../scripts/dungeon-combat.mjs";
import { takeAgentPhase } from "../scripts/combat-leaves.mjs";
import { combatant, combatOf, M } from "./helpers/controlled-fixture.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

// #2965 Task 2: who plays a thrall's turn, and what a thrall will not do.
const rec = (over = {}) => ({ controllerId: "S", key: "spectral-corruption", kind: "untilEndOfNextTurn", startRound: 1, startTurn: 0, resave: null, conditionAdded: true, armed: false, ...over });
let roundNo = 100; // the per-turn card dedup key includes the round: every world is a fresh turn
const world = (thrallOpts = {}) => {
  const S = combatant("S", { disposition: -1 });
  const T = combatant("T", { disposition: 1, ...thrallOpts });
  const combat = combatOf([S, T], { round: (roundNo += 1) });
  T.flags[M].controlled = rec();
  return { S, T, combat };
};

describe("controlledTurnMode", () => {
  it("is null with no record, and null once the controller is defeated (the thrall acts normally)", () => {
    const { S, T, combat } = world();
    delete T.flags[M].controlled;
    expect(controlledTurnMode(combat, T)).toBeNull();
    T.flags[M].controlled = rec();
    expect(controlledTurnMode(combat, T)).toBe("ai");
    S.isDefeated = true;
    expect(controlledTurnMode(combat, T)).toBeNull();
  });
  it("an NPC thrall is played by the module's AI, with or without its agentControlled flag", () => {
    expect(controlledTurnMode(...(() => { const w = world({ type: "npc" }); return [w.combat, w.T]; })())).toBe("ai");
    const w = world({ type: "npc", flags: { agentControlled: false } });
    expect(controlledTurnMode(w.combat, w.T)).toBe("ai");
  });
  it("a player-driven character (no agentControlled flag) is left to the GM; a party character the module's AI already plays is not", () => {
    const w = world({ type: "character", flags: { agentControlled: false } });
    expect(controlledTurnMode(w.combat, w.T)).toBe("gm");
    const ai = world({ type: "character", flags: { agentControlled: true } });
    expect(controlledTurnMode(ai.combat, ai.T)).toBe("ai");
    const owned = world({ type: "npc", flags: { agentControlled: false } });
    owned.T.actor.hasPlayerOwner = true;
    expect(controlledTurnMode(owned.combat, owned.T)).toBe("gm");
  });
});

describe("announceControlledTurn", () => {
  it("a player-driven thrall gets one GM card per turn and the caller must not run the AI", async () => {
    const { T, combat } = world({ type: "character", flags: { agentControlled: false } });
    const post = vi.fn(async () => {});
    expect(await announceControlledTurn(combat, T, { post })).toBe("gm");
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toMatch(/T<\/strong> is controlled by S: the GM plays this turn/);
    expect(await announceControlledTurn(combat, T, { post })).toBe("gm"); // same turn: no second card
    expect(post).toHaveBeenCalledTimes(1);
    combat.round = 2;
    await announceControlledTurn(combat, T, { post });
    expect(post).toHaveBeenCalledTimes(2);
  });
  it("an NPC thrall's turn is announced as controlled by the specter and returns ai", async () => {
    const { T, combat } = world();
    const post = vi.fn(async () => {});
    expect(await announceControlledTurn(combat, T, { post })).toBe("ai");
    expect(post.mock.calls[0][0]).toMatch(/T<\/strong> is controlled by S and acts for it this turn/);
  });
  it("escapes names, returns null with no record, and survives a failing post", async () => {
    const { S, T, combat } = world();
    S.name = "<b>S</b>";
    const post = vi.fn(async () => { throw new Error("chat down"); });
    expect(await announceControlledTurn(combat, T, { post })).toBe("ai");
    const ok = vi.fn(async () => {});
    combat.round = 5;
    await announceControlledTurn(combat, T, { post: ok });
    expect(ok.mock.calls[0][0]).not.toContain("<b>S</b>");
    delete T.flags[M].controlled;
    expect(await announceControlledTurn(combat, T, { post: ok })).toBeNull();
  });
});

describe("thrallCandidateFilter: the thrall does not obey obviously self-destructive orders", () => {
  const strideAt = (id, posture = "approach") => ({ id, type: "stride", posture, targetId: "P", cost: 1, summary: id });
  const list = [strideAt("stride:approach:P"), strideAt("stride:retreat:P", "retreat"), { id: "strike:fist:T", type: "strike", targetId: "T" }, { id: "strike:fist:P", type: "strike", targetId: "P" }, { id: "endTurn", type: "endTurn" }];
  it("drops a stride that ends in hazard terrain and any candidate that targets the thrall itself", () => {
    const { T, combat } = world();
    const deps = { destinationOf: (c) => (c.id === "stride:approach:P" ? { gx: 3, gy: 3 } : { gx: 1, gy: 1 }), isHazardCell: (cell) => cell.gx === 3 };
    expect(thrallCandidateFilter(combat, T, list, deps).map((c) => c.id)).toEqual(["stride:retreat:P", "strike:fist:P", "endTurn"]);
  });
  it("drops a candidate whose targetIds include the thrall", () => {
    const { T, combat } = world();
    const spell = { id: "spell:x", type: "spell", targetIds: ["P", "T"] };
    expect(thrallCandidateFilter(combat, T, [spell, list[3]], { destinationOf: () => null, isHazardCell: () => false }).map((c) => c.id)).toEqual(["strike:fist:P"]);
  });
  it("returns the list itself for a creature that is not a thrall, and when a dep throws keeps the candidate", () => {
    const { S, T, combat } = world();
    expect(thrallCandidateFilter(combat, S, list, { destinationOf: () => ({ gx: 3, gy: 3 }), isHazardCell: () => true })).toBe(list);
    const boom = { destinationOf: () => { throw new Error("no route"); }, isHazardCell: () => true };
    expect(thrallCandidateFilter(combat, T, list, boom).map((c) => c.id)).toContain("stride:approach:P");
  });
});

describe("withThrallOrders / thrallOrdersDeps (the adapter over the module's own walk planner and hazard kinds)", () => {
  it("is the identity for a creature that is not a thrall", () => {
    const { S, combat } = world();
    const l = [{ id: "endTurn", type: "endTurn" }];
    expect(withThrallOrders(l, combat, S)).toBe(l);
  });
  it("reads the stride destination off the planned walk and the hazard off the terrain kinds the module treats as hazards", () => {
    const { T, combat } = world();
    combat.scene = { grid: { size: 100, distance: 5 } };
    T.actor.system.movement = { speeds: { land: { value: 30 } } };
    const P = combat.combatants.get("S");
    const walk = vi.fn(() => ({ status: "ok", waypoint: { steps: [{ gx: 1, gy: 0 }, { gx: 2, gy: 0 }] } }));
    const kindsAt = (cell) => ({ kinds: new Set(cell.gx === 2 ? ["lava"] : ["stone"]) });
    const deps = thrallOrdersDeps(combat, T, { planPostureWalk: walk, terrainContext: () => ({ at: kindsAt }), moverSpeedsOf: () => ({ land: 30 }) });
    const cand = { id: "stride:approach:S", type: "stride", posture: "approach", targetId: "S" };
    const dest = deps.destinationOf(cand);
    expect(dest).toEqual({ gx: 2, gy: 0 });
    expect(walk).toHaveBeenCalledWith(combat, T, "approach", P, 6);
    expect(deps.isHazardCell(dest)).toBe(true);
    expect(deps.isHazardCell({ gx: 1, gy: 0 })).toBe(false);
    expect(deps.destinationOf({ id: "stride:reposition", type: "stride", posture: "reposition", targetId: null })).toBeNull(); // away from a hazard already
  });
});

// #3531: the no-AI-service fallback's one Stride goes through the same filter as the AI path.
describe("heuristicThrallOrders / heuristicTurnRefused (#3531)", () => {
  const setup = (walkTo, { shape = "collection" } = {}) => {
    const { S, T, combat } = world();
    combat.scene = { grid: { size: 100, distance: 5 } };
    if (shape === "array") combat.combatants = [S, T];
    T.actor.items = new Map(); // live shape: a Collection-style items store (a Map here, read through .get)
    const walk = vi.fn(() => ({ status: "ok", waypoint: { steps: [{ gx: 1, gy: 0 }, walkTo] } }));
    const impl = { planPostureWalk: walk, terrainContext: () => ({ at: (cell) => ({ kinds: new Set(cell.gx === 9 ? ["lava"] : ["stone"]) }) }), moverSpeedsOf: () => ({ land: 30 }), combatantById: (c, id) => (c.combatants.get ? c.combatants.get(id) : c.combatants.find((x) => x.id === id)) };
    return { S, T, combat, walk, impl };
  };
  for (const shape of ["collection", "array"]) {
    it(`an approach ending in lava is refused (${shape} combatants)`, () => {
      const { S, T, combat, impl } = setup({ gx: 9, gy: 0 }, { shape });
      expect(heuristicThrallOrders(combat, T, S, impl)).toBe(false);
    });
    it(`an approach ending on safe ground is kept (${shape} combatants)`, () => {
      const { S, T, combat, impl } = setup({ gx: 2, gy: 0 }, { shape });
      expect(heuristicThrallOrders(combat, T, S, impl)).toBe(true);
    });
  }
  it("a combatant that is not a thrall is never evaluated", () => {
    const { S, combat, walk, impl } = setup({ gx: 9, gy: 0 });
    const P = combat.combatants.get("T");
    delete P.flags[M].controlled;
    expect(heuristicThrallOrders(combat, P, S, impl)).toBe(true);
    expect(walk).not.toHaveBeenCalled();
  });
  it("a throwing planner keeps the move; a missing target keeps the move", () => {
    const { S, T, combat, impl } = setup({ gx: 9, gy: 0 });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(heuristicThrallOrders(combat, T, S, { ...impl, planPostureWalk: () => { throw new Error("boom"); } })).toBe(true);
    expect(heuristicThrallOrders(combat, T, null, impl)).toBe(true);
  });
  it("heuristicTurnRefused: only a refused Stride with nothing done refuses", () => {
    expect(heuristicTurnRefused(false, "already-there", false, null)).toBe(true);
    expect(heuristicTurnRefused(true, "already-there", false, null)).toBe(false); // the Stride was allowed
    expect(heuristicTurnRefused(false, "moved", false, null)).toBe(false);
    expect(heuristicTurnRefused(false, "already-there", true, null)).toBe(false); // Spellstrike played
    expect(heuristicTurnRefused(false, "already-there", false, { hit: true })).toBe(false); // Strike played
  });
  it("the AI path then the fallback refusing in one turn posts one card and ends the turn without a second nextTurn", async () => {
    const { T, combat } = world();
    const post = vi.fn();
    const endTurn = vi.fn();
    await endRefusedThrallTurn(combat, T, { post, endTurn });
    await endRefusedThrallTurn(combat, T, { post, endTurn });
    expect(post).toHaveBeenCalledTimes(1);
    expect(endTurn).toHaveBeenCalledTimes(2); // endUnawareTurn is guarded by "still the current combatant", so the second is a no-op live
  });
});

describe("the turn dispatcher seams (real dungeon-combat)", () => {
  beforeEach(() => {
    globalThis.game = { user: { isGM: true }, paused: false, combats: new Map(), actors: { party: { members: [] } }, users: {} };
    globalThis.ChatMessage = { create: vi.fn(async () => {}) };
    globalThis.foundry = { utils: { escapeHTML: (s) => String(s) } };
  });
  it("a controlled NPC without its agentControlled flag is a pending agent turn (the module's AI plays it); without the record it is not", async () => {
    const { S, T, combat } = world({ type: "npc", flags: { agentControlled: false } });
    combat.combatant = T;
    combat.scene = { id: "s1" };
    combat.getFlag = (m, k) => (k === "encounterId" ? "e1" : undefined);
    delete T.flags[M].controlled;
    expect(await getPendingAgentTurn(combat)).toBeNull();
    // with the record the dispatcher admits it; whatever the board then lacks (no token geometry in this fixture) it must not return the early null
    T.flags[M].controlled = rec();
    const admitted = await getPendingAgentTurn(combat).then((v) => ({ v }), (e) => ({ threw: e }));
    expect(admitted.v === null && !admitted.threw).toBe(false);
  });
  it("a player-driven thrall's turn posts the GM card and the module does not advance or play it", async () => {
    const { T, combat } = world({ type: "character", flags: { agentControlled: false } });
    T.actor.hasPlayerOwner = true;
    combat.combatant = T;
    combat.nextTurn = vi.fn();
    combat.scene = { id: "s1" };
    combat.getFlag = (m, k) => (k === "encounterId" ? "e1" : undefined);
    await autoPlayCombatantTurnIfDue(combat);
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(globalThis.ChatMessage.create.mock.calls[0][0].content).toMatch(/is controlled by S: the GM plays this turn/);
    expect(combat.nextTurn).not.toHaveBeenCalled();
  });
  it("the turn dispatcher hands a controlled NPC thrall to the agent branch (its setup phase is noted); with no record it takes the heuristic path", async () => {
    vi.useFakeTimers();
    globalThis.game.settings = { get: () => "" }; // no agent service configured: the loop falls back at once
    globalThis.fetch = vi.fn(async () => { throw new Error("no agent service in this test"); });
    try {
      for (const controlled of [true, false]) {
        const { T, combat } = world({ type: "npc", flags: { agentControlled: false } });
        if (!controlled) delete T.flags[M].controlled;
        combat.combatant = T;
        combat.nextTurn = vi.fn();
        combat.scene = { id: "s1" };
        combat.getFlag = (m, k) => (k === "encounterId" ? "e1" : undefined);
        T.actor.hasPlayerOwner = false;
        const run = autoPlayCombatantTurnIfDue(combat);
        await vi.advanceTimersByTimeAsync(0);
        const phase = takeAgentPhase(combat, T.id);
        vi.clearAllTimers();
        await Promise.race([run, Promise.resolve()]);
        expect(phase, controlled ? "controlled" : "plain").toBe(controlled ? "setup" : null);
      }
    } finally {
      vi.useRealTimers();
      delete globalThis.fetch;
    }
  });
  it("the seams are call-throughs in dungeon-combat.mjs", () => {
    const src = readCombatSource();
    expect(src).toMatch(/announceControlledTurn\(combat, combatant/);
    expect(src).toMatch(/controlledTurnMode\(combat, combatant\) === "ai"/);
    expect(src).toMatch(/withThrallOrders\(/);
  });
});
