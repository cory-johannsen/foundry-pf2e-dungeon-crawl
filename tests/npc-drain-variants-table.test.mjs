import { readFileSync, readdirSync } from "node:fs";
import { describe, it, expect } from "vitest";
import Ajv from "ajv";
import { validateGrabSaveTable, grabSaveEntryFor, grabSaveTargets, describeGrabSaveOffer, BLOOD_DRAIN_LEFT_OUT } from "../scripts/npc-grab-save.mjs";
import { VARIANT_ABILITIES, variantMatches, variantTargets, describeVariantOffer } from "../scripts/npc-drain-variants.mjs";
import { LEFT_OUT } from "../scripts/npc-drain.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { HASHES, drainBloodPackItems, realDrainBlood } from "./helpers/drain-variants-pack.mjs";

// #2369: the five Drain Blood entries, pinned per item by descriptionHash, against the REAL pf2e 8.7.2 items read from the pinned data
// checkout (no hand-built candidates), through the real matcher and the real schema.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-grab-save-abilities.json");
const schema = load("data/schema/npc-grab-save-abilities.schema.json");
const { entries, problems } = validateGrabSaveTable(raw);
const variants = entries.filter((e) => VARIANT_ABILITIES.includes(e.ability) && e.ability !== "middenwormDrain"); // #2370 owns the Middenworm (tests/npc-middenworm-drain-table.test.mjs)

// hash, carrier, ability, requires, dc (0 = none), damage (null = none)
const ROWS = [
  [HASHES.sabosan, "Sabosan", "sabosanDrain", "heldGrabbedOrRestrained", 22, null],
  [HASHES.drainberry, "Drainberry Bush", "drainberryDrain", "heldGrabbed", 25, { formula: "2d8+10", type: "piercing" }],
  [HASHES.strangleroot, "Strangleroot", "strangleDrain", "heldRestrained", 0, { formula: "3d10", type: "bleed" }],
  [HASHES.fulthrethu, "Fulthrethu", "fulthrethuDrain", "adjacentRestrainedOrUnconscious", 0, null],
  [HASHES.anophilex, "Anophilex", "anophilexDrain", "strikeRider", 30, null],
];

