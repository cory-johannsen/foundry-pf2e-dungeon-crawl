// #3161: every Escape has the attack trait (pf2e actions/basic/escape: "this action still has the attack trait"), so the five older Escapes
// (mist, rune, web incl. the ended-by Hair Snare, swallow, attach) take the multiple attack penalty on their roll (the unarmed Strike roll
// too) and add one to the next attack's penalty, exactly as escapeGrab does (#2968). Through the REAL path: getPendingAgentTurn offers the
// candidate, applyAgentDecision rolls it. Each hold is built from its real marker/record; plain and live shapes (Set traits, Collection
// combatants and conditions) and an npc and a character-type creature where the type may Escape.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { setEndedByTable } from "../scripts/npc-ended-by.mjs";
import { Collection, endedBoard, MODULE_ID } from "./helpers/ended-by-fixture.mjs";
import { FakeCollection, mergeFlag } from "./helpers/live-grab-combat.mjs";
import { applyCandidateToTurnState } from "../scripts/agent-candidates.mjs";
import { ESCAPE_CANDIDATE_TYPES } from "../scripts/escape-block.mjs";
import { executeEscapeMist, executeEscapeRune } from "../scripts/area-move.mjs";
import { executeEscapeWeb } from "../scripts/flash-web.mjs";

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ version: 1, entries: [] }) }));
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => setEndedByTable(null));
afterEach(() => { setEndedByTable(null); vi.restoreAllMocks(); });

const rolled = [];
const KEYS = ["grabs", "escapeGrabBlocked", "swallows", "attachRecord"];
const HOLDS = {
  mist: { type: "escapeMist", slug: "escape-the-mist", types: ["npc", "character"] },
  rune: { type: "escapeRune", slug: "escape-the-rune", types: ["npc", "character"] },
  web: { type: "escapeWeb", slug: "escape-the-web", types: ["npc", "character"] },
  swallow: { type: "escapeSwallow", slug: "escape-the-swallower", types: ["npc"] },
  attach: { type: "escapeAttach", slug: "escape-attach-src", types: ["npc"] },
};

/** `foe` is held by `kind`; its Athletics (mod 9) is its best skill and always fails, so the hold stays. */
async function board(kind, { type = "npc", live = true } = {}) {
  rolled.length = 0;
  const s = endedBoard({ ability: "hair", live, foes: [{ id: "foe", gx: 1, type }] });
  const foe = s.byId("foe");
  const actor = foe.actor;
  actor.type = type;
  actor.hasPlayerOwner = false;
  globalThis.game.pf2e = { Modifier: class { constructor(o) { Object.assign(this, o); } } };
  if (type === "character") actor.items = new Collection([]);
  actor.conditions = new FakeCollection();
  actor.skills = {
    athletics: { mod: 9, roll: vi.fn(async (args) => { rolled.push(args); globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } } }); return { total: 5, degreeOfSuccess: 1 }; }) },
    acrobatics: { mod: 2, roll: vi.fn() },
  };
  s.src.actor.type = "npc";
  s.src.actor.skills = { athletics: { mod: 12, dc: { value: 22 } } };
  const flags = s.combat.flags ?? {};
  const rawSet = s.combat.setFlag;
  s.combat.setFlag = async (m, k, v) => (KEYS.includes(k) ? (flags[k] = v && typeof v === "object" ? mergeFlag(flags[k], v) : v, undefined) : rawSet(m, k, v));
  const rawGet = s.combat.getFlag;
  s.combat.getFlag = (m, k) => (KEYS.includes(k) ? flags[k] : rawGet(m, k));
  if (kind === "mist" || kind === "rune") foe.token.getFlag = () => ({ zoneRegionId: "reg0", escapeDC: 20 });
  if (kind === "web") actor.itemTypes.effect = [{ id: "web1", type: "effect", isExpired: false, flags: { [MODULE_ID]: { agentSelfEffect: true, flashWeb: { sourceTokenId: "t", lockedCondition: "sickened", escapeDc: 20 } } } }];
  if (kind === "swallow") flags.swallows = { foe: { swallowerId: "src", escapeDc: 20 } };
  if (kind === "attach") flags.attachRecord = { src: { attackerId: "src", hostId: "foe", hostActorUuid: actor.uuid, limb: null, escapeDc: 20, drained: false, round: 1, bleedOnEnd: true, offGuard: "attacker" } };
  await s.combat.setFlag(MODULE_ID, "agentTurnState", { combatantId: "foe", round: 1, turn: 1, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: [], counter: 2 });
  s.combat.combatant = foe;
  s.combat.turn = 1;
  s.flags = flags;
  return { s, foe, actor };
}

