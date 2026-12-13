import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import {
  validateProseEntry, validateProseTable, matchProseEntry, descriptionHash, hashText, PROSE_IMMUNITY_TYPES, FORM_RESTRICTS, PROSE_OPS, PROSE_ZONE_EFFECT_WHO,
} from "../scripts/npc-prose-table.mjs";
import { ZONE_EFFECT_WHO } from "../scripts/prose-zones.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #1909: a missing pf2e data directory skips; a present one at the wrong version fails.
const data = checkPf2eDataDir();

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const schema = load("data/schema/npc-prose-abilities.schema.json");
const table = load("data/npc-prose-abilities.json");
const byKey = (key) => table.find((e) => e.key === key);

const ajv = new Ajv({ allErrors: true, strict: false });
const ajvValidate = ajv.compile(schema);

const base = () => structuredClone(byKey("go-dark|will-o-wisp"));

describe("npc-prose-abilities schema validation (#984)", () => {
  it("the shipped table validates against the JSON schema and the runtime validator", () => {
    expect(ajvValidate(table), JSON.stringify(ajvValidate.errors)).toBe(true);
    expect(validateProseTable(table).problems).toEqual([]);
    expect(validateProseTable(table).entries).toHaveLength(table.length);
  });

  it("accepts a well-formed entry with each closed op", () => {
    const entry = base();
    entry.toggleVia = { kind: "manual" };
    entry.steps = [
      { op: "applyCondition", target: "self", slug: "concealed", duration: "untilToggledOff" },
      { op: "applyCondition", target: "self", slug: "dazzled", value: 1, duration: 60 },
      { op: "removeCondition", target: "self", slug: "hidden" },
      { op: "applyEffect", target: "self", rules: [{ key: "FlatModifier", selector: "ac", value: 1 }], duration: 60 },
      { op: "createZone", shape: "burst", distanceFeet: 10, center: "chosenPoint", terrain: { kind: "uneven", balanceDC: 20 }, duration: 600, followsSource: false },
      { op: "note", text: "GM adjudicates" },
    ];
    expect(validateProseEntry(entry)).toEqual([]);
    expect(ajvValidate([entry]), JSON.stringify(ajvValidate.errors)).toBe(true);
  });

  it("rejects an entry with an unknown op", () => {
    const entry = base();
    entry.steps = [{ op: "runScript", code: "x" }];
    expect(validateProseEntry(entry).join()).toMatch(/unknown op/);
    expect(ajvValidate([entry])).toBe(false);
  });

  it("rejects an entry missing a required field for its op", () => {
    const entry = base();
    entry.steps = [{ op: "createZone", shape: "burst", center: "self", terrain: { kind: "uneven" }, duration: 60, followsSource: false }];
    const problems = validateProseEntry(entry).join();
    expect(problems).toMatch(/distanceFeet/);
    expect(problems).toMatch(/balanceDC/);
    expect(ajvValidate([entry])).toBe(false);
  });

  it("rejects a disallowed rule element, a bad requirement, and an untoggled untilToggledOff", () => {
    const e1 = base();
    e1.steps = [{ op: "applyEffect", target: "self", rules: [{ key: "ChoiceSet" }], duration: 60 }];
    expect(validateProseEntry(e1).join()).toMatch(/not allowed/);
    const e2 = base();
    e2.requirements = ["enemyWithin:5"];
    expect(validateProseEntry(e2).join()).toMatch(/requirements/);
    const e3 = base();
    delete e3.toggleVia;
    e3.steps = [{ op: "applyCondition", target: "self", slug: "invisible", duration: "untilToggledOff" }];
    expect(validateProseEntry(e3).join()).toMatch(/needs toggleVia/);
  });

  it("drops a bad or duplicate entry but keeps the rest", () => {
    const bad = { ...base(), key: "bad|x", steps: [{ op: "nope" }] };
    const dup = base();
    const { entries, problems } = validateProseTable([base(), bad, dup]);
    expect(entries.map((e) => e.key)).toEqual(["go-dark|will-o-wisp"]);
    expect(problems.length).toBeGreaterThanOrEqual(2);
  });
});

