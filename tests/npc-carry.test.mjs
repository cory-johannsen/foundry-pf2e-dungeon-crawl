import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateCarryTable, carryEntries, carryAllowance, carryDestination, IMPALE_TRIGGERS } from "../scripts/npc-carry.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #1385: data/npc-carry-abilities.json -- the reviewed table of NPC abilities that carry a grabbed creature.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-carry-abilities.json");
const fixture = load("tests/fixtures/npc-carry-ability-slice.json");
const schema = load("data/schema/npc-carry-abilities.schema.json");
const validateSchema = new Ajv({ allErrors: true, strict: false }).compile(schema);
const { entries: TABLE, problems } = validateCarryTable(raw);

const itemOf = (f) => ({ name: f.name, system: { description: { value: f.item.system.description.value } } });
const fix = (name, actor) => fixture.entries.find((f) => f.name === name && f.actors.includes(actor));
const actorHolding = (...items) => ({ items });
const conds = (...slugs) => ({ conditions: slugs.map((slug) => ({ slug })) });
const targetOf = (size, { fly = 0, conditions = ["grabbed"] } = {}) => ({
  system: { traits: { size: { value: size } }, movement: { speeds: fly ? { fly: { value: fly } } : {} } },
  ...conds(...conditions),
});
const record = { targetId: "t1", limb: "talons", round: 1 };
const allow = (itemFix, target, mode, extra = {}) =>
  carryAllowance({ actor: actorHolding(itemOf(itemFix)), grabRecord: record, targetActor: target, mode, table: TABLE, ...extra });

describe("data/npc-carry-abilities.json (#1385)", () => {
  it("validates against its JSON schema and the runtime validator", () => {
    expect(validateSchema(raw), JSON.stringify(validateSchema.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(TABLE.length).toBeGreaterThan(20);
  });

  it("every fixture ability (real 8.7.2 text) matches its entry by name and hash", () => {
    expect(fixture.entries.length).toBeGreaterThan(20);
    for (const f of fixture.entries) {
      const hash = descriptionHash(f.item.system.description.value);
      const hit = TABLE.filter((e) => e.name === f.name && e.descriptionHash === hash);
      expect(hit, `${f.name} (${f.actors[0]})`).toHaveLength(1);
      expect(carryEntries(actorHolding(itemOf(f)), TABLE)).toEqual(hit);
    }
  });

  it("every table entry is backed by a fixture item (no entry without real text)", () => {
    for (const e of TABLE) {
      expect(fixture.entries.some((f) => f.name === e.name && descriptionHash(f.item.system.description.value) === e.descriptionHash), e.name).toBe(true);
    }
  });

  it("names the abilities the spec lists", () => {
    const names = new Set(TABLE.map((e) => e.name));
    for (const n of ["Predatory Grab", "Carry", "Snatch", "Clutches", "Writhing Clutches", "Haul Away", "Grasping Tail"]) expect(names.has(n), n).toBe(true);
  });

  it("excluded abilities (damage, impale, saves, armies) have no entry", () => {
    const names = new Set(TABLE.map((e) => e.name));
    for (const n of ["Aquatic Feast", "Electrifying Pierce", "Lift and Drop"]) expect(names.has(n), n).toBe(false);
    expect(fixture.excluded.map((x) => x.name)).not.toContain("Rough Rampage");
  });

  it("encodes the real limits", () => {
    const by = (name, actor) => TABLE.find((e) => e.name === name && e.descriptionHash === descriptionHash(fix(name, actor).item.system.description.value));
    expect(by("Carry", "Roc")).toMatchObject({ mode: "fly", kind: "passive", speedFraction: 0.5, conditions: ["grabbed", "restrained"] });
    expect(by("Carry", "Roc").maxSize).toBeUndefined();
    expect(by("Clutches", "Nightgaunt")).toMatchObject({ mode: "fly", speedFraction: 1, maxSize: "medium" });
    expect(by("Writhing Clutches", "Natbakh")).toMatchObject({ speedFraction: 0.5, maxSize: "huge", fullSpeedMaxSize: "medium" });
    expect(by("Grasping Tail", "Khravgodon")).toMatchObject({ mode: "stride", maxSize: "large", conditions: ["grabbed"] });
    expect(by("Grasping Tail", "Giant Opossum")).toMatchObject({ maxSize: "small" });
    expect(by("Haul Away", "Giant Worker Ant")).toMatchObject({ kind: "action", mode: "stride", maxSize: "large", encumberedAtSize: "medium" });
    expect(by("Haul Away", "Red Guard Ant")).toMatchObject({ maxSize: "huge", encumberedAtSize: "large" });
    expect(by("Predatory Grab", "Jungle Drake")).toMatchObject({ kind: "passive", flyOnlyIfCarriedCanFly: true, conditions: ["grabbed"] });
    expect(by("Pull Under", "Drthak")).toMatchObject({ mode: "swim", speedFraction: 0.5 });
  });
});

describe("the giant ant army's Haul Away (#1865)", () => {
  const army = () => fix("Haul Away", "Giant Ant Army");
  it("is a fixture entry, no longer excluded, and the shipped table has exactly one reviewed row for it", () => {
    expect(army()).toBeTruthy();
    expect(fixture.excluded.map((x) => x.name)).not.toContain("Haul Away (Giant Ant Army)");
    const hash = descriptionHash(army().item.system.description.value);
    const rows = TABLE.filter((e) => e.name === "Haul Away" && e.descriptionHash === hash);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      mode: "stride", speedFraction: 1, conditions: ["restrained"], kind: "action", encumberedAtSize: "gargantuan", heldBy: ["Giant Ant Army"],
    });
    expect(rows[0].maxSize).toBeUndefined();
  });
  it("a drifted text matches nothing", () => {
    const drifted = itemOf(army());
    drifted.system.description.value = drifted.system.description.value.replace("any restrained", "all restrained");
    expect(carryEntries(actorHolding(drifted), TABLE)).toEqual([]);
  });
  it("carries a Restrained creature at full Speed, encumbered only when Gargantuan", () => {
    const item = itemOf(army());
    const restrained = (size) => targetOf(size, { conditions: ["restrained"] });
    expect(allow(army(), restrained("huge"), "stride")).toMatchObject({ carry: true, speedFraction: 1, encumbered: false });
    expect(allow(army(), restrained("grg"), "stride")).toMatchObject({ carry: true, speedFraction: 1, encumbered: true });
    expect(allow(army(), targetOf("med", { conditions: ["grabbed"] }), "stride").carry).toBe(false);
    expect(allow(army(), restrained("med"), "fly").carry).toBe(false);
    void item;
  });
});

