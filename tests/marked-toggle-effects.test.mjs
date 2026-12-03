import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import {
  MARKED_TOGGLE_EFFECTS,
  toggleEntryForEffect,
  toggleEntryMatchesRules,
  classifyToggleableMarked,
} from "../scripts/marked-toggle-effects.mjs";
import { auditToggleMarkedEffects } from "../tools/audit-toggle-marked-effects.mjs";

const HJ_RULES = [
  { key: "RollOption", domain: "perception", option: "harsh-judgement:seek-condemned-foe", toggleable: true },
  { key: "FlatModifier", selector: "perception", value: -1, predicate: ["action:seek"] },
  { key: "TokenMark", slug: "harsh-judgement" },
];
const NP_RULES = [
  { key: "TokenMark", slug: "nothing-personal" },
  { key: "RollOption", domain: "strike-damage", option: "nothing-personal-first-strike", toggleable: true },
  { key: "DamageDice", selector: "weapon-damage", predicate: ["target:mark:nothing-personal", "nothing-personal-first-strike"] },
];

describe("toggleEntryForEffect", () => {
  it("finds both entries and null for unknown", () => {
    expect(toggleEntryForEffect("effect-harsh-judgement").action).toBe("seek");
    expect(toggleEntryForEffect("effect-nothing-personal").scope).toBe("firstPerRound");
    expect(toggleEntryForEffect("effect-nope")).toBeNull();
    expect(toggleEntryForEffect(null)).toBeNull();
    expect(toggleEntryForEffect("toString")).toBeNull();
  });
  it("is frozen", () => {
    expect(Object.isFrozen(MARKED_TOGGLE_EFFECTS)).toBe(true);
  });
});

describe("toggleEntryMatchesRules", () => {
  const e = MARKED_TOGGLE_EFFECTS["effect-harsh-judgement"];
  it("true for the real shape", () => {
    expect(toggleEntryMatchesRules(e, HJ_RULES)).toBe(true);
  });
  it("false when TokenMark slug differs", () => {
    expect(toggleEntryMatchesRules(e, [HJ_RULES[0], { key: "TokenMark", slug: "other" }])).toBe(false);
  });
  it("false when option missing", () => {
    expect(toggleEntryMatchesRules(e, [HJ_RULES[2]])).toBe(false);
  });
  it("false with a second unrelated toggle", () => {
    expect(toggleEntryMatchesRules(e, [...HJ_RULES, { key: "RollOption", option: "x", toggleable: true }])).toBe(false);
  });
  it("false with two TokenMarks", () => {
    expect(toggleEntryMatchesRules(e, [...HJ_RULES, { key: "TokenMark", slug: "harsh-judgement" }])).toBe(false);
  });
  it("false when domain differs", () => {
    expect(toggleEntryMatchesRules(e, [{ ...HJ_RULES[0], domain: "strike-damage" }, HJ_RULES[2]])).toBe(false);
  });
  it("false when not toggleable", () => {
    expect(toggleEntryMatchesRules(e, [{ ...HJ_RULES[0], toggleable: false }, HJ_RULES[2]])).toBe(false);
  });
});

describe("classifyToggleableMarked", () => {
  it("covered for both real effects", () => {
    expect(classifyToggleableMarked("effect-harsh-judgement", HJ_RULES).covered).toBe(true);
    expect(classifyToggleableMarked("effect-nothing-personal", NP_RULES).covered).toBe(true);
  });
  it("not covered for unknown slug, no toggles, or drifted rules", () => {
    expect(classifyToggleableMarked("effect-x", HJ_RULES)).toEqual({ covered: false, entry: null });
    expect(classifyToggleableMarked("effect-harsh-judgement", [HJ_RULES[2]]).covered).toBe(false);
    expect(classifyToggleableMarked("effect-harsh-judgement", [...HJ_RULES, { key: "RollOption", option: "y", toggleable: true }]).covered).toBe(false);
    expect(classifyToggleableMarked(null, HJ_RULES).covered).toBe(false);
  });
});

describe("auditToggleMarkedEffects", () => {
  const mk = (slug, rules) => ({ system: { slug, rules } });
  const rows = auditToggleMarkedEffects([
    mk("clean", [
      { key: "TokenMark", slug: "m" },
      { key: "RollOption", domain: "perception", option: "o1", toggleable: true },
      { key: "FlatModifier", selector: "perception", slug: "s", predicate: ["action:seek"] },
      { key: "AdjustModifier", selector: "perception", slug: "s", predicate: ["o1"] },
    ]),
    mk("two-toggles", [
      { key: "TokenMark", slug: "m" },
      { key: "RollOption", option: "a", toggleable: true },
      { key: "RollOption", option: "b", toggleable: true },
      { key: "AdjustModifier", predicate: ["a", "action:seek"] },
    ]),
    mk("suboptions", [
      { key: "TokenMark", slug: "m" },
      { key: "RollOption", option: "a", toggleable: true, suboptions: [{ label: "x", value: "y" }] },
      { key: "AdjustModifier", predicate: ["a", "action:seek"] },
    ]),
    mk("no-mark", [{ key: "RollOption", option: "a", toggleable: true }]),
  ]);
  it("excludes effects without a TokenMark", () => {
    expect(rows.map((r) => r.slug)).toEqual(["clean", "two-toggles", "suboptions"]);
  });
  it("classifies", () => {
    const by = Object.fromEntries(rows.map((r) => [r.slug, r]));
    expect(by.clean.classification).toBe("table");
    expect(by.clean.markSlug).toBe("m");
    expect(by.clean.actions).toEqual(["seek"]);
    expect(by["two-toggles"].classification).toBe("unsupported");
    expect(by.suboptions.classification).toBe("unsupported");
  });
});

describe("audit fixture", () => {
  const path = new URL("./fixtures/marked-toggle-audit.json", import.meta.url);
  it("exists", () => expect(existsSync(path)).toBe(true));
  const fx = JSON.parse(readFileSync(path, "utf8"));
  it("every table row has a matching table entry and vice versa", () => {
    const tableRows = fx.rows.filter((r) => r.classification === "table");
    for (const r of tableRows) {
      const entry = MARKED_TOGGLE_EFFECTS[r.slug];
      if (!entry) continue; // table-shaped but not seek/strike: stays unsupported
      const eff = fx.effects.find((x) => x.slug === r.slug);
      expect(toggleEntryMatchesRules(entry, eff.rules)).toBe(true);
    }
    for (const slug of Object.keys(MARKED_TOGGLE_EFFECTS)) {
      expect(tableRows.some((r) => r.slug === slug)).toBe(true);
    }
  });
});
