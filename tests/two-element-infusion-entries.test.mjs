// #2169: the Two-Element Infusion vocabulary entry and the pair-blast entries. The system class is faked (see
// tests/helpers/elemental-blast-fixture.mjs: configs verified live for a level-5 air kineticist, the rest read from the pf2e source);
// every config comes both in the LIVE shape (range { max }, damageTypes [{ value }]) and the plain schema shape (number, strings).
// No real two-element blast has ever run live: the pair entries are UNVERIFIED LIVE.
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { computeInfusionEntries, pairBlastEntries, blastVocabulary, TWO_ELEMENT_BLAST_CAP } from "../scripts/two-element-blast.mjs";
import { kineticist, liveConfig, schemaConfig, dts, foe, liveIwr, turn, fakeFactory, slugItem } from "./helpers/elemental-blast-fixture.mjs";

afterEach(() => { vi.restoreAllMocks(); delete globalThis.game; });
const audit = JSON.parse(readFileSync(new URL("./fixtures/kineticist-feat-audit.json", import.meta.url), "utf8"));
const DESCRIPTION = audit.entries.find((e) => e.slug === "two-element-infusion").description;

/** A two-element kineticist carrying the feat item (live item shape: `system.description.value`). */
function actorWith({ elements = ["fire", "water"], description = DESCRIPTION, feat = true, ...rest } = {}) {
  const a = kineticist({ elements, ...rest });
  if (feat) {
    const item = slugItem("two-element-infusion", "feat", { id: "tei1", name: "Two-Element Infusion", system: { slug: "two-element-infusion", description: { value: description }, traits: { value: ["infusion", "kineticist"] } } });
    a.itemTypes.feat.push(item);
    if (Array.isArray(a.items)) a.items.push(item); else a.items.contents.push(item);
  }
  return a;
}
const fireLive = (o = {}) => liveConfig({ element: "fire", dieFaces: 6, range: { increment: null, max: 60, label: "" }, damageTypes: dts("fire"), ...o });
const waterLive = (o = {}) => liveConfig({ element: "water", dieFaces: 8, range: { increment: null, max: 30, label: "" }, damageTypes: dts("cold"), ...o });
const firePlain = (o = {}) => schemaConfig({ element: "fire", dieFaces: 6, range: 60, damageTypes: ["fire"], ...o });
const waterPlain = (o = {}) => schemaConfig({ element: "water", dieFaces: 8, range: 30, damageTypes: ["cold"], ...o });
const opts = (configs, over = {}) => ({ actor: actorWith(), opponents: [foe()], ts: turn(), makeBlast: fakeFactory(configs), ...over });
const infusion = (configs, o = {}) => { const x = opts(configs, o); return computeInfusionEntries(x.actor, x.opponents, x.ts, 5, { makeBlast: x.makeBlast }); };
const pairs = (configs, o = {}) => { const x = opts(configs, o); return pairBlastEntries(x.actor, x.opponents, x.ts, 5, { makeBlast: x.makeBlast }); };
const vocab = (configs, o = {}) => { const x = opts(configs, o); return blastVocabulary(x.actor, x.opponents, x.ts, 5, { makeBlast: x.makeBlast }); };
const SHAPES = { live: [fireLive(), waterLive()], plain: [firePlain(), waterPlain()] };