describe("carryEntries (#1385)", () => {
  const roc = fix("Carry", "Roc");
  it("a one-word text change matches nothing", () => {
    const changed = itemOf(roc);
    changed.system.description.value = changed.system.description.value.replace("half Speed", "full Speed");
    expect(carryEntries({ items: [changed] }, TABLE)).toEqual([]);
  });
  it("a renamed item matches nothing", () => {
    const renamed = { ...itemOf(roc), name: "Hoist" };
    expect(carryEntries({ items: [renamed] }, TABLE)).toEqual([]);
  });
  it("an actor without the item matches nothing; an empty or missing table matches nothing", () => {
    expect(carryEntries({ items: [] }, TABLE)).toEqual([]);
    expect(carryEntries(null, TABLE)).toEqual([]);
    expect(carryEntries(actorHolding(itemOf(roc)), [])).toEqual([]);
    expect(carryEntries(actorHolding(itemOf(roc)), undefined)).toEqual([]);
  });
  it("reads an item collection exposed as a Collection-like iterable", () => {
    const actor = { items: new Set([itemOf(roc)]) };
    expect(carryEntries(actor, TABLE)).toHaveLength(1);
  });
});

describe("carryAllowance (#1385)", () => {
  const roc = fix("Carry", "Roc");
  const nightgaunt = fix("Clutches", "Nightgaunt");
  const drake = fix("Predatory Grab", "Jungle Drake");
  const natbakh = fix("Writhing Clutches", "Natbakh");
  const tail = fix("Grasping Tail", "Khravgodon");
  const haul = fix("Haul Away", "Giant Worker Ant");

  it("allows the Roc's fly carry at half speed, passing speedFraction through", () => {
    const r = allow(roc, targetOf("huge"), "fly");
    expect(r).toMatchObject({ carry: true, speedFraction: 0.5, encumbered: false });
    expect(r.entry.name).toBe("Carry");
  });

  it("passes a full-speed fraction through", () => {
    expect(allow(nightgaunt, targetOf("med"), "fly")).toMatchObject({ carry: true, speedFraction: 1 });
  });

  it("size gate: Nightgaunt (Medium or smaller) carries tiny..medium only", () => {
    for (const [size, ok] of [["tiny", true], ["sm", true], ["med", true], ["lg", false], ["huge", false], ["grg", false]]) {
      const r = allow(nightgaunt, targetOf(size), "fly");
      expect(r.carry, size).toBe(ok);
      if (!ok) expect(r.reason).toMatch(/size/i);
    }
  });

  it("accepts the long size names as well as the system's short ones", () => {
    expect(allow(nightgaunt, targetOf("medium"), "fly").carry).toBe(true);
    expect(allow(nightgaunt, targetOf("large"), "fly").carry).toBe(false);
  });

  it("an entry with no maxSize carries every size", () => {
    for (const size of ["tiny", "sm", "med", "lg", "huge", "grg"]) expect(allow(roc, targetOf(size), "fly").carry, size).toBe(true);
  });

  it("an unreadable size is no carry when the entry has a size limit", () => {
    const r = allow(nightgaunt, { ...conds("grabbed"), system: { traits: {} } }, "fly");
    expect(r).toMatchObject({ carry: false });
    expect(r.reason).toMatch(/size/i);
  });

  it("Writhing Clutches: half speed up to Huge, full speed at Medium or smaller, nothing over Huge", () => {
    expect(allow(natbakh, targetOf("med", { conditions: ["restrained"] }), "fly")).toMatchObject({ carry: true, speedFraction: 1 });
    expect(allow(natbakh, targetOf("lg"), "fly")).toMatchObject({ carry: true, speedFraction: 0.5 });
    expect(allow(natbakh, targetOf("huge"), "fly")).toMatchObject({ carry: true, speedFraction: 0.5 });
    expect(allow(natbakh, targetOf("grg"), "fly").carry).toBe(false);
  });

  it("Restrained counts only for entries that list it", () => {
    expect(allow(roc, targetOf("med", { conditions: ["restrained"] }), "fly").carry).toBe(true);
    const r = allow(tail, targetOf("med", { conditions: ["restrained"] }), "stride");
    expect(r.carry).toBe(false);
    expect(r.reason).toMatch(/condition/i);
  });

  it("a target holding neither Grabbed nor Restrained is not carried", () => {
    expect(allow(roc, targetOf("med", { conditions: [] }), "fly").carry).toBe(false);
  });

  it("a target holding an unlisted grab condition alongside a listed one is not carried", () => {
    expect(allow(tail, targetOf("med", { conditions: ["grabbed", "restrained"] }), "stride").carry).toBe(false);
  });

  it("an entry for fly does not carry a stride move, and the reverse", () => {
    const r = allow(roc, targetOf("med"), "stride");
    expect(r).toMatchObject({ carry: false });
    expect(r.reason).toMatch(/mode|move/i);
    expect(allow(tail, targetOf("med"), "fly").carry).toBe(false);
    expect(allow(tail, targetOf("med"), "stride").carry).toBe(true);
  });

  it("an entry listing several modes carries each (Predatory Grab: stride and fly)", () => {
    expect(allow(drake, targetOf("med", { fly: 30 }), "stride").carry).toBe(true);
    expect(allow(drake, targetOf("med", { fly: 30 }), "fly").carry).toBe(true);
    expect(allow(drake, targetOf("med"), "swim").carry).toBe(false);
  });

  it("flyOnlyIfCarriedCanFly: Fly only for a captive with a fly speed; Stride unaffected", () => {
    const grounded = targetOf("med");
    const r = allow(drake, grounded, "fly");
    expect(r.carry).toBe(false);
    expect(r.reason).toMatch(/fly/i);
    expect(allow(drake, grounded, "stride").carry).toBe(true);
    expect(allow(drake, targetOf("med", { fly: 25 }), "fly").carry).toBe(true);
    expect(allow(drake, targetOf("med", { fly: 0 }), "fly").carry).toBe(false);
  });

  it("encumbered flag follows encumberedAtSize (Medium or larger on a Giant Worker Ant)", () => {
    expect(allow(haul, targetOf("sm"), "stride")).toMatchObject({ carry: true, encumbered: false });
    expect(allow(haul, targetOf("med"), "stride")).toMatchObject({ carry: true, encumbered: true });
    expect(allow(haul, targetOf("lg"), "stride")).toMatchObject({ carry: true, encumbered: true });
    expect(allow(haul, targetOf("huge"), "stride").carry).toBe(false);
  });

  it("no grab record is no carry", () => {
    const r = carryAllowance({ actor: actorHolding(itemOf(roc)), grabRecord: null, targetActor: targetOf("med"), mode: "fly", table: TABLE });
    expect(r).toMatchObject({ carry: false });
    expect(r.reason).toMatch(/grab/i);
  });

  it("an actor without a matching ability, or with drifted text, is no carry", () => {
    expect(carryAllowance({ actor: { items: [] }, grabRecord: record, targetActor: targetOf("med"), mode: "fly", table: TABLE }).carry).toBe(false);
    const changed = itemOf(roc);
    changed.system.description.value += "<p>Also something new.</p>";
    expect(carryAllowance({ actor: { items: [changed] }, grabRecord: record, targetActor: targetOf("med"), mode: "fly", table: TABLE }).carry).toBe(false);
  });

  it("a missing target actor is no carry and never throws", () => {
    expect(carryAllowance({ actor: actorHolding(itemOf(roc)), grabRecord: record, targetActor: null, mode: "fly", table: TABLE }).carry).toBe(false);
    expect(carryAllowance({}).carry).toBe(false);
  });

  it("when several entries could carry, the least restrictive for the target wins (higher speedFraction)", () => {
    const both = actorHolding(itemOf(roc), itemOf(nightgaunt));
    const r = carryAllowance({ actor: both, grabRecord: record, targetActor: targetOf("med"), mode: "fly", table: TABLE });
    expect(r).toMatchObject({ carry: true, speedFraction: 1 });
  });
});

