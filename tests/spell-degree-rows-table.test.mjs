import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { describe, it, expect } from "vitest";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { renderPlain } from "../scripts/npc-self-parse.mjs";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { degreeRowProblems } from "../scripts/npc-save-overrides-table.mjs";
import { EXPECTED as NEW_EXPECTED, FULL, NOTED, degreeShape, packSpellsByName } from "./helpers/debuff-spell-row-expectations.mjs"; // #3924
import { validateSpellDegreeTable, spellDegreeEntryProblems, lookupSpellDegreeRow, spellDegreeRowFor, loadSpellDegreeTable, getSpellDegreeTable, setSpellDegreeTable } from "../scripts/spell-degree-cast.mjs";

// #3685: the reviewed spell-degree table (data/spell-degree-rows.json): Sleep, Paralyze, Blindness and Enfeeble as the Wheel of Misery casts them
// (rank 3). Every row is pinned to the pf2e 8.7.2 pack text by `descriptionHash`; a changed text disables the row. The degree rows are written
// HERE from the pack text (not copied from the data file), so a wrong number in the data fails.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const RAW = () => load("data/spell-degree-rows.json");
const SCHEMA = () => load("data/schema/spell-degree-rows.schema.json");
const PACK = checkPf2eDataDir().ok;
const PACK_PATHS = { Sleep: "spells/spells/rank-1/sleep.json", Paralyze: "spells/spells/rank-3/paralyze.json", Blindness: "spells/spells/rank-3/blindness.json", Enfeeble: "spells/spells/rank-1/enfeeble.json" };
const packSpell = (name) => JSON.parse(readFileSync(`${resolvePf2eDataDir().packsDir}/${PACK_PATHS[name]}`, "utf8"));
const UUIDS = { Sleep: "o4lRVTwSxnOOn5vl", Paralyze: "DCQHaLrYXMI37dvW", Blindness: "VosLNn2M8S7JH67D", Enfeeble: "J7Y7tl0bbdz7TcCc" };

const deg = (over = {}) => ({ none: false, conditions: [], penalties: [], immuneSeconds: null, ...over });
const cond = (slug, value, durationSeconds) => ({ slug, value, durationSeconds });
const NONE = deg({ none: true });
// What each pack text says, degree by degree (pf2e 8.7.2).
const EXPECTED = {
  Sleep: { save: "will", area: { kind: "burst", feet: 5 }, degrees: {
    criticalSuccess: NONE, // "The creature is unaffected."
    success: deg({ penalties: [{ type: "status", value: -1, selectors: ["perception"], durationSeconds: 6 }] }), // "a -1 status penalty to Perception checks for 1 round"
    failure: deg({ conditions: [cond("unconscious", null, 60)] }), // "falls unconscious ... after 1 minute, it wakes up automatically"
    criticalFailure: deg({ conditions: [cond("unconscious", null, 3600)] }), // "... after 1 hour"
  } },
  Paralyze: { save: "will", area: { kind: "single" }, degrees: {
    criticalSuccess: NONE,
    success: deg({ conditions: [cond("stunned", 1, null)] }), // "Stunned 1"
    failure: deg({ conditions: [cond("paralyzed", null, 6)] }), // "Paralyzed for 1 round"
    criticalFailure: deg({ conditions: [cond("paralyzed", null, 24)], turnEndSave: { stat: "will", reduceRounds: 1 } }), // "Paralyzed for 4 rounds. At the end of each of its turns, it can attempt a new Will save to reduce the remaining duration by 1 round" (#3799: the module rolls it; no gmNote)
  } },
  Blindness: { save: "fortitude", area: { kind: "single" }, degrees: { // "The target then becomes temporarily immune for 1 minute."
    criticalSuccess: deg({ none: true, immuneSeconds: 60 }),
    success: deg({ conditions: [cond("blinded", null, "targetNextTurnStart")], immuneSeconds: 60 }), // "until its next turn begins"
    failure: deg({ conditions: [cond("blinded", null, 60)], immuneSeconds: 60 }), // "for 1 minute"
    criticalFailure: deg({ conditions: [cond("blinded", null, null)], immuneSeconds: 60 }), // "permanently"
  } },
  Enfeeble: { save: "fortitude", area: { kind: "single" }, degrees: {
    criticalSuccess: NONE,
    success: deg({ conditions: [cond("enfeebled", 1, "actorNextTurnStart")] }), // "Enfeebled 1 until the start of your next turn"
    failure: deg({ conditions: [cond("enfeebled", 2, 60)] }), // "Enfeebled 2 for 1 minute"
    criticalFailure: deg({ conditions: [cond("enfeebled", 3, 60)] }), // "Enfeebled 3 for 1 minute"
  } },
};

