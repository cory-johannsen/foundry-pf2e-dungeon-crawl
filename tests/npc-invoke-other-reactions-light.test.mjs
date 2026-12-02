import { describe, it, expect, beforeEach, vi } from "vitest";
import { executeOverwhelmingLight } from "../scripts/dungeon-combat.mjs";

// #1027 Task 3: Overwhelming Light counteracts magical darkness with the
// item's own counteract rank 7 / modifier +23 (Monster Core, shining child).

const OVERWHELMING_LIGHT =
  "<p><strong>Trigger</strong> The shining child enters an area of magical darkness or begins its turn in an area of magical darkness</p>\n<hr />\n<p><strong>Effect</strong> The shining child attempts to counteract the magical darkness (counteract rank 7, counteract modifier [[/r 1d20+23 #Counteract]]{+23}).</p>";

function installStubs() {
  globalThis.foundry = { utils: { escapeHTML: (s) => String(s) } };
  globalThis.ChatMessage = {
    calls: [],
    create: async (data) => {
      ChatMessage.calls.push(data);
      return data;
    },
  };
  globalThis.game = { i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k } };
}

function makeCombat(round = 3) {
  const flags = {};
  return {
    id: "c1",
    round,
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => {
      flags[key] = value;
    },
    flags,
  };
}

const reactor = { id: "child", name: "Shining Child" };
const item = { id: "i1", name: "Overwhelming Light", system: { description: { value: OVERWHELMING_LIGHT } } };
// `rng` picks the d20 face: floor(rng * 20) + 1.
const FACE_20 = () => 0.99;
const FACE_1 = () => 0;

describe("executeOverwhelmingLight (#1027)", () => {
  beforeEach(installStubs);

  it("counteracts a lower-rank darkness spell, spends the reaction, announces, and removes the darkness", async () => {
    const combat = makeCombat();
    const remove = vi.fn().mockResolvedValue(undefined);
    const result = await executeOverwhelmingLight(combat, reactor, { name: "Darkness", rank: 4, dc: 25 }, { rng: FACE_20, item, remove });
    expect(result.counteracted).toBe(true);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(combat.flags.reactionUsed).toEqual({ child: 3 });
    expect(ChatMessage.calls).toHaveLength(1);
    expect(ChatMessage.calls[0].content).toContain("Shining Child");
    expect(ChatMessage.calls[0].content).toContain("Overwhelming Light");
  });

  it("uses the item's own counteract rank and modifier: a rank-9 darkness is out of reach of a success at rank 7", async () => {
    // Natural 20 + 23 = 43 vs DC 40: a success; rank 9 > 7 + 1, so it fails.
    const remove = vi.fn();
    const result = await executeOverwhelmingLight(makeCombat(), reactor, { name: "Deeper Darkness", rank: 9, dc: 40 }, { rng: () => 0.9, item, remove });
    expect(result.degree).toBe("success");
    expect(result.counteracted).toBe(false);
    expect(remove).not.toHaveBeenCalled();
  });

  it("reads the modifier from the item text (+23), not a hardcoded value", async () => {
    // Face 10 + 23 = 33 vs DC 33 is a success; with a +0 placeholder it would not be.
    const result = await executeOverwhelmingLight(makeCombat(), reactor, { rank: 4, dc: 33 }, { rng: () => 0.45, item });
    expect(result.total).toBe(33);
    expect(result.counteracted).toBe(true);
  });

  it("falls back to the registry row's rank and modifier when no item is given", async () => {
    const result = await executeOverwhelmingLight(makeCombat(), reactor, { rank: 4, dc: 33 }, { rng: () => 0.45 });
    expect(result.total).toBe(33);
  });

  it("a failed check leaves the darkness and still spends the reaction", async () => {
    const combat = makeCombat();
    const remove = vi.fn();
    const result = await executeOverwhelmingLight(combat, reactor, { rank: 4, dc: 60 }, { rng: FACE_1, item, remove });
    expect(result.counteracted).toBe(false);
    expect(remove).not.toHaveBeenCalled();
    expect(combat.flags.reactionUsed).toEqual({ child: 3 });
    expect(ChatMessage.calls).toHaveLength(1);
  });

  it("counteract rank comes from the effect's level when it has no rank (half level, rounded up)", async () => {
    // Level 13 effect -> rank 7: a success counteracts it (7 <= 7 + 1).
    const result = await executeOverwhelmingLight(makeCombat(), reactor, { level: 13, dc: 20 }, { rng: FACE_20, item });
    expect(result.counteracted).toBe(true);
  });

  it("with no DC for the darkness it rolls nothing and spends nothing", async () => {
    const combat = makeCombat();
    const result = await executeOverwhelmingLight(combat, reactor, { name: "Darkness", rank: 4 }, { rng: FACE_20, item });
    expect(result.counteracted).toBe(false);
    expect(result.reason).toBe("no-dc");
    expect(combat.flags.reactionUsed).toBeUndefined();
    expect(ChatMessage.calls).toHaveLength(0);
  });

  it("a failing removal never throws and is reported to the GM", async () => {
    const remove = vi.fn().mockRejectedValue(new Error("gone"));
    const result = await executeOverwhelmingLight(makeCombat(), reactor, { rank: 4, dc: 25 }, { rng: FACE_20, item, remove });
    expect(result.counteracted).toBe(true);
    expect(result.removed).toBe(false);
  });
});