describe("validateCarryTable (#1385)", () => {
  const good = () => structuredClone(raw.entries[0]);
  const run = (mutate) => {
    const e = good();
    mutate(e);
    return validateCarryTable({ version: 1, entries: [e] });
  };
  for (const [label, mutate] of [
    ["a missing name", (e) => { delete e.name; }],
    ["a malformed descriptionHash", (e) => { e.descriptionHash = "xyz"; }],
    ["an unknown mode", (e) => { e.mode = "teleport"; }],
    ["an unknown kind", (e) => { e.kind = "reaction"; }],
    ["a speedFraction over 1", (e) => { e.speedFraction = 2; }],
    ["a zero speedFraction", (e) => { e.speedFraction = 0; }],
    ["an unknown maxSize", (e) => { e.maxSize = "colossal"; }],
    ["an empty conditions list", (e) => { e.conditions = []; }],
    ["a condition other than grabbed/restrained", (e) => { e.conditions = ["prone"]; }],
  ]) {
    it(`rejects ${label}, dropping only that entry`, () => {
      const r = run(mutate);
      expect(r.entries).toHaveLength(0);
      expect(r.problems.length).toBeGreaterThan(0);
    });
  }
  it("rejects a duplicate name and hash", () => {
    const e = good();
    const r = validateCarryTable({ version: 1, entries: [e, structuredClone(e)] });
    expect(r.entries).toHaveLength(1);
    expect(r.problems.join(" ")).toMatch(/duplicate/i);
  });
  it("a non-table input yields no entries", () => {
    expect(validateCarryTable(null).entries).toEqual([]);
    expect(validateCarryTable({ entries: "x" }).entries).toEqual([]);
  });
});

describe("carryDestination (#1385)", () => {
  const free = (blocked = []) => (cell) => !blocked.some((b) => b.gx === cell.gx && b.gy === cell.gy);
  const one = { w: 1, h: 1 };
  it("picks the ring cell nearest the carrier's pre-move cell, then lowest gy, then gx", () => {
    // carrier ends at (10,10); it started at (7,10): the nearest ring cell is (9,9) (row first), then (9,10), (9,11)
    const got = carryDestination({ carrierCell: { gx: 7, gy: 10 }, carrierFootprint: { gx: 10, gy: 10, w: 1, h: 1 }, carriedFootprint: one, isFree: free() });
    expect(got).toEqual({ gx: 9, gy: 9 });
  });
  it("skips blocked cells in order", () => {
    const blocked = [{ gx: 9, gy: 9 }, { gx: 9, gy: 10 }];
    const got = carryDestination({ carrierCell: { gx: 7, gy: 10 }, carrierFootprint: { gx: 10, gy: 10, w: 1, h: 1 }, carriedFootprint: one, isFree: free(blocked) });
    expect(got).toEqual({ gx: 9, gy: 11 });
  });
  it("never returns a cell inside the carrier's own footprint", () => {
    const got = carryDestination({ carrierCell: { gx: 10, gy: 10 }, carrierFootprint: { gx: 10, gy: 10, w: 2, h: 2 }, carriedFootprint: one, isFree: free() });
    expect(got).not.toBeNull();
    const inside = got.gx >= 10 && got.gx < 12 && got.gy >= 10 && got.gy < 12;
    expect(inside).toBe(false);
  });
  it("returns null when every adjacent cell is blocked", () => {
    expect(carryDestination({ carrierCell: { gx: 7, gy: 10 }, carrierFootprint: { gx: 10, gy: 10, w: 1, h: 1 }, carriedFootprint: one, isFree: () => false })).toBeNull();
  });
  it("respects a 2x2 carried footprint: passes the footprint to isFree and stays adjacent", () => {
    const seen = [];
    const got = carryDestination({
      carrierCell: { gx: 7, gy: 10 },
      carrierFootprint: { gx: 10, gy: 10, w: 1, h: 1 },
      carriedFootprint: { w: 2, h: 2 },
      isFree: (cell, fp) => { seen.push(fp); return true; },
    });
    expect(seen.every((fp) => fp.w === 2 && fp.h === 2)).toBe(true);
    // the 2x2 must touch the carrier's cell and not overlap it
    const overlaps = got.gx < 11 && got.gx + 2 > 10 && got.gy < 11 && got.gy + 2 > 10;
    const touches = got.gx <= 11 && got.gx + 2 >= 10 && got.gy <= 11 && got.gy + 2 >= 10;
    expect(overlaps).toBe(false);
    expect(touches).toBe(true);
  });
  it("a 2x2 that does not fit the nearest cell moves on to the next that does", () => {
    const fits = (cell, fp) => !(fp.w === 2 && cell.gx === 8);
    const got = carryDestination({ carrierCell: { gx: 7, gy: 10 }, carrierFootprint: { gx: 10, gy: 10, w: 1, h: 1 }, carriedFootprint: { w: 2, h: 2 }, isFree: fits });
    expect(got.gx).not.toBe(8);
  });
  it("is deterministic: the same inputs give the same cell however isFree is queried", () => {
    const args = { carrierCell: { gx: 7, gy: 10 }, carrierFootprint: { gx: 10, gy: 10, w: 1, h: 1 }, carriedFootprint: one };
    const a = carryDestination({ ...args, isFree: free([{ gx: 9, gy: 9 }]) });
    const b = carryDestination({ ...args, isFree: free([{ gx: 9, gy: 9 }]) });
    expect(a).toEqual(b);
    expect(a).toEqual({ gx: 9, gy: 10 });
  });
  it("tolerates a missing isFree or footprint with null", () => {
    expect(carryDestination({})).toBeNull();
  });
});

