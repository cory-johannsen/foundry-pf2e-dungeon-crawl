import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn, runFlyerFallAtEndOfTurn } from "../scripts/dungeon-combat.mjs";
import { takeOff, takeoffOffered, hoverPreferred } from "../scripts/flyer-takeoff.mjs";
import { FLEW_FLAG, hoverLandFor, executeHoverOrLand } from "../scripts/flyer-fall.mjs";
import { setDiveTable } from "../scripts/npc-powerful-dive.mjs";
import { setCarryTable } from "../scripts/npc-carry.mjs";
import { setGlideTable } from "../scripts/npc-glide.mjs";
import { extraActionPermits } from "../scripts/agent-candidates.mjs";
import { describeAgentAction, publicActionLabel } from "../scripts/agent-action-display.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { takeoffBoard, DIVE_TABLE, installDiveGlobals } from "./helpers/flyer-takeoff-board.mjs";

// #3256 Task 2: an airborne flyer that has not flown this turn is offered Hover (a reviewed, legal Powerful Dive is
// waiting) or Land (anything else); both are Fly actions (pf2e 8.7.2 actions/basic/fly), so neither falls at the end of
// the turn. The board is a LIVE-shaped wyvern (speeds.fly is the live object), airborne at 10 ft.
const MODULE = "pf2e-dungeon-crawl";
beforeEach(() => { installGlobals(); installDiveGlobals(); setDiveTable(DIVE_TABLE); setCarryTable([]); setGlideTable([]); });
afterEach(() => { setDiveTable(null); setCarryTable(null); setGlideTable(null); delete globalThis.fetch; vi.restoreAllMocks(); });

function board(over = {}) {
  const b = takeoffBoard({ elevation: 10, ...over });
  const store = {};
  b.carrier.actor.getFlag = (m, k) => store[`${m}.${k}`];
  b.carrier.actor.setFlag = vi.fn(async (m, k, v) => { store[`${m}.${k}`] = v; });
  b.carrier.actor.unsetFlag = vi.fn(async (m, k) => { delete store[`${m}.${k}`]; });
  b.store = store;
  b.carrier.combat = b.combat; // a live Combatant knows its combat (setMoverElevation reads it)
  return b;
}
const ids = async (b) => (await getPendingAgentTurn(b.combat)).candidates.map((c) => c.id);

describe("which of Hover and Land is offered", () => {
  it("an airborne flyer with a Powerful Dive that has a legal target and the actions for it hovers (and is not offered Land or a take-off)", async () => {
    const got = await ids(board());
    expect(got).toContain("fly:hover");
    expect(got).not.toContain("fly:land");
    expect(got).not.toContain("fly:takeoff");
  });
  it.each([
    ["no Powerful Dive entry", { withDive: false }],
    ["a dive but only 2 actions (Hover would leave too few)", { actionsRemaining: 2 }],
    ["a dive but no legal path to the target", { pcSize: "huge" }],
  ])("lands rather than hovers with %s", async (_n, over) => {
    const got = await ids(board(over));
    expect(got).toContain("fly:land");
    expect(got).not.toContain("fly:hover");
  });
  it.each([
    ["grounded", { elevation: 0 }],
    ["no fly Speed", { fly: null }],
  ])("neither is offered when %s", async (_n, over) => {
    const got = await ids(board(over));
    expect(got).not.toContain("fly:hover");
    expect(got).not.toContain("fly:land");
  });
  it("neither is offered once the creature has flown this turn", async () => {
    const b = board();
    b.store[`${MODULE}.${FLEW_FLAG}`] = { round: b.combat.round, turn: b.combat.turn };
    const got = await ids(b);
    expect(got).not.toContain("fly:hover");
    expect(got).not.toContain("fly:land");
  });
  it("nothing is offered at 0 actions", () => {
    const b = board();
    expect(hoverLandFor(b.combat, b.carrier, { actionsRemaining: 0, targets: [b.pc] }, { moverSpeedsOf: () => ({ fly: 60 }), hoverPreferred: () => false })).toBeNull();
  });
  it("a player character is never offered either", () => {
    const b = board();
    b.carrier.actor.type = "character";
    expect(hoverLandFor(b.combat, b.carrier, { actionsRemaining: 3, targets: [b.pc] }, { moverSpeedsOf: () => ({ fly: 60 }), hoverPreferred: () => false })).toBeNull();
  });
  it("hoverPreferred reads only: true with a legal dive and the actions, false without", () => {
    const b = board();
    expect(hoverPreferred(b.combat, b.carrier, { actionsRemaining: 3, targets: [b.pc] })).toBe(true);
    expect(hoverPreferred(b.combat, b.carrier, { actionsRemaining: 2, targets: [b.pc] })).toBe(false);
    expect(hoverPreferred(b.combat, b.carrier, { actionsRemaining: 3, targets: [] })).toBe(false);
  });
});

