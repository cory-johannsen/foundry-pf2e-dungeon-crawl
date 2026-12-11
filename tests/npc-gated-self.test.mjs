import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateGatedTable, gatedEntryFor, setGatedTable, evaluateGate, wallowAmounts, entryWired, roomTagsFromFlag, tempHpOfEffect, LEFT_OUT } from "../scripts/npc-gated-self.mjs";

// #1744 Task 1: the reviewed gated self-ability table (Swig, Silver Sustenance, Rebuild, Wallow, Jury-Rig),
// pinned per item by descriptionHash, against the real pf2e 8.7.2 items (tests/fixtures/npc-gated-self-slice.json).
// The completeness and left-out assertions live here (the shared audit, tools/npc-self-audit.mjs, is Task 4's).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-gated-self-slice.json");
const raw = load("data/npc-gated-self-abilities.json");
const schema = load("data/schema/npc-gated-self-abilities.schema.json");

const textOf = (f) => f.item.system.description.value;
const withText = (f, desc) => ({ ...f.item, system: { ...f.item.system, description: { value: desc } } });
const plain = (f) => textOf(f).replace(/<[^>]+>/g, " ").replace(/@UUID\[[^\]]*?([^.\]]*)\](?:\{([^}]*)\})?/g, (_m, name, label) => label ?? name).replace(/\s+/g, " ");
const idOf = (uuid) => uuid.split(".").at(-1);
const uuidOf = (id) => `Compendium.pf2e.bestiary-effects.Item.${id}`;
const effectRules = (uuid) => slice.effects[idOf(uuid)]?.rules ?? null;
const { entries, problems } = validateGatedTable(raw, { effectRules });
const entryOfHash = (hash) => entries.find((e) => e.descriptionHash === hash);
const fixtureOf = (name, actor) => slice.entries.find((f) => f.name === name && f.actors.includes(actor));
const effectOf = (e) => slice.effects[idOf(e.effectUuid)];

afterEach(() => setGatedTable(null));