describe("dragRider block (#1862)", () => {
  const RIDER = {
    dice: "11d6", type: "bludgeoning", save: "fortitude", dc: 48,
    onFailure: { slug: "clumsy", value: 2 }, onCriticalFailure: { slug: "clumsy", value: 3 },
  };
  const rampage = () => {
    const f = fix("Rough Rampage", "Sorvuth-ka");
    return TABLE.find((e) => e.name === "Rough Rampage" && e.descriptionHash === descriptionHash(f.item.system.description.value));
  };
  const withRider = (rider, over = {}) => ({ ...raw, entries: [...raw.entries, { ...rampage(), name: "Test Rider", ...over, dragRider: rider }] });

  it("the shipped table has the Rough Rampage row, pinned to the 8.7.2 text", () => {
    expect(rampage()).toMatchObject({
      kind: "action", mode: "stride", speedFraction: 1, conditions: ["grabbed", "restrained"],
      heldBy: ["Sorvuth-ka"], dragRider: RIDER,
    });
    expect(rampage().maxSize).toBeUndefined();
    expect(fixture.excluded.map((x) => x.name)).not.toContain("Rough Rampage");
  });

  it("a well-formed dragRider loads; onFailure and onCriticalFailure are optional", () => {
    const { dice, type, save, dc } = RIDER;
    expect(validateCarryTable(withRider(RIDER)).problems).toEqual([]);
    expect(validateCarryTable(withRider({ dice, type, save, dc })).problems).toEqual([]);
    expect(validateSchema(withRider(RIDER)), JSON.stringify(validateSchema.errors)).toBe(true);
  });

  it.each([
    ["dice", { ...RIDER, dice: "eleven d6" }],
    ["dice", { ...RIDER, dice: undefined }],
    ["type", { ...RIDER, type: "" }],
    ["save", { ...RIDER, save: "luck" }],
    ["dc", { ...RIDER, dc: undefined }],
    ["dc", { ...RIDER, dc: 0 }],
    ["dc", { ...RIDER, dc: 4.5 }],
    ["onFailure", { ...RIDER, onFailure: { slug: "clumsy", value: 0 } }],
    ["onFailure", { ...RIDER, onFailure: { slug: "", value: 2 } }],
    ["onCriticalFailure", { ...RIDER, onCriticalFailure: "clumsy 3" }],
  ])("rejects a malformed dragRider.%s and keeps the rest of the table", (field, rider) => {
    const { entries, problems: probs } = validateCarryTable(withRider(rider));
    expect(probs).toHaveLength(1);
    expect(probs[0]).toContain(`dragRider.${field}`);
    expect(entries).toHaveLength(TABLE.length);
  });

  it("rejects a dragRider that is not an object", () => {
    expect(validateCarryTable(withRider("11d6")).problems[0]).toContain("dragRider");
  });

  it("rejects a dragRider on a passive entry", () => {
    const { entries, problems: probs } = validateCarryTable(withRider(RIDER, { kind: "passive" }));
    expect(probs[0]).toContain("dragRider");
    expect(entries).toHaveLength(TABLE.length);
  });

  it("an entry without dragRider is untouched", () => {
    expect(TABLE.filter((e) => e.dragRider).map((e) => e.name)).toEqual(["Rough Rampage"]);
  });
});