describe("the first three table entries (#984)", () => {
  it("Go Dark: toggleVia rollOption go-dark, one action, not offered while already invisible", () => {
    const e = byKey("go-dark|will-o-wisp");
    expect(e.toggleVia).toEqual({ kind: "rollOption", domain: "all", option: "go-dark" });
    expect(e.cost).toBe(1);
    expect(e.requirements).toEqual(["notHasCondition:invisible"]);
    expect(e.limitations.length).toBeGreaterThan(0);
  });

  it("Belly Grease: createZone with kind uneven, balanceDC 18, duration 600s", () => {
    const e = byKey("belly-grease|slurk");
    expect(e.cost).toBe(3);
    expect(e.steps).toEqual([
      expect.objectContaining({ op: "createZone", shape: "emanation", distanceFeet: 5, duration: 600, followsSource: false, terrain: { kind: "uneven", balanceDC: 18 } }),
    ]);
  });

  it("Conjure Storm: rollOption toggle + a following 30-ft zone for flyers/swimmers excluding its source (resolved at execution time)", () => {
    const e = byKey("conjure-storm|dragon-turtle");
    expect(e.toggleVia).toEqual({ kind: "rollOption", domain: "all", option: "conjure-storm" });
    const zone = e.steps[0];
    expect(zone).toMatchObject({ op: "createZone", distanceFeet: 30, followsSource: true, duration: "untilToggledOff" });
    expect(zone.terrain).toEqual({ kind: "rubble", appliesToModes: ["fly", "swim"], excludeSource: true });
    expect(JSON.stringify(zone)).not.toMatch(/TokenId/);
  });

  const packs = `${data.packsDir}/pathfinder-monster-core`;
  it.skipIf(data.missing)("each fixture hash matches the real compendium item text", () => {
    requirePf2eDataDir();
    for (const [file, key] of [["will-o-wisp", "go-dark|will-o-wisp"], ["slurk", "belly-grease|slurk"], ["dragon-turtle", "conjure-storm|dragon-turtle"]]) {
      const real = JSON.parse(readFileSync(`${packs}/${file}.json`, "utf8")).items.find((i) => i.name === byKey(key).name);
      expect(descriptionHash(real.system.description.value), key).toBe(byKey(key).fixture.descriptionHash);
      expect(real.system.actions.value).toBe(byKey(key).fixture.cost);
    }
  });
});

describe("fixture-hash mismatch disables only that entry (#984, Review Focus)", () => {
  const item = (name, html) => ({ name, system: { description: { value: html } } });

  it("hashes the normalized text: markup and whitespace edits don't change it, wording edits do", () => {
    expect(descriptionHash("<p>The  wisp <strong>glows</strong></p>")).toBe(descriptionHash("<div>The wisp glows</div>"));
    expect(descriptionHash("<p>The wisp glows</p>")).not.toBe(descriptionHash("<p>The wisp glows dimly</p>"));
    expect(hashText("a")).toMatch(/^[0-9a-f]{14}$/);
  });

  it("a changed description for one entry does not disable a sibling entry", () => {
    const html = "<p>Original grease text.</p>";
    const a = { ...base(), key: "a|x", name: "Alpha", fixture: { name: "Alpha", cost: 1, descriptionHash: descriptionHash(html) } };
    const b = { ...base(), key: "b|x", name: "Beta", fixture: { name: "Beta", cost: 1, descriptionHash: descriptionHash(html) } };
    expect(matchProseEntry([a, b], item("Alpha", html)).entry).toBe(a);
    const changed = matchProseEntry([a, b], item("Alpha", "<p>Reworded text.</p>"));
    expect(changed).toEqual({ entry: null, stale: a });
    expect(matchProseEntry([a, b], item("Beta", html)).entry).toBe(b);
  });

  it("an item with no matching name matches nothing and is not stale", () => {
    expect(matchProseEntry(table, item("Totally Unlisted", "<p>x</p>"))).toEqual({ entry: null, stale: null });
  });
});

