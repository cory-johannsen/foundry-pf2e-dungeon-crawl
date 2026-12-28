import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { loadBattleFormSpells, getBattleFormSpells, setBattleFormSpells, findBattleFormRow, validateBattleFormTable } from "../scripts/battle-form-spells.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { packSpellsByName } from "./helpers/debuff-spell-row-expectations.mjs";
import { packSpellEffects, linkedEffectRefs, effectForms } from "./helpers/battle-form-facts.mjs";

// #3958: the reviewed battle-form spell table (data/battle-form-spells.json). A row is for an AI-controlled CHARACTER-type actor only (pf2e's
// BattleFormRuleElement.validActorTypes is ["character"]); it carries the spell's effect uuids explicitly (the pack links them by name) and, per form, the
// facts the offer policy needs, computed from the pack effect rules. A row is pinned to the pack spell text by descriptionHash.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const RAW = () => load("data/battle-form-spells.json");
const SCHEMA = () => load("data/schema/battle-form-spells.schema.json");
const PACK = checkPf2eDataDir().ok;
const LANDED = ["Animal Form", "Insect Form", "Ooze Form", "Aerial Form", "Dinosaur Form", "Elephant Form", "Fey Form", "Aberrant Form", "Elemental Form", "Plant Form", "Daemon Form", "Demon Form", "Devil Form", "Sacred Form", "Angel Form", "Cosmic Form", "Primal Herd"]; // the rows landed so far, in table order
const HASH = "0123456789abcd";

const strike = { name: "fist", modifier: 9, dice: 2, die: "d6", bonus: 1, damageType: "bludgeoning", traits: ["unarmed"], averageDamage: 8 };
const tier = { from: 2, size: "med", armorClass: "16 + @actor.level", tempHP: 5, strikes: [strike], bestStrike: "fist" };
const form = { value: "ape", rollOption: "animal-form:ape", speeds: { climb: 20, land: 25 }, landSpeed: true, hasHands: false, canCast: false, usable: true, tiers: [tier], extraDamage: [] };
const row = {
  key: "battle-form|animal-form", name: "Animal Form", spellUuid: "Compendium.pf2e.spells-srd.Item.wp09USMB3GIW1qbp", descriptionHash: HASH, rank: 2, actions: 2, duration: "1 minute",
  effects: [{ uuid: "Compendium.pf2e.spell-effects.Item.iRomn5U1Fq72AI4w", name: "Spell Effect: Animal Form", choiceSet: { flag: null, rollOption: "animal-form", prompt: "PF2E.SpecificRule.Prompt.Form" }, forms: [form] }],
  reviewer: "worker, #3958, test", fixture: { name: "Animal Form", descriptionHash: HASH },
};
const table = (entries = [row]) => ({ version: 1, note: "n", entries });
const clone = (o) => structuredClone(o);
const tweak = (fn) => { const r = clone(row); fn(r); return table([r]); };

let saved;
beforeEach(() => { saved = getBattleFormSpells(); setBattleFormSpells(null); });
afterEach(() => { setBattleFormSpells(saved.length ? saved : null); vi.restoreAllMocks(); });

