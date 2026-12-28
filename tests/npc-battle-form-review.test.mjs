import { readFileSync, readdirSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { battleFormRecord } from "../scripts/npc-battle-form.mjs";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #4013: the NPC ratchet. Every row of data/battle-form-spells.json (the 17 pack battle-form spells) is recorded in tests/fixtures/npc-battle-form-review.json as `translated`
// (battleFormRecord turns each of its forms and tiers into rules for an NPC) with the counts of forms translated and refused (and why), and what it does not copy. It fails on a new
// table row with no record, a record with no row, a changed descriptionHash, and any change in what the translator does with a row (a regenerated fixture is the review).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const ROWS = () => load("data/battle-form-spells.json").entries;
const FIXTURE = () => load("tests/fixtures/npc-battle-form-review.json").spells;
const PACK = checkPf2eDataDir();

const npc = () => ({ type: "npc", level: 5, system: { details: { level: { value: 5 } }, attributes: { ac: { value: 20 } }, movement: { speeds: { land: { base: 25, value: 25 }, travel: { base: 25, value: 25 } } } }, _source: { system: { attributes: { ac: { value: 20 } } } }, itemTypes: { melee: [] }, rollOptions: { all: {} }, getFlag: () => undefined, items: new Map() });
function effectRulesOf(uuid) {
  const dir = `${resolvePf2eDataDir().packsDir}/spell-effects`;
  const id = uuid.split(".").pop();
  for (const f of readdirSync(dir)) { const j = JSON.parse(readFileSync(`${dir}/${f}`, "utf8")); if (j._id === id) return j.system?.rules ?? null; }
  return null;
}
/** What the translator does with `row` now. */
function measure(row) {
  let translated = 0, refused = 0;
  const reasons = new Set(), notes = new Set();
  for (const e of row.effects) {
    const rules = effectRulesOf(e.uuid);
    for (const f of e.forms) for (const t of f.tiers) {
      const b = battleFormRecord({ row, effectRow: e, form: f, tier: t, castRank: t.from, actor: npc(), effectRules: rules });
      if (b.refused) { refused++; reasons.add(b.refused); } else { translated++; (b.notes ?? []).forEach((n) => notes.add(n.replace(/ [a-z-]+ is a formula/, " is a formula"))); }
    }
  }
  return { translated, refused, refusedReasons: [...reasons].sort(), notCopied: [...notes].sort() };
}
function problems({ fixture, rows, measureRow = measure }) {
  const p = [];
  const byName = new Map(fixture.map((f) => [f.name, f]));
  for (const r of rows) {
    const f = byName.get(r.name);
    if (!f) { p.push(`${r.name}: a battle-form row with no NPC review`); continue; }
    if (!["translated", "never"].includes(f.outcome)) p.push(`${r.name}: unknown outcome ${f.outcome}`);
    if (f.outcome === "never" && !(typeof f.reason === "string" && f.reason.trim())) p.push(`${r.name}: never with no reason`);
    if (f.descriptionHash !== r.descriptionHash) p.push(`${r.name}: the row's descriptionHash changed (${f.descriptionHash} -> ${r.descriptionHash})`);
    if (f.outcome === "translated") {
      const m = measureRow(r);
      for (const k of ["translated", "refused"]) if (f[k] !== m[k]) p.push(`${r.name}: ${k} was ${f[k]}, now ${m[k]}`);
      for (const k of ["refusedReasons", "notCopied"]) if (JSON.stringify(f[k]) !== JSON.stringify(m[k])) p.push(`${r.name}: ${k} changed`);
    }
  }
  for (const f of fixture) if (!rows.some((r) => r.name === f.name)) p.push(`${f.name}: reviewed but not a row`);
  return p;
}

describe.skipIf(!PACK.ok)("the NPC battle-form review ratchet (#4013)", () => {
  it("every row of the table has a current NPC review and nothing else", () => {
    expect(problems({ fixture: FIXTURE(), rows: ROWS() })).toEqual([]);
  });
  it("covers all 17 rows, each translated or never with a reason", () => {
    expect(FIXTURE()).toHaveLength(17);
    for (const f of FIXTURE()) expect(["translated", "never"]).toContain(f.outcome);
  });
  it("the ratchet bites: a new row, a changed hash, a drifted count, a never with no reason", () => {
    const rows = ROWS();
    const fx = FIXTURE();
    expect(problems({ fixture: fx, rows: [...rows, { ...rows[0], name: "New Form", descriptionHash: "x" }] })).toEqual(expect.arrayContaining([expect.stringMatching(/New Form: a battle-form row with no NPC review/)]));
    expect(problems({ fixture: fx.map((f, i) => (i ? f : { ...f, descriptionHash: "stale" })), rows })).toEqual(expect.arrayContaining([expect.stringMatching(/descriptionHash changed/)]));
    expect(problems({ fixture: fx.map((f, i) => (i ? f : { ...f, translated: f.translated + 1 })), rows })).toEqual(expect.arrayContaining([expect.stringMatching(/translated was/)]));
    expect(problems({ fixture: fx.map((f, i) => (i ? f : { ...f, outcome: "never" })), rows })).toEqual(expect.arrayContaining([expect.stringMatching(/never with no reason/)]));
    expect(problems({ fixture: fx.slice(1), rows })).toEqual(expect.arrayContaining([expect.stringMatching(/no NPC review/)]));
  });
});
