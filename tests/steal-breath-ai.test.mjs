import { describe, it, expect, beforeEach, vi } from "vitest";
import { getPendingAgentTurn, applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import {
  dropSpeechRestricted, isAuditory, isAuditoryCandidate, speechDropsCandidate, speechExecutionRefusal, STEAL_BREATH_FLAG,
} from "../scripts/steal-breath.mjs";
import { CANDIDATE_TYPE_CLASS } from "../scripts/form-state.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #1664: an AI creature that can't speak (Steal Breath) stops choosing auditory actions.
const MODULE = "pf2e-dungeon-crawl";

const marker = (restrictsSpeech = true, over = {}) => ({
  id: "sb1", type: "effect", isExpired: false,
  flags: { [MODULE]: { [STEAL_BREATH_FLAG]: { sourceTokenId: "k", restrictsSpeech } } },
  ...over,
});
const actorWith = (effects = []) => ({ itemTypes: { effect: effects } });
const item = (traits) => ({ id: "it", system: { traits: { value: traits } } });
const itemsById = (map) => (id) => map[id] ?? null;

describe("isAuditory / isAuditoryCandidate (#1664)", () => {
  it("reads the auditory trait from an item or a candidate's own trait list; no data is not auditory", () => {
    expect(isAuditory(item(["auditory", "emotion"]))).toBe(true);
    expect(isAuditory(item(["manipulate"]))).toBe(false);
    expect(isAuditory({ id: "x" })).toBe(false);
    expect(isAuditory(null)).toBe(false);
    expect(isAuditoryCandidate({ type: "npcAbility", traits: ["Auditory"] })).toBe(true);
    expect(isAuditoryCandidate({ type: "npcAbility", traits: [{ name: "auditory" }] })).toBe(true);
  });
  it("resolves a candidate's source item through itemId or the spell's spellId", () => {
    const itemOf = itemsById({ a1: item(["auditory"]), s1: item(["auditory"]), n1: item(["fire"]) });
    expect(isAuditoryCandidate({ type: "npcAbility", itemId: "a1" }, itemOf)).toBe(true);
    expect(isAuditoryCandidate({ type: "cast", spellId: "s1" }, itemOf)).toBe(true);
    expect(isAuditoryCandidate({ type: "cast", spellId: "n1" }, itemOf)).toBe(false);
    expect(isAuditoryCandidate({ type: "cast", spellId: "missing" }, itemOf)).toBe(false);
    expect(isAuditoryCandidate({ type: "strike" }, itemOf)).toBe(false);
  });
  it("Demoralize is auditory with no source item; other maneuvers are not", () => {
    expect(isAuditoryCandidate({ type: "maneuver", slug: "demoralize", targetId: "pc" })).toBe(true);
    expect(isAuditoryCandidate({ type: "maneuver", slug: "trip", targetId: "pc" })).toBe(false);
  });
  it("the filter is type-agnostic: every classified candidate type resolves its source item the same way", () => {
    const itemOf = itemsById({ a1: item(["auditory"]) });
    for (const type of Object.keys(CANDIDATE_TYPE_CLASS)) {
      if (type === "maneuver") continue;
      expect(isAuditoryCandidate({ type, itemId: "a1" }, itemOf), type).toBe(true);
      expect(isAuditoryCandidate({ type, spellId: "a1" }, itemOf), type).toBe(true);
      expect(isAuditoryCandidate({ type }, itemOf), type).toBe(false);
    }
  });
});

describe("dropSpeechRestricted / speechDropsCandidate (#1664)", () => {
  const itemOf = itemsById({ aud: item(["auditory"]), plain: item(["fire"]), blank: { id: "blank" } });
  const list = [
    { id: "ab-aud", type: "npcAbility", itemId: "aud" },
    { id: "ab-plain", type: "npcAbility", itemId: "plain" },
    { id: "sp-aud", type: "cast", spellId: "aud" },
    { id: "sp-plain", type: "cast", spellId: "plain" },
    { id: "ab-blank", type: "npcAbility", itemId: "blank" },
    { id: "ab-gone", type: "npcAbility", itemId: "gone" },
    { id: "strike", type: "strike" },
    { id: "stride", type: "stride" },
    { id: "end", type: "endTurn" },
  ];
  it("drops auditory actions and spells and keeps Strikes, moves, non-auditory items and items with no trait data", () => {
    const out = dropSpeechRestricted(list, actorWith([marker()]), itemOf);
    expect(out.map((c) => c.id)).toEqual(["ab-plain", "sp-plain", "ab-blank", "ab-gone", "strike", "stride", "end"]);
  });
  it("returns the very same list when there is no live restricting marker", () => {
    for (const actor of [actorWith([]), actorWith([marker(false)]), actorWith([marker(true, { isExpired: true })]), null]) {
      expect(dropSpeechRestricted(list, actor, itemOf)).toBe(list);
    }
  });
  it("speechDropsCandidate needs both the marker and an auditory candidate", () => {
    expect(speechDropsCandidate(actorWith([marker()]), list[0], itemOf)).toBe(true);
    expect(speechDropsCandidate(actorWith([marker()]), list[1], itemOf)).toBe(false);
    expect(speechDropsCandidate(actorWith([]), list[0], itemOf)).toBe(false);
  });
  it("the execution guard refuses a stale auditory candidate with the reason, and nothing else", () => {
    expect(speechExecutionRefusal(actorWith([marker()]), list[0], itemOf)).toBe("can't speak");
    expect(speechExecutionRefusal(actorWith([marker()]), list[1], itemOf)).toBeNull();
    expect(speechExecutionRefusal(actorWith([]), list[0], itemOf)).toBeNull();
  });
});

// The real candidate list and decision path (harness of dungeon-combat-form-restrictions.test.mjs).
// Demoralize is the auditory candidate an AI creature really has (a maneuver, no source item).
function wire(actor, flags = {}) {
  actor.getFlag = (_ns, k) => flags[k];
  actor.setFlag = vi.fn(async (_ns, k, v) => { flags[k] = v; });
  actor.unsetFlag = vi.fn(async (_ns, k) => { delete flags[k]; });
  actor.items = Object.assign([], { get: () => undefined });
  actor.deleteEmbeddedDocuments = vi.fn(async () => {});
}
function setup({ intimidation = true } = {}) {
  const npc = makeCombatant({ id: "npc", gx: 1, gy: 1, disposition: -1, actions: [] });
  wire(npc.actor);
  const weapon = makeWeapon({ id: "w-fist", slug: "fist" });
  weapon.actor = npc.actor;
  weapon.system = { ...(weapon.system ?? {}), range: null, traits: { value: [] } };
  npc.actor.system.actions = [makeStrike(weapon)];
  if (intimidation) npc.actor.skills = { ...(npc.actor.skills ?? {}), intimidation: { rank: 1, mod: 5 } };
  const pc = makeCombatant({ id: "pc", gx: 2, gy: 1, disposition: 1, type: "character" });
  const combat = makeCombat(npc, [pc], { picks: [{ type: "maneuver", slug: "demoralize", targetId: "pc" }], actionsRemaining: 3, width: 12 });
  combat.turns = [npc, pc];
  for (const c of [npc, pc]) c.parent = combat;
  return { npc, combat };
}
const isDemoralize = (c) => c.type === "maneuver" && c.slug === "demoralize";

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  globalThis.game.packs = { get: () => null };
});

