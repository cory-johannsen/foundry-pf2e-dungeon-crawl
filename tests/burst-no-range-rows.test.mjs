import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { parseSaveAbility } from "../scripts/npc-ability-parse.mjs";
import { validateSaveOverridesTable, setSaveOverridesTable } from "../scripts/npc-save-overrides-table.mjs";

// #2450: bursts that state a size and no range. Two reviewed rows read the burst's size as the range of its centre
// (rangeFeet: 30); the default parser still refuses a burst with no range and no row. Row content is exactly the
// owner-approved content (#2450 comment 7853447806).
const SLICE = JSON.parse(readFileSync(new URL("./fixtures/npc-burst-no-range-slice.json", import.meta.url), "utf8")).entries;
const SHIPPED = JSON.parse(readFileSync(new URL("../data/npc-save-overrides.json", import.meta.url), "utf8"));
const { entries: TABLE, problems } = validateSaveOverridesTable(SHIPPED);
const VROCK = "14c00c9731c628", LAUGH = "0eb60f756183f9";
const itemOf = (h) => structuredClone(SLICE.find((e) => e.descriptionHash === h).item);
const parse = (h) => parseSaveAbility(itemOf(h));
const conds = (d) => d.conditions.map((c) => [c.slug, c.value, c.durationSeconds]);
const APPROVED = "https://github.com/cory-johannsen/foundry-pf2e-dungeon-crawl/issues/2450#issuecomment-7853447806";

beforeEach(() => setSaveOverridesTable(TABLE));
afterEach(() => setSaveOverridesTable([]));

describe("the two rows (#2450)", () => {
  it("validate, pin the real texts and carry the owner approval", () => {
    expect(problems).toEqual([]);
    for (const h of [VROCK, LAUGH]) {
      const e = TABLE.find((x) => x.descriptionHash === h);
      expect(e, h).toBeTruthy();
      expect(e.approvedBy).toBe(APPROVED);
      expect(e.reviewer).toMatch(/burst/i);
      expect(descriptionHash(itemOf(h).system.description.value)).toBe(h);
      expect(e.fixture).toEqual({ name: e.name, descriptionHash: h });
    }
  });
  it.each([VROCK, LAUGH])("%s is offered automatically from the reviewed table", (h) => {
    expect(parse(h)).toMatchObject({ mode: "auto", family: "override", reportReasons: [] });
  });
  it("Stunning Screech (Vrock): burst 30 ft with its size as the range, Fortitude DC 28, demons spared, Stunned 2 / 3", () => {
    const d = parse(VROCK);
    expect(d.save).toBe("fortitude");
    expect(d.dc).toBe(28);
    expect(d.shape).toEqual({ areaType: "burst", distanceFeet: 30, rangeFeet: 30 });
    expect(d.targetFilter).toEqual({ excludeTraits: ["demon"], excludeNames: [], livingOnly: false });
    expect(d.degrees.criticalSuccess.none).toBe(true);
    expect(d.degrees.success.none).toBe(true);
    expect(conds(d.degrees.failure)).toEqual([["stunned", 2, null]]);
    expect(conds(d.degrees.criticalFailure)).toEqual([["stunned", 3, null]]);
    expect(d.frequency).toMatchObject({ max: 1, per: "PT1M" });
  });
  it("Otherworldly Laugh (Korred): burst 30 ft, Fortitude DC 21, fey spared, Slowed 1 for a round, Stunned 1 only on a critical failure", () => {
    const d = parse(LAUGH);
    expect(d.save).toBe("fortitude");
    expect(d.dc).toBe(21);
    expect(d.shape).toEqual({ areaType: "burst", distanceFeet: 30, rangeFeet: 30 });
    expect(d.targetFilter).toEqual({ excludeTraits: ["fey"], excludeNames: [], livingOnly: false });
    expect(d.degrees.criticalSuccess.none).toBe(true);
    expect(d.degrees.success.none).toBe(true);
    expect(conds(d.degrees.failure)).toEqual([["slowed", 1, 6]]);
    expect(conds(d.degrees.criticalFailure)).toEqual([["stunned", 1, null]]);
    expect(d.frequency).toMatchObject({ max: 3, per: "day" });
  });
});

