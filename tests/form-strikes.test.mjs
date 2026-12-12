import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { isOwnStrike, strikeReplaced, formSpeedRules, expandForms, actorSpeedsOf } from "../scripts/form-strikes.mjs";
import { validateProseEntry } from "../scripts/npc-prose-table.mjs";

// #1931: the pure helpers for forms that replace Strikes and Speeds, and the table grammar for them.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const ajvValidate = new Ajv({ allErrors: true, strict: false }).compile(load("data/schema/npc-prose-abilities.schema.json"));

const own = { id: "i1", slug: "claw" };
const actor = { items: new Map([["i1", own], ["i2", { id: "i2", slug: "jaws" }]]), getFlag: (_m, k) => ({ goblinoid: "goblin" })[k] };
actor.items.get("i2");
const strike = (item) => ({ type: "strike", item });

describe("isOwnStrike (#1931)", () => {
  it("is true for an embedded item, false for a synthetic one or an unreadable action", () => {
    expect(isOwnStrike(actor, strike(own))).toBe(true);
    expect(isOwnStrike(actor, strike({ id: "synthetic", slug: "fangs" }))).toBe(false);
    expect(isOwnStrike(actor, strike({ slug: "fangs" }))).toBe(false);
    expect(isOwnStrike(actor, {})).toBe(false);
    expect(isOwnStrike(actor, null)).toBe(false);
    expect(isOwnStrike(null, strike(own))).toBe(false);
  });
});

describe("strikeReplaced (#1931)", () => {
  it('"all" replaces every own Strike', () => {
    expect(strikeReplaced({ replacesStrikes: "all" }, actor, strike(own))).toBe(true);
  });
  it("a named list replaces only the named own Strikes", () => {
    const record = { replacesStrikes: ["jaws", "claw"] };
    expect(strikeReplaced(record, actor, strike(own))).toBe(true);
    expect(strikeReplaced({ replacesStrikes: ["jaws"] }, actor, strike(own))).toBe(false);
  });
  it("a synthetic form Strike is never replaced, and no record value replaces nothing", () => {
    expect(strikeReplaced({ replacesStrikes: "all" }, actor, strike({ id: "x", slug: "claw" }))).toBe(false);
    expect(strikeReplaced({}, actor, strike(own))).toBe(false);
    expect(strikeReplaced(null, actor, strike(own))).toBe(false);
  });
});

describe("formSpeedRules (#1931)", () => {
  const quasit = { land: 15, fly: 35 };
  it("Toad (land 5): lowers land and drops fly with untyped FlatModifier deltas", () => {
    expect(formSpeedRules(quasit, { land: 5 })).toEqual([
      { key: "FlatModifier", selector: "land-speed", type: "untyped", value: -10 },
      { key: "FlatModifier", selector: "fly-speed", type: "untyped", value: -35 },
    ]);
  });
  it("Wolf (land 40, climb 10): BaseSpeed for the raised and added Speeds, fly dropped", () => {
    expect(formSpeedRules(quasit, { land: 40, climb: 10 })).toEqual([
      { key: "BaseSpeed", selector: "land", value: 40 },
      { key: "FlatModifier", selector: "fly-speed", type: "untyped", value: -35 },
      { key: "BaseSpeed", selector: "climb", value: 10 },
    ]);
  });
  it("Bat (land 15, fly 30): only the 5 foot fly drop", () => {
    expect(formSpeedRules(quasit, { land: 15, fly: 30 })).toEqual([{ key: "FlatModifier", selector: "fly-speed", type: "untyped", value: -5 }]);
  });
  it("equal Speeds give no rule", () => {
    expect(formSpeedRules(quasit, quasit)).toEqual([]);
  });
});

describe("actorSpeedsOf (#1931)", () => {
  it("reads the land value and the other Speeds", () => {
    expect(actorSpeedsOf({ system: { attributes: { speed: { value: 15, otherSpeeds: [{ type: "fly", value: 35 }, { type: "bogus", value: 9 }] } } } })).toEqual({ land: 15, fly: 35 });
    expect(actorSpeedsOf({})).toEqual({});
  });
});

describe("expandForms (#1931)", () => {
  const step = {
    op: "assumeForm", dismissCost: 1, restricts: ["cast-spell"],
    forms: [
      { slug: "bat", name: "Bat Form", rules: [{ key: "CreatureSize", value: "tiny" }], replacesStrikes: "all" },
      { slug: "goblin", name: "Goblin Form", speeds: { land: 20 }, when: { flag: "goblinoid", equals: "goblin" } },
      { slug: "bugbear", name: "Bugbear Form", speeds: { land: 20 }, when: { flag: "goblinoid", equals: "bugbear" } },
    ],
  };
  it("filters by `when` against the actor's module flag and carries the shared fields", () => {
    const out = expandForms(step, actor);
    expect(out.map((f) => f.slug)).toEqual(["bat", "goblin"]);
    expect(out[0].step).toMatchObject({ op: "assumeForm", slug: "bat", name: "Bat Form", dismissCost: 1, restricts: ["cast-spell"], replacesStrikes: "all" });
    expect(out[1].step.when).toBeUndefined();
    expect(out[1].step.forms).toBeUndefined();
  });
  it("a step with no forms expands to itself", () => {
    const plain = { op: "assumeForm", slug: "x", name: "X", rules: [{ key: "CreatureSize", value: "tiny" }] };
    expect(expandForms(plain, actor)).toEqual([{ slug: "x", name: "X", step: plain }]);
  });
});

