import { describe, it, expect, vi } from "vitest";
import { frightenedFloorFor } from "../scripts/antagonize.mjs";
import { decayFrightenedAtEndOfTurn } from "../scripts/dungeon-combat.mjs";

// #2591: Remorseless Lash holds Frightened at 1 through the same floor reader Antagonize uses, so the end-of-turn decay honours it unchanged.
const MODULE = "pf2e-dungeon-crawl";
const actor = ({ lash = null, antagonize = null, frightened = 2 } = {}) => ({
  id: "a", name: "Foe",
  flags: { [MODULE]: { ...(lash ? { remorselessLash: lash } : {}), ...(antagonize ? { antagonize } : {}) } },
  getCondition: () => (frightened === null ? null : { value: frightened }),
  decreaseCondition: vi.fn(async () => {}),
});

describe("frightenedFloorFor", () => {
  it("1 with only a Lash entry, 1 with only an Antagonize entry, 1 with both, 0 with neither", () => {
    expect(frightenedFloorFor(actor({ lash: { c: {} } }))).toBe(1);
    expect(frightenedFloorFor(actor({ antagonize: { c: {} } }))).toBe(1);
    expect(frightenedFloorFor(actor({ lash: { c: {} }, antagonize: { d: {} } }))).toBe(1);
    expect(frightenedFloorFor(actor())).toBe(0);
    expect(frightenedFloorFor(actor({ lash: {} }))).toBe(0);
  });
});

describe("decayFrightenedAtEndOfTurn with a Lash entry", () => {
  it("leaves Frightened 1 alone and drops a Frightened 2 by one (to 1)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    globalThis.ChatMessage = { create: async () => ({}), getWhisperRecipients: () => [] };
    const one = actor({ lash: { c: { sinceRound: 1 } }, frightened: 1 });
    await decayFrightenedAtEndOfTurn({ actor: one });
    expect(one.decreaseCondition).not.toHaveBeenCalled();
    const two = actor({ lash: { c: { sinceRound: 1 } }, frightened: 2 });
    await decayFrightenedAtEndOfTurn({ actor: two });
    expect(two.decreaseCondition).toHaveBeenCalledTimes(1);
    const none = actor({ frightened: 1 });
    await decayFrightenedAtEndOfTurn({ actor: none });
    expect(none.decreaseCondition).toHaveBeenCalledTimes(1);
  });
});