describe("transform ops and form requirements (#1077)", () => {
  const both = (entry) => ({ hand: validateProseEntry(entry), schema: ajvValidate([entry]) });
  const withSteps = (steps, requirements = []) => ({ ...base(), requirements, steps });
  const baseForm = { op: "assumeForm", slug: "humanoid-form-rushed", name: "Humanoid Form", base: { pack: "pf2e.spell-effects", name: "Spell Effect: Humanoid Form" }, removeRules: [{ key: "FlatModifier", selector: "deception", slug: "humanoid-form-status-bonus" }], selections: { humanoidForm: "medium" }, durationSeconds: 60, dismissCost: 1, scraps: true };
  const dustForm = { op: "assumeForm", slug: "dust-form", name: "Dust Form", rules: [{ key: "BaseSpeed", selector: "fly", value: 40 }, { key: "CreatureSize", value: "tiny" }], dismissCost: 1, restricts: ["melee-attack", "ranged-attack"] };

  it("accepts assumeForm (base clone and inline rules), leaveForm and grantLinkedEffect under both validators", () => {
    const entry = withSteps([baseForm, dustForm, { op: "leaveForm" }, { op: "grantLinkedEffect", uuid: "Compendium.pf2e.bestiary-effects.Item.SA5f54t1dVah5fJm" }], ["inForm"]);
    const r = both(entry);
    expect(r.hand).toEqual([]);
    expect(r.schema, JSON.stringify(ajvValidate.errors)).toBe(true);
  });

  it("accepts inForm, inForm:<slug> and notInForm requirements and rejects other shapes", () => {
    for (const req of ["inForm", "inForm:dust-form", "notInForm"]) {
      const r = both(withSteps([], [req]));
      expect(r.hand, req).toEqual([]);
      expect(r.schema, req).toBe(true);
    }
    for (const req of ["inForm:", "inForm:Dust", "isInForm"]) {
      const r = both(withSteps([], [req]));
      expect(r.hand.join(), req).toMatch(/requirements/);
      expect(r.schema, req).toBe(false);
    }
  });

  const rejects = [
    ["both base and rules", { ...baseForm, rules: [{ key: "BaseSpeed" }] }, /exactly one of base and rules/],
    ["neither base nor rules", { op: "assumeForm", slug: "x", name: "X" }, /exactly one of base and rules/],
    ["BattleForm", { ...dustForm, rules: [{ key: "BattleForm" }] }, /"BattleForm" is not allowed/],
    ["dismissCost 2", { ...dustForm, dismissCost: 2 }, /dismissCost must be 0 or 1/],
    ["unknown restricts", { ...dustForm, restricts: ["spells"] }, /restricts/],
    ["non-bestiary-effects uuid", { op: "grantLinkedEffect", uuid: "Compendium.pf2e.spells-srd.Item.Fireball" }, /bestiary-effects/],
    ["removeRules without base", { ...dustForm, removeRules: [{ key: "FlatModifier", selector: "x" }] }, /removeRules only applies/],
    ["unknown pack", { ...baseForm, base: { pack: "pf2e.equipment", name: "x" } }, /base must be/],
  ];
  for (const [label, step, re] of rejects) {
    it(`rejects ${label}`, () => {
      const entry = withSteps([step]);
      expect(validateProseEntry(entry).join(), label).toMatch(re);
      expect(ajvValidate([entry]), label).toBe(false);
    });
  }

  it("proseRequirementHolds delegates inForm* to the form record", async () => {
    const { proseRequirementHolds } = await import("../scripts/npc-prose-abilities.mjs");
    const flags = { form: { slug: "dust-form", effectUuid: "Actor.a.Item.fx1" } };
    const actor = { items: new Map([["fx1", {}]]), getFlag: (_n, k) => flags[k], unsetFlag: async () => {} };
    expect(proseRequirementHolds("inForm", actor)).toBe(true);
    expect(proseRequirementHolds("inForm:dust-form", actor)).toBe(true);
    expect(proseRequirementHolds("notInForm", actor)).toBe(false);
    expect(proseRequirementHolds("notInForm", { items: new Map(), getFlag: () => undefined })).toBe(true);
  });
});

describe("Immunity rule key and new form restrictions (#1554)", () => {
  const both = (entry) => ({ hand: validateProseEntry(entry), schema: ajvValidate([entry]) });
  const form = (over = {}) => ({ op: "assumeForm", slug: "sand-form", name: "Sand Form", rules: [{ key: "BaseSpeed", selector: "fly", value: 40 }, { key: "Immunity", type: ["precision"] }], dismissCost: 1, ...over });
  const entryWith = (step) => ({ ...base(), requirements: [], steps: [step] });

  it("exports the closed immunity type list, precision first", () => {
    expect(PROSE_IMMUNITY_TYPES[0]).toBe("precision");
    expect(FORM_RESTRICTS).toEqual(["melee-attack", "ranged-attack", "cast-spell", "activate-item", "manipulate-action"]);
  });

  it("accepts Immunity precision in a form and in applyEffect, under both validators", () => {
    for (const step of [form(), { op: "applyEffect", target: "self", rules: [{ key: "Immunity", type: ["precision"] }], duration: 60 }]) {
      const r = both(entryWith(step));
      expect(r.hand).toEqual([]);
      expect(r.schema, JSON.stringify(ajvValidate.errors)).toBe(true);
    }
  });

  it("rejects an unlisted or missing immunity type, naming the type", () => {
    for (const rule of [{ key: "Immunity", type: ["fire"] }, { key: "Immunity", type: ["precision", "fire"] }, { key: "Immunity" }, { key: "Immunity", type: [] }, { key: "Immunity", type: "precision" }]) {
      for (const step of [form({ rules: [rule] }), { op: "applyEffect", target: "self", rules: [rule], duration: 60 }]) {
        const r = both(entryWith(step));
        expect(r.hand.join(), JSON.stringify(rule)).toMatch(/Immunity/);
        expect(r.schema, JSON.stringify(rule)).toBe(false);
      }
    }
    expect(validateProseEntry(entryWith(form({ rules: [{ key: "Immunity", type: ["fire"] }] }))).join()).toMatch(/"fire"/);
  });

  it("accepts the three new restricts and rejects an unknown one", () => {
    const ok = both(entryWith(form({ restricts: ["cast-spell", "activate-item", "manipulate-action"] })));
    expect(ok.hand).toEqual([]);
    expect(ok.schema, JSON.stringify(ajvValidate.errors)).toBe(true);
    const bad = both(entryWith(form({ restricts: ["fly"] })));
    expect(bad.hand.join()).toMatch(/restricts/);
    expect(bad.schema).toBe(false);
  });
});

