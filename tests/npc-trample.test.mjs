import { describe, it, expect } from "vitest";
import { parseMovementAbility } from "../scripts/npc-move-parse.mjs";
import { describeNpcMove } from "../scripts/npc-move-parse.mjs";
import { parseTrample, sizeAtMost, SIZE_ORDER, trampleSetAlong, rankTrampleRoutes, trampleMultiplier, trampleBudget, describeTrampleResult, TRAMPLE_OUTCOME_TEXT } from "../scripts/npc-trample.mjs";

// #986: real compendium text (Centaur Herbalist, Warsworn-style, Stegosaurus).
const TOKEN = "@Localize[PF2E.NPC.Abilities.Glossary.Trample]";
const item = (body, { name = "Trample", actions = 3, actionType = "action" } = {}) => ({
  type: "action",
  name,
  system: { actionType: { value: actionType }, actions: { value: actions }, description: { value: body }, traits: { value: [] } },
});
const form = (size, limb, dc, extra = "") => `<p>${size} or smaller, ${limb}, @Check[reflex|dc:${dc}|basic]${extra}</p><hr /><p>${TOKEN}</p>`;

describe("trample recognition (#986)", () => {
  it("recognizes the glossary form (Centaur Herbalist)", () => {
    const parsed = parseMovementAbility(item(form("Medium", "hoof", 18)));
    expect(parsed).toMatchObject({ cost: 3, mode: "auto", plan: { kind: "trample", speedFactor: 2, maxSize: "med", limb: "hoof", save: "reflex", dc: 18 } });
  });
  it("recognizes an unusual limb name and the trailing 'save' variant", () => {
    expect(parseMovementAbility(item(form("Huge", "corpse wave", 37))).plan).toMatchObject({ maxSize: "huge", limb: "corpse wave", dc: 37 });
    expect(parseTrample(item(form("Medium", "hoof", 25, " save"))).plan.limb).toBe("hoof");
    expect(parseTrample(item(`<p>Large or smaller, foot, @Check[reflex|dc:25|basic]</p>\n<p>${TOKEN}</p>`, { name: "Rolling Thunder Trample" })).plan.maxSize).toBe("lg");
  });
  it("returns null for another save, an extra sentence, an unknown size, a rider, or no glossary link", () => {
    expect(parseTrample(item(form("Medium", "hoof", 18).replace("reflex", "fortitude")))).toBeNull();
    expect(parseTrample(item(form("Medium", "hoof", 18, ". It can also fly.")))).toBeNull();
    expect(parseTrample(item(form("Colossal", "hoof", 18)))).toBeNull();
    expect(parseTrample(item(`<p>Huge or smaller, claw, @Check[reflex|dc:42|basic] save. When Xotani Tramples, it can Stride up to triple its Speed.</p><hr /><p>${TOKEN}</p>`))).toBeNull();
    expect(parseTrample(item("<p>Medium or smaller, hoof, @Check[reflex|dc:18|basic]</p>", { name: "Gallop" }))).toBeNull();
    expect(parseTrample(item(form("Medium", "hoof", 18), { actionType: "reaction" }))).toBeNull();
  });
  it("accepts an ability named Trample without the token", () => {
    expect(parseTrample(item("<p>Medium or smaller, hoof, @Check[reflex|dc:18|basic]</p>"))?.plan.kind).toBe("trample");
  });
  it("describes itself for the reasoning model", () => {
    const { plan } = parseTrample(item(form("Large", "foot", 25)));
    expect(describeNpcMove(plan, { count: 3, targetName: "Fighter" })).toBe(
      "Trample: Stride up to double Speed toward Fighter, trampling 3 creatures of size lg or smaller (foot damage, basic Reflex DC 25)",
    );
  });
});

describe("size ordering (#986)", () => {
  it("'or smaller' includes smaller and equal sizes, excludes larger, for every pair", () => {
    for (let i = 0; i < SIZE_ORDER.length; i += 1) {
      for (let j = 0; j < SIZE_ORDER.length; j += 1) expect(sizeAtMost(SIZE_ORDER[j], SIZE_ORDER[i])).toBe(j <= i);
    }
    expect(sizeAtMost("bogus", "med")).toBe(false);
  });
});

