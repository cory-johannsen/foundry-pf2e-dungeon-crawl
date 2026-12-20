// #2968: the generic Escape through the REAL seams. A held creature takes its turn: the real turn builder (getPendingAgentTurn)
// offers `escapeGrab` for a recorded grab on an npc and on an AI-controlled character (not a player-owned one, not an unrecorded
// Restrained/Immobilized); the real decision path (applyAgentDecision) rolls it, frees the chosen holder, spends the action and
// raises the multiple attack penalty; a critical failure keeps it out of the next candidate list. The Combat flags are written
// with Foundry's merge semantics (a removed key goes out as `-=<id>: null`), conditions are a Collection of items with a `slug`.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { setEndedByTable } from "../scripts/npc-ended-by.mjs";
import { Collection, endedBoard, MODULE_ID } from "./helpers/ended-by-fixture.mjs";
import { FakeCollection, mergeFlag } from "./helpers/live-grab-combat.mjs";
import { computeHeldEscapeEntries } from "../scripts/combat-leaves-4.mjs";
import { applyCandidateToTurnState } from "../scripts/agent-candidates.mjs";
import { TYPE_RANK } from "../scripts/npc-summon-vocabulary.mjs";
import { publicActionLabel, describeAgentAction } from "../scripts/agent-action-display.mjs";

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ version: 1, entries: [] }) }));
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => setEndedByTable(null));
afterEach(() => { setEndedByTable(null); vi.restoreAllMocks(); });

const rolled = [];
const SKILL = (degree) => vi.fn(async (args) => {
  rolled.push(args);
  return { total: 20, degreeOfSuccess: { criticalFailure: 0, failure: 1, success: 2, criticalSuccess: 3 }[degree] };
});

/** `src` (the grabber, an npc, Athletics DC 22) holds "foe" (npc or character) with a Grabbed condition and a recorded grab. */
async function heldBoard({ type = "npc", owner = false, conditions = ["grabbed"], record = true, degree = "failure" } = {}) {
  rolled.length = 0;
  const s = endedBoard({ ability: "hair", live: true, foes: [{ id: "foe", gx: 1, type }] });
  const foe = s.byId("foe");
  const actor = foe.actor;
  actor.type = type;
  actor.hasPlayerOwner = owner;
  globalThis.game.pf2e = { Modifier: class { constructor(o) { Object.assign(this, o); } } };
  if (type === "character") actor.items = new Collection([]);
  actor.conditions = new FakeCollection(conditions.map((slug) => [`c-${slug}`, { id: `c-${slug}`, type: "condition", slug, value: 1, actor }]));
  actor.decreaseCondition = vi.fn(async (slug) => { for (const [k, c] of [...actor.conditions.entries()]) if (c.slug === slug) actor.conditions.delete(k); });
  actor.skills = { athletics: { mod: 9, roll: SKILL(degree) }, acrobatics: { mod: 2, roll: vi.fn() } };
  s.src.actor.type = "npc";
  s.src.actor.getStatistic = (slug) => (slug === "athletics" ? { mod: 12, dc: { value: 22 } } : null);
  s.src.actor.skills = { athletics: { mod: 12, dc: { value: 22 } } };
  const flags = s.combat.flags ?? {};
  const rawSet = s.combat.setFlag;
  s.combat.setFlag = async (m, k, v) => (["grabs", "escapeGrabBlocked"].includes(k)
    ? (flags[k] = v && typeof v === "object" ? mergeFlag(flags[k], v) : v, undefined)
    : rawSet(m, k, v));
  const rawGet = s.combat.getFlag;
  s.combat.getFlag = (m, k) => (["grabs", "escapeGrabBlocked"].includes(k) ? flags[k] : rawGet(m, k));
  if (record) flags.grabs = { src: { targets: [{ targetId: "foe", targetActorUuid: "Actor.foe", limb: "claw", round: 1, condition: conditions[0] }] } };
  await s.combat.setFlag(MODULE_ID, "agentTurnState", { combatantId: "foe", round: 1, turn: 1, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: [], counter: 2 });
  s.combat.combatant = foe;
  s.combat.turn = 1;
  s.flags = flags;
  return { s, foe, actor };
}
const offers = (p) => (p?.npcSummonVocabulary ?? []).filter((e) => e.type === "escapeGrab");
const choose = async (s, n, mapIncrement = 0) => {
  const pick = [{ type: "escapeGrab", slug: "escape-grab-src", rationale: "r" }];
  await s.combat.setFlag(MODULE_ID, "agentTurnState", { combatantId: "foe", round: 1, turn: 1, actionsRemaining: 3, mapIncrement, maneuverPicks: pick, counter: n });
  const id = (await api.getPendingAgentTurn(s.combat)).candidates.find((c) => c.type === "escapeGrab")?.id;
  expect(id, "the Escape is a decidable candidate").toBeTruthy();
  await api.applyAgentDecision(s.combat, "foe", id, "r");
};