describe("the slice of real pf2e items", () => {
  it("holds the 6 built texts (5 abilities) and the left-out texts, each hashing to its recorded hash", () => {
    expect(slice.entries).toHaveLength(6);
    const counts = {};
    for (const f of slice.entries) counts[f.name] = (counts[f.name] ?? 0) + f.actors.length;
    expect(counts).toEqual({ "Jury-Rig": 1, Rebuild: 1, "Silver Sustenance": 1, Swig: 4, Wallow: 2 });
    for (const f of [...slice.entries, ...slice.leftOut]) expect(descriptionHash(textOf(f)), f.actors.join()).toBe(f.descriptionHash);
    expect(new Set([...slice.entries, ...slice.leftOut].map((f) => `${f.name}|${f.descriptionHash}`)).size).toBe(slice.entries.length + slice.leftOut.length);
  });
  it("every effect a text or item links resolves to an effect of the slice", () => {
    for (const f of [...slice.entries, ...slice.leftOut]) {
      const links = [...textOf(f).matchAll(/@UUID\[Compendium\.pf2e\.([a-z-]+-effects)\.Item\.([^\]]+)\]/g)].map((m) => `${m[1]}|${m[2]}`);
      if (f.item.system.selfEffect?.uuid) links.push(f.item.system.selfEffect.uuid.replace(/^Compendium\.pf2e\.([a-z-]+-effects)\.Item\./, "$1|"));
      for (const link of links) expect(slice.effectsByName[link], `${f.name}: ${link}`).toBeTruthy();
    }
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator, effect rules included", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(raw.entries.length);
  });
  it("has unique gated-self|<slug> keys, a reviewer and a matching fixture on each", () => {
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
    for (const e of entries) {
      expect(e.key).toMatch(/^gated-self\|[a-z0-9-]+$/);
      expect(e.reviewer.length).toBeGreaterThan(10);
      expect(e.fixture).toEqual({ name: e.name, cost: e.cost, descriptionHash: e.descriptionHash });
    }
  });
  it("every real text matches exactly its own entry; a one-word change, another name or the Magnegor's Wallow matches none", () => {
    expect(entries).toHaveLength(slice.entries.length);
    setGatedTable(entries);
    for (const f of slice.entries) {
      const hits = entries.filter((e) => e.name === f.name && e.descriptionHash === descriptionHash(textOf(f)));
      expect(hits, f.actors.join()).toHaveLength(1);
      expect(gatedEntryFor(f.item), f.actors.join()).toBe(hits[0]);
      expect(hits[0].cost, f.actors.join()).toBe(f.item.system.actions.value);
      const changed = textOf(f).replace(/\b(gains?|bonus|eats|draw|recovers|rolls|swabbie|hit|can)\b/i, "XXX");
      expect(changed, f.actors.join()).not.toBe(textOf(f));
      expect(gatedEntryFor(withText(f, changed)), f.actors.join()).toBeNull();
      expect(gatedEntryFor({ ...f.item, name: `${f.name}?` }), f.actors.join()).toBeNull();
    }
    const magnegor = slice.leftOut.find((f) => f.name === "Wallow");
    expect(magnegor.actors).toEqual(["Magnegor"]);
    expect(gatedEntryFor(magnegor.item)).toBeNull();
  });
  it("markup-only edits keep the entry, a rewording drops it", () => {
    setGatedTable(entries);
    const f = slice.entries[0];
    expect(gatedEntryFor(withText(f, textOf(f).replace(/<p>/g, "<p class='x'>")))).toBe(gatedEntryFor(f.item));
    expect(gatedEntryFor(withText(f, `${textOf(f)}<p>It also does more.</p>`))).toBeNull();
  });
  it("an unloaded table, a null item and a malformed table match nothing and never throw", () => {
    expect(gatedEntryFor(slice.entries[0].item)).toBeNull();
    expect(gatedEntryFor(null, entries)).toBeNull();
    expect(validateGatedTable(null).entries).toEqual([]);
    expect(validateGatedTable({ entries: "x" }).problems).toHaveLength(1);
  });
  it("drops a bad or duplicate entry with a problem and keeps the rest", () => {
    const good = raw.entries[0];
    const r = validateGatedTable({ entries: [good, { ...good }, { ...good, key: "gated-self|dup2" }, { ...good, key: "nope" }, { ...good, key: "gated-self|x", gate: { kind: "moon" } }, { ...good, key: "gated-self|y", extra: 1 }] });
    expect(r.entries).toHaveLength(1);
    expect([...new Set(r.problems.map((m) => /^entries\[(\d)\]/.exec(m)[1]))]).toEqual(["1", "2", "3", "4", "5"]);
    const bad = (patch) => validateGatedTable({ entries: [{ ...good, key: "gated-self|z", ...patch }] }).problems;
    expect(bad({ gate: { kind: "coins", coin: "sp", amount: 0 } })).not.toEqual([]);
    expect(bad({ gate: { kind: "terrain", regionKinds: [], withinSquares: 1 } })).not.toEqual([]);
    expect(bad({ gate: { kind: "none" }, consumes: true })).not.toEqual([]);
    expect(bad({ effectUuid: undefined, heal: undefined, amounts: undefined })).not.toEqual([]);
    expect(bad({ heal: "lots" })).not.toEqual([]);
  });
});

