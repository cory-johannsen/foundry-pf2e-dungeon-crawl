import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { parseRequirementClause, parseSelfAbility } from "../scripts/npc-self-parse.mjs";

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
