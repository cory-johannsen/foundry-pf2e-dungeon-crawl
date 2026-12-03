import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  chariotDestroyedBy,
  chariotState,
  isOstovite,
  ostoviteDefinition,
  isRiderTargeted,
  strikeAvailable,
  scuttleCandidates,
  scoreScuttleCell,
  pickScuttleCell,
  COVER_BONUS,
  ADJACENT_PENALTY,
  HAZARD_PENALTY,
  STRIDE_MARGIN,
  CHARIOT_DESTROYED_FLAG,
} from "../scripts/ostovite-chariot.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = load("data/ostovite-chariot.json");
const riderTable = load("data/ostovite-rider-targeting.json");
const fixture = load("tests/fixtures/ostovite-monster-core-2.json");
const ajv = new Ajv({ allErrors: true, strict: false });

const itemOf = (name) => fixture.items.find((i) => i.name === name);

/** An actor shaped like the real ostovite: its Bone Chariot item text from the pack. */
function ostoviteActor({ chariotHtml = itemOf("Bone Chariot").system.description.value, flags = {}, name = "Ostovite", slug = "ostovite" } = {}) {
  return {
    name,
    slug,
    items: [
      { name: "Bone Chariot", type: "action", system: { description: { value: chariotHtml } } },
      { name: "Scuttle Away", type: "action", system: { description: { value: itemOf("Scuttle Away").system.description.value } } },
    ],
    getFlag: (_m, key) => flags[key],
  };
}

describe("reviewed ostovite data (#1156)", () => {
  it("validates against its schemas", () => {
    const v1 = ajv.compile(load("data/schema/ostovite-chariot.schema.json"));
    expect(v1(table), JSON.stringify(v1.errors)).toBe(true);
    const v2 = ajv.compile(load("data/schema/ostovite-rider-targeting.schema.json"));
    expect(v2(riderTable), JSON.stringify(v2.errors)).toBe(true);
    expect(riderTable.entries).toEqual([]);
  });

  it("pins the real Monster Core 2 item text (fixture) by hash", () => {
    const def = table.definitions[0];
    expect(def.chariotItem.descriptionHash).toBe(descriptionHash(itemOf("Bone Chariot").system.description.value));
    expect(def.reactionItem.descriptionHash).toBe(descriptionHash(itemOf("Scuttle Away").system.description.value));
  });

  it("records the verified stat-block transition", () => {
    const def = table.definitions[0];
    expect(def.destroyed.size).toBe("tiny");
    expect(def.destroyed.weaknesses).toEqual(
      expect.arrayContaining([
        { type: "mental", value: 5 },
        { type: "physical", value: 5 },
        { type: "holy", value: 5 },
      ]),
    );
    expect(def.chariotOnlyStrikes).toEqual(["bone-spike"]);
    // the native rule element the destroyed state turns off
    const rule = itemOf("Bone Chariot").system.rules.find((r) => r.key === "RollOption");
    expect(rule.option).toBe(def.chariotItem.rollOption);
    expect(rule.toggleable).toBe(true);
  });
});

