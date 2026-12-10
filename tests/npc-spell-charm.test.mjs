import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  charmCandidates,
  charmMarkersOf,
  endCharmOnHostileAction,
  resetSpellMessages,
  counteractSpellMarkers,
  charmReminder,
} from "../scripts/npc-spell-outcome.mjs";
import { onCombatantTurnStart, restrictCandidates } from "../scripts/save-outcome-hooks.mjs";

// #1105 Task 4: Charm's hostile-action restriction on AI targets, how it ends,
// counteract removal and the player reminder. Real Charm text: "It can't use
// hostile actions against you" / "If you use hostile actions against the
// target, the spell ends" -- the charmer's own actions only.
const MODULE = "pf2e-dungeon-crawl";

const charmState = (over = {}) => ({
  kind: "hostileActionBlock",
  sourceActorUuid: "Actor.draxieA",
  sourceTokenId: "tokDraxie",
  sourceTokenUuid: "Scene.s1.Token.tokDraxie",
  endsOn: "hostileActionBySource",
  spell: "charm",
  via: "reviewed",
  rank: 1,
  counteractDC: 17,
  counteractRank: 1,
  counteractLevel: 1,
  ...over,
});
const effect = (id, saveOutcome, name = "Charm: no hostile actions against Draxie") => ({
  id,
  name,
  type: "effect",
  flags: { [MODULE]: { agentSelfEffect: true, saveOutcome } },
});
const actorWith = (effects, over = {}) => ({
  name: "Goblin",
  type: "npc",
  uuid: "Actor.goblinA",
  itemTypes: { effect: effects },
  deleteEmbeddedDocuments: vi.fn(async () => {}),
  ...over,
});
const combatOf = (...ids) => ({
  combatants: ids.map(([id, tokenId]) => ({ id, tokenId, token: { id: tokenId } })),
});
const combat = combatOf(["cbDraxie", "tokDraxie"], ["cbPc", "tokPc"], ["cbGoblin", "tokGoblin"]);

describe("charmCandidates", () => {
  const list = [
    { id: "a", type: "strike", targetId: "cbDraxie" },
    { id: "b", type: "strike", targetId: "cbPc" },
    { id: "c", type: "stride", posture: "approach", targetId: "cbDraxie" },
    { id: "d", type: "seek" },
    { id: "e", type: "endTurn" },
    { id: "f", type: "castArea", affectedIds: ["cbPc", "cbDraxie"] },
    { id: "g", type: "castArea", affectedIds: ["cbPc"] },
    { id: "h", type: "castTargetCount", targetIds: ["cbDraxie", "cbPc"] },
    { id: "i", type: "castChain", targetId: "cbPc", chainedIds: ["cbDraxie"] },
    { id: "j", type: "castDualArea", harmIds: ["cbDraxie"], healIds: [] },
    { id: "k", type: "castHeal", targetId: "cbDraxie" },
    { id: "l", type: "npcAbility", targetId: null, affectedIds: ["cbDraxie"] },
    { id: "m", type: "npcSelf" },
    { id: "n", type: "npcStrike", targetId: "cbDraxie" },
    { id: "o", type: "maneuver", slug: "trip", targetId: "cbDraxie" },
  ];
  const ids = (c) => c.map((x) => x.id);

  it("removes hostile candidates aimed at the charmer and keeps everything else", () => {
    const actor = actorWith([effect("m1", charmState())]);
    expect(ids(charmCandidates(list, actor, combat))).toEqual(["b", "c", "d", "e", "g", "k", "m"]);
  });

  it("drops the charmer as an area target (the whole area candidate that would hit it)", () => {
    const actor = actorWith([effect("m1", charmState())]);
    const out = charmCandidates(list, actor, combat);
    expect(ids(out)).not.toContain("f");
    expect(ids(out)).toContain("g");
  });

  it("returns the list unchanged without a Charm marker", () => {
    expect(charmCandidates(list, actorWith([]), combat)).toBe(list);
  });

  it("leaves the aura-linked hostileActionBlock marker (no spell) unchanged", () => {
    const aura = effect("m2", { kind: "hostileActionBlock", sourceTokenId: "tokDraxie", sourceTokenUuid: "x" });
    expect(charmCandidates(list, actorWith([aura]), combat)).toBe(list);
  });

  it("leaves the list unchanged when the charmer is not in the combat", () => {
    const actor = actorWith([effect("m1", charmState({ sourceTokenId: "gone" }))]);
    expect(charmCandidates(list, actor, combat)).toBe(list);
  });

  it("finds the marker by kind and spell only", () => {
    const actor = actorWith([effect("m1", charmState()), effect("m2", { kind: "hostileActionBlock" })]);
    expect(charmMarkersOf(actor).map((e) => e.id)).toEqual(["m1"]);
  });

  it("restrictCandidates is untouched by a Charm marker", () => {
    const actor = actorWith([effect("m1", charmState())]);
    expect(restrictCandidates(list, actor, 3)).toBe(list);
  });
});

