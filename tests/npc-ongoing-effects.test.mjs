import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateOngoingTable, ongoingEntryFor, ongoingOffered, stackStep, decayStep, extendStep, saveDue, setOngoingTable, getOngoingTable, OFFERED_GROUPS } from "../scripts/npc-ongoing-effects.mjs";
import { parseSaveAbility } from "../scripts/npc-ability-parse.mjs";
import { SOURCES, HELD, heldItem, packItem, ongoingItem, baseRecord } from "./helpers/ongoing-fixture.mjs";

// #2381: the reviewed ongoing-effect table (groups A to C), pinned per text by descriptionHash against the real pf2e 8.7.2 items, and
// the pure record maths (stack, decay, extend, due save).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = () => load("data/npc-ongoing-effects.json");
const schema = load("data/schema/npc-ongoing-effects.schema.json");
const { entries, problems } = validateOngoingTable(raw());
const byKeyPart = (id) => entries.find((e) => e.descriptionHash === SOURCES[id][2] && e.name === SOURCES[id][1]);

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator with every row", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw()), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(Object.keys(SOURCES).length);
    for (const e of entries) expect(e.key).toMatch(/^ongoing\|[a-z0-9-]+\|[a-z0-9-]+-[0-9a-f]{4}$/);
  });

  it.each(Object.keys(SOURCES))("%s: the row pins the real pack text, DC, cost and frequency", (id) => {
    const item = packItem(id);
    const entry = byKeyPart(id);
    expect(entry, `a row for ${id}`).toBeTruthy();
    expect(descriptionHash(item.system.description.value)).toBe(entry.descriptionHash);
    const dc = Number(/dc:(\d+)/.exec(item.system.description.value)[1]);
    expect(entry.save).toEqual({ stat: "will", dc });
    expect(entry.cost).toBe(item.system.actions.value);
    const freq = item.system.frequency;
    expect(entry.frequency?.max ?? null).toBe(freq?.max ?? null);
    expect(entry.frequency?.per ?? null).toBe(freq?.per ?? null);
    expect(entry.fixture).toEqual({ name: entry.name, cost: entry.cost, descriptionHash: entry.descriptionHash });
    // the curse record exists exactly for the texts that carry the curse trait
    expect(entry.curse !== null).toBe(item.system.traits.value.includes("curse"));
  });

  it("matches the plan's hash table: only the two automatic All Becomes Flame texts are held out; the Ravener, Bittersweet Sister and Elite Grig texts are rows", () => {
    const hashes = new Set(entries.map((e) => e.descriptionHash));
    for (const held of ["146615f1ebc86e", "19842814db9124"]) expect(hashes.has(held)).toBe(false);
    for (const extra of ["10edc07c406c0d", "1808787cab890d", "1c5e908334db63"]) expect(hashes.has(extra)).toBe(true);
    expect(JSON.parse(readFileSync(new URL("../data/npc-ongoing-effects.json", import.meta.url), "utf8")).note).toMatch(/Only the Cinder Archdragon and Cinder Dragon \(Ancient\) All Becomes Flame texts are held out/);
  });

  it("the Ravener's All Becomes Flame: Will DC 42 at 60 feet, curse of 1 round / 1 hour / 1 day, 24-hour immunity whatever the result, not suppressible by the free action, the conversion and the Will DC 42 (44) suppression stated as notes", () => {
    const e = byKeyPart("ravener");
    expect(e.shape).toEqual({ type: "single", rangeFeet: 60 });
    expect(e.curse).toEqual({ suppressible: false });
    expect(e.degrees.criticalSuccess).toMatchObject({ none: true, immuneSeconds: 86400 });
    expect(e.degrees.success).toMatchObject({ none: false, conditions: [], immuneSeconds: 86400, recordSeconds: 6 });
    expect(e.degrees.failure).toMatchObject({ immuneSeconds: 86400, recordSeconds: 3600 });
    expect(e.degrees.criticalFailure).toMatchObject({ immuneSeconds: 86400, recordSeconds: 86400 });
    const notes = e.gmNotes.join(" ");
    expect(notes).toMatch(/spells.*fire trait.*magical items/i);
    expect(notes).toMatch(/Will DC 42 save \(DC 44 on a critical failure\).*until the end of its turn/i);
    expect(notes).toMatch(/free-action suppression/i);
  });

  it("the Archdragon and Cinder Dragon (Ancient) All Becomes Flame texts are not matched or offered by this table and still parse as an automatic damageTypeCurse", () => {
    for (const id of Object.keys(HELD)) {
      const item = heldItem(id);
      expect(descriptionHash(item.system.description.value), id).toBe(HELD[id][2]);
      expect(entries.some((e) => e.descriptionHash === HELD[id][2]), id).toBe(false);
      expect(ongoingOffered(item, entries), id).toBeNull();
      const parsed = parseSaveAbility({ ...item, name: item.name });
      expect(parsed, id).toBeTruthy();
      for (const k of ["success", "failure", "criticalFailure"]) expect(parsed.degrees[k].effects[0], `${id} ${k}`).toMatchObject({ kind: "damageTypeCurse", to: "fire" });
    }
  });

  it("states each degree's numbers as the text does", () => {
    const d = (id) => byKeyPart(id).degrees;
    expect(d("braincloud").failure.conditions).toEqual([{ slug: "stupefied", value: 2, durationSeconds: null }]);
    expect(byKeyPart("braincloud").repeat).toEqual({ everySeconds: 86400 });
    expect(byKeyPart("dancers").repeat).toEqual({ everySeconds: 3600 });
    expect(d("dancers").failure.conditions.map((c) => [c.slug, c.value])).toEqual([["clumsy", 1], ["stupefied", 1]]);
    expect(d("dancers").failure.immuneSeconds).toBe(86400);
    expect(d("dancers").success.immuneSeconds).toBeNull(); // the text gives the immunity after a failure only
    expect(d("prediction-hag").criticalFailure.conditions[0].value).toBe(3);
    for (const k of ["criticalSuccess", "success", "failure", "criticalFailure"]) expect(d("prediction-hag")[k].immuneSeconds).toBe(86400);
    expect(d("vanth").success.conditions[0]).toEqual({ slug: "stupefied", value: 1, durationSeconds: 60 });
    expect(d("vanth").failure.conditions[0]).toEqual({ slug: "stupefied", value: 2, durationSeconds: 3600 });
    expect(d("vanth").criticalFailure.conditions[0]).toEqual({ slug: "stupefied", value: 2, durationSeconds: null });
    expect(byKeyPart("vanth").dyingRaise).toEqual({ slug: "stupefied", max: 4 });
    expect(d("vanth-warrior").success.conditions[0].value).toBe(2);
    expect(d("vanth-warrior").failure.conditions[0].value).toBe(3);
    expect(byKeyPart("vanth-warrior").dyingRaise.max).toBe(6);
    expect(d("isolating").failure.recordSeconds).toBe(60);
    expect(d("isolating").criticalFailure.recordSeconds).toBeNull();
    expect(d("critique").failure.penalties[0]).toMatchObject({ selectors: ["attack-roll"], type: "circumstance", value: -1, durationSeconds: 60 });
    expect(d("critique").criticalFailure.penalties[0].value).toBe(-2);
    expect(d("critique").criticalSuccess.immuneSeconds).toBe(3600);
    expect(d("wrath").failure.conditions[0]).toEqual({ slug: "slowed", value: 1, durationSeconds: null });
    expect(byKeyPart("lamia").stack).toEqual({ onFailure: 1, onCriticalFailure: 1, max: 4, decayEverySeconds: 86400 });
    expect(byKeyPart("ishti").stack).toEqual({ onFailure: 1, onCriticalFailure: 2, max: 4, decayEverySeconds: 86400 });
    expect(d("ishti").criticalFailure.conditions[0].value).toBe(2);
    expect(d("matriarch").failure.conditions[0].value).toBe(2);
    expect(d("matriarch").criticalFailure.conditions[0].value).toBe(4);
    expect(byKeyPart("beckoning-27").extend).toEqual({ rounds: 1 });
    expect(byKeyPart("beckoning-27").excludeTraits).toEqual(["fey"]);
    expect(byKeyPart("beckoning-29").save.dc).toBe(29);
    expect(d("fiddle").success.immuneSeconds).toBe(600);
    expect(byKeyPart("fiddle-elite").save.dc).toBe(20);
  });

  it.each([
    ["an unknown field", (e) => { e.extra = 1; }],
    ["a bad hash", (e) => { e.descriptionHash = "xyz"; }],
    ["a wrong cost", (e) => { e.cost = 0; }],
    ["a missing degree", (e) => { delete e.degrees.success; }],
    ["a bad group", (e) => { e.group = "D"; }],
    ["a fixture that disagrees", (e) => { e.fixture.cost = 3; }],
    ["no reviewer", (e) => { delete e.reviewer; }],
    ["a non-will save", (e) => { e.save.stat = "fortitude"; }],
  ])("drops an entry with %s and keeps the rest", (_label, mutate) => {
    const t = raw();
    mutate(t.entries[0]);
    const r = validateOngoingTable(t);
    expect(r.entries).toHaveLength(t.entries.length - 1);
    expect(r.problems.length).toBeGreaterThan(0);
  });

  it("every hitting degree of a record-keeping row states its record's duration", () => {
    for (const e of entries.filter((x) => x.repeat || x.stack || x.dyingRaise || x.curse || x.extend || x.effectUuid))
      for (const d of Object.values(e.degrees)) if (!d.none) expect(d.recordSeconds, e.key).not.toBeUndefined();
    const t = raw();
    const braincloud = t.entries.find((e) => e.name === "Braincloud");
    delete braincloud.degrees.failure.recordSeconds;
    expect(validateOngoingTable(t).entries).toHaveLength(entries.length - 1);
  });

  it("drops a duplicate key and rejects a non-table", () => {
    const t = raw();
    t.entries.push(structuredClone(t.entries[0]));
    expect(validateOngoingTable(t).entries).toHaveLength(entries.length);
    expect(validateOngoingTable(null).problems).toHaveLength(1);
    expect(validateOngoingTable({ entries: "x" }).entries).toEqual([]);
  });

  it("offers groups A and B first; group C waits for its own task", () => {
    expect(OFFERED_GROUPS).toEqual(["A", "B"]);
  });
});