describe("chariotDestroyedBy", () => {
  const base = { hpBefore: 30, hpAfter: 30, maxHp: 30, critical: false, targetedRider: false, alreadyDestroyed: false };
  const run = (o) => chariotDestroyedBy({ ...base, ...o });

  it("is not destroyed exactly at half, destroyed one below", () => {
    expect(run({ hpBefore: 40, hpAfter: 30, maxHp: 60 })).toEqual({ destroyed: false });
    expect(run({ hpBefore: 40, hpAfter: 29, maxHp: 60 })).toEqual({ destroyed: true, cause: "belowHalf" });
    expect(run({ hpBefore: 29, hpAfter: 20, maxHp: 60 })).toEqual({ destroyed: false });
  });
  it("uses the unrounded half for odd max HP", () => {
    expect(run({ hpBefore: 20, hpAfter: 16, maxHp: 31 })).toEqual({ destroyed: false });
    expect(run({ hpBefore: 20, hpAfter: 15, maxHp: 31 })).toEqual({ destroyed: true, cause: "belowHalf" });
    // 15.5 boundary: before 16 (>= 15.5) -> after 15 (< 15.5)
    expect(run({ hpBefore: 16, hpAfter: 15, maxHp: 31 })).toEqual({ destroyed: true, cause: "belowHalf" });
    // before already below the unrounded half does not re-trigger
    expect(run({ hpBefore: 15, hpAfter: 10, maxHp: 31 })).toEqual({ destroyed: false });
  });
  it("destroys on a critical hit that reduced HP, at full HP", () => {
    expect(run({ hpBefore: 30, hpAfter: 25, critical: true })).toEqual({ destroyed: true, cause: "critical" });
  });
  it("a critical hit that did not reduce HP does not destroy", () => {
    expect(run({ hpBefore: 30, hpAfter: 30, critical: true })).toEqual({ destroyed: false });
    expect(run({ hpBefore: 20, hpAfter: 25, critical: true })).toEqual({ destroyed: false });
  });
  it("healing and HP increases never destroy", () => {
    expect(run({ hpBefore: 10, hpAfter: 20 })).toEqual({ destroyed: false });
  });
  it("a targeted-rider hit never destroys, even a crit below half", () => {
    expect(run({ hpBefore: 30, hpAfter: 5, critical: true, targetedRider: true })).toEqual({ destroyed: false });
  });
  it("an already destroyed chariot never re-triggers", () => {
    expect(run({ hpBefore: 30, hpAfter: 5, critical: true, alreadyDestroyed: true })).toEqual({ destroyed: false });
  });
  it("missing or non-finite numbers are a no-op", () => {
    expect(run({ hpBefore: undefined })).toEqual({ destroyed: false });
    expect(run({ hpAfter: NaN, critical: true })).toEqual({ destroyed: false });
    expect(run({ maxHp: Infinity })).toEqual({ destroyed: false });
    expect(run({ maxHp: 0, hpBefore: 1, hpAfter: 0 })).toEqual({ destroyed: false });
  });
  it("both triggers at once report the critical cause", () => {
    expect(run({ hpBefore: 20, hpAfter: 5, critical: true })).toEqual({ destroyed: true, cause: "critical" });
  });
  it("a lethal drop below half still reports a destruction", () => {
    expect(run({ hpBefore: 20, hpAfter: 0 })).toEqual({ destroyed: true, cause: "belowHalf" });
  });
});

describe("isOstovite / chariotState", () => {
  it("is an ostovite only with the matching slug AND the pinned Bone Chariot text", () => {
    expect(isOstovite(ostoviteActor(), table)).toBe(true);
    expect(ostoviteDefinition(ostoviteActor(), table).slug).toBe("ostovite");
  });
  it("matches by name when the slug is absent", () => {
    expect(isOstovite(ostoviteActor({ slug: null, name: "Ostovite" }), table)).toBe(true);
    expect(isOstovite(ostoviteActor({ slug: null, name: "Ostovite Hatchling" }), table)).toBe(false);
  });
  it("is not an ostovite when the Bone Chariot text drifted", () => {
    expect(isOstovite(ostoviteActor({ chariotHtml: "<p>changed</p>" }), table)).toBe(false);
  });
  it("is not an ostovite without the item or with another slug", () => {
    const bare = ostoviteActor();
    bare.items = [];
    expect(isOstovite(bare, table)).toBe(false);
    expect(isOstovite(ostoviteActor({ slug: "goblin", name: "Goblin" }), table)).toBe(false);
    expect(isOstovite(null, table)).toBe(false);
    expect(isOstovite(ostoviteActor(), null)).toBe(false);
  });
  it("derives the state from the flag", () => {
    expect(chariotState(ostoviteActor(), table)).toBe("intact");
    expect(chariotState(ostoviteActor({ flags: { [CHARIOT_DESTROYED_FLAG]: { round: 2, cause: "critical" } } }), table)).toBe("destroyed");
    expect(chariotState(ostoviteActor({ slug: "goblin", name: "Goblin" }), table)).toBe("notOstovite");
  });
});

describe("isRiderTargeted", () => {
  const message = (options, slug) => ({ flags: { pf2e: { context: { options }, origin: { rollOptions: slug ? [`item:slug:${slug}`] : [] } } } });
  it("is false for the shipped (empty) table", () => {
    expect(isRiderTargeted(message(["target:ostovite-rider"], "spirit-blast"), riderTable)).toBe(false);
  });
  it("matches a seeded roll option or item slug", () => {
    const seeded = { entries: [{ rollOption: "target:ostovite-rider", note: "x" }, { itemSlug: "spirit-blast", note: "y" }] };
    expect(isRiderTargeted(message(["target:ostovite-rider"]), seeded)).toBe(true);
    expect(isRiderTargeted(message([], "spirit-blast"), seeded)).toBe(true);
    expect(isRiderTargeted(message(["other"], "fireball"), seeded)).toBe(false);
  });
  it("an unreadable message is not targeted", () => {
    expect(isRiderTargeted(null, { entries: [{ rollOption: "a", note: "n" }] })).toBe(false);
    expect(isRiderTargeted({}, { entries: [{ rollOption: "a", note: "n" }] })).toBe(false);
  });
});