// Each mutation is a table the validator and the JSON schema must BOTH reject with the quoted problem.
const BAD = {
  "unknown row field": [tweak((r) => { r.extra = 1; }), /unknown field "extra"/],
  "bad hash": [tweak((r) => { r.descriptionHash = "xyz"; }), /descriptionHash must be 14 hex digits/],
  "bad fixture hash": [tweak((r) => { r.fixture.descriptionHash = "abc"; }), /fixture/],
  "bad spell uuid": [tweak((r) => { r.spellUuid = "Compendium.pf2e.spells-srd.Item.short"; }), /spellUuid/],
  "key not battle-form|slug of the name": [tweak((r) => { r.key = "battle-form|other"; }), /key must be battle-form\|<slug of the name>/],
  "no effects": [tweak((r) => { r.effects = []; }), /effects/],
  "effect uuid not a spell-effects link by id": [tweak((r) => { r.effects[0].uuid = "Compendium.pf2e.spell-effects.Item.Spell Effect: Animal Form"; }), /effect uuid/],
  "unknown effect field": [tweak((r) => { r.effects[0].extra = 1; }), /unknown field "extra"/],
  "rank out of range": [tweak((r) => { r.rank = 11; }), /rank/],
  "actions out of range": [tweak((r) => { r.actions = 4; }), /actions/],
  "missing reviewer": [tweak((r) => { delete r.reviewer; }), /reviewer/],
  "unusable form with no reason": [tweak((r) => { r.effects[0].forms[0].usable = false; r.effects[0].forms[0].landSpeed = false; }), /reason/],
  "usable form with a reason": [tweak((r) => { r.effects[0].forms[0].reason = "x"; }), /reason/],
  "a usable form with no land speed": [tweak((r) => { r.effects[0].forms[0].landSpeed = false; }), /usable/],
  "choice rollOption not <set rollOption>:<value>": [tweak((r) => { r.effects[0].forms[0].rollOption = "animal-form:bear"; }), /rollOption/],
  "a form with no tier": [tweak((r) => { r.effects[0].forms[0].tiers = []; }), /tiers/],
  "unknown size": [tweak((r) => { r.effects[0].forms[0].tiers[0].size = "colossal"; }), /size/],
  "unknown strike field": [tweak((r) => { r.effects[0].forms[0].tiers[0].strikes[0].extra = 1; }), /unknown field "extra"/],
  "unknown extraDamage field": [tweak((r) => { r.effects[0].forms[0].extraDamage = [{ selector: "fangs-damage", dice: 1, die: "d6", damageType: "poison", category: null, conditional: false, extra: 1 }]; }), /extraDamage\[0\]: unknown field "extra"/],
  "extraDamage with a bad die": [tweak((r) => { r.effects[0].forms[0].extraDamage = [{ selector: "fangs-damage", dice: 1, die: "six", damageType: "poison", category: null, conditional: false }]; }), /die must be dN/],
  "a ChoiceSet with no forms": [tweak((r) => { r.effects[0].forms = []; }), /forms/],
};

