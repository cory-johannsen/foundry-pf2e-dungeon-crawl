import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import Ajv from "ajv";
import { validateGrabSaveTable, grabSaveEntryFor, grabSaveTargets, describeGrabSaveOffer, ABILITIES } from "../scripts/npc-grab-save.mjs";
import { HELD_HEAL_ABILITY, heldHealProblems, heldHealMatches, heldHealTargets, describeHeldHealOffer } from "../scripts/npc-held-heal.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

// #3041 Task 3: the Demom's There, There, a heldHeal entry of the grab-save table, pinned by descriptionHash against the real pf2e 8.7.2 item
// (the committed slice, in the compendium shape and in the live shape).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-grab-save-abilities.json");
const schema = load("data/schema/npc-grab-save-abilities.schema.json");
const SLICE = load("tests/fixtures/npc-grab-save-slice.json").entries;
const { entries, problems } = validateGrabSaveTable(raw);
const heal = entries.filter((e) => e.ability === "heldHeal");
const HASH = "095107b920a92c";
const real = () => { const f = SLICE.find((x) => x.actor === "Demom" && x.name === "There, There"); return { type: f.item.type, name: f.name, system: structuredClone(f.item.system) }; };
const withText = (item, text) => ({ ...item, system: { ...item.system, description: { value: text } } });

describe("the There, There entry", () => {
  it("the table still validates against its schema and the runtime validator, with exactly one heldHeal entry", () => {
    expect(ABILITIES).toContain(HELD_HEAL_ABILITY);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(heal.map((e) => e.descriptionHash)).toEqual([HASH]);
  });
  it("its real item (plain compendium shape) matches exactly this entry, heals the item's own 10", () => {
    const item = real();
    expect(descriptionHash(item.system.description.value)).toBe(HASH);
    const found = grabSaveEntryFor(item, entries);
    expect(found).toMatchObject({ ability: "heldHeal", name: "There, There", descriptionHash: HASH, requires: "heldGrabbed", heal: { amount: 10 } });
    expect(/@Damage\[(\d+)\[healing\]\]/.exec(item.system.description.value)[1]).toBe(String(found.heal.amount));
    for (const k of ["save", "dc", "damage", "onFail", "tempHp", "untilHealed", "selfHeal"]) expect(found).not.toHaveProperty(k);
    expect(found.fixture).toEqual({ name: "There, There", descriptionHash: HASH });
  });
  it("a live-shaped item (a document with `_source`, a null slug, a Set of traits) matches too", () => {
    const item = real();
    const live = { ...item, id: "a1", slug: null, _source: { system: structuredClone(item.system) }, system: { ...item.system, traits: { value: new Set(item.system.traits.value) } }, toMessage() {} };
    expect(grabSaveEntryFor(live, entries)?.descriptionHash).toBe(HASH);
  });
  it("a changed number, a changed word or another name drops the entry", () => {
    const item = real();
    const text = item.system.description.value;
    expect(grabSaveEntryFor(withText(item, text.replace("10[healing]", "11[healing]")), entries)).toBeNull();
    expect(grabSaveEntryFor(withText(item, text.replace("soothingly", "gently")), entries)).toBeNull();
    expect(grabSaveEntryFor({ ...item, name: "There" }, entries)).toBeNull();
  });
  it("an entry whose amount no longer equals the item's own healing enricher is dropped", () => {
    const tampered = entries.map((e) => (e.ability === "heldHeal" ? { ...e, heal: { amount: 12 } } : e));
    expect(grabSaveEntryFor(real(), tampered)).toBeNull();
  });
  it("heldHealMatches refuses a text with a save, a damage enricher or two heals", () => {
    const e = heal[0];
    const text = real().system.description.value;
    expect(heldHealMatches(real(), e)).toBe(true);
    expect(heldHealMatches(withText(real(), `${text} @Check[fortitude|dc:20|basic]`), e)).toBe(false);
    expect(heldHealMatches(withText(real(), `${text} @Damage[2d6[fire]]`), e)).toBe(false);
    expect(heldHealMatches(withText(real(), `${text} @Damage[5[healing]]`), e)).toBe(false);
    expect(heldHealMatches(real(), null)).toBe(false);
  });
  it("the validator rejects a heldHeal entry with a save, a damage, another requires, a bad amount or an unknown field", () => {
    const base = structuredClone(heal[0]);
    const bad = (patch) => validateGrabSaveTable({ entries: [{ ...base, ...patch }] });
    for (const patch of [{ save: "fortitude", dc: 20 }, { damage: { formula: "1d6", type: "fire" } }, { requires: "heldGrabbedOrRestrained" }, { requires: "lastStrike" }, { heal: undefined }, { heal: { amount: 0 } }, { heal: { amount: "10" } }, { heal: { amount: 10, formula: "10" } }, { tempHp: { when: "always" } }, { limb: "jaws" }, { reviewer: "" }, { fixture: { name: "x", descriptionHash: HASH } }]) {
      const r = bad(patch);
      expect(r.entries, JSON.stringify(patch)).toEqual([]);
      expect(r.problems.length, JSON.stringify(patch)).toBeGreaterThan(0);
    }
    expect(bad({}).problems).toEqual([]);
    expect(heldHealProblems(null)).toEqual(["entry must be an object"]);
  });
  it("the heldHeal fields are rejected on every other ability, in the validator and the schema", () => {
    const takeRoot = raw.entries.find((e) => e.ability === "takeRoot");
    expect(validateGrabSaveTable({ entries: [{ ...structuredClone(takeRoot), heal: { amount: 10 } }] }).entries).toEqual([]);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate({ ...raw, entries: [{ ...structuredClone(takeRoot), heal: { amount: 10 } }] })).toBe(false);
    expect(validate({ ...raw, entries: [{ ...structuredClone(heal[0]), save: "fortitude", dc: 20 }] })).toBe(false);
  });
  it("the offer summary says only what happens: the held creature regains 10 HP", () => {
    const text = describeGrabSaveOffer(heal[0], "Hero");
    expect(text).toBe(describeHeldHealOffer(heal[0], "Hero"));
    expect(text).toMatch(/Hero regains 10 HP/);
    expect(text).not.toMatch(/Fortitude|damage|Drained|condition/);
  });
});