describe("fire and aura-source ops (#1078)", () => {
  const both = (entry) => ({ hand: validateProseEntry(entry), schema: ajvValidate([entry]) });
  const plain = () => {
    const e = base();
    delete e.toggleVia;
    delete e.offSummary;
    return e;
  };
  const withSteps = (steps, extra = {}) => ({ ...plain(), steps, ...extra });

  it("accepts extinguishFires, deployAuraSource and an offSteps recall under both validators", () => {
    const fire = both(withSteps([{ op: "extinguishFires", radiusFeet: 5 }]));
    expect(fire.hand).toEqual([]);
    expect(fire.schema, JSON.stringify(ajvValidate.errors)).toBe(true);
    const halo = both(withSteps([{ op: "deployAuraSource", rangeFeet: 90, auraName: "Inspiring Presence" }], { toggleVia: { kind: "manual" }, offSummary: "recall", offSteps: [{ op: "recallAuraSource" }] }));
    expect(halo.hand).toEqual([]);
    expect(halo.schema, JSON.stringify(ajvValidate.errors)).toBe(true);
  });

  // #1592: Drench on a single 5-foot square.
  it("accepts extinguishFires squareFeet 5 under both validators (#1592)", () => {
    const r = both(withSteps([{ op: "extinguishFires", squareFeet: 5 }]));
    expect(r.hand).toEqual([]);
    expect(r.schema, JSON.stringify(ajvValidate.errors)).toBe(true);
  });
  for (const [label, step, re] of [
    ["both squareFeet and radiusFeet", { op: "extinguishFires", squareFeet: 5, radiusFeet: 5 }, /squareFeet/],
    ["squareFeet 10", { op: "extinguishFires", squareFeet: 10 }, /squareFeet/],
    ["neither field", { op: "extinguishFires" }, /radiusFeet or squareFeet/],
  ]) {
    it(`rejects extinguishFires with ${label} (#1592)`, () => {
      const r = both(withSteps([step]));
      expect(r.hand.join()).toMatch(re);
      expect(r.schema).toBe(false);
    });
  }

  // #1593: the halo's zone carries a creature effect (the same shape as a createZone effect).
  const FX = "Compendium.pf2e.bestiary-effects.Item.tgF8r8uXyw3IFWBp";
  const haloWith = (effect) => both(withSteps([{ op: "deployAuraSource", rangeFeet: 90, auraName: "Inspiring Presence", ...(effect === undefined ? {} : { effect }) }], { toggleVia: { kind: "manual" }, offSummary: "recall", offSteps: [{ op: "recallAuraSource" }] }));
  it("accepts an effect on deployAuraSource under both validators (#1593)", () => {
    for (const effect of [{ uuid: FX }, { uuid: FX, who: "notSource" }]) {
      const r = haloWith(effect);
      expect(r.hand).toEqual([]);
      expect(r.schema, JSON.stringify(ajvValidate.errors)).toBe(true);
    }
    expect(haloWith(undefined).hand).toEqual([]);
  });
  for (const [label, effect, re] of [
    ["an unknown who", { uuid: FX, who: "everyone" }, /effect\.who/],
    ["a missing uuid", { who: "notSource" }, /effect must be/],
    ["an extra key", { uuid: FX, extra: 1 }, /effect must be/],
    ["a non-bestiary uuid", { uuid: "Compendium.pf2e.spells-srd.Item.Fireball" }, /effect must be/],
  ]) {
    it(`rejects deployAuraSource effect with ${label} (#1593)`, () => {
      const r = haloWith(effect);
      expect(r.hand.join()).toMatch(re);
      expect(r.schema).toBe(false);
    });
  }

  const rejects = [
    ["extinguishFires without a radius", [{ op: "extinguishFires" }], {}, /radiusFeet/],
    ["extinguishFires with a negative radius", [{ op: "extinguishFires", radiusFeet: -5 }], {}, /radiusFeet/],
    ["deployAuraSource without a range", [{ op: "deployAuraSource" }], {}, /rangeFeet/],
    ["offSteps on a non-toggle entry", [], { offSteps: [{ op: "recallAuraSource" }] }, /offSteps needs toggleVia/],
    ["a bad offStep", [], { toggleVia: { kind: "manual" }, offSummary: "x", offSteps: [{ op: "runScript" }] }, /unknown op/],
  ];
  for (const [label, steps, extra, re] of rejects) {
    it(`rejects ${label}`, () => {
      const r = both(withSteps(steps, extra));
      expect(r.hand.join()).toMatch(re);
      // The JSON schema does not express "offSteps needs toggleVia" (the runtime validator does).
      if (!label.startsWith("offSteps on")) expect(r.schema).toBe(false);
    });
  }
});