describe("the matcher", () => {
  it.each([[false], [true]])("matches each real item (live shape %s) to its own row and to no other", (live) => {
    for (const id of Object.keys(SOURCES)) {
      const hit = ongoingEntryFor(ongoingItem(id, { live }), entries);
      expect(hit?.descriptionHash, id).toBe(SOURCES[id][2]);
    }
  });

  it("a changed text drops only that text's row", () => {
    const changed = ongoingItem("vanth");
    changed.system.description.value += "<p>Extra.</p>";
    expect(ongoingEntryFor(changed, entries)).toBeNull();
    expect(ongoingEntryFor(ongoingItem("vanth-warrior"), entries)?.descriptionHash).toBe(SOURCES["vanth-warrior"][2]);
  });

  it("two rows with one name keep their own hash (Vanth and the Warrior, the two Fiddles)", () => {
    expect(ongoingEntryFor(ongoingItem("vanth"), entries).save.dc).toBe(25);
    expect(ongoingEntryFor(ongoingItem("vanth-warrior"), entries).save.dc).toBe(34);
    expect(ongoingEntryFor(ongoingItem("fiddle-elite"), entries).save.dc).toBe(20);
  });

  it.each([[false], [true]])("ongoingOffered answers only for the groups whose executor exists (live shape %s)", (live) => {
    for (const id of ["braincloud", "vanth", "lamia", "wrath"]) expect(ongoingOffered(ongoingItem(id, { live }), entries)?.group, id).toMatch(/^[AB]$/);
    for (const id of ["beckoning-27", "trill", "fiddle", "fiddle-elite"]) expect(ongoingOffered(ongoingItem(id, { live }), entries), id).toBeNull();
  });

  it("a renamed item, a null item and an empty table match nothing", () => {
    const renamed = ongoingItem("lamia");
    renamed.name = "Lamia's Caresses";
    expect(ongoingEntryFor(renamed, entries)).toBeNull();
    expect(ongoingEntryFor(null, entries)).toBeNull();
    expect(ongoingEntryFor(ongoingItem("lamia"), [])).toBeNull();
  });

  it("reads the cached table when none is passed", () => {
    setOngoingTable(entries);
    expect(getOngoingTable()).toHaveLength(entries.length);
    expect(ongoingEntryFor(ongoingItem("braincloud"))?.name).toBe("Braincloud");
    setOngoingTable(null);
    expect(getOngoingTable()).toEqual([]);
  });
});

