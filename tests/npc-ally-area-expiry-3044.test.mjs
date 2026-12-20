import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { executeNpcSelfCandidate, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { validateAllyAreaTable, setAllyAreaTable, descriptorFromEntry, allyAreaEntryFor, LEFT_OUT } from "../scripts/npc-ally-area-table.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

// #3044 (capability #1758): the table's `expiry: "turn-end"` field. No Quarter! (Naiad Commander) and Reminder of Doom (Thresholder Mystic) end at
// the END of the user's next turn, where their pack effects expire at the START (turn-start, 1 round). Runs the REAL vocabulary builder and executor.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-area-slice.json");
const raw = load("data/npc-ally-area-effects.json");
const { entries, problems } = validateAllyAreaTable(raw);
const realItem = (name, hash) => [...slice.entries, ...slice.leftOut].find((f) => f.name === name && f.descriptionHash === hash);
const NAIAD = "17d4edc20cf0d2";
const MYSTIC = "1f22575e032650";
const DIRE = "0a76193ab204bf";
const BATTLE_BB = "1d740d7a39c45a";

const baseEntry = () => structuredClone(raw.entries.find((e) => e.name === "Dire Warning"));
const check = (e) => validateAllyAreaTable({ ...raw, entries: [e] }).problems;

describe("the expiry field of an entry (validator and descriptor)", () => {
  it("accepts turn-end and an absent expiry", () => {
    expect(check({ ...baseEntry(), expiry: "turn-end" })).toEqual([]);
    expect(check(baseEntry())).toEqual([]);
  });
  it.each([["turn-start"], [true], [1], ["Turn-End"], [null], [""]])("rejects expiry %j", (v) => {
    const out = check({ ...baseEntry(), expiry: v });
    expect(out.length, JSON.stringify(v)).toBeGreaterThan(0);
    expect(out.join(" "), JSON.stringify(v)).toMatch(/expiry/);
  });
  it("the descriptor copies expiry to params only when the entry has it", () => {
    expect(descriptorFromEntry({ ...baseEntry(), expiry: "turn-end" }).params.expiry).toBe("turn-end");
    expect("expiry" in descriptorFromEntry(baseEntry()).params).toBe(false);
  });
});

describe("the two shipped entries", () => {
  it("validate, match their real items by name and hash, and carry the reviewed fields", () => {
    expect(problems).toEqual([]);
    const nq = entries.find((e) => e.name === "No Quarter!");
    const rd = entries.find((e) => e.name === "Reminder of Doom");
    expect(nq).toMatchObject({ descriptionHash: NAIAD, cost: 1, distanceFeet: 20, includeSelf: false, filters: [{ type: "levelAtMost", value: "self" }, { type: "hears", understand: true }], expiry: "turn-end", effectUuid: "Compendium.pf2e.bestiary-effects.Item.TjRZbd52qWPjTbNT" });
    expect(rd).toMatchObject({ descriptionHash: MYSTIC, cost: 1, distanceFeet: 60, includeSelf: true, filters: [{ type: "hears", understand: true }], expiry: "turn-end", effectUuid: "Compendium.pf2e.bestiary-effects.Item.IrXb05caCTkP792e" });
    for (const e of [nq, rd]) {
      expect(e.reviewer.length).toBeGreaterThan(60);
      expect(e.fixture).toMatchObject({ name: e.name, cost: 1, descriptionHash: e.descriptionHash });
    }
    expect(allyAreaEntryFor(realItem("No Quarter!", NAIAD).item, entries)?.name).toBe("No Quarter!");
    expect(allyAreaEntryFor(realItem("Reminder of Doom", MYSTIC).item, entries)?.name).toBe("Reminder of Doom");
  });
  it("the other two No Quarter! texts do not match the table (the regex parser keeps them)", () => {
    for (const h of ["0533844d99f4d9", "1aa15ab783c1f4"]) expect(allyAreaEntryFor(realItem("No Quarter!", h).item, entries), h).toBeNull();
  });
  it.each([["No Quarter!", NAIAD], ["Reminder of Doom", MYSTIC]])("%s: a changed description disables the entry", (name, hash) => {
    const f = realItem(name, hash);
    const changed = { ...f.item, system: { ...f.item.system, description: { value: f.item.system.description.value + "<p>Extra.</p>" } } };
    expect(allyAreaEntryFor(changed, entries)).toBeNull();
    expect(descriptionHash(f.item.system.description.value)).toBe(hash);
  });
});

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 5; return this; } async toMessage() {} };
  const docs = {};
  for (const [id, e] of Object.entries(slice.effects)) {
    docs[`Compendium.pf2e.bestiary-effects.Item.${id}`] = {
      slug: e.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""), name: e.name, system: { rules: e.rules, duration: e.duration },
      toObject() { return { _id: "orig", name: this.name, type: "effect", system: { rules: structuredClone(this.system.rules), duration: { ...e.duration } } }; },
    };
  }
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
  setAllyAreaTable(entries);
});
afterEach(() => setAllyAreaTable(null));

