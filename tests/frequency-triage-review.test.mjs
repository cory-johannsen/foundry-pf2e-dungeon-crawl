import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { CHOICE_EFFECT_ALLOWLIST } from "../scripts/feat-effect-choices.mjs";
import { FEAT_ACTION_OVERRIDES } from "../scripts/feat-action-overrides.mjs";
import { CHARACTER_REACTION_OVERRIDES } from "../scripts/character-reaction-overrides.mjs";

// #4039: the frequency triage ratchet. Twelve feats whose pack text has a prose frequency but no `system.frequency` are reviewed in
// tests/fixtures/frequency-triage-review.json: category (b) is a real once-per-day feat that needs `oncePerDay` on its allow-list entry the day it
// gets an offering route; category (c) is a false positive. The test fails when a quoted phrase leaves the pack text, a row lacks a category or a
// reason, or a (b) feat gains a route (allow-list key, either override Map key) without `oncePerDay`. A (c) feat gaining a route does not fail.
const FIXTURE = () => JSON.parse(readFileSync(new URL("./fixtures/frequency-triage-review.json", import.meta.url), "utf8")).rows;
const PACK = checkPf2eDataDir().ok;
const strip = (html) => String(html ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
// The pack item carries no slug field: the file name is the slug, and `system.frequency` is absent (not null) on these items.
const packItem = (row) => JSON.parse(readFileSync(`${resolvePf2eDataDir().packsDir}/feats/${row.pack}`, "utf8"));

/** Row problems: category, reason, and the quoted phrase still in `textOf(row)` (the stripped pack text, null when the slug is not in the pack). */
function rowProblems(rows, textOf) {
  const p = [];
  const seen = new Set();
  for (const r of rows) {
    if (seen.has(r.slug)) p.push(`${r.slug}: duplicate row`);
    seen.add(r.slug);
    if (!["b", "c"].includes(r.category)) p.push(`${r.slug}: unknown category ${r.category}`);
    if (!(typeof r.reason === "string" && r.reason.trim())) p.push(`${r.slug}: no reason`);
    const text = textOf(r);
    if (text == null) p.push(`${r.slug}: not in the pack`);
    else if (!(typeof r.phrase === "string" && r.phrase && text.includes(r.phrase))) p.push(`${r.slug}: the quoted phrase is no longer in the pack text`);
  }
  return p;
}

/** A (b) slug in an offering table without `oncePerDay`. `allow` is the plain-object allow-list; `maps` are the override Maps. */
function routeProblems(rows, { allow, maps }) {
  const p = [];
  for (const r of rows.filter((x) => x.category === "b")) {
    const entry = allow[r.slug];
    if (entry && entry.oncePerDay !== true) p.push(`${r.slug}: in the choice allow-list without oncePerDay`);
    maps.forEach((m, i) => { if (m.has(r.slug)) p.push(`${r.slug}: in override table ${i} (a route with no oncePerDay marker)`); });
  }
  return p;
}

const TABLES = () => ({ allow: CHOICE_EFFECT_ALLOWLIST, maps: [FEAT_ACTION_OVERRIDES, CHARACTER_REACTION_OVERRIDES] });
const row = (o = {}) => ({ slug: "x-feat", name: "X Feat", category: "b", phrase: "once per day", reason: "why", pack: "x.json", ...o });

describe("the frequency triage review (#4039): table shapes", () => {
  it("the allow-list is a plain object keyed by slug and the overrides are Maps", () => {
    expect(Object.getPrototypeOf(CHOICE_EFFECT_ALLOWLIST)).toBe(Object.prototype);
    expect(FEAT_ACTION_OVERRIDES).toBeInstanceOf(Map);
    expect(CHARACTER_REACTION_OVERRIDES).toBeInstanceOf(Map);
  });
});

describe("the frequency triage review (#4039): the checks, on live-shaped tables", () => {
  const text = () => "You can do it once per day.";
  it("a clean row passes", () => {
    expect(rowProblems([row()], text)).toEqual([]);
    expect(routeProblems([row()], { allow: { "ghost-strike": { oncePerDay: true } }, maps: [new Map(), new Map()] })).toEqual([]);
  });
  it("an unknown category fails", () => expect(rowProblems([row({ category: "a" })], text).join()).toMatch(/unknown category/));
  it("a missing reason fails", () => {
    expect(rowProblems([row({ reason: "" })], text).join()).toMatch(/no reason/);
    expect(rowProblems([row({ reason: undefined })], text).join()).toMatch(/no reason/);
  });
  it("a phrase not in the text fails", () => expect(rowProblems([row({ phrase: "twice a week" })], text).join()).toMatch(/no longer in the pack text/));
  it("a slug missing from the pack fails", () => expect(rowProblems([row()], () => null).join()).toMatch(/not in the pack/));
  it("a (b) slug added to a copy of the allow-list without oncePerDay fails; with oncePerDay passes", () => {
    const maps = [new Map(), new Map()];
    const bare = { ...CHOICE_EFFECT_ALLOWLIST, "x-feat": Object.freeze({ allowDays: false, note: "n" }) };
    expect(routeProblems([row()], { allow: bare, maps }).join()).toMatch(/x-feat: in the choice allow-list without oncePerDay/);
    const marked = { ...CHOICE_EFFECT_ALLOWLIST, "x-feat": Object.freeze({ allowDays: false, note: "n", oncePerDay: true }) };
    expect(routeProblems([row()], { allow: marked, maps })).toEqual([]);
  });
  it("a (b) slug in either override Map fails", () => {
    const base = { allow: {}, maps: [new Map(), new Map()] };
    expect(routeProblems([row()], { ...base, maps: [new Map([["x-feat", {}]]), new Map()] }).join()).toMatch(/override table 0/);
    expect(routeProblems([row()], { ...base, maps: [new Map(), new Map([["x-feat", {}]])] }).join()).toMatch(/override table 1/);
  });
  it("a (c) slug gaining a route does not fail", () => {
    const c = row({ category: "c" });
    expect(routeProblems([c], { allow: { "x-feat": { allowDays: false } }, maps: [new Map([["x-feat", {}]]), new Map([["x-feat", {}]])] })).toEqual([]);
  });
});

describe("the frequency triage fixture (#4039)", () => {
  it("has twelve rows, six (b) and six (c)", () => {
    const rows = FIXTURE();
    expect(rows).toHaveLength(12);
    expect(rows.filter((r) => r.category === "b")).toHaveLength(6);
    expect(rows.filter((r) => r.category === "c")).toHaveLength(6);
  });
  it("every row has a category and a reason", () => expect(rowProblems(FIXTURE(), () => "")
    .filter((m) => /category|reason|duplicate/.test(m))).toEqual([]));
  it("no (b) slug is in an offering table without oncePerDay", () => expect(routeProblems(FIXTURE(), TABLES())).toEqual([]));
  it("the troop-leader feats stay category (c)", () => {
    for (const s of ["improvise-strategy", "seasoned-command"]) expect(FIXTURE().find((r) => r.slug === s)?.category).toBe("c");
  });

  describe.skipIf(!PACK)("against the pack text", () => {
    it("every quoted phrase is still in the stripped pack text, and the item has no frequency", () => {
      const rows = FIXTURE();
      expect(rowProblems(rows, (r) => strip(packItem(r).system?.description?.value))).toEqual([]);
      for (const r of rows) expect(packItem(r).system?.frequency ?? null, r.slug).toBeNull();
      for (const r of rows) expect(r.pack.endsWith(`/${r.slug}.json`), `${r.slug}: the pack file name is the slug`).toBe(true);
    });
  });
});