describe("the shipped spell-degree table (#3685)", () => {
  it("validates with no problems, in the module's own validator and against the JSON schema", () => {
    const raw = RAW();
    expect(validateSpellDegreeTable(raw)).toEqual([]);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA());
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(raw.entries.map((e) => e.name)).toEqual(["Sleep", "Paralyze", "Blindness", "Enfeeble", ...Object.keys(NEW_EXPECTED)]); // #3924: the 18 reviewed debuff spells follow the #3685 four
  });
  for (const name of Object.keys(EXPECTED)) {
    it(`${name}: the save, the area and every degree row are what the pack text says`, () => {
      const row = RAW().entries.find((e) => e.name === name);
      expect(row.spellUuid).toBe(`Compendium.pf2e.spells-srd.Item.${UUIDS[name]}`);
      expect(row.save).toBe(EXPECTED[name].save);
      expect(row.area).toEqual(EXPECTED[name].area);
      expect(row.degrees).toEqual(EXPECTED[name].degrees);
      expect(row.fixture).toEqual({ name, descriptionHash: row.descriptionHash });
      expect(row.key).toBe(`spell-degree|${name.toLowerCase()}`);
    });
  }
  it.skipIf(!PACK)("every row's hash is the hash of the pack spell's text, its uuid id is the pack id, and its reviewer line quotes each degree text of the pack", () => {
    for (const row of RAW().entries.filter((e) => PACK_PATHS[e.name])) {
      const spell = packSpell(row.name);
      expect(row.descriptionHash, row.name).toBe(descriptionHash(spell.system.description.value));
      expect(row.spellUuid.split(".").pop(), row.name).toBe(spell._id);
      const paras = [...spell.system.description.value.matchAll(/<p><strong>(Critical Success|Success|Failure|Critical Failure)<\/strong>([^]*?)<\/p>/g)];
      expect(paras, row.name).toHaveLength(4);
      for (const [, label, body] of paras) expect(row.reviewer, `${row.name} ${label}`).toContain(renderPlain(body).trim());
    }
  });
  it.skipIf(!PACK)("the pack's saves and areas are the table's (Sleep a 5-foot burst, the rest one creature)", () => {
    for (const row of RAW().entries) {
      const s = (PACK_PATHS[row.name] ? packSpell(row.name) : packSpellsByName().get(row.name)).system;
      expect(s.defense.save.statistic, row.name).toBe(row.save);
      expect(s.defense.save.basic, row.name).toBe(false);
      if (row.area.kind === "burst") expect(s.area).toEqual({ type: "burst", value: row.area.feet });
      else expect(s.target.value).toBe("1 creature");
    }
  });
});

