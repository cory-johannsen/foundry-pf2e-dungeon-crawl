import { readFileSync, readdirSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #3958: the ratchet. Every pf2e 8.7.2 pack spell whose description says "battle form" is reviewed in tests/fixtures/battle-form-spells-review.json
// as `row` (a row in data/battle-form-spells.json: the AI casts it on a character-type actor) or `never offered` (with its reason; the record lives ONLY in
// the fixture, not in data/spell-never-offered.json, which only the debuff scope check reads). It fails on a new unreviewed pack spell, a reviewed spell
// no longer in the pack, a stale hash, a `row` with no table row (or a table row the fixture does not review as `row`), and a never-offered entry with no reason.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const FIXTURE = () => load("tests/fixtures/battle-form-spells-review.json").spells;
const ROWS = () => load("data/battle-form-spells.json").entries;
const PACK = checkPf2eDataDir().ok;
const PENDING = new Set(["Animal Form", "Insect Form", "Ooze Form", "Aerial Form", "Dinosaur Form", "Elephant Form", "Fey Form", "Aberrant Form", "Elemental Form", "Plant Form", "Daemon Form", "Demon Form", "Devil Form", "Sacred Form", "Angel Form", "Cosmic Form", "Primal Herd"]); // rows that land in later commits of #3958

/** Every pack spell whose description says "battle form" (the pack's `spells` directory). */
function battleFormSpells() {
  const out = [];
  const walk = (dir) => {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      const p = `${dir}/${f.name}`;
      if (f.isDirectory()) walk(p);
      else if (f.name.endsWith(".json")) {
        const s = JSON.parse(readFileSync(p, "utf8"));
        if (s.type === "spell" && /battle form/i.test(s.system?.description?.value ?? "")) out.push(s);
      }
    }
  };
  walk(`${resolvePf2eDataDir().packsDir}/spells`);
  return out;
}

/** The ratchet's problems for `fixture` against `spells` (the pack's battle-form spells) and the row table. */
function reviewProblems({ fixture, spells, rows, pending = new Set(), hashOf = descriptionHash }) {
  const p = [];
  const byName = new Map(fixture.map((f) => [f.name, f]));
  if (byName.size !== fixture.length) p.push("duplicate fixture name");
  const inPack = new Map(spells.map((s) => [s.name, s]));
  for (const s of spells) if (!byName.has(s.name)) p.push(`${s.name}: a battle-form spell in the pack but not reviewed in the fixture`);
  for (const f of fixture) {
    const s = inPack.get(f.name);
    if (!s) { p.push(`${f.name}: reviewed but no longer a battle-form spell in the pack`); continue; }
    if (!["row", "never offered"].includes(f.outcome)) p.push(`${f.name}: unknown outcome ${f.outcome}`);
    if (f.outcome === "never offered" && !(typeof f.reason === "string" && f.reason.trim())) p.push(`${f.name}: never offered with no reason`);
    if (f.uuid !== `Compendium.pf2e.spells-srd.Item.${s._id}`) p.push(`${f.name}: uuid is not the pack id`);
    const hash = hashOf(s.system.description.value);
    if (f.descriptionHash !== hash) p.push(`${f.name}: ${f.outcome}, but the pack text no longer hashes to ${f.descriptionHash}`);
    if (f.outcome === "row" && !pending.has(f.name)) {
      const row = rows.find((r) => r.name === f.name);
      if (!row) p.push(`${f.name}: row, but the table has no row`);
      else if (row.descriptionHash !== hash) p.push(`${f.name}: the row's hash no longer matches the pack text`);
    }
  }
  for (const r of rows) if (byName.get(r.name)?.outcome !== "row") p.push(`${r.name}: in the table but not reviewed as a row`);
  return p;
}

