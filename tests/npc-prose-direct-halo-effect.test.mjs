import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { validateProseTable, validateProseEntry } from "../scripts/npc-prose-table.mjs";

// #1593: Direct Halo's +1 status bonus follows the halo (a zone carrying Inspiring Presence's effect).
const table = JSON.parse(readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8"));
const entry = table.find((e) => e.key === "direct-halo|empyreal-dragon");
const step = entry.steps.find((s) => s.op === "deployAuraSource");

describe("shipped Direct Halo entry carries Inspiring Presence's effect (#1593)", () => {
  it("the deploy step carries the compendium effect, for everyone but the dragon, and validates", () => {
    expect(step.effect).toEqual({ uuid: "Compendium.pf2e.bestiary-effects.Item.tgF8r8uXyw3IFWBp", who: "notSource" });
    expect(step.auraName).toBe("Inspiring Presence");
    expect(validateProseEntry(entry)).toEqual([]);
    expect(validateProseTable(table).problems).toEqual([]);
  });

  it("the pinned hash is unchanged (the compendium text did not change)", () => {
    expect(entry.fixture.descriptionHash).toBe("0b595dbd25551e");
  });

  it("the limitations no longer say the bonus stays behind, and name the exclusion choice", () => {
    const text = entry.limitations.join("\n");
    expect(text).not.toMatch(/not re-centred/);
    expect(text).toMatch(/exclude creatures from the aura is not modelled/);
  });

  const pack = `${process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`}/bestiary-effects/effect-inspiring-presence-empyreal-dragon.json`;
  it.skipIf(!existsSync(pack))("the effect is the real +1 status bonus to saves and skill checks (pf2e data)", () => {
    const fx = JSON.parse(readFileSync(pack, "utf8"));
    expect(fx._id).toBe("tgF8r8uXyw3IFWBp");
    expect(fx.system.rules).toEqual([{ key: "FlatModifier", selector: ["saving-throw", "skill-check"], type: "status", value: 1 }]);
  });
});
