import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateGrabSaveTable, grabSaveEntryFor } from "../scripts/npc-grab-save.mjs";
import { VARIANT_ABILITIES } from "../scripts/npc-drain-variants.mjs"; // #2369

// #2023: the reviewed grabbed-creature save table, pinned per item by descriptionHash, against the real
// pf2e 8.7.2 items (tests/fixtures/npc-grab-save-slice.json, every carrier of Take Root, Crush Chitin, Suck Innards).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-grab-save-slice.json").entries;
const raw = load("data/npc-grab-save-abilities.json");
const schema = load("data/schema/npc-grab-save-abilities.schema.json");
const { entries, problems } = validateGrabSaveTable(raw);

const fx = (actor, name) => slice.find((f) => f.actor === actor && f.name === name);
const itemOf = (f, desc = f.item.system.description.value) => ({ name: f.name, system: { description: { value: desc } } });
const entryFor = (actor, name) => grabSaveEntryFor(itemOf(fx(actor, name)), entries);
const SHIPPED = { "Corpse Sugi": "1d11a3c9f7422d", Corpseroot: "1c42f10a0909ac", "Blood-Pear Tree": "1b601afa3e27ad", Khravgodon: "1eb7628fd76086", Rakkatak: "1d49f92ecc0f86" };

describe("the slice of real pf2e 8.7.2 items", () => {
  it("holds every carrier, and each fixture hash is the hash of its text", () => {
    expect(slice).toHaveLength(13); // #3041: + the Demom's There, There (npc-held-heal-table.test.mjs)
    for (const f of slice) expect(descriptionHash(f.item.system.description.value), `${f.actor} ${f.name}`).toBe(f.descriptionHash);
    expect(slice.filter((f) => f.name === "Take Root")).toHaveLength(9);
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator, and holds the five entries", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    const older = entries.filter((e) => e.ability !== "bloodDrain" && e.ability !== "smotheringGrasp" && e.ability !== "mortalReflection" && e.ability !== "gnaw" && e.ability !== "lastStrikeFollowup" && e.ability !== "heldHeal" && e.ability !== "deathGrip" && e.ability !== "devourLife" && e.ability !== "boreIntoBrain" && e.ability !== "siphonMind" && e.ability !== "tissueSiphon" && e.ability !== "willingCard" && e.ability !== "persistentSiphon" && !VARIANT_ABILITIES.includes(e.ability)); // #2372: the Mortal Reflection is pinned in mortal-reflection.test.mjs; #2371: the Smothering Grasp is pinned in smothering-grasp.test.mjs; #2369: the five Drain Blood variants are pinned in npc-drain-variants-table.test.mjs; #2367: the eleven Blood Drain entries are pinned in npc-blood-drain-table.test.mjs; #2792/#2794/#2795: the three follow-ups are pinned in last-strike-followups-table.test.mjs; #2763: the Death Grip and Devour Life entries are pinned in curse-abilities-table.test.mjs
    expect(older).toHaveLength(5);
    expect(entries).toHaveLength(60); // #3698: +1 the Edgewatch Vargouille's Kiss (vargouille-edgewatch-kiss.test.mjs); #3600: +2 Blood Siphon and Wound Thief (persistent-siphon.test.mjs); #3377: +2 Siphon Mind and Tissue Siphon (siphon-mind.test.mjs, tissue-siphon.test.mjs), +4 the Vargouille's Kiss, Implant and two Warding Shifts (willing-card-abilities.test.mjs); #2764: +1 Bore into Brain (bore-into-brain.test.mjs); #2799: +1 the Mandragora Swarm's Blood Drain (mandragora-blood-drain.test.mjs); #2763: +4 Death Grip x3 and Devour Life (curse-abilities-table.test.mjs); #3042: +1 Mend Soul (npc-mend-soul-3042.test.mjs); #3041: +1 There, There (npc-held-heal-table.test.mjs); #2792, #2794, #2795: +3 last-strike follow-ups (last-strike-followups-table.test.mjs); #2739: +2 Suck Blood and Chupar (npc-chupacabra-table.test.mjs); #2738: +8 attached drains (npc-attached-drain-table.test.mjs); #2730: +2 Gnaw (Bergworm, Bergworm Tyrant); #2382: +1 the Omox's Smother; #2372: +1 Mortal Reflection; #2368: +3 lastStrike entries; #2369: +5 Drain Blood variants; #2370: +1 Middenworm; #2371: +1 Smothering Grasp
    expect(older.map((e) => e.descriptionHash).sort()).toEqual(Object.values(SHIPPED).sort());
    expect(new Set(entries.map((e) => e.key)).size).toBe(60);
    for (const e of entries) expect(e.fixture).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
  });
  it("Take Root: Drained for the sugi and the corpseroot, Enfeebled for the Blood-Pear Tree, kill at 5, heal on every failure", () => {
    expect(entryFor("Corpse Sugi", "Take Root")).toMatchObject({ ability: "takeRoot", requires: "heldGrabbedOrRestrained", save: "fortitude", dc: 32, damage: { formula: "1d6+13", type: "piercing" }, onFail: { conditionSlug: "drained", start: 1, killAt: 5 }, healOnFail: 10 });
    expect(entryFor("Corpseroot", "Take Root")).toMatchObject({ dc: 30, damage: { formula: "1d6+11", type: "piercing" }, onFail: { conditionSlug: "drained", start: 1, killAt: 5 }, healOnFail: 10 });
    expect(entryFor("Blood-Pear Tree", "Take Root")).toMatchObject({ dc: 38, damage: { formula: "2d6+17", type: "piercing" }, onFail: { conditionSlug: "enfeebled", start: 1, killAt: 5 }, healOnFail: 15 });
  });
  it("Crush Chitin: one entry for the Khravgodon and the Tangle Khravgodon, bypass 5 and the -2 AC effect", () => {
    const e = entryFor("Khravgodon", "Crush Chitin");
    expect(e).toMatchObject({ ability: "crushChitin", requires: "heldGrabbedOrRestrained", dc: 28, damage: { formula: "2d12+9", type: "piercing" }, bypass: { amount: 5 }, acPenaltyOnFail: { value: -2, rounds: 1, effectUuid: "Compendium.pf2e.bestiary-effects.Item.7OJrBAEah6YFLzcK" } });
    expect(entryFor("Tangle Khravgodon", "Crush Chitin")).toBe(e);
  });
  it("Suck Innards: heals 10 only at 12 or more damage, against the wider target list", () => {
    expect(entryFor("Rakkatak", "Suck Innards")).toMatchObject({ ability: "suckInnards", requires: "grabbedParalyzedRestrainedUnconsciousOrWilling", dc: 22, damage: { formula: "3d6", type: "untyped" }, healAtDamage: { threshold: 12, amount: 10 } });
  });
});