describe.each([["npc"], ["character"]])("a %s held by a recorded grab", (type) => {
  it("is offered escapeGrab at the grabber's Athletics DC by the real turn builder", async () => {
    const { s } = await heldBoard({ type });
    const o = offers(await api.getPendingAgentTurn(s.combat));
    expect(o).toHaveLength(1);
    expect(o[0]).toMatchObject({ cost: 1, dc: 22, grabberId: "src" });
  });
  it("a success frees it, spends the action and counts toward MAP; a failure leaves the hold", async () => {
    const { s, actor } = await heldBoard({ type });
    await choose(s, 3);
    expect([...actor.conditions].map((c) => c.slug), "a failed Escape leaves Grabbed").toEqual(["grabbed"]);
    let ts = s.combat.getFlag(MODULE_ID, "agentTurnState");
    expect(ts.mapIncrement).toBe(1);
    expect(ts.actionsRemaining).toBe(2);
    actor.skills.athletics.roll = SKILL("success");
    await choose(s, 5, 1);
    expect(rolled.at(-1).modifiers.map((m) => m.modifier), "the second Escape takes -5").toEqual([-5]);
    expect([...actor.conditions]).toEqual([]);
    expect(s.flags.grabs).toEqual({});
    ts = s.combat.getFlag(MODULE_ID, "agentTurnState");
    expect(ts.mapIncrement).toBe(2);
  });
  it("a critical failure keeps escapeGrab out of the next candidate list this round", async () => {
    const { s } = await heldBoard({ type, degree: "criticalFailure" });
    await choose(s, 3);
    expect(s.flags.escapeGrabBlocked).toEqual({ foe: 1 });
    expect(offers(await api.getPendingAgentTurn(s.combat))).toEqual([]);
    s.combat.round = 2;
    expect(offers(await api.getPendingAgentTurn(s.combat))).toHaveLength(1);
  });
});

describe("the decision seam", () => {
  it("the candidate id carries the grabber, and the card names and describes it", async () => {
    const { s } = await heldBoard();
    await s.combat.setFlag(MODULE_ID, "agentTurnState", { combatantId: "foe", round: 1, turn: 1, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: [{ type: "escapeGrab", slug: "escape-grab-src", rationale: "r" }], counter: 3 });
    const cand = (await api.getPendingAgentTurn(s.combat)).candidates.find((c) => c.type === "escapeGrab");
    expect(cand.id).toBe("escapeGrab:src");
    expect(publicActionLabel(cand)).toBe(cand.name);
    const r = describeAgentAction(cand, { performed: true, text: "Fails to Escape.", tone: "neutral" });
    expect(r.result?.text).toBe("Fails to Escape.");
  });
  it("a candidate gone stale before it is decided spends nothing and rolls nothing", async () => {
    const { s, actor } = await heldBoard();
    const pick = [{ type: "escapeGrab", slug: "escape-grab-src", rationale: "r" }];
    await s.combat.setFlag(MODULE_ID, "agentTurnState", { combatantId: "foe", round: 1, turn: 1, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: pick, counter: 3 });
    const id = (await api.getPendingAgentTurn(s.combat)).candidates.find((c) => c.type === "escapeGrab").id;
    s.src.isDefeated = true; // the holder fell between the candidate list and the decision
    await api.applyAgentDecision(s.combat, "foe", id, "r");
    expect(actor.skills.athletics.roll).not.toHaveBeenCalled();
    expect(s.combat.getFlag(MODULE_ID, "agentTurnState").mapIncrement).toBe(0);
    expect(s.combat.getFlag(MODULE_ID, "agentTurnState").actionsRemaining).not.toBe(2);
  });
});

describe("who is not offered escapeGrab", () => {
  it("a player-owned character", async () => {
    const { s } = await heldBoard({ type: "character", owner: true });
    expect(offers(await api.getPendingAgentTurn(s.combat))).toEqual([]);
  });
  it.each([["restrained"], ["immobilized"], ["grabbed"]])("%s from an unknown source (no module record)", async (slug) => {
    const { s } = await heldBoard({ conditions: [slug], record: false });
    expect(offers(await api.getPendingAgentTurn(s.combat))).toEqual([]);
  });
  it("0 actions remaining", async () => {
    const { s, foe } = await heldBoard();
    expect(computeHeldEscapeEntries(s.combat, foe, 0)).toEqual([]);
    expect(computeHeldEscapeEntries(s.combat, foe, 1).some((e) => e.type === "escapeGrab")).toBe(true);
  });
});