describe("endCharmOnHostileAction", () => {
  const attack = (over = {}) => ({
    id: "msg1",
    speaker: { token: "tokDraxie", actor: "draxieA" },
    flags: { pf2e: { context: { type: "attack-roll", target: { token: "Scene.s1.Token.tokGoblin", actor: "Actor.goblinA" } }, ...over.pf2e } },
    ...over.top,
  });
  let target;
  let deps;
  beforeEach(() => {
    resetSpellMessages();
    target = actorWith([effect("m1", charmState())]);
    deps = {
      isActiveGm: () => true,
      resolveActor: vi.fn(async (uuid) => (uuid === "Actor.goblinA" ? target : null)),
      resolveSpeakerActor: vi.fn(async () => null),
      announce: vi.fn(async () => {}),
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("ends the charm when the charmer attacks the charmed creature", async () => {
    expect(await endCharmOnHostileAction(attack(), deps)).toBe(true);
    expect(target.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["m1"]);
    expect(deps.announce).toHaveBeenCalled();
  });

  it("ends on a spell attack roll too", async () => {
    const m = attack();
    m.flags.pf2e.context.type = "spell-attack-roll";
    expect(await endCharmOnHostileAction(m, deps)).toBe(true);
  });

  it("does not end for an unrelated attacker (allies of the charmer do not end it)", async () => {
    const m = attack();
    m.speaker = { token: "tokPc", actor: "pcA" };
    expect(await endCharmOnHostileAction(m, deps)).toBe(false);
    expect(target.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("does not end when the charmer attacks someone else", async () => {
    const m = attack();
    m.flags.pf2e.context.target = { token: "Scene.s1.Token.tokPc", actor: "Actor.pcA" };
    deps.resolveActor = vi.fn(async () => actorWith([]));
    expect(await endCharmOnHostileAction(m, deps)).toBe(false);
  });

  it("ends when the charmed creature rolls a damaging save against the charmer's spell", async () => {
    const m = {
      id: "msg2",
      speaker: { token: "tokGoblin", actor: "goblinA" },
      flags: { pf2e: { context: { type: "saving-throw", options: ["damaging-effect"] }, origin: { actor: "Actor.draxieA" } } },
    };
    deps.resolveSpeakerActor = vi.fn(async () => target);
    expect(await endCharmOnHostileAction(m, deps)).toBe(true);
  });

  it("ignores a non-damaging save and non-attack messages", async () => {
    const save = {
      id: "msg3",
      speaker: { token: "tokGoblin", actor: "goblinA" },
      flags: { pf2e: { context: { type: "saving-throw", options: [] }, origin: { actor: "Actor.draxieA" } } },
    };
    deps.resolveSpeakerActor = vi.fn(async () => target);
    expect(await endCharmOnHostileAction(save, deps)).toBe(false);
    expect(await endCharmOnHostileAction({ id: "m4", flags: { pf2e: { context: { type: "skill-check" } } } }, deps)).toBe(false);
  });

  it("is GM-only and handles each message once", async () => {
    expect(await endCharmOnHostileAction(attack(), { ...deps, isActiveGm: () => false })).toBe(false);
    expect(await endCharmOnHostileAction(attack({ top: { id: "dup" } }), deps)).toBe(true);
    expect(await endCharmOnHostileAction(attack({ top: { id: "dup" } }), deps)).toBe(false);
  });

  it("never throws and tells the GM nothing breaks the turn", async () => {
    deps.resolveActor = vi.fn(async () => {
      throw new Error("boom");
    });
    expect(await endCharmOnHostileAction(attack({ top: { id: "err" } }), deps)).toBe(false);
  });
});

describe("counteractSpellMarkers (Charm and Sleep markers share #1096's check)", () => {
  const result = { total: 25, natural: 12, counteractorRank: 2, targetActorUuid: "Actor.goblinA" };
  const msg = { id: "c1" };
  const make = (beats) => ({
    isActiveGm: () => true,
    classify: vi.fn(() => result),
    beats: vi.fn(() => beats),
    targetActors: vi.fn(async () => [target]),
    announce: vi.fn(async () => {}),
  });
  let target;
  beforeEach(() => {
    target = actorWith([effect("m1", charmState())]);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("removes a Charm marker the check beats, passing its DC and level", async () => {
    const deps = make(true);
    expect(await counteractSpellMarkers(msg, deps)).toBe(true);
    expect(deps.beats).toHaveBeenCalledWith({ result, curse: { counteractDC: 17, counteractLevel: 1 } });
    expect(target.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["m1"]);
  });

  it("removes a Sleep marker the same way", async () => {
    target = actorWith([effect("s1", { kind: "spellEffect", spell: "sleep", counteractDC: 17, counteractLevel: 1 }, "Sleep: Unconscious")]);
    const deps = make(true);
    deps.targetActors = vi.fn(async () => [target]);
    expect(await counteractSpellMarkers(msg, deps)).toBe(true);
    expect(target.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["s1"]);
  });

  it("keeps the marker when the check does not beat it, or the message is not a counteract", async () => {
    expect(await counteractSpellMarkers(msg, make(false))).toBe(false);
    expect(target.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    const deps = make(true);
    deps.classify = vi.fn(() => null);
    expect(await counteractSpellMarkers(msg, deps)).toBe(false);
  });

  it("ignores markers with no counteract DC (the aura-linked block) and non-GM clients", async () => {
    target = actorWith([effect("a1", { kind: "hostileActionBlock" })]);
    const deps = make(true);
    deps.targetActors = vi.fn(async () => [target]);
    expect(await counteractSpellMarkers(msg, deps)).toBe(false);
    expect(await counteractSpellMarkers(msg, { ...make(true), isActiveGm: () => false })).toBe(false);
  });
});

describe("charmReminder and the human turn start", () => {
  it("builds a reminder for a charmed actor and nothing without a marker", () => {
    globalThis.foundry = { utils: { escapeHTML: (s) => s } };
    const html = charmReminder(actorWith([effect("m1", charmState())]));
    expect(html).toMatch(/hostile actions against/i);
    expect(html).toMatch(/Draxie/);
    expect(charmReminder(actorWith([]))).toBeNull();
    expect(charmReminder(actorWith([effect("a", { kind: "hostileActionBlock" })]))).toBeNull();
  });

  it("whispers a human target's owners at turn start and leaves candidates alone", async () => {
    globalThis.foundry = { utils: { escapeHTML: (s) => s } };
    const actor = actorWith([effect("m1", charmState())], { type: "character" });
    const deps = {
      isAgentControlled: () => false,
      playerOwnersOf: () => ["u1"],
      whisperUsers: vi.fn(async () => {}),
      announce: vi.fn(async () => {}),
      warn: vi.fn(),
    };
    await onCombatantTurnStart({}, { id: "c", name: "Pc", actor }, deps);
    expect(deps.whisperUsers).toHaveBeenCalledWith(["u1"], expect.stringMatching(/hostile actions against/i));
  });

  it("does not remind an AI-controlled creature (it is enforced in its candidates)", async () => {
    globalThis.foundry = { utils: { escapeHTML: (s) => s } };
    const actor = actorWith([effect("m1", charmState())]);
    const deps = { isAgentControlled: () => true, playerOwnersOf: () => [], whisperUsers: vi.fn(), announce: vi.fn() };
    await onCombatantTurnStart({}, { id: "c", name: "Goblin", actor }, deps);
    expect(deps.whisperUsers).not.toHaveBeenCalled();
    expect(deps.announce).not.toHaveBeenCalled();
  });
});
