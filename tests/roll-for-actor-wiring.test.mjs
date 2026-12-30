/**
 * #2863 Task 7: the wiring check. The two real entry points the plan names, `rollSkillAgainstDc` and `rollSaveWithReactions`, are driven
 * with a PLAYER-owned actor whose owner is online and opted in, and with an AI actor. The player's actor emits exactly one
 * `statisticRollRequest` addressed to that user (and the relayed roll is what the caller uses, its outcome read by the player's own card id);
 * the AI actor emits nothing and rolls locally with the same arguments. This fails while the helper, the opt-in state or the socket reply
 * handler is missing, and while a migrated site rolls the statistic directly.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { rollSkillAgainstDc } from "../scripts/combat-primitives.mjs";
import { rollSaveWithReactions } from "../scripts/dungeon-combat.mjs";
import { setPhysicalDiceState, resetPhysicalDiceForTests, pendingPhysicalRolls, overridePendingRoll } from "../scripts/roll-for-actor.mjs";
import { handleStatisticReply } from "../scripts/roll-statistic-for-actor.mjs";

const G = 100;
const PLAYER = { id: "u-fighter", name: "Fighter", active: true, isGM: false };
const GM = { id: "u-gm", name: "GM", active: true, isGM: true };
const outcomes = ["criticalFailure", "failure", "success", "criticalSuccess"];

let emitted, cards;
const stat = (outcome = "failure") => ({
  roll: vi.fn(async () => {
    cards.push({ flags: { pf2e: { context: { outcome } } } }); // a local roll leaves its card as the newest message
    return { total: 9, degreeOfSuccess: outcomes.indexOf(outcome), dice: [] };
  }),
});
const mkActor = (ownership, over = {}) => ({
  type: "character", size: "med", name: "Seraph", id: "seraph", uuid: "Actor.seraph", ownership,
  system: { attributes: { hp: { value: 10 } }, traits: { size: { value: "med" } } }, items: [],
  applyDamage: vi.fn(async () => {}), createEmbeddedDocuments: vi.fn(async () => []),
  saves: { reflex: stat() }, skills: { athletics: stat("success") },
  ...over,
});
const playerActor = (over) => mkActor({ [PLAYER.id]: 3, [GM.id]: 3 }, over);
const aiActor = (over) => mkActor({ [GM.id]: 3 }, { type: "npc", uuid: "Actor.goblin", ...over });
const tok = (id, gx, a) => ({ id, x: gx * G, y: 0, width: 1, height: 1, actor: a, getFlag: () => undefined });
function scene(targetActor) {
  const caster = { id: "cas", isDefeated: false, token: tok("tcas", 0, { type: "npc", system: {}, items: [] }), name: "Caster" };
  caster.actor = Object.assign(caster.token.actor, { name: "Caster" });
  const target = { id: "tgt", isDefeated: false, token: tok("ttgt", 4, targetActor), actor: targetActor, name: "Target" };
  const combat = { combatants: [caster, target], scene: { id: "s", grid: { size: G, distance: 5 }, tokens: [caster.token, target.token], walls: { contents: [] } }, getFlag: () => undefined };
  caster.combat = combat;
  return { combat, caster, target };
}
const sentRequest = async () => { await vi.waitFor(() => expect(emitted.filter((m) => m.type === "statisticRollRequest")).toHaveLength(1)); return emitted.find((m) => m.type === "statisticRollRequest"); };
const answer = (id, over = {}) => handleStatisticReply({ type: "statisticRollResponse", id, userId: PLAYER.id, result: { total: 21, degreeOfSuccess: 3, natural: 18, messageId: "card1", ...over } });

beforeEach(() => {
  resetPhysicalDiceForTests();
  emitted = [];
  cards = [];
  globalThis.foundry = { utils: { escapeHTML: (s) => s, randomID: () => "rid1" } };
  globalThis.game = {
    i18n: { format: (k) => k },
    user: { id: GM.id, isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: [GM, PLAYER],
    socket: { emit: (_c, m) => emitted.push(m), on: vi.fn() },
    settings: { get: (_scope, key) => (key === "agentUserId" ? "" : 60) },
    messages: { get contents() { return cards; }, get: (id) => (id === "card1" ? { flags: { pf2e: { context: { outcome: "criticalSuccess" } } } } : undefined) },
    modules: { get: () => ({ version: "0" }) },
    packs: { get: () => undefined },
  };
  globalThis.ChatMessage = { create: async () => {}, getWhisperRecipients: () => [], getSpeaker: () => ({}) };
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.CONFIG = { PF2E: { actionTraits: {} }, Dice: { rolls: [] } };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  setPhysicalDiceState(PLAYER.id, true);
});
afterEach(() => { resetPhysicalDiceForTests(); vi.restoreAllMocks(); });

describe("rollSaveWithReactions", () => {
  it("a player's save emits one statisticRollRequest for the owner; the outcome is the player's own card's, not the newest message", async () => {
    const targetActor = playerActor();
    const { combat, caster, target } = scene(targetActor);
    cards.push({ flags: { pf2e: { context: { outcome: "failure" } } } }); // someone else's newer message
    const done = rollSaveWithReactions(combat, caster, target, "reflex", 20);
    const req = await sentRequest();
    expect(req).toMatchObject({ userId: PLAYER.id, actorUuid: "Actor.seraph", statistic: "save:reflex", dc: 20, moduleRolled: false });
    expect(pendingPhysicalRolls()).toHaveLength(1);
    answer(req.id);
    expect(await done).toBe("criticalSuccess");
    expect(targetActor.saves.reflex.roll).not.toHaveBeenCalled();
  });
  it("an AI actor's save sends nothing and rolls locally with the same arguments", async () => {
    const targetActor = aiActor();
    const { combat, caster, target } = scene(targetActor);
    expect(await rollSaveWithReactions(combat, caster, target, "reflex", 20)).toBe("failure");
    expect(emitted.filter((m) => m.type === "statisticRollRequest")).toEqual([]);
    expect(targetActor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(targetActor.saves.reflex.roll).toHaveBeenCalledWith({ dc: { value: 20 }, createMessage: true });
  });
  it("the GM Override resolves a pending save digitally, once", async () => {
    const targetActor = playerActor();
    const { combat, caster, target } = scene(targetActor);
    const done = rollSaveWithReactions(combat, caster, target, "reflex", 20);
    const req = await sentRequest();
    expect(overridePendingRoll(req.id)).toBe(true);
    expect(await done).toBe("failure");
    expect(targetActor.saves.reflex.roll).toHaveBeenCalledTimes(1);
  });
});

describe("rollSkillAgainstDc", () => {
  it("a player's skill check emits one statisticRollRequest and uses the relayed degree and total", async () => {
    const actor = playerActor();
    const done = rollSkillAgainstDc(actor, "athletics", 18);
    const req = await sentRequest();
    expect(req).toMatchObject({ userId: PLAYER.id, statistic: "skill:athletics", dc: 18 });
    answer(req.id, { degreeOfSuccess: 2, total: 19 });
    expect(await done).toEqual({ degree: "success", total: 19 });
    expect(actor.skills.athletics.roll).not.toHaveBeenCalled();
  });
  it("an AI actor's skill check sends nothing and rolls locally", async () => {
    const actor = aiActor();
    expect(await rollSkillAgainstDc(actor, "athletics", 18)).toEqual({ degree: "success", total: 9 });
    expect(emitted).toEqual([]);
    expect(actor.skills.athletics.roll).toHaveBeenCalledWith({ dc: { value: 18 }, createMessage: true });
  });
  it("an owner who has not opted in rolls locally", async () => {
    setPhysicalDiceState(PLAYER.id, false);
    const actor = playerActor();
    await rollSkillAgainstDc(actor, "athletics", 18);
    expect(emitted).toEqual([]);
    expect(actor.skills.athletics.roll).toHaveBeenCalledTimes(1);
  });
});
