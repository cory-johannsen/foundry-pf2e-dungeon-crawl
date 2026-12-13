import { readFileSync, readdirSync } from "node:fs";
import { describe, it, expect } from "vitest";
import Ajv from "ajv";
import { validateGrabSaveTable, grabSaveEntryFor, grabSaveTargets, describeGrabSaveOffer, BLOOD_DRAIN_LEFT_OUT } from "../scripts/npc-grab-save.mjs";
import { VARIANT_ABILITIES, variantMatches, variantTargets } from "../scripts/npc-drain-variants.mjs";
import { parseBreathWeaponEffect } from "../scripts/agent-candidates.mjs";
import { isBreathWeaponInScope } from "../scripts/combat-primitives.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { bloodDrainPackItems } from "./helpers/blood-drain-pack.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #2370: the Middenworm's Blood Drain entry, pinned by descriptionHash against the REAL pf2e 8.7.2 item (the pinned data checkout),
// through the real matcher and the real schema; and the guard that the Mandragora Swarm's Blood Drain / Swarming Bites stays out.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-grab-save-abilities.json");
const schema = load("data/schema/npc-grab-save-abilities.schema.json");
const { entries, problems } = validateGrabSaveTable(raw);
const REAL = bloodDrainPackItems();
const real = (hash) => { const r = REAL.find((x) => x.hash === hash); if (!r) throw new Error(`the packs have no item with hash ${hash}`); return r; };
const MIDDENWORM = "19783141553804";
const SWARM = "0bdff90c779d95";
const entry = () => entries.find((e) => e.descriptionHash === MIDDENWORM);
const good = () => structuredClone(raw.entries.find((e) => e.descriptionHash === MIDDENWORM));

describe("the Middenworm entry matches its real pf2e 8.7.2 item through the real matcher", () => {
  it("the table validates against its schema and the runtime validator, and the ability is a variant ability", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(VARIANT_ABILITIES).toContain("middenwormDrain");
    expect(entry()).toBeTruthy();
    expect(entry().fixture).toEqual({ name: "Blood Drain", descriptionHash: MIDDENWORM });
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
  });
  it("its real item (carried by the Middenworm only) matches exactly this entry; the DC and text are the item's own", () => {
    const r = real(MIDDENWORM);
    expect(r.actors).toEqual(["Middenworm"]);
    const found = grabSaveEntryFor(r.item, entries);
    expect(found?.descriptionHash).toBe(MIDDENWORM);
    expect(found).toMatchObject({ ability: "middenwormDrain", requires: "grabbedParalyzedRestrainedOrUnconscious", save: "fortitude", dc: 22, name: "Blood Drain" });
    expect(found).not.toHaveProperty("damage");
    expect(variantMatches(r.item, found)).toBe(true);
    expect(r.item.system.description.value).toMatch(/dc:22/);
  });
  it("the values are the text's own: Drained 1, a maximum of Drained 4, a Strike-or-Stride Quickened on the next turn", () => {
    expect(entry().variant).toEqual({ onFail: { conditionSlug: "drained", value: 1 }, maxDrained: 4, quickened: { restrictTo: ["strike", "stride"], round: "next" } });
    expect(entry().limitations.join(" ")).toMatch(/Climb.*Swim/);
    expect(entry().limitations.join(" ")).toMatch(/willing/i);
  });
  it("a changed DC, one word of the text or the name drops the entry", () => {
    const { item } = real(MIDDENWORM);
    const text = item.system.description.value;
    const withText = (t) => ({ ...item, system: { ...item.system, description: { value: t } } });
    expect(grabSaveEntryFor(withText(text.replace("dc:22", "dc:23")), entries)).toBeNull();
    expect(grabSaveEntryFor(withText(text.replace("drains", "drained")), entries)).toBeNull();
    expect(grabSaveEntryFor({ ...item, name: "Other Drain" }, entries)).toBeNull();
  });
  it("with the hash re-pinned, the matcher itself drops a changed DC, a basic save or an added damage enricher", () => {
    const { item } = real(MIDDENWORM);
    const make = (edit) => {
      const text = edit(item.system.description.value);
      expect(text).not.toBe(item.system.description.value);
      return { entry: { ...entry(), descriptionHash: descriptionHash(text) }, item: { ...item, system: { ...item.system, description: { value: text } } } };
    };
    const same = make((t) => `${t}<p>x</p>`);
    expect(variantMatches(same.item, same.entry)).toBe(true); // control
    const dc = make((t) => t.replace("dc:22", "dc:23"));
    expect(variantMatches(dc.item, dc.entry)).toBe(false);
    const basic = make((t) => t.replace("dc:22", "dc:22|basic"));
    expect(variantMatches(basic.item, basic.entry)).toBe(false);
    const dmg = make((t) => `${t}<p>@Damage[1d4[bleed]]</p>`);
    expect(variantMatches(dmg.item, dmg.entry)).toBe(false);
  });
});