describe("obscure zones, onTerrain requirement and recharge (#1774)", () => {
  const both = (entry) => ({ hand: validateProseEntry(entry), schema: ajvValidate([entry]) });
  const zone = (extra) => ({ op: "createZone", shape: "emanation", distanceFeet: 30, center: "self", duration: 60, followsSource: false, ...extra });
  const withZone = (step, patch = {}) => ({ ...base(), steps: [step], ...patch });

  it("accepts a createZone with obscure and no terrain", () => {
    const r = both(withZone(zone({ obscure: { blocksSight: true } })));
    expect(r.hand).toEqual([]);
    expect(r.schema, JSON.stringify(ajvValidate.errors)).toBe(true);
  });

  const zoneRejects = [
    ["both terrain and obscure", zone({ terrain: { kind: "uneven", balanceDC: 18 }, obscure: { blocksSight: false } }), /exactly one of terrain and obscure/],
    ["neither terrain nor obscure", zone({}), /exactly one of terrain and obscure/],
    ["non-boolean blocksSight", zone({ obscure: { blocksSight: "yes" } }), /blocksSight/],
    ["missing blocksSight", zone({ obscure: {} }), /blocksSight/],
  ];
  for (const [label, step, re] of zoneRejects) {
    it(`rejects ${label}`, () => {
      const r = both(withZone(step));
      expect(r.hand.join(), label).toMatch(re);
      expect(r.schema, label).toBe(false);
    });
  }

  it("accepts onTerrain:<kind> requirements and rejects other shapes", () => {
    for (const req of ["onTerrain:water", "onTerrain:lava"]) {
      const r = both({ ...base(), requirements: [req] });
      expect(r.hand, req).toEqual([]);
      expect(r.schema, req).toBe(true);
    }
    for (const req of ["onTerrain:lava2", "onTerrain:", "onTerrain:swamp"]) {
      const r = both({ ...base(), requirements: [req] });
      expect(r.hand.join(), req).toMatch(/requirements/);
      expect(r.schema, req).toBe(false);
    }
  });

  it("accepts a dice-formula recharge and rejects other shapes", () => {
    for (const recharge of ["2d6", "1d4", "10d10"]) {
      const r = both({ ...base(), recharge });
      expect(r.hand, recharge).toEqual([]);
      expect(r.schema, recharge).toBe(true);
    }
    for (const recharge of ["2d", 7, "d6", "0d6", "2d0"]) {
      const r = both({ ...base(), recharge });
      expect(r.hand.join(), String(recharge)).toMatch(/recharge/);
      expect(r.schema, String(recharge)).toBe(false);
    }
  });
});

describe("assumeForm suspends (#1556)", () => {
  const both = (entry) => ({ hand: validateProseEntry(entry), schema: ajvValidate([entry]) });
  const form = (over = {}) => ({ op: "assumeForm", slug: "vapor-form", name: "Vapor Form", rules: [{ key: "BaseSpeed", selector: "fly", value: 10 }], dismissCost: 1, ...over });
  const entryWith = (step) => ({ ...base(), requirements: [], steps: [step] });

  it("accepts suspends fast-healing", () => {
    const ok = both(entryWith(form({ suspends: ["fast-healing"] })));
    expect(ok.hand).toEqual([]);
    expect(ok.schema, JSON.stringify(ajvValidate.errors)).toBe(true);
  });

  it("rejects an unlisted value, an empty list and a non-list", () => {
    for (const suspends of [["regeneration"], [], "fast-healing"]) {
      const r = both(entryWith(form({ suspends })));
      expect(r.hand.join(), JSON.stringify(suspends)).toMatch(/suspends/);
      expect(r.schema, JSON.stringify(suspends)).toBe(false);
    }
  });
});

