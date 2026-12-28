// #4113 Task 3: "Command the companion", the lord's-turn candidate for a united minion companion that has no combatant (Unified Stance's Quickened companion,
// "when Commanded, can use the extra action to Stride or Strike"; the Minion trait: "Your minion acts on your turn ... when you spend an action to issue it commands").
// Task 1 (static read of the Stride and Strike primitives, recorded in the PR): both ACCEPT the token stand-in; nothing throws, so the candidate ships.
// LIVE shapes (#4015/#4077): pair flag { actorId, tokenId } on both actors; the companion actor carries the Unified Stance effect, an `effect` item whose
// module flag `unifiedStanceCompanion` is { stanceItemId, lordActorId } and `restrictedQuickened` { restrictTo ["stride","strike"], recurring }; the companion token has
// no combatant; an unlinked token's actor.id is the base actor's.
import { describe, it, expect, vi } from "vitest";
import { COMMAND_COMPANION_KIND, commandCompanionCandidates, commandOfferFor, executeCommandCompanion } from "../scripts/command-companion.mjs";
import { buildCandidateList, applyCandidateToTurnState } from "../scripts/agent-candidates.mjs";
import { CANDIDATE_TYPE_CLASS } from "../scripts/form-state.mjs";
import { describeAgentAction } from "../scripts/agent-action-display.mjs";
import { UNITED_FLAG } from "../scripts/united-companions.mjs";
import { UNIFIED_STANCE_FLAG } from "../scripts/unified-stance.mjs";

const MODULE = "pf2e-dungeon-crawl";
const mkActor = (id, { flags = {}, items = [], hp = 20, type = "npc" } = {}) => {
  const f = { [MODULE]: { ...flags } };
  const actor = { id, name: id, type, flags: f, getFlag: (m, k) => f[m]?.[k], items, statuses: new Set(), system: { attributes: { hp: { value: hp } } } };
  Object.defineProperty(actor, "itemTypes", { get: () => ({ effect: actor.items.filter((i) => i.type === "effect") }) });
  return actor;
};
const stanceEffect = (lordActorId = "lord-actor", stanceItemId = "st1") => ({ id: "fx1", type: "effect", name: "Unified Stance (companion)", flags: { [MODULE]: { [UNIFIED_STANCE_FLAG]: { stanceItemId, lordActorId }, restrictedQuickened: { restrictTo: ["stride", "strike"], recurring: true } } } });
function world({ effect = true, hp = 20, pair = true, tokenId = "ct1", foe = true, commanded = [] } = {}) {
  const lordActor = mkActor("lord-actor", { type: "character", flags: { [UNITED_FLAG]: { actorId: "wolf-base", tokenId: "ct1" } } });
  const wolfActor = mkActor("wolf-base", { hp, items: effect ? [stanceEffect()] : [], flags: pair ? { [UNITED_FLAG]: { actorId: "lord-actor", tokenId: "lt1" } } : {} });
  const lordToken = { id: "lt1", name: "lord", x: 0, y: 0, width: 1, height: 1, actor: lordActor, parent: null, disposition: 1 };
  const wolfToken = { id: tokenId, name: "wolf", x: 100, y: 0, width: 1, height: 1, actor: wolfActor, parent: null, disposition: 1 };
  const foeToken = { id: "ft1", name: "goblin", x: 600, y: 0, width: 1, height: 1, actor: mkActor("gob"), disposition: -1 };
  const scene = { id: "s1", grid: { size: 100, distance: 5 }, tokens: [lordToken, wolfToken, foeToken] };
  [lordToken, wolfToken, foeToken].forEach((t) => { t.parent = scene; });
  const lord = { id: "lord", name: "lord", token: lordToken, tokenId: "lt1", actor: lordActor, isDefeated: false };
  const foeC = { id: "foe", token: foeToken, actor: foeToken.actor, isDefeated: false };
  const combat = { id: "c1", scene, combatants: [lord, foeC], round: 2 };
  lord.combat = combat;
  const nearestOpponent = vi.fn(() => (foe ? { combatant: foeC, distanceSquares: 5 } : null));
  return { lord, lordActor, wolfActor, wolfToken, combat, nearestOpponent, commanded };
}
const offer = (w, actionsRemaining = 2, turnState = { commanded: w.commanded }) => commandCompanionCandidates(w.lord, { actionsRemaining, turnState, nearestOpponent: w.nearestOpponent });

