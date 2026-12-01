import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import Ajv from "ajv";
import {
  validateProseEntry, validateProseTable, matchProseEntry, descriptionHash, hashText,
} from "../scripts/npc-prose-table.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const schema = load("data/schema/npc-prose-abilities.schema.json");
const table = load("data/npc-prose-abilities.json");
const byKey = (key) => table.find((e) => e.key === key);

const ajv = new Ajv({ allErrors: true, strict: false });
const ajvValidate = ajv.compile(schema);

const base = () => structuredClone(byKey("go-dark|will-o-wisp"));

describe("npc-prose-abilities schema validation (#984)", () => {
  it("the shipped table validates against the JSON schema and the runtime validator", () => {
    expect(ajvValidate(table), JSON.stringify(ajvValidate.errors)).toBe(true);
    expect(validateProseTable(table).problems).toEqual([]);
    expect(validateProseTable(table).entries).toHaveLength(table.length);
  });

  it("accepts a well-formed entry with each closed op", () => {
    const entry = base();
    entry.toggleVia = { kind: "manual" };
    entry.steps = [
      { op: "applyCondition", target: "self", slug: "concealed", duration: "untilToggledOff" },
      { op: "applyCondition", target: "self", slug: "dazzled", value: 1, duration: 60 },
      { op: "removeCondition", target: "self", slug: "hidden" },
      { op: "applyEffect", target: "self", rules: [{ key: "FlatModifier", selector: "ac", value: 1 }], duration: 60 },
      { op: "createZone", shape: "burst", distanceFeet: 10, center: "chosenPoint", terrain: { kind: "uneven", balanceDC: 20 }, duration: 600, followsSource: false },
      { op: "note", text: "GM adjudicates" },
    ];
    expect(validateProseEntry(entry)).toEqual([]);
    expect(ajvValidate([entry]), JSON.stringify(ajvValidate.errors)).toBe(true);
  });

  it("rejects an entry with an unknown op", () => {
    const entry = base();
    entry.steps = [{ op: "runScript", code: "x" }];
    expect(validateProseEntry(entry).join()).toMatch(/unknown op/);
    expect(ajvValidate([entry])).toBe(false);
  });

  it("rejects an entry missing a required field for its op", () => {
    const entry = base();
    entry.steps = [{ op: "createZone", shape: "burst", center: "self", terrain: { kind: "uneven" }, duration: 60, followsSource: false }];
    const problems = validateProseEntry(entry).join();
    expect(problems).toMatch(/distanceFeet/);
    expect(problems).toMatch(/balanceDC/);
    expect(ajvValidate([entry])).toBe(false);
  });

  it("rejects a disallowed rule element, a bad requirement, and an untoggled untilToggledOff", () => {
    const e1 = base();
    e1.steps = [{ op: "applyEffect", target: "self", rules: [{ key: "ChoiceSet" }], duration: 60 }];
    expect(validateProseEntry(e1).join()).toMatch(/not allowed/);
    const e2 = base();
    e2.requirements = ["enemyWithin:5"];
    expect(validateProseEntry(e2).join()).toMatch(/requirements/);
    const e3 = base();
    delete e3.toggleVia;
    e3.steps = [{ op: "applyCondition", target: "self", slug: "invisible", duration: "untilToggledOff" }];
    expect(validateProseEntry(e3).join()).toMatch(/needs toggleVia/);
  });

  it("drops a bad or duplicate entry but keeps the rest", () => {
    const bad = { ...base(), key: "bad|x", steps: [{ op: "nope" }] };
    const dup = base();
    const { entries, problems } = validateProseTable([base(), bad, dup]);
    expect(entries.map((e) => e.key)).toEqual(["go-dark|will-o-wisp"]);
    expect(problems.length).toBeGreaterThanOrEqual(2);
  });
});