describe.skipIf(!PACK)("the battle-form spell review ratchet (#3958)", () => {
  const spells = () => battleFormSpells();
  const run = (over = {}) => reviewProblems({ fixture: FIXTURE(), spells: spells(), rows: ROWS(), pending: PENDING, ...over });
  const edited = (name) => spells().map((s) => (s.name === name ? { ...s, system: { ...s.system, description: { value: `${s.system.description.value}<p>edited</p>` } } } : s));

  it("27 pack spells say battle form and every one is reviewed: 17 rows, 10 never offered, with no problem", () => {
    expect(spells()).toHaveLength(27);
    expect(run()).toEqual([]);
    const count = (o) => FIXTURE().filter((f) => f.outcome === o).length;
    expect([count("row"), count("never offered")]).toEqual([17, 10]);
    expect(FIXTURE()).toHaveLength(27);
  });
  it("the ten never-offered spells are the reviewed ones, each with a reason", () => {
    const never = FIXTURE().filter((f) => f.outcome === "never offered").map((f) => f.name).sort();
    expect(never).toEqual(["Apex Companion", "Avatar", "Devouring Dark Form", "Dragon Form", "Element Embodied", "Familiar Form", "Monstrosity Form", "Nature Incarnate", "Pest Form", "The Everfull Moon"]);
    for (const f of FIXTURE().filter((x) => x.outcome === "never offered")) expect(f.reason.length, f.name).toBeGreaterThan(20);
  });
  it("fails on a new unreviewed pack spell", () => {
    const fixture = FIXTURE().filter((f) => f.name !== "Animal Form");
    expect(run({ fixture }).join("|")).toMatch(/Animal Form: a battle-form spell in the pack but not reviewed/);
  });
  it("fails on a reviewed spell that is no longer in the pack", () => {
    const fixture = [...FIXTURE(), { name: "Gone Form", uuid: "Compendium.pf2e.spells-srd.Item.AAAAAAAAAAAAAAAA", outcome: "never offered", reason: "a reason that is long enough", descriptionHash: "00000000000000" }];
    expect(run({ fixture }).join("|")).toMatch(/Gone Form: reviewed but no longer a battle-form spell in the pack/);
  });
  it("fails on a stale hash: a changed pack text for a row spell and for a never-offered spell", () => {
    expect(run({ spells: edited("Animal Form") }).join("|")).toMatch(/Animal Form: row, but the pack text no longer hashes/);
    expect(run({ spells: edited("Dragon Form") }).join("|")).toMatch(/Dragon Form: never offered, but the pack text no longer hashes/);
  });
  it("fails on a row outcome with no table row (once its row has landed), and on a table row the fixture does not review as a row", () => {
    expect(run({ rows: [], pending: new Set() }).join("|")).toMatch(/Animal Form: row, but the table has no row/);
    const fixture = FIXTURE().map((f) => (f.name === "Animal Form" ? { ...f, outcome: "never offered", reason: "a reason that is long enough" } : f));
    const row = { name: "Animal Form", descriptionHash: FIXTURE().find((f) => f.name === "Animal Form").descriptionHash };
    expect(run({ fixture, rows: [row] }).join("|")).toMatch(/Animal Form: in the table but not reviewed as a row/);
    expect(run({ rows: [{ ...row, descriptionHash: "00000000000000" }], pending: new Set() }).join("|")).toMatch(/Animal Form: the row's hash no longer matches/);
  });
  it("fails on a never-offered entry with no reason", () => {
    const fixture = FIXTURE().map((f) => (f.name === "Avatar" ? { ...f, reason: " " } : f));
    expect(run({ fixture }).join("|")).toMatch(/Avatar: never offered with no reason/);
  });
  it("fails on an unknown outcome and on a uuid that is not the pack id", () => {
    expect(run({ fixture: FIXTURE().map((f) => (f.name === "Avatar" ? { ...f, outcome: "parses" } : f)) }).join("|")).toMatch(/Avatar: unknown outcome parses/);
    expect(run({ fixture: FIXTURE().map((f) => (f.name === "Avatar" ? { ...f, uuid: "Compendium.pf2e.spells-srd.Item.AAAAAAAAAAAAAAAA" } : f)) }).join("|")).toMatch(/Avatar: uuid is not the pack id/);
  });
  it("the never-offered record is NOT in data/spell-never-offered.json (only the debuff scope check reads that)", () => {
    const record = new Set(load("data/spell-never-offered.json").entries.map((e) => e.name));
    for (const f of FIXTURE().filter((x) => x.outcome === "never offered")) expect(record.has(f.name), f.name).toBe(false);
  });
});
