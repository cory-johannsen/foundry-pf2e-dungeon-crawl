// tests/confused-never-ended-early.test.mjs
// #3245 guard: nothing in the module ends Confused early. Extract Memory (Nymolus) critical failure: "the creature can only
// roll to end this condition if it takes damage from the nymolus themself or if counteracted by an effect of at least 13th
// level or 7th rank". The real Confused condition lets a creature take a flat check DC 11 after damage to end it; the module
// NEVER automates that flat check: Confused is a plain 60-second timer (Extract Memory's failure and critical failure both set
// it), so a Confused creature already cannot end it early and the restriction already holds. Nothing to build.
//
// Step 1 search result (read-only, scripts/*.mjs at the time of writing): `grep -rniE confused scripts/*.mjs` finds the slug
// only in data and lists (the ability parser's condition vocabulary, the Slough Skin harmful-condition set, the condition
// uuid map, sound slots, the lampad/aura rows that APPLY Confused with a duration) and in comments. No script calls
// decreaseCondition / removeCondition / toggleCondition / toggleStatusEffect on "confused", and none makes a flat check DC 11
// on damage. The allowlist is therefore empty: there is no module-made early end, the 60-second expiry is the system's own
// effect duration, not a script call.
//
// If Confused's recovery flat check is ever automated, this restriction (Extract Memory's critical failure) needs a record
// then: add the record, then update this guard with a { file, reason } allowlist entry.
import { readdirSync, readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

const SCRIPTS = new URL("../scripts/", import.meta.url);
const REMOVERS = "decreaseCondition|removeCondition|toggleCondition|toggleStatusEffect|removeStatusEffect|unsetCondition";

/** { file, reason } entries: a script allowed to end Confused. Empty: nothing ends Confused early (#3245). */
export const ALLOWLIST = [];

/** Offending call: a remover whose first argument is the literal slug "confused" (any quote, optionally spread over lines). */
export const OFFENDING = new RegExp(`\\b(?:${REMOVERS})\\s*\\(\\s*(["'\`])confused\\1`);
/** Also offending: a remover on a condition fetched by that literal slug, e.g. getCondition("confused") -> delete. */
export const OFFENDING_DELETE = /getCondition\(\s*(["'`])confused\1\s*\)[^;\n]*\.(?:delete|update)\(/;
/** A flat check DC 11 tied to Confused: "flatCheck" / "flat check" and 11 and confused in one statement. */
export const OFFENDING_FLAT = /confused[^;\n]*flat[ _-]?check[^;\n]*\b11\b|flat[ _-]?check[^;\n]*\b11\b[^;\n]*confused/i;

const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:])\/\/.*$/gm, "$1");

/** The offending lines of `source` (comments stripped; a statement is joined across up to 3 lines). */
export function offendingLines(source) {
  const lines = stripComments(source).split("\n");
  const out = [];
  lines.forEach((_l, i) => {
    const joined = lines.slice(i, i + 3).join(" ");
    if (OFFENDING.test(joined) || OFFENDING_DELETE.test(joined) || OFFENDING_FLAT.test(joined)) {
      if (OFFENDING.test(lines[i]) || OFFENDING_DELETE.test(lines[i]) || OFFENDING_FLAT.test(lines[i]) || OFFENDING.test(joined.slice(0, lines[i].length + 40))) out.push(i + 1);
    }
  });
  return out;
}

describe("the guard is not vacuous (#3245)", () => {
  it("matches a synthetic early end of Confused, in every shape", () => {
    expect(offendingLines('await actor.decreaseCondition("confused");').length).toBe(1);
    expect(offendingLines("await actor.decreaseCondition('confused', { forceRemove: true });").length).toBe(1);
    expect(offendingLines("await actor.toggleStatusEffect(`confused`, { active: false });").length).toBe(1);
    expect(offendingLines('await removeCondition("confused")').length).toBe(1);
    expect(offendingLines('await actor.decreaseCondition(\n  "confused",\n  { forceRemove: true });').length).toBeGreaterThan(0);
    expect(offendingLines('await actor.getCondition("confused").delete();').length).toBe(1);
    expect(offendingLines('const ok = await flatCheck(11, { reason: "confused" });').length).toBe(1);
  });
  it("does not match applying Confused, other slugs, comments or a variable slug", () => {
    expect(offendingLines('await actor.increaseCondition("confused", { value: 1 });')).toEqual([]);
    expect(offendingLines('await actor.decreaseCondition("frightened");')).toEqual([]);
    expect(offendingLines('// await actor.decreaseCondition("confused");')).toEqual([]);
    expect(offendingLines('/* actor.decreaseCondition("confused") */')).toEqual([]);
    expect(offendingLines("await actor.decreaseCondition(slug);")).toEqual([]);
    expect(offendingLines('{ slug: "confused", durationSeconds: 60 }')).toEqual([]);
  });
});

describe("nothing in scripts/ ends Confused early (#3245)", () => {
  const files = readdirSync(SCRIPTS, { recursive: true }).filter((f) => String(f).endsWith(".mjs")).map(String).sort();
  it("scans the whole scripts tree", () => expect(files.length).toBeGreaterThan(100));
  it("no script removes or decreases Confused, or makes a flat check DC 11 for it, outside the allowlist", () => {
    const allowed = new Set(ALLOWLIST.map((a) => a.file));
    const hits = [];
    for (const f of files) {
      if (allowed.has(f)) continue;
      const lines = offendingLines(readFileSync(new URL(f, SCRIPTS), "utf8"));
      if (lines.length) hits.push(`${f}:${lines.join(",")}`);
    }
    expect(hits, "a script ends Confused early; see this file's header").toEqual([]);
  });
  it("every allowlist entry names an existing file and a reason", () => {
    for (const a of ALLOWLIST) {
      expect(files).toContain(a.file);
      expect(typeof a.reason === "string" && a.reason.length > 0).toBe(true);
    }
  });
});
