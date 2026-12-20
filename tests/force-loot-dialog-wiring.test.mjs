// #2208: the Generate Encounter dialog's DialogV2 builder cannot run without Foundry (live-verified), so its #2208 wiring
// is pinned from the source text, and the strings it asks for must exist.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

const src = readFileSync(join(process.cwd(), "scripts/encounter-forces-dialog.mjs"), "utf8");
const lang = JSON.parse(readFileSync(join(process.cwd(), "lang/en.json"), "utf8"));
const builder = src.slice(src.indexOf("async function buildForcesDialogConfig"));

describe("encounter-forces-dialog #2208 wiring", () => {
  it("every read of the forces in the dialog builder passes the per-force loot rows", () => {
    expect(builder).not.toMatch(/readForcesFromForm\(root\)/);
    expect((builder.match(/readForcesFromForm\(root, forceLootItems\)/g) ?? []).length).toBeGreaterThanOrEqual(4);
  });
  it("the Generate button's result carries the per-force rows", () => {
    expect(builder).toMatch(/encounterResult\(dialog\.element, readScene\(dialog\.element\), lootItems, forceLootItems, members\)/);
  });
  it("each rendered force card wires its Loot section and seeds its rows from the force", () => {
    expect(builder).toMatch(/const forceLootItems = \{\}/);
    expect(builder).toMatch(/forceLootItems\[fs\.dataset\.force\] = forces\.find\(\(f\) => f\.id === fs\.dataset\.force\)\?\.loot\?\.items \?\? \[\]/);
    expect(builder).toMatch(/wireForceLoot\(fs, forceLootOpts\)/);
    expect(builder).toMatch(/itemsByForce: forceLootItems/);
  });
  it("the section labels hand each card the ForceLoot strings", () => {
    expect(src).toMatch(/lootLabels: \{\s*title: L\("ForceLootTitle"\), dropHint: L\("ForceLootDropHint"\)/);
  });
});

describe("lang strings (#2208)", () => {
  it("the new per-force and tracker strings exist", () => {
    for (const k of [
      "PF2EDC.Encounter.ForceLootTitle", "PF2EDC.Encounter.ForceLootDropHint",
      "PF2EDC.Dungeon.Combat.SetLoot.Entry", "PF2EDC.Dungeon.Combat.SetLoot.Title", "PF2EDC.Dungeon.Combat.SetLoot.Apply",
      "PF2EDC.Dungeon.Combat.SetLoot.Cancel", "PF2EDC.Dungeon.Combat.SetLoot.ApplyFailed",
    ]) expect(lang[k], k).toBeTruthy();
  });
  it("the encounter-wide section is relabelled so it reads as paid on any victory", () => {
    expect(lang["PF2EDC.Encounter.LootTitle"]).toBe("Encounter loot (paid on any victory)");
  });
});
