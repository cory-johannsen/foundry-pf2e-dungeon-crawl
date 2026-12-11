import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { classifyRoll, decideSpeech, isAuditoryRoll } from "../scripts/action-restriction.mjs";

vi.mock("../scripts/dungeon-combat.mjs", () => ({
  isExcludedFromAutoPlay: () => true, isModuleCombat: () => true, partyActorIds: () => new Set(), isActiveGmClient: () => true,
}));
const { createRestrictionHandlers } = await import("../scripts/action-restriction-install.mjs");

// #1664: the #1094 gate's speech check, with the real recorded message shapes.
const shapes = JSON.parse(readFileSync(new URL("./fixtures/chat-message-shapes.json", import.meta.url), "utf8"));
const speaker = { scene: "s1", token: "t1", actor: "a1" };
const demoralize = (extra = {}) => ({
  ...shapes.skillAction, speaker,
  flags: { pf2e: { context: { type: "skill-check", options: ["action:demoralize", "concentrate"] } } },
  ...extra,
});
const auditorySpell = (traits = ["auditory", "concentrate"]) => ({
  ...shapes.spellCast, speaker, item: { name: "Sound Burst", system: { traits: { value: traits } } },
});
const strike = () => ({ ...shapes.strike, speaker });
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("classifyRoll speech (#1664)", () => {
  it("marks Demoralize (by its action slug) and an auditory spell card; not a Strike, a plain spell or a Seek", () => {
    expect(classifyRoll(demoralize()).speech).toBe(true);
    expect(classifyRoll(auditorySpell()).speech).toBe(true);
    expect(classifyRoll(strike()).speech).toBe(false);
    expect(classifyRoll(auditorySpell(["fire"])).speech).toBe(false);
    expect(classifyRoll({ flags: { pf2e: { context: { type: "skill-check", options: ["action:seek"] } } } }).speech).toBe(false);
    expect(classifyRoll(shapes.skillAction).speech).toBe(false);
  });
  it("reads the context's traits (strings or { name }) and the item-trait option; the classification itself is unchanged", () => {
    const ctx = (extra) => ({ flags: { pf2e: { context: { type: "skill-check", ...extra } } } });
    expect(isAuditoryRoll(ctx({ traits: [{ name: "auditory" }] }))).toBe(true);
    expect(isAuditoryRoll(ctx({ traits: ["Auditory"] }))).toBe(true);
    expect(isAuditoryRoll(ctx({ options: ["item:trait:auditory"] }))).toBe(true);
    expect(classifyRoll(demoralize()).kind).toBe("action");
  });
  it("never throws and garbage is not auditory", () => {
    for (const bad of [null, undefined, 5, { flags: null }, { flags: { pf2e: { context: 3 } } }]) expect(classifyRoll(bad).speech).toBe(false);
  });
});

describe("decideSpeech (#1664)", () => {
  it("blocks only an auditory roll under a live marker, never a GM, with the reason naming the roll", () => {
    const d = decideSpeech({ speech: true, markerLive: true, isGm: false, label: "demoralize" });
    expect(d.block).toBe(true);
    expect(d.reason).toBe("demoralize has the auditory trait and you can't speak (Steal Breath)");
    expect(decideSpeech({ speech: false, markerLive: true, isGm: false }).block).toBe(false);
    expect(decideSpeech({ speech: true, markerLive: false, isGm: false }).block).toBe(false);
    expect(decideSpeech({ speech: true, markerLive: true, isGm: true }).block).toBe(false);
  });
});

