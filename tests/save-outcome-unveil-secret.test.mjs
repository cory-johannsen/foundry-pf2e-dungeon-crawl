import { describe, it, expect, vi } from "vitest";
import { applyOutcomeEffects } from "../scripts/save-outcome-effects.mjs";
import { describeOutcomeEffect } from "../scripts/npc-save-outcome-parse.mjs";

// #1612: the unveilSecret outcome kind creates the module marker effect.
const MODULE = "pf2e-dungeon-crawl";
const EFFECT = { kind: "unveilSecret", durationSeconds: 60 };

function setup({ existing = [] } = {}) {
  const effects = [...existing];
  const target = {
    actor: {
      uuid: "Actor.pc",
      itemTypes: { effect: effects },
      createEmbeddedDocuments: vi.fn(async (_t, [source]) => {
        const item = { ...source, id: `fx${effects.length + 1}` };
        effects.push(item);
        return [item];
      }),
      deleteEmbeddedDocuments: vi.fn(async (_t, ids) => {
        for (const id of ids) effects.splice(effects.findIndex((e) => e.id === id), 1);
        return [];
      }),
    },
    token: { id: "t-pc", uuid: "Scene.s.Token.t-pc" },
  };
  const combatant = { id: "cd", name: "Whisper Dragon", token: { id: "d1", uuid: "Scene.s.Token.d1" }, actor: { uuid: "Actor.dragon", level: 15 } };
  return { target, combatant, effects, ctx: { combatant, item: { name: "Unveil Secret", uuid: "Item.us" }, target, dc: 30 } };
}

describe("unveilSecret outcome (#1612)", () => {
  it("creates a 60 s marker flagged with the source dragon and the locked condition", async () => {
    const s = setup();
    const lines = await applyOutcomeEffects(s.ctx, [EFFECT]);
    expect(lines).toEqual([describeOutcomeEffect(EFFECT)]);
    expect(s.effects).toHaveLength(1);
    const m = s.effects[0];
    expect(m.name).toBe("Unveil Secret");
    expect(m.system.duration).toMatchObject({ value: 1, unit: "minutes" });
    expect(m.system.description.value).toMatch(/frightened/i);
    expect(m.system.description.value).toMatch(/reveal/i);
    expect(m.flags[MODULE].unveilSecret).toEqual({
      sourceTokenId: "d1",
      sourceActorUuid: "Actor.dragon",
      sourceCombatantId: "cd",
      lockedCondition: "frightened",
    });
    expect(m.flags[MODULE].agentSelfEffect).toBe(true);
  });

  it("a second use from the same dragon replaces the first marker; another dragon's stays", async () => {
    const mk = (id, tokenId) => ({ id, flags: { [MODULE]: { unveilSecret: { sourceTokenId: tokenId } } } });
    const s = setup({ existing: [mk("old", "d1"), mk("other", "d2")] });
    await applyOutcomeEffects(s.ctx, [EFFECT]);
    expect(s.target.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["old"]);
    expect(s.effects.map((e) => e.id)).toEqual(["other", "fx2"]);
  });

  it("describeOutcomeEffect names the lock and the reveal", () => {
    expect(describeOutcomeEffect(EFFECT)).toMatch(/can't reduce frightened/i);
  });
});