describe("stackStep", () => {
  const lamia = () => byKeyPart("lamia");
  const ishti = () => byKeyPart("ishti");
  const matriarch = () => byKeyPart("matriarch");
  const run = (entry, start, degrees) => {
    let rec = baseRecord({ grants: [{ slug: "stupefied", value: start }], maxValue: entry.stack.max });
    const out = [];
    for (const degree of degrees) {
      const r = stackStep(rec, degree, entry);
      out.push([r.value, r.changed]);
      rec = { ...rec, grants: [{ slug: "stupefied", value: r.value }] };
    }
    return out;
  };
  it("the Lamia rises by 1 per failure to 4 and stops", () => {
    expect(run(lamia(), 1, ["failure", "failure", "failure", "failure", "criticalFailure"])).toEqual([[2, true], [3, true], [4, true], [4, false], [4, false]]);
  });
  it("Ishti rises by 2 on a critical failure, capped at 4", () => {
    expect(run(ishti(), 1, ["criticalFailure", "failure"])).toEqual([[3, true], [4, true]]);
    expect(run(ishti(), 3, ["criticalFailure"])).toEqual([[4, true]]);
    expect(run(ishti(), 4, ["criticalFailure"])).toEqual([[4, false]]);
  });
  it("the Matriarch starts at 2 or 4 and rises by 1 or 2", () => {
    expect(run(matriarch(), 2, ["failure", "criticalFailure"])).toEqual([[3, true], [4, true]]);
  });
  it("a success or critical success changes nothing", () => {
    expect(run(lamia(), 2, ["success", "criticalSuccess"])).toEqual([[2, false], [2, false]]);
  });
  it("a record with no grant starts nothing", () => {
    expect(stackStep(baseRecord({ grants: [] }), "failure", lamia())).toEqual({ value: 0, changed: false });
  });
});