// #3924: the 18 reviewed rows for the NPC debuff spells whose Failure or Critical Failure the parser read as nothing (or wrongly).
describe("the 18 reviewed debuff-spell rows (#3924)", () => {
  const rowOf = (name) => RAW().entries.find((e) => e.name === name);
  const slugOf = (name) => name.toLowerCase().replace(/'/g, "").replace(/[^a-z0-9]+/g, "-");
  for (const [name, exp] of Object.entries(NEW_EXPECTED)) {
    it.skipIf(!PACK)(`${name}: the uuid, save, key, area and the modelled content of every degree are what the pack text says`, () => {
      const row = rowOf(name);
      const spell = packSpellsByName().get(name);
      expect(row.spellUuid).toBe(`Compendium.pf2e.spells-srd.Item.${spell._id}`);
      expect(row.descriptionHash).toBe(descriptionHash(spell.system.description.value));
      expect(row.key).toBe(`spell-degree|${slugOf(name)}`);
      expect(row.save).toBe(exp.save);
      expect(spell.system.defense.save.statistic).toBe(exp.save);
      expect(row.area).toEqual({ kind: "single" });
      expect(row.fixture).toEqual({ name, descriptionHash: row.descriptionHash });
      for (const [degree, x] of Object.entries(exp.d)) {
        const { gmNote, ...rest } = row.degrees[degree];
        expect(rest, `${name} ${degree}`).toEqual(degreeShape(x));
        if (x.note) expect(gmNote, `${name} ${degree} note`).toMatch(x.note);
        else expect(gmNote, `${name} ${degree} has no note`).toBeUndefined();
      }
    });
    it.skipIf(!PACK)(`${name}: the reviewer line quotes every degree paragraph of the pack text`, () => {
      const spell = packSpellsByName().get(name);
      const paras = [...spell.system.description.value.matchAll(/<p><strong>(Critical Success|Success|Failure|Critical Failure)<\/strong>([^]*?)<\/p>/g)];
      expect(paras.length, name).toBeGreaterThanOrEqual(3);
      for (const [, label, body] of paras) expect(rowOf(name).reviewer, `${name} ${label}`).toContain(renderPlain(body).trim());
    });
  }
  it("the 18 rows validate in the module's validator and the schema, and the counts are 3 full and 15 row-plus-note", () => {
    expect([...FULL].sort()).toEqual(["Confusion", "Magical Fetters", "Manifestation of Spirits"]);
    expect(NOTED).toHaveLength(15);
    expect(Object.keys(NEW_EXPECTED)).toHaveLength(18);
    const noted = RAW().entries.filter((e) => NEW_EXPECTED[e.name] && Object.values(e.degrees).some((d) => d.gmNote)).map((e) => e.name);
    expect([...noted].sort()).toEqual([...NOTED].sort());
  });
  it("Magical Fetters' Speed penalty is the module's own Speed selector (all-speeds, status -10 ft), carried by the same writer as every other penalty", () => {
    const f = rowOf("Magical Fetters").degrees;
    for (const k of ["success", "failure", "criticalFailure"]) expect(f[k].penalties).toEqual([expect.objectContaining({ type: "status", value: -10, selectors: ["all-speeds"] })]);
    expect(JSON.stringify(RAW())).not.toMatch(/"selectors":\["speed"\]/);
  });
  it("only Confusion's failure and Dominate's failure carry a turn-end save (the rest have none)", () => {
    const saves = RAW().entries.flatMap((e) => Object.entries(e.degrees).filter(([, d]) => d.turnEndSave).map(([k, d]) => `${e.name}|${k}|${d.turnEndSave.stat}|${d.turnEndSave.reduceRounds}`));
    expect([...saves].sort()).toEqual(["Confusion|failure|will|10", "Dominate|failure|will|14400", "Paralyze|criticalFailure|will|1"]);
  });
  it("Mind Games' critical success applies nothing to the target (the caster is the one Stunned: a note, not a condition)", () => {
    const d = rowOf("Mind Games").degrees.criticalSuccess;
    expect(d.none).toBe(true);
    expect(d.conditions).toEqual([]);
    expect(d.gmNote).toMatch(/caster/);
  });
});

describe("validateSpellDegreeTable rejects a malformed table (#3685)", () => {
  const good = () => structuredClone(RAW().entries[3]); // Enfeeble
  const table = (...entries) => ({ version: 1, entries });
  const bad = (mutate) => { const e = good(); mutate(e); return validateSpellDegreeTable(table(e)).join("|"); };
  it("accepts the good row and a table with no entries array is a problem", () => {
    expect(validateSpellDegreeTable(table(good()))).toEqual([]);
    expect(validateSpellDegreeTable({ version: 1 }).join("|")).toMatch(/entries/);
    expect(validateSpellDegreeTable(null).join("|")).toMatch(/object/);
  });
  it("an unknown save or a missing save fails", () => {
    expect(bad((e) => { e.save = "luck"; })).toMatch(/save/);
    expect(bad((e) => { delete e.save; })).toMatch(/save/);
  });
  it("degrees: empty, a missing degree, an unknown degree name", () => {
    expect(bad((e) => { e.degrees = {}; })).toMatch(/degrees/);
    expect(bad((e) => { delete e.degrees.failure; })).toMatch(/failure/);
    expect(bad((e) => { e.degrees.mildSuccess = structuredClone(e.degrees.success); })).toMatch(/mildSuccess/);
  });
  it("area: an unknown kind, a burst with no or fractional feet, a single with feet", () => {
    expect(bad((e) => { e.area = { kind: "cone", feet: 15 }; })).toMatch(/area/);
    expect(bad((e) => { e.area = { kind: "burst" }; })).toMatch(/area/);
    expect(bad((e) => { e.area = { kind: "burst", feet: 2.5 }; })).toMatch(/area/);
    expect(bad((e) => { e.area = { kind: "single", feet: 5 }; })).toMatch(/area/);
    expect(bad((e) => { e.area = null; })).toMatch(/area/);
  });
  it("identity: hash, uuid, key, name, fixture, reviewer", () => {
    expect(bad((e) => { e.descriptionHash = "xyz"; })).toMatch(/descriptionHash/);
    expect(bad((e) => { e.spellUuid = "Compendium.pf2e.spells-srd.Item.short"; })).toMatch(/spellUuid/);
    expect(bad((e) => { e.key = "enfeeble"; })).toMatch(/key/);
    expect(bad((e) => { e.name = ""; })).toMatch(/name/);
    expect(bad((e) => { e.fixture = { name: "Other", descriptionHash: e.descriptionHash }; })).toMatch(/fixture/);
    expect(bad((e) => { e.reviewer = ""; })).toMatch(/reviewer/);
    expect(bad((e) => { e.surprise = 1; })).toMatch(/surprise/);
  });
  it("the degree vocabulary is the apply vocabulary: a misspelled marker, a non-positive duration, an unknown condition, a bad penalty, a bad immunity all fail", () => {
    expect(bad((e) => { e.degrees.success.conditions[0].durationSeconds = "actorNextTurnStar"; })).toMatch(/duration/);
    expect(bad((e) => { e.degrees.success.conditions[0].durationSeconds = -6; })).toMatch(/duration/);
    expect(bad((e) => { e.degrees.success.conditions[0].slug = "enfeebeld"; })).toMatch(/slug|condition/);
    expect(bad((e) => { e.degrees.success.penalties = [{ type: "status", value: 0, selectors: ["perception"], durationSeconds: 6 }]; })).toMatch(/penalties/);
    expect(bad((e) => { e.degrees.success.immuneSeconds = 0; })).toMatch(/immuneSeconds/);
    expect(bad((e) => { e.degrees.success.effects = [{ kind: "curse" }]; })).toMatch(/effects|unknown degree field/);
  });
  it("another family's outcome kinds are not part of a spell row: after, effectItem and effects fail, and a degree's none matches its content", () => {
    expect(bad((e) => { e.degrees.failure.effectItem = "Compendium.pf2e.spell-effects.Item.AAAAAAAAAAAAAAAA"; })).toMatch(/effectItem/);
    expect(bad((e) => { e.degrees.failure.after = { slug: "enfeebled", conditions: [{ slug: "stunned", value: 1, durationSeconds: null }] }; })).toMatch(/after/);
    expect(bad((e) => { e.degrees.failure.effects = [{ kind: "expose", affliction: "x", source: "table", saveOnExposure: true }]; })).toMatch(/effects/);
    expect(bad((e) => { e.degrees.criticalSuccess.conditions = [{ slug: "enfeebled", value: 1, durationSeconds: null }]; })).toMatch(/none/);
    expect(bad((e) => { e.degrees.success = { none: false, conditions: [], penalties: [], immuneSeconds: null }; })).toMatch(/needs a condition or a penalty/);
  });
  it("#3799: a degree's turnEndSave is { stat, reduceRounds } -- a save, a positive whole number of rounds, nothing else -- on a degree with a timed condition", () => {
    const withSave = (turnEndSave) => bad((e) => { e.degrees.failure.turnEndSave = turnEndSave; });
    expect(withSave({ stat: "will", reduceRounds: 1 })).toBe("");
    expect(withSave({ stat: "luck", reduceRounds: 1 })).toMatch(/turnEndSave/);
    expect(withSave({ stat: "will", reduceRounds: 0 })).toMatch(/turnEndSave/);
    expect(withSave({ stat: "will", reduceRounds: 1.5 })).toMatch(/turnEndSave/);
    expect(withSave({ stat: "will", reduceRounds: "1" })).toMatch(/turnEndSave/);
    expect(withSave({ stat: "will" })).toMatch(/turnEndSave/);
    expect(withSave({ stat: "will", reduceRounds: 1, extra: true })).toMatch(/turnEndSave/);
    expect(withSave(null)).toMatch(/turnEndSave/);
    expect(bad((e) => { e.degrees.success.turnEndSave = { stat: "will", reduceRounds: 1 }; })).toMatch(/turnEndSave.*timed condition/); // Enfeeble's success lasts until the actor's next turn, no seconds
    expect(bad((e) => { e.degrees.criticalSuccess.turnEndSave = { stat: "will", reduceRounds: 1 }; })).toMatch(/turnEndSave/); // a none degree
  });
  it("#3988: a degree's hold is exactly { condition: immobilized|restrained, subject: non-empty } on a degree that applies that condition; the validator and the schema agree", () => {
    const ranage = () => structuredClone(RAW().entries.find((e) => e.name === "Ranage's Circle"));
    const badR = (mutate) => { const e = ranage(); mutate(e); return validateSpellDegreeTable(table(e)).join("|"); };
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA());
    const schemaOk = (mutate) => { const raw = RAW(); mutate(raw.entries.find((e) => e.name === "Ranage's Circle")); return validate(raw); };
    const cases = [
      ["a condition that is not a hold", (e) => { e.degrees.failure.hold = { condition: "grabbed", subject: "the stone" }; }, /hold/],
      ["an extra key (escapeDc is the cast's, never stored)", (e) => { e.degrees.failure.hold.escapeDc = 20; }, /hold/],
      ["a hold of a condition the degree does not apply", (e) => { e.degrees.failure.hold = { condition: "restrained", subject: "the stone" }; }, /hold.*applies|hold.*condition/],
      ["a hold on a none degree", (e) => { e.degrees.criticalSuccess.hold = { condition: "immobilized", subject: "the stone" }; }, /hold/],
      ["an empty subject", (e) => { e.degrees.failure.hold.subject = "  "; }, /hold/],
      ["a missing subject", (e) => { delete e.degrees.failure.hold.subject; }, /hold/],
      ["a non-object hold", (e) => { e.degrees.failure.hold = "immobilized"; }, /hold/],
    ];
    expect(badR(() => {})).toBe("");
    expect(schemaOk(() => {})).toBe(true);
    for (const [why, mutate, re] of cases) {
      expect(badR(mutate), `validator: ${why}`).toMatch(re);
      if (!/does not apply|none degree/.test(why)) expect(schemaOk(mutate), `schema: ${why}`).toBe(false);
    }
    expect(degreeRowProblems({ none: false, conditions: [{ slug: "immobilized", value: null, durationSeconds: null }], penalties: [], immuneSeconds: null, hold: { condition: "immobilized", subject: "x" } }, "d").join("|")).toMatch(/unknown degree field hold/);
  });
  it("#3988: Ranage's Circle is the only shipped row with a hold, and only its failure and critical failure carry one", () => {
    const holds = RAW().entries.flatMap((e) => Object.entries(e.degrees).filter(([, d]) => d.hold).map(([k, d]) => `${e.name}|${k}|${d.hold.condition}|${d.hold.subject}`));
    expect([...holds].sort()).toEqual(["Ranage's Circle|criticalFailure|restrained|the basalt", "Ranage's Circle|failure|immobilized|the stone"]);
  });
  it("#3799: the schema accepts turnEndSave on a degree and rejects a malformed one; the shared degree validator is not widened", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA());
    const withSave = (turnEndSave) => { const raw = RAW(); raw.entries[1].degrees.criticalFailure.turnEndSave = turnEndSave; return validate(raw); };
    expect(withSave({ stat: "will", reduceRounds: 1 })).toBe(true);
    expect(withSave({ stat: "luck", reduceRounds: 1 })).toBe(false);
    expect(withSave({ stat: "will", reduceRounds: 0 })).toBe(false);
    expect(degreeRowProblems({ none: false, conditions: [{ slug: "paralyzed", value: null, durationSeconds: 24 }], penalties: [], immuneSeconds: null, turnEndSave: { stat: "will", reduceRounds: 1 } }, "d").join("|")).toMatch(/unknown degree field turnEndSave/);
  });
  it("two rows with the same key or the same name and hash fail", () => {
    expect(validateSpellDegreeTable(table(good(), good())).join("|")).toMatch(/duplicate/);
  });
  it("the validator is the area-degree/save-override degree validator, reused: the module has no degree validator of its own", () => {
    const src = readFileSync(new URL("../scripts/spell-degree-cast.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/import \{ degreeRowProblems \} from "\.\/npc-save-overrides-table\.mjs";/);
    expect(src).not.toMatch(/function (degreeProblems|conditionProblems|durationOk)/);
    expect(src).not.toMatch(/^import .*dungeon-combat/m);
  });
  it("spellDegreeEntryProblems is one row's problems (the loader keeps the good rows of a table with a bad one)", () => {
    expect(spellDegreeEntryProblems(good())).toEqual([]);
    expect(spellDegreeEntryProblems({ ...good(), save: "x" }).join("|")).toMatch(/save/);
  });
});