describe("each entry states the gate, effect and amounts its own text names", () => {
  const want = {
    "0f15843bcb0f68": { key: "gated-self|swig-dockhand", name: "Swig", slug: "swig", cost: 2, gate: { kind: "item", itemSlug: "alcohol", itemType: "consumable" }, consumes: true, effect: "HArljmKc2IR7rtfc", heldBy: ["Dockhand", "Tired Dockhand"] },
    "16357f444aecba": { key: "gated-self|swig-cultist", name: "Swig", slug: "swig", cost: 2, gate: { kind: "item", itemSlug: "alcohol", itemType: "consumable" }, consumes: true, effect: "AelmQNBS2ZDuYs7k", heldBy: ["Dockhand Cultist", "Iron Ring Deckhand"] },
    "0b345648b33474": { key: "gated-self|silver-sustenance", name: "Silver Sustenance", slug: "silver-sustenance", cost: 1, gate: { kind: "coins", coin: "sp", amount: 10 }, consumes: true, heal: "1d6", heldBy: ["Ailuran"] },
    "12b447344532e7": { key: "gated-self|rebuild", name: "Rebuild", slug: "rebuild", cost: 2, gate: { kind: "terrain", regionKinds: ["rubble", "stone"], withinSquares: 1 }, heal: "8d6", heldBy: ["Desecrated Guardian"] },
    "097b4b02573031": { key: "gated-self|wallow", name: "Wallow", slug: "wallow", cost: 1, gate: { kind: "none" }, effect: "x95cRqu4JjgCO0xQ", heldBy: ["Fattened War Pig", "War Pig"] },
    "1b38ec18f16965": { key: "gated-self|jury-rig", name: "Jury-Rig", slug: "jury-rig", cost: 1, gate: { kind: "none" }, effect: "WYJdjmvfm8J6sG6g", heldBy: ["Capstan Swabbie"] },
  };
  it("covers exactly the built texts", () => {
    expect(Object.keys(want).sort()).toEqual(entries.map((e) => e.descriptionHash).sort());
  });
  it("key, name, slug, cost, gate, consumption, effect, heal and heldBy equal what was reviewed", () => {
    for (const [hash, w] of Object.entries(want)) {
      const e = entryOfHash(hash);
      expect(e, hash).toBeTruthy();
      expect(e.key).toBe(w.key);
      expect(e.name).toBe(w.name);
      expect(e.abilitySlug).toBe(w.slug);
      expect(e.cost).toBe(w.cost);
      expect(e.gate).toEqual(w.gate);
      expect(e.consumes).toBe(w.consumes);
      expect(e.effectUuid).toBe(w.effect ? uuidOf(w.effect) : undefined);
      expect(e.heal).toBe(w.heal);
      expect(e.heldBy).toEqual(w.heldBy);
      const real = slice.entries.find((f) => f.descriptionHash === hash);
      expect([...e.heldBy].sort()).toEqual([...real.actors].sort());
    }
  });
  it("the linked effect each text names (by name, in the pack it names) is the effect the entry stores by id", () => {
    for (const f of slice.entries.filter((x) => x.item.system.selfEffect)) {
      const name = f.item.system.selfEffect.name;
      expect(slice.effectsByName[`bestiary-effects|${name}`], name).toBe(idOf(entryOfHash(f.descriptionHash).effectUuid));
    }
    const jury = slice.entries.find((f) => f.name === "Jury-Rig");
    expect(textOf(jury)).toContain("Compendium.pf2e.bestiary-effects.Item.Effect: Jury-Rig");
    expect(slice.effectsByName["bestiary-effects|Effect: Jury-Rig"]).toBe(idOf(entryOfHash(jury.descriptionHash).effectUuid));
  });
  it("every gate kind is wired (item and coins by Task 2, terrain and none by Task 3), so every entry is", () => {
    expect(entries.filter(entryWired).map((e) => e.key).sort()).toEqual(entries.map((e) => e.key).sort());
    expect(entryWired({ gate: { kind: "moonlight" } })).toBe(false);
  });
});

