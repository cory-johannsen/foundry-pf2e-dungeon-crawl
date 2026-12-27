// #2790: the wiring red. A live-shaped Anophilex and a bleeding opponent, through the real loader, conditionFactsOf and buildCandidateList.
import { describe, it, expect, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { buildCandidateList } from "../scripts/agent-candidates.mjs";
import { loadStrikeRiderTable, setStrikeRiderTable, riderFor, getStrikeRiderTable, conditionFactsOf } from "../scripts/strike-target-riders.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

const data = checkPf2eDataDir();
const src = readCombatSource();
const cond = (damageType) => ({ slug: "persistent-damage", type: "condition", system: { slug: "persistent-damage", persistent: { damageType } } });
afterEach(() => { setStrikeRiderTable(null); vi.unstubAllGlobals(); });

describe("#2790 wiring", () => {
  it("the shipped table loads through fetch and drives the real candidate list for a live-shaped Anophilex", async () => {
    vi.stubGlobal("fetch", async (url) => {
      expect(String(url)).toBe("modules/pf2e-dungeon-crawl/data/strike-target-riders.json");
      return { ok: true, json: async () => JSON.parse(readFileSync(new URL("../data/strike-target-riders.json", import.meta.url), "utf8")) };
    });
    expect((await loadStrikeRiderTable()).length).toBe(2);
    expect(getStrikeRiderTable().length).toBe(2);
    if (data.missing) return;
    requirePf2eDataDir();
    const doc = JSON.parse(readFileSync(`${data.packsDir}/bastion-of-blasphemies-bestiary/adventure-toolbox/anophilex.json`, "utf8"));
    const anophilex = { name: "Anophilex", items: new Set(doc.items), conditions: [] };
    const target = { name: "Hero", conditions: new Set([cond("bleed")]) };
    const riders = riderFor(anophilex, getStrikeRiderTable());
    const opponents = [
      { id: "bleeder", name: "Hero", distanceSquares: 1, hasLineOfSight: true, ...(conditionFactsOf(target) ? { conditionFacts: conditionFactsOf(target) } : {}) },
      { id: "healthy", name: "Rogue", distanceSquares: 1, hasLineOfSight: true },
    ];
    const list = buildCandidateList({ opponents, readyActions: [{ slug: "jaws", label: "Jaws", variantCount: 3, reachSquares: 1 }], riders, turnState: { actionsRemaining: 3, mapIncrement: 0 } });
    const strikes = list.filter((c) => c.type === "strike");
    expect(strikes.find((c) => c.targetId === "bleeder").preferred).toBe(true);
    expect(strikes.find((c) => c.targetId === "bleeder").summary).toContain("Drain Blood");
    expect(strikes.find((c) => c.targetId === "healthy")).not.toHaveProperty("preferred");
  });

  it("dungeon-combat.mjs loads the table, builds the opponent conditionFacts and passes riders (call-through lines)", () => {
    expect(src).toContain("loadStrikeRiderTable()");
    expect(src).toMatch(/conditionFactsOf\(c\.actor\)/);
    expect(src).toMatch(/riders: riderFor\(combatant\.actor/);
  });
});
