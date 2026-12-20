import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validateCorpseTable, corpseEntryFor, descriptorFromCorpseEntry, getCorpseTable, setCorpseTable, LEFT_OUT_CORPSE_ABILITIES,
} from "../scripts/npc-corpse-table.mjs";

// #1685: the reviewed corpse-exception table, pinned per item by descriptionHash.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-corpse-exceptions-slice.json");
const raw = load("data/npc-corpse-abilities.json");
const { entries, problems } = validateCorpseTable(raw);
const sliceItem = (actor) => slice.entries.find((e) => e.actors.includes(actor));
const asItem = (f, desc = f.item.system.description.value) => ({ type: "action", name: f.name, system: { ...f.item.system, description: { value: desc } } });

describe("the shipped table", () => {
  it("validates with no problems and holds the seven accepted entries, the two Blood Soak entries (#2088) and the four Consume Flesh texts of #3041", () => {
    expect(problems).toEqual([]);
    expect(entries.map((e) => e.key).sort()).toEqual([
      "augrael-consume-flesh", "consume-living-metal", "consume-organ", "extract-bones", "ghoul-stalker-bb-consume-flesh", "leshy-ghoul-consume-flesh", "zeal-damned-consume-flesh",
      "blood-soak-its", "blood-soak-their", // #2088
      "claim-corpse", // #2301
      "carrion-eater", // #3045
      "skaveling-consume-flesh", "kanker-consume-flesh", "ghast-cultist-consume-flesh", "yurgak-consume-flesh", // #3041
    ].sort());
  });
  it("conforms to its JSON schema", () => {
    const validate = new Ajv({ allErrors: true }).compile(load("data/schema/npc-corpse-abilities.schema.json"));
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
  });
  it("every entry's hash equals a real item's and no accepted item has two entries", () => {
    for (const e of entries.filter((x) => !x.key.startsWith("blood-soak-") && x.key !== "claim-corpse")) { // #2088: Blood Soak is pinned against the real pack below; #2301: Claim Corpse in corpselight.test.mjs
      const real = slice.entries.filter((f) => f.role === "accepted" && f.descriptionHash === e.descriptionHash);
      expect(real, e.key).toHaveLength(1);
      expect(descriptionHash(real[0].item.system.description.value)).toBe(e.descriptionHash);
    }
  });
});

describe("validateCorpseTable", () => {
  const good = entries[0];
  it("rejects an unknown effect kind, a missing hash and a negative amount, keeping the rest", () => {
    const res = validateCorpseTable({ version: 1, entries: [
      { ...good, key: "a", effect: { kind: "teleport" } },
      { ...good, key: "b", descriptionHash: undefined },
      { ...good, key: "c", effect: { kind: "tempHp", amount: -3 } },
      { ...good, key: "d" },
    ] });
    expect(res.entries.map((e) => e.key)).toEqual(["d"]);
    expect(res.problems).toHaveLength(3);
  });
  it("rejects duplicates and non-objects", () => {
    expect(validateCorpseTable({ entries: [good, good] }).entries).toHaveLength(1);
    expect(validateCorpseTable(null).problems.length).toBeGreaterThan(0);
  });
});

