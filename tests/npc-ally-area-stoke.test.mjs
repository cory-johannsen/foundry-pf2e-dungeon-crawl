import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { executeNpcSelfCandidate } from "../scripts/dungeon-combat.mjs";
import { validateAllyAreaTable, setAllyAreaTable, allyAreaEntryFor, descriptorFromEntry } from "../scripts/npc-ally-area-table.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

// #2835: the two Stoke the Fervent texts (Urdefhan Tormentor; Urdefhan High Tormentor, two copies of one text) as reviewed ally-area
// rows: the table pins, the effect numbers against the text, the 2d4-round duration rolled once, and the forced-Strike marker.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-ally-area-effects.json");
const schema = load("data/schema/npc-ally-area-effects.schema.json");
const slice = load("tests/fixtures/npc-ally-area-slice.json");
const { entries } = validateAllyAreaTable(raw);
const TORMENTOR = "14464a6d191561";
const HIGH = "1671f2e6bcf89d";
const found = (hash) => entries.find((e) => e.descriptionHash === hash);
// a missing row is an assertion failure, not a TypeError further down
const entryOf = (hash) => {
  expect(found(hash), `a table row for ${hash}`).toBeDefined();
  return found(hash);
};
const sliceItem = (hash) => slice.entries.find((f) => f.descriptionHash === hash).item;
const packs = () => requirePf2eDataDir().packsDir;
const packItem = (file) => JSON.parse(readFileSync(`${packs()}/${file}`, "utf8")).items.find((i) => i.name === "Stoke the Fervent");
const plain = (html) => html.replace(/<[^>]+>/g, " ").replace(/\[\[\/(?:gmr|br) [^\]]*\]\]\{([^}]*)\}/g, "$1").replace(/\s+/g, " ");
const ROUND = { expiry: "turn-start", sustained: false, unit: "rounds", value: 5 };