function world({ marker = true, restriction = null, isGm = false, ai = false, enforcementMode, inCombat = true } = {}) {
  const actor = { id: "a1", name: "Valeros", itemTypes: { effect: [{ id: "e1", update: vi.fn() }] }, testUserPermission: () => true };
  const combatant = { id: "c1", tokenId: "t1", name: "Valeros", isDefeated: false, actor };
  const combat = { scene: { id: "s1" }, started: true, combatants: { find: (f) => [combatant].find(f) }, combatant };
  const created = [];
  const ChatMessage = { create: vi.fn(async (d) => created.push(d)), getWhisperRecipients: () => [{ id: "gm1" }] };
  const game = { user: { id: "p1", isGM: isGm }, combats: { contents: inCombat ? [combat] : [] }, users: { filter: () => [] }, actors: { get: () => actor } };
  const deps = {
    game, ChatMessage, log: { error: vi.fn() },
    restrictionFor: () => restriction,
    speechMarkerFor: () => (marker ? { id: "sb1" } : null),
    isModuleCombat: () => true, isExcludedFromAutoPlay: () => !ai, partyActorIds: () => new Set(), isActiveGmClient: () => true,
    ...(enforcementMode ? { enforcementMode } : {}),
  };
  return { h: createRestrictionHandlers(deps), created, deps };
}

describe("onPreCreate speech gate (#1664)", () => {
  it("cancels a marked player's Demoralize with a whisper naming the reason, and logs it for the GM", async () => {
    const w = world();
    expect(w.h.onPreCreate(demoralize())).toBe(false);
    await flush();
    expect(w.created[0].whisper).toEqual(["p1"]);
    expect(w.created[0].content).toMatch(/can't speak/);
    expect(w.created[0].content).toMatch(/auditory/);
    expect(w.created.some((c) => c.whisper?.[0] === "gm1" && /blocked \(Steal Breath\)/.test(c.content))).toBe(true);
  });
  it("cancels an auditory spell cast but lets a Strike and a non-auditory spell through", () => {
    const w = world();
    expect(w.h.onPreCreate(auditorySpell())).toBe(false);
    expect(w.h.onPreCreate(strike())).toBeUndefined();
    expect(w.h.onPreCreate(auditorySpell(["fire"]))).toBeUndefined();
  });
  it("never blocks a GM's own roll", () => {
    expect(world({ isGm: true }).h.onPreCreate(demoralize())).toBeUndefined();
  });
  it("ignores an unmarked player, an AI combatant and a roll outside combat", () => {
    expect(world({ marker: false }).h.onPreCreate(demoralize())).toBeUndefined();
    expect(world({ ai: true }).h.onPreCreate(demoralize())).toBeUndefined();
    expect(world({ inCombat: false }).h.onPreCreate(demoralize())).toBeUndefined();
  });
  it("advisory mode lets the roll through with a notice", async () => {
    const w = world({ enforcementMode: () => "warn" });
    expect(w.h.onPreCreate(demoralize())).toBeUndefined();
    await flush();
    expect(w.created[0].content).toMatch(/advisory/);
    expect(w.created[0].whisper).toEqual(["p1"]);
  });
  it("a #987 restriction and the marker are independent: either blocks, and a roll neither covers goes through", () => {
    const restriction = { effectId: "e1", save: "fortitude", dc: 20, abilityName: "Drown", restricts: ["action"], allowOnce: null };
    const both = world({ restriction });
    expect(both.h.onPreCreate(strike())).toBe(false); // #987: any action
    const speechOnly = world({ restriction: { ...restriction, restricts: ["reaction"] } });
    expect(speechOnly.h.onPreCreate(demoralize())).toBe(false); // speech gate
    expect(speechOnly.h.onPreCreate(strike())).toBeUndefined();
  });
  it("fails open when the marker lookup throws", () => {
    const w = world();
    w.deps.speechMarkerFor = () => { throw new Error("boom"); };
    const h = createRestrictionHandlers(w.deps);
    expect(h.onPreCreate(demoralize())).toBeUndefined();
    expect(w.deps.log.error).toHaveBeenCalled();
  });
  it("is inert when no speechMarkerFor dependency is wired", () => {
    const w = world();
    delete w.deps.speechMarkerFor;
    expect(createRestrictionHandlers(w.deps).onPreCreate(demoralize())).toBeUndefined();
  });
});