describe("alongside the older Escape builders", () => {
  it("a creature in a mist and a grab gets both Escapes", async () => {
    const { s, foe } = await heldBoard();
    foe.token.getFlag = () => ({ zoneRegionId: "reg0", escapeDC: 20 });
    const types = computeHeldEscapeEntries(s.combat, foe, 3).map((e) => e.type);
    expect(types).toContain("escapeMist");
    expect(types).toContain("escapeGrab");
  });
});

describe("one critical failure bars every Escape that round, through the real decision path (#2968)", () => {
  const withMist = async (degree) => {
    const b = await heldBoard({ degree });
    b.foe.token.getFlag = () => ({ zoneRegionId: "reg0", escapeDC: 20 });
    return b;
  };
  const pickAndDecide = async (s, type, slug, n) => {
    await s.combat.setFlag(MODULE_ID, "agentTurnState", { combatantId: "foe", round: 1, turn: 1, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: [{ type, slug, rationale: "r" }], counter: n });
    const id = (await api.getPendingAgentTurn(s.combat)).candidates.find((c) => c.type === type)?.id;
    expect(id, `${type} is decidable`).toBeTruthy();
    await api.applyAgentDecision(s.combat, "foe", id, "r");
  };
  const types = async (s) => (await api.getPendingAgentTurn(s.combat)).npcSummonVocabulary.map((e) => e.type);
  it("a critical failure on the grab Escape hides the mist Escape (and the grab Escape)", async () => {
    const { s } = await withMist("criticalFailure");
    expect(await types(s)).toEqual(expect.arrayContaining(["escapeMist", "escapeGrab"]));
    await pickAndDecide(s, "escapeGrab", "escape-grab-src", 3);
    expect((await types(s)).filter((t) => t.startsWith("escape"))).toEqual([]);
    s.combat.round = 2;
    expect(await types(s)).toEqual(expect.arrayContaining(["escapeMist", "escapeGrab"]));
  });
  it("a critical failure on the mist Escape hides the grab Escape", async () => {
    const { s, actor } = await withMist("failure");
    actor.skills.athletics.roll = vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "criticalFailure" } } } }); });
    await pickAndDecide(s, "escapeMist", "escape-the-mist", 3);
    expect((await types(s)).filter((t) => t.startsWith("escape"))).toEqual([]);
  });
});

describe.each([["npc"], ["character"]])("a %s with an unarmed Strike rolls it for Escape (#2968)", (type) => {
  it("the best of unarmed, Acrobatics and Athletics: the unarmed Strike is rolled (with MAP at the second attack) when it is highest, the skill when not", async () => {
    const { s, actor } = await heldBoard({ type });
    const variantRoll = vi.fn(async () => ({ total: 30, dice: [{ faces: 20, results: [{ result: 10, active: true }] }] }));
    const claw = { type: "strike", slug: "claw", totalModifier: 20, modifiers: [], variants: [{ roll: variantRoll }],
      ...(type === "character" ? { weaponTraits: [{ name: "unarmed" }], item: { category: "unarmed" } } : { item: { category: "unarmed" } }) };
    actor.system.actions = [claw];
    await choose(s, 3);
    expect(variantRoll, "the unarmed Strike is rolled").toHaveBeenCalledTimes(1);
    expect(variantRoll.mock.calls[0][0]).toEqual({ createMessage: true, skipDialog: true });
    expect(actor.skills.athletics.roll).not.toHaveBeenCalled();
    expect([...actor.conditions], "30 vs DC 22 frees it").toEqual([]);
  });
  it("the skill is rolled when it beats the unarmed Strike, and the unarmed roll takes the MAP", async () => {
    const { s, actor } = await heldBoard({ type });
    const variantRoll = vi.fn(async () => ({ total: 10, dice: [{ faces: 20, results: [{ result: 5, active: true }] }] }));
    const weak = { type: "strike", slug: "fist", totalModifier: 2, modifiers: [], variants: [{ roll: variantRoll }], weaponTraits: [{ name: "unarmed" }], item: { category: "unarmed" } };
    actor.system.actions = [weak];
    await choose(s, 3);
    expect(variantRoll).not.toHaveBeenCalled();
    expect(actor.skills.athletics.roll).toHaveBeenCalled();
    actor.system.actions = [{ ...weak, totalModifier: 40 }];
    await choose(s, 5, 2);
    expect(variantRoll.mock.calls[0][0].modifiers.map((m) => m.modifier)).toEqual([-10]);
  });
});

describe("the turn-state and vocabulary seams", () => {
  it("escapeGrab spends one action, raises mapIncrement by 1 and marks an attack used", () => {
    const next = applyCandidateToTurnState({ actionsRemaining: 3, mapIncrement: 0 }, { type: "escapeGrab", cost: 1, attacks: 1 });
    expect(next).toMatchObject({ actionsRemaining: 2, mapIncrement: 1, attackActionUsed: true });
  });
  it("is ranked last in the vocabulary", () => {
    expect(TYPE_RANK.escapeGrab).toBe(15);
  });
});
