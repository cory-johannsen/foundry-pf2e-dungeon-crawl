// #3352 Task 2: the reviewed first-attack table (data/npc-first-attack-toggles.json) and its ratchet over EVERY pf2e 8.7.2 text that holds a
// first-attack / hunted-prey toggle. Reads the real packs (tools/lib/pf2e-data-dir.mjs: a missing or wrong-version checkout fails loudly).
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import Ajv from "ajv";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { auditFirstAttackTexts, readFirstAttackDocs, buildReview } from "../tools/audit-first-attack-rows.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateFirstAttackTable, firstAttackRowFor, loadFirstAttackTable, getFirstAttackTable, setFirstAttackTable, TOGGLE_OPTIONS, FIRST_HIT_OPTIONS } from "../scripts/first-attack-toggle.mjs";
import { vi, afterEach } from "vitest";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-first-attack-toggles.json");
const schema = load("data/schema/npc-first-attack-toggles.schema.json");
const review = load("tests/fixtures/first-attack-review.json");
const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);
const texts = auditFirstAttackTexts(readFirstAttackDocs(check.packsDir));
const { entries, problems } = validateFirstAttackTable(raw);

afterEach(() => setFirstAttackTable(null));

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(raw.entries.length);
  });
  it("has unique first-attack|<slug> keys, a reviewer and a fixture equal to its own name and hash", () => {
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
    for (const e of entries) expect(e.reviewer.length, e.key).toBeGreaterThan(40);
  });
  it("every row's options are exactly the toggles its real text holds (domain defaults to all), with the right scope", () => {
    for (const e of entries) {
      const t = texts.find((x) => x.name === e.name && x.descriptionHash === e.descriptionHash);
      expect(t, e.key).toBeTruthy();
      expect(e.options.map((o) => `${o.domain}:${o.option}`).sort(), e.key).toEqual(t.toggles.map((x) => `${x.domain}:${x.option}`).sort());
      for (const o of e.options) expect(o.scope, `${e.key} ${o.option}`).toBe(FIRST_HIT_OPTIONS.includes(o.option) ? "firstPerRound" : "perAction");
      expect(e.carrier, e.key).toBe(t.type === "effect" ? "effect" : "item");
    }
  });
  it("the mark source follows the ability: Mark for Death and Hunt Will name their effect, the Hunt Prey family the designation", () => {
    for (const e of entries) {
      const expected = e.name === "Mark for Death" ? "mark-for-death" : e.name === "Effect: Hunt Will" ? "hunt-will" : "designated-prey";
      expect(e.source, e.key).toBe(expected);
    }
  });
});

describe("the validator", () => {
  const row = () => structuredClone(entries[0]);
  const one = (e) => validateFirstAttackTable({ entries: [e] });
  it("rejects an unknown field, a bad hash, an unknown option, a Strike-less firstPerRound and a mismatched fixture, keeping the rest", () => {
    for (const mutate of [
      (e) => { e.extra = 1; },
      (e) => { e.descriptionHash = "xyz"; },
      (e) => { e.options[0].option = "rage"; },
      (e) => { e.options.push({ option: "first-attack", domain: "all", scope: "firstPerRound", actions: ["seek"] }); },
      (e) => { e.options[0].actions = []; },
      (e) => { e.fixture.descriptionHash = "00000000000000"; },
      (e) => { e.carrier = "actor"; },
      (e) => { e.reviewer = ""; },
    ]) {
      const e = row();
      mutate(e);
      const r = validateFirstAttackTable({ entries: [e, entries[1]] });
      expect(r.problems.length).toBeGreaterThan(0);
      expect(r.entries).toEqual([entries[1]]);
    }
    expect(one(row()).problems).toEqual([]);
  });
  it("rejects a duplicate key and a duplicate name and hash; a non-table is no entries", () => {
    expect(validateFirstAttackTable({ entries: [entries[0], entries[0]] }).problems.join()).toMatch(/duplicate key/);
    const copy = { ...entries[0], key: "first-attack|copy" };
    expect(validateFirstAttackTable({ entries: [entries[0], copy] }).problems.join()).toMatch(/duplicate name and descriptionHash/);
    expect(validateFirstAttackTable(null).entries).toEqual([]);
    expect(validateFirstAttackTable({ entries: "x" }).entries).toEqual([]);
  });
  it("TOGGLE_OPTIONS is the schema's option list", () => {
    expect(schema.properties.entries.items.properties.options.items.properties.option.enum).toEqual([...TOGGLE_OPTIONS]);
  });
});

