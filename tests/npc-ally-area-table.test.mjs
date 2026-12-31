import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validateAllyAreaTable, allyAreaEntryFor, descriptorFromEntry, getAllyAreaTable, setAllyAreaTable, LEFT_OUT,
} from "../scripts/npc-ally-area-table.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";

// #1758: the reviewed ally-area effect table (buffs and a heal for allies in an emanation), pinned per item by
// descriptionHash, against the real pf2e 8.7.2 items (tests/fixtures/npc-ally-area-slice.json). The completeness
// and left-out assertions live here (the shared audit, tools/npc-self-audit.mjs, is Task 4's).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-area-slice.json");
const raw = load("data/npc-ally-area-effects.json");
const schema = load("data/schema/npc-ally-area-effects.schema.json");
const { entries, problems } = validateAllyAreaTable(raw);

const textOf = (f) => f.item.system.description.value;
const withText = (f, desc) => ({ ...f.item, system: { ...f.item.system, description: { value: desc } } });
const byHash = (hash) => [...slice.entries, ...slice.leftOut].find((f) => f.descriptionHash === hash);
const entryOfHash = (hash) => entries.find((e) => e.descriptionHash === hash);
const uuidOf = (id) => `Compendium.pf2e.bestiary-effects.Item.${id}`;
const idOf = (uuid) => uuid.split(".").at(-1);
const plain = (f) => textOf(f).replace(/<[^>]+>/g, " ").replace(/@Template\[[^\]]*\]\{([^}]*)\}/g, "$1").replace(/\s+/g, " ");

afterEach(() => setAllyAreaTable(null));

describe("the slice of real pf2e items", () => {
  it("holds the 26 built texts, the 3 same-name items that are other abilities and the 4 texts without an entry", () => {
    expect(slice.entries).toHaveLength(26); // #4549: + Bark Orders (Chief Sootscale) and Flight Commander of Dis (Munagola); #1945: + Song of the Skies; #3044: + No Quarter! (Naiad Commander) and Reminder of Doom; #3142: + Call Dancers; #2835: + the two Stoke the Fervent texts; #1946: + Stay in the Fight! and the three Prepare Fangs texts
    const counts = {};
    for (const f of slice.entries) counts[f.name] = (counts[f.name] ?? 0) + f.actors.length;
    expect(counts).toEqual({ "Battle Cry": 4, "Call Dancers": 1, "Call to Blood": 1, "Chaotic Spawning": 1, "Commanding Shout": 1, "Dire Warning": 1, "Enraging Whistle": 2, "Healing Pulse": 1, "Inspired Recitation": 1, "Lantern of Hope": 2, "No Quarter!": 1, "Song of the Skies": 1, "Prepare Fangs": 3, "Reminder of Doom": 1, "Scraping Clamor": 1, "Stay in the Fight!": 1, "Stoke the Fervent": 3, "Bark Orders": 1, "Flight Commander of Dis": 1 });
    expect(slice.unaffected.map((f) => f.name)).toEqual(["Battle Cry", "Battle Cry", "Battle Cry"]);
    expect(slice.unaffected.flatMap((f) => f.actors)).toHaveLength(4);
    const left = {};
    for (const f of slice.leftOut) left[f.name] = (left[f.name] ?? 0) + 1;
    expect(left).toEqual({ "Call to Action": 1, "No Quarter!": 2, "Recount Epic": 1 }); // #3044: the two other No Quarter! texts (Ship Captain / Kitari Lambossa, Captain Fraez) stay with the regex parser
    for (const f of [...slice.entries, ...slice.unaffected, ...slice.leftOut]) expect(descriptionHash(textOf(f)), f.actors.join()).toBe(f.descriptionHash);
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(raw.entries.length);
  });
  it("has unique ally-area|<slug> keys, a reviewer and a matching fixture on each", () => {
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
    for (const e of entries) {
      expect(e.key).toMatch(/^ally-area\|[a-z0-9-]+$/);
      expect(e.reviewer.length).toBeGreaterThan(10);
      expect(e.fixture).toEqual({ name: e.name, cost: e.cost, descriptionHash: e.descriptionHash });
    }
  });
  it("every real text matches exactly its own entry; a one-word change or another name matches none", () => {
    expect(entries).toHaveLength(slice.entries.length);
    for (const f of slice.entries) {
      const hits = entries.filter((e) => e.name === f.name && e.descriptionHash === descriptionHash(textOf(f)));
      expect(hits, f.actors.join()).toHaveLength(1);
      expect(allyAreaEntryFor(f.item, entries)).toBe(hits[0]);
      expect(hits[0].cost, f.actors.join()).toBe(f.item.system.actions.value);
      const changed = textOf(f).replace(/\b(gains?|granting|restores|restoring|bonus|within|until|for|allies|allied|Good|each)\b/, "XXX");
      expect(changed, f.actors.join()).not.toBe(textOf(f));
      expect(allyAreaEntryFor(withText(f, changed), entries), f.actors.join()).toBeNull();
      expect(allyAreaEntryFor({ ...f.item, name: `${f.name}!` }, entries)).toBeNull();
    }
  });
  it("the same-name items that are other abilities (demoralize on initiative) have no entry", () => {
    for (const f of slice.unaffected) expect(allyAreaEntryFor(f.item, entries), f.actors.join()).toBeNull();
  });
  it("is empty and inert until loaded", () => {
    expect(getAllyAreaTable()).toEqual([]);
    expect(allyAreaEntryFor(slice.entries[0].item)).toBeNull();
    setAllyAreaTable(entries);
    expect(getAllyAreaTable()).toBe(entries);
    expect(allyAreaEntryFor(slice.entries[0].item)).toBeTruthy();
  });
});

