import { describe, it, expect, vi, beforeEach } from "vitest";
import { sweepExpiredNpcAbilityConditions, settleNpcAbilityConditionsAtCombatEnd } from "../scripts/combat-leaves-2.mjs";
import { removeTrackedCondition } from "../scripts/combat-leaves.mjs";
import { endsWithCombatOnly } from "../scripts/combat-scoped-effect.mjs";

// #2449: a degree's effect item is removed with its Frightened (the existing expiry pass) and at combat end.
const MODULE = "pf2e-dungeon-crawl";
const entry = { targetId: "t1", effectItemId: "eff1", conditionSlug: null, expiry: { whileCondition: "frightened" }, expiresAtWorldTime: null, source: "Funereal Dirge" };
let flags, effect, actor, combat;
beforeEach(() => {
  globalThis.game = { user: { isGM: true }, users: { activeGM: { isSelf: true } }, time: { worldTime: 100 } };
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [] };
  effect = { id: "eff1", delete: vi.fn(async () => {}), flags: { [MODULE]: { endsWithCombat: true, npcAbilityEffectItem: { uuid: "u" } } } };
  actor = { conditions: [{ slug: "frightened" }], decreaseCondition: vi.fn(async () => {}), items: new Map([["eff1", effect]]) };
  flags = { npcAbilityExpiry: [{ ...entry }] };
  combat = {
    combatants: [{ id: "t1", name: "Victim", actor }],
    getFlag: (_m, k) => flags[k],
    setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }),
  };
});

describe("effect-item expiry entries", () => {
  it("the expiry pass keeps the item while Frightened is on", async () => {
    await sweepExpiredNpcAbilityConditions(combat);
    expect(effect.delete).not.toHaveBeenCalled();
    expect(flags.npcAbilityExpiry).toHaveLength(1);
  });
  it("the expiry pass deletes the item once Frightened is gone and drops the entry", async () => {
    actor.conditions = [];
    await sweepExpiredNpcAbilityConditions(combat);
    expect(effect.delete).toHaveBeenCalledTimes(1);
    expect(actor.decreaseCondition).not.toHaveBeenCalled();
    expect(flags.npcAbilityExpiry).toEqual([]);
  });
  it("the combat-end settle deletes it when Frightened is gone", async () => {
    actor.conditions = [];
    await settleNpcAbilityConditionsAtCombatEnd(combat);
    expect(effect.delete).toHaveBeenCalledTimes(1);
  });
  it("the combat-end sweep flag marks a lingering item for removal (endsWithCombat)", () => {
    expect(endsWithCombatOnly(effect)).toBe(true);
  });
  it("a missing item does not throw", async () => {
    actor.items = new Map();
    await expect(removeTrackedCondition(combat, entry)).resolves.toBeUndefined();
  });
  it("an ordinary condition entry still decreases its condition", async () => {
    await removeTrackedCondition(combat, { targetId: "t1", conditionSlug: "frightened", expiry: {} });
    expect(actor.decreaseCondition).toHaveBeenCalledWith("frightened", { forceRemove: true });
  });
});