describe("#4113 Task 3: the Command the companion candidate", () => {
  it("is offered with the Unified Stance effect on a living united companion and a foe to Stride toward or Strike", () => {
    const out = offer(world());
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ type: COMMAND_COMPANION_KIND, cost: 1, companionTokenId: "ct1", minionIds: ["ct1"], label: "Command the companion" });
    expect(out[0].id).toBe("commandCompanion:ct1");
    expect(out[0].summary).toMatch(/Stride or Strike/);
  });
  it("is not offered without the effect, at 0 HP, without a pair, without a foe, with no action left, or once Commanded this turn", () => {
    expect(offer(world({ effect: false }))).toEqual([]);
    expect(offer(world({ hp: 0 }))).toEqual([]);
    expect(offer(world({ pair: false }))).toEqual([]);
    expect(offer(world({ foe: false }))).toEqual([]);
    expect(offer(world(), 0)).toEqual([]);
    expect(offer(world({ commanded: ["ct1"] }))).toEqual([]);
  });
  it("an effect keyed to another lord's actor is not this lord's", () => {
    const w = world();
    w.wolfActor.items = [stanceEffect("someone-else")];
    expect(offer(w)).toEqual([]);
  });
  it("the offer closure never throws and returns [] on a broken combatant", () => {
    expect(commandOfferFor(null)([], 2, {})).toEqual([]);
    expect(commandOfferFor({ actor: {} })([], 2, {})).toEqual([]);
  });
  it("two unlinked tokens of the wolf's base actor: only the recorded token is commanded", () => {
    const w = world();
    const twin = { ...w.wolfToken, id: "ct2", x: 300 };
    w.combat.scene.tokens.push(twin);
    expect(offer(w).map((c) => c.companionTokenId)).toEqual(["ct1"]);
  });
});

describe("#4113 Task 3: executing it", () => {
  const core = (over = {}) => ({ playMinionCommand: vi.fn(async () => ({ strikes: 1, moves: 0 })), ...over });
  it("runs the companion's single action through the stand-in: one Stride-or-Strike, performed", async () => {
    const w = world();
    const c = core();
    const cand = offer(w)[0];
    const r = await executeCommandCompanion(w.combat, w.lord, cand, c);
    expect(r).toMatchObject({ performed: true, attacks: 0, tone: "success" });
    expect(c.playMinionCommand).toHaveBeenCalledTimes(1);
    const [combat, standIn, opts] = c.playMinionCommand.mock.calls[0];
    expect(combat).toBe(w.combat);
    expect(standIn).toMatchObject({ id: "ct1", token: w.wolfToken, actor: w.wolfActor, tokenOnly: true, isDefeated: false });
    expect(opts).toMatchObject({ actions: 1 });
    expect(r.text).toMatch(/wolf/);
  });
  it("a stale pick (the effect gone, the companion dead, no longer united) does nothing and spends nothing", async () => {
    for (const make of [() => world({ effect: false }), () => world({ hp: 0 }), () => world({ pair: false })]) {
      const w = make();
      const c = core();
      const cand = { type: COMMAND_COMPANION_KIND, companionTokenId: "ct1", cost: 1 };
      expect(await executeCommandCompanion(w.combat, w.lord, cand, c)).toEqual({ performed: false });
      expect(c.playMinionCommand).not.toHaveBeenCalled();
    }
  });
  it("a pick naming a different token than the lord's companion is stale", async () => {
    const w = world();
    const c = core();
    expect(await executeCommandCompanion(w.combat, w.lord, { ...offer(w)[0], companionTokenId: "ct9" }, c)).toEqual({ performed: false });
    expect(c.playMinionCommand).not.toHaveBeenCalled();
  });
  it("a companion that somehow has a combatant of its own is not commanded through the stand-in", async () => {
    const w = world();
    w.combat.combatants.push({ id: "wc", tokenId: "ct1", token: w.wolfToken, actor: w.wolfActor, isDefeated: false });
    expect(offer(w)).toEqual([]);
  });
  it("a companion that neither moved nor struck is not a performed Command", async () => {
    const w = world();
    const r = await executeCommandCompanion(w.combat, w.lord, offer(w)[0], core({ playMinionCommand: vi.fn(async () => ({ strikes: 0, moves: 0 })) }));
    expect(r).toEqual({ performed: false });
  });
  it("never throws: a failing primitive is a not-performed Command", async () => {
    const w = world();
    const r = await executeCommandCompanion(w.combat, w.lord, offer(w)[0], core({ playMinionCommand: vi.fn(async () => { throw new Error("boom"); }) }));
    expect(r).toEqual({ performed: false });
  });
});

describe("#4113 Task 3: the wiring", () => {
  it("buildCandidateList takes the offer as a closure: before End turn; after the Command the companion is not offered again this turn", () => {
    const w = world();
    const offerFn = commandOfferFor(w.lord, { nearestOpponent: w.nearestOpponent });
    let turnState = { actionsRemaining: 3, mapIncrement: 0 };
    const list = buildCandidateList({ opponents: [], readyActions: [], turnState, commandOffer: offerFn });
    expect(list.map((c) => c.type)).toEqual([COMMAND_COMPANION_KIND, "endTurn"]);
    turnState = applyCandidateToTurnState(turnState, list[0]);
    expect(turnState.commanded).toEqual(["ct1"]);
    expect(turnState.actionsRemaining).toBe(2);
    const again = buildCandidateList({ opponents: [], readyActions: [], turnState, commandOffer: offerFn });
    expect(again.map((c) => c.type)).toEqual(["endTurn"]);
  });
  it("the candidate type is classed and described (the form restriction table and the action display know it)", () => {
    expect(CANDIDATE_TYPE_CLASS[COMMAND_COMPANION_KIND]).toBe("other");
    const cand = offer(world())[0];
    expect(JSON.stringify(describeAgentAction(cand))).toMatch(/Command/);
  });
});
