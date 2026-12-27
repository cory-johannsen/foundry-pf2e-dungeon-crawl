import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { validateRoutineTable, routineFor } from "../scripts/hazard-turn.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { packHazard } from "./helpers/hazard-pack.mjs"; // #3452

// #2664: the shipped table validates whole (rows are added by review, each with a fixture pinned to name + hash).
// #3028 (via #3251): the first two rows, Confounding Betrayal and Gravehall Trap, each pinned to the pf2e 8.7.2 routine text's hash.
const table = JSON.parse(readFileSync(new URL("../data/hazard-routines.json", import.meta.url), "utf8"));
const { entries, problems } = validateRoutineTable(table);
const pack = checkPf2eDataDir();
const ROWS = { "Confounding Betrayal": "16a02764351735", "Gravehall Trap": "0262eec6791855", "Poisoned Dart Gallery": "0da78b5cee914e", "Flensing Blades": "19c1ea7e41e4dd", "Spinning Blade Pillar": "0bb4f722b9e907", "Drowning Pit": "08215cfa9181f5", "Lava Flume Tube": "014534e36af37d", "Malevolent Mannequins": "13b6735aeb99ef", Quicksand: "1e7d0cb172ba04", "Dance Of Death": "1833c0a26b2bc1", "Wheel Of Misery": "0ed8c9c67e97cc", "Telekinetic Swarm Trap": descriptionHash(packHazard("telekinetic-swarm-trap").system.details.routine) }; // #3581 // #3446 adds the third, #3447 the fourth and fifth, #3448 the sixth to eighth, #3450 the ninth (Dance Of Death), #3451 Malevolent Mannequins, #3449 Wheel Of Misery

describe("data/hazard-routines.json", () => {
  it("every shipped row validates", () => {
    expect(problems).toEqual([]);
  });
  it("the shipped rows are exactly the ten reviewed ones of the hazards pack plus (#3452) Aethusa's Prison from the Revenge of the Runelords bestiary, each pinned to its routine hash, with the reaction half (Unmask, Lunging Dead; no hazard-reactions.json row exists for either) named as left to the GM", () => {
    expect(Object.fromEntries(entries.map((e) => [e.name, e.descriptionHash]))).toEqual({ ...ROWS, "Aethusa's Prison": descriptionHash(packHazard("aethusas-prison").system.details.routine), "Blood Drain": descriptionHash(packHazard("blood-drain").system.details.routine) }); // #2749: Blood Drain is the second hazard outside the hazards pack (shades-of-blood-bestiary)
    const reaction = { "Confounding Betrayal": "Unmask", "Gravehall Trap": "Lunging Dead" };
    for (const e of entries.filter((x) => reaction[x.name])) expect(e.reviewer, e.name).toMatch(new RegExp(`${reaction[e.name]} .*no row in hazard-reactions\\.json.*GM`));
    expect(readFileSync(new URL("../data/hazard-reactions.json", import.meta.url), "utf8")).not.toMatch(/Unmask|Lunging Dead/); // if a row is ever added, this note must change
  });
  it("Confounding Betrayal: the Will DC 26 step over the hazard's room, with the pack's four degrees", () => {
    const e = entries.find((x) => x.name === "Confounding Betrayal");
    expect(e.steps).toEqual([{
      action: "save", targets: "hazardArea", save: { type: "will", dc: 26 }, traits: ["illusion", "incapacitation", "occult"],
      degrees: {
        criticalSuccess: { damageMultiplier: 0, immuneSeconds: 60 },
        success: { damageMultiplier: 0 },
        failure: { conditions: [{ slug: "confused", rounds: 1 }] },
        criticalFailure: { conditions: [{ slug: "confused", minutes: 1 }] },
      },
    }]);
  });
  it("Gravehall Trap: the Reflex DC 21 step, 4d6 bludgeoning rolled once, Speeds -10 ft (the system floors Speed at 5) for 1 round, Immobilized on a critical failure", () => {
    const e = entries.find((x) => x.name === "Gravehall Trap");
    expect(e.steps).toEqual([{
      action: "save", targets: "hazardArea", save: { type: "reflex", dc: 21 }, damage: { formula: "4d6", type: "bludgeoning" },
      degrees: {
        criticalSuccess: { damageMultiplier: 0 },
        success: { damageMultiplier: 0.5 },
        failure: { damageMultiplier: 1, penalties: [{ type: "untyped", value: -10, selectors: ["all-speeds"], rounds: 1 }] },
        criticalFailure: { damageMultiplier: 2, conditions: [{ slug: "immobilized", rounds: 1 }] },
      },
    }]);
  });

  // The hazard actor as the pack and the live world carry it: type hazard, isComplex, `system.details.routine` an HTML string, traits a Set live / an array in the pack.
  const liveActor = (pk) => ({ name: pk.name, type: "hazard", system: { details: { isComplex: pk.system.details.isComplex, routine: pk.system.details.routine }, traits: { value: new Set(pk.system.traits.value) } } });
  it.skipIf(!pack.ok)("routineFor finds each row from the pf2e pack item and from a live-shaped actor; a one-character change matches nothing", () => {
    requirePf2eDataDir();
    for (const [name, hash] of Object.entries(ROWS)) {
      const file = `${pack.packsDir}/hazards/${name.toLowerCase().replace(/ /g, "-")}.json`;
      const packItem = JSON.parse(readFileSync(file, "utf8"));
      expect(descriptionHash(packItem.system.details.routine), name).toBe(hash);
      expect(routineFor(packItem, entries)?.name, `${name} (pack shape)`).toBe(name);
      expect(routineFor(liveActor(packItem), entries)?.name, `${name} (live shape)`).toBe(name);
      const changed = liveActor(packItem);
      changed.system.details.routine = changed.system.details.routine.replace(/[aeiou]/, "y"); // one letter changed (every routine text has a vowel; the Mannequins text has no "creature", #3451)
      expect(routineFor(changed, entries), `${name} changed`).toBeNull();
      expect(routineFor({ ...liveActor(packItem), name: "Other Hazard" }, entries)).toBeNull();
    }
  });
});