const itemFor = (f, id) => ({ ...structuredClone(f.item), id, slug: null, uuid: `Actor.npc.Item.${id}`, getOriginData: () => ({ rollOptions: [] }), update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) });
function creature(id, gx, gy, { disposition = -1, level = 5, languages = ["common"] } = {}) {
  const c = makeCombatant({ id, gx, gy, disposition, actions: [] });
  c.actor.flags = {};
  c.actor.system.details = { level: { value: level }, languages: { value: languages } }; // the entries carry hears (understand): both abilities are auditory and linguistic
  return c;
}
const docsOf = (c) => c.actor.createEmbeddedDocuments.mock.calls.flatMap(([, d]) => d);
async function use(f, { userLevel = 5, allies = [], foes = [] }) {
  const item = itemFor(f, "ab1");
  const npc = creature("npc", 1, 1, { level: userLevel });
  npc.actor.itemTypes.action = [item];
  npc.actor.items = [item];
  const combat = makeCombat(npc, [...allies, ...foes], { picks: [], actionsRemaining: 3, width: 40 });
  combat.turns = [npc, ...allies, ...foes];
  const offer = (await getPendingAgentTurn(combat)).npcSelfVocabulary.find((v) => v.name === item.name);
  const r = offer ? await executeNpcSelfCandidate(combat, npc, { type: "npcSelf", family: "allyEffectArea", itemId: "ab1" }) : null;
  return { npc, offer, r };
}

describe("No Quarter! (Naiad Commander): equal or lower level allies within 20 feet, not the user, until the END of the next turn", () => {
  const f = () => realItem("No Quarter!", NAIAD);
  it("is offered for exactly the equal-or-lower level allies within 20 feet and never the user", async () => {
    const near = creature("near", 5, 1, { level: 5 }); // 20 ft, equal level
    const low = creature("low", 3, 1, { level: 2 });
    const high = creature("high", 2, 1, { level: 6 }); // too high a level
    const far = creature("far", 6, 1, { level: 1 }); // 25 ft
    const foe = creature("foe", 3, 2, { disposition: 1, level: 1 });
    const noTongue = creature("noTongue", 4, 1, { level: 1, languages: ["aklo"] }); // shares no language with the commander (linguistic)
    const { offer, r, npc } = await use(f(), { allies: [near, low, high, far, noTongue], foes: [foe] });
    expect(offer).toMatchObject({ family: "allyEffectArea", cost: 1 });
    expect(offer.affectedIds.slice().sort()).toEqual(["low", "near"]);
    expect(r.performed).toBe(true);
    expect(docsOf(npc)).toHaveLength(0);
    for (const c of [high, far, foe, noTongue]) expect(docsOf(c), c.id).toHaveLength(0);
    for (const c of [near, low]) {
      const d = docsOf(c);
      expect(d).toHaveLength(1);
      expect(d[0].system.duration).toEqual({ value: 1, unit: "rounds", expiry: "turn-end", sustained: false });
      expect(d[0].system.rules).toEqual([{ key: "FlatModifier", selector: ["attack", "damage"], type: "status", value: 1 }]);
      expect(d[0].flags[MODULE_ID]).toMatchObject({ agentSelfEffect: true, endsWithCombat: true }); // #2878: a round-counted effect ends with the combat
    }
  });
  it("the compendium effect itself expires turn-start (the one-turn-short shape the field corrects)", () => {
    expect(slice.effects.TjRZbd52qWPjTbNT.duration).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-start" });
  });
});