let counter = 10;
const decide = async (s, kind, mapIncrement) => {
  const { type, slug } = HOLDS[kind];
  await s.combat.setFlag(MODULE_ID, "agentTurnState", { combatantId: "foe", round: 1, turn: 1, actionsRemaining: 3, mapIncrement, maneuverPicks: [{ type, slug, rationale: "r" }], counter: (counter += 2) });
  const id = (await api.getPendingAgentTurn(s.combat)).candidates.find((c) => c.type === type)?.id;
  expect(id, `${type} is a decidable candidate`).toBeTruthy();
  await api.applyAgentDecision(s.combat, "foe", id, "r");
  return s.combat.getFlag(MODULE_ID, "agentTurnState");
};
const penalties = () => (rolled.at(-1)?.modifiers ?? []).map((m) => m.modifier);

describe.each(Object.keys(HOLDS))("Escape from %s takes and adds the multiple attack penalty", (kind) => {
  describe.each(HOLDS[kind].types.flatMap((t) => [[t, true], [t, false]]))("a %s (live shape %s)", (type, live) => {
    it("rolls with no penalty at the first attack, -5 at the second, -10 at the third", async () => {
      const { s } = await board(kind, { type, live });
      await decide(s, kind, 0);
      expect(rolled, "the check was rolled").toHaveLength(1);
      expect(penalties(), "no MAP at the first attack").toEqual([]);
      await decide(s, kind, 1);
      expect(penalties()).toEqual([-5]);
      await decide(s, kind, 2);
      expect(penalties()).toEqual([-10]);
    });
    it("spends one action, adds one to the next attack's penalty and marks an attack used", async () => {
      const { s } = await board(kind, { type, live });
      const ts = await decide(s, kind, 1);
      expect(ts).toMatchObject({ mapIncrement: 2, actionsRemaining: 2, attackActionUsed: true });
      expect((await decide(s, kind, 0)).mapIncrement).toBe(1);
    });
  });
  it("its unarmed Strike roll takes the penalty too", async () => {
    const { s, actor } = await board(kind);
    const variantRoll = vi.fn(async () => ({ total: 10, dice: [{ faces: 20, results: [{ result: 5, active: true }] }] }));
    actor.system.actions = [{ type: "strike", slug: "fist", totalModifier: 40, modifiers: [], variants: [{ roll: variantRoll }], weaponTraits: [{ name: "unarmed" }], item: { category: "unarmed" } }];
    await decide(s, kind, 1);
    expect(variantRoll).toHaveBeenCalledTimes(1);
    expect(variantRoll.mock.calls[0][0].modifiers.map((m) => m.modifier)).toEqual([-5]);
    expect(actor.skills.athletics.roll).not.toHaveBeenCalled();
  });
});

describe("the executors", () => {
  const marker = { escapeDC: 20 };
  const rolls = [];
  const deps = (degree) => ({ markerOf: () => marker, free: vi.fn(), rollSkill: vi.fn(async (...a) => { rolls.push(a); return degree; }) });
  const who = { name: "foe", actor: { skills: { athletics: { mod: 9 } } } };
  it.each([["mist", executeEscapeMist], ["rune", executeEscapeRune], ["web", executeEscapeWeb]])("%s: the roll gets the penalty of mapIncrement and the result counts one attack on every performed path", async (_n, run) => {
    for (const degree of ["criticalSuccess", "success", "failure", "criticalFailure", null]) {
      rolls.length = 0;
      const r = await run(who, deps(degree), { mapIncrement: 2 });
      expect(r.performed).toBe(true);
      expect(r.attacks, `${degree}: one attack`).toBe(1);
      expect(rolls[0][3].map((m) => m.modifier)).toEqual([-10]);
    }
    expect((await run({ ...who, actor: { skills: {} } }, deps("success"), { mapIncrement: 1 })).attacks, "no skill to roll: the action was still taken").toBe(1);
    rolls.length = 0;
    await run(who, deps("failure"));
    expect(rolls[0], "no mapIncrement: the roll is called as before, with no modifiers").toHaveLength(3);
  });
  it("a stale hold performs nothing and counts nothing", async () => {
    const r = await executeEscapeMist(who, { markerOf: () => null }, { mapIncrement: 1 });
    expect(r).toEqual({ performed: false });
  });
});

describe("applyCandidateToTurnState", () => {
  it.each([...ESCAPE_CANDIDATE_TYPES])("%s adds one to mapIncrement, spends its action and marks an attack used", (type) => {
    expect(applyCandidateToTurnState({ actionsRemaining: 3, mapIncrement: 0 }, { type, cost: 1 })).toMatchObject({ actionsRemaining: 2, mapIncrement: 1, attackActionUsed: true });
    expect(applyCandidateToTurnState({ actionsRemaining: 3, mapIncrement: 2 }, { type, cost: 1 }).mapIncrement).toBe(3);
  });
  it("the ended-by Interact is not an Escape: no MAP", () => {
    expect(applyCandidateToTurnState({ actionsRemaining: 3, mapIncrement: 0 }, { type: "endedByInteract", cost: 1 }).mapIncrement).toBe(0);
  });
});
