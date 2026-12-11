import { describe, it, expect, afterEach } from "vitest";
import {
  validateDrainTable, drainStep, splitHeal, drainHealAmount, drainCheckNeeded,
  drainEntryFor, getDrainTable, setDrainTable, LEFT_OUT,
} from "../scripts/npc-drain.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

// #1684: the pure drain module (the table validator, the drain state machine, the heal split).
const blood = (over = {}) => ({
  key: "drain|drink-blood-test", ability: "drinkBlood", name: "Drink Blood", descriptionHash: "0123456789abcd",
  targetRule: "helpless", checkRule: "grabbedOnly", kind: "condition",
  conditions: [{ slug: "drained", start: 2 }], damage: null, heal: { shape: "fixed", amount: 16 },
  killAt: 5, maxDrained: null, reviewer: "test reviewer text",
  fixture: { name: "Drink Blood", descriptionHash: "0123456789abcd" }, ...over,
});
const essence = (over = {}) => blood({
  key: "drain|drink-essence-test", ability: "drinkEssence", name: "Drink Essence",
  conditions: [{ slug: "drained", start: 1 }, { slug: "stupefied", start: 1 }], killAt: null,
  fixture: { name: "Drink Essence", descriptionHash: "0123456789abcd" }, ...over,
});
const slurp = (over = {}) => blood({
  key: "drain|slurp-blood-test", ability: "slurpBlood", name: "Slurp Blood", kind: "damage", conditions: [],
  damage: { formula: "1d6+1", type: "piercing" }, heal: { shape: "fixed", amount: 3 }, killAt: null,
  fixture: { name: "Slurp Blood", descriptionHash: "0123456789abcd" }, ...over,
});

describe("drainStep", () => {
  it("first drain: the starting values, and the user heals", () => {
    expect(drainStep(blood(), { drained: 0, stupefied: 0 })).toEqual({ kind: "first", set: { drained: 2 }, heals: true });
    expect(drainStep(essence(), { drained: 0, stupefied: 0 })).toEqual({ kind: "first", set: { drained: 1, stupefied: 1 }, heals: true });
  });
  it("repeat (Blood): the value rises by 1, no healing", () => {
    expect(drainStep(blood(), { drained: 2, stupefied: 0 })).toEqual({ kind: "repeat", set: { drained: 3 }, heals: false });
  });
  it("repeat (Essence): the lesser of Drained and Stupefied, Drained on a tie", () => {
    expect(drainStep(essence(), { drained: 1, stupefied: 1 })).toEqual({ kind: "repeat", set: { drained: 2 }, heals: false });
    expect(drainStep(essence(), { drained: 3, stupefied: 2 })).toEqual({ kind: "repeat", set: { stupefied: 3 }, heals: false });
    expect(drainStep(essence(), { drained: 1, stupefied: 4 })).toEqual({ kind: "repeat", set: { drained: 2 }, heals: false });
    expect(drainStep(essence(), { drained: 2, stupefied: 0 })).toEqual({ kind: "repeat", set: { stupefied: 1 }, heals: false });
  });
  it("kill at 5 for an entry whose text kills", () => {
    expect(drainStep(blood(), { drained: 4, stupefied: 0 })).toEqual({ kind: "kill", set: { drained: 5 }, heals: false });
    expect(drainStep(blood(), { drained: 5, stupefied: 0 }).kind).toBe("kill");
  });
  it("a text without the kill clause never kills; a capped text stops at its maximum", () => {
    expect(drainStep(blood({ killAt: null }), { drained: 4, stupefied: 0 })).toEqual({ kind: "repeat", set: { drained: 5 }, heals: false });
    expect(drainStep(blood({ killAt: null }), { drained: 5, stupefied: 0 })).toEqual({ kind: "repeat", set: { drained: 6 }, heals: false });
    const capped = blood({ killAt: null, maxDrained: 5 });
    expect(drainStep(capped, { drained: 4, stupefied: 0 })).toEqual({ kind: "repeat", set: { drained: 5 }, heals: false });
    expect(drainStep(capped, { drained: 5, stupefied: 0 })).toEqual({ kind: "repeat", set: { drained: 5 }, heals: false });
  });
  it("a first drain that starts at the kill value kills", () => {
    expect(drainStep(blood({ conditions: [{ slug: "drained", start: 5 }] }), { drained: 0, stupefied: 0 }).kind).toBe("kill");
  });
  it("a damage entry always damages and heals, with no condition", () => {
    expect(drainStep(slurp(), { drained: 3, stupefied: 0 })).toEqual({ kind: "first", set: {}, heals: true });
  });
  it("a missing value reads as 0", () => {
    expect(drainStep(blood(), {})).toEqual({ kind: "first", set: { drained: 2 }, heals: true });
  });
});

