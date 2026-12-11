import { describe, it, expect } from "vitest";
import {
  FLAG,
  fastHealingRules,
  regenerationRule,
  isRegenerationActive,
  deactivatesOn,
  isFastHealingCard,
  dyingCap,
} from "../scripts/npc-regeneration.mjs";

// #1671: the pure regeneration helpers.
const MODULE_ID = "pf2e-dungeon-crawl";
const regen = (extra = {}) => ({ key: "FastHealing", type: "regeneration", value: 20, deactivatedBy: ["fire", "acid"], ignored: false, ...extra });
const fast = (extra = {}) => ({ key: "FastHealing", type: "fast-healing", value: 5, ignored: false, ...extra });
const actor = (rules, flag) => ({ type: "npc", rules, flags: flag ? { [MODULE_ID]: { [FLAG]: flag } } : {} });
const roll = (instances) => ({ instances: instances.map((type) => ({ type })), total: 9 });

// The system's English text for both card types (lang/en.json, PF2E.Encounter.Broadcast.FastHealing.*).
const LANG = {
  "PF2E.Encounter.Broadcast.FastHealing.fast-healing.ReceivedMessage": "Received fast healing",
  "PF2E.Encounter.Broadcast.FastHealing.regeneration.ReceivedMessage": "Received regeneration",
};
const localize = (key) => LANG[key] ?? key;
const card = (type, over = {}) => ({
  flavor: `<div>${LANG[`PF2E.Encounter.Broadcast.FastHealing.${type}.ReceivedMessage`]}</div><div data-visibility="owner">Regeneration 20</div>`,
  rolls: [{ total: 20, kinds: new Set(["healing"]) }],
  ...over,
});

describe("fastHealingRules / regenerationRule (#1671)", () => {
  it("lists non-ignored FastHealing rules only", () => {
    const a = actor([regen(), fast({ ignored: true }), { key: "FlatModifier" }]);
    expect(fastHealingRules(a)).toHaveLength(1);
    expect(fastHealingRules(actor([]))).toEqual([]);
    expect(fastHealingRules({})).toEqual([]);
  });

  it("finds the first regeneration rule, never a fast-healing one", () => {
    expect(regenerationRule(actor([fast(), regen()]))?.type).toBe("regeneration");
    expect(regenerationRule(actor([fast()]))).toBeNull();
    expect(regenerationRule(actor([regen({ ignored: true })]))).toBeNull();
  });
});

describe("isRegenerationActive (#1671)", () => {
  it("is active with a live rule and no mark", () => {
    expect(isRegenerationActive(actor([regen()]))).toBe(true);
  });
  it("is inactive while marked (either phase), ignored, or without the rule", () => {
    expect(isRegenerationActive(actor([regen()], { phase: "pending" }))).toBe(false);
    expect(isRegenerationActive(actor([regen()], { phase: "turn" }))).toBe(false);
    expect(isRegenerationActive(actor([regen({ ignored: true })]))).toBe(false);
    expect(isRegenerationActive(actor([fast()]))).toBe(false);
    expect(isRegenerationActive(null)).toBe(false);
  });
});

describe("deactivatesOn (#1671)", () => {
  const rule = regen();
  it("matches a listed damage type", () => {
    expect(deactivatesOn(rule, roll(["fire"]))).toBe(true);
    expect(deactivatesOn(rule, roll(["bludgeoning", "acid"]))).toBe(true);
  });
  it("matches a listed material (cold iron, silver) on an instance", () => {
    const r = { instances: [{ type: "slashing", materials: new Set(["cold-iron"]) }], total: 5 };
    expect(deactivatesOn(regen({ deactivatedBy: ["cold-iron"] }), r)).toBe(true);
    expect(deactivatesOn(regen({ deactivatedBy: ["silver"] }), r)).toBe(false);
  });
  it("does not match unlisted types, a bare number, no deactivatedBy, or a healing instance", () => {
    expect(deactivatesOn(rule, roll(["bludgeoning"]))).toBe(false);
    expect(deactivatesOn(rule, 12)).toBe(false);
    expect(deactivatesOn(rule, undefined)).toBe(false);
    expect(deactivatesOn(regen({ deactivatedBy: undefined }), roll(["fire"]))).toBe(false);
    expect(deactivatesOn(regen({ deactivatedBy: [] }), roll(["fire"]))).toBe(false);
    expect(deactivatesOn(null, roll(["fire"]))).toBe(false);
    const healing = { instances: [{ type: "fire", kinds: new Set(["healing"]) }], total: 5 };
    expect(deactivatesOn(rule, healing)).toBe(false);
  });
});

describe("isFastHealingCard (#1671)", () => {
  it("recognizes both card types by the system's flavor text", () => {
    expect(isFastHealingCard(card("regeneration"), { localize })).toEqual({ type: "regeneration" });
    expect(isFastHealingCard(card("fast-healing"), { localize })).toEqual({ type: "fast-healing" });
  });
  it("is language-agnostic: it compares against the injected localize", () => {
    const fr = (key) => (key.includes("regeneration") ? "Regeneration recue" : "Soins rapides recus");
    const m = card("regeneration", { flavor: "<div>Regeneration recue</div><div>x</div>" });
    expect(isFastHealingCard(m, { localize: fr })).toEqual({ type: "regeneration" });
    expect(isFastHealingCard(m, { localize })).toBeNull();
  });
  it("rejects a plain message, a missing flavor, more or fewer rolls, and a non-healing roll", () => {
    expect(isFastHealingCard({ flavor: "<div>Hello</div>", rolls: [{ total: 3 }] }, { localize })).toBeNull();
    expect(isFastHealingCard({ rolls: [{ total: 3 }] }, { localize })).toBeNull();
    expect(isFastHealingCard(card("regeneration", { rolls: [] }), { localize })).toBeNull();
    expect(isFastHealingCard(card("regeneration", { rolls: [{ total: 1 }, { total: 2 }] }), { localize })).toBeNull();
    expect(isFastHealingCard(card("regeneration", { rolls: [{ total: 4, kinds: new Set(["damage"]) }] }), { localize })).toBeNull();
    expect(isFastHealingCard(null, { localize })).toBeNull();
  });
  it("needs the text at the very start of the flavor", () => {
    expect(isFastHealingCard(card("regeneration", { flavor: `x<div>Received regeneration</div>` }), { localize })).toBeNull();
  });
});

describe("dyingCap (#1671)", () => {
  it("is 3 while regeneration is active, else null", () => {
    expect(dyingCap(actor([regen()]))).toBe(3);
    expect(dyingCap(actor([regen()], { phase: "turn" }))).toBeNull();
    expect(dyingCap(actor([fast()]))).toBeNull();
    expect(dyingCap(actor([]))).toBeNull();
  });
});
