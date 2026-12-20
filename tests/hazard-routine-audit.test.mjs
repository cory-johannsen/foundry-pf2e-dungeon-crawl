import { readFileSync, readdirSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateRoutineTable } from "../scripts/hazard-turn.mjs";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #2664 Task 4: the audit of every complex hazard's routine against what the module models. Compendium shape: pack JSON
// `system.details.routine` HTML; the live actor carries the same string (hashed with descriptionHash on both sides).
const audit = JSON.parse(readFileSync(new URL("./fixtures/hazard-routine-audit.json", import.meta.url), "utf8")).hazards;
const table = JSON.parse(readFileSync(new URL("../data/hazard-routines.json", import.meta.url), "utf8"));
const { packsDir } = resolvePf2eDataDir();
const havePack = checkPf2eDataDir().ok;

describe("hazard routine audit (#2664)", () => {
  it("every row is decided with a reason", () => {
    for (const a of audit) {
      expect(["entered", "gmCard"]).toContain(a.decision);
      expect(a.reason.length).toBeGreaterThan(20);
    }
  });
  it("an entered decision is exactly a row of the shipped table, and the table's rows are all entered", () => {
    const entered = new Set(audit.filter((a) => a.decision === "entered").map((a) => `${a.name}|${a.descriptionHash}`));
    const rows = new Set(validateRoutineTable(table).entries.map((e) => `${e.name}|${e.descriptionHash}`));
    expect(rows).toEqual(entered);
  });
  it.skipIf(!havePack)("covers every complex hazard of the pack with its current routine hash", () => {
    const dir = `${packsDir}/hazards`;
    const live = [];
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
      const j = JSON.parse(readFileSync(`${dir}/${f}`, "utf8"));
      if (j.system?.details?.isComplex === true) live.push({ name: j.name, descriptionHash: descriptionHash(j.system.details.routine ?? "") });
    }
    expect(audit.map(({ name, descriptionHash: h }) => ({ name, descriptionHash: h })).sort((a, b) => a.name.localeCompare(b.name)))
      .toEqual(live.sort((a, b) => a.name.localeCompare(b.name)));
  });
});