describe("trample set and ranking (#986)", () => {
  const e = (id, gx, gy, gw = 1, gh = 1) => ({ id, footprint: { gx, gy, gw, gh } });
  it("counts each creature once, in entry order, including a multi-cell footprint clipped by a Large mover", () => {
    const cells = [{ gx: 1, gy: 0 }, { gx: 2, gy: 0 }, { gx: 3, gy: 0 }];
    const set = trampleSetAlong(cells, { gw: 2, gh: 2 }, [e("far", 9, 9), e("b", 3, 2), e("a", 1, 1), e("huge", 4, 1, 3, 3)]);
    // 2x2 mover at (3,0) covers y0-1 x3-4: clips the corner of the Huge (4,1) footprint; b at (3,2) is not touched.
    expect(set).toEqual(["a", "huge"]);
  });
  it("dedupes by trample set, ranks by count then length, drops empty sets, caps", () => {
    const routes = [
      { targetId: "t1", trampleIds: ["a"], length: 5 },
      { targetId: "t2", trampleIds: ["a"], length: 3 },
      { targetId: "t3", trampleIds: ["a", "b"], length: 9 },
      { targetId: "t4", trampleIds: [], length: 1 },
    ];
    expect(rankTrampleRoutes(routes).map((r) => r.targetId)).toEqual(["t3", "t2"]);
    const many = Array.from({ length: 10 }, (_v, i) => ({ targetId: `t${i}`, trampleIds: [`c${i}`], length: i }));
    expect(rankTrampleRoutes(many)).toHaveLength(6);
  });
  it("scales the shared roll by basic-save degree", () => {
    expect(["criticalSuccess", "success", "failure", "criticalFailure", null].map(trampleMultiplier)).toEqual([0, 0.5, 1, 2, 1]);
  });
  it("budgets double land Speed in squares", () => {
    expect(trampleBudget({ speedFactor: 2 }, { land: 25 })).toEqual({ mode: "land", squares: 10, feet: 50 });
    expect(trampleBudget({ speedFactor: 2 }, { fly: 60 })).toBeNull();
    // #2380: Keelhaul swims and Flying Wheel flies "as Trample"; the plan's mode picks the Speed, land stays the default
    expect(trampleBudget({ speedFactor: 2, mode: "swim" }, { land: 25, swim: 40 })).toEqual({ mode: "swim", squares: 16, feet: 80 });
    expect(trampleBudget({ speedFactor: 2, mode: "fly" }, { land: 25, fly: 60 })).toEqual({ mode: "fly", squares: 24, feet: 120 });
    expect(trampleBudget({ speedFactor: 2, mode: "swim" }, { land: 25 })).toBeNull();
    expect(trampleBudget({ speedFactor: 2, mode: "land" }, { land: 25, swim: 40 })).toEqual({ mode: "land", squares: 10, feet: 50 });
  });
});

describe("trample recognition: gates and case (#986)", () => {
  it("rejects a form-gated name and accepts capitalised wording", () => {
    expect(parseTrample(item(form("Large", "Foot", 40), { name: "Trample (Ooze Form Only)" }))).toBeNull();
    expect(parseTrample(item(form("Huge", "Wheel", 40).replace("Huge or smaller", "Huge or Smaller")))?.plan.limb).toBe("wheel");
  });
});

// #1347: the per-creature damage on the Trample card.
describe("describeTrampleResult (#1347)", () => {
  it("names the scaled damage, the scaling and the save outcome", () => {
    expect(describeTrampleResult({ name: "Goblin", outcome: "success", amount: 9 })).toBe("Goblin 9 damage (half, success)");
    expect(describeTrampleResult({ name: "Ogre", outcome: "failure", amount: 18 })).toBe("Ogre 18 damage (full, failure)");
    expect(describeTrampleResult({ name: "Elf", outcome: "criticalFailure", amount: 36 })).toBe("Elf 36 damage (double, critical failure)");
    expect(describeTrampleResult({ name: "Ogre", outcome: "criticalSuccess", amount: 0 })).toBe("Ogre 0 damage (none, critical success)");
  });
  it("a zero amount on a success still reads as a number", () => {
    expect(describeTrampleResult({ name: "Rat", outcome: "success", amount: 0 })).toBe("Rat 0 damage (half, success)");
  });
  it("a missing, NaN or non-number amount falls back to the old text", () => {
    for (const amount of [undefined, null, NaN, "9", Infinity]) {
      expect(describeTrampleResult({ name: "Goblin", outcome: "success", amount })).toBe("Goblin half damage");
    }
  });
  it("an unknown outcome falls back to full damage", () => {
    expect(describeTrampleResult({ name: "Goblin", outcome: "weird", amount: undefined })).toBe("Goblin full damage");
    expect(describeTrampleResult({ name: "Goblin", outcome: "weird", amount: 7 })).toBe("Goblin 7 damage (full, weird)");
  });
  it("exports the old outcome text table", () => {
    expect(TRAMPLE_OUTCOME_TEXT.criticalFailure).toBe("double damage");
  });
});