describe("the first three table entries (#984)", () => {
  it("Go Dark: toggleVia rollOption go-dark, one action, not offered while already invisible", () => {
    const e = byKey("go-dark|will-o-wisp");
    expect(e.toggleVia).toEqual({ kind: "rollOption", domain: "all", option: "go-dark" });
    expect(e.cost).toBe(1);
    expect(e.requirements).toEqual(["notHasCondition:invisible"]);
    expect(e.limitations.length).toBeGreaterThan(0);
  });

  it("Belly Grease: createZone with kind uneven, balanceDC 18, duration 600s", () => {
    const e = byKey("belly-grease|slurk");
    expect(e.cost).toBe(3);
    expect(e.steps).toEqual([
      expect.objectContaining({ op: "createZone", shape: "emanation", distanceFeet: 5, duration: 600, followsSource: false, terrain: { kind: "uneven", balanceDC: 18 } }),
    ]);
  });

  it("Conjure Storm: rollOption toggle + a following 30-ft zone for flyers/swimmers excluding its source (resolved at execution time)", () => {
    const e = byKey("conjure-storm|dragon-turtle");
    expect(e.toggleVia).toEqual({ kind: "rollOption", domain: "all", option: "conjure-storm" });
    const zone = e.steps[0];
    expect(zone).toMatchObject({ op: "createZone", distanceFeet: 30, followsSource: true, duration: "untilToggledOff" });
    expect(zone.terrain).toEqual({ kind: "rubble", appliesToModes: ["fly", "swim"], excludeSource: true });
    expect(JSON.stringify(zone)).not.toMatch(/TokenId/);
  });

  const packs = "/home/cjohannsen/pf2e-data/packs/pf2e/pathfinder-monster-core";
  it.skipIf(!existsSync(packs))("each fixture hash matches the real compendium item text", () => {
    for (const [file, key] of [["will-o-wisp", "go-dark|will-o-wisp"], ["slurk", "belly-grease|slurk"], ["dragon-turtle", "conjure-storm|dragon-turtle"]]) {
      const real = JSON.parse(readFileSync(`${packs}/${file}.json`, "utf8")).items.find((i) => i.name === byKey(key).name);
      expect(descriptionHash(real.system.description.value), key).toBe(byKey(key).fixture.descriptionHash);
      expect(real.system.actions.value).toBe(byKey(key).fixture.cost);
    }
  });
});

describe("fixture-hash mismatch disables only that entry (#984, Review Focus)", () => {
  const item = (name, html) => ({ name, system: { description: { value: html } } });

  it("hashes the normalized text: markup and whitespace edits don't change it, wording edits do", () => {
    expect(descriptionHash("<p>The  wisp <strong>glows</strong></p>")).toBe(descriptionHash("<div>The wisp glows</div>"));
    expect(descriptionHash("<p>The wisp glows</p>")).not.toBe(descriptionHash("<p>The wisp glows dimly</p>"));
    expect(hashText("a")).toMatch(/^[0-9a-f]{14}$/);
  });

  it("a changed description for one entry does not disable a sibling entry", () => {
    const html = "<p>Original grease text.</p>";
    const a = { ...base(), key: "a|x", name: "Alpha", fixture: { name: "Alpha", cost: 1, descriptionHash: descriptionHash(html) } };
    const b = { ...base(), key: "b|x", name: "Beta", fixture: { name: "Beta", cost: 1, descriptionHash: descriptionHash(html) } };
    expect(matchProseEntry([a, b], item("Alpha", html)).entry).toBe(a);
    const changed = matchProseEntry([a, b], item("Alpha", "<p>Reworded text.</p>"));
    expect(changed).toEqual({ entry: null, stale: a });
    expect(matchProseEntry([a, b], item("Beta", html)).entry).toBe(b);
  });

  it("an item with no matching name matches nothing and is not stale", () => {
    expect(matchProseEntry(table, item("Totally Unlisted", "<p>x</p>"))).toEqual({ entry: null, stale: null });
  });
});