describe("the linked effects and the entries' own fields carry every benefit the text names (the completeness rule)", () => {
  const dur = (e) => effectOf(e).duration;
  it("Swig (Dockhand, Tired Dockhand): +2 item bonus to melee damage and to saves against fear, off-guard, for 1 minute", () => {
    const f = fixtureOf("Swig", "Dockhand");
    expect(plain(f)).toMatch(/gains a \+2 item bonus to melee damage rolls and saving throws against fear but is Off-Guard/);
    const e = entryOfHash(f.descriptionHash);
    expect(dur(e)).toMatchObject({ unit: "minutes", value: 1 });
    const rules = effectOf(e).rules;
    expect(rules).toEqual([
      { key: "FlatModifier", selector: "melee-strike-damage", type: "item", value: 2 },
      { key: "FlatModifier", predicate: ["item:trait:fear"], selector: "saving-throw", type: "item", value: 2 },
      { key: "GrantItem", inMemoryOnly: true, uuid: "Compendium.pf2e.conditionitems.Item.Off-Guard" },
    ]);
  });
  it("Swig (Dockhand Cultist, Iron Ring Deckhand): the same bonuses but Clumsy 1 instead of off-guard", () => {
    const f = fixtureOf("Swig", "Dockhand Cultist");
    expect(plain(f)).toMatch(/\+2 item bonus to melee damage rolls and saving throws against fear, but they become Clumsy 1/);
    const e = entryOfHash(f.descriptionHash);
    expect(dur(e)).toMatchObject({ unit: "minutes", value: 1 });
    const rules = effectOf(e).rules;
    expect(rules.slice(0, 2)).toEqual(effectOf(entryOfHash(fixtureOf("Swig", "Dockhand").descriptionHash)).rules.slice(0, 2));
    expect(rules[2]).toEqual({ key: "GrantItem", inMemoryOnly: true, uuid: "Compendium.pf2e.conditionitems.Item.Clumsy" });
    expect(rules).toHaveLength(3);
  });
  it("Swig: both texts draw a bottle of Alcohol (the real holders carry a consumable with slug alcohol, named Whiskey) and drink the whole thing; the unattended bottle is not modeled", () => {
    expect(slice.alcohol).toMatchObject({ slug: "alcohol", type: "consumable" });
    for (const actor of ["Dockhand", "Tired Dockhand", "Dockhand Cultist", "Iron Ring Deckhand"]) {
      expect(slice.holdings[actor].filter((i) => i.slug === "alcohol"), actor).toEqual([expect.objectContaining({ type: "consumable", name: "Whiskey", quantity: 1 })]);
    }
    for (const f of slice.entries.filter((x) => x.name === "Swig")) expect(plain(f)).toMatch(/draw a bottle of Alcohol or pick up a nearby unattended bottle of alcohol/);
  });
  it("Silver Sustenance: eats 10 sp (the silver pieces are the gate), regains 1d6; no linked effect; the real Ailuran holds no coins at all", () => {
    const f = fixtureOf("Silver Sustenance", "Ailuran");
    expect(plain(f)).toMatch(/eats an amount of silver equal to 10 sp and regains 1d6 ?healing Hit Points|eats an amount of silver equal to 10 sp and regains/);
    expect(textOf(f)).toContain("@Damage[1d6[healing]]");
    expect(f.item.system.selfEffect).toBeNull();
    expect(slice.holdings.Ailuran.some((i) => i.stackGroup === "coins" || /pieces/i.test(i.name))).toBe(false);
  });
  it("Rebuild: heals 8d6, only near suitable rock or rubble (read as a rubble or stone Region within one square)", () => {
    const f = fixtureOf("Rebuild", "Desecrated Guardian");
    expect(textOf(f)).toContain("@Damage[8d6[healing]]");
    expect(plain(f)).toMatch(/only use this ability if it is near suitable rock or rubble/);
    expect(f.item.system.selfEffect).toBeNull();
  });
  it("Wallow: 1d8 temporary Hit Points for 1 minute, 2d8 and one less flat-check DC on ample mud, water or loose soil; once per round", () => {
    const f = fixtureOf("Wallow", "Fattened War Pig");
    expect(fixtureOf("Wallow", "War Pig")).toBe(f);
    expect(plain(f)).toMatch(/gains 1d8 temporary Hit Points for 1 minute and can then attempt an immediate flat check to recover from a single source of persistent acid, fire, or mental damage/);
    expect(plain(f)).toMatch(/ample mud, water, loose soil, or similar material, the war pig instead gains 2d8 temporary Hit Points, for 1 minute and reduces the flat check DC to recover from persistent damage by 1/);
    expect(f.item.system.frequency).toEqual({ max: 1, per: "round", value: 1 });
    const e = entryOfHash(f.descriptionHash);
    expect(dur(e)).toMatchObject({ unit: "minutes", value: 1 });
    expect(effectOf(e).badge).toMatchObject({ type: "formula", value: "1d8" });
    expect(effectOf(e).rules).toEqual([{ key: "TempHP", value: "@item.badge.value" }]);
    expect(e.amounts).toEqual({ base: "1d8", enhanced: "2d8" });
    expect(e.enhancedWhen).toEqual({ terrain: ["water", "rubble"], roomTags: ["mud", "peat"] });
    expect(e.enhancedDcReduction).toBe(1);
    expect(e.persistentRecovery).toEqual({ types: ["acid", "fire", "mental"], count: 1 });
  });
  it("Jury-Rig: 10 temporary Hit Points for 1 minute; the 1 hour immunity is NOT in the effect (it has only a TempHP rule), so the entry carries immunityMinutes", () => {
    const f = fixtureOf("Jury-Rig", "Capstan Swabbie");
    expect(plain(f)).toMatch(/gains 10 temporary Hit Points\. .* last for 1 minute\. The target is then temporarily immune for 1 hour/);
    const e = entryOfHash(f.descriptionHash);
    expect(dur(e)).toMatchObject({ unit: "minutes", value: 1 });
    expect(effectOf(e).rules).toEqual([{ key: "TempHP", value: 10 }]);
    expect(e.immunityMinutes).toBe(60);
  });
});