describe("loadSpellDegreeTable (#3685)", () => {
  it("keeps the valid rows, drops a bad one with a logged problem, and never rejects", async () => {
    const goodRow = RAW().entries[0];
    const err = [];
    const rows = await loadSpellDegreeTable(async () => ({ version: 1, entries: [goodRow, { ...RAW().entries[1], save: "luck" }] }), { log: (m) => err.push(m), fresh: true });
    expect(rows.map((r) => r.name)).toEqual(["Sleep"]);
    expect(err.join("|")).toMatch(/Paralyze/);
    expect(await loadSpellDegreeTable(async () => { throw new Error("offline"); }, { log: () => {}, fresh: true })).toEqual([]);
  });
  it("the loaded rows are what getSpellDegreeTable returns, a second load without fresh reuses them, and the seam clears them", async () => {
    const rows = await loadSpellDegreeTable(async () => RAW(), { log: () => {}, fresh: true });
    expect(rows).toHaveLength(22);
    expect(getSpellDegreeTable()).toBe(rows);
    expect(await loadSpellDegreeTable(async () => { throw new Error("not called"); })).toBe(rows);
    setSpellDegreeTable(null);
    expect(getSpellDegreeTable()).toEqual([]);
  });
});

describe("spellDegreeRowFor: hash-pinned, whole or nothing (#3685)", () => {
  const rows = () => RAW().entries;
  const live = (name) => { const s = packSpell(name); return { id: s._id, _id: s._id, name: s.name, slug: s.system.slug ?? name.toLowerCase(), rank: 3, system: { description: { value: s.system.description.value }, level: { value: s.system.level.value } } }; };
  it.skipIf(!PACK)("matches a pack-shaped spell and a live-shaped spell by name and the hash of its text", () => {
    for (const name of Object.keys(EXPECTED)) {
      const pack = packSpell(name);
      expect(spellDegreeRowFor(rows(), pack, descriptionHash)?.name, `pack ${name}`).toBe(name);
      expect(spellDegreeRowFor(rows(), live(name), descriptionHash)?.name, `live ${name}`).toBe(name);
    }
  });
  it.skipIf(!PACK)("a changed text, a renamed spell, a missing item or an empty table returns no row, each with its plain-words reason", () => {
    const changed = live("Sleep");
    changed.system.description.value = changed.system.description.value.replace("1 minute", "2 minutes");
    expect(spellDegreeRowFor(rows(), changed, descriptionHash)).toBeNull();
    expect(lookupSpellDegreeRow(rows(), changed, descriptionHash).reason).toMatch(/Sleep.*changed since it was reviewed/);
    const renamed = { ...live("Sleep"), name: "Slumber" };
    expect(lookupSpellDegreeRow(rows(), renamed, descriptionHash).reason).toMatch(/Slumber.*no reviewed row/);
    expect(spellDegreeRowFor(rows(), null, descriptionHash)).toBeNull();
    expect(lookupSpellDegreeRow(rows(), null, descriptionHash).reason).toMatch(/spell/);
    expect(lookupSpellDegreeRow([], live("Sleep"), descriptionHash).reason).toMatch(/no reviewed row/);
  });
});
