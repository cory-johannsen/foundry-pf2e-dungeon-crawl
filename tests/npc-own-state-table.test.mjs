import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validateOwnStateTable, ownStateEntryFor, descriptorFromOwnStateEntry, getOwnStateTable, setOwnStateTable, LEFT_OUT,
} from "../scripts/npc-own-state.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";

// #1686: the reviewed own-state ability table, pinned per item by descriptionHash, against the real
// pf2e 8.7.2 items (tests/fixtures/npc-own-state-slice.json).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-own-state-slice.json");
const raw = load("data/npc-own-state-abilities.json");
const schema = load("data/schema/npc-own-state-abilities.schema.json");
const { entries, problems } = validateOwnStateTable(raw);

const textOf = (f) => f.item.system.description.value;
const withText = (f, desc) => ({ ...f.item, system: { ...f.item.system, description: { value: desc } } });
const byActor = (actor) => slice.entries.find((f) => f.actors.includes(actor));
const entryOf = (actor) => ownStateEntryFor(withText(byActor(actor), textOf(byActor(actor))), entries);
const effectUuid = (pack, id) => `Compendium.pf2e.${pack}.Item.${id}`;
const bonuses = (id) => slice.effects[id].rules.filter((r) => r.key === "FlatModifier");

afterEach(() => setOwnStateTable(null));

