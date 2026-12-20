import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { parseSaveAbility } from "../scripts/npc-ability-parse.mjs";
import { validateSaveOverridesTable, setSaveOverridesTable } from "../scripts/npc-save-overrides-table.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { abilityRequiresHold } from "../scripts/combat-primitives.mjs";

// #2874 Task 1: the four Poltergeist Frighten texts (pf2e 8.7.2) as reviewed rows pinned by hash. Compendium shape: item.system.*;
// the roll-option gate reads the live actor's getRollOptions() (an Array of strings, `self:condition:invisible` while Invisible).
const ITEMS = JSON.parse(readFileSync(new URL("./fixtures/poltergeist-frighten-items.json", import.meta.url), "utf8"));
const { entries, problems } = validateSaveOverridesTable(JSON.parse(readFileSync(new URL("../data/npc-save-overrides.json", import.meta.url), "utf8")));
const PINS = { "Poltergeist": ["00beca5b0e1072", 21], "Poltergeist (Holy Hand)": ["04ef373f2f8b4e", 21], "Watchtower Poltergeist": ["10390c5045d674", 33], "Saggorak Poltergeist": ["17afd51d7381ae", 33] };
beforeEach(() => setSaveOverridesTable(entries));
afterEach(() => setSaveOverridesTable([]));
const item = (who) => ({ ...structuredClone(ITEMS[who]) });
const conds = (d) => d.conditions.map((c) => [c.slug, c.value, c.durationSeconds]);

describe("the four Frighten rows", () => {
  it("the shipped table validates", () => expect(problems).toEqual([]));
  for (const [who, [hash, dc]] of Object.entries(PINS)) {
    describe(who, () => {
      const d = () => parseSaveAbility(item(who), { siblings: [] });
      it("is pinned to the pack text's hash and reads as an auto override", () => {
        expect(descriptionHash(item(who).system.description.value)).toBe(hash);
        expect(d()).toMatchObject({ mode: "auto", family: "override", save: "will", dc, shape: { areaType: "emanation", distanceFeet: 30 } });
      });
      it("degrees: success none with 1 minute immunity, failure Frightened 2, critical failure Frightened 2 and Fleeing while frightened", () => {
        const g = d().degrees;
        expect(g.criticalSuccess.none).toBe(true);
        expect(g.criticalSuccess.immuneSeconds).toBe(60);
        expect(g.success.none).toBe(true);
        expect(g.success.immuneSeconds).toBe(60);
        expect(conds(g.failure)).toEqual([["frightened", 2, null]]);
        expect(conds(g.criticalFailure)).toEqual([["frightened", 2, null], ["fleeing", null, "while:frightened"]]);
      });
      it("is offered only while the poltergeist is Invisible", () => {
        const req = d().requires;
        expect(req).toEqual({ kind: "rollOption", option: "self:condition:invisible" });
        expect(abilityRequiresHold({ getRollOptions: () => ["self:condition:invisible", "x"] }, req)).toBe(true);
        expect(abilityRequiresHold({ getRollOptions: () => ["x"] }, req)).toBe(false);
        expect(abilityRequiresHold({}, req)).toBe(false);
      });
      it("a changed text drops the row", () => {
        const it2 = item(who); it2.system.description.value = it2.system.description.value.replace("30 feet", "40 feet");
        expect(parseSaveAbility(it2, { siblings: [] })?.family).not.toBe("override");
      });
    });
  }
});
