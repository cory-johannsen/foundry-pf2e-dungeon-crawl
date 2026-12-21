import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { validateAllySingleTable, allySingleEntryFor, descriptorFromSingleEntry, setAllySingleTable, LEFT_OUT } from "../scripts/npc-ally-single-table.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { CLOCKWORK, DEFENSES_UUID, liveItem } from "./helpers/troop-defence-fixture.mjs";

// #2270: Raise Defenses (Clockwork Infantry) on the single-ally table: includeSelf, endsWhenNotAdjacent, note; against the REAL pack item.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-ally-single-effects.json");
const schema = load("data/schema/npc-ally-single-effects.schema.json");
const slice = load("tests/fixtures/npc-ally-single-slice.json");
const { entries, problems } = validateAllySingleTable(raw);
const defenses = () => entries.find((e) => e.key === "ally-single|raise-defenses-clockwork-infantry");
const base = () => structuredClone(raw.entries.find((e) => e.key === "ally-single|medic"));
const check = (patch) => validateAllySingleTable({ entries: [{ ...base(), ...patch }] }).problems.join("\n");
const item = () => liveItem(CLOCKWORK, "Raise Defenses");

beforeAll(() => setAllySingleTable(entries));
afterAll(() => setAllySingleTable(null));

describe("the validator (#2270)", () => {
  it("accepts includeSelf and endsWhenNotAdjacent only as true, and a note as a non-empty string", () => {
    expect(check({ includeSelf: true })).toBe("");
    expect(check({ includeSelf: false })).toMatch(/includeSelf/);
    expect(check({ includeSelf: "yes" })).toMatch(/includeSelf/);
    expect(check({ endsWhenNotAdjacent: true })).toBe("");
    expect(check({ endsWhenNotAdjacent: 1 })).toMatch(/endsWhenNotAdjacent/);
    expect(check({ onceEachRound: true })).toBe("");
    expect(check({ onceEachRound: false })).toMatch(/onceEachRound/);
    expect(check({ note: "n" })).toBe("");
    expect(check({ note: "" })).toMatch(/note/);
  });
  it("the JSON schema names all three", () => {
    const text = JSON.stringify(schema);
    for (const k of ["includeSelf", "endsWhenNotAdjacent", "onceEachRound", "note"]) expect(text).toContain(k);
  });
});

describe("whileAdjacent in the validator, the schema and the descriptor (#3224)", () => {
  it("is accepted only as true and never beside endsWhenNotAdjacent", () => {
    expect(check({ whileAdjacent: true })).toBe("");
    expect(check({ whileAdjacent: false })).toMatch(/whileAdjacent must be true/);
    expect(check({ whileAdjacent: "yes" })).toMatch(/whileAdjacent must be true/);
    expect(check({ whileAdjacent: true, endsWhenNotAdjacent: true })).toMatch(/whileAdjacent.*endsWhenNotAdjacent|endsWhenNotAdjacent.*whileAdjacent/);
  });
  it("the JSON schema names it and rejects it beside endsWhenNotAdjacent", async () => {
    const { default: Ajv } = await import("ajv");
    expect(JSON.stringify(schema)).toContain("whileAdjacent");
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const entry = (patch) => ({ version: 1, entries: [{ ...structuredClone(raw.entries.find((e) => e.key === "ally-single|medic")), ...patch }] });
    expect(validate(entry({ whileAdjacent: true })), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(entry({ whileAdjacent: false }))).toBe(false);
    expect(validate(entry({ whileAdjacent: true, endsWhenNotAdjacent: true }))).toBe(false);
  });
  it("descriptorFromSingleEntry copies it into params (and omits it otherwise)", () => {
    expect(descriptorFromSingleEntry({ ...base(), whileAdjacent: true }).params.whileAdjacent).toBe(true);
    expect(descriptorFromSingleEntry(base()).params.whileAdjacent).toBeUndefined();
  });
});

describe("the Raise Defenses entry (#2270)", () => {
  it("ships clean, pinned to the real item text and its facts", () => {
    expect(problems).toEqual([]);
    expect(defenses()).toBeTruthy();
    expect(defenses().descriptionHash).toBe(descriptionHash(item().system.description.value));
    expect(defenses().descriptionHash).toBe("116bb38af6be10");
    expect(item().system.actions.value).toBe(1);
    expect(item().system.frequency).toMatchObject({ max: 1, per: "round" });
    expect(allySingleEntryFor(item(), entries)).toBe(defenses());
  });
  it("is one action, adjacent range (5 ft: the text says 'adjacent', not 'reach'), any creature, self allowed, ends when not adjacent, links the real effect", () => {
    expect(defenses()).toMatchObject({ cost: 1, rangeFeet: 5, targetFilter: "creature", includeSelf: true, endsWhenNotAdjacent: true, effectUuid: DEFENSES_UUID });
    expect(defenses().reviewer).toMatch(/OWNER REVIEW/);
    expect(defenses().reviewer).toMatch(/footprint/);
  });
  it("a changed text disables it", () => {
    const changed = item();
    changed.system.description.value = changed.system.description.value.replace("+2", "+3");
    expect(allySingleEntryFor(changed, entries)).toBeNull();
  });
  it("its descriptor carries the extras, and the once-each-round entry is gated by the recharge flag alone (#2725: the never-restored counter is dropped, as for every per-round entry)", () => {
    const d = descriptorFromSingleEntry(defenses(), item());
    expect(d.params).toMatchObject({ rangeFeet: 5, includeSelf: true, endsWhenNotAdjacent: true, effectUuid: DEFENSES_UUID });
    expect(d.params.note).toMatch(/no longer adjacent/);
    expect(d.frequency).toBeNull();
    expect(d.rechargeFormula).toBe("1");
    const woh = entries.find((e) => e.name === "Word of Heroism");
    expect(descriptorFromSingleEntry(woh, { system: { frequency: { max: 1, per: "round", value: 1 } } })).toMatchObject({ frequency: null, rechargeFormula: "1" });
    expect(parseSelfAbility(item())).toMatchObject({ family: "allyEffectSingle", allySingleEntryKey: defenses().key });
  });
});

describe("the Splinter Officer's Raise Defenses stays out (#2270)", () => {
  const officer = () => slice.leftOut.find((f) => f.name === "Raise Defenses");
  it("is a real, different text with no entry and no parse as a buff", () => {
    const f = officer();
    expect(f.actors).toEqual(["Splinter Officer"]);
    expect(f.descriptionHash).not.toBe(defenses().descriptionHash);
    expect(allySingleEntryFor(f.item, entries)).toBeNull();
    expect(parseSelfAbility({ ...f.item, system: { ...f.item.system, actions: f.item.system.actions ?? { value: 2 } } })?.allySingleEntryKey ?? null).toBeNull();
  });
  it("is a LEFT_OUT row saying why", () => {
    const row = LEFT_OUT.find((l) => l.name === "Raise Defenses");
    expect(row.reason).toMatch(/splintered soul/);
  });
});
