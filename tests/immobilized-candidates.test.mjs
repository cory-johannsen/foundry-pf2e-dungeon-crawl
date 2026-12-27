// #3828: an Immobilized (or Grabbed, Restrained, Paralyzed) AI creature is offered no action with the move trait: no Stride, Fly, take-off or
// land, and no NPC move that walks. PF2e Immobilized: "You can't use any action with the move trait."
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { withoutMoveActions } from "../scripts/immobilized-candidates.mjs";
import { buildCandidateList, initAgentTurnState } from "../scripts/agent-candidates.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

const stride = (posture, id = "o1") => ({ id: `stride:${posture}:${id}`, type: "stride", posture, targetId: id, cost: 1 });
const walkMove = { id: "npcMove:i1:approach:o1", type: "npcMove", kind: "move", slug: "gallop", traits: [], cost: 2, posture: "approach", targetId: "o1" };
const walkStrike = { id: "npcMove:i2:approach:o1", type: "npcMove", kind: "strike", slug: "pounce", traits: [], cost: 2, posture: "approach", targetId: "o1" };
const teleport = { id: "npcMove:i3:next-to:o1", type: "npcMove", kind: "teleport", slug: "jaunt", traits: ["teleportation"], cost: 1, posture: "next-to", targetId: "o1" };
const moveTraitTeleport = { ...teleport, id: "npcMove:i4:next-to:o1", slug: "blink-step", traits: ["move", "teleportation"] };
const strike = { id: "strike:s1:o1", type: "strike", cost: 1, targetId: "o1" };
const endTurn = { id: "endTurn", type: "endTurn", cost: 0 };

describe("withoutMoveActions", () => {
  const all = [stride("approach"), stride("retreat"), stride("reposition"), stride("takeoff"), walkMove, walkStrike, teleport, moveTraitTeleport, strike, endTurn];
  it("drops every Stride-type candidate, a walking NPC move, a move-plus-Strike and anything with the move trait; keeps Strikes, a teleport without the trait and endTurn", () => {
    expect(withoutMoveActions(all, true).map((c) => c.id)).toEqual([teleport.id, strike.id, endTurn.id]);
  });
  it("returns the same array when the creature is not immobilized", () => {
    expect(withoutMoveActions(all, false)).toBe(all);
    expect(withoutMoveActions(all, undefined)).toBe(all);
  });
  it("tolerates a non-array and candidates with no traits", () => {
    expect(withoutMoveActions(null, true)).toBe(null);
    expect(withoutMoveActions([{ id: "x", type: "npcMove", kind: "teleport" }], true)).toHaveLength(1);
  });
});

describe("buildCandidateList with an immobilized creature (#3828)", () => {
  const goblin = { id: "o1", name: "Goblin", distanceSquares: 6 };
  const base = () => ({ opponents: [goblin], readyActions: [], turnState: initAgentTurnState(), hasRangedOrReach: true });
  it("offers stride:approach to a free creature and none to an immobilized one, endTurn either way", () => {
    expect(buildCandidateList(base()).map((c) => c.type)).toContain("stride");
    const held = buildCandidateList({ ...base(), immobilized: true });
    expect(held.map((c) => c.type)).not.toContain("stride");
    expect(held.map((c) => c.type)).toContain("endTurn");
  });
  it("a plain Strike (and an NPC Strike-plus that moves nothing) stays: an Immobilized creature can still Strike in reach", () => {
    const readyActions = [{ slug: "jaws", label: "Jaws", variantCount: 3, reachSquares: 1 }];
    const near = { id: "o2", name: "Fighter", distanceSquares: 1 };
    const held = buildCandidateList({ opponents: [near], readyActions, turnState: initAgentTurnState(), immobilized: true });
    expect(held.some((c) => c.type === "strike")).toBe(true);
    expect(withoutMoveActions([{ id: "npcStrike:x", type: "npcStrike", cost: 1, traits: [] }], true)).toHaveLength(1);
  });
  it("also drops the take-off and the mount-landing Fly candidates", () => {
    const takeoff = { id: "stride:takeoff", type: "stride", posture: "takeoff", targetId: null, cost: 1 };
    const landMount = { id: "stride:landMount", type: "stride", posture: "landMount", targetId: null, cost: 1 };
    expect(buildCandidateList({ ...base(), takeoff, landMount, immobilized: true }).some((c) => c.type === "stride")).toBe(false);
  });
});

describe("the caller passes the live condition check (#3828)", () => {
  it("dungeon-combat.mjs hands buildCandidateList the immobilizing-condition test of the acting creature", () => {
    const src = readCombatSource();
    expect(src).toMatch(/immobilized: actorHasAnyConditionOf\(combatant\.actor, IMMOBILIZING_CONDITION_SLUGS\), \/\/ #3828/);
  });
});
