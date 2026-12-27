import { readFileSync, readdirSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #2993: the ratchet. Every pack item named "Swarming Bites" (pf2e 8.7.2: 40 creatures and the Promise of Plagues hazard) is listed in
// tests/fixtures/swarming-bites-review.json with an outcome: `done` (a row predating #2993), `row` (a row of data/npc-swarming-bites.json)
// or `not an area bite` / `not an area bite (hazard)` (with a reason). It fails on a new unlisted pack item, a listed item gone from the pack,
// a stale pack hash, a row / done entry whose row is missing, differs in hash or does not hold the creature, and a data row no entry references.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const FIXTURE = () => load("tests/fixtures/swarming-bites-review.json").items;
const ROWS = () => load("data/npc-swarming-bites.json").entries;
const PACK = checkPf2eDataDir().ok;
const OUTCOMES = ["done", "row", "not an area bite", "not an area bite (hazard)"];

let INDEX = null;
/** Every pack document holding an item named Swarming Bites (a creature's embedded item, or a hazard's own item): name, file and the description hash. */
function packSwarmingBites() {
  if (INDEX) return INDEX;
  INDEX = [];
  const root = resolvePf2eDataDir().packsDir;
  const walk = (dir) => {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      const p = `${dir}/${f.name}`;
      if (f.isDirectory()) walk(p);
      else if (f.name.endsWith(".json")) {
        const text = readFileSync(p, "utf8");
        if (!text.includes("Swarming Bites")) continue;
        const doc = JSON.parse(text);
        const item = (doc.items ?? []).find((i) => i.name === "Swarming Bites");
        if (item) INDEX.push({ name: doc.name, file: p.slice(root.length + 1), hash: descriptionHash(item.system.description.value) });
      }
    }
  };
  walk(root);
  return INDEX;
}

/** The ratchet's problems for `fixture` against the pack's Swarming Bites items and the row table. */
function reviewProblems({ fixture, pack, rows }) {
  const p = [];
  const byName = new Map(fixture.map((f) => [f.name, f]));
  if (byName.size !== fixture.length) p.push("duplicate fixture name");
  const inPack = new Map(pack.map((s) => [s.name, s]));
  for (const s of pack) if (!byName.has(s.name)) p.push(`${s.name}: in the pack but not listed in the fixture`);
  const referenced = new Set();
  for (const f of fixture) {
    if (!OUTCOMES.includes(f.outcome)) p.push(`${f.name}: unknown outcome ${f.outcome}`);
    const s = inPack.get(f.name);
    if (!s) { p.push(`${f.name}: listed but no longer in the pack`); continue; }
    if (f.descriptionHash !== s.hash) p.push(`${f.name}: the pack text no longer hashes to ${f.descriptionHash}`);
    if (f.outcome.startsWith("not an area bite") && !f.reason) p.push(`${f.name}: no reason`);
    if (f.outcome !== "row" && f.outcome !== "done") continue;
    const row = rows.find((r) => r.key === f.row);
    if (!row) { p.push(`${f.name}: ${f.outcome}, but row ${f.row} is not in data/npc-swarming-bites.json`); continue; }
    referenced.add(row.key);
    if (row.descriptionHash !== f.descriptionHash) p.push(`${f.name}: row ${f.row} hash differs from the fixture's`);
    if (!row.heldBy.includes(f.name)) p.push(`${f.name}: row ${f.row} does not name it in heldBy`);
  }
  for (const r of rows) if (!referenced.has(r.key)) p.push(`${r.key}: a data row no fixture entry references`);
  return p;
}

