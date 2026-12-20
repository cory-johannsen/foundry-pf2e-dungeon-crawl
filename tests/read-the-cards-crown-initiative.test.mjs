import { describe, it, expect } from "vitest";
import { SUITS, suitEffectRules } from "../scripts/npc-initiative-actions.mjs";

// #3066: Read the Cards runs "about to roll initiative", so the Crown's RollTwice effect (removeAfterRoll) sat on the harrowkin
// when its own initiative was rolled and was spent there. This models pf2e 8.7.2's RollTwiceRuleElement#afterRoll
// (rules/rule-element/roll-twice.ts): it drops the effect when the roll was rolled twice, removeAfterRoll is set, one selector
// is among the roll's domains and the rule's predicate passes the roll options. An initiative check's domains include "all"
// and "initiative", its options `check:type:initiative` (actor/initiative.ts, system/statistic/statistic.ts).
const passes = (predicate, options) =>
  (predicate ?? []).every((term) => (typeof term === "string" ? options.has(term) : term.not ? !options.has(term.not) : true));
const afterRoll = (rule, { domains, options, rolledTwice = true }) =>
  rolledTwice && rule.removeAfterRoll === true && rule.selector.some((s) => domains.includes(s)) && passes(rule.predicate, options);

const INITIATIVE = { domains: ["all", "check", "initiative", "perception"], options: new Set(["check:type:initiative", "check:statistic:initiative"]) };
const SKILL_CHECK = { domains: ["all", "check", "skill-check", "athletics"], options: new Set(["check:type:skill", "check:statistic:athletics"]) };
const crown = () => suitEffectRules(SUITS.find((s) => s.suit === "crown" || s.roll === 6));

describe("Read the Cards: the Crown reroll survives the harrowkin's own initiative roll (#3066)", () => {
  it("is not spent by the initiative roll that follows the card", () => {
    expect(crown().some((rule) => afterRoll(rule, INITIATIVE))).toBe(false);
  });
  it("is still spent by the first later check it rerolls", () => {
    expect(crown().some((rule) => afterRoll(rule, SKILL_CHECK))).toBe(true);
  });
  it("is still offered on an initiative-free all-checks selector", () => {
    expect(crown()[0]).toMatchObject({ key: "RollTwice", selector: ["all"], keep: "higher", removeAfterRoll: true });
  });
  it("no other suit carries a consumable rule", () => {
    for (const row of SUITS.filter((s) => s.roll !== 6)) expect(suitEffectRules(row).some((r) => r.removeAfterRoll)).toBe(false);
  });
});
