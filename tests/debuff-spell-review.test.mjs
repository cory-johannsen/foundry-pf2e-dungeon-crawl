import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { isDebuffSpellInScope } from "../scripts/combat-primitives.mjs";
import { parseConditionsByOutcome } from "../scripts/agent-candidates.mjs";
import { getSpellNeverOffered, setSpellNeverOffered } from "../scripts/spell-never-offered.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { packSpellsByName } from "./helpers/debuff-spell-row-expectations.mjs";

// #3924: the ratchet. Every spell the NPC caster scope check accepts (isDebuffSpellInScope, pf2e 8.7.2 pack) is reviewed in
// tests/fixtures/debuff-spell-review.json as `parses` (its labelled condition tags carry every degree that names a condition or a duration), `row`
// (data/spell-degree-rows.json) or `never offered` (data/spell-never-offered.json). It fails on a new unreviewed pack spell, a `parses` spell with an
// empty degree, and a row / never-offered hash that no longer matches the pack.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const FIXTURE = () => load("tests/fixtures/debuff-spell-review.json").spells;
const ROWS = () => load("data/spell-degree-rows.json").entries;
const NEVER = () => load("data/spell-never-offered.json").entries;
const PACK = checkPf2eDataDir().ok;

// A Failure / Critical Failure paragraph for which parseConditionsByOutcome returns nothing while its text names a condition or a duration.
const CONDS = "blinded|clumsy|confused|controlled|dazzled|deafened|doomed|drained|dying|enfeebled|fascinated|fatigued|fleeing|frightened|grabbed|immobilized|off-guard|paralyzed|petrified|prone|restrained|sickened|slowed|stunned|stupefied|unconscious|asleep|persistent|wounded|quickened|invisible|hidden|concealed";
const COND_RE = new RegExp(`\\b(${CONDS})\\b`, "i");
const DUR_RE = /\b(\d+|one|two|three|four)\s+(round|minute|hour|day)s?|\bfor\s+(the )?(next )?(round|minute|hour)|until\b|sustain/i;
const plain = (h) => h.replace(/@UUID\[[^\]]*\]\{([^}]*)\}/g, "$1").replace(/@UUID\[[^\]]*Item\.([A-Za-z -]+)\]/g, "$1").replace(/@[A-Za-z]+\[[^\]]*\](\{([^}]*)\})?/g, "$2").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
function emptyDegrees(html) {
  const parsed = parseConditionsByOutcome(html);
  const out = [];
  for (const m of html.matchAll(/<strong>([^<]+)<\/strong>([\s\S]*?)<\/p>/g)) {
    const key = { Failure: "failure", "Critical Failure": "criticalFailure" }[m[1].trim()];
    if (!key || parsed[key]) continue;
    const t = plain(m[2]);
    if (COND_RE.test(t) || DUR_RE.test(t)) out.push(m[1].trim());
  }
  return out;
}

/** The ratchet's problems for `fixture` against `spells` (the in-scope pack spells), the row table and the never-offered table. */
function reviewProblems({ fixture, spells, rows, never, hashOf = descriptionHash }) {
  const p = [];
  const byName = new Map(fixture.map((f) => [f.name, f]));
  if (byName.size !== fixture.length) p.push("duplicate fixture name");
  for (const s of spells) if (!byName.has(s.name)) p.push(`${s.name}: in scope but not reviewed in the fixture`);
  const inScope = new Map(spells.map((s) => [s.name, s]));
  for (const f of fixture) {
    const s = inScope.get(f.name);
    if (!s) { p.push(`${f.name}: reviewed but no longer in scope`); continue; }
    if (!["parses", "row", "never offered"].includes(f.outcome)) p.push(`${f.name}: unknown outcome ${f.outcome}`);
    if (!f.reason) p.push(`${f.name}: no reason`);
    if (f.uuid !== `Compendium.pf2e.spells-srd.Item.${s._id}`) p.push(`${f.name}: uuid is not the pack id`);
    const hash = hashOf(s.system.description.value);
    if (f.outcome === "parses") {
      for (const d of emptyDegrees(s.system.description.value)) p.push(`${f.name}: parses, but its ${d} paragraph names a condition or duration and parses to nothing`);
      continue;
    }
    if (f.descriptionHash !== hash) p.push(`${f.name}: ${f.outcome}, but the pack text no longer hashes to ${f.descriptionHash}`);
    const table = f.outcome === "row" ? rows : never;
    const entry = table.find((e) => e.name === f.name);
    if (!entry) p.push(`${f.name}: ${f.outcome}, but the ${f.outcome === "row" ? "row" : "never-offered"} table has no entry`);
    else if (entry.descriptionHash !== hash) p.push(`${f.name}: the ${f.outcome === "row" ? "row" : "never-offered"} entry's hash no longer matches the pack text`);
  }
  for (const e of never) if (byName.get(e.name)?.outcome !== "never offered") p.push(`${e.name}: in the never-offered table but not reviewed as such`);
  return p;
}

let saved;
beforeEach(() => { saved = getSpellNeverOffered(); setSpellNeverOffered(null); });
afterEach(() => { setSpellNeverOffered(saved.length ? saved : null); });

