/**
 * #2170: Fresh Produce -- the pure rules (the healing formula by the kineticist's level, the produce item source and its flag,
 * the held-produce and withering predicates, the max-HP cap). The feat and the system's effect are the real pf2e 8.7.2 pack items.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  FRESH_PRODUCE_SLUG, FRESH_PRODUCE_HASH, FRESH_PRODUCE_EFFECT_UUID, FRESH_PRODUCE_EFFECT_SLUG, PRODUCE_FLAG, DEFAULT_AURA_FEET,
  isReviewedFreshProduce, produceHeal, resistanceFor, produceSource, isProduce, isWithered, producedInCombat, cappedHeal, produceNote,
} from "../scripts/fresh-produce.mjs";

const data = checkPf2eDataDir();
const FEAT = data.ok ? JSON.parse(readFileSync(`${data.packsDir}/feats/class/kineticist/level-1/fresh-produce.json`, "utf8")) : null;
const EFFECT = data.ok ? JSON.parse(readFileSync(`${data.packsDir}/feat-effects/effect-fresh-produce.json`, "utf8")) : null;
const MODULE = "pf2e-dungeon-crawl";

describe.skipIf(!data.ok)("the pinned pack items (pf2e 8.7.2)", () => {
  it("the feat text is the reviewed one (the hash is the pin), 1 action, no overflow trait", () => {
    expect(descriptionHash(FEAT.system.description.value)).toBe(FRESH_PRODUCE_HASH);
    expect(isReviewedFreshProduce(FEAT.system.description.value)).toBe(true);
    expect(FEAT.system.actions.value).toBe(1);
    expect(FEAT.system.traits.value).not.toContain("overflow");
    expect(FEAT.system.traits.value).toEqual(expect.arrayContaining(["healing", "impulse", "kineticist", "plant", "vitality", "wood"]));
  });
  it("any change to the text is not the reviewed text", () => {
    const real = FEAT.system.description.value;
    for (const drifted of [real.replace("10 minutes", "1 minute"), real.replace("resistance 2", "resistance 5"), real + "<p>x</p>", "", null, undefined, 5]) {
      expect(isReviewedFreshProduce(drifted)).toBe(false);
    }
  });
  it("the system effect is the one the constants name: id, 10 minutes, void resistance scaling with the origin's level", () => {
    expect(FRESH_PRODUCE_EFFECT_UUID.endsWith(EFFECT._id)).toBe(true);
    expect(FRESH_PRODUCE_EFFECT_SLUG).toBe("effect-fresh-produce");
    expect(EFFECT.system.duration).toMatchObject({ value: 10, unit: "minutes" });
    expect(EFFECT.system.rules).toEqual([{ key: "Resistance", type: "void", value: "2 * (1+floor((@item.origin.level -1)/2))" }]);
  });
  it("the pack's own healing formula agrees with produceHeal at every odd level", () => {
    const m = /@Damage\[\(\((floor\(\(max\(1,@actor\.level\)-1\)\/2\)\+1)\)d4\+/.exec(FEAT.system.description.value);
    expect(m).not.toBeNull();
    for (let level = 1; level <= 20; level += 1) {
      const n = Math.floor((Math.max(1, level) - 1) / 2);
      expect(produceHeal(level), String(level)).toMatchObject({ dice: n + 1, flat: n * 5 + 1 });
    }
  });
});

describe("constants", () => {
  it("pin the slug, the pack hash and the 10-foot default aura", () => {
    expect(FRESH_PRODUCE_SLUG).toBe("fresh-produce");
    expect(FRESH_PRODUCE_HASH).toBe("0dee31424e6acc");
    expect(DEFAULT_AURA_FEET).toBe(10);
  });
});

describe("produceHeal: (n+1)d4 + (5n+1) with n = floor((max(1, level) - 1) / 2); Level (+2) adds 1d4+5", () => {
  it("levels 1, 3 and 5", () => {
    expect(produceHeal(1)).toEqual({ n: 0, dice: 1, flat: 1, formula: "1d4 + 1" });
    expect(produceHeal(3)).toEqual({ n: 1, dice: 2, flat: 6, formula: "2d4 + 6" });
    expect(produceHeal(5)).toEqual({ n: 2, dice: 3, flat: 11, formula: "3d4 + 11" });
  });
  it("an even level rounds down (2 is 1, 4 is 3)", () => {
    expect(produceHeal(2).formula).toBe("1d4 + 1");
    expect(produceHeal(4).formula).toBe("2d4 + 6");
  });
  it("level 0, a negative, NaN or a missing level is treated as level 1", () => {
    for (const level of [0, -3, Number.NaN, undefined, null, "x"]) expect(produceHeal(level).formula, String(level)).toBe("1d4 + 1");
  });
});

describe("resistanceFor: the effect's own 2 * (1 + floor((level - 1) / 2))", () => {
  it("is 2 at levels 1 and 2, 4 at 3, 6 at 5", () => {
    expect([1, 2, 3, 4, 5].map(resistanceFor)).toEqual([2, 2, 4, 4, 6]);
  });
});

describe("produceSource", () => {
  const args = { level: 3, sourceActorId: "k", sourceActorUuid: "Actor.k", sourceCombatId: "c1", round: 2 };
  it("is a light-Bulk, single-use consumable carrying the grower's flag", () => {
    const s = produceSource(args);
    expect(s).toMatchObject({
      type: "consumable", name: "Fresh Produce",
      system: { category: "other", quantity: 1, uses: { value: 1, max: 1, autoDestroy: true }, bulk: { value: 0.1 }, traits: { value: ["healing", "vitality"] } },
      flags: { [MODULE]: { [PRODUCE_FLAG]: { sourceActorId: "k", sourceActorUuid: "Actor.k", sourceCombatId: "c1", round: 2, level: 3 } } },
    });
  });
  it("its description carries the inline heal for the grower's level (so a player can eat it from the sheet)", () => {
    expect(produceSource(args).system.description.value).toContain("@Damage[(2d4+6)[vitality,healing]]");
    expect(produceSource({ ...args, level: 1 }).system.description.value).toContain("@Damage[(1d4+1)[vitality,healing]]");
  });
  it("is a plain object (no Foundry globals) and a new one each call", () => {
    expect(produceSource(args)).not.toBe(produceSource(args));
    expect(JSON.parse(JSON.stringify(produceSource(args)))).toEqual(produceSource(args));
  });
});

describe("isProduce: reads the flag on the live item shape", () => {
  const flagged = { type: "consumable", flags: { [MODULE]: { [PRODUCE_FLAG]: { sourceActorId: "k", round: 1 } } } };
  it("true for a flagged item, plain or with a Foundry getFlag-shaped item", () => {
    expect(isProduce(flagged)).toBe(true);
    expect(isProduce({ type: "consumable", flags: flagged.flags, getFlag: () => undefined })).toBe(true);
  });
  it("false for an unflagged consumable, a missing flags object, a non-object flag, null", () => {
    expect(isProduce({ type: "consumable", flags: {} })).toBe(false);
    expect(isProduce({ type: "consumable" })).toBe(false);
    expect(isProduce({ type: "consumable", flags: { [MODULE]: { [PRODUCE_FLAG]: true } } })).toBe(false);
    expect(isProduce({ type: "consumable", flags: { [MODULE]: { [PRODUCE_FLAG]: "x" } } })).toBe(false);
    expect(isProduce(null)).toBe(false);
    expect(isProduce(undefined)).toBe(false);
  });
  it("false for a flagged item that is not a consumable", () => {
    expect(isProduce({ type: "equipment", flags: flagged.flags })).toBe(false);
  });
});

describe("isWithered: the grower's produce from an older round", () => {
  const item = (flag) => ({ type: "consumable", flags: { [MODULE]: { [PRODUCE_FLAG]: flag } } });
  it("true for the grower's older round", () => {
    expect(isWithered(item({ sourceActorId: "k", round: 1 }), { growerId: "k", round: 2 })).toBe(true);
    expect(isWithered(item({ sourceActorId: "k", round: 1 }), { growerId: "k", round: 5 })).toBe(true);
  });
  it("false for the same round, a later round, another grower or an unflagged item", () => {
    expect(isWithered(item({ sourceActorId: "k", round: 2 }), { growerId: "k", round: 2 })).toBe(false);
    expect(isWithered(item({ sourceActorId: "k", round: 3 }), { growerId: "k", round: 2 })).toBe(false);
    expect(isWithered(item({ sourceActorId: "other", round: 1 }), { growerId: "k", round: 2 })).toBe(false);
    expect(isWithered({ type: "consumable", flags: {} }, { growerId: "k", round: 2 })).toBe(false);
    expect(isWithered(null, { growerId: "k", round: 2 })).toBe(false);
  });
  it("a missing or non-numeric round on either side never withers (no guessing)", () => {
    expect(isWithered(item({ sourceActorId: "k" }), { growerId: "k", round: 2 })).toBe(false);
    expect(isWithered(item({ sourceActorId: "k", round: 1 }), { growerId: "k" })).toBe(false);
    expect(isWithered(item({ sourceActorId: "k", round: "1" }), { growerId: "k", round: 2 })).toBe(false);
  });
});

describe("producedInCombat: the combat-end sweep's test", () => {
  it("true for produce grown in that combat, false for another combat or an unflagged item", () => {
    const item = (id) => ({ type: "consumable", flags: { [MODULE]: { [PRODUCE_FLAG]: { sourceCombatId: id, round: 1 } } } });
    expect(producedInCombat(item("c1"), "c1")).toBe(true);
    expect(producedInCombat(item("c2"), "c1")).toBe(false);
    expect(producedInCombat({ type: "consumable", flags: {} }, "c1")).toBe(false);
    expect(producedInCombat(item("c1"), undefined)).toBe(false);
  });
});

describe("cappedHeal: healing never exceeds max HP", () => {
  it("caps at the missing HP", () => {
    expect(cappedHeal(20, { value: 10, max: 15 })).toBe(5);
    expect(cappedHeal(3, { value: 10, max: 15 })).toBe(3);
    expect(cappedHeal(9, { value: 15, max: 15 })).toBe(0);
  });
  it("a bad total or HP is 0, a negative total is 0, a missing max is uncapped", () => {
    expect(cappedHeal(Number.NaN, { value: 1, max: 5 })).toBe(0);
    expect(cappedHeal(-4, { value: 1, max: 5 })).toBe(0);
    expect(cappedHeal(4, null)).toBe(4);
    expect(cappedHeal(4, { value: 1 })).toBe(4);
  });
});

describe("produceNote", () => {
  it("names the 10-minute fullness, the void resistance and the withering", () => {
    const text = produceNote(3);
    expect(text).toMatch(/10 minutes/);
    expect(text).toMatch(/resistance 4 to void/);
    expect(text).toMatch(/withers/);
  });
});
