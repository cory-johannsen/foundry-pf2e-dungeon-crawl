// #4483: module.mjs wiring of the scratch burst centre option (source pins) and the load-time rule (no `game` read at load).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
const leaf = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");

describe("module.mjs", () => {
  it("imports the leaf, the provider and the production placement readers", () => {
    expect(src).toMatch(/import \{ setBurstCenter, clearBurstCenter \} from "\.\/scratch-burst-center\.mjs";/);
    expect(src).toMatch(/import \{ createBurstCenterProvider \} from "\.\/scratch-burst-centers\.mjs";/);
    expect(src).toMatch(/import \{ burstPlacementsFor \} from "\.\/npc-basic-burst-execute\.mjs";/);
    expect(src).toMatch(/import \{ areaSpellPlacementsForCandidate, npcAbilityBurstPlacements \} from "\.\/scratch-area-placements\.mjs";/); // #4521: the import gained the alternate-burst reader
  });
  it("builds the provider over burstPlacementsFor and areaSpellPlacementsForCandidate", () => {
    expect(src).toMatch(/const BURST_CENTERS = createBurstCenterProvider\(\{[\s\S]*?burstPlacementsFor\(combat, combatant, item, picked, BASIC_BURST_CORE\)[\s\S]*?areaSpellPlacementsForCandidate\(combat, combatant, picked\)[\s\S]*?npcBurstPlacements: \(combat, combatant, picked\) => npcAbilityBurstPlacements\(combat, combatant, picked\)/);
  });
  it("registers the combat-delete cleanup once, through safeRegister at ready, AFTER the main updateCombat handler", () => {
    expect(src.match(/safeRegister\("burstCenterCleanup"/g)).toHaveLength(1);
    expect(src).toMatch(/Hooks\.once\("ready", \(\) => safeRegister\("burstCenterCleanup", \(\) => Hooks\.on\("deleteCombat", \(combat\) => \{[\s\S]*?clearBurstCenter\(combat\?\.id\)/);
    expect(src.indexOf('safeRegister("burstCenterCleanup"')).toBeGreaterThan(src.indexOf('Hooks.on("updateCombat", async (combat, changes) => {'));
  });
});

describe("the new leaves read nothing at load", () => {
  for (const f of ["scratch-burst-center.mjs", "scratch-burst-centers.mjs"]) {
    it(`${f} has no game or socket read at the top level`, () => {
      const body = leaf(f).replace(/\/\*[\s\S]*?\*\//g, "");
      expect(body).not.toMatch(/\bgame\./);
      expect(body).not.toMatch(/\bsocket\b/);
    });
  }
  it("scratch-burst-center.mjs imports nothing", () => {
    expect(leaf("scratch-burst-center.mjs")).not.toMatch(/^import /m);
  });
  it("dungeon-combat.mjs is not mentioned by either new leaf", () => {
    for (const f of ["scratch-burst-center.mjs", "scratch-burst-centers.mjs"]) expect(leaf(f)).not.toMatch(/dungeon-combat\.mjs"/);
  });
});
