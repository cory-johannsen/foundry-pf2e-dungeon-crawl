// #3147: a feat the AI vocabulary hides for its effect's choice is named once per actor in a console.debug line.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { readPackDocs } from "../tools/lib/pf2e-pack-docs.mjs";
import { noteHiddenForChoice } from "../scripts/hidden-choice-log.mjs";

const LIST = [{ value: "a", label: "A" }, { value: "b", label: "B" }, { value: "c", label: "C" }];
const listRules = [{ key: "ChoiceSet", flag: "f", choices: LIST }];
const queryRules = [{ key: "ChoiceSet", flag: "f", choices: { ownedItems: true, types: ["weapon"] } }];
const grantRules = [{ key: "ChoiceSet", flag: "f", choices: LIST }, { key: "GrantItem", uuid: "Compendium.pf2e.conditionitems.Item.Immobilized" }];
const dur = { unit: "encounter", value: -1 };
const actor = (id, name = "Vex") => ({ id, name });
const item = (slug, name = slug) => ({ slug, name });
const fresh = () => { const lines = []; return { lines, deps: { debug: (m) => lines.push(m), seen: new Set() } }; };

describe("noteHiddenForChoice", () => {
  it("logs a hidden feat with a ChoiceSet once, naming actor, feat and a list reason", () => {
    const { lines, deps } = fresh();
    expect(noteHiddenForChoice(actor("a1"), item("fanes-fourberie", "Fane's Fourberie"), listRules, dur, deps)).toBe(true);
    expect(lines).toEqual(["#3147: Vex has Fane's Fourberie hidden from the AI: its effect asks for a choice (ChoiceSet: list of 3 options)"]);
    expect(noteHiddenForChoice(actor("a1"), item("fanes-fourberie", "Fane's Fourberie"), listRules, dur, deps)).toBe(false);
    expect(lines).toHaveLength(1);
  });
  it("logs again for a different actor and for a different feat", () => {
    const { lines, deps } = fresh();
    noteHiddenForChoice(actor("a1"), item("x"), listRules, dur, deps);
    noteHiddenForChoice(actor("a2", "Mira"), item("x"), listRules, dur, deps);
    noteHiddenForChoice(actor("a1"), item("y"), listRules, dur, deps);
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain("Mira");
  });
  it("names a query and a GrantItem reason", () => {
    const { lines, deps } = fresh();
    noteHiddenForChoice(actor("a1"), item("q"), queryRules, dur, deps);
    noteHiddenForChoice(actor("a1"), item("g"), grantRules, dur, deps);
    expect(lines[0]).toContain("ChoiceSet: query");
    expect(lines[1]).toContain("ChoiceSet: list of 3 options; GrantItem");
  });
  it("logs nothing when the rules hold no ChoiceSet (a hide for another reason)", () => {
    const { lines, deps } = fresh();
    expect(noteHiddenForChoice(actor("a1"), item("z"), [{ key: "FlatModifier" }], { unit: "hours" }, deps)).toBe(false);
    expect(noteHiddenForChoice(actor("a1"), item("z"), [], dur, deps)).toBe(false);
    expect(noteHiddenForChoice(actor("a1"), item("z"), [{ key: "GrantItem", uuid: "u" }], dur, deps)).toBe(false);
    expect(lines).toEqual([]);
  });
  it("logs nothing for an allowlisted feat", () => {
    const { lines, deps } = fresh();
    expect(noteHiddenForChoice(actor("a1"), item("arcane-cascade"), listRules, dur, deps)).toBe(false);
    expect(lines).toEqual([]);
  });
  it("a live item (slug and name on the document, Set-valued traits) and a missing actor id or name do not throw", () => {
    const { lines, deps } = fresh();
    const live = { slug: "w", name: "W", system: { traits: { value: new Set(["stance"]) } } };
    expect(() => noteHiddenForChoice({ id: null }, live, listRules, dur, deps)).not.toThrow();
    expect(() => noteHiddenForChoice(null, live, undefined, undefined, deps)).not.toThrow();
    expect(lines.length).toBeLessThanOrEqual(1);
  });
  it("uses console.debug and a module-level memory when no deps are given", () => {
    const orig = console.debug; const got = [];
    console.debug = (m) => got.push(m);
    try {
      expect(noteHiddenForChoice(actor("only-here"), item("default-deps"), listRules, dur)).toBe(true);
      expect(noteHiddenForChoice(actor("only-here"), item("default-deps"), listRules, dur)).toBe(false);
    } finally { console.debug = orig; }
    expect(got).toHaveLength(1);
  });
});

const data = checkPf2eDataDir();
const needsData = process.env.CI ? false : data.missing;
describe.skipIf(needsData)("real effect rules", () => {
  let effect, scratch;
  beforeAll(async () => {
    scratch = mkdtempSync(join(tmpdir(), "hidden-choice-"));
    effect = (await readPackDocs(data.packsDir, "feat-effects", { scratchDir: scratch })).find((d) => d.name === "Stance: Assume Earth's Mantle");
  }, 120000);
  afterAll(() => { if (scratch) rmSync(scratch, { recursive: true, force: true }); });
  it("the real Assume Earth's Mantle stance effect logs once with its list reason", () => {
    const { lines, deps } = fresh();
    noteHiddenForChoice(actor("a1"), item("assume-earths-mantle", "Assume Earth's Mantle"), effect.system.rules, effect.system.duration, deps);
    expect(lines).toEqual(["#3147: Vex has Assume Earth's Mantle hidden from the AI: its effect asks for a choice (ChoiceSet: list of 3 options)"]);
  });
});