describe("the impale rows (#1863)", () => {
  const hashOf = (f) => descriptionHash(f.item.system.description.value);
  const rowsFor = (name) => TABLE.filter((e) => e.impale && e.name === name);
  const base = () => structuredClone(TABLE.find((e) => e.impale?.trigger === "action"));

  it("moves the modelled rows from excluded to entries (Diabolic Impalement since #2213); Electrifying Pierce stays excluded", () => {
    const excluded = fixture.excluded.map((x) => x.name);
    expect(excluded).not.toContain("Impaling Charge");
    expect(excluded).not.toContain("Tail Impalement");
    expect(excluded).not.toContain("Diabolic Impalement");
    expect(excluded).toContain("Electrifying Pierce");
    expect(fixture.entries.filter((f) => f.name === "Impaling Charge").length).toBe(3);
    expect(fixture.entries.filter((f) => f.name === "Tail Impalement").length).toBe(1);
  });

  it("the horned dragon row is held by the whole horned family (real 8.7.2 text)", () => {
    const f = fixture.entries.find((x) => x.name === "Impaling Charge" && x.actors.includes("Horned Dragon (Young)"));
    expect(f).toBeTruthy();
    const row = TABLE.find((e) => e.name === "Impaling Charge" && e.descriptionHash === hashOf(f));
    expect(row).toMatchObject({ kind: "action", mode: "stride", speedFraction: 1, conditions: ["grabbed"], impale: { trigger: "action", escapeDC: null, criticalRestrainedRounds: null } });
    for (const n of ["Horned Dragon (Adult)", "Horned Dragon (Ancient, Spellcaster)", "Horned Archdragon", "Weak Xurgimoth", "Ulugurnix", "Zauglagaul"]) expect(row.heldBy, n).toContain(n);
  });

  it("Athervox has her own row, Cuetzmonquali a fixed Escape DC 40 and a 1 round Restrained on a critical", () => {
    const ath = fixture.entries.find((x) => x.name === "Impaling Charge" && x.actors.includes("Athervox"));
    expect(TABLE.find((e) => e.name === "Impaling Charge" && e.descriptionHash === hashOf(ath))).toMatchObject({ heldBy: ["Athervox"], impale: { trigger: "action", escapeDC: null } });
    const cue = fixture.entries.find((x) => x.name === "Impaling Charge" && x.actors.includes("Cuetzmonquali"));
    expect(TABLE.find((e) => e.name === "Impaling Charge" && e.descriptionHash === hashOf(cue))).toMatchObject({
      heldBy: ["Cuetzmonquali"], impale: { trigger: "action", escapeDC: 40, criticalRestrainedRounds: 1 },
      // Restrained for the critical round must not stop it carrying the creature it impaled.
      conditions: ["grabbed", "restrained"],
    });
  });

  it("the Pagulin's Tail Impalement is a passive Strike-hit rider immune at Large and larger", () => {
    const f = fixture.entries.find((x) => x.name === "Tail Impalement");
    expect(TABLE.find((e) => e.name === "Tail Impalement" && e.descriptionHash === hashOf(f))).toMatchObject({
      kind: "passive", heldBy: ["Pagulin"], impale: { trigger: "strikeHit", strikeLimb: "tail", immuneAtSizeOrLarger: "large" },
    });
  });

  it("the Karkadann's Impaling Charge (a bleed, no impale) and the narwhal's stay unmodelled", () => {
    expect(TABLE.filter((e) => e.name === "Impaling Charge").every((e) => e.impale)).toBe(true);
    for (const a of ["Karkadann", "Narwhal"]) expect(rowsFor("Impaling Charge").some((r) => r.heldBy.includes(a)), a).toBe(false);
  });

  it("rejects malformed impale blocks naming the field, while the other rows load", () => {
    const bad = (mutate) => {
      const row = base();
      mutate(row);
      const { entries, problems: probs } = validateCarryTable({ version: 1, entries: [row] });
      return { entries, probs: probs.join("\n") };
    };
    const cases = [
      [(r) => { r.impale.escapeDC = 0; }, "impale.escapeDC"],
      [(r) => { r.impale.escapeDC = 4.5; }, "impale.escapeDC"],
      [(r) => { r.impale.criticalRestrainedRounds = -1; }, "impale.criticalRestrainedRounds"],
      [(r) => { r.impale.trigger = "sometimes"; }, "impale.trigger"],
      [(r) => { r.impale.strikeLimb = "tail"; }, "impale.strikeLimb"],
      [(r) => { r.impale.immuneAtSizeOrLarger = "large"; }, "impale.immuneAtSizeOrLarger"],
      [(r) => { r.conditions = ["restrained"]; }, "impale"],
      [(r) => { r.kind = "passive"; }, "impale.trigger"],
      [(r) => { r.impale = "yes"; }, "impale"],
    ];
    for (const [mutate, field] of cases) {
      const out = bad(mutate);
      expect(out.entries).toEqual([]);
      expect(out.probs, field).toContain(field);
    }
    const tail = structuredClone(TABLE.find((e) => e.impale?.trigger === "strikeHit"));
    delete tail.impale.strikeLimb;
    expect(validateCarryTable({ version: 1, entries: [tail] }).problems.join()).toContain("impale.strikeLimb");
    const tail2 = structuredClone(TABLE.find((e) => e.impale?.trigger === "strikeHit"));
    tail2.impale.immuneAtSizeOrLarger = "enormous";
    expect(validateCarryTable({ version: 1, entries: [tail2] }).problems.join()).toContain("impale.immuneAtSizeOrLarger");
    tail2.impale.immuneAtSizeOrLarger = "large";
    tail2.kind = "action";
    expect(validateCarryTable({ version: 1, entries: [tail2] }).problems.join()).toContain("impale.trigger");
  });
});

