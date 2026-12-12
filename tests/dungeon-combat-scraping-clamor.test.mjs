import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { executeNpcSelfCandidate, resolveAllyBuffTargets } from "../scripts/dungeon-combat.mjs";
import { validateAllyAreaTable, setAllyAreaTable, allyAreaEntryFor, descriptorFromEntry } from "../scripts/npc-ally-area-table.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { parseSelfAbility, describeNpcSelfAbility } from "../scripts/npc-self-parse.mjs";
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

// #1762 Task 4: Scraping Clamor (Washboard Dog Tough, Agents of Edgewatch) through #1758's ally-area table
// with the new audience "all": foes, allies and the caster within 30 ft, none beyond. Real pf2e 8.7.2 item and
// effect (tests/fixtures/npc-ally-area-slice.json).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-area-slice.json");
const raw = load("data/npc-ally-area-effects.json");
const schema = load("data/schema/npc-ally-area-effects.schema.json");
const { entries, problems } = validateAllyAreaTable(raw);
const real = slice.entries.find((f) => f.name === "Scraping Clamor");
const EFFECT_ID = "wcNGbhwn3AuamtsX";
const EFFECT_UUID = `Compendium.pf2e.bestiary-effects.Item.${EFFECT_ID}`;
const entry = entries.find((e) => e.name === "Scraping Clamor");
const plain = (html) => html.replace(/<[^>]+>/g, " ").replace(/@UUID\[[^\]]*\.([^\].]+)\]/g, "$1").replace(/\s+/g, " ");

describe("the real item and its entry (8.7.2)", () => {
  it("one row, one text: a 1-action auditory item with no frequency", () => {
    expect(slice.entries.filter((f) => f.name === "Scraping Clamor")).toHaveLength(1);
    expect(real.actors).toEqual(["Washboard Dog Tough"]);
    expect(real.item.system.actions.value).toBe(1);
    expect(real.item.system.traits.value).toContain("auditory");
    expect(real.item.system.frequency).toBeNull();
  });
  it("the text reads all creatures within 30 feet, +1 circumstance to saves against auditory effects, until the start of the next turn", () => {
    const t = plain(real.item.system.description.value);
    expect(t).toMatch(/Until the beginning of the Washboard Dog tough's next turn, all creatures within 30 feet gain a \+1 circumstance bonus to any saves to resist auditory spells or abilities/);
  });
  it("the effect is +1 circumstance to saving throws with the auditory predicate, expiring at the start of the next turn (turn-start, 1 round)", () => {
    const eff = slice.effects[EFFECT_ID];
    expect(eff.name).toBe("Effect: Scraping Clamor");
    expect(eff.rules).toEqual([{ key: "FlatModifier", predicate: ["auditory"], selector: "saving-throw", type: "circumstance", value: 1 }]);
    expect(eff.duration).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-start" });
  });
  it("the entry matches the real item; a one-word change, another name or another action count does not", () => {
    expect(entry).toBeDefined();
    expect(entry).toMatchObject({ key: "ally-area|scraping-clamor", cost: 1, distanceFeet: 30, includeSelf: true, audience: "all", effectUuid: EFFECT_UUID });
    expect(entry.fixture).toEqual({ name: "Scraping Clamor", cost: 1, descriptionHash: descriptionHash(real.item.system.description.value) });
    expect(allyAreaEntryFor(real.item, entries)).toBe(entry);
    const changed = real.item.system.description.value.replace("+1 circumstance", "+2 circumstance");
    expect(changed).not.toBe(real.item.system.description.value);
    expect(allyAreaEntryFor({ ...real.item, system: { ...real.item.system, description: { value: changed } } }, entries)).toBeNull();
    expect(allyAreaEntryFor({ ...real.item, name: "Scraping Clamor!" }, entries)).toBeNull();
  });
});

describe("the table accepts audience (#1762)", () => {
  it("the shipped table validates against the schema and the runtime validator", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
  });
  it("only Scraping Clamor carries an audience", () => {
    expect(entries.filter((e) => e.audience !== undefined).map((e) => e.name)).toEqual(["Scraping Clamor"]);
  });
  it("accepts audience 'all' and rejects any other value in both validators", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const base = raw.entries.find((e) => e.name === "Dire Warning");
    const good = { ...raw, entries: [{ ...base, audience: "all" }] };
    expect(validateAllyAreaTable(good).problems).toEqual([]);
    expect(validate(good), JSON.stringify(validate.errors)).toBe(true);
    for (const audience of ["foes", "allies", "", 1, null, true]) {
      const bad = { ...raw, entries: [{ ...base, audience }] };
      expect(validateAllyAreaTable(bad).entries, JSON.stringify(audience)).toHaveLength(0);
      expect(validate(bad), JSON.stringify(audience)).toBe(false);
    }
  });
  it("the descriptor carries audience 'all' only for it; every other entry's params are unchanged", () => {
    for (const e of entries) {
      const d = descriptorFromEntry(e);
      if (e.name === "Scraping Clamor") expect(d.params).toMatchObject({ shape: "emanation", distanceFeet: 30, includeSelf: true, audience: "all", effectUuid: EFFECT_UUID });
      else expect("audience" in d.params, e.key).toBe(false);
    }
  });
  it("the vocabulary names creatures, foes included, for the audience-all descriptor", () => {
    setAllyAreaTable(entries);
    const d = parseSelfAbility(real.item);
    expect(d).toMatchObject({ family: "allyEffectArea", params: { audience: "all" } });
    const text = describeNpcSelfAbility(d, { allyNames: ["A", "B", "C"], effectSummary: "+1 circumstance to saves against auditory effects", durationLabel: "1 round" });
    expect(text).toContain("within 30 ft");
    expect(text).toMatch(/creatures/);
    expect(text).toMatch(/foes/);
    expect(text).toContain("A, B, C");
    setAllyAreaTable(null);
  });
});

