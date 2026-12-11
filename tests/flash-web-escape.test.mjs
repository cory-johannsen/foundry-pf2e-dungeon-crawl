import { describe, it, expect, vi, beforeEach } from "vitest";
import { escapeDegreeFromRoll, escapeWebCandidates, executeEscapeWeb, freeFromWeb, onEscapeMessage, flashWebMarkerOf, FLASH_WEB_FLAG } from "../scripts/flash-web.mjs";
import { buildNpcSummonVocabulary, buildNpcSummonCandidates } from "../scripts/npc-summon-vocabulary.mjs";
import { timedEffectDuration } from "../scripts/save-outcome-effects.mjs";
import { cleanupAgentSelfEffects } from "../scripts/dungeon-combat.mjs";

// #1663: Escape from a Flash Web for AI creatures (a candidate) and player characters (the GM-side handler).
const MODULE = "pf2e-dungeon-crawl";

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
});

const marker = (over = {}) => ({
  id: "m1", type: "effect", isExpired: false,
  flags: { [MODULE]: { agentSelfEffect: true, [FLASH_WEB_FLAG]: { sourceTokenId: "t", lockedCondition: "sickened", escapeDc: 20 } } },
  system: { duration: timedEffectDuration(null) },
  ...over,
});
function actorWith(effects = [], skills = { athletics: { mod: 8 }, acrobatics: { mod: 5 } }) {
  return {
    itemTypes: { effect: effects },
    skills,
    deleteEmbeddedDocuments: vi.fn(async () => {}),
    decreaseCondition: vi.fn(async () => {}),
  };
}
const combatantOf = (actor) => ({ id: "c1", name: "Pc", actor });
const depsFor = (rollOutcome) => ({
  markerOf: (c) => {
    const m = flashWebMarkerOf(c.actor);
    return m ? { escapeDC: m.flags[MODULE][FLASH_WEB_FLAG].escapeDc } : null;
  },
  free: (c) => freeFromWeb(c.actor),
  rollSkill: vi.fn(async () => rollOutcome),
});

describe("escapeWebCandidates (#1663)", () => {
  it("offers one 1-action Escape only while the creature carries a marker", () => {
    const held = combatantOf(actorWith([marker()]));
    const [c, ...rest] = escapeWebCandidates(held, depsFor("success"));
    expect(rest).toEqual([]);
    expect(c).toMatchObject({ type: "escapeWeb", slug: "escape-the-web", cost: 1, dc: 20 });
    expect(c.summary).toMatch(/Escape the web .*DC 20/);
    expect(escapeWebCandidates(combatantOf(actorWith([])), depsFor("success"))).toEqual([]);
  });
});