describe("requires, dropAtEnd, strikeOption and pathDamage rows (#1864)", () => {
  const hashOf = (f) => descriptionHash(f.item.system.description.value);
  const momentum = () => TABLE.filter((e) => e.name === "Punishing Momentum");
  const wall = () => TABLE.find((e) => e.name === "Shoving Shield Wall");
  const POWERFUL_DIVE = { type: "usedAbilityRecently", name: "Powerful Dive", window: "turn", kind: "any" };
  const PATH = { formula: "5d6", type: "bludgeoning", save: "fortitude", dc: 25, carryOnFailure: true };
  const withRow = (row) => ({ ...raw, entries: [...raw.entries, { ...structuredClone(row), name: "Test Row" }] });
  const rejects = (row, field) => {
    const { entries, problems: probs } = validateCarryTable(withRow(row));
    expect(probs, JSON.stringify(row)).toHaveLength(1);
    expect(probs[0]).toContain(field);
    expect(entries).toHaveLength(TABLE.length);
  };

  it("moves Punishing Momentum from excluded to fixture entries; each real text has its own pinned row", () => {
    expect(fixture.excluded.map((x) => x.name)).not.toContain("Punishing Momentum");
    const fixtures = fixture.entries.filter((f) => f.name === "Punishing Momentum");
    expect(fixtures.length).toBeGreaterThanOrEqual(3);
    const heldBy = fixtures.flatMap((f) => f.actors);
    for (const n of ["Bloom Wyvern", "Minognos-Ushad", "Bloodwing"]) expect(heldBy, n).toContain(n);
    for (const f of fixtures) {
      expect(momentum().filter((e) => e.descriptionHash === hashOf(f)), f.actors[0]).toHaveLength(1);
    }
    expect(momentum()).toHaveLength(fixtures.length);
  });

  it("every Punishing Momentum row is a half-Speed Fly carry that drops at the end, with the stinger option", () => {
    for (const row of momentum()) {
      expect(row).toMatchObject({
        kind: "action", mode: "fly", speedFraction: 0.5, dropAtEnd: true,
        requires: [POWERFUL_DIVE], strikeOption: { limb: "stinger", circumstanceBonus: 2 },
      });
      expect(row.heldBy.length).toBeGreaterThan(0);
    }
  });

  it("the Shoving Shield Wall row is a Stride with 5d6 basic Fortitude DC 25 path damage that carries on failure", () => {
    const f = fixture.entries.find((x) => x.name === "Shoving Shield Wall");
    expect(f.actors).toEqual(["Arboreal Copse"]);
    expect(wall()).toMatchObject({ descriptionHash: hashOf(f), kind: "action", mode: "stride", speedFraction: 1, pathDamage: PATH, heldBy: ["Arboreal Copse"] });
    expect(wall().conditions).toBeUndefined();
    expect(validateSchema(raw), JSON.stringify(validateSchema.errors)).toBe(true);
  });

  it("only these rows use the new fields", () => {
    expect(TABLE.filter((e) => e.requires || e.dropAtEnd || e.strikeOption).every((e) => e.name === "Punishing Momentum" || e.name === "Treasure Dive")).toBe(true);
    expect(TABLE.filter((e) => e.pathDamage).map((e) => e.name)).toEqual(["Shoving Shield Wall"]);
  });

  it.each([
    ["requires", (r) => ({ ...r, requires: [] })],
    ["requires", (r) => ({ ...r, requires: "Powerful Dive" })],
    ["requires", (r) => ({ ...r, requires: [{ type: "nonsense" }] })],
    ["requires", (r) => ({ ...r, requires: [{ type: "usedAbilityRecently", name: "Powerful Dive" }] })],
    ["requires", ({ strikeOption, ...r }) => ({ ...r, kind: "passive" })],
    ["dropAtEnd", (r) => ({ ...r, dropAtEnd: "yes" })],
    ["dropAtEnd", (r) => ({ ...r, mode: "stride" })],
    ["strikeOption", (r) => ({ ...r, strikeOption: { limb: "stinger", circumstanceBonus: 0 } })],
    ["strikeOption", (r) => ({ ...r, strikeOption: { limb: "", circumstanceBonus: 2 } })],
    ["strikeOption", (r) => ({ ...r, strikeOption: { limb: "stinger", circumstanceBonus: 1.5 } })],
    ["strikeOption", (r) => ({ ...r, strikeOption: "stinger" })],
  ])("rejects a malformed Punishing Momentum field (%s) and keeps the rest of the table", (field, mutate) => {
    rejects(mutate(momentum()[0]), field);
  });

  it.each([
    ["pathDamage.formula", { ...PATH, formula: "lots" }],
    ["pathDamage.type", { ...PATH, type: "" }],
    ["pathDamage.save", { ...PATH, save: "luck" }],
    ["pathDamage.dc", { ...PATH, dc: "x" }],
    ["pathDamage.dc", { ...PATH, dc: 0 }],
    ["pathDamage.carryOnFailure", { ...PATH, carryOnFailure: "yes" }],
    ["pathDamage", "5d6"],
  ])("rejects a malformed %s", (field, pathDamage) => {
    rejects({ ...wall(), pathDamage }, field);
  });

  it("rejects pathDamage on a passive row", () => {
    rejects({ ...wall(), kind: "passive" }, "pathDamage");
  });

  it("conditions stay required unless the row's pathDamage carries on failure", () => {
    rejects({ ...wall(), pathDamage: { ...PATH, carryOnFailure: false } }, "conditions");
    const { conditions, ...noConditions } = momentum()[0];
    rejects(noConditions, "conditions");
    expect(validateCarryTable(withRow({ ...wall(), conditions: ["grabbed"] })).problems).toEqual([]);
  });

  it("a pathDamage row is never a grab carry: carryAllowance ignores it", () => {
    const f = fixture.entries.find((x) => x.name === "Shoving Shield Wall");
    const out = carryAllowance({ actor: actorHolding(itemOf(f)), grabRecord: record, targetActor: targetOf("medium"), mode: "stride", table: TABLE });
    expect(out.carry).toBe(false);
    expect(out.reason).toBe("no matching carry ability");
  });

  it("a gated Punishing Momentum row carries only for its own action (`via`), never on a plain move", () => {
    const row = momentum()[0];
    const f = fixture.entries.find((x) => x.name === "Punishing Momentum" && descriptionHash(x.item.system.description.value) === row.descriptionHash);
    const args = { actor: actorHolding(itemOf(f)), grabRecord: record, targetActor: targetOf("medium"), mode: "fly", table: TABLE };
    expect(carryAllowance(args).carry).toBe(false);
    expect(carryAllowance({ ...args, via: row })).toMatchObject({ carry: true, speedFraction: 0.5 });
    expect(carryAllowance({ ...args, via: wall() }).carry).toBe(false);
  });
});