describe("decayStep", () => {
  const DAY = 86400;
  const rec = (value, nextAt) => baseRecord({ grants: [{ slug: "stupefied", value }], decay: { everySeconds: DAY, nextAt } });
  it("does nothing before the step", () => {
    expect(decayStep(rec(3, 1000 + DAY), 1000 + DAY - 1)).toEqual({ value: 3, nextAt: 1000 + DAY, ended: false });
  });
  it("reduces by 1 at each 86400-second step, never below 0, ending at 0", () => {
    expect(decayStep(rec(3, 1000 + DAY), 1000 + DAY)).toEqual({ value: 2, nextAt: 1000 + 2 * DAY, ended: false });
    expect(decayStep(rec(3, 1000 + DAY), 1000 + 2 * DAY + 5)).toEqual({ value: 1, nextAt: 1000 + 3 * DAY, ended: false });
    expect(decayStep(rec(2, 1000 + DAY), 1000 + 9 * DAY)).toEqual({ value: 0, nextAt: 1000 + 10 * DAY, ended: true });
    expect(decayStep(rec(1, 1000 + DAY), 1000 + DAY)).toMatchObject({ value: 0, ended: true });
  });
  it("a record without decay does not decay", () => {
    expect(decayStep(baseRecord({ decay: null }), 9e9)).toEqual({ value: 1, nextAt: null, ended: false });
  });
});

describe("extendStep and saveDue", () => {
  it("extends the expiry by the entry's rounds and counts them", () => {
    const e = { extend: { rounds: 1 } };
    const r = extendStep(baseRecord({ expiresAt: 1006, extendRounds: 0 }), e);
    expect(r.expiresAt).toBe(1012);
    expect(r.extendRounds).toBe(1);
    expect(extendStep(r, e).expiresAt).toBe(1018);
  });
  it("leaves an unlimited record and an entry without extension unchanged", () => {
    expect(extendStep(baseRecord({ expiresAt: null }), { extend: { rounds: 1 } }).expiresAt).toBeNull();
    expect(extendStep(baseRecord({ expiresAt: 1006 }), { extend: null }).expiresAt).toBe(1006);
  });
  it("a save is due only at or after nextSaveAt", () => {
    expect(saveDue(baseRecord({ nextSaveAt: 5000 }), 4999)).toBe(false);
    expect(saveDue(baseRecord({ nextSaveAt: 5000 }), 5000)).toBe(true);
    expect(saveDue(baseRecord({ nextSaveAt: 5000 }), 9000)).toBe(true);
    expect(saveDue(baseRecord({ nextSaveAt: null }), 9000)).toBe(false);
    expect(saveDue(null, 9000)).toBe(false);
  });
});