describe("the infusion entry", () => {
  for (const [shape, configs] of Object.entries(SHAPES)) {
    it(`is a free action offered with two elements and an enemy (${shape} configs)`, () => {
      const out = infusion(configs);
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({ itemId: "tei1", slug: "two-element-infusion", name: "Two-Element Infusion", cost: 0 });
      expect(out[0].traits).toEqual(expect.any(Array));
      expect(out[0].effectSummary).toMatch(/next action.*Elemental Blast/i);
    });
  }
  it("is not offered without the feat, with one element, with the aura down, or for an NPC", () => {
    expect(infusion(SHAPES.live, { actor: actorWith({ feat: false }) })).toEqual([]);
    expect(infusion([fireLive()], { actor: actorWith({ elements: ["fire"] }) })).toEqual([]);
    expect(infusion(SHAPES.live, { actor: actorWith({ aura: false }) })).toEqual([]);
    expect(infusion(SHAPES.live, { actor: actorWith({ type: "npc" }) })).toEqual([]);
  });
  it("is not offered when the feat text changed (hash mismatch)", () => {
    expect(infusion(SHAPES.live, { actor: actorWith({ description: DESCRIPTION.replace("two of your", "three of your") }) })).toEqual([]);
  });
  it("is not offered while an infusion is already pending", () => {
    expect(infusion(SHAPES.live, { ts: { ...turn(), pendingInfusion: { slug: "two-element-infusion", setAtAction: 1 } } })).toEqual([]);
  });
  it("is not offered with no enemy in range or no action left for the blast", () => {
    expect(infusion(SHAPES.live, { opponents: [foe({ distanceFeet: 500 })] })).toEqual([]);
    expect(infusion(SHAPES.live, { opponents: [] })).toEqual([]);
    expect(infusion(SHAPES.live, { ts: turn(0) })).toEqual([]);
  });
  it("is not offered when only one of the two elements has a ready config", () => {
    expect(infusion([fireLive(), waterLive({ ready: false })])).toEqual([]);
  });
  it("a throwing blast factory offers nothing and never throws", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const x = opts(SHAPES.live);
    expect(computeInfusionEntries(x.actor, x.opponents, x.ts, 5, { makeBlast: () => { throw new Error("boom"); } })).toEqual([]);
  });
});

describe("the pair-blast entries", () => {
  for (const [shape, configs] of Object.entries(SHAPES)) {
    it(`carry both elements, the larger die and the larger range (${shape} configs)`, () => {
      const out = pairs(configs);
      expect(out.length).toBeGreaterThan(0);
      for (const e of out) expect(e).toMatchObject({ baseSlug: "two-element-blast", name: "Elemental Blast", targetId: "foe", elements: ["fire", "water"], damageTypes: ["fire", "cold"], dieFaces: 8, melee: false, rangeFeet: 60 });
      expect(out.map((e) => `${e.cost}/${e.oddHigher}`).sort()).toEqual(["1/0", "1/1", "2/0", "2/1"]);
      expect(out[0].preferred).toBe(true);
      expect(out.slice(1).every((e) => e.preferred === false)).toBe(true);
      expect(out[0].traits).toEqual(expect.arrayContaining(["fire", "water"]));
      expect(new Set(out.map((e) => e.slug)).size).toBe(out.length);
    });
  }
  it("a target out of the larger range gets none; one beyond only the smaller range still gets the larger", () => {
    expect(pairs(SHAPES.live, { opponents: [foe({ distanceFeet: 61 })] })).toEqual([]);
    expect(pairs(SHAPES.live, { opponents: [foe({ distanceFeet: 55 })] }).length).toBeGreaterThan(0); // water alone reaches 30 ft; the pair uses fire's 60
  });
  it("an adjacent enemy also gets the melee pair blast", () => {
    const out = pairs(SHAPES.live, { opponents: [foe({ distanceSquares: 1, distanceFeet: 5 })] });
    expect(out.some((e) => e.melee)).toBe(true);
    expect(out.some((e) => !e.melee)).toBe(true);
  });
  it("one entry per damage type of each element (a multi-type element), capped at TWO_ELEMENT_BLAST_CAP", () => {
    expect(TWO_ELEMENT_BLAST_CAP).toBe(8);
    const configs = [fireLive({ damageTypes: dts("fire", "bludgeoning") }), waterLive({ damageTypes: dts("cold", "piercing") })];
    const out = pairs(configs, { ts: turn(1) });
    expect(new Set(out.map((e) => e.damageTypes.join("+"))).size).toBe(4);
    const many = pairs(configs, { opponents: [foe({ distanceSquares: 1, distanceFeet: 5 })] });
    expect(many).toHaveLength(8);
  });
  it("two elements sharing a damage type are a legal pair, typed the same, with a single odd-total variant", () => {
    const out = pairs([fireLive({ element: "fire", damageTypes: dts("fire") }), liveConfig({ element: "metal", dieFaces: 6, range: { max: 60 }, damageTypes: dts("fire") })], { actor: actorWith({ elements: ["fire", "metal"] }), ts: turn(1) });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ damageTypes: ["fire", "fire"], oddHigher: 0 });
  });
  it("a target weak to one element's type is offered with that element's part higher first", () => {
    const weakToCold = foe({ actor: { attributes: { weaknesses: [liveIwr("cold", 5)], resistances: [], immunities: [] } } });
    const out = pairs(SHAPES.live, { opponents: [weakToCold], ts: turn(1) });
    expect(out.map((e) => e.oddHigher)).toEqual([1, 0]); // water's cold is element index 1
    const weakToFire = foe({ actor: { attributes: { weaknesses: [liveIwr("fire", 5)], resistances: [], immunities: [] } } });
    expect(pairs(SHAPES.live, { opponents: [weakToFire], ts: turn(1) }).map((e) => e.oddHigher)).toEqual([0, 1]);
    const resistsFire = foe({ actor: { attributes: { weaknesses: [], resistances: [liveIwr("fire", 5)], immunities: [] } } });
    expect(pairs(SHAPES.live, { opponents: [resistsFire], ts: turn(1) }).map((e) => e.oddHigher)).toEqual([1, 0]);
  });
  it("needs the feat, the aura and a ready config for each element; fail-closed", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(pairs(SHAPES.live, { actor: actorWith({ feat: false }) })).toEqual([]);
    expect(pairs(SHAPES.live, { actor: actorWith({ aura: false }) })).toEqual([]);
    expect(pairs([fireLive(), waterLive({ ready: false })])).toEqual([]);
    expect(pairs([fireLive()])).toEqual([]);
    const x = opts(SHAPES.live);
    expect(pairBlastEntries(x.actor, x.opponents, x.ts, 5, { makeBlast: () => { throw new Error("boom"); } })).toEqual([]);
  });
  it("one element's duplicate config is never paired with itself", () => {
    expect(pairs([fireLive(), fireLive()], { actor: actorWith({ elements: ["fire", "water"] }) })).toEqual([]);
  });
  it("a one-action turn offers only the 1-action blast", () => {
    expect(pairs(SHAPES.live, { ts: turn(1) }).every((e) => e.cost === 1)).toBe(true);
  });
});

