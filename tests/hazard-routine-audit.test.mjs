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
    expect(audit.filter((a) => !a.outsideHazardsPack).map(({ name, descriptionHash: h }) => ({ name, descriptionHash: h })).sort((a, b) => a.name.localeCompare(b.name)))
      .toEqual(live.sort((a, b) => a.name.localeCompare(b.name)));
  });
});

// #3251: two rows entered (capabilities A and B), fourteen stay GM cards, each with its reason; the ranked capability list is recorded in the note.
// #3446: capability C enters the Poisoned Dart Gallery as the third (13 stay GM cards).
// #3448: capability E enters Drowning Pit, Lava Flume Tube and Quicksand (8 of 16 entered, 8 stay GM cards); Perilous Flash Flood stays a GM card with its reason naming the flood kinds and #3562.
// #3450: capability G enters the Dance of Death (9 of 16 entered, 7 stay GM cards).
// #3449: capability F enters the Wheel Of Misery (10 of 16 entered, 6 stay GM cards); Banshee's Symphony stays a GM card with its Scream, wailing-caster and drained-value reason.
// #3447: capability D enters Spinning Blade Pillar and Flensing Blades (5 of 16 entered, 11 stay GM cards); Telekinetic Swarm Trap's reason names H (#3451).
describe("hazard routine audit after #3251", () => {
  const file = JSON.parse(readFileSync(new URL("./fixtures/hazard-routine-audit.json", import.meta.url), "utf8"));
  it("exactly 12 of the 16 hazards-pack hazards are entered (plus Aethusa's Prison, #3452): Confounding Betrayal, Gravehall Trap, (#3446) Poisoned Dart Gallery, (#3447) Flensing Blades and Spinning Blade Pillar, (#3448) Drowning Pit, Lava Flume Tube and Quicksand, (#3450) Dance Of Death, (#3451) Malevolent Mannequins, (#3449) Wheel Of Misery and (#3581) Telekinetic Swarm Trap", () => {
    const pack = audit.filter((a) => !a.outsideHazardsPack);
    expect(pack).toHaveLength(16);
    expect(pack.filter((a) => a.decision === "entered").map((a) => a.name).sort()).toEqual(["Confounding Betrayal", "Dance Of Death", "Drowning Pit", "Flensing Blades", "Gravehall Trap", "Lava Flume Tube", "Malevolent Mannequins", "Poisoned Dart Gallery", "Quicksand", "Spinning Blade Pillar", "Telekinetic Swarm Trap", "Wheel Of Misery"]);
    // #3452: the one hazard outside the pack (Revenge of the Runelords bestiary): entered, named and with its pack recorded
    expect(audit.filter((a) => a.outsideHazardsPack)).toEqual([expect.objectContaining({ name: "Aethusa's Prison", decision: "entered", outsideHazardsPack: "revenge-of-the-runelords-bestiary" }), expect.objectContaining({ name: "Blood Drain", decision: "entered", outsideHazardsPack: "shades-of-blood-bestiary" })]); // #2749
    expect(audit.filter((a) => a.decision === "gmCard")).toHaveLength(4);
    for (const a of audit.filter((x) => x.decision === "gmCard")) expect(a.reason.length, a.name).toBeGreaterThan(20);
  });
  it("an entered row's reason says what the row models; Eternal Flame and Summoning Rune stay GM cards with the recorded reasons", () => {
    const by = Object.fromEntries(audit.map((a) => [a.name, a]));
    expect(by["Eternal Flame"].decision).toBe("gmCard");
    expect(by["Eternal Flame"].reason).toMatch(/undead fire infusion has no model/);
    expect(by["Summoning Rune"]).toMatchObject({ decision: "gmCard", reason: "the pack's routine text is empty" });
    expect(by["Confounding Betrayal"].reason).toMatch(/hazardArea/);
    expect(by["Gravehall Trap"].reason).toMatch(/hazardArea/);
    expect(by["Poisoned Dart Gallery"].reason).toMatch(/capability C/);
    expect(by["Poisoned Dart Gallery"].decision).toBe("entered");
    for (const n of ["Spinning Blade Pillar", "Flensing Blades"]) { // #3447
      expect(by[n].decision, n).toBe("entered");
      expect(by[n].reason, n).toMatch(/capability D \(#3447\)/);
    }
    for (const n of ["Drowning Pit", "Lava Flume Tube", "Quicksand"]) { // #3448
      expect(by[n].decision, n).toBe("entered");
      expect(by[n].reason, n).toMatch(/capability E \(#3448\)/);
    }
    expect(by["Lava Flume Tube"].reason).toMatch(/channel points/);
    expect(by["Dance Of Death"].decision).toBe("entered"); // #3450
    expect(by["Dance Of Death"].reason).toMatch(/capability G \(#3450\)/);
    expect(by["Wheel Of Misery"].decision).toBe("entered"); // #3449
    expect(by["Wheel Of Misery"].reason).toMatch(/capability F \(#3449\)/);
    expect(by["Wheel Of Misery"].reason).toMatch(/Sleep, Paralyze, Blindness and Enfeeble/);
    expect(by["Banshee's Symphony"].decision).toBe("gmCard"); // #3449
    expect(by["Banshee's Symphony"].reason).toMatch(/Scream reaction's presence timer/);
    expect(by["Banshee's Symphony"].reason).toMatch(/a creature wailing as the caster/);
    expect(by["Banshee's Symphony"].reason).toMatch(/drained values that increase/);
    expect(by["Perilous Flash Flood"].decision).toBe("gmCard");
    expect(by["Perilous Flash Flood"].reason).toMatch(/five flood kinds/);
    expect(by["Perilous Flash Flood"].reason).toMatch(/#3562/);
    expect(by["Telekinetic Swarm Trap"].decision).toBe("entered"); // #3581
    expect(by["Malevolent Mannequins"].decision).toBe("entered"); // #3451
    expect(by["Malevolent Mannequins"].reason).toMatch(/capability H \(#3451\)/);
    expect(by["Telekinetic Swarm Trap"].reason).toMatch(/capability H \(#3451\)/);
    expect(by["Telekinetic Swarm Trap"].reason).toMatch(/#3581/);
    expect(by["Telekinetic Swarm Trap"].reason).toMatch(/grows by 1d12/);
    expect(by["Telekinetic Swarm Trap"].reason).toMatch(/own 88 Hit Points/);
    expect(by["Telekinetic Swarm Trap"].reason).toMatch(/1 mile/);
  });
  it("the note carries the ranked capability list A to I and which hazards each unlocks", () => {
    for (const letter of "ABCDEFGHI") expect(file.note, letter).toMatch(new RegExp(`\\b${letter}\\b[^\\n]*?:`));
    for (const hazard of ["Confounding Betrayal", "Gravehall Trap", "Poisoned Dart Gallery", "Spinning Blade Pillar", "Drowning Pit", "Wheel of Misery", "Dance of Death", "Malevolent Mannequins", "Aethusa's Prison"]) expect(file.note, hazard).toContain(hazard);
  });
});