describe("the five entries match their real pf2e 8.7.2 items through the real matcher", () => {
  it("the table validates against its schema and the runtime validator and holds exactly the five variant entries", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(VARIANT_ABILITIES).toEqual(["sabosanDrain", "drainberryDrain", "strangleDrain", "fulthrethuDrain", "anophilexDrain", "middenwormDrain"]);
    expect(variants.map((e) => e.descriptionHash).sort()).toEqual(ROWS.map((r) => r[0]).sort());
    for (const e of variants) expect(e.fixture).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
  });
  it.each(ROWS)("%s (%s) -> its real item matches exactly this entry", (hash, carrier, ability, requires, dc, damage) => {
    const r = realDrainBlood(hash);
    expect(r.name).toBe("Drain Blood");
    expect(r.actors).toEqual([carrier]);
    const found = grabSaveEntryFor(r.item, entries);
    expect(found?.descriptionHash).toBe(hash);
    expect(found).toMatchObject({ ability, requires, name: "Drain Blood" });
    if (dc) expect(found).toMatchObject({ save: "fortitude", dc }); else { expect(found).not.toHaveProperty("save"); expect(found).not.toHaveProperty("dc"); }
    if (damage) expect(found.damage).toEqual(damage); else expect(found).not.toHaveProperty("damage");
    expect(variantMatches(r.item, found)).toBe(true);
  });
  it("the values in the entries are the text's own", () => {
    const by = (a) => entries.find((e) => e.ability === a);
    expect(by("sabosanDrain").variant).toEqual({ onFail: { conditionSlug: "drained", value: 1 }, tempHpFromHpLost: true });
    expect(by("drainberryDrain")).toMatchObject({ livingTarget: true, variant: { scope: "allHeld", onFail: { conditionSlug: "drained", value: 1 }, onCritFail: { conditionSlug: "drained", value: 2, damageMultiplier: 2 } } });
    expect(by("strangleDrain").variant).toEqual({ cost: 2, firstDrain: { conditionSlug: "drained", start: 1, killAt: 5, healDealt: true } });
    expect(by("fulthrethuDrain").variant).toEqual({ floor: { conditionSlug: "drained", value: 1 }, tempHpRoll: "4d4" });
    expect(by("anophilexDrain").variant).toEqual({
      attackEffect: "drain-blood", limb: "jaws", targetHasPersistent: "bleed",
      onFail: { conditionSlug: "enfeebled", value: 1 }, onCritFail: { conditionSlug: "enfeebled", value: 2 },
      quickened: { restrictTo: ["strike", "stride"], round: "next" },
    });
  });
  it("a changed damage formula, DC, one word of the text or the name drops every entry", () => {
    for (const [hash, , , , dc, damage] of ROWS) {
      const { item } = realDrainBlood(hash);
      const text = item.system.description.value;
      const withText = (t) => ({ ...item, system: { ...item.system, description: { value: t } } });
      if (damage) expect(grabSaveEntryFor(withText(text.replace(damage.formula, `${damage.formula}+1`)), entries), `${hash} damage`).toBeNull();
      if (dc) expect(grabSaveEntryFor(withText(text.replace(`dc:${dc}`, `dc:${dc + 1}`)), entries), `${hash} dc`).toBeNull();
      expect(grabSaveEntryFor(withText(text.replace("blood", "bloods")), entries), `${hash} text`).toBeNull();
      expect(grabSaveEntryFor({ ...item, name: "Other Drain" }, entries), `${hash} name`).toBeNull();
    }
  });
  // The hash pins the whole text, so the matcher's own number checks are a second line of defence: they are tested with an entry
  // whose hash was recomputed for the altered text, so only the DC / damage / basic checks can drop it.
  const altered = (hash, edit) => {
    const { item } = realDrainBlood(hash);
    const text = edit(item.system.description.value);
    expect(text, "the edit must change the text").not.toBe(item.system.description.value);
    const entry = { ...entries.find((e) => e.descriptionHash === hash), descriptionHash: descriptionHash(text) };
    return { entry, item: { ...item, system: { ...item.system, description: { value: text } } } };
  };
  it("with the hash re-pinned, the matcher itself still drops a changed DC, a basic check or a changed damage formula or type", () => {
    for (const [hash, , , , dc, damage] of ROWS) {
      const same = altered(hash, (t) => `${t}<p>x</p>`);
      expect(variantMatches(same.item, same.entry), `${hash} control: an extra paragraph with the hash re-pinned still matches`).toBe(true);
      if (dc) {
        const a = altered(hash, (t) => t.replace(`dc:${dc}`, `dc:${dc + 1}`));
        expect(variantMatches(a.item, a.entry), `${hash} dc`).toBe(false);
        const b = altered(hash, (t) => t.replace(`dc:${dc}`, `dc:${dc}|basic`));
        expect(variantMatches(b.item, b.entry), `${hash} basic`).toBe(false);
      }
      if (damage) {
        const a = altered(hash, (t) => t.replace(damage.formula, `${damage.formula}+1`));
        expect(variantMatches(a.item, a.entry), `${hash} formula`).toBe(false);
        const b = altered(hash, (t) => t.replace(`[${damage.type}]`, "[fire]"));
        expect(variantMatches(b.item, b.entry), `${hash} type`).toBe(false);
      }
    }
  });
  it("an entry with no save never matches a text that carries a check, and one with no damage never matches a text that carries damage", () => {
    const check = altered(HASHES.strangleroot, (t) => `${t}<p>@Check[fortitude|dc:20]</p>`);
    expect(variantMatches(check.item, check.entry)).toBe(false);
    const damage = altered(HASHES.sabosan, (t) => `${t}<p>@Damage[1d4[bleed]]</p>`);
    expect(variantMatches(damage.item, damage.entry)).toBe(false);
    const fulthrethuCheck = altered(HASHES.fulthrethu, (t) => `${t}<p>@Check[fortitude|dc:20]</p>`);
    expect(variantMatches(fulthrethuCheck.item, fulthrethuCheck.entry)).toBe(false);
    const missingCheck = altered(HASHES.sabosan, (t) => t.replace(/@Check\[[^\]]*\]/, "a save"));
    expect(variantMatches(missingCheck.item, missingCheck.entry)).toBe(false);
    const missingDamage = altered(HASHES.drainberry, (t) => t.replace(/@Damage\[[^\]]*\]\]/, "damage"));
    expect(variantMatches(missingDamage.item, missingDamage.entry)).toBe(false);
  });
});

const ANOPHILEX_DRAIN_BLOOD_HASH = "051f09d7bd1bcf";