describe("the battle-form table validator and schema (#3958)", () => {
  it("a well-formed row validates in the module's validator and the JSON schema", () => {
    expect(validateBattleFormTable(table())).toEqual([]);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA());
    expect(validate(table()), JSON.stringify(validate.errors)).toBe(true);
  });
  it("an effect with no ChoiceSet has exactly one form with a null value and a null rollOption (Dinosaur Form's shape)", () => {
    const t = tweak((r) => { r.effects[0].choiceSet = null; r.effects[0].forms[0].value = null; r.effects[0].forms[0].rollOption = null; });
    expect(validateBattleFormTable(t)).toEqual([]);
    expect(new Ajv({ strict: false }).compile(SCHEMA())(t)).toBe(true);
    const two = tweak((r) => { r.effects[0].choiceSet = null; r.effects[0].forms[0].value = null; r.effects[0].forms[0].rollOption = null; r.effects[0].forms.push(clone(r.effects[0].forms[0])); });
    expect(validateBattleFormTable(two).join("|")).toMatch(/exactly one form/);
  });
  it("accepts every size a form can have (and a null size), in the validator and the schema", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA());
    for (const size of ["tiny", "sm", "med", "lg", "huge", "grg", null]) {
      const t = tweak((r) => { r.effects[0].forms[0].tiers[0].size = size; });
      expect(validateBattleFormTable(t), String(size)).toEqual([]);
      expect(validate(t), String(size)).toBe(true);
    }
  });
  for (const [name, [t, re]] of Object.entries(BAD)) {
    it(`rejects ${name}, in the validator and in the schema alike`, () => {
      expect(validateBattleFormTable(t).join("|"), name).toMatch(re);
      const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA());
      // the schema pins the shape; a few rules (key slug, choice rollOption pairing, usable/reason pairing) are cross-field checks only the validator makes
      const CROSS = ["key not battle-form|slug of the name", "choice rollOption not <set rollOption>:<value>", "unusable form with no reason", "usable form with a reason", "a usable form with no land speed"];
      if (!CROSS.includes(name)) expect(validate(t), `${name}: schema must reject`).toBe(false);
    });
  }
  it("the schema rejects an unknown top-level field and a non-array entries", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA());
    expect(validate({ ...table(), extra: 1 })).toBe(false);
    expect(validate({ version: 1, entries: {} })).toBe(false);
  });
  it("rejects a duplicate key, a duplicate name and hash, a non-object table, a missing version, and a table with no entries array", () => {
    expect(validateBattleFormTable(table([row, clone(row)])).join("|")).toMatch(/duplicate key/);
    expect(validateBattleFormTable(null).join("|")).toMatch(/entries array/);
    expect(validateBattleFormTable({ entries: [] }).join("|")).toMatch(/version must be 1/);
    expect(validateBattleFormTable({ version: 1, entries: "x" }).join("|")).toMatch(/entries array/);
  });
  it("the loader drops a bad row and a duplicate with a log, keeps the good ones, and caches", async () => {
    const log = vi.fn();
    const bad = { ...clone(row), key: "battle-form|insect-form", name: "Insect Form", extra: 1, fixture: { name: "Insect Form", descriptionHash: HASH } };
    const rows = await loadBattleFormSpells(async () => table([row, bad, clone(row)]), { log, fresh: true });
    expect(rows.map((r) => r.name)).toEqual(["Animal Form"]);
    expect(log).toHaveBeenCalledTimes(2);
    expect(log.mock.calls.map((c) => c[0]).join("|")).toMatch(/#3958: skipping battle-form row Insect Form: .*unknown field "extra"/);
    expect(getBattleFormSpells()).toHaveLength(1);
    const again = vi.fn();
    expect(await loadBattleFormSpells(again)).toHaveLength(1);
    expect(again).not.toHaveBeenCalled();
  });
  it("a fetch failure or a malformed table logs, yields [] and is not cached", async () => {
    const log = vi.fn();
    expect(await loadBattleFormSpells(async () => { throw new Error("HTTP 404"); }, { log, fresh: true })).toEqual([]);
    expect(log.mock.calls[0][0]).toMatch(/#3958: battle-form table unavailable: HTTP 404/);
    expect(await loadBattleFormSpells(async () => ({ entries: "no" }), { log, fresh: true })).toEqual([]);
    expect(getBattleFormSpells()).toEqual([]);
  });
  it("findBattleFormRow matches a spell by name AND the hash of its current text; a changed text or another name finds nothing", () => {
    setBattleFormSpells([row]);
    const spell = (name, html) => ({ name, system: { description: { value: html } } });
    const hashOf = (h) => (h === "<p>text</p>" ? HASH : "ffffffffffffff");
    expect(findBattleFormRow(spell("Animal Form", "<p>text</p>"), hashOf)).toBe(row);
    expect(findBattleFormRow(spell("Animal Form", "<p>edited</p>"), hashOf)).toBeNull();
    expect(findBattleFormRow(spell("Fireball", "<p>text</p>"), hashOf)).toBeNull();
    expect(findBattleFormRow(null, hashOf)).toBeNull();
    setBattleFormSpells(null);
    expect(findBattleFormRow(spell("Animal Form", "<p>text</p>"), hashOf)).toBeNull();
  });
});

describe("the shipped battle-form table (#3958)", () => {
  it("validates in the module's validator and the JSON schema, is for character-type actors only, and holds the landed rows", () => {
    const raw = RAW();
    expect(validateBattleFormTable(raw)).toEqual([]);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA());
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(raw.note).toMatch(/character/i);
    expect(raw.entries.map((e) => e.name)).toEqual(LANDED);
  });
  it.skipIf(!PACK)("every row is pinned to the pack: text hash, spell id, rank, actions, duration, fixture, and its effects resolve to real pack spell effects", () => {
    const { byId } = packSpellEffects();
    for (const e of RAW().entries) {
      const s = packSpellsByName().get(e.name);
      expect(e.descriptionHash, e.name).toBe(descriptionHash(s.system.description.value));
      expect(e.fixture, e.name).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
      expect(e.spellUuid, e.name).toBe(`Compendium.pf2e.spells-srd.Item.${s._id}`);
      expect([e.rank, String(e.actions), e.duration], e.name).toEqual([s.system.level.value, String(s.system.time.value), s.system.duration.value]);
      expect(e.key, e.name).toBe(`battle-form|${e.name.toLowerCase().replace(/ /g, "-")}`);
      const linked = linkedEffectRefs(s.system.description.value);
      expect(e.effects.map((x) => x.name), e.name).toEqual(linked); // the description's own links, by name, in order
      for (const x of e.effects) {
        const eff = byId.get(x.uuid.split(".").pop());
        expect(eff, `${e.name}: ${x.uuid} resolves in the pack's spell-effects`).toBeTruthy();
        expect(eff.name, x.uuid).toBe(x.name);
      }
    }
  });
  it.skipIf(!PACK)("every row's per-form facts equal what the pack effect rules give today (a changed effect reopens the row)", () => {
    const { byId } = packSpellEffects();
    for (const e of RAW().entries) for (const x of e.effects) {
      const { choiceSet, forms } = effectForms(byId.get(x.uuid.split(".").pop()), e.rank);
      expect({ choiceSet: x.choiceSet, forms: x.forms }, `${e.name}: ${x.name}`).toEqual({ choiceSet, forms });
    }
  });
});

