import { describe, it, expect, vi, beforeEach } from "vitest";
import { sweepWhileGrabbed, registerWhileGrabbedHooks, whileGrabbedEffects } from "../scripts/while-grabbed.mjs";
import { dropToZero, resetBreathState, consumeModuleDeletion } from "../scripts/breath-hooks.mjs";
import { onCombatantTurnEnd } from "../scripts/save-outcome-hooks.mjs";

// #2371: the sweep that ends every whileGrabbed effect when the last Grabbed or Restrained goes, the deleteItem handler that triggers it,
// and the two small edits it needed (dropToZero flags the suffocation marker, tickAir calls the sweep). Fixtures carry the LIVE shapes:
// effects in `actor.itemTypes.effect` with `flags.pf2e-dungeon-crawl.saveOutcome`, conditions through `actor.getCondition(slug)` (an item or
// null), and a `deleteItem` payload that is the condition item itself (`type`, `slug`, `actor`, `parent`).
const MODULE = "pf2e-dungeon-crawl";

const effect = (id, saveOutcome, extra = {}) => ({ id, name: extra.name ?? id, type: "effect", flags: { [MODULE]: { saveOutcome } }, system: { badge: { value: extra.air ?? 0 } }, update: vi.fn(async () => {}) });
function actorOf({ effects = [], conditions = [], name = "Victim" } = {}) {
  const actor = {
    id: "a1", name,
    itemTypes: { effect: effects },
    getCondition: (s) => (conditions.includes(s) ? { slug: s, type: "condition" } : null),
    deleteEmbeddedDocuments: vi.fn(async (_k, ids) => { actor.itemTypes.effect = actor.itemTypes.effect.filter((e) => !ids.includes(e.id)); }),
  };
  return actor;
}
const blind = (id = "blind") => effect(id, { kind: "smotheringBlind", whileGrabbed: true, sourceActorId: "o" });
const air = (id = "air", whileGrabbed = true) => effect(id, { kind: "remainingAir", whileGrabbed }, { air: 5 });
const marker = (id = "suf", whileGrabbed = true) => effect(id, { kind: "suffocating", checks: 0, ...(whileGrabbed ? { whileGrabbed: true } : {}) });