// #2213: Diabolic Impalement, the `athleticsCheck` impale trigger, on the real 8.7.2 text of both Diabolic Archdragon variants.
describe("the Diabolic Impalement row and the athleticsCheck trigger (#2213)", () => {
  const HASH = "1d00c48f8cde05";
  const HELD_BY = ["Diabolic Archdragon", "Diabolic Archdragon (Spellcaster)"];
  const rows = () => TABLE.filter((e) => e.name === "Diabolic Impalement");
  const row = () => structuredClone(rows()[0]);
  const problemsOf = (e) => validateCarryTable({ version: 1, entries: [e] }).problems;
  const FIXTURE = fixture.entries.filter((f) => f.name === "Diabolic Impalement");

  it("the shipped table validates and holds exactly one Diabolic Impalement row pinned to the real text for both dragons", () => {
    expect(problems).toEqual([]);
    expect(rows()).toHaveLength(1);
    const [e] = rows();
    expect(e.descriptionHash).toBe(HASH);
    expect(e.heldBy).toEqual(HELD_BY);
    expect(e).toMatchObject({ mode: "stride", kind: "action", speedFraction: 1, conditions: ["grabbed", "restrained"] });
    expect(e.impale).toEqual({
      trigger: "athleticsCheck", escapeDC: null, criticalRestrainedRounds: null,
      damage: { dice: "7d10", type: "piercing" }, endOfTurn: { dice: "2d10", type: "spirit" }, limbPattern: "claw",
    });
    expect(IMPALE_TRIGGERS).toContain("athleticsCheck");
  });

  it("the committed fixture is the real text of both variants and hashes to the row", () => {
    expect(FIXTURE).toHaveLength(1);
    expect(FIXTURE[0].actors).toEqual(HELD_BY);
    expect(descriptionHash(FIXTURE[0].item.system.description.value)).toBe(HASH);
    expect(carryEntries(actorHolding(itemOf(FIXTURE[0])), TABLE)).toEqual(rows());
  });

  const data = checkPf2eDataDir();
  it.skipIf(!data.ok)("the committed fixture equals the pf2e pack text of both Diabolic Archdragon variants (ids lWf5BxzYmc6TjBgi, ECwNEXwdhZnBQhmb)", () => {
    const dir = `${data.packsDir}/lost-omens-bestiary/draconic-codex/diabolic`;
    const ids = { "diabolic-archdragon": "lWf5BxzYmc6TjBgi", "diabolic-archdragon-spellcaster": "ECwNEXwdhZnBQhmb" };
    for (const [file, id] of Object.entries(ids)) {
      const actor = JSON.parse(readFileSync(`${dir}/${file}.json`, "utf8"));
      const item = actor.items.find((i) => i._id === id);
      expect(item.name).toBe("Diabolic Impalement");
      expect(item.system.actions.value).toBe(1);
      expect(descriptionHash(item.system.description.value)).toBe(HASH);
      expect(item.system.description.value).toBe(FIXTURE[0].item.system.description.value);
    }
  });

  it("a changed text disables the row (no entry for a drifted description)", () => {
    const drifted = { name: "Diabolic Impalement", system: { description: { value: FIXTURE[0].item.system.description.value.replace("7d10", "8d10") } } };
    expect(carryEntries(actorHolding(drifted), TABLE)).toEqual([]);
  });

  it("an athleticsCheck row without kind action is rejected", () => {
    const e = row();
    e.kind = "passive";
    expect(problemsOf(e).join("\n")).toMatch(/athleticsCheck needs kind action/);
  });

  for (const field of ["damage", "endOfTurn"]) {
    it(`a missing ${field} is rejected with a problem line`, () => {
      const e = row();
      delete e.impale[field];
      expect(problemsOf(e).join("\n")).toMatch(new RegExp(`impale\\.${field}`));
    });
    for (const bad of [{ dice: "seven", type: "piercing" }, { dice: "7d10" }, { dice: "7d10", type: "" }, "7d10", null]) {
      it(`a malformed ${field} ${JSON.stringify(bad)} is rejected`, () => {
        const e = row();
        e.impale[field] = bad;
        expect(problemsOf(e).join("\n")).toMatch(new RegExp(`impale\\.${field}`));
      });
    }
  }

  for (const bad of [undefined, "", 7]) {
    it(`a ${bad === undefined ? "missing" : "bad"} limbPattern (${JSON.stringify(bad)}) is rejected`, () => {
      const e = row();
      if (bad === undefined) delete e.impale.limbPattern;
      else e.impale.limbPattern = bad;
      expect(problemsOf(e).join("\n")).toMatch(/impale\.limbPattern/);
    });
  }

  it("damage, endOfTurn and limbPattern are only valid on the athleticsCheck trigger", () => {
    const strike = structuredClone(TABLE.find((e) => e.impale?.trigger === "strikeHit"));
    const action = structuredClone(TABLE.find((e) => e.impale?.trigger === "action"));
    for (const [e, field, value] of [
      [strike, "damage", { dice: "7d10", type: "piercing" }],
      [action, "endOfTurn", { dice: "2d10", type: "spirit" }],
      [action, "limbPattern", "claw"],
    ]) {
      e.impale[field] = value;
      expect(problemsOf(e).join("\n"), field).toMatch(new RegExp(`impale\\.${field} is only valid on an athleticsCheck trigger`));
    }
  });

  it("the existing Impaling Charge and Tail Impalement rows still validate", () => {
    const old = TABLE.filter((e) => e.impale && e.impale.trigger !== "athleticsCheck");
    expect(old.length).toBeGreaterThanOrEqual(4);
    for (const e of old) expect(problemsOf(e), e.name).toEqual([]);
  });

  it("the JSON schema accepts the new trigger and its three fields and rejects a stray field", () => {
    expect(validateSchema(raw), JSON.stringify(validateSchema.errors)).toBe(true);
    const bad = structuredClone(raw);
    bad.entries.find((e) => e.name === "Diabolic Impalement").impale.surprise = 1;
    expect(validateSchema(bad)).toBe(false);
  });
});