describe("the slice of real pf2e items", () => {
  it("holds the 10 built texts, the same-name texts left alone and the 15 left-out texts", () => {
    expect(slice.entries).toHaveLength(10);
    const counts = {};
    for (const f of slice.entries) counts[f.name] = (counts[f.name] ?? 0) + f.actors.length;
    expect(counts).toEqual({ "Dueling Dance": 1, "Aldori Parry": 1, "Twin Parry": 4, Chug: 1, "No Retreat": 1, "Overtake Soul": 1, "Close Ranks": 1 });
    expect(slice.leftOut).toHaveLength(15);
    expect(slice.leftOut.filter((f) => f.name === "Devour Soul")).toHaveLength(9);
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
  it("has unique own-state|<slug> keys, a reviewer and a matching fixture on each", () => {
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
    for (const e of entries) {
      expect(e.key).toMatch(/^own-state\|[a-z0-9-]+$/);
      expect(e.reviewer.length).toBeGreaterThan(10);
      expect(e.fixture).toEqual({ name: e.name, cost: e.cost, descriptionHash: e.descriptionHash });
    }
  });
  it("every real text matches exactly its own entry (the four Twin Parry texts distinct); a one-word change matches none", () => {
    expect(entries).toHaveLength(slice.entries.length + 3); // #1935: Dunk in Wax, Absorb the Bloom and Consume Berries are pinned in tests/npc-own-state-scene-heals.test.mjs
    for (const f of slice.entries) {
      const hits = entries.filter((e) => e.name === f.name && e.descriptionHash === descriptionHash(textOf(f)));
      expect(hits, f.actors.join()).toHaveLength(1);
      expect(ownStateEntryFor(f.item, entries)).toBe(hits[0]);
      const changed = textOf(f).replace(/\b(gains?|regains?|bonus|bonuses|wields?|wielding|holding|instantly|fewer|until|no longer|loses?|as long as)\b/i, "XXX");
      expect(changed, f.actors.join()).not.toBe(textOf(f));
      expect(ownStateEntryFor(withText(f, changed), entries), f.actors.join()).toBeNull();
      expect(ownStateEntryFor({ ...f.item, name: `${f.name}!` }, entries)).toBeNull();
    }
    const twin = slice.entries.filter((f) => f.name === "Twin Parry").map((f) => ownStateEntryFor(f.item, entries));
    expect(new Set(twin.map((e) => e.key)).size).toBe(4);
  });
  it("texts of the same name with no entry (Aldori Parry without a Requirement line, the passive No Retreat) are left alone", () => {
    expect(slice.unaffected.filter((f) => f.name === "No Retreat")).toHaveLength(6);
    expect(slice.unaffected.filter((f) => f.name === "Aldori Parry").flatMap((f) => f.actors)).toHaveLength(8);
    for (const f of slice.unaffected) expect(ownStateEntryFor(f.item, entries), f.actors.join()).toBeNull();
  });
  it("each entry carries the cost and requirements its own text states", () => {
    const want = {
      "Vorens": [1, [{ type: "oneHandedWeaponHandFree" }]],
      "Jamandi Aldori": [1, [{ type: "onlyWielding", name: "aldori dueling sword" }, { type: "handFree" }]],
      "Dmiri Yoltosha": [1, [{ type: "wieldingTwoMelee" }]],
      "Ilora Nuski": [1, [{ type: "wieldingTwoMelee" }]],
      "The Prince of Wolves": [1, [{ type: "wieldingTwoMelee" }]],
      "Ameon Trask": [1, [{ type: "wieldingTwoMelee" }]],
      "Crooked Coffin Brewer": [1, [{ type: "wielding", name: "flagon" }]],
      "Dark Talon Kobold": [1, [{ type: "hpBelow", value: 12, enemyAdjacent: true }]],
      "Agent of the Gray Queen": [1, [{ type: "noAttackActionThisTurn" }]],
      "Oprak Firestorm Battalion": [1, [{ type: "always" }]], // #3047: Close Ranks has no requirement
    };
    for (const [actor, [cost, req]] of Object.entries(want)) {
      const e = entryOf(actor);
      expect(e, actor).toBeTruthy();
      expect(e.cost, actor).toBe(cost);
      expect(e.requirements, actor).toEqual(req);
      expect(byActor(actor).item.system.actions.value, actor).toBe(cost);
    }
  });
});

describe("numbers, DCs and UUIDs equal the item's own text and effect", () => {
  const linkedIn = (f) => [...textOf(f).matchAll(/@UUID\[(Compendium\.pf2e\.(?:bestiary|feat)-effects\.Item\.[A-Za-z0-9]+)\]/g)].map((m) => m[1]);
  const uuidsOf = (e) => {
    const x = e.effect;
    return [x.uuid, x.plainUuid, x.parryUuid, x.effectUuid].filter(Boolean);
  };
  it("every effect UUID the item text links, or its selfEffect names, appears in its entry", () => {
    for (const f of slice.entries) {
      const e = ownStateEntryFor(f.item, entries);
      const linked = [...linkedIn(f), ...(f.item.system.selfEffect?.uuid ? [f.item.system.selfEffect.uuid] : [])];
      for (const u of linked) expect(uuidsOf(e), `${e.key} ${u}`).toContain(u);
      for (const u of uuidsOf(e)) expect(linked, `${e.key} ${u}`).toContain(u);
      for (const u of uuidsOf(e)) expect(u).toMatch(/^Compendium\.pf2e\.(bestiary|feat)-effects\.Item\.[A-Za-z0-9]{16}$/);
    }
  });
  it("the linked effects are the ones the reviewer confirmed, with the bonuses the entries state", () => {
    expect(slice.effects["1nCwQErK6hpkNvfw"].name).toBe("Effect: Dueling Parry");
    expect(bonuses("1nCwQErK6hpkNvfw")).toMatchObject([{ selector: "ac", type: "circumstance", value: 2 }]);
    expect(bonuses("eu2HidLHaGKe4MPn")).toMatchObject([{ selector: "ac", type: "circumstance", value: 1 }]);
    expect(bonuses("EDpjey6SCdvIYqEc")).toMatchObject([{ selector: "ac", type: "circumstance", value: 2 }]);
    expect(bonuses("lWciVCnKhwp8cF6E")).toMatchObject([{ selector: "ac", type: "circumstance", value: 2 }]);
    for (const id of ["1nCwQErK6hpkNvfw", "eu2HidLHaGKe4MPn", "EDpjey6SCdvIYqEc", "lWciVCnKhwp8cF6E"]) expect(slice.effects[id].duration).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-start" });
    expect(slice.effects.zBbmuudbWY8FaOwZ.duration).toMatchObject({ unit: "minutes", value: 1 });
    expect(slice.effects.zBbmuudbWY8FaOwZ.rules.some((r) => /clumsy/i.test(JSON.stringify(r)))).toBe(false);
    expect(slice.effects.xiOi7btey4AS6jhe.rules).toMatchObject([{ key: "TempHP", value: 10 }]);
  });
  it("Dueling Dance and Aldori Parry apply their linked +2 effect", () => {
    expect(entryOf("Vorens").effect).toEqual({ kind: "linkedEffect", uuid: effectUuid("bestiary-effects", "lWciVCnKhwp8cF6E") });
    expect(entryOf("Vorens").parryTracked).toBe(false);
    expect(entryOf("Jamandi Aldori").effect).toEqual({ kind: "linkedEffect", uuid: effectUuid("feat-effects", "1nCwQErK6hpkNvfw") });
    expect(entryOf("Jamandi Aldori").parryTracked).toBe(true);
    expect(textOf(byActor("Jamandi Aldori"))).toMatch(/\+2 circumstance bonus to her AC until the start of her next turn as long as she continues to meet the requirement/);
  });
  it("the Twin Parry entries follow their own wording", () => {
    expect(entryOf("Dmiri Yoltosha").effect).toEqual({ kind: "twinParry", plainUuid: effectUuid("feat-effects", "eu2HidLHaGKe4MPn"), parryUuid: effectUuid("feat-effects", "EDpjey6SCdvIYqEc") });
    expect(textOf(byActor("Dmiri Yoltosha"))).toMatch(/\+1 circumstance bonus to AC until the start of her next turn, or a \+2 circumstance bonus if either weapon has the parry trait/);
    for (const actor of ["Ilora Nuski", "The Prince of Wolves"]) {
      expect(entryOf(actor).effect, actor).toEqual({ kind: "linkedEffect", uuid: effectUuid("feat-effects", "eu2HidLHaGKe4MPn") });
      expect(textOf(byActor(actor)), actor).toMatch(/\+1 circumstance bonus to AC until the start of (?:her|his) next turn/);
    }
    expect(entryOf("Ameon Trask").effect).toEqual({ kind: "acEffect", bonus: 2, type: "circumstance", until: "nextTurn" });
    expect(textOf(byActor("Ameon Trask"))).toMatch(/\+2 circumstance bonus to AC until the start of his next turn, but loses this bonus if he no longer wields a weapon in each hand/);
    for (const actor of ["Dmiri Yoltosha", "Ilora Nuski", "The Prince of Wolves", "Ameon Trask"]) expect(entryOf(actor).parryTracked, actor).toBe(true);
  });
  it("Chug applies its 1-minute effect and the Clumsy 1 its text names (the effect itself carries no Clumsy)", () => {
    const e = entryOf("Crooked Coffin Brewer");
    expect(e.effect).toEqual({ kind: "linkedEffect", uuid: effectUuid("bestiary-effects", "zBbmuudbWY8FaOwZ"), condition: { slug: "clumsy", value: 1, minutes: 1 } });
    expect(textOf(byActor("Crooked Coffin Brewer"))).toMatch(/For 1 minute[^]*\+2 item bonus to Athletics checks, damage rolls, and saving throws against fear, but becomes[^]*Clumsy 1/);
    expect(e.parryTracked).toBe(false);
  });
  it("No Retreat's amount equals its @Damage, once per day as the item says", () => {
    const f = byActor("Dark Talon Kobold");
    const e = entryOf("Dark Talon Kobold");
    expect(/@Damage\[(\d+d\d+)\[healing\]\]/.exec(textOf(f))[1]).toBe("2d6");
    expect(e.effect).toEqual({ kind: "heal", formula: "2d6" });
    expect(e.frequency).toEqual({ max: 1, per: "day" });
    expect(f.item.system.frequency).toMatchObject({ max: 1, per: "day" });
    expect(textOf(f)).toMatch(/adjacent to at least one enemy, and the Dark Talon has fewer than 12 Hit Points/);
    for (const x of entries.filter((y) => y.name !== "No Retreat")) expect(x.frequency, x.key).toBeUndefined();
  });
  it("Close Ranks (#3047) applies its linked effect: +2 circumstance to AC and Reflex saves, 1 round to the start of the next turn, no requirement", () => {
    const f = byActor("Oprak Firestorm Battalion");
    const e = entryOf("Oprak Firestorm Battalion");
    expect(e.effect).toEqual({ kind: "linkedEffect", uuid: effectUuid("bestiary-effects", "aYd6QDPx7qdo1Zju") });
    expect(e.parryTracked).toBe(false);
    expect(textOf(f)).toMatch(/\+2 circumstance bonus to AC and Reflex saves until the start of its next turn/);
    expect(slice.effects.aYd6QDPx7qdo1Zju.rules).toEqual([{ key: "FlatModifier", selector: ["ac", "reflex"], type: "circumstance", value: 2 }]);
    expect(slice.effects.aYd6QDPx7qdo1Zju.duration).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-start" });
  });
  it("Overtake Soul: Fortitude DC 39 (damaging-effect), dies on a failure, 10 temp HP and the linked effect, a grabbed living target", () => {
    const f = byActor("Agent of the Gray Queen");
    const e = entryOf("Agent of the Gray Queen");
    expect(/@Check\[fortitude\|dc:(\d+)\|traits:([a-z-]+)\]/.exec(textOf(f)).slice(1)).toEqual(["39", "damaging-effect"]);
    expect(/gains (\d+) temporary Hit Points/.exec(textOf(f))[1]).toBe("10");
    expect(e.effect).toEqual({ kind: "killSave", save: "fortitude", dc: 39, traits: ["damaging-effect"], tempHp: 10, effectUuid: effectUuid("bestiary-effects", "xiOi7btey4AS6jhe"), target: "grabbedLiving" });
    expect(f.item.system.traits.value).toContain("incapacitation");
  });
});

describe("the left-out items", () => {
  const names = ["One for All", "Restore My Masterpiece", "Commanding Draw", "Black Cat Curse", "Devour Soul", "Consume Stone", "Chant of Dominance"];
  it("are listed with a reason and never have an entry", () => {
    expect(LEFT_OUT.map((l) => l.name).sort()).toEqual([...names].sort());
    for (const l of LEFT_OUT) expect(l.reason.length, l.name).toBeGreaterThan(20);
    for (const f of slice.leftOut) {
      expect(names).toContain(f.name);
      expect(entries.some((e) => e.name === f.name), f.name).toBe(false);
      expect(ownStateEntryFor(f.item, entries), f.name).toBeNull();
    }
    expect(new Set(slice.leftOut.map((f) => f.name))).toEqual(new Set(names));
  });
  it("Chant of Dominance (#3047) is recorded as never offered: the Skullcrushers have no Strike and deal area damage", () => {
    const l = LEFT_OUT.find((x) => x.name === "Chant of Dominance");
    expect(l).toMatchObject({ neverOffered: true });
    expect(l.reason).toMatch(/no Strike/);
    expect(l.reason).toMatch(/area/);
  });
  it("Devour Soul and Consume Stone are recorded as never offered", () => {
    expect(LEFT_OUT.find((l) => l.name === "Devour Soul")).toMatchObject({ neverOffered: true });
    expect(LEFT_OUT.find((l) => l.name === "Consume Stone")).toMatchObject({ neverOffered: true });
    expect(LEFT_OUT.filter((l) => l.neverOffered).map((l) => l.name).sort()).toEqual(["Chant of Dominance", "Consume Stone", "Devour Soul"]);
  });
  it("the audit: no built item is unreviewed, an unseen variant is", () => {
    const unreviewed = (list) => list.filter((f) => !entries.some((e) => e.name === f.name && e.descriptionHash === descriptionHash(textOf(f))));
    expect(unreviewed(slice.entries)).toEqual([]);
    const made = withText(slice.entries[0], "<p>Dmiri gains a +9 circumstance bonus to AC.</p>");
    expect(unreviewed([...slice.entries, { name: slice.entries[0].name, item: made }])).toHaveLength(1);
  });
});

describe("validateOwnStateTable", () => {
  const good = raw.entries.find((e) => e.name === "Dueling Dance");
  const run = (...es) => validateOwnStateTable({ version: 1, entries: es });
  it("accepts every shipped entry", () => {
    expect(run(...raw.entries).problems).toEqual([]);
  });
  it("accepts the plain predicate always alone (#3047), and rejects extra fields on it", () => {
    const base = raw.entries.find((e) => e.name === "Close Ranks");
    expect(run(base).problems).toEqual([]);
    expect(run({ ...base, requirements: [{ type: "always", name: "x" }] }).problems.join()).toMatch(/unknown field/);
    expect(run({ ...base, requirements: [] }).problems.join()).toMatch(/non-empty/);
  });
  it("rejects an unknown effect kind and a malformed effect", () => {
    for (const effect of [
      { kind: "teleport" },
      { kind: "linkedEffect" },
      { kind: "linkedEffect", uuid: "Compendium.pf2e.spell-effects.Item.abcdefghijklmnop" },
      { kind: "linkedEffect", uuid: effectUuid("feat-effects", "eu2HidLHaGKe4MPn"), condition: { slug: "clumsy" } },
      { kind: "acEffect", bonus: 0, type: "circumstance", until: "nextTurn" },
      { kind: "acEffect", bonus: 2, type: "circumstance", until: "forever" },
      { kind: "twinParry", plainUuid: effectUuid("feat-effects", "eu2HidLHaGKe4MPn") },
      { kind: "heal", formula: "lots" },
      { kind: "killSave", save: "luck", dc: 39 },
    ]) {
      const r = run({ ...good, effect });
      expect(r.entries, JSON.stringify(effect)).toHaveLength(0);
      expect(r.problems.length, JSON.stringify(effect)).toBeGreaterThan(0);
    }
  });
  it("rejects a missing or malformed hash, an unknown predicate and an empty requirement list", () => {
    const { descriptionHash: _h, ...noHash } = good;
    expect(run(noHash).entries).toHaveLength(0);
    expect(run({ ...good, descriptionHash: "XYZ" }).entries).toHaveLength(0);
    for (const requirements of [[{ type: "wieldingThree" }], [{ type: "hpBelow" }], [{ type: "hpBelow", value: 12, enemyAdjacent: "yes" }], [{ type: "onlyWielding" }], []]) {
      expect(run({ ...good, requirements }).entries, JSON.stringify(requirements)).toHaveLength(0);
    }
  });
  it("rejects duplicate keys and duplicate pins, and a table that is not an object", () => {
    expect(run(good, good).entries).toHaveLength(1);
    expect(run(good, { ...good, key: "own-state|other" }).entries).toHaveLength(1);
    expect(validateOwnStateTable(null).entries).toEqual([]);
    expect(validateOwnStateTable({ entries: "x" }).problems.length).toBe(1);
  });
});

describe("descriptors and parseSelfAbility", () => {
  it("is not parsed by the regex grammar today: every real item reads null without the table", () => {
    setOwnStateTable([]);
    for (const f of slice.entries) expect(parseSelfAbility(f.item), f.actors.join()).toBeNull();
  });
  it("with the table loaded, each real item reads as its own-state descriptor, pinned to its entry", () => {
    setOwnStateTable(entries);
    expect(getOwnStateTable()).toBe(entries);
    for (const f of slice.entries) {
      const d = parseSelfAbility(f.item);
      const e = ownStateEntryFor(f.item, entries);
      expect(d, f.actors.join()).toMatchObject({ family: "ownState", cost: e.cost, ownStateEntryKey: e.key });
      expect(d.requirements).toEqual(e.requirements);
      expect(d.params.effect).toEqual(e.effect);
      expect(d.params.parryTracked).toBe(e.parryTracked);
      expect(d.frequency).toEqual(f.item.system.frequency ?? null);
      expect(d).toEqual(descriptorFromOwnStateEntry(e, f.item));
    }
  });
  it("a changed text or a changed action count is not an own-state item", () => {
    setOwnStateTable(entries);
    const f = byActor("Vorens");
    expect(parseSelfAbility(withText(f, textOf(f).replace("+2", "+3")))).toBeNull();
    expect(parseSelfAbility({ ...f.item, system: { ...f.item.system, actions: { value: 2 } } })).toBeNull();
  });
  it("leaves every other action to the regex path", () => {
    setOwnStateTable(entries);
    for (const f of [...slice.unaffected, ...slice.leftOut]) expect(parseSelfAbility(f.item)?.family, f.name).not.toBe("ownState");
  });
});