// #1956: the counteractLight step (Inhale Light), under both validators.
describe("counteractLight op (#1956)", () => {
  const both = (entry) => ({ hand: validateProseEntry(entry), schema: ajvValidate([entry]) });
  const plain = () => {
    const e = base();
    delete e.toggleVia;
    delete e.offSummary;
    return e;
  };
  const RIDER = "Compendium.pf2e.bestiary-effects.Item.ANZPiu3eb3byDRUk";
  const step = (over = {}) => ({ op: "counteractLight", modifier: 8, rank: 2, farFeet: 30, farCost: 2, riderEffect: RIDER, ...over });
  const withStep = (s) => ({ ...plain(), steps: [s] });
  it("accepts the shipped shape", () => {
    const r = both(withStep(step()));
    expect(r.hand).toEqual([]);
    expect(r.schema, JSON.stringify(ajvValidate.errors)).toBe(true);
  });
  for (const [label, over, re] of [
    ["a non-integer modifier", { modifier: 8.5 }, /modifier/],
    ["a rank above 10", { rank: 11 }, /rank/],
    ["a zero far distance", { farFeet: 0 }, /farFeet/],
    ["a far cost of 4", { farCost: 4 }, /farCost/],
    ["a non-bestiary rider", { riderEffect: "Compendium.pf2e.spells-srd.Item.Fireball" }, /riderEffect/],
  ]) {
    it(`rejects ${label}`, () => {
      const r = both(withStep(step(over)));
      expect(r.hand.join()).toMatch(re);
      expect(r.schema).toBe(false);
    });
  }
  it("rejects a missing field and an extra field", () => {
    const missing = step();
    delete missing.riderEffect;
    expect(both(withStep(missing)).hand.join()).toMatch(/riderEffect/);
    expect(both(withStep(missing)).schema).toBe(false);
    expect(both(withStep(step({ extra: 1 }))).schema).toBe(false);
  });
});

// #1956: the drainLight step (Drain Light), under both validators.
describe("drainLight op (#1956)", () => {
  const both = (entry) => ({ hand: validateProseEntry(entry), schema: ajvValidate([entry]) });
  const plain = () => {
    const e = base();
    delete e.toggleVia;
    delete e.offSummary;
    return e;
  };
  const step = (over = {}) => ({ op: "drainLight", rangeFeet: 30, heal: "2d8+10", critHeal: "4d8+20", ...over });
  const withStep = (s) => ({ ...plain(), steps: [s] });
  it("accepts the shipped shape, with or without a flat bonus", () => {
    for (const s of [step(), step({ heal: "2d8", critHeal: "4d8" })]) {
      const r = both(withStep(s));
      expect(r.hand).toEqual([]);
      expect(r.schema, JSON.stringify(ajvValidate.errors)).toBe(true);
    }
  });
  for (const [label, over, re] of [
    ["a zero range", { rangeFeet: 0 }, /rangeFeet/],
    ["a heal with spaces", { heal: "2d8 + 10" }, /heal must be/],
    ["a heal that is not dice", { heal: "10" }, /heal must be/],
    ["a bad critHeal", { critHeal: "x" }, /critHeal/],
  ]) {
    it(`rejects ${label}`, () => {
      const r = both(withStep(step(over)));
      expect(r.hand.join()).toMatch(re);
      expect(r.schema).toBe(false);
    });
  }
  it("rejects an extra field under the schema", () => {
    expect(both(withStep(step({ extra: 1 }))).schema).toBe(false);
  });
});

// #1956: the consumeMagic step (Arcane Consumption), under both validators.
describe("consumeMagic op (#1956)", () => {
  const both = (entry) => ({ hand: validateProseEntry(entry), schema: ajvValidate([entry]) });
  const plain = () => {
    const e = base();
    delete e.toggleVia;
    delete e.offSummary;
    return e;
  };
  const step = (over = {}) => ({ op: "consumeMagic", modifier: 16, heal: "2d8", ...over });
  const withStep = (s) => ({ ...plain(), steps: [s] });
  it("accepts the shipped shapes", () => {
    for (const s of [step(), step({ modifier: 11 })]) {
      const r = both(withStep(s));
      expect(r.hand).toEqual([]);
      expect(r.schema, JSON.stringify(ajvValidate.errors)).toBe(true);
    }
  });
  for (const [label, over, re] of [
    ["a non-integer modifier", { modifier: 1.5 }, /modifier/],
    ["a bad heal formula", { heal: "2d8 + 1" }, /heal must be/],
    ["a missing heal", { heal: undefined }, /heal must be/],
  ]) {
    it(`rejects ${label}`, () => {
      const r = both(withStep(step(over)));
      expect(r.hand.join()).toMatch(re);
      expect(r.schema).toBe(false);
    });
  }
  it("rejects an extra field under the schema", () => {
    expect(both(withStep(step({ extra: 1 }))).schema).toBe(false);
  });
});

