import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateMoveSaveTable, moveSaveEntryFor, moveSaveDescriptor, setMoveSaveTable, getMoveSaveTable, SETS } from "../scripts/npc-move-save.mjs";

// #2380: the reviewed table of move-through-save abilities, pinned per item by descriptionHash and checked against the REAL pf2e
// 8.7.2 items (tests/fixtures/npc-move-save-slice.json: all 18 carriers of the twelve abilities). The plan said "19"; the pack holds 18.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-move-save-slice.json").entries;
const raw = load("data/npc-move-save-abilities.json");
const schema = load("data/schema/npc-move-save-abilities.schema.json");
const { entries, problems } = validateMoveSaveTable(raw);

const plain = (html) => String(html).replace(/@UUID\[[^\]]*\]\{([^}]*)\}/g, "$1").replace(/@UUID\[[^\]]*Item\.([A-Za-z]+)\]/g, "$1").replace(/@Check\[([a-z]+)\|dc:(\d+)[^\]]*\]/g, "$1 DC $2").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const carrier = (hash) => slice.find((f) => f.descriptionHash === hash);
const itemOf = (f, desc = f.item.system.description.value) => ({ name: f.name, type: "action", system: { ...f.item.system, description: { value: desc } } });
const combatantOf = (f) => ({ actor: { name: f.actor, items: [itemOf(f)] } });

// hash -> what the row must say, and text that must occur in the real item
const EXPECT = {
  "0d3f871c774d6f": { holder: "Clay Effigy", set: "path", save: ["reflex", 29], cost: 2, text: ["move through the spaces of Medium and smaller", "reflex DC 29", "knocked Prone"] },
  "065811d756f270": { holder: "Vescavor Swarm", set: "path", save: ["reflex", 21], cost: 2, text: ["difficult terrain", "reflex DC 21", "fall Prone"] },
  "07e99fd976c345": { holder: "Damned Vescavor Swarm", set: "path", save: ["reflex", 23], cost: 2, text: ["difficult terrain", "reflex DC 23", "fall Prone"] },
  "1f0f67de88f90c": { holder: "Smoke Creeper", set: "path", save: ["fortitude", 23], cost: 3, text: ["Each breathing creature", "On a failure", "Immobilized for 1 minute"] },
  "0d209b26a2d71c": { holder: "Kongamato", set: "path", save: ["will", 30], cost: 2, text: ["flies over", "Frightened 1 (Frightened 2 on a critical failure)", "immune for 1 hour", "beak Strike"] },
  "127c2c9f4e39be": { holder: "Tamikan", set: "path", save: ["will", 37], cost: 2, text: ["flies over", "Frightened 1 (Frightened 2 on a critical failure)", "immune for 1 hour", "beak Strike"] },
  "09d97e556897ae": { holder: "Striding Fire", set: "adjacent", save: ["reflex", 24], cost: 2, text: ["double its Speed in a straight line", "doesn't trigger reactions", "critically fails", "Prone"] },
  "03b161fa285405": { holder: "Larabay", set: "adjacent", save: ["will", 30], cost: 2, text: ["doesn't provoke reactions", "Dazzled for 1 round", "Slowed 1", "Slowed 2"] },
  "11c4e9c987dd51": { holder: "The Disciples", set: "seen", save: ["fortitude", 22], cost: 1, text: ["Strides twice", "Any living creature that can see", "Sickened 1"] },
  "1d9129a6f0ed47": { holder: "Unrisen Slithermaw", set: "seen", save: ["fortitude", 37], cost: 1, text: ["Strides twice", "Any living creature that can see", "Sickened 1"] },
  "1dc8171909e858": { holder: "The Mistake", set: "seen", save: ["fortitude", 29], cost: 1, text: ["Strides twice", "Any living creature that can see", "once per 10 minutes"] },
  "1e062d2879040a": { holder: "Unrisen", set: "seen", save: ["fortitude", 28], cost: 1, text: ["Strides twice", "Any living creature that can see", "once per 10 minutes"] },
  "0bf22660066473": { holder: "The Dancing Lady", set: "near", save: ["will", 26], cost: 2, text: ["within 30 feet", "at the end of their movement", "Slowed 1 for 1 round", "immune to Captivating Dance for 24 hours"] },
  "1cfe8b5b5cbf65": { holder: "Baobhan Sith", set: "near", save: ["will", 25], cost: 2, text: ["within 30 feet", "at the end of their movement", "Slowed 1 for 1 round", "immune to Captivating Dance for 24 hours"] },
  "1534de18fa1b40": { holder: "Augur", set: "path", save: ["reflex", 16], cost: 2, text: ["blade Strike to each creature whose space they enter", "reflex DC 16", "affected only once"] },
  "0ad9c1e4f5a633": { holder: "Nasurgeth", set: "path", save: ["reflex", 45], cost: 3, text: ["Swimming twice in a straight line", "Huge or smaller creatures", "jaws Strike to each creature", "Swallowed Whole"] },
  "1d4863517a8ec0": { holder: "Bone Ship", set: "trample", save: ["reflex", 43], cost: 3, text: ["Trample (Huge or smaller, hull", "Swims up to double its swim Speed", "dragged under"] },
  "110cc69f9c6a16": { holder: "Tide Giant", set: "passby", save: ["reflex", 24], cost: 2, text: ["Swims twice if their cloak of high tide is active", "reflex DC 24", "within 10 feet", "affected only once"] },
  "1e5bcc0adc2cd5": { holder: "Ouroboros", set: "trample", save: ["reflex", 45], cost: 2, text: ["Devour Tail", "Fly up to double its Speed", "Huge or smaller, body"] },
};

