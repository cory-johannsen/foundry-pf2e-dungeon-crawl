import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { validateProseEntry, matchProseEntry, descriptionHash } from "../scripts/npc-prose-table.mjs";
import { expandForms, formSpeedRules, strikeReplaced, actorSpeedsOf } from "../scripts/form-strikes.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #1931: Change Shape for the Barghest and Greater Barghest, checked against the real 8.7.2 items.
const data = checkPf2eDataDir();
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = load("data/npc-prose-abilities.json");
const ajvValidate = new Ajv({ allErrors: true, strict: false }).compile(load("data/schema/npc-prose-abilities.schema.json"));
const entry = table.find((e) => e.key === "change-shape|greater-barghest");
const actorWith = (flag) => ({ getFlag: (_ns, k) => (k === "changeShapeGoblinoid" ? flag : undefined) });
const offered = (flag) => expandForms(entry.steps[0], actorWith(flag)).map((f) => f.slug);

describe("Barghest Change Shape entry (#1931)", () => {
  it("validates under both validators; one assumeForm step, Dismiss for 1 action", () => {
    expect(entry).toBeTruthy();
    expect(validateProseEntry(entry)).toEqual([]);
    expect(ajvValidate([entry]), JSON.stringify(ajvValidate.errors)).toBe(true);
    expect(entry).toMatchObject({ cost: 1, requirements: [] });
    expect(entry.steps[0]).toMatchObject({ op: "assumeForm", dismissCost: 1 });
  });

  it("with the flag set only that goblinoid form and the wolf form are offered; no flag or an unknown value offers the wolf only", () => {
    expect(offered("goblin")).toEqual(["goblin", "wolf"]);
    expect(offered("hobgoblin")).toEqual(["hobgoblin", "wolf"]);
    expect(offered("bugbear")).toEqual(["bugbear", "wolf"]);
    expect(offered(undefined)).toEqual(["wolf"]);
    expect(offered("ogre")).toEqual(["wolf"]);
  });

  it("goblinoid forms: Speed 20, jaws and claw replaced; only the goblin is Small", () => {
    const forms = Object.fromEntries(entry.steps[0].forms.map((f) => [f.slug, f]));
    for (const slug of ["goblin", "hobgoblin", "bugbear"]) {
      expect(forms[slug].speeds).toEqual({ land: 20 });
      expect(forms[slug].replacesStrikes).toEqual(["jaws", "claw"]);
    }
    expect(forms.goblin.rules).toEqual([{ key: "CreatureSize", value: "sm" }]);
    expect(forms.hobgoblin.rules).toBeUndefined();
    expect(forms.bugbear.rules).toBeUndefined();
  });

  it("wolf form clones Effect: Wolf Shape and keeps the barghest's Strikes", () => {
    const wolf = entry.steps[0].forms.find((f) => f.slug === "wolf");
    expect(wolf.base).toEqual({ pack: "pf2e.bestiary-effects", name: "Effect: Wolf Shape" });
    expect(wolf.replacesStrikes).toBeUndefined();
    expect(wolf.speeds).toBeUndefined();
  });

  it("the Greater Barghest's jaws and claw are unusable in goblinoid form and usable in wolf form; the own Speed drops to 20", () => {
    const jaws = { id: "j", slug: "jaws" };
    const claw = { id: "c", slug: "claw" };
    const actor = { items: new Map([["j", jaws], ["c", claw]]) };
    const strike = (item) => ({ type: "strike", item });
    const goblin = { replacesStrikes: ["jaws", "claw"] };
    expect([strike(jaws), strike(claw)].map((a) => strikeReplaced(goblin, actor, a))).toEqual([true, true]);
    const wolf = {};
    expect([strike(jaws), strike(claw)].map((a) => strikeReplaced(wolf, actor, a))).toEqual([false, false]);
    expect(formSpeedRules({ land: 35 }, { land: 20 })).toEqual([{ key: "FlatModifier", selector: "land-speed", type: "untyped", value: -15 }]);
    expect(formSpeedRules(actorSpeedsOf({ system: { attributes: { speed: { value: 25, otherSpeeds: [] } } } }), { land: 20 })).toEqual([{ key: "FlatModifier", selector: "land-speed", type: "untyped", value: -5 }]);
  });

  it.skipIf(data.missing)("matches the real Greater Barghest and Barghest items by hash; Wolf Shape exists with the rules the reviewer cites; the creatures' Strikes are jaws and claw", () => {
    requirePf2eDataDir();
    for (const file of ["pathfinder-bestiary/greater-barghest.json", "pathfinder-bestiary/barghest.json"]) {
      const actor = JSON.parse(readFileSync(`${data.packsDir}/${file}`, "utf8"));
      const real = actor.items.find((i) => i.name === "Change Shape");
      expect(descriptionHash(real.system.description.value), file).toBe(entry.fixture.descriptionHash);
      expect(matchProseEntry(table, real).entry?.key, file).toBe(entry.key);
      expect(actor.items.filter((i) => i.type === "melee").map((i) => i.system.slug ?? i.name.toLowerCase()), file).toEqual(["jaws", "claw"]);
    }
    const wolf = JSON.parse(readFileSync(`${data.packsDir}/bestiary-effects/effect-wolf-shape.json`, "utf8"));
    expect(wolf.system.rules.map((r) => r.key)).toEqual(["BaseSpeed", "GrantItem", "Note"]);
    expect(wolf.system.rules[0]).toMatchObject({ selector: "land", value: 40 });
    const text = JSON.parse(readFileSync(`${data.packsDir}/pathfinder-bestiary/greater-barghest.json`, "utf8")).items.find((i) => i.name === "Change Shape").system.description.value;
    expect(text).toMatch(/loses its jaws and claw Strikes, it becomes Small if it is a goblin, and its Speed changes to 20 feet/);
    expect(text).toMatch(/Speed changes to 40 feet and its jaws gain/);
  });
});
