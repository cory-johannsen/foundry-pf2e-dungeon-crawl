import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateNearbyTable, matchNearbyEntry, LEFT_OUT } from "../scripts/npc-nearby-creature.mjs";

// #1687: the reviewed nearby-creature ability table, pinned per item by descriptionHash,
// against the real pf2e 8.7.2 items (tests/fixtures/npc-nearby-slice.json).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-nearby-slice.json");
const raw = load("data/npc-nearby-creature-abilities.json");
const schema = load("data/schema/npc-nearby-creature-abilities.schema.json");
const { entries, problems } = validateNearbyTable(raw);

const textOf = (f) => f.item.system.description.value;
const itemOf = (f, desc = textOf(f)) => ({ name: f.name, system: { description: { value: desc } } });
const fx = (actor) => slice.entries.find((f) => f.actor === actor);
const entryOf = (actor) => matchNearbyEntry(entries, itemOf(fx(actor)));
const effectUuid = (id) => `Compendium.pf2e.bestiary-effects.Item.${id}`;
const BUILT = { "Dread Wisp": "Feed on Despair", "Spitting Sawfly": "Consume Essence", "Unfeeling Empath": "Drink Emotions", "Ulat-Kini Scout": "Blood in the Water", Turkek: "Siphon Blood" };
const LEFT = ["Flickerwisp", "Sacuishu", "Spellvoid", "Junth Rundel", "Popobawa", "Ndede"];

describe("the slice of real pf2e items", () => {
  it("holds the five built items and the left-out items, each hashed as its own text", () => {
    expect(slice.entries.map((f) => f.actor).sort()).toEqual([...Object.keys(BUILT), ...LEFT].sort());
    for (const [actor, name] of Object.entries(BUILT)) expect(fx(actor).name).toBe(name);
  });
  it("pf2e 8.7.2 has two Feed on Magic texts (not three) and one Feed on Sorrow text on two actors", () => {
    const h = (a) => descriptionHash(textOf(fx(a)));
    expect(h("Sacuishu")).not.toBe(h("Spellvoid"));
    expect(h("Popobawa")).toBe(h("Ndede"));
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(5);
    expect(raw.entries).toHaveLength(5);
  });
  it("has unique nearby-creature|<slug> keys, the plan's five, and a reviewer on each", () => {
    expect(entries.map((e) => e.key)).toEqual([
      "nearby-creature|feed-on-despair", "nearby-creature|consume-essence", "nearby-creature|drink-emotions",
      "nearby-creature|blood-in-the-water", "nearby-creature|siphon-blood-turkek",
    ]);
    for (const e of entries) {
      expect(e.reviewer.length).toBeGreaterThan(10);
      expect(e.fixture).toEqual({ name: e.name, cost: e.cost, descriptionHash: e.descriptionHash });
    }
  });
  it("each real text matches exactly its own entry; a one-word change matches none", () => {
    for (const actor of Object.keys(BUILT)) {
      const f = fx(actor);
      const hits = entries.filter((e) => e.name === f.name && e.descriptionHash === descriptionHash(textOf(f)));
      expect(hits, actor).toHaveLength(1);
      expect(matchNearbyEntry(entries, itemOf(f))).toBe(hits[0]);
      const changed = textOf(f).replace(/\b(within|regains?|adjacent|enemy|gains?|draws|feasts?|creature)\b/i, "XXX");
      expect(changed).not.toBe(textOf(f));
      expect(matchNearbyEntry(entries, itemOf(f, changed)), actor).toBeNull();
      expect(matchNearbyEntry(entries, { ...itemOf(f), name: `${f.name}!` })).toBeNull();
    }
  });
  it("no left-out item has an entry, including Junth Rundel's Siphon Blood (same name as Turkek's)", () => {
    for (const actor of LEFT) expect(entryOf(actor), actor).toBeNull();
    expect(fx("Junth Rundel").name).toBe(fx("Turkek").name);
    expect(descriptionHash(textOf(fx("Junth Rundel")))).not.toBe(descriptionHash(textOf(fx("Turkek"))));
  });
  it("LEFT_OUT lists each left-out ability with a reason", () => {
    const names = LEFT_OUT.map((l) => l.name);
    for (const n of ["Consume Confusion", "Feed on Magic", "Siphon Blood (Junth Rundel)", "Feed on Sorrow"]) expect(names).toContain(n);
    for (const l of LEFT_OUT) expect(l.reason.length, l.name).toBeGreaterThan(20);
    const builtNames = new Set(entries.map((e) => `${e.name}`));
    expect(builtNames.has("Consume Confusion")).toBe(false);
    expect(builtNames.has("Feed on Magic")).toBe(false);
    expect(builtNames.has("Feed on Sorrow")).toBe(false);
  });
  it("uses only creatureNear requirements, one filter each", () => {
    for (const e of entries) for (const r of e.requirements) {
      expect(r.type, e.key).toBe("creatureNear");
      expect(Object.keys(r.filter), e.key).toHaveLength(1);
    }
  });
});