describe("matching real items", () => {
  const accepted = [["Umasi", "consume-organ"], ["Valmar", "consume-organ"], ["Ore Louse", "consume-living-metal"], ["Augrael", "augrael-consume-flesh"],
    ["Leshy Ghoul", "leshy-ghoul-consume-flesh"], ["Dread Leshy Ghoul", "leshy-ghoul-consume-flesh"], ["Ghoul Stalker (BB)", "ghoul-stalker-bb-consume-flesh"],
    ["Zeal-damned Ghoul", "zeal-damned-consume-flesh"], ["Klacktel", "extract-bones"],
    ["Skaveling", "skaveling-consume-flesh"], ["Kanker", "kanker-consume-flesh"], ["Ghast Cultist", "ghast-cultist-consume-flesh"], ["Yurgak", "yurgak-consume-flesh"]]; // #3041
  it.each(accepted)("%s matches exactly its entry, a one-word change does not", (actor, key) => {
    const f = sliceItem(actor);
    expect(corpseEntryFor(asItem(f), entries)?.key).toBe(key);
    expect(corpseEntryFor(asItem(f, f.item.system.description.value.replace("corpse", "corpse remains").replace("body", "bodies").replace(/Hit Points/, "Hit Points now")), entries)).toBeNull();
  });
  it("a renamed item with the same text does not match", () => {
    const f = sliceItem("Augrael");
    expect(corpseEntryFor({ ...asItem(f), name: "Devour" }, entries)).toBeNull();
  });
  it("the two left-out items and Soul Feeding have no entry", () => {
    for (const f of slice.entries.filter((x) => x.role === "leftOut" || x.role === "soulFeeding")) expect(corpseEntryFor(asItem(f), entries), f.actors.join()).toBeNull();
  });
  it("lists the two left-out abilities (Leng Ghoul, Canker Cultist) with reasons, matching real slice items (#3041: the other three are modeled)", () => {
    expect(LEFT_OUT_CORPSE_ABILITIES.map((x) => `${x.name}|${x.actor}`).sort()).toEqual(["Absorb Memories|Leng Ghoul", "Consume Flesh|Canker Cultist",
      "Feast|Enduring Zombie Hulk", "Feast|Zombie Horse", "Feast|Zombie Riding Horse", "Feast|Zombie Warhorse", "Soak Cap|Brensen Firecask", "Soul Gorge|Soul Glutton", "Soul Lock|Cacodaemon", "Subsume|Tyrroicese"]); // #3045: + the eight unmodeled-target texts
    for (const x of LEFT_OUT_CORPSE_ABILITIES) {
      expect(x.reason.length).toBeGreaterThan(10);
      expect(slice.entries.some((f) => f.role === "leftOut" && f.descriptionHash === x.descriptionHash && f.name === x.name), x.actor).toBe(true);
    }
  });
  it("amounts equal the item's own enrichers", () => {
    const heal = (actor) => /@Damage\[(\w+)\[healing\]\]/.exec(sliceItem(actor).item.system.description.value)[1];
    const byKey = (k) => entries.find((e) => e.key === k);
    expect(byKey("augrael-consume-flesh").effect.formula).toBe(heal("Augrael"));
    expect(byKey("leshy-ghoul-consume-flesh").effect.formula).toBe(heal("Leshy Ghoul"));
    expect(byKey("ghoul-stalker-bb-consume-flesh").effect.formula).toBe(heal("Ghoul Stalker (BB)"));
    expect(byKey("zeal-damned-consume-flesh").effect.formula).toBe(heal("Zeal-damned Ghoul"));
    expect(byKey("consume-living-metal").effect.formula).toBe(heal("Ore Louse"));
    // #3041: the heal of each new entry is the item's own number
    expect(byKey("kanker-consume-flesh").effect.formula).toBe(heal("Kanker"));
    expect(byKey("ghast-cultist-consume-flesh").effect.formula).toBe(heal("Ghast Cultist"));
    expect(byKey("yurgak-consume-flesh").effect.formula).toBe(heal("Yurgak"));
    // Skaveling: "1d6 plus 1d6 for every 2 levels" at the level-5 Skaveling (the only carrier) is 1 + floor(5 / 2) d6
    expect(byKey("skaveling-consume-flesh").effect.formula).toBe(`${1 + Math.floor(5 / 2)}d6`);
    expect(byKey("consume-organ").effect.amount).toBe(Number(/\[\[\/r (\d+) /.exec(sliceItem("Umasi").item.system.description.value)[1]));
    expect(byKey("extract-bones").effect.tempHp).toBe(Number(/gaining (\d+) temporary HP/.exec(sliceItem("Klacktel").item.system.description.value)[1]));
  });
});

describe("descriptorFromCorpseEntry", () => {
  const get = (key) => entries.find((e) => e.key === key);
  it("a heal entry is a selfHeal with its corpse filter", () => {
    const d = descriptorFromCorpseEntry(get("zeal-damned-consume-flesh"));
    expect(d).toMatchObject({ family: "selfHeal", cost: 1, params: { formula: "6d6" }, requirements: [{ type: "corpseNear", adjacent: true, maxAgeSeconds: 3600 }] });
    expect(d.corpse).toMatchObject({ maxAgeSeconds: 3600, oncePerCorpse: true, requireTraits: ["evil", "chaotic"] });
  });
  it("Leshy Ghoul has no once-per-corpse limit", () => {
    expect(descriptorFromCorpseEntry(get("leshy-ghoul-consume-flesh")).corpse.oncePerCorpse).toBe(false);
  });
  it("Consume Organ carries temp HP and the compendium effect", () => {
    const d = descriptorFromCorpseEntry(get("consume-organ"));
    expect(d.family).toBe("corpseTempHp");
    expect(d.params).toMatchObject({ amount: 15, effectUuid: "Compendium.pf2e.bestiary-effects.Item.Qa0HP5uCuqh4vxBh" });
    expect(d.corpse).toMatchObject({ maxAgeSeconds: 60, minSize: "sm", oncePerCorpse: true });
  });
  it("Extract Bones is same-space, destroys the corpse and has no age limit", () => {
    const d = descriptorFromCorpseEntry(get("extract-bones"));
    expect(d.family).toBe("corpseExtractBones");
    expect(d.params).toMatchObject({ tempHp: 50, tempHpSeconds: 3600, restrictTo: ["stride"], destroysCorpse: true });
    expect(d.corpse).toMatchObject({ sameSpace: true, minSize: "sm", maxAgeSeconds: Infinity });
    expect(d.requirements[0]).toMatchObject({ type: "corpseNear", adjacent: false });
  });
});

describe("the module table", () => {
  it("is empty until set, and setCorpseTable replaces it", () => {
    setCorpseTable(null);
    expect(getCorpseTable()).toEqual([]);
    setCorpseTable(entries);
    expect(getCorpseTable()).toBe(entries);
    setCorpseTable(null);
  });
});

// #2088: the Blood Soak entries (the self-effect kind and the two new corpse filters).
describe("selfEffect entries and the helpedKillBySelf / foeOnly filters (#2088)", () => {
  const good = entries.find((e) => e.key === "blood-soak-their");
  const BLOOD = "Compendium.pf2e.bestiary-effects.Item.wPIGBcpCqCWgrCiq";
  it("the shipped table holds the two Blood Soak entries with the real effect", () => {
    expect(good).toBeTruthy();
    expect(entries.find((e) => e.key === "blood-soak-its")).toBeTruthy();
    expect(good).toMatchObject({ name: "Blood Soak", cost: 1, destroysCorpse: false, effect: { kind: "selfEffect", effectUuid: BLOOD }, corpse: { maxAgeSeconds: 60, oncePerCorpse: false, helpedKillBySelf: true, foeOnly: true } });
  });
  it("accepts the flags and a selfEffect with a uuid; rejects a selfEffect without one or with a non-boolean flag", () => {
    expect(validateCorpseTable({ entries: [good] })).toMatchObject({ problems: [] });
    const res = validateCorpseTable({ entries: [
      { ...good, key: "a", effect: { kind: "selfEffect" } },
      { ...good, key: "b", effect: { kind: "selfEffect", effectUuid: "Compendium.pf2e.spells.Item.x" } },
      { ...good, key: "c", corpse: { ...good.corpse, foeOnly: "yes" } },
      { ...good, key: "d", corpse: { ...good.corpse, helpedKillBySelf: 1 } },
    ] });
    expect(res.entries).toEqual([]);
    expect(res.problems).toHaveLength(4);
  });
  it("maps to the corpseSelfEffect family carrying both filters", () => {
    const d = descriptorFromCorpseEntry(good);
    expect(d).toMatchObject({ family: "corpseSelfEffect", cost: 1, params: { effectUuid: BLOOD }, requirements: [{ type: "corpseNear", adjacent: true, maxAgeSeconds: 60 }] });
    expect(d.corpse).toMatchObject({ helpedKillBySelf: true, foeOnly: true, oncePerCorpse: false, destroysCorpse: false });
  });
  it("conforms to the schema (checked above) and the schema rejects a selfEffect without a uuid", () => {
    const validate = new Ajv({ allErrors: true }).compile(load("data/schema/npc-corpse-abilities.schema.json"));
    expect(validate({ ...raw, entries: [{ ...good, effect: { kind: "selfEffect" } }] })).toBe(false);
  });
});

// #2088: the Blood Soak entries are pinned against the real 8.7.2 pack items (skipped without the data checkout).
const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
describe.skipIf(!existsSync(PACKS))("Blood Soak entries match the real pf2e items (pf2e data)", () => {
  const packItem = (file, name = "Blood Soak") => JSON.parse(readFileSync(`${PACKS}/${file}`, "utf8")).items.find((i) => i.name === name);
  const their = ["hellbreakers-bestiary/redcap.json", "pathfinder-monster-core/redcap.json", "shades-of-blood-bestiary/book-2-the-broken-palace/shankfingers.json"];
  const its = ["one-shot-bestiary/a-few-flowers-more/carl-the-cobbler.json", "sky-kings-tomb-bestiary/book-2-cult-of-the-cave-worm/redcap-cavalry.json"];
  it.each(their)("%s matches the \"their\" entry only", (f) => expect(corpseEntryFor(packItem(f), entries)?.key).toBe("blood-soak-their"));
  it.each(its)("%s matches the \"its\" entry only", (f) => expect(corpseEntryFor(packItem(f), entries)?.key).toBe("blood-soak-its"));
  it("the Redcap Brigade's Blood Soak (a different text) matches no entry", () => expect(corpseEntryFor(packItem("battlecry-bestiary/redcap-brigade.json"), entries)).toBeNull());
  it("the linked Effect: Blood Soak exists in bestiary-effects with a +4 status damage modifier for 1 minute", () => {
    const eff = JSON.parse(readFileSync(`${PACKS}/bestiary-effects/effect-blood-soak.json`, "utf8"));
    expect(eff.name).toBe("Effect: Blood Soak");
    expect(eff.system.rules).toEqual([{ key: "FlatModifier", selector: "damage", type: "status", value: 4 }]);
    expect(eff.system.duration).toMatchObject({ unit: "minutes", value: 1 });
    expect(entries.find((e) => e.key === "blood-soak-their").effect.effectUuid).toBe(`Compendium.pf2e.bestiary-effects.Item.${eff._id}`);
  });
});