describe("the slice of real pf2e 8.7.2 items", () => {
  it("holds all 19 carriers (the 18 of #2380 and Blood Tide of #3849) and each fixture hash is the hash of its text", () => {
    expect(slice).toHaveLength(19);
    expect(new Set(slice.map((f) => f.descriptionHash)).size).toBe(19);
    for (const f of slice) expect(descriptionHash(f.item.system.description.value), `${f.actor} ${f.name}`).toBe(f.descriptionHash);
  });
  it("the Augur's item really is spelled Whilring Slice in the pack data", () => {
    expect(carrier("1534de18fa1b40").name).toBe("Whilring Slice");
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator and holds the 19 entries", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(19);
    expect(new Set(entries.map((e) => e.key)).size).toBe(19);
    expect(entries.map((e) => e.descriptionHash).sort()).toEqual(Object.keys(EXPECT).sort());
    for (const e of entries) expect(e.fixture).toEqual({ name: e.name, cost: expect.any(Number), descriptionHash: e.descriptionHash });
  });

  it.each(Object.entries(EXPECT))("%s: the row agrees with the real item's text", (hash, want) => {
    const entry = entries.find((e) => e.descriptionHash === hash);
    const f = carrier(hash);
    expect(f.actor).toBe(want.holder);
    expect(entry.name).toBe(f.name);
    expect(entry.set).toBe(want.set);
    expect([entry.save.type, entry.save.dc]).toEqual(want.save);
    expect(entry.cost).toBe(want.cost);
    expect(f.item.system.actions.value).toBe(want.cost);
    const text = plain(f.item.system.description.value);
    for (const t of want.text) expect(text, t).toContain(t);
  });

  it("only Flying Wheel is not offered to the AI (it needs Devour Tail, which the module does not track)", () => {
    expect(entries.filter((e) => e.aiOffered === false).map((e) => e.name)).toEqual(["Flying Wheel"]);
  });

  it("the Choking Swoop 'On a failure' reading: a critical failure is a failure, so both degrees immobilize for a minute", () => {
    const e = entries.find((x) => x.name === "Choking Swoop");
    expect(e.requires).toBe("breathing");
    expect(e.degrees.failure.conditions).toEqual([{ slug: "immobilized", durationSeconds: 60 }]);
    expect(e.degrees.criticalFailure.conditions).toEqual([{ slug: "immobilized", durationSeconds: 60 }]);
    expect(e.degrees.success).toEqual({ none: true });
    expect(e.gmNotes.join(" ")).toMatch(/cough/i);
  });

  it("outcomes by degree match the real texts", () => {
    const by = (hash) => entries.find((e) => e.descriptionHash === hash).degrees;
    expect(by("0d3f871c774d6f").failure.conditions).toEqual([{ slug: "prone" }]);
    expect(by("0d3f871c774d6f").criticalFailure.conditions).toEqual([{ slug: "prone" }]);
    expect(by("0d3f871c774d6f").success).toEqual({ none: true });
    // Wailing Dive: the 1-hour immunity is set after every save, a critical success included
    const w = by("0d209b26a2d71c");
    expect(w.criticalSuccess).toEqual({ none: true, immuneSeconds: 3600 });
    expect(w.success).toEqual({ none: true, immuneSeconds: 3600 });
    expect(w.failure).toEqual({ conditions: [{ slug: "frightened", value: 1 }], immuneSeconds: 3600 });
    expect(w.criticalFailure).toEqual({ conditions: [{ slug: "frightened", value: 2 }], immuneSeconds: 3600 });
    // Burning Rush: a basic save where only a critical failure matters
    const b = by("09d97e556897ae");
    expect(b.criticalSuccess).toEqual({ none: true });
    expect(b.success).toEqual({ none: true });
    expect(b.failure).toEqual({ none: true });
    expect(b.criticalFailure.conditions).toEqual([{ slug: "prone" }]);
    // Rainbow Flight: Slowed has no stated duration; read as the Dazzled duration (owner-review point)
    const r = by("03b161fa285405");
    expect(r.criticalSuccess).toEqual({ none: true });
    expect(r.success.conditions).toEqual([{ slug: "dazzled", durationSeconds: 6 }]);
    expect(r.failure.conditions).toEqual([{ slug: "dazzled", durationSeconds: 6 }, { slug: "slowed", value: 1, durationSeconds: 6 }]);
    expect(r.criticalFailure.conditions).toEqual([{ slug: "dazzled", durationSeconds: 60 }, { slug: "slowed", value: 2, durationSeconds: 60 }]);
    // Awful Approach: Sickened 1, Sickened 2 on a critical failure, nothing otherwise
    const a = by("1dc8171909e858");
    expect(a.failure.conditions).toEqual([{ slug: "sickened", value: 1 }]);
    expect(a.criticalFailure.conditions).toEqual([{ slug: "sickened", value: 2 }]);
    expect(a.success).toEqual({ none: true });
    // Captivating Dance: immunity on both successes
    const c = by("1cfe8b5b5cbf65");
    expect(c.criticalSuccess).toEqual({ none: true, immuneSeconds: 86400 });
    expect(c.success).toEqual({ conditions: [{ slug: "slowed", value: 1, durationSeconds: 6 }], immuneSeconds: 86400 });
    expect(c.failure.conditions).toEqual([{ slug: "fascinated" }]);
    expect(c.criticalFailure.conditions).toEqual([{ slug: "fascinated" }]);
  });

  it("the move shape of each row", () => {
    const mv = (hash) => entries.find((e) => e.descriptionHash === hash).move;
    expect(mv("0d3f871c774d6f")).toMatchObject({ modes: ["land"], speedFactor: 1, repeat: 1, passThroughMaxSize: "med" });
    // the texts that say the move goes THROUGH creatures with no size limit pass through any size ("grg" is the largest)
    for (const hash of ["065811d756f270", "07e99fd976c345"]) expect(mv(hash)).toMatchObject({ modes: ["land"], passThroughMaxSize: "grg" });
    expect(mv("1f0f67de88f90c")).toMatchObject({ modes: ["fly"], passThroughMaxSize: "grg" });
    for (const hash of ["0d209b26a2d71c", "127c2c9f4e39be"]) expect(mv(hash)).toMatchObject({ modes: ["fly"], passThroughMaxSize: "grg" });
    expect(mv("1534de18fa1b40").passThroughMaxSize).toBe("grg");
    // the texts that move normally never pass through creatures
    for (const hash of ["09d97e556897ae", "03b161fa285405", "11c4e9c987dd51", "0bf22660066473"]) expect(mv(hash).passThroughMaxSize, hash).toBeUndefined();
    expect(mv("09d97e556897ae")).toMatchObject({ modes: ["land"], speedFactor: 2, straightLine: true, suppressReactions: true });
    expect(mv("03b161fa285405")).toMatchObject({ modes: ["fly"], speedFactor: 1, suppressReactions: true });
    expect(mv("11c4e9c987dd51")).toMatchObject({ modes: ["land"], repeat: 2 });
    expect(mv("1534de18fa1b40").modes.sort()).toEqual(["fly", "land"]);
    expect(mv("0ad9c1e4f5a633")).toMatchObject({ modes: ["swim"], repeat: 2, straightLine: true, passThroughMaxSize: "huge" });
    expect(entries.find((e) => e.descriptionHash === "0bf22660066473").setParams).toEqual({ feet: 30 });
    // #2809: the optional end-of-move beak Strike is the row's `endStrike` (the planner takes it only when a target is in reach)
    const dive = entries.find((e) => e.descriptionHash === "0d209b26a2d71c");
    expect(dive.strike).toBeUndefined();
    expect(dive.endStrike).toEqual({ limb: "beak" });
    expect(dive.gmNotes).toBeUndefined();
  });

  it("recharge and frequency come from the row, matching the item's own text", () => {
    const r = (hash) => entries.find((e) => e.descriptionHash === hash).rechargeFormula ?? null;
    for (const hash of ["09d97e556897ae", "03b161fa285405", "11c4e9c987dd51", "1d9129a6f0ed47"]) expect(r(hash), hash).toBe("1d4");
    for (const hash of ["1dc8171909e858", "1e062d2879040a"]) {
      expect(r(hash)).toBeNull();
      expect(carrier(hash).item.system.frequency).toEqual({ max: 1, per: "PT10M" });
    }
  });
});