// #3448 capability E: the three room rows, each with the pack text it models quoted in its reviewer note and what stays with the GM named.
describe("the room rows (#3448)", () => {
  const by = Object.fromEntries(entries.map((e) => [e.name, e]));
  it("Drowning Pit: four raises of 5 ft in a 5/30 ft water room, 4 actions", () => {
    expect(by["Drowning Pit"]).toMatchObject({ room: { kind: "water", startFeet: 5, maxFeet: 30 }, actions: 4 });
    expect(by["Drowning Pit"].steps).toEqual(Array(4).fill({ action: "raise", feet: 5, targets: "hazardFootprint" }));
    expect(by["Drowning Pit"].reviewer).toMatch(/increasing the depth of the water by 5 feet/);
    expect(by["Drowning Pit"].reviewer).toMatch(/a 10-foot-square pit/);
    expect(by["Drowning Pit"].reviewer).toMatch(/Pitfall reaction \(no row in hazard-reactions\.json\).*GM/);
  });
  it("Lava Flume Tube: harden, then four 1 ft raises each with the 4d6 fire Reflex DC 27 basic burst within 10 ft, only when the channels are set", () => {
    const e = by["Lava Flume Tube"];
    expect(e).toMatchObject({ room: { kind: "lava", startFeet: 0, maxFeet: 15 }, actions: 4, needsChannels: true });
    expect(e.steps[0]).toEqual({ action: "startOfTurn" });
    expect(e.steps.slice(1)).toHaveLength(4);
    for (const s of e.steps.slice(1)) {
      expect(s).toMatchObject({ action: "raise", feet: 1, targets: "hazardArea", channelBurst: { radiusFeet: 10, save: { type: "reflex", dc: 27 }, damage: { formula: "4d6", type: "fire" } } });
      expect(s.channelBurst.degrees).toEqual({ criticalSuccess: { damageMultiplier: 0 }, success: { damageMultiplier: 0.5 }, failure: { damageMultiplier: 1 }, criticalFailure: { damageMultiplier: 2 } });
    }
    expect(e.reviewer).toMatch(/hardens fully at the start of the trap's turn/);
    expect(e.reviewer).toMatch(/Flume Activation reaction \(no row in hazard-reactions\.json\)/);
  });
  it("Quicksand: one sink step over the hazard's own footprint, no room block", () => {
    expect(by.Quicksand.steps).toEqual([{ action: "sink", targets: "hazardFootprint" }]);
    expect(by.Quicksand.room).toBeUndefined();
    expect(by.Quicksand.reviewer).toMatch(/Submerge reaction \(no row in hazard-reactions\.json\)/);
  });
  it("hazard-reactions.json has no row for any of the four reactions named as left to the GM", () => {
    expect(readFileSync(new URL("../data/hazard-reactions.json", import.meta.url), "utf8")).not.toMatch(/Pitfall|Flume Activation|"Submerge"|Burst Free/);
  });
});