describe("executing Hover and Land", () => {
  it("Land writes elevation 0 with no damage, records the Fly, and the end-of-turn check then does nothing", async () => {
    const b = board({ withDive: false });
    await applyAgentDecision(b.combat, "npc", "fly:land", "r");
    expect(b.carrier.token.elevation).toBe(0);
    expect(b.carrier.actor.applyDamage).not.toHaveBeenCalled();
    expect(b.carrier.actor.setFlag).toHaveBeenCalledWith(MODULE, FLEW_FLAG, expect.objectContaining({ round: b.combat.round }));
    const got = await ids(b);
    expect(got).not.toContain("fly:land");
  });
  it("Hover leaves the creature at 10 ft, records the Fly, and it does not fall at the end of the turn", async () => {
    const b = board();
    await applyAgentDecision(b.combat, "npc", "fly:hover", "r");
    expect(b.carrier.token.elevation).toBe(10);
    expect(b.carrier.actor.setFlag).toHaveBeenCalled();
    await runFlyerFallAtEndOfTurn(b.carrier, b.combat);
    expect(b.carrier.token.elevation).toBe(10);
    expect(b.carrier.actor.applyDamage).not.toHaveBeenCalled();
  });
  it("an airborne flyer that took no Fly action falls at the end of its turn (5 bludgeoning, Prone)", async () => {
    const b = board();
    globalThis.CONFIG = { Dice: { rolls: [class DamageRoll { constructor(formula) { this.formula = formula; } async evaluate() { return this; } }] } };
    await runFlyerFallAtEndOfTurn(b.carrier, b.combat);
    expect(b.carrier.token.elevation).toBe(0);
    expect(b.carrier.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(b.carrier.actor.applyDamage.mock.calls[0][0].damage.formula).toBe("5[bludgeoning]");
    expect(b.carrier.actor.increaseCondition).toHaveBeenCalledWith("prone");
  });
  it("both re-read at execution: a creature already on the ground or one that already flew spends nothing", async () => {
    const b = board();
    const core = { moverSpeedsOf: () => ({ fly: 60 }) };
    b.carrier.token.elevation = 0;
    expect(await executeHoverOrLand(b.combat, b.carrier, { posture: "land" }, core)).toMatchObject({ performed: false });
    expect(b.carrier.actor.setFlag).not.toHaveBeenCalled();
    b.carrier.token.elevation = 10;
    b.store[`${MODULE}.${FLEW_FLAG}`] = { round: b.combat.round, turn: b.combat.turn };
    expect(await executeHoverOrLand(b.combat, b.carrier, { posture: "hover" }, core)).toMatchObject({ performed: false });
    expect(b.carrier.token.elevation).toBe(10);
  });
  it("a failed land write is not a performed Land", async () => {
    const b = board();
    b.carrier.token.update = vi.fn(async () => { throw new Error("denied"); });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await executeHoverOrLand(b.combat, b.carrier, { posture: "land" }, { moverSpeedsOf: () => ({ fly: 60 }) })).toMatchObject({ performed: false });
    expect(b.carrier.actor.setFlag).not.toHaveBeenCalled();
  });
  it("the take-off itself is a Fly action: it records the Fly, so a creature that takes off and does nothing more does not fall", async () => {
    const b = board({ elevation: 0 });
    await takeOff(b.carrier);
    expect(b.carrier.token.elevation).toBe(10);
    expect(b.carrier.actor.setFlag).toHaveBeenCalledWith(MODULE, FLEW_FLAG, expect.any(Object));
    await runFlyerFallAtEndOfTurn(b.carrier, b.combat);
    expect(b.carrier.token.elevation).toBe(10);
  });
});

