import { describe, it, expect, afterEach, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validateBlindheimTable, blindheimEntryFor, setBlindheimTable, getBlindheimTable, lightFlagOf, lightOnChanges, lightOffChanges, isImmune,
  recordImmunity, immunityChanges, degreeEffect,
} from "../scripts/blindheim-light.mjs";
import { expandKeys, mergeInto } from "./helpers/foundry-flag-store.mjs";

// #2271 Task 1: the reviewed Blindheim table (Spotlight, pf2e 8.7.2) and its pure rules: the light switch (the prior light saved and restored
// exactly), the per-creature one-hour immunity, and the degree table. The items are the REAL pack documents
// (tests/fixtures/spotlight-real-items.json), not hand-typed texts.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const real = load("tests/fixtures/spotlight-real-items.json");
const raw = load("data/npc-blindheim-light.json");
const schema = load("data/schema/npc-blindheim-light.schema.json");
const MODULE_ID = "pf2e-dungeon-crawl";

const itemOf = (actor) => real.spotlight.find((s) => s.actor === actor).item;
let entries;
let problems;
let entry;
beforeAll(() => { ({ entries, problems } = validateBlindheimTable(raw)); entry = entries[0]; });
afterEach(() => setBlindheimTable(null));

describe("the shipped table", () => {
  it("validates against its JSON schema and the module validator, with one reviewed entry", () => {
    expect(new Ajv({ allErrors: true, strict: false }).compile(schema)(raw)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ key: "blindheim-light|spotlight", name: "Spotlight", descriptionHash: "0e4c2f92a78f30", cost: 1, bright: 30, dim: 60, save: { type: "fortitude", dc: 18 }, immunitySeconds: 3600 });
  });
  it("pins the real Blindheim and Throttled Blindheim items (identical text and hash), and nothing else named Spotlight", () => {
    for (const actor of ["Blindheim", "Throttled Blindheim"]) {
      const item = itemOf(actor);
      expect(descriptionHash(item.system.description.value)).toBe("0e4c2f92a78f30");
      expect(blindheimEntryFor(item, entries)?.key).toBe("blindheim-light|spotlight");
    }
    // the passive Spotlight (Clockwork Handler, Gold Tank Broker) and the Theater Phantasm's are never matched
    for (const actor of ["Clockwork Handler", "Gold Tank Broker", "Theater Phantasm"]) expect(blindheimEntryFor(itemOf(actor), entries)).toBeNull();
    expect(real.spotlight.find((s) => s.actor === "Gold Tank Broker").hash).toBe("019ac7a6e278af");
  });
  it("a changed text, a changed name or an empty table matches nothing", () => {
    const item = structuredClone(itemOf("Blindheim"));
    item.system.description.value += "<p>Extra.</p>";
    expect(blindheimEntryFor(item, entries)).toBeNull();
    expect(blindheimEntryFor({ ...itemOf("Blindheim"), name: "Spotlights" }, entries)).toBeNull();
    expect(blindheimEntryFor(itemOf("Blindheim"), [])).toBeNull();
    expect(blindheimEntryFor(null, entries)).toBeNull();
  });
  it("getBlindheimTable reads the table set through the seam, and is empty by default", () => {
    expect(getBlindheimTable()).toEqual([]);
    setBlindheimTable(entries);
    expect(getBlindheimTable()).toBe(entries);
    expect(blindheimEntryFor(itemOf("Blindheim"))?.key).toBe("blindheim-light|spotlight");
  });
});

