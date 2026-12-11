import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validateCastTable, castEntryFor, setCastTable, getCastTable, expandOptions, boonEffectSource, entryWired, WIRED_KINDS, LEFT_OUT,
  lockedOut, lockoutStamp, temporaryEntrySource, temporarySpellSource, CAST_BOON_FLAG, TEMP_CAST_FLAG,
} from "../scripts/npc-cast-with-ability.mjs";

// #1748 Task 1: the reviewed cast-with-ability table (Don Mask, Telepathic Ballad), pinned per item by
// descriptionHash, against the real pf2e 8.7.2 items (tests/fixtures/npc-cast-with-ability-slice.json). The
// completeness and left-out assertions live here (the shared audit, tools/npc-self-audit.mjs, is Task 4's).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-cast-with-ability-slice.json");
const raw = load("data/npc-cast-with-ability.json");
const schema = load("data/schema/npc-cast-with-ability.schema.json");

const textOf = (f) => f.item.system.description.value;
const withText = (f, desc) => ({ ...f.item, system: { ...f.item.system, description: { value: desc } } });
const plain = (f) => textOf(f).replace(/<[^>]+>/g, " ").replace(/@UUID\[[^\]]*?([^.\]]*)\](?:\{([^}]*)\})?/g, (_m, name, label) => label ?? name).replace(/\s+/g, " ");
const idOf = (uuid) => uuid.split(".").at(-1);
const effectRules = (uuid) => slice.effects[idOf(uuid)]?.rules ?? null;
const { entries, problems } = validateCastTable(raw, { effectRules, spellFacts: (uuid) => slice.spells[idOf(uuid)] ?? null });
const mask = entries.find((e) => e.kind === "donMask");
const ballad = entries.find((e) => e.kind === "ballad");
const fixtureOf = (name) => slice.entries.find((f) => f.name === name);
const actorOf = (type = "npc") => ({ type });

afterEach(() => setCastTable(null));

describe("the slice of real pf2e items", () => {
  it("holds exactly one text of Don Mask and one of Telepathic Ballad (1 row each across all packs), each hashing to its recorded hash", () => {
    expect(slice.scan).toEqual({ "Don Mask": { rows: 1, texts: 1 }, "Telepathic Ballad": { rows: 1, texts: 1 } });
    expect(slice.entries.map((f) => [f.name, f.actors])).toEqual([["Don Mask", ["Iruxi Masked Mummer"]], ["Telepathic Ballad", ["Love Siktempora"]]]);
    for (const f of slice.entries) expect(descriptionHash(textOf(f)), f.name).toBe(f.descriptionHash);
    expect(slice.leftOut).toEqual([]);
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator, effects and spells resolved", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(raw.entries.length);
    expect(entries.map((e) => e.key)).toEqual(["cast-with-ability|don-mask", "cast-with-ability|telepathic-ballad"]);
  });
  it("has a reviewer and a matching fixture on each entry", () => {
    for (const e of entries) {
      expect(e.reviewer.length).toBeGreaterThan(10);
      expect(e.fixture).toEqual({ name: e.name, cost: e.cost, descriptionHash: e.descriptionHash });
    }
  });
  it("rejects an entry whose fixture, hash, cost, spell or effect does not check out, keeping the rest", () => {
    const bad = (patch) => validateCastTable({ entries: [{ ...raw.entries[0], ...patch }, raw.entries[1]] }, { effectRules, spellFacts: (u) => slice.spells[idOf(u)] ?? null });
    expect(bad({ descriptionHash: "xyz" }).problems.join()).toMatch(/descriptionHash/);
    expect(bad({ cost: 4 }).problems.join()).toMatch(/cost/);
    expect(bad({ options: [{ ...raw.entries[0].options[0], spellUuid: "Compendium.pf2e.spells-srd.Item.AAAAAAAAAAAAAAAA" }] }).problems.join()).toMatch(/spell/);
    expect(bad({ options: [{ ...raw.entries[0].options[0], boon: "nonsense" }] }).problems.join()).toMatch(/boon/);
    expect(bad({ unknownField: 1 }).problems.join()).toMatch(/unknown field/);
    expect(bad({ fixture: { name: "Don Mask", cost: 2, descriptionHash: "04d34d53f0f2e9" } }).problems.join()).toMatch(/fixture/);
    expect(bad({ descriptionHash: "xyz" }).entries.map((e) => e.key)).toEqual(["cast-with-ability|telepathic-ballad"]);
    expect(validateCastTable({ nope: 1 }).entries).toEqual([]);
    const dup = validateCastTable({ entries: [raw.entries[0], raw.entries[0]] }, {});
    expect(dup.entries).toHaveLength(1);
    expect(dup.problems.join()).toMatch(/duplicate/);
  });
  it("Don Mask and the Ballad are both wired", () => {
    expect(WIRED_KINDS).toEqual(["donMask", "ballad"]);
    expect(entryWired(mask)).toBe(true);
    expect(entryWired(ballad)).toBe(true);
    expect(entryWired({ kind: "other" })).toBe(false);
  });
});