describe("one owner per ability: no hash is in two tables", () => {
  it("none of the five is in BLOOD_DRAIN_LEFT_OUT, in the drain table's LEFT_OUT row or in any other data table", () => {
    const hashes = Object.values(HASHES);
    expect(BLOOD_DRAIN_LEFT_OUT.filter((x) => hashes.includes(x.hash))).toEqual([]);
    for (const f of readdirSync(new URL("../data/", import.meta.url))) {
      if (!f.endsWith(".json") || f === "npc-grab-save-abilities.json") continue;
      const text = readFileSync(new URL(`../data/${f}`, import.meta.url), "utf8");
      for (const h of hashes) {
        // #2790: strike-target-riders.json pins ONLY the Anophilex's Drain Blood hash, to tell the AI a bleeding target is worth the jaws Strike; it executes nothing (the one executor stays this table's entry). Every other hash is still checked against it.
        if (f === "strike-target-riders.json" && h === ANOPHILEX_DRAIN_BLOOD_HASH) continue;
        expect(text.includes(h), `${f} also carries ${h}`).toBe(false);
      }
    }
    for (const h of hashes) expect(raw.entries.filter((e) => e.descriptionHash === h).length, h).toBe(1);
  });
  it("the drain table's left-out row no longer names the five carriers, and every other Drain Blood in the packs still has a home", () => {
    const row = LEFT_OUT.find((l) => l.name === "Drain Blood");
    for (const actor of ["Anophilex", "Drainberry Bush", "Fulthrethu", "Sabosan", "Strangleroot"]) expect(row.actors, actor).not.toContain(actor);
    const known = new Set(Object.values(HASHES));
    const others = drainBloodPackItems().filter((r) => !known.has(r.hash));
    expect(others.length).toBeGreaterThan(0); // the Blood Hag and the Blood Drain actor stay with their own owners
    for (const r of others) expect(variants.some((e) => e.descriptionHash === r.hash), r.actors.join()).toBe(false);
  });
});