describe("one owner per ability: no hash is in two tables", () => {
  it("the Middenworm hash is an entry, not left out, and in no other data table", () => {
    expect(BLOOD_DRAIN_LEFT_OUT.filter((x) => x.hash === MIDDENWORM)).toEqual([]);
    expect(raw.entries.filter((e) => e.descriptionHash === MIDDENWORM)).toHaveLength(1);
    for (const f of readdirSync(new URL("../data/", import.meta.url))) {
      if (!f.endsWith(".json") || f === "npc-grab-save-abilities.json") continue;
      expect(readFileSync(new URL(`../data/${f}`, import.meta.url), "utf8").includes(MIDDENWORM), `${f} also carries ${MIDDENWORM}`).toBe(false);
    }
  });
});

describe("the Mandragora Swarm stays out (Swarming Bites is not a breath-weapon candidate)", () => {
  // GUARD (passes before the implementation): the Swarm's Blood Drain follows its own Swarming Bites, which the breath branch never sees,
  // so no entry may claim it and BLOOD_DRAIN_LEFT_OUT keeps it with its reason. Task 2 of the plan stops here (dispatcher ruling).
  it("the real Swarming Bites carries no @Template, so it is not parsed as a breath weapon", () => {
    const bites = JSON.parse(readFileSync(`${requirePf2eDataDir().packsDir}/kingmaker-bestiary/mandragora-swarm.json`, "utf8")).items.find((i) => i.name === "Swarming Bites");
    expect(descriptionHash(bites.system.description.value)).toBe("160ab60252af83");
    expect(parseBreathWeaponEffect(bites.system.description.value)).toBeNull();
    expect(isBreathWeaponInScope(bites)).toBe(false);
  });
  it("the Swarm's Blood Drain is left out with the reason that Swarming Bites is not offered as a breath weapon, and matches no entry", () => {
    const left = BLOOD_DRAIN_LEFT_OUT.find((x) => x.hash === SWARM);
    expect(left.carriers).toEqual(["Mandragora Swarm"]);
    expect(left.reason).toMatch(/#2370/);
    expect(left.reason).toMatch(/Swarming Bites.*not offered|not offered.*Swarming Bites/);
    expect(entries.some((e) => e.descriptionHash === SWARM)).toBe(false);
    expect(grabSaveEntryFor(real(SWARM).item, entries)).toBeNull();
  });
});

describe("validation: a bad Middenworm entry is dropped with a problem and the sibling still loads", () => {
  const sibling = () => structuredClone(raw.entries.find((e) => e.ability === "sabosanDrain"));
  it.each([
    ["a variant ability with no variant object", (e) => { delete e.variant; }],
    ["a maximum of Drained above 4", (e) => { e.variant.maxDrained = 5; }],
    ["no maximum", (e) => { delete e.variant.maxDrained; }],
    ["a Drained start of 3", (e) => { e.variant.onFail.value = 3; }],
    ["an Enfeebled condition", (e) => { e.variant.onFail.conditionSlug = "enfeebled"; }],
    ["a Quickened that allows another action", (e) => { e.variant.quickened.restrictTo = ["strike", "stride", "cast"]; }],
    ["a Quickened on the same round", (e) => { e.variant.quickened.round = "same"; }],
    ["no Quickened", (e) => { delete e.variant.quickened; }],
    ["an unknown variant field", (e) => { e.variant.surprise = 1; }],
    ["a requirement that is not the ability's", (e) => { e.requires = "heldGrabbed"; }],
    ["a non-Fortitude save", (e) => { e.save = "reflex"; }],
    ["no dc", (e) => { delete e.dc; }],
    ["damage (it deals none)", (e) => { e.damage = { formula: "1d4", type: "bleed" }; }],
    ["a missing reviewer", (e) => { delete e.reviewer; }],
    ["a fixture that is not the entry's own", (e) => { e.fixture.descriptionHash = "0".repeat(14); }],
  ])("rejects %s", (_n, mutate) => {
    const e = good();
    mutate(e);
    const r = validateGrabSaveTable({ version: 1, entries: [e, sibling()] });
    expect(r.problems.length).toBeGreaterThan(0);
    expect(r.entries.map((x) => x.ability)).toEqual(["sabosanDrain"]);
  });
  it("the JSON schema rejects the same kinds of damage", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const a = good(); a.variant.maxDrained = 5;
    const b = good(); b.variant.quickened.restrictTo = ["strike", "cast"];
    const c = good(); delete c.variant;
    const d = good(); d.requires = "bogus";
    for (const e of [a, b, c, d]) expect(validate({ version: 1, entries: [e] }), JSON.stringify(e.variant)).toBe(false);
    expect(validate({ version: 1, entries: [good()] }), JSON.stringify(validate.errors)).toBe(true);
  });
});