describe("validateBlindheimTable rejects what the review does not cover", () => {
  const good = () => structuredClone(raw.entries[0]);
  const bad = (mutate) => validateBlindheimTable({ version: 1, entries: [(() => { const e = good(); mutate(e); return e; })()] });
  it.each([
    ["a key that is not blindheim-light|slug", (e) => { e.key = "ally-single|x"; }, /key must be/],
    ["an unknown field", (e) => { e.extra = 1; }, /unknown field/],
    ["a cost outside 1-3", (e) => { e.cost = 0; }, /cost/],
    ["a bright radius that is not a positive number", (e) => { e.bright = 0; }, /bright/],
    ["a dim radius smaller than the bright one", (e) => { e.dim = 20; }, /dim/],
    ["a save that is not Fortitude", (e) => { e.save.type = "reflex"; }, /save/],
    ["a DC that is not an integer", (e) => { e.save.dc = "18"; }, /dc/],
    ["a missing degree", (e) => { delete e.degrees.failure; }, /degrees/],
    ["a critical success with an effect", (e) => { e.degrees.criticalSuccess = { condition: "blinded", seconds: 6 }; }, /criticalSuccess/],
    ["a dice formula that is not 1dN", (e) => { e.degrees.failure.roundsFormula = "2d6"; }, /roundsFormula/],
    ["a condition outside dazzled and blinded", (e) => { e.degrees.success.condition = "frightened"; }, /condition/],
    ["a degree with both a fixed and a rolled duration", (e) => { e.degrees.failure.seconds = 6; }, /degrees\.failure/],
    ["an immunity that is not a positive number of seconds", (e) => { e.immunitySeconds = 0; }, /immunitySeconds/],
    ["no reviewer", (e) => { delete e.reviewer; }, /reviewer/],
    ["a fixture that differs from the entry", (e) => { e.fixture.cost = 2; }, /fixture/],
    ["a malformed hash (fixture kept equal)", (e) => { e.descriptionHash = "xyz"; e.fixture.descriptionHash = "xyz"; }, /14 hex digits/],
  ])("%s", (_what, mutate, re) => {
    const { entries: kept, problems: p } = bad(mutate);
    expect(kept).toEqual([]);
    expect(p.join("\n")).toMatch(re);
  });
  it("drops a duplicate key or duplicate name and hash, keeping the first; a non-table is a single problem", () => {
    const dup = validateBlindheimTable({ version: 1, entries: [good(), good()] });
    expect(dup.entries).toHaveLength(1);
    expect(dup.problems.join()).toMatch(/duplicate/);
    const sameKey = good();
    sameKey.name = "Other"; sameKey.fixture.name = "Other"; sameKey.descriptionHash = "aaaaaaaaaaaaaa"; sameKey.fixture.descriptionHash = "aaaaaaaaaaaaaa";
    const k = validateBlindheimTable({ version: 1, entries: [good(), sameKey] });
    expect(k.entries).toHaveLength(1);
    expect(k.problems.join()).toMatch(/duplicate key/);
    const samePin = good();
    samePin.key = "blindheim-light|second";
    const pn = validateBlindheimTable({ version: 1, entries: [good(), samePin] });
    expect(pn.entries).toHaveLength(1);
    expect(pn.problems.join()).toMatch(/duplicate name and descriptionHash/);
    expect(validateBlindheimTable(null).problems).toHaveLength(1);
    expect(validateBlindheimTable({ entries: "x" }).entries).toEqual([]);
  });
});

/** A token document as Foundry stores it after `update`: dotted keys expand and merge, `-=key` deletes. */
function applyTo(doc, changes) {
  mergeInto(doc, expandKeys(changes));
  return doc;
}
const flagOf = (doc) => doc.flags?.[MODULE_ID]?.blindheimLight;