describe("radius, subject and filters equal the item's own text", () => {
  const want = {
    "0a76193ab204bf": { name: "Dire Warning", feet: 60, self: true, filters: [{ type: "hears", understand: true }], effect: "Cc5WsKkbOPOzopCY", cost: 1 },
    "1d740d7a39c45a": { name: "Battle Cry", feet: 60, self: true, filters: [{ type: "ancestryOrTrait", value: "orc" }, { type: "hears", understand: false }], effect: "Yqq4AkZ9lrm4CcID", cost: 1 },
    "0da4462a93a0c2": { name: "Battle Cry", feet: 60, self: true, filters: [{ type: "ancestryOrTrait", value: "orc" }, { type: "hears", understand: false }], effect: "Yqq4AkZ9lrm4CcID", cost: 1 },
    "1be85831f86e43": { name: "Battle Cry", feet: 60, self: true, filters: [{ type: "ancestryOrTrait", value: "orc" }, { type: "hears", understand: false }], effect: "Yqq4AkZ9lrm4CcID", cost: 1 },
    "0862b697ce1737": { name: "Battle Cry", feet: 60, self: true, filters: [{ type: "hears", understand: false }], effect: "TjRZbd52qWPjTbNT", cost: 1 },
    "0ca988c15d37f9": { name: "Call to Blood", feet: 30, self: true, filters: [{ type: "ancestryOrTrait", value: "caligni" }], effect: "v54mj5jknAynlCM9", cost: 2 },
    "1ddea48dbbc6c3": { name: "Lantern of Hope", feet: 30, self: false, filters: [{ type: "alignmentTrait", value: "good" }], effect: "37wbBpPBi5eBtNqM", cost: 1 },
    "1dffa6db3e79ca": { name: "Lantern of Hope", feet: 30, self: false, filters: [{ type: "alignmentTrait", value: "good" }], effect: "hdsl0XexqEL2emE3", cost: 1 },
    "02c7c40ae542f2": { name: "Enraging Whistle", feet: 60, self: false, filters: [{ type: "ancestryOrTrait", value: "animal" }], effect: "DPN3d9EZM9XqktWT", cost: 2 },
    "185fcfd754447a": { name: "Inspired Recitation", feet: 60, self: false, filters: [], effect: "MT5gxuuxBaN2RdYf", cost: 1 },
    "0a702217ccf699": { name: "Healing Pulse", feet: 10, self: true, filters: [{ type: "living" }], effect: undefined, cost: 3 },
    "05fe6386aebdc8": { name: "Scraping Clamor", feet: 30, self: true, filters: [{ type: "hears", understand: false }], effect: "wcNGbhwn3AuamtsX", cost: 1 },
    "15b259508f67fa": { name: "Commanding Shout", feet: "scene", self: false, filters: [{ type: "nameMatches", value: ["Gorumite Infantry", "VUnzeDyz7gkJbS15"] }, { type: "notDeafened" }], effect: "F1JHRa75KBAjHOs1", cost: 1 },
    "01a6e914d654d8": { name: "Chaotic Spawning", feet: 100, self: false, filters: [{ type: "nameMatches", value: ["Vescavor Swarm", "Damned Vescavor Swarm", "ksJuhQGIyTejZYWS", "Kz35FBcrdy5ej0Lr"] }], effect: "jhPkOUdLPSQ46vkU", cost: 3 },
    "14464a6d191561": { name: "Stoke the Fervent", feet: "scene", self: true, filters: [{ type: "notDeafened" }], effect: "eE3FEpjk2HdZDzSA", cost: 2 }, // #2835
    "0c3868cf5ad899": { name: "Stay in the Fight!", feet: "scene", self: false, filters: [{ type: "hasAuraEffect", slug: "inspiring-aura" }, { type: "notDeafened" }], effect: "WF0Ydce6nmFDNnrf", cost: 2 }, // #1946
    "02adefba5a59a3": { name: "Prepare Fangs", feet: 30, self: true, filters: [], effect: "HF2kOaqrjCkaZnK9", cost: 2 }, // #1946: Aspis Enforcer, +3
    "0cb5e6addc24ed": { name: "Prepare Fangs", feet: 30, self: true, filters: [], effect: "HF2kOaqrjCkaZnK9", cost: 2 }, // #1946: Aspis Oppressor, +4
    "0a1c3f8f11d632": { name: "Prepare Fangs", feet: 30, self: true, filters: [], effect: "HF2kOaqrjCkaZnK9", cost: 2 }, // #1946: Aspis Usurper, +2
    "1671f2e6bcf89d": { name: "Stoke the Fervent", feet: "scene", self: true, filters: [{ type: "notDeafened" }], effect: "J6EwMsXtXg30eaiB", cost: 2 }, // #2835
    "17d4edc20cf0d2": { name: "No Quarter!", feet: 20, self: false, filters: [{ type: "levelAtMost", value: "self" }, { type: "hears", understand: true }], effect: "TjRZbd52qWPjTbNT", cost: 1 }, // #3044: expiry turn-end
    "1f22575e032650": { name: "Reminder of Doom", feet: 60, self: true, filters: [{ type: "hears", understand: true }], effect: "IrXb05caCTkP792e", cost: 1 }, // #3044: expiry turn-end
    "022a655e3de3a4": { name: "Song of the Skies", feet: 60, self: false, filters: [{ type: "notDeafened" }], effect: undefined, cost: 1 }, // #1945: effectUuids (the fly effect and Unfettered Movement) and a moduleEffect
    "0141a581c5d7db": { name: "Call Dancers", feet: "scene", self: false, filters: [{ type: "nameMatches", value: ["Dancing Night Parade", "vf59nmtYaF0se9Ui"] }, { type: "notDeafened" }], effect: undefined, cost: 2 }, // #3142
    "1e2f748626ee49": { name: "Bark Orders", feet: 30, self: false, filters: [{ type: "ancestryOrTrait", value: "kobold" }, { type: "notDeafened" }], effect: "Hv4NO0HADyAAdS4F", cost: 1 }, // #4549: Chief Sootscale
    "05e7c28521ab32": { name: "Flight Commander of Dis", feet: 30, self: true, filters: [{ type: "ancestryOrTrait", value: "unholy" }, { type: "notDeafened" }, { type: "hasFlySpeed" }], effect: "GEsoUTaZGcM0tCiZ", cost: 1 }, // #4549: Munagola
  };
  it("each entry states the radius, subject, filters, effect and cost its own text names", () => {
    expect(Object.keys(want).sort()).toEqual(entries.map((e) => e.descriptionHash).sort());
    for (const [hash, w] of Object.entries(want)) {
      const e = entryOfHash(hash);
      expect(e, hash).toBeTruthy();
      expect(e.name).toBe(w.name);
      expect(e.distanceFeet, hash).toBe(w.feet);
      expect(e.includeSelf, hash).toBe(w.self);
      expect(e.filters, hash).toEqual(w.filters);
      expect(e.cost, hash).toBe(w.cost);
      expect(e.effectUuid, hash).toBe(w.effect ? uuidOf(w.effect) : undefined);
    }
  });
  it("the radius is the number in the text, and an emanation or 'within N feet' phrase", () => {
    // #2270: Commanding Shout's "within earshot" gives no number: its scene range is the owner-review deviation, checked in commanding-shout-table.test.mjs
    for (const e of entries.filter((x) => x.distanceFeet !== "scene")) {
      const f = byHash(e.descriptionHash);
      expect(plain(f), e.key).toMatch(new RegExp(`within ${e.distanceFeet} feet`));
    }
    expect(plain(byHash(entryOfHash("15b259508f67fa").descriptionHash))).toMatch(/as long as the troop is within earshot/);
  });
  it("includeSelf follows the text: 'themself and', 'Qormintur and', 'Each caligni' and 'the turtle and' name the creature; 'all allies' and 'Good allies' do not", () => {
    const named = { "0a76193ab204bf": /Qormintur and all allies/, "1d740d7a39c45a": /gives themself and all orc allies/, "0da4462a93a0c2": /gives themself and all orc allies/, "1be85831f86e43": /gives themself and all orc allies/, "0862b697ce1737": /granting herself and all allies/, "0ca988c15d37f9": /Each caligni within/, "0a702217ccf699": /to the turtle and each living ally/, "05fe6386aebdc8": /all creatures within 30 feet/ };
    named["15b259508f67fa"] = /commands the Gorumite infantry/; // #2270: Vofnir is not among them
    named["14464a6d191561"] = /sending themself and their allies/; // #2835: the user is named, and again in the rule sentence
    named["02adefba5a59a3"] = /wielded by the enforcer and allies within 30 feet/; // #1946
    named["0cb5e6addc24ed"] = /wielded by the oppressor and allies within 30 feet/; // #1946
    named["0a1c3f8f11d632"] = /wielded by the usurper and allies within 30 feet/; // #1946
    named["1f22575e032650"] = /The mystic and their allies within 60 feet/; // #3044: the mystic is named
    named["05e7c28521ab32"] = /granting themself and unholy allies with fly Speeds within 30 feet/; // #4549: the Munagola is named
    named["1671f2e6bcf89d"] = /sending itself and its allies/; // #2835: only the opening sentence names the user (see the entry's OWNER REVIEW 1)
    for (const e of entries) {
      const t = plain(byHash(e.descriptionHash));
      if (e.descriptionHash === "0c3868cf5ad899") {
        // #1946: "Each ally affected by inspiring aura": the Standard Bearer is not its own ally (the aura text names "the standard bearer and each ally"; this one only the allies)
        expect(t).toMatch(/Each ally affected by inspiring aura gains 10 temporary Hit Points/);
        expect(e.includeSelf).toBe(false);
        continue;
      }
      if (e.descriptionHash === "0141a581c5d7db") {
        // #3142: "restoring 30 Hit Points to the dancing night parade": the parade only, never Laruhao herself
        expect(t).toMatch(/restoring .*Hit Points to the dancing night parade/);
        expect(e.includeSelf).toBe(false);
        continue;
      }
      if (e.descriptionHash === "1e2f748626ee49") {
        // #4549: "all kobold allies within 30 feet of him": the other kobolds, never Chief Sootscale himself
        expect(t).toMatch(/pushes other kobolds under his command .* all kobold allies within 30 feet of him/);
        expect(e.includeSelf).toBe(false);
        continue;
      }
      if (e.descriptionHash === "15b259508f67fa") {
        expect(t).toMatch(named[e.descriptionHash]);
        expect(e.includeSelf).toBe(false);
        continue;
      }
      if (named[e.descriptionHash]) expect(t, e.key).toMatch(named[e.descriptionHash]);
      else expect(t, e.key).toMatch(/\b(?:All allies|All allied creatures|Good allies|granting a boon to all allies|all allied animals|All vescavor swarms)\b/);
      expect(e.includeSelf, e.key).toBe(Boolean(named[e.descriptionHash]));
    }
  });
  it("the hear filters follow the text or the auditory trait: 'who can hear' and auditory-only abilities need hearing alone; linguistic ones also need a shared language", () => {
    for (const e of entries) {
      const f = byHash(e.descriptionHash);
      const traits = f.item.system.traits.value;
      const hears = e.filters.find((x) => x.type === "hears");
      if (e.filters.some((x) => x.type === "notDeafened")) {
        // #2270 (Commanding Shout), #2835 (Stoke the Fervent): auditory, but the audience is whoever is not Deafened (the auditory trait rule), not a hearing-range check
        expect(hears, e.key).toBeUndefined();
        expect(e.filters, e.key).toContainEqual({ type: "notDeafened" });
      } else if (traits.includes("auditory") || /who can hear/.test(plain(f))) {
        expect(hears, e.key).toBeTruthy();
        expect(hears.understand, e.key).toBe(traits.includes("linguistic"));
      } else expect(hears, e.key).toBeUndefined();
    }
  });
  it("Battle Cry never needs a language the text does not ask for (two of its commanders list none)", () => {
    expect(slice.actors["Orc Commander (BB) (menace-under-otari-bestiary)"].languages).toEqual([]);
    for (const hash of ["1d740d7a39c45a", "1be85831f86e43"]) expect(entryOfHash(hash).filters).toContainEqual({ type: "hears", understand: false });
  });
});