describe("table grammar for forms (#1931)", () => {
  const strikeRule = { key: "Strike", slug: "fangs", label: "PF2E.BattleForm.Attack.Fangs", attackModifier: 7, damage: { base: { damageType: "piercing", dice: 1, die: "d4", modifier: -1 } } };
  const formsStep = () => ({ op: "assumeForm", dismissCost: 1, forms: [{ slug: "bat", name: "Bat Form", rules: [{ key: "CreatureSize", value: "tiny" }, structuredClone(strikeRule)], speeds: { land: 15, fly: 30 }, replacesStrikes: "all" }] });
  const entry = (steps, requirements = []) => ({
    key: "change-shape|test", name: "Change Shape", source: "x", cost: 1, requirements, steps, limitations: [], summary: "s", reviewer: "r",
    fixture: { name: "Change Shape", cost: 1, descriptionHash: "0123456789abcd" },
  });
  const both = (e) => ({ hand: validateProseEntry(e), schema: ajvValidate([e]) });

  it("accepts a valid forms step, a named replacesStrikes list and a speeds-only form under both validators", () => {
    const step = formsStep();
    step.forms.push({ slug: "goblin", name: "Goblin", speeds: { land: 20 }, replacesStrikes: ["jaws", "claw"], when: { flag: "goblinoid", equals: "goblin" } });
    const r = both(entry([step]));
    expect(r.hand).toEqual([]);
    expect(r.schema, JSON.stringify(ajvValidate.errors)).toBe(true);
  });

  it("rejects an unlisted or empty replacesStrikes", () => {
    for (const bad of ["some", [], ["Bad Slug"], 3]) {
      const step = formsStep();
      step.forms[0].replacesStrikes = bad;
      const r = both(entry([step]));
      expect(r.hand.length, JSON.stringify(bad)).toBeGreaterThan(0);
      expect(r.schema, JSON.stringify(bad)).toBe(false);
    }
  });

  it("rejects a Strike rule in an applyEffect step, and a Strike rule missing attackModifier", () => {
    const apply = { op: "applyEffect", target: "self", rules: [structuredClone(strikeRule)], duration: 60 };
    const r1 = both(entry([apply]));
    expect(r1.hand.join()).toMatch(/not allowed/);
    expect(r1.schema).toBe(false);
    const step = formsStep();
    delete step.forms[0].rules[1].attackModifier;
    const r2 = both(entry([step]));
    expect(r2.hand.join()).toMatch(/attackModifier/);
    expect(r2.schema).toBe(false);
  });

  it("rejects both forms and rules on one step, and a form with nothing to apply", () => {
    const step = { ...formsStep(), rules: [{ key: "CreatureSize", value: "tiny" }] };
    const r1 = both(entry([step]));
    expect(r1.hand.length).toBeGreaterThan(0);
    expect(r1.schema).toBe(false);
    const empty = formsStep();
    empty.forms[0] = { slug: "bat", name: "Bat" };
    const r2 = both(entry([empty]));
    expect(r2.hand.length).toBeGreaterThan(0);
    expect(r2.schema).toBe(false);
  });

  it("validates heal and endEffect, and the hasEffect requirement", () => {
    const ok = both(entry([{ op: "heal", target: "self", formula: "2d6" }, { op: "endEffect", target: "self", slug: "effect-active-mutagen" }], ["hasEffect:effect-active-mutagen"]));
    expect(ok.hand).toEqual([]);
    expect(ok.schema, JSON.stringify(ajvValidate.errors)).toBe(true);
    const badHeal = both(entry([{ op: "heal", target: "self", formula: "lots" }]));
    expect(badHeal.hand.length).toBeGreaterThan(0);
    expect(badHeal.schema).toBe(false);
    const badReq = both(entry([], ["hasEffect:Bad Slug"]));
    expect(badReq.hand.length).toBeGreaterThan(0);
    expect(badReq.schema).toBe(false);
    const badEnd = both(entry([{ op: "endEffect", target: "self", slug: "Bad Slug" }]));
    expect(badEnd.hand.length).toBeGreaterThan(0);
    expect(badEnd.schema).toBe(false);
  });
});