/* ---- execution ---- */
const ROUND = { expiry: "turn-start", sustained: false, unit: "rounds", value: 1 };

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  const docs = {};
  for (const [id, e] of Object.entries(slice.effects)) {
    docs[`Compendium.pf2e.bestiary-effects.Item.${id}`] = {
      slug: e.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""),
      name: e.name,
      system: { rules: e.rules, duration: e.duration },
      toObject() {
        return { _id: "orig", name: this.name, type: "effect", system: { rules: structuredClone(this.system.rules), duration: { ...(e.duration ?? ROUND) } } };
      },
    };
  }
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
  setAllyAreaTable(entries);
});
afterEach(() => setAllyAreaTable(null));

function realItem(id = "sc1") {
  return {
    ...structuredClone(real.item), id, slug: null, uuid: `Actor.npc.Item.${id}`,
    getOriginData: () => ({ rollOptions: [] }),
    update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
  };
}

// The NPC's side has disposition -1, the other side +1.
function member(id, gx, gy, { disposition = -1, conditions = [] } = {}) {
  const c = makeCombatant({ id, gx, gy, disposition });
  const a = c.actor;
  a.system.traits.value = ["humanoid"];
  a.system.details = { level: { value: 1 } };
  a.system.attributes.hp = { value: 10, max: 20 };
  a.attributes.immunities = [];
  a.conditions = conditions;
  a.flags = {};
  return c;
}

function setup(item, { allies = [], foes = [] } = {}) {
  const npc = member("npc", 1, 1);
  npc.actor.itemTypes.action = [item];
  npc.actor.items = [item];
  const combat = makeCombat(npc, [...allies, ...foes], { picks: [], actionsRemaining: 3, width: 24 });
  combat.turns = [npc, ...allies, ...foes];
  return { npc, combat };
}
const run = (combat, npc, item) => executeNpcSelfCandidate(combat, npc, { type: "npcSelf", family: "allyEffectArea", itemId: item.id });
const received = (c) => c.actor.createEmbeddedDocuments.mock.calls.length;