describe("the linked effects carry every benefit the text names (the completeness rule)", () => {
  const eff = (e) => slice.effects[idOf(e.effectUuid)];
  const mods = (e) => eff(e).rules.filter((r) => r.key === "FlatModifier");
  it("every entry's effect is the one its text links (by name), and exists in the pack slice", () => {
    for (const e of entries.filter((x) => x.effectUuid)) {
      const linked = [...textOf(byHash(e.descriptionHash)).matchAll(/@UUID\[Compendium\.pf2e\.bestiary-effects\.Item\.([^\]]+)\]/g)].map((m) => m[1]);
      // #2835: the Urdefhan Tormentor's text names no link (only the High Tormentor's does); its effect is paired by name, checked in npc-ally-area-stoke.test.mjs
      if (e.descriptionHash === "14464a6d191561") {
        expect(linked, e.key).toHaveLength(0);
        expect(eff(e).name, e.key).toBe("Effect: Stoke the Fervent");
        continue;
      }
      expect(linked, e.key).toHaveLength(1);
      expect(eff(e), e.key).toBeTruthy();
      expect(eff(e).name, e.key).toBe(linked[0]);
      expect(e.effectUuid, e.key).toMatch(/^Compendium\.pf2e\.bestiary-effects\.Item\.[A-Za-z0-9]{16}$/);
    }
  });
  it("+1 status to attack and damage until the start of the next turn: Battle Cry (all four texts)", () => {
    for (const hash of ["1d740d7a39c45a", "0da4462a93a0c2", "1be85831f86e43", "0862b697ce1737"]) {
      const e = entryOfHash(hash);
      expect(plain(byHash(hash)), hash).toMatch(/\+1 status bonus to attack(?: rolls)? and damage rolls until the start of (?:the orc commander's|her) next turn/);
      expect(mods(e), hash).toMatchObject([{ selector: ["attack", "damage"], type: "status", value: 1 }]);
      expect(eff(e).duration, hash).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-start" });
    }
  });
  it("Dire Warning: +1 status to attack and damage until the END of her next turn (turn-end)", () => {
    const e = entryOfHash("0a76193ab204bf");
    expect(plain(byHash(e.descriptionHash))).toMatch(/\+1 status bonus to attack rolls and damage rolls until the end of Qormintur's next turn/);
    expect(mods(e)).toMatchObject([{ selector: ["attack", "damage"], type: "status", value: 1 }]);
    expect(eff(e).duration).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-end" });
  });
  it("Call to Blood: +2 status to attack rolls against off-guard creatures for 1 minute", () => {
    const e = entryOfHash("0ca988c15d37f9");
    expect(plain(byHash(e.descriptionHash))).toMatch(/\+2 status bonus to attack rolls against @UUID\[[^\]]*Off-Guard\] creatures\. This bonus lasts for 1 minute/);
    expect(mods(e)).toMatchObject([{ selector: "attack", type: "status", value: 2, predicate: ["target:condition:off-guard"] }]);
    expect(eff(e).duration).toMatchObject({ unit: "minutes", value: 1 });
  });
  it("Lantern of Hope: +1 (+3 Gestalt) status to damage and to saves against Wave of Despair, no stated duration (unlimited)", () => {
    for (const [hash, n] of [["1ddea48dbbc6c3", 1], ["1dffa6db3e79ca", 3]]) {
      const e = entryOfHash(hash);
      expect(plain(byHash(hash))).toMatch(new RegExp(`\\+${n} status bonus to damage rolls and to saving throws against`));
      expect(mods(e)).toMatchObject([{ selector: "damage", type: "status", value: n }, { selector: "saving-throw", type: "status", value: n, predicate: ["crushing-despair"] }]);
      expect(eff(e).duration).toMatchObject({ unit: "unlimited" });
      expect(textOf(byHash(hash))).not.toMatch(/until|for \d+ (?:minute|round)/);
    }
  });
  it("Enraging Whistle: +1 status to attacks and damage for one round", () => {
    const e = entryOfHash("02c7c40ae542f2");
    expect(plain(byHash(e.descriptionHash))).toMatch(/\+1 status bonus to attacks and damage to all allied animals within 60 feet for one round/);
    expect(mods(e)).toMatchObject([{ selector: ["attack", "damage"], type: "status", value: 1 }]);
    expect(eff(e).duration).toMatchObject({ unit: "rounds", value: 1 });
  });
  it("Inspired Recitation: +1 status to saves and 10 temporary Hit Points for 1 minute, then a 10-minute immunity", () => {
    const e = entryOfHash("185fcfd754447a");
    expect(plain(byHash(e.descriptionHash))).toMatch(/\+1 status bonus to saving throws and 10 temporary Hit Points for 1 minute\. Once an ally has benefited from this ability, they become temporarily immune to Inspired Recitation for 10 minutes/);
    expect(mods(e)).toMatchObject([{ selector: "saving-throw", type: "status", value: 1 }]);
    expect(eff(e).rules).toContainEqual({ key: "TempHP", value: 10 });
    expect(eff(e).duration).toMatchObject({ unit: "minutes", value: 1 });
    expect(e.immunityWindow).toEqual({ seconds: 600, appliesTo: "benefited" });
  });
  it("Healing Pulse: one 5d8 heal for the turtle and each living ally in 10 ft (electricity-immune included), a 1-minute lockout and temporary immunity on the turtle", () => {
    const e = entryOfHash("0a702217ccf699");
    const t = plain(byHash(e.descriptionHash));
    expect(/@Damage\[(\d+d\d+)\[healing\]\]/.exec(textOf(byHash(e.descriptionHash)))[1]).toBe("5d8");
    expect(t).toMatch(/to the turtle and each living ally within 10 feet, including creatures normally immune to electricity/);
    expect(t).toMatch(/The turtle can't use Healing Pulse again for 1 minute and is temporarily immune to the Healing Pulse of any lightning turtle for 1 minute/);
    expect(e.effectUuid).toBeUndefined();
    expect(e.heal).toEqual({ formula: "5d8", includeSelf: true, ignoreImmunity: true });
    expect(e.immunityWindow).toEqual({ seconds: 60, appliesTo: "self" });
    expect(e.filters).toEqual([{ type: "living" }]);
  });
  it("Chaotic Spawning: Huge and Quickened for 1 minute, the effect's own rules, never typed by hand in the entry", () => {
    const e = entryOfHash("01a6e914d654d8");
    expect(plain(byHash(e.descriptionHash))).toMatch(/All vescavor swarms within 100 feet become Huge and @UUID\[[^\]]*Quickened\] for 1 minute\. Vescavor swarms can only use the extra action each round for the Ravenous Bites action/);
    expect(eff(e).rules).toEqual([{ key: "CreatureSize", value: "huge" }, { inMemoryOnly: true, key: "GrantItem", uuid: "Compendium.pf2e.conditionitems.Item.Quickened" }]);
    expect(eff(e).duration).toMatchObject({ unit: "minutes", value: 1 });
    expect(e.restrictedExtra).toEqual({ restrictToActions: ["Ravenous Bites"] });
    expect(slice.ravenousBites.map((f) => f.actors[0])).toEqual(["Vescavor Swarm", "Damned Vescavor Swarm"]);
    for (const f of slice.ravenousBites) expect(f.item.system.actions.value, f.actors[0]).toBe(1);
  });
  it("only Inspired Recitation and Healing Pulse carry extras", () => {
    expect(entries.filter((e) => e.immunityWindow).map((e) => e.name).sort()).toEqual(["Healing Pulse", "Inspired Recitation"]);
    expect(entries.filter((e) => e.heal).map((e) => e.name).sort()).toEqual(["Call Dancers", "Healing Pulse"]); // #3142: Call Dancers heals 30 and links no effect
    expect(entries.filter((e) => e.restrictedExtra).map((e) => e.name)).toEqual(["Chaotic Spawning"]);
  });
});

describe("the real traits the filters read (8.7.2)", () => {
  const traitsOf = (name, pack) => slice.actors[`${name} (${pack})`].traits;
  it("Lantern of Hope's 'good' reads the legacy alignment trait: the archons carry it, remaster holy creatures such as Raelis do not", () => {
    expect(traitsOf("Lantern Archon", "pathfinder-bestiary")).toContain("good");
    expect(traitsOf("Raelis", "pathfinder-monster-core-2")).not.toContain("good");
    expect(traitsOf("Raelis", "pathfinder-monster-core-2")).toContain("holy");
  });
  it("the orc, caligni and animal subjects are readable traits", () => {
    expect(traitsOf("Orc Commander", "pathfinder-monster-core")).toContain("orc");
    expect(traitsOf("Caligni Slayer", "pathfinder-bestiary-2")).toContain("caligni");
    expect(traitsOf("Lightning Turtle", "howl-of-the-wild-bestiary")).toContain("animal");
  });
  it("the lone Orc Commanders of Menace Under Otari and Troubles in Otari list no language, so their allies could never share one", () => {
    expect(slice.actors["Orc Commander (BB) (menace-under-otari-bestiary)"].languages).toEqual([]);
    expect(slice.actors["Orc Commander (troubles-in-otari-bestiary)"].languages).toEqual([]);
  });
});

describe("the left-out texts", () => {
  const names = ["Call to Action", "Recount Epic", "Living Shields"]; // #3044: No Quarter! and Reminder of Doom are table entries (expiry turn-end); #1945: Song of the Skies is a table row too
  const noSlice = ["Cleansing Earth", "Body Shield"]; // #1946: recorded as left out with a reason; no text in the slice (#3142: Body Shield's real item is in slice.neverOffered)
  it("are listed with a reason naming the missing part and never have an entry", () => {
    expect(LEFT_OUT.map((l) => l.name).sort()).toEqual([...names, ...noSlice].sort());
    for (const n of noSlice) expect(entries.some((e) => e.name === n), n).toBe(false);
    for (const l of LEFT_OUT) expect(l.reason.length, l.name).toBeGreaterThan(40);
    // slice.leftOut: the two texts of the left-out names plus the two other No Quarter! texts (no entry; the regex parser keeps them)
    for (const f of slice.leftOut) {
      expect([...names, "No Quarter!"]).toContain(f.name);
      expect(entries.some((e) => e.name === f.name && e.descriptionHash === f.descriptionHash), f.name).toBe(false);
      expect(allyAreaEntryFor(f.item, entries), f.name).toBeNull();
    }
    expect(new Set(slice.leftOut.map((f) => f.name))).toEqual(new Set(["Call to Action", "Recount Epic", "No Quarter!"]));
    for (const n of ["Living Shields"]) {
      const f = slice.neverOffered.find((x) => x.name === n);
      expect(entries.some((e) => e.name === n), n).toBe(false);
      expect(allyAreaEntryFor(f.item, entries), n).toBeNull();
    }
  });
  it("No Quarter! and Reminder of Doom: the text ends the bonus at the END of the next turn, their effects at the START, so the entries carry expiry turn-end (#3044)", () => {
    const effectIds = { "No Quarter!": "TjRZbd52qWPjTbNT", "Reminder of Doom": "IrXb05caCTkP792e" };
    for (const [name, id] of Object.entries(effectIds)) {
      for (const f of slice.entries.filter((x) => x.name === name)) expect(plain(f), name).toMatch(/until the end of (?:the )?[a-z -]+'s next turn/);
      expect(slice.effects[id].duration, name).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-start" });
      expect(entries.find((e) => e.name === name).expiry, name).toBe("turn-end");
    }
  });
  it("Song of the Skies (a row since #1945) and Living Shields: the linked effect carries less than the text grants", () => {
    const song = slice.entries.find((x) => x.name === "Song of the Skies");
    expect(plain(song)).toMatch(/Unfettered Movement.*fly speed of 60 feet.*Off-Guard.*airborne/);
    expect(slice.effects.dZDpfgU63rXbBHpe.rules).toEqual([{ key: "BaseSpeed", selector: "fly", value: 60 }]);
    const shields = slice.neverOffered.find((x) => x.name === "Living Shields");
    expect(plain(shields)).toMatch(/\+2 circumstance bonus to AC/);
    expect(plain(shields)).toMatch(/Archon's Aegis/);
    expect(slice.effects.NXnngvaJXHtskVjU.rules).toEqual([]);
  });
  it("Recount Epic: no stated radius, and the effect's +1 carries no bonus type where the text says circumstance", () => {
    const f = slice.leftOut.find((x) => x.name === "Recount Epic");
    expect(plain(f)).not.toMatch(/within \d+ feet/);
    expect(plain(f)).toMatch(/\+1 circumstance bonus/);
    expect(slice.effects["82PN02Yy4GXcswy1"].rules).toEqual([{ key: "FlatModifier", selector: ["athletics", "acrobatics", "performance"], value: 1 }]);
    expect(LEFT_OUT.find((l) => l.name === "Recount Epic").reason).toMatch(/radius/);
    expect(LEFT_OUT.find((l) => l.name === "Recount Epic").reason).toMatch(/circumstance/);
  });
  it("Call to Action: 'guild-member allies' is no trait on any actor, so the filter is unreadable", () => {
    const f = slice.leftOut.find((x) => x.name === "Call to Action");
    expect(plain(f)).toMatch(/guild-member allies within 60 feet/);
    for (const a of Object.values(slice.actors)) expect(a.traits.some((t) => /guild/.test(t))).toBe(false);
    expect(LEFT_OUT.find((l) => l.name === "Call to Action").reason).toMatch(/guild/);
  });
  it("the audit: no built item is unreviewed, an unseen variant is", () => {
    const unreviewed = (list) => list.filter((f) => !entries.some((e) => e.name === f.name && e.descriptionHash === descriptionHash(textOf(f))));
    expect(unreviewed(slice.entries)).toEqual([]);
    const made = withText(slice.entries[0], "<p>The commander and all allies within 60 feet gain a +9 status bonus to attack rolls.</p>");
    expect(unreviewed([...slice.entries, { name: slice.entries[0].name, item: made }])).toHaveLength(1);
    expect(unreviewed(slice.leftOut)).toHaveLength(slice.leftOut.length);
  });
});

describe("validateAllyAreaTable", () => {
  const good = raw.entries.find((e) => e.name === "Dire Warning");
  const pulse = raw.entries.find((e) => e.name === "Healing Pulse");
  const run = (...es) => validateAllyAreaTable({ version: 1, entries: es });
  it("accepts every shipped entry", () => {
    expect(run(...raw.entries).problems).toEqual([]);
  });
  it("rejects an unknown filter type, a malformed filter and a malformed extra", () => {
    for (const filters of [
      [{ type: "friendly" }],
      [{ type: "ancestryOrTrait" }],
      [{ type: "levelAtMost", value: 0 }],
      [{ type: "alignmentTrait", value: "holy" }],
      [{ type: "hears", understand: "yes" }],
      [{ type: "traitGroup", value: [] }],
      [{ type: "living", value: 1 }],
      "hears",
    ]) {
      const r = run({ ...good, filters });
      expect(r.entries, JSON.stringify(filters)).toHaveLength(0);
      expect(r.problems.length, JSON.stringify(filters)).toBeGreaterThan(0);
    }
    for (const immunityWindow of [{ seconds: 0, appliesTo: "self" }, { seconds: 60 }, { seconds: 60, appliesTo: "all" }]) expect(run({ ...good, immunityWindow }).entries, JSON.stringify(immunityWindow)).toHaveLength(0);
    for (const heal of [{ formula: "lots", includeSelf: true, ignoreImmunity: true }, { formula: "5d8", includeSelf: true }, { formula: "5d8", includeSelf: true, ignoreImmunity: false }]) expect(run({ ...pulse, heal }).entries, JSON.stringify(heal)).toHaveLength(0);
  });
  it("rejects an entry with neither an effectUuid nor a heal, and a bad effect link", () => {
    const { effectUuid: _e, ...noEffect } = good;
    expect(run(noEffect).entries).toHaveLength(0);
    expect(run({ ...good, effectUuid: "Compendium.pf2e.spells-srd.Item.abcdefghijklmnop" }).entries).toHaveLength(0);
    expect(run({ ...good, effectUuid: "Compendium.pf2e.bestiary-effects.Item.Effect: Dire Warning" }).entries).toHaveLength(0);
    const { effectUuid: _p, ...noUuid } = pulse;
    expect(run(noUuid).entries).toHaveLength(1);
    expect(run({ ...noUuid, heal: undefined }).entries).toHaveLength(0);
  });
  it("rejects a bad radius, subject flag, hash, cost or fixture, and an unknown field", () => {
    for (const patch of [{ distanceFeet: 0 }, { distanceFeet: "60" }, { includeSelf: "yes" }, { descriptionHash: "XYZ" }, { cost: 4 }, { fixture: { name: "x", cost: 1, descriptionHash: good.descriptionHash } }, { reviewer: "" }, { heldBy: [] }, { key: "own-state|dire-warning" }]) {
      expect(run({ ...good, ...patch }).entries, JSON.stringify(patch)).toHaveLength(0);
    }
    const { descriptionHash: _h, ...noHash } = good;
    expect(run(noHash).entries).toHaveLength(0);
  });
  it("rejects duplicate keys and duplicate pins, and a table that is not an object", () => {
    expect(run(good, good).entries).toHaveLength(1);
    expect(run(good, { ...good, key: "ally-area|other" }).entries).toHaveLength(1);
    expect(validateAllyAreaTable(null).entries).toEqual([]);
    expect(validateAllyAreaTable({ entries: "x" }).problems.length).toBe(1);
  });
});

describe("nameMatches and restrictedExtra validation (#1967)", () => {
  const good = raw.entries.find((e) => e.name === "Dire Warning");
  const run = (...es) => validateAllyAreaTable({ version: 1, entries: es });
  const names = { type: "nameMatches", value: ["Vescavor Swarm", "Damned Vescavor Swarm"] };
  it("accepts a nameMatches filter with a non-empty list of names and a restrictedExtra with a non-empty action list", () => {
    expect(run({ ...good, filters: [names] })).toMatchObject({ problems: [], entries: [{ filters: [names] }] });
    expect(run({ ...good, restrictedExtra: { restrictToActions: ["Ravenous Bites"] } })).toMatchObject({ problems: [] });
  });
  it("rejects an empty list, a non-string or empty-string member, an extra key and a non-array value", () => {
    for (const filter of [
      { type: "nameMatches", value: [] }, { type: "nameMatches", value: [3] }, { type: "nameMatches", value: [""] },
      { type: "nameMatches", value: "Vescavor Swarm" }, { type: "nameMatches" }, { ...names, understand: true },
    ]) expect(run({ ...good, filters: [filter] }).entries, JSON.stringify(filter)).toHaveLength(0);
    for (const restrictedExtra of [
      { restrictToActions: [] }, { restrictToActions: [""] }, { restrictToActions: [4] }, { restrictToActions: "Ravenous Bites" },
      {}, { restrictToActions: ["Ravenous Bites"], recurring: false }, "Ravenous Bites", null,
    ]) expect(run({ ...good, restrictedExtra }).entries, JSON.stringify(restrictedExtra)).toHaveLength(0);
  });
  it("the JSON schema accepts and rejects the same shapes", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const ok = (e) => validate({ version: 1, entries: [e] });
    expect(ok({ ...good, filters: [names], restrictedExtra: { restrictToActions: ["Ravenous Bites"] } })).toBe(true);
    expect(ok({ ...good, filters: [{ type: "nameMatches", value: [] }] })).toBe(false);
    expect(ok({ ...good, restrictedExtra: { restrictToActions: [] } })).toBe(false);
    expect(ok({ ...good, restrictedExtra: { restrictToActions: ["x"], extra: 1 } })).toBe(false);
  });
  it("descriptorFromEntry carries restrictedExtra into the params, copied", () => {
    const entry = { ...good, restrictedExtra: { restrictToActions: ["Ravenous Bites"] } };
    const d = descriptorFromEntry(entry);
    expect(d.params.restrictedExtra).toEqual({ restrictToActions: ["Ravenous Bites"] });
    expect(d.params.restrictedExtra).not.toBe(entry.restrictedExtra);
    expect(descriptorFromEntry(good).params).not.toHaveProperty("restrictedExtra");
  });
});

describe("descriptorFromEntry", () => {
  const f = slice.entries.find((x) => x.actors.includes("Orc Commander") && x.descriptionHash === "0da4462a93a0c2");
  it("equals the regex parser's allyEffectArea descriptor for an entry that mirrors the same ability", () => {
    setAllyAreaTable([]);
    const regex = parseSelfAbility(f.item);
    expect(regex).toMatchObject({ family: "allyEffectArea" });
    const mirror = {
      key: "ally-area|mirror", name: f.name, descriptionHash: f.descriptionHash, cost: 1, distanceFeet: 60, includeSelf: true,
      filters: [{ type: "ancestryOrTrait", value: "orc" }], effectUuid: regex.params.effectUuid,
    };
    expect({ ...descriptorFromEntry(mirror, f.item), allyAreaEntryKey: undefined }).toEqual(regex);
  });
  it("carries the entry's extras only when it has them and takes the item's own frequency", () => {
    const e = entryOfHash("185fcfd754447a");
    const d = descriptorFromEntry(e, byHash(e.descriptionHash).item);
    expect(d).toMatchObject({ family: "allyEffectArea", cost: 1, frequency: null, requirements: [], rechargeFormula: null, crossRecharge: null, glowRider: false, corpse: null, conditions: [] });
    expect(d.params).toEqual({ shape: "emanation", distanceFeet: 60, includeSelf: false, filters: [], effectUuid: e.effectUuid, immunityWindow: { seconds: 600, appliesTo: "benefited" } });
    const plainEntry = entryOfHash("0ca988c15d37f9");
    expect(Object.keys(descriptorFromEntry(plainEntry).params).sort()).toEqual(["distanceFeet", "effectUuid", "filters", "includeSelf", "shape"]);
    expect(descriptorFromEntry(plainEntry, { system: { frequency: { max: 1, per: "day" } } }).frequency).toEqual({ max: 1, per: "day" });
    const pulse = descriptorFromEntry(entryOfHash("0a702217ccf699"));
    expect(pulse.params.heal).toEqual({ formula: "5d8", includeSelf: true, ignoreImmunity: true });
    expect("effectUuid" in pulse.params).toBe(false);
  });
});

// #1946: the hasAuraEffect filter and the badge field.
describe("hasAuraEffect filter validation and schema (#1946)", () => {
  const good = raw.entries.find((e) => e.name === "Dire Warning");
  const run = (...es) => validateAllyAreaTable({ version: 1, entries: es });
  const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
  it("accepts { type, slug }; rejects a missing or empty slug and extra keys", () => {
    expect(run({ ...good, filters: [{ type: "hasAuraEffect", slug: "inspiring-aura" }] }).problems).toEqual([]);
    for (const f of [{ type: "hasAuraEffect" }, { type: "hasAuraEffect", slug: "" }, { type: "hasAuraEffect", slug: 3 }, { type: "hasAuraEffect", slug: "x", origin: "y" }]) {
      const r = run({ ...good, filters: [f] });
      expect(r.entries, JSON.stringify(f)).toHaveLength(0);
      expect(r.problems.join(), JSON.stringify(f)).toMatch(/hasAuraEffect/);
    }
  });
  it("the schema and the validator agree on the filter variant", () => {
    const withFilter = (f) => ({ ...raw, entries: [{ ...good, filters: [f] }] });
    expect(validate(withFilter({ type: "hasAuraEffect", slug: "inspiring-aura" })), JSON.stringify(validate.errors)).toBe(true);
    for (const f of [{ type: "hasAuraEffect" }, { type: "hasAuraEffect", slug: "" }, { type: "hasAuraEffect", slug: "x", origin: "y" }]) expect(validate(withFilter(f)), JSON.stringify(f)).toBe(false);
  });
  it("the unknown-type message lists hasAuraEffect", () => {
    expect(run({ ...good, filters: [{ type: "bogusType" }] }).problems.join()).toContain("notDeafened/hasAuraEffect");
  });
  it("the schema lists exactly the filter types the validator accepts", () => {
    const schemaTypes = schema.definitions.filter.oneOf.map((v) => v.properties.type.const).sort();
    const accepted = [];
    for (const type of ["ancestryOrTrait", "levelAtMost", "hears", "alignmentTrait", "traitGroup", "living", "nameMatches", "notDeafened", "hasAuraEffect", "hasFlySpeed", "bogusType"]) {
      const msg = run({ ...good, filters: [{ type }] }).problems.join();
      if (!/is not one of/.test(msg)) accepted.push(type);
    }
    expect(accepted.sort()).toEqual(schemaTypes);
  });
});

describe("Stay in the Fight! and Prepare Fangs (#1946)", () => {
  const eff = (id) => slice.effects[id];
  const stay = () => entryOfHash("0c3868cf5ad899");
  const fangs = { "02adefba5a59a3": { who: "enforcer", n: 3 }, "0cb5e6addc24ed": { who: "oppressor", n: 4 }, "0a1c3f8f11d632": { who: "usurper", n: 2 } };
  it("Stay in the Fight!: 10 temporary HP for 1 minute to each ally affected by inspiring aura, from the effect's own TempHP rule", () => {
    const e = stay();
    expect(plain(byHash(e.descriptionHash))).toMatch(/Each ally affected by inspiring aura gains 10 temporary Hit Points that last for 1 minute/);
    expect(eff("WF0Ydce6nmFDNnrf").rules).toEqual([{ key: "TempHP", value: 10 }]);
    expect(eff("WF0Ydce6nmFDNnrf").duration).toMatchObject({ unit: "minutes", value: 1 });
    expect(e.distanceFeet).toBe("scene");
    expect(e.includeSelf).toBe(false);
    expect(e.filters).toEqual([{ type: "hasAuraEffect", slug: "inspiring-aura" }, { type: "notDeafened" }]);
    expect(e.badge).toBeUndefined();
    expect(slice.actors["Standard Bearer (pathfinder-npc-core)"]).toBeTruthy();
  });
  it("Prepare Fangs: each distinct Aspis text has its own entry, its own badge (the text's number), 30 feet, the user included, 1 round", () => {
    for (const [hash, w] of Object.entries(fangs)) {
      const e = entryOfHash(hash);
      expect(e, hash).toBeTruthy();
      expect(plain(byHash(hash)), hash).toMatch(new RegExp(`For 1 round, all daggers wielded by the ${w.who} and allies within 30 feet of them deal an additional ${w.n} poison damage`));
      expect(e.badge, hash).toBe(w.n);
      expect(e.distanceFeet).toBe(30);
      expect(e.includeSelf).toBe(true);
      expect(e.cost).toBe(2);
    }
    expect(eff("HF2kOaqrjCkaZnK9").rules).toEqual([{ damageType: "poison", key: "FlatModifier", selector: "dagger-damage", value: "@item.badge.value" }]);
    expect(eff("HF2kOaqrjCkaZnK9").badge).toEqual({ type: "counter", value: 1 });
    expect(eff("HF2kOaqrjCkaZnK9").duration).toMatchObject({ unit: "rounds", value: 1 });
  });
});

describe("the badge entry field (#1946)", () => {
  const good = raw.entries.find((e) => e.name === "Dire Warning");
  const run = (...es) => validateAllyAreaTable({ version: 1, entries: es });
  const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
  it("accepts a positive integer and rejects 0, -1, 1.5 and a string", () => {
    expect(run({ ...good, badge: 4 }).problems).toEqual([]);
    for (const badge of [0, -1, 1.5, "4", null, [4]]) {
      const r = run({ ...good, badge });
      expect(r.entries, JSON.stringify(badge)).toHaveLength(0);
      expect(r.problems.join(), JSON.stringify(badge)).toMatch(/badge/);
    }
  });
  it("the schema agrees", () => {
    expect(validate({ version: 1, entries: [{ ...good, badge: 4 }] }), JSON.stringify(validate.errors)).toBe(true);
    for (const badge of [0, -1, 1.5, "4"]) expect(validate({ version: 1, entries: [{ ...good, badge }] }), JSON.stringify(badge)).toBe(false);
  });
  it("descriptorFromEntry carries badge only when the entry has it, and the filters copied", () => {
    expect(descriptorFromEntry({ ...good, badge: 4 }).params.badge).toBe(4);
    expect(descriptorFromEntry(good).params).not.toHaveProperty("badge");
    const stay = entryOfHash("0c3868cf5ad899");
    const d = descriptorFromEntry(stay);
    expect(d.params).toMatchObject({ distanceFeet: "scene", includeSelf: false, filters: [{ type: "hasAuraEffect", slug: "inspiring-aura" }, { type: "notDeafened" }] });
    expect(d.params.filters[0]).not.toBe(stay.filters[0]);
    expect(descriptorFromEntry(entryOfHash("0cb5e6addc24ed")).params).toMatchObject({ distanceFeet: 30, includeSelf: true, badge: 4 });
  });
});