beforeEach(() => {
  resetBreathState();
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("sweepWhileGrabbed", () => {
  it("deletes the flagged Blinded effect, Remaining Air and suffocation marker when neither condition is present", async () => {
    const a = actorOf({ effects: [blind(), air(), marker()] });
    const announce = vi.fn(async () => {});
    expect(await sweepWhileGrabbed(a, { announce })).toEqual({ removed: 3 });
    expect(a.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["blind", "air", "suf"]);
    expect(announce).toHaveBeenCalledTimes(1);
  });
  it("marks the ids as module deletions (the air-restore hook must not read them as an expiry)", async () => {
    const a = actorOf({ effects: [air()] });
    await sweepWhileGrabbed(a);
    expect(consumeModuleDeletion("air")).toBe(true);
  });
  it("leaves unflagged effects: another Blinded, a Drown air effect, an unflagged marker, and a non-true flag", async () => {
    const other = effect("other", { kind: "other", whileGrabbed: false });
    const drown = air("drown", false);
    const plainMarker = marker("plain", false);
    const truthy = effect("truthy", { kind: "x", whileGrabbed: "yes" });
    const noState = { id: "bare", name: "bare", type: "effect", flags: {}, system: {} };
    const a = actorOf({ effects: [blind(), other, drown, plainMarker, truthy, noState] });
    expect(await sweepWhileGrabbed(a)).toEqual({ removed: 1 });
    expect(a.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["blind"]);
  });
  it.each([["grabbed"], ["restrained"]])("is a no-op while the creature is still %s", async (slug) => {
    const a = actorOf({ effects: [blind(), air()], conditions: [slug] });
    const announce = vi.fn(async () => {});
    expect(await sweepWhileGrabbed(a, { announce })).toEqual({ removed: 0 });
    expect(a.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(announce).not.toHaveBeenCalled();
  });
  it("is a no-op, and silent, with no flagged effect", async () => {
    const a = actorOf({ effects: [effect("o", { kind: "o" })] });
    const announce = vi.fn(async () => {});
    expect(await sweepWhileGrabbed(a, { announce })).toEqual({ removed: 0 });
    expect(announce).not.toHaveBeenCalled();
  });
  it("says the Unconscious stays only when a suffocation marker was removed", async () => {
    const a = actorOf({ effects: [blind(), air(), marker()] });
    const b = actorOf({ effects: [blind(), air()] });
    const na = vi.fn(async () => {});
    const nb = vi.fn(async () => {});
    await sweepWhileGrabbed(a, { announce: na });
    await sweepWhileGrabbed(b, { announce: nb });
    expect(na.mock.calls[0][0]).toMatch(/Unconscious/);
    expect(nb.mock.calls[0][0]).not.toMatch(/Unconscious/);
  });
  it("never throws: a refused delete or a failing announce is logged and counts nothing", async () => {
    const a = actorOf({ effects: [air()] });
    a.deleteEmbeddedDocuments = vi.fn(async () => { throw new Error("no"); });
    await expect(sweepWhileGrabbed(a)).resolves.toEqual({ removed: 0 });
    const b = actorOf({ effects: [air()] });
    await expect(sweepWhileGrabbed(b, { announce: async () => { throw new Error("chat"); } })).resolves.toEqual({ removed: 1 });
    await expect(sweepWhileGrabbed(null)).resolves.toEqual({ removed: 0 });
  });
  it("whileGrabbedEffects lists exactly the effects flagged true", () => {
    const a = actorOf({ effects: [blind(), air("d", false)] });
    expect(whileGrabbedEffects(a).map((e) => e.id)).toEqual(["blind"]);
  });
});

describe("registerWhileGrabbedHooks (deleteItem)", () => {
  const setup = (over = {}) => {
    const handlers = {};
    const hooks = { on: vi.fn((name, fn) => { (handlers[name] ??= []).push(fn); }) };
    const queued = [];
    const announce = vi.fn(async () => {});
    registerWhileGrabbedHooks(hooks, { isActiveGm: () => true, announce, defer: (fn) => queued.push(fn), ...over });
    return { hooks, handlers, queued, announce };
  };
  const run = async (queued) => { for (const fn of queued.splice(0)) await fn(); };

  it("registers one deleteItem listener", () => {
    const { hooks } = setup();
    expect(hooks.on).toHaveBeenCalledTimes(1);
    expect(hooks.on.mock.calls[0][0]).toBe("deleteItem");
  });
  it.each(["grabbed", "restrained"])("a deleted %s condition sweeps its actor, but only after the deferral", async (slug) => {
    const { handlers, queued } = setup();
    const a = actorOf({ effects: [blind(), air()] });
    handlers.deleteItem[0]({ type: "condition", slug, actor: a, parent: a });
    expect(a.deleteEmbeddedDocuments).not.toHaveBeenCalled(); // deferred: a Grabbed-to-Restrained swap is not a release
    await run(queued);
    expect(a.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["blind", "air"]);
  });
  it("falls back to item.parent when item.actor is absent (the live deleteItem payload)", async () => {
    const { handlers, queued } = setup();
    const a = actorOf({ effects: [blind()] });
    handlers.deleteItem[0]({ type: "condition", slug: "grabbed", parent: a });
    await run(queued);
    expect(a.deleteEmbeddedDocuments).toHaveBeenCalled();
  });
  it("a swap (Grabbed deleted, Restrained present by the time the deferral runs) is not a release", async () => {
    const { handlers, queued } = setup();
    const a = actorOf({ effects: [blind()], conditions: [] });
    handlers.deleteItem[0]({ type: "condition", slug: "grabbed", actor: a, parent: a });
    a.getCondition = (s) => (s === "restrained" ? { slug: s } : null);
    await run(queued);
    expect(a.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it.each([
    ["another condition", { type: "condition", slug: "frightened" }],
    ["an effect item", { type: "effect", slug: "grabbed" }],
    ["no item", null],
  ])("ignores %s", async (_n, payload) => {
    const { handlers, queued } = setup();
    const a = actorOf({ effects: [blind()] });
    handlers.deleteItem[0](payload && { ...payload, actor: a, parent: a });
    await run(queued);
    expect(a.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("only the active GM sweeps", async () => {
    const { handlers, queued } = setup({ isActiveGm: () => false });
    const a = actorOf({ effects: [blind()] });
    handlers.deleteItem[0]({ type: "condition", slug: "grabbed", actor: a, parent: a });
    await run(queued);
    expect(a.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("announces the end of the hold to the table through deps.announce", async () => {
    const { handlers, queued, announce } = setup();
    const a = actorOf({ effects: [blind()], name: "Mara" });
    handlers.deleteItem[0]({ type: "condition", slug: "restrained", actor: a, parent: a });
    await run(queued);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce.mock.calls[0][0]).toMatch(/Mara/);
  });
});

describe("dropToZero carries the flag to the suffocation marker it starts", () => {
  const subjectWith = (airEffect) => {
    const marker = effect("suf", { kind: "suffocating", checks: 0 });
    const a = actorOf({ effects: [airEffect] });
    const deps = { startSuffocating: vi.fn(async () => { a.itemTypes.effect.push(marker); }), announce: vi.fn(async () => {}) };
    return { subject: { actor: a, name: "Victim" }, marker, deps, a };
  };
  it("flagged air: the new marker is flagged whileGrabbed", async () => {
    const { subject, marker, deps } = subjectWith(air("air", true));
    expect(await dropToZero(subject, deps)).toBe(true);
    expect(marker.update).toHaveBeenCalledWith({ [`flags.${MODULE}.saveOutcome.whileGrabbed`]: true });
  });
  it("unflagged air (a Drown effect): the marker is left alone", async () => {
    const { subject, marker, deps } = subjectWith(air("air", false));
    await dropToZero(subject, deps);
    expect(marker.update).not.toHaveBeenCalled();
  });
  it("a marker that was already there (another source's suffocation) is never flagged", async () => {
    const old = marker("old", false);
    const a = actorOf({ effects: [air("air", true), old] });
    const deps = { startSuffocating: vi.fn(async () => {}), announce: vi.fn(async () => {}) };
    await dropToZero({ actor: a, name: "Victim" }, deps);
    expect(old.update).not.toHaveBeenCalled();
  });
});

describe("tickAir uses the sweep", () => {
  const combatant = (a) => ({ id: "c1", name: "Victim", actor: Object.assign(a, { type: "npc" }) });
  const deps = () => ({ isAgentControlled: () => true, attackedOrCast: () => false, startSuffocating: vi.fn(async () => {}), rollSave: vi.fn(), applyDamage: vi.fn(), kill: vi.fn(), announce: vi.fn(async () => {}), whisper: vi.fn(async () => {}) });
  it("a released creature at turn end loses every flagged effect, the Blinded one too, with the air tick not run", async () => {
    const a = actorOf({ effects: [air("air", true), blind()] });
    await onCombatantTurnEnd({}, combatant(a), deps());
    expect(a.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["air", "blind"]);
    expect(a.itemTypes.effect).toEqual([]);
  });
  it("a still-held creature keeps both and the air ticks down", async () => {
    const air5 = air("air", true);
    const a = actorOf({ effects: [air5, blind()], conditions: ["grabbed"] });
    await onCombatantTurnEnd({}, combatant(a), deps());
    expect(a.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(air5.update).toHaveBeenCalledWith({ "system.badge.value": 4 });
  });
});