describe("who counts as player-controlled (the real core bag)", () => {
  const party = (b) => { globalThis.game.actors = { party: { members: [{ id: b.carrier.actor.id }] } }; };
  it("a party flyer nobody has handed to the AI is only whispered about: no fall, no damage, no write", async () => {
    const b = board();
    party(b);
    const whisper = vi.spyOn(globalThis.ChatMessage ?? (globalThis.ChatMessage = { create: async () => {}, getWhisperRecipients: () => [] }), "create").mockResolvedValue({});
    await runFlyerFallAtEndOfTurn(b.carrier, b.combat);
    expect(b.carrier.token.elevation).toBe(10);
    expect(b.carrier.actor.applyDamage).not.toHaveBeenCalled();
    expect(whisper).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(whisper.mock.calls[0][0])).toMatch(/airborne at the end of its turn/);
  });
  it("a party flyer the GM handed to the AI (the party AI mark) falls like any NPC", async () => {
    const b = board();
    party(b);
    const getFlag = b.carrier.getFlag;
    b.carrier.getFlag = (m, k) => (k === "partyAiControlled" ? true : getFlag?.(m, k));
    globalThis.CONFIG = { Dice: { rolls: [class DamageRoll { constructor(formula) { this.formula = formula; } async evaluate() { return this; } }] } };
    await runFlyerFallAtEndOfTurn(b.carrier, b.combat);
    expect(b.carrier.token.elevation).toBe(0);
    expect(b.carrier.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
});

describe("the candidates in the display and the extra-action rules", () => {
  it.each([["hover", "Hover", "hovers in place (Fly 0 feet)"], ["land", "Land", "lands (Fly to the ground, no fall damage)"]])("%s reads as %s", (posture, label, text) => {
    const candidate = { id: `fly:${posture}`, type: "stride", posture, targetId: null, cost: 1 };
    expect(publicActionLabel(candidate)).toBe(label);
    expect(describeAgentAction(candidate, { performed: true, text })).toMatchObject({ result: { text } });
    expect(extraActionPermits({ restrictTo: ["stride"] }, candidate)).toBe(false); // a Fly is not a Stride
  });
});

describe("the 2-action floor for the take-off", () => {
  it("a take-off is never offered with fewer than 2 actions, whatever the dive costs", () => {
    const all = { grounded: true, hasFlySpeed: true, hasDiveEntry: true, diveLegalFromAir: true, unhindered: true };
    expect(takeoffOffered({ ...all, actionsRemaining: 1, diveActions: 0 })).toBe(false);
    expect(takeoffOffered({ ...all, actionsRemaining: 2, diveActions: 1 })).toBe(true);
    expect(takeoffOffered({ ...all, actionsRemaining: 3, diveActions: 2 })).toBe(true);
  });
});

describe("wiring", () => {
  it("module.mjs runs the flyer fall in the pf2e.endTurn hook, after the Glide fall", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    const hook = src.slice(src.indexOf('Hooks.on("pf2e.endTurn"'));
    expect(hook.indexOf("runGlideFallAtEndOfTurn(combatant")).toBeGreaterThan(0);
    expect(hook.indexOf("runFlyerFallAtEndOfTurn(combatant, encounter ?? combatant?.combat);")).toBeGreaterThan(hook.indexOf("runGlideFallAtEndOfTurn(combatant"));
  });
});
