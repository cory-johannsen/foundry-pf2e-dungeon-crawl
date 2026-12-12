import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { validateProseEntry, matchProseEntry, descriptionHash } from "../scripts/npc-prose-table.mjs";
import { formSpeedRules, actorSpeedsOf, expandForms } from "../scripts/form-strikes.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #1931: Change Shape for the Quasit and the Barrow Quasit, checked against the real 8.7.2 items.
const data = checkPf2eDataDir();
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = load("data/npc-prose-abilities.json");
const ajvValidate = new Ajv({ allErrors: true, strict: false }).compile(load("data/schema/npc-prose-abilities.schema.json"));
const byKey = (key) => table.find((e) => e.key === key);
const quasit = byKey("change-shape|quasit");
const barrow = byKey("change-shape|barrow-quasit");
const form = (entry, slug) => entry.steps[0].forms.find((f) => f.slug === slug);
const strikeOf = (entry, slug, strikeSlug) => form(entry, slug).rules.find((r) => r.key === "Strike" && r.slug === strikeSlug);
const dmg = (s) => [s.damage.base.dice, s.damage.base.die, s.damage.base.modifier, s.damage.base.damageType];

const REAL = [
  ["change-shape|quasit", "pathfinder-bestiary/quasit.json"],
  ["change-shape|barrow-quasit", "pfs-season-2-bestiary/2-15/barrow-quasit.json"],
];

