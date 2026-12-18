// #2382: flash-web's Escape handling generalised to ended-by effects (the web behaviour itself stays pinned by flash-web*.test.mjs).
import { describe, it, expect, vi, beforeEach } from "vitest";
import { onEscapeMessage, escapeSucceeded, escapeWebCandidates, executeEscapeWeb, escapeMarkerOf, FLASH_WEB_FLAG } from "../scripts/flash-web.mjs";
import { timedEffectDuration } from "../scripts/save-outcome-effects.mjs";

const MODULE = "pf2e-dungeon-crawl";
beforeEach(() => { globalThis.foundry = { utils: { escapeHTML: (s) => s } }; });

const record = (over = {}) => ({ key: "ended-by|x", sourceAbility: "Hair Snare", source: { combatantId: "k", actorId: "ka", itemName: "Hair Snare" }, escape: { dc: 21 }, interact: null, replaces: null, grantedItemIds: ["c-imm"], ...over });
const effect = (rec = record(), over = {}) => ({ id: "e1", type: "effect", name: "Effect: Hair Snare", isExpired: false, flags: { [MODULE]: { endedBy: rec } }, system: { duration: timedEffectDuration(null) }, ...over });
const actorWith = (effects, conditions = [{ id: "c-imm", slug: "immobilized" }]) => ({
  itemTypes: { effect: effects, condition: conditions }, skills: { athletics: { mod: 8 } },
  deleteEmbeddedDocuments: vi.fn(async () => {}), decreaseCondition: vi.fn(async () => {}),
});
const card = (actor, outcome, total) => ({ actor, rolls: total == null ? [] : [{ total, dice: [] }], flags: { pf2e: { context: { options: ["action:escape"], outcome } } } });

describe("escapeSucceeded", () => {
  it("an outcome the system filled wins; otherwise the total against the DC", () => {
    expect(escapeSucceeded(null, 21, "success")).toBe(true);
    expect(escapeSucceeded(null, 21, "criticalSuccess")).toBe(true);
    expect(escapeSucceeded({ total: 40, dice: [] }, 21, "failure")).toBe(false);
    expect(escapeSucceeded({ total: 21, dice: [] }, 21)).toBe(true);
    expect(escapeSucceeded({ total: 20, dice: [] }, 21)).toBe(false);
    expect(escapeSucceeded(null, 21)).toBe(false);
  });
});

describe("onEscapeMessage on an ended-by effect", () => {
  it("a successful Escape ends the effect and only its granted conditions", async () => {
    const actor = actorWith([effect()]);
    await onEscapeMessage(card(actor, "success"), { isActiveGm: () => true });
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["e1", "c-imm"]);
  });
  it("a roll with no outcome compares its total with the record's own DC", async () => {
    const actor = actorWith([effect()]);
    await onEscapeMessage(card(actor, null, 20), { isActiveGm: () => true });
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    await onEscapeMessage(card(actor, null, 21), { isActiveGm: () => true });
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
  it("a failed Escape, a non-GM client, an effect with no Escape DC, or an expired one leaves everything", async () => {
    const a = actorWith([effect()]);
    await onEscapeMessage(card(a, "failure"), { isActiveGm: () => true });
    await onEscapeMessage(card(a, "criticalFailure"), { isActiveGm: () => true });
    await onEscapeMessage(card(a, "success"), { isActiveGm: () => false });
    const interactOnly = actorWith([effect(record({ escape: null }))]);
    await onEscapeMessage(card(interactOnly, "success"), { isActiveGm: () => true });
    const gone = actorWith([effect()], []); // its conditions are already gone: not live
    await onEscapeMessage(card(gone, "success"), { isActiveGm: () => true });
    for (const x of [a, interactOnly, gone]) expect(x.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a Flash Web marker still wins over an ended-by effect on the same creature", async () => {
    const web = { id: "m1", type: "effect", isExpired: false, flags: { [MODULE]: { agentSelfEffect: true, [FLASH_WEB_FLAG]: { escapeDc: 20 } } }, system: { duration: timedEffectDuration(null) } };
    const actor = actorWith([web, effect()]);
    const free = vi.fn(async () => {});
    const freeEnded = vi.fn(async () => {});
    await onEscapeMessage(card(actor, "success"), { isActiveGm: () => true, free, freeEnded });
    expect(free).toHaveBeenCalledWith(actor);
    expect(freeEnded).not.toHaveBeenCalled();
  });
});

describe("the AI's Escape for an ended-by effect", () => {
  const combatant = (actor) => ({ id: "c1", name: "Foe", actor });
  const deps = (degree) => ({ markerOf: (c) => escapeMarkerOf(c.actor), free: vi.fn(async () => {}), rollSkill: vi.fn(async () => degree) });
  it("is offered, named for the effect, against its DC", () => {
    const [c] = escapeWebCandidates(combatant(actorWith([effect()])), deps("success"));
    expect(c).toMatchObject({ type: "escapeWeb", cost: 1, dc: 21 });
    expect(c.name).toMatch(/Escape Hair Snare/);
  });
  it("says 'still held' on a failure rather than the web's wording", async () => {
    const r = await executeEscapeWeb(combatant(actorWith([effect()])), deps("failure"));
    expect(r).toMatchObject({ performed: true, freed: false });
    expect(r.text).toMatch(/still held/);
    expect(r.text).not.toMatch(/Immobilized|web/i);
  });
});
