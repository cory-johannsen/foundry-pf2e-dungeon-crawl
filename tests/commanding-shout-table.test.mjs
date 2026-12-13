import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { validateAllyAreaTable, allyAreaEntryFor, descriptorFromEntry, actorMatchesNames } from "../scripts/npc-ally-area-table.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { VOFNIR, GORUMITE, GORUMITE_SOURCE, SHOUT_UUID, liveItem } from "./helpers/troop-defence-fixture.mjs";

// #2270: Commanding Shout's reviewed ally-area entry: the scene-wide range, the notDeafened filter and the endsWhenDeafened flag, against the
// REAL Vofnir item and Gorumite infantry actor (pf2e 8.7.2, read through tools/lib/pf2e-data-dir.mjs).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-ally-area-effects.json");
const schema = load("data/schema/npc-ally-area-effects.schema.json");
const { entries, problems } = validateAllyAreaTable(raw);
const shout = () => entries.find((e) => e.key === "ally-area|commanding-shout");
const base = () => structuredClone(raw.entries.find((e) => e.key === "ally-area|dire-warning"));
const check = (patch) => validateAllyAreaTable({ entries: [{ ...base(), ...patch }] }).problems.join("\n");

describe("the validator (#2270)", () => {
  it('accepts distanceFeet "scene" and no other string', () => {
    expect(check({ distanceFeet: "scene" })).toBe("");
    expect(check({ distanceFeet: "Scene" })).toMatch(/distanceFeet/);
    expect(check({ distanceFeet: "world" })).toMatch(/distanceFeet/);
    expect(check({ distanceFeet: 0 })).toMatch(/distanceFeet/);
  });
  it("accepts the notDeafened filter with no other field", () => {
    expect(check({ filters: [{ type: "notDeafened" }] })).toBe("");
    expect(check({ filters: [{ type: "notDeafened", value: 1 }] })).toMatch(/unknown field/);
  });
  it("accepts endsWhenDeafened only as true", () => {
    expect(check({ endsWhenDeafened: true })).toBe("");
    expect(check({ endsWhenDeafened: "yes" })).toMatch(/endsWhenDeafened/);
    expect(check({ endsWhenDeafened: false })).toMatch(/endsWhenDeafened/);
  });
  it("accepts a note string and nothing else for it", () => {
    expect(check({ note: "a note" })).toBe("");
    expect(check({ note: "" })).toMatch(/note/);
  });
  it("the JSON schema names the same three additions", () => {
    const text = JSON.stringify(schema);
    expect(text).toContain("notDeafened");
    expect(text).toContain("scene");
    expect(text).toContain("endsWhenDeafened");
  });
});

describe("the Commanding Shout entry (#2270)", () => {
  const item = () => liveItem(VOFNIR, "Commanding Shout");
  it("ships with no validation problem and pins the real item text", () => {
    expect(problems).toEqual([]);
    expect(shout()).toBeTruthy();
    expect(shout().descriptionHash).toBe(descriptionHash(item().system.description.value));
    expect(shout().descriptionHash).toBe("15b259508f67fa");
    expect(allyAreaEntryFor(item(), entries)).toBe(shout());
  });
  it("is one action, scene-wide, not self, and links the compendium effect", () => {
    expect(shout()).toMatchObject({ cost: 1, includeSelf: false, distanceFeet: "scene", effectUuid: SHOUT_UUID, endsWhenDeafened: true });
    expect(item().system.actions.value).toBe(1);
    expect(item().system.traits.value).toEqual(["auditory"]);
  });
  it("filters the Gorumite infantry by name AND by compendium id, then not-Deafened", () => {
    expect(shout().filters).toEqual([{ type: "nameMatches", value: ["Gorumite Infantry", GORUMITE._id] }, { type: "notDeafened" }]);
  });
  it("a changed text disables the entry", () => {
    const changed = item();
    changed.system.description.value = changed.system.description.value.replace("DC 33", "DC 34");
    expect(allyAreaEntryFor(changed, entries)).toBeNull();
  });
  it("names the owner-review points and the earshot deviation in its reviewer note", () => {
    expect(shout().reviewer).toMatch(/OWNER REVIEW/);
    expect(shout().reviewer).toMatch(/auditory/i);
    expect(shout().reviewer).toMatch(/within earshot/);
    expect(shout().note).toMatch(/earshot was not measured/);
  });
  it("its descriptor carries the scene range and the end-when-deafened flag", () => {
    const d = descriptorFromEntry(shout(), item());
    expect(d.params).toMatchObject({ distanceFeet: "scene", includeSelf: false, endsWhenDeafened: true, effectUuid: SHOUT_UUID });
    expect(d.params.note).toMatch(/earshot was not measured/);
  });
});

describe("matching the Gorumite infantry (#2468's rule) with the live actor shape", () => {
  const names = () => shout().filters[0].value;
  const live = (name, source) => ({ name, slug: null, system: { slug: null }, _stats: { compendiumSource: source } });
  it("matches by name", () => expect(actorMatchesNames(live("Gorumite Infantry", null), names())).toBe(true));
  it("matches a renamed infantry only by its compendium id (live id-form source, null slugs)", () => {
    expect(actorMatchesNames(live("Troop 7", GORUMITE_SOURCE), names())).toBe(true);
  });
  it("does not match a similarly named creature of another source", () => {
    expect(actorMatchesNames(live("Gorumite Infantry Captain", "Compendium.pf2e.prey-for-death-bestiary.Actor.AAAAAAAAAAAAAAAA"), names())).toBe(false);
    expect(actorMatchesNames(live("Gorumite Veteran", null), names())).toBe(false);
  });
});