describe("splitHeal", () => {
  it("heals within the room and adds no temp HP", () => {
    expect(splitHeal(10, 50, 16, 0)).toEqual({ heal: 16, temp: 0 });
  });
  it("the excess over max HP becomes temp HP", () => {
    expect(splitHeal(45, 50, 16, 0)).toEqual({ heal: 5, temp: 11 });
    expect(splitHeal(50, 50, 16, 0)).toEqual({ heal: 0, temp: 16 });
  });
  it("never lowers larger existing temp HP", () => {
    expect(splitHeal(50, 50, 16, 20)).toEqual({ heal: 0, temp: 20 });
    expect(splitHeal(45, 50, 16, 8)).toEqual({ heal: 5, temp: 11 });
    expect(splitHeal(10, 50, 16, 7)).toEqual({ heal: 16, temp: 7 });
  });
  it("a current above max or a zero amount is safe", () => {
    expect(splitHeal(60, 50, 4, 0)).toEqual({ heal: 0, temp: 4 });
    expect(splitHeal(10, 50, 0, 3)).toEqual({ heal: 0, temp: 3 });
  });
});

describe("drainHealAmount", () => {
  const actor = (max) => ({ system: { attributes: { hp: { max } } } });
  it("a fixed amount is the amount", () => {
    expect(drainHealAmount(blood(), actor(100))).toBe(16);
    expect(drainHealAmount(blood(), null)).toBe(16);
  });
  it("percentMax floors the share of maximum HP", () => {
    const e = blood({ heal: { shape: "percentMax", percent: 10 } });
    expect(drainHealAmount(e, actor(155))).toBe(15);
    expect(drainHealAmount(e, actor(100))).toBe(10);
    expect(drainHealAmount(e, actor(9))).toBe(0);
  });
  it("percentMax is null when the maximum HP is unreadable", () => {
    const e = blood({ heal: { shape: "percentMax", percent: 10 } });
    expect(drainHealAmount(e, null)).toBeNull();
    expect(drainHealAmount(e, { system: {} })).toBeNull();
    expect(drainHealAmount(e, actor(0))).toBeNull();
    expect(drainHealAmount(e, actor("x"))).toBeNull();
  });
});

describe("drainCheckNeeded", () => {
  it("grabbedOnly: a check only when the victim is Grabbed", () => {
    expect(drainCheckNeeded(blood({ checkRule: "grabbedOnly" }), true)).toBe(true);
    expect(drainCheckNeeded(blood({ checkRule: "grabbedOnly" }), false)).toBe(false);
  });
  it("always: a check regardless", () => {
    expect(drainCheckNeeded(blood({ checkRule: "always" }), true)).toBe(true);
    expect(drainCheckNeeded(blood({ checkRule: "always" }), false)).toBe(true);
  });
  it("unlessGrabbed: automatic when Grabbed, a check otherwise", () => {
    expect(drainCheckNeeded(blood({ checkRule: "unlessGrabbed" }), true)).toBe(false);
    expect(drainCheckNeeded(blood({ checkRule: "unlessGrabbed" }), false)).toBe(true);
  });
});

