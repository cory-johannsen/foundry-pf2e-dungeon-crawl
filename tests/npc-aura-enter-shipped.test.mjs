import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateAuraEnterTable, matchAuraEnterEntry } from "../scripts/npc-aura-enter.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #2545 Task 2: the shipped reviewed row (the owner approved it on the ticket, 2026-12-19: hash 17db4207ea02c2, Will DC 45, 30 ft, 24 h).
const data = checkPf2eDataDir();
const shipped = JSON.parse(readFileSync(new URL("../data/npc-aura-enter-table.json", import.meta.url), "utf8"));
const NAME = "Bioluminescent Maelstrom";

describe("the shipped aura enter table (#2545)", () => {
  it("validates with no problems and has exactly the Maelstrom row, whose fixture is its own name and hash", () => {
    const r = validateAuraEnterTable(shipped);
    expect(r.problems).toEqual([]);
    expect(r.entries).toHaveLength(1);
    const [e] = r.entries;
    expect(e.fixture).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
    expect(e.name).toBe(NAME);
    expect(e.descriptionHash).toBe("17db4207ea02c2");
  });
  it("is the approved row: Will DC 45, 30 ft, the radius flag, a 24 hour window, attributed Dazzled in both degrees", () => {
    const [e] = validateAuraEnterTable(shipped).entries;
    expect(e).toMatchObject({ key: "bioluminescent-maelstrom|warden-oceans-rivers", radiusFeet: 30, radiusFlag: "bioluminescentMaelstrom.radius", save: { stat: "will", dc: 45 }, creatureFilter: null, immunitySeconds: 86400, difficultTerrainNote: true });
    expect(e.degrees.failure).toEqual({ conditions: [{ slug: "dazzled", value: null, until: "endOfNextTurn", sourceFamily: "bioluminescent-maelstrom" }], pull: "nextTurnFirstAction" });
    expect(e.degrees.criticalFailure).toEqual({ conditions: [{ slug: "dazzled", value: null, whileInAura: true, sourceFamily: "bioluminescent-maelstrom" }], pull: "eachTurnStartInAura", resave: "endOfTurn" });
    expect(e.reviewer.length).toBeGreaterThan(40);
    expect(e.approvedBy.length).toBeGreaterThan(0);
  });
  it.skipIf(data.missing)("its hash equals the descriptionHash of the real pack item, which it matches; one changed word does not match", () => {
    requirePf2eDataDir();
    const actor = JSON.parse(readFileSync(`${data.packsDir}/howl-of-the-wild-bestiary/warden-of-oceans-and-rivers.json`, "utf8"));
    const item = actor.items.find((i) => i.name === NAME);
    const { entries } = validateAuraEnterTable(shipped);
    expect(entries).toHaveLength(1);
    expect(descriptionHash(item.system.description.value)).toBe(entries[0].descriptionHash);
    expect(matchAuraEnterEntry(entries, item)).toBe(entries[0]);
    const edited = structuredClone(item);
    edited.system.description.value = edited.system.description.value.replace("24 hours", "23 hours");
    expect(matchAuraEnterEntry(entries, edited)).toBeNull();
  });
});