describe("validation: a bad entry is dropped with a problem and the rest still load", () => {
  const good = (a) => structuredClone(raw.entries.find((e) => e.ability === a));
  const sibling = (ability) => (ability === "sabosanDrain" ? "fulthrethuDrain" : "sabosanDrain");
  it.each([
    ["a variant ability with no variant object", (e) => { delete e.variant; }, "sabosanDrain"],
    ["an unknown variant field", (e) => { e.variant.surprise = 1; }, "drainberryDrain"],
    ["a requirement that is not the ability's", (e) => { e.requires = "heldRestrained"; }, "drainberryDrain"],
    ["a Sabosan with a non-Fortitude save", (e) => { e.save = "reflex"; }, "sabosanDrain"],
    ["a Sabosan with no dc", (e) => { delete e.dc; }, "sabosanDrain"],
    ["a Strangleroot with a save", (e) => { e.save = "fortitude"; e.dc = 20; }, "strangleDrain"],
    ["a Strangleroot with no damage", (e) => { delete e.damage; }, "strangleDrain"],
    ["a Strangleroot kill threshold of 0", (e) => { e.variant.firstDrain.killAt = 0; }, "strangleDrain"],
    ["a Strangleroot cost of 4", (e) => { e.variant.cost = 4; }, "strangleDrain"],
    ["a Fulthrethu floor above 4", (e) => { e.variant.floor.value = 9; }, "fulthrethuDrain"],
    ["a Fulthrethu temp-HP roll that is not dice", (e) => { e.variant.tempHpRoll = "lots"; }, "fulthrethuDrain"],
    ["an Anophilex Quickened that allows another action", (e) => { e.variant.quickened.restrictTo = ["strike", "stride", "cast"]; }, "anophilexDrain"],
    ["an Anophilex with a missing attack effect", (e) => { delete e.variant.attackEffect; }, "anophilexDrain"],
    ["an Anophilex that offers itself (requires not strikeRider)", (e) => { e.requires = "heldGrabbed"; }, "anophilexDrain"],
    ["a Drainberry with no onCritFail", (e) => { delete e.variant.onCritFail; }, "drainberryDrain"],
    ["an unknown variant field on the Sabosan", (e) => { e.variant.surprise = 1; }, "sabosanDrain"],
    ["an unknown variant field on the Strangleroot", (e) => { e.variant.surprise = 1; }, "strangleDrain"],
    ["an unknown variant field on the Fulthrethu", (e) => { e.variant.surprise = 1; }, "fulthrethuDrain"],
    ["an unknown variant field on the Anophilex", (e) => { e.variant.surprise = 1; }, "anophilexDrain"],
    ["an unknown top-level field", (e) => { e.surprise = 1; }, "sabosanDrain"],
    ["damage on the Sabosan (it deals none)", (e) => { e.damage = { formula: "1d4", type: "bleed" }; }, "sabosanDrain"],
    ["damage on the Fulthrethu (it deals none)", (e) => { e.damage = { formula: "1d4", type: "bleed" }; }, "fulthrethuDrain"],
    ["livingTarget on the Sabosan", (e) => { e.livingTarget = true; }, "sabosanDrain"],
    ["a Drainberry that is not living-only", (e) => { delete e.livingTarget; }, "drainberryDrain"],
    ["a Drainberry that is not allHeld", (e) => { e.variant.scope = "first"; }, "drainberryDrain"],
    ["a Drainberry critical damage multiplier of 3", (e) => { e.variant.onCritFail.damageMultiplier = 3; }, "drainberryDrain"],
    ["a Sabosan that gives no temp HP", (e) => { e.variant.tempHpFromHpLost = false; }, "sabosanDrain"],
    ["an Anophilex that is not bleed-only", (e) => { e.variant.targetHasPersistent = "fire"; }, "anophilexDrain"],
    ["an Anophilex Quickened on the same round", (e) => { e.variant.quickened.round = "same"; }, "anophilexDrain"],
    ["an Anophilex with no limb", (e) => { delete e.variant.limb; }, "anophilexDrain"],
    ["a Fulthrethu with a save", (e) => { e.save = "fortitude"; e.dc = 20; }, "fulthrethuDrain"],
    ["a missing reviewer", (e) => { delete e.reviewer; }, "fulthrethuDrain"],
    ["a fixture that is not the entry's own", (e) => { e.fixture.descriptionHash = "0".repeat(14); }, "fulthrethuDrain"],
  ])("rejects %s", (_n, mutate, ability) => {
    const e = good(ability);
    mutate(e);
    const r = validateGrabSaveTable({ version: 1, entries: [e, good(sibling(ability))] });
    expect(r.problems.length).toBeGreaterThan(0);
    expect(r.entries.map((x) => x.ability)).toEqual([sibling(ability)]); // the bad entry is dropped, the sibling still loads
  });
  it("the JSON schema rejects the same kinds of damage", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const e1 = good("drainberryDrain"); e1.variant.surprise = 1;
    const e2 = good("fulthrethuDrain"); e2.variant.floor.value = 9;
    const e3 = good("anophilexDrain"); e3.requires = "bogus";
    const e4 = good("sabosanDrain"); delete e4.variant; // a variant ability needs its variant object
    const e5 = structuredClone(raw.entries.find((x) => x.ability === "takeRoot")); e5.variant = good("sabosanDrain").variant; // the older abilities carry none
    const e6 = structuredClone(raw.entries.find((x) => x.ability === "bloodDrain")); e6.variant = good("sabosanDrain").variant;
    const e7 = good("anophilexDrain"); e7.variant.onFail.value = 9;
    const e8 = good("anophilexDrain"); e8.variant.quickened.restrictTo = ["strike", "cast"]; // only Strike and Stride
    const e9 = good("fulthrethuDrain"); e9.variant.tempHpRoll = "lots"; // a dice formula only
    for (const e of [e1, e2, e3, e4, e5, e6, e7, e8, e9]) expect(validate({ version: 1, entries: [e] }), JSON.stringify(e.key)).toBe(false);
  });
});

