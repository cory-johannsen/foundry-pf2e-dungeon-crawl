import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { parseSummonAbility, describeNpcSummon } from "../scripts/npc-summon-parse.mjs";
import { PHANTOM_MOUNT_BASE } from "../scripts/summon-derive.mjs";

const { entries } = JSON.parse(
  readFileSync(new URL("./fixtures/npc-summon-audit.json", import.meta.url), "utf8"),
);
const rowOf = (creature) => entries.find((e) => e.creature === creature && e.ability === "Phantom Mount");
const clone = (o) => JSON.parse(JSON.stringify(o));
const withText = (creature, fn) => {
  const item = clone(rowOf(creature).item);
  item.system.description.value = fn(item.system.description.value);
  return item;
};

describe("derivedMount recognition (#1069)", () => {
  for (const creature of ["Graveknight", "Graveknight Warmaster"]) {
    it(`parses the real ${creature} row`, () => {
      const parsed = parseSummonAbility(rowOf(creature).item);
      expect(parsed).toMatchObject({
        shape: "derivedMount",
        cost: 3,
        frequency: null,
        params: {
          spellSlug: "marvelous-mount",
          rankRule: "halfLevel",
          acOffset: -4,
          saveOffset: -4,
          hpDivisor: 3,
          lockoutSeconds: 3600,
          base: PHANTOM_MOUNT_BASE,
        },
      });
    });
  }

  it("keeps the frequency of the item", () => {
    const item = clone(rowOf("Graveknight").item);
    item.system.frequency = { value: 1, max: 1, per: "day" };
    expect(parseSummonAbility(item).frequency).toEqual({ value: 1, max: 1, per: "day" });
  });

  it.each([
    ["offset 5", (t) => t.replace("all 4 lower", "all 5 lower")],
    ["one-half hit points", (t) => t.replace("one-third", "one-half")],
    ["2 hours lockout", (t) => t.replace("wait 1 hour", "wait 2 hours")],
    ["an extra sentence", (t) => t.replace("</p>\n<p>If the steed", " The steed also gains a flame aura.</p>\n<p>If the steed")],
    ["a missing lockout sentence", (t) => t.replace(/<p>If the steed is destroyed[\s\S]*?<\/p>/, "")],
    ["a different spell link", (t) => t.replace("Marvelous Mount", "Phantom Steed")],
    ["a different rank rule", (t) => t.replace("half the graveknight's level", "the graveknight's level")],
  ])("an edit (%s) disables the ability", (_label, edit) => {
    for (const creature of ["Graveknight", "Graveknight Warmaster"]) {
      const text = rowOf(creature).item.system.description.value;
      const edited = edit(text);
      if (edited === text) continue; // this row's wording differs for this edit
      expect(parseSummonAbility(withText(creature, edit))).toBeNull();
    }
  });

  it("edits apply to at least one real row each (guards the edit table)", () => {
    const text = rowOf("Graveknight").item.system.description.value;
    expect(text.replace("all 4 lower", "all 5 lower")).not.toBe(text);
    expect(text.replace("wait 1 hour", "wait 2 hours")).not.toBe(text);
  });

  it("Ripnugget's reworded variant (a level, phantom steed) is not recognized", () => {
    expect(parseSummonAbility(rowOf("Ripnugget").item)).toBeNull();
  });

  it("reads the action cost from the item and ignores a passive", () => {
    const item = clone(rowOf("Graveknight").item);
    item.system.actions.value = 2;
    // The cost is read from the item; a different cost is still the same ability.
    expect(parseSummonAbility(item)?.cost).toBe(2);
    item.system.actionType.value = "passive";
    expect(parseSummonAbility(item)).toBeNull();
  });

  it("the generic parser still returns null for unrelated text", () => {
    const item = clone(rowOf("Graveknight").item);
    item.name = "Storm";
    item.system.description.value = "<p>The graveknight summons a storm of wind.</p>";
    expect(parseSummonAbility(item)).toBeNull();
  });
});

describe("describeNpcSummon for derivedMount", () => {
  it("renders the deterministic summary from the derived stats", () => {
    const d = parseSummonAbility(rowOf("Graveknight").item);
    const stats = { rank: 4, hp: { max: 19 }, ac: 23, speeds: { land: 60, fly: null, walkOnWater: true } };
    expect(describeNpcSummon(d, { stats })).toBe("Summon a steed (rank 4, HP 19, AC 23, Speed 60, walks on water) and ride it");
  });

  it("names a fly Speed and omits water when there is none", () => {
    const d = parseSummonAbility(rowOf("Graveknight").item);
    expect(describeNpcSummon(d, { stats: { rank: 6, hp: { max: 58 }, ac: 27, speeds: { land: 80, fly: 80, walkOnWater: true } } }))
      .toBe("Summon a steed (rank 6, HP 58, AC 27, Speed 80, fly 80, walks on water) and ride it");
    expect(describeNpcSummon(d, { stats: { rank: 2, hp: { max: 10 }, ac: 15, speeds: { land: 40, fly: null, walkOnWater: false } } }))
      .toBe("Summon a steed (rank 2, HP 10, AC 15, Speed 40) and ride it");
  });
});