describe("validateDrainTable", () => {
  const run = (...entries) => validateDrainTable({ version: 1, entries });
  it("accepts well-formed condition and damage entries", () => {
    const r = run(blood(), essence(), slurp());
    expect(r.problems).toEqual([]);
    expect(r.entries).toHaveLength(3);
  });
  it("rejects a missing or malformed hash", () => {
    expect(run(blood({ descriptionHash: undefined })).entries).toHaveLength(0);
    expect(run(blood({ descriptionHash: "xyz" })).problems.join()).toMatch(/descriptionHash/);
  });
  it("rejects an unknown rule or ability or kind", () => {
    expect(run(blood({ targetRule: "adjacent" })).problems.join()).toMatch(/targetRule/);
    expect(run(blood({ checkRule: "never" })).problems.join()).toMatch(/checkRule/);
    expect(run(blood({ ability: "drainQi" })).problems.join()).toMatch(/ability/);
    expect(run(blood({ kind: "save" })).problems.join()).toMatch(/kind/);
  });
  it("rejects a condition entry without conditions and a damage entry without damage", () => {
    expect(run(blood({ conditions: [] })).problems.join()).toMatch(/conditions/);
    expect(run(slurp({ damage: null })).problems.join()).toMatch(/damage/);
    expect(run(blood({ damage: { formula: "1d6", type: "piercing" } })).problems.join()).toMatch(/damage/);
    expect(run(slurp({ conditions: [{ slug: "drained", start: 1 }] })).problems.join()).toMatch(/conditions/);
  });
  it("rejects a bad condition, heal, kill or cap", () => {
    expect(run(blood({ conditions: [{ slug: "frightened", start: 1 }] })).problems.join()).toMatch(/slug/);
    expect(run(blood({ conditions: [{ slug: "drained", start: 0 }] })).problems.join()).toMatch(/start/);
    expect(run(blood({ heal: { shape: "fixed", amount: 0 } })).problems.join()).toMatch(/heal/);
    expect(run(blood({ heal: { shape: "percentMax", percent: 150 } })).problems.join()).toMatch(/heal/);
    expect(run(blood({ heal: { shape: "half" } })).problems.join()).toMatch(/heal/);
    expect(run(blood({ killAt: 0 })).problems.join()).toMatch(/killAt/);
    expect(run(blood({ maxDrained: 2.5 })).problems.join()).toMatch(/maxDrained/);
  });
  it("rejects an unknown field, a missing reviewer, a bad key and a mismatched fixture", () => {
    expect(run(blood({ extra: 1 })).problems.join()).toMatch(/unknown field/);
    expect(run(blood({ reviewer: "" })).problems.join()).toMatch(/reviewer/);
    expect(run(blood({ key: "Drink Blood" })).problems.join()).toMatch(/key/);
    expect(run(blood({ fixture: { name: "Drink Blood", descriptionHash: "aaaaaaaaaaaaaa" } })).problems.join()).toMatch(/fixture/);
  });
  it("drops a duplicate key or name-and-hash, keeps the rest", () => {
    const r = run(blood(), blood(), blood({ key: "drain|other" }), essence());
    expect(r.entries.map((e) => e.key)).toEqual(["drain|drink-blood-test", "drain|drink-essence-test"]);
    expect(r.problems).toHaveLength(2);
  });
  it("rejects a non-table", () => {
    expect(validateDrainTable(null).entries).toEqual([]);
    expect(validateDrainTable({}).problems).toHaveLength(1);
  });
});

describe("drainEntryFor and the table seam", () => {
  afterEach(() => setDrainTable(null));
  const item = (name, html) => ({ name, system: { description: { value: html } } });
  it("matches by name and description hash only", () => {
    const html = "<p>A Grabbed creature is within reach. Effect X.</p>";
    const e = blood({ descriptionHash: descriptionHash(html) });
    expect(drainEntryFor(item("Drink Blood", html), [e])).toBe(e);
    expect(drainEntryFor(item("Drink Blood", html.replace("Effect", "Effects")), [e])).toBeNull();
    expect(drainEntryFor(item("Drink Essence", html), [e])).toBeNull();
    expect(drainEntryFor(null, [e])).toBeNull();
    expect(drainEntryFor(item("Drink Blood", html), [])).toBeNull();
  });
  it("setDrainTable seeds getDrainTable, which is empty before a load", () => {
    expect(getDrainTable()).toEqual([]);
    setDrainTable([blood()]);
    expect(getDrainTable()).toHaveLength(1);
    const html = "<p>x</p>";
    setDrainTable([blood({ descriptionHash: descriptionHash(html) })]);
    expect(drainEntryFor(item("Drink Blood", html))).not.toBeNull();
  });
  it("LEFT_OUT gives every left-out ability a name and a reason", () => {
    expect(LEFT_OUT.length).toBeGreaterThan(0);
    for (const l of LEFT_OUT) { expect(l.name.length).toBeGreaterThan(2); expect(l.reason.length, l.name).toBeGreaterThan(20); }
  });
});