describe.skipIf(!PACK)("the Swarming Bites review ratchet (#2993)", () => {
  const run = (over = {}) => reviewProblems({ fixture: FIXTURE(), pack: packSwarmingBites(), rows: ROWS(), ...over });

  it("41 pack items are listed (2 done, 37 row, King of Biting Ants and Promise of Plagues not area bites) and the problems are empty", () => {
    expect(packSwarmingBites()).toHaveLength(41);
    expect(run()).toEqual([]);
    const count = (o) => FIXTURE().filter((f) => f.outcome === o).length;
    expect([count("done"), count("row"), count("not an area bite"), count("not an area bite (hazard)")]).toEqual([2, 37, 1, 1]);
    expect(FIXTURE()).toHaveLength(41);
    expect(new Set(FIXTURE().filter((f) => f.row).map((f) => f.row)).size).toBe(ROWS().length);
    expect(ROWS()).toHaveLength(37);
  });
  it("names the two edge cases", () => {
    const by = new Map(FIXTURE().map((f) => [f.name, f]));
    expect(by.get("King of Biting Ants").outcome).toBe("not an area bite");
    expect(by.get("Promise of Plagues").outcome).toBe("not an area bite (hazard)");
    expect(["Mandragora Swarm", "Flea Swarm"].map((n) => by.get(n).outcome)).toEqual(["done", "done"]);
    expect(by.get("Cockroach Swarm").row).toBe(by.get("Hoarding Bat Swarm").row);
    expect(by.get("Monkey Swarm").row).toBe(by.get("Tern Flock").row);
  });
  it("fails on a new unlisted pack item", () => {
    expect(run({ fixture: FIXTURE().filter((f) => f.name !== "Rat Swarm") }).join("|")).toMatch(/Rat Swarm: in the pack but not listed/);
  });
  it("fails on a listed item no longer in the pack", () => {
    const fixture = [...FIXTURE(), { name: "Gone Swarm", file: "x.json", descriptionHash: "0", outcome: "row", row: "swarming-bites|rat-swarm" }];
    expect(run({ fixture }).join("|")).toMatch(/Gone Swarm: listed but no longer in the pack/);
  });
  it("fails on a stale hash (the pack text changed)", () => {
    const pack = packSwarmingBites().map((s) => (s.name === "Spider Swarm" ? { ...s, hash: "00000000000000" } : s));
    expect(run({ pack }).join("|")).toMatch(/Spider Swarm: the pack text no longer hashes/);
  });
  it("fails on a row or done entry whose row key is absent from the data", () => {
    const fixture = FIXTURE().map((f) => (f.name === "Tick Swarm" ? { ...f, row: "swarming-bites|renamed" } : f));
    expect(run({ fixture }).join("|")).toMatch(/Tick Swarm: row, but row swarming-bites\|renamed is not in/);
    const done = FIXTURE().map((f) => (f.name === "Flea Swarm" ? { ...f, row: "swarming-bites|renamed" } : f));
    expect(run({ fixture: done }).join("|")).toMatch(/Flea Swarm: done, but row swarming-bites\|renamed is not in/);
  });
  it("fails on a row whose hash differs from the fixture's, or whose heldBy does not include the creature", () => {
    const rows = ROWS().map((r) => (r.key === "swarming-bites|centipede-swarm" ? { ...r, descriptionHash: "00000000000000" } : r));
    expect(run({ rows }).join("|")).toMatch(/Centipede Swarm: row swarming-bites\|centipede-swarm hash differs/);
    const held = ROWS().map((r) => (r.key === "swarming-bites|monkey-swarm" ? { ...r, heldBy: ["Monkey Swarm"] } : r));
    expect(run({ rows: held }).join("|")).toMatch(/Tern Flock: row swarming-bites\|monkey-swarm does not name it in heldBy/);
  });
  it("fails on a data row that no fixture entry references", () => {
    const rows = [...ROWS(), { ...ROWS()[0], key: "swarming-bites|orphan" }];
    expect(run({ rows }).join("|")).toMatch(/swarming-bites\|orphan: a data row no fixture entry references/);
    expect(run({ fixture: FIXTURE().filter((f) => f.name !== "Rat Swarm") }).join("|")).toMatch(/swarming-bites\|rat-swarm: a data row no fixture entry references/);
  });
  it("fails on an outcome outside the four, and on a not-an-area-bite entry with no reason", () => {
    const fixture = FIXTURE().map((f) => (f.name === "Rat Swarm" ? { ...f, outcome: "skipped" } : f));
    expect(run({ fixture }).join("|")).toMatch(/Rat Swarm: unknown outcome skipped/);
    const noReason = FIXTURE().map((f) => (f.name === "King of Biting Ants" ? { ...f, reason: "" } : f));
    expect(run({ fixture: noReason }).join("|")).toMatch(/King of Biting Ants: no reason/);
  });
});
