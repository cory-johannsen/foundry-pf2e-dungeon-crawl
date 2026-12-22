import { describe, it, expect } from "vitest";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateNearbyTable, matchNearbyEntry, describeNearbyEntry, LEFT_OUT } from "../scripts/npc-nearby-creature.mjs";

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
const BUILT = { "Dread Wisp": "Feed on Despair", "Spitting Sawfly": "Consume Essence", "Unfeeling Empath": "Drink Emotions", "Ulat-Kini Scout": "Blood in the Water", Turkek: "Siphon Blood", Popobawa: "Feed on Sorrow", Ndede: "Feed on Sorrow", "Sicklight Wisp": "Feed on Sickness" }; // #2033: Popobawa and Ndede are built
const LEFT = ["Flickerwisp", "Sacuishu", "Spellvoid", "Junth Rundel", "Spriggan Stooge"]; // #3234: Obvious Flattery

describe("the slice of real pf2e items", () => {
  it("holds the built items (five #1687 abilities, and #2033's Feed on Sorrow on two actors) and the left-out items, each hashed as its own text", () => {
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
    expect(entries).toHaveLength(7); // #2033: Feed on Sorrow; #3234: Feed on Sickness
    expect(raw.entries).toHaveLength(7);
  });
  it("has unique nearby-creature|<slug> keys, the plan's five, and a reviewer on each", () => {
    expect(entries.map((e) => e.key)).toEqual([
      "nearby-creature|feed-on-despair", "nearby-creature|consume-essence", "nearby-creature|drink-emotions",
      "nearby-creature|blood-in-the-water", "nearby-creature|siphon-blood-turkek", "nearby-creature|feed-on-sorrow", "nearby-creature|feed-on-sickness",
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
    for (const n of ["Consume Confusion", "Feed on Magic", "Siphon Blood (Junth Rundel)"]) expect(names).toContain(n);
    expect(names).not.toContain("Obvious Flattery"); // #3356: modeled by the single-ally table (event-striker)
    expect(names).not.toContain("Feed on Sorrow"); // #2033: built
    for (const l of LEFT_OUT) expect(l.reason.length, l.name).toBeGreaterThan(20);
    const builtNames = new Set(entries.map((e) => `${e.name}`));
    expect(builtNames.has("Consume Confusion")).toBe(false);
    expect(builtNames.has("Feed on Magic")).toBe(false);
    expect(builtNames.has("Feed on Sorrow")).toBe(true); // #2033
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
    for (const a of ["Dread Wisp", "Spitting Sawfly", "Unfeeling Empath", "Turkek", "Popobawa", "Ndede"]) expect(entryOf(a).turnStartOnly, a).toBeUndefined();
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

// #2033: Feed on Sorrow (Popobawa, Ndede): 10 HP per enemy within 30 feet with one of eleven conditions, max 40.
const SORROW_SLUGS = ["confused", "doomed", "dying", "enfeebled", "fatigued", "frightened", "sickened", "slowed", "stunned", "stupefied", "wounded"];
const sorrow = () => entries.find((e) => e.key === "nearby-creature|feed-on-sorrow");

describe("Feed on Sorrow (#2033)", () => {
  it("one entry matches both the Popobawa and the Ndede item and no other item", () => {
    expect(sorrow()).toBeTruthy();
    for (const a of ["Popobawa", "Ndede"]) expect(matchNearbyEntry(entries, itemOf(fx(a))), a).toBe(sorrow());
    for (const a of ["Dread Wisp", "Flickerwisp", "Turkek"]) expect(matchNearbyEntry(entries, itemOf(fx(a))), a).not.toBe(sorrow());
  });
  it("is one action, 30 feet, enemies, the eleven listed conditions, 10 per match up to 40", () => {
    const e = sorrow();
    expect(e.cost).toBe(1);
    expect(e.requirements).toEqual([{ type: "creatureNear", within: 30, relation: "enemy", filter: { states: SORROW_SLUGS } }]);
    expect(e.healPerMatch).toEqual({ amount: 10, max: 40 });
    expect(e.healFormula).toBeUndefined();
    expect(e.rider).toBeUndefined();
    expect(e.turnStartOnly).toBeUndefined();
  });
  it("each number and condition equals the item's own text", () => {
    for (const a of ["Popobawa", "Ndede"]) {
      const t = textOf(fx(a));
      expect(fx(a).item.system.actions.value, a).toBe(1);
      expect(fx(a).item.system.frequency, a).toMatchObject({ max: 1, per: "round" });
      expect(t).toMatch(/regains @Damage\[10\[healing\]\] Hit Points for each enemy within @Template\[emanation\|distance:30\]/);
      expect(t).toMatch(/to a maximum of 40 Hit Points/);
      expect([...t.matchAll(/conditionitems\.Item\.(\w+)\]/g)].map((m) => m[1].toLowerCase()).sort(), a).toEqual([...SORROW_SLUGS].sort());
      expect(fx(a).item.system.traits.value, a).toEqual(expect.arrayContaining(["concentrate", "healing", "occult", "vitality"]));
    }
  });
  it("healPerMatch validates: positive integers, max >= amount, no extra key, exclusive with healFormula", () => {
    const base = () => structuredClone(raw.entries.find((e) => e.key === "nearby-creature|feed-on-sorrow"));
    const check = (mut) => { const e = base(); mut(e); return validateNearbyTable({ entries: [e] }); };
    expect(check(() => {}).problems).toEqual([]);
    for (const hp of [{ amount: 10, max: 5 }, { amount: 0, max: 40 }, { amount: 2.5, max: 40 }, { amount: 10, max: "40" }, { amount: 10 }, { max: 40 }, { amount: 10, max: 40, extra: 1 }, 10, null]) {
      expect(check((e) => { e.healPerMatch = hp; }).entries, JSON.stringify(hp)).toEqual([]);
    }
    expect(check((e) => { e.healFormula = "1d4"; }).problems.join()).toMatch(/healPerMatch/);
    expect(check((e) => { delete e.healPerMatch; }).entries).toEqual([]); // nothing left to do
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const bad = base(); bad.healPerMatch = { amount: 10, max: 40, extra: 1 };
    expect(validate({ version: 1, entries: [bad] })).toBe(false);
    const both = base(); both.healFormula = "1d4";
    expect(validate({ version: 1, entries: [both] })).toBe(false);
  });
  it("describeNearbyEntry states the per-enemy heal, the count and the capped amount", () => {
    const e = sorrow();
    expect(describeNearbyEntry(e, "Feed on Sorrow", { id: "f1" }, 2)).toBe("Feed on Sorrow: regains 10 HP per enemy with a listed condition (2 now, 20 HP)");
    expect(describeNearbyEntry(e, "Feed on Sorrow", { id: "f1" }, 5)).toMatch(/\(5 now, 40 HP\)/);
  });
});

// #1668: the fixture text is not the truth, the pinned pf2e packs are. Both actors' items must hash to the entry
// and every condition slug must exist in the conditions pack (skipped without the data checkout).
const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
describe.skipIf(!existsSync(PACKS))("Feed on Sorrow matches the real pf2e items (pf2e data)", () => {
  const found = [];
  for (const pack of readdirSync(PACKS)) {
    let files;
    try { files = readdirSync(`${PACKS}/${pack}`, { recursive: true }).filter((f) => f.endsWith(".json")); } catch { continue; }
    for (const f of files) {
      const text = readFileSync(`${PACKS}/${pack}/${f}`, "utf8");
      if (!text.includes('"name": "Feed on Sorrow"')) continue;
      let j; try { j = JSON.parse(text); } catch { continue; }
      for (const it of j.items ?? []) if (it.name === "Feed on Sorrow") found.push({ actor: j.name, hash: descriptionHash(it.system?.description?.value) });
    }
  }
  it("finds Feed on Sorrow on the Popobawa and the Ndede, both hashing to the entry", () => {
    expect(found.map((f) => f.actor).sort()).toEqual(["Ndede", "Popobawa"]);
    for (const f of found) expect(f.hash, f.actor).toBe(sorrow().descriptionHash);
  });
  it("the eleven condition slugs exist in the conditions pack", () => {
    for (const s of SORROW_SLUGS) expect(existsSync(`${PACKS}/conditions/${s}.json`), s).toBe(true);
  });
});

// #3234: endToggle is an ENTRY field (beside rider), validated by its own checker.
describe('endToggle validation (#3234)', () => {
  const base = () => JSON.parse(JSON.stringify(raw.entries.find((e) => e.key === 'nearby-creature|feed-on-despair')));
  const problemsFor = (patch) => validateNearbyTable({ entries: [{ ...base(), ...patch }] }).problems;
  it('{ ability: "Go Dark" } validates', () => {
    expect(problemsFor({ endToggle: { ability: 'Go Dark' } })).toEqual([]);
  });
  it.each([
    ['an extra field', { ability: 'Go Dark', turnOn: true }],
    ['an empty ability', { ability: '' }],
    ['a non-string ability', { ability: 3 }],
    ['no ability', {}],
    ['a string', 'Go Dark'],
    ['an array', ['Go Dark']],
    ['null', null],
  ])('rejects %s', (_label, endToggle) => {
    expect(problemsFor({ endToggle }).join('\n')).toMatch(/endToggle/);
  });
  it('endToggle alone does not satisfy the "entry must have..." rule', () => {
    const e = base();
    delete e.healFormula; delete e.rider; delete e.gmNote;
    const { problems } = validateNearbyTable({ entries: [{ ...e, endToggle: { ability: 'Go Dark' } }] });
    expect(problems.join('\n')).toMatch(/entry must have/);
  });
  it('the JSON schema carries the same field', () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const ok = { ...raw, entries: [{ ...base(), endToggle: { ability: 'Go Dark' } }] };
    expect(validate(ok), JSON.stringify(validate.errors)).toBe(true);
    for (const bad of [{ ability: '' }, { ability: 'Go Dark', x: 1 }, {}]) {
      expect(validate({ ...raw, entries: [{ ...base(), endToggle: bad }] })).toBe(false);
    }
  });
});

// #3234: Feed on Sickness (Sicklight Wisp) is built; Obvious Flattery (Spriggan Stooge) is recorded as never offered.
describe("Feed on Sickness (#3234)", () => {
  const feed = () => entries.find((e) => e.key === "nearby-creature|feed-on-sickness");
  const text = () => textOf(fx("Sicklight Wisp"));
  it("one entry matches the real Sicklight Wisp item by name and hash; a changed text matches none", () => {
    expect(feed()).toBeTruthy();
    expect(matchNearbyEntry(entries, itemOf(fx("Sicklight Wisp")))).toBe(feed());
    expect(feed().descriptionHash).toBe(descriptionHash(text()));
    expect(matchNearbyEntry(entries, itemOf(fx("Sicklight Wisp"), text().replace("15 feet", "20 feet")))).toBeNull();
    expect(matchNearbyEntry(entries, { ...itemOf(fx("Sicklight Wisp")), name: "Feed on Sickness!" })).toBeNull();
  });
  it("is one action, 15 feet, enemies, sickened, 2d10 heal, 4d10 void basic Fortitude DC 33, and ends Go Dark", () => {
    const e = feed();
    expect(fx("Sicklight Wisp").item.system.actions.value).toBe(1);
    expect(e.cost).toBe(1);
    expect(e.requirements).toEqual([{ type: "creatureNear", within: 15, relation: "enemy", filter: { states: ["sickened"] } }]);
    expect(e.healFormula).toBe("2d10");
    expect(e.rider).toEqual({ kind: "basicSaveDamage", formula: "4d10", damageType: "void", save: "fortitude", dc: 33 });
    expect(e.endToggle).toEqual({ ability: "Go Dark" });
    expect(e.turnStartOnly).toBeUndefined();
  });
  it("each number equals the item's own text (and its frequency is once per round)", () => {
    const t = text();
    expect(t).toMatch(/An enemy within 15 feet of the sicklight wisp is sickened/);
    expect(t).toMatch(/@Damage\[4d10\[void\]\] damage \(@Check\[fortitude\|dc:33\|basic\] save\)/);
    expect(t).toMatch(/regains @Damage\[2d10\[healing\]\] Hit Points/);
    expect(t).toMatch(/if the sicklight wisp has Gone Dark, their sicklight glow reactivates/);
    expect(fx("Sicklight Wisp").item.system.frequency).toMatchObject({ max: 1, per: "round" });
  });
  it("the Go Dark it ends is the wisp's own toggleable roll option (the slice's real item)", () => {
    const gd = slice.sicklightGoDark;
    expect(gd.name).toBe(feed().endToggle.ability);
    expect(gd.system.rules).toContainEqual(expect.objectContaining({ key: "RollOption", option: "go-dark", toggleable: true }));
  });
});

describe("Obvious Flattery (#3234, #3356): moved to the single-ally table", () => {
  const left = () => LEFT_OUT.find((l) => l.name === "Obvious Flattery");
  it("has no nearby entry and no LEFT_OUT row any more (tests/npc-ally-event-abilities.test.mjs builds it)", () => {
    expect(entryOf("Spriggan Stooge")).toBeNull();
    expect(fx("Spriggan Stooge").name).toBe("Obvious Flattery");
    expect(left()).toBeUndefined();
  });
  it("the reasons are true of the real text and effect", () => {
    expect(textOf(fx("Spriggan Stooge"))).toMatch(/An ally succeeded at a Strike against an opponent within the last round/);
    expect(textOf(fx("Spriggan Stooge"))).toMatch(/the next saving throw they attempt/);
    const eff = slice.effects.obviousFlattery;
    expect(eff.rules).toEqual([{ key: "FlatModifier", selector: ["saving-throw"], type: "circumstance", value: 1 }]);
    expect(eff.rules.some((r) => /Remove|Roll|Expir/i.test(r.key) || r.removeAfterRoll)).toBe(false);
    expect(eff.description.value).toMatch(/AC against the triggering attack/);
  });
  it("every item in the slice is an entry or a LEFT_OUT row (completeness)", () => {
    const leftNames = new Set(LEFT_OUT.map((l) => l.name.replace(/ \(.*\)$/, "")));
    for (const f of slice.entries) {
      if (f.name === "Obvious Flattery") continue; // #3356: built by the single-ally table
      expect(Boolean(entryOf(f.actor)) || leftNames.has(f.name), `${f.actor}: ${f.name}`).toBe(true);
    }
  });
});