describe("Steal Breath through the turn (#1664)", () => {
  it("Demoralize is offered normally, dropped while the marker lives (the Strike stays), and back when it is gone", async () => {
    const s = setup();
    const before = await getPendingAgentTurn(s.combat);
    expect(before.candidates.some(isDemoralize), "the fixture offers Demoralize").toBe(true);
    expect(before.candidates.some((c) => c.type === "strike")).toBe(true);

    s.npc.actor.itemTypes.effect = [marker()];
    const during = await getPendingAgentTurn(s.combat);
    expect(during.candidates.some(isDemoralize)).toBe(false);
    expect(during.candidates.some((c) => c.type === "strike")).toBe(true);
    expect(during.candidates.some((c) => c.type === "endTurn")).toBe(true);

    s.npc.actor.itemTypes.effect = [];
    expect((await getPendingAgentTurn(s.combat)).candidates.some(isDemoralize)).toBe(true);
  });

  it("a description-only marker (critical success) changes nothing", async () => {
    const s = setup();
    s.npc.actor.itemTypes.effect = [marker(false)];
    expect((await getPendingAgentTurn(s.combat)).candidates.some(isDemoralize)).toBe(true);
  });

  it("an expired marker changes nothing", async () => {
    const s = setup();
    s.npc.actor.itemTypes.effect = [marker(true, { isExpired: true })];
    expect((await getPendingAgentTurn(s.combat)).candidates.some(isDemoralize)).toBe(true);
  });

  it("a Demoralize chosen before the marker landed is not executed", async () => {
    const s = setup();
    const before = await getPendingAgentTurn(s.combat);
    const demoralize = before.candidates.find(isDemoralize);
    s.npc.actor.itemTypes.effect = [marker()];
    const roll = vi.fn();
    s.npc.actor.skills.intimidation.roll = roll;
    const out = await applyAgentDecision(s.combat, "npc", demoralize.id);
    expect(roll).not.toHaveBeenCalled();
    // The pending list is rebuilt for the decision, so the stale candidate is simply no longer there.
    expect(out).toBeNull();
  });
});