describe("executeEscapeWeb (#1663)", () => {
  it("a successful Escape frees the creature: marker deleted, Immobilized removed", async () => {
    const actor = actorWith([marker()]);
    const deps = depsFor("success");
    const r = await executeEscapeWeb(combatantOf(actor), deps);
    expect(r).toMatchObject({ performed: true, freed: true });
    expect(r.text).toMatch(/Escapes the web/);
    expect(deps.rollSkill).toHaveBeenCalledWith(expect.anything(), "athletics", 20);
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["m1"]);
    expect(actor.decreaseCondition).toHaveBeenCalledWith("immobilized", { forceRemove: true });
  });
  it("a failed Escape leaves the marker and Immobilized and says so", async () => {
    const actor = actorWith([marker()]);
    const r = await executeEscapeWeb(combatantOf(actor), depsFor("failure"));
    expect(r).toMatchObject({ performed: true, freed: false });
    expect(r.text).toMatch(/Fails to Escape/);
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(actor.decreaseCondition).not.toHaveBeenCalled();
  });
  it("with neither Athletics nor Acrobatics it reports it cannot, spends the action and stays held", async () => {
    const actor = actorWith([marker()], {});
    const r = await executeEscapeWeb(combatantOf(actor), depsFor("success"));
    expect(r).toMatchObject({ performed: true, freed: false });
    expect(r.text).toMatch(/no Athletics or Acrobatics/);
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("without a marker nothing is performed", async () => {
    expect(await executeEscapeWeb(combatantOf(actorWith([])), depsFor("success"))).toEqual({ performed: false });
  });
});

describe("freeFromWeb (#1663)", () => {
  it("is idempotent and never throws", async () => {
    const actor = actorWith([]);
    await expect(freeFromWeb(actor)).resolves.toBeUndefined();
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    const broken = actorWith([marker()]);
    broken.deleteEmbeddedDocuments = vi.fn(async () => { throw new Error("boom"); });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(freeFromWeb(broken)).resolves.toBeUndefined();
    spy.mockRestore();
  });
});

describe("onEscapeMessage (#1663)", () => {
  const card = (actor, { options = ["action:escape"], outcome = "success" } = {}) => ({ actor, flags: { pf2e: { context: { options, outcome } } } });
  it("frees a marked player on a successful or critically successful Escape", async () => {
    for (const outcome of ["success", "criticalSuccess"]) {
      const free = vi.fn(async () => {});
      const actor = actorWith([marker()]);
      await onEscapeMessage(card(actor, { outcome }), { isActiveGm: () => true, free });
      expect(free).toHaveBeenCalledWith(actor);
    }
  });
  it("uses the token's actor when the message names one (an unlinked token)", async () => {
    const free = vi.fn(async () => {});
    const tokenActor = actorWith([marker()]);
    await onEscapeMessage({ token: { actor: tokenActor }, actor: actorWith([]), flags: { pf2e: { context: { options: ["action:escape"], outcome: "success" } } } }, { isActiveGm: () => true, free });
    expect(free).toHaveBeenCalledWith(tokenActor);
  });
  it("ignores a failed Escape, another action, an unmarked actor and a non-GM client", async () => {
    const free = vi.fn(async () => {});
    const marked = actorWith([marker()]);
    await onEscapeMessage(card(marked, { outcome: "failure" }), { isActiveGm: () => true, free });
    await onEscapeMessage(card(marked, { outcome: "criticalFailure" }), { isActiveGm: () => true, free });
    await onEscapeMessage(card(marked, { options: ["action:grapple"] }), { isActiveGm: () => true, free });
    await onEscapeMessage(card(actorWith([])), { isActiveGm: () => true, free });
    await onEscapeMessage(card(marked), { isActiveGm: () => false, free });
    await onEscapeMessage({ actor: marked, flags: {} }, { isActiveGm: () => true, free });
    expect(free).not.toHaveBeenCalled();
  });
  it("an unrelated Immobilized source (no marker) is left alone", async () => {
    const free = vi.fn(async () => {});
    await onEscapeMessage(card(actorWith([{ flags: {}, isExpired: false }])), { isActiveGm: () => true, free });
    expect(free).not.toHaveBeenCalled();
  });
  it("never throws, even when the free step fails", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(onEscapeMessage(card(actorWith([marker()])), { isActiveGm: () => true, free: async () => { throw new Error("boom"); } })).resolves.toBeUndefined();
    spy.mockRestore();
  });
});

describe("the vocabulary carries escapeWeb (#1663)", () => {
  const entry = { type: "escapeWeb", slug: "escape-the-web", name: "Escape the web", cost: 1, summary: "Escape the web (Athletics or Acrobatics vs DC 20)", itemId: null };
  const rune = { ...entry, type: "escapeRune", slug: "escape-the-rune", name: "Escape the rune" };
  it("ranks escapeWeb after escapeRune and a pick yields the candidate with id escapeWeb", () => {
    const vocab = buildNpcSummonVocabulary({ npcSummonEntries: [entry, rune] });
    expect(vocab.map((v) => v.type)).toEqual(["escapeRune", "escapeWeb"]);
    const picked = buildNpcSummonCandidates({ npcSummonVocabulary: vocab, picks: [{ type: "escapeWeb", slug: "escape-the-web" }] });
    expect(picked).toHaveLength(1);
    expect(picked[0]).toMatchObject({ id: "escapeWeb", type: "escapeWeb" });
  });
});

