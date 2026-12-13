import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { benefitsFromBlood } from "../scripts/blood-drinkers.mjs";

// #1965: who "benefits from consuming blood" for Sanguine Rain's fast healing 10. Fixtures start from the
// real pf2e 8.7.2 actors (tests/fixtures/sanguine-rain-slice.json): their traits and blood actions.
const slice = JSON.parse(readFileSync(new URL("../tests/fixtures/sanguine-rain-slice.json", import.meta.url), "utf8"));
const { vampire, leech, chupacabra, vitalia } = slice.actors;

/** Compendium/source shape: system.traits.value Array, items as an Array. */
const plain = (a) => ({ system: { traits: { value: [...a.system.traits.value] } }, items: a.items.map((i) => ({ ...i })) });
/** Live shape: actor.traits is a Set, system.traits.value an Array, actor.items an EmbeddedCollection (.contents). */
const live = (a) => ({
  traits: new Set(a.system.traits.value),
  system: { traits: { value: [...a.system.traits.value] } },
  items: { contents: a.items.map((i) => ({ ...i })), [Symbol.iterator]() { return this.contents[Symbol.iterator](); } },
});
const goblin = { system: { traits: { value: ["goblin", "humanoid"] } }, items: [{ name: "Goblin Scuttle", type: "action" }] };

describe("benefitsFromBlood (#1965)", () => {
  it("the real fixtures carry what the predicate reads", () => {
    expect(vampire.system.traits.value).toContain("vampire");
    expect(leech.items.map((i) => i.name)).toEqual(["Blood Drain"]);
    expect(chupacabra.items.map((i) => i.name)).toEqual(["Suck Blood"]);
    expect(vitalia.system.traits.value).not.toContain("vampire");
  });
  for (const [label, shape] of [["plain", plain], ["live-shaped", live]]) {
    describe(label, () => {
      it("a vampire (trait), a Blood Drain creature and a Suck Blood creature benefit", () => {
        expect(benefitsFromBlood(shape(vampire))).toBe(true);
        expect(benefitsFromBlood(shape(leech))).toBe(true);
        expect(benefitsFromBlood(shape(chupacabra))).toBe(true);
      });
      it("the vampire's own Drink Blood action alone also qualifies", () => {
        const a = shape({ ...vampire, system: { traits: { value: ["undead"] } } });
        expect(benefitsFromBlood(a)).toBe(true);
      });
      it("a goblin and the Vitalia herself do not", () => {
        expect(benefitsFromBlood(shape({ system: goblin.system, items: goblin.items }))).toBe(false);
        expect(benefitsFromBlood(shape(vitalia))).toBe(false);
      });
    });
  }
  it("a Set of traits on system.traits.value works as well as an Array", () => {
    expect(benefitsFromBlood({ system: { traits: { value: new Set(["vampire"]) } }, items: [] })).toBe(true);
    expect(benefitsFromBlood({ system: { traits: { value: new Set(["goblin"]) } }, items: [] })).toBe(false);
  });
  it("an item named Drink Blood Potion, a Drink Blood equipment item or a mere lookalike does not qualify", () => {
    expect(benefitsFromBlood({ system: { traits: { value: [] } }, items: [{ name: "Drink Blood Potion", type: "action" }] })).toBe(false);
    expect(benefitsFromBlood({ system: { traits: { value: [] } }, items: [{ name: "Drink Blood", type: "equipment" }] })).toBe(false);
    expect(benefitsFromBlood({ system: { traits: { value: [] } }, items: [{ name: "Blood Drain Cleaner", type: "action" }] })).toBe(false);
  });
  it("matches the name ignoring case, and each of the three names", () => {
    for (const name of ["Drink Blood", "Blood Drain", "Suck Blood", "drink blood"]) {
      expect(benefitsFromBlood({ system: { traits: { value: [] } }, items: [{ name, type: "action" }] }), name).toBe(true);
    }
  });
  it("never throws on an unreadable actor", () => {
    expect(benefitsFromBlood(null)).toBe(false);
    expect(benefitsFromBlood(undefined)).toBe(false);
    expect(benefitsFromBlood({})).toBe(false);
    expect(benefitsFromBlood({ get system() { throw new Error("boom"); } })).toBe(false);
  });
});