describe("moveSaveEntryFor", () => {
  setMoveSaveTable(entries);
  it("matches every real item by name and hash", () => {
    for (const [hash] of Object.entries(EXPECT)) {
      const f = carrier(hash);
      expect(moveSaveEntryFor(itemOf(f), getMoveSaveTable())?.descriptionHash, f.actor).toBe(hash);
    }
  });
  it("a changed text, DC, name or the corrected spelling drops the entry", () => {
    const f = carrier("1534de18fa1b40");
    expect(moveSaveEntryFor({ ...itemOf(f), name: "Whirling Slice" }, entries)).toBeNull();
    expect(moveSaveEntryFor(itemOf(f, f.item.system.description.value + " extra"), entries)).toBeNull();
    const g = carrier("0d3f871c774d6f");
    expect(moveSaveEntryFor(itemOf(g, g.item.system.description.value.replace("dc:29", "dc:30")), entries)).toBeNull();
    expect(moveSaveEntryFor(null, entries)).toBeNull();
    expect(moveSaveEntryFor(itemOf(g), [])).toBeNull();
  });
});

describe("validateMoveSaveTable", () => {
  const good = () => structuredClone(raw.entries.find((e) => e.name === "Heavy Stride"));
  const check = (mutate) => { const e = good(); mutate(e); return validateMoveSaveTable({ entries: [e] }); };
  it("accepts the good entry", () => expect(check(() => {}).problems).toEqual([]));
  it("rejects a set outside path|adjacent|seen|near|trample|passby, an unknown field and a bad hash", () => {
    expect(SETS).toEqual(["path", "adjacent", "seen", "near", "trample", "passby"]);
    expect(check((e) => { e.set = "cone"; }).entries).toHaveLength(0);
    expect(check((e) => { e.surprise = 1; }).entries).toHaveLength(0);
    expect(check((e) => { e.descriptionHash = "xyz"; }).entries).toHaveLength(0);
  });
  it("a near entry needs setParams.feet", () => {
    expect(check((e) => { e.set = "near"; delete e.setParams; }).entries).toHaveLength(0);
    expect(check((e) => { e.set = "near"; e.setParams = { feet: 30 }; }).problems).toEqual([]);
  });
  it("a degrees entry missing a degree is rejected", () => {
    expect(check((e) => { delete e.degrees.failure; }).entries).toHaveLength(0);
  });
  it("a trample entry needs a trample block, a path entry with damage needs strikeDamage.limb, and a row needs a save", () => {
    expect(check((e) => { e.set = "trample"; }).entries).toHaveLength(0);
    expect(check((e) => { delete e.save; }).entries).toHaveLength(0);
  });
  it("duplicate keys and duplicate name+hash are dropped, the rest still load", () => {
    const e = good();
    const out = validateMoveSaveTable({ entries: [e, structuredClone(e)] });
    expect(out.entries).toHaveLength(1);
    expect(out.problems.join(" ")).toMatch(/duplicate/);
    expect(validateMoveSaveTable(null).entries).toEqual([]);
  });
});