describe("combat-end cleanup (#1663)", () => {
  it("removes the untimed Flash Web marker with the fight", async () => {
    const actor = actorWith([marker()]);
    await cleanupAgentSelfEffects({ combatants: [{ actor }] });
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["m1"]);
  });
});

// #2062: Escape is an attack roll, so with no target the card has no outcome and the roll total
// is compared to the marker's own DC.
describe("an Escape card with no outcome (#2062)", () => {
  const rollOf = (total, natural) => ({ total, dice: natural == null ? [] : [{ faces: 20, results: [{ result: natural, active: true }] }] });
  const bare = (actor, roll, over = {}) => ({ actor, rolls: roll ? [roll] : [], flags: { pf2e: { context: { options: ["action:escape"], outcome: null, ...over } } } });

  it("escapeDegreeFromRoll: the total against the DC, then a natural 20 or 1 shifts one step", () => {
    expect(escapeDegreeFromRoll(rollOf(30), 20)).toBe("criticalSuccess");
    expect(escapeDegreeFromRoll(rollOf(20), 20)).toBe("success");
    expect(escapeDegreeFromRoll(rollOf(19), 20)).toBe("failure");
    expect(escapeDegreeFromRoll(rollOf(10), 20)).toBe("criticalFailure");
    expect(escapeDegreeFromRoll(rollOf(15, 20), 20)).toBe("success"); // nat 20 raises a failure
    expect(escapeDegreeFromRoll(rollOf(25, 20), 20)).toBe("criticalSuccess");
    expect(escapeDegreeFromRoll(rollOf(21, 1), 20)).toBe("failure"); // nat 1 lowers a success
    expect(escapeDegreeFromRoll(rollOf(35, 1), 20)).toBe("success");
    expect(escapeDegreeFromRoll(null, 20)).toBeNull();
    expect(escapeDegreeFromRoll(rollOf(20), NaN)).toBeNull();
  });
  it("frees a marked player whose roll total beats the marker's DC, the reported case (nat 20, no target)", async () => {
    const free = vi.fn(async () => {});
    const actor = actorWith([marker()]);
    await onEscapeMessage(bare(actor, rollOf(17, 20)), { isActiveGm: () => true, free });
    expect(free).toHaveBeenCalledWith(actor);
  });
  it("leaves the web when the total misses the DC, or the card has no roll", async () => {
    const free = vi.fn(async () => {});
    const actor = actorWith([marker()]);
    await onEscapeMessage(bare(actor, rollOf(12, 8)), { isActiveGm: () => true, free });
    await onEscapeMessage(bare(actor, null), { isActiveGm: () => true, free });
    expect(free).not.toHaveBeenCalled();
  });
  it("uses the marker's own DC, not a fixed 20", async () => {
    const free = vi.fn(async () => {});
    const actor = actorWith([marker({ flags: { [MODULE]: { [FLASH_WEB_FLAG]: { escapeDc: 25 } } } })]);
    await onEscapeMessage(bare(actor, rollOf(22, 10)), { isActiveGm: () => true, free });
    expect(free).not.toHaveBeenCalled();
    await onEscapeMessage(bare(actor, rollOf(25, 10)), { isActiveGm: () => true, free });
    expect(free).toHaveBeenCalledTimes(1);
  });
  it("an outcome the system did fill still wins over the roll", async () => {
    const free = vi.fn(async () => {});
    await onEscapeMessage(bare(actorWith([marker()]), rollOf(40), { outcome: "failure" }), { isActiveGm: () => true, free });
    expect(free).not.toHaveBeenCalled();
  });
});