describe("the offer rule (the pure targets): the creatures this demom holds Grabbed", () => {
  const entry = heal[0];
  const mk = (id, extra = {}) => ({ id, actor: { id: `a${id}` }, isDefeated: false, ...extra });
  const deps = (held, extra = {}) => ({ heldIds: () => held, hasCondition: (_a, s) => s === "grabbed", inReach: () => true, ...extra });
  const targets = (held, pool = [mk("v1")], d = {}, user = mk("c1")) => grabSaveTargets({ combatant: user, entry, pool, deps: { ...deps(held), ...d } }).map((t) => t.id);
  it("offered for a creature this user holds that is still Grabbed", () => expect(targets(["v1"])).toEqual(["v1"]));
  it("every held creature is a target, an unheld one is not", () => expect(targets(["v1", "v2"], [mk("v1"), mk("v2"), mk("v3")])).toEqual(["v1", "v2"]));
  it("not for nothing held, a creature held by another grabber, or an unreadable holder", () => {
    expect(targets([])).toEqual([]);
    expect(targets(["other"], [mk("v1")])).toEqual([]);
    expect(targets([], [mk("v1")], { heldIds: undefined })).toEqual([]);
    expect(targets([], [mk("v1")], { heldIds: () => { throw new Error("no"); } })).toEqual([]);
  });
  it("not for the demom itself, a defeated creature, one without an actor, or one no longer Grabbed (Restrained is not Grabbed)", () => {
    expect(targets(["c1"], [mk("c1")])).toEqual([]);
    expect(targets(["v1"], [mk("v1", { isDefeated: true })])).toEqual([]);
    expect(targets(["v1"], [{ id: "v1", isDefeated: false }])).toEqual([]);
    expect(targets(["v1"], [mk("v1")], { hasCondition: (_a, s) => s === "restrained" })).toEqual([]);
  });
  it("not out of reach, and a missing or throwing reader fails closed", () => {
    expect(targets(["v1"], [mk("v1")], { inReach: () => false })).toEqual([]);
    expect(targets(["v1"], [mk("v1")], { hasCondition: undefined })).toEqual([]);
    expect(targets(["v1"], [mk("v1")], { inReach: () => { throw new Error("no"); } })).toEqual([]);
  });
  it("heldHealTargets is the same rule called directly", () => {
    expect(heldHealTargets({ combatant: mk("c1"), entry, pool: [mk("v1")], deps: deps(["v1"]) }).map((t) => t.id)).toEqual(["v1"]);
    expect(heldHealTargets({ combatant: mk("c1"), entry, pool: null, deps: deps(["v1"]) })).toEqual([]);
    expect(heldHealTargets({ combatant: mk("c1"), entry: null, pool: [mk("v1")], deps: deps(["v1"]) })).toEqual([]);
  });
});