describe("matching", () => {
  it("the other Take Root items (Gardener, Kizidhar, Lomori Sprout) match nothing", () => {
    for (const f of slice.filter((x) => x.name === "Take Root" && !SHIPPED[x.actor])) expect(grabSaveEntryFor(itemOf(f), entries), f.actor).toBeNull();
  });
  it("a changed DC or damage formula in the text matches nothing", () => {
    const f = fx("Corpseroot", "Take Root");
    const text = f.item.system.description.value;
    expect(grabSaveEntryFor(itemOf(f, text.replace("dc:30", "dc:31")), entries)).toBeNull();
    expect(grabSaveEntryFor(itemOf(f, text.replace("(1d6+11)", "(1d6+12)")), entries)).toBeNull();
  });
  it("a one-character drift, another name, or an empty table matches nothing", () => {
    const f = fx("Rakkatak", "Suck Innards");
    expect(grabSaveEntryFor(itemOf(f, f.item.system.description.value.replace("regains", "recovers")), entries)).toBeNull();
    expect(grabSaveEntryFor({ ...itemOf(f), name: "Suck Marrow" }, entries)).toBeNull();
    expect(grabSaveEntryFor(itemOf(f), [])).toBeNull();
    expect(grabSaveEntryFor(null, entries)).toBeNull();
  });
});

describe("validation", () => {
  const good = () => structuredClone(raw.entries[0]);
  const run = (mutate) => { const e = good(); mutate(e); return validateGrabSaveTable({ version: 1, entries: [e, structuredClone(raw.entries[1])] }); };
  it.each([
    ["an unknown field", (e) => { e.extra = 1; }],
    ["a missing requires", (e) => { delete e.requires; }],
    ["a bad condition slug", (e) => { e.onFail.conditionSlug = "sickened"; }],
    ["a non-hex hash", (e) => { e.descriptionHash = "xyz"; }],
    ["a fixture that disagrees", (e) => { e.fixture.name = "Other"; }],
    ["take root without a heal", (e) => { delete e.healOnFail; }],
    ["a bad dc", (e) => { e.dc = 0; }],
    ["a bad damage formula", (e) => { e.damage.formula = "lots"; }],
  ])("drops an entry with %s and keeps the rest", (_n, mutate) => {
    const r = run(mutate);
    expect(r.entries).toHaveLength(1);
    expect(r.problems.length).toBeGreaterThan(0);
  });
  it("drops a duplicate name and hash", () => {
    const r = validateGrabSaveTable({ version: 1, entries: [raw.entries[0], { ...structuredClone(raw.entries[0]), key: "grab-save|dupe" }] });
    expect(r.entries).toHaveLength(1);
    expect(r.problems.join()).toMatch(/duplicate/);
  });
  it("rejects a non-object table", () => {
    expect(validateGrabSaveTable(null).entries).toEqual([]);
    expect(validateGrabSaveTable({ entries: "x" }).problems.length).toBe(1);
  });
});