describe("a burst with no stated range and no reviewed row is still not offered", () => {
  it.each([VROCK, LAUGH])("%s with no row", (h) => {
    setSaveOverridesTable([]);
    expect(parse(h)).toBeNull();
  });
  it.each([VROCK, LAUGH])("%s: a reviewed shape that is not a burst with a range does not rescue it", (h) => {
    for (const shape of [{ areaType: "burst", distanceFeet: 30 }, { areaType: "emanation", distanceFeet: 30, rangeFeet: 30 }, undefined]) {
      const rows = structuredClone(TABLE).map((e) => {
        if (e.descriptionHash !== h) return e;
        if (shape) e.descriptor.shape = shape; else delete e.descriptor.shape;
        return e;
      });
      setSaveOverridesTable(rows);
      expect(parse(h), JSON.stringify(shape)).toBeNull();
    }
  });
  it.each([VROCK, LAUGH])("%s with its text changed after review", (h) => {
    const item = itemOf(h);
    item.system.description.value = item.system.description.value.replace("must attempt", "must each attempt");
    expect(parseSaveAbility(item)).toBeNull();
  });
});

// The real candidate builder (computeReadyNpcAbilities, the same call getPendingAgentTurn makes) with the real pack
// items. Live shape: an item in `actor.items` (a Collection) with `frequency.value` prepared from `max`; plain shape:
// `actor.itemTypes.action` with the compendium's source data.
import { computeReadyNpcAbilities } from "../scripts/dungeon-combat.mjs";

const liveItem = (h, id) => {
  const src = itemOf(h);
  const f = src.system.frequency;
  return { id, name: src.name, slug: null, type: "action", system: { ...src.system, frequency: { ...f, value: f.max } } };
};
const combatNow = { getFlag: () => undefined, round: 1 };
const offered = (actor) => computeReadyNpcAbilities(combatNow, { id: "c1", actor });

describe("offered through the real candidate builder (#2450)", () => {
  beforeEach(() => { globalThis.game = { time: { worldTime: 1000 } }; });
  it.each([[VROCK, "stunning-screech", 28], [LAUGH, "otherworldly-laugh", 21]])("%s is offered as a 30-ft burst whose centre may be 30 ft away (live-shaped items in actor.items)", (h, slug) => {
    const actor = { items: new Map([["i1", liveItem(h, "i1")]]) };
    actor.items[Symbol.iterator] = function* () { yield* this.values(); };
    const { readyAreaAbilities } = offered(actor);
    expect(readyAreaAbilities).toEqual([expect.objectContaining({ itemId: "i1", slug, mode: "auto", areaType: "burst", distanceFeet: 30, rangeFeet: 30 })]);
  });
  it.each([[VROCK, "stunning-screech"], [LAUGH, "otherworldly-laugh"]])("%s is offered from itemTypes.action as well (plain shape, uses prepared)", (h, slug) => {
    const { readyAreaAbilities } = offered({ itemTypes: { action: [liveItem(h, "i1")] } });
    expect(readyAreaAbilities.map((a) => [a.slug, a.rangeFeet])).toEqual([[slug, 30]]);
  });
  it.each([VROCK, LAUGH])("%s is not offered with no reviewed row (a burst with no range stays refused)", (h) => {
    setSaveOverridesTable([]);
    const { readyAreaAbilities, readySingleTargetAbilities } = offered({ itemTypes: { action: [liveItem(h, "i1")] } });
    expect(readyAreaAbilities).toEqual([]);
    expect(readySingleTargetAbilities).toEqual([]);
  });
  it.each([VROCK, LAUGH])("%s is not offered once its text changes after review", (h) => {
    const it1 = liveItem(h, "i1");
    it1.system.description.value = it1.system.description.value.replace("must attempt", "must each attempt");
    expect(offered({ itemTypes: { action: [it1] } }).readyAreaAbilities).toEqual([]);
  });
});
