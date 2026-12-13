// #2213 (owner decision, option 2): Diabolic Impalement has the attack trait, so its Athletics check takes the multiple attack
// penalty from the actor's current mapIncrement and the impalement counts toward later MAP. Through the REAL entries: the
// vocabulary (computeNpcSelfEntries, getPendingAgentTurn), the dispatch (executeNpcSelfCandidate) and the funnel (applyAgentDecision).
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { computeNpcSelfEntries, executeNpcSelfCandidate, getPendingAgentTurn, applyAgentDecision, rollSkillAgainstDc } from "../scripts/dungeon-combat.mjs";
import { applyCandidateToTurnState, buildNpcSelfVocabulary, buildNpcSelfCandidates } from "../scripts/agent-candidates.mjs";
import { setCarryTable } from "../scripts/npc-carry.mjs";
import { MODULE, installWorld, world, pick } from "./helpers/diabolic-impalement-world.mjs";

class Modifier {
  constructor(data) { Object.assign(this, data); }
}
beforeEach(() => {
  installWorld();
  globalThis.game.pf2e = { Modifier };
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  setCarryTable(null);
  vi.restoreAllMocks();
});

const SHAPES = [
  { name: "plain (Array conditions, list record)", live: false, recordForm: "list" },
  { name: "live-shaped (Collection conditions, old flat record)", live: true, recordForm: "flat" },
];
const rollArg = (board) => board.dragon.actor.skills.athletics.roll.mock.calls[0][0];

describe.each(SHAPES)("the Athletics check takes the MAP: $name", ({ live, recordForm }) => {
  it.each([[0, null], [1, -5], [2, -10], [3, -10]])("mapIncrement %i rolls with the multiple attack penalty %s", async (inc, value) => {
    const board = await world({ live, recordForm });
    board.flags.agentTurnState.mapIncrement = inc;
    const result = await executeNpcSelfCandidate(board.combat, board.dragon, pick("pc"));
    expect(result).toMatchObject({ performed: true });
    const arg = rollArg(board);
    expect(arg.dc).toEqual({ value: 30 }); // the victim's Fortitude DC (makeVictim default)
    if (value === null) expect(arg.modifiers).toBeUndefined();
    else {
      expect(arg.modifiers).toHaveLength(1);
      expect(arg.modifiers[0]).toBeInstanceOf(Modifier);
      expect(arg.modifiers[0]).toMatchObject({ slug: "multiple-attack-penalty", modifier: value, type: "untyped" });
    }
  });
});

describe.each(SHAPES)("the impalement counts toward later MAP: $name", ({ live, recordForm }) => {
  it("the real vocabulary entry reports one attack, offered and picked through getPendingAgentTurn", async () => {
    const board = await world({ live, recordForm, picks: [{ type: "npcSelf", slug: "diabolic-impalement", targetId: "pc" }] });
    const entries = (await computeNpcSelfEntries(board.combat, board.dragon, 3)).filter((e) => e.family === "diabolicImpalement");
    expect(entries).toHaveLength(1);
    expect(entries[0].attacks).toBe(1);
    const pending = await getPendingAgentTurn(board.combat);
    expect(pending.candidates.map((c) => c.id)).toContain("npcSelf:di1:pc");
  });

  it("the executor reports one attack, and applyCandidateToTurnState on the applied candidate raises mapIncrement by one", async () => {
    const board = await world({ live, recordForm });
    const entries = await computeNpcSelfEntries(board.combat, board.dragon, 3);
    const vocabulary = buildNpcSelfVocabulary({ npcSelfEntries: entries, turnState: null });
    const [candidate] = buildNpcSelfCandidates({ npcSelfVocabulary: vocabulary, picks: [{ type: "npcSelf", slug: "diabolic-impalement", targetId: "pc" }] });
    const result = await executeNpcSelfCandidate(board.combat, board.dragon, candidate);
    expect(result.attacks).toBe(1);
    const applied = { ...candidate, attacks: result.attacks }; // what the funnel does for an npcSelf result with attacks
    expect(applyCandidateToTurnState({ actionsRemaining: 3, mapIncrement: 0 }, applied)).toMatchObject({ actionsRemaining: 2, mapIncrement: 1 });
    expect(applyCandidateToTurnState({ actionsRemaining: 3, mapIncrement: 1 }, applied).mapIncrement).toBe(2);
  });

  it("applyAgentDecision stores the incremented mapIncrement, and the next impalement-free attack sees it", async () => {
    const board = await world({ live, recordForm, picks: [{ type: "npcSelf", slug: "diabolic-impalement", targetId: "pc" }] });
    board.flags.agentTurnState.mapIncrement = 1;
    await applyAgentDecision(board.combat, "dragon", "npcSelf:di1:pc", "impale it");
    expect(rollArg(board).modifiers[0]).toMatchObject({ modifier: -5 });
    expect(board.combat.getFlag(MODULE, "agentTurnState")).toMatchObject({ mapIncrement: 2, actionsRemaining: 2 });
  });
});

describe("rollSkillAgainstDc modifiers parameter", () => {
  const actor = (roll) => ({ skills: { athletics: { roll } } });
  it("forwards modifiers to the statistic roll", async () => {
    const roll = vi.fn(async () => ({ degreeOfSuccess: 2, total: 20 }));
    const m = new Modifier({ slug: "x", modifier: -5 });
    await rollSkillAgainstDc(actor(roll), "athletics", 20, { modifiers: [m] });
    expect(roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 20 }, modifiers: [m] }));
  });
  it("leaves other callers unchanged: no modifiers key without the option or with an empty list", async () => {
    const roll = vi.fn(async () => ({ degreeOfSuccess: 2, total: 20 }));
    await rollSkillAgainstDc(actor(roll), "athletics", 20);
    await rollSkillAgainstDc(actor(roll), "athletics", 20, { modifiers: [] });
    await rollSkillAgainstDc(actor(roll), "athletics", 20, { createMessage: false });
    expect(roll.mock.calls[0][0]).toEqual({ dc: { value: 20 }, createMessage: true });
    expect(roll.mock.calls[1][0]).toEqual({ dc: { value: 20 }, createMessage: true });
    expect(roll.mock.calls[2][0]).toEqual({ dc: { value: 20 }, createMessage: false });
  });
});
