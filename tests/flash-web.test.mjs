import { describe, it, expect, vi, beforeEach } from "vitest";
import { applyFlashWeb, flashWebMarkerOf, FLASH_WEB_FLAG } from "../scripts/flash-web.mjs";
import { NPC_ABILITY_OVERRIDES } from "../scripts/npc-ability-overrides.mjs";
import { describeOutcomeEffect } from "../scripts/npc-save-outcome-parse.mjs";

// #1663: the Flash Web marker (the Sickened lock itself is tested in unveil-secret-lock.test.mjs).
const MODULE = "pf2e-dungeon-crawl";

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
});

const marker = (sourceTokenId, over = {}) => ({
  id: `m-${sourceTokenId}`, type: "effect", isExpired: false,
  flags: { [MODULE]: { [FLASH_WEB_FLAG]: { sourceTokenId, lockedCondition: "sickened", escapeDc: 20 } } },
  ...over,
});
function ctxFor(existing = []) {
  const deleteEmbeddedDocuments = vi.fn(async () => {});
  const target = { name: "Pc", actor: { itemTypes: { effect: existing }, deleteEmbeddedDocuments } };
  const combatant = { id: "c1", name: "Shriezyx", token: { id: "tok1" }, actor: { uuid: "Actor.web" } };
  return { ctx: { combatant, item: { name: "Flash Web" }, target }, deleteEmbeddedDocuments };
}

describe("applyFlashWeb (#1663)", () => {
  it("creates one untimed marker carrying the lock fields", async () => {
    const { ctx } = ctxFor();
    const createEffect = vi.fn(async () => ({ id: "new" }));
    await applyFlashWeb(ctx, { kind: "flashWeb", escapeDc: 20 }, { createEffect });
    expect(createEffect).toHaveBeenCalledTimes(1);
    const [combatant, item, target, rules, seconds, opts] = createEffect.mock.calls[0];
    expect(combatant).toBe(ctx.combatant);
    expect(item).toBe(ctx.item);
    expect(target).toBe(ctx.target);
    expect(rules).toEqual([]);
    expect(seconds).toBeNull();
    expect(opts.name).toBe("Flash Web");
    expect(opts.description).toMatch(/can't be reduced until you Escape \(DC 20\)/);
    expect(opts.flags[MODULE]).toEqual({
      agentSelfEffect: true,
      saveOutcome: { kind: "flashWeb" },
      flashWeb: { sourceTokenId: "tok1", sourceActorUuid: "Actor.web", sourceCombatantId: "c1", lockedCondition: "sickened", escapeDc: 20 },
    });
  });
  it("replaces this source's stale marker and keeps one from another source", async () => {
    const { ctx, deleteEmbeddedDocuments } = ctxFor([marker("tok1"), marker("other")]);
    await applyFlashWeb(ctx, { kind: "flashWeb", escapeDc: 20 }, { createEffect: vi.fn(async () => ({})) });
    expect(deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["m-tok1"]);
  });
  it("deletes nothing when no marker is stale", async () => {
    const { ctx, deleteEmbeddedDocuments } = ctxFor([marker("other")]);
    await applyFlashWeb(ctx, { kind: "flashWeb", escapeDc: 20 }, { createEffect: vi.fn(async () => ({})) });
    expect(deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("flashWebMarkerOf (#1663)", () => {
  it("finds a live marker, ignoring expired and other effects", () => {
    const live = marker("a");
    expect(flashWebMarkerOf({ itemTypes: { effect: [{ flags: {} }, marker("b", { isExpired: true }), live] } })).toBe(live);
    expect(flashWebMarkerOf({ itemTypes: { effect: [] } })).toBeNull();
    expect(flashWebMarkerOf(null)).toBeNull();
  });
});

describe("the Flash Web override (#1663)", () => {
  const override = NPC_ABILITY_OVERRIDES.find((o) => o.name === "Flash Web");
  it("models the lock as a flashWeb outcome on failure and critical failure, with no GM note", () => {
    for (const degree of ["failure", "criticalFailure"]) {
      const d = override.descriptor.degrees[degree];
      expect(d.gmNote ?? null).toBeNull();
      expect(d.conditions.map((c) => c.slug)).toEqual(["immobilized", "sickened"]);
      expect(d.effects).toEqual([expect.objectContaining({ kind: "expose" }), { kind: "flashWeb", escapeDc: 20 }]);
    }
    expect(override.descriptor.degrees.success.effects ?? []).toEqual([]);
  });
  it("still pins the verified text", () => {
    expect(override.verifiedText.join(" ")).toMatch(/can't reduce its sickened condition until it Escapes \(DC 20\)/);
  });
  it("describes the outcome", () => {
    expect(describeOutcomeEffect({ kind: "flashWeb", escapeDc: 20 })).toBe("can't reduce Sickened until it Escapes (DC 20)");
  });
});
