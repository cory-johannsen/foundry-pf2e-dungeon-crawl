import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { setDiveTable } from "../scripts/npc-powerful-dive.mjs";
import { setCarryTable } from "../scripts/npc-carry.mjs";
import { describeAgentAction, publicActionLabel } from "../scripts/agent-action-display.mjs";
import { getCreatureLog } from "../scripts/creature-events.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { takeoffBoard, DIVE_TABLE, installDiveGlobals } from "./helpers/flyer-takeoff-board.mjs";
import { readScriptText } from "./helpers/combat-source.mjs";

// #2917 wiring: the real candidate builder and decision apply, a live-shaped grounded wyvern (LIVE speed shape), a legal target and 3
// actions (token update stubbed). The take-off is offered, executed and followed by the dive in the same turn.
beforeEach(() => { installGlobals(); installDiveGlobals(); setDiveTable(DIVE_TABLE); setCarryTable([]); });
afterEach(() => { setDiveTable(null); setCarryTable(null); delete globalThis.fetch; vi.restoreAllMocks(); });

const ids = async (b) => (await getPendingAgentTurn(b.combat)).candidates.map((c) => c.id);

describe("a grounded wyvern's turn: take off, then dive", () => {
  it("offers the take-off, executes it, then offers and resolves Powerful Dive", async () => {
    const b = takeoffBoard();
    expect(await ids(b)).toContain("fly:takeoff");
    await applyAgentDecision(b.combat, "npc", "fly:takeoff", "r");
    expect(b.carrier.token.elevation).toBe(10);
    expect(await ids(b)).toContain("npcMove:dive1:approach:pc");
    await applyAgentDecision(b.combat, "npc", "npcMove:dive1:approach:pc", "r");
    expect(getCreatureLog(b.combat, "npc").current.map((e) => e.name ?? e.kind)).toContain("Powerful Dive");
    expect(b.pc.actor.increaseCondition).toHaveBeenCalled(); // the dive's Prone (no Punishing Momentum item on this board)
  });
  it("the card says it takes off and notes the elevation", () => {
    const candidate = { id: "fly:takeoff", type: "stride", posture: "takeoff", targetId: null, cost: 1, summary: "Take off (fly to 10 ft) to dive" };
    expect(publicActionLabel(candidate)).toBe("Take off");
    expect(describeAgentAction(candidate, { performed: true, text: "takes off (10 ft)" })).toMatchObject({ summary: "Take off", result: { text: "takes off (10 ft)" } });
  });
  it("no reaction is taken by the take-off", async () => {
    const b = takeoffBoard();
    const flags = b.combat.getFlag("pf2e-dungeon-crawl", "reactionUsed");
    await getPendingAgentTurn(b.combat);
    await applyAgentDecision(b.combat, "npc", "fly:takeoff", "r");
    expect(flags).toEqual({});
  });
  it.each([
    ["2 actions", { actionsRemaining: 2 }],
    ["already airborne", { elevation: 10 }],
    ["no Powerful Dive entry", { withDive: false }],
    ["no legal dive path (target too large)", { pcSize: "huge" }],
    ["no fly Speed", { fly: null }],
  ])("not offered with %s", async (_n, over) => {
    expect(await ids(takeoffBoard(over))).not.toContain("fly:takeoff");
  });
});

describe("source wiring", () => {
  const src = (f) => readScriptText(new URL(`../scripts/${f}`, import.meta.url), "utf8");
  it("the decision apply dispatches the take-off posture to takeOff, ahead of the generic Stride", () => {
    const code = src("dungeon-combat.mjs");
    const at = code.indexOf('candidate.type === "stride" && candidate.posture === "takeoff"');
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(code.indexOf('} else if (candidate.type === "stride") {'));
    expect(code).toContain("await takeOff(combatant)");
    expect(code).toMatch(/takeoffFor\(combat, combatant, \{ actionsRemaining: turnState\.actionsRemaining, targets: rawOpponents \}\)/);
  });
  it("buildCandidateList is handed the take-off", () => {
    expect(src("dungeon-combat.mjs")).toMatch(/carrying: carriedNameFor\(combat, combatant, "land"\), \/\/ #1385\n\s+takeoff,/);
  });
});
