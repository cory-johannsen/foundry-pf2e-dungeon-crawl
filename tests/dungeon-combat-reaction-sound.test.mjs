// #2236: every reaction the module records plays a sound, from markReactionUsed after the flag is written.
// Live shapes (checked in the source): the `reactionUsed` combat flag is `{ [combatantId]: round }` (getReactionUsed
// reads `stored[combatantId] === round`), `combat.round` is a number, and `chosen.def` is a frozen REACTION_DEFS row.
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("../scripts/audio.mjs", () => ({ playSound: vi.fn() }));
const { playSound } = await import("../scripts/audio.mjs");
const { markReactionUsed, getReactionUsed, executeShieldBlock } = await import("../scripts/dungeon-combat.mjs");
const { setSoundTestHooks } = await import("../scripts/dungeon-sound.mjs");
const { reactionDefById } = await import("../scripts/npc-reactions.mjs");
const { installGlobals, makeCombatant, makeCombat } = await import("./helpers/feat-execution-fixture.mjs");

const OWN = "modules/pf2e-dungeon-crawl/assets/sounds/strike-miss.ogg";
const PACK = "modules/psfx/library/impacts/bludgeoning/v1/a.ogg";
let overrides;
let combat;
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  installGlobals();
  overrides = undefined;
  globalThis.game.settings = { get: () => overrides };
  playSound.mockReset();
  setSoundTestHooks({ exists: async () => true, rng: () => 0, log: () => {} });
  const a = makeCombatant({ id: "r1", gx: 1, gy: 1, disposition: -1 });
  combat = makeCombat(a, [], { picks: [] });
  combat.round = 2;
});

describe("markReactionUsed plays a sound after the flag is written (#2236)", () => {
  it("writes the flag exactly as before and plays the generic slot once", async () => {
    await markReactionUsed(combat, "r1", 2);
    await flush();
    expect(getReactionUsed(combat, "r1", 2)).toBe(true);
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound.mock.calls[0][0]).toBe(OWN);
  });
  it("a named slot plays instead of, not together with, the generic one", async () => {
    overrides = { reactionShieldBlock: [PACK] };
    await markReactionUsed(combat, "r1", 2, "reactionShieldBlock");
    await flush();
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound.mock.calls[0][0]).toBe(PACK);
  });
  it("a named slot with no pool falls back to the generic sound, never silence", async () => {
    await markReactionUsed(combat, "r1", 2, "reactionReactiveStrike");
    await flush();
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound.mock.calls[0][0]).toBe(OWN);
  });
  it("setFlag rejecting plays nothing (the sound follows the write)", async () => {
    combat.setFlag = async () => {
      throw new Error("write failed");
    };
    await expect(markReactionUsed(combat, "r1", 2)).rejects.toThrow("write failed");
    await flush();
    expect(playSound).not.toHaveBeenCalled();
  });
  it("a throwing sound does not stop the flag write or the caller", async () => {
    playSound.mockImplementation(() => {
      throw new Error("audio broke");
    });
    await expect(markReactionUsed(combat, "r1", 2)).resolves.toBeUndefined();
    await flush();
    expect(getReactionUsed(combat, "r1", 2)).toBe(true);
  });
});

describe("the executors pass their slot (#2236)", () => {
  it("executeShieldBlock plays the Shield Block slot (its override), not the generic one", async () => {
    overrides = { reactionShieldBlock: [PACK] };
    const reactor = makeCombatant({ id: "r1", gx: 1, gy: 1, disposition: -1 });
    const chosen = { reactor, def: reactionDefById("shield-block"), ctx: { incomingDamage: 9, shieldName: "Steel Shield", shieldHardness: 5 } };
    const r = await executeShieldBlock(combat, chosen, { name: "ogre" }, undefined);
    await flush();
    expect(r).toEqual({ shieldBlock: true });
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound.mock.calls[0][0]).toBe(PACK);
  });
  it("executeShieldBlock with the slot unassigned plays the generic sound", async () => {
    const reactor = makeCombatant({ id: "r1", gx: 1, gy: 1, disposition: -1 });
    const chosen = { reactor, def: reactionDefById("shield-block"), ctx: { incomingDamage: 9, shieldName: "Steel Shield", shieldHardness: 5 } };
    await executeShieldBlock(combat, chosen, { name: "ogre" }, undefined);
    await flush();
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound.mock.calls[0][0]).toBe(OWN);
  });
  // executeStrikeReaction rolls a real Strike after marking the reaction; the fixture has none, so it rejects
  // after the mark. The sound is already played by then, which is what these two assert.
  it.each([
    ["reactive-strike", "reactionReactiveStrike"],
    ["twisting-tail", undefined],
    ["wing-rebuff", undefined],
  ])("executeStrikeReaction for %s plays the %s slot", async (defId, slot) => {
    const { executeStrikeReaction } = await import("../scripts/dungeon-combat.mjs");
    overrides = { reactionReactiveStrike: [PACK] };
    const reactor = makeCombatant({ id: "r1", gx: 1, gy: 1, disposition: -1 });
    const mover = makeCombatant({ id: "m1", gx: 2, gy: 1, disposition: 1 });
    const chosen = { reactor, def: reactionDefById(defId), ctx: { actionSlug: "x", item: {} } };
    await executeStrikeReaction(combat, chosen, mover, undefined).catch(() => {});
    await flush();
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound.mock.calls[0][0]).toBe(slot ? PACK : OWN);
  });
});
