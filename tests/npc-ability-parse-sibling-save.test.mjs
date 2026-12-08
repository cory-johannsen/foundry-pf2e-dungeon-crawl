// #1788: parseSaveAbility reads the save and DC from a sibling item for an opted-in aura-linked entry.
import { describe, it, expect } from "vitest";
import { parseSaveAbility } from "../scripts/npc-ability-parse.mjs";

const NONE = { none: true, conditions: [], penalties: [], immuneSeconds: null, effects: [] };
const frightened = (value) => ({ none: false, conditions: [{ slug: "frightened", value, durationSeconds: null }], penalties: [], immuneSeconds: null, effects: [] });
const ENTRY = {
  name: "Focus Gaze",
  save: "will",
  siblingSave: true,
  verifiedText: ["a Will save against feel the blades."],
  descriptor: {
    shape: { rangeFeet: 30 },
    degrees: { criticalSuccess: NONE, success: NONE, failure: frightened(1), criticalFailure: frightened(2) },
    greater: { failure: frightened(2) },
  },
};

const TEXT = "<p>A creature within 30 feet must immediately attempt a Will save against feel the blades. After attempting its save, it is temporarily immune.</p>";
const focusGaze = (over = {}) => ({
  name: "Focus Gaze",
  type: "action",
  system: { actionType: { value: "action" }, description: { value: TEXT }, traits: { value: ["visual"] } },
  ...over,
});
const sibling = (check, name = "Feel the Blades") => ({ name, type: "action", system: { description: { value: `<p>${check}</p>` } } });
const parse = (item, siblings, entries = [ENTRY]) => parseSaveAbility(item, { siblings, auraEntries: entries });

describe("parseSaveAbility sibling save (#1788)", () => {
  it("takes the DC and save type from the sibling and the outcomes from the entry", () => {
    const d = parse(focusGaze(), [sibling("@Check[will|dc:17]")]);
    expect(d).toMatchObject({ save: "will", dc: 17, family: "auraLinked", mode: "auto" });
    expect(d.degrees.failure.conditions[0]).toMatchObject({ slug: "frightened", value: 1 });
    expect(d.greater.failure.conditions[0].value).toBe(2);
  });

  it("resolves per creature: the same text with two sibling DCs gives two DCs", () => {
    expect(parse(focusGaze(), [sibling("@Check[will|dc:17]")]).dc).toBe(17);
    expect(parse(focusGaze(), [sibling("@Check[will|dc:31]")]).dc).toBe(31);
  });

  it("does not leak the sibling's options or traits into the descriptor", () => {
    const d = parse(focusGaze(), [sibling("@Check[will|dc:17|traits:fear|options:area-effect,inflicts:frightened]")]);
    expect(d.rollOptions ?? []).toEqual([]);
    expect(JSON.stringify(d)).not.toContain("area-effect");
  });

  it("falls back to item.actor.items, including a non-array collection", () => {
    const items = new Map([["a", sibling("@Check[will|dc:23]")]]);
    const collection = { [Symbol.iterator]: () => items.values() };
    const item = focusGaze({ actor: { items: collection } });
    expect(parseSaveAbility(item, { auraEntries: [ENTRY] }).dc).toBe(23);
    const viaParent = focusGaze({ parent: { items: [sibling("@Check[will|dc:25]")] } });
    expect(parseSaveAbility(viaParent, { auraEntries: [ENTRY] }).dc).toBe(25);
  });

  it.each([
    ["no sibling", []],
    ["a sibling with no inline check", [sibling("nothing")]],
    ["a sibling check with no DC", [sibling("@Check[will]")]],
    ["a basic-save sibling", [sibling("@Check[will|dc:17|basic]")]],
    ["a wrong-save-type sibling", [sibling("@Check[fortitude|dc:17]")]],
  ])("returns null for %s", (_n, siblings) => {
    expect(parse(focusGaze(), siblings)).toBeNull();
  });

  it("returns null without an opted-in entry, whatever the siblings hold", () => {
    expect(parse(focusGaze(), [sibling("@Check[will|dc:17]")], [])).toBeNull();
    expect(parseSaveAbility(focusGaze(), { siblings: [sibling("@Check[will|dc:17]")] })).toBeNull();
  });

  it("an ability with an inline @Check never enters the sibling path", () => {
    const inline = focusGaze({
      system: { actionType: { value: "action" }, description: { value: TEXT.replace("save against", "@Check[will|dc:40] save against") }, traits: { value: [] } },
    });
    const withEntry = parse(inline, [sibling("@Check[will|dc:17]")]);
    const without = parse(inline, [sibling("@Check[will|dc:17]")], []);
    expect(withEntry).toEqual(without);
    expect(withEntry?.dc ?? 40).toBe(40);
  });

  it("still refuses a Requirements-gated item", () => {
    const gated = focusGaze({
      system: { actionType: { value: "action" }, description: { value: `<p><strong>Requirements</strong> the creature is frightened</p>${TEXT}` }, traits: { value: [] } },
    });
    expect(parse(gated, [sibling("@Check[will|dc:17]")])).toBeNull();
  });
});