describe("blastVocabulary: the three lists", () => {
  it("with no pending infusion: the single-element blasts and the infusion entry, no pair blasts", () => {
    const v = vocab(SHAPES.live);
    expect(v.elementalBlastEntries.length).toBeGreaterThan(0);
    expect(v.twoElementInfusionEntries).toHaveLength(1);
    expect(v.twoElementBlastEntries).toEqual([]);
  });
  it("with a pending infusion: only pair blasts (a plain blast would not be 'the next action is an Elemental Blast' with two elements)", () => {
    const v = vocab(SHAPES.live, { ts: { ...turn(), pendingInfusion: { slug: "two-element-infusion", setAtAction: 1 } } });
    expect(v.elementalBlastEntries).toEqual([]);
    expect(v.twoElementInfusionEntries).toEqual([]);
    expect(v.twoElementBlastEntries.length).toBeGreaterThan(0);
  });
  it("without the feat the single blasts are untouched and the other lists are empty", () => {
    const v = vocab(SHAPES.live, { actor: actorWith({ feat: false }) });
    expect(v.elementalBlastEntries.length).toBeGreaterThan(0);
    expect(v.twoElementInfusionEntries).toEqual([]);
    expect(v.twoElementBlastEntries).toEqual([]);
  });
  it("a throwing factory gives empty lists and never throws", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const x = opts(SHAPES.live);
    expect(blastVocabulary(x.actor, x.opponents, x.ts, 5, { makeBlast: () => { throw new Error("boom"); } })).toEqual({ elementalBlastEntries: [], twoElementBlastEntries: [], twoElementInfusionEntries: [] });
  });
});
