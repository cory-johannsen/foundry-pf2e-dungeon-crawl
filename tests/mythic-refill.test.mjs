// #1117: the daily refill. The system's Rest for the Night does not restore
// mythic points, and pf2e 8.5.0 stores no per-calling start value (the calling
// feats carry only a GrantItem of Rewrite Fate -- verified against the
// classfeatures pack). The Mythic rules summary in the system's GM Screen
// journal says "Gain 3 at the start of a session, and can have 3 maximum", so
// the refill restores to the pool maximum.
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  callingStartValue,
  refillMythicPoints,
  resetMythicRefunds,
  resetGainWindows,
  evaluateGain,
  loadGainTable,
  MYTHIC_GAIN_FLAG,
} from "../scripts/mythic-points.mjs";

function actor({ id = "a1", type = "character", value = 1, max = 3, calling = true, used = { "avenger-of-envy": 5 }, feats = [] } = {}) {
  const flags = { [MYTHIC_GAIN_FLAG]: used };
  const a = {
    id,
    type,
    system: { resources: { mythicPoints: { value, max } } },
    itemTypes: { feat: [...(calling ? [{ slug: "hunters-calling", system: { category: "calling" } }] : []), ...feats.map((slug) => ({ slug }))], action: [] },
    update: vi.fn(async (patch) => {
      a.system.resources.mythicPoints.value = patch["system.resources.mythicPoints.value"];
    }),
    getFlag: vi.fn((_m, key) => flags[key] ?? null),
    unsetFlag: vi.fn(async (_m, key) => {
      delete flags[key];
    }),
    flags,
  };
  return a;
}

beforeEach(() => {
  resetMythicRefunds();
  resetGainWindows();
});

describe("callingStartValue", () => {
  it("is the pool maximum with source 'max' (no start value is stored on a calling)", () => {
    expect(callingStartValue(actor({ max: 3 }))).toEqual({ value: 3, source: "max", hasCalling: true });
  });
  it("notes when no calling item is found", () => {
    expect(callingStartValue(actor({ calling: false }))).toEqual({ value: 3, source: "max", hasCalling: false });
  });
  it("is null for a non-mythic actor or an NPC", () => {
    expect(callingStartValue(actor({ max: 0, value: 0 }))).toBeNull();
    expect(callingStartValue(actor({ type: "npc" }))).toBeNull();
  });
});

describe("refillMythicPoints", () => {
  it("restores each mythic actor to its start value and clears the gain windows", async () => {
    const a = actor({ value: 0 });
    const result = await refillMythicPoints([a]);
    expect(a.system.resources.mythicPoints.value).toBe(3);
    expect(a.unsetFlag).toHaveBeenCalledWith("pf2e-dungeon-crawl", MYTHIC_GAIN_FLAG);
    expect(result.refilled).toEqual([{ id: "a1", before: 0, after: 3, source: "max" }]);
    expect(result.notes).toEqual([]);
  });

  it("re-opens the day's gain window", async () => {
    const table = loadGainTable({ entries: [{ slug: "avenger-of-envy", trigger: "firstCritFailPerDay", amount: 1, kind: "save", sourceText: "x" }] });
    const a = actor({ value: 0, feats: ["avenger-of-envy"] });
    const message = { flags: { pf2e: { context: { type: "saving-throw", outcome: "criticalFailure" } } } };
    expect(evaluateGain({ actor: a, message, table, now: 1 })).toBeNull();
    await refillMythicPoints([a]);
    expect(evaluateGain({ actor: a, message, table, now: 1 })).toEqual({ slug: "avenger-of-envy", amount: 1 });
  });

  it("never lowers an actor already at (or above) the start value, but still clears the windows", async () => {
    const a = actor({ value: 3 });
    const result = await refillMythicPoints([a]);
    expect(a.update).not.toHaveBeenCalled();
    expect(a.unsetFlag).toHaveBeenCalled();
    expect(result.refilled).toEqual([]);
  });

  it("leaves non-mythic actors and NPCs completely alone", async () => {
    const npc = actor({ id: "n", type: "npc" });
    const plain = actor({ id: "p", max: 0, value: 0 });
    const result = await refillMythicPoints([npc, plain]);
    for (const a of [npc, plain]) {
      expect(a.update).not.toHaveBeenCalled();
      expect(a.unsetFlag).not.toHaveBeenCalled();
    }
    expect(result).toEqual({ refilled: [], notes: [] });
  });

  it("notes a mythic character with no calling item", async () => {
    const a = actor({ value: 1, calling: false });
    const result = await refillMythicPoints([a]);
    expect(a.system.resources.mythicPoints.value).toBe(3);
    expect(result.notes).toEqual([expect.stringContaining("no Calling")]);
  });

  it("never throws: a failed write is noted and the others still refill", async () => {
    const bad = actor({ id: "bad", value: 0 });
    bad.update.mockRejectedValueOnce(new Error("write failed"));
    const good = actor({ id: "good", value: 0 });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await refillMythicPoints([bad, good]);
    err.mockRestore();
    expect(good.system.resources.mythicPoints.value).toBe(3);
    expect(result.notes).toEqual([expect.stringContaining("bad")]);
    expect(result.refilled.map((r) => r.id)).toEqual(["good"]);
  });

  it("tolerates an empty or missing list", async () => {
    expect(await refillMythicPoints([])).toEqual({ refilled: [], notes: [] });
    expect(await refillMythicPoints(undefined)).toEqual({ refilled: [], notes: [] });
  });
});
