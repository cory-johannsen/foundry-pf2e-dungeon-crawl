import { describe, it, expect, vi, beforeEach } from "vitest";

// #2590: the AI's own Heal cast goes through rollSaveWithReactions; the rider runs from its returned (reaction-adjusted) outcome, once per save.
vi.mock("../scripts/panic-the-dead-hooks.mjs", () => ({ panicAfterAiSave: vi.fn(async () => {}), onPanicSaveMessage: vi.fn() }));
import { panicAfterAiSave } from "../scripts/panic-the-dead-hooks.mjs";
import { rollSaveWithReactions } from "../scripts/dungeon-combat.mjs";

const target = (outcome) => ({
  id: "t", name: "Ghoul", combat: null,
  actor: { saves: { fortitude: { roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); return { total: 10, terms: [{ results: [{ result: 5 }] }], dice: [{ total: 5, results: [{ result: 5 }] }] }; }) } } },
});

beforeEach(() => {
  vi.clearAllMocks();
  globalThis.game = { messages: { contents: [] }, combats: { contents: [] }, users: { activeGM: { isSelf: true } }, user: { isGM: true } };
});

describe("rollSaveWithReactions -> Panic the Dead", () => {
  it("calls the rider with the outcome for a spell cast, once", async () => {
    const t = target("failure");
    const out = await rollSaveWithReactions({ round: 1, turn: 0, combatants: [] }, { id: "c", name: "Cleric", actor: {} }, t, "fortitude", 20, { spell: { slug: "heal", system: { traits: { value: [] } } }, intercepted: { cancelledFor: new Set() } });
    expect(panicAfterAiSave).toHaveBeenCalledTimes(1);
    const [, , tgt, spell, outcome] = panicAfterAiSave.mock.calls[0];
    expect(tgt).toBe(t);
    expect(spell.slug).toBe("heal");
    expect(outcome).toBe(out);
  });
  it("does not call it for a save with no spell", async () => {
    await rollSaveWithReactions({ round: 1, turn: 0, combatants: [] }, { id: "c", actor: {} }, target("failure"), "fortitude", 20, {});
    expect(panicAfterAiSave).not.toHaveBeenCalled();
  });
});