describe.skipIf(!PACK)("the debuff-spell review ratchet (#3924)", () => {
  const inScope = () => [...packSpellsByName().values()].filter(isDebuffSpellInScope);
  const run = (over = {}) => reviewProblems({ fixture: FIXTURE(), spells: inScope(), rows: ROWS(), never: NEVER(), ...over });

  it("65 spells are in scope and every one is reviewed: 34 parse, 20 have a row (18 new, Paralyze, Enfeeble), 11 are never offered, with no problem", () => {
    expect(inScope()).toHaveLength(65);
    expect(run()).toEqual([]);
    const count = (o) => FIXTURE().filter((f) => f.outcome === o).length;
    expect([count("parses"), count("row"), count("never offered")]).toEqual([34, 20, 11]);
    expect(FIXTURE()).toHaveLength(65);
  });
  it("fails on a new unreviewed pack spell", () => {
    const fixture = FIXTURE().filter((f) => f.name !== "Fear");
    expect(run({ fixture }).join("|")).toMatch(/Fear: in scope but not reviewed/);
  });
  it("fails on a reviewed spell that is no longer in scope", () => {
    const fixture = [...FIXTURE(), { name: "Gone Spell", uuid: "Compendium.pf2e.spells-srd.Item.AAAAAAAAAAAAAAAA", outcome: "parses", reason: "x" }];
    expect(run({ fixture }).join("|")).toMatch(/Gone Spell: reviewed but no longer in scope/);
  });
  it("fails on a `parses` spell with an empty degree (a Failure paragraph that names a condition and parses to nothing)", () => {
    const fixture = FIXTURE().map((f) => (f.name === "Mind Games" ? { ...f, outcome: "parses" } : f));
    expect(run({ fixture }).join("|")).toMatch(/Mind Games: parses, but its Failure paragraph names a condition or duration and parses to nothing/);
    const spells = inScope().map((s) => (s.name === "Fear" ? { ...s, system: { ...s.system, description: { value: s.system.description.value.replace(/<p><strong>Failure<\/strong>[^]*?<\/p>/, "<p><strong>Failure</strong> The target is frightened 2 for 1 minute.</p>") } } } : s));
    expect(run({ spells }).join("|")).toMatch(/Fear: parses, but its Failure paragraph/);
  });
  it("fails on a row or never-offered hash that no longer matches the pack (the fixture's own, or the table entry's)", () => {
    const changed = (name) => inScope().map((s) => (s.name === name ? { ...s, system: { ...s.system, description: { value: `${s.system.description.value}<p>edited</p>` } } } : s));
    expect(run({ spells: changed("Magical Fetters") }).join("|")).toMatch(/Magical Fetters: row, but the pack text no longer hashes/);
    expect(run({ spells: changed("Wilding Word") }).join("|")).toMatch(/Wilding Word: never offered, but the pack text no longer hashes/);
    const rows = ROWS().map((r) => (r.name === "Confusion" ? { ...r, descriptionHash: "00000000000000" } : r));
    expect(run({ rows }).join("|")).toMatch(/Confusion: the row entry's hash no longer matches/);
    const never = NEVER().map((r) => (r.name === "Tanglecurse" ? { ...r, descriptionHash: "00000000000000" } : r));
    expect(run({ never }).join("|")).toMatch(/Tanglecurse: the never-offered entry's hash no longer matches/);
  });
  it("fails on a row or never-offered fixture entry with no table entry, and on a never-offered table entry the fixture does not review", () => {
    expect(run({ rows: ROWS().filter((r) => r.name !== "Dominate") }).join("|")).toMatch(/Dominate: row, but the row table has no entry/);
    expect(run({ never: NEVER().filter((r) => r.name !== "Divinity Leech") }).join("|")).toMatch(/Divinity Leech: never offered, but the never-offered table has no entry/);
    const fixture = FIXTURE().map((f) => (f.name === "Divinity Leech" ? { ...f, outcome: "parses" } : f));
    expect(run({ fixture }).join("|")).toMatch(/Divinity Leech: in the never-offered table but not reviewed as such/);
  });
  it("every row in the spell-degree table that is in scope is reviewed as a row, and Hollow Heart and Mask of Terror land where the rulings put them", () => {
    const by = new Map(FIXTURE().map((f) => [f.name, f.outcome]));
    for (const r of ROWS()) if (by.has(r.name)) expect(by.get(r.name), r.name).toBe("row"); // Sleep and Blindness are hazard rows outside the NPC scope
    expect(by.get("Hollow Heart")).toBe("row");
    expect(by.get("Mask of Terror")).toBe("never offered");
    expect(by.get("Paralyze")).toBe("row");
    expect(by.get("Enfeeble")).toBe("row");
  });
  it("a reviewed `parses` spell is not changed by the rows: the 34 stay on the parse path (no row, not never offered)", () => {
    const rowNames = new Set(ROWS().map((r) => r.name));
    const neverNames = new Set(NEVER().map((r) => r.name));
    for (const f of FIXTURE().filter((x) => x.outcome === "parses")) { expect(rowNames.has(f.name), f.name).toBe(false); expect(neverNames.has(f.name), f.name).toBe(false); }
  });
});
