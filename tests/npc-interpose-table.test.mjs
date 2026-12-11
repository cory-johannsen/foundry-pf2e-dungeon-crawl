import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { parseRequirementClause, parseSelfAbility } from "../scripts/npc-self-parse.mjs";
import { validateAllySingleTable, allySingleEntryFor, descriptorFromSingleEntry } from "../scripts/npc-ally-single-table.mjs";

// #1673: Interpose (Chakanaj, Tattoo Guardian, Thorn Guardian) against the real pf2e 8.7.2 items
// (tests/fixtures/npc-interpose-slice.json), and the bond-lifecycle abilities that stay unmodeled (#2011).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-interpose-slice.json");
const textOf = (f) => f.item.system.description.value;
const plain = (f) => textOf(f).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("the slice of real pf2e items", () => {
  it("holds exactly the three Interpose items, each hashed as recorded, 1 action, no frequency", () => {
    expect(slice.entries.map((f) => f.actors[0])).toEqual(["Chakanaj", "Tattoo Guardian", "Thorn Guardian"]);
    expect(new Set(slice.entries.map((f) => f.descriptionHash)).size).toBe(3);
    for (const f of slice.entries) {
      expect(f.name).toBe("Interpose");
      expect(descriptionHash(textOf(f))).toBe(f.descriptionHash);
      expect(f.item.system.actions.value).toBe(1);
      expect(f.item.system.actionType.value).toBe("action");
      expect(f.item.system.frequency).toBeNull();
      expect(f.item.system.traits.value).toEqual([]);
    }
  });
  it("each text names its pinned requirement and links Effect: Interpose", () => {
    const want = { Chakanaj: "is Bonded with a Host", "Tattoo Guardian": "is Bonded with or adjacent to its ward", "Thorn Guardian": "is Bonded with or adjacent to its ward" };
    for (const f of slice.entries) {
      expect(plain(f), f.actors[0]).toContain(`Requirements The ${f.actors[0].toLowerCase()} ${want[f.actors[0]]}`);
      expect(textOf(f), f.actors[0]).toContain("@UUID[Compendium.pf2e.bestiary-effects.Item.Effect: Interpose]");
      expect(plain(f), f.actors[0]).toMatch(/\+2 circumstance bonus to AC until the start of the (?:chakanaj|guardian|thorn guardian)'s next turn\./);
    }
  });
  it("the requirement wordings parse to the two bond predicates", () => {
    const want = { Chakanaj: "bondedWithHost", "Tattoo Guardian": "bondedOrAdjacentToWard", "Thorn Guardian": "bondedOrAdjacentToWard" };
    for (const f of slice.entries) {
      const req = /<strong>Requirements<\/strong>\s*([^<]+)</.exec(textOf(f))[1];
      expect(parseRequirementClause(req), f.actors[0]).toEqual({ type: want[f.actors[0]] });
    }
  });
  it("Effect: Interpose is the +2 circumstance AC modifier for 1 round, expiring at turn start", () => {
    expect(slice.effects).toHaveLength(1);
    const [x] = slice.effects;
    expect(x).toMatchObject({ id: "7PjBr9LsVB0Jjzyu", name: "Effect: Interpose" });
    expect(x.system.duration).toEqual({ expiry: "turn-start", sustained: false, unit: "rounds", value: 1 });
    expect(x.system.rules).toEqual([{ key: "FlatModifier", selector: "ac", type: "circumstance", value: 2 }]);
  });
});

describe("the bond-lifecycle abilities stay unmodeled (#2011)", () => {
  it("lists Bond with Host or Ward, Peel Away, Fly Free and Retaliate, none parsed as a self-effect", () => {
    const names = new Set(slice.unmodeled.map((f) => f.name === "Bond with Host" || f.name === "Bond with Ward" ? "Bond with Host or Ward" : f.name));
    expect([...names].sort()).toEqual(["Bond with Host or Ward", "Fly Free", "Peel Away", "Retaliate"]);
    expect(slice.unmodeled).toHaveLength(9);
    for (const f of slice.unmodeled) {
      expect(descriptionHash(textOf(f)), `${f.actors[0]} ${f.name}`).toBe(f.descriptionHash);
      expect(parseSelfAbility(f.item), `${f.actors[0]} ${f.name}`).toBeNull();
    }
  });
});

// ---- the table entries (Task 3) ----

const raw = load("data/npc-ally-single-effects.json");
const schema = load("data/schema/npc-ally-single-effects.schema.json");
const { entries: allEntries, problems } = validateAllySingleTable(raw);
const entries = allEntries.filter((e) => e.name === "Interpose");
const withText = (f, desc) => ({ ...f.item, system: { ...f.item.system, description: { value: desc } } });
const REQ = { Chakanaj: "bondedWithHost", "Tattoo Guardian": "bondedOrAdjacentToWard", "Thorn Guardian": "bondedOrAdjacentToWard" };

describe("the Interpose entries", () => {
  it("the shipped table validates (schema and runtime) with exactly three Interpose entries", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries.map((e) => e.key)).toEqual(["ally-single|interpose-chakanaj", "ally-single|interpose-tattoo-guardian", "ally-single|interpose-thorn-guardian"]);
  });
  it("each entry matches exactly its real item; a one-word change, another name or another creature's hash matches none", () => {
    for (const f of slice.entries) {
      const hits = entries.filter((e) => e.name === f.name && e.descriptionHash === descriptionHash(textOf(f)));
      expect(hits, f.actors[0]).toHaveLength(1);
      expect(allySingleEntryFor(f.item, entries)).toBe(hits[0]);
      expect(hits[0].cost).toBe(1);
      expect(hits[0].fixture).toEqual({ name: "Interpose", cost: 1, descriptionHash: f.descriptionHash });
      const changed = textOf(f).replace("+2", "+3");
      expect(changed).not.toBe(textOf(f));
      expect(allySingleEntryFor(withText(f, changed), entries), f.actors[0]).toBeNull();
      expect(allySingleEntryFor({ ...f.item, name: "Interpose!" }, entries)).toBeNull();
    }
  });
  it("targets the bond record only: bond-target, no range, the creature's bond requirement, the compendium effect", () => {
    for (const f of slice.entries) {
      const e = entries.find((x) => x.descriptionHash === f.descriptionHash);
      expect(e.targetFilter, f.actors[0]).toBe("bond-target");
      expect(e.rangeFeet, f.actors[0]).toBeNull();
      expect(e.requirements, f.actors[0]).toEqual([{ type: REQ[f.actors[0]] }]);
      expect(e.effectUuid).toBe("Compendium.pf2e.bestiary-effects.Item.7PjBr9LsVB0Jjzyu");
      expect(e.effectUuid.endsWith(slice.effects[0].id)).toBe(true);
      expect(e.reviewer.length).toBeGreaterThan(10);
      expect(e.tempHp ?? e.heal ?? e.choices ?? e.immunityWindow ?? e.filters).toBeUndefined();
    }
  });
  it("builds the allyEffectSingle descriptor with the bond requirement and a null range", () => {
    const e = entries[0];
    expect(descriptorFromSingleEntry(e)).toMatchObject({
      family: "allyEffectSingle", cost: 1, requirements: [{ type: "bondedWithHost" }],
      params: { rangeFeet: null, targetFilter: "bond-target", effectUuid: e.effectUuid }, allySingleEntryKey: e.key,
    });
  });
});

