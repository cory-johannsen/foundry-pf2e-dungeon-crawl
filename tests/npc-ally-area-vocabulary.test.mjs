import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { validateAllyAreaTable, setAllyAreaTable } from "../scripts/npc-ally-area-table.mjs";
import { parseSelfAbility, describeNpcSelfAbility } from "../scripts/npc-self-parse.mjs";

// #1758: each reviewed entry is described to the model with its radius, the allies it would affect and (for
// Healing Pulse and Inspired Recitation) the heal and the immunity window.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-area-slice.json");
const { entries } = validateAllyAreaTable(load("data/npc-ally-area-effects.json"));

beforeAll(() => setAllyAreaTable(entries));
afterAll(() => setAllyAreaTable(null));

const itemFor = (entry) => slice.entries.find((f) => f.descriptionHash === entry.descriptionHash)?.item;

describe("ally-area vocabulary text (#1758)", () => {
  it("has a slice item for every entry", () => {
    for (const e of entries) expect(itemFor(e), e.key).toBeTruthy();
  });
  it("names the radius and the allies for every buff entry", () => {
    for (const e of entries.filter((x) => !x.heal)) {
      const d = parseSelfAbility(itemFor(e));
      expect(d?.family, e.key).toBe("allyEffectArea");
      const text = describeNpcSelfAbility(d, { allyNames: ["Ally A", "Ally B"], effectSummary: "a bonus", durationLabel: "1 round" });
      expect(text, e.key).toContain(e.distanceFeet === "scene" ? "on the scene (earshot not measured)" : `within ${e.distanceFeet} ft`); // #2270
      expect(text, e.key).toContain("Ally A, Ally B");
    }
  });
  it("describes Healing Pulse as a heal with its roll, its radius and its lockout", () => {
    const e = entries.find((x) => x.heal);
    const d = parseSelfAbility(itemFor(e));
    const text = describeNpcSelfAbility(d, { allyNames: ["Ally A"] });
    expect(text).toContain("heals 1 ally within 10 ft (Ally A) and itself for 5d8 HP");
    expect(text).toContain("cannot be used again for 1 min");
  });
  it("says each ally benefits once per window for Inspired Recitation", () => {
    const e = entries.find((x) => x.key.includes("inspired-recitation"));
    const d = parseSelfAbility(itemFor(e));
    expect(describeNpcSelfAbility(d, { allyNames: ["Ally A"], effectSummary: "+1 saves, 10 temporary HP", durationLabel: "1 minute" })).toContain("each ally benefits once per 10 min");
  });
});
