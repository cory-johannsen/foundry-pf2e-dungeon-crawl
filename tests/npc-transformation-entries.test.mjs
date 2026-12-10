import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { validateProseEntry, matchProseEntry, descriptionHash } from "../scripts/npc-prose-table.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #1909: a missing pf2e data directory skips; a present one at the wrong version fails.
const data = checkPf2eDataDir();

// #1077: the shipped transformation entries, checked against the real items.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = load("data/npc-prose-abilities.json");
const ajvValidate = new Ajv({ allErrors: true, strict: false }).compile(load("data/schema/npc-prose-abilities.schema.json"));
const isTransform = (e) => e.steps.some((s) => ["assumeForm", "leaveForm", "grantLinkedEffect"].includes(s.op));
const transforms = table.filter(isTransform);
const byKey = (key) => table.find((e) => e.key === key);

const packs = data.packsDir;
const REAL = [
  ["rushed-transformation|conspirator-dragon", "pathfinder-monster-core/conspirator-dragon-ancient-spellcaster.json"],
  ["rushed-transformation|vatumledor", "prey-for-death-bestiary/vatumledor.json"],
  ["revert-form|ugothol", "shades-of-blood-bestiary/book-2-the-broken-palace/glormungost.json"],
  ["crystalline-dust-form|axiomite", "pathfinder-monster-core/axiomite.json"],
];

describe("transformation entries (#1077)", () => {
  it("every transformation entry validates under both validators", () => {
    expect(transforms.length).toBeGreaterThanOrEqual(4);
    for (const entry of transforms) {
      expect(validateProseEntry(entry), entry.key).toEqual([]);
      expect(ajvValidate([entry]), `${entry.key}: ${JSON.stringify(ajvValidate.errors)}`).toBe(true);
    }
  });

  it("Rushed Transformation: cloned Humanoid Form minus the +4 Deception status bonus, 1 minute, Dismiss, scraps, once per hour", () => {
    for (const key of ["rushed-transformation|conspirator-dragon", "rushed-transformation|vatumledor"]) {
      const e = byKey(key);
      expect(e.cost).toBe(3);
      expect(e.requirements).toEqual(["notInForm"]);
      expect(e.steps).toHaveLength(1);
      expect(e.steps[0]).toMatchObject({
        op: "assumeForm", base: { pack: "pf2e.spell-effects", name: "Spell Effect: Humanoid Form" }, durationSeconds: 60, dismissCost: 1, scraps: true,
        removeRules: [{ key: "FlatModifier", selector: "deception", slug: "humanoid-form-status-bonus" }],
      });
      expect(e.limitations.length).toBeGreaterThan(0);
    }
  });

  it("Revert Form: needs a form, free, leaves it and grants the linked +2 effect", () => {
    const e = byKey("revert-form|ugothol");
    expect(e.cost).toBe(0);
    expect(e.requirements).toEqual(["inForm"]);
    expect(e.steps).toEqual([{ op: "leaveForm" }, { op: "grantLinkedEffect", uuid: "Compendium.pf2e.bestiary-effects.Item.Effect: Revert Form" }]);
  });

  it("Crystalline Dust Form: fly 40, tiny, no Strikes, Dismiss for an action, no duration", () => {
    const step = byKey("crystalline-dust-form|axiomite").steps[0];
    expect(step.rules).toEqual([{ key: "BaseSpeed", selector: "fly", value: 40 }, { key: "CreatureSize", value: "tiny" }]);
    expect(step).toMatchObject({ dismissCost: 1, restricts: ["melee-attack", "ranged-attack"] });
    expect(step.durationSeconds).toBeUndefined();
  });

  it.skipIf(data.missing)("each entry matches its real item by hash, and a one-character edit makes it stale", () => {
    requirePf2eDataDir();
    for (const [key, file] of REAL) {
      const entry = byKey(key);
      const real = JSON.parse(readFileSync(`${packs}/${file}`, "utf8")).items.find((i) => i.name === entry.name);
      expect(descriptionHash(real.system.description.value), key).toBe(entry.fixture.descriptionHash);
      expect(matchProseEntry(table, real).entry?.key, key).toBe(key);
      const edited = { ...real, system: { ...real.system, description: { value: `${real.system.description.value}x` } } };
      const result = matchProseEntry(table, edited);
      expect(result.entry, key).toBeNull();
      expect(result.stale, key).not.toBeNull();
    }
  });

  it.skipIf(data.missing)("the cited base and linked effects exist in the pf2e packs with the rule elements the reviewer notes cite", () => {
    requirePf2eDataDir();
    const humanoid = JSON.parse(readFileSync(`${packs}/spell-effects/spell-effect-humanoid-form.json`, "utf8"));
    expect(humanoid.name).toBe("Spell Effect: Humanoid Form");
    expect(humanoid.system.rules.some((r) => r.key === "FlatModifier" && r.selector === "deception" && r.slug === "humanoid-form-status-bonus")).toBe(true);
    expect(humanoid.system.rules.some((r) => r.key === "ChoiceSet" && r.flag === "humanoidForm")).toBe(true);
    const revert = JSON.parse(readFileSync(`${packs}/bestiary-effects/effect-revert-form.json`, "utf8"));
    expect(revert.name).toBe("Effect: Revert Form");
    expect(revert.system.rules[0]).toMatchObject({ key: "FlatModifier", type: "status", value: 2 });
    expect(revert.system.duration).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-start" });
  });

  it.skipIf(data.missing)("no other NPC self-ability parser also claims these items (no duplicate candidate)", () => {
    requirePf2eDataDir();
    for (const [key, file] of REAL) {
      const real = JSON.parse(readFileSync(`${packs}/${file}`, "utf8")).items.find((i) => i.name === byKey(key).name);
      expect(parseSelfAbility(real), key).toBeNull();
    }
  });
});