describe("matching an item to its entry", () => {
  it("each real item matches its entry on an npc, and only on an npc", () => {
    for (const [name, entry] of [["Don Mask", mask], ["Telepathic Ballad", ballad]]) {
      const f = fixtureOf(name);
      expect(castEntryFor(actorOf(), f.item, entries)?.key, name).toBe(entry.key);
      expect(castEntryFor(null, f.item, entries)?.key, name).toBe(entry.key);
      expect(castEntryFor(actorOf("character"), f.item, entries), name).toBeNull();
    }
  });
  it("a one-word change to the text, or a different name, matches nothing", () => {
    for (const [name, word] of [["Don Mask", "mummer"], ["Telepathic Ballad", "casts"]]) {
      const f = fixtureOf(name);
      const text = textOf(f);
      expect(text).toContain(word);
      expect(castEntryFor(actorOf(), withText(f, text), entries), name).not.toBeNull();
      expect(castEntryFor(actorOf(), withText(f, text.replace(word, "changed")), entries), name).toBeNull();
      expect(castEntryFor(actorOf(), { ...f.item, name: `${name} (Other)` }, entries), name).toBeNull();
    }
    const f = fixtureOf("Don Mask");
    expect(castEntryFor(actorOf(), withText(f, textOf(f).replace("2d6 fire", "3d6 fire")), entries)).toBeNull();
    expect(castEntryFor(actorOf(), withText(f, textOf(f).replace("5th rank, DC 27", "5th rank, DC 30")), entries)).toBeNull();
  });
  it("reads the loaded table by default and nothing when none is loaded", () => {
    const f = fixtureOf("Don Mask");
    expect(castEntryFor(actorOf(), f.item)).toBeNull();
    setCastTable(entries);
    expect(getCastTable()).toBe(entries);
    expect(castEntryFor(actorOf(), f.item)?.key).toBe("cast-with-ability|don-mask");
  });
});