describe("Quasit and Barrow Quasit Change Shape entries (#1931)", () => {
  it("both validate under both validators, one assumeForm step with four forms, Dismiss for 1 action", () => {
    for (const e of [quasit, barrow]) {
      expect(e, e?.key).toBeTruthy();
      expect(validateProseEntry(e), e.key).toEqual([]);
      expect(ajvValidate([e]), `${e.key}: ${JSON.stringify(ajvValidate.errors)}`).toBe(true);
      expect(e.cost).toBe(1);
      expect(e.requirements).toEqual([]);
      expect(e.steps).toHaveLength(1);
      expect(e.steps[0]).toMatchObject({ op: "assumeForm", dismissCost: 1 });
      expect(e.steps[0].forms.map((f) => f.slug)).toEqual(["bat", "centipede", "toad", "wolf"]);
      expect(e.steps[0].forms.every((f) => f.replacesStrikes === "all")).toBe(true);
      expect(e.limitations.length).toBeGreaterThan(0);
    }
    expect(quasit.fixture.descriptionHash).not.toBe(barrow.fixture.descriptionHash);
  });

  it("Quasit Strikes: Bat fangs and wing, Centipede mandibles + 1d4 poison, Toad jaws, Wolf jaws + Knockdown note", () => {
    const fangs = strikeOf(quasit, "bat", "fangs");
    expect([fangs.attackModifier, ...dmg(fangs), fangs.traits]).toEqual([7, 1, "d4", -1, "piercing", undefined]);
    const wing = strikeOf(quasit, "bat", "wing");
    expect([wing.attackModifier, ...dmg(wing), wing.traits]).toEqual([7, 1, "d4", -1, "bludgeoning", ["agile"]]);
    const mand = strikeOf(quasit, "centipede", "mandibles");
    expect([mand.attackModifier, ...dmg(mand), mand.traits]).toEqual([7, 0, "d4", 1, "piercing", ["poison"]]);
    expect(form(quasit, "centipede").rules.find((r) => r.key === "DamageDice")).toEqual({ key: "DamageDice", selector: "mandibles-damage", damageType: "poison", diceNumber: 1, dieSize: "d4" });
    expect([7, 0, "d4", 1, "bludgeoning"]).toEqual([strikeOf(quasit, "toad", "jaws").attackModifier, ...dmg(strikeOf(quasit, "toad", "jaws"))]);
    expect(dmg(strikeOf(quasit, "wolf", "jaws"))).toEqual([1, "d10", -1, "piercing"]);
    expect(form(quasit, "wolf").rules.find((r) => r.key === "Note")).toMatchObject({ selector: "jaws-damage", text: "PF2E.NPC.Abilities.Glossary.Knockdown" });
  });

  it("Barrow Quasit: attack +10, the stronger damage per form, same Speeds", () => {
    expect(["fangs", "wing"].map((s) => [strikeOf(barrow, "bat", s).attackModifier, ...dmg(strikeOf(barrow, "bat", s)), strikeOf(barrow, "bat", s).traits])).toEqual([
      [10, 1, "d8", 0, "piercing", ["agile"]], [10, 1, "d6", 0, "bludgeoning", ["agile"]],
    ]);
    const mand = strikeOf(barrow, "centipede", "mandibles");
    expect([mand.attackModifier, ...dmg(mand)]).toEqual([10, 0, "d4", 2, "piercing"]);
    expect(form(barrow, "centipede").rules.find((r) => r.key === "DamageDice").dieSize).toBe("d6");
    expect(dmg(strikeOf(barrow, "toad", "jaws"))).toEqual([0, "d4", 2, "bludgeoning"]);
    expect(dmg(strikeOf(barrow, "wolf", "jaws"))).toEqual([2, "d6", 0, "piercing"]);
    for (const slug of ["bat", "centipede", "toad", "wolf"]) expect(form(barrow, slug).speeds).toEqual(form(quasit, slug).speeds);
  });

  it("senses and size: echolocation on the Bat, imprecise scent 30 on the Toad and Wolf, Medium Wolf", () => {
    expect(form(quasit, "bat").rules.find((r) => r.key === "Sense")).toMatchObject({ selector: "echolocation", range: 40 });
    for (const slug of ["toad", "wolf"]) expect(form(quasit, slug).rules.find((r) => r.key === "Sense")).toEqual({ key: "Sense", selector: "scent", acuity: "imprecise", range: 30 });
    expect(form(quasit, "wolf").rules.find((r) => r.key === "CreatureSize")).toEqual({ key: "CreatureSize", value: "med" });
    expect(form(quasit, "bat").rules.some((r) => r.key === "CreatureSize")).toBe(false);
  });

  it("Speeds from the Quasit's own 15, fly 35: Toad is 5 with no fly, Wolf 40 + climb 10 with no fly, Bat fly 30", () => {
    const own = actorSpeedsOf({ system: { attributes: { speed: { value: 15, otherSpeeds: [{ type: "fly", value: 35 }] } } } });
    const deltas = (slug) => formSpeedRules(own, form(quasit, slug).speeds).map((r) => `${r.key}:${r.selector}:${r.value}`);
    expect(deltas("bat")).toEqual(["FlatModifier:fly-speed:-5"]);
    expect(deltas("centipede")).toEqual(["FlatModifier:land-speed:-5", "FlatModifier:fly-speed:-35", "BaseSpeed:climb:10"]);
    expect(deltas("toad")).toEqual(["FlatModifier:land-speed:-10", "FlatModifier:fly-speed:-35"]);
    expect(deltas("wolf")).toEqual(["BaseSpeed:land:40", "FlatModifier:fly-speed:-35", "BaseSpeed:climb:10"]);
  });

  it("every form expands to a valid single-form step", () => {
    const steps = expandForms(quasit.steps[0], { getFlag: () => undefined }).map((f) => f.step);
    expect(steps).toHaveLength(4);
    for (const step of steps) expect(validateProseEntry({ ...quasit, steps: [step] }).filter((p) => !/forms/.test(p))).toEqual([]);
  });

  it.skipIf(data.missing)("each entry matches its real item by hash, and the Quasit's numbers match the item's own Strike rules", () => {
    requirePf2eDataDir();
    for (const [key, file] of REAL) {
      const entry = byKey(key);
      const real = JSON.parse(readFileSync(`${data.packsDir}/${file}`, "utf8")).items.find((i) => i.name === entry.name);
      expect(descriptionHash(real.system.description.value), key).toBe(entry.fixture.descriptionHash);
      expect(matchProseEntry(table, real).entry?.key, key).toBe(key);
      expect(matchProseEntry(table, { ...real, system: { ...real.system, description: { value: `${real.system.description.value}x` } } }).entry, key).toBeNull();
    }
    const real = JSON.parse(readFileSync(`${data.packsDir}/pathfinder-bestiary/quasit.json`, "utf8")).items.find((i) => i.name === "Change Shape");
    const own = real.system.rules.filter((r) => r.key === "Strike");
    for (const r of own) {
      const formSlug = r.predicate[0].replace("change-shape:", "");
      const mine = strikeOf(quasit, formSlug, r.slug);
      expect(mine, `${formSlug}/${r.slug}`).toBeTruthy();
      expect({ ...mine }).toEqual({ ...r, predicate: undefined });
    }
    expect(own).toHaveLength(5);
  });

  it.skipIf(data.missing)("the creatures' own Speeds are the ones the deltas assume (15, fly 35) and their own Strike is the claw", () => {
    requirePf2eDataDir();
    for (const file of ["pathfinder-bestiary/quasit.json", "pfs-season-2-bestiary/2-15/barrow-quasit.json"]) {
      const actor = JSON.parse(readFileSync(`${data.packsDir}/${file}`, "utf8"));
      expect(actor.system.attributes.speed).toMatchObject({ value: 15, otherSpeeds: [{ type: "fly", value: 35 }] });
      expect(actor.items.filter((i) => i.type === "melee").map((i) => i.name)).toEqual(["Claw"]);
    }
  });
});
