import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { parseSaveAbility, descriptorForShape } from "../scripts/npc-ability-parse.mjs";

// #4521: "the zoaem's choice of a @Template[emanation|distance:10] or a @Template[burst|distance:5] within 60 feet": the second template is the alternate shape.
const SLICE = JSON.parse(readFileSync(new URL("./fixtures/npc-save-ability-slice.json", import.meta.url), "utf8")).entries;
const real = (actor, name) => { const e = SLICE.find((x) => x.actor === actor && x.name === name); return { ...structuredClone(e.item), name: e.name }; };
const withText = (item, fn) => { const c = structuredClone(item); c.system.description.value = fn(c.system.description.value); return c; };

describe("the alternate template of a 'choice of' ability (#4521)", () => {
  it("the real Zoaem Behold! keeps the emanation as `shape` and records the burst as `alternateShape` with its range", () => {
    const d = parseSaveAbility(real("Zoaem", "Behold!"));
    expect(d.shape).toEqual({ areaType: "emanation", distanceFeet: 10 });
    expect(d.alternateShape).toEqual({ areaType: "burst", distanceFeet: 5, rangeFeet: 60 });
  });
  it("without the exact 'choice of' wording the second template is NOT an alternate", () => {
    const d = parseSaveAbility(withText(real("Zoaem", "Behold!"), (t) => t.replace("choice of a @Template", "pick of a @Template")));
    expect(d.alternateShape).toBeUndefined();
    expect(d.shape).toEqual({ areaType: "emanation", distanceFeet: 10 });
  });
  it("a burst alternate with no stated range yields none (fail closed)", () => {
    const d = parseSaveAbility(withText(real("Zoaem", "Behold!"), (t) => t.replace(" within 60 feet", "")));
    expect(d?.alternateShape).toBeUndefined();
  });
  it("an ability with one template is unchanged: no alternateShape key at all", () => {
    const d = parseSaveAbility(real("Megaprimatus", "Terrifying Display") ?? real("Zoaem", "Behold!"));
    expect("alternateShape" in d).toBe(false);
  });
  it("an emanation alternate (choice of two emanations) is recorded too, and an @Template label suffix is allowed", () => {
    const d = parseSaveAbility(withText(real("Zoaem", "Behold!"), (t) => t.replace("@Template[burst|distance:5]", "@Template[emanation|distance:20]{20 feet}")));
    expect(d.alternateShape).toEqual({ areaType: "emanation", distanceFeet: 20 });
  });
  it("a cone alternate is not recorded (it needs a template shape)", () => {
    const d = parseSaveAbility(withText(real("Zoaem", "Behold!"), (t) => t.replace("@Template[burst|distance:5]", "@Template[cone|distance:15]")));
    expect(d.alternateShape).toBeUndefined();
    expect(d.shape).toEqual({ areaType: "emanation", distanceFeet: 10 });
  });
  it("the first template of the wording must be the one `shape` holds: an earlier, unrelated template means no alternate", () => {
    const d = parseSaveAbility(withText(real("Zoaem", "Behold!"), (t) => t.replace("mesmerizing", "mesmerizing (a @Template[emanation|distance:30] aura) ")));
    expect(d.shape).toEqual({ areaType: "emanation", distanceFeet: 30 });
    expect(d.alternateShape).toBeUndefined();
  });
  it("descriptorForShape: 'alternate' swaps the shape on a copy; otherwise the same object", () => {
    const d = parseSaveAbility(real("Zoaem", "Behold!"));
    const alt = descriptorForShape(d, "alternate");
    expect(alt.shape).toEqual({ areaType: "burst", distanceFeet: 5, rangeFeet: 60 });
    expect(alt).not.toBe(d);
    expect(d.shape.areaType).toBe("emanation"); // the original is untouched
    expect(descriptorForShape(d)).toBe(d);
    expect(descriptorForShape(d, undefined)).toBe(d);
    const plain = { shape: { rangeFeet: 5 } };
    expect(descriptorForShape(plain, "alternate")).toBe(plain); // no alternate: unchanged
  });
});