// #1978: the counteractFire step (Manipulate Flames), under both validators.
describe("counteractFire op (#1978)", () => {
  const both = (entry) => ({ hand: validateProseEntry(entry), schema: ajvValidate([entry]) });
  const plain = () => {
    const e = base();
    delete e.toggleVia;
    delete e.offSummary;
    return e;
  };
  const step = (over = {}) => ({ op: "counteractFire", radiusFeet: 100, ...over });
  const withStep = (s) => ({ ...plain(), steps: [s] });
  it("is a known op", () => {
    expect(PROSE_OPS).toContain("counteractFire");
  });
  it("accepts the shipped shape", () => {
    const r = both(withStep(step()));
    expect(r.hand).toEqual([]);
    expect(r.schema, JSON.stringify(ajvValidate.errors)).toBe(true);
  });
  for (const [label, over, re] of [
    ["a zero radius", { radiusFeet: 0 }, /radiusFeet/],
    ["a negative radius", { radiusFeet: -5 }, /radiusFeet/],
    ["a non-number radius", { radiusFeet: "100" }, /radiusFeet/],
    ["a missing radius", { radiusFeet: undefined }, /radiusFeet/],
  ]) {
    it(`rejects ${label}`, () => {
      const r = both(withStep(step(over)));
      expect(r.hand.join()).toMatch(re);
      expect(r.schema).toBe(false);
    });
  }
  it("rejects an extra field (a typed-in rank or modifier) under the schema", () => {
    expect(both(withStep(step({ rank: 10 }))).schema).toBe(false);
    expect(both(withStep(step({ modifier: 32 }))).schema).toBe(false);
  });
});

// #1966: the buffHazards step (Catchy Slogan), under both validators.
describe("buffHazards op (#1966)", () => {
  const both = (entry) => ({ hand: validateProseEntry(entry), schema: ajvValidate([entry]) });
  const plain = () => {
    const e = base();
    delete e.toggleVia;
    delete e.offSummary;
    return e;
  };
  const step = (over = {}) => ({ op: "buffHazards", radiusFeet: 30, effect: "Compendium.pf2e.bestiary-effects.Item.wFpKEx9KSjoVg9xq", seconds: 6, ...over });
  const withStep = (s) => ({ ...plain(), steps: [s] });
  it("is a known op", () => {
    expect(PROSE_OPS).toContain("buffHazards");
  });
  it("accepts the shipped shape", () => {
    const r = both(withStep(step()));
    expect(r.hand).toEqual([]);
    expect(r.schema, JSON.stringify(ajvValidate.errors)).toBe(true);
  });
  for (const [label, over, re] of [
    ["a zero radius", { radiusFeet: 0 }, /radiusFeet/],
    ["a non-number radius", { radiusFeet: "30" }, /radiusFeet/],
    ["a missing radius", { radiusFeet: undefined }, /radiusFeet/],
    ["a name instead of an effect uuid", { effect: "Effect: Catchy Slogan" }, /effect/],
    ["a missing effect", { effect: undefined }, /effect/],
    ["zero seconds", { seconds: 0 }, /seconds/],
    ["fractional seconds", { seconds: 1.5 }, /seconds/],
    ["missing seconds", { seconds: undefined }, /seconds/],
  ]) {
    it(`rejects ${label}`, () => {
      const r = both(withStep(step(over)));
      expect(r.hand.join()).toMatch(re);
      expect(r.schema).toBe(false);
    });
  }
  it("rejects an extra field under the schema", () => {
    expect(both(withStep(step({ bonus: 2 }))).schema).toBe(false);
  });
});