describe("the offer rule (grabSaveTargets): a Grabbed, Paralyzed, Restrained or Unconscious opponent within reach, held or not", () => {
  const target = (id, ...slugs) => ({ id, actor: { slugs }, isDefeated: false });
  const user = { id: "u1" };
  const deps = (extra = {}) => ({ heldIds: () => [], hasCondition: (a, slug) => a.slugs.includes(slug), inReach: () => true, ...extra });
  const ids = (pool, d = deps()) => grabSaveTargets({ combatant: user, entry: entry(), pool, deps: d }).map((t) => t.id);
  it("each of the four conditions qualifies, held or not; a free creature or one with another condition does not", () => {
    const pool = [target("g", "grabbed"), target("p", "paralyzed"), target("r", "restrained"), target("u", "unconscious"), target("free"), target("off", "off-guard")];
    expect(ids(pool)).toEqual(["g", "p", "r", "u"]);
    expect(ids(pool, deps({ heldIds: () => ["g"] }))).toEqual(["g", "p", "r", "u"]);
  });
  it("reach: a creature out of reach is not offered; an unreadable reach reader fails closed", () => {
    const pool = [target("near", "grabbed"), target("far", "grabbed")];
    expect(ids(pool, deps({ inReach: (_u, t) => t.id === "near" }))).toEqual(["near"]);
    expect(ids(pool, deps({ inReach: undefined }))).toEqual([]);
    expect(ids(pool, deps({ inReach: () => { throw new Error("x"); } }))).toEqual([]);
  });
  it("a defeated creature, the user and an actorless entry are never offered; a throwing condition reader offers nothing", () => {
    const pool = [{ ...target("d", "grabbed"), isDefeated: true }, target("u1", "grabbed"), { id: "n", isDefeated: false }, target("ok", "grabbed")];
    expect(ids(pool)).toEqual(["ok"]);
    expect(ids(pool, deps({ hasCondition: () => { throw new Error("x"); } }))).toEqual([]);
  });
  it("it is a single candidate per target (several captives are each offered; none is 'the' captive)", () => {
    expect(ids([target("a", "grabbed"), target("b", "grabbed")], deps({ heldIds: () => ["a", "b"] }))).toEqual(["a", "b"]);
  });
  it("variantTargets and grabSaveTargets agree", () => {
    const pool = [target("g", "grabbed")];
    expect(grabSaveTargets({ combatant: user, entry: entry(), pool, deps: deps() })).toEqual(variantTargets({ combatant: user, entry: entry(), pool, deps: deps() }));
  });
});

describe("the offer text", () => {
  it("names the save (not basic), the Drained and its cap, and the restricted Quickened", () => {
    const t = describeGrabSaveOffer(entry(), "Hero");
    expect(t).toMatch(/Hero.*Fortitude DC 22.*not basic.*Drained 1/);
    expect(t).toMatch(/maximum of Drained 4/);
    expect(t).toMatch(/Quickened.*Strike or Stride only/);
  });
});