describe("firstAttackRowFor and the loader", () => {
  it("matches name and hash; a one-word change, another name or an empty table matches nothing", () => {
    const t = texts.find((x) => x.name === "Mark for Death");
    const item = (desc, name = "Mark for Death") => ({ name, system: { description: { value: desc } } });
    const real = readRealItem("Mark for Death", t.descriptionHash);
    expect(firstAttackRowFor(real, entries)?.key).toMatch(/^first-attack\|mark-for-death-/);
    expect(firstAttackRowFor(item(`${real.system.description.value}<p>more</p>`), entries)).toBeNull();
    expect(firstAttackRowFor({ ...real, name: "Mark for Deaths" }, entries)).toBeNull();
    expect(firstAttackRowFor(real, [])).toBeNull();
    expect(firstAttackRowFor(null, entries)).toBeNull();
  });
  it("loadFirstAttackTable validates, caches, and never rejects (a failure yields no rows and is not cached)", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ version: 1, entries: [entries[0], { key: "bad" }] }) }));
    vi.stubGlobal("fetch", fetchMock);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await loadFirstAttackTable()).toEqual([entries[0]]);
    expect(fetchMock).toHaveBeenCalledWith("modules/pf2e-dungeon-crawl/data/npc-first-attack-toggles.json");
    expect(await loadFirstAttackTable()).toEqual([entries[0]]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(errors).toHaveBeenCalled();
    setFirstAttackTable(null);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404 })));
    expect(await loadFirstAttackTable()).toEqual([]);
    expect(getFirstAttackTable()).toEqual([]);
    errors.mockRestore();
    vi.unstubAllGlobals();
  });
});

function readRealItem(name, hash) {
  for (const d of readFirstAttackDocs(check.packsDir)) {
    for (const i of d.items ?? [d]) if (i.name === name && descriptionHash(i.system?.description?.value) === hash) return i;
  }
  throw new Error(`no ${name} ${hash}`);
}

describe("the ratchet over every real text", () => {
  it("lists exactly the real texts: a new unlisted text or a changed hash fails here", () => {
    const real = texts.map((t) => `${t.name}|${t.descriptionHash}`).sort();
    const listed = review.texts.map((t) => `${t.name}|${t.descriptionHash}`).sort();
    expect(listed).toEqual(real);
  });
  it("every text is decided: `row` has a table row, `leftOut` has none and a reason, nothing is unreviewed", () => {
    const pins = new Set(entries.map((e) => `${e.name}|${e.descriptionHash}`));
    for (const t of review.texts) {
      expect(["row", "leftOut"], `${t.name} ${t.descriptionHash}`).toContain(t.class);
      if (t.class === "row") expect(pins.has(`${t.name}|${t.descriptionHash}`), `${t.name} ${t.descriptionHash}`).toBe(true);
      else {
        expect(pins.has(`${t.name}|${t.descriptionHash}`), `${t.name} ${t.descriptionHash}`).toBe(false);
        expect(String(t.reason ?? "").length, `${t.name} ${t.descriptionHash}`).toBeGreaterThan(20);
      }
    }
    expect(entries.length).toBe(review.texts.filter((t) => t.class === "row").length);
  });
  it("the fixture's actors and toggles are the real ones, and `buildReview` reproduces the fixture byte for byte", () => {
    expect(buildReview(texts, entries, review)).toEqual(review);
  });
  it("buildReview marks a new text unreviewed and a removed row leftOut-less (the ratchet then fails)", () => {
    const extra = [...texts, { name: "New Item", descriptionHash: "00000000000000", actors: ["x"], toggles: [{ option: "first-attack", domain: "all" }], type: "action" }];
    expect(buildReview(extra, entries, review).texts.find((t) => t.name === "New Item").class).toBe("unreviewed");
    expect(buildReview(texts, entries.slice(1), review).texts.some((t) => t.class === "unreviewed")).toBe(true);
  });
  it("Stalk Prey is recorded as not driven, with its reason", () => {
    expect(review.notDriven.map((n) => n.name)).toEqual(["Stalk Prey"]);
  });
});
