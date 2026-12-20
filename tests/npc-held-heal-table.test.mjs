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
  it("the table still validates against its schema and the runtime validator, with exactly two heldHeal entries (There, There and, #3042, Mend Soul)", () => {
    expect(ABILITIES).toContain(HELD_HEAL_ABILITY);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(heal.map((e) => e.descriptionHash)).toEqual([HASH, "1aabff68a0b83b"]); // #3042: + Mend Soul (npc-mend-soul-3042.test.mjs)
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
  // #3122: a held creature is hurt (HP missing) and has a readable, empty immunity list unless a test says otherwise (the live shape of an actor).
  const mk = (id, extra = {}) => ({ id, actor: { id: `a${id}`, attributes: { immunities: [] }, system: { attributes: { hp: { value: 5, max: 20 } } } }, isDefeated: false, ...extra });
  const deps = (held, extra = {}) => ({ heldIds: () => held, hasCondition: (_a, s) => s === "grabbed", inReach: () => true, effectTraits: ["emotion", "mental"], ...extra });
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
  // #3122: the target's immunity and HP.
  const withImm = (id, immunities, hp = { value: 5, max: 20 }) => mk(id, { actor: { id: `a${id}`, attributes: { immunities }, system: { attributes: { hp } } } });
  it("a held creature immune to mental or emotion is dropped (plain row and live Immunity), a hurt one stays", () => {
    const live = (type) => ({ type, exceptions: [], test: (o) => o.has("item:type:effect") && o.has(`item:trait:${type}`) });
    const pool = [withImm("m", [{ type: "mental", exceptions: [] }]), withImm("e", [live("emotion")]), withImm("ok", [{ type: "fire", exceptions: [] }])];
    expect(targets(["m", "e", "ok"], pool)).toEqual(["ok"]);
  });
  it("an exception that covers the ability's traits does not block", () => {
    expect(targets(["v1"], [withImm("v1", [{ type: "mental", exceptions: ["mental"] }])])).toEqual(["v1"]);
  });
  it("only the traits the ability carries count: emotion-immune vs a mental-only ability is offered", () => {
    expect(targets(["v1"], [withImm("v1", [{ type: "emotion", exceptions: [] }])], { effectTraits: ["mental"] })).toEqual(["v1"]);
  });
  it("an unreadable immunity list, or no ability traits given, fails closed to both traits", () => {
    expect(targets(["v1"], [withImm("v1", undefined)])).toEqual([]);
    expect(targets(["v1"], [withImm("v1", [{ type: "mental", exceptions: [] }])], { effectTraits: undefined })).toEqual([]);
    expect(targets(["v1"], [withImm("v1", [])], { effectTraits: undefined })).toEqual(["v1"]);
  });
  it("a held creature at full HP is dropped (temp HP does not change it), one point short stays, an unreadable HP is dropped", () => {
    expect(targets(["v1"], [withImm("v1", [], { value: 20, max: 20 })])).toEqual([]);
    expect(targets(["v1"], [withImm("v1", [], { value: 20, max: 20, temp: 5 })])).toEqual([]);
    expect(targets(["v1"], [withImm("v1", [], { value: 19, max: 20, temp: 5 })])).toEqual(["v1"]);
    expect(targets(["v1"], [withImm("v1", [], null)])).toEqual([]);
  });
  it("a throwing actor getter (unreadable HP or immunities) is not offered rather than crashing", () => {
    const throwsHp = { id: "v1", isDefeated: false, actor: { id: "av1", attributes: { immunities: [] }, get system() { throw new Error("no"); } } };
    const throwsImm = { id: "v1", isDefeated: false, actor: { id: "av1", get attributes() { throw new Error("no"); }, system: { attributes: { hp: { value: 5, max: 20 } } } } };
    expect(targets(["v1"], [throwsHp])).toEqual([]);
    expect(targets(["v1"], [throwsImm])).toEqual([]);
  });
});