// #2217: Treasure Dive (Distracted Zaluraak and the Fortune Dragons): five reviewed rows with a `hoardDive` block.
describe("Treasure Dive rows and hoardDive validation (#2217)", () => {
  const dive = () => TABLE.filter((e) => e.name === "Treasure Dive");
  const HOARD = { type: "inMarker", slug: "hoard", adjacent: true };
  const HASHES = { "135e2c536c9600": 24, "19ab46efe817bf": 27, "051b342e047560": 33, "1920ee5359d0dd": 38, "0884d17751964d": 43 };
  const NAMES = [
    "Distracted Zaluraak",
    "Fortune Dragon (Young)", "Fortune Dragon (Young, Spellcaster)",
    "Fortune Dragon (Adult)", "Fortune Dragon (Adult, Spellcaster)",
    "Fortune Dragon (Ancient)", "Fortune Dragon (Ancient, Spellcaster)",
    "Fortune Archdragon", "Fortune Archdragon (Spellcaster)",
  ];
  const withRow = (row) => ({ ...raw, entries: [...raw.entries, { ...structuredClone(row), name: "Test Row" }] });
  const rejects = (row, field) => {
    const { entries, problems: probs } = validateCarryTable(withRow(row));
    expect(probs, JSON.stringify(row)).toHaveLength(1);
    expect(probs[0]).toContain(field);
    expect(entries).toHaveLength(TABLE.length);
  };

  it("the shipped table validates (runtime and schema) with five Treasure Dive rows, one per text, covering all nine stat blocks", () => {
    expect(problems).toEqual([]);
    expect(validateSchema(raw), JSON.stringify(validateSchema.errors)).toBe(true);
    expect(dive().map((e) => e.descriptionHash).sort()).toEqual(Object.keys(HASHES).sort());
    expect(dive().flatMap((e) => e.heldBy).sort()).toEqual([...NAMES].sort());
  });

  it("each row is a 2-action-shaped Stride action gated on the hoard marker, with its own Reflex DC and 10 / 20 ft pushes", () => {
    for (const row of dive()) {
      expect(row).toMatchObject({
        kind: "action", mode: "stride", speedFraction: 1, requires: [HOARD],
        hoardDive: { save: "reflex", dc: HASHES[row.descriptionHash], pushFeet: 10, criticalPushFeet: 20 },
      });
      expect(row.conditions).toBeUndefined();
    }
  });

  it("every row is backed by a fixture item whose text carries the row's own Reflex DC", () => {
    for (const row of dive()) {
      const f = fixture.entries.find((x) => x.name === "Treasure Dive" && descriptionHash(x.item.system.description.value) === row.descriptionHash);
      expect(f, row.descriptionHash).toBeTruthy();
      expect([...f.actors].sort()).toEqual([...row.heldBy].sort());
      const dcs = [...f.item.system.description.value.matchAll(/@Check\[reflex\|dc:(\d+)\]/g)].map((m) => Number(m[1]));
      expect(dcs).toEqual([row.hoardDive.dc]);
    }
  });

  const data = checkPf2eDataDir();
  const FILES = {
    "Distracted Zaluraak": "pfs-season-7-bestiary/7-07/distracted-zaluraak.json",
    "Fortune Dragon (Young)": "pathfinder-monster-core/fortune-dragon-young.json",
    "Fortune Dragon (Young, Spellcaster)": "pathfinder-monster-core/fortune-dragon-young-spellcaster.json",
    "Fortune Dragon (Adult)": "pathfinder-monster-core/fortune-dragon-adult.json",
    "Fortune Dragon (Adult, Spellcaster)": "pathfinder-monster-core/fortune-dragon-adult-spellcaster.json",
    "Fortune Dragon (Ancient)": "pathfinder-monster-core/fortune-dragon-ancient.json",
    "Fortune Dragon (Ancient, Spellcaster)": "pathfinder-monster-core/fortune-dragon-ancient-spellcaster.json",
    "Fortune Archdragon": "lost-omens-bestiary/draconic-codex/fortune/fortune-archdragon.json",
    "Fortune Archdragon (Spellcaster)": "lost-omens-bestiary/draconic-codex/fortune/fortune-archdragon-spellcaster.json",
  };
  it.skipIf(data.missing)("the real pack item of each of the nine stat blocks hashes to its row and its @Check DC equals the row's", () => {
    expect(data.ok, data.reason).toBe(true);
    for (const name of NAMES) {
      const actor = JSON.parse(readFileSync(join(data.packsDir, FILES[name]), "utf8"));
      expect(actor.name).toBe(name);
      const item = actor.items.find((i) => i.name === "Treasure Dive");
      const hash = descriptionHash(item.system.description.value);
      const row = dive().find((e) => e.descriptionHash === hash);
      expect(row, name).toBeTruthy();
      expect(row.heldBy, name).toContain(name);
      expect([...item.system.description.value.matchAll(/@Check\[reflex\|dc:(\d+)\]/g)].map((m) => Number(m[1])), name).toEqual([row.hoardDive.dc]);
    }
  });

  it("a hoardDive row is ignored by carryAllowance (no grab, gated by requires)", () => {
    const f = fixture.entries.find((x) => x.name === "Treasure Dive");
    const out = carryAllowance({ actor: actorHolding(itemOf(f)), grabRecord: record, targetActor: targetOf("medium"), mode: "stride", table: TABLE });
    expect(out.carry).toBe(false);
  });

  const ROW = () => dive()[0];
  it.each([
    ["hoardDive.save", { save: "luck" }],
    ["hoardDive.save", { save: undefined }],
    ["hoardDive.dc", { dc: "x" }],
    ["hoardDive.dc", { dc: 0 }],
    ["hoardDive.dc", { dc: 24.5 }],
    ["hoardDive.pushFeet", { pushFeet: 0 }],
    ["hoardDive.pushFeet", { pushFeet: "10" }],
    ["hoardDive.criticalPushFeet", { criticalPushFeet: -20 }],
    ["hoardDive.criticalPushFeet", { criticalPushFeet: undefined }],
  ])("rejects a malformed %s", (field, patch) => {
    rejects({ ...ROW(), hoardDive: { ...ROW().hoardDive, ...patch } }, field);
  });

  it("rejects hoardDive that is not an object, on a passive row, or together with pathDamage or impale", () => {
    rejects({ ...ROW(), hoardDive: "10" }, "hoardDive");
    rejects({ ...ROW(), kind: "passive", requires: undefined }, "hoardDive");
    rejects({ ...ROW(), pathDamage: { formula: "5d6", type: "bludgeoning", save: "fortitude", dc: 25, carryOnFailure: true } }, "hoardDive");
    rejects({ ...ROW(), conditions: ["grabbed"], impale: { trigger: "action", escapeDC: null, criticalRestrainedRounds: null } }, "hoardDive");
  });

  it("accepts the inMarker predicate in requires (the own-state vocabulary the carry gate evaluates) and rejects a malformed one", () => {
    expect(validateCarryTable(withRow(ROW())).problems).toEqual([]);
    for (const bad of [{ type: "inMarker" }, { type: "inMarker", slug: "Hoard Pile" }, { type: "inMarker", slug: "hoard", adjacent: "yes" }, { type: "inMarker", slug: "hoard", nearby: true }]) {
      const { problems: probs } = validateCarryTable(withRow({ ...ROW(), requires: [bad] }));
      expect(probs, JSON.stringify(bad)).toHaveLength(1);
      expect(probs[0]).toMatch(/requires\[0\].*inMarker/);
      expect(probs[0]).not.toContain("unknown predicate type");
    }
  });

  it("a row without a hoardDive block still needs its conditions (the grabless allowance is for hoardDive rows only)", () => {
    const { hoardDive, ...plain } = ROW();
    rejects(plain, "conditions");
  });

  it("existing rows still validate unchanged", () => {
    expect(TABLE.filter((e) => e.name !== "Treasure Dive")).toHaveLength(TABLE.length - 5);
    expect(TABLE.find((e) => e.name === "Shoving Shield Wall").pathDamage.dc).toBe(25);
  });
});