describe("the validator and schema for bond-target", () => {
  const base = () => structuredClone(entries[1]);
  const check = (mutate) => {
    const e = base();
    mutate(e);
    return validateAllySingleTable({ entries: [e] }).problems.join("\n");
  };
  const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
  const schemaOk = (mutate) => {
    const e = base();
    mutate(e);
    return validate({ version: 1, entries: [e] });
  };
  it("accepts the entry and rejects bond-target with a range", () => {
    expect(check(() => {})).toBe("");
    expect(schemaOk(() => {})).toBe(true);
    expect(check((e) => { e.rangeFeet = 60; })).toMatch(/bond-target/);
    expect(schemaOk((e) => { e.rangeFeet = 60; })).toBe(false);
    expect(check((e) => { e.rangeFeet = "reach"; })).toMatch(/bond-target/);
  });
  it("accepts a null range only with bond-target", () => {
    expect(check((e) => { e.targetFilter = "creature"; })).toMatch(/rangeFeet/);
    expect(schemaOk((e) => { e.targetFilter = "creature"; })).toBe(false);
    expect(check((e) => { e.targetFilter = "bondTarget"; })).toMatch(/targetFilter/);
  });
  it("accepts only the two bond predicates, with no extra field, besides the cast requirement", () => {
    expect(check((e) => { e.requirements = [{ type: "bondedWithHost" }]; })).toBe("");
    expect(check((e) => { e.requirements = [{ type: "bondedWithHost", extra: 1 }]; })).toMatch(/unknown field "extra"/);
    expect(check((e) => { e.requirements = [{ type: "wearing" }]; })).toMatch(/reviewed requirement/);
    expect(schemaOk((e) => { e.requirements = [{ type: "wearing" }]; })).toBe(false);
  });
  it("needs a bond requirement on a bond-target entry", () => {
    expect(check((e) => { delete e.requirements; })).toMatch(/bond requirement/);
  });
});