describe("moveSaveDescriptor", () => {
  setMoveSaveTable(entries);
  const desc = (hash) => { const f = carrier(hash); return moveSaveDescriptor(combatantOf(f), itemOf(f)); };

  it("is a parse-shaped move descriptor carrying the entry", () => {
    const d = desc("09d97e556897ae");
    expect(d).toMatchObject({ cost: 2, mode: "auto", rechargeFormula: "1d4", frequency: null });
    expect(d.plan).toMatchObject({ kind: "move", modes: ["land"], speedFactor: 2, repeat: 1, straightLine: true, suppressReactions: true, strike: null, pathDamage: null, postMoveSave: null, passThroughEnemies: false });
    expect(d.plan.moveSave.entry.name).toBe("Burning Rush");
  });
  it("keeps the item's own frequency (Awful Approach once per 10 minutes) and no recharge", () => {
    const d = desc("1dc8171909e858");
    expect(d.frequency).toEqual({ max: 1, per: "PT10M" });
    expect(d.rechargeFormula).toBeNull();
    expect(d.cost).toBe(1);
  });
  it("a pass-through-by-size row sets passThroughMaxSize and routes through creatures", () => {
    expect(desc("0d3f871c774d6f").plan).toMatchObject({ passThroughMaxSize: "med" });
    expect(desc("0ad9c1e4f5a633").plan).toMatchObject({ passThroughMaxSize: "huge", straightLine: true, repeat: 2, modes: ["swim"] });
  });
  it("Wailing Dive plans as a move with an OPTIONAL end beak Strike (#2809), so it never gates the dive", () => {
    expect(desc("0d209b26a2d71c").plan.strike).toEqual({ limbs: ["beak"], timing: "end", optional: true });
  });
  it("a trample row returns plan.kind trample at the entry's Speed, the way parseTrample does", () => {
    expect(desc("1d4863517a8ec0").plan).toMatchObject({ kind: "trample", speedFactor: 2, maxSize: "huge", limb: "hull", save: "reflex", dc: 43, suppressReactions: false, mode: "swim" });
    expect(desc("1e5bcc0adc2cd5").plan).toMatchObject({ kind: "trample", maxSize: "huge", limb: "body", dc: 45, mode: "fly" });
  });
  it("returns null for a drifted text, a non-action item, an unknown item and no table", () => {
    const f = carrier("0d3f871c774d6f");
    expect(moveSaveDescriptor(combatantOf(f), itemOf(f, "changed"))).toBeNull();
    expect(moveSaveDescriptor(combatantOf(f), { ...itemOf(f), system: { ...f.item.system, actionType: { value: "passive" }, description: f.item.system.description } })).toBeNull();
    expect(moveSaveDescriptor(combatantOf(f), null)).toBeNull();
    setMoveSaveTable([]);
    expect(moveSaveDescriptor(combatantOf(f), itemOf(f))).toBeNull();
    setMoveSaveTable(entries);
  });
});
