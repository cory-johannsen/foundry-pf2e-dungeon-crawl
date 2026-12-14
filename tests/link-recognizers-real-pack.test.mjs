// tests/link-recognizers-real-pack.test.mjs
// #2819: the condition / spell link recognizers run over REAL pf2e 8.7.2 pack text in BOTH link forms.
// The source JSON in the data checkout writes name-form links (`Item.Concealed]{Concealed}`); the COMPILED
// pack Foundry loads live writes id-form links with labels (`Item.DmAIPqOBomZ7H95W]{Concealed}`). The compiled
// fixture was read from the live install's LevelDB. Items are plain objects; the recognizers read
// `system.description.value` (a string), so there is no Set/Array/Collection shape to vary.
// A missing pf2e data directory skips the source-form cases; one at the wrong version fails (#1909).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { parseFerocityRider, ferocityOffered } from "../scripts/npc-reactions-death.mjs";
import { parseChoiceSaveAction } from "../scripts/hazard-reactions.mjs";
import { parseSpellEffectEntry } from "../scripts/npc-random-table.mjs";

const data = checkPf2eDataDir();
if (!data.ok && !data.missing) throw new Error(data.reason);
const compiled = JSON.parse(readFileSync(new URL("./fixtures/link-recognizers-8-7-2.json", import.meta.url), "utf8"));
const source = (rel, name) => JSON.parse(readFileSync(join(data.packsDir, rel), "utf8")).items.find((i) => i.name === name);
const withText = (item, html) => ({ ...item, system: { ...item.system, description: { ...item.system.description, value: html } } });
const text = (item) => item.system.description.value;

const ID_LINK = /@UUID\[Compendium\.pf2e\.conditionitems\.Item\.[A-Za-z0-9]{16}\]\{[^}]+\}/;
const NAME_LINK = /@UUID\[Compendium\.pf2e\.conditionitems\.Item\.[A-Za-z-]+\](?:\{[^}]+\})?/;

// [form label, item getter]
const FERO = [
  ["compiled pack, id links (live)", () => compiled.morticFerocity, ID_LINK],
  ...(data.ok ? [["source pack, name links", () => source("pathfinder-bestiary-3/lifeleecher-brawler.json", "Mortic Ferocity"), NAME_LINK]] : []),
];
const TOPPLE = [
  ["compiled pack, id links (live)", () => compiled.topple, ID_LINK],
  ...(data.ok ? [["source pack, name links", () => source("pfs-season-6-bestiary/6-03/apple-turnover.json", "Topple"), NAME_LINK]] : []),
];

describe("#2819 Mortic Ferocity rider (parseFerocityRider)", () => {
  for (const [form, get, linkRe] of FERO) {
    describe(form, () => {
      it("the fixture really is in that link form", () => {
        expect(text(get())).toMatch(linkRe);
      });
      it("reads the Concealed rider the item's own text names", () => {
        expect(parseFerocityRider(get())).toEqual({ slug: "concealed", duration: "untilNextTurn" });
        expect(ferocityOffered(get())).toBe(true);
      });
      it("a condition outside the rider set is not offered", () => {
        const item = get();
        const html = text(item).replace(/Concealed/g, "Dazzled");
        expect(parseFerocityRider(withText(item, html))).toBeUndefined();
      });
      it("a different rider condition is read from the link, not assumed", () => {
        const item = get();
        const html = text(item).replace(/Concealed/g, "Frightened");
        expect(parseFerocityRider(withText(item, html))).toEqual({ slug: "frightened", duration: "untilNextTurn" });
      });
    });
  }
});

// WRITTEN AFTER THE CODE (a mutation survivor): the unlinked plain-word rider path predates #2819 and is kept as it was.
describe("#2819 Mortic Ferocity rider, plain-word text (guard, written after code)", () => {
  it("reads a rider written without a link", () => {
    const item = withText(compiled.morticFerocity, text(compiled.morticFerocity).replace(/@UUID\[[^\]]*\]\{Concealed\}/, "concealed"));
    expect(parseFerocityRider(item)).toEqual({ slug: "concealed", duration: "untilNextTurn" });
  });
});

describe("#2819 Apple Turnover Topple choice save (parseChoiceSaveAction)", () => {
  for (const [form, get, linkRe] of TOPPLE) {
    describe(form, () => {
      it("the fixture really is in that link form", () => {
        expect(text(get())).toMatch(linkRe);
      });
      it("reads the two saves, the DC and the counted condition from the item's own text", () => {
        expect(parseChoiceSaveAction(text(get()))).toEqual({ saves: ["reflex", "fortitude"], dc: 19, condition: { slug: "clumsy", value: 1 } });
      });
      it("reads the condition value from the label", () => {
        expect(parseChoiceSaveAction(text(get()).replace("Clumsy 1", "Clumsy 2"))?.condition).toEqual({ slug: "clumsy", value: 2 });
      });
      it("a link without a counted label is not a choice-save condition", () => {
        expect(parseChoiceSaveAction(text(get()).replace("{Clumsy 1}", ""))).toBeNull();
      });
    });
  }
});

// GUARD (green before and after #2819): the random-table spell entry already reads the label of an id link.
describe("#2819 Draxie Dust random table spell entries (parseSpellEffectEntry), guard", () => {
  const forms = [
    ["compiled pack, id links (live)", () => compiled.draxieDust],
    ...(data.ok ? [["source pack, name links", () => source("pathfinder-monster-core/draxie.json", "Draxie Dust")]] : []),
  ];
  for (const [form, get] of forms) {
    it(`${form}: both spell entries are recognised with the label's spell name`, () => {
      const entries = [...text(get()).matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => parseSpellEffectEntry(m[1]));
      expect(entries.map((e) => e?.spellName ?? null)).toEqual(["Charm", null, "Sleep", null]);
    });
  }
});