describe("Reminder of Doom (Thresholder Mystic): the user and allies within 60 feet, until the END of the next turn", () => {
  it("is offered for the user and allies within 60 feet, and the created effect ends at turn end", async () => {
    const near = creature("near", 13, 1, { level: 20 }); // 60 ft; level does not matter
    const far = creature("far", 15, 1);
    const foe = creature("foe", 3, 2, { disposition: 1 });
    const { offer, r, npc } = await use(realItem("Reminder of Doom", MYSTIC), { allies: [near, far], foes: [foe] });
    expect(offer).toMatchObject({ family: "allyEffectArea", cost: 1 });
    expect(offer.affectedIds.slice().sort()).toEqual(["near", "npc"]);
    expect(r.performed).toBe(true);
    expect(docsOf(foe)).toHaveLength(0);
    expect(docsOf(far)).toHaveLength(0);
    for (const c of [npc, near]) {
      const d = docsOf(c);
      expect(d).toHaveLength(1);
      expect(d[0].system.duration).toEqual({ value: 1, unit: "rounds", expiry: "turn-end", sustained: false });
      expect(d[0].system.rules).toEqual([{ key: "FlatModifier", selector: ["attack", "damage"], type: "status", value: 2 }]);
    }
  });
});

describe("an entry WITHOUT expiry produces exactly the effect it did before", () => {
  it("Dire Warning keeps its own turn-end 1 round and Battle Cry its own turn-start 1 round", async () => {
    const ally = () => creature("a", 3, 1);
    const dire = await use(realItem("Dire Warning", DIRE), { allies: [ally()] });
    expect(dire.offer).toBeTruthy();
    expect(dire.r.performed).toBe(true);
    expect(docsOf(dire.npc).map((d) => d.system.duration)).toEqual([{ expiry: "turn-end", sustained: false, unit: "rounds", value: 1 }]);
    const bc = realItem("Battle Cry", BATTLE_BB);
    const a = ally();
    a.actor.system.traits = { value: ["orc"] };
    const cry = await use(bc, { allies: [a] });
    if (cry.offer) {
      expect(cry.r.performed).toBe(true);
      expect(docsOf(cry.npc).concat(docsOf(a)).every((d) => d.system.duration.expiry === "turn-start" && d.system.duration.value === 1)).toBe(true);
    }
  });
  it("neither shipped entry besides the two carries expiry", () => {
    expect(entries.filter((e) => e.expiry).map((e) => e.name).sort()).toEqual(["No Quarter!", "Reminder of Doom"]);
  });
});

describe("LEFT_OUT: Call to Action, Recount Epic, Song of the Skies and Living Shields stay never offered", () => {
  it("names exactly those four (and the two #1946 rows) with reasons", () => {
    expect(LEFT_OUT.map((l) => l.name).sort()).toEqual(["Body Shield", "Call to Action", "Cleansing Earth", "Living Shields", "Recount Epic", "Song of the Skies"]);
    for (const l of LEFT_OUT) expect(l.reason.length, l.name).toBeGreaterThan(40);
    expect(LEFT_OUT.find((l) => l.name === "Song of the Skies").reason).toMatch(/Unfettered Movement/);
    expect(LEFT_OUT.find((l) => l.name === "Song of the Skies").reason).toMatch(/Off-Guard/i);
    expect(LEFT_OUT.find((l) => l.name === "Living Shields").reason).toMatch(/\+2/);
    expect(LEFT_OUT.find((l) => l.name === "Living Shields").reason).toMatch(/Archon's Aegis/);
  });
  it.each([["Song of the Skies"], ["Living Shields"]])("the real %s item gets no table entry and no parse", (name) => {
    const f = slice.neverOffered.find((x) => x.name === name);
    expect(descriptionHash(f.item.system.description.value)).toBe(f.descriptionHash);
    expect(allyAreaEntryFor(f.item, entries)).toBeNull();
    expect(entries.some((e) => e.name === name)).toBe(false);
    expect(parseSelfAbility(f.item)).toBeNull();
  });
});