describe("strikeAvailable", () => {
  const spike = (extra = {}) => ({ item: { slug: "bone-spike", getFlag: () => undefined, ...extra } });
  const chariotOnlyFlagged = { item: { slug: "weird", getFlag: (_m, k) => (k === "chariotOnly" ? true : undefined) } };
  it("hides a chariotOnly Strike when destroyed and shows it when intact", () => {
    expect(strikeAvailable(chariotOnlyFlagged, "destroyed")).toBe(false);
    expect(strikeAvailable(chariotOnlyFlagged, "intact")).toBe(true);
  });
  it("hides the reviewed Bone Spike slug even if the mark was never written", () => {
    expect(strikeAvailable(spike(), "destroyed")).toBe(false);
    expect(strikeAvailable(spike(), "intact")).toBe(true);
  });
  it("never hides other Strikes", () => {
    expect(strikeAvailable({ item: { slug: "mandibles", getFlag: () => undefined } }, "destroyed")).toBe(true);
    expect(strikeAvailable({}, "destroyed")).toBe(true);
  });
});

describe("scuttle cell enumeration and scoring", () => {
  // walkable: any cell within the 11x11 board is a straight-line path of its Chebyshev length.
  const board = (blocked = []) => (cell) => {
    if (Math.abs(cell.gx) > 5 || Math.abs(cell.gy) > 5) return null;
    if (blocked.some((b) => b.gx === cell.gx && b.gy === cell.gy)) return null;
    const len = Math.max(Math.abs(cell.gx), Math.abs(cell.gy));
    const steps = Array.from({ length: len }, (_, i) => ({
      gx: Math.round((cell.gx * (i + 1)) / len),
      gy: Math.round((cell.gy * (i + 1)) / len),
    }));
    return { cost: len, steps };
  };
  const origin = { gx: 0, gy: 0 };

  it("exports the documented constants", () => {
    expect([COVER_BONUS, ADJACENT_PENALTY, HAZARD_PENALTY, STRIDE_MARGIN]).toEqual([2, 3, 4, 2]);
  });
  it("enumerates 8 Step cells (5 ft) and Stride cells up to the speed (25 ft)", () => {
    const { step, stride } = scuttleCandidates({ origin, speedFeet: 25, gridDistanceFt: 5, walkable: board() });
    expect(step).toHaveLength(8);
    expect(step.every((c) => c.mode === "step")).toBe(true);
    // Chebyshev radius 2..5 = 11*11 - 3*3 = 112
    expect(stride).toHaveLength(112);
    expect(stride.every((c) => c.mode === "stride")).toBe(true);
    expect(stride.every((c) => Math.max(Math.abs(c.cell.gx), Math.abs(c.cell.gy)) <= 5)).toBe(true);
  });
  it("is deterministic and skips unreachable cells; speed 0 gives only nothing", () => {
    const a = scuttleCandidates({ origin, speedFeet: 25, gridDistanceFt: 5, walkable: board([{ gx: 1, gy: 0 }]) });
    const b = scuttleCandidates({ origin, speedFeet: 25, gridDistanceFt: 5, walkable: board([{ gx: 1, gy: 0 }]) });
    expect(a).toEqual(b);
    expect(a.step).toHaveLength(7);
    const none = scuttleCandidates({ origin, speedFeet: 0, gridDistanceFt: 5, walkable: board() });
    expect(none.stride).toEqual([]);
    expect(none.step).toHaveLength(8);
  });
  it("a Stride costing more than the speed is excluded", () => {
    const walkable = (cell) => ({ cost: 99, steps: [cell] });
    const { stride } = scuttleCandidates({ origin, speedFeet: 25, gridDistanceFt: 5, walkable });
    expect(stride).toEqual([]);
  });
  it("a one-square move through difficult terrain is a Stride, not a Step", () => {
    const walkable = (cell) => (Math.max(Math.abs(cell.gx), Math.abs(cell.gy)) === 1 ? { cost: 2, steps: [cell] } : null);
    const { step, stride } = scuttleCandidates({ origin, speedFeet: 25, gridDistanceFt: 5, walkable });
    expect(step).toEqual([]);
    expect(stride).toHaveLength(8);
  });

  const opp = (gx, gy) => ({ gx, gy, gw: 1, gh: 1 });
  it("scores distance to the nearest opponent", () => {
    expect(scoreScuttleCell({ gx: 4, gy: 0 }, { opponents: [opp(0, 0)] })).toBe(4);
    expect(scoreScuttleCell({ gx: 4, gy: 0 }, { opponents: [opp(0, 0), opp(5, 0)] })).toBe(1 - ADJACENT_PENALTY);
  });
  it("adds the cover bonus when every opponent is blocked, once", () => {
    const base = scoreScuttleCell({ gx: 3, gy: 0 }, { opponents: [opp(0, 0)] });
    expect(scoreScuttleCell({ gx: 3, gy: 0 }, { opponents: [opp(0, 0)], coverFn: () => true })).toBe(base + COVER_BONUS);
    expect(scoreScuttleCell({ gx: 3, gy: 0 }, { opponents: [opp(0, 0), opp(9, 9)], coverFn: (_c, o) => o.gx === 0 })).toBe(
      scoreScuttleCell({ gx: 3, gy: 0 }, { opponents: [opp(0, 0), opp(9, 9)] }),
    );
  });
  it("penalises adjacency per adjacent opponent and hazard cells", () => {
    expect(scoreScuttleCell({ gx: 1, gy: 0 }, { opponents: [opp(0, 0), opp(2, 1)] })).toBe(1 - 2 * ADJACENT_PENALTY);
    expect(scoreScuttleCell({ gx: 4, gy: 0 }, { opponents: [opp(0, 0)], hazardFn: () => true })).toBe(4 - HAZARD_PENALTY);
  });
  it("a creature with no opponents scores zero", () => {
    expect(scoreScuttleCell({ gx: 4, gy: 0 }, { opponents: [] })).toBe(0);
  });

  const candidates = (cells, mode) => cells.map((cell) => ({ cell, mode, cost: Math.max(Math.abs(cell.gx), Math.abs(cell.gy)), steps: [cell] }));
  const score = (cell) => cell.gx; // farther east is better
  it("picks the Stride cell only when it beats the best Step by the margin", () => {
    const step = candidates([{ gx: 1, gy: 0 }], "step");
    const farther = candidates([{ gx: 1 + STRIDE_MARGIN, gy: 0 }], "stride");
    const closer = candidates([{ gx: 1 + STRIDE_MARGIN - 1, gy: 0 }], "stride");
    expect(pickScuttleCell({ step, stride: farther }, score).mode).toBe("stride");
    expect(pickScuttleCell({ step, stride: closer }, score).mode).toBe("step");
  });
  it("falls back to whichever kind exists, and to null when none", () => {
    expect(pickScuttleCell({ step: [], stride: candidates([{ gx: 2, gy: 0 }], "stride") }, score).mode).toBe("stride");
    expect(pickScuttleCell({ step: candidates([{ gx: 1, gy: 0 }], "step"), stride: [] }, score).mode).toBe("step");
    expect(pickScuttleCell({ step: [], stride: [] }, score)).toBeNull();
  });
  it("breaks ties by score, then lower path cost, then lower gy, then lower gx", () => {
    const flat = () => 0;
    const tied = [
      { cell: { gx: 2, gy: 1 }, mode: "stride", cost: 2, steps: [] },
      { cell: { gx: 1, gy: 1 }, mode: "stride", cost: 2, steps: [] },
      { cell: { gx: 3, gy: 0 }, mode: "stride", cost: 3, steps: [] },
      { cell: { gx: 5, gy: 0 }, mode: "stride", cost: 2, steps: [] },
    ];
    // equal scores: lowest cost (2), then lowest gy (0 -> gx 5), regardless of input order
    expect(pickScuttleCell({ step: [], stride: tied }, flat).cell).toEqual({ gx: 5, gy: 0 });
    expect(pickScuttleCell({ step: [], stride: [...tied].reverse() }, flat).cell).toEqual({ gx: 5, gy: 0 });
    const sameRow = [
      { cell: { gx: 4, gy: 0 }, mode: "stride", cost: 2, steps: [] },
      { cell: { gx: 3, gy: 0 }, mode: "stride", cost: 2, steps: [] },
    ];
    expect(pickScuttleCell({ step: [], stride: sameRow }, flat).cell).toEqual({ gx: 3, gy: 0 });
  });
  it("same board gives the same cell, with all cells adjacent or hazardous it still picks the best", () => {
    const opponents = [opp(-1, 0)];
    const run = () => {
      const c = scuttleCandidates({ origin, speedFeet: 25, gridDistanceFt: 5, walkable: board() });
      return pickScuttleCell(c, (cell) => scoreScuttleCell(cell, { opponents, hazardFn: () => true }));
    };
    expect(run()).toEqual(run());
    expect(run().cell.gx).toBe(5);
  });
});