// #1972: Cloud of Giggles' three form step fields, under both validators.
describe("assumeForm onlyFly / shareSpaces / giggles (#1972)", () => {
  const both = (entry) => ({ hand: validateProseEntry(entry), schema: ajvValidate([entry]) });
  const form = (over = {}) => ({ op: "assumeForm", slug: "cloud-of-giggles", name: "Cloud of Giggles", rules: [{ key: "Resistance", type: "physical", value: 20 }], durationSeconds: 600, dismissCost: 1, ...over });
  const entryWith = (step) => ({ ...base(), requirements: [], steps: [step] });

  it("accepts the three fields together, under both validators", () => {
    const r = both(entryWith(form({ onlyFly: true, shareSpaces: true, giggles: { dc: 41 } })));
    expect(r.hand).toEqual([]);
    expect(r.schema, JSON.stringify(ajvValidate.errors)).toBe(true);
  });

  it("an older step without them is unchanged", () => {
    const r = both(entryWith(form()));
    expect(r.hand).toEqual([]);
    expect(r.schema).toBe(true);
  });

  it("rejects a non-true flag, and a giggles without a positive integer dc or with an extra key", () => {
    const bad = [
      { onlyFly: false }, { onlyFly: "yes" }, { shareSpaces: 1 }, { shareSpaces: false },
      { giggles: {} }, { giggles: { dc: "41" } }, { giggles: { dc: 0 } }, { giggles: { dc: 41.5 } }, { giggles: { dc: 41, x: 1 } }, { giggles: 41 },
    ];
    for (const over of bad) {
      const r = both(entryWith(form(over)));
      expect(r.hand.join(), JSON.stringify(over)).toMatch(/onlyFly|shareSpaces|giggles/);
      expect(r.schema, JSON.stringify(over)).toBe(false);
    }
  });

  it("giggles need a durationSeconds (the cloud lasts a set time)", () => {
    const r = validateProseEntry(entryWith(form({ durationSeconds: undefined, giggles: { dc: 41 } })));
    expect(r.join()).toMatch(/giggles.*durationSeconds|durationSeconds/);
  });
});

// #1979: the claimWealth step (Claim Wealth), under both validators. It carries no parameters: the glow flag,
// the reach and the record are the module's own.
describe("claimWealth op (#1979)", () => {
  const both = (entry) => ({ hand: validateProseEntry(entry), schema: ajvValidate([entry]) });
  const plain = () => {
    const e = base();
    delete e.toggleVia;
    delete e.offSummary;
    return e;
  };
  const withStep = (s) => ({ ...plain(), steps: [s] });
  it("is a known op", () => {
    expect(PROSE_OPS).toContain("claimWealth");
  });
  it("accepts the bare step", () => {
    const r = both(withStep({ op: "claimWealth" }));
    expect(r.hand).toEqual([]);
    expect(r.schema, JSON.stringify(ajvValidate.errors)).toBe(true);
  });
  it("rejects an extra field under both validators", () => {
    const r = both(withStep({ op: "claimWealth", radiusFeet: 15 }));
    expect(r.hand.join()).toMatch(/claimWealth/);
    expect(r.schema).toBe(false);
  });
});

describe("flag-only zones: concealsWithin, bleedLock and the benefitsFromBlood who (#1965)", () => {
  const both = (entry) => ({ hand: validateProseEntry(entry), schema: ajvValidate([entry]) });
  const FX = "Compendium.pf2e.bestiary-effects.Item.nP1KEogCiRdVq0UB";
  const zone = (extra) => ({ op: "createZone", shape: "emanation", distanceFeet: 15, center: "self", duration: 60, followsSource: false, ...extra });
  const withZone = (step) => ({ ...base(), steps: [step] });

  it("the two who lists are equal and contain benefitsFromBlood", () => {
    expect([...PROSE_ZONE_EFFECT_WHO]).toEqual(["any", "notSource", "foes", "allies", "benefitsFromBlood"]);
    expect([...PROSE_ZONE_EFFECT_WHO]).toEqual([...ZONE_EFFECT_WHO]);
  });
  it("accepts a zone of flags only (with and without the effect), under both validators", () => {
    for (const step of [
      zone({ concealsWithin: true, bleedLock: true, effect: { uuid: FX, who: "benefitsFromBlood" } }),
      zone({ concealsWithin: true }),
      zone({ bleedLock: true }),
    ]) {
      const r = both(withZone(step));
      expect(r.hand, JSON.stringify(step)).toEqual([]);
      expect(r.schema, JSON.stringify(ajvValidate.errors)).toBe(true);
    }
  });
  for (const [label, step, re] of [
    ["a non-boolean concealsWithin", zone({ concealsWithin: "yes" }), /concealsWithin/],
    ["a false concealsWithin alone", zone({ concealsWithin: false }), /concealsWithin|exactly one/],
    ["a non-boolean bleedLock", zone({ bleedLock: 1 }), /bleedLock/],
    ["concealsWithin beside terrain", zone({ concealsWithin: true, terrain: { kind: "uneven", balanceDC: 18 } }), /concealsWithin|exactly one/],
    ["bleedLock beside an obscuring cloud", zone({ bleedLock: true, obscure: { blocksSight: false } }), /bleedLock|exactly one/],
    ["an effect on a cloud", zone({ obscure: { blocksSight: false }, effect: { uuid: FX } }), /effect/],
    ["an unknown who", zone({ concealsWithin: true, effect: { uuid: FX, who: "bloodseekers" } }), /effect\.who/],
  ]) {
    it(`rejects ${label}`, () => {
      const r = both(withZone(step));
      expect(r.hand.join(), label).toMatch(re);
      expect(r.schema, label).toBe(false);
    });
  }
});