describe("evaluateGate", () => {
  const swig = entries.find((e) => e.key === "gated-self|swig-dockhand");
  const silver = entries.find((e) => e.key === "gated-self|silver-sustenance");
  const rebuild = entries.find((e) => e.key === "gated-self|rebuild");
  const wallow = entries.find((e) => e.key === "gated-self|wallow");
  const whiskey = { name: "Whiskey", slug: "alcohol", type: "consumable", quantity: 1 };
  const facts = (over = {}) => ({ items: [], coinsSp: 0, terrainKinds: new Set(), roomTags: [], ...over });

  it("item gate: passes with an alcohol consumable of any name, fails with none, an empty stack, another slug or type", () => {
    expect(evaluateGate(swig, facts({ items: [whiskey] }))).toEqual({ ok: true });
    expect(evaluateGate(swig, facts({ items: [{ ...whiskey, name: "Cheap Beer" }] })).ok).toBe(true);
    expect(evaluateGate(swig, facts()).ok).toBe(false);
    expect(evaluateGate(swig, facts()).reason).toMatch(/alcohol/);
    expect(evaluateGate(swig, facts({ items: [{ ...whiskey, quantity: 0 }] })).ok).toBe(false);
    expect(evaluateGate(swig, facts({ items: [{ ...whiskey, slug: "slumber-wine" }] })).ok).toBe(false);
    expect(evaluateGate(swig, facts({ items: [{ ...whiskey, type: "equipment" }] })).ok).toBe(false);
    expect(evaluateGate(swig, facts({ items: [{ name: "Empty Bottle", slug: null, type: "equipment", quantity: 3 }] })).ok).toBe(false);
    expect(evaluateGate(swig, { coinsSp: 20 }).ok).toBe(false);
  });
  it("coin gate: exactly 10 sp passes, 9 fails, more passes, unreadable (null) fails", () => {
    expect(evaluateGate(silver, facts({ coinsSp: 10 })).ok).toBe(true);
    expect(evaluateGate(silver, facts({ coinsSp: 9 })).ok).toBe(false);
    expect(evaluateGate(silver, facts({ coinsSp: 9 })).reason).toMatch(/10 sp/);
    expect(evaluateGate(silver, facts({ coinsSp: 250 })).ok).toBe(true);
    expect(evaluateGate(silver, facts({ coinsSp: null })).ok).toBe(false);
    expect(evaluateGate(silver, facts({ coinsSp: undefined })).ok).toBe(false);
  });
  it("terrain gate: a rubble or stone kind passes, others fail, an unreadable result (null) fails", () => {
    expect(evaluateGate(rebuild, facts({ terrainKinds: new Set(["rubble"]) })).ok).toBe(true);
    expect(evaluateGate(rebuild, facts({ terrainKinds: new Set(["water", "stone"]) })).ok).toBe(true);
    expect(evaluateGate(rebuild, facts({ terrainKinds: new Set(["water", "lava"]) })).ok).toBe(false);
    expect(evaluateGate(rebuild, facts({ terrainKinds: new Set() })).ok).toBe(false);
    expect(evaluateGate(rebuild, facts({ terrainKinds: null })).ok).toBe(false);
    expect(evaluateGate(rebuild, facts({ terrainKinds: null })).reason).toMatch(/unreadable/);
    expect(evaluateGate(rebuild, facts({ terrainKinds: ["rubble"] })).ok).toBe(false); // not a Set: unreadable
  });
  it("a none gate always passes; no entry or no facts fails", () => {
    expect(evaluateGate(wallow, facts()).ok).toBe(true);
    expect(evaluateGate(wallow, undefined).ok).toBe(true);
    expect(evaluateGate(null, facts()).ok).toBe(false);
    expect(evaluateGate(swig, undefined).ok).toBe(false);
  });

  it("wallowAmounts: 1d8 on dry ground, 2d8 and one less DC in water, in rubble, and in a mud or peat room", () => {
    expect(wallowAmounts(wallow, facts())).toEqual({ formula: "1d8", dcReduction: 0 });
    expect(wallowAmounts(wallow, facts({ terrainKinds: new Set(["water"]) }))).toEqual({ formula: "2d8", dcReduction: 1 });
    expect(wallowAmounts(wallow, facts({ terrainKinds: new Set(["rubble"]) }))).toEqual({ formula: "2d8", dcReduction: 1 });
    expect(wallowAmounts(wallow, facts({ roomTags: ["mud"] }))).toEqual({ formula: "2d8", dcReduction: 1 });
    expect(wallowAmounts(wallow, facts({ roomTags: ["peat"] }))).toEqual({ formula: "2d8", dcReduction: 1 });
    expect(wallowAmounts(wallow, facts({ roomTags: ["dry"], terrainKinds: new Set(["stone"]) }))).toEqual({ formula: "1d8", dcReduction: 0 });
    expect(wallowAmounts(wallow, facts({ terrainKinds: null }))).toEqual({ formula: "1d8", dcReduction: 0 });
    expect(wallowAmounts(wallow, facts({ terrainKinds: null, roomTags: ["mud"] }))).toEqual({ formula: "2d8", dcReduction: 1 });
    expect(wallowAmounts(wallow, undefined)).toEqual({ formula: "1d8", dcReduction: 0 });
    expect(wallowAmounts(entries[0], facts())).toBeNull();
  });
});