// Written HERE from the pf2e 8.7.2 pack effect JSON (BattleForm overrides + brackets), not copied from the table, so a wrong value in the data fails.
describe("spot checks against the pack effect rules (#3958)", () => {
  const has = (n) => LANDED.includes(n);
  const row = (n) => RAW().entries.find((e) => e.name === n);
  const form = (n, v) => row(n).effects.flatMap((e) => e.forms).find((f) => f.value === v);
  it.skipIf(!has("Animal Form"))("Animal Form: ape is Medium 2d6+1 at +9 at rank 2, Large at 4 (+16, +9), Huge at 5 (+18, 4d6+7); orca and shark have no land speed", () => {
    const ape = form("Animal Form", "ape");
    expect(ape.rollOption).toBe("animal-form:ape");
    expect(ape.tiers.map((t) => [t.from, t.size, t.strikes[0].modifier, t.strikes[0].dice, t.strikes[0].die, t.strikes[0].bonus])).toEqual([[2, "med", 9, 2, "d6", 1], [3, "med", 14, 2, "d6", 5], [4, "lg", 16, 2, "d6", 9], [5, "huge", 18, 4, "d6", 7]]);
    expect(row("Animal Form").effects[0].forms.map((f) => f.value)).toEqual(["ape", "bear", "bull", "canine", "cat", "crab", "crocodile", "deer", "frog", "orca", "seal", "shark", "snake"]);
    expect(row("Animal Form").effects[0].forms.filter((f) => !f.usable).map((f) => f.value)).toEqual(["orca", "shark"]);
    expect(form("Animal Form", "orca")).toMatchObject({ usable: false, landSpeed: false, speeds: expect.not.objectContaining({ land: expect.anything() }) });
    expect(form("Animal Form", "orca").reason).toMatch(/no land speed/);
    expect(form("Animal Form", "snake").extraDamage).toHaveLength(1); // the poison die on the fangs
  });
  it.skipIf(!has("Insect Form"))("Insect Form: ant is Medium at rank 3 (+13, 2d6+2), Large at 4, Huge at 5 (4d6+2); the spider's Web deals no damage itself", () => {
    expect(form("Insect Form", "ant").tiers.map((t) => [t.from, t.size, t.strikes[0].modifier, t.strikes[0].dice, t.strikes[0].bonus])).toEqual([[3, "med", 13, 2, 2], [4, "lg", 16, 2, 6], [5, "huge", 18, 4, 2]]);
    const web = form("Insect Form", "spider").tiers[0].strikes.find((x) => x.name === "web");
    expect([web.dice, web.die, web.bonus, web.averageDamage]).toEqual([null, null, null, null]);
  });
  it.skipIf(!has("Ooze Form"))("Ooze Form: four choices; the rank-8 tier makes it Gargantuan (+28)", () => {
    expect(row("Ooze Form").effects[0].forms.map((f) => f.value)).toEqual(["black-pudding", "gelatinous-cube", "gray-ooze", "ochre-jelly"]);
    expect(form("Ooze Form", "gray-ooze").tiers.map((t) => [t.from, t.size, t.strikes[0].modifier])).toEqual([[3, "med", 14], [4, "lg", 16], [5, "huge", 18], [8, "grg", 28]]);
  });
  it.skipIf(!has("Dinosaur Form"))("Dinosaur Form: six effects, no ChoiceSet, one form each; Large from rank 4, Huge at 5, Gargantuan at 7", () => {
    const r = row("Dinosaur Form");
    expect(r.effects.map((e) => e.name)).toEqual(["Ankylosaurus", "Brontosaurus", "Deinonychus", "Stegosaurus", "Triceratops", "Tyrannosaurus"].map((n) => `Spell Effect: Dinosaur Form (${n})`));
    for (const e of r.effects) { expect(e.choiceSet, e.name).toBeNull(); expect(e.forms, e.name).toHaveLength(1); expect(e.forms[0].tiers.map((t) => [t.from, t.size]), e.name).toEqual([[4, "lg"], [5, "huge"], [7, "grg"]]); }
    expect(r.effects[5].forms[0].tiers[0].strikes.map((x) => [x.name, x.dice, x.die])).toEqual([["jaws", 1, "d12"], ["tail", 1, "d10"]]);
  });
  it.skipIf(!has("Elemental Form"))("Elemental Form: the air form has no land speed (fly only) and is not usable; the other five are", () => {
    const f = row("Elemental Form").effects[0].forms;
    expect(f.map((x) => [x.value, x.usable])).toEqual([["air", false], ["earth", true], ["fire", true], ["metal", true], ["water", true], ["wood", true]]);
    expect(row("Elemental Form").effects[0].choiceSet).toMatchObject({ flag: "spellEffectElementalForm", rollOption: "elemental-form" });
  });
  it.skipIf(!has("Demon Form"))("Demon Form: each choice keeps only the Strikes whose predicate names it (the vloriak has the claw and tongue, not the hoof); Kithangian is Large", () => {
    expect(form("Demon Form", "vloriak").tiers[0].strikes.map((x) => x.name)).toEqual(["claw", "tongue"]);
    expect(form("Demon Form", "brimorak").tiers[0].strikes.map((x) => x.name)).toEqual(["hoof", "longsword"]);
    expect(form("Demon Form", "kithangian").tiers[0].size).toBe("lg");
  });
  it.skipIf(!has("Angel Form"))("Angel Form: the choral and the kuribu are Small at rank 7, Large at 9", () => {
    for (const v of ["choral", "kuribu"]) expect(form("Angel Form", v).tiers.map((t) => [t.from, t.size]), v).toEqual([[7, "sm"], [9, "lg"]]);
    expect(form("Angel Form", "balisse").tiers.map((t) => [t.from, t.size])).toEqual([[7, "med"], [9, "lg"]]);
  });
  it.skipIf(!has("Primal Herd"))("Primal Herd: a rank-10, self-only row with a Huge form and Strikes with no fixed attack modifier", () => {
    const r = row("Primal Herd");
    expect([r.rank, r.actions, r.effects[0].forms[0].tiers[0].size, r.effects[0].forms[0].tiers[0].strikes.map((x) => x.modifier)]).toEqual([10, 2, "huge", [null, null, null]]);
    expect(r.note).toMatch(/Self-only/);
  });
});