describe("Scraping Clamor reaches every creature within 30 ft", () => {
  it("gives the effect to foes, allies and the caster within 30 ft and to none beyond", async () => {
    const item = realItem();
    const ally = member("ally", 3, 1); // 10 ft
    const allyEdge = member("allyEdge", 7, 1); // 30 ft
    const allyFar = member("allyFar", 8, 1); // 35 ft
    const foe = member("foe", 1, 4, { disposition: 1 }); // 15 ft
    const foeEdge = member("foeEdge", 1, 7, { disposition: 1 }); // 30 ft
    const foeFar = member("foeFar", 1, 8, { disposition: 1 }); // 35 ft
    const { npc, combat } = setup(item, { allies: [ally, allyEdge, allyFar], foes: [foe, foeEdge, foeFar] });
    const r = await run(combat, npc, item);
    expect(r).toMatchObject({ performed: true, tone: "success" });
    for (const c of [npc, ally, allyEdge, foe, foeEdge]) expect(received(c), c.id).toBe(1);
    for (const c of [allyFar, foeFar]) expect(received(c), c.id).toBe(0);
    const [[, docs]] = foe.actor.createEmbeddedDocuments.mock.calls;
    expect(docs[0]).toMatchObject({
      name: "Effect: Scraping Clamor", flags: { [MODULE_ID]: { agentSelfEffect: true } },
      system: { rules: [{ key: "FlatModifier", selector: "saving-throw", type: "circumstance", value: 1, predicate: ["auditory"] }], duration: { unit: "rounds", value: 1, expiry: "turn-start" } },
    });
    expect(docs[0].system.context.origin.actor).toBe("Actor.npc");
    expect(docs[0].system.context.target.actor).toBe("Actor.foe");
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it("every copy counts its turn-start expiry from the NPC's turn: start.initiative is the NPC's (#1762)", async () => {
    const item = realItem();
    const ally = member("ally", 3, 1);
    const foe = member("foe", 1, 4, { disposition: 1 });
    const { npc, combat } = setup(item, { allies: [ally], foes: [foe] });
    npc.initiative = 18;
    foe.initiative = 25;
    ally.initiative = 9;
    await run(combat, npc, item);
    for (const c of [npc, ally, foe]) {
      const [[, docs]] = c.actor.createEmbeddedDocuments.mock.calls;
      expect(docs[0].system.start, c.id).toEqual({ value: globalThis.game.time.worldTime, initiative: 18 });
    }
  });
  it("an NPC with no rolled initiative leaves the copy's start to the system", async () => {
    const item = realItem();
    const foe = member("foe", 1, 4, { disposition: 1 });
    const { npc, combat } = setup(item, { foes: [foe] });
    npc.initiative = null;
    await run(combat, npc, item);
    const [[, docs]] = foe.actor.createEmbeddedDocuments.mock.calls;
    expect(docs[0].system.start).toBeUndefined();
  });
  it("a foe that is defeated, unconscious or dying, or that cannot hear, is not given it", async () => {
    const item = realItem();
    const deaf = member("deaf", 3, 1, { disposition: 1, conditions: [{ slug: "deafened" }] });
    const dying = member("dying", 4, 1, { disposition: 1, conditions: [{ slug: "dying" }] });
    const down = member("down", 5, 1, { disposition: 1 });
    down.isDefeated = true;
    const ok = member("ok", 6, 1, { disposition: 1 });
    const { npc, combat } = setup(item, { foes: [deaf, dying, down, ok] });
    await run(combat, npc, item);
    expect([deaf, dying, down, ok].map(received)).toEqual([0, 0, 0, 1]);
    expect(received(npc)).toBe(1);
  });
  it("a foe already carrying the effect from this item is skipped", () => {
    const item = realItem();
    const foe = member("foe", 3, 1, { disposition: 1 });
    const { npc, combat } = setup(item, { foes: [foe] });
    const d = descriptorFromEntry(entry);
    expect(resolveAllyBuffTargets(combat, npc, d, item, "effect-scraping-clamor").map((c) => c.id).sort()).toEqual(["foe", "npc"]);
    foe.actor.itemTypes.effect = [{ slug: "effect-scraping-clamor", system: { context: { origin: { item: item.uuid } } }, getFlag: () => undefined }];
    expect(resolveAllyBuffTargets(combat, npc, d, item, "effect-scraping-clamor").map((c) => c.id)).toEqual(["npc"]);
  });
});

describe("audience unset behaves as before", () => {
  it("another entry (Battle Cry) still reaches only allies: never a foe", () => {
    const f = slice.entries.find((x) => x.name === "Battle Cry" && x.actors[0] === "Orc Commander" && x.pack === "pathfinder-monster-core");
    const e = entries.find((x) => x.descriptionHash === f.descriptionHash);
    const orcAlly = member("orcAlly", 3, 1);
    orcAlly.actor.system.traits.value = ["orc"];
    const orcFoe = member("orcFoe", 4, 1, { disposition: 1 });
    orcFoe.actor.system.traits.value = ["orc"];
    const { npc, combat } = setup(realItem(), { allies: [orcAlly], foes: [orcFoe] });
    npc.actor.system.traits.value = ["orc"];
    const ids = resolveAllyBuffTargets(combat, npc, descriptorFromEntry(e), realItem(), "effect-battle-cry").map((c) => c.id);
    expect(ids).toEqual(["npc", "orcAlly"]);
  });
  it("a descriptor without params.audience (the regex parser's) never adds opponents", () => {
    const foe = member("foe", 3, 1, { disposition: 1 });
    const { npc, combat } = setup(realItem(), { foes: [foe] });
    const d = descriptorFromEntry(entry);
    delete d.params.audience;
    expect(resolveAllyBuffTargets(combat, npc, d, realItem(), "effect-scraping-clamor").map((c) => c.id)).toEqual(["npc"]);
  });
});