describe("the offer rule (grabSaveTargets) per ability", () => {
  const entryOf = (a) => entries.find((e) => e.ability === a);
  const actor = (...slugs) => ({ slugs });
  const target = (id, ...slugs) => ({ id, actor: actor(...slugs), isDefeated: false });
  const user = { id: "u1" };
  const deps = (held, extra = {}) => ({ heldIds: () => held, hasCondition: (a, slug) => a.slugs.includes(slug), inReach: () => true, isLiving: () => true, adjacent: () => true, ...extra });
  const ids = (a, pool, d) => grabSaveTargets({ combatant: user, entry: entryOf(a), pool, deps: d }).map((t) => t.id);

  it("Sabosan: a held Grabbed or Restrained creature only (not held by another, not free, not a plain one)", () => {
    const pool = [target("g", "grabbed"), target("r", "restrained"), target("other", "grabbed"), target("none")];
    expect(ids("sabosanDrain", pool, deps(["g", "r", "none"]))).toEqual(["g", "r"]);
    expect(ids("sabosanDrain", pool, deps([]))).toEqual([]);
    expect(ids("sabosanDrain", pool, { ...deps(["g"]), inReach: () => false })).toEqual([]);
    expect(ids("sabosanDrain", pool, { ...deps(["g"]), heldIds: undefined })).toEqual([]);
  });
  it("Drainberry: a held living Grabbed creature (Restrained alone excluded, non-living excluded) and ONE candidate for all of them", () => {
    const pool = [target("r", "restrained"), target("g1", "grabbed"), target("g2", "grabbed"), target("g3", "grabbed")];
    expect(ids("drainberryDrain", pool, deps(["r", "g1", "g2", "g3"]))).toEqual(["g1"]);
    expect(ids("drainberryDrain", pool, deps(["r"]))).toEqual([]);
    expect(ids("drainberryDrain", pool, { ...deps(["g1", "g2"]), isLiving: (a) => a !== pool[1].actor })).toEqual(["g2"]);
    expect(ids("drainberryDrain", pool, { ...deps(["g1"]), isLiving: undefined })).toEqual([]);
  });
  it("Strangleroot: a held Restrained creature only", () => {
    const pool = [target("g", "grabbed"), target("r", "restrained"), target("free", "restrained")];
    expect(ids("strangleDrain", pool, deps(["g", "r"]))).toEqual(["r"]);
  });
  it("Fulthrethu: an adjacent Restrained or Unconscious creature, held or not; never a far one, never one that is neither (dispatcher decision: adjacent AND (Restrained or Unconscious))", () => {
    const pool = [target("r", "restrained"), target("u", "unconscious"), target("plain"), target("far", "restrained"), target("g", "grabbed")];
    const adjacent = (_u, t) => t.id !== "far";
    expect(ids("fulthrethuDrain", pool, deps([], { adjacent }))).toEqual(["r", "u"]);
    expect(ids("fulthrethuDrain", pool, deps(["r"], { adjacent }))).toEqual(["r", "u"]);
    expect(ids("fulthrethuDrain", pool, { ...deps([], { adjacent }), adjacent: undefined })).toEqual([]);
    expect(ids("fulthrethuDrain", pool, { ...deps([], { adjacent }), adjacent: () => { throw new Error("x"); } })).toEqual([]);
  });
  it("Anophilex is never a candidate", () => {
    const pool = [target("g", "grabbed", "restrained", "unconscious")];
    expect(ids("anophilexDrain", pool, deps(["g"]))).toEqual([]);
  });
  it("a defeated creature, the user itself and a creature with no actor are never offered", () => {
    const pool = [{ ...target("d", "grabbed"), isDefeated: true }, target("u1", "grabbed"), { id: "n", isDefeated: false }, target("ok", "grabbed")];
    expect(ids("sabosanDrain", pool, deps(["d", "u1", "n", "ok"]))).toEqual(["ok"]);
  });
  it("variantTargets and grabSaveTargets agree (the delegation is one line)", () => {
    const pool = [target("g", "grabbed")];
    for (const a of VARIANT_ABILITIES) expect(grabSaveTargets({ combatant: user, entry: entryOf(a), pool, deps: deps(["g"]) })).toEqual(variantTargets({ combatant: user, entry: entryOf(a), pool, deps: deps(["g"]) }));
  });
});

describe("the offer text", () => {
  const text = (a) => describeGrabSaveOffer(entries.find((e) => e.ability === a), "Hero");
  it("names the save, the damage, the Drained or Enfeebled and the temp HP or healing", () => {
    expect(text("sabosanDrain")).toMatch(/Hero.*Fortitude DC 22.*not basic.*Drained 1.*temporary Hit Points equal to the HP Hero lost/);
    expect(text("drainberryDrain")).toMatch(/every creature.*Fortitude DC 25.*2d8\+10 piercing.*Drained 1.*critical failure.*double.*Drained 2/);
    expect(text("strangleDrain")).toMatch(/3d10 bleed.*no save.*Drained 1.*regains.*dealt.*Drained rises by 1.*dies at Drained 5/);
    expect(text("fulthrethuDrain")).toMatch(/Hero.*Drained 1.*4d4 temporary Hit Points/);
    expect(describeVariantOffer(entries.find((e) => e.ability === "anophilexDrain"), "Hero")).toMatch(/Enfeebled 1.*Quickened/);
  });
});