describe("costs, requirements, numbers, DCs and UUIDs equal the item's own text", () => {
  it("costs equal the item's own action count (0 for the free action)", () => {
    for (const [actor, e] of Object.entries(BUILT).map(([a]) => [a, entryOf(a)])) {
      const s = fx(actor).item.system;
      expect(e.cost, actor).toBe(s.actionType.value === "free" ? 0 : s.actions.value);
    }
    expect(entryOf("Ulat-Kini Scout").turnStartOnly).toBe(true);
    for (const a of ["Dread Wisp", "Spitting Sawfly", "Unfeeling Empath", "Turkek"]) expect(entryOf(a).turnStartOnly, a).toBeUndefined();
  });
  it("requirements: ranges, relation and filter as each text states", () => {
    const req = (a) => entryOf(a).requirements;
    expect(req("Dread Wisp")).toEqual([{ type: "creatureNear", within: 15, relation: "enemy", filter: { states: ["fear-effect", "drained", "dying"] } }]);
    expect(textOf(fx("Dread Wisp"))).toMatch(/An enemy within 15 feet[^]*fear effect[^]*Drained[^]*Dying/);
    expect(req("Spitting Sawfly")).toEqual([{ type: "creatureNear", within: 5, relation: "any", filter: { traitOrName: { trait: "wood", name: "coiled conifer" } } }]);
    expect(textOf(fx("Spitting Sawfly"))).toMatch(/adjacent to a creature with the wood trait or to a coiled conifer/);
    expect(req("Unfeeling Empath")).toEqual([{ type: "creatureNear", within: 20, relation: "enemy", filter: { emotionEffect: true } }]);
    expect(textOf(fx("Unfeeling Empath"))).toMatch(/An enemy is under an emotion effect within 20 feet/);
    expect(req("Ulat-Kini Scout")).toEqual([{ type: "creatureNear", within: 30, relation: "any", filter: { persistentDamage: "bleed" } }]);
    expect(textOf(fx("Ulat-Kini Scout"))).toMatch(/begins their turn within 30 feet of a creature taking persistent bleed damage/);
    expect(req("Turkek")).toEqual([{ type: "creatureNear", auraSlug: "sanguine-aura", relation: "any", filter: { persistentDamage: "bleed" } }]);
    expect(textOf(fx("Turkek"))).toMatch(/within Turkek's sanguine aura is taking persistent bleed damage/);
  });
  it("Turkek's Sanguine Aura rule has slug sanguine-aura and radius 30", () => {
    expect(slice.sanguineAura.rules).toContainEqual(expect.objectContaining({ key: "Aura", radius: 30, slug: "sanguine-aura" }));
  });
  it("heal formulas equal the item's @Damage healing", () => {
    const heal = (a) => [entryOf(a).healFormula, [...textOf(fx(a)).matchAll(/@Damage\[(\d+d?\d*)\[healing\]\]/g)].map((m) => m[1])];
    expect(heal("Dread Wisp")).toEqual(["2d8", ["2d8"]]);
    expect(heal("Spitting Sawfly")).toEqual(["5d6", ["5d6"]]);
    expect(heal("Unfeeling Empath")).toEqual(["1d4", ["1d4"]]);
    expect(heal("Turkek")).toEqual(["7", ["7"]]);
    expect(entryOf("Ulat-Kini Scout").healFormula).toBeUndefined();
  });
  it("riders: Feed on Despair 3d8 void basic Fortitude DC 25; Consume Essence Fortitude DC 29 Drained 1 / 2", () => {
    const fd = textOf(fx("Dread Wisp"));
    expect(/@Damage\[(\d+d\d+)\[(\w+)\]\]/g.exec(fd.slice(fd.indexOf("deals")))?.slice(1)).toEqual(["3d8", "void"]);
    expect(/@Check\[fortitude\|dc:(\d+)\|basic\]/.exec(fd)[1]).toBe("25");
    expect(entryOf("Dread Wisp").rider).toEqual({ kind: "basicSaveDamage", formula: "3d8", damageType: "void", save: "fortitude", dc: 25 });
    const ce = textOf(fx("Spitting Sawfly"));
    expect(/@Check\[fortitude\|dc:(\d+)/.exec(ce)[1]).toBe("29");
    expect(ce).toMatch(/Drained 1\}[^]*Drained 2\}[^]*critical failure/);
    expect(entryOf("Spitting Sawfly").rider).toEqual({ kind: "saveCondition", save: "fortitude", dc: 29, condition: "drained", failureValue: 1, criticalFailureValue: 2, saveOnlyWhenMatchedBy: "trait" });
    for (const a of ["Unfeeling Empath", "Ulat-Kini Scout", "Turkek"]) expect(entryOf(a).rider, a).toBeUndefined();
  });
  it("Consume Essence: a real Coiled Conifer carries the wood trait, so it is saved against", () => {
    expect(slice.coiledConifer.traits).toContain("wood");
  });
  it("effect UUIDs are the _id of the effect the item links (text link or selfEffect)", () => {
    const e = slice.effects;
    const de = fx("Unfeeling Empath");
    // the 8.7.2 source links the effect by name; the compiled pack resolves it to the _id
    expect(textOf(de)).toContain(`@UUID[Compendium.pf2e.bestiary-effects.Item.${e.drinkEmotions.name}]`);
    expect(entryOf("Unfeeling Empath").effectUuid).toBe(effectUuid(e.drinkEmotions._id));
    expect(e.drinkEmotions._id).toBe("wL4QI1h4YvdHoOuG");
    const bw = fx("Ulat-Kini Scout");
    expect(bw.item.system.selfEffect.name).toBe(e.bloodInTheWater.name);
    expect(entryOf("Ulat-Kini Scout").effectUuid).toBe(effectUuid(e.bloodInTheWater._id));
    expect(e.bloodInTheWater._id).toBe("gnD8X7SpMaHet941");
    for (const a of ["Dread Wisp", "Spitting Sawfly", "Turkek"]) expect(entryOf(a).effectUuid, a).toBeUndefined();
    expect(entryOf("Unfeeling Empath").reviewer).toContain("wL4QI1h4YvdHoOuG");
    expect(entryOf("Ulat-Kini Scout").reviewer).toContain("gnD8X7SpMaHet941");
  });
  it("Drink Emotions: the effect grants what the text says (-1 AC, +1 status attack, 1d4 mental, 3 rounds)", () => {
    const { rules, duration } = slice.effects.drinkEmotions;
    expect(duration).toMatchObject({ value: 3, unit: "rounds" });
    expect(rules).toContainEqual(expect.objectContaining({ key: "FlatModifier", selector: "ac", value: -1 }));
    expect(rules).toContainEqual(expect.objectContaining({ key: "FlatModifier", selector: "attack", type: "status", value: 1 }));
    expect(rules).toContainEqual(expect.objectContaining({ key: "DamageDice", diceNumber: 1, dieSize: "d4", damageType: "mental" }));
    expect(textOf(fx("Unfeeling Empath"))).toMatch(/3 rounds[^]*–1 penalty to AC[^]*\+1 status bonus to attack rolls[^]*1d4\[mental\]/);
  });
  it("Blood in the Water: tempHp 9 equals the text and the effect's own TempHP rule (tempHpFromEffect)", () => {
    const e = entryOf("Ulat-Kini Scout");
    expect(textOf(fx("Ulat-Kini Scout"))).toMatch(/gains 9 temporary Hit Points and a \+4 status bonus/);
    expect(e.tempHp).toBe(9);
    const { rules, duration } = slice.effects.bloodInTheWater;
    expect(rules).toContainEqual({ key: "TempHP", value: 9 });
    expect(rules).toContainEqual(expect.objectContaining({ key: "FlatModifier", type: "status", value: 4 }));
    expect(duration).toMatchObject({ value: 1, unit: "rounds", expiry: "turn-start" });
    expect(e.tempHpFromEffect).toBe(true);
    for (const a of ["Dread Wisp", "Spitting Sawfly", "Unfeeling Empath", "Turkek"]) expect(entryOf(a).tempHp, a).toBeUndefined();
  });
  it("Feed on Despair carries the Gone Dark reignite GM note", () => {
    expect(entryOf("Dread Wisp").gmNote).toMatch(/Gone Dark/);
    expect(textOf(fx("Dread Wisp"))).toMatch(/Gone Dark, their Dread Flickering reignites/);
  });
});