describe("Don Mask: the real text and its options", () => {
  const f = fixtureOf("Don Mask");
  const text = plain(f);
  it("is a 3-action offensive primal activity, once per 10 minutes, with a 1 minute boon, then Fatigued, cast as primal 5th rank DC 27", () => {
    expect(f.item.system.actions.value).toBe(3);
    expect(f.item.system.frequency).toEqual({ max: 1, per: "PT10M" });
    expect(f.item.system.selfEffect.name).toBe("Effect: Don Mask");
    expect(text).toMatch(/spell the mummer can cast as a primal innate spell \(5th rank, DC 27\) as part of the Don Mask activity/);
    expect(text).toMatch(/gains a primal boon that lasts for 1 minute/);
    expect(text).toMatch(/the spell and boon end if either is still active, and the mummer is Fatigued/);
    expect(mask).toMatchObject({ cost: 3, lockoutSeconds: 600, boonSeconds: 60, endCondition: "fatigued", spell: { tradition: "primal", rank: 5, dc: 27 } });
  });
  it("names five masks; four are built (one option each, labelled Don Mask: <mask>) and King of Storms is left out", () => {
    const named = [...text.matchAll(/([A-Z][A-Za-z' ,-]+?) \((?:tyrannosaurus|griffon or iruxi|roc or horned dragon|mosasaur|naga or spinosaurus) mask\)/g)].map((m) => m[1].trim());
    expect(named).toEqual(["Fiery Akkarok", "Hazi Zephyr-Borne", "King of Storms", "Nessek, the Wave Dancer", "Zalok, Who was Called to Black Harbor"]);
    const options = expandOptions(mask);
    expect(options.map((o) => o.label)).toEqual(["Don Mask: Fiery Akkarok", "Don Mask: Hazi Zephyr-Borne", "Don Mask: Nessek, the Wave Dancer", "Don Mask: Zalok"]);
    for (const o of options) expect(o).toMatchObject({ rank: 5, dc: 27, tradition: "primal", cost: 3 });
    expect(LEFT_OUT.filter((x) => x.ability === "Don Mask").map((x) => x.mask)).toEqual(["King of Storms"]);
    for (const n of named) {
      const built = options.some((o) => n.startsWith(o.mask));
      const out = LEFT_OUT.some((x) => x.ability === "Don Mask" && n.startsWith(x.mask));
      expect(built !== out, n).toBe(true);
    }
  });
  it("each option's spell is the real compendium spell the text names, embedded by uuid, at most rank 5", () => {
    const expected = { "fiery-akkarok": "blazing-bolt", "hazi-zephyr-borne": "wall-of-wind", "nessek": "slither", "zalok": "hydraulic-torrent" };
    for (const o of expandOptions(mask)) {
      const spell = slice.spells[idOf(o.spellUuid)];
      expect(spell, o.key).toBeTruthy();
      expect(o.spellUuid).toBe(`Compendium.pf2e.spells-srd.Item.${idOf(o.spellUuid)}`);
      expect(spell.slug, o.key).toBe(expected[o.key]);
      expect(o.spellSlug).toBe(spell.slug);
      expect(spell.rank).toBeLessThanOrEqual(5);
      expect(text).toContain(`Spell ${spell.name}`);
    }
    expect(Object.keys(slice.spells).length).toBeGreaterThanOrEqual(5);
  });
  it("Blazing Bolt is cast as its 3-action version: the pinned overlay is the 2-or-3-action 4d6 one", () => {
    const o = expandOptions(mask).find((x) => x.key === "fiery-akkarok");
    const spell = slice.spells[idOf(o.spellUuid)];
    expect(text).toContain("(3-action version)");
    expect(o.overlayIds).toHaveLength(1);
    expect(spell.overlays[o.overlayIds[0]]).toMatchObject({ time: { value: "2 or 3" }, damage: ["4d6"] });
    for (const x of expandOptions(mask).filter((y) => y.key !== "fiery-akkarok")) expect(x.overlayIds).toBeUndefined();
  });
  it("the spell is cast as a card: the module does not resolve its attack, save or area (recorded on every option)", () => {
    for (const o of expandOptions(mask)) expect(o.resolution).toBe("card");
  });
  it("every built boon sentence is in the real text and its rules cover it", () => {
    expect(text).toMatch(/Fiery Akkarok.*Boon The mummer's melee Strikes deal an additional 2d6 fire damage/);
    expect(text).toMatch(/Hazi Zephyr-Borne.*Boon The mummer gains a fly Speed of 20 feet/);
    expect(text).toMatch(/Nessek, the Wave Dancer.*Boon The mummer's claw Strikes deal an additional 2d4 persistent bleed damage/);
    expect(text).toMatch(/Zalok.*Boon The mummer gains a \+10-foot status bonus to their land Speed and swim Speed/);
  });
});

describe("Don Mask: the module-authored boon effects", () => {
  const options = Object.fromEntries(expandOptions(mask).map((o) => [o.key, o]));
  const source = (key) => boonEffectSource(options[key]);
  const compendium = Object.values(slice.effects).find((x) => x.name === "Effect: Don Mask");
  const stripped = (rules) => rules.map(({ predicate, ...r }) => r);
  it("has no ChoiceSet (the compendium effect's is never answered), a 1 minute duration and its own flag", () => {
    expect(compendium.rules.some((r) => r.key === "ChoiceSet")).toBe(true);
    for (const key of Object.keys(options)) {
      const s = source(key);
      expect(s.type).toBe("effect");
      expect(s.name).toBe(`Effect: Don Mask (${options[key].mask})`);
      expect(s.system.duration).toEqual({ value: 1, unit: "minutes", expiry: null, sustained: false });
      expect(s.system.rules.some((r) => r.key === "ChoiceSet" || r.key === "GrantItem")).toBe(false);
      expect(s.flags["pf2e-dungeon-crawl"][CAST_BOON_FLAG]).toEqual({ entryKey: "cast-with-ability|don-mask", optionKey: key });
      expect(s.flags["pf2e-dungeon-crawl"].agentSelfEffect).toBeUndefined();
    }
    expect(CAST_BOON_FLAG).toBe("castWithAbility");
  });
  it("Fiery Akkarok: 2d6 fire on melee Strikes (the compendium rule)", () => {
    const real = stripped(compendium.rules.filter((r) => (r.predicate ?? []).includes("don-mask:akkarok")));
    expect(source("fiery-akkarok").system.rules).toEqual(real);
    expect(real).toEqual([{ key: "DamageDice", selector: "melee-strike-damage", diceNumber: 2, dieSize: "d6", damageType: "fire" }]);
  });
  it("Hazi Zephyr-Borne: fly Speed 20 (the compendium rule)", () => {
    const real = stripped(compendium.rules.filter((r) => (r.predicate ?? []).includes("don-mask:hazi")));
    expect(source("hazi-zephyr-borne").system.rules).toEqual(real);
    expect(real).toEqual([{ key: "BaseSpeed", selector: "fly", value: 20 }]);
  });
  it("Nessek: 2d4 persistent bleed on claw Strikes (the compendium rule plus the persistent category the text says)", () => {
    const real = stripped(compendium.rules.filter((r) => (r.predicate ?? []).includes("don-mask:nessek")));
    expect(real[0].damageType).toBe("bleed");
    expect(real[0].category).toBeUndefined();
    expect(source("nessek").system.rules).toEqual([{ ...real[0], category: "persistent" }]);
  });
  it("Zalok: +10 status to land and swim Speed (the compendium rule)", () => {
    const real = stripped(compendium.rules.filter((r) => (r.predicate ?? []).includes("don-mask:zalok")));
    expect(source("zalok").system.rules).toEqual(real);
    expect(real).toEqual([{ key: "FlatModifier", selector: ["land-speed", "swim-speed"], type: "status", value: 10 }]);
  });
  it("returns a fresh object on every call and null for an option with no boon", () => {
    expect(source("zalok")).not.toBe(source("zalok"));
    source("zalok").system.rules.length = 0;
    expect(source("zalok").system.rules).toHaveLength(1);
    expect(boonEffectSource({ key: "x" })).toBeNull();
    expect(boonEffectSource(null)).toBeNull();
  });
  it("the creature's own Strikes are what the selectors reach: a Claw, a Tail, and no Strike named like a mask", () => {
    const strikes = slice.creatures["Iruxi Masked Mummer"].strikes;
    expect(strikes.map((s) => s.slug)).toEqual(["tail", "claw", "spectral-roar"]);
    expect(strikes.find((s) => s.slug === "claw").traits).toContain("unarmed");
  });
});

describe("King of Storms and the other left-out masks", () => {
  it("King of Storms is the only left-out option and names what is missing", () => {
    expect(LEFT_OUT.map((x) => `${x.ability}|${x.mask}`)).toEqual(["Don Mask|King of Storms"]);
    const x = LEFT_OUT[0];
    expect(x.reason).toMatch(/Reactive Strike/);
    expect(x.reason).toMatch(/tail/i);
    expect(x.reason.length).toBeGreaterThan(80);
    expect(x).toMatchObject({ texts: 1, rows: 1 });
  });
  it("the reaction the text grants is a real Reactive Strike the boon effect would need to grant and restrict to the tail", () => {
    const real = Object.values(slice.effects).find((e) => e.name === "Effect: Don Mask").rules.find((r) => (r.predicate ?? []).includes("don-mask:king-of-storms"));
    expect(real).toMatchObject({ key: "GrantItem", uuid: "Compendium.pf2e.bestiary-ability-glossary-srd.Item.Reactive Strike" });
    expect(plain(fixtureOf("Don Mask"))).toMatch(/Reactive Strike reaction that can be used only with their tail/);
  });
  it("no option of the table reaches the King of Storms (no spell, no boon id)", () => {
    expect(JSON.stringify(raw)).not.toMatch(/howling-blizzard|king-of-storms/i);
  });
  it("the spells of the other left-out mask are real and beyond the AI's cone scope (recorded so a later change is a decision)", () => {
    const blizzard = Object.values(slice.spells).find((s) => s.slug === "howling-blizzard");
    expect(blizzard.area.type).toBe("cone");
    expect(LEFT_OUT[0].reason).toMatch(/Howling Blizzard/);
  });
});

describe("Telepathic Ballad: the real text and its options", () => {
  const f = fixtureOf("Telepathic Ballad");
  const text = plain(f);
  it("is a 1-action ability casting Courageous Anthem or Rallying Anthem in a 200-foot emanation at +2", () => {
    expect(f.item.system.actions.value).toBe(1);
    expect(text).toMatch(/casts Courageous Anthem or Rallying Anthem\. It increases the area to a @Template\[emanation\|distance:200\] and increases the status bonuses the cantrip provides to \+2/);
    expect(ballad).toMatchObject({ cost: 1, emanationFeet: 200 });
  });
  it("expands to two anthem options, each with its +2 effect, its spell slugs and a 1-round override", () => {
    const options = expandOptions(ballad);
    expect(options.map((o) => o.label)).toEqual(["Telepathic Ballad: Courageous Anthem", "Telepathic Ballad: Rallying Anthem"]);
    const [courage, defense] = options;
    expect(courage.allyEffectUuid).toBe("Compendium.pf2e.bestiary-effects.Item.uFi8GhPkYY3ti40N");
    expect(defense.allyEffectUuid).toBe("Compendium.pf2e.bestiary-effects.Item.MKC2ne315YiCUiWd");
    expect(slice.effects.uFi8GhPkYY3ti40N.name).toBe("Effect: Inspire Courage (Love Siktempora)");
    expect(slice.effects.MKC2ne315YiCUiWd.name).toBe("Effect: Inspire Defense (Love Siktempora)");
    for (const o of options) expect(o).toMatchObject({ emanationFeet: 200, effectRounds: 1, cost: 1 });
  });
  it("the creature carries the anthems as the pre-remaster Inspire Courage / Inspire Defense cantrips in a focus entry, so each option lists both slugs", () => {
    const c = slice.creatures["Love Siktempora"];
    expect(c.entries.map((e) => [e.name, e.prepared])).toEqual([["Occult Innate Spells", "innate"], ["Bard Composition Spells", "focus"]]);
    expect(c.spells.filter((s) => s.entry === "Bard Composition Spells").map((s) => s.slug)).toEqual(["inspire-defense", "inspire-courage", "lingering-composition"]);
    expect(c.spells.some((s) => ["courageous-anthem", "rallying-anthem"].includes(s.slug))).toBe(false);
    const [courage, defense] = expandOptions(ballad);
    expect(courage.spellSlugs).toEqual(["courageous-anthem", "inspire-courage"]);
    expect(defense.spellSlugs).toEqual(["rallying-anthem", "inspire-defense"]);
    expect(Object.values(slice.spells).filter((s) => ["courageous-anthem", "rallying-anthem"].includes(s.slug))).toHaveLength(2);
  });
  it("the +2 effects are the real compendium effects: Courage lasts 'unlimited' there, so the table pins a 1 round override; Defense is 1 round", () => {
    const courage = slice.effects.uFi8GhPkYY3ti40N;
    const defense = slice.effects.MKC2ne315YiCUiWd;
    expect(courage.duration).toMatchObject({ unit: "unlimited", value: -1, expiry: "turn-start" });
    expect(defense.duration).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-start" });
    expect(courage.rules).toEqual([
      { key: "FlatModifier", selector: ["attack", "damage"], type: "status", value: 2 },
      { key: "FlatModifier", predicate: ["fear"], selector: "saving-throw", type: "status", value: 2 },
    ]);
    expect(defense.rules).toEqual([
      { key: "FlatModifier", label: "Inspire Defense", selector: ["ac", "saving-throw"], type: "status", value: 2 },
      { key: "Resistance", type: "physical", value: 4 },
    ]);
  });
  it("the unlinked Ballad has no boon, no lockout and no spell DC of its own", () => {
    expect(ballad.lockoutSeconds).toBeUndefined();
    expect(ballad.spell).toBeUndefined();
    for (const o of expandOptions(ballad)) expect(boonEffectSource(o)).toBeNull();
  });
});

describe("the world-time lockout (the #1743 helpers)", () => {
  const actorWith = (flags) => ({ getFlag: (scope, key) => (scope === "pf2e-dungeon-crawl" ? flags[key] : undefined) });
  it("is not locked before use, locked for 599 seconds after and free at 600", () => {
    const stamp = lockoutStamp(mask.key, 1000, mask.lockoutSeconds);
    expect(stamp).toEqual({ "cast-with-ability|don-mask": 1600 });
    const actor = actorWith({ timedLockouts: stamp });
    expect(lockedOut(actorWith({}), mask.key, 1000)).toBe(false);
    expect(lockedOut(actor, mask.key, 1599)).toBe(true);
    expect(lockedOut(actor, mask.key, 1600)).toBe(false);
    expect(lockedOut(actor, mask.key, NaN)).toBe(true);
  });
});

describe("the temporary innate entry and spell data", () => {
  it("builds a primal innate NPC entry whose derived spell DC is the one asked for (spelldc.dc is the DC, spelldc.value the attack)", () => {
    const e = temporaryEntrySource({ dc: 27 });
    expect(e).toMatchObject({ type: "spellcastingEntry", system: { prepared: { value: "innate" }, tradition: { value: "primal" }, spelldc: { dc: 27, value: 17 } } });
    expect(e.flags["pf2e-dungeon-crawl"][TEMP_CAST_FLAG]).toBe(true);
  });
  it("offsets the elite or weak adjustment the system adds to an NPC's spell DC, so the derived DC stays 27", () => {
    expect(temporaryEntrySource({ dc: 27, adjustment: 2 }).system.spelldc).toEqual({ dc: 25, value: 15 });
    expect(temporaryEntrySource({ dc: 27, adjustment: -2 }).system.spelldc).toEqual({ dc: 29, value: 19 });
  });
  it("embeds the spell on that entry at the heightened rank with one innate use, keeping the source untouched", () => {
    const source = { name: "Slither", type: "spell", system: { location: { value: null }, level: { value: 5 } }, flags: {} };
    const s = temporarySpellSource(source, "ENTRY1", 5);
    expect(s.system.location).toEqual({ value: "ENTRY1", heightenedLevel: 5, uses: { value: 1, max: 1 } });
    expect(s.flags["pf2e-dungeon-crawl"][TEMP_CAST_FLAG]).toBe(true);
    expect(source.system.location).toEqual({ value: null });
    expect(temporarySpellSource(source, "E", 5)).not.toBe(s);
  });
});