describe("lightOnChanges and lightOffChanges (the prior light saved and restored exactly)", () => {
  it.each([
    ["plain: just bright and dim", { light: { bright: 0, dim: 0 } }],
    ["live: the full token light data object", { light: { bright: 0, dim: 0, negative: false, alpha: 0.5, angle: 360, color: null, animation: { type: null, speed: 5, intensity: 5 } }, flags: {} }],
  ])("a dark token (%s): on writes bright 30 and dim 60 only, off restores 0 and 0", (_n, base) => {
    const token = structuredClone(base);
    const { changes, restoreLight } = lightOnChanges(token, entry);
    expect(restoreLight).toEqual({ dim: 0, bright: 0 });
    expect(Object.keys(changes).filter((k) => k.startsWith("light."))).toEqual(["light.bright", "light.dim"]);
    applyTo(token, changes);
    expect(token.light).toMatchObject({ bright: 30, dim: 60 });
    expect(flagOf(token)).toMatchObject({ on: true, restoreLight: { dim: 0, bright: 0 } });
    if (base.light.negative !== undefined) expect(token.light).toMatchObject({ negative: false, alpha: 0.5, angle: 360, animation: { speed: 5 } });
    applyTo(token, lightOffChanges(flagOf(token)));
    expect(token.light).toMatchObject({ bright: 0, dim: 0 });
    expect(flagOf(token).on).toBe(false);
    expect(flagOf(token).restoreLight).toBeUndefined();
  });
  it("an already lit token (a GM's torch, bright 20 dim 40) is saved and returned exactly, and the flag keeps the immunity record", () => {
    const token = { light: { bright: 20, dim: 40, negative: false }, flags: { [MODULE_ID]: { blindheimLight: { on: false, immune: { t1: 9999 } } } } };
    const { changes, restoreLight } = lightOnChanges(token, entry);
    expect(restoreLight).toEqual({ dim: 40, bright: 20 });
    applyTo(token, changes);
    expect(token.light).toMatchObject({ bright: 30, dim: 60 });
    expect(flagOf(token).immune).toEqual({ t1: 9999 });
    applyTo(token, lightOffChanges(flagOf(token)));
    expect(token.light).toMatchObject({ bright: 20, dim: 40 });
    expect(flagOf(token).immune).toEqual({ t1: 9999 });
  });
  it("a light value that is not a number counts as 0, and a lost restore record restores a dark token", () => {
    expect(lightOnChanges({ light: { bright: null, dim: undefined } }, entry).restoreLight).toEqual({ dim: 0, bright: 0 });
    expect(lightOnChanges({}, entry).restoreLight).toEqual({ dim: 0, bright: 0 });
    const off = lightOffChanges({ on: true });
    expect(off["light.bright"]).toBe(0);
    expect(off["light.dim"]).toBe(0);
  });
  it("lightFlagOf reads a plain flags object and a live document's getFlag, and defaults to off", () => {
    const stored = { on: true, restoreLight: { dim: 1, bright: 2 }, immune: { a: 5 } };
    expect(lightFlagOf({ flags: { [MODULE_ID]: { blindheimLight: stored } } })).toMatchObject(stored);
    expect(lightFlagOf({ getFlag: (scope, key) => (scope === MODULE_ID && key === "blindheimLight" ? stored : undefined) })).toMatchObject(stored);
    expect(lightFlagOf({})).toEqual({ on: false, restoreLight: null, immune: {} });
    expect(lightFlagOf(null)).toEqual({ on: false, restoreLight: null, immune: {} });
  });
});

describe("the one-hour immunity per creature", () => {
  it("a creature inside its window is immune, one at the boundary or past it is not, an unknown one is not", () => {
    const flag = { immune: { a: 5000 } };
    expect(isImmune(flag, "a", 4999)).toBe(true);
    expect(isImmune(flag, "a", 5000)).toBe(false);
    expect(isImmune(flag, "a", 6000)).toBe(false);
    expect(isImmune(flag, "b", 0)).toBe(false);
    expect(isImmune({}, "a", 0)).toBe(false);
  });
  it("recordImmunity adds now + the window and drops entries that have ended", () => {
    const next = recordImmunity({ immune: { old: 100, live: 9000 } }, "a", 1000, 3600);
    expect(next.immune).toEqual({ live: 9000, a: 4600 });
  });
  it("immunityChanges writes the new entry and deletes the ended ones through `-=` (Foundry merges objects, a missing key would stay)", () => {
    const token = { flags: { [MODULE_ID]: { blindheimLight: { on: true, immune: { old: 100, live: 9000 } } } } };
    applyTo(token, immunityChanges(lightFlagOf(token), "a", 1000, 3600));
    expect(flagOf(token).immune).toEqual({ live: 9000, a: 4600 });
    expect(flagOf(token).on).toBe(true);
  });
});

describe("degreeEffect", () => {
  it("critical success: nothing", () => expect(degreeEffect("criticalSuccess", 3, entry)).toBeNull());
  it("success: Dazzled for 1 round (6 s)", () => expect(degreeEffect("success", 3, entry)).toMatchObject({ slug: "dazzled", durationSeconds: 6 }));
  it.each([[1, 6], [2, 12], [3, 18], [4, 24]])("failure with a 1d4 of %i: Blinded for %i s (rounds x 6), the roll shown", (roll, seconds) => {
    const r = degreeEffect("failure", roll, entry);
    expect(r).toMatchObject({ slug: "blinded", durationSeconds: seconds, rounds: roll });
    expect(r.label).toMatch(new RegExp(`${roll} round`));
  });
  it("critical failure: Blinded for 1 hour (3600 s) whatever the roll", () => expect(degreeEffect("criticalFailure", 1, entry)).toMatchObject({ slug: "blinded", durationSeconds: 3600 }));
  it("an unknown degree is nothing", () => expect(degreeEffect("bogus", 1, entry)).toBeNull());
});