describe("the left-out and excluded texts", () => {
  const byName = (n) => LEFT_OUT.find((x) => x.name === n);
  it("names exactly the abilities the spec excludes, with the real text and row counts and a reason", () => {
    expect(LEFT_OUT.map((x) => [x.name, x.texts, x.rows])).toEqual([
      ["Water Healing", 5, 7],
      ["Unbelievable Connection", 1, 1],
      ["Drain Light", 1, 1],
      ["Dunk in Wax", 1, 1],
      ["Consume Berries", 1, 1],
      ["Absorb the Bloom", 1, 1],
      ["Wallow (Magnegor)", 1, 1],
    ]);
    for (const x of LEFT_OUT) expect(x.reason.length, x.name).toBeGreaterThan(30);
  });
  it("the slice's left-out texts are exactly those, each hashing to a text nothing matches", () => {
    setGatedTable(entries);
    expect(slice.leftOut.map((f) => f.name).sort()).toEqual(["Absorb the Bloom", "Consume Berries", "Drain Light", "Dunk in Wax", "Unbelievable Connection", "Wallow", "Water Healing", "Water Healing", "Water Healing", "Water Healing", "Water Healing"]);
    const rows = {};
    for (const f of slice.leftOut) rows[f.name] = (rows[f.name] ?? 0) + f.actors.length;
    expect(rows).toEqual({ "Absorb the Bloom": 1, "Consume Berries": 1, "Drain Light": 1, "Dunk in Wax": 1, "Unbelievable Connection": 1, Wallow: 1, "Water Healing": 7 });
    for (const f of slice.leftOut) {
      expect(gatedEntryFor(f.item), f.name).toBeNull();
      expect(entries.some((e) => e.descriptionHash === f.descriptionHash), f.name).toBe(false);
    }
  });
  it("Water Healing is out-of-combat recovery: every text heals per 10 minutes (the first tick is never reached in a 6 second round)", () => {
    expect(byName("Water Healing").reason).toMatch(/out of combat|10 minutes/);
    for (const f of slice.leftOut.filter((x) => x.name === "Water Healing")) expect(plain(f)).toMatch(/every 10 minutes/);
  });
  it("Dunk in Wax, Consume Berries and Absorb the Bloom heal from a scene object or location the module does not model (#1935)", () => {
    for (const n of ["Dunk in Wax", "Consume Berries", "Absorb the Bloom"]) expect(byName(n).reason).toMatch(/#1935/);
    expect(plain(slice.leftOut.find((f) => f.name === "Dunk in Wax"))).toMatch(/adjacent to the large wax cauldron/);
    expect(plain(slice.leftOut.find((f) => f.name === "Consume Berries"))).toMatch(/cluster of blood berries/);
    expect(plain(slice.leftOut.find((f) => f.name === "Absorb the Bloom"))).toMatch(/Cradle of Lamashtu/);
  });
  it("Unbelievable Connection and Drain Light are enemy checks and counteracts owned by #1761", () => {
    for (const n of ["Unbelievable Connection", "Drain Light"]) expect(byName(n).reason).toMatch(/#1761/);
  });
  it("the Magnegor's Wallow is a different ability (a move that rolls over foes) sharing the name", () => {
    expect(byName("Wallow (Magnegor)").reason).toMatch(/different ability/);
    expect(plain(slice.leftOut.find((f) => f.name === "Wallow"))).toMatch(/rolls on its spine-covered back/);
  });
});

describe("Task 3 pure helpers (#1744)", () => {
  const jury = entries.find((e) => e.key === "gated-self|jury-rig");
  it("an immunity window (Jury-Rig) fails the gate while the actor is inside one, and passes otherwise", () => {
    expect(evaluateGate(jury, { immune: true })).toMatchObject({ ok: false });
    expect(evaluateGate(jury, { immune: false }).ok).toBe(true);
    expect(evaluateGate(jury, undefined).ok).toBe(true);
  });
  it("roomTagsFromFlag reads the #1393 string (or a list) as lower-case tags and anything else as none", () => {
    expect(roomTagsFromFlag("mud")).toEqual(["mud"]);
    expect(roomTagsFromFlag(["Peat", 3, ""])).toEqual(["peat"]);
    expect(roomTagsFromFlag(null)).toEqual([]);
    expect(roomTagsFromFlag(undefined)).toEqual([]);
    expect(roomTagsFromFlag({ a: 1 })).toEqual([]);
  });
  it("tempHpOfEffect reads the first numeric TempHP rule only", () => {
    expect(tempHpOfEffect({ system: { rules: [{ key: "TempHP", value: 10 }] } })).toBe(10);
    expect(tempHpOfEffect({ system: { rules: [{ key: "TempHP", value: "@item.badge.value" }] } })).toBeNull();
    expect(tempHpOfEffect({ system: { rules: [] } })).toBeNull();
    expect(tempHpOfEffect(null)).toBeNull();
  });
});