describe("the table pins the real items (#2835)", () => {
  const real = {
    [TORMENTOR]: ["pathfinder-monster-core-2/urdefhan-tormentor.json"],
    [HIGH]: ["extinction-curse-bestiary/book-5-lord-of-the-black-sands/urdefhan-high-tormentor.json", "pfs-season-4-bestiary/4-11/urdefhan-high-tormentor-pfs-4-11.json"],
  };
  it("both rows match the REAL pack items by name and hash (the High Tormentor's two copies share one text)", () => {
    for (const [hash, files] of Object.entries(real)) {
      for (const f of files) {
        const item = packItem(f);
        expect(descriptionHash(item.system.description.value), f).toBe(hash);
        expect(allyAreaEntryFor(item, entries), f).toBe(entryOf(hash));
        expect(item.system.actions.value, f).toBe(2);
        expect(item.system.frequency, f).toMatchObject({ max: 1, per: "day" });
      }
      expect(descriptionHash(sliceItem(hash).system.description.value)).toBe(hash);
    }
  });
  it("a changed text or name matches neither row, and the two hashes are not interchangeable", () => {
    for (const hash of [TORMENTOR, HIGH]) {
      const item = sliceItem(hash);
      const changed = { ...item, system: { ...item.system, description: { value: item.system.description.value.replace("at least one", "two") } } };
      expect(allyAreaEntryFor(changed, entries)).toBeNull();
      expect(allyAreaEntryFor({ ...item, name: "Stoke the Fervent!" }, entries)).toBeNull();
    }
    expect(entryOf(TORMENTOR).key).toBe("ally-area|stoke-the-fervent");
    expect(entryOf(HIGH).key).toBe("ally-area|stoke-the-fervent-high-tormentor");
    expect(entryOf(TORMENTOR).effectUuid).toBe("Compendium.pf2e.bestiary-effects.Item.eE3FEpjk2HdZDzSA");
    expect(entryOf(HIGH).effectUuid).toBe("Compendium.pf2e.bestiary-effects.Item.J6EwMsXtXg30eaiB");
  });
  it("each row states what its text names: 2 actions, the user and the allies that hear, the 2d4 rounds, the forced Strike", () => {
    for (const hash of [TORMENTOR, HIGH]) {
      const e = entryOf(hash);
      const text = plain(sliceItem(hash).system.description.value);
      expect(text).toMatch(/This lasts for 2d4 rounds/);
      expect(text).toMatch(/must use at least one of their actions to Strike each round, if they(?:'re| are) able/);
      expect(text).toMatch(/sending (?:themself|itself) and (?:their|its) allies/);
      expect({ cost: e.cost, distanceFeet: e.distanceFeet, includeSelf: e.includeSelf, filters: e.filters, durationRounds: e.durationRounds, forcedStrike: e.forcedStrike }).toEqual({
        cost: 2, distanceFeet: "scene", includeSelf: true, filters: [{ type: "notDeafened" }], durationRounds: "2d4", forcedStrike: true,
      });
    }
  });
  it("the linked effects carry the text's numbers: +1/+1/+1 status and -1 AC; +4/+4 attack and damage, +2 saves, -2 AC", () => {
    const rules = (hash) => slice.effects[entryOf(hash).effectUuid.split(".").at(-1)].rules;
    expect(plain(sliceItem(TORMENTOR).system.description.value)).toMatch(/\+1 status bonus to attack rolls, damage rolls, and saving throws, and takes a [–-]1 status penalty to AC/);
    expect(rules(TORMENTOR)).toEqual([
      { key: "FlatModifier", selector: ["attack", "damage", "saving-throw"], type: "status", value: 1 },
      { key: "FlatModifier", selector: "ac", type: "status", value: -1 },
    ]);
    expect(plain(sliceItem(HIGH).system.description.value)).toMatch(/\+4 status bonus to attack rolls and damage rolls, a \+2 status bonus to saving throws, and takes a [–-]2 status penalty to AC/);
    expect(rules(HIGH)).toEqual([
      { key: "FlatModifier", selector: ["attack", "damage"], type: "status", value: 4 },
      { key: "FlatModifier", selector: "saving-throw", type: "status", value: 2 },
      { key: "FlatModifier", selector: "ac", type: "status", value: -2 },
    ]);
  });
  it("the linked effects' own fixed duration (5 rounds) is what durationRounds replaces: the text rolls 2d4", () => {
    for (const hash of [TORMENTOR, HIGH]) expect(slice.effects[entryOf(hash).effectUuid.split(".").at(-1)].duration).toEqual(ROUND);
  });
});

describe("validation of the two new fields (#2835)", () => {
  const base = () => structuredClone(entryOf(TORMENTOR));
  const problemsOf = (e) => validateAllyAreaTable({ version: 1, entries: [e] }).problems;
  const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
  const schemaOk = (e) => validate({ version: 1, entries: [e] });
  it("accepts a dice string and forcedStrike true", () => {
    expect(base().durationRounds).toBe("2d4");
    expect(problemsOf(base())).toEqual([]);
    expect(schemaOk(base())).toBe(true);
  });
  it("rejects a malformed dice string, a bare number, forcedStrike false and an unknown field in both the validator and the schema", () => {
    for (const bad of [{ durationRounds: "2d" }, { durationRounds: "d4" }, { durationRounds: 5 }, { durationRounds: "2d4+1" }, { durationRounds: "0d4" }, { forcedStrike: false }, { forcedStrike: "yes" }, { forcedStrikes: true }]) {
      const e = { ...base(), ...bad };
      expect(problemsOf(e).length, JSON.stringify(bad)).toBeGreaterThan(0);
      expect(schemaOk(e), JSON.stringify(bad)).toBe(false);
    }
  });
  it("descriptorFromEntry carries both fields into params, and an ordinary entry carries neither", () => {
    const d = descriptorFromEntry(entryOf(TORMENTOR), sliceItem(TORMENTOR));
    expect(d.params).toMatchObject({ durationRounds: "2d4", forcedStrike: true, distanceFeet: "scene", includeSelf: true, effectUuid: entryOf(TORMENTOR).effectUuid });
    const plainEntry = entries.find((e) => e.name === "Battle Cry");
    expect(descriptorFromEntry(plainEntry, null).params).not.toHaveProperty("durationRounds");
    expect(descriptorFromEntry(plainEntry, null).params).not.toHaveProperty("forcedStrike");
  });
});

describe("executing Stoke the Fervent (#2835)", () => {
  beforeEach(() => {
    installGlobals();
    globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
    globalThis.__rolls = [];
    globalThis.__rollTotals = [6];
    globalThis.Roll = class {
      constructor(formula) { this.formula = formula; globalThis.__rolls.push(formula); }
      async evaluate() { this.total = globalThis.__rollTotals.length > 1 ? globalThis.__rollTotals.shift() : globalThis.__rollTotals[0]; return this; }
      async toMessage() {}
    };
    const docs = {};
    for (const [id, e] of Object.entries(slice.effects)) {
      docs[`Compendium.pf2e.bestiary-effects.Item.${id}`] = {
        slug: e.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""),
        name: e.name,
        system: { rules: e.rules, duration: e.duration },
        toObject() { return { _id: "orig", name: this.name, type: "effect", system: { rules: structuredClone(this.system.rules), duration: { ...e.duration } } }; },
      };
    }
    globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
    setAllyAreaTable(entries);
  });
  afterEach(() => setAllyAreaTable(null));

  function realItem(hash, id = "st1") {
    return { ...structuredClone(sliceItem(hash)), id, slug: null, uuid: `Actor.npc.Item.${id}`, getOriginData: () => ({ rollOptions: [] }), update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
  }
  // live shape: actor.conditions is a collection (iterable, not an Array), itemTypes.effect is an Array
  const liveConditions = (...slugs) => new Map(slugs.map((s) => [s, { slug: s }])).values();
  const conditionCollection = (...slugs) => ({ [Symbol.iterator]: () => liveConditions(...slugs) });
  function member(id, gx, gy, { disposition = -1, deaf = false, liveShape = false, agent = true } = {}) {
    const c = makeCombatant({ id, gx, gy, disposition });
    c.actor.system.details = { level: { value: 5 } };
    c.actor.flags = {};
    c.actor.conditions = deaf ? (liveShape ? conditionCollection("deafened") : [{ slug: "deafened" }]) : liveShape ? conditionCollection() : [];
    if (!agent) c.getFlag = () => undefined;
    return c;
  }
  function setup(item, allies = [], foes = []) {
    const npc = member("npc", 1, 1);
    npc.actor.itemTypes.action = [item];
    npc.actor.items = [item];
    const combat = makeCombat(npc, [...allies, ...foes], { picks: [], actionsRemaining: 3, width: 40 });
    combat.turns = [npc, ...allies, ...foes];
    return { npc, combat };
  }
  const run = (combat, npc, item) => executeNpcSelfCandidate(combat, npc, { type: "npcSelf", family: "allyEffectArea", itemId: item.id });
  const created = (c) => c.actor.createEmbeddedDocuments.mock.calls.flatMap((call) => call[1]);
  const byShape = [["compendium", false], ["live", true]];

  for (const [shape, liveShape] of byShape) {
    it(`the user and each hearing ally get the effect; a Deafened ally and a foe do not (${shape}-shaped conditions)`, async () => {
      const item = realItem(TORMENTOR);
      const a = member("a", 3, 1, { liveShape });
      const far = member("far", 35, 1, { liveShape });
      const deaf = member("deaf", 4, 1, { deaf: true, liveShape });
      const foe = member("foe", 5, 1, { disposition: 1, liveShape });
      const { npc, combat } = setup(item, [a, far, deaf], [foe]);
      npc.actor.conditions = liveShape ? conditionCollection() : [];
      const r = await run(combat, npc, item);
      expect(r).toMatchObject({ performed: true, tone: "success" });
      for (const c of [npc, a, far]) expect(created(c), c.id).toHaveLength(1);
      for (const c of [deaf, foe]) expect(c.actor.createEmbeddedDocuments, c.id).not.toHaveBeenCalled();
      expect(item.toMessage).toHaveBeenCalledTimes(1);
    });
  }

  it("rolls 2d4 once and writes the same rounds into every effect; the effect keeps its own expiry kind", async () => {
    const item = realItem(TORMENTOR);
    const a = member("a", 3, 1);
    const b = member("b", 4, 1);
    globalThis.__rollTotals = [6, 3, 8]; // a second or third roll would give a different number
    const { npc, combat } = setup(item, [a, b]);
    await run(combat, npc, item);
    expect(globalThis.__rolls).toEqual(["2d4"]);
    const all = [npc, a, b].flatMap(created);
    expect(all).toHaveLength(3);
    for (const e of all) expect(e.system.duration).toEqual({ value: 6, unit: "rounds", expiry: "turn-start", sustained: false });
  });

  it("flags every created effect with the forced-Strike marker naming the ability, and the card says how many rounds", async () => {
    const item = realItem(TORMENTOR);
    const a = member("a", 3, 1);
    const { npc, combat } = setup(item, [a]);
    const r = await run(combat, npc, item);
    expect([npc, a].flatMap(created)).toHaveLength(2);
    for (const e of [npc, a].flatMap(created)) expect(e.flags[MODULE_ID].forcedStrike).toEqual({ source: "Stoke the Fervent", sourceId: "st1" });
    expect(created(a)[0].flags[MODULE_ID].agentSelfEffect).toBe(true);
    expect(r.text).toContain("for 6 rounds");
  });

  it("the Tormentor row gives its effect (+1/-1) and the High Tormentor row its own (+4/+2/-2)", async () => {
    for (const [hash, name] of [[TORMENTOR, "Effect: Stoke the Fervent"], [HIGH, "Effect: Stoke the Fervent (High Tormentor)"]]) {
      const item = realItem(hash);
      const a = member("a", 3, 1);
      const { npc, combat } = setup(item, [a]);
      await run(combat, npc, item);
      expect([a, npc].flatMap(created), hash).toHaveLength(2);
      expect(created(a)[0].name, hash).toBe(name);
      expect(created(npc)[0].system.rules, hash).toEqual(slice.effects[entryOf(hash).effectUuid.split(".").at(-1)].rules);
    }
  });

  it("a player-controlled ally gets the effect and a GM note quoting the rule; an AI one does not", async () => {
    const item = realItem(HIGH);
    const pc = member("pc", 3, 1, { agent: false });
    const ai = member("ai", 4, 1);
    const { npc, combat } = setup(item, [pc, ai]);
    const r = await run(combat, npc, item);
    expect(created(pc)).toHaveLength(1);
    expect(r.gmNote).toContain("pc");
    expect(r.gmNote).toMatch(/^Stoke the Fervent: pc must Strike this round/);
    expect(r.gmNote).not.toMatch(/\bai\b/);
    expect(r.gmNote).toContain("must use at least one of their actions to Strike each round");
  });

  it("a failed roll fails closed: nothing is created and nothing is spent", async () => {
    const item = realItem(TORMENTOR);
    const a = member("a", 3, 1);
    globalThis.Roll = class { evaluate() { throw new Error("no dice"); } };
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { npc, combat } = setup(item, [a]);
    const r = await run(combat, npc, item);
    expect(r.performed).toBe(false);
    expect(a.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
  });

  it("an ordinary ally-area row (Inspired Recitation) is not rolled, not flagged and keeps its effect's own duration", async () => {
    const item = realItem("185fcfd754447a", "ir1");
    const a = member("a", 3, 1);
    const { npc, combat } = setup(item, [a]);
    const r = await run(combat, npc, item);
    expect(r.performed).toBe(true);
    expect(globalThis.__rolls).toEqual([]);
    expect(created(a)).toHaveLength(1);
    expect(created(a)[0].flags[MODULE_ID]).not.toHaveProperty("forcedStrike");
    expect(created(a)[0].system.duration.unit).toBe("minutes");
    expect(r.text).not.toMatch(/for \d+ rounds/);
  });
});

describe("Stoke the Fervent: the named limits are stated (#2835)", () => {
  for (const hash of [TORMENTOR, HIGH]) {
    it(`row ${hash} names the scene-wide hearing, the attackActionUsed approximation and the thin-air model`, () => {
      const text = entryOf(hash).reviewer;
      expect(text).toMatch(/scene-wide with a not-Deafened filter/);
      expect(text).toMatch(/walls, distance and line of effect are NOT modelled/);
      expect(text).toMatch(/attackActionUsed is the approximation; this under-forces, never over-forces/);
      expect(text).toMatch(/End turn plus a GM whisper/);
    });
  }
  it("the README Stoke section states the same limits", () => {
    const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    const section = readme.slice(readme.indexOf("### Stoke the Fervent (#2835)"), readme.indexOf("### Regions for AI spell casts"));
    expect(section).toMatch(/scene-wide with a not-Deafened filter/);
    expect(section).toMatch(/under-forces, never over-forces/);
    expect(section).toMatch(/End turn plus a GM whisper/);
  });
});
