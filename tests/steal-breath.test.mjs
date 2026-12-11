import { describe, it, expect, vi, beforeEach } from "vitest";
import { applyStealBreath, speechMarkerOf, STEAL_BREATH_FLAG } from "../scripts/steal-breath.mjs";
import { NPC_ABILITY_OVERRIDES } from "../scripts/npc-ability-overrides.mjs";
import { describeOutcomeEffect } from "../scripts/npc-save-outcome-parse.mjs";

// #1664: the Steal Breath marker (the AI filter and the player gate are tested in
// steal-breath-ai.test.mjs and action-restriction*.test.mjs).
const MODULE = "pf2e-dungeon-crawl";

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
});

const marker = (sourceTokenId, over = {}, restrictsSpeech = true) => ({
  id: `m-${sourceTokenId}`, type: "effect", isExpired: false,
  flags: { [MODULE]: { [STEAL_BREATH_FLAG]: { sourceTokenId, restrictsSpeech } } },
  ...over,
});
function ctxFor(existing = []) {
  const deleteEmbeddedDocuments = vi.fn(async () => {});
  const target = { name: "Pc", actor: { itemTypes: { effect: existing }, deleteEmbeddedDocuments } };
  const combatant = { id: "c1", name: "Kurobozu", token: { id: "tok1" }, actor: { uuid: "Actor.kuro" } };
  return { ctx: { combatant, item: { name: "Steal Breath" }, target }, deleteEmbeddedDocuments };
}

describe("applyStealBreath (#1664)", () => {
  it("creates one 60 s marker carrying the flag fields and saying the creature can't speak", async () => {
    const { ctx } = ctxFor();
    const createEffect = vi.fn(async () => ({ id: "new" }));
    await applyStealBreath(ctx, { kind: "cantSpeak", durationSeconds: 60, restrictsSpeech: true }, { createEffect });
    expect(createEffect).toHaveBeenCalledTimes(1);
    const [combatant, item, target, rules, seconds, opts] = createEffect.mock.calls[0];
    expect([combatant, item, target]).toEqual([ctx.combatant, ctx.item, ctx.target]);
    expect(rules).toEqual([]);
    expect(seconds).toBe(60);
    expect(opts.name).toBe("Steal Breath");
    expect(opts.description).toMatch(/reeks of carrion for 1 minute/);
    expect(opts.description).toMatch(/can't speak for 1 minute/);
    expect(opts.flags[MODULE]).toEqual({
      agentSelfEffect: true,
      saveOutcome: { kind: "cantSpeak" },
      stealBreath: { sourceTokenId: "tok1", sourceActorUuid: "Actor.kuro", sourceCombatantId: "c1", restrictsSpeech: true },
    });
  });
  it("a critical-success marker is description-only: the carrion breath, no speech restriction", async () => {
    const { ctx } = ctxFor();
    const createEffect = vi.fn(async () => ({}));
    await applyStealBreath(ctx, { kind: "cantSpeak", durationSeconds: 60, restrictsSpeech: false }, { createEffect });
    const opts = createEffect.mock.calls[0][5];
    expect(opts.flags[MODULE].stealBreath.restrictsSpeech).toBe(false);
    expect(opts.description).toMatch(/reeks of carrion/);
    expect(opts.description).not.toMatch(/can't speak/);
  });
  it("defaults to 60 s and restrictsSpeech false when the outcome omits them", async () => {
    const { ctx } = ctxFor();
    const createEffect = vi.fn(async () => ({}));
    await applyStealBreath(ctx, { kind: "cantSpeak" }, { createEffect });
    expect(createEffect.mock.calls[0][4]).toBe(60);
    expect(createEffect.mock.calls[0][5].flags[MODULE].stealBreath.restrictsSpeech).toBe(false);
  });
  it("replaces this source's stale marker and keeps one from another source", async () => {
    const { ctx, deleteEmbeddedDocuments } = ctxFor([marker("tok1"), marker("other")]);
    await applyStealBreath(ctx, { kind: "cantSpeak", restrictsSpeech: true }, { createEffect: vi.fn(async () => ({})) });
    expect(deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["m-tok1"]);
  });
  it("deletes nothing when no marker is stale", async () => {
    const { ctx, deleteEmbeddedDocuments } = ctxFor([marker("other")]);
    await applyStealBreath(ctx, { kind: "cantSpeak", restrictsSpeech: true }, { createEffect: vi.fn(async () => ({})) });
    expect(deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("speechMarkerOf (#1664)", () => {
  it("finds a live restricting marker, ignoring expired, description-only and unrelated effects", () => {
    const live = marker("a");
    expect(speechMarkerOf({ itemTypes: { effect: [{ flags: {} }, marker("b", { isExpired: true }), marker("c", {}, false), live] } })).toBe(live);
    expect(speechMarkerOf({ itemTypes: { effect: [marker("c", {}, false)] } })).toBeNull();
    expect(speechMarkerOf({ itemTypes: { effect: [] } })).toBeNull();
    expect(speechMarkerOf(null)).toBeNull();
  });
});

describe("the Steal Breath override (#1664)", () => {
  const override = NPC_ABILITY_OVERRIDES.find((o) => o.name === "Steal Breath");
  it("has no GM notes and a cantSpeak outcome on every degree but the unaffected one", () => {
    const { degrees } = override.descriptor;
    for (const d of Object.values(degrees)) expect(d.gmNote ?? null).toBeNull();
    expect(degrees.criticalSuccess.effects).toContainEqual({ kind: "cantSpeak", durationSeconds: 60, restrictsSpeech: false });
    for (const k of ["success", "failure", "criticalFailure"]) {
      expect(degrees[k].effects, k).toContainEqual({ kind: "cantSpeak", durationSeconds: 60, restrictsSpeech: true });
      expect(degrees[k].effects.some((e) => e.kind === "expose"), k).toBe(true);
    }
    expect(degrees.failure.conditions.map((c) => c.slug)).toEqual(["sickened"]);
    expect(degrees.criticalFailure.conditions.map((c) => c.slug)).toEqual(["sickened", "unconscious"]);
  });
  it("keeps the Requirements gate (target filter and 5 ft shape) and the pinned text", () => {
    expect(override.descriptor.requirementsNoted).toBe(true);
    expect(override.descriptor.shape).toEqual({ rangeFeet: 5 });
    expect(override.descriptor.targetFilter.requiresAnyCondition).toEqual(["paralyzed", "slowed", "stunned", "unconscious"]);
    expect(override.verifiedText.join(" ")).toMatch(/can't speak for 1 minute/);
  });
  it("describes the outcome", () => {
    expect(describeOutcomeEffect({ kind: "cantSpeak", restrictsSpeech: true })).toBe("can't speak for 1 minute");
    expect(describeOutcomeEffect({ kind: "cantSpeak", restrictsSpeech: false })).toBe("its breath reeks of carrion for 1 minute");
  });
});