describe("wiring (#3958)", () => {
  const src = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
  it("module.mjs loads the table on ready with one line, next to the never-offered table's", () => {
    const mod = src("scripts/module.mjs").split("\n");
    expect(mod.filter((l) => /loadBattleFormSpells/.test(l))).toEqual([
      'import { loadBattleFormSpells } from "./battle-form-spells.mjs"; // #3958',
      'Hooks.once("ready", () => loadBattleFormSpells()); // #3958: the reviewed battle-form spells the AI casts on itself',
    ]);
    const i = mod.findIndex((l) => /^Hooks\.once\("ready", \(\) => loadSpellNeverOffered/.test(l));
    expect(mod[i + 1]).toMatch(/loadBattleFormSpells/);
  });
  it("the leaf imports only these six modules (Task 3 added the offer and the cast, #4013 the NPC leaf and the form record; never dungeon-combat or a combat leaf, and agent-candidates does not import it back)", () => {
    expect([...src("scripts/battle-form-spells.mjs").matchAll(/^import .* from "([^"]+)"/gm)].map((m) => m[1])).toEqual(["./npc-prose-table.mjs", "./battle-form.mjs", "./feat-effect-choices.mjs", "./form-state.mjs", "./npc-battle-form.mjs", "./agent-candidates.mjs"]);
    expect(src("scripts/agent-candidates.mjs")).not.toMatch(/from .\.\/battle-form-spells/);
  });
});
